import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {setImmediate as settled} from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {Jobs} from '../jobs-v2.mjs';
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
