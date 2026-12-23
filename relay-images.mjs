import path from 'node:path';
import {createHash} from 'node:crypto';
import {fault} from './jobs.mjs';

const limit=8*1024*1024;
const imagePath=s=>typeof s==='string'&&s.length<=8192&&/\.(png|jpe?g|webp)$/i.test(s);
export const imagePaths=v=>Array.isArray(v)&&v.length>=1&&v.length<=8&&
  v.every(imagePath)&&new Set(v).size===v.length;
export const checkedImages=v=>Array.isArray(v)&&v.length>=1&&v.length<=8&&
  v.every(a=>a&&Object.keys(a).length===2&&typeof a.version==='string'&&/^[\da-f]{64}$/.test(a.version))&&
  imagePaths(v.map(a=>a.path));

// Record evidence of the exact image bytes and order. A text-only echo with
// the same client ID is insufficient; never store the payload in the receipt.
export function relayIdentity(clientId,content){
  const images=Array.isArray(content)?content.filter(i=>i?.type==='image'):[];
  if(!images.length)return clientId;
  const hash=createHash('sha256');
  for(const image of images)hash.update(String(image.url)).update('\0');
  return clientId+'#'+hash.digest('hex');
}

function mime(file,b){
  if(/\.png$/i.test(file)&&b.length>=45&&b.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&
    b.toString('latin1',12,16)==='IHDR'&&b.subarray(-8).toString('hex')==='49454e44ae426082')return 'image/png';
  if(/\.jpe?g$/i.test(file)&&b.length>=12&&b[0]===255&&b[1]===216&&b[2]===255&&
    b.at(-2)===255&&b.at(-1)===217)return 'image/jpeg';
  if(/\.webp$/i.test(file)&&b.length>=20&&b.toString('latin1',0,4)==='RIFF'&&
    b.readUInt32LE(4)===b.length-8&&/^WEBPVP8[ LX]$/.test(b.toString('latin1',8,16)))return 'image/webp';
  fault('图片格式与扩展名不符或文件不完整，请重新选择。',400);
}

const changed=()=>fault('图片已移动或发生变化，本次没有发送。请核对附件后再试。',409);

// Preflight returns only relative names, sizes and version digests. On the
// confirmed request, read again into bounded memory before queue submission.
// The desktop receives a snapshot, never an absolute path to open later.
export async function relayImages(spaces,t,paths,guard,expected){
  if(!imagePaths(paths))fault('直发附件仅支持 PNG、JPEG 和 WebP 图片。',400);
  const {rootId,dir=''}=t;
  guard();
  const cwd=spaces.cwd(rootId,dir);
  if(!t.workspace||path.relative(t.workspace,cwd)!=='')fault('对话目录已变化，请刷新。',409);
  let total=0;
  const files=paths.map(rel=>{
    const file=spaces.file(rootId,rel);
    const local=path.relative(cwd,file.full);
    if(!local||path.isAbsolute(local)||local==='..'||local.startsWith('..'+path.sep))
      fault('图片必须在原会话的工作目录内。',403);
    total+=file.size;
    if(total>limit)fault('直发图片合计不能超过 8 MB，可保留附件改用普通发送。',413);
    return file;
  });
  const attachments=[],images=[];
  for(const [i,file] of files.entries()){
    guard();
    let size=0;
    const chunks=[];
    for await(const part of file.open()){
      guard();size+=part.length;
      if(size>file.size)changed();
      chunks.push(part);
    }
    if(size!==file.size)changed();
    const data=Buffer.concat(chunks),type=mime(file.name,data);
    const version=createHash('sha256').update(file.version).update('\0').update(data).digest('hex');
    attachments.push({path:paths[i],version});
    if(expected){
      if(expected[i]?.path!==paths[i]||expected[i]?.version!==version)changed();
      images.push({type:'image',url:'data:'+type+';base64,'+data.toString('base64')});
    }
  }
  guard();
  if(files.some((file,i)=>spaces.file(rootId,paths[i]).version!==file.version))changed();
  return {attachments,total,images};
}
