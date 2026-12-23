import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {setImmediate as settle} from 'node:timers/promises';
import {Worker} from 'node:worker_threads';
import {DesktopApprovals,permissionInput} from '../desktop-approval.mjs';
import {listenApproval} from '../approval-hook.mjs';

// All tool inputs are inert labels. No command interpreter, Codex process,
// account, registered hook or user installation is involved.
const workspace=path.resolve('模拟审批项目');
const example=()=>({
  hook_event_name:'PermissionRequest',session_id:randomUUID(),turn_id:randomUUID(),cwd:workspace,
  tool_name:'Bash',tool_input:{command:'[模拟操作 · 仅展示]',description:'核对这一步',sandbox_permissions:'require_escalated'}
});
const stale=e=>e.httpStatus===409;
function fixture(t,ttl) {
  const request=example(),accountKey=randomUUID(),abort=new AbortController();
  const thread={id:'desk-'+request.session_id,remote:request.session_id,source:'desktop',workspace,accountKey,
    rootId:'demo',desktopBusy:true,lastId:request.turn_id,checked:1};
  const device={id:randomUUID()},data={id:thread.id,status:'idle',control:{mode:'desktop',canApprove:false}};
  const calls=[],sent=[],access={enabled:true};
  const valid=row=>access.enabled && row===thread;
  const jobs={threads:[thread],active:new Map(),bridge:{ready:true,accountKey},visible:row=>row===thread,
    catalog:{generation:1,async page(...args){
      calls.push(args);return {lastId:thread.lastId,desktopBusy:thread.desktopBusy};
    }}};
  const broker=new DesktopApprovals(jobs,ttl);
  const watch=(d=device)=>broker.watch(thread,d,valid);
  const decorate=(d=device)=>broker.decorate(data,thread,d);
  const receive=(deliver=async allow=>{sent.push(allow);return true})=>broker.receive(request,abort.signal,deliver);
  const decide=(id,allow=true,d=device)=>broker.decide(thread,d,id,allow,valid);
  t.after(()=>abort.abort());
  return {request,thread,device,jobs,broker,data,calls,sent,access,abort,watch,decorate,receive,decide};
}
async function pending(t,ttl,deliver) {
  const f=fixture(t,ttl);
  f.watch(); f.wait=f.receive(deliver);
  await settle();
  const card=f.decorate();
  assert.equal(card.approval?.desktop,true);
  assert.equal(card.control.canApprove,true);
  assert(!card.control.canStop && !card.control.canSend);
  assert.equal(card.approval.detail,f.request.tool_input.command);
  assert.equal(card.approval.description,f.request.tool_input.description);
  assert.equal(card.turnReport.phase,'approval');
  f.id=card.approval.id;
  return f;
}

test('仅受支持的完整 PermissionRequest 可以展示，拒绝控制字符、凭据和不明参数',()=>{
  const v=example(),input=permissionInput(v);
  assert.equal(input.command,v.tool_input.command);
  assert.equal(input.escalated,true);
  assert.equal(permissionInput({...v,tool_name:'apply_patch'}).file,true);
  for(const value of ['',' ',null,'x'.repeat(16001),'\uD800','x\x00y','x\x1by','x\u202ey',
    'x\u2066y','x\u200by','x\ufffdy','x\u2060y','x\ufeffy','x\x85y',
    'password=sample','Authorization: demo','Bearer placeholder']) {
    assert.equal(permissionInput({...v,tool_input:{command:value}}),undefined);
  }
  for(const input of [
    {session_id:'invalid'},{turn_id:'invalid'},{agent_id:'child'},{agent_type:'other'},
    {hook_event_name:'PreToolUse'},{tool_name:'unknown'},{cwd:'hidden\u202e'},
    {tool_input:{...v.tool_input,extra:'unreviewed'}},
    {tool_input:{...v.tool_input,description:'\u2069'}},
    {tool_input:{...v.tool_input,sandbox_permissions:'unknown'}}
  ]) assert.equal(permissionInput({...v,...input}),undefined);
});

test('未授权、已离开、非桌面会话、目录不匹配或已有随行任务时交回电脑',async t=>{
  for(const kind of ['unseen','revoked','phone','cwd','relative','missingAccount','other','active','offline','expired']){
    const f=fixture(t);
    if(kind!=='unseen')f.watch();
    if(kind==='revoked')f.access.enabled=false;
    if(kind==='phone')f.thread.source='phone';
    if(kind==='cwd')f.request.cwd=path.resolve('另一项目');
    if(kind==='relative')f.request.cwd=path.relative(process.cwd(),workspace);
    if(kind==='missingAccount'){delete f.jobs.bridge.accountKey;delete f.thread.accountKey}
    if(kind==='other')f.request.session_id=randomUUID();
    if(kind==='active')f.jobs.active.set(f.thread.id,{});
    if(kind==='offline')f.jobs.bridge.ready=false;
    if(kind==='expired')for(const entry of f.broker.clients.values())entry.until=0;
    await f.receive();
    assert.equal(f.decorate(),f.data,kind);
    assert.equal(f.calls.length,0,kind);
    assert.equal(f.broker.pending.size,0,kind);
    assert.deepEqual(f.sent,[],kind);
  }
});

test('旧授权失效、账号切换、断线或超过时限时立即禁止审批，且不代替桌面回答',async t=>{
  t.mock.timers.enable({apis:['Date','setInterval'],now:Date.now()});
  for(const kind of ['revoke','account','generation','hidden','expiry','abort']){
    const f=await pending(t,1000);
    if(kind==='revoke')f.access.enabled=false;
    if(kind==='account')f.jobs.bridge.accountKey=randomUUID();
    if(kind==='generation')f.jobs.catalog.generation++;
    if(kind==='hidden')f.jobs.visible=()=>false;
    if(kind==='expiry')t.mock.timers.tick(1000);
    if(kind==='abort')f.abort.abort();
    assert.equal(f.decorate(),f.data,kind);
    await assert.rejects(f.decide(f.id),stale);
    t.mock.timers.tick(500);
    await f.wait;
    assert.equal(f.broker.pending.size,0,kind);
    assert.deepEqual(f.sent,[],kind);
  }
});

test('旧设备、晚到的设备、错误审批号和重复提交通知不能决定正在等待的操作',async t=>{
  const f=await pending(t);
  const other={id:randomUUID()};
  f.watch(other);
  for(const wrong of [other,{...f.device}]) {
    assert.equal(f.decorate(wrong),f.data);
    await assert.rejects(f.decide(f.id,true,wrong),stale);
  }
  await assert.rejects(f.decide(randomUUID()),stale);
  await assert.rejects(f.decide(f.id,'true'),stale);
  await f.receive();
  assert.equal(f.decorate().approval.id,f.id);
  assert.equal(f.broker.pending.size,1);
  assert.deepEqual(f.sent,[]);
  await f.decide(f.id,false);await f.wait;
  assert.deepEqual(f.sent,[false]);
  await assert.rejects(f.decide(f.id),stale);
  assert.equal(f.broker.pending.size,0);
});

test('提交前再次核对回合，异步核对期间换账号、换回合或撤销均不投递',async t=>{
  for(const kind of ['turn','idle','account','revoked']){
    const f=await pending(t);
    const hold=Promise.withResolvers();
    f.jobs.catalog.page=()=>hold.promise;
    const decision=f.decide(f.id);
    if(kind==='turn')f.thread.lastId=randomUUID();
    if(kind==='idle')f.thread.desktopBusy=false;
    if(kind==='account')f.jobs.bridge.accountKey=randomUUID();
    if(kind==='revoked')f.access.enabled=false;
    hold.resolve({lastId:f.thread.lastId,desktopBusy:f.thread.desktopBusy});
    await assert.rejects(decision,stale);
    assert.equal(f.decorate(),f.data);
    if(kind==='turn'||kind==='idle')assert.equal(f.broker.pending.size,0);
    f.abort.abort();await f.wait;
    assert.deepEqual(f.sent,[]);
  }
});

test('会话已有随行审批或待答问题时不覆盖卡片，设备和请求仍须匹配',async t=>{
  const f=await pending(t);
  for(const data of [{approval:{id:'other'}},{question:{id:'other'}}]) {
    assert.equal(f.broker.decorate(data,f.thread,f.device),data);
  }
  await assert.rejects(f.broker.decide({...f.thread},f.device,f.id,true,()=>true),stale);
  await assert.rejects(f.broker.decide(f.thread,f.device,f.id,true,()=>false),stale);
  f.abort.abort();await f.wait;
  assert.deepEqual(f.sent,[]);
});

test('两台获准设备同时点击也只能投递一次，丢失回执不重发',async t=>{
  for(const received of [true,false]){
    const f=fixture(t),second={id:randomUUID()};
    f.watch();f.watch(second);
    const wait=f.receive(async allow=>{f.sent.push(allow);return received});
    await settle();
    const {id}=f.decorate().approval;
    const results=await Promise.allSettled([f.decide(id,true),f.decide(id,false,second),f.decide(id,true)]);
    await wait;
    assert.equal(f.sent.length,1);
    assert.equal(results.filter(r=>r.reason?.httpStatus===409).length,2);
    assert.equal(results.filter(r=>r.reason?.httpStatus===503).length,received?0:1);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,received?1:0);
    assert(f.calls.every(([remote,cursor,limit])=>remote===f.thread.remote && cursor===null && limit===1));
    await assert.rejects(f.decide(id),stale);
    assert.equal(f.sent.length,1);
  }
});

// Run the stdin / stdout adapter in a worker with its own fake application
// directory and ephemeral loopback transport. The worker cannot invoke a tool.
async function adapter(t,broker) {
  const dir=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'sx-hook-unit-'));
  const store=path.join(dir,'SuixingCodexCommunity-v01');fs.mkdirSync(store);
  const handle=await listenApproval(store,broker);
  t.after(()=>{
    handle.close();
    assert.deepEqual(fs.readdirSync(store),[]);
    fs.rmdirSync(store);fs.rmdirSync(dir);
  });
  return async payload=>{
    const worker=new Worker(new URL('../approval-hook.mjs',import.meta.url),{
      argv:['--permission-request'],stdin:true,stdout:true,stderr:true,env:{LOCALAPPDATA:dir}
    });
    const result=once(worker,'exit');
    let out='',err='';
    worker.stdout.setEncoding('utf8').on('data',s=>out+=s);
    worker.stderr.setEncoding('utf8').on('data',s=>err+=s);
    worker.stdin.end(JSON.stringify(payload));
    const [status]=await result;
    assert.equal(status,0);assert.equal(err,'');
    return out;
  };
}
test('隔离的钩子仅输出一次允许或拒绝的协议结果，返回匹配回执，不回显模拟输入', {timeout:12000},async t=>{
  const responses=[];
  const call=await adapter(t,{async receive(input,signal,deliver){
    assert(!signal.aborted);
    responses.push(await deliver(input.tool_name==='Bash'));
  }});
  for(const [tool_name,behavior] of [['Bash','allow'],['apply_patch','deny']]){
    const v={...example(),tool_name};
    const out=await call(v);
    assert(!out.includes(v.tool_input.command));assert(!out.includes(v.session_id));
    const {hookSpecificOutput:reply}=JSON.parse(out);
    assert.equal(reply.hookEventName,'PermissionRequest');
    assert.equal(reply.decision.behavior,behavior);
    assert.equal(out.trim().split('\n').length,1);
  }
  assert.deepEqual(responses,[true,true]);
});
test('无授权、无效输入、超时均保持钩子标准输出为空，交由电脑继续审批', {timeout:12000},async t=>{
  const f=fixture(t,80),call=await adapter(t,f.broker);
  assert.equal(await call(f.request),'');
  f.watch();
  assert.equal(await call({...f.request,hook_event_name:'Other'}),'');
  assert.equal(await call({...f.request,tool_input:{command:'x\u202ey'}}),'');
  assert.equal(f.calls.length,0);
  assert.equal(await call(f.request),'');
  assert(f.calls.length>0);
  assert.equal(f.broker.pending.size,0);
});
