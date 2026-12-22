import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {Readable} from 'node:stream';
import {text} from 'node:stream/consumers';
import {Workspaces, safeName} from '../workspaces.mjs';

function fixture(t) {
  const temp = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp, 'sx-workspaces-'));
  t.after(() => {
    const full = path.resolve(dir);
    assert.equal(path.dirname(full), temp);
    assert.match(path.basename(full), /^sx-workspaces-[a-zA-Z0-9]{6}$/);
    fs.rmSync(full, {recursive:true, force:true, maxRetries:3});
  });
  const create = (...names) => {
    const folder = path.join(dir, ...names);
    fs.mkdirSync(folder, {recursive:true});
    return folder;
  };
  const primary = create('手机任务');
  const store = create('store');
  const other = create('项目', '子目录', '嵌套');
  const work = new Workspaces(primary, store);
  return {dir, primary, store, other, work, create};
}
const blocked = e => [400, 403, 404].includes(e.httpStatus);
const input = (chunks, length) => Object.assign(Readable.from(chunks), {
  headers:length === undefined ? {} : {'content-length':String(length)}
});

test('workspace grants persist and longest path wins, including a disabled nested root', t => {
  const {dir, primary, store, other, work} = fixture(t);
  const original = work.list()[0];
  assert.deepEqual(original, {id:'default', name:'手机任务', path:primary, primary:true, desktop:false});
  assert.throws(() => work.remove(original.id), blocked);
  assert.throws(() => work.share(original.id, 'true'), blocked);
  const parent = work.add(dir, true);
  const child = work.add(path.dirname(other));
  assert.equal(work.add(path.dirname(other) + path.sep, true).desktop, false);
  assert.deepEqual(work.match(other), {rootId:child.id, dir:'嵌套'});
  assert.deepEqual(work.match(primary), {rootId:original.id, dir:''});
  assert.equal(work.match(store), null);
  assert.equal(work.match(path.join(dir, '未知')), null);
  assert.equal(work.share(child.id, true).desktop, true);
  work.share(original.id, true);
  child.path = 'wrong';
  work.list()[0].path = 'wrong';
  const reload = new Workspaces(primary, store);
  assert.deepEqual(reload.list(), work.list());
  reload.remove(child.id);
  assert.deepEqual(reload.match(other), {rootId:parent.id, dir:'项目/子目录/嵌套'});
  reload.remove(parent.id);
  assert.equal(reload.match(other), null);
  assert.throws(() => reload.cwd(child.id), blocked);
  assert.equal(new Workspaces(primary, store).list().length, 1);
});

test('only regular files and authorized subdirectories are reachable', async t => {
  const {dir, primary, store, work, create} = fixture(t);
  const root = work.add(dir);
  const folder = create('手机任务', '章节', '图片');
  const nested = path.join(folder, '例子.ts');
  fs.writeFileSync(nested, 'test file');
  assert.equal(work.cwd('default', '章节/图片'), folder);
  assert.equal(work.cwd('default', '章节\\图片'), folder);
  const f = work.file('default', '章节/图片/例子.ts');
  assert.equal(f.full, nested);
  assert.equal(f.size, 9);
  assert.equal(await text(f.open()), 'test file');
  fs.renameSync(nested, nested + '.txt');
  fs.writeFileSync(nested, 'other txt');
  assert.throws(() => f.open(), blocked);
  const g = work.file(root.id, '手机任务/章节/图片/例子.ts');
  work.remove(root.id);
  assert.throws(() => g.open(), blocked);
  for (const folder of [path.parse(primary).root, os.homedir(), store, create('手机控制台'),
    create('项目', '.git'), create('项目', 'node_modules'), 'relative', '\\\\localhost\\share']) {
    assert.throws(() => work.add(folder), blocked);
  }
  for (const rel of ['..','..\\store','章节/../章节','章节//图片','.git','.codex','/','a.','a ','CON','C:','C:/tmp',primary,null]) {
    assert.throws(() => work.cwd('default', rel), blocked);
  }
  for (const name of ['auth.json','cookies.txt','my-secret.json','.env.local','id_rsa.txt','private.key',
    'accessToken.json','apiToken.json','settings.json','config.toml','appsettings.Local.json','keys.txt',
    'credentials.json','access_token.json','授权密钥.txt','bad.cmd','NUL.txt','LPT1.txt','CON .txt','conin$.txt',
    'a.pdf:ads.txt','./name.txt','a\\name.txt','a/../b.txt','foo.txt.','a\u202etxt.pdf','bad\0.pdf','bad\n.mjs',
    'foo.exe','app.lnk','x.url','report.pfx','',null]) {
    assert.equal(safeName(name), false, String(name));
    assert.throws(() => work.file('default', name), blocked);
  }
  for (const name of ['2026 年报.xlsx','README.md','分析.py','main.mjs','Makefile','照片.HEIC','书籍.epub','资料.zip']) {
    assert.equal(work.safeName(name), true, name);
  }
});

test('folder listing filters links, private names and the console, with stable pagination', t => {
  const {dir, primary, store, other, work, create} = fixture(t);
  const id = work.add(dir).id;
  for (const name of ['.git', '手机控制台', '.ssh', 'node_modules']) create(name);
  const outside = path.join(other, '正常.txt');
  fs.writeFileSync(outside, 'x');
  fs.linkSync(outside, path.join(primary, '硬链接.txt'));
  fs.symlinkSync(other, path.join(primary, '联接'), 'junction');
  assert.throws(() => work.add(path.join(primary, '联接')), blocked);
  assert.throws(() => work.cwd('default', '联接'), blocked);
  assert.equal(work.match(path.join(primary, '联接')), null);
  assert.throws(() => work.file('default', '联接/正常.txt'), blocked);
  assert.throws(() => work.file('default', '硬链接.txt'), blocked);
  assert.throws(() => work.file(id, 'store/workspaces.json'), blocked);
  assert.equal(work.match(store), null);
  const names = work.browse(id).entries.map(e => e.name);
  assert.deepEqual(names.sort(), ['手机任务', '项目'].sort());
  fs.writeFileSync(path.join(primary, 'secret.json'), 'x');
  create('手机任务', '子目录');
  for (let n = 0; n < 104; n++) fs.writeFileSync(path.join(primary, n + '.md'), 'text');
  const first = work.browse('default');
  assert.equal(first.entries.length, 100);
  assert.equal(first.entries[0].isDir, true);
  assert.equal(first.entries[0].name, '子目录');
  const last = work.browse('default', '', first.nextOffset);
  assert.equal(last.nextOffset, null);
  assert.equal(new Set([...first.entries, ...last.entries].map(e => e.path)).size, 105);
  assert.throws(() => work.browse('default', '', -1), blocked);
});

test('streamed uploads are isolated, never overwrite, and remove incomplete data', async t => {
  const {primary, work, create} = fixture(t);
  const folder = create('手机任务', '资料');
  fs.writeFileSync(path.join(folder, '照片.jpg'), 'old');
  const send = body => work.upload(body, 'default', '资料', '照片.jpg');
  const a = await send(input(['hi', '123'], 5));
  const b = await send(input(['second']));
  assert.notEqual(a.path, b.path);
  assert.equal(a.size, 5);
  assert.match(a.path, /^资料\/手机上传\/[a-f0-9-]+-照片\.jpg$/);
  assert.equal(await text(work.file('default', a.path).open()), 'hi123');
  assert.equal(fs.readFileSync(path.join(folder, '照片.jpg'), 'utf8'), 'old');
  await assert.rejects(send(input(['abc'], 4)), blocked);
  await assert.rejects(send(input(['abc'], 1)), blocked);
  await assert.rejects(send(input([], 50 * 1024 * 1024 + 1)), blocked);
  await assert.rejects(send(input([Buffer.alloc(50 * 1024 * 1024 + 1)])), blocked);
  await assert.rejects(work.upload(input(['hi']), 'default', '', '../a.txt'), blocked);
  await assert.rejects(work.upload(input(['hi']), 'default', '', 'hello.ps1'), blocked);
  const interrupted = async function* () {
    yield Buffer.from('data');
    assert.equal(work.browse('default', '资料/手机上传').entries.length, 2);
    throw new Error('abort');
  };
  await assert.rejects(send(input(interrupted())), blocked);
  const big = path.join(primary, 'large.zip');
  fs.writeFileSync(big, '');
  fs.truncateSync(big, 50 * 1024 * 1024 + 1);
  assert.throws(() => work.file('default', 'large.zip'), blocked);
  assert.equal(fs.readdirSync(path.join(folder, '手机上传')).length, 2);
  const source = await work.upload(input(['FROM scratch']), 'default', '', 'Dockerfile');
  assert.equal(await text(work.file('default', source.path).open()), 'FROM scratch');
});

test('uploads stop when authorization changes or the target becomes a junction', async t => {
  const {other, primary, work} = fixture(t);
  const id = work.add(other).id;
  let active = true;
  const revoked = async function* () {
    yield Buffer.from('part 1');
    active = false;
    yield Buffer.from('part 2');
  };
  await assert.rejects(work.upload(input(revoked()), id, '', '文档.docx', () => active), blocked);
  const removed = async function* () {
    yield Buffer.from('part 1');
    work.remove(id);
  };
  await assert.rejects(work.upload(input(removed()), id, '', '文档.docx'), blocked);
  assert.deepEqual(fs.readdirSync(path.join(other, '手机上传')), []);
  fs.symlinkSync(other, path.join(primary, '手机上传'), 'junction');
  await assert.rejects(work.upload(input(['a']), 'default', '', 'a.md'), blocked);
  assert.deepEqual(fs.readdirSync(other), ['手机上传']);
});
