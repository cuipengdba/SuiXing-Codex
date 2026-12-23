import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const devices=new Set(['iPhone','iPad','Android','浏览器']);
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const invalid=()=>{throw Error('Invalid device grant')};

// Include unselected roots: deleting a nested restriction could enlarge the
// scope of a previously granted parent. Only this fingerprint goes to disk.
export function binding({file,origin,accountKey,roots,days}){
  if(typeof origin!=='string'||!origin.startsWith('https://')||new URL(origin).origin!==origin||
     !path.isAbsolute(file)||typeof accountKey!=='string'||!accountKey.trim()||
     ![7,30].includes(days)||!Array.isArray(roots)||!roots.length)invalid();
  const ids=new Set();
  const scope=roots.map(r=>{
    if(typeof r.id!=='string'||!r.id||ids.has(r.id)||!path.isAbsolute(r.path)||typeof r.desktop!=='boolean')invalid();
    ids.add(r.id);
    return [r.id,path.resolve(r.path),r.desktop];
  }).sort(([a],[b])=>a<b?-1:a>b?1:0);
  return {file:path.resolve(file),origin,days,ids,key:sha([origin,accountKey,scope,days])};
}

function verifyFile(file){
  if(!path.isAbsolute(file)||path.relative(path.dirname(file),fs.realpathSync.native(path.dirname(file)))!=='')invalid();
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(stat&&(!stat.isFile()||stat.nlink!==1))invalid();
  return stat;
}

export function forget(file){
  // Remove the old grant first. If interrupted, a leftover pending file
  // never authorizes a device.
  for(const name of [file,file+'.pending'])if(verifyFile(name))fs.unlinkSync(name);
}

function decode(ctx,rows){
  const records=new Map(),digests=new Set(),now=Date.now();
  if(!Array.isArray(rows)||rows.length>8)invalid();
  for(const r of rows){
    const {id,device,digest,expires,lastSeen,roots,scopeVersion,readOnly,desktopRelay,desktopApproval=false}=r;
    if(typeof id!=='string'||!idPattern.test(id)||records.has(id)||!devices.has(device)||
       typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest)||digests.has(digest)||
       !Number.isSafeInteger(scopeVersion)||scopeVersion<1||
       typeof readOnly!=='boolean'||typeof desktopRelay!=='boolean'||readOnly&&desktopRelay||
       typeof desktopApproval!=='boolean'||desktopApproval&&!desktopRelay||
       !Array.isArray(roots)||new Set(roots).size!==roots.length||roots.some(root=>!ctx.ids.has(root))||
       !Number.isSafeInteger(lastSeen)||lastSeen<1||lastSeen>now||
       !Number.isSafeInteger(expires)||expires<=lastSeen||expires-lastSeen>ctx.days*86400000)invalid();
    digests.add(digest);
    records.set(id,{id,device,digest:Buffer.from(digest,'hex'),expires,lastSeen,roots,scopeVersion,
      readOnly,desktopRelay,desktopApproval,pending:false});
  }
  return records;
}

export function restore(ctx){
  const {file}=ctx;
  const stat=verifyFile(file);
  if(verifyFile(file+'.pending')){forget(file);return new Map()}
  if(!stat)return new Map();
  if(stat.size>512*1024){forget(file);return new Map()}
  const data=fs.readFileSync(file,'utf8');
  try{
    const {version,key,rows,checksum}=JSON.parse(data);
    if(version!==1||key!==ctx.key||checksum!==sha([key,rows]))invalid();
    return decode(ctx,rows);
  }catch{
    // Never revive old grants by switching back to the previous configuration.
    forget(file);
    return new Map();
  }
}

export function save(ctx,records){
  const {file,key}=ctx;
  try{
    const rows=[];
    for(const d of records.values()){
      if(d.pending!==false)continue;
      const {id,device,digest,expires,lastSeen,roots,scopeVersion,readOnly,desktopRelay,desktopApproval=false}=d;
      rows.push({id,device,digest:digest.toString('hex'),expires,lastSeen,roots,scopeVersion,readOnly,desktopRelay,desktopApproval});
    }
    decode(ctx,rows);
    if(verifyFile(file+'.pending'))invalid();
    verifyFile(file);
    const data=JSON.stringify({version:1,key,rows,checksum:sha([key,rows])});
    if(Buffer.byteLength(data)>512*1024)invalid();
    // A crash after starting a revocation must not restore the older file.
    fs.writeFileSync(file+'.pending',data,{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(file+'.pending',file);
  }catch(e){
    try{forget(file)}catch{}
    throw e;
  }
}
