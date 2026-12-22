"""Exercise extracted, trusted Windows releases with a disposable, synthetic profile.

This does not register/unregister applications or access a real Codex installation.
Pass two or more MSI paths, oldest first, to test upgrades and read-only rollback.
"""
import argparse
import ctypes
from ctypes import wintypes
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.parse
import uuid

sys.dont_write_bytecode = True
from build import HERE, digest, read, require, run, write


def extract(msi, target):
    manifest = msi.parent / 'SHA256SUMS.txt'
    entries = [s.split() for s in read(manifest).splitlines() if s.strip()]
    require([x for x in entries if x[-1] == msi.name] == [[digest(msi), msi.name]],
            'Missing or incorrect SHA-256 for ' + msi.name)
    require(re.fullmatch(r'SuiXing-Codex-[0-9]+\.[0-9]+\.[0-9]+-win-x64\.msi', msi.name),
            'Expected a SuiXing-Codex release')
    target.mkdir()
    exe = Path(os.environ['SystemRoot']) / 'System32/msiexec.exe'
    run(target, exe, '/a', msi, '/qn', '/norestart', 'TARGETDIR=' + str(target), timeout=180)
    app = target / 'Programs/SuiXingCodexDesktop'
    require((app / 'SuiXing.exe').is_file() and (app / 'tools/node.exe').is_file(), 'Unexpected MSI layout')
    require(not list(app.rglob('codex.exe')) and not list(app.rglob('host.json')), 'Unexpected private files')
    return app


def fixture(root):
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    run(root, compiler, '/nologo', '/target:exe', '/debug-', '/codepage:65001',
        '/reference:System.Web.Extensions.dll', '/out:Fixture.exe', HERE / 'Fixture.cs')
    env = {key: os.environ[key] for key in ['WINDIR', 'SystemRoot', 'ComSpec', 'PATHEXT'] if key in os.environ}
    system = Path(env['SystemRoot']) / 'System32'
    profile = root / 'test-profile'
    for key, rel in {'USERPROFILE': 'home', 'LOCALAPPDATA': 'local', 'APPDATA': 'roaming',
                     'TEMP': 'scratch', 'CODEX_HOME': 'empty', 'FIXTURE_PROJECT': 'demo-project'}.items():
        folder = profile / rel
        folder.mkdir(parents=True)
        env[key] = str(folder)
    env.update(HOME=env['USERPROFILE'], TMP=env['TEMP'], PATH=str(system),
               SUIXING_CODEX_BIN=str(root / 'Fixture.exe'), FIXTURE_THREAD=str(uuid.uuid4()),
               FIXTURE_PID=str(root / 'fixture.pid'))
    return env


def wait_for_exit(pid):
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(0x100000, False, pid)  # SYNCHRONIZE only
    if not handle:
        require(ctypes.get_last_error() == 87, 'Unable to confirm fixture exit')
        return
    try:
        require(kernel.WaitForSingleObject(handle, 5000) == 0, 'Fixture left running')
    finally:
        kernel.CloseHandle(handle)


def until(predicate, message):
    end = time.monotonic() + 18
    while time.monotonic() < end:
        if predicate():
            return
        time.sleep(0.15)
    raise RuntimeError(message)


class Isolated:
    def __init__(self, env):
        self.env = env
        self.store = Path(env['LOCALAPPDATA']) / 'SuixingCodexCommunity-v01'
        self.host = self.store / 'host.json'
        self.marker = Path(env['FIXTURE_PID'])
        self.project = Path(env['FIXTURE_PROJECT'])
        self.thread = 'desk-' + env['FIXTURE_THREAD']
        self.cookie = None
        self.instance = None
        self.last = None

    def api(self, path, body=None, expected=200):
        require(self.process.poll() is None, 'Test service exited')
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=8)
        headers = {'Origin': 'http://127.0.0.1:' + str(self.port), 'X-Panel': '1'}
        if self.cookie:
            headers['Cookie'] = self.cookie
        if isinstance(body, bytes):
            headers['Content-Type'] = 'application/octet-stream'
        elif body is not None:
            headers['Content-Type'] = 'application/json'
            body = json.dumps(body).encode()
        try:
            connection.request('GET' if body is None else 'POST', path, body=body, headers=headers)
            response = connection.getresponse()
            data = response.read()
            require(response.status == expected, f'{path.split("?")[0]} returned HTTP {response.status}')
            if response.getheader('Set-Cookie'):
                self.cookie = response.getheader('Set-Cookie').split(';', 1)[0]
            if 'application/json' in response.getheader('Content-Type', ''):
                return json.loads(data)
            return data
        finally:
            connection.close()

    def login(self, app):
        until(self.host.exists, 'Missing test service endpoint')
        info = json.loads(read(self.host))
        require(info['pid'] == self.process.pid, 'Test process mismatch')
        self.port = int(info['port'])
        self.instance = info['instance']
        require(re.fullmatch('[a-f0-9]{32}', self.instance) and self.instance != self.last,
                'Unexpected test instance')
        require(self.api('/_local/instance')['instance'] == self.instance, 'Endpoint mismatch')
        self.last = self.instance
        self.api('/admin/status', expected=401)
        until(self.marker.exists, 'Synthetic Codex process failed to start')
        # Re-open this same instance using the real installed launcher. Deliberately do
        # not use the launcher for a cold start, which would discover the user's Codex.
        run(app, app / 'SuiXing.exe', '--check', env=self.env, timeout=40,
            creationflags=subprocess.CREATE_NO_WINDOW)
        require(json.loads(read(self.host)) == info, 'Launcher replaced test instance')
        token = secrets.token_hex(32)
        with (self.store / ('open-' + self.instance + '.key')).open('x', encoding='ascii') as f:
            f.write(token)
        self.api('/unlock', {'key': token})
        until(lambda: self.api('/admin/status')['desktopMode'] == 'history', 'Fixture not ready')

    def check(self, fresh):
        status = self.api('/admin/status')
        require(status['ready'] and status.get('bundled') and status['network'] == 'local' and
                not any(status.get(k) for k in ('devices', 'pending', 'tasks', 'link', 'publicUrl', 'running')),
                'Unexpected account, devices, jobs or public network')
        require([m['id'] for m in status['models']] == ['fixture-only'], 'Unexpected account data')
        require(self.api('/api/session')['authenticated'], 'PC not authenticated')
        require('随行Codex' in self.api('/').decode('utf-8'), 'Missing dashboard')
        require(self.api('/preview') and self.api('/voice.js'), 'Missing mobile UI')
        if fresh:
            require(len(status['roots']) == 1 and not self.api('/api/state')['threads'] and
                    not self.api('/api/desktop')['threads'], 'Profile is not empty or lacks project isolation')
            root = self.api('/admin/root-add', {'path': str(self.project), 'desktop': True})['root']
            self.root = root['id']
            data = self.api('/api/upload?' + urllib.parse.urlencode({'rootId': self.root, 'name': 'test.txt'}),
                            b'synthetic file')
            self.relative = data['path']
            self.api('/api/open', {'id': self.thread})
        state = self.api('/api/state')
        require(len(state['roots']) == 2 and any(r['id'] == self.root and r['desktop'] and
                Path(r['path']) == self.project for r in state['roots']), 'Workspace migration failed')
        require([t['id'] for t in state['threads']] == [self.thread], 'Conversation index mismatch')
        thread = self.api('/api/thread?id=' + self.thread)
        require(thread['id'] == self.thread and [m['text'] for m in thread['messages']] ==
                ['fixture question', 'fixture answer'], 'Conversation reload failed')
        download = '/api/download?' + urllib.parse.urlencode({'rootId': self.root, 'path': self.relative})
        require(self.api(download) == b'synthetic file', 'Migrated file mismatch')
        require(not self.marker.with_suffix('.pid.unexpected').exists(), 'Unexpected Codex write')

    def snapshot(self):
        return {p.relative_to(self.store).as_posix(): digest(p) for p in self.store.rglob('*') if p.is_file()}

    def exercise(self, app, label, fresh=False):
        require(not self.host.exists(), 'Stale test service')
        self.cookie = None
        if self.marker.exists():
            self.marker.unlink()
        before = self.snapshot()
        with subprocess.Popen([str(app / 'tools/node.exe'), 'server.mjs'], cwd=str(app), env=self.env,
                              stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              creationflags=subprocess.CREATE_NO_WINDOW) as self.process:
            try:
                self.login(app)
                self.check(fresh)
                require(self.api('/_local/instance')['instance'] == self.instance, 'Wrong instance')
                self.api('/admin/shutdown', {})
                require(self.process.wait(timeout=12) == 0, 'Test service exit error')
            finally:
                if self.process.poll() is None:
                    self.process.terminate()  # only this directly spawned, isolated process
                    self.process.wait(timeout=10)
                if self.marker.exists():
                    wait_for_exit(int(read(self.marker)))
        require(not self.host.exists() and not list(self.store.glob('*.key')), 'Stale host or login ticket')
        after = self.snapshot()
        require({'workspaces.json', 'threads-v2.json'} <= set(after), 'Missing persistent profile')
        if not fresh:
            require(before == after, 'Read-only run modified persistent data')
        print(label, 'PASS: dashboard, isolation, same workspace, file and thread, clean exit', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('msi', type=Path, nargs='+', help='Trusted MSIs with sibling SHA256SUMS.txt, oldest first')
    parser.add_argument('--scratch', type=Path, help='Existing temporary folder outside any repository')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='sx-test-', dir=args.scratch) as folder:
        root = Path(folder).resolve()
        env = fixture(root)
        test = Isolated(env)
        first = None
        for i, item in enumerate(args.msi):
            msi = item.resolve(strict=True)
            app = extract(msi, root / str(i))
            test.exercise(app, msi.name, fresh=i == 0)
            if first is None:
                first = app
        test.exercise(first, 'Read-only rollback' if len(args.msi) > 1 else 'Read-only restart')
    require(not root.exists(), 'Failed to clean test folder')
    print('Removed disposable profile and extracted images')


if __name__ == '__main__':
    main()
