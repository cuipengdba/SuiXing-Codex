import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {TaskQueue} from '../queue.mjs';
import path from 'node:path';

const fail=n=>e=>e.httpStatus===n;
const folder=path.resolve('示例');
const item=v=>({text:'执行一次',requestId:randomUUID(),...v});
function sample(){
  const calls=[];
  const t={id:'thread',rootId:'default',dir:'A',workspace:path.join(folder,'A'),revision:randomUUID()};
  const jobs={limit:3,active:new Map(),bridge:{ready:true,accountKey:randomUUID()},catalog:{generation:0},
    find:id=>{assert.equal(id,t.id);return t},
    spaces:{cwd:(root,dir)=>path.join(folder,dir),file:(root,rel)=>({full:path.join(folder,rel)})},
    send:async(v,owner,guard,options)=>{
      calls.push({v,owner,guard,options});
      assert.equal(guard(),true);
      assert.equal(options.queued,true);
      assert.equal(options.canStart(),true);
      return {id:v.id||randomUUID()};
    }};
  const q=new TaskQueue(jobs);
  return {q,jobs,t,calls,add:(v=item(),owner='phone')=>q.add(v,owner,()=>true)};
}

test('queue is scoped by device and request ID, pause and resume only dispatch once',async()=>{
  const {q,calls,add}=sample();
  const v=item();
  const a=add(v);
  assert.deepEqual(add(v),a);
  assert.deepEqual(q.list('desktop'),[]);
  assert.deepEqual(q.list('other'),[]);
  assert.throws(()=>add(v,'other'),fail(409));
  assert.throws(()=>add({...v,text:'替换'}),fail(409));
  assert.throws(()=>q.control(a.id,'other','pause'),fail(404));
  q.control(a.id,'phone','pause');
  await q.tick();
  assert.equal(calls.length,0);
  q.control(a.id,'phone','resume');
  await Promise.all([q.tick(),q.tick(),q.tick()]);
  assert.equal(calls.length,1);
  assert.equal(q.list('phone')[0].status,'sent');
  assert.throws(()=>q.control(a.id,'phone','resume'),fail(409));
  q.control(a.id,'phone','remove');
  assert.equal(calls[0].guard(),true);
  assert.deepEqual(q.list('phone'),[]);
});

test('attachment and directory conflicts pause only affected tasks until they are clear',async()=>{
  const {q,jobs,add,calls}=sample();
  jobs.active.set('busy',{t:{workspace:path.join(folder,'A')},attachmentPaths:[path.join(folder,'A','demo.md')]});
  add(item({dir:'A',attachments:['A/demo.md']}));
  add(item({dir:'A/child'}));
  add(item({dir:'B'}));
  const rows=q.list('phone');
  assert.match(rows[0].conflict,/附件/);
  assert.match(rows[1].conflict,/目录/);
  assert.equal(rows[2].conflict,'');
  await q.tick();
  assert.deepEqual(calls.map(c=>c.v.dir),['B']);
  jobs.active.clear();
  await q.tick();
  assert.deepEqual(calls.map(c=>c.v.dir),['B','A','A/child']);
  assert.throws(()=>add(item({dir:'A',attachments:['B/other.md']})));
});

test('authorization and project generation changes discard pending data even during a handoff',async()=>{
  const {q,jobs,add,calls}=sample();
  let accepted=true;
  q.add(item(),'phone',()=>accepted);
  accepted=false;
  add(item(),'tablet');
  q.revoke('tablet');
  add();
  jobs.catalog.generation++;
  await q.tick();
  assert.equal(calls.length,0);
  assert.deepEqual(q.list('phone'),[]);
  assert.deepEqual(q.list('tablet'),[]);
  const pending=Promise.withResolvers();
  const begun=Promise.withResolvers();
  jobs.send=async (v,owner,guard)=>{begun.resolve(guard);return pending.promise};
  const {id}=add();
  const running=q.tick();
  const guard=await begun.promise;
  assert.throws(()=>q.control(id,'phone','pause'),fail(409));
  q.clear();
  assert.equal(guard(),false);
  pending.resolve({id:'example'});
  await running;
  assert.deepEqual(q.list('phone'),[]);
});

test('stale revisions, unconfirmed handoffs and active threads are never automatically retried',async()=>{
  const {q,jobs,t,add,calls}=sample();
  assert.throws(()=>add(item({id:t.id})),fail(409));
  jobs.active.set(t.id,{t});
  assert.throws(()=>add(item({id:t.id,revision:t.revision})),fail(409));
  jobs.active.clear();
  add(item({id:t.id,revision:t.revision}));
  t.revision=randomUUID();
  await q.tick();
  assert.equal(calls.length,0);
  assert.equal(q.list('phone')[0].status,'failed');
  let count=0;
  jobs.send=async()=>{count++;throw Error('untrusted output')};
  const {id}=add();
  await q.tick();await q.tick();
  assert.equal(count,1);
  assert.equal(JSON.stringify(q.list('phone')).includes('untrusted output'),false);
  assert.throws(()=>q.control(id,'phone','resume'),fail(409));
})
