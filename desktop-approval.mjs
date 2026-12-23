import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fault} from './jobs.mjs';

const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
const visible=s=>typeof s==='string' && s.trim() && s.length<=16000 && s.isWellFormed() &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2060\ufeff\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufffd]/u.test(s) &&
  !/authorization\s*:|bearer\s+\S+|(?:password|passwd|api[_-]?key|access[_-]?token|secret)\s*[=:]|(?:ghp_|sk-)[a-z\d_-]{12,}|BEGIN [A-Z ]*PRIVATE KEY/i.test(s);
const canonical=s=>s.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/,'');
const sameDir=(a,b)=>typeof a==='string'&&typeof b==='string'&&path.isAbsolute(canonical(a))&&path.isAbsolute(canonical(b))&&
  path.relative(canonical(a),canonical(b))==='';
const stale=()=>fault('审批已结束、已交回电脑或授权已变化，请刷新原会话。',409);

// A single hook invocation owns a single reply. No decisions or command
// bodies are persisted. Missing evidence always leaves approval to Codex.
export function permissionInput(v){
  if(v?.hook_event_name!=='PermissionRequest'||!uuid(v.session_id)||!uuid(v.turn_id)||
    !['Bash','apply_patch'].includes(v.tool_name)||!visible(v.cwd)||v.agent_id||v.agent_type)return;
  const data=v.tool_input;
  if(!data||!visible(data.command)||Object.keys(data).some(k=>!['command','description','sandbox_permissions'].includes(k)))return;
  if(data.description && (!visible(data.description)||data.description.length>1200))return;
  if(data.sandbox_permissions!=null&&!['require_escalated','use_default'].includes(data.sandbox_permissions))return;
  return {remote:v.session_id,turn:v.turn_id,cwd:canonical(v.cwd),file:v.tool_name==='apply_patch',
    command:data.command,description:data.description||'',escalated:data.sandbox_permissions==='require_escalated'};
}

export class DesktopApprovals{
  constructor(jobs,ttl=90000){this.jobs=jobs;this.ttl=ttl;this.clients=new Map();this.pending=new Map()}
  watch(t,device,valid){
    if(t?.source!=='desktop'||!valid(t))return;
    const entry={device,valid,until:Date.now()+120000};
    // Only a recently opened conversation is eligible. Re-pairing or a
    // scope change cannot make an older prompt actionable for a new device.
    this.clients.set(device.id+'|'+t.id,entry);
    for(const [k,g] of this.clients)if(g.until<Date.now())this.clients.delete(k);
    while(this.clients.size>64)this.clients.delete(this.clients.keys().next().value);
  }
  eligible(row){
    const j=this.jobs, t=row.t;
    return j.bridge.ready && !!row.account && row.account===j.bridge.accountKey && t.accountKey===row.account &&
      j.catalog.generation===row.generation && !j.active.has(t.id) && t.source==='desktop' &&
      t.remote===row.request.remote && sameDir(t.workspace,row.request.cwd) && j.visible(t) &&
      j.threads.includes(t) && row.expires>Date.now() && !row.signal.aborted;
  }
  granted(row,device){
    return this.eligible(row)&&row.grants.some(g=>g.device===device&&g.valid(row.t));
  }
  async sameTurn(row){
    try{
      if(!this.eligible(row))return false;
      const latest=await this.jobs.catalog.page(row.t.remote,null,1);
      return latest.desktopBusy && latest.lastId===row.request.turn && this.eligible(row);
    }catch{return false}
  }
  async receive(input,signal,deliver){
    const request=permissionInput(input),j=this.jobs;
    if(!request||signal.aborted||this.pending.size>=8)return;
    const t=j.threads.find(t=>t.remote===request.remote&&t.source==='desktop');
    if(!t||this.pending.has(t.id))return;
    const grants=[...this.clients.entries()].filter(([key,g])=>key===g.device.id+'|'+t.id&&g.until>Date.now()&&g.valid(t)).map(([,g])=>g);
    if(!grants.length)return;
    const row={request,signal,deliver,t,grants,account:j.bridge.accountKey,generation:j.catalog.generation,
      id:randomUUID(),expires:Date.now()+this.ttl};
    if(!this.eligible(row))return;
    this.pending.set(t.id,row);
    try{
      // A just-started turn may not yet be visible through the second app-server.
      for(let n=0;n<4;n++){
        if(await this.sameTurn(row)){row.ready=true;break}
        if(!this.eligible(row))return;
        await new Promise(r=>setTimeout(r,350));
      }
      if(!row.ready||!this.eligible(row))return;
      t.checked=0;
      await new Promise(resolve=>{
        const finish=()=>{clearInterval(timer);signal.removeEventListener('abort',finish);resolve()};
        row.finish=finish;
        const timer=setInterval(()=>{
          if(!this.eligible(row)||!grants.some(g=>g.valid(t)))finish();
        },500);
        signal.addEventListener('abort',finish,{once:true});
      });
    }finally{
      if(this.pending.get(t.id)===row)this.pending.delete(t.id);
      t.checked=0;
    }
  }
  current(id,device){
    const row=this.pending.get(id);
    return row?.ready && row.finish && !row.used && this.granted(row,device)?row:null;
  }
  decorate(data,t,device){
    const row=this.current(t.id,device);
    if(!row||row.t!==t||t.lastId!==row.request.turn||data.approval||data.question||!t.desktopBusy)return data;
    const r=row.request;
    return {...data,status:'approval',progress:'等待你审批电脑操作',
      turnReport:{...data.turnReport,phase:'approval'},
      control:{...data.control,mode:'desktop',canSend:false,canStop:false,canApprove:true,note:'核对完整操作。超时后请在电脑上处理。'},
      approval:{id:row.id,desktop:true,kind:r.file?'file':'command',expires:row.expires,canAccept:true,
        label:r.file?'允许电脑应用这次修改？':'允许电脑执行这条命令？',
        cwd:r.cwd,detail:r.command,description:r.description,
        risk:(r.escalated?'此请求需要扩大权限。':'')+'沿用电脑原会话权限，可能超出手机工作区。只对本次操作生效。'}};
  }
  async decide(t,device,id,allow,valid){
    const row=this.current(t.id,device);
    if(typeof allow!=='boolean'||!row||row.t!==t||row.id!==id||!valid(t))stale();
    if(!await this.sameTurn(row)){
      if(!row.used)row.finish();
      stale();
    }
    if(this.current(t.id,device)!==row||!valid(t))stale();
    row.used=true;
    try{
      if(!await row.deliver(allow))fault('无法核对审批是否送达，请查看电脑，勿重复操作。',503);
    }finally{row.finish()}
  }
}
