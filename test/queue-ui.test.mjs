import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('已授权项目可筛选、改名收藏和搜索，重新配对与撤权后不显示原名称',async()=>{
  const p=mockPage({search:'?thread=a'});
  p.state.roots.push({id:'b',name:'项目乙'});
  p.state.threads.push({id:'two',rootId:'b',title:'另一个项目'});
  p.thread.title='电脑原名';
  await settle();
  const {ui}=p;
  ui.history.onclick();
  assert.equal(ui.threads.children.length,2);
  ui.filterRoot.value='b';ui.filterRoot.onchange();
  assert.equal(ui.threads.children.length,1);
  ui.filterRoot.value='';ui.filterRoot.onchange();
  ui.threads.children[0].children[1].onclick();
  ui.nickname.value='收藏的项目';
  ui.togglePin.onclick();
  ui.threadEdit.onsubmit({preventDefault(){}});
  assert.equal(ui.title.textContent,'收藏的项目');
  ui.pinnedOnly.onclick();
  assert.equal(ui.threads.children.length,1);
  ui.query.value='电脑原名';ui.query.oninput();
  assert.equal(ui.threads.children.length,1);
  ui.query.value='另一个项目';ui.query.oninput();
  assert.equal(ui.threads.children.length,0);
  const restored=mockPage({storage:p.storage,search:'?thread=a'});
  await settle();
  assert.equal(restored.ui.title.textContent,'收藏的项目');
  const clean=mockPage({storage:p.storage,scope:'different',search:'?thread=a'});
  await settle();
  assert.notEqual(clean.ui.title.textContent,'收藏的项目');
  p.state.threads.shift();p.state.roots.shift();
  await p.run('refresh()');await settle();
  assert(!p.storage.getItem('sx.drafts.v2').includes('收藏的项目'));
  assert(!p.requests.some(r=>r.body));
});

function queuePage(disconnect=false) {
  const p=mockPage({route:({path,body,state,result})=>{
    if (path==='/api/queue') {
      state.queue.push({id:'queued',title:body.text,requestId:body.requestId,status:'waiting',rootId:'r',conflict:'相同目录'});
      if (disconnect) throw Error('offline');
      return result({id:'queued'});
    }
    if (path==='/api/queue-control') {
      if (body.action==='remove') state.queue=[];
      else state.queue[0].status=body.action==='pause'?'paused':'waiting';
      return result({ok:true});
    }
  }});
  p.state.queue=[];
  p.state.limit=1;
  p.thread.status='running';
  return p;
}
test('并行额度满时可明确排队，目录冲突可见，可暂停、恢复和移除',async()=>{
  const {ui,type,requests}=queuePage();
  await settle();
  type('安排到稍后');
  assert(ui.send.disabled);
  ui.queueToggle.onclick();
  assert(!ui.enqueue.disabled);
  ui.enqueue.onclick();ui.enqueue.onclick();await settle();
  const sent=requests.filter(r=>r.body);
  assert.equal(sent.length,1);
  assert.equal(sent[0].path,'/api/queue');
  assert.equal(sent[0].body.text,'安排到稍后');
  assert.match(sent[0].body.requestId,/^[a-f0-9-]{36}$/);
  assert.equal(ui.prompt.value,'');
  assert.equal(ui.queueCount.textContent,'1');
  assert.equal(ui.queueRows.children[0].children[2].textContent,'相同目录');
  const action=label=>ui.queueRows.children[0].children.at(-1).children.find(el=>el.textContent===label).onclick();
  await action('暂停');await action('继续排队');await action('移除');
  assert.deepEqual(requests.filter(r=>r.path==='/api/queue-control').map(r=>r.body.action),['pause','resume','remove']);
  assert.equal(ui.queueCount.textContent,'');
});
test('入队后断网只按编号核实，不重复加入或另发一次',async()=>{
  const {ui,type,requests,run}=queuePage(true);
  await settle();type('入队测试');
  ui.queueToggle.onclick();ui.enqueue.onclick();await settle();
  await run('refresh()');
  assert.equal(ui.prompt.value,'');
  assert.equal(requests.filter(r=>r.body).length,1);
  assert.equal(ui.queueCount.textContent,'1');
});
