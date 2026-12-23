// Optional Windows installer for independent, user-scoped Codex handlers.
// No Codex configuration is accessed on import or without an explicit action.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

class SetupError extends Error {}
const fail=message=>{throw new SetupError(message)};
const invalid=()=>fail('hooks.json 内容无效、键名重复或结构无法识别。请先检查原配置。');
const conflict=()=>fail('检测到重复、改动过或可能重叠的钩子规则。请先在 Codex 核对 hooks.json。');
const unsafe=()=>fail('请使用本机安装目录和普通 Codex 用户目录，不支持链接或特殊路径。');
const changed=()=>fail('配置在操作中发生变化，请核对后重试。');
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const limit=1024*1024;

function local(file){
  if(process.platform!=='win32'||typeof file!=='string'||file.length>4096||!file.isWellFormed()||
    !/^[a-z]:[\\/]/i.test(file))unsafe();
  // PowerShell also interprets typographic quotes as delimiters.
  const parts=file.slice(3).split(/[\\/]/);
  if(parts.some(s=>!s||/[<>:"|?*\x00-\x1f\u2018-\u201f\u2028\u2029]|[ .]$/u.test(s)))unsafe();
  return path.normalize(file);
}

// The paths are literal, absolute strings. Pipe the original UTF-8 bytes
// directly to the bundled Node process, including on Windows PowerShell 5.1.
export function processHook(node,script){
  return hookCommand(node,script,'--permission-request');
}
function hookCommand(node,script,flag){
  const quote=value=>"'"+value.replaceAll("'","''")+"'";
  node=local(node);
  script=local(script);
  return [
    "if(![IO.File]::Exists("+quote(node)+") -or ![IO.File]::Exists("+quote(script)+")){exit 0}",
    "$inStream=[Console]::OpenStandardInput()",
    "$p=[Diagnostics.Process]::new()",
    "$p.StartInfo.FileName="+quote(node),
    "$p.StartInfo.Arguments="+quote('"'+script+'" '+flag),
    "$p.StartInfo.CreateNoWindow=$true",
    "$p.StartInfo.UseShellExecute=$false",
    "$p.StartInfo.RedirectStandardInput=$true",
    "$p.StartInfo.RedirectStandardOutput=$true",
    "$p.StartInfo.RedirectStandardError=$true",
    "$p.StartInfo.StandardOutputEncoding=[Text.Encoding]::UTF8",
    "$null=$p.Start()",
    "$out=$p.StandardOutput.ReadToEndAsync()",
    "$err=$p.StandardError.ReadToEndAsync()",
    "$inStream.CopyTo($p.StandardInput.BaseStream)",
    "$p.StandardInput.BaseStream.Close()",
    "$p.WaitForExit()",
    "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)",
    "[Console]::Out.Write($out.Result)",
    "exit $p.ExitCode"
  ].join('; ');
}

function directory(dir){
  let part=path.parse(dir).root;
  for(const name of dir.slice(part.length).split(path.sep)){
    part=path.join(part,name);
    const stat=fs.lstatSync(part);
    if(!stat.isDirectory()||stat.isSymbolicLink())unsafe();
  }
  if(path.relative(dir,fs.realpathSync.native(dir)))unsafe();
  return fs.lstatSync(dir,{bigint:true});
}

function regular(file,optional=false){
  const s=fs.lstatSync(file,{bigint:true,throwIfNoEntry:!optional});
  if(!s&&optional)return;
  if(!s.isFile()||s.nlink!==1n||path.relative(file,fs.realpathSync.native(file)))unsafe();
  return s;
}
const same=(a,b)=>a&&b&&a.dev===b.dev&&a.ino===b.ino;
const unchanged=(a,b)=>same(a,b)&&b.nlink===1n&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
function snapshot(file){
  const stat=regular(file,true);
  if(!stat)return;
  if(stat.size>BigInt(limit))fail('hooks.json 大于 1 MiB，请手动核对。');
  const fd=fs.openSync(file,'r');
  try{
    if(!unchanged(stat,fs.fstatSync(fd,{bigint:true})))changed();
    const bytes=Buffer.alloc(Number(stat.size));
    if(fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length||
       !unchanged(stat,fs.fstatSync(fd,{bigint:true}))||!unchanged(stat,regular(file)))changed();
    return {stat,bytes};
  }finally{fs.closeSync(fd)}
}

// Parse first, then index the validated JSON. Edit only the array element or
// missing property, preserving unknown keys, whitespace and large numeric literals.
function parse(text){
  try{
    const data=JSON.parse(text);
    const tokens=text.matchAll(/"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/gu);
    const next=()=>tokens.next().value;
    function scan(first,depth=0){
      if(depth>64)invalid();
      const start=first.index, dict=first[0]==='{';
      if(!dict&&first[0]!=='[')return {start,end:start+first[0].length};
      const children=new Map(), close=dict?'}':']';
      let token=next();
      while(token[0]!==close){
        let key=children.size;
        if(dict){
          key=JSON.parse(token[0]);
          if(children.has(key))invalid();
          next();
          token=next();
        }
        children.set(key,scan(token,depth+1));
        token=next();
        if(token[0]===',')token=next();
      }
      return {start,end:token.index+1,children};
    }
    return {data,root:scan(next())};
  }catch{invalid()}
}

const approval={
  event:'PermissionRequest',script:'approval-hook.mjs',flag:'--permission-request',timeout:110,
  matcher:'^(Bash|apply_patch)$',names:['Bash','apply_patch','Edit','Write']
};
const question={
  event:'PreToolUse',script:'question-hook.mjs',flag:'--question-request',timeout:265,
  matcher:'^(request_user_input|request_user_input_async)$',names:['request_user_input','request_user_input_async']
};
function rule(installDir,spec){
  const command=hookCommand(path.join(installDir,'tools','node.exe'),path.join(installDir,spec.script),spec.flag);
  return {matcher:spec.matcher,hooks:[{type:'command',command,timeout:spec.timeout}]};
}
export function questionRule(installDir){
  return rule(local(installDir),question);
}

function overlaps(matcher,names){
  // Only compile simple literal alternatives. Unknown regexes may overlap.
  if(typeof matcher!=='string'||matcher.length>512||
     !/^\^?\(?[a-zA-Z0-9_-]+(?:\|[a-zA-Z0-9_-]+)*\)?\$?$/.test(matcher))return true;
  try{
    const pattern=new RegExp(matcher);
    return names.some(name=>pattern.test(name));
  }catch{return true}
}

function edit(text,entry,install,spec){
  const {data,root}=parse(text);
  if(!object(data)||(data.hooks!==undefined&&!object(data.hooks)))invalid();
  const groups=data.hooks?.[spec.event]??[];
  if(!Array.isArray(groups)||data.hooks?.[spec.event]===null)invalid();
  let found=-1;
  for(const [i,group] of groups.entries()){
    if(!object(group)||!Array.isArray(group.hooks)||!group.hooks.every(object))invalid();
    if(isDeepStrictEqual(group,entry)){
      if(found!==-1)conflict();
      found=i;
    }else if(group.hooks.some(h=>typeof h.command==='string'&&h.command.toLowerCase().includes(spec.script))||
      (install&&group.hooks.length&&overlaps(group.matcher,spec.names)))conflict();
  }
  if(install===(found!==-1))return;
  const hooks=root.children.get('hooks'), list=hooks?.children.get(spec.event);
  if(install){
    const target=list||hooks||root;
    const item=JSON.stringify(entry);
    const property=JSON.stringify(spec.event)+':['+item+']';
    const add=list?item:hooks?property:'"hooks":{'+property+'}';
    const offset=[...target.children.values()].at(-1)?.end??target.end-1;
    return text.slice(0,offset)+(target.children.size?',':'')+add+text.slice(offset);
  }
  const current=list.children.get(found), previous=list.children.get(found-1), next=list.children.get(found+1);
  const start=previous?previous.end:current.start, end=!previous&&next?next.start:current.end;
  return text.slice(0,start)+text.slice(end);
}

function create(file,bytes){
  const fd=fs.openSync(file,'wx',0o600);
  let created;
  try{
    try{
      created=fs.fstatSync(fd,{bigint:true});
      fs.writeFileSync(fd,bytes);
      fs.fsyncSync(fd);
    }finally{fs.closeSync(fd)}
    const copy=snapshot(file);
    if(!same(created,copy?.stat)||!copy.bytes.equals(bytes))changed();
    return copy.stat;
  }catch(e){
    try{if(same(created,regular(file,true)))fs.unlinkSync(file)}catch{}
    throw e;
  }
}

export function approvalInstalled(home,installDir){
  return installed(home,installDir,approval);
}
export function questionInstalled(home,installDir){
  return installed(home,installDir,question);
}
function installed(home,installDir,spec){
  const entry=rule(local(installDir),spec);
  directory(local(home));
  const before=snapshot(path.join(home,'hooks.json'));
  if(!before)return false;
  // A dry removal computes the change in memory only.
  return edit(new TextDecoder('utf8',{fatal:true}).decode(before.bytes),entry,false,spec)!==undefined;
}

export function setupApproval(options){
  return setup(options,approval);
}
export function setupQuestion(options){
  return setup(options,question);
}
function setup({action,home,installDir}={},spec){
  if(!['install','remove'].includes(action))fail('请明确指定 --install 或 --remove。');
  home=local(home);
  installDir=local(installDir);
  const tools=path.join(installDir,'tools'), node=path.join(tools,'node.exe'), script=path.join(installDir,spec.script);
  directory(tools);
  regular(node);
  regular(script);
  const entry=rule(installDir,spec);
  const base=directory(home), file=path.join(home,'hooks.json'), before=snapshot(file);
  let text;
  try{text=before?new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(before.bytes):'{}\n'}catch{invalid()}
  const bom=text.startsWith('\ufeff')?'\ufeff':'';
  const updated=edit(text.slice(bom.length),entry,action==='install',spec);
  if(updated===undefined)return {changed:false,backup:undefined};
  const bytes=Buffer.from(bom+updated);
  if(bytes.length>limit)fail('更新后的 hooks.json 将超过 1 MiB，请手动核对。');
  parse(updated);
  const temp=file+'.suixing.tmp', backup=before?file+'.suixing-'+randomUUID()+'.bak':undefined;
  let stage;
  try{
    // Exclusive staging also serializes competing invocations of this tool.
    if(!same(base,directory(home)))changed();
    stage=create(temp,bytes);
    if(!same(base,directory(home)))changed();
    if(backup)create(backup,before.bytes);
    const now=snapshot(file);
    if(!same(base,directory(home))||!unchanged(stage,regular(temp))||
       (before?!unchanged(before.stat,now?.stat)||!before.bytes.equals(now.bytes):now))changed();
    fs.renameSync(temp,file);
    return {changed:true,backup};
  }finally{
    try{if(stage&&same(base,directory(home))&&same(stage,regular(temp,true)))fs.unlinkSync(temp)}catch{}
  }
}

if(process.argv[1]&&path.relative(process.argv[1],import.meta.filename)===''){
  if(process.argv.length!==3||!['--install','--remove'].includes(process.argv[2])){
    console.log('未更改配置。请使用 tools\\node.exe setup-approval.mjs --install 或 --remove。');
    if(process.argv.length>2)process.exitCode=1;
  }else try{
    const installDir=import.meta.dirname, action=process.argv[2].slice(2);
    if(path.relative(path.join(local(process.env.LOCALAPPDATA),'Programs','SuiXingCodexDesktop'),installDir))unsafe();
    const result=setupApproval({action,home:process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),installDir});
    console.log(result.changed?'已更新 Codex 用户目录中的 hooks.json。':'当前配置无需更改。');
    if(result.backup)console.log('原配置已备份到同一目录下的 '+path.basename(result.backup)+'。');
    if(action==='install')console.log('请在 Codex 中打开 /hooks，核对并信任随行Codex 的 PermissionRequest。信任前不会运行。');
  }catch(e){
    console.error(e instanceof SetupError?e.message:'未能更新 hooks.json。请检查本机安装、Codex 用户目录、文件权限和临时文件。');
    process.exitCode=1;
  }
}
