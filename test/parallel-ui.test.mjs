import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

async function page(options={},readOnly=false) {
  const p=mockPage(options);
  p.state.readOnly=readOnly;
  p.state.roots[0].path='D:\\demo\\One';
  p.state.roots.push({id:'s',name:'Other',path:'D:\\demo\\Two'});
  p.state.models=[{id:'m1',efforts:['high','low']},{id:'m2',efforts:['max']}];
  await settle();
  p.ui.openHub.onclick();p.ui.hubParallel.onclick();
  return p;
}
function enter(u){
  for (const [side,id,model,effort] of [['A','r','m1','high'],['B','s','m2','max']]){
    for (const [field,value] of [['Root',id],['Model',model],['Effort',effort]]) {
      const el=u['parallel'+field+side];el.value=value;el.onchange();
    }
  }
  u.parallelText.value='test both';u.parallelText.oninput();
}
const sends=p=>p.requests.filter(r=>r.path==='/api/send').map(r=>r.body);
const receipt=(r,id)=>r.result({id,requestId:r.body?.requestId||r.path.split('=')[1],status:'accepted'});

test('parallel sends require confirmation, two separate folders and two free execution slots',async()=>{
  for (const block of ['same','parent','active','capacity','cancel','viewer','storage','offline']) {
    const p=await page({confirm:block!=='cancel'},block==='viewer');
    const u=p.ui;
    if (block==='viewer') assert.ok(!u.parallelPanel.open);
    else {
      enter(u);
      if (block==='same') u.parallelRootB.value='r';
      if (block==='parent') p.state.roots[1].path='d:/DEMO/one/child';
      if (block==='active') p.thread.status='approval';
      if (block==='capacity') p.state.limit=1;
      if (block==='storage') p.storage.setItem=()=>{throw Error('storage is full')};
      if (block==='offline') p.browser.window.onoffline();
      else await p.run('refresh()');
    }
    await u.parallelStart.onclick();
    assert.equal(sends(p).length,0,block);
  }
});
test('parallel sends carry selected models, independent IDs and no files; partial acceptance preserves the original draft',async()=>{
  const p=await page({route:r=>{
    if (r.path!=='/api/send') return;
    if (r.body.rootId==='s') return r.result({error:'目录冲突'},409);
    r.state.threads.push({...r.thread,id:'newA'});
    return receipt(r,'newA');
  }});
  const u=p.ui;
  p.type('original');
  enter(u);
  await Promise.all([u.parallelStart.onclick(),u.parallelStart.onclick()]);
  await settle();
  const requests=sends(p);
  assert.equal(requests.length,2);
  assert.notEqual(requests[0].requestId,requests[1].requestId);
  assert.deepEqual(requests.map(({rootId,parallelRoot,model,effort,text,id,attachments})=>
    [rootId,parallelRoot,model,effort,text,id,attachments]),[
    ['r','s','m1','high','test both',null,[]],['s','r','m2','max','test both',null,[]]]);
  assert.match(u.parallelHint.textContent,/1 \/ 2/);
  assert.match(u.parallelResults.children[1].children[0].textContent,/目录冲突/);
  assert.equal(u.prompt.value,'original');
  assert.ok(!p.storage.getItem('sx.parallel.v1').includes('test both'));
  await u.parallelCheck.onclick();
  assert.equal(sends(p).length,2);
  u.parallelResults.children[0].children[3].onclick();
  assert.equal(p.run('selected'),'newA');
});
test('reload and recheck query missing receipts, never replaying either side',async()=>{
  const p=await page({route:r=>{
    if (r.path==='/api/send') {
      if (r.body.rootId==='r')return receipt(r,'newA');
      throw Error('response lost');
    }
  }});
  enter(p.ui);await p.ui.parallelStart.onclick();await settle();
  const pending=sends(p)[1].requestId;
  p.state.ready=false;p.state.draftScope=null;
  await p.run('refresh()');
  assert.equal(p.ui.parallelCheck.disabled,true);
  assert.ok(p.storage.getItem('sx.parallel.v1').includes(pending));
  const restored=await page({storage:p.storage,route:r=>r.path.startsWith('/api/receipt?')?receipt(r,'newB'):null});
  await settle();
  assert.equal(sends(restored).length,0);
  assert.deepEqual(restored.requests.filter(r=>r.path.startsWith('/api/receipt?')).map(r=>r.path),['/api/receipt?requestId='+pending]);
  assert.match(restored.ui.parallelHint.textContent,/2 \/ 2/);
  assert.equal(restored.ui.parallelText.value,'');
  const other=await page({scope:'new-scope',storage:p.storage});
  assert.equal(other.run('parallelRun'),null);
  assert.equal(other.storage.getItem('sx.parallel.v1'),null);
});
test('revoke during parallel sends discards in-flight display and persisted receipts',async()=>{
  let finish;
  const gate=new Promise(resolve=>{finish=resolve;});
  const p=await page({route:r=>r.path==='/api/send'?gate.then(()=>receipt(r,'lost')):null});
  enter(p.ui);
  const running=p.ui.parallelStart.onclick();
  p.state.roots.pop();await p.run('refresh()');
  finish();await running;await settle();
  assert.equal(p.ui.parallelPanel.open,false);
  assert.equal(p.ui.parallelResults.childElementCount,0);
  assert.equal(p.storage.getItem('sx.parallel.v1'),null);
  assert.equal(p.run('parallelRun'),null);
});
