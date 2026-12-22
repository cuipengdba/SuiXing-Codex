"""Build and inspect SuiXing-Codex Windows MSI files without installing them."""
import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import uuid
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent.parent
UPGRADE = uuid.UUID("3471B32D-232B-4624-8606-616A78FA9634")
NODE = "24.24.0"
CLOUD = "2026.12.2"
WIX = "wix314-binaries.zip"
DEPENDENCIES = {
    WIX: ("https://github.com/wixtoolset/wix3/releases/download/wix3141rtm/" + WIX,
          "6ac824e1642d6f7277d0ed7ea09411a508f6116ba6fae0aa5f2c7daa2ff43d31"),
    "node.exe": (f"https://nodejs.org/dist/v{NODE}/win-x64/node.exe",
                 "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e"),
    "node-LICENSE.txt": (f"https://raw.githubusercontent.com/nodejs/node/v{NODE}/LICENSE",
                         "0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b"),
    "cloudflared.exe": (f"https://github.com/cloudflare/cloudflared/releases/download/{CLOUD}/cloudflared-windows-amd64.exe",
                        "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264"),
    "cloudflared-LICENSE.txt": (f"https://raw.githubusercontent.com/cloudflare/cloudflared/{CLOUD}/LICENSE",
                                "58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd")
}
ASSETS = ("public", "public-v2", "admin", "admin-v2")
PRIVATE = re.compile(
    rb"(?i)(?:[a-z]:[\\/]users[\\/](?!public[\\/])|"
    rb"\b(?:gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|sk-(?:proj-)?[a-z0-9_-]{24,})|"
    rb"-----BEGIN [A-Z ]*PRIVATE KEY-----|[a-z0-9-]+\.trycloudflare\.com\b|#pair=[a-z0-9_-]{24,})"
)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def write(path, text, encoding='utf-8'):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode(encoding))


def read(path):
    return path.read_text(encoding='utf-8-sig')


def run(cwd, *cmd, **kw):
    return subprocess.run([str(c) for c in cmd], cwd=str(cwd), check=True, **kw)


def powershell(cwd, code, **env):
    exe = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    run(cwd, exe, '-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference='Stop'; $env:PSModulePath=Join-Path $PSHOME Modules; " + code,
        env={**os.environ, **env})


def check_version(manifest, lock):
    version = manifest['version']
    require(re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', version, re.ASCII),
            "Use a numeric MSI version, e.g. 0.2.0")
    parts = tuple(map(int, version.split('.')))
    require(parts >= (0, 2, 0) and all(x <= 255 for x in parts[:2]) and parts[2] <= 65534,
            "MSI version outside the supported range")
    require(manifest['name'] == 'suixing-codex' == lock['name'] and
            version == lock['version'] == lock['packages']['']['version'] and
            manifest['dependencies'] == lock['packages']['']['dependencies'], "Stale package lock")
    return version


def extract(archive, target):
    with zipfile.ZipFile(archive) as z:
        for entry in z.infolist():
            name = entry.filename.replace('\\', '/')
            require(not name.startswith('/') and ':' not in name and '..' not in name.split('/') and
                    not stat.S_ISLNK(entry.external_attr >> 16), "Unsafe archive member")
        z.extractall(target)


def git_source(repo, ref, tmp):
    revision = run(repo, 'git.exe', 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}',
                   stdout=subprocess.PIPE).stdout.decode('ascii').strip()
    require(re.fullmatch('[a-f0-9]{40,64}', revision), 'Invalid revision')
    run(repo, 'git.exe', 'archive', '--format=zip', '--output', tmp / 'tree.zip', revision)
    extract(tmp / 'tree.zip', tmp / 'src')
    return tmp / 'src', revision


def fetch(cache, tmp, offline):
    for name, (url, pinned) in DEPENDENCIES.items():
        path = cache / name
        if not path.exists():
            require(not offline, 'Missing cached asset: ' + name)
            part = tmp / name
            run(tmp, 'curl.exe', '-fsSL', '--retry', '3', '--max-time', '360', '--proto', '=https',
                '--proto-redir', '=https', '-o', part, url)
            require(digest(part) == pinned, "Download checksum mismatch: " + name)
            part.replace(path)
        require(digest(path) == pinned, "Cache checksum mismatch: " + name)
        if name == WIX:
            extract(path, tmp / 'wix')
        else:
            folder = tmp / 'stage' / ('tools' if name.endswith('.exe') else 'licenses')
            folder.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, folder / name)
            require(digest(folder / name) == pinned, "Copy checksum mismatch: " + name)
    powershell(tmp, r"""
        $publishers = @{'node.exe'='OpenJS Foundation'; 'cloudflared.exe'='Cloudflare, Inc.'}
        foreach($name in $publishers.Keys) {
            $sig = Get-AuthenticodeSignature -LiteralPath (Join-Path 'stage\tools' $name)
            if ($sig.Status -ne 'Valid' -or !$sig.SignerCertificate.Subject.Contains($publishers[$name])) {
                throw "Invalid publisher signature for $name"
            }
        }
    """)


def source_files(src):
    for name in ('server.mjs', 'LICENSE', 'NOTICE', 'public/icon-512.png',
                 'public-v2/index.html', 'admin-v2/index.html'):
        require((src / name).is_file(), 'Missing app file: ' + name)
    paths = [src / 'LICENSE', src / 'NOTICE'] + list(src.glob('*.mjs'))
    for folder in ASSETS:
        for path in (src / folder).rglob('*'):
            if path.is_file() and path.suffix in ('.css', '.html', '.js', '.mjs', '.webmanifest', '.png'):
                if path.suffix == '.png':
                    require(folder == 'public' and path.name in ('icon-180.png', 'icon-192.png', 'icon-512.png'),
                            "Unexpected image in package")
                paths.append(path)
    for path in sorted(paths):
        rel = path.relative_to(src)
        require(path.resolve(strict=True) == src / rel and
                all(re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9_.-]*', part) for part in rel.parts),
                'Unexpected file or redirect in app tree')
        require(path.suffix == '.png' or not PRIVATE.search(path.read_bytes()),
                'Possible local path, token or private host in ' + rel.as_posix())
        yield rel


def install_npm(src, tmp, lock, offline):
    npm = tmp / 'npm'
    npm.mkdir()
    for name in ('package.json', 'package-lock.json'):
        shutil.copyfile(src / name, npm / name)
    for entry, item in lock['packages'].items():
        if not entry:
            continue
        require(re.fullmatch(r'node_modules/[a-zA-Z0-9_.-]+', entry) and
                entry.split('/')[-1] not in ['.', '..'] and
                item.get('resolved', '').startswith('https://registry.npmjs.org/') and
                item.get('integrity', '').startswith('sha512-'), 'Unknown npm dependency format')
    command = shutil.which('npm.cmd')
    require(command, 'Install Node.js with npm on the build host')
    run(npm, command, 'ci', '--omit=dev', '--ignore-scripts', '--no-bin-links', '--no-audit', '--no-fund',
        '--offline' if offline else '--prefer-offline')
    stage, notices, packages = tmp / 'stage', [], []
    for entry, item in sorted(lock['packages'].items()):
        if not entry or item.get('dev'):
            continue
        directory = npm / entry
        pkg = json.loads(read(directory / 'package.json'))
        require(pkg['name'] == directory.name and pkg['version'] == item['version'], 'Unexpected package')
        license_files = []
        for path in sorted(directory.rglob('*')):
            rel = path.relative_to(directory)
            if (not path.is_file() or any(s.startswith('.') or s in ('node_modules', 'test', 'tests', 'coverage',
                    'bin', 'example', 'examples', 'docs') for s in rel.parts)):
                continue
            if re.match('^(licen[cs]e|copying|notice)([.-]|$)', path.name, re.I):
                license_files.append(read(path))
            elif path.suffix not in ('.js', '.json', '.cjs', '.mjs'):
                continue
            dest = stage / entry / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest)
        require(license_files, 'Review missing license: ' + directory.name)
        packages.append(dict(name=pkg['name'], version=pkg['version'], license=pkg['license'],
                             integrity=item['integrity'], url=item['resolved']))
        notices.append(pkg['name'] + ' ' + pkg['version'] + '\n\n' + '\n'.join(license_files))
    write(stage / 'licenses/THIRD-PARTY-npm.txt', '\n\n'.join(notices))
    shutil.copyfile(npm / 'package-lock.json', stage / 'licenses/package-lock.json')
    return packages


def make_icon(tmp):
    powershell(tmp, r"""
        Add-Type -AssemblyName System.Drawing
        $src = [Drawing.Image]::FromFile((Resolve-Path 'stage\public\icon-512.png'))
        try {
            foreach ($size in 16,32,48,64,128,256) {
                $bitmap = [Drawing.Bitmap]::new($src, $size, $size)
                try { $bitmap.Save((Join-Path $pwd "build\$size.png"), [Drawing.Imaging.ImageFormat]::Png) }
                finally { $bitmap.Dispose() }
            }
        } finally { $src.Dispose() }
    """)
    sizes = (16, 32, 48, 64, 128, 256)
    header = struct.pack('<HHH', 0, 1, len(sizes))
    data = b''
    for size in sizes:
        image = (tmp / f'build/{size}.png').read_bytes()
        header += struct.pack('<BBBBHHII', size % 256, size % 256, 0, 0, 1, 32, len(image),
                              6 + 16 * len(sizes) + len(data))
        data += image
    (tmp / 'build/app.ico').write_bytes(header + data)


def prepare(src, tmp, version, signed=False):
    stage = tmp / 'stage'
    (tmp / 'build').mkdir()
    for rel in source_files(src):
        dest = stage / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src / rel, dest)
    make_icon(tmp)
    templates = src / 'packaging/windows'
    guide = read(templates / 'guide.txt')
    launcher = read(templates / 'Launcher.cs')
    require(guide.count('@VERSION@') >= 2 and launcher.count('"0.0.0.0"') == 2, 'Stale installer template')
    if signed:
        guide = guide.replace('此安装包没有发布者数字签名。', '请核对安装包的发布者数字签名。')
    write(stage / '使用说明.txt', guide.replace('@VERSION@', version).replace('\n', '\r\n'), 'utf-16')
    write(tmp / 'build/Launcher.cs', launcher.replace('"0.0.0.0"', f'"{version}.0"'))
    notice = f'SuiXing-Codex {version}\n\n' + read(stage / 'NOTICE')
    notice += '\nThis Windows installer bundles the following unmodified executables.\n'
    for key, title in [('node.exe', 'Node.js v' + NODE), ('cloudflared.exe', 'Cloudflare cloudflared ' + CLOUD)]:
        url, sha = DEPENDENCIES[key]
        notice += f'\n{title}\n{url}\nSHA-256 {sha}\nSee {key[:-4]}-LICENSE.txt.\n'
    notice += '\nCloudflared is copyright Cloudflare, Inc. and contributors, licensed under Apache-2.0.\n'
    notice += 'For npm package licenses see THIRD-PARTY-npm.txt and package-lock.json.\n'
    write(stage / 'licenses/NOTICE.txt', notice)
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    run(tmp, compiler, '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/debug-', '/codepage:65001',
        '/reference:System.Web.Extensions.dll', '/reference:System.Windows.Forms.dll',
        r'/win32icon:build\app.ico', r'/out:stage\SuiXing.exe', r'build\Launcher.cs')
    run(stage, stage / 'tools/node.exe', '-e',
        "require('qrcode').toBuffer('test').then(b=>{if(b[0]!==137)process.exit(1)})")


def sign(tmp, target, thumbprint):
    if not thumbprint:
        return
    require(re.fullmatch('[0-9a-fA-F]{40}', thumbprint), 'Invalid certificate thumbprint')
    powershell(tmp, r"""
        $cert = Get-Item -LiteralPath "Cert:\CurrentUser\My\$env:SX_CERT"
        if (!$cert.HasPrivateKey) { throw "Missing signing key" }
        $sig = Set-AuthenticodeSignature -LiteralPath $env:SX_TARGET -Certificate $cert -HashAlgorithm SHA256
        if ($sig.Status -ne 'Valid' -or (Get-AuthenticodeSignature -LiteralPath $env:SX_TARGET).Status -ne 'Valid') {
            throw "Code signing failed"
        }
    """, SX_CERT=thumbprint, SX_TARGET=str(target))


def compile_msi(src, tmp, version, name, thumbprint):
    sign(tmp, tmp / 'stage/SuiXing.exe', thumbprint)
    run(tmp, sys.executable, src / 'packaging/windows/makewxs.py', version)
    wix = tmp / 'wix'
    msi = tmp / 'build' / (name + '.msi')
    run(tmp, wix / 'candle.exe', '-nologo', '-out', 'build/product.wixobj', 'build/product.wxs')
    run(tmp, wix / 'light.exe', '-nologo', '-spdb', '-cultures:zh-cn', '-ext', wix / 'WixUIExtension.dll',
        '-sice:ICE91', '-out', msi, 'build/product.wixobj')
    sign(tmp, msi, thumbprint)
    run(tmp, wix / 'dark.exe', '-nologo', '-x', 'expanded', msi, '-o', 'build/review.wxs')
    return msi


def verify(tmp, version, msi):
    tree = ET.parse(tmp / 'build/review.wxs')
    product = tree.find('{*}Product')
    expected = uuid.uuid5(UPGRADE, 'release:' + version)
    require(product.get('Version') == version and uuid.UUID(product.get('Id')) == expected and
            uuid.UUID(product.get('UpgradeCode')) == UPGRADE, 'Unexpected product metadata')
    package = product.find('{*}Package')
    require(package.get('Platform') == 'x64' and package.get('InstallPrivileges') == 'limited' and
            product.find(".//{*}Property[@Id='ALLUSERS']") is None, 'Wrong architecture or scope')
    require(product.find('{*}MajorUpgrade') is not None, 'Missing major upgrade')
    # dark can omit or infer the display value of Schedule. Read the actual MSI transaction order.
    powershell(tmp, """
        $wi = New-Object -ComObject WindowsInstaller.Installer
        $db = $wi.OpenDatabase($env:SX_MSI, 0)
        $query = $db.OpenView('SELECT `Action`,`Sequence`,`Condition` FROM `InstallExecuteSequence`')
        $query.Execute()
        $sequence = @{}
        while ($row = $query.Fetch()) {
            $sequence[$row.StringData(1)] = $row.IntegerData(2)
            if ($row.StringData(1) -ceq 'RemoveUserStartup' -and
                $row.StringData(3) -cne 'Installed AND REMOVE="ALL" AND NOT UPGRADINGPRODUCTCODE') {
                throw 'Startup cleanup must run on explicit uninstall only'
            }
        }
        $query.Close()
        if ($sequence.InstallInitialize -lt 1 -or $sequence.RemoveExistingProducts -le $sequence.InstallInitialize -or
            $sequence.RemoveExistingProducts -ge $sequence.InstallFiles) { throw 'Upgrade rollback missing' }
        if ($env:SX_STARTUP -eq '1' -and
            ($sequence.RemoveUserStartup -le $sequence.InstallInitialize -or
             $sequence.RemoveUserStartup -ge $sequence.RemoveFiles)) { throw 'Missing startup cleanup' }
    """, SX_MSI=str(msi), SX_STARTUP='1' if tuple(map(int, version.split('.'))) >= (4, 2, 0) else '0')
    shortcuts = product.findall('.//{*}Shortcut')
    require(len(shortcuts) == 2 and all(x.get('Target') == '[#LauncherFile]' for x in shortcuts),
            'Unexpected shortcuts')
    actions = product.findall('{*}CustomAction')
    expected_actions = {'LaunchPanel': ''}
    if tuple(map(int, version.split('.'))) >= (4, 2, 0):
        expected_actions['RemoveUserStartup'] = '--startup-off'
    require(len(actions) == len(expected_actions) and all(a.get('FileKey') == 'LauncherFile' for a in actions)
            and {a.get('Id'): a.get('ExeCommand', '') for a in actions} == expected_actions,
            'Unexpected custom action')
    manifest = json.loads(read(tmp / 'build/manifest.json'))
    payload = tmp / 'expanded/File'
    require(set(manifest) == {p.name for p in payload.iterdir()} ==
            {f.get('Id') for f in product.findall('.//{*}File')}, 'Unexpected MSI contents')
    stage = tmp / 'stage'
    require(set(manifest.values()) == {p.relative_to(stage).as_posix() for p in stage.rglob('*') if p.is_file()},
            'Staged file missing from payload')
    require({n for n in manifest.values() if n.lower().endswith('.exe')} ==
            {'tools/node.exe', 'tools/cloudflared.exe', 'SuiXing.exe'}, 'Unexpected executable')
    for key, relative in manifest.items():
        require(digest(payload / key) == digest(stage / relative), 'Byte mismatch: ' + relative)
    print('Verified MSI metadata and', len(manifest), 'file hashes. ProductCode', str(expected).upper())
    return expected


def publish(tmp, out, version, name, msi, packages, commit, product, signed):
    bundle = tmp / 'deliver'
    bundle.mkdir()
    report = dict(version=version, commit=commit, productCode=str(product), upgradeCode=str(UPGRADE),
                  signed=bool(signed), node=NODE, cloudflared=CLOUD, dependencies=[
                      dict(name=k, url=v[0], sha256=v[1], buildOnly=k == WIX) for k, v in DEPENDENCIES.items()
                  ], npm=packages)
    info = bundle / 'dependencies.json'
    write(info, json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    shutil.copyfile(msi, bundle / msi.name)
    shutil.copyfile(tmp / 'stage/使用说明.txt', bundle / '安装与使用说明.txt')
    checksum = bundle / 'SHA256SUMS.txt'
    write(checksum, f'{digest(msi)}  {msi.name}\n{digest(info)}  {info.name}\n', 'ascii')
    zip_path = bundle / (name + '.zip')
    with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_STORED) as z:
        for p in sorted(bundle.iterdir()):
            if p != zip_path:
                z.write(p, p.name)
    with zipfile.ZipFile(zip_path) as z:
        require(z.testzip() is None and len(z.namelist()) == 4, 'Broken zip')
    target = out / ('v' + version)
    target.mkdir(parents=True, exist_ok=False)
    for p in bundle.iterdir():
        shutil.copyfile(p, target / p.name)
        require(digest(p) == digest(target / p.name), 'Output checksum mismatch')
    print(msi.name, digest(msi))
    print('Output folder:', target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--ref', nargs='+', help='One or more local Git tags or commits. Default HEAD')
    group.add_argument('--source', type=Path, help='Trusted, extracted git archive source tree')
    parser.add_argument('--cache', type=Path, default=Path(os.environ.get('LOCALAPPDATA', '.')) / 'SuiXingBuild')
    parser.add_argument('--out', type=Path, default=PROJECT / 'dist')
    parser.add_argument('--offline', action='store_true', help='Use prefilled asset and npm caches')
    parser.add_argument('--sign-thumbprint', help='Optional Windows CurrentUser code signing certificate thumbprint')
    args = parser.parse_args()
    cache = args.cache.resolve()
    cache.mkdir(parents=True, exist_ok=True)
    for ref in args.ref or ['HEAD']:
        with tempfile.TemporaryDirectory(dir=cache, prefix='msi-') as path:
            tmp = Path(path)
            if args.source:
                src, revision = args.source.resolve(strict=True), None
                require(not (src / '.git').exists(), 'Use --ref for a Git working tree')
            else:
                src, revision = git_source(PROJECT, ref, tmp)
            lock = json.loads(read(src / 'package-lock.json'))
            version = check_version(json.loads(read(src / 'package.json')), lock)
            out = args.out.resolve()
            require(not (out / ('v' + version)).exists(), 'Release folder exists. Choose a fresh output directory.')
            name = f'SuiXing-Codex-{version}-win-x64'
            print('Building', name, revision or 'from archive', flush=True)
            fetch(cache, tmp, args.offline)
            packages = install_npm(src, tmp, lock, args.offline)
            prepare(src, tmp, version, bool(args.sign_thumbprint))
            msi = compile_msi(src, tmp, version, name, args.sign_thumbprint)
            product = verify(tmp, version, msi)
            publish(tmp, out, version, name, msi, packages, revision, product, args.sign_thumbprint)


if __name__ == '__main__':
    main()
