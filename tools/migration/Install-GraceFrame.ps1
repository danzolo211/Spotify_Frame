# GraceFrame Windows installer. Generate the packaged copy with package_installer.py.
[CmdletBinding(DefaultParameterSetName='Install')]
param(
  [Parameter(ParameterSetName='Verify', Mandatory=$true)][switch] $VerifyPackage,
  [Parameter(ParameterSetName='Preflight', Mandatory=$true)][switch] $Preflight,
  [Parameter(ParameterSetName='Recovery', Mandatory=$true)][string] $Recover,
  [Parameter(ParameterSetName='Recovery')][switch] $Full,
  [switch] $RomMode,
  [string] $FrameAddress = 'graceframe.local'
)

$ErrorActionPreference = 'Stop'
$payloadHash = '__ZIP_SHA256__'
if ($payloadHash -notmatch '^[a-f0-9]{64}$') {
  throw 'Run the generated private installer from GraceFrame\Maintenance under LocalAppData.'
}
if ($env:OS -ne 'Windows_NT' -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
  throw 'This package requires x64 Windows.'
}
$private = Join-Path $env:LOCALAPPDATA 'GraceFrame'
$recoveryRoot = Join-Path $private 'Recovery'
if ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($private)).AvailableFreeSpace -lt 120MB) {
  throw 'GraceFrame needs at least 120 MiB free on the LocalAppData drive.'
}
if (!$VerifyPackage) {
  $ports = @(Get-PnpDevice -PresentOnly -Class Ports | Where-Object {
    $_.Status -eq 'OK' -and
    $_.InstanceId -match '^USB\\VID_303A&PID_1001(?:&MI_[0-9A-F]{2})?\\[^\\\s]+$' -and
    $_.FriendlyName -match '\(COM(?:[1-9][0-9]{0,2})\)$' -and
    $_.FriendlyName -notmatch '\(COM3\)$'
  })
  if ($ports.Count -ne 1) {
    throw 'Connect only GraceFrame on its native ESP32 USB port. A unique compatible COM port is required. COM3 is excluded.'
  }
  $port = [regex]::Match($ports[0].FriendlyName, '\((COM[0-9]+)\)$').Groups[1].Value
  $deviceId = $ports[0].InstanceId
}
$base64 = @'
__ZIP_BASE64__
'@
$payload = [Convert]::FromBase64String($base64)
$sha = [Security.Cryptography.SHA256]::Create()
try {
  $digest = [BitConverter]::ToString($sha.ComputeHash($payload)).Replace('-','').ToLowerInvariant()
} finally { $sha.Dispose() }
if ($digest -ne $payloadHash) { throw 'Installer payload integrity check failed.' }

New-Item -ItemType Directory -Path $private -Force | Out-Null
if ($Recover) {
  $recovery = (Resolve-Path -LiteralPath $Recover).ProviderPath
} elseif (!$VerifyPackage) {
  New-Item -ItemType Directory -Path $recoveryRoot -Force | Out-Null
  $stamp = Get-Date -Format yyyyMMdd-HHmmss
  $suffix = [Guid]::NewGuid().ToString('N').Substring(0,8)
  $recovery = Join-Path $recoveryRoot "GraceFrame-$stamp-$suffix.zip"
}

$work = Join-Path $private ('installer-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [IO.Compression.ZipArchive]::new([IO.MemoryStream]::new($payload))
  try {
    $prefix = [IO.Path]::GetFullPath($work).TrimEnd('\') + '\'
    $expanded = [long]0
    foreach ($entry in $archive.Entries) {
      $name = $entry.FullName
      $path = [IO.Path]::GetFullPath([IO.Path]::Combine($prefix, $name))
      $expanded += $entry.Length
      if (!$path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or
          $name -match '\\|:|(^|/)\.\.(/|$)' -or $expanded -gt 100MB) {
        throw 'Invalid installer archive entry.'
      }
    }
    [IO.Compression.ZipFileExtensions]::ExtractToDirectory($archive, $work)
  } finally { $archive.Dispose() }

  $action = 'install'
  if ($VerifyPackage) { $action = 'verify' }
  elseif ($Preflight) { $action = 'preflight' }
  elseif ($Recover -and $Full) { $action = 'restore' }
  elseif ($Recover) { $action = 'rollback' }

  $arguments = @('-I', '-B', (Join-Path $work 'install.py'), $action)
  if (!$VerifyPackage) {
    $arguments += @('--port', $port, '--usb-instance', $deviceId,
      '--recovery', $recovery, '--address', $FrameAddress)
    if ($RomMode) { $arguments += '--rom-mode' }
  }
  & (Join-Path $work 'python.exe') @arguments
  $result = $LASTEXITCODE
  if ($result -ne 0 -and $result -ne 2) { throw "GraceFrame stopped with exit code $result." }
  if ($action -eq 'install' -and $result -eq 2) {
    Write-Warning 'USB readback passed. Post-install diagnostics need attention before physical acceptance.'
  }
} finally {
  $cleanup = (Resolve-Path -LiteralPath $work).ProviderPath
  $expectedParent = (Resolve-Path -LiteralPath $private).ProviderPath
  $leaf = Split-Path $cleanup -Leaf
  if ((Split-Path $cleanup -Parent) -eq $expectedParent -and $leaf -match '^installer-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $cleanup -Recurse -Force
  }
}
exit $result
