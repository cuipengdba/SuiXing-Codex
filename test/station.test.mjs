import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';
function match(p,text){
 const list=p.ui.stationRows.children.flatMap(row=>row.children);
 return list.find(b=>b.children?.[1]?.children[0]?.textContent===text);
}
test('station only navigates and keeps the draft on switching projects',async()=>{
 const p=mockPage();p.state.roots.push({id:'next',name:'Next'});await settle();
 p.type('原稿');
 p.ui.welcomeStation.onclick();p.ui.stationQuery.value='next';p.ui.stationQuery.oninput();
 match(p,'Next').onclick();
 assert.equal(p.ui.projectChoice.value,'next');
 assert.equal(p.ui.prompt.value,'原稿');
 assert(!p.requests.some(r=>r.body));
});
test('station protects stale navigation and clears names on revocation',async()=>{
 const p=mockPage();p.thread.title='Example';await settle();
 p.ui.welcomeStation.onclick();
 const late=match(p,'Example').onclick;
 p.state.threads=[];p.state.roots=[];await p.run('refresh()');late();
 assert(!p.ui.station.open);assert.equal(p.ui.stationRows.childElementCount,0);
 assert.equal(p.run('selected'),null);
});
test('wide read-only sidebar follows the service and hides editing actions',async()=>{
 const p=mockPage({windowProps:{matchMedia:()=>({matches:true})}});
 p.state.appVersion='4.0.0';p.state.readOnly=true;await settle();
 assert(p.ui.railRows.childElementCount);assert.equal(p.ui.railVersion.textContent,'v4.0.0');
 p.ui.welcomeStation.onclick();assert(!match(p,'新建对话')&&!match(p,'并行试方案'));
 match(p,'任务总览').onclick();assert(p.ui.taskBoard.open);
});
