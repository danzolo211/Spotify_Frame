# Runs the two command blocks of INSTALL.md exactly as printed, in a Windows account that has never seen the project.
# GitHub is a folder on this computer and the website is served from it, so nothing leaves and nothing real is touched.
# For the throwaway computer of .github/workflows/windows.yml only: it adds a certificate and a name to Windows.
$ErrorActionPreference = 'Stop'
if (!$env:GITHUB_ACTIONS) { throw 'Only for a throwaway computer.' }
$PSVersionTable.PSVersion.ToString()
$here = (Get-Location).Path; $work = Join-Path $env:RUNNER_TEMP 'gf'; New-Item -ItemType Directory $work | Out-Null
function Check([string] $what, $good) { if (!$good) { throw "NOT TRUE: $what" }; Write-Host "  passed: $what" -ForegroundColor Green }
$blocks = [regex]::Matches((Get-Content -Raw INSTALL.md), '(?s)```powershell\r?\n(.*?)```') | ForEach-Object { $_.Groups[1].Value }
Check 'three blocks are there' ($blocks.Count -eq 3)

# --- a GitHub and a website of its own
$far = "$work/far/danzolo211/Spotify_Frame.git"
git clone -q --bare . $far; git --git-dir $far update-ref refs/heads/main (git rev-parse HEAD); git --git-dir $far symbolic-ref HEAD refs/heads/main
Check 'the pretend GitHub has a main branch' ((git --git-dir $far rev-parse main) -eq (git rev-parse HEAD))
git config --global "url.file:///$($far.Replace('\','/')).insteadOf" 'https://github.com/danzolo211/Spotify_Frame.git'
$cert = New-SelfSignedCertificate -DnsName 'danzolo211.github.io' -CertStoreLocation Cert:\LocalMachine\My -KeyExportPolicy Exportable
Export-Certificate -Cert $cert -FilePath "$work/site.cer" | Out-Null
Import-Certificate -FilePath "$work/site.cer" -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
Export-PfxCertificate -Cert $cert -FilePath "$work/site.pfx" -Password (ConvertTo-SecureString 'x' -AsPlainText -Force) | Out-Null
openssl pkcs12 -in "$work/site.pfx" -out "$work/site.pem" -nodes -passin pass:x
Add-Content "$env:SystemRoot\System32\drivers\etc\hosts" "`r`n127.0.0.1 danzolo211.github.io"
Set-Content "$work/site.py" @'
import http.server, ssl, subprocess, sys
class Site(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        r = subprocess.run(["git", "--git-dir", sys.argv[1], "cat-file", "blob", "main:" + self.path.replace("/Spotify_Frame/", "", 1)], capture_output=True)
        self.send_response(404 if r.returncode else 200); self.send_header("Content-Length", str(len(r.stdout))); self.end_headers(); self.wfile.write(r.stdout)
    def log_message(self, *a): pass
s = http.server.ThreadingHTTPServer(("127.0.0.1", 443), Site)
c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(sys.argv[2]); s.socket = c.wrap_socket(s.socket, server_side=True); s.serve_forever()
'@
$site = Start-Process python -ArgumentList "$work/site.py", $far, "$work/site.pem" -PassThru -WindowStyle Hidden

# --- a home like his: an old project on a Desktop with a space in its path, and an unrelated secrets.h
$env:USERPROFILE = "$work\Some One"; $env:LOCALAPPDATA = "$env:USERPROFILE\AppData\Local"
$old = "$env:USERPROFILE\Desktop\Old project\Spotify_Frame"; New-Item -ItemType Directory -Force $old, $env:LOCALAPPDATA, "$env:USERPROFILE\Desktop\Other" | Out-Null
Set-Content "$old\secrets.h" "#define WIFI_SSID `"fixture-net`"`n#define SP_CLIENT_ID `"0123456789abcdef`"`n#define SP_REFRESH_TOKEN `"fixture-refresh`""
Set-Content "$env:USERPROFILE\Desktop\Other\secrets.h" '#define API "other"'

function Run([string] $block, [string[]] $answers) {
  Set-Content "$work/block.ps1" $block
  # An empty line first: this PowerShell puts an invisible mark before the first thing it pipes.
  $said = "`n" + ($answers -join "`n") + "`n" | powershell -NoProfile -ExecutionPolicy Bypass -File "$work/block.ps1" 2>&1 | ForEach-Object { "$_" } | Tee-Object -Variable all | Out-String
  Write-Host $said
  $said
}
$place = "$env:USERPROFILE\GraceFrame"
$ErrorActionPreference = 'Continue'
$said = Run $blocks[0] @('y', 'y')
Check 'a new computer: ready' ($said -match 'Ready\. At the frame')
Check 'found his settings, not the other project''s' ($said -match 'Old project')
Check 'nothing private is printed' ($said -notmatch 'fixture-refresh|0123456789abcdef')
Check 'update 3 is signed and online' ($said -match 'Update 3 is signed and online')
Check 'the key has a second home' ($said -match 'second home')
$python = & "$env:LOCALAPPDATA\GraceFrame\python\Scripts\python.exe" -c 'import sys; print(sys.version_info[:2] <= (3, 14))'
Check 'it stepped around a Python that is too new' ($python -eq 'True')
Check 'only the update was added to main' ("$(git --git-dir $far diff --name-only main~1 main)" -eq 'ota/firmware-3.bin ota/manifest.sig ota/manifest.txt')

$said = Run $blocks[0] @('n')
Check 'again: ready, and nothing new is made' (($said -match 'Ready\. At the frame') -and ($said -match 'Update 3 is signed') -and !($said -match 'second home'))
Add-Content "$place\Install.ps1" '# changed'
$said = Run $blocks[0] @('n')
Check 'a changed folder is set aside, not lost' (($said -match 'Ready\. At the frame') -and (Test-Path "$place-earlier-*\Install.ps1"))
Remove-Item -Recurse -Force $place; New-Item -ItemType Directory $place | Out-Null; Set-Content "$place\mine.txt" 'mine'
$said = Run $blocks[0] @('n')
Check 'so is another folder of the same name' (($said -match 'Ready\. At the frame') -and (Test-Path "$place-earlier-*\mine.txt"))

# --- the key, lost and brought back through the clipboard
$keys = "$env:LOCALAPPDATA\GraceFrame\Maintenance"; $before = Get-Content -Raw "$keys\signing-key.pem"
$note = "Password: " + [Net.NetworkCredential]::new('', ((Get-Content -Raw "$keys\signing-password.dpapi").Trim() | ConvertTo-SecureString)).Password + "`n" + $before
Remove-Item "$keys\*"; Set-Clipboard -Value $note
$said = Run "cd '$place'`npowershell -NoProfile -ExecutionPolicy Bypass -File .\Install.ps1 -KeyRestore" @('')
Check 'the key comes back' (($said -match 'can sign updates again') -and ((Get-Content -Raw "$keys\signing-key.pem") -eq $before))

# --- the evening, up to the point where a frame is needed
$said = Run $blocks[2] @()
Check 'the second block gets as far as the cable' (($said -match 'Looking at the frame') -and ($said -match "can't see the frame"))

$env:PATH = "$env:LOCALAPPDATA\GraceFrame\python\Scripts;$env:PATH"
foreach ($folder in 'install', 'release') { Set-Location "$here/tools/$folder"; python -B -m unittest; Check "tools/$folder tests" ($LASTEXITCODE -eq 0) }
Stop-Process $site
Write-Host "`nEverything passed on Windows." -ForegroundColor Green
exit 0
