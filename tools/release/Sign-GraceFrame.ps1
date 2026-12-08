# Create the signed maintenance files locally after physical acceptance.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string] $App,
  [Parameter(Mandatory=$true)][string] $Partitions,
  [Parameter(Mandatory=$true)][string] $Acceptance,
  [Parameter(Mandatory=$true)][string] $Output,
  [string] $Build = (Join-Path $env:LOCALAPPDATA 'GraceFrame\Maintenance\release-config\build.json')
)
$ErrorActionPreference = 'Stop'
$private = Join-Path $env:LOCALAPPDATA 'GraceFrame\Maintenance'
$secure = Get-Content -LiteralPath (Join-Path $private 'signing-password.dpapi') -Raw | ConvertTo-SecureString
$prior = $env:GRACEFRAME_LOCAL_KEY_PASSWORD
$priorPythonPath = $env:PYTHONPATH
$dependencies = Join-Path $PSScriptRoot '../../build/ota/python-deps'
if (Test-Path -LiteralPath $dependencies) { $env:PYTHONPATH = (Resolve-Path -LiteralPath $dependencies).ProviderPath }
try {
  $env:GRACEFRAME_LOCAL_KEY_PASSWORD = [System.Net.NetworkCredential]::new('', $secure).Password
  & python -B (Join-Path $PSScriptRoot 'graceframe_release.py') sign --build $Build --partitions $Partitions --app $App --acceptance $Acceptance --key (Join-Path $private 'signing-key.pem') --output $Output
  if ($LASTEXITCODE -ne 0) { throw 'Signing did not complete.' }
} finally {
  $env:GRACEFRAME_LOCAL_KEY_PASSWORD = $prior
  $env:PYTHONPATH = $priorPythonPath
}
