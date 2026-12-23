import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

const limit = 50 * 1024 * 1024;
const pageSize = 100;
const badPart = /[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|^[. ]|[. ]$|^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\s*\.|$)/iu;
const privatePart = /^(?:手机控制台|SuiXingCodex|node_modules|\$Recycle\.Bin|System Volume Information|WindowsApps|Recovery|Application Data|ssh|gnupg|keychains?|keystores?|authorized_keys|known_hosts|id_(?:rsa|dsa|ed25519|ecdsa)(?:\..*)?)$/i;
const privateName = /(?:^|[-_. ])(?:env|auth|oauth|authorization|cookies?|login|keyring|(?:private|access|api)?[-_ ]?keys?|passwords?|passwd|credentials?|secrets?|(?:api|access|refresh|bearer|auth)?[-_ ]?tokens?|sessions?|client[-_ ]?secrets?)(?:$|[-_. ])/i;
const privateConfig = /^(?:config|settings|appsettings|secrets|kubeconfig|workspaces|host|threads|pairing)(?:\.[^.]*)?\.(?:json|ya?ml|ini|toml|xml)$/i;
const extensions = /\.(?:txt|md|mdx|rst|log|csv|tsv|json|jsonl|ndjson|yaml|yml|toml|ini|xml|html?|css|scss|less|vue|svelte|jsx?|[mc]js|tsx?|[mc]ts|py|pyi|ipynb|c|cc|cpp|cxx|h|hpp|cs|java|kt|rs|go|rb|php|swift|sql|lua|dart|r|tex|bib|diff|patch|graphql|proto|sh|ps1|epub|mobi|azw3|pdf|docx?|xlsx?|pptx?|rtf|odt|ods|odp|zip|7z|tar|gz|png|jpe?g|gif|webp|svg|bmp|tiff?|avif|heic|heif|mp3|wav|aac|flac|ogg|m4a|mp4|mov|webm|mkv|srt|vtt)$/i;
const partOK = s => typeof s === 'string' && s.length > 0 && s.length <= 255 && s.isWellFormed() &&
  !badPart.test(s) && !privatePart.test(s) && !privateName.test(s) && !/(?:密码|私钥|密钥|令牌|凭据|口令|验证码)/.test(s);

export function safeName(name) {
  return partOK(name) && !privateConfig.test(name) &&
    (extensions.test(name) || /^(?:[a-f0-9-]{36}-)?(?:readme|license|makefile|dockerfile)$/i.test(name));
}

function fail(message, httpStatus = 400) { throw Object.assign(new Error(message), {httpStatus}); }
function denied() { fail('该路径或文件未开放给手机。', 403); }
function explain(e) {
  if (e.httpStatus) throw e;
  if (['ENOENT', 'ENOTDIR'].includes(e.code)) fail('文件或目录已移动或不存在。', 404);
  fail('无法访问文件，请在电脑上检查目录权限和磁盘空间。', 403);
}
function within(base, full) {
  const rel = path.relative(base, full);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}
const samePath = (a, b) => path.relative(a, b) === '';
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
const relative = (root, full) => path.relative(root, full).split(path.sep).join('/');
const protectedDirs = [import.meta.dirname, process.env.SystemRoot, process.env.ProgramData,
  process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.APPDATA].filter(Boolean);
const localData = process.env.LOCALAPPDATA;
const temp = os.tmpdir();

// Validate components before normalization so that absolute paths, .. and NTFS
// data streams can never turn a phone-supplied name into another location.
function parts(input) {
  if (typeof input !== 'string' || input.length > 8192) fail('路径无效。');
  if (!input) return [];
  const components = input.split(/[\\/]/);
  if (!components.every(partOK)) denied();
  return components;
}
function absolute(input, store) {
  if (typeof input !== 'string' || !path.isAbsolute(input) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(input))) fail('请选择本机的绝对目录路径。');
  const root = path.parse(input).root;
  const full = path.join(root, ...parts(input.slice(root.length).replace(/[\\/]$/, '')));
  if (samePath(full, root) || within(full, os.homedir()) || samePath(full, temp) ||
      protectedDirs.some(p => within(p, full)) || within(store, full) ||
      (localData && within(localData, full) && !within(temp, full))) denied();
  return full;
}

function checked(full, isDir) {
  try {
    const stat = fs.lstatSync(full, {bigint:true});
    if (stat.isSymbolicLink() || (isDir ? !stat.isDirectory() : (!stat.isFile() || stat.nlink !== 1n)) ||
        !samePath(full, fs.realpathSync.native(full))) denied();
    return stat;
  } catch (e) { explain(e); }
}
function checkedRoot(full) {
  const root = path.parse(full).root;
  let current = root;
  for (const name of full.slice(root.length).split(path.sep)) {
    current = path.join(current, name);
    checked(current, true);
  }
  return full;
}

export class Workspaces {
  #store;
  #config;
  #roots;
  #uploads = new Set();

  constructor(defaultFolder, storeDir) {
    this.#store = path.resolve(storeDir);
    this.#config = path.join(this.#store, 'workspaces.json');
    const primary = checkedRoot(absolute(defaultFolder, this.#store));
    fs.mkdirSync(this.#store, {recursive:true, mode:0o700});
    const saved = fs.existsSync(this.#config) ? JSON.parse(fs.readFileSync(this.#config, 'utf8')) : [];
    if (!Array.isArray(saved)) fail('工作区设置无效，请在电脑上检查。');
    const previous = saved.find(r => r?.id === 'default');
    this.#roots = [{id:'default', path:primary, name:path.basename(primary), primary:true,
      desktop:previous?.desktop === true && previous.path === primary}];
    for (const row of saved) {
      if (!row || !/^[0-9a-f-]{36}$/.test(row.id) || this.#roots.some(r => r.id === row.id)) continue;
      // A disconnected drive can still be removed from the computer's settings.
      let full;
      try { full = absolute(row.path, this.#store); } catch { continue; }
      if (!this.#roots.some(r => samePath(r.path, full))) {
        this.#roots.push({id:row.id, path:full, name:path.basename(full), desktop:row.desktop === true, primary:false});
      }
    }
  }

  safeName(name) { return safeName(name); }
  list() { return this.#roots.map(r => ({...r})); }
  #root(id) {
    const root = this.#roots.find(r => r.id === id);
    if (!root) fail('未找到工作区，请在电脑上确认授权。', 404);
    return root;
  }
  #save(roots) {
    const tmp = this.#config + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(roots), {flag:'wx', mode:0o600, flush:true});
      fs.renameSync(tmp, this.#config);
      this.#roots = roots;
    } catch (e) {
      if (e.code !== 'EEXIST') try { fs.unlinkSync(tmp); } catch {}
      explain(e);
    }
  }
  add(folder, desktop = false) {
    if (typeof desktop !== 'boolean') fail('授权选项无效。');
    const full = checkedRoot(absolute(folder, this.#store));
    const existing = this.#roots.find(r => samePath(r.path, full));
    if (existing) return {...existing};
    const root = {id:randomUUID(), name:path.basename(full), path:full, primary:false, desktop};
    this.#save([...this.#roots, root]);
    return {...root};
  }
  share(id, desktop) {
    if (typeof desktop !== 'boolean') fail('授权选项无效。');
    const updated = {...this.#root(id), desktop};
    if (desktop) checkedRoot(updated.path);
    this.#save(this.#roots.map(r => r.id === id ? updated : r));
    return {...updated};
  }
  remove(id) {
    if (this.#root(id).primary) fail('不能移除默认工作区。', 403);
    this.#save(this.#roots.filter(r => r.id !== id));
  }
  cwd(id, dir = '') {
    let full = checkedRoot(this.#root(id).path);
    for (const name of parts(dir)) {
      full = path.join(full, name);
      absolute(full, this.#store);
      checked(full, true);
    }
    return full;
  }
  match(input) {
    try {
      const full = absolute(input, this.#store);
      const root = this.#roots.filter(r => within(r.path, full)).sort((a,b) => b.path.length - a.path.length)[0];
      if (!root) return null;
      const dir = relative(root.path, full);
      this.cwd(root.id, dir);
      return {rootId:root.id, dir};
    } catch { return null; }
  }

  browse(id, dir = '', offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) fail('页码无效。');
    const root = this.#root(id);
    const folder = this.cwd(id, dir);
    let children;
    try { children = fs.readdirSync(folder, {withFileTypes:true}); } catch (e) { explain(e); }
    const entries = [];
    children = children.filter(f => f.isDirectory() ? partOK(f.name) : f.isFile() && safeName(f.name));
    children.sort((a,b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, 'zh-CN'));
    let cursor = offset;
    while (cursor < children.length && entries.length < pageSize) {
      const child = children[cursor++];
      const isDir = child.isDirectory();
      const full = path.join(folder, child.name);
      if (this.#uploads.has(full.toLowerCase())) continue;
      let stat;
      try {
        if (isDir) absolute(full, this.#store);
        stat = checked(full, isDir);
      } catch { continue; }
      entries.push({name:child.name, path:relative(root.path, full), isDir,
        size:isDir ? 0 : Number(stat.size), mtime:Number(stat.mtimeMs)});
    }
    return {entries, nextOffset:cursor < children.length ? cursor : null};
  }

  file(id, rel) {
    const names = parts(rel);
    const name = names.pop();
    if (!safeName(name)) denied();
    const inspect = () => {
      const full = path.join(this.cwd(id, names.join('/')), name);
      if (this.#uploads.has(full.toLowerCase())) denied();
      const stat = checked(full, false);
      if (stat.size > limit) fail('手机单个文件不能超过 50 MB。');
      return {full, stat};
    };
    const {full, stat} = inspect();
    const version = [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
    return {name, full, version, size:Number(stat.size), mtime:Number(stat.mtimeMs), open:() => {
      let fd;
      try {
        if (!sameFile(stat, inspect().stat)) denied();
        fd = fs.openSync(full, 'r');
        const actual = fs.fstatSync(fd, {bigint:true});
        if (!sameFile(actual, stat) || actual.size !== stat.size || actual.mtimeNs !== stat.mtimeNs || actual.ctimeNs !== stat.ctimeNs ||
            !sameFile(actual, inspect().stat)) denied();
        return fs.createReadStream(full, {fd, autoClose:true, end:Math.max(0, Number(actual.size) - 1)});
      } catch (e) {
        if (fd !== undefined) fs.closeSync(fd);
        explain(e);
      }
    }};
  }

  async upload(req, id, dir, name, stillAuthorized = () => true) {
    let fd, full, identity, key;
    try {
      if (!safeName(name) || name.length > 210 || /\.(?:sh|ps1)$/i.test(name)) fail('请选择支持的资料或源文件。');
      const length = req.headers?.['content-length'];
      if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) fail('手机单个文件不能超过 50 MB。');
      const root = this.#root(id);
      const target = [...parts(dir), '手机上传'].join('/');
      const authorize = () => {
        if (stillAuthorized() !== true || this.#root(id).path !== root.path) denied();
      };
      authorize();
      const parent = this.cwd(id, dir);
      try { fs.mkdirSync(path.join(parent, '手机上传'), {mode:0o700}); } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
      const folder = this.cwd(id, target);
      const saved = randomUUID() + '-' + name;
      full = path.join(folder, saved);
      // Exclusive creation avoids overwrites, even if two clients send the same name.
      fd = fs.openSync(full, 'wx', 0o600);
      identity = fs.fstatSync(fd, {bigint:true});
      key = full.toLowerCase();
      this.#uploads.add(key);
      const verify = () => {
        authorize();
        this.cwd(id, target);
        if (!sameFile(identity, checked(full, false))) denied();
      };
      verify();
      let size = 0;
      for await (const chunk of req.iterator?.({destroyOnReturn:false}) ?? req) {
        authorize();
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > limit || (length !== undefined && size > Number(length))) fail('文件过大或传输长度不符。');
        for (let start = 0; start < buffer.length;) {
          const count = fs.writeSync(fd, buffer, start, buffer.length - start);
          if (!count) fail('文件写入失败。');
          start += count;
        }
      }
      if (req.aborted || req.complete === false || (length !== undefined && size !== Number(length))) fail('文件传输中断，请重试。');
      verify();
      fs.closeSync(fd);
      fd = undefined;
      return {name:saved, path:relative(root.path, full), size};
    } catch (e) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch {}
      if (identity) try {
        if (sameFile(identity, checked(full, false))) fs.unlinkSync(full);
      } catch {}
      req.resume?.();
      explain(e);
    } finally {
      if (key) this.#uploads.delete(key);
    }
  }
}
