# Optional remote access. This command downloads the client but never opens a tunnel.
$ErrorActionPreference = 'Stop'
# npm can pass a PowerShell 7 module path into Windows PowerShell 5.1.
# Load verification cmdlets from this PowerShell process's own system modules.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$version = '2026.12.2'
$sha256 = '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'
$url = "https://github.com/cloudflare/cloudflared/releases/download/$version/cloudflared-windows-amd64.exe"
$folder = Join-Path (Split-Path -Parent $PSScriptRoot) 'tools'
if (-not [Environment]::Is64BitOperatingSystem) { throw 'Windows x64 is required.' }
if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder | Out-Null }
if ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing linked tools directory.' }
$dest = Join-Path $folder 'cloudflared.exe'
function Test-SuiXingClient([string]$file) {
  if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $sha256) { throw 'Unexpected cloudflared checksum.' }
  $signature = Get-AuthenticodeSignature -LiteralPath $file
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Cloudflare, Inc\.') {
    throw 'Cannot verify the Cloudflare publisher. No installation performed.'
  }
}
if (Test-Path -LiteralPath $dest) {
  Test-SuiXingClient $dest
  Write-Output 'The pinned cloudflared executable is installed and verified.'
  exit 0
}
$tmp = Join-Path $folder ('download-' + [Guid]::NewGuid().ToString('N') + '.exe')
try {
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $tmp -TimeoutSec 180
  Test-SuiXingClient $tmp
  Move-Item -LiteralPath $tmp -Destination $dest
  Write-Output 'Verified and installed cloudflared. Remote access stays off until enabled on the computer.'
} finally {
  if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp }
}
