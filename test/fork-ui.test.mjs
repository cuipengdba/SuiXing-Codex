import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

function view(options={}){
  const page=mockPage({search:'?thread=a',...options});
  page.thread.control={mode:'ready',canSend:true};
  return page;
}

test('confirming a fork creates an independent thread without copying or sending the draft',async()=>{
  const p=view({route:({path,body,state,result,thread})=>{
    if(path==='/api/fork') {
      state.threads.push({...thread,id:'b',revision:'revB',title:'分支'});
      return result({requestId:body.requestId,status:'accepted',id:'b'});
    }
    if(path==='/api/thread?id=b') return result(state.threads[1]);
  }});
  await settle();
  p.type('原始草稿');p.ui.openHub.onclick();
  assert(!p.ui.hubFork.hidden&&!p.ui.hubFork.disabled);
  await p.ui.hubFork.onclick();await settle();
  const writes=p.requests.filter(r=>r.body);
  assert.deepEqual(writes.map(r=>r.path),['/api/fork']);
  assert.deepEqual(Object.keys(writes[0].body).sort(),['id','requestId','revision']);
  assert.equal(writes[0].body.id,'a');
  assert.equal(writes[0].body.revision,'revA');
  assert.equal(p.ui.prompt.value,'');
  assert.equal(p.run('selected'),'b');
  p.run('switchTo("a")');await settle();
  assert.equal(p.ui.prompt.value,'原始草稿');
});

test('no fork on cancel, read-only, active, queued, unauthorized or pending draft',async()=>{
  const cancelled=view({confirm:false});
  await settle();cancelled.ui.openHub.onclick();await cancelled.ui.hubFork.onclick();
  assert(!cancelled.requests.some(r=>r.body));
  for(const scenario of ['readonly','active','queue','pending','denied']){
    const p=view();
    if(scenario==='readonly')p.state.readOnly=true;
    if(scenario==='active')p.thread.status='running';
    if(scenario==='queue')p.state.queue=[{threadId:'a',status:'paused',rootId:'r'}];
    if(scenario==='denied')p.state.roots=[];
    await settle();
    if(scenario==='pending')p.run('draft().pending={status:"unknown"}');
    p.ui.openHub.onclick();
    assert(p.ui.hubFork.disabled || p.ui.hubFork.hidden,scenario);
    await p.ui.hubFork.onclick();
    assert(!p.requests.some(r=>r.body),scenario);
  }
});

test('after an interrupted fork response a reload only queries the original receipt',async()=>{
  const p=view({route:({path})=>{if(path==='/api/fork')throw Error('offline')}});
  await settle();p.ui.openHub.onclick();
  await p.ui.hubFork.onclick();
  const token=p.requests.find(r=>r.path==='/api/fork').body.requestId;
  const q=view({storage:p.storage,route:({path,result,thread,state})=>{
    if(path==='/api/fork-receipt?requestId='+token){
      state.threads.push({...thread,id:'b',revision:'revB'});
      return result({requestId:token,status:'accepted',id:'b'});
    }
    if(path==='/api/thread?id=b')return result(state.threads[1]);
  }});
  await settle();q.ui.openHub.onclick();
  assert.equal(q.ui.forkLabel.textContent,'核对分支回执');
  await q.ui.hubFork.onclick();await settle();
  assert.equal(q.run('selected'),'b');
  assert(!q.requests.some(r=>r.body));
});

test('double taps and late fork responses cannot navigate away from another conversation',async()=>{
  let resolve;
  const p=view({route:({path,result,body})=>{
    if(path==='/api/fork')return new Promise(r=>{resolve=()=>r(result({id:'b',status:'accepted',requestId:body.requestId}))});
  }});
  await settle();p.ui.openHub.onclick();
  const pending=p.ui.hubFork.onclick();
  await p.ui.hubFork.onclick();assert.equal(p.requests.filter(r=>r.body).length,1);
  p.ui.new.onclick();await settle();p.type('保留');
  resolve();await pending;
  assert.equal(p.run('selected'),null);
  assert.equal(p.ui.prompt.value,'保留');
});
