import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {fault} from './jobs.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validKey=key=>typeof key==='string'&&/^[a-z0-9_-]{16,96}$/i.test(key);
const retention=30*24*60*60*1000;
const capacity=10000;
const digest=v=>hash([v.id||null,v.rootId||'default',v.dir||'',v.text,v.model||'',v.effort||'',v.revision,v.attachments||[]]);
function conflict(){
  fault('这次发送已登记，请查看原对话和回执，勿重复发送。',409);
}

// A single local server owns this journal. Reserve a request on disk before
// handing it to a worker. After a crash, an unfinished reservation blocks
// resubmission even if the service cannot tell whether the RPC ran.
export class Receipts{
  constructor(file){
    this.file=file;
    this.entries=new Map();
    this.pending=new Map();
    if(fs.existsSync(file)){
      const records=JSON.parse(fs.readFileSync(file,'utf8'));
      for(const r of records){
        if(!r.key||!r.owner||!r.intent||!r.id||!Number.isFinite(r.createdAt))throw Error('发送记录损坏。');
        this.entries.set(r.key,r);
      }
      this.prune();
    }
  }
  prune(){
    const cutoff=Date.now()-retention;
    for(const [key,r] of this.entries)if(r.createdAt<cutoff&&!this.pending.has(key))this.entries.delete(key);
  }
  flush(){
    const tmp=this.file+'.'+randomUUID()+'.part';
    try{
      fs.writeFileSync(tmp,JSON.stringify([...this.entries.values()]),{flag:'wx',mode:0o600,flush:true});
      fs.renameSync(tmp,this.file);
    }catch{
      try{fs.unlinkSync(tmp)}catch{}
      fault('电脑无法保存发送回执，请检查原对话，再决定下一步。',503);
    }
  }
  owns(r,owner,account){
    return !!owner&&!!account&&r?.owner===hash([owner,account]);
  }
  entry(requestId){
    return validKey(requestId)?this.entries.get(hash(requestId)):undefined;
  }
  read(requestId,owner,account,visible){
    if(!validKey(requestId))fault('发送编号无效。');
    const key=hash(requestId),live=this.pending.get(key),r=this.entries.get(key)||live;
    if(!this.owns(r,owner,account))fault('没有找到这次发送的回执。',404);
    if(live)return {requestId,status:'pending'};
    if(!r.acceptedAt||!visible(r.id))return {requestId,status:'unknown'};
    return {requestId,id:r.id,status:'accepted',acceptedAt:r.acceptedAt};
  }
  async send(v,owner,account,visible,dispatch){
    const {requestId}=v;
    if(!validKey(requestId))fault('发送编号无效。');
    if(!account)fault('请在电脑端确认账户后再试。',503);
    const key=hash(requestId),live=this.pending.get(key),existing=live||this.entries.get(key);
    const intent=digest(v),principal=hash([owner,account]);
    if(existing){
      if(existing.intent!==intent||existing.owner!==principal)conflict();
      if(live)await live.promise;
      const receipt=this.read(requestId,owner,account,visible);
      if(receipt.status!=='accepted')conflict();
      return {...receipt,replayed:true};
    }
    this.prune();
    if(this.entries.size+this.pending.size>=capacity)fault('最近发送请求过多，请稍后再试。',429);
    const entry={key,intent,owner:principal};
    const reserve=(id,relay)=>{
      const record={...entry,id,createdAt:Date.now()};
      // The desktop queue's ID must be durable before the one possible write.
      // No message, raw client ID, account, path or queue payload is retained.
      if(relay)record.relay={client:relay.client,scope:relay.scope};
      this.entries.set(key,record);
      try{this.flush()}catch(e){this.entries.delete(key);throw e}
      // A fork's new ID is allocated by Codex after the durable reservation.
      // Until acceptance, read() never discloses the provisional source ID.
      return destination=>{
        if(!destination||record.acceptedAt||this.entries.get(key)!==record)conflict();
        record.id=destination;
      };
    };
    // The pending map is populated before dispatch reaches any async check.
    const promise=Promise.resolve().then(async()=>{
      const {id}=await dispatch(reserve);
      const record=this.entries.get(key);
      if(record?.id!==id)conflict();
      record.acceptedAt=Date.now();
      try{this.flush()}catch(e){delete record.acceptedAt;throw e}
      return {id,requestId,status:'accepted',acceptedAt:record.acceptedAt,replayed:false};
    }).finally(()=>this.pending.delete(key));
    this.pending.set(key,{...entry,promise});
    return promise;
  }
}
