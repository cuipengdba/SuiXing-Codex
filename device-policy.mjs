import path from 'node:path';
import {fault} from './jobs.mjs';

const denied=()=>fault('此设备没有访问该项目的权限。',403);
const unavailable=()=>fault('未找到可访问的对话。',404);
function contains(parent,child){
  const rel=path.relative(path.resolve(parent).toLowerCase(),path.resolve(child).toLowerCase());
  return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
}
// Do not attach preview content to a device record. Pairing.info() exposes
// those records to the admin UI. Changing a grant invalidates even A → B → A.
const previews=new WeakMap();
const rootSignature=d=>JSON.stringify([d?.scopeVersion||0,d?.readOnly===true,d?.desktopRelay===true,d?.roots??null]);
export function assignRoots(d,ids,spaces,readOnly=d?.readOnly??false,expected,desktopRelay=false){
  const known=new Set(spaces.list().map(r=>r.id));
  if(!d||!Array.isArray(ids)||ids.some(id=>!known.has(id)))fault('请重新选择当前项目。',400);
  if(typeof readOnly!=='boolean'||typeof desktopRelay!=='boolean'||(readOnly&&desktopRelay))fault('设备权限无效。',400);
  if(expected!==undefined&&expected!==(d.scopeVersion||0))fault('权限已变化，请重新打开设备设置。',409);
  d.roots=[...new Set(ids)];
  d.readOnly=readOnly;
  // An old panel cannot carry a relay grant over to a different set of roots.
  d.desktopRelay=desktopRelay;
  d.scopeVersion=(d.scopeVersion||0)+1;
  previews.delete(d);
  return d.roots;
}

export class DevicePolicy{
  constructor(spaces,jobs,device,pc=false){
    this.spaces=spaces;this.jobs=jobs;this.device=device;this.pc=pc;
    this.before=rootSignature(device);
    this.readOnly=!pc&&device?.readOnly===true;
    this.desktopRelay=pc||(!this.readOnly&&!device?.pending&&device?.desktopRelay===true);
    if(this.readOnly){
      const generation=jobs.catalog?.generation;
      let cache=previews.get(device);
      if(!cache||cache.generation!==generation){
        cache={generation,rows:new Map()};
        previews.set(device,cache);
      }
      this.views=cache.rows;
    }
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
  canRelay(t){
    return this.desktopRelay&&this.can(t)&&this.roots.some(r=>r.id===t.rootId&&r.desktop===true);
  }
  root(rootId='default'){
    if(!this.current()||!this.allowed.has(rootId))denied();
    return rootId;
  }
  workspace(){return this.can({rootId:'default'})?this.jobs.root:''}
  thread(id){
    if(typeof id!=='string'||!id)unavailable();
    let t;
    try{t=this.jobs.find(id,this.views)}catch{unavailable()}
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
  threadResult(t){
    if(!this.readOnly){
      if(!t.control?.desktopDelivery||this.canRelay(t))return t;
      const {desktopDelivery,desktopStage,desktopCheckedAt,...control}=t.control;
      if(control.mode==='waiting')control.note='请等电脑更新原会话后再核对。';
      return {...t,control};
    }
    return {...t,approval:undefined,activity:undefined,timeline:undefined,question:undefined,control:{mode:'readOnly',source:t.control?.source,
      canSend:false,canApprove:false,canStop:false,note:'此设备只能查看对话和下载已授权文件。'}};
  }
  send(v){
    if(this.readOnly)fault('此设备只有查看权限。',403);
    if(v.id)return this.thread(v.id);
    return this.root(v.rootId||'default');
  }
  state(obj){
    const threads=obj.threads.filter(t=>this.can(t));
    const visible=new Set(threads.map(t=>t.id));
    const activeIds=(obj.activeIds||[]).filter(id=>visible.has(id));
    return {...obj,readOnly:this.readOnly,desktopRelay:this.desktopRelay&&this.current(),
      ...(Array.isArray(obj.queue)?{queue:this.queue(obj.queue)}:{}),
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
