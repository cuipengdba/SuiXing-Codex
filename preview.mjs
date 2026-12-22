import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {fault} from './jobs.mjs';

const sampleLimit=12*1024*1024;
// Decode a small, explicitly selected OOXML member in memory. No extraction,
// relationship following, macros, DTD expansion or HTML rendering.
export function officeSample(buf){
  const floor=Math.max(0,buf.length-65557);
  let tail=buf.length-22;
  while(tail>=floor&&buf.readUInt32LE(tail)!==0x06054b50)tail--;
  if(tail<floor)return '';
  let off=buf.readUInt32LE(tail+16);
  const parts=[];
  let budget=2*1024*1024;
  for(let i=0;i<Math.min(buf.readUInt16LE(tail+10),1500)&&budget>0;i++){
    if(off+46>tail||buf.readUInt32LE(off)!==0x02014b50)break;
    const nameLen=buf.readUInt16LE(off+28);
    const name=buf.toString('utf8',off+46,off+46+nameLen);
    const start=buf.readUInt32LE(off+42),method=buf.readUInt16LE(off+10);
    const count=buf.readUInt32LE(off+20),size=buf.readUInt32LE(off+24),flags=buf.readUInt16LE(off+8);
    off+=46+nameLen+buf.readUInt16LE(off+30)+buf.readUInt16LE(off+32);
    if(!/^(?:word\/document|ppt\/slides\/slide[1-3]|xl\/(?:sharedStrings|worksheets\/sheet1))\.xml$/.test(name))continue;
    if((flags&1)||![0,8].includes(method)||!size||size>budget||count>sampleLimit||start+30>tail||buf.readUInt32LE(start)!==0x04034b50)continue;
    const first=start+30+buf.readUInt16LE(start+26)+buf.readUInt16LE(start+28);
    if(first+count>tail)continue;
    budget-=size;
    const data=buf.subarray(first,first+count);
    let content;
    try{content=method===8?inflateRawSync(data,{maxOutputLength:size}):data}catch{continue}
    if(content.length!==size)continue;
    const xml=content.toString('utf8');
    for(const m of xml.matchAll(/<(?:w:t|a:t|t|v)(?:\s[^<>]*)?>([^<>]*)<\//g)){
      if(m[1])parts.push(m[1].slice(0,800));
      if(parts.length>=128)break;
    }
    if(parts.length>=128)break;
  }
  return parts.join(' ').slice(0,3000).replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
}
export function summarize(name,buf){
  if(!buf)return {kind:'file'};
  if(/\.(?:docx|xlsx|pptx)$/i.test(name))return {kind:'office',text:officeSample(buf)};
  if(/\.pdf$/i.test(name)&&buf.toString('ascii',0,5)==='%PDF-'){
    const header=buf.toString('latin1',0,Math.min(512*1024,buf.length));
    const title=header.match(/\/Title\s*\(([^()\r\n]{1,180})\)/)?.[1];
    const count=header.match(/\/Count\s+([0-9]{1,6})\b/)?.[1];
    return {kind:'pdf',text:[title,count?'页树计数约 '+count:'','仅预览 PDF 元数据。保存后用系统阅读器查看正文。'].filter(Boolean).join('\n')};
  }
  if(/\.(?:png|jpe?g|webp|gif|heic|heif|avif)$/i.test(name))return {kind:'photo'};
  if(/\.(?:txt|md|json|csv|tsv|log|xml|html?|css|[cm]?js|tsx?|jsx|py|sql|patch|diff|ya?ml|toml|sh|rs|go|java|cs|cpp)$/i.test(name))
    return {kind:'text',text:buf.toString('utf8',0,Math.min(6000,buf.length)).replace(/\0/g,'')};
  return {kind:'file'};
}
export async function inspectFile(file,authorized){
  const h=createHash('sha256'),chunks=file.size<=sampleLimit?[]:null;
  let size=0;
  for await(const part of file.open()){
    if(!authorized())fault('设备授权已变化。',403);
    h.update(part);size+=part.length;chunks?.push(part);
  }
  if(size!==file.size)fault('读取期间文件发生变化，请刷新。',409);
  return {name:file.name,size,sha256:h.digest('hex'),...summarize(file.name,chunks?Buffer.concat(chunks):null)};
}
