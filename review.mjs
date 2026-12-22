import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {safeName} from './workspaces.mjs';
import {fault} from './jobs.mjs';

const limit=1024*1024;
const block=12000;
const under=(folder,file)=>{
  const rel=path.relative(folder,file);
  return rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
};
function normalize(t,spaces,file){
  if(typeof file!=='string'||!file||file.length>4096||/^[\\/]{2}|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(file))return null;
  const full=path.resolve(t.workspace,file);
  if(!under(t.workspace,full)||!safeName(path.basename(full)))return null;
  const relative=path.relative(t.workspace,full);
  if(relative.split(path.sep).some(p=>/^[. ]|[. ]$|[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(p)))return null;
  try{
    const rel=path.relative(spaces.cwd(t.rootId),full).split(path.sep).join('/');
    // A new or deleted file may be absent. Its parent must still be a
    // verified workspace directory, never a link into another location.
    spaces.cwd(t.rootId,path.posix.dirname(rel)==='.'?'':path.posix.dirname(rel));
    try{spaces.file(t.rootId,rel)}catch(e){if(e.httpStatus!==404)return null}
  }catch{return null}
  return relative.split(path.sep).join('/');
}
function patchText(kind,diff){
  if(typeof diff!=='string'||!diff||diff.length>limit||diff.includes('\0'))return null;
  if(kind==='update')return diff;
  const sign=kind==='add'?'+':'-';
  const text=sign+diff.replace(/\n(?!$)/g,'\n'+sign);
  return text.length<=limit?text:null;
}
const metadata=({text,index,...meta})=>meta;
function pageEnd(text,start) {
  let end=Math.min(text.length,start+block);
  if(end<text.length){
    const newline=text.lastIndexOf('\n',end-1);
    if(newline>start+block/2)end=newline+1;
    if(/[\uD800-\uDBFF]/.test(text[end-1]))end--;
  }
  return end;
}
// Keep only page anchors and a bounded hunk directory, not a DOM-sized array
// for every line of every changed file. Line numbers come from unified hunks.
function patchIndex(text,kind){
  const pages=[],hunks=[],starts=[];
  for(let i=0;i<text.length;i=pageEnd(text,i))pages.push(i);
  let before=kind==='delete'?1:0,after=kind==='add'?1:0,inHunk=kind!=='update';
  let added=0,removed=0,sections=0,page=0;
  for(let start=0;start<text.length;){
    let end=text.indexOf('\n',start);
    if(end<0)end=text.length;
    const line=text.slice(start,end);
    const match=kind==='update' && /^@@ -(\d{1,9})(?:,\d+)? \+(\d{1,9})(?:,\d+)? @@/.exec(line);
    if(match){
      before=Number(match[1]);after=Number(match[2]);inHunk=true;sections++;
      if(hunks.length<200)hunks.push({offset:start,before,after});
    }
    // A page boundary can be inside an exceptionally long line. Carry
    // its original marker and starting numbers instead of guessing from text.
    const sign=match || line.startsWith('@@') || (!inHunk && /^(?:--- |\+\+\+ |diff --git )/.test(line)) ? '@' : ['+','-',' '].includes(line[0]) ? line[0] : '';
    while(page<pages.length&&pages[page]<=end){
      starts.push({before,after,inHunk,sign,continued:pages[page]!==start});
      page++;
    }
    if(sign==='+'){added++;if(after)after++}
    else if(sign==='-'){removed++;if(before)before++}
    else if(sign===' '){if(after)after++;if(before)before++}
    start=end+1;
  }
  return {pages,starts,hunks,stats:{added,removed,sections}};
}

export class Review{
  constructor(t,spaces){
    this.t=t;this.spaces=spaces;
    this.records=new Map();this.items=new Map();this.size=0;
  }
  update(id,changes){
    if(!id||!Array.isArray(changes))return;
    const old=this.items.get(id);
    if(old)for(const c of old){
      this.size-=c.size;
      this.records.delete(c.id);
    }
    this.items.delete(id);
    if(!changes.length||changes.length+this.records.size>100)return;
    const next=[];
    let size=0;
    for(const c of changes){
      const source=normalize(this.t,this.spaces,c?.path);
      const moved=c?.kind?.move_path??c?.kind?.movePath;
      const destination=moved==null?null:normalize(this.t,this.spaces,moved);
      if(!source||(moved!=null&&!destination))return;
      const kind=['add','delete','update'].includes(c.kind?.type)?c.kind.type:'update';
      const text=c.kind?.type===kind&&this.size+size<4*limit?patchText(kind,c.diff):null;
      const available=!!text&&this.size+size+text.length<=4*limit;
      const row={id:randomUUID(),kind,path:destination?source+' → '+destination:source,
        size:available?text.length:0,available,text:available?text:null};
      if(available){
        row.index=patchIndex(text,kind);
        row.stats=row.index.stats;
      }
      next.push(row);size+=row.size;
    }
    this.size+=size;
    this.items.set(id,next);
    for(const row of next)this.records.set(row.id,row);
  }
  list(itemId){
    return (itemId===undefined?[...this.records.values()]:this.items.get(itemId)||[]).map(metadata);
  }
  read(id,offset){
    const row=this.records.get(id);
    if(!row?.available)fault('未找到可查看的变更，可能已过期或超出预览范围。',404);
    const start=Number(offset??0);
    if(!Number.isSafeInteger(start)||start<0||start>=row.size)fault('变更页码无效。');
    const end=pageEnd(row.text,start);
    const {pages,hunks,starts}=row.index;
    const anchor=starts[pages.indexOf(start)];
    return {...metadata(row),text:row.text.slice(start,end),nextOffset:end<row.size?end:null,
      pages,hunks,anchor};
  }
}

export function approvalInfo(task,p,command){
  const t=task.t;
  const cwd=p.cwd??t.workspace;
  if(typeof cwd!=='string'||!path.isAbsolute(cwd))return;
  for(const target of [cwd,p.grantRoot].filter(x=>x!=null)){
    if(typeof target!=='string'||!path.isAbsolute(target))return;
    const rel=path.relative(t.workspace,target);
    if(rel&&!under(t.workspace,target))return;
    try{task.jobs.spaces.cwd(t.rootId,path.relative(task.jobs.spaces.cwd(t.rootId),target))}catch{return}
  }
  if(command&&(!p.command||typeof p.command!=='string'||typeof p.kind==='string'&&p.kind!=='command'))return;
  const changes=command?[]:task.review.list(p.itemId??null);
  const operation=command?p.command:changes.map(c=>c.path).join('\n');
  if(!operation)return;
  const incomplete=changes.some(c=>!c.available);
  const risk=command?
    '命令可能扩大访问范围并修改本地文件。请核对完整命令与运行目录。':
    incomplete?'部分文件无法完整预览，请拒绝并回到电脑核对。':
    changes.some(c=>c.kind==='delete')?'包含删除操作，请逐项核对即将移除的内容。':'请逐项核对新增、删除的内容和文件路径。';
  const detail=[risk,p.reason,cwd,p.grantRoot,operation].filter(Boolean).join('\n');
  if(detail.length>12000||/[\u0000\u202a-\u202e\u2066-\u2069]/u.test(detail))return;
  return {kind:command?'command':'file',cwd,risk,detail,changes,canAccept:!incomplete};
}
