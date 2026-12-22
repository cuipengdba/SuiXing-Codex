import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('pending requests survive mark read and do not send or approve',async()=>{
 const p=mockPage(),u=p.ui;
 Object.assign(p.thread,{status:'approval',decision:'answer'});
 p.state.threads.push({...p.thread,id:'b',status:'error',decision:undefined});
 await settle();u.hubInbox.onclick();
 assert.equal(u.inboxRows.childElementCount,2);
 u.inboxAll.onclick();
 assert.equal(u.inboxRows.childElementCount,1);
 assert.equal(u.inboxRows.children[0].children[1].textContent,'待回答');
 const stale=u.inboxRows.children[0].onclick;
 p.state.roots=[];p.state.threads=[];await p.run('refresh()');stale();
 assert(!p.ui.inbox.open);assert(!p.requests.some(q=>q.body));
});
test('finished task survives a reload until read, scoped to device',async()=>{
 const p=mockPage();p.thread.status='running';await settle();
 p.thread.status='idle';await p.run('refresh()');
 assert.equal(p.ui.attentionCount.textContent,'1');
 const q=mockPage({storage:p.storage});await settle();
 q.ui.attention.onclick();assert.equal(q.ui.inboxRows.childElementCount,1);
 q.ui.inboxRows.children[0].onclick();await settle();
 assert(q.ui.attention.hidden);assert.equal(q.run('selected'),'a');
});
test('locked writer returns draft to phone, confirmed branch preserves original text without sending',async()=>{
 const p=mockPage({search:'?thread=a',route:({path,result,body,thread,state})=>{
   if(path==='/api/send'){
     thread.control.writerBusy=true;
     return result({error:'occupied'},423);
   }
   if(path==='/api/fork'){
     state.threads.push({...thread,id:'b',forked:true,control:{mode:'ready',canSend:true}});
     return result({id:'b',requestId:body.requestId,status:'accepted'});
   }
   if(path==='/api/thread?id=b')return result(state.threads[1]);
 }});
 p.thread.control={mode:'ready',canSend:true};
 await settle();p.type('keep');p.send();await settle();
 assert.equal(p.ui.prompt.value,'keep');assert.equal(p.ui.controlBadge.textContent,'原对话占用');
 assert(!p.ui.continueBranch.hidden&&!p.ui.continueBranch.disabled);
 await p.ui.continueBranch.onclick();await settle();
 assert.equal(p.run('selected'),'b');assert.equal(p.ui.prompt.value,'keep');
 assert.equal(p.run('drafts.get("a").text'),'keep');
 assert.deepEqual(p.requests.filter(q=>q.body).map(q=>q.path),['/api/send','/api/fork']);
});

test('live version and timeline update from service data and clear after switching',async()=>{
 const p=mockPage({search:'?thread=a'});p.state.appVersion='7.8.9';
 p.thread.timeline={events:[{at:1000,label:'阶段'}]};await settle();
 p.ui.openHub.onclick();assert.equal(p.ui.phoneVersion.textContent,'v7.8.9');
 p.ui.hubTimeline.onclick();assert.equal(p.ui.traceRows.childElementCount,1);
 p.thread.timeline.events.push({at:2000,label:'结束'});await p.run('refresh()');
 assert.equal(p.ui.traceRows.children[0].children[1].textContent,'结束');
 p.ui.new.onclick();await settle();assert.equal(p.ui.traceRows.childElementCount,0);
});
