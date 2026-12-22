"""Portable release policy tests. Does not run an installer or access an account."""
import json
import subprocess
import sys
import tempfile
import unittest
import uuid
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True
import build


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(self.sandbox.cleanup)
        self.tmp = Path(self.sandbox.name).resolve()

    def test_package_version(self):
        manifest = json.loads(build.read(build.PROJECT / 'package.json'))
        lock = json.loads(build.read(build.PROJECT / 'package-lock.json'))
        self.assertEqual(build.check_version(manifest, lock), manifest['version'])
        for rejected in ['0.1.1', '1.0.0-rc', '1.256.0', '0.2.65535', '01.2.0', '1.0.0.1']:
            with self.assertRaisesRegex(ValueError, 'version'):
                build.check_version({**manifest, 'version': rejected}, lock)
        with self.assertRaisesRegex(ValueError, 'lock'):
            build.check_version(manifest, {**lock, 'version': '0.1.1'})

    def test_only_runtime_sources(self):
        for name in ['server.mjs', 'LICENSE', 'NOTICE', 'public/icon-512.png', 'admin-v2/index.html',
                     'public-v2/index.html', 'settings.json', '.env', 'threads-v2.json', 'code.log',
                     'public-v2/host.json', 'node_modules/extra/index.js', 'tools/codex.exe']:
            build.write(self.tmp / name, 'test')
        picked = sorted(p.as_posix() for p in build.source_files(self.tmp))
        self.assertEqual(picked, ['LICENSE', 'NOTICE', 'admin-v2/index.html',
                                  'public-v2/index.html', 'public/icon-512.png', 'server.mjs'])
        build.write(self.tmp / 'public-v2/local.js', '#pair=' + 'x' * 30)
        with self.assertRaisesRegex(ValueError, 'Possible'):
            list(build.source_files(self.tmp))

    def test_reject_archive_escape(self):
        for path in ('../other', 'D:/other', '\\other'):
            with zipfile.ZipFile(self.tmp / 'test.zip', 'w') as z:
                z.writestr(path, 'test')
            with self.assertRaisesRegex(ValueError, 'Unsafe'):
                build.extract(self.tmp / 'test.zip', self.tmp / 'out')

    def test_upgrade_identity_and_rollback(self):
        (self.tmp / 'build').mkdir()
        build.write(self.tmp / 'stage/SuiXing.exe', 'placeholder')
        build.write(self.tmp / 'stage/admin-v2/index.html', 'placeholder')
        codes = set()
        components = None
        for version in ('0.2.0', '0.3.0', '0.9.0', '1.0.0'):
            build.run(self.tmp, sys.executable, build.HERE / 'makewxs.py', version, stdout=subprocess.PIPE)
            tree = ET.parse(self.tmp / 'build/product.wxs')
            product = tree.find('{*}Product')
            self.assertEqual(uuid.UUID(product.get('UpgradeCode')), build.UPGRADE)
            self.assertEqual(product.get('Version'), version)
            self.assertEqual(product.find('{*}Package').get('InstallScope'), 'perUser')
            self.assertEqual(product.find('{*}MajorUpgrade').get('Schedule'), 'afterInstallInitialize')
            codes.add(product.get('Id'))
            guids = sorted(c.get('Guid') for c in product.findall('.//{*}Component'))
            self.assertEqual(guids, components or guids)
            components = guids
        self.assertEqual(len(codes), 4)

    def test_logon_removal_only_on_uninstall(self):
        (self.tmp / 'build').mkdir()
        build.write(self.tmp / 'stage/SuiXing.exe', 'placeholder')
        build.run(self.tmp, sys.executable, build.HERE / 'makewxs.py', '4.2.0', stdout=subprocess.PIPE)
        product = ET.parse(self.tmp / 'build/product.wxs').find('{*}Product')
        actions = {a.get('Id'): a for a in product.findall('{*}CustomAction')}
        self.assertEqual(set(actions), {'LaunchPanel', 'RemoveUserStartup'})
        cleanup = actions['RemoveUserStartup']
        self.assertEqual(cleanup.get('FileKey'), 'LauncherFile')
        self.assertEqual(cleanup.get('ExeCommand'), '--startup-off')
        self.assertEqual(cleanup.get('Impersonate'), 'yes')
        self.assertEqual(cleanup.get('Execute'), 'deferred')
        sequence = product.find('{*}InstallExecuteSequence/{*}Custom[@Action="RemoveUserStartup"]')
        self.assertEqual(sequence.get('Before'), 'RemoveFiles')
        self.assertEqual(sequence.text, 'Installed AND REMOVE="ALL" AND NOT UPGRADINGPRODUCTCODE')
        self.assertFalse(any(r.get('Key', '').endswith(r'\Run') for r in product.findall('.//{*}RegistryValue')))


if __name__ == '__main__':
    unittest.main()
