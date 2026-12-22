# Release lifecycle verification. Never run this script on a user's machine.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:RUNNER_OS -cne 'Windows' -or $env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or
    $env:GITHUB_REPOSITORY -cne 'cuipengdba/SuiXing-Codex' -or $env:GITHUB_REF -cne 'refs/heads/main' -or
    $env:GITHUB_WORKFLOW_REF -cne 'cuipengdba/SuiXing-Codex/.github/workflows/installer.yml@refs/heads/main') {
    throw 'Only the manual installer workflow on a fresh GitHub-hosted Windows runner is allowed.'
}

$oldVersion = '0.2.0'
$version = $env:SX_VERSION
$hash = $env:SX_SHA256
$pinned = @{
    '0.2.0' = '9f6a24fbe7649416caa178ed3fe23245f4e8b4610996592312253e58d7f6556a'
    '0.7.0' = '7e32ede65ecb14d99e7e3be16cdb597b7c2f09b6e645cd11b9b2c66f796f247a'
}
if ($version -cnotmatch '\A(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,4})\z' -or
    [version]$version -lt [version]'0.7.0') {throw 'Invalid candidate version'}
if ($pinned.ContainsKey($version)) {
    if ($hash -and $hash -ne $pinned[$version]) {throw 'Pinned SHA-256 mismatch'}
    $hash = $pinned[$version]
}
if ($hash -notmatch '\A[0-9a-f]{64}\z') {throw 'Candidate requires its published SHA-256'}

$work = Join-Path $env:RUNNER_TEMP ('sx-msi-' + [guid]::NewGuid().ToString('N'))
$localData = [Environment]::GetFolderPath('LocalApplicationData')
$install = Join-Path $localData 'Programs\SuiXingCodexDesktop'
$store = Join-Path $localData 'SuixingCodexCommunity-v01'
$exe = Join-Path $install 'SuiXing.exe'
$shortcuts = @(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) '打开随行Codex.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Programs')) '打开随行Codex.lnk')
)
$upgrade = '{3471B32D-232B-4624-8606-616A78FA9634}'
Add-Type -TypeDefinition @'
using System.Text;
using System.Runtime.InteropServices;
public static class SxInstaller {
    [DllImport("msi.dll", CharSet=CharSet.Unicode)]
    public static extern uint MsiEnumRelatedProducts(string upgrade, uint reserved, uint index, StringBuilder product);
}
'@

function Get-SxProducts {
    for ($index = 0; $index -lt 16; $index++) {
        $product = [Text.StringBuilder]::new(39)
        $rc = [SxInstaller]::MsiEnumRelatedProducts($upgrade, 0, $index, $product)
        if ($rc -eq 259) {return}
        if ($rc -ne 0) {throw "Product lookup returned $rc"}
        $product.ToString()
    }
    throw 'Unexpected related products'
}

function Get-SxRelease([string]$release, [string]$digest) {
    $file = "SuiXing-Codex-$release-win-x64.msi"
    $path = Join-Path $work $file
    $url = "https://github.com/cuipengdba/SuiXing-Codex/releases/download/v$release/$file"
    curl.exe -fsSL --proto '=https' --proto-redir '=https' --retry 3 --max-time 150 -o $path $url
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $digest) {
        throw "Download verification failed for $release"
    }
    Write-Host "Verified SHA-256 for $file"
    return $path
}

function Invoke-SxInstaller([string]$action,[string]$msi) {
    if ($action -notin '/i','/x' -or (Split-Path -Parent $msi) -cne $work) {throw 'Invalid MSI operation'}
    $proc = Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -WindowStyle Hidden -Wait -PassThru -ArgumentList (
        $action + ' "' + $msi + '" /qn /norestart'
    )
    if ($proc.ExitCode -ne 0) {throw "$action failed with exit $($proc.ExitCode)"}
}

function Confirm-SxVersion([string]$expected) {
    $products = @(Get-SxProducts)
    if ($products.Count -ne 1 -or (Get-Item -LiteralPath $exe).VersionInfo.FileVersion -ne "$expected.0") {
        throw "Unexpected product count or launcher version for $expected"
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($file in $shortcuts) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf) -or $shell.CreateShortcut($file).TargetPath -ne $exe) {
            $dir = Split-Path -Parent $file
            Write-Host "Inspecting shortcut directory $(Split-Path -Leaf $dir) and target executable"
            Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -Force | ForEach-Object {
                $dest=$shell.CreateShortcut($_.FullName).TargetPath
                Write-Host "Shortcut name=$($_.Name) program=$(Split-Path -Leaf $dest) targetMatch=$($dest -eq $exe)"
            }
            throw 'Missing or invalid launcher shortcut'
        }
    }
    foreach ($name in 'server.mjs','tools\node.exe','tools\cloudflared.exe') {
        if (!(Test-Path -LiteralPath (Join-Path $install $name) -PathType Leaf)) {throw 'Incomplete install'}
    }
    if (Test-Path -LiteralPath (Join-Path $store 'host.json')) {throw 'Silent setup unexpectedly launched a service'}
    if ((Get-Content -LiteralPath $marker -Raw) -cne 'synthetic') {throw 'Personal store changed'}
    Write-Host "Verified one registered product, launcher and both shortcuts for $expected"
    return $products[0]
}

function Confirm-SxRemoved {
    if (@(Get-SxProducts).Count -ne 0) {throw 'Product remains registered'}
    foreach ($item in @($exe) + $shortcuts) {
        if (Test-Path -LiteralPath $item) {throw 'Launcher or shortcut still present'}
    }
    if ((Get-Content -LiteralPath $marker -Raw) -cne 'synthetic') {throw 'Personal store removed'}
    Write-Host 'Uninstall verified, synthetic data retained'
}

if (@(Get-SxProducts).Count -ne 0) {throw 'Runner already has an installed product'}
foreach ($item in @($install,$store) + $shortcuts) {
    if (Test-Path -LiteralPath $item) {throw 'Runner has existing application data'}
}
$null = New-Item -ItemType Directory -Path $work
$old = Get-SxRelease $oldVersion $pinned[$oldVersion]
$new = Get-SxRelease $version $hash
$null = New-Item -ItemType Directory -Path $store
$marker = Join-Path $store 'synthetic.txt'
[IO.File]::WriteAllText($marker,'synthetic')

Invoke-SxInstaller '/i' $old
$initial = Confirm-SxVersion $oldVersion
Invoke-SxInstaller '/i' $new
$updated = Confirm-SxVersion $version
if ($updated -eq $initial) {throw 'ProductCode unchanged after upgrade'}
Invoke-SxInstaller '/x' $new
Confirm-SxRemoved
Invoke-SxInstaller '/i' $old
$restored = Confirm-SxVersion $oldVersion
if ($restored -ne $initial) {throw 'Rollback product mismatch'}
Invoke-SxInstaller '/x' $old
Confirm-SxRemoved
Write-Host "Passed clean install, upgrade $oldVersion to $version, manual rollback and uninstall"
