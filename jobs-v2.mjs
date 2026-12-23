import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import {Bridge} from './bridge.mjs';
import {Catalog} from './catalog.mjs';
import {fault} from './jobs.mjs';
import {Task} from './task.mjs';
import {Receipts} from './receipts.mjs';
import {conflicts,overlappingWorkspaces} from './queue.mjs';
import {Review} from './review.mjs';
import {Forks} from './fork.mjs';
import {DesktopRelay} from './desktop-relay.mjs';
const now=()=>Date.now();
const plain=t=>({id:t.id,...(t.forked?{forked:true}:{}),title:t.title,updatedAt:t.updatedAt,status:t.status,source:t.source,rootId:t.rootId,dir:t.dir,model:t.model,effort:t.effort,workspace:t.workspace,desktopBusy:!!t.desktopBusy});
const relative=(a,b)=>path.relative(a,b).split(path.sep).join('/');
const newest=(a,b)=>b.updatedAt-a.updatedAt;
function summary(t){
  // An older index can contain a failed attempt with no associated turn.
  // Keep the status, but don't attribute it to the newly loaded desktop turn.
  const oldAttempt=t.source==='desktop'&&t.status==='error'&&!t.lastError;
  const progress=t.status==='approval'?'等待你核对操作':t.status==='running'?t.liveStep||'正在启动任务':
    t.desktopBusy?t.savedStep||'正在等待电脑保存最新进度':
    oldAttempt?'上次尝试未完成，请核对原会话':t.status==='error'?'执行未完成，请查看详情':
    t.lastError?.role==='status'?'任务已停止':t.savedStep||'已读取最近记录';
  return {...plain(t),syncedAt:Math.max(t.checked||0,t.lastEventAt||0),progress};
}
export class Jobs {
  constructor(spaces,storage,bridge,create=folder=>new Bridge(folder)){
    this.spaces=spaces;this.storage=storage;this.bridge=bridge;this.create=create;
    this.root=spaces.cwd('default');this.active=new Map();this.limit=3;
    this.catalog=new Catalog(bridge,spaces);
    this.catalog.onRuntime=remote=>{
      for(const t of this.threads)if(t.remote===remote&&!this.active.has(t.id)){
        t.checked=0;t.desktopBusy=true;t.writerBusy=false;t.revision=randomUUID();t.savedStep='电脑状态已变化，正在核对记录';
      }
    };
    this.receipts=new Receipts(path.join(path.dirname(storage),'send-receipts.json'));
    this.relay=new DesktopRelay(this,path.join(path.dirname(storage),'desktop-receipts.json'));
    this.forks=new Forks(this,path.join(path.dirname(storage),'fork-receipts.json'));
    // Only this installation's index is trusted. Conversation text is re-read
    // from the current account, never imported from another edition's cache.
    const saved=fs.existsSync(storage)?JSON.parse(fs.readFileSync(storage,'utf8')):[];
    this.threads=saved.filter(t=>typeof t.remote==='string'&&t.remote);
    for(const t of this.threads){
      t.rootId??='default';t.source??='phone';t.dir??='';t.files??=[];t.messages=[];t.model??='';t.effort??='';
      t.checked=0;delete t.lastId;delete t.headKey;delete t.localGeneration;
      t.workspace??=this.root;
      if(['running','approval'].includes(t.status)){
        t.status='error';t.lastError={role:'status',text:'服务曾中断，请检查电脑端的最新结果后再继续。',at:now()};
      }
    }
  }
  save(){
    try{
      const tmp=this.storage+'.part';
      const records=this.threads.filter(t=>t.remote).map(t=>({...plain(t),remote:t.remote,files:t.files,
        accountKey:t.accountKey||undefined,syncing:t.syncing}));
      fs.writeFileSync(tmp,JSON.stringify(records),{mode:0o600});fs.renameSync(tmp,this.storage);
      this.failedSave=false;return true;
    }catch{this.failedSave=true;return false}
  }
  invalidate(){
    this.catalog.invalidate();
    for(const t of this.threads)if(!this.active.has(t.id)){t.checked=0;if(t.source==='desktop'){t.messages=[];delete t.lastId}}
    this.catalog.refresh().catch(()=>{});
  }
  visible(t){
    if(!t||!this.catalog.current()||(t.accountKey&&t.accountKey!==this.bridge.accountKey))return false;
    try{
      const cwd=this.spaces.cwd(t.rootId,t.dir);
      if(path.relative(cwd,t.workspace)!=='')return false;
      const entry=this.catalog.entries.get(t.remote);
      if(!entry&&t.source==='phone')return t.localGeneration===this.catalog.generation;
      if(!entry||path.relative(entry.cwd,cwd)!=='')return false;
      if(t.source==='desktop'){
        const entry=this.catalog.locate(t.remote);
        return !!entry && entry.rootId===t.rootId && entry.dir===t.dir && entry.id===t.id;
      }
      return true;
    }catch{return false}
  }
  find(id,views){
    const saved=this.threads.find(x=>x.id===id);
    const t=views?.has(id)&&!this.visible(saved)?views.get(id):saved;
    if(!this.visible(t))fault('找不到对话，或电脑已取消该项目的授权。',404);
    return t;
  }
  describe(t){
    const job=this.active.get(t.id);
    return {...summary(t),conflict:job?conflicts(this.active,t.workspace,job.attachmentPaths,job):''};
  }
  state(views,owner){
    const threads=this.threads.filter(t=>this.visible(t));
    if(views)for(const t of views.values()){
      if(this.visible(t)&&!threads.some(s=>s.id===t.id))threads.push(t);
    }
    const activeIds=threads.filter(t=>this.active.has(t.id)).map(t=>t.id);
    return {roots:this.spaces.list(),models:this.catalog.models,activeIds,activeId:activeIds[0]||null,limit:this.limit,
      threads:threads.map(t=>{
        const row=this.describe(t), job=this.active.get(t.id);
        if(job && !views && owner && (owner===job.owner || owner==='desktop') && !job.stopping && job.queue?.length)
          row.decision=job.queue[0].kind==='question'?'answer':'approve';
        return row;
      }).sort(newest)};
  }
  admin(){
    const tasks=[...this.active.values()].filter(j=>this.visible(j.t)).map(j=>plain(j.t));
    const desktopMode=this.bridge.ready&&this.catalog.pageTime?'history':'offline';
    return {running:!!this.active.size||!!this.forks.active.size||!!this.relay.active.size,tasks,roots:this.spaces.list(),models:this.catalog.models,suggestions:this.catalog.suggestions(),desktopMode,
      desktopNote:desktopMode==='history'?'可查看已开放项目的桌面对话。原会话占用时，已获单独授权的设备可把文字交给桌面端接收。请勿同时从两端发送。':'正在连接本机 Codex 并读取对话目录。'};
  }
  async desktop(cursor,canAccess=()=>true){
    const offset=Number(cursor||0);
    if(!Number.isSafeInteger(offset)||offset<0)fault('页码无效。');
    await this.catalog.refresh();
    const known=new Map(this.threads.filter(t=>t.remote).map(t=>[t.remote,t]));
    const threads=[],paths=new Map();
    for(const [remote] of this.catalog.entries){
      const row=this.catalog.locate(remote,paths);
      if(!row||!canAccess(row))continue;
      const existing=known.get(remote);
      if(existing?.source==='phone'||(existing?.accountKey&&existing.accountKey!==this.bridge.accountKey))continue;
      if(existing&&this.visible(existing)){
        row.status=existing.status;row.updatedAt=Math.max(row.updatedAt,existing.updatedAt);
        if(this.active.has(existing.id))row.desktopBusy=false;
      }
      threads.push(row);
    }
    return {threads:threads.sort(newest).slice(offset,offset+30),nextCursor:threads.length>offset+30?String(offset+30):null};
  }
  async open(id,canAccess=()=>true,views){
    if(typeof id!=='string'||!/^desk-[\da-f-]{36}$/i.test(id))fault('无效的对话。');
    await this.catalog.refresh(true);
    const remote=id.slice(5),row=this.catalog.locate(remote);
    if(!row||!canAccess(row))fault('请先在电脑上开放该项目的对话。',403);
    let t=this.threads.find(x=>x.remote===remote);
    if(t&&t.source!=='desktop')fault('请从最近对话中打开。',409);
    if(t?.accountKey&&t.accountKey!==this.bridge.accountKey)fault('对话不属于当前账户。',403);
    if(views){
      // Viewers do not import threads into the shared recents index, change
      // write-side revisions or start/resume a worker. Load history on GET.
      views.delete(id);
      if(!this.visible(t)){
        views.set(id,{...row,remote,messages:[],files:[],accountKey:this.bridge.accountKey});
        if(views.size>4)views.delete(views.keys().next().value);
      }
      return {id};
    }
    if(!t){t={...row,remote,messages:[],files:[],accountKey:this.bridge.accountKey};this.threads.push(t)}
    else if(!this.active.has(id)){
      if(t.rootId!==row.rootId||t.dir!==row.dir||path.relative(t.workspace,row.workspace)!==''){
        // Cached attachment paths and draft revisions belong to the old root.
        Object.assign(t,{files:[],messages:[],review:null,revision:randomUUID(),refreshing:null,syncing:null,lastError:null});
      }
      Object.assign(t,{dir:row.dir,rootId:row.rootId,workspace:row.workspace,title:t.forked?t.title:row.title,checked:0});
    }
    await this.get(id);
    if(!this.save())fault('电脑暂时无法保存记录。',503);
    return {id};
  }
  async reload(t,views){
    if(!t.remote||this.active.has(t.id))return;
    const gen=this.catalog.generation;
    if(t.seenGeneration===gen&&now()-(t.checked||0)<(t.desktopBusy&&t.source==='desktop'?1500:5500))return;
    if(t.refreshing&&t.refreshGeneration===gen)return t.refreshing;
    const before=t.revision;
    t.refreshGeneration=gen;
    const pending=(async()=>{
      await this.catalog.refresh(!!t.desktopBusy&&!this.catalog.pending);
      if(this.find(t.id,views)!==t)fault('对话已更新，请刷新。',409);
      const entry=this.catalog.entries.get(t.remote);
      if(!entry||path.relative(t.workspace,entry.cwd)!=='')fault('这条对话不在当前账号的项目中。',409);
      const page=await this.catalog.page(t.remote,null,12,true,t.source==='desktop'&&!views);
      if(gen!==this.catalog.generation)fault('项目权限已更新，请刷新。',409);
      if(this.find(t.id,views)!==t)fault('对话已更新，请刷新。',409);
      if(this.active.has(t.id)||t.revision!==before)return;
      // The worker may have emitted turn/completed just before its log flush.
      // Do not silently roll the phone back to the preceding turn on reconnect.
      if(t.syncing&&page.lastId===t.syncing.previous&&now()<t.syncing.until){
        if(t.seenGeneration!==gen||!t.messages.length)fault('最新一轮尚在同步，请稍候。',503);
        if(!t.desktopBusy)t.revision=randomUUID();
        t.desktopBusy=true;t.checked=now();
        return;
      }
      delete t.syncing;
      const busy=this.catalog.blocked(t.remote)||page.desktopBusy;
      if(t.headKey!==page.headKey||t.desktopBusy!==busy||t.seenGeneration!==gen){
        t.revision=randomUUID();t.writerBusy=false;
      }
      if(t.lastError&&t.errorHead&&t.errorHead!==page.lastId){t.writerBusy=false;t.lastError=null;t.status='idle'}
      // A previous installation can leave an error in the index even after
      // the desktop has completed a newer turn. Keep real, current failures.
      if(t.source==='desktop'&&t.status==='error'&&!t.lastError&&page.completed&&
         !busy&&page.updatedAt>t.updatedAt)t.status='idle';
      this.relay.observe(t,page.clientIds,page.answerIds,page.latestClients);
      t.messages=page.messages;
      if(t.lastId!==page.lastId||!t.review||t.seenGeneration!==gen){
        t.review=new Review(t,this.spaces);
        for(const item of page.changes)t.review.update(item.id,item.changes);
      }
      t.runningOnDesktop=page.running||this.catalog.runtime.get(t.remote)?.type==='active';
      t.desktopProgress=page.desktop;
      t.savedOutcome=page.outcome;
      t.reportedModel=page.reportedModel;
      t.savedStep=this.catalog.blocked(t.remote)&&!page.desktopBusy?'等待电脑保存最新进度':page.progress;
      if(t.lastError){t.errorHead=page.lastId;t.messages.push(t.lastError)}
      t.seenGeneration=gen;t.headKey=page.headKey;t.lastId=page.lastId;t.olderCursor=page.olderCursor;t.desktopBusy=busy;
      t.accountKey=this.bridge.accountKey;delete t.localGeneration;
      t.updatedAt=Math.max(t.updatedAt,entry.updatedAt,page.updatedAt);
      if((t.source==='desktop'&&!t.forked)||!t.title)t.title=entry.title;
      if(!t.model&&this.catalog.models.some(m=>m.id===entry.model)){t.model=entry.model;t.effort=entry.effort}
      t.checked=now();
    })().finally(()=>{if(t.refreshing===pending)delete t.refreshing});
    t.refreshing=pending;
    return pending;
  }
  control(t,owner){
    const delivery=this.relay.progress(t,owner);
    const {desktopDelivery}=delivery;
    if(this.relay.blocked(t))return {mode:'waiting',source:'history',canSend:false,canStop:false,canApprove:false,
      ...delivery,
      note:desktopDelivery==='queued'?'已进入电脑原会话队列，等待桌面端接收。':desktopDelivery==='unknown'?'尚未核对到原会话消息，请先查看记录，勿重复发送。':'原会话投递中，请稍候。'};
    if(this.forks.active.has(t.id))return {mode:'waiting',source:'history',canSend:false,canStop:false,canApprove:false,note:'正在核对分支对话，请稍候。'};
    const job=this.active.get(t.id);
    if(job){
      const own=owner===undefined||owner==='desktop'||owner===job.owner;
      const question=job.queue[0]?.kind==='question';
      const canAnswer=own&&!job.stopping&&question;
      const canApprove=own&&!job.stopping&&!!job.queue.length&&!question;
      const canSend=own&&!job.stopping&&!!job.turn&&!job.queue.length&&!job.steering;
      const note=!own?'另一台设备发起的任务，请在原设备或电脑管理页操作。':
        job.stopping?'正在停止，等任务结束后再继续。':canAnswer?'Codex 正在等待你回答问题。':canApprove?'等待你核对并决定本次操作。':
        canSend?'随行Codex 正在执行，可向本轮追加指令。':'正在同步本轮任务，请稍候。';
      return {mode:own?'local':'other',source:'worker',canApprove,...(canAnswer?{canAnswer}:{}),canSend,canStop:own&&!job.stopping,note};
    }
    const event=this.catalog.runtime.get(t.remote);
    const blocked=!t.checked||t.seenGeneration!==this.catalog.generation||t.desktopBusy||this.catalog.blocked(t.remote)||!t.lastId;
    const mode=!blocked?'ready':t.runningOnDesktop||event?.type==='active'?'desktop':'waiting';
    const writerBusy=mode==='ready'&&!!t.writerBusy;
    const note=writerBusy?'电脑仍占用原对话。可以选择接续方式，或等待电脑释放。':
      mode==='ready'?'本轮已结束，发送时核对原对话写入权。':
      mode==='desktop'?'电脑正在执行。当前轮次由电脑处理，可先写草稿，结束后手动发送。':
      '暂时无法确认本轮是否结束，请先保留草稿并刷新进度。';
    return {mode,...delivery,...(writerBusy?{writerBusy}:{}),source:event?.busy?'event':'history',canSend:!blocked,canStop:false,canApprove:false,note};
  }
  turnReport(t,control){
    const job=this.active.get(t.id), event=this.catalog.runtime.get(t.remote);
    const wait=event?event.waitingFor:this.catalog.entries.get(t.remote)?.waitingFor;
    // The status of an earlier saved turn is not proof that a running job ended.
    const phase=job?(job.queue.length?job.queue[0].kind==='question'?'question':'approval':'running'):
      (control.mode==='desktop'||control.mode==='waiting')&&wait?wait:
      control.mode==='desktop'?'running':
      control.mode!=='ready'?'checking':
      t.lastError?.role==='status'?'interrupted':t.lastError?'failed':t.savedOutcome||'checking';
    const id=job?job.turn:control.mode==='desktop'&&t.savedOutcome?null:t.lastId;
    const key=typeof id==='string'&&id?createHash('sha256').update(id).digest('hex').slice(0,24):undefined;
    // t.model is an input preference, not evidence of which model ran.
    const reported=key && t.reportedModel;
    const model=reported || (!job && this.catalog.entries.get(t.remote)?.model);
    const known=typeof model==='string' && model.length<=120 && this.catalog.models.some(m=>m.id===model);
    const desktop=!job&&t.source==='desktop'&&t.desktopBusy&&t.seenGeneration===this.catalog.generation&&
      (control.mode==='desktop'||control.mode==='waiting')?t.desktopProgress:undefined;
    return {phase,key,...(desktop?{desktop}:{}),...(known?{model,modelSource:reported?'turn':'thread'}:{})};
  }
  async get(id,owner,views){
    if(!this.bridge.ready)fault('电脑正在重新连接，稍后会继续读取原对话。',503);
    if(!this.catalog.current()||!this.catalog.pageTime)await this.catalog.refresh();
    const t=this.find(id,views);
    try{await this.reload(t,views)}catch(e){
      if(t.source!=='phone'||t.localGeneration!==this.catalog.generation||!t.messages.length)throw e;
    }
    if(this.find(id,views)!==t)fault('对话已更新，请刷新。',409);
    t.revision??=randomUUID();
    const control=this.control(t,owner);
    const a=control.canApprove?this.active.get(id)?.queue[0]:undefined;
    const q=control.canAnswer?this.active.get(id)?.queue[0]:undefined;
    return {...this.describe(t),control,...(!views?{turnReport:this.turnReport(t,control)}:{}),revision:t.revision,messages:t.messages.slice(-300).map(({role,text,at})=>({role,text,at})),
      files:t.files.map(({id,name,size})=>({id,name,size})),hasOlder:!!t.olderCursor,olderCursor:t.olderCursor||null,
      timeline:!views&&owner&&t.trace?.generation===this.catalog.generation&&
        (owner==='desktop'||owner===t.trace.owner)?{events:t.trace.events.slice(),trimmed:!!t.trace.trimmed}:undefined,
      activity:control.mode==='local'?this.active.get(id)?.activity.view():undefined,
      changes:control.mode==='other'?[]:t.review?.list()||[],
      question:q&&{id:q.id,items:q.questions,expires:q.expires},
      approval:a&&{id:a.id,label:a.label,detail:a.detail,cwd:a.cwd,risk:a.risk,kind:a.kind,
        changes:a.changes,expires:a.expires,canAccept:a.canAccept}};
  }
  diff(id,changeId,offset,owner,views){
    const t=this.find(id,views);
    if(this.active.has(id))this.controller(id,owner);
    else if(!t.checked||t.seenGeneration!==this.catalog.generation)fault('请刷新对话后再查看变更。',409);
    if(!t.review)fault('没有可查看的变更。',404);
    return t.review.read(changeId,offset);
  }
  async earlier(id,cursor,views){
    const t=this.find(id,views);
    if(!cursor||!t.remote)fault('无更早的消息。');
    const gen=this.catalog.generation;
    await this.catalog.refresh();
    const e=this.catalog.entries.get(t.remote);
    if(!e||path.relative(e.cwd,t.workspace)!=='')fault('找不到电脑对话。',404);
    const {messages,olderCursor}=await this.catalog.page(t.remote,cursor);
    if(this.find(id,views)!==t||this.catalog.generation!==gen)fault('项目权限已更新，请刷新。',409);
    return {messages,olderCursor};
  }
  input(t,text,paths){
    if(!Array.isArray(paths)||paths.length>8)fault('一次最多添加 8 个附件。');
    const input=[],labels=[];
    for(const rel of new Set(paths)){
      const file=this.spaces.file(t.rootId,rel),local=relative(t.workspace,file.full);
      if(local==='..'||local.startsWith('../')||path.isAbsolute(local))fault('附件必须在这个对话的目录内。');
      labels.push(JSON.stringify(local));
      if(/\.(png|jpe?g|webp|gif)$/i.test(file.name)&&file.size<=10*1024*1024)input.push({type:'localImage',path:file.full});
    }
    const content=text+(labels.length?'\n\n随附的项目文件（相对于当前目录）\n'+labels.join('\n'):'');
    input.unshift({type:'text',text:content,text_elements:[]});
    return input;
  }
  async verifyHead(t,expected,refresh=true){
    if(refresh)await this.catalog.refresh(true);
    this.find(t.id);
    const head=await this.catalog.page(t.remote,null,1);
    this.find(t.id);
    const entry=this.catalog.entries.get(t.remote);
    if(expected.generation!==this.catalog.generation||!entry||path.relative(entry.cwd,t.workspace)!=='')
      fault('原对话不在当前账户和目录中，请刷新。',409);
    if(this.catalog.blocked(t.remote)||head.desktopBusy){
      t.checked=0;
      fault('电脑可能还在执行，或无法确认本轮已结束。请先到电脑查看。',409);
    }
    if(!expected.id||head.lastId!==expected.id||(expected.key&&head.headKey!==expected.key)){
      t.checked=0;fault('电脑端有新消息，请刷新查看后重新发送。',409);
    }
  }
  receipt(requestId,owner,canAccess=()=>true){
    return this.receipts.read(requestId,owner,this.bridge.accountKey,id=>{
      const t=this.threads.find(row=>row.id===id);
      return this.visible(t)&&canAccess(t);
    });
  }
  async send(v,owner,stillAuthorized=()=>true,options={}){
    if(v.parallelRoot!==undefined && (!v.requestId || v.id || !v.rootId || v.dir || v.attachments?.length ||
      typeof v.parallelRoot!=='string' || !v.parallelRoot))fault('并行方案需要独立的新对话和项目目录。');
    if(options.queued&&(!v.requestId||v.id&&!v.revision))fault('排队需要有效的发送编号和对话版本。',409);
    if(v.requestId===undefined)return this.dispatch(v,owner,stillAuthorized);
    if(!stillAuthorized())fault('配对已失效。',401);
    const account=this.bridge.accountKey;
    const current=()=>stillAuthorized()&&account===this.bridge.accountKey;
    const visible=id=>current()&&this.visible(this.threads.find(row=>row.id===id));
    return this.receipts.send(v,owner,account,visible,reserve=>this.dispatch(v,owner,current,reserve,options));
  }
  controller(id,owner){
    const job=this.active.get(id);
    if(!job)fault('任务已结束。',409);
    if(owner!==undefined&&owner!=='desktop'&&owner!==job.owner)fault('只能由发起任务的设备或本机电脑操作。',403);
    return job;
  }
  async dispatch(v,owner,stillAuthorized,reserve,options={}){
    if(typeof v.text!=='string'||!v.text.trim()||v.text.length>16000)fault('请输入 1 至 16000 个字符。');
    if(!this.bridge.ready||this.failedSave)fault('电脑暂时未就绪，请稍后再试。',503);
    if(!stillAuthorized())fault('配对已失效。',401);
    const text=v.text.trim(),rootId=v.rootId||'default',dir=v.dir||'';
    const t=v.id?this.find(v.id):{id:randomUUID(),title:[...text.replace(/\s+/g,' ')].slice(0,35).join(''),source:'phone',rootId,dir,
      workspace:this.spaces.cwd(rootId,dir),messages:[],files:[],status:'idle',updatedAt:now(),
      accountKey:this.bridge.accountKey,localGeneration:this.catalog.generation};
    const revision=t.revision;
    if(v.id&&v.revision!==undefined&&(!revision||v.revision!==revision))fault('对话已有更新，请刷新查看后再发送。',409);
    const live=this.active.get(t.id);
    if(live){
      if(options.queued)fault('任务已开始，已阻止排队内容作为追加指令发送。',409);
      const controlled=this.controller(t.id,owner);
      const input=this.input(t,text,v.attachments||[]);
      const extra=(v.attachments||[]).map(rel=>this.spaces.file(t.rootId,rel).full);
      const result=await controlled.steer(input,reserve);
      controlled.attachmentPaths=[...new Set([...controlled.attachmentPaths,...extra])];
      return result;
    }
    const expected={id:t.lastId,key:t.headKey,generation:this.catalog.generation};
    if(t.remote){
      // Never silently advance a stale reader to an unseen desktop reply.
      if(!t.checked||t.seenGeneration!==expected.generation||t.desktopBusy)
        fault('请刷新查看电脑最新回复，确认本轮结束后再发送。',409);
      await this.verifyHead(t,expected);
      if(t.revision!==revision)fault('对话已有更新，请刷新查看后再发送。',409);
    }
    if(!stillAuthorized())fault('配对已失效。',401);
    if(this.relay.blocked(t))fault('已交给电脑原会话，请先核对进度。',409);
    if(this.forks.active.has(t.id))fault('正在创建分支，请稍后重试。',409);
    if(this.active.has(t.id))fault('这条对话刚开始运行，稍后可追加指令。',409);
    if(this.active.size>=this.limit)fault('已有 3 个任务在运行，请稍后再试。',409);
    const model=v.model||'',effort=v.effort||'';
    const definition=this.catalog.models.find(m=>m.id===model);
    if(model&&!definition)fault('该模型目前不可用，请重新选择。');
    if(effort&&!definition?.efforts.includes(effort))fault('当前模型不支持该推理强度。');
    const input=this.input(t,text,v.attachments||[]);
    const cwd=this.spaces.cwd(t.rootId,t.dir);
    if(v.parallelRoot!==undefined){
      const peer=this.spaces.cwd(v.parallelRoot,'');
      const related=location=>overlappingWorkspaces(cwd,location);
      if(related(peer))fault('两个目录不能相同或相互包含。',409);
      if(conflicts(this.active,cwd)||this.threads.some(row=>row.desktopBusy&&this.visible(row)&&related(row.workspace)))
        fault('目录正由其他任务使用，请等待结束后再试。',409);
    }
    if(options.queued&&!options.canStart?.())fault('其他任务刚占用了相同文件或目录，请检查后重新提交。',409);
    const job=new Task(this,t,owner,this.create(cwd),expected,stillAuthorized);
    job.attachmentPaths=(v.attachments||[]).map(rel=>this.spaces.file(t.rootId,rel).full);
    // Do not acknowledge a resume until the server has actually granted the writer.
    // Hold a live request in Receipts and make its reservation just before turn/start.
    let resumed;
    if(t.remote){
      resumed=new Promise((resolve,reject)=>{
        job.onResume=()=>{reserve?.(t.id);job.onResume=null;job.onBlocked=null;resolve()};
        job.onBlocked=(message,busyRevision)=>{
          // Legacy callers handle other failures through the task state.
          if(!reserve&&!busyRevision)return resolve();
          const error=Object.assign(Error(message),{httpStatus:423});
          if(busyRevision&&reserve&&v.requestId&&t.source==='desktop'){
            error.writerBusy=true;error.busyRevision=busyRevision;
          }
          reject(error);
        };
      });
    }else reserve?.(t.id);
    const prev={...t,messages:[...t.messages]};
    Object.assign(t,{model,effort,status:'running',desktopBusy:false,writerBusy:false,lastError:null,errorHead:null,revision:randomUUID(),liveStep:null});
    if(!v.id)this.threads.push(t);
    this.active.set(t.id,job);
    // A resumed desktop thread may still have a writer. Keep the unsubmitted
    // draft out of shared history until the worker has acquired ownership.
    if(!t.remote)job.message('user',input[0].text);
    if(!this.save()){
      this.active.delete(t.id);
      if(!v.id)this.threads.pop();else Object.assign(t,prev);
      fault('保存记录失败，任务未启动。',503);
    }
    job.start(input,prev).catch(e=>job.finish(job.describe(e)));
    if(resumed)await resumed;
    return {id:t.id};
  }
  answer(id,questionId,answers,cancel,owner){
    if(!owner)fault('请在发起设备或电脑上回答。',403);
    this.controller(id,owner).answer(questionId,answers,cancel);
  }
  approve(id,approvalId,allow,owner){
    this.controller(id,owner).approve(approvalId,allow);
  }
  stop(id,owner){this.controller(id,owner).stop()}
  revoke(owner){this.relay.close(owner);this.forks.close(owner);for(const j of this.active.values())if(j.owner===owner)j.stop()}
  tick(){
    if(this.failedSave)this.save();
    if(this.bridge.ready&&now()-this.catalog.pageTime>30000)this.catalog.refresh().catch(()=>{});
    for(const j of this.active.values())j.tick();
  }
  close(){this.relay.close();this.forks.close();for(const job of [...this.active.values()]){job.stopping=true;job.finish()}}
  file(id,canAccess=()=>true){
    for(const t of this.threads){
      const f=t.files.find(x=>x.id===id);
      if(!f||!this.visible(t)||!canAccess(t))continue;
      const read=this.spaces.file(t.rootId,f.rel);
      if(read.size===f.size&&Math.abs(read.mtime-f.stamp)<1)return read;
    }
    fault('文件不存在或已更改。',404);
  }
}
