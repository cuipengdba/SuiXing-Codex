import assert from 'node:assert/strict';
import test from 'node:test';
import {mockPage,settle} from './mobile-page.mjs';

function page(options={}) {
  const p=mockPage({search:'?thread=a',...options});
  p.thread.messages=[{role:'user',at:1,text:'开头'},{role:'assistant',at:2,text:'旧回答'}];
  return p;
}
function leave(p) {
  p.browser.document.hidden=true; p.browser.document.onvisibilitychange();
}
async function resume(p) {
  p.browser.document.hidden=false; p.browser.document.onvisibilitychange(); await settle();
}
test('离开两轮后定位首条未读，摘要分别跳到两条新回答、文件和待答问题',async()=>{
  const p=page();await settle();const u=p.ui;
  p.type('还没发');leave(p);
  p.thread.messages.push({role:'user',text:'重复',at:3},{role:'assistant',text:'重复回答',at:4},
    {role:'user',text:'重复',at:5},{role:'assistant',text:'重复回答',at:6});
  p.thread.changes=[{id:'c',path:'检查.txt',kind:'update',available:true}];
  p.thread.question={id:'q',expires:Date.now()+60000,items:[{text:'问题'}]};
  p.thread.control={mode:'local',canAnswer:true,canSend:false};
  await resume(p);
  assert.equal(u.messages.children[2].dataset.arrival,'上次离开后新增');
  assert.equal(u.messages.children[2].scrolled,1);
  const [answers,files,questions]=u.arrivalLinks.children;
  assert.equal(answers.textContent,'2 条回答');answers.onclick();answers.onclick();
  assert.equal(u.messages.children[3].scrolled,1);assert.equal(u.messages.children[5].scrolled,1);
  files.onclick();assert.equal(u.changedFiles.children[0].scrolled,1);
  questions.onclick();assert.equal(u.openQuestions.scrolled,1);
  assert(!u.questionSheet.open && !u.review.open);
  assert.equal(u.prompt.value,'还没发');
  assert(!p.storage.getItem('sx.reading.v1').includes('重复回答'));
  assert(!p.storage.getItem('sx.reading.v1').includes('检查.txt'));
  u.recoveryClose.onclick();assert(u.recovery.hidden && u.arrivalLinks.hidden);
  assert.equal(u.messages.children[2].dataset.arrival,undefined);
  assert(!p.requests.some(r=>r.body));
});
test('向上阅读时锁屏和长回答变化保留位置，点首条再跳转，审批仅定位',async()=>{
  const p=page(); await settle();const u=p.ui;
  Object.assign(u.scroll,{scrollTop:149,scrollHeight:3000,clientHeight:400});
  leave(p);p.thread.messages[1].text+='补充'.repeat(500);
  await resume(p);
  assert.match(u.recoveryText.textContent,/回答已更新/);
  assert.equal(u.scroll.scrollTop,149);assert(!u.messages.children[1].scrolled);
  p.thread.messages[1].text+='追加';
  p.thread.control={mode:'local',canApprove:true,canSend:false};
  p.thread.approval={id:'a1',expires:Date.now()+60000};
  await p.run('refresh()');
  assert.equal(u.scroll.scrollTop,149);
  u.recoveryJump.onclick();assert.equal(u.messages.children[1].scrolled,1);
  u.arrivalLinks.children.at(-1).onclick();assert.equal(u.approval.scrolled,1);
  assert(!p.requests.some(r=>r.body));
});
test('滚动历史窗口仅计入能核对的新增内容，旧跳转入口不跨会话或授权',async()=>{
  const p=page();await settle(); leave(p);
  p.thread.messages.shift();p.thread.messages.push({role:'assistant',text:'新回答',at:3});
  await resume(p);
  const node=p.ui.messages.children[1],btn=p.ui.arrivalLinks.children[0];
  assert.equal(btn.textContent,'1 条回答');
  const old=node.scrolled;
  p.ui.new.onclick();await settle();btn.onclick();
  assert.equal(node.scrolled,old);assert(p.ui.arrivalLinks.hidden);
  assert.equal(p.ui.arrivalLinks.childElementCount,0);
  p.state.draftScope='changed';await p.run('refresh()');await settle();
  assert.equal(p.run('readingNotice'),null);
  assert(!p.requests.some(r=>r.body));
});
test('缺少进度事件或确切模型时只显示同步依据，不把草稿偏好当作本轮模型',async()=>{
  const p=page();p.thread.progress='';
  p.state.models=[{id:'chosen',name:'输入框所选'},{id:'real',name:'已核实'}];
  p.thread.model='chosen';await settle();
  const u=p.ui;
  assert.match(u.step.textContent,/暂无进度事件/);
  assert.match(u.turnEvidence.textContent,/上次同步/);
  assert(!u.turnEvidence.textContent.includes('输入框所选'));
  p.thread.turnReport={phase:'running',model:'real',modelSource:'turn'};
  await p.run('refresh()');
  assert.match(u.turnEvidence.textContent,/本轮模型.*已核实/);
  assert.match(u.step.textContent,/执行中/);
  p.thread.turnReport.modelSource='thread';await p.run('refresh()');
  assert.match(u.turnEvidence.textContent,/电脑记录的会话模型/);
  p.thread.turnReport.model='unknown';await p.run('refresh()');
  assert.match(u.turnEvidence.textContent,/上次同步/);
  assert(!u.turnEvidence.textContent.includes('已核实'));
});
