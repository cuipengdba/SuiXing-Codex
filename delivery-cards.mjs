import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fault} from './jobs.mjs';

// A citation is untrusted text. Never expose its path or accept a path from
// the card link. A token refers to a particular file version on this device.
const unavailable='文件已移动、已替换或不在项目开放范围内。';
const stale=()=>fault('文件卡片已过期或授权已变化，请刷新对话。',409);
const citation=/:{1,2}codex-file-citation[ \t]*\{((?:"[^"\r\n]*"|[^"\r\n}])*)\}|:{1,2}codex-file-citation[ \t]*\{[^\r\n]*/g;
const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');

function resolveFile(spaces,t,raw){
  if(!raw||raw.length>8192||/^(?:[\\/]{2}|[a-z]:(?![\\/]))/i.test(raw)||
    raw.split(/[\\/]/).some(s=>s==='.'||s==='..'))return;
  const cwd=spaces.cwd(t.rootId,t.dir||'');
  const full=path.resolve(cwd,raw);
  const local=path.relative(cwd,full);
  if(!local||path.isAbsolute(local)||local==='..'||local.startsWith('..'+path.sep))return;
  const rel=path.relative(spaces.cwd(t.rootId,''),full);
  const file=spaces.file(t.rootId,rel);
  return {rel,file};
}

export class DeliveryCards{
  #byCitation=new Map();
  #byToken=new Map();
  constructor(spaces){this.spaces=spaces}
  #card(scope,t,at,raw){
    const {id,rootId,dir=''}=t;
    if(!scope||!raw)return {error:unavailable};
    const key=digest([scope,id,rootId,dir,at,raw]);
    const prior=this.#byCitation.get(key);
    if(prior)return prior.card;
    try{
      const {rel,file}=resolveFile(this.spaces,t,raw);
      const card={name:file.name,size:file.size,token:randomUUID()};
      const row={card,scope,id,rootId,dir,rel,version:file.version};
      if(this.#byCitation.size>=1024){
        const [first,old]=this.#byCitation.entries().next().value;
        this.#byCitation.delete(first);
        this.#byToken.delete(old.card.token);
      }
      this.#byCitation.set(key,row);
      this.#byToken.set(card.token,row);
      return card;
    }catch{return {error:unavailable}}
  }
  render(data,t,scope){
    if(!Array.isArray(data.messages))return data;
    let budget=32;
    const messages=data.messages.map(item=>{
      if(item.role!=='assistant'||!item.text?.includes(':codex-file-citation'))return item;
      const deliveries=[];
      const text=item.text.replace(citation,(_,attrs)=>{
        if(!budget||deliveries.length>=8)return '（文件较多，请从项目目录查看）';
        budget--;
        const raw=attrs?.match(/(?:^|\s)path\s*=\s*"([^"]+)"/)?.[1]?.replaceAll('\\\\','\\');
        const card=this.#card(scope,t,item.at,raw);
        if(!deliveries.includes(card))deliveries.push(card);
        return '';
      }).trim();
      return {...item,text,deliveries};
    });
    return {...data,messages};
  }
  open(token,policy,scope){
    const row=this.#byToken.get(token);
    if(!scope||row?.scope!==scope)stale();
    const t=policy.thread(row.id);
    if(t.rootId!==row.rootId||(t.dir||'')!==row.dir)stale();
    const root=policy.root(row.rootId);
    try{
      const file=this.spaces.file(root,row.rel);
      if(file.version===row.version)return file;
    }catch{}
    fault(unavailable,409);
  }
}
