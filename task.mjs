import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {fault} from './jobs.mjs';
import {Review,approvalInfo} from './review.mjs';

// Only expose bounded, public progress metadata for the worker's current turn.
// Never retain tool inputs, stdout, reasoning events or raw item identifiers.
const kinds = new Set(['commandExecution','fileChange','mcpToolCall','dynamicToolCall',
  'collabAgentToolCall','webSearch','imageGeneration','contextCompaction']);
const count = n => Number.isSafeInteger(n) && n >= 0;
class Activity {
  plan = [];
  actions = new Map();
  update(method,p) {
    if (method === 'turn/plan/updated' && Array.isArray(p.plan)) {
      this.plan = [];
      this.trimmed = p.plan.length > 40;
      for (const part of p.plan.slice(0,40)) {
        if (typeof part?.step !== 'string' || !['pending','inProgress','completed'].includes(part.status)) continue;
        const text = part.step.slice(0,240).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ').trim();
        if (text) this.plan.push({text:text+(part.step.length>240?'…':''),status:part.status});
      }
    } else if (method === 'thread/tokenUsage/updated') {
      const used = p.tokenUsage?.last?.totalTokens, capacity = p.tokenUsage?.modelContextWindow;
      this.usage = count(used) ? {used,capacity:count(capacity) && capacity>0 ? capacity : null} : undefined;
    } else if (method === 'item/started' || method === 'item/completed') {
      const item=p.item;
      if (!kinds.has(item?.type) || typeof item.id !== 'string' || !item.id || item.id.length>256) return;
      const previous=this.actions.get(item.id);
      if (previous && (previous.type!==item.type || previous.status!=='running')) return;
      const status=method==='item/started' ? 'running' :
        ['failed','declined','interrupted'].includes(item.status) ? item.status :
        item.success===false || (item.type==='commandExecution' && Number.isInteger(item.exitCode) && item.exitCode!==0)
          ? 'failed' : 'completed';
      const action={type:item.type,status};
      if (method==='item/completed' && count(item.durationMs)) action.durationMs=item.durationMs;
      if (item.type==='fileChange' && Array.isArray(item.changes)) action.files=item.changes.length;
      this.actions.delete(item.id);
      this.actions.set(item.id,action);
      if (this.actions.size>12) this.actions.delete(this.actions.keys().next().value);
    }
  }
  view() {
    if (!this.plan.length && !this.usage && !this.actions.size) return;
    return {plan:this.plan,trimmed:!!this.trimmed,usage:this.usage,actions:[...this.actions.values()].reverse()};
  }
}

// Request-user-input is a conversation tool, never a permission decision.
// Reject the entire batch if the user cannot see and answer every field safely.
function questionsForPhone(items) {
  if (!Array.isArray(items) || items.length<1 || items.length>6) return;
  const ids = new Set(), questions = [];
  const safe = (text,max) => typeof text === 'string' && text.length<=max &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text);
  for (const q of items) {
    if (q?.isSecret!==false || typeof q.isOther!=='boolean' ||
        !safe(q.id,128) || !q.id.trim() || q.id in Object.prototype || ids.has(q.id) ||
        !safe(q.header,120) || !safe(q.question,1600) || !q.question.trim()) return;
    ids.add(q.id);
    const options=q.options??[];
    if (!Array.isArray(options) || options.length>8) return;
    const choices=[], labels=new Set();
    for (const o of options) {
      if (!safe(o?.label,200) || !o.label.trim() || labels.has(o.label.trim()) || !safe(o.description,600)) return;
      labels.add(o.label.trim());
      choices.push({label:o.label,description:o.description});
    }
    questions.push({header:q.header,text:q.question,options:choices,free:!choices.length||q.isOther});
  }
  return {keys:[...ids],questions};
}
function answerBatch(batch,answers) {
  if (!Array.isArray(answers) || answers.length!==batch.questions.length) fault('请逐项回答当前问题。');
  const pairs = batch.questions.map((q,i)=>{
    const answer=answers[i];
    const text=Number.isInteger(answer) && answer>=0 ? q.options[answer]?.label :
      q.free && typeof answer==='string' && answer.length<=1600 && !answer.includes('\0') ? answer.trim() : '';
    if (!text) fault('请选择有效选项或填写回答。');
    return [batch.keys[i],{answers:[text]}];
  });
  return {answers:Object.fromEntries(pairs)};
}
export class Task{
  activity = new Activity();
  constructor(jobs,t,owner,bridge,expected,authorized){
    Object.assign(this,{jobs,t,owner,bridge,expected,authorized,queue:[],outputs:new Set(),lines:new Map()});
  }
  record(label){
    const events=this.t.trace.events;
    events.push({label,at:Date.now()});
    if(events.length>80){events.shift();this.t.trace.trimmed=true}
  }
  message(role,text){
    const m={role,text:String(text||'').slice(0,120000),at:Date.now()};
    this.t.messages.push(m);this.t.updatedAt=this.t.lastEventAt=m.at;return m;
  }
  describe(e){
    if(e?.httpStatus)return e.message;
    const msg=e?.message||'';
    if(/unauthorized|login|authentication|401|token expired/i.test(msg))return '登录已失效，请在电脑上重新登录 Codex。';
    if(/quota|usage limit|rate.limit|429/i.test(msg))return 'Codex 用量或请求频率已达上限，请稍后再试。';
    if(/安全策略/.test(msg))return '安全策略不符合工作区要求，已阻止启动。';
    if(/超时|中断/.test(msg))return '电脑连接中断或等待超时，请刷新检查任务状态。';
    if(/sandbox/i.test(msg))return 'Codex 工作区保护启动失败，请检查电脑端沙箱设置。';
    if(/model|effort/i.test(msg))return '请检查所选模型和推理强度，也可以尝试自动选择。';
    if(/thread/i.test(msg))return '原对话暂时无法接续。请在电脑端检查该对话。';
    return 'Codex 未完成任务，请检查网络和电脑端登录后重试。';
  }
  ensureSession(){
    if(!this.authorized()||this.jobs.catalog.generation!==this.expected.generation||
       this.jobs.bridge.accountKey!==this.bridge.accountKey||this.t.accountKey!==this.bridge.accountKey)
      fault('连接、账户或授权已变更，已取消发送。请刷新。',409);
    this.jobs.find(this.t.id);
  }
  async start(input,previous){
    const b=this.bridge,t=this.t;
    t.trace={owner:this.owner,generation:this.expected.generation,events:[]};
    this.record(t.remote?'核对原对话':'启动新任务');
    this.review=t.review=new Review(t,this.jobs.spaces);
    b.on('offline',()=>this.finish('连接中断，请稍后重试。'));
    b.on('event',m=>this.event(m));b.on('request',m=>this.request(m));
    // Scoped resume is an opt-in capability on the per-task worker only.
    if(t.remote)b.workspaceApi=true;
    await b.connect();
    if(this.done||this.stopping)return this.finish();
    if(!b.ready)fault(b.notice||'无法连接电脑端 Codex。',503);
    this.ensureSession();
    if(t.remote)await this.jobs.verifyHead(t,this.expected,false);
    if(this.done||this.stopping)return this.finish();
    this.ensureSession();
    let remote;
    try{
      remote=await b.begin(t.remote,t.model);
    }catch(e){
      // Only a definite writer refusal from resume proves nothing was sent.
      // Never apply this path to a timeout, a policy denial or turn/start.
      if(t.remote&&!this.done&&!this.stopping&&!e?.httpStatus&&
         (e?.rpcCode===undefined||e.rpcCode===-32600)&&
         /^(?:thread \S+ )?already has an active writer\.?$/i.test(e?.message||'')){
        this.ensureSession();
        this.done=true;
        // Restore the preceding turn, including any genuine failure. Issue a
        // fresh revision and force a history read before a new send is allowed.
        Object.assign(t,previous,{trace:previous.trace,review:previous.review,
          writerBusy:true,revision:randomUUID(),checked:0});
        this.onBlocked?.('电脑仍占用原会话，本次没有发送。草稿已保留，请在输入框上方选择接续方式。',t.revision);
        this.onBlocked=this.onResume=null;
        return this.release();
      }
      throw e;
    }
    if(this.done||this.stopping)return this.finish();
    if(!remote||(t.remote&&remote!==t.remote))fault('无法接续原对话，已停止发送。',409);
    // Resume itself takes time. Re-read from the independent catalog before
    // launching, never take ownership of another process's active turn.
    if(t.remote)await this.jobs.verifyHead(t,this.expected);
    if(this.done||this.stopping)return this.finish();
    this.ensureSession();
    if(t.remote&&this.jobs.catalog.blocked(t.remote))fault('电脑启动了另一轮任务，已取消本次发送。',409);
    if(t.remote)this.message('user',input[0].text);
    t.remote=remote;
    if(!this.jobs.save())fault('无法保存对话索引，已停止发送。',503);
    this.onResume?.();
    this.starting=[];
    const r=await b.call('turn/start',{threadId:remote,input,cwd:b.root,approvalPolicy:'untrusted',approvalsReviewer:'user',
      ...(b.workspaceApi?{runtimeWorkspaceRoots:[b.root]}:{}),
      model:t.model||undefined,effort:t.effort||undefined});
    if(this.done)return;
    if(!r?.turn?.id)fault('没有收到本轮任务编号，请刷新检查结果。',409);
    this.turn=r.turn.id;this.record('已开始执行');
    t.reportedModel=typeof r.turn.model==='string'?r.turn.model:undefined;
    t.liveStep='正在处理指令';t.lastEventAt=Date.now();
    const waiting=this.starting;this.starting=null;
    for(const event of waiting)this.event(event);
    if(!this.done&&this.stopping)this.cancel();
  }
  async steer(input,reserve){
    if(this.stopping||this.queue.length||!this.turn||this.steering)fault('任务正在启动、确认或结束，请稍后追加。',409);
    this.ensureSession();
    reserve?.(this.t.id);
    this.steering=true;
    try{
      await this.bridge.call('turn/steer',{threadId:this.t.remote,expectedTurnId:this.turn,input});
      if(!this.done){this.t.revision=randomUUID();this.message('user',input[0].text);this.jobs.save()}
      return {id:this.t.id};
    }catch{fault('未能追加指令，请查看当前进度再试。',409)}
    finally{this.steering=false}
  }
  request(m){
    const p=m.params||{},b=this.bridge,command=m.method==='item/commandExecution/requestApproval';
    if(this.queue.some(a=>a.rpc===m.id))return;
    if(m.method==='item/tool/requestUserInput'){
      const skip=()=>b.respond(m.id,{answers:{}});
      if(this.done||this.stopping||!this.turn||p.threadId!==this.t.remote||p.turnId!==this.turn)return skip();
      try{this.ensureSession()}catch{return skip()}
      const batch=questionsForPhone(p.questions);
      if(!batch||this.queue.length>=16){
        skip();
        this.message('status','已跳过敏感、无法完整展示或超出上限的提问，请让 Codex 用普通文字询问。');
        return;
      }
      this.record('等待回答');
      this.queue.push({kind:'question',id:randomUUID(),rpc:m.id,turn:this.turn,...batch,expires:Date.now()+300000});
      this.t.status='approval';this.jobs.save();
      return;
    }
    if(!command&&m.method!=='item/fileChange/requestApproval'){
      if(m.method==='item/permissions/requestApproval')b.respond(m.id,{permissions:{},scope:'turn'});
      else if(m.method==='mcpServer/elicitation/request')b.respond(m.id,{action:'decline',content:null,_meta:null});
      else b.reject(m.id);
      if(!this.done&&this.t.remote===p.threadId)this.message('status','有一项额外授权或交互请求未通过，请让 Codex 改用项目内的其他方式。');
      return;
    }
    if(this.done||this.stopping||!this.turn||p.threadId!==this.t.remote||p.turnId!==this.turn)return b.respond(m.id,{decision:'decline'});
    const label=command?'允许本次命令执行？':'允许本次文件修改？';
    const info=approvalInfo(this,p,command);
    if(!info||this.queue.length>=16){
      b.respond(m.id,{decision:'decline'});this.message('status','无法完整显示操作内容，已拒绝本次授权。');return;
    }
    this.record(command?'等待核对命令':'等待核对文件');
    this.queue.push({id:randomUUID(),rpc:m.id,itemId:p.itemId,label,...info,expires:Date.now()+300000});
    this.t.status='approval';this.jobs.save();
  }
  answer(id,answers,cancel){
    const batch=this.queue[0];
    if(this.done||this.stopping||batch?.kind!=='question'||batch.turn!==this.turn||batch.id!==id)
      fault('本轮问题已变化或已处理，请刷新。',409);
    if(batch.expires<=Date.now()){this.tick();fault('本轮问题已过期。',409)}
    if((cancel!==undefined && typeof cancel!=='boolean') || (cancel && answers!==undefined))
      fault('回答参数无效。');
    this.ensureSession();
    const response=cancel?{answers:{}}:answerBatch(batch,answers);
    this.queue.shift();
    this.t.status=this.queue.length?'approval':'running';
    this.message('status',cancel?'已跳过本次提问。':'已向 Codex 提交回答。');
    this.record(cancel?'已跳过问题':'已提交回答');
    this.bridge.respond(batch.rpc,response);this.jobs.save();
  }
  approve(id,allow){
    const a=this.queue[0];
    if(!a||a.kind==='question'||a.id!==id||typeof allow!=='boolean')fault('此请求已处理或失效。',409);
    if(a.expires<=Date.now()){this.tick();fault('此请求已过期，已拒绝本次操作。',409)}
    if(allow&&!a.canAccept)fault('无法完整预览，请拒绝本次操作。',409);
    if(allow)this.ensureSession();
    this.queue.shift();this.t.status=this.queue.length?'approval':'running';
    this.message('status',allow?'已允许本次操作。':'已拒绝本次操作。');
    this.record(allow?'已同意本次操作':'已拒绝本次操作');
    this.bridge.respond(a.rpc,{decision:allow?'accept':'decline'});this.jobs.save();
  }
  refuse(a,decision='decline'){
    this.bridge.respond(a.rpc,a.kind==='question'?{answers:{}}:{decision});
  }
  dismiss(match,note,respond=true){
    const old=this.queue.filter(match);
    if(!old.length)return;
    this.queue=this.queue.filter(a=>!old.includes(a));
    if(respond)for(const a of old)this.refuse(a);
    this.t.status=this.queue.length?'approval':'running';
    this.record('确认请求已失效');
    this.message('status',note);this.jobs.save();
  }
  tick(){
    this.dismiss(a=>a.kind==='question'&&a.expires<=Date.now(),'问题已过期，本次未提交回答。');
    this.dismiss(a=>a.expires<=Date.now(),'请求已过期，已拒绝本次操作。');
  }
  stop(){
    if(this.stopping||this.done)return;
    this.stopping=true;
    for(const a of this.queue)this.refuse(a,'cancel');
    this.queue=[];this.t.status='running';this.message('status','正在停止任务…');
    if(this.turn)this.cancel();
    this.timer=setTimeout(()=>this.finish(),12000);this.timer.unref();
  }
  cancel(){this.bridge.interrupt(this.t.remote,this.turn).catch(()=>{})}
  event(m){
    const p=m.params||{};
    if(this.done||!this.t.remote||p.threadId!==this.t.remote)return;
    if(m.method==='serverRequest/resolved'){
      this.dismiss(a=>a.rpc===p.requestId,'请求已由电脑处理或撤销。',false);return;
    }
    // Notifications can arrive before the turn/start reply. Only the reply
    // proves which turn this client owns. Discard unrelated resume events.
    if(!this.turn){
      if(this.starting&&this.starting.length<512)this.starting.push(m);
      return;
    }
    if((p.turnId||p.turn?.id)!==this.turn||(p.turn?.id&&p.turn.id!==this.turn))return;
    const item=p.item;
    this.activity.update(m.method,p);
    if(m.method==='turn/plan/updated')this.record('任务计划更新');
    if(m.method==='item/started'||m.method==='item/completed'){
      const type=new Map([['commandExecution','本地命令'],['fileChange','文件变更'],['webSearch','网页检索'],
        ['mcpToolCall','工具调用'],['agentMessage','回答'],['collabAgentToolCall','协作任务']]).get(item?.type);
      if(type){
        const failed=item.success===false||['failed','interrupted','declined'].includes(item.status)||
          (Number.isInteger(item.exitCode)&&item.exitCode!==0);
        this.record(type+(m.method==='item/started'?' · 开始':failed?' · 未完成':' · 结束'));
      }
    }
    this.t.lastEventAt=Date.now();
    if(m.method==='item/started'){
      this.t.liveStep=({commandExecution:'正在执行本地操作',fileChange:'正在修改项目文件',agentMessage:'正在撰写回答'})[item?.type]||'正在处理指令';
    }
    if(m.method==='turn/completed'){
      if(p.turn?.status==='failed')return this.finish(this.describe(p.turn.error));
      if(p.turn?.status==='interrupted')this.stopping=true;
      else if(p.turn?.status!=='completed')return this.finish('无法确认本轮任务结果，请在电脑上检查。');
      return this.finish();
    }
    if(item?.type==='fileChange'){
      this.dismiss(a=>a.kind==='file'&&a.itemId===item.id,'变更内容已更新，旧授权请求已失效。');
      this.review.update(item.id,item.changes);
      const changes=Array.isArray(item.changes)?item.changes.map(c=>c?.path).filter(file=>typeof file==='string'):[];
      if(m.method==='item/completed'&&(!item.status||item.status==='completed'))for(const file of changes)this.outputs.add(file);
    }
    if(m.method==='item/completed'&&['failed','declined'].includes(item?.status)){
      const code=Number.isInteger(item.exitCode)?'，退出码 '+item.exitCode:'';
      this.message('status',item.status==='declined'?'本次操作未获批准。':'本地操作失败'+code+'，请回到电脑核对。');
    }
    if(m.method==='item/agentMessage/delta'||(m.method==='item/completed'&&item?.type==='agentMessage')){
      const k=p.itemId||item?.id;
      if(!this.lines.has(k))this.lines.set(k,this.message('assistant',''));
      const line=this.lines.get(k);
      line.text=(item?.text??(line.text+(p.delta||''))).slice(0,120000);
      this.t.updatedAt=Date.now();
    }
    if(m.method==='item/completed'&&item?.type==='commandExecution'&&item.status==='completed'&&this.t.messages.at(-1)?.role!=='status')this.message('status','已执行本地操作');
  }
  finish(error){
    if(this.done)return;
    this.done=true;clearTimeout(this.timer);
    if(this.onBlocked){
      this.onBlocked(error||'本轮启动前已停止，草稿已保留。');
      this.onBlocked=this.onResume=null;
    }
    const {t,jobs}=this;
    for(const a of this.queue)this.refuse(a);
    this.queue=[];
    if(t.trace)this.record(this.stopping?'已停止':error?'任务未完成':'本轮完成');
    if(this.stopping)t.lastError=this.message('status','任务已停止。');
    else if(error)t.lastError=this.message('error',error);
    t.status=error&&!this.stopping?'error':'idle';t.updatedAt=t.lastEventAt=Date.now();t.revision=randomUUID();
    t.savedStep=this.stopping?'任务已停止':error?'执行未完成，请查看详情':'本轮已结束，可查看最新回答';
    t.checked=error&&t.remote?0:Date.now();t.seenGeneration=this.expected.generation;
    if(this.turn){
      t.lastId=this.turn;t.headKey=null;
      t.savedOutcome=this.stopping?'interrupted':error?'failed':'completed';
      if(!error&&!this.stopping)t.syncing={previous:this.expected.id,until:Date.now()+30000};
    }
    for(const line of this.lines.values()){
      for(const match of line.text.matchAll(/\]\(([^()\n]{1,1024})\)/g)){
        if(this.outputs.size>=80)break;
        try{
          const target=decodeURIComponent(match[1]).replace(/^\/(?=[a-z]:)/i,'');
          if(!/^(?:[a-z]+:\/\/|[\\/]{2})/i.test(target))this.outputs.add(target);
        }catch{}
      }
    }
    for(const file of this.outputs)try{
      const full=path.resolve(t.workspace,file);
      const local=path.relative(t.workspace,full);
      if(path.isAbsolute(local)||local==='..'||local.startsWith('..'+path.sep))continue;
      const rel=path.relative(jobs.spaces.cwd(t.rootId),full).split(path.sep).join('/');
      const f=jobs.spaces.file(t.rootId,rel);
      t.files=t.files.filter(old=>old.rel!==rel);
      t.files.push({id:randomUUID(),rel,name:f.name,size:f.size,stamp:f.mtime});
    }catch{}
    this.release();
  }
  release(){
    this.jobs.active.delete(this.t.id);this.jobs.save();
    // Let the local app server flush this turn before releasing its stdio session.
    if(this.bridge.p?.stdin?.writable)this.bridge.p.stdin.end();
    const cleanup=setTimeout(()=>this.bridge.close(),1200);cleanup.unref();
    this.bridge.stopped=true;
  }
}
