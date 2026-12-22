import fs from 'node:fs/promises';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {fault} from './jobs.mjs';

// Bound enumeration separately from file reads. Avoid materializing huge directories.
const concurrent=new Set();
const textExtension=/\.(?:txt|mdx?|rst|log|csv|tsv|jsonl?|ndjson|ya?ml|toml|ini|xml|html?|css|scss|less|vue|svelte|jsx?|[mc]js|tsx?|[mc]ts|pyi?|c|cc|cpp|cxx|h|hpp|cs|java|kt|rs|go|rb|php|swift|sql|lua|dart|r|tex|bib|diff|patch|graphql|proto|sh|ps1)$/i;
const textOnly=name=>textExtension.test(name)||/^(?:readme|license|makefile|dockerfile)$/i.test(name);
const maxSize=512*1024;
async function guarded(device,allowed,work) {
  if (concurrent.has(device)||concurrent.size>=3) fault('搜索繁忙，请稍后重试。',429);
  concurrent.add(device);
  const check=()=>{if (!allowed()) fault('授权已变更。',403);};
  try {check();const result=await work(check);check();return result;}
  finally {concurrent.delete(device);}
}
async function readText(file,check) {
  const chunks=[];
  let bytes=0;
  for await (const part of file.open()) {
    check();
    bytes+=part.length;
    if (bytes>file.size) return null;
    chunks.push(part);
  }
  if (bytes!==file.size) return null;
  let text;
  try {text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));}
  catch {return null;}
  return /[\x00-\x08\x0b\x0e-\x1f]/.test(text)?null:text;
}
function excerpt(line,start,size) {
  const from=Math.max(0,start-56),to=from+size+100;
  return (from?'…':'')+line.slice(from,to).toWellFormed().trimEnd()+(to<line.length?'…':'');
}

export function searchProject(spaces,device,rootId,{dir='',word,kind='all'},allowed) {
  if (typeof word!=='string'||!word.trim()||word.length>100||/[\u0000-\u001f]/.test(word)||
      !word.isWellFormed()||typeof dir!=='string'||!['name','text','all'].includes(kind)) fault('请输入 1 到 100 个字符的搜索词。',400);
  const needle=word.trim().toLowerCase();
  return guarded(device,allowed,async check=>{
    const base=dir.replaceAll('\\','/');
    spaces.cwd(rootId,base);
    const folders=[base],hits=[];
    const until=performance.now()+4500;
    let entries=0,files=0,skipped=0,bytes=0,limited=false;
    scan: for (const folder of folders) {
      check();
      let handle;
      try {handle=await fs.opendir(spaces.cwd(rootId,folder));}
      catch {skipped++;continue;}
      for await (const e of handle) {
        if (++entries%12===0) await yieldTurn();
        check();
        if (entries>2400||files>=500||performance.now()>=until){limited=true;break scan;}
        const path=folder?folder+'/'+e.name:e.name;
        if (path.length>1600){limited=true;continue;}
        if (e.isDirectory()) {
          try {spaces.cwd(rootId,path);} catch {continue;}
          if (folders.length<160) folders.push(path); else limited=true;
          continue;
        }
        if (!e.isFile()||!spaces.safeName(e.name)) continue;
        let file;
        try {file=spaces.file(rootId,path);} catch {continue;}
        files++;
        const row={name:e.name,path,size:file.size};
        if (kind!=='text'&&e.name.toLowerCase().includes(needle)) {
          hits.push({...row,line:0});
          if (hits.length>=48){limited=true;break scan;}
        }
        if (kind==='name') continue;
        if (!textOnly(e.name)||file.size>maxSize) {skipped++;continue;}
        bytes+=file.size;
        if (bytes>8*1024*1024){limited=true;break scan;}
        let text;
        try {text=await readText(file,check);}
        catch {check();skipped++;continue;}
        if (text===null){skipped++;continue;}
        if (!text.toLowerCase().includes(needle)) continue;
        let n=0;
        for (const line of text.split(/\r\n?|\n/)) {
          n++;
          if (n%1024===0 && performance.now()>=until){limited=true;break scan;}
          const i=line.toLowerCase().indexOf(needle);
          if (i<0) continue;
          hits.push({...row,line:n,excerpt:excerpt(line,i,needle.length)});
          if (hits.length>=48){limited=true;break scan;}
        }
      }
    }
    return {hits,files,skipped,limited};
  });
}
