import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {setImmediate as settle} from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {Bridge} from '../bridge.mjs';
import {Jobs} from '../jobs-v2.mjs';
import {TaskQueue} from '../queue.mjs';

const ok=()=>true;
const status=code=>e=>e.httpStatus===code;
async function fixture(test){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sx-branch-'));
  const storage=path.join(root,'threads-v2.json');
  const rows=[],calls=[],parent=randomUUID(),child=randomUUID(),turnId=randomUUID();
  const account=randomUUID();
  const entry={id:parent,cwd:root,source:'vscode',status:{type:'idle'},name:'示例对话'};
  rows.push(entry);
  const turn={id:turnId,status:'completed',items:[{type:'agentMessage',text:'演示内容'}]};
  const spaces={list:()=>[{path:root,id:'r',desktop:true}],match:()=>({rootId:'r',dir:''}),cwd:()=>root};
  const catalog=Object.assign(new EventEmitter(),{accountKey:account,ready:true,call:async(method,v)=>{
    if(method==='model/list')return {data:[]};
    if(method==='thread/list'){assert(v.currentAccountOnly);return {data:rows};}
    if(method==='thread/turns/list')return {data:[turn]};
    assert.fail(method);
  }});
  const result={thread:{id:child,forkedFromId:parent,status:{type:'idle'},cwd:root,ephemeral:false},
    approvalPolicy:'untrusted',approvalsReviewer:'user',sandbox:{type:'workspaceWrite',writableRoots:[root],networkAccess:false},cwd:root};
  const run={handler:async()=>{rows.push({...entry,id:child});return result;}};
  let worker;
  const create=cwd=>{
    assert.equal(cwd,root);
    worker=new Bridge(cwd);
    worker.connect=async()=>{worker.ready=true;worker.accountKey=run.workerAccount||account};
    worker.call=async(method,v)=>{
      calls.push({method,v});
      if(method!=='thread/fork')assert.fail('unexpected call '+method);
      return run.handler();
    };
    return worker;
  };
  const jobs=new Jobs(spaces,storage,catalog,create);
  const queue=new TaskQueue(jobs);
  test.after(()=>{
    jobs.close();
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
    assert.match(path.basename(root),/^sx-branch-[A-Za-z0-9]{6}$/);
    fs.rmSync(root,{force:true,recursive:true,maxRetries:3});
  });
  const id='desk-'+parent;
  await jobs.open(id);
  const t=jobs.find(id),owner=randomUUID();
  const v={id,revision:t.revision,requestId:randomUUID()};
  const request=(over={},allowed=ok)=>jobs.forks.create({...v,...over},owner,allowed,queue);
  return {jobs,queue,owner,child,turnId,t,parent,v,request,result,turn,calls,rows,entry,run,storage,catalog,spaces,worker:()=>worker};
}

test('fork uses a checked source turn and sandbox, preserving the original and never sending a turn',async test=>{
  const f=await fixture(test);
  const {jobs,t,request,v,parent,child,owner,turnId,calls}=f;
  const original=JSON.stringify({...t,review:undefined});
  const [first,replay]=await Promise.all([request(),request()]);
  assert.equal(first.id,'desk-'+child);
  assert.equal(replay.id,first.id);
  assert(replay.replayed);
  assert.equal(calls.length,1);
  const {method,v:body}=calls[0];
  assert.equal(method,'thread/fork');
  assert.equal(body.threadId,parent);
  assert.equal(body.lastTurnId,turnId);
  assert.equal(body.cwd,t.workspace);
  assert.equal(body.sandbox,'workspace-write');
  assert.equal(body.approvalPolicy,'untrusted');
  assert.equal(body.approvalsReviewer,'user');
  assert(body.excludeTurns&&!body.ephemeral);
  assert(!('path' in body));
  assert.equal(JSON.stringify({...t,review:undefined}),original);
  const branch=jobs.find(first.id);
  assert(branch.forked&&branch.source==='desktop');
  assert.deepEqual(branch.files,[]);
  assert.deepEqual(branch.messages,[]);
  assert.match((await jobs.get(first.id)).title,/分支/);
  assert.notEqual(branch.revision,t.revision);
  assert.equal(jobs.active.size,0);
  assert.equal(jobs.forks.active.size,0);
  assert(f.worker().stopped);
  assert.equal(jobs.forks.receipt(v.requestId,owner,ok).id,first.id);
  assert.throws(()=>jobs.forks.receipt(v.requestId,'another',ok),status(404));
  assert.equal(jobs.forks.receipt(v.requestId,owner,()=>false).status,'unknown');
  await assert.rejects(request({revision:'different'}),status(409));
  const journal=fs.readFileSync(path.join(t.workspace,'fork-receipts.json'),'utf8');
  for(const secret of [owner,v.requestId,'演示内容',t.accountKey,t.workspace])assert(!journal.includes(secret));
  f.spaces.list=()=>[{path:t.workspace,id:'r',desktop:false}];
  assert(!jobs.visible(branch));
  assert.equal(jobs.forks.receipt(v.requestId,owner,ok).status,'unknown');
});

test('refuses unknown fields, stale, changed or active turns, queued work and account mismatches before creation',async test=>{
  const {request,calls,v,t,turn,queue,run,owner}=await fixture(test);
  await assert.rejects(request({requestId:'short'}),status(400));
  await assert.rejects(request({cwd:'hidden'}),status(400));
  await assert.rejects(request({revision:'stale'}),status(409));
  await assert.rejects(request({},()=>false),status(403));
  const row=queue.add({...v,text:'later'},owner,ok);
  await assert.rejects(request(),status(409));
  queue.control(row.id,owner,'pause');
  await assert.rejects(request(),status(409));
  queue.control(row.id,owner,'remove');
  t.status='approval';await assert.rejects(request(),status(409));t.status='idle';
  run.workerAccount='changed';await assert.rejects(request(),status(409));delete run.workerAccount;
  turn.status='inProgress';await assert.rejects(request(),status(409));
  t.checked=Date.now();turn.status='completed';turn.items[0].text='changed';
  await assert.rejects(request(),status(409));
  assert.equal(calls.length,0);
});

test('unexpected fork metadata or relaxed sandbox is never imported',async test=>{
  const {result,request,jobs,t}=await fixture(test);
  for(const patch of [
    {approvalPolicy:'never'},{approvalsReviewer:'auto_review'},{cwd:path.dirname(t.workspace)},
    {sandbox:{...result.sandbox,networkAccess:true}},
    {sandbox:{...result.sandbox,writableRoots:[path.dirname(t.workspace)]}},
    {thread:{...result.thread,ephemeral:true}},{thread:{...result.thread,cwd:path.dirname(t.workspace)}},
    {thread:{...result.thread,id:t.remote}},{thread:{...result.thread,forkedFromId:randomUUID()}},
    {thread:{...result.thread,status:{type:'active'}}},
  ]){
    const old={...result};Object.assign(result,patch);
    await assert.rejects(request({requestId:randomUUID()}),status(503));
    assert.equal(jobs.threads.length,1);Object.assign(result,old);
  }
});

test('pending lock blocks concurrent operations, revocation discards late responses',async test=>{
  const {request,jobs,t,run,result,calls,v,queue,owner}=await fixture(test);
  let resolve;run.handler=()=>new Promise(r=>{resolve=r});
  const initial=request();
  await settle();
  assert.equal(jobs.forks.receipt(v.requestId,owner,ok).status,'pending');
  assert(!jobs.control(t,owner).canSend);
  await assert.rejects(request({requestId:randomUUID()}),status(409));
  await assert.rejects(jobs.send({id:t.id,revision:t.revision,text:'test'},owner),status(409));
  assert.throws(()=>queue.add({...v,text:'later'},owner,ok),status(409));
  jobs.revoke(owner);resolve(result);
  await assert.rejects(initial,status(403));
  assert.equal(calls.length,1);
  assert.equal(jobs.threads.length,1);
  assert.equal(jobs.forks.active.size,0);
});

test('lost response remains uncertain after service restart and is never repeated',async test=>{
  const {jobs,v,storage,spaces,catalog,owner,run,calls,request}=await fixture(test);
  run.handler=async()=>{throw Error('private details')};
  await assert.rejects(request(),e=>status(503)(e)&&!e.message.includes('private'));
  assert.equal(jobs.forks.receipt(v.requestId,owner,ok).status,'unknown');
  const restored=new Jobs(spaces,storage,catalog,()=>assert.fail('duplicate worker'));
  await restored.catalog.refresh();
  await assert.rejects(restored.forks.create(v,owner,ok),status(409));
  assert.equal(calls.length,1);
  restored.close();
});

test('a phone-origin fork stays scoped to the same project and survives a fresh catalog',async test=>{
  const {t,request,jobs,spaces,catalog,storage}=await fixture(test);
  t.source='phone';
  spaces.list=()=>[{path:t.workspace,id:'r',desktop:false}];
  const result=await request();
  const branch=jobs.find(result.id);
  assert.equal(branch.rootId,t.rootId);
  assert.equal(branch.source,'phone');
  assert.equal(branch.workspace,t.workspace);
  assert.notEqual(branch.id,t.id);
  const restored=new Jobs(spaces,storage,catalog);
  await restored.catalog.refresh();
  assert.equal(restored.find(result.id).title,branch.title);
  restored.close();
});

test('changed authorization or workspace while awaiting metadata discards the branch',async test=>{
  const {request,result,jobs,rows,entry,child,run}=await fixture(test);
  run.handler=async()=>{rows.push({...entry,id:child,cwd:path.dirname(entry.cwd)});return result};
  await assert.rejects(request(),status(503));
  assert.equal(jobs.threads.length,1);
  let grant=true;
  run.handler=async()=>{grant=false;return result};
  await assert.rejects(request({requestId:randomUUID()},()=>grant),status(403));
  assert.equal(jobs.threads.length,1);
});

test('unsupported fork is reported without falling back to resume or start',async test=>{
  const {request,run,calls}=await fixture(test);
  run.handler=async()=>{throw Object.assign(Error('unknown method'),{rpcCode:-32601})};
  await assert.rejects(request(),e=>status(501)(e)&&e.message.includes('不支持'));
  assert.deepEqual(calls.map(c=>c.method),['thread/fork']);
});
