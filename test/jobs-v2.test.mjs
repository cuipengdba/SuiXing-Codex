import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {setImmediate as settle} from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {Jobs} from '../jobs-v2.mjs';
import {Workspaces} from '../workspaces.mjs';
import {Bridge} from '../bridge.mjs';
import {relayImages} from '../relay-images.mjs';

const status = expected => e => e.httpStatus === expected;
const model = {model:'demo', supportedReasoningEfforts:[{reasoningEffort:'medium'}]};

// Each task gets a separate in-memory RPC endpoint. The real begin() only
// validates the simulated thread response and never connects to a process.
class Worker extends EventEmitter {
  constructor(root) {
    super();
    this.root = root;
    this.calls = [];
    this.replies = [];
    this.turnId = randomUUID();
  }
  async connect() { this.onConnect?.(); this.ready = true; }
  close() { this.ready = false; }
  begin(...args) { return Bridge.prototype.begin.apply(this,args); }
  respond(id,result) { this.replies.push({id,...result}); }
  reject(id) { this.replies.push({id,rejected:true}); }
  async interrupt(threadId,turnId) { return this.call('turn/interrupt',{threadId,turnId}); }
  async call(method,params) {
    this.calls.push({method,params});
    if (['thread/start','thread/resume'].includes(method)) {
      this.threadId = params.threadId || randomUUID();
      return {
        thread:{id:this.threadId,cwd:this.root}, cwd:this.root,
        sandbox:{type:'workspaceWrite',networkAccess:false,writableRoots:[this.root]},
        approvalPolicy:'untrusted', approvalsReviewer:'user', ...this.override
      };
    }
    if (method === 'turn/start') return {turn:{id:this.turnId}};
    if (['turn/steer','turn/interrupt'].includes(method)) return {};
    throw Error('Unexpected worker method ' + method);
  }
  event(method,data) {
    this.emit('event',{method,params:{threadId:this.threadId,turnId:this.turnId,...data}});
  }
  request(id,kind,data) {
    const method = 'item/'+kind+'/requestApproval';
    this.emit('request',{method,id,params:{threadId:this.threadId,turnId:this.turnId,...data}});
  }
  complete(status='completed') {
    this.event('turn/completed',{turn:{id:this.turnId,status}});
  }
}

async function fixture(t,{legacy,override,onConnect}={}) {
  const temp = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp,'sx-jobs-v2-'));
  let jobs;
  t.after(() => {
    jobs?.close();
    const full = path.resolve(dir);
    assert.equal(path.dirname(full),temp);
    assert.match(path.basename(full),/^sx-jobs-v2-[a-zA-Z0-9]{6}$/);
    fs.rmSync(full,{recursive:true,force:true,maxRetries:3});
  });
  const root = path.join(dir,'项目');
  const store = path.join(dir,'store');
  const storage = path.join(store,'threads-v2.json');
  const old = path.join(store,'threads.json');
  fs.mkdirSync(path.join(root,'章节'),{recursive:true});
  const spaces = new Workspaces(root,store);
  if (legacy) fs.writeFileSync(old,JSON.stringify(legacy));
  const remote = randomUUID();
  const thread = {id:remote,name:'电脑会话',cwd:root,source:'vscode',model:'demo',reasoningEffort:'medium'};
  const head = {id:randomUUID(),status:'completed',startedAt:10,completedAt:12,
    items:[{type:'agentMessage',phase:'final_answer',text:'电脑端历史正文'}]};
  const bridge = new EventEmitter();
  bridge.accountKey = 'a'.repeat(64);
  bridge.ready = true;
  bridge.call = async (method,params) => {
    if (method === 'model/list') return {data:[model]};
    if (method === 'thread/list') return {data:[thread]};
    if (method === 'thread/turns/list' && params.threadId === remote) {
      if (params.cursor === 'older') return {data:[{id:'old',items:[{type:'agentMessage',text:'更早的回答'}]}]};
      return {data:[head],nextCursor:'older'};
    }
    throw Error('Unexpected catalog method ' + method);
  };
  const workers = [];
  const create = folder => {
    const worker = new Worker(folder);
    worker.override = override;
    worker.accountKey = bridge.accountKey;
    worker.onConnect = () => onConnect?.(worker);
    workers.push(worker);
    return worker;
  };
  jobs = new Jobs(spaces,storage,bridge,create);
  await jobs.catalog.refresh();
  const id = 'desk-'+remote;
  const open = async () => {
    spaces.share('default',true);
    assert.deepEqual(await jobs.open(id),{id});
  };
  return {jobs,workers,spaces,root,thread,head,remote,id,open,storage,old,bridge,create};
}

test('thread model evidence and the recorded turn model cannot be replaced with the next input preference',async t=>{
  const {jobs,open,id,head,thread}=await fixture(t);
  await open();
  jobs.find(id).model='unconfirmed-choice';
  const initial=await jobs.get(id);
  assert.equal(initial.turnReport.model,'demo');assert.equal(initial.turnReport.modelSource,'thread');
  head.model='demo';jobs.find(id).checked=0;
  const reported=await jobs.get(id);
  assert.equal(reported.turnReport.model,'demo');assert.equal(reported.turnReport.modelSource,'turn');
  delete head.model; delete thread.model;
  await jobs.catalog.refresh(true);jobs.find(id).checked=0;
  assert.equal((await jobs.get(id)).turnReport.model,undefined);
});

test('desktop reminder follows one turn from approval through failure without exposing raw flags or taking over',async t=>{
  const {jobs,open,id,head,thread,workers}=await fixture(t);
  thread.status={type:'active',activeFlags:['waitingOnApproval','private-info']};
  head.status='inProgress';
  await open();
  const before=await jobs.get(id,'phone');
  assert.equal(before.turnReport.phase,'approval');
  assert.equal(before.control.canApprove,false);
  assert(!JSON.stringify(before).includes('private-info'));
  assert(!JSON.stringify(before.turnReport).includes(head.id));
  thread.status={type:'idle'};head.status='failed';jobs.find(id).checked=0;
  const after=await jobs.get(id,'phone');
  assert.equal(after.turnReport.phase,'failed');
  assert.equal(after.turnReport.key,before.turnReport.key);
  assert(!Object.hasOwn(await jobs.get(id,'reader',new Map()),'turnReport'));
  assert.equal(workers.length,0);
});

test('a viewer opens a private desktop preview without importing history or starting a worker',async t=>{
  const {jobs,id,spaces,workers,storage,open}=await fixture(t);
  const previews=new Map();
  await assert.rejects(jobs.open(id,()=>true,previews),status(403));
  spaces.share('default',true);
  await assert.rejects(jobs.open(id,()=>false,previews),status(403));
  await jobs.open(id,()=>true,previews);
  assert.deepEqual(jobs.state().threads,[]);
  assert.deepEqual(jobs.state(new Map()).threads,[]);
  assert.equal(jobs.state(previews).threads[0].id,id);
  assert.equal((await jobs.get(id,'viewer',previews)).messages[0].text,'电脑端历史正文');
  assert.equal((await jobs.earlier(id,'older',previews)).messages[0].text,'更早的回答');
  await assert.rejects(jobs.get(id,'other'),status(404));
  await assert.rejects(jobs.send({id,text:'x'},'other'),status(404));
  assert.equal(workers.length,0);
  assert.equal(fs.existsSync(storage),false);
  assert.equal(jobs.save(),true);
  assert.deepEqual(JSON.parse(fs.readFileSync(storage)),[]);
  await open();
  assert.equal(jobs.state(previews).threads.length,1);
  assert.equal(jobs.find(id,previews),jobs.find(id));
  spaces.share('default',false);
  assert.throws(()=>jobs.find(id,previews),status(404));
});

test('three jobs run independently, steer and interrupt only the selected task', async t => {
  const {jobs,workers} = await fixture(t);
  const ids = [];
  for (const text of ['甲','乙','丙']) {
    const result = await jobs.send({text,model:'demo',effort:'medium'}, text === '乙' ? 'tablet' : 'phone');
    ids.push(result.id);
  }
  await settle();
  assert.deepEqual(jobs.state().activeIds,ids);
  assert.deepEqual(jobs.admin().tasks.map(x=>x.id),ids);
  await assert.rejects(jobs.send({text:'排不下了'},'phone'),status(409));
  assert.equal(workers.length,3);
  const [one,two,three] = workers;
  assert.equal(one.calls[1].params.model,'demo');
  assert.equal(one.calls[1].params.effort,'medium');
  assert.deepEqual(await jobs.send({id:ids[1],text:'补充'},'tablet'),{id:ids[1]});
  assert.deepEqual(two.calls.at(-1),{method:'turn/steer',params:{
    threadId:two.threadId,expectedTurnId:two.turnId,input:[{type:'text',text:'补充',text_elements:[]}]
  }});
  assert.deepEqual((await jobs.get(ids[1])).messages.map(m=>m.text),['乙','补充']);
  jobs.stop(ids[0]);
  assert.deepEqual(one.calls.at(-1),{method:'turn/interrupt',params:{threadId:one.threadId,turnId:one.turnId}});
  one.complete('interrupted');
  assert.deepEqual(jobs.state().activeIds,ids.slice(1));
  assert.equal((await jobs.get(ids[0])).status,'idle');
  jobs.revoke('phone');
  assert.equal(three.calls.at(-1).method,'turn/interrupt');
  assert.equal(two.calls.at(-1).method,'turn/steer');
  three.complete('interrupted');
  two.complete();
  assert.deepEqual(jobs.state().activeIds,[]);
  assert.throws(()=>jobs.stop(ids[1]),status(409));
});

test('queued approvals bind to one task and reject unmatched, stale or incomplete operations', async t => {
  const {jobs,workers} = await fixture(t);
  const {id} = await jobs.send({text:'请处理'},'phone');
  await settle();
  const [worker] = workers;
  worker.request(1,'commandExecution',{command:'Get-Date',turnId:'wrong'});
  worker.request(2,'fileChange',{itemId:'unknown'});
  worker.request(3,'commandExecution',{command:'x'.repeat(12001)});
  worker.request(4,'permissions',{});
  assert.deepEqual(worker.replies,[
    {id:1,decision:'decline'},{id:2,decision:'decline'},{id:3,decision:'decline'},
    {id:4,permissions:{},scope:'turn'}
  ]);
  worker.request(5,'commandExecution',{command:'Get-Date'});
  worker.event('item/started',{item:{id:'change',type:'fileChange',changes:[{path:'结果.md'}]}});
  worker.request(6,'fileChange',{itemId:'change'});
  const first = await jobs.get(id);
  assert.equal(first.status,'approval');
  assert.match(first.approval.detail,/Get-Date/);
  assert.throws(()=>jobs.approve('wrong',first.approval.id,true),status(409));
  assert.throws(()=>jobs.approve(id,first.approval.id,'yes'),status(409));
  await assert.rejects(jobs.send({id,text:'此时不可追加'},'phone'),status(409));
  jobs.approve(id,first.approval.id,true);
  assert.throws(()=>jobs.approve(id,first.approval.id,true),status(409));
  const second = await jobs.get(id);
  assert.equal(second.status,'approval');
  assert.match(second.approval.detail,/结果\.md/);
  jobs.approve(id,second.approval.id,false);
  assert.equal((await jobs.get(id)).status,'running');
  worker.request(7,'commandExecution',{command:'Get-Date'});
  jobs.stop(id);
  assert.deepEqual(worker.replies.slice(-3),[
    {id:5,decision:'accept'},{id:6,decision:'decline'},{id:7,decision:'cancel'}
  ]);
  worker.complete('interrupted');
});

test('a desktop conversation resumes its original remote ID, including after an earlier mobile turn', async t => {
  const {jobs,id,open,workers,remote,head,storage} = await fixture(t);
  await open();
  const detail = await jobs.get(id);
  assert.equal(detail.messages[0].text,'电脑端历史正文');
  assert.equal((await jobs.earlier(id,detail.olderCursor)).messages[0].text,'更早的回答');
  assert.equal(fs.readFileSync(storage,'utf8').includes('电脑端历史正文'),false);
  assert.deepEqual(await jobs.send({id,text:'继续',model:'demo',effort:'medium'},'phone'),{id});
  await settle();
  const [worker] = workers;
  assert.equal(worker.calls[0].method,'thread/resume');
  assert.equal(worker.calls[0].params.threadId,remote);
  assert.equal(worker.calls[1].params.threadId,remote);
  worker.event('item/agentMessage/delta',{itemId:'reply',delta:'不属于这轮',turnId:'wrong'});
  worker.event('item/agentMessage/delta',{itemId:'reply',delta:'开头'});
  worker.event('item/completed',{item:{id:'reply',type:'agentMessage',text:'手机续聊正文'}});
  worker.complete();
  const done = await jobs.get(id);
  assert.deepEqual(done.messages.map(m=>m.text),['电脑端历史正文','继续','手机续聊正文']);
  assert.equal(fs.readFileSync(storage,'utf8').includes('手机续聊正文'),false);
  head.id = worker.turnId;
  await jobs.send({id,text:'再继续'},'phone');
  await settle();
  assert.equal(workers[1].calls[0].method,'thread/resume');
  assert.equal(workers[1].calls[0].params.threadId,remote);
  assert.equal(jobs.state().threads.length,1);
  workers[1].complete();
});

test('changed, active or incompletely interrupted desktop heads block sending before launch', async t => {
  const {jobs,open,thread,head,id,workers} = await fixture(t);
  await open();
  head.id = randomUUID();
  const send = () => jobs.send({id,text:'继续'},'phone');
  await assert.rejects(send(),e => status(409)(e) && /新消息/.test(e.message));
  for (const state of ['inProgress','interrupted']) {
    head.status = state;
    head.completedAt = null;
    await assert.rejects(send(),status(409));
  }
  head.status = 'completed';
  head.completedAt = 15;
  thread.status = {type:'active'};
  await assert.rejects(send(),status(409));
  assert.equal(workers.length,0);
});

test('a second head check prevents sending if the desktop advances while connecting', async t => {
  const {jobs,open,id,head,workers} = await fixture(t,{onConnect:()=>{ head.id = randomUUID(); }});
  await open();
  await jobs.send({id,text:'续聊'},'phone');
  await settle();
  assert.equal(workers.length,1);
  assert.deepEqual(workers[0].calls,[]);
  assert.equal((await jobs.get(id)).status,'error');
  assert.deepEqual(jobs.state().activeIds,[]);
});

test('desktop opt-in and subsequent revocation govern existing and paged messages', async t => {
  const {jobs,spaces,id,open,workers} = await fixture(t);
  assert.deepEqual((await jobs.desktop()).threads,[]);
  await assert.rejects(jobs.open(id),status(403));
  await open();
  assert.equal((await jobs.desktop()).threads[0].id,id);
  spaces.share('default',false);
  jobs.invalidate();
  assert.deepEqual(jobs.state().threads,[]);
  await assert.rejects(jobs.get(id),status(404));
  await assert.rejects(jobs.earlier(id,'older'),status(404));
  await assert.rejects(jobs.send({id,text:'继续'},'phone'),status(404));
  await assert.rejects(jobs.open(id),status(403));
  assert.equal(workers.length,0);
});

test('model, owner and attachment checks run before starting a worker', async t => {
  const {jobs,root,workers} = await fixture(t);
  fs.writeFileSync(path.join(root,'其他.md'),'外部文件');
  fs.writeFileSync(path.join(root,'章节','正文.md'),'可用文件');
  const send = (extra,authorized) => jobs.send({text:'检查',dir:'章节',...extra},'phone',authorized);
  await assert.rejects(send({model:'missing'}),status(400));
  await assert.rejects(send({model:'demo',effort:'unsupported'}),status(400));
  await assert.rejects(send({},()=>false),status(401));
  await assert.rejects(send({attachments:['其他.md']}),status(400));
  await assert.rejects(send({attachments:['../其他.md']}),status(403));
  assert.equal(workers.length,0);
  const {id} = await send({attachments:['章节/正文.md','章节/正文.md']});
  await settle();
  const [worker] = workers;
  assert.equal(worker.root,path.join(root,'章节'));
  assert.equal(worker.calls[1].params.input[0].text.match(/正文\.md/g).length,1);
  await assert.rejects(send({id},()=>false),status(401));
  assert.equal(worker.calls.length,2);
  worker.complete();
});

test('a session with broader permissions never reaches turn/start', async t => {
  const {jobs,workers} = await fixture(t,{override:{sandbox:{type:'workspaceWrite',networkAccess:true}}});
  const {id} = await jobs.send({text:'工作区测试'},'phone');
  await settle();
  assert.deepEqual(workers[0].calls.map(c=>c.method),['thread/start']);
  assert.equal((await jobs.get(id)).status,'error');
  assert.deepEqual(jobs.state().activeIds,[]);
});

test('only eligible changed files become downloads, stale file IDs stop working', async t => {
  const {jobs,root,workers} = await fixture(t);
  const {id} = await jobs.send({text:'生成文件'},'phone');
  await settle();
  const [worker] = workers;
  const output = path.join(root,'结果.md');
  fs.writeFileSync(output,'abc');
  fs.writeFileSync(path.join(root,'其他.exe'),'ignored');
  const changes = ['结果.md','其他.exe','不存在.md'].map(file=>({path:file}));
  worker.event('item/completed',{item:{type:'fileChange',id:'change',changes}});
  worker.complete();
  const {files} = await jobs.get(id);
  assert.equal(files.length,1);
  assert.deepEqual(files[0],{id:files[0].id,name:'结果.md',size:3});
  assert.equal(jobs.file(files[0].id).full,output);
  fs.writeFileSync(output,'changed');
  assert.throws(()=>jobs.file(files[0].id),status(404));
});

test('the community build does not import an unrelated legacy cache', async t => {
  const legacy = ['running','approval','idle'].map((state,i)=>({
    id:randomUUID(),title:'旧对话'+i,status:state,updatedAt:i+1,
    messages:[{role:'user',text:'旧消息',at:1}]
  }));
  const {jobs,storage,old,workers} = await fixture(t,{legacy});
  assert.deepEqual(JSON.parse(fs.readFileSync(old,'utf8')),legacy);
  assert.equal(fs.existsSync(storage),false);
  assert.deepEqual(jobs.state().threads,[]);
  assert.equal(workers.length,0);
});

test('an unseen desktop reply requires explicit refresh, then resumes the original ID', async t => {
  const {jobs,id,open,head,remote,workers} = await fixture(t);
  await open();
  const previous = await jobs.get(id);
  const send = revision => jobs.send({id,text:'接着做',revision},'phone');
  head.id = randomUUID();
  head.items[0].text = '电脑刚完成的新回答';
  await assert.rejects(send(previous.revision),status(409));
  await assert.rejects(send(previous.revision),status(409));
  const fresh = await jobs.get(id);
  assert.notEqual(fresh.revision,previous.revision);
  assert.equal(fresh.messages.at(-1).text,'电脑刚完成的新回答');
  await assert.rejects(send(previous.revision),status(409));
  assert.equal(workers.length,0);
  await send(fresh.revision);
  await settle();
  assert.deepEqual(workers[0].calls.map(c=>[c.method,c.params.threadId]),
    [['thread/resume',remote],['turn/start',remote]]);
  await assert.rejects(send(fresh.revision),status(409));
  assert.equal(workers[0].calls.length,2);
  workers[0].complete();
});

test('same-turn edits and unknown desktop activity are detected before sending', async t => {
  const {jobs,id,open,thread,head,workers} = await fixture(t);
  await open();
  const old = await jobs.get(id);
  head.items[0].text = '追加的回答';
  await assert.rejects(jobs.send({id,text:'继续',revision:old.revision},'phone'),status(409));
  for (const statusType of ['active','systemError','futureStatus']) {
    thread.status={type:statusType};
    await open();
    const detail=await jobs.get(id);
    assert.equal(detail.desktopBusy,true);
    await assert.rejects(jobs.send({id,text:'继续',revision:detail.revision},'phone'),status(409));
  }
  thread.status={type:'notLoaded'};
  head.status='inProgress';
  await open();
  assert.equal((await jobs.get(id)).desktopBusy,true);
  head.status='completed';
  await open();
  assert.equal((await jobs.get(id)).desktopBusy,false);
  assert.equal(workers.length,0);
});

test('an update during thread/resume prevents turn/start and cannot take over another turn', async t => {
  const {jobs,open,id,workers,head}=await fixture(t,{onConnect(worker){
    const original=worker.call.bind(worker);
    worker.call=async (method,params)=>{
      const response=await original(method,params);
      if(method==='thread/resume'){
        worker.event('turn/started',{turnId:'foreign'});
        worker.event('item/agentMessage/delta',{turnId:'foreign',itemId:'bad',delta:'unrelated'});
        worker.request(51,'commandExecution',{command:'Get-Date',turnId:'foreign'});
        head.id=randomUUID();
      }
      return response;
    };
  }});
  await open();
  await jobs.send({id,text:'继续'},'phone');
  await settle();
  assert.deepEqual(workers[0].calls.map(c=>c.method),['thread/resume']);
  assert.deepEqual(workers[0].replies,[{id:51,decision:'decline'}]);
  const detail=await jobs.get(id);
  assert.equal(detail.status,'error');
  assert.equal(detail.messages.some(m=>m.text==='unrelated'),false);
});

test('early turn notifications are reconciled only with the owned turn/start reply', async t => {
  const {jobs,workers}=await fixture(t,{onConnect(worker){
    const original=worker.call.bind(worker);
    worker.call=async(method,params)=>{
      const response=await original(method,params);
      if(method==='turn/start'){
        worker.event('turn/completed',{turnId:'unrelated',turn:{id:'unrelated',status:'completed'}});
        worker.event('item/agentMessage/delta',{itemId:'reply',delta:'很快的答复'});
      }
      return response;
    };
  }});
  const {id}=await jobs.send({text:'提问'},'phone');
  await settle();
  assert.equal((await jobs.get(id)).messages.at(-1).text,'很快的答复');
  assert.equal(jobs.active.get(id).turn,workers[0].turnId);
  workers[0].complete();
});

test('reconnect refetches a recently viewed desktop turn and rejects a previous session revision', async t => {
  const {jobs,id,open,bridge,head,workers}=await fixture(t);
  await open();
  const previous=await jobs.get(id);
  bridge.ready=false;
  bridge.emit('offline');
  assert.deepEqual(jobs.state().threads,[]);
  await assert.rejects(jobs.get(id),status(503));
  head.id=randomUUID();
  head.items[0].text='重连后可见';
  bridge.ready=true;
  bridge.emit('connected');
  const detail=await jobs.get(id);
  assert.equal(detail.messages.at(-1).text,'重连后可见');
  assert.notEqual(detail.revision,previous.revision);
  await assert.rejects(jobs.send({id,text:'继续',revision:previous.revision},'phone'),status(409));
  assert.equal(workers.length,0);
});

test('restart validates indexed phone messages against the current account before disclosing them', async t => {
  const {storage,spaces,bridge,create,remote,root,workers}=await fixture(t);
  const id=randomUUID();
  const record={id,remote,source:'phone',accountKey:bridge.accountKey,status:'approval',
    workspace:root,rootId:'default',dir:'',updatedAt:1,title:'本人项目',messages:[{role:'user',text:'过期的历史'}]};
  fs.writeFileSync(storage,JSON.stringify([record]));
  const restarted=new Jobs(spaces,storage,bridge,create);
  assert.deepEqual(restarted.state().threads,[]);
  const detail=await restarted.get(id);
  assert.equal(detail.status,'error');
  assert.equal(detail.messages[0].text,'电脑端历史正文');
  assert.match(detail.messages.at(-1).text,/中断/);
  assert.equal(JSON.stringify(detail).includes(bridge.accountKey),false);
  assert.equal(JSON.stringify(detail).includes('过期的历史'),false);
  restarted.save();
  assert.equal(fs.readFileSync(storage,'utf8').includes('电脑端历史正文'),false);
  bridge.ready=false;bridge.emit('offline');
  bridge.accountKey='b'.repeat(64);
  bridge.ready=true;bridge.emit('connected');
  await assert.rejects(restarted.get(id),status(404));
  assert.deepEqual(restarted.state().threads,[]);
  await assert.rejects(restarted.send({id,text:'继续'},'phone'),status(404));
  assert.equal(workers.length,0);
});

test('a task worker signed into a different account is rejected before resume', async t => {
  const {jobs,open,id,workers}=await fixture(t,{onConnect(worker){worker.accountKey='b'.repeat(64)}});
  await open();
  await jobs.send({id,text:'续聊'},'phone');
  await settle();
  assert.equal(workers[0].calls.length,0);
  const detail=await jobs.get(id);
  assert.equal(detail.status,'error');
  assert.match(detail.messages.at(-1).text,/账户/);
});

test('a persisted completion does not roll back when the desktop log is still catching up', async t => {
  const {jobs,open,id,workers,head,storage,spaces,bridge,create}=await fixture(t);
  await open();
  await jobs.send({id,text:'手机续聊'},'phone');
  await settle();
  workers[0].complete();
  const restarted=new Jobs(spaces,storage,bridge,create);
  await assert.rejects(restarted.get(id),status(503));
  await assert.rejects(restarted.send({id,text:'不要重复'},'phone'),status(409));
  head.id=workers[0].turnId;
  head.items[0].text='同步完成';
  assert.equal((await restarted.get(id)).messages.at(-1).text,'同步完成');
  assert.equal(workers.length,1);
});

test('two concurrent continuations cannot start two workers for one original ID', async t => {
  const {jobs,id,open,workers}=await fixture(t);
  await open();
  const {revision}=await jobs.get(id);
  const send=()=>jobs.send({id,text:'继续',revision},'phone');
  const results=await Promise.allSettled([send(),send()]);
  await settle();
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.httpStatus,409);
  assert.equal(workers.length,1);
  assert.equal(workers[0].calls.filter(c=>c.method==='turn/start').length,1);
  workers[0].complete();
});

test('a disconnected worker is not retried automatically, the persisted reply can be read', async t => {
  const {jobs,id,open,workers,head}=await fixture(t);
  await open();
  await jobs.send({id,text:'继续'},'phone');
  await settle();
  head.id=workers[0].turnId;
  head.items[0].text='已在电脑保存';
  workers[0].emit('offline');
  const detail=await jobs.get(id);
  assert.equal(detail.messages[0].text,'已在电脑保存');
  assert.equal(detail.messages.at(-1).role,'error');
  assert.equal(jobs.active.size,0);
  assert.equal(workers.length,1);
});

test('reopening a moved project clears old file handles and invalidates drafts', async t => {
  const {jobs,open,id,root,thread}=await fixture(t);
  await open();
  const before=await jobs.get(id);
  jobs.find(id).files.push({id:'old',name:'旧项目.txt',rel:'旧项目.txt'});
  thread.cwd=path.join(root,'章节');
  await open();
  const after=await jobs.get(id);
  assert.equal(after.dir,'章节');
  assert.deepEqual(after.files,[]);
  assert.notEqual(after.revision,before.revision);
  await assert.rejects(jobs.send({id,text:'继续',revision:before.revision},'phone'),status(409));
});

test('活动按任务与设备隔离，保留受限的计划、阶段与上下文估算，不持久化内容',async t=>{
  const {jobs,workers,storage}=await fixture(t);
  const {id}=await jobs.send({text:'task'},'mobile');
  await settle();
  const worker=workers[0];
  const latest=async owner=>(await jobs.get(id,owner||'mobile')).activity;
  for (const fields of [{turnId:'unrelated'},{threadId:'unrelated'}]) {
    worker.event('turn/plan/updated',{...fields,plan:[{step:'private',status:'pending'}]});
  }
  worker.event('item/completed',{item:{id:'a',type:'reasoning',text:'private'}});
  assert.equal(await latest(),undefined);
  worker.event('turn/plan/updated',{plan:[{step:'安全检查',status:'completed'},{step:'生成报告',status:'inProgress'}],explanation:'private'});
  worker.event('thread/tokenUsage/updated',{tokenUsage:{last:{totalTokens:123},total:{totalTokens:2000},modelContextWindow:1000}});
  worker.event('item/started',{item:{id:'private',type:'commandExecution',command:'private'}});
  assert.equal((await latest()).actions[0].status,'running');
  worker.event('item/completed',{item:{id:'private',type:'commandExecution',status:'completed',durationMs:42,aggregatedOutput:'private'}});
  const info=await latest();
  assert.deepEqual(info.usage,{used:123,capacity:1000});
  assert.equal(info.plan[1].text,'生成报告');
  assert.deepEqual(info.actions,[{type:'commandExecution',status:'completed',durationMs:42}]);
  assert(!JSON.stringify(info).includes('private'));
  assert.equal(await latest('other'),undefined);
  assert.deepEqual(await latest('desktop'),info);
  assert(!JSON.stringify(jobs.state()).includes('生成报告'));
  assert(jobs.save());
  assert(!fs.readFileSync(storage,'utf8').includes('生成报告'));
  worker.complete();
  assert.equal(await latest(),undefined);
});

test('活动过滤异常字段并限制步骤和工具记录',async t=>{
  const {jobs,workers}=await fixture(t);
  const {id}=await jobs.send({text:'go'},'mobile');
  await settle();
  const w=workers[0];
  w.event('turn/plan/updated',{plan:Array(60).fill({step:'12345'.repeat(160),status:'pending'})});
  w.event('thread/tokenUsage/updated',{tokenUsage:{last:{totalTokens:-99},modelContextWindow:0}});
  for(let i=0;i<20;i++)w.event('item/completed',{item:{id:String(i),type:'dynamicToolCall',success:false,output:'unseen'}});
  const info=(await jobs.get(id,'mobile')).activity;
  assert(info.trimmed&&info.plan.length===40&&info.plan[0].text.length<=241);
  assert.equal(info.usage,undefined);
  assert.equal(info.actions.length,12);
  assert.equal(info.actions[0].status,'failed');
  w.event('turn/plan/updated',{plan:[]});
  assert.equal((await jobs.get(id,'mobile')).activity.plan.length,0);
});

const questionItem={id:'decision',header:'范围',question:'要处理哪些？',isSecret:false,isOther:false,
  options:[{label:'第一项',description:'先看一项'},{label:'全部',description:'看所有项目'}]};
function ask(w,id,questions=[questionItem],extra={}) {
  w.emit('request',{method:'item/tool/requestUserInput',id,params:{threadId:w.threadId,turnId:w.turnId,itemId:'item-'+id,
    questions,isBlocking:true,autoResolutionMs:null,...extra}});
}
test('结构化追问与操作审批隔离，一次回答绑定发起者、任务和问题编号',async t=>{
  const {jobs,workers,storage}=await fixture(t);
  const {id}=await jobs.send({text:'go'},'phone');await settle();
  const w=workers[0];
  ask(w,5,[questionItem,{...questionItem,id:'typed',options:null},{...questionItem,id:'custom',isOther:true}]);
  w.request(6,'commandExecution',{command:'Get-Date'});
  const {question,control,approval}=await jobs.get(id,'phone');
  assert.equal(jobs.state(undefined,'phone').threads.find(x=>x.id===id).decision,'answer');
    assert.equal(jobs.state(new Map(),'phone').threads.find(x=>x.id===id).decision,undefined);
    assert.equal(jobs.state(undefined,'other').threads.find(x=>x.id===id).decision,undefined);
    assert.equal(control.canAnswer,true);assert(!control.canApprove&&!control.canSend);
  assert.equal(approval,undefined);
  assert.equal(question.items[1].free,true);
  assert.equal((await jobs.get(id,'other')).question,undefined);
  assert.equal((await jobs.get(id,'desktop')).question.id,question.id);
  assert(!JSON.stringify(jobs.state()).includes('要处理哪些'));
  assert.throws(()=>jobs.approve(id,question.id,true,'phone'),status(409));
  assert.throws(()=>jobs.answer(id,question.id,[],true,'phone'),status(400));
  assert.throws(()=>jobs.answer(id,question.id,[0,'x',0],undefined,'other'),status(403));
  assert.throws(()=>jobs.answer(id,'wrong',[0,'x',0],undefined,'phone'),status(409));
  for(const wrong of [[],[1],[2,'x',1],[0,'',1],[0,'x'.repeat(1601),0],['third','x',0],[0,42,1],[null,'x',0]]) {
    assert.throws(()=>jobs.answer(id,question.id,wrong,undefined,'phone'),status(400));
  }
  assert.deepEqual(w.replies,[]);
  jobs.answer(id,question.id,[1,'自定义答案','文本补充'],undefined,'phone');
  assert.deepEqual(w.replies,[{id:5,answers:{decision:{answers:['全部']},typed:{answers:['自定义答案']},custom:{answers:['文本补充']}}}]);
  assert.throws(()=>jobs.answer(id,question.id,undefined,true,'phone'),status(409));
  const next=await jobs.get(id,'phone');
  assert.equal(next.question,undefined);
  assert(next.control.canApprove&&!next.control.canAnswer);
  assert.throws(()=>jobs.answer(id,next.approval.id,[1],undefined,'phone'),status(409));
  assert(!JSON.stringify(next.messages).includes('自定义答案'));
  const data=fs.readFileSync(storage,'utf8');
  assert(!data.includes('自定义答案')&&!data.includes('要处理哪些'));
  jobs.approve(id,next.approval.id,false,'phone');
  assert.deepEqual(w.replies.at(-1),{id:6,decision:'decline'});
  ask(w,7);jobs.answer(id,(await jobs.get(id,'phone')).question.id,undefined,true,'desktop');
  assert.deepEqual(w.replies.at(-1),{id:7,answers:{}});
});

test('敏感、过长、错轮和不完整追问不下发，不替用户选择',async t=>{
  const {jobs,workers}=await fixture(t);
  const {id}=await jobs.send({text:'go'},'phone');await settle();
  const w=workers[0];
  ask(w,1,[{...questionItem,isSecret:true,question:'secret-field'}]);
  ask(w,2,[questionItem,questionItem]);
  ask(w,3,[{...questionItem,id:'__proto__'}]);
  ask(w,4,[{...questionItem,question:'x'.repeat(1601)}]);
  ask(w,5,undefined,{turnId:'foreign'});
  ask(w,6,undefined,{threadId:'foreign'});
  ask(w,7,[{...questionItem,options:[null]}]);
  assert.equal(w.replies.length,7);
  for (const result of w.replies) assert.deepEqual(result.answers,{});
  const data=await jobs.get(id,'phone');
  assert.equal(data.question,undefined);
  assert(!JSON.stringify(data).includes('secret-field'));
  assert.equal(data.status,'running');
});

test('追问超时、撤回、断开或失去授权后不能再答复',async t=>{
  const {jobs,workers}=await fixture(t);
  let ok=true;
  const {id}=await jobs.send({text:'go'},'phone',()=>ok);await settle();
  const w=workers[0],job=jobs.active.get(id);
  ask(w,1);
  const first=job.queue[0];
  first.expires=Date.now()-1;
  assert.throws(()=>jobs.answer(id,first.id,[0],undefined,'phone'),status(409));
  assert.deepEqual(w.replies,[{id:1,answers:{}}]);
  ask(w,2);
  w.event('serverRequest/resolved',{requestId:2});
  assert.equal(job.queue.length,0);
  assert.equal(w.replies.length,1);
  ask(w,3);
  const next=job.queue[0];
  ok=false;
  assert.throws(()=>jobs.answer(id,next.id,[0],undefined,'phone'),status(409));
  assert.equal(w.replies.length,1);
  jobs.revoke('phone');
  assert.deepEqual(w.replies.at(-1),{id:3,answers:{}});
  assert.throws(()=>jobs.answer(id,next.id,[1],undefined,'phone'),status(409));
  w.emit('offline');
  assert(!jobs.active.size);
  assert.throws(()=>jobs.answer(id,next.id,[1],undefined,'phone'),status(409));
});

test('ordinary desktop resume limits both RPCs to the selected folder and preserves the original thread', async t => {
  // A desktop thread can have more roots than the phone is allowed to use.
  // Emulate a server that inherits them unless the client replaces the list.
  let enabledAtConnect;
  const {jobs,thread,root,open,id,remote,workers}=await fixture(t,{onConnect(worker){
    enabledAtConnect=worker.workspaceApi;
    const rpc=worker.call.bind(worker);
    worker.call=async(method,p)=>{
      const result=await rpc(method,p);
      if(method==='thread/resume'){
        result.runtimeWorkspaceRoots=p.runtimeWorkspaceRoots??[worker.root,root];
        result.sandbox.writableRoots=result.runtimeWorkspaceRoots.filter(r=>r!==worker.root);
      }
      return result;
    };
  }});
  thread.cwd=path.join(root,'章节');
  await open();
  const request={id,revision:(await jobs.get(id)).revision,text:'在原会话继续',requestId:randomUUID()};
  const reply=await jobs.send(request,'phone');
  assert.equal(enabledAtConnect,true);
  assert.equal(reply.id,id);
  assert.equal(reply.status,'accepted');
  assert.equal(jobs.receipt(request.requestId,'phone').id,id);
  assert.equal((await jobs.send(request,'phone')).replayed,true);
  assert.equal(workers.length,1);
  const {calls}=workers[0];
  assert.deepEqual(calls.map(c=>c.method),['thread/resume','turn/start']);
  assert.equal(calls[0].params.sandbox,'workspace-write');
  for(const {params} of calls){
    assert.equal(params.threadId,remote);
    assert.equal(params.cwd,thread.cwd);
    assert.deepEqual(params.runtimeWorkspaceRoots,[thread.cwd]);
    assert.equal(params.approvalPolicy,'untrusted');
    assert.equal(params.approvalsReviewer,'user');
  }
  workers[0].complete();
});

test('unexpected resume metadata blocks the turn before any receipt, queue or fork', async t => {
  let override;
  const {jobs,open,id,remote,root,workers}=await fixture(t,{onConnect(w){w.override=override}});
  await open();
  const other=path.dirname(root);
  const policy={type:'workspaceWrite',networkAccess:false,writableRoots:[]};
  const wrongScope=[
    {runtimeWorkspaceRoots:[root,other]}, {runtimeWorkspaceRoots:[other]},
    {runtimeWorkspaceRoots:[]}, {runtimeWorkspaceRoots:null}, {runtimeWorkspaceRoots:[null]},
    {sandbox:{...policy,writableRoots:[other]}}, {sandbox:{...policy,writableRoots:['.']}},
    {sandbox:{...policy,writableRoots:null}}, {sandbox:{...policy,type:'dangerFullAccess'}},
    {sandbox:{...policy,networkAccess:true}}, {sandbox:{...policy,networkAccess:undefined}},
    {approvalPolicy:'never'}, {approvalsReviewer:'auto_review'},
    {cwd:other}, {thread:{id:remote,cwd:other}}, {thread:{id:remote}}
  ];
  for(const patch of [...wrongScope,{thread:{id:randomUUID(),cwd:root}},
      {thread:{id:remote,cwd:root,status:{type:'active'}}}]){
    override=patch;
    const requestId=randomUUID(),text='这条尚未发送';
    const revision=(await jobs.get(id,'phone')).revision;
    const before=workers.length;
    await assert.rejects(jobs.send({id,text,revision,requestId},'phone'),err=>{
      assert.equal(err.httpStatus,423);
      assert.equal(err.writerBusy,undefined);
      assert.equal(err.busyRevision,undefined);
      assert(!err.message.includes(other));
      if(wrongScope.includes(patch))assert.match(err.message,/安全策略/);
      return true;
    });
    assert.equal(workers.length,before+1);
    assert.deepEqual(workers.at(-1).calls.map(c=>c.method),['thread/resume']);
    assert.throws(()=>jobs.receipt(requestId,'phone'),status(404));
    assert(!jobs.active.has(id));
    assert(!(await jobs.get(id,'phone')).messages.some(m=>m.text===text));
  }
});

test('occupied desktop writer rejects before receipt acceptance and can resume on release',async t=>{
  let locked=true,release;
  const blocked=new Promise(resolve=>{release=resolve});
  const {jobs,id,open,workers,remote,storage}=await fixture(t,{onConnect(worker){
    const call=worker.call.bind(worker);
    worker.call=async(method,p)=>{
      if(locked&&method==='thread/resume'){
        await blocked;
        throw Error('thread private-id already has an active writer');
      }
      return call(method,p);
    };
  }});
  await open();
  const before=await jobs.get(id,'phone');
  let busyRevision;
  const requestId=randomUUID();
  const refusal=assert.rejects(jobs.send({id,text:'test',requestId},'phone'),
    e=>{
      assert.equal(e.writerBusy,true);
      assert(e.busyRevision);
      busyRevision=e.busyRevision;
      return e.httpStatus===423&&e.message.includes('占用')&&!e.message.includes('private-id');
    });
  await settle();
  assert(jobs.active.has(id));
  assert.deepEqual((await jobs.get(id,'other')).messages,before.messages);
  release();
  await refusal;
  assert(!workers[0].calls.some(c=>c.method==='turn/start'));
  assert.throws(()=>jobs.receipt(requestId,'phone'),status(404));
  assert(!jobs.active.has(id));
  assert.equal(jobs.state().threads[0].status,'idle');
  assert.equal(JSON.parse(fs.readFileSync(storage,'utf8'))[0].status,'idle');
  assert.deepEqual(jobs.find(id).messages,before.messages);
  const view=await jobs.get(id,'phone');
  assert(view.control.writerBusy);
  assert.equal(view.control.canSend,true);
  assert.equal(view.status,'idle');
  assert.equal(view.revision,busyRevision);
  assert.notEqual(view.revision,before.revision);
  assert.equal(view.progress,before.progress);
  assert.equal(view.updatedAt,before.updatedAt);
  assert.deepEqual(view.messages,before.messages);
  assert.deepEqual(view.timeline,before.timeline);
  locked=false;
  const ok=await jobs.send({id,text:'test',revision:view.revision,requestId:randomUUID()},'phone');
  assert.equal(ok.id,id);assert.equal(ok.status,'accepted');
  assert.equal(workers[1].calls.find(c=>c.method==='turn/start').params.threadId,remote);
  assert(!jobs.find(id).writerBusy);
});

test('desktop writer refusal stops applying after the head, generation or writer changes',async t=>{
  for(const change of ['turn','edit','generation','closed']){
    const {jobs,id,head,from,bridge}=await desktopFixture(t);
    const view=await jobs.get(id,from);
    assert(view.control.writerBusy);
    jobs.find(id).checked=0;
    if(change==='turn')head.id=randomUUID();
    if(change==='edit')head.items[0].text='桌面修改后的回答';
    if(change==='generation')jobs.invalidate();
    if(change==='closed')bridge.emit('event',{method:'thread/closed',params:{threadId:jobs.find(id).remote}});
    const next=await jobs.get(id,from);
    assert(!next.control.writerBusy,change);
    assert.notEqual(next.revision,view.revision,change);
    assert.equal(next.status,'idle');
  }
});

test('only a desktop request with a receipt ID returns direct delivery metadata',async t=>{
  const {jobs,id,open}=await fixture(t,{onConnect(worker){
    worker.call=async method=>{
      assert.equal(method,'thread/resume');
      throw Object.assign(Error('thread private-id already has an active writer'),{rpcCode:-32600});
    };
  }});
  await open();
  const ordinaryRefusal=e=>e.httpStatus===423&&!e.writerBusy&&!e.busyRevision&&/没有发送/.test(e.message);
  await assert.rejects(jobs.send({id,text:'legacy'},'phone'),ordinaryRefusal);
  const view=await jobs.get(id,'phone');
  assert(view.control.writerBusy);
  assert.equal(view.status,'idle');
  const thread=jobs.find(id);
  thread.source='phone';
  thread.id=randomUUID();
  const requestId=randomUUID();
  await assert.rejects(jobs.send({id:thread.id,text:'phone',requestId},'phone'),ordinaryRefusal);
  assert.throws(()=>jobs.receipt(requestId,'phone'),status(404));
  assert.equal((await jobs.get(thread.id,'phone')).status,'idle');
});

test('ambiguous resume failures stay visible and cannot authorize a direct retry',async t=>{
  let failure;
  const {jobs,id,open}=await fixture(t,{onConnect(worker){
    worker.call=async method=>{
      assert.equal(method,'thread/resume');
      throw failure;
    };
  }});
  await open();
  let last;
  for(failure of [Error('超时'),Error('thread is unavailable, possibly already has an active writer'),
    Object.assign(Error('thread private-id already has an active writer'),{rpcCode:-32601})]){
    await assert.rejects(jobs.send({id,text:'问题',requestId:randomUUID()},'phone'),
      e=>e.httpStatus===423&&!e.writerBusy&&!e.busyRevision);
    last=await jobs.get(id,'phone');
    assert.equal(last.status,'error');
    assert(!last.control.writerBusy);
    assert.equal(last.messages.at(-1).role,'error');
  }
  failure=Object.assign(Error('thread private-id already has an active writer'),{rpcCode:-32600});
  await assert.rejects(jobs.send({id,text:'问题',requestId:randomUUID()},'phone'),
    e=>e.httpStatus===423&&e.writerBusy===true&&!!e.busyRevision);
  const after=await jobs.get(id,'phone');
  assert(after.control.writerBusy);
  assert.equal(after.status,'error');
  assert.deepEqual(after.messages,last.messages);
  assert.deepEqual(after.timeline,last.timeline);
});

test('a failed turn/start is a real failure, even if its text mentions an active writer',async t=>{
  const {jobs,id,open,workers}=await fixture(t,{onConnect(worker){
    const call=worker.call.bind(worker);
    worker.call=async(method,params)=>{
      if(method==='turn/start'){
        worker.calls.push({method,params});
        throw Object.assign(Error('thread private-id already has an active writer'),{rpcCode:-32600});
      }
      return call(method,params);
    };
  }});
  await open();
  const result=await jobs.send({id,text:'已经提交',requestId:randomUUID()},'phone');
  assert.equal(result.status,'accepted');
  await settle();
  assert.deepEqual(workers[0].calls.map(c=>c.method),['thread/resume','turn/start']);
  const view=await jobs.get(id,'phone');
  assert.equal(view.status,'error');
  assert(!view.control.writerBusy);
  assert.equal(view.messages.at(-1).role,'error');
});

test('timeline is bounded, attributed, and survives completion without exposing commands',async t=>{
  const {jobs,workers,storage}=await fixture(t);
  const {id}=await jobs.send({text:'test'},'phone');await settle();
  const w=workers[0];
  for(let i=0;i<90;i++)w.event('item/started',{item:{id:String(i),type:'commandExecution',command:'PRIVATE-ARG'}});
  w.complete();await settle();
  const a=(await jobs.get(id,'phone')).timeline;
  assert(a.trimmed);assert.equal(a.events.length,80);assert.equal(a.events.at(-1).label,'本轮完成');
  assert(!JSON.stringify(a).includes('PRIVATE-ARG'));
  assert(!(await jobs.get(id,'other')).timeline);
  assert((await jobs.get(id,'desktop')).timeline);
  assert(!fs.readFileSync(storage,'utf8').includes('本轮完成'));
});

test('parallel plans require new, non-nested and available workspace roots; each receipt replays independently',async t=>{
  const {jobs,root,spaces,workers}=await fixture(t);
  const child=spaces.add(path.join(root,'章节'));
  const other=path.join(path.dirname(root),'second');fs.mkdirSync(other);
  const peer=spaces.add(other);
  const body={text:'test',rootId:'default',requestId:randomUUID(),parallelRoot:peer.id};
  await assert.rejects(jobs.send({...body,parallelRoot:'default'},'phone'),status(409));
  await assert.rejects(jobs.send({...body,parallelRoot:child.id},'phone'),status(409));
  await assert.rejects(jobs.send({...body,id:'not-new'},'phone'),status(400));
  await assert.rejects(jobs.send({...body,dir:'章节'},'phone'),status(400));
  await assert.rejects(jobs.send({...body,requestId:undefined},'phone'),status(400));
  assert.equal(workers.length,0);
  const a=await jobs.send(body,'phone');
  const b=await jobs.send({...body,rootId:peer.id,parallelRoot:'default',requestId:randomUUID()},'phone');
  assert.notEqual(a.id,b.id);
  await assert.rejects(jobs.send({...body,requestId:randomUUID()},'phone'),status(409));
  await assert.rejects(jobs.send({...body,rootId:child.id,requestId:randomUUID()},'phone'),status(409));
  assert.equal((await jobs.send(body,'phone')).id,a.id);
  assert.equal(workers.length,2);
});

// Queue requests originate from an explicitly authorized HTTP route. All
// app-server calls in this fixture are local fakes, including the desktop.
async function desktopFixture(t,occupied=true){
  const rpc=[],control={pending:[],writes:0};
  const f=await fixture(t,{onConnect(worker){
    worker.call=async(method,params)=>{
      rpc.push({method,params});
      if(method==='thread/resume')throw Object.assign(Error('already has an active writer'),{rpcCode:-32600});
      assert.equal(worker.queueApi,true);
      if(method==='thread/queue/list'){
        await control.onList?.();
        return {data:control.pending};
      }
      if(method==='thread/queue/add'){
        ++control.writes;control.sent=params;
        if(control.onAdd)return control.onAdd(params);
        return {queuedSubmission:{id:randomUUID(),clientUserMessageId:params.clientUserMessageId}};
      }
      throw Error('Unexpected desktop action');
    };
  }});
  await f.open();
  const from='origin-phone';
  if(occupied)await assert.rejects(f.jobs.send({id:f.id,text:'草稿',model:'demo',requestId:randomUUID()},from),status(423));
  const view=await f.jobs.get(f.id,from);
  const v={id:f.id,requestId:randomUUID(),text:'保留这条追问',revision:view.revision};
  const send=(body=v,owner=from,allowed=()=>true,queue)=>f.jobs.relay.send(body,owner,allowed,queue);
  const seen=async(clientId=control.sent.clientUserMessageId)=>{
    f.head.id=randomUUID();
    f.head.items=[{type:'userMessage',content:[{type:'text',text:v.text}],clientId}];
    f.jobs.find(f.id).checked=0;
    return f.jobs.get(f.id,from);
  };
  return {...f,rpc,control,v,send,seen,from};
}
test('desktop relay issues one queue write, verifies the matching message and continues in the same conversation',async t=>{
  const {jobs,id,rpc,control,v,send,seen,remote,storage,from}=await desktopFixture(t);
  const [a,b]=await Promise.all([send(),send()]);
  assert.equal(a.id,id);assert.equal(a.delivery,'queued');assert.equal(b.replayed,true);
  assert.deepEqual(rpc.map(x=>x.method),['thread/resume','thread/queue/list','thread/queue/add']);
  assert.equal(control.sent.threadId,remote);
  assert.deepEqual(Object.keys(control.sent).sort(),['clientUserMessageId','input','threadId']);
  assert.deepEqual(control.sent.input,[{type:'text',text:v.text,text_elements:[]}]);
  const pending=await jobs.get(id,from);
  assert(!pending.control.canSend);assert.equal(pending.control.desktopDelivery,'queued');
  assert(!pending.messages.some(m=>m.role==='error'));
  assert.equal((await jobs.get(id,'other')).control.desktopDelivery,undefined);
  assert.equal(jobs.relay.receipt(v.requestId,from,()=>true).delivery,'queued');
  assert.throws(()=>jobs.relay.receipt(v.requestId,'other',()=>true),status(404));
  await assert.rejects(send({...v,requestId:randomUUID()}),status(409));
  await assert.rejects(jobs.send({id,text:v.text,requestId:randomUUID()},from),status(409));
  const unrelated=await seen(randomUUID());
  assert.equal(unrelated.control.desktopDelivery,'queued');
  const received=await seen();
  assert.equal(received.control.desktopDelivery,'received');
  assert(received.control.canSend);
  assert.equal((await send()).delivery,'received');
  const next={...v,requestId:randomUUID(),revision:received.revision,text:'新的追问'};
  await assert.rejects(send(next,'other',()=>false),status(403));
  await send(next);
  assert.equal(control.writes,2);assert.equal(control.sent.threadId,remote);
  const log=fs.readFileSync(path.join(path.dirname(storage),'desktop-receipts.json'),'utf8');
  assert(!log.includes(v.text)&&!log.includes(next.text)&&!log.includes(v.requestId));
});
test('desktop relay sends image snapshots once and needs matching images in saved history',async t=>{
  const {spaces,jobs,root,v,send,control,head,id,from,storage}=await desktopFixture(t);
  const t0=jobs.find(id),name='章节/中文标注图片.png';
  const png=fs.readFileSync(new URL('../public/icon-180.png',import.meta.url));
  fs.writeFileSync(path.join(root,name),png);
  const {attachments}=await relayImages(spaces,t0,[name],()=>{});
  const body={...v,attachments};
  control.onAdd=params=>({queuedSubmission:{id:'queued',clientUserMessageId:params.clientUserMessageId,input:params.input}});
  assert.equal((await send(body)).delivery,'queued');
  assert.equal((await send(body)).replayed,true);
  assert.equal(control.writes,1);
  const {input,clientUserMessageId}=control.sent;
  assert.equal(input.length,2);
  assert.deepEqual(input[1],{type:'image',url:'data:image/png;base64,'+png.toString('base64')});
  const seen=async content=>{
    head.id=randomUUID();
    head.items=[{type:'userMessage',clientId:clientUserMessageId,content}];
    jobs.find(id).checked=0;
    return (await jobs.get(id,from)).control.desktopDelivery;
  };
  assert.notEqual(await seen(input.slice(0,1)),'received');
  assert.notEqual(await seen([input[0],{type:'image',url:'data:image/png;base64,AAAA'}]),'received');
  assert.equal(await seen(input),'received');
  await assert.rejects(send(v),status(409));
  const log=fs.readFileSync(path.join(path.dirname(storage),'desktop-receipts.json'),'utf8');
  assert(!log.includes('data:image')&&!log.includes(name)&&!log.includes(v.text));
});

test('changing an image after preflight or losing authorization never submits a text fallback',async t=>{
  for(const change of ['replace','revoke','echo','unsupported']){
    const {spaces,jobs,root,v,send,control,id,from}=await desktopFixture(t);
    const target=path.join(root,'标注.png');
    fs.copyFileSync(new URL('../public/icon-180.png',import.meta.url),target);
    const {attachments}=await relayImages(spaces,jobs.find(id),['标注.png'],()=>{});
    let allowed=true;
    control.onList=()=>{
      if(change==='replace'){
        fs.renameSync(target,target+'.old');
        fs.copyFileSync(target+'.old',target);
      }
      if(change==='revoke')allowed=false;
    };
    if(change==='unsupported')control.onAdd=()=>{
      throw Object.assign(Error('Invalid request: unknown variant `image`'),{rpcCode:-32600});
    };
    // Unless explicitly rejected, the mock queue acknowledges only the
    // message ID and omits its input. Such a response remains uncertain.
    await assert.rejects(send({...v,attachments},from,()=>allowed),status({replace:409,revoke:403,echo:503,unsupported:501}[change]));
    assert.equal(control.writes,['echo','unsupported'].includes(change)?1:0);
    if(change==='unsupported')assert.equal(jobs.relay.blocked(jobs.find(id)),false);
    if(change==='echo')assert.equal(jobs.relay.receipt(v.requestId,from,()=>true).status,'unknown');
  }
});

test('desktop relay refuses unverified attachments, changed settings, stale revision, missing scope and busy queues',async t=>{
  const {send,v,control}=await desktopFixture(t);
  for(const more of [{model:'demo'},{attachments:['a']},{text:' '},{requestId:'x'},{text:'A'.repeat(16001)}])
    await assert.rejects(send({...v,...more}),status(400));
  await assert.rejects(send({...v,revision:'stale'}),status(409));
  await assert.rejects(send(v,'phone',()=>false),status(403));
  await assert.rejects(send(v,'phone',()=>true,{pendingFor:()=>true}),status(409));
  control.pending=[{}];await assert.rejects(send(),status(409));
  assert.equal(control.writes,0);
});
test('desktop relay revalidates the device, model host, latest turn and desktop grant before writing',async t=>{
  for(const change of ['device','account','head','root','revoke','unsupported']){
    const {jobs,v,send,from,spaces,head,bridge,control}=await desktopFixture(t);
    let allowed=true;
    control.onList=()=>{
      if(change==='device')allowed=false;
      if(change==='account')bridge.accountKey='b'.repeat(64);
      if(change==='head')head.id=randomUUID();
      if(change==='root')spaces.share('default',false);
      if(change==='revoke')jobs.revoke(from);
      if(change==='unsupported')throw Object.assign(Error('method not supported'),{rpcCode:-32601});
    };
    await assert.rejects(send(v,from,()=>allowed),e=>[403,404,409,501].includes(e.httpStatus));
    assert.equal(control.writes,0);assert.equal(jobs.relay.active.size,0);
  }
});
test('lost desktop RPC receipt cannot trigger a second write and is recovered only on exact history evidence',async t=>{
  for(const problem of ['lost','wrongId']){
    const {jobs,v,send,seen,from,control}=await desktopFixture(t);
    control.onAdd=()=>{
      if(problem==='lost')throw Error('stdio lost');
      return {queuedSubmission:{id:'a',clientUserMessageId:randomUUID()}};
    };
    await assert.rejects(send(),status(503));
    await assert.rejects(send(),status(409));
    await assert.rejects(send({...v,requestId:randomUUID()}),status(409));
    const read=()=>jobs.relay.receipt(v.requestId,from,()=>true);
    assert.equal(read().status,'unknown');await seen(randomUUID());assert.equal(read().status,'unknown');
    await seen();assert.equal(read().delivery,'received');
    assert.equal(control.writes,1);
  }
});

test('first authorized desktop relay is available without any failed resume or extra turn',async t=>{
  const {jobs,id,rpc,control,send,seen,remote,from}=await desktopFixture(t,false);
  assert(!(await jobs.get(id,from)).control.writerBusy);
  const response=await send();
  assert.equal(response.delivery,'queued');
  assert.deepEqual(rpc.map(r=>r.method),['thread/queue/list','thread/queue/add']);
  assert.equal(control.sent.threadId,remote);
  assert.equal((await seen()).control.desktopDelivery,'received');
});
test('unsupported direct delivery cannot manufacture an occupied desktop writer',async t=>{
  const {jobs,id,send,control,from}=await desktopFixture(t,false);
  control.onAdd=()=>{throw Object.assign(Error('unsupported'),{rpcCode:-32601})};
  await assert.rejects(send(),e=>e.httpStatus===501&&/不支持/.test(e.message));
  const fresh=await jobs.get(id,from);
  assert(!fresh.control.writerBusy);
  assert.equal(fresh.control.canSend,true);
});
test('an old index error clears only after a newer completed desktop turn is read',async t=>{
  const {jobs,open,id,head}=await fixture(t);
  await open();
  const thread=jobs.find(id);
  thread.status='error';thread.updatedAt=13000;thread.checked=0;
  const previous=await jobs.get(id);
  assert.equal(previous.status,'error');
  assert.match(previous.progress,/上次尝试/);
  head.id=randomUUID();head.completedAt=15;head.status='failed';thread.checked=0;
  assert.equal((await jobs.get(id)).status,'error');
  head.id=randomUUID();head.completedAt=22;head.status='completed';thread.checked=0;
  const fresh=await jobs.get(id);
  assert.equal(fresh.status,'idle');assert.equal(fresh.control.mode,'ready');
});

test('queue support checks only an eligible project and never resumes, enqueues or exposes the queue',async t=>{
  const {jobs,workers,id,rpc,control,from}=await desktopFixture(t,false);
  const check=(allowed=()=>true,thread)=>jobs.relay.capability(from,allowed,thread);
  assert.equal(check(()=>false),'select');
  assert.equal(workers.length,0);
  control.pending=[{text:'private queue'}];
  assert.equal(check(),'checking');
  assert.equal(check(),'checking');
  await settle();
  assert.equal(check(()=>true,jobs.find(id)),'supported');
  assert.deepEqual(rpc.map(r=>r.method),['thread/queue/list']);
  assert.equal(workers[0].ready,false);
  assert.equal(control.writes,0);
  assert.equal(jobs.relay.active.size,0);
  jobs.catalog.invalidate();
  await jobs.catalog.refresh();
  control.onList=()=>{throw Object.assign(Error('unavailable'),{rpcCode:-32601})};
  assert.equal(check(),'checking');
  await settle();
  assert.equal(check(),'unsupported');
  assert.equal(control.writes,0);
  jobs.relay.close(from);
  control.onList=()=>{throw Error('temporary')};
  assert.equal(check(),'checking');
  await settle();
  assert.equal(check(),'unknown');
});

async function restartRelay(t,f){
  f.jobs.close();
  const j=new Jobs(f.spaces,f.storage,f.bridge,f.create);
  t.after(()=>j.close());
  await j.catalog.refresh();
  return j;
}
test('after restart only the same image bytes in the same order prove receipt and answer progress',async t=>{
  const f=await desktopFixture(t,false);
  const {spaces,jobs,root,id,v,from,control,head,storage}=f;
  const paths=['标注.png','截图.png'];
  fs.copyFileSync(new URL('../public/icon-180.png',import.meta.url),path.join(root,paths[0]));
  fs.copyFileSync(new URL('../public/icon-192.png',import.meta.url),path.join(root,paths[1]));
  const {attachments}=await relayImages(spaces,jobs.find(id),paths,()=>{});
  control.onAdd=()=>{throw Error('lost response after queue write')};
  await assert.rejects(f.send({...v,attachments}),status(503));
  const {input,clientUserMessageId:clientId}=control.sent;
  assert.notEqual(input[1].url,input[2].url);
  const saved=fs.readFileSync(path.join(path.dirname(storage),'desktop-receipts.json'),'utf8');
  for(const value of [clientId,input[1].url,input[2].url,...paths,...attachments.map(a=>a.version)])assert(!saved.includes(value));
  const service=await restartRelay(t,f);
  const receipt=()=>service.relay.receipt(v.requestId,from,()=>true);
  const read=async content=>{
    head.id=randomUUID();
    head.items=[{type:'userMessage',clientId,content},{type:'agentMessage',text:'回复'}];
    service.find(id).checked=0;
    return (await service.get(id,from)).control;
  };
  for(const incomplete of [input.slice(0,1),input.slice(0,2),[input[0],input[2],input[1]]]){
    const state=await read(incomplete);
    assert.equal(state.desktopStage,'unknown');
    assert(!state.canSend);
    assert.equal(receipt().status,'unknown');
  }
  assert.equal((await read(input)).desktopStage,'answering');
  assert.equal(receipt().delivery,'received');
  const next=await restartRelay(t,{...f,jobs:service});
  assert.equal((await next.get(id,from)).control.desktopStage,'answering');
  assert.equal(control.writes,1);
});

test('a relay reservation interrupted before acceptance or after enqueue is rechecked on restart only by exact ID',async t=>{
  for(const failure of ['before','after','success']){
    const f=await desktopFixture(t,false);
    const {jobs,from,id,v,control,send,storage,head}=f;
    let client,actual=0;
    control.onAdd=({clientUserMessageId})=>{
      client=clientUserMessageId;
      const raw=fs.readFileSync(path.join(path.dirname(storage),'desktop-receipts.json'),'utf8');
      assert(JSON.parse(raw)[0].relay.client);
      for(const privateValue of [v.text,v.requestId,client,from,f.bridge.accountKey,f.root])assert(!raw.includes(privateValue));
      if(failure==='before')throw Error('interrupted before enqueue');
      actual++;
      if(failure==='after')throw Error('lost response');
      return {queuedSubmission:{id:randomUUID(),clientUserMessageId}};
    };
    if(failure==='success')assert.equal((await send()).delivery,'queued');
    else await assert.rejects(send(),status(503));
    const service=await restartRelay(t,f);
    const receipt=()=>service.relay.receipt(v.requestId,from,()=>true);
    const read=async owner=>{
      service.find(id).checked=0;
      return (await service.get(id,owner)).control;
    };
    let c=await read(from);
    assert.equal(c.desktopStage,'unknown');
    assert(!c.canSend&&c.desktopCheckedAt>0);
    assert.equal((await read('other')).desktopStage,undefined);
    assert.equal((await read('desktop')).desktopStage,'unknown');
    assert.throws(()=>service.relay.receipt(v.requestId,'other',()=>true),status(404));
    assert.equal(service.relay.receipt(v.requestId,from,()=>false).status,'unknown');
    await assert.rejects(service.relay.send({...v,requestId:randomUUID()},from,()=>true),status(409));
    const user=clientId=>({type:'userMessage',content:[{type:'text',text:v.text}],clientId});
    const answer={type:'agentMessage',text:'回答'};
    head.id=randomUUID();
    head.items=[user(randomUUID()),answer];
    assert.equal((await read(from)).desktopStage,'unknown');
    if(failure!=='before'){
      head.items.push(user(client));
      c=await read(from);
      assert.equal(c.desktopStage,'received');
      assert.equal(receipt().delivery,'received');
      assert.equal(c.desktopDelivery,'received');
      assert(c.canSend);
      head.items.push({type:'agentMessage',text:' '});
      assert.equal((await read(from)).desktopStage,'received');
      head.items.push(answer);
      c=await read(from);
      assert.equal(c.desktopStage,'answering');assert.equal(c.desktopDelivery,'received');
      assert.equal(receipt().desktopStage,'answering');
      assert.equal((await read('other')).desktopStage,undefined);
      assert.equal((await read('desktop')).desktopStage,'answering');
      const next=await restartRelay(t,{...f,jobs:service});
      assert.equal((await next.get(id,from)).control.desktopStage,'answering');
      head.id=randomUUID();head.items=[user(randomUUID()),answer];
      next.find(id).checked=0;
      assert.equal((await next.get(id,from)).control.desktopStage,undefined);
    }else{
      assert.equal(receipt().status,'unknown');
    }
    assert.equal(actual,failure==='before'?0:1);
    assert.equal(control.writes,1);
  }
});
test('two identical relay messages keep separate receipts after restart and never cross thread scope',async t=>{
  const f=await desktopFixture(t,false);
  const {id,v,send,control,seen,from,head}=f;
  await send();
  const first=control.sent.clientUserMessageId;
  const page=await seen();
  const second={...v,requestId:randomUUID(),revision:page.revision};
  await send(second);
  const last=control.sent.clientUserMessageId;
  assert.notEqual(first,last);
  const j=await restartRelay(t,f);
  const read=req=>j.relay.receipt(req.requestId,from,()=>true);
  assert.equal((await j.get(id,from)).control.desktopStage,'unknown');
  assert.equal(read(v).delivery,'received');
  assert.equal(read(second).delivery,'unknown');
  head.items.push({type:'userMessage',clientId:last,content:[{type:'text',text:v.text}]});
  const thread=j.find(id);
  thread.checked=0;
  assert.equal((await j.get(id,from)).control.desktopStage,'received');
  assert.equal(read(second).delivery,'received');
  assert.equal(j.relay.delivery({...thread,rootId:'different'},from),undefined);
  assert.equal(j.relay.delivery({...thread,workspace:'different'},from),undefined);
  assert.equal(j.relay.delivery({...thread,accountKey:randomUUID()},from),undefined);
  assert.equal(control.writes,2);
});
