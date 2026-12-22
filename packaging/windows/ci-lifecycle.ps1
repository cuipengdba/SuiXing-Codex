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
    '4.1.1' = '2a1f9f92a04ed842175efcc0db79f30b4e6639abb2bfcbd5a31d81cf8f7e5ef3'
    '4.1.0' = '9df5925533da40746fed8a190bfc6e38d8f6e60c99021337c5f6fc18182afe5c'
    '4.0.0' = 'c020ebade7d15de07ec25ae6d9c0a7310bb2801b483a07656b10c739896cd6d5'
    '3.0.0' = '64cd7ec67092e4523f74691575ba1a4185a18d0f59560e4aa06bff9526265228'
    '2.0.0' = '1450fea1a6b42f197c3e9b0e08cfb58fbc4bb63065c6a1756b3256c170bf5a3b'
    '1.0.0' = 'c20b354121e0f4354c742901152268fb09f7cd2255bcf8e7b7148d2211f2b733'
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
$withStartup = [version]$version -ge [version]'4.2.0'
$runKey = 'HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run'
$runName = 'SuiXingCodexDesktop'
$shortcuts = @(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) '打开随行Codex.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Programs')) '打开随行Codex.lnk')
)
$upgrade = '{3471B32D-232B-4624-8606-616A78FA9634}'
Add-Type -TypeDefinition @'
using System.Text;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class SxInstaller {
    [DllImport("msi.dll", CharSet=CharSet.Unicode)]
    public static extern uint MsiEnumRelatedProducts(string upgrade, uint reserved, uint index, StringBuilder product);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, uint length, uint flags);

    // The first IShellLinkW method is sufficient to read an existing Unicode
    // shortcut. Never call Resolve, launch the target, or repair the shortcut.
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ILinkW {
        [PreserveSig] int GetPath([Out,MarshalAs(UnmanagedType.LPWStr)] StringBuilder path,
                                  int count, System.IntPtr findData, uint flags);
    }
    public static string GetLinkTarget(string path) {
        object link = System.Activator.CreateInstance(System.Type.GetTypeFromCLSID(
            new System.Guid("00021401-0000-0000-C000-000000000046")));
        try {
            ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Load(path, 0);
            var target = new StringBuilder(32768);
            int result = ((ILinkW)link).GetPath(target, target.Capacity, System.IntPtr.Zero, 4);
            if (result < 0) Marshal.ThrowExceptionForHR(result);
            return target.ToString();
        } finally { Marshal.FinalReleaseComObject(link); }
    }
}
'@

function Get-SxCanonicalFile([string]$file) {
    if ([string]::IsNullOrWhiteSpace($file)) {return $null}
    $file = [Environment]::ExpandEnvironmentVariables($file.Trim().Trim('"'))
    if ($file -notmatch '^[a-z]:\\' -or !(Test-Path -LiteralPath $file -PathType Leaf)) {return $null}
    $stream = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite')
    try {
        $buffer = [Text.StringBuilder]::new(32768)
        $length = [SxInstaller]::GetFinalPathNameByHandle($stream.SafeFileHandle, $buffer, $buffer.Capacity, 0)
        if ($length -lt 1 -or $length -ge $buffer.Capacity) {throw 'Path normalization failed'}
        return $buffer.ToString()
    } finally { $stream.Dispose() }
}

function Confirm-SxShortcut([string]$file,[string]$expectedPath) {
    $dir = [IO.Path]::GetDirectoryName($file)
    $name = [IO.Path]::GetFileName($file)
    $label = [IO.Path]::GetFileName($dir)
    $exists = Test-Path -LiteralPath $file -PathType Leaf
    $checks = @()
    if ($exists) {
        $item = $null
        try {
            $shell = New-Object -ComObject Shell.Application
            $folder = $shell.NameSpace($dir)
            $item = $folder.ParseName($name)
        } catch { $checks += 'Shell.Application:unavailable' }
        foreach ($reader in 'GetLink','ExtendedProperty','IShellLinkW') {
            try {
                $target = switch ($reader) {
                    'GetLink' { $item.GetLink.Path }
                    'ExtendedProperty' { $item.ExtendedProperty('System.Link.TargetParsingPath') }
                    'IShellLinkW' { [SxInstaller]::GetLinkTarget($file) }
                }
                if ([string]::IsNullOrWhiteSpace($target)) { $checks += "$reader=empty"; continue }
                $canonical = Get-SxCanonicalFile $target
                if ($canonical -and $canonical -eq $expectedPath) {
                    Write-Host "Verified $label shortcut via $reader"
                    return
                }
                $checks += "$reader=$([IO.Path]::GetFileName($target)),resolved=$([bool]$canonical)"
            } catch { $checks += "$reader=$($_.Exception.GetType().Name)" }
        }
    }
    Write-Host "Shortcut check failed in $label, expected=$name, exists=$exists. $($checks -join '; ')"
    Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -File -Force -ErrorAction SilentlyContinue |
        Where-Object Name -Like '*Codex*' | ForEach-Object {Write-Host "Found $($_.Name)"}
    throw 'Missing shortcut or incorrect installed launcher target'
}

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

function Invoke-SxStartup([ValidateSet('--startup-status','--startup-on','--startup-off','--background')][string]$action,[int]$expected=0) {
    # Never -Wait for the descendants of a logon launcher. The server should outlive it.
    $p = Start-Process -FilePath $exe -WorkingDirectory $install -ArgumentList $action -WindowStyle Hidden -PassThru
    if (!$p.WaitForExit(55000) -or $p.ExitCode -ne $expected) {
        throw "Unexpected launcher result for $action (wanted $expected, got $($p.ExitCode))"
    }
}

function Confirm-SxLogon {
    $hostFile = Join-Path $store 'host.json'
    Invoke-SxStartup '--startup-status' 10
    Invoke-SxStartup '--background' 10
    if (Test-Path -LiteralPath $hostFile) {throw 'Started after opt-out'}
    Invoke-SxStartup '--startup-on'
    Invoke-SxStartup '--startup-status'
    $registered = [Microsoft.Win32.Registry]::GetValue($runKey,$runName,$null)
    if ($registered -cne ('"' + $exe + '" --background')) {throw 'Unexpected startup command'}
    Invoke-SxStartup '--startup-off'
    Invoke-SxStartup '--startup-status' 10
    if ($null -ne [Microsoft.Win32.Registry]::GetValue($runKey,$runName,$null)) {throw 'Opt-out failed'}
    Invoke-SxStartup '--startup-on'

    # This workflow is restricted to empty hosted runners. Nothing is paired
    # and no authentication, model or remote access is needed for this check.
    Invoke-SxStartup '--background'
    $instance = Get-Content -LiteralPath $hostFile -Raw | ConvertFrom-Json
    $child = Get-Process -Id $instance.pid
    if ($child.Path -ne (Join-Path $install 'tools\node.exe') -or
        $instance.instance -cnotmatch '^[a-f0-9]{32}$' -or $instance.port -lt 1024 -or $instance.port -gt 65535) {
        throw 'Unexpected background process'
    }
    Invoke-SxStartup '--background'
    $second = Get-Content -LiteralPath $hostFile -Raw | ConvertFrom-Json
    if ($second.instance -cne $instance.instance -or $second.pid -ne $instance.pid -or
        @(Get-ChildItem -LiteralPath $store -Filter 'open-*.key').Count) {
        throw 'Duplicate process or unexpected logon ticket'
    }
    $origin = "http://127.0.0.1:$($instance.port)"
    $params = @{Headers=@{'X-Panel'='1';Origin=$origin};NoProxy=$true;MaximumRedirection=0;TimeoutSec=10}
    if ((Invoke-RestMethod -Uri "$origin/_local/instance" @params).instance -cne $instance.instance) {
        throw 'Background identity mismatch'
    }
    $key = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
    $file = Join-Path $store "open-$($instance.instance).key"
    $stream = [IO.File]::Open($file,'CreateNew','Write','None')
    try { $stream.Write([Text.Encoding]::ASCII.GetBytes($key)) } finally { $stream.Dispose() }
    $params.WebSession = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
    $null = Invoke-RestMethod -Uri "$origin/unlock" -Method Post -ContentType 'application/json' -Body (@{key=$key} | ConvertTo-Json) @params
    $state = Invoke-RestMethod -Uri "$origin/admin/status" @params
    if ($state.network -ne 'local' -or $state.devices.Count -or $state.publicUrl) {throw 'Unexpected mobile access'}
    $null = Invoke-RestMethod -Uri "$origin/admin/shutdown" -Method Post -ContentType 'application/json' -Body '{}' @params
    if (!$child.WaitForExit(15000) -or (Test-Path -LiteralPath $hostFile)) {throw 'Background server did not stop'}
    Invoke-SxStartup '--startup-status'
    Write-Host 'Verified opt-in, opt-out, silent logon, instance reuse, and independent shutdown'
}

function Confirm-SxVersion([string]$expected) {
    $products = @(Get-SxProducts)
    if ($products.Count -ne 1 -or (Get-Item -LiteralPath $exe).VersionInfo.FileVersion -ne "$expected.0") {
        throw "Unexpected product count or launcher version for $expected"
    }
    $expectedPath = Get-SxCanonicalFile $exe
    if (!$expectedPath) {throw 'Cannot normalize installed launcher'}
    foreach ($file in $shortcuts) { Confirm-SxShortcut $file $expectedPath }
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
    if ($withStartup -and $null -ne [Microsoft.Win32.Registry]::GetValue($runKey,$runName,$null)) {
        throw 'Logon item remains after uninstall'
    }
    Write-Host 'Uninstall verified, synthetic data retained'
}

if (@(Get-SxProducts).Count -ne 0) {throw 'Runner already has an installed product'}
if ($withStartup -and $null -ne [Microsoft.Win32.Registry]::GetValue($runKey,$runName,$null)) {
    throw 'Runner already has a logon item'
}
foreach ($item in @($install,$store) + $shortcuts) {
    if (Test-Path -LiteralPath $item) {throw 'Runner has existing application data'}
}
$null = New-Item -ItemType Directory -Path $work
if ([version]$version -ge [version]'2.0.0') { $oldVersion = '1.0.0' }
if ([version]$version -ge [version]'3.0.0') { $oldVersion = '2.0.0' }
if ([version]$version -ge [version]'4.0.0') { $oldVersion = '3.0.0' }
if ([version]$version -ge [version]'4.1.0') { $oldVersion = '4.0.0' }
if ([version]$version -ge [version]'4.1.1') { $oldVersion = '4.1.0' }
if ($withStartup) { $oldVersion = '4.1.1' }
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
if ($withStartup) { Confirm-SxLogon }
Invoke-SxInstaller '/x' $new
Confirm-SxRemoved
Invoke-SxInstaller '/i' $old
$restored = Confirm-SxVersion $oldVersion
if ($restored -ne $initial) {throw 'Rollback product mismatch'}
Invoke-SxInstaller '/x' $old
Confirm-SxRemoved
Write-Host "Passed clean install, upgrade $oldVersion to $version, manual rollback and uninstall"
