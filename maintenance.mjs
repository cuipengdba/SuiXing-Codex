import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fault} from './jobs.mjs';

export const version='4.14.0';
export function diagnostics({bundled,bridge,tunnel,jobs}){
  return {
    version,runtime:process.versions.node,arch:process.arch,bundled:!!bundled,
    connected:!!bridge.ready,canSave:!jobs.failedSave,
    mode:tunnel.networkMode||'local',network:tunnel.network,
    history:!!jobs.catalog?.pageTime
  };
}

// Only the explicitly named index files are eligible. Do not copy a running
// profile recursively: it may include a local startup ticket or device state.
export function backup(store){
  const target=path.join(store,'upgrades');
  const name='manual-'+version+'-'+new Date().toISOString().replace(/\D/g,'')+'-'+randomUUID().slice(0,8);
  const dir=path.join(target,name);
  const names=['workspaces.json','threads-v2.json','settings.json'];
  try{
    if(!fs.existsSync(target))fs.mkdirSync(target,{mode:0o700});
    if(!fs.lstatSync(target).isDirectory()||path.relative(target,fs.realpathSync.native(target))!=='')throw Error();
    const copies=[];
    for(const filename of names){
      const src=path.join(store,filename);
      if(!fs.existsSync(src))continue;
      const stat=fs.lstatSync(src);
      if(!stat.isFile()||stat.nlink!==1||stat.size>64*1024*1024)throw Error();
      const json=JSON.parse(fs.readFileSync(src,'utf8'));
      if(filename==='settings.json'){
        if(typeof json.defaultWorkspace==='string')copies.push([filename,JSON.stringify({defaultWorkspace:json.defaultWorkspace})]);
        continue;
      }
      if(!Array.isArray(json))throw Error();
      const allowed=filename==='workspaces.json'?['id','name','path','primary','desktop']:
        ['id','title','updatedAt','status','source','rootId','dir','model','effort','workspace','remote','accountKey','desktopBusy'];
      const records=json.map(row=>{
        const saved={};
        for(const field of allowed)if(['string','number','boolean'].includes(typeof row[field]))saved[field]=row[field];
        if(Array.isArray(row.files))saved.files=row.files.map(({id,name,rel,size,stamp})=>({id,name,rel,size,stamp}));
        return saved;
      });
      copies.push([filename,JSON.stringify(records)]);
    }
    if(!copies.length)fault('尚无需要备份的目录设置或对话索引。',409);
    fs.mkdirSync(dir,{mode:0o700});
    for(const [filename,content] of copies){
      const output=path.join(dir,filename);
      fs.writeFileSync(output,content,{flag:'wx',flush:true,mode:0o600});
      if(fs.readFileSync(output,'utf8')!==content)throw Error();
    }
    return {name,count:copies.length};
  }catch(e){
    if(e.httpStatus)throw e;
    fault('无法完成备份，请检查设置或磁盘空间。请勿使用本次未完成的副本。',503);
  }
}

// Manual, PC-only lookup. No project paths, credentials or user-supplied
// addresses leave this process. Build download links from checked versions.
export async function latestRelease(request=globalThis.fetch){
  try{
    const response=await request('https://api.github.com/repos/cuipengdba/SuiXing-Codex/releases/latest',{
      redirect:'error',signal:AbortSignal.timeout(7500),
      headers:{Accept:'application/vnd.github+json','User-Agent':'SuiXing-Codex'}
    });
    if(!response.ok)throw Error();
    const release=await response.json();
    const tag=release.tag_name;
    if(release.draft!==false||release.prerelease!==false||typeof tag!=='string'||
       !/^v(?:0|[1-9]\d{0,3})(?:\.(?:0|[1-9]\d{0,3})){2}$/.test(tag))throw Error();
    const latest=tag.slice(1);
    const file='SuiXing-Codex-'+latest+'-win-x64.msi';
    const asset=release.assets?.find(x=>x.name===file&&x.state==='uploaded'&&x.size>0);
    if(!asset)throw Error();
    const current=version.split('.').map(Number);
    const delta=latest.split('.').map((v,i)=>Number(v)-current[i]).find(n=>n!==0)||0;
    return {latest,newer:delta>0,match:delta===0};
  }catch{
    fault('暂时无法核对 GitHub 正式版和安装包，请稍后重试。',503);
  }
}
