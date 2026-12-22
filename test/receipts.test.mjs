import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {setImmediate as settle} from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {Jobs} from '../jobs-v2.mjs';
import {Receipts} from '../receipts.mjs';
import {savedStep} from '../catalog.mjs';

const hasStatus=n=>e=>e.httpStatus===n;
const payload=()=>({requestId:randomUUID(),text:'一条模拟指令'});
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sx-receipt-'));
  const storage=path.join(dir,'threads-v2.json');
  const file=path.join(dir,'send-receipts.json');
  const spaces={cwd:()=>dir,list:()=>[]};
  const bridge=Object.assign(new EventEmitter(),{ready:true,accountKey:randomUUID(),call:async()=>({data:[]})});
  const calls=[];
  let workers=0;
  const create=()=>{
    workers++;
    return Object.assign(new EventEmitter(),{
      accountKey:bridge.accountKey,ready:true,connect:async()=>{},begin:async()=>randomUUID(),
      call:async method=>{calls.push(method);return {turn:{id:randomUUID()}}},
      interrupt:async()=>{},close:()=>{}
    });
  };
  const jobs=new Jobs(spaces,storage,bridge,create);
  t.after(()=>{
    jobs.close();
    assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));
    assert.match(path.basename(dir),/^sx-receipt-[A-Za-z0-9]{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  return {file,jobs,calls,bridge,workers:()=>workers};
}

test('concurrent sends, a refreshed page and duplicate steering only dispatch once',async t=>{
  const {jobs,workers,calls,file,bridge}=fixture(t);
  const v=payload(),owner=randomUUID();
  const first=jobs.send(v,owner);
  assert.equal(jobs.receipt(v.requestId,owner).status,'pending');
  const [a,b]=await Promise.all([first,jobs.send(v,owner)]);
  await settle();
  assert.equal(a.replayed,false);
  assert.deepEqual(b,{...a,replayed:true});
  assert.equal(a.status,'accepted');
  assert.equal(jobs.receipt(v.requestId,owner).id,a.id);
  assert.equal(jobs.receipt(v.requestId,owner,()=>false).status,'unknown');
  const info=await jobs.get(a.id);
  assert.ok(info.syncedAt>0&&info.progress);
  const follow={...payload(),id:a.id,revision:info.revision};
  const [c,d]=await Promise.all([jobs.send(follow,owner),jobs.send(follow,owner)]);
  assert.deepEqual(d,{...c,replayed:true});
  assert.deepEqual(await jobs.send(follow,owner),d);
  assert.equal(workers(),1);
  assert.deepEqual(calls,['turn/start','turn/steer']);
  const saved=fs.readFileSync(file,'utf8');
  for(const secret of [v.requestId,owner,bridge.accountKey,v.text])assert.equal(saved.includes(secret),false);
  const afterRestart=new Receipts(file);
  const prior=afterRestart.read(v.requestId,owner,bridge.accountKey,()=>true);
  assert.equal(prior.id,a.id);
  assert.equal(prior.acceptedAt,a.acceptedAt);
  const replay=await afterRestart.send(v,owner,bridge.accountKey,()=>true,()=>assert.fail('restarted request ran'));
  assert.deepEqual(replay,b);
});

test('receipt ownership, account, payload, visibility, stale access and controller checks are enforced',async t=>{
  const {jobs,bridge,workers}=fixture(t);
  const v=payload();
  const {id}=await jobs.send(v,'phone');
  await settle();
  assert.throws(()=>jobs.receipt(v.requestId,'tablet'),hasStatus(404));
  await assert.rejects(jobs.send(v,'tablet'),hasStatus(409));
  await assert.rejects(jobs.send({...v,text:'变更'},'phone'),hasStatus(409));
  await assert.rejects(jobs.send({...v,id},'phone'),hasStatus(409));
  await assert.rejects(jobs.send(v,'phone',()=>false),hasStatus(401));
  await assert.rejects(jobs.send({...payload(),id},'tablet'),hasStatus(403));
  assert.throws(()=>jobs.stop(id,'tablet'),hasStatus(403));
  assert.throws(()=>jobs.approve(id,'sample',true,'tablet'),hasStatus(403));
  assert.equal(jobs.controller(id,'desktop'),jobs.active.get(id));
  bridge.accountKey=randomUUID();
  assert.throws(()=>jobs.receipt(v.requestId,'phone'),hasStatus(404));
  await assert.rejects(jobs.send(v,'phone'),hasStatus(409));
  assert.equal(workers(),1);
});

test('a crash after durable reservation cannot cause a second delivery',async t=>{
  const {file,bridge}=fixture(t);
  const v=payload(),owner='desktop',account=bridge.accountKey,visible=()=>true;
  const log=new Receipts(file);
  await assert.rejects(log.send(v,owner,account,visible,async reserve=>{
    reserve(randomUUID());
    throw Error('lost RPC response');
  }));
  const restarted=new Receipts(file);
  assert.equal(restarted.read(v.requestId,owner,account,visible).status,'unknown');
  await assert.rejects(restarted.send(v,owner,account,visible,()=>assert.fail()),hasStatus(409));
});

test('invalid input does not consume IDs and a failed receipt reservation never launches',async t=>{
  const {jobs,file,calls}=fixture(t);
  const v=payload();
  await assert.rejects(jobs.send({...v,text:''},'phone'),hasStatus(400));
  await assert.rejects(jobs.send({...v,requestId:'invalid'},'phone'),hasStatus(400));
  assert.throws(()=>jobs.receipt(v.requestId,'phone'),hasStatus(404));
  fs.mkdirSync(file);
  await assert.rejects(jobs.send(v,'phone'),hasStatus(503));
  assert.deepEqual(calls,[]);
  assert.equal(jobs.active.size,0);
  fs.rmdirSync(file);
  assert.equal((await jobs.send(v,'phone')).status,'accepted');
  await settle();
  assert.deepEqual(calls,['turn/start']);
});

test('saved progress never exposes command, output or private item text',()=>{
  const turn={id:'test',status:'inProgress',items:[{type:'commandExecution',command:'secret',aggregatedOutput:'secret'},
    {type:'reasoning',summary:['secret']}]};
  assert.equal(savedStep(turn),'最近保存的步骤 · 本地操作');
  assert.match(savedStep({...turn,status:'completed'}),/已结束/);
  assert.match(savedStep({...turn,status:'failed'}),/未完成/);
})
