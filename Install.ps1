# Grace Frame, from a Windows computer with a USB cable. Read INSTALL.md first.
#
#   .\Install.ps1 -Prepare    at home, with internet: gets everything ready
#   .\Install.ps1             at the frame: backs it up, installs, checks
#   .\Install.ps1 -Tour       the first checks, one question at a time
#
#   -Check    look and back up, change nothing     -Undo     return to the earlier program
#   -Restore  put back every byte of a backup      -Release  sign an update for the air
[CmdletBinding()]
param(
  [switch] $Prepare, [switch] $Check, [switch] $Tour, [switch] $Undo, [switch] $Restore, [switch] $Release,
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

$action = @('Prepare','Check','Tour','Undo','Restore','Release') | Where-Object { (Get-Variable $_ -ValueOnly) }
if (@($action).Count -gt 1) { Stop-Kindly 'Choose one thing at a time.' }
$action = if ($action) { "$action".ToLowerInvariant() } else { 'install' }

# A Python of its own, so nothing else on this computer is touched. Made once, then no internet is needed.
$ready = (Test-Path -LiteralPath $python) -and (Test-Path -LiteralPath $have) -and
  ((Get-Content -Raw -LiteralPath $have) -eq (Get-Content -Raw -LiteralPath $wanted))
if (!$ready) {
  Write-Host "`nGetting the USB tools. This happens once and needs internet."
  $base = $null
  foreach ($try in @(@('py','-3'), @('python'), @('python3'))) {
    if (!(Get-Command $try[0] -ErrorAction SilentlyContinue)) { continue }
    $rest = @($try | Select-Object -Skip 1)
    # The Microsoft Store placeholder also answers to "python", but it runs nothing.
    $works = $false
    try { & $try[0] @rest -c 'import sys, venv; sys.exit(sys.version_info < (3, 10))' 2>$null; $works = $LASTEXITCODE -eq 0 } catch { }
    if ($works) { $base = $try; break }
  }
  if (!$base) { Stop-Kindly 'Python 3.10 or newer is needed. Install it from https://www.python.org/downloads/ and run this again.' }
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
