import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {setImmediate as settled} from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {Jobs} from '../jobs-v2.mjs';
import {TaskQueue} from '../queue.mjs';
import {Workspaces} from '../workspaces.mjs';

const fails=n=>e=>e.httpStatus===n;
async function sample(t){
  const temp=path.resolve(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(temp,'sx-turn-'));
  const store=path.join(dir,'store'),root=path.join(dir,'project');
  fs.mkdirSync(root);
  const spaces=new Workspaces(root,store);
  spaces.share('default',true);
  const remote=randomUUID(),id='desk-'+remote,accountKey=randomUUID();
  const row={id:remote,name:'示例任务',source:'vscode',cwd:root,status:{type:'notLoaded'}};
  const head={id:randomUUID(),status:'completed',items:[{type:'agentMessage',text:'结束'}]};
  const events=[],decisions=[];
  const bridge=Object.assign(new EventEmitter(),{accountKey,ready:true,call:async method=>{
    if(method==='model/list')return {data:[]};
    if(method==='thread/list')return {data:[row]};
    if(method==='thread/turns/list')return {data:[head]};
    throw Error('unexpected operation');
  }});
  const worker=Object.assign(new EventEmitter(),{
    accountKey,ready:true,connect:async()=>{},close:()=>{},begin:async()=>remote,interrupt:async()=>{},
    call:async method=>{events.push(method);return {turn:{id:'live'}}},
    respond:(rpc,result)=>decisions.push({rpc,...result})
  });
  const jobs=new Jobs(spaces,path.join(store,'threads-v2.json'),bridge,()=>worker);
  t.after(()=>{
    jobs.close();
    assert.equal(path.dirname(dir),temp);
    assert.match(path.basename(dir),/^sx-turn-[A-Za-z0-9]{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  await jobs.open(id);
  function runtime(type,threadId=remote){
    bridge.emit('event',{method:'thread/status/changed',params:{threadId,status:{type}}});
  }
  const start=async()=>{
    await jobs.send({id,text:'继续'},'phone');
    await settled();
    assert.deepEqual(events,['turn/start']);
  };
  const params={threadId:remote,turnId:'live'};
  function event(method,p){worker.emit('event',{method,params:{...params,...p}})}
  function request(rpc,type,p){worker.emit('request',{id:rpc,method:'item/'+type+'/requestApproval',params:{...params,...p}})}
  return {jobs,spaces,root,id,bridge,head,row,events,decisions,start,runtime,event,request};
}

test('runtime events lock immediately and idle never grants control over a running saved turn',async t=>{
  const {jobs,id,runtime,head,events}=await sample(t);
  const a=await jobs.get(id,'phone');
  assert.equal(a.control.mode,'ready');
  runtime('active',randomUUID());
  assert.equal((await jobs.get(id,'phone')).control.mode,'ready');
  runtime('active');
  const b=await jobs.get(id,'phone');
  assert.equal(b.control.mode,'desktop');
  assert.equal(b.control.source,'event');
  assert.equal(b.control.canSend,false);
  assert.equal(b.control.canStop,false);
  await assert.rejects(jobs.send({id,text:'电脑正忙'},'phone'),fails(409));
  head.status='inProgress';
  runtime('idle');
  const c=await jobs.get(id,'phone');
  assert.equal(c.control.mode,'desktop');
  assert.equal(c.control.source,'history');
  head.status='completed';
  runtime('idle');
  assert.equal((await jobs.get(id,'phone')).control.mode,'ready');
  await assert.rejects(jobs.send({id,text:'过期草稿',revision:a.revision},'phone'),fails(409));
  assert.deepEqual(events,[]);
});

test('without shared events the independent history connection never controls an external turn',async t=>{
  const {jobs,id,head,row,events}=await sample(t);
  for(const state of ['inProgress','newUnknown','interrupted']){
    head.status=state;
    await jobs.open(id);
    const control=(await jobs.get(id,'desktop')).control;
    assert.equal(control.mode,state==='inProgress'?'desktop':'waiting');
    assert.equal(control.canApprove,false);
    assert.equal(control.canSend,false);
    assert.throws(()=>jobs.stop(id,'desktop'),fails(409));
    await assert.rejects(jobs.send({id,text:'等待'},'phone'),fails(409));
  }
  row.status.type='systemError';
  head.status='completed';
  await jobs.open(id);
  assert.equal((await jobs.get(id)).control.mode,'waiting');
  assert.deepEqual(events,[]);
});

test('only original device or computer may interact with a controlled task',async t=>{
  const {jobs,id,start,request}=await sample(t);
  await start();
  const control=async owner=>(await jobs.get(id,owner)).control;
  for(const owner of ['desktop','phone']){
    assert.equal((await control(owner)).mode,'local');
    assert.equal((await control(owner)).canSend,true);
    assert.equal((await control(owner)).canStop,true);
  }
  assert.equal((await control('other')).mode,'other');
  assert.equal((await control('other')).canStop,false);
  request(3,'commandExecution',{command:'Get-Date'});
  assert.equal((await jobs.get(id,'other')).approval,undefined);
  assert.equal((await control('phone')).canApprove,true);
  assert.equal((await control('desktop')).canSend,false);
  assert.equal((await control('other')).canApprove,false);
  jobs.stop(id,'phone');
  assert.equal((await control('phone')).canSend,false);
  assert.equal((await control('phone')).canStop,false);
});

test('change preview is paged, scoped, revocable and never written to the task index',async t=>{
  const {jobs,id,start,event,request,decisions}=await sample(t);
  await start();
  const text='@@ -1 +1 @@\n-before\n+after\n'+'+测试行🟢\n'.repeat(3600);
  const changes=[{path:'demo.md',kind:{type:'update'},diff:text},
    {path:'out.md',kind:{type:'add'},diff:'甲\n乙'},{path:'old.md',kind:{type:'delete'},diff:'原文'}];
  event('item/started',{item:{type:'fileChange',id:'a',changes}});
  request(1,'fileChange',{itemId:'a'});
  const detail=await jobs.get(id,'phone');
  assert.equal(detail.approval.kind,'file');
  assert.equal(detail.approval.canAccept,true);
  assert.equal(detail.changes.length,3);
  assert.equal(JSON.stringify(detail).includes('before'),false);
  const read=(index,offset)=>jobs.diff(id,detail.changes[index].id,offset,'phone');
  let offset=0,all='';
  do{
    const chunk=read(0,offset);
    assert.ok(chunk.text.isWellFormed()&&chunk.text.length<=12000);
    all+=chunk.text;offset=chunk.nextOffset;
  }while(offset!==null);
  assert.equal(all,text);
  assert.equal(read(1).text,'+甲\n+乙');
  assert.equal(read(2).text,'-原文');
  assert.throws(()=>read(0,-1),fails(400));
  assert.throws(()=>jobs.diff(id,detail.changes[0].id,0,'tablet'),fails(403));
  assert.throws(()=>jobs.approve(id,detail.approval.id,true,'tablet'),fails(403));
  jobs.approve(id,detail.approval.id,true,'phone');
  assert.equal(decisions[0].decision,'accept');
  assert.equal(fs.readFileSync(jobs.storage,'utf8').includes('before'),false);
  event('item/completed',{item:{type:'fileChange',id:'a',changes,status:'completed'}});
  assert.throws(()=>read(0),fails(404));
});

test('expired, replaced or withdrawn approvals cannot be accepted',async t=>{
  const {jobs,id,start,event,request,decisions}=await sample(t);
  await start();
  request(1,'commandExecution',{command:'Get-Date'});
  const a=(await jobs.get(id,'phone')).approval;
  assert.ok(a.cwd&&a.risk);
  jobs.active.get(id).queue[0].expires=Date.now()-1;
  assert.throws(()=>jobs.approve(id,a.id,true,'phone'),fails(409));
  assert.deepEqual(decisions,[{rpc:1,decision:'decline'}]);
  request(2,'commandExecution',{command:'Get-Date'});
  const b=(await jobs.get(id,'phone')).approval;
  event('serverRequest/resolved',{requestId:2});
  assert.throws(()=>jobs.approve(id,b.id,true,'phone'),fails(409));
  assert.equal(decisions.length,1);
  const propose=diff=>event('item/started',{item:{type:'fileChange',id:'one',
    changes:[{path:'demo.md',kind:{type:'add'},diff}]}});
  propose('first');
  request(3,'fileChange',{itemId:'one'});
  const c=(await jobs.get(id,'phone')).approval;
  propose('second');
  assert.throws(()=>jobs.approve(id,c.id,true,'phone'),fails(409));
  assert.equal(decisions.at(-1).decision,'decline');
});

test('unsafe paths and oversized proposals cannot be approved',async t=>{
  const {jobs,id,start,event,request,root,decisions}=await sample(t);
  await start();
  request(1,'commandExecution',{cwd:path.dirname(root),command:'Get-Date'});
  for(const file of ['../private.md','.env','secrets.txt']){
    event('item/started',{item:{type:'fileChange',id:'unsafe',changes:[{path:file,kind:{type:'add'},diff:'hidden'}]}});
    request(decisions.length+1,'fileChange',{itemId:'unsafe'});
  }
  assert.equal(decisions.length,4);
  assert.ok(decisions.every(d=>d.decision==='decline'));
  event('item/started',{item:{type:'fileChange',id:'large',
    changes:[{path:'huge.md',kind:{type:'add'},diff:'x'.repeat(1024*1024+1)}]}});
  request(5,'fileChange',{itemId:'large'});
  const detail=await jobs.get(id,'phone');
  assert.equal(detail.approval.canAccept,false);
  assert.equal(detail.changes[0].available,false);
  assert.throws(()=>jobs.approve(id,detail.approval.id,true,'phone'),fails(409));
  jobs.approve(id,detail.approval.id,false,'phone');
  assert.equal(decisions.at(-1).decision,'decline');
});

test('queued dispatch never steers an existing task and only starts when still free',async t=>{
  const {jobs,id,start,events}=await sample(t);
  const value=text=>({id,text,revision:jobs.find(id).revision,requestId:randomUUID()});
  await assert.rejects(jobs.send(value('被占用'), 'phone',()=>true,
    {queued:true,canStart:()=>false}),fails(409));
  assert.equal(events.length,0);
  await start();
  await assert.rejects(jobs.send(value('禁止追加'),'phone',()=>true,
    {queued:true,canStart:()=>true}),fails(409));
  assert.deepEqual(events,['turn/start']);
});

test('queued delivery and later direct retry share the durable receipt',async t=>{
  const {jobs,id,events}=await sample(t);
  const queue=new TaskQueue(jobs);
  const v={id,text:'排队执行',requestId:randomUUID(),revision:jobs.find(id).revision};
  queue.add(v,'phone',()=>true);
  await queue.tick();
  await settled();
  const [row]=queue.list('phone');
  assert.equal(row.status,'sent');
  assert.equal(row.threadId,id);
  assert.equal((await jobs.send(v,'phone')).replayed,true);
  assert.deepEqual(events,['turn/start']);
});

test('device restrictions hide desktop rows before pagination and prevent reopening known IDs',async t=>{
  const {jobs,id}=await sample(t);
  const hidden=row=>row.rootId==='other';
  const page=await jobs.desktop(null,hidden);
  assert.deepEqual(page,{threads:[],nextCursor:null});
  await assert.rejects(jobs.open(id,hidden),fails(403));
  assert.deepEqual(await jobs.open(id,row=>row.rootId==='default'),{id});
});
