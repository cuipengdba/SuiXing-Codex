import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

async function open({other=false,readOnly=false,route}={}) {
  const p=mockPage({route:r=>{
    const result=route?.(r);
    if (result) return result;
    if (r.path.startsWith('/api/thread?')) {
      const t=r.state.threads.find(row=>r.path.endsWith('='+row.id));
      return r.result(t);
    }
  }});
  const {state,thread,ui:u}=p;
  state.roots[0].path='demo';
  state.roots.push({id:'s',name:'Second',path:'demo-other'});
  state.readOnly=readOnly;
  thread.title='One';thread.updatedAt=1;
  thread.messages=[{role:'user',text:'x'},{role:'assistant',text:'<code>first</code>'}];
  thread.changes=[{kind:'add',path:'demo.txt',stats:{added:3,removed:0}}];
  const second={...thread,id:'b',title:'Two',rootId:other?'s':'r',changes:[],
    messages:[{role:'assistant',text:'older turn'},{role:'user',text:'current'}]};
  state.threads.push(second);
  await settle();
  u.openHub.onclick();u.hubCompare.onclick();
  assert.ok(u.comparePanel.open && !u.hub.open);
  const select=(a,b)=>{
    u.compareThreadA.value=a;u.compareThreadA.onchange();
    u.compareThreadB.value=b;u.compareThreadB.onchange();
  };
  const actions=side=>u['compareCard'+side].children[3].children;
  return {...p,select,second,actions};
}
test('compare explicitly loads two different authorized threads and switches sides without sending',async()=>{
  const {select,ui:u,requests,actions,run}=await open({other:true});
  select('a','a');await u.compareRead.onclick();
  assert.equal(requests.filter(r=>r.path.startsWith('/api/thread?')).length,0);
  select('a','b');
  assert.equal(u.compareResults.hidden,true);
  await u.compareRead.onclick();
  assert.equal(u.compareResults.hidden,false);
  assert.equal(u.compareCardA.children.at(-1).textContent,'<code>first</code>');
  assert.match(u.compareCardA.children[4].children[1].textContent,/demo.txt.*\+3/);
  assert.match(u.compareCardB.children.at(-1).textContent,/还没有回答/);
  assert.equal(actions('A').length,1);
  assert.equal(u.compareResults.dataset.side,'A');
  u.compareShowB.onclick();assert.equal(u.compareResults.dataset.side,'B');
  actions('B')[0].onclick();await settle();
  assert.equal(run('selected'),'b');assert.equal(u.comparePanel.open,false);
  assert.equal(u.compareCardA.childElementCount,0);
  assert.equal(requests.some(r=>r.body),false);
});
test('same-project quote appends to an existing draft with no auto-send, preserving attachments',async()=>{
  const {select,ui:u,requests,actions,run,storage}=await open();
  run("drafts.set('b',{rootId:'r',dir:'',text:'keep',files:[{name:'demo.txt',path:'demo.txt'}]})");
  select('a','b');await u.compareRead.onclick();
  assert.equal(actions('A')[1].disabled,false);
  assert.equal(actions('B')[1].disabled,true);
  assert.ok(!storage.getItem('sx.drafts.v2').includes('first'));
  actions('A')[1].onclick();await settle();
  assert.equal(run('selected'),'b');
  assert.match(u.prompt.value,/^keep[\s\S]+> <code>first<\/code>/);
  assert.equal(u.attachments.childElementCount,1);
  assert.equal(requests.some(r=>r.body),false);
});
test('viewer, stale results and changed selections never insert a quote',async()=>{
  const viewer=await open({readOnly:true});
  viewer.select('a','b');await viewer.ui.compareRead.onclick();
  assert.equal(viewer.actions('A').length,1);
  const {select,ui:u,actions,run,thread}=await open();
  select('a','b');await u.compareRead.onclick();
  const stale=actions('A')[1].onclick;
  thread.updatedAt=5;await run('refresh()');stale();
  assert.equal(actions('A')[1].disabled,true);
  assert.match(u.compareHint.textContent,/进度已变化/);
  await u.compareRead.onclick();assert.equal(actions('A')[1].disabled,false);
  const next=actions('A')[1].onclick;
  select('b','a');next();
  assert.equal(run('selected'),null);
  assert.equal(u.compareCardA.childElementCount,0);
  assert.equal(run("drafts.has('b')"),false);
});
test('revocation or reselection during fetch discards old responses and controls',async()=>{
  for (const revoke of [true,false]) {
    let done;
    const pending=new Promise(resolve=>{done=resolve;});
    const {ui:u,thread,state,select,run}=await open({other:true,route:r=>
      r.path.endsWith('id=a') ? pending.then(()=>r.result(r.thread)) : null});
    select('a','b');
    const result=u.compareRead.onclick();
    if (revoke) {state.roots.pop();state.threads=[thread];await run('refresh()');}
    else select('b','a');
    done();await result;await settle();
    assert.equal(u.comparePanel.open,!revoke);
    assert.equal(u.compareCardA.childElementCount,0);
    assert.equal(u.compareResults.hidden,true);
    if (revoke) assert.equal(u.compareThreadA.childElementCount,0);
  }
});
test('parallel results can preload the pair without silently reading or sending',async()=>{
  const p=await open({other:true,route:r=>{
    if (r.path==='/api/send')return r.result({status:'accepted',id:r.body.rootId==='r'?'a':'b',requestId:r.body.requestId});
  }});
  const u=p.ui;
  u.comparePanel.close();u.openHub.onclick();u.hubParallel.onclick();
  u.parallelText.value='test';u.parallelRootA.value='r';u.parallelRootB.value='s';
  await u.parallelStart.onclick();await settle();
  assert.equal(u.parallelCompare.hidden,false);
  u.parallelCompare.onclick();
  assert.equal(u.compareThreadA.value,'a');assert.equal(u.compareThreadB.value,'b');
  assert.equal(p.requests.filter(r=>r.body).length,2);
  assert.equal(p.requests.filter(r=>r.path.startsWith('/api/thread?')).length,0);
});
