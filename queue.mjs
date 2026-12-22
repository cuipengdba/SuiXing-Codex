import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {fault} from './jobs.mjs';

const key=full=>path.resolve(full).toLowerCase();
const finished=row=>row.status==='sent'||row.status==='failed';
export function overlappingWorkspaces(left,right){
  const a=key(left),b=key(right);
  return a===b||a.startsWith(b+path.sep)||b.startsWith(a+path.sep);
}
const signature=body=>createHash('sha256').update(JSON.stringify(body)).digest('hex');

function target(jobs,body){
  const t=body.id?jobs.find(body.id):null;
  const rootId=t?.rootId??body.rootId??'default',dir=t?.dir??body.dir??'';
  const workspace=jobs.spaces.cwd(rootId,dir);
  const files=body.attachments.map(rel=>{
    const full=jobs.spaces.file(rootId,rel).full;
    if(!key(full).startsWith(key(workspace)+path.sep))fault('附件必须在当前对话的目录内。');
    return key(full);
  });
  return {t,rootId,dir,workspace:key(workspace),files};
}

export function conflicts(active,workspace,files=[],except){
  const paths=new Set(files.map(key));
  let shared=false;
  for(const job of active.values()){
    if(job===except)continue;
    if(job.attachmentPaths?.some(file=>paths.has(key(file))))return '其他任务正使用同一附件，请等待其结束。';
    if(overlappingWorkspaces(workspace,job.t.workspace))shared=true;
  }
  return shared?'其他任务正在使用相同或嵌套目录，可能同时写入文件。':'';
}

// Queues only exist for the current pairing and catalog generation. Unlike a
// connection retry, queuing always requires an explicit action by the sender.
export class TaskQueue{
  constructor(jobs){this.jobs=jobs;this.rows=new Map()}
  allowed(row){
    try{
      return !row.cancelled&&row.authorized()&&this.jobs.bridge.ready&&
        this.jobs.bridge.accountKey===row.account&&this.jobs.catalog.generation===row.generation;
    }catch{return false}
  }
  prune(){
    for(const row of this.rows.values()){
      if(!this.allowed(row)||(finished(row)&&Date.now()-row.finishedAt>30*60000))this.drop(row);
    }
  }
  pendingFor(threadId){
    this.prune();
    return [...this.rows.values()].some(row=>!finished(row)&&row.threadId===threadId);
  }
  add(v,owner,authorized){
    this.prune();
    const jobs=this.jobs;
    if(!owner||typeof authorized!=='function'||!authorized())fault('设备授权已失效。',403);
    if(!jobs.bridge.ready||!jobs.bridge.accountKey||jobs.failedSave)fault('请等待电脑连接后再排队。',503);
    if(typeof v.requestId!=='string'||!/^[a-z0-9_-]{16,96}$/i.test(v.requestId))fault('排队需要有效的发送编号。');
    if(typeof v.text!=='string'||!v.text.trim()||v.text.length>16000)fault('请输入 1 至 16000 个字符。');
    if(v.id&&(typeof v.id!=='string'||typeof v.revision!=='string'||!v.revision))fault('请刷新对话再排队。',409);
    if(v.attachments!=null&&(!Array.isArray(v.attachments)||v.attachments.length>8||
      v.attachments.some(x=>typeof x!=='string')))fault('附件无效或数量过多。');
    const body={requestId:v.requestId,id:v.id||null,revision:v.revision,text:v.text,
      rootId:v.rootId,dir:v.dir,model:v.model||'',effort:v.effort||'',attachments:[...(v.attachments||[])]};
    const intent=signature(body);
    for(const row of this.rows.values())if(row.requestId===body.requestId){
      if(row.owner===owner&&row.intent===intent)return {id:row.id};
      fault('本次排队编号已被使用，请查看队列。',409);
    }
    if(this.rows.size>=100||this.list(owner).length>=30)fault('队列已满，请先移除不需要的记录。',409);
    const {t,rootId,dir,workspace,files}=target(jobs,body);
    if(t&&(t.revision!==v.revision||jobs.active.has(t.id)||jobs.forks?.active.has(t.id)||t.desktopBusy))fault('当前轮次未结束或记录已变化，请刷新后再排队。',409);
    const id=randomUUID();
    this.rows.set(id,{id,body,owner,authorized,intent,requestId:body.requestId,rootId,dir,workspace,files,
      threadId:t?.id||null,account:jobs.bridge.accountKey,generation:jobs.catalog.generation,
      title:[...body.text.trim().replace(/\s+/g,' ')].slice(0,48).join(''),createdAt:Date.now(),status:'waiting',error:''});
    return {id};
  }
  conflict(row){
    if(finished(row)||row.status==='running')return '';
    return conflicts(this.jobs.active,row.workspace,row.files);
  }
  list(owner){
    this.prune();
    const out=[];
    for(const row of this.rows.values())if(row.owner===owner){
      const {id,title,threadId,rootId,dir,status,error,createdAt,requestId}=row;
      out.push({id,title,threadId,rootId,dir,status,error,createdAt,requestId,conflict:this.conflict(row)});
    }
    return out;
  }
  control(id,owner,action){
    this.prune();
    const row=this.rows.get(id);
    if(!row||row.owner!==owner)fault('没有找到这个排队任务。',404);
    if(row.status==='running')fault('正在交付，请在原对话中查看进度。',409);
    if(action==='remove')this.drop(row);
    else if(action==='pause'&&row.status==='waiting')row.status='paused';
    else if(action==='resume'&&row.status==='paused')row.status='waiting';
    else fault('任务状态已变化，请刷新队列。',409);
    return {ok:true};
  }
  drop(row){
    // Once handed off, removing a queue receipt must not revoke a live worker.
    // The worker still enforces its own account, device and project checks.
    if(!finished(row))row.cancelled=true;
    this.rows.delete(row.id);
  }
  revoke(owner){for(const row of this.rows.values())if(row.owner===owner)this.drop(row)}
  clear(){for(const row of this.rows.values())this.drop(row)}
  tick(){
    if(!this.pending)this.pending=Promise.resolve().then(()=>this.run()).finally(()=>{this.pending=null});
    return this.pending;
  }
  async run(){
    this.prune();
    const {jobs}=this;
    for(const row of this.rows.values()){
      if(!this.allowed(row)){this.drop(row);continue}
      if(row.status!=='waiting'||jobs.failedSave||jobs.active.size>=jobs.limit||this.conflict(row))continue;
      row.status='running';
      try{
        const {t,rootId,dir,workspace}=target(jobs,row.body);
        if(rootId!==row.rootId||dir!==row.dir||workspace!==row.workspace||
          t&&(t.revision!==row.body.revision||t.desktopBusy||jobs.active.has(t.id)))fault('对话或目录已变化，请在原对话重新确认。',409);
        const {id}=await jobs.send(row.body,row.owner,()=>this.allowed(row),
          {queued:true,canStart:()=>!conflicts(jobs.active,row.workspace,row.files)});
        row.threadId=id;row.status='sent';
      }catch(e){
        if(!this.allowed(row)){this.drop(row);continue}
        // Never loop on an ambiguous RPC or transport failure.
        row.status='failed';
        row.error=e?.httpStatus?e.message:'无法确认是否已交付，请核对原对话，勿重复发送。';
      }finally{
        row.finishedAt=Date.now();
        delete row.body;
      }
    }
  }
}
