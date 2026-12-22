import path from 'node:path';
import {fault} from './jobs.mjs';

const denied=()=>fault('此设备没有访问该项目的权限。',403);
const unavailable=()=>fault('未找到可访问的对话。',404);
function contains(parent,child){
  const rel=path.relative(path.resolve(parent).toLowerCase(),path.resolve(child).toLowerCase());
  return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
}
const epochs=new WeakMap();
const rootSignature=d=>JSON.stringify([epochs.get(d)||0,d?.roots??null]);
export function assignRoots(d,ids,spaces){
  const known=new Set(spaces.list().map(r=>r.id));
  if(!d||!Array.isArray(ids)||ids.some(id=>!known.has(id)))fault('请重新选择当前项目。',400);
  d.roots=[...new Set(ids)];
  epochs.set(d,(epochs.get(d)||0)+1);
  return d.roots;
}

export class DevicePolicy{
  constructor(spaces,jobs,device,pc=false){
    this.spaces=spaces;this.jobs=jobs;this.device=device;this.pc=pc;
    this.before=rootSignature(device);
    const all=pc||device&&!device.pending?spaces.list():[];
    const ids=pc||device?.roots===undefined?all.map(root=>root.id):device.roots;
    const selected=new Set(Array.isArray(ids)?ids:[]);
    // A shell command or a prior conversation in a parent workspace can refer
    // to any of its children. Hiding a child in the file picker is insufficient.
    const hidden=all.filter(root=>!selected.has(root.id));
    this.roots=all.filter(root=>selected.has(root.id)&&
      !hidden.some(child=>contains(root.path,child.path)));
    this.allowed=new Set(this.roots.map(root=>root.id));
  }
  current(){return this.pc||!!this.device&&!this.device.pending&&this.before===rootSignature(this.device)}
  can(t){return this.current()&&!!t&&this.allowed.has(t.rootId)}
  root(rootId='default'){
    if(!this.current()||!this.allowed.has(rootId))denied();
    return rootId;
  }
  workspace(){return this.can({rootId:'default'})?this.jobs.root:''}
  thread(id){
    if(typeof id!=='string'||!id)unavailable();
    let t;
    try{t=this.jobs.find(id)}catch{unavailable()}
    if(!this.can(t))unavailable();
    return t;
  }
  async open(id){
    if(typeof id!=='string'||!/^desk-[\da-f-]{36}$/i.test(id))unavailable();
    await this.jobs.catalog.refresh();
    const row=this.jobs.catalog.locate(id.slice(5));
    if(!this.can(row))unavailable();
    return row;
  }
  send(v){
    if(v.id)return this.thread(v.id);
    return this.root(v.rootId||'default');
  }
  state(obj){
    const threads=obj.threads.filter(t=>this.can(t));
    const visible=new Set(threads.map(t=>t.id));
    const activeIds=(obj.activeIds||[]).filter(id=>visible.has(id));
    return {...obj,...(Array.isArray(obj.queue)?{queue:this.queue(obj.queue)}:{}),
      workspace:this.workspace(),roots:obj.roots.filter(r=>this.allowed.has(r.id)&&this.current()),
      threads,activeIds,activeId:activeIds[0]||null};
  }
  desktop(obj){return {...obj,threads:obj.threads.filter(t=>this.can(t))}}
  queue(rows){return rows.filter(row=>this.can(row))}
}

const actions=new Set(['pair','allow','deny','revoke','scope','logout','expire','connect','disconnect']);
const deviceTypes=new Set(['iPhone','iPad','Android','浏览器','电脑']);
export class DeviceAudit{
  #entries=[];
  record(action,d,count=0){
    if(!actions.has(action))return;
    const device=deviceTypes.has(d?.device)?d.device:'浏览器';
    this.#entries.unshift({at:Date.now(),device,action,count:Number.isSafeInteger(count)&&count>=0?count:0});
    if(this.#entries.length>100)this.#entries.length=100;
  }
  list(){return this.#entries.map(row=>({...row}))}
}
