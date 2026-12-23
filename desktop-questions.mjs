import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {fault} from './jobs.mjs';
import {savedHint} from './desktop-hint.mjs';
import {nativeItems} from './question-hook.mjs';
import {callKey,decodeAnswers,mcpItems,uuid,validItems} from './question-link.mjs';

const stale=()=>fault('题目已结束或授权已变化，请刷新原会话。',409);
const canonical=s=>s.replace(/^\\\\\?\\(?=[a-z]:\\)/i,'');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&path.isAbsolute(a)&&
  path.isAbsolute(b)&&!path.relative(canonical(a),canonical(b));

// Only a live local request can create a card. Verify its content against
// the saved invocation too, never treating historical output as actionable.
export function matchesCall(request,p){
  if(p.call_id!==request.callId||typeof p.arguments!=='string')return false;
  const args=JSON.parse(p.arguments);
  if(request.hook)return (p.namespace==null||['message_user','functions'].includes(p.namespace))&&
    isDeepStrictEqual(request.items,nativeItems(p.name,args));
  return p.namespace==='mcp__suixing_ask'&&p.name==='ask_phone'&&isDeepStrictEqual(request.items,mcpItems(args));
}
export class DesktopQuestions{
  constructor(jobs,ttl=240000){this.jobs=jobs;this.ttl=ttl;this.clients=new Map();this.pending=new Map()}
  watch(t,device,valid){
    if(t?.source!=='desktop'||!valid(t))return;
    for(const [k,g] of this.clients)if(g.until<=Date.now())this.clients.delete(k);
    this.clients.set(device.id+'|'+t.id,{device,valid,until:Date.now()+120000});
    while(this.clients.size>64)this.clients.delete(this.clients.keys().next().value);
  }
  eligible(r){
    const {t,request:q}=r,j=this.jobs;
    if(r.signal.aborted||r.expires<=Date.now()||!r.account||!j.bridge.ready||j.bridge.accountKey!==r.account||
       t.accountKey!==r.account||j.catalog.generation!==r.generation||!j.catalog.current()||
       j.active.has(t.id)||!j.threads.includes(t)||!j.visible(t)||t.source!=='desktop'||
       t.id!=='desk-'+q.remote||t.remote!==q.remote||t.rootId!==r.rootId||t.workspace!==r.workspace)return false;
    const loc=j.catalog.locate(q.remote);
    return loc?.rootId===t.rootId&&same(loc.workspace,t.workspace)&&(!q.hook||same(q.cwd,t.workspace));
  }
  async live(r){
    if(!this.eligible(r))return false;
    const {request:q}=r,c=this.jobs.catalog;
    try{
      const page=await c.page(q.remote,null,1);
      if(!page.desktopBusy||page.lastId!==q.turn)return false;
      const file=c.entries.get(q.remote)?.historyFile;
      return !!file&&await savedHint({remote:q.remote,turnId:q.turn,file},p=>matchesCall(q,p))===true&&this.eligible(r);
    }catch{return false}
  }
  async receive(q,signal,deliver){
    if(signal.aborted||this.pending.size>=8||!uuid(q?.remote)||!uuid(q.turn)||!callKey(q.callId)||!validItems(q.items))return;
    const j=this.jobs,t=j.threads.find(t=>t.remote===q.remote&&t.source==='desktop');
    if(!t||this.pending.has(t.id))return;
    const grants=[...this.clients].filter(([k,g])=>g.until>Date.now()&&k===g.device.id+'|'+t.id&&g.valid(t)).map(([,g])=>g);
    if(!grants.length)return;
    const r={request:q,signal,deliver,t,grants,rootId:t.rootId,workspace:t.workspace,
      account:j.bridge.accountKey,generation:j.catalog.generation,id:randomUUID(),expires:Date.now()+this.ttl};
    if(!this.eligible(r))return;
    this.pending.set(t.id,r);
    try{
      for(let i=0;i<6;i++){
        if(await this.live(r)){r.ready=true;break}
        if(!this.eligible(r))return;
        await new Promise(ok=>setTimeout(ok,350));
      }
      if(!r.ready||!this.eligible(r))return;
      t.checked=0;
      await new Promise(resolve=>{
        const finish=()=>{clearInterval(timer);signal.removeEventListener('abort',finish);resolve()};
        const timer=setInterval(()=>{
          if(!r.used&&(!this.eligible(r)||!grants.some(g=>g.valid(t))||t.checked&&t.lastId!==q.turn))finish();
        },400);
        r.finish=finish;
        signal.addEventListener('abort',finish,{once:true});
      });
    }finally{
      if(this.pending.get(t.id)===r)this.pending.delete(t.id);
      t.checked=0;
    }
  }
  current(id,device){
    const r=this.pending.get(id);
    return r?.ready&&r.finish&&!r.used&&this.eligible(r)&&r.grants.some(g=>g.device===device&&g.valid(r.t))?r:null;
  }
  decorate(data,t,device){
    const r=this.current(t.id,device);
    if(!r||r.t!==t||data.approval||data.question||!t.desktopBusy||t.lastId!==r.request.turn)return data;
    return {...data,status:'approval',decision:'answer',progress:'电脑正在等你回答',
      turnReport:{...data.turnReport,phase:'question'},
      control:{...data.control,mode:'desktop',canSend:false,canStop:false,canApprove:false,canAnswer:true,note:'回答会交回正在等待的这一轮。'},
      question:{id:r.id,desktop:true,expires:r.expires,items:r.request.items}};
  }
  async answer(t,device,id,values,valid){
    const r=this.current(t.id,device);
    if(!r||r.t!==t||id!==r.id||!valid(t))stale();
    const result=decodeAnswers(r.request.items,values);
    if(!result)fault('请逐题填写普通文本或选择有效选项，不要提交敏感信息。',400);
    if(Buffer.byteLength(JSON.stringify(result))>10000)fault('整份答卷过长，请缩短回答。',400);
    if(!await this.live(r)){
      if(!r.used)r.finish();
      stale();
    }
    if(this.current(t.id,device)!==r||!valid(t))stale();
    r.used=true;
    try{
      let delivered=false;
      try{delivered=await r.deliver(result)}catch{}
      if(!delivered)fault('无法确认答案是否送达，请查看电脑原会话，勿重复提交。',503);
    }finally{r.finish()}
  }
}
