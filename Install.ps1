# Grace Frame, from a Windows computer with a USB cable. Read INSTALL.md first.
#
#   .\Install.ps1 -Prepare    at home, with internet: gets everything ready
#   .\Install.ps1             at the frame: backs it up, installs, checks
#   .\Install.ps1 -Tour       the first checks, one question at a time
#
#   -Check    look and back up, change nothing     -Undo     return to the earlier program
#   -Restore  put back every byte of a backup      -Release  sign an update and put it online
#   -TrialRelease  offer an explicitly unverified build while beside the frame
#   -KeyBackup, -KeyRestore   the signing key, to and from a password manager
[CmdletBinding()]
param(
  [switch] $Prepare, [switch] $Check, [switch] $Tour, [switch] $Undo, [switch] $Restore, [switch] $Release, [switch] $TrialRelease,
  [switch] $KeyBackup, [switch] $KeyRestore,
  [string] $Port, [string] $Secrets, [string] $Backup, [string] $Address, [switch] $ByHand
)
$ErrorActionPreference = 'Stop'
$onWindows = $env:OS -eq 'Windows_NT'
$home_ = if ($env:GRACEFRAME_HOME) { $env:GRACEFRAME_HOME } else { Join-Path $env:LOCALAPPDATA 'GraceFrame' }
$tools = Join-Path $home_ 'python'
$python = if ($onWindows) { Join-Path $tools 'Scripts\python.exe' } else { Join-Path $tools 'bin/python' }
$wanted = Join-Path $PSScriptRoot 'tools/install/requirements.txt'
$have = Join-Path $tools 'requirements.txt'

function Stop-Kindly([string] $text) { Write-Host "`nStopped. $text" -ForegroundColor Red; exit 1 }

$action = @('Prepare','Check','Tour','Undo','Restore','Release','TrialRelease','KeyBackup','KeyRestore') | Where-Object { (Get-Variable $_ -ValueOnly) }
if (@($action).Count -gt 1) { Stop-Kindly 'Choose one thing at a time.' }
$action = if ($action) { "$action".ToLowerInvariant() } else { 'install' }

# A Python of its own, so nothing else on this computer is touched. Made once, then no internet is needed.
$ready = (Test-Path -LiteralPath $python) -and (Test-Path -LiteralPath $have) -and
  ((Get-Content -Raw -LiteralPath $have) -eq (Get-Content -Raw -LiteralPath $wanted))
if (!$ready) {
  Write-Host "`nGetting the USB tools. This happens once and needs internet."
  $base = $null
  # The tools are pinned to exact files, which exist for these versions and not yet for newer ones.
  $places = @(foreach ($v in '3.13','3.14','3.12','3.11','3.10') { ,@('py', "-$v") })
  $places += @(foreach ($v in '313','314','312','311','310') { ,@("$env:LOCALAPPDATA\Programs\Python\Python$v\python.exe") })
  $places += ,@('python') + ,@('python3')
  $find = { foreach ($try in $places) {
    if (!(Get-Command $try[0] -ErrorAction SilentlyContinue)) { continue }
    $rest = @($try | Select-Object -Skip 1)
    # The Microsoft Store placeholder also answers to "python", but it runs nothing.
    $works = $false
    try { & $try[0] @rest -c 'import sys, venv; sys.exit(not (3, 10) <= sys.version_info[:2] <= (3, 14) or sys.maxsize < 2**32 or (sys.platform == ''win32'' and ''ARM'' in sys.version))' 2>$null; $works = $LASTEXITCODE -eq 0 } catch { }
    if ($works) { return $try }
  } }
  $base = @(& $find)
  if (!$base -and $onWindows -and (Get-Command winget -ErrorAction SilentlyContinue)) {
    Write-Host 'Getting Python 3.13 first, for this account only.'
    winget install --exact --id Python.Python.3.13 --source winget --scope user --architecture x64 --silent --accept-source-agreements --accept-package-agreements
    $base = @(& $find)
  }
  if (!$base) { Stop-Kindly 'Python 3.13 (64-bit) is needed. Install it from https://www.python.org/downloads/ and run this again. Newer and older ones can stay.' }
  New-Item -ItemType Directory -Force -Path $home_ | Out-Null
  $rest = @($base | Select-Object -Skip 1)
  & $base[0] @rest -m venv --clear $tools
  if ($LASTEXITCODE -ne 0) { Stop-Kindly "Python could not make its folder at $tools." }
  & $python -m pip install --quiet --disable-pip-version-check --only-binary=:all: --no-binary=esptool --require-hashes -r $wanted
  if ($LASTEXITCODE -ne 0) { Stop-Kindly 'The USB tools could not be downloaded. Check the internet connection and run this again.' }
  Copy-Item -LiteralPath $wanted -Destination $have
}

$arguments = @('-B', (Join-Path $PSScriptRoot 'tools/install/install.py'), $action)
if ($Port) { $arguments += @('--port', $Port) }
if ($Secrets) { $arguments += @('--secrets', $Secrets) }
if ($Backup) { $arguments += @('--backup', $Backup) }
if ($Address) { $arguments += @('--address', $Address) }
if ($ByHand) { $arguments += '--by-hand' }
& $python @arguments
exit $LASTEXITCODE
