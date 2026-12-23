import {randomUUID,createHash} from 'node:crypto';
import {fault} from './jobs.mjs';
import {Receipts} from './receipts.mjs';
import {checkedImages,relayImages,relayIdentity} from './relay-images.mjs';

const fingerprint=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const context=t=>fingerprint([t.accountKey,t.id,t.remote,t.rootId,t.dir||'',t.workspace]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stale=()=>fault('原会话状态已变化，请刷新并核对最新消息。',409);
const uncertain=()=>fault('尚未核对到电脑端回执。请保留草稿，先检查原会话，勿重复发送。',503);
const unsupported=()=>fault('这台电脑的 Codex 不支持原会话队列，请先更新电脑上的 Codex。',501);

// The desktop remains the writer. This path never resumes a session, changes
// its settings, takes over approvals, or starts another turn on a timeout.
export class DesktopRelay{
  constructor(jobs,file){
    this.jobs=jobs;
    this.log=new Receipts(file);
    this.active=new Map();
    this.tracked=new Map();
    for(const r of this.log.entries.values()){
      const relay=r.relay;
      if(!/^[0-9a-f]{64}$/.test(relay?.client)||!/^[0-9a-f]{64}$/.test(relay.scope))continue;
      this.tracked.set(relay.scope,{r,restarted:true});
    }
  }
  // Cache only a capability of the current Codex process, never queue data.
  // This check is optional and must not delay ordinary state/history polling.
  capability(owner,allowed,thread){
    const j=this.jobs,c=j.catalog,account=j.bridge.accountKey,generation=c.generation;
    if(!account||!c.current())return 'unknown';
    const prev=this.probe;
    if(prev?.account===account&&prev.generation===generation&&Date.now()<prev.until)return prev.result;
    if(prev?.worker)return 'checking';
    let target=thread;
    if(!target){
      const paths=new Map();
      for(const remote of c.entries.keys()){
        if(!uuid.test(remote))continue;
        const row=c.locate(remote,paths);
        if(row&&allowed(row)){target={...row,remote};break}
      }
    }
    if(!target||target.source!=='desktop'||!uuid.test(target.remote)||!allowed(target))return 'select';
    const {remote,workspace,rootId}=target;
    const valid=()=>c.current()&&c.generation===generation&&j.bridge.accountKey===account&&
      c.locate(remote)?.rootId===rootId&&allowed(target);
    const probe=this.probe={owner,account,generation,result:'checking',until:Date.now()+12000};
    const run=async()=>{
      const worker=probe.worker=j.create(workspace);
      worker.queueApi=true;
      worker.on('request',m=>worker.reject(m.id));
      const timer=setTimeout(()=>worker.close(),10000);timer.unref();
      try{
        await worker.connect();
        if(!valid()||!worker.ready||worker.accountKey!==account)return 'unknown';
        try{
          const view=await worker.call('thread/queue/list',{threadId:remote,limit:1});
          return valid()&&Array.isArray(view?.data)?'supported':'unknown';
        }catch(e){
          return valid()&&[-32601,-32602].includes(e?.rpcCode)?'unsupported':'unknown';
        }
      }finally{
        clearTimeout(timer);worker.close();delete probe.worker;
      }
    };
    run().catch(()=>'unknown').then(result=>{
      probe.result=result;
      probe.until=Date.now()+(result==='unknown'?30000:300000);
    });
    return probe.result;
  }
  close(owner){
    if(!owner||this.probe?.owner===owner){
      this.probe?.worker?.close();this.probe=null;
    }
    for(const op of this.active.values())if(!owner||op.owner===owner){
      op.cancelled=true;
      op.worker?.close();
    }
  }
  tracking(t){
    if(t.source!=='desktop'||!t.accountKey||t.accountKey!==this.jobs.bridge.accountKey)return;
    const row=this.tracked.get(context(t));
    if(row&&row.r.id===t.id&&this.log.entries.get(row.r.key)===row.r)return row;
  }
  observe(t,clientIds,answerIds,latestClients){
    const row=this.tracking(t);
    if(!row)return;
    const meta=row.r.relay;
    // Only persist transitions, not every read. The original reservation is
    // enough to recheck saved history after a crash or failed disk update.
    const matches=id=>typeof id==='string'&&fingerprint(id)===meta.client;
    row.older=latestClients&&!latestClients.some(matches);
    const found=clientIds?.some(matches);
    if(meta.receivedAt&&!found)return;
    row.checkedAt=Date.now();
    if(!found)return;
    let changed=false;
    if(!meta.receivedAt){
      meta.receivedAt=row.checkedAt;changed=true;
      t.writerBusy=false;
      t.lastError=null;t.errorHead=null;
      t.status='idle';
    }
    if(!meta.startedAt&&answerIds?.some(matches)){
      meta.startedAt=row.checkedAt;changed=true;
    }
    if(changed)this.log.flush();
  }
  blocked(t){
    const row=this.tracking(t);
    return this.active.has(t.id)||!!(row&&!row.r.relay.receivedAt);
  }
  progress(t,owner,requestId){
    const current=this.tracking(t),account=this.jobs.bridge.accountKey;
    const r=requestId?this.log.entry(requestId):current?.r;
    if(!r?.relay||r.id!==t.id||r.relay.scope!==context(t)||account!==t.accountKey||
       !this.log.owns(r,owner,account)&&!(owner==='desktop'&&!requestId))return {};
    const row=current?.r===r?current:null;
    const meta=r.relay;
    if(!requestId&&row?.older&&meta.receivedAt)return {};
    const desktopDelivery=meta.receivedAt?'received':
      row&&!row.restarted&&r.acceptedAt&&Date.now()-r.acceptedAt<=90000?'queued':'unknown';
    const desktopStage=meta.startedAt?'answering':desktopDelivery;
    const desktopCheckedAt=row?.checkedAt||meta.startedAt||meta.receivedAt||r.acceptedAt;
    return {desktopDelivery,desktopStage,desktopCheckedAt};
  }
  delivery(t,owner,requestId){return this.progress(t,owner,requestId).desktopDelivery}
  visible(id,allowed){
    const t=this.jobs.threads.find(t=>t.id===id);
    return !!t&&this.jobs.visible(t)&&allowed(t);
  }
  receipt(requestId,owner,allowed){
    const r=this.log.read(requestId,owner,this.jobs.bridge.accountKey,id=>this.visible(id,allowed));
    if(r.status==='unknown'){
      // A queue RPC may have arrived even though the response was lost.
      // Recover only on the same device after an exact match in saved history.
      const id=this.log.entry(requestId)?.id;
      if(id&&this.visible(id,allowed)){
        const progress=this.progress(this.jobs.find(id),owner,requestId);
        if(progress.desktopDelivery==='received')return {requestId,id,status:'accepted',delivery:'received',...progress};
      }
    }
    if(r.status!=='accepted')return r;
    const t=this.jobs.find(r.id);
    const progress=this.progress(t,owner,requestId);
    return {...r,delivery:progress.desktopDelivery||'unknown',...progress};
  }
  async send(input,owner,allowed,queue){
    const {id,text,revision,requestId}=input;
    if(!owner||typeof id!=='string'||typeof text!=='string'||!text.trim()||text.length>16000||
       typeof revision!=='string'||!revision||typeof requestId!=='string'||!uuid.test(requestId)||
       Object.keys(input).some(k=>!['id','text','revision','requestId','attachments'].includes(k))||
       ('attachments' in input&&!checkedImages(input.attachments)))
      fault('请提交 1 至 16000 个字符，可随附已核对的图片。');
    const j=this.jobs,t=j.find(id),account=j.bridge.accountKey;
    if(t.source!=='desktop'||!uuid.test(t.remote)||id!=='desk-'+t.remote||
       !account||account!==t.accountKey||!allowed(t))fault('无法向这个项目的原会话发送。',403);
    const {remote,rootId,dir,workspace}=t;
    const expected={generation:j.catalog.generation,id:t.lastId,key:t.headKey};
    const authorized=()=>account===j.bridge.accountKey&&allowed(t)&&expected.generation===j.catalog.generation&&j.catalog.current();
    const r=await this.log.send(input,owner,account,key=>authorized()&&this.visible(key,allowed),async reserve=>{
      if(this.blocked(t)||this.active.size>=j.limit)fault('已有投递等待确认，请先查看原会话。',409);
      const op={owner};
      const guard=()=>{
        if(op.cancelled||!authorized()||account!==t.accountKey||t.rootId!==rootId||
           t.dir!==dir||t.workspace!==workspace||t.remote!==remote||j.find(id)!==t||
           !j.spaces.list().some(r=>r.id===rootId&&r.desktop))fault('账户或项目授权已变化。',403);
        if(!expected.id||!expected.key||!t.checked||t.seenGeneration!==expected.generation||
           t.revision!==revision||t.headKey!==expected.key||t.lastId!==expected.id||t.desktopBusy||
           t.syncing||j.catalog.blocked(remote)||j.active.has(id)||j.forks.active.has(id)||
           ['running','approval'].includes(t.status)||queue?.pendingFor(id))stale();
        if(j.failedSave)fault('目前无法保存回执，请稍后再试。',503);
        if(op.worker&&(!op.worker.ready||op.worker.accountKey!==account))fault('无法核对桌面账户。',409);
      };
      this.active.set(id,op);
      try{
        guard();
        const worker=op.worker=j.create(workspace);
        // Only this short-lived client opts into the experimental queue API.
        worker.queueApi=true;
        worker.on('request',m=>worker.reject(m.id));
        await worker.connect();
        guard();
        let pending;
        try{pending=await worker.call('thread/queue/list',{threadId:remote,limit:1})}
        catch(e){
          if(e?.rpcCode===-32601||e?.rpcCode===-32602)unsupported();
          fault('无法核对电脑原会话队列，本次没有发送。',409);
        }
        guard();
        if(!Array.isArray(pending?.data)||pending.data.length||pending.nextCursor)
          fault('原会话队列中可能还有消息，请等待处理并刷新。',409);
        await j.verifyHead(t,expected);
        guard();
        const images=input.attachments?(await relayImages(j.spaces,t,input.attachments.map(a=>a.path),guard,input.attachments)).images:[];
        guard();
        const clientId=randomUUID(),scope=context(t);
        const expectedIdentity=relayIdentity(clientId,images);
        // Reserve before the only write. Never equate disappearance from the
        // native queue with delivery. The saved userMessage must include the
        // same client ID and, if sent, the exact images in the original order.
        reserve(id,{client:fingerprint(expectedIdentity),scope});
        const r=this.log.entry(requestId);
        this.tracked.set(scope,{r});
        t.checked=0;t.revision=randomUUID();
        t.messages=t.messages.filter(m=>m!==t.lastError);
        t.lastError=null;t.errorHead=null;t.status='idle';t.writerBusy=false;
        try{
          const result=await worker.call('thread/queue/add',{threadId:remote,clientUserMessageId:clientId,
            input:[{type:'text',text:text.trim(),text_elements:[]},...images]});
          const sent=result?.queuedSubmission;
          if(!sent?.id||typeof sent.id!=='string'||sent.clientUserMessageId!==clientId||
            relayIdentity(clientId,sent.input)!==expectedIdentity)uncertain();
          return {id};
        }catch(e){
          // Codex rejects an unknown input variant while decoding the request
          // (-32600). Other errors with that code can be ambiguous.
          const imageRejected=images.length && (e?.rpcCode===-32602 ||
            (e?.rpcCode===-32600 && /unknown variant [`'"]image[`'"]/i.test(e.message)));
          if(imageRejected||e?.rpcCode===-32601||e?.rpcCode===-32602){
            this.tracked.delete(scope);
            delete r.relay;this.log.flush();
            if(imageRejected)fault('电脑端无法直收图片，草稿已保留。可普通发送附件或仅直发文字。',501);
            unsupported();
          }
          uncertain();
        }
      }finally{
        op.worker?.close();
        this.active.delete(id);
      }
    });
    if(!authorized())fault('设备授权已变化，请检查电脑原会话。',403);
    const progress=this.progress(t,owner,requestId);
    return {...r,delivery:progress.desktopDelivery||'unknown',...progress};
  }
}
