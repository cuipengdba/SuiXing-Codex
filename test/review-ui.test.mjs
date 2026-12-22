import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

const change={id:'c',kind:'update',path:'demo.txt',available:true};
function pending(route){
  const p=mockPage({search:'?thread=a',route});
  p.thread.control={mode:'local',canSend:false,canStop:true,canApprove:true};
  p.thread.status='approval';
  p.thread.approval={id:'req1',kind:'file',changes:[change],cwd:'project',risk:'核对文件',expires:Date.now()+60000,canAccept:true};
  p.thread.changes=[change];
  return p;
}

test('diff 按需分段加载，区分前后内容且仅绘制文本，审批变化后清空',async()=>{
  const {thread,ui,run,requests}=pending(({path,result})=>{
    if (path==='/api/diff?id=a&changeId=c&offset=0') return result({...change,text:'@@ -1 +1 @@\n-old\n+<b>new</b>',nextOffset:32});
    if (path==='/api/diff?id=a&changeId=c&offset=32') return result({...change,text:'+end\u202e',nextOffset:null});
  });
  await settle();
  assert(!requests.some(r=>r.path.startsWith('/api/diff')));
  assert.equal(ui.approvalRisk.textContent,'核对文件');
  assert.match(ui.approvalDir.textContent,/project/);
  assert(ui.changeSummary.hidden);
  ui.approvalFiles.children[0].onclick();await settle();
  const lines=()=>ui.diffBody.children.map(n=>n.textContent).join('\n');
  assert.match(lines(),/-old\n\+<b>new<\/b>/);
  ui.reviewBefore.onclick();assert(!lines().includes('new'));
  ui.reviewAfter.onclick();assert(!lines().includes('old'));
  ui.nextDiff.onclick();await settle();assert.equal(lines(),'+end\\u202e');
  assert(ui.nextDiff.disabled && !ui.prevDiff.disabled);
  thread.approval=null;thread.control.canApprove=false;
  await run('refresh()');
  assert(!ui.review.open && ui.approval.hidden && !ui.changeSummary.hidden);
  assert.equal(lines(),'');
});
test('审批过期、内容不完整或手势落在另一条确认请求时阻止批准',async()=>{
  const {thread,ui,run,requests}=pending(({path,result})=>path==='/api/approve'?result({ok:true}):null);
  await settle();
  ui.allow.onpointerdown();
  thread.approval.id='req2';
  await run('refresh()');
  ui.allow.onclick();
  assert.match(ui.toast.textContent,/重新核对/);
  thread.approval.expires=Date.now()-2000;
  await run('refresh()');ui.allow.onclick();ui.deny.onclick();
  assert(ui.allow.disabled && ui.deny.disabled);
  thread.approval.expires=Date.now()+100000;
  thread.approval.canAccept=false;
  await run('refresh()');ui.allow.onclick();
  assert(ui.allow.disabled && !ui.deny.disabled);
  assert(!requests.some(r=>r.body));
  ui.deny.onclick();await settle();
  const sent=requests.filter(r=>r.body);
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].body,{id:'a',approvalId:'req2',allow:false});
  assert.match(ui.toast.textContent,/已拒绝/);
});
