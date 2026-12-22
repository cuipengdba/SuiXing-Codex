import assert from 'node:assert/strict';
import test from 'node:test';
import {mockPage,settle} from './mobile-page.mjs';

async function setup(options={},viewer=false) {
  const p=mockPage(options);
  p.state.roots.push({id:'s',name:'Second',desktop:true,path:'Sample'});
  p.state.roots[0].desktop=true;
  p.state.queue=[];
  p.state.readOnly=viewer;
  await settle();
  return p;
}
function choose(p,id) {
  const u=p.ui;
  u.openHub.onclick();u.hubProjects.onclick();
  assert.ok(u.projectsPanel.open);
  u.projectChoice.value=id;u.projectChoice.onchange();
}
async function start(p,id) {
  choose(p,id);
  assert.equal(p.ui.beginProject.disabled,false);
  p.ui.beginProject.onclick();await settle();
  assert.equal(p.run('draft().rootId'),id);
}
async function park(p) {
  p.run("Object.assign(draft(),{dir:'src',files:[{path:'src/mock.txt',name:'mock.txt'}]})");
  p.type('keep original');
  await start(p,'s');
  assert.equal(p.ui.prompt.value,'');
  assert.equal(p.ui.attachments.childElementCount,0);
  p.type('second draft');
}
function original(p) {
  assert.equal(p.ui.prompt.value,'keep original');
  assert.equal(p.run('draft().rootId'),'r');
  assert.equal(p.run('draft().dir'),'src');
  assert.equal(p.run('draft().files[0].path'),'src/mock.txt');
  assert.equal(p.ui.attachments.childElementCount,1);
  assert.equal(p.run("savedProjects.has('r')"),false);
}
test('project workspace filters recent rows and opens scoped tasks and conversations',async()=>{
  const p=await setup(),u=p.ui;
  choose(p,'r');
  assert.equal(u.projectThreads.children[0].tag,'button');
  const stale=u.projectThreads.children[0].onclick;
  u.projectChoice.value='s';u.projectChoice.onchange();
  assert.equal(u.projectThreads.children[0].tag,'p');
  assert.equal(u.projectAll.disabled,true);
  stale();assert.ok(u.projectsPanel.open);
  u.projectBoard.onclick();
  assert.equal(u.boardRoot.value,'s');u.taskBoard.close();
  choose(p,'r');u.projectAll.onclick();
  assert.equal(u.filterRoot.value,'r');u.drawer.close();
  choose(p,'r');u.projectThreads.children[0].onclick();await settle();
  assert.equal(p.run('selected'),'a');
  assert.equal(p.requests.some(v=>v.body),false);
});
test('a switch and reload restore the project draft and only its own files',async()=>{
  const p=await setup();await park(p);
  const q=await setup({storage:p.storage});
  assert.equal(q.ui.prompt.value,'second draft');
  await start(q,'r');original(q);
  await start(q,'s');assert.equal(q.ui.prompt.value,'second draft');
  assert.equal(q.run('draft().files.length'),0);
  assert.equal(q.requests.some(v=>v.body),false);
});
test('new after a successful send restores parked primary text and attachments',async()=>{
  const p=await setup({route:({path,state,result,body})=>{
    if(path==='/api/send'){
      state.threads.push({...state.threads[0],source:'phone',id:'b',rootId:'s'});
      return result({id:'b',requestId:body.requestId});
    }
    if(path==='/api/thread?id=b')return result(state.threads[1]);
  }});
  await park(p);
  await p.send();await settle();
  assert.equal(p.run('selected'),'b');
  p.run('switchTo(null)');await settle();original(p);
  original(await setup({storage:p.storage}));
});
test('revoking the visible project restores the other draft and purges old UI and storage',async()=>{
  const p=await setup();await park(p);choose(p,'s');
  p.state.roots.pop();await p.run('refresh()');
  assert.equal(p.ui.projectsPanel.open,false);
  original(p);
  assert.ok(!p.storage.getItem('sx.drafts.v2').includes('second draft'));
});
test('revoking a parked project purges its references, and another device cannot restore them',async()=>{
  const p=await setup();await park(p);
  const other=await setup({scope:'other',storage:{...p.storage,setItem(){}}});
  assert.equal(other.run('savedProjects.size'),0);
  p.state.roots.shift();p.state.threads=[];await p.run('refresh()');
  assert.equal(p.run('savedProjects.size'),0);
  assert.ok(!p.storage.getItem('sx.drafts.v2').includes('mock.txt'));
});
test('pending receipts, failed uploads and viewer mode block new project drafts',async()=>{
  for(const block of ["draft().pending={}", "draft().files=[{uploading:true}]", "draft().files=[{error:true}]"]){
    const p=await setup();p.run(block);choose(p,'s');
    assert.equal(p.ui.beginProject.disabled,true);
    p.ui.beginProject.onclick();assert.equal(p.run('draft().rootId'),'r');
  }
  const p=await setup({},true);choose(p,'s');
  assert.equal(p.ui.beginProject.hidden,true);
  p.ui.beginProject.onclick();assert.equal(p.run('draft().rootId'),'r');
});
test('a reused project identifier with a changed folder cannot restore a parked or active draft',async()=>{
  const p=await setup();
  p.state.roots[0].path='Original';await p.run('refresh()');await park(p);
  const q=mockPage({storage:p.storage});
  q.state.roots[0].path='Changed';
  q.state.roots.push({id:'s',name:'Other',desktop:true,path:'Replacement'});
  await settle();
  assert.equal(q.ui.prompt.value,'');
  assert.equal(q.run('savedProjects.size'),0);
  assert.ok(!q.storage.getItem('sx.drafts.v2').includes('mock.txt'));
});
