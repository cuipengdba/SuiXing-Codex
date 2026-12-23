import path from 'node:path';
import {desktopProgress} from './desktop-progress.mjs';
import {createHash} from 'node:crypto';
import {fault} from './jobs.mjs';
import {relayIdentity} from './relay-images.mjs';

function cleanUser(s) {
  if (/^\s*(?:# AGENTS\.md instructions for |<(?:environment_context|system-reminder|permissions instructions|app-context|collaboration_mode|turn_aborted|subagent_notification|INSTRUCTIONS|user_shell_command|skills_instructions)\b)/i.test(s)) return '';
  if (/^\s*<send_user_message_question_reply>/.test(s)) {
    try {
      const arr=JSON.parse(s.replace(/^\s*<send_user_message_question_reply>\s*|\s*<\/send_user_message_question_reply>\s*$/g,''));
      return arr.filter(a=>typeof a?.question==='string'&&typeof a.answer==='string')
        .map(a=>/密码|口令|密钥|验证码|银行卡|password|secret|token|api[-_ ]?key/i.test(a.question)
          ? '〔敏感问答已隐藏〕' : a.question+'\n'+a.answer).join('\n');
    }catch {return ''}
  }
  return s.trim();
}
// A subsequent turn, an activity notification or a pre-existing answer is
// never evidence that the submitted question has begun receiving an answer.
function relayEvidence(turns){
  const answerIds=[],clientIds=[],latestClients=[];
  for(const turn of turns){
    let client;
    for(const item of turn.items||[]){
      if(item.type==='userMessage'){
        // Compute the digest only once per image-bearing message, even when
        // the same message also proves that its answer has started.
        client=item.clientId&&relayIdentity(item.clientId,item.content);
        if(client){
          clientIds.push(client);
          if(turn===turns[0])latestClients.push(client);
        }
      }
      if(client&&item.type==='agentMessage'&&item.text?.trim()){
        answerIds.push(client);client=null;
      }
    }
  }
  return {answerIds,clientIds,latestClients};
}
export function visibleMessages(turns) {
  const messages=[];
  for (const t of [...turns].reverse()) {
    for (const item of t.items||[]) {
      let role,text;
      if (item.type==='userMessage') {
        role='user';
        text=(item.content||[]).map(v=>v.type==='text'?cleanUser(v.text||''):['image','localImage'].includes(v.type)?'〔图片〕':'').filter(Boolean).join('\n');
      } else if (item.type==='agentMessage' && (!item.phase || item.phase==='final_answer')) {
        role='assistant';text=item.text;
      } else continue;
      if (text) messages.push({role,text:text.slice(0,120000),at:item.startedAtMs||1000*(t.startedAt||0)});
    }
  }
  return messages;
}
// A turn which cannot be classified is never evidence that the desktop is idle.
export const blockedTurn=t=>!t || !(
  t.status==='completed'||t.status==='failed'||
  (t.status==='interrupted'&&Number.isFinite(t.completedAt)&&t.completedAt>0)
);
const busyThread=status=>status!=null&&!['idle','notLoaded'].includes(status.type);
// Never forward raw status payloads or desktop approval details to a watcher.
function waitingFor(status){
  if(status?.type!=='active'||!Array.isArray(status.activeFlags))return;
  if(status.activeFlags.includes('waitingOnApproval'))return 'approval';
  if(status.activeFlags.includes('waitingOnUserInput'))return 'question';
}
// Only describe item kinds. Raw tool output, commands, reasoning and private
// metadata must not be turned into mobile progress messages.
export function savedStep(turn){
  if(!turn?.id)return '等待电脑保存当前轮次';
  if(turn.status==='failed')return '电脑端执行未完成，请查看详情';
  if(turn.status==='completed')return '本轮已结束，可查看最新回答';
  if(turn.status==='interrupted'&&!blockedTurn(turn))return '电脑端已停止本轮任务';
  for(const item of [...(turn.items||[])].reverse()){
    if(item.type==='commandExecution')return '最近保存的步骤 · 本地操作';
    if(item.type==='fileChange')return '最近保存的步骤 · 文件修改';
    if(item.type==='agentMessage')return '最近保存的步骤 · 回复消息';
    if(item.type==='userMessage')return '最近保存的步骤 · 收到提问';
  }
  return '等待电脑保存最新进度';
}
const crop=s=>[...s.replace(/\s+/g,' ')].slice(0,68).join('');
export class Catalog{
  constructor(bridge,spaces) {
    this.bridge=bridge;this.spaces=spaces;this.entries=new Map();this.models=[];this.pageTime=0;this.generation=0;
    this.accountKey=bridge.accountKey;
    this.runtime=new Map();
    bridge.on('event',m=>this.observe(m));
    bridge.on('connected',()=>{this.invalidate();this.models=[];this.refresh(true).catch(()=>{})});
    bridge.on('offline',()=>{this.invalidate();this.models=[]});
    bridge.on('request',m=>bridge.reject(m.id));
  }
  current(){return this.bridge.ready&&this.accountKey===this.bridge.accountKey}
  observe(m){
    const {threadId,status}=m.params||{};
    if(!this.current()||!this.entries.has(threadId))return;
    if(m.method!=='thread/status/changed'&&m.method!=='thread/closed')return;
    const type=m.method==='thread/closed'?'notLoaded':status?.type;
    // Only loaded threads emit runtime notifications on this connection.
    // An idle notification invalidates the snapshot but never enables a send
    // on its own. A subsequent history read must confirm the terminal turn.
    const busy=!['idle','notLoaded'].includes(type);
    this.runtime.set(threadId,{busy,at:Date.now(),type,waitingFor:waitingFor(status)});
    this.pageTime=0;
    this.onRuntime?.(threadId);
  }
  blocked(remote){return !!this.runtime.get(remote)?.busy||!!this.entries.get(remote)?.busy}
  invalidate(){
    this.runtime.clear();
    this.pageTime=0;this.generation++;this.pending=null;this.entries.clear();
    if(this.accountKey!==this.bridge.accountKey)this.models=[];
    this.accountKey=this.bridge.accountKey;
  }
  async refresh(force=false){
    if(!this.bridge.ready)fault('电脑端 Codex 还未就绪。',503);
    if(!this.current())this.invalidate();
    const gen=this.generation;
    if(this.pending){
      if(!force)return this.pending;
      // A send must observe a list sampled after the user's click.
      await this.pending;
      if(gen!==this.generation)fault('连接已变化，请刷新。',409);
      if(this.pending)return this.pending;
    }
    if(!force&&Date.now()-this.pageTime<12500)return;
    this.pending=this.load(gen).catch(e=>{if(e.httpStatus)throw e;fault('暂时无法读取 Codex 对话，稍后请刷新。',503)})
      .finally(()=>{if(gen===this.generation)this.pending=null});
    return this.pending;
  }
  async load(gen){
    const account=this.bridge.accountKey;
    if(!this.models.length||Date.now()-this.modelsAt>300000){
      const models=[];
      let cursor;
      do{
        const r=await this.bridge.call('model/list',{limit:100,includeHidden:false,cursor});
        for(const f of r.data) if(!f.hidden && f.model)models.push({id:f.model,name:f.displayName||f.model,efforts:(f.supportedReasoningEfforts||[]).map(k=>k.reasoningEffort),defaultEffort:f.defaultReasoningEffort||'',isDefault:!!f.isDefault});
        cursor=r.nextCursor;
      }while(cursor&&models.length<500);
      if(this.generation!==gen||!this.current())fault('账户或连接已变化，请刷新。',409);
      this.models=models;this.modelsAt=Date.now();
    }
    const entries=new Map();
    let cursor;
    do{
      const result=await this.bridge.call('thread/list',{limit:100,currentAccountOnly:true,archived:false,cursor});
      for(const t of result.data){
        if(t.ephemeral||!t.cwd||t.parentThreadId||!['cli','vscode','appServer'].includes(t.source))continue;
        entries.set(t.id,{id:t.id,cwd:t.cwd,...(t.path?{historyFile:t.path}:{}),originator:t.originator,model:t.model||'',effort:t.reasoningEffort||'',
          title:crop(t.name||cleanUser(t.preview||'')||'电脑对话'),updatedAt:1000*(t.recencyAt||t.updatedAt||t.createdAt||0),
          busy:busyThread(t.status),waitingFor:waitingFor(t.status)});
      }
      cursor=result.nextCursor;
    }while(cursor&&entries.size<5000&&this.generation===gen);
    if(this.generation!==gen||!this.bridge.ready||account!==this.bridge.accountKey)fault('可访问的目录已更新，请刷新。',409);
    this.entries=entries;this.pageTime=Date.now();
    for(const id of this.runtime.keys())if(!entries.has(id))this.runtime.delete(id);
  }
  locate(remote,paths){
    if(!this.current())return null;
    const entry=this.entries.get(remote);if(!entry)return null;
    if(paths&&!paths.has(entry.cwd))paths.set(entry.cwd,this.spaces.match(entry.cwd));
    const loc=paths?paths.get(entry.cwd):this.spaces.match(entry.cwd);
    if(!loc||!this.spaces.list().some(r=>r.id===loc.rootId&&r.desktop))return null;
    return {id:'desk-'+remote,source:'desktop',workspace:entry.cwd,...loc,title:entry.title,updatedAt:entry.updatedAt,
      model:entry.model,effort:entry.effort,desktopBusy:this.blocked(remote),status:'idle'};
  }
  suggestions(){
    if(!this.current())return [];
    const known=new Set(this.spaces.list().map(r=>r.path.toLowerCase())),out=[];
    for(const t of this.entries.values()){
      const key=t.cwd.toLowerCase();
      if(known.has(key)||t.originator==='suixing_codex'||!path.isAbsolute(t.cwd))continue;
      known.add(key);out.push({path:t.cwd,name:path.basename(t.cwd)});
    }
    return out;
  }
  async page(remote,cursor,limit=12,withProgress=false,watchDesktop=false){
    if(cursor!=null&&(typeof cursor!=='string'||cursor.length>2048))fault('对话页码无效。');
    const gen=this.generation,account=this.bridge.accountKey;
    if(!this.current()||!this.entries.has(remote))fault('对话不在当前账户的项目中。',409);
    let r;
    try {r=await this.bridge.call('thread/turns/list',{threadId:remote,sortDirection:'desc',limit,cursor:cursor||undefined})}
    catch{fault('无法读取这段对话，请刷新后重试。',409)}
    if(gen!==this.generation||!this.bridge.ready||account!==this.bridge.accountKey||!Array.isArray(r?.data))
      fault('对话状态已变化，请刷新。',409);
    const last=r.data[0];
    const desktop=watchDesktop&&last?.id&&blockedTurn(last)&&!last.completedAt?
      await desktopProgress(this.bridge,remote,this.entries.get(remote)?.historyFile,last):undefined;
    if(gen!==this.generation||!this.current()||account!==this.bridge.accountKey||!this.entries.has(remote))
      fault('对话状态已变化，请刷新。',409);
    // A previously incomplete answer can be updated under the same turn ID.
    const headKey=last?createHash('sha256').update(JSON.stringify([
      last.id,last.status,last.completedAt,visibleMessages([last])
    ])).digest('hex'):null;
    const lastId=typeof last?.id==='string'&&last.id?last.id:null;
    return {messages:visibleMessages(r.data),olderCursor:r.nextCursor||null,
      ...(withProgress?{completed:last?.status==='completed',...relayEvidence(r.data),
        desktop,progress:savedStep(last),running:last?.status==='inProgress',
        outcome:!blockedTurn(last)?last.status:undefined,
        reportedModel:typeof last?.model==='string'?last.model:undefined,
        changes:(last?.items||[]).filter(item=>item.type==='fileChange').slice(-100)}:{}),
      desktopBusy:!lastId||blockedTurn(last),lastId,headKey,updatedAt:1000*(last?.completedAt||last?.startedAt||0)};
  }
}
