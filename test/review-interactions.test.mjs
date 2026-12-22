import test from 'node:test';
import assert from 'node:assert/strict';
import {Review} from '../review.mjs';
import {mockPage,settle} from './mobile-page.mjs';

function patch(diff,kind='update'){
  const workspace=process.cwd();
  const review=new Review({workspace,rootId:'r'},{cwd:()=>workspace,file:()=>true});
  review.update('demo',[{path:'demo.md',kind:{type:kind},diff}]);
  const [change]=review.list();
  return {change,read:offset=>review.read(change.id,offset)};
}
function page(diff,viewer=false) {
  const {change,read}=patch(diff);
  const p=mockPage({search:'?thread=a',route:({path,result})=>{
    if(path.startsWith('/api/diff?'))return result(read(new URL(path,'https://localhost').searchParams.get('offset')));
  }});
  p.state.readOnly=viewer;
  p.thread.control={mode:'local',canSend:true,canApprove:true};
  p.thread.changes=[change];
  return p;
}
const source='--- original\n+++ next\n@@ -7,2 +8,2 @@\n context\n--- example\n+++ heading\n@@ -20 +21 @@\n-previous\n+now\n';
test('文件增删统计排除文件头，单独下载差异时才返回块和分页索引',()=>{
  const {change,read}=patch(source);
  assert.deepEqual(change.stats,{added:2,removed:2,sections:2});
  assert.equal(change.text,undefined);
  assert.equal(change.index,undefined);
  assert.deepEqual(read(0).hunks.map(h=>h.after),[8,21]);
  assert.equal(patch('first\nsecond\n','add').change.stats.added,2);
  assert.equal(patch('first\nsecond\n','delete').change.stats.removed,2);
  assert.equal(patch(source.repeat(400)).read(0).hunks.length,200);
});
test('长行跨段后沿用真实正负标记和编号，可以直接定位下一段中的变更块',async()=>{
  const p=page('@@ -3 +12,2 @@\n+'+'x'.repeat(11984)+'-not-a-removal\n+next\n@@ -31 +46 @@\n+last');
  await settle();p.ui.changedFiles.children[0].onclick();await settle();
  const jump=p.ui.diffJump;
  jump.value=jump.children[2].value;
  jump.onchange();await settle();
  assert.equal(p.ui.diffPage.textContent,'第 2 段');
  assert.match(p.ui.diffBody.children[0].className,/diffAdd/);
  assert.equal(p.ui.diffBody.children[0].dataset.number,'12');
  assert.equal(p.ui.diffBody.children[1].dataset.number,'13');
  assert.match(p.ui.diffBody.children[2].className,/hunkFocus/);
  assert.equal(p.ui.diffBody.children[3].dataset.number,'46');
});
test('在审阅期间写意见只追加到草稿，不替用户发送或批准',async()=>{
  const p=page(source);
  p.thread.approval={id:'grant',kind:'file',changes:p.thread.changes,expires:Date.now()+180000,canAccept:true};
  await settle();p.type('原有内容');
  const {ui}=p;
  ui.approvalFiles.children[0].onclick();await settle();
  assert.equal(ui.diffStats.textContent,'+2  −2');
  const line=ui.diffBody.children.find(n=>n.textContent==='--- example');
  assert.equal(line.dataset.number,'8');
  line.onclick();
  assert.equal(ui.diffTarget.textContent,'改动前第 8 行');
  ui.diffComment.value='请解释这次删除。';
  ui.addComment.onclick();
  assert.equal(ui.prompt.value,'原有内容\n审阅「demo.md」改动前第 8 行\n请解释这次删除。');
  assert(!ui.review.open && !ui.approval.hidden);
  assert(!p.requests.some(r=>r.body));
});
test('只读时没有选行操作，过期或已撤销的改动不能加入草稿',async()=>{
  const viewer=page(source,true);
  await settle();viewer.ui.changedFiles.children[0].onclick();await settle();
  assert(!viewer.ui.diffBody.children.some(n=>n.onclick));
  const p=page(source);await settle();
  const {ui}=p;
  ui.changedFiles.children[0].onclick();await settle();
  ui.diffBody.children.at(-1).onclick();
  ui.diffComment.value='新意见';
  p.thread.changes=[];await p.run('refresh()');
  ui.addComment.onclick();
  assert.equal(ui.prompt.value,'');
  assert.equal(ui.diffComment.value,'');
  assert(!ui.review.open);
  assert(!p.requests.some(r=>r.body));
});

test('collect comments and append in order without sending or approving',async()=>{
  const p=page(source);await settle();const u=p.ui;p.type('已有内容');
  u.changedFiles.children[0].onclick();await settle();
  for(const [line,note] of [['--- example','查原件'],['+now','查新行']]){
    u.diffBody.children.find(n=>n.textContent===line).onclick();u.diffComment.value=note;u.holdComment.onclick();
  }
  u.showBatch.onclick();assert.equal(u.batchRows.childElementCount,2);
  u.applyBatch.onclick();
  assert.match(u.prompt.value,/已有内容[\s\S]*第 8 行[\s\S]*查原件[\s\S]*第 21 行[\s\S]*查新行/);
  assert(!p.requests.some(r=>r.body));assert(!u.batchPanel.open);
});
test('stale reviews cannot be added after the change disappears',async()=>{
  const p=page(source);await settle();const u=p.ui;
  u.changedFiles.children[0].onclick();await settle();
  u.diffBody.children.find(n=>n.textContent==='+now').onclick();u.diffComment.value='查新行';u.holdComment.onclick();
  u.review.close();u.hubBatch.onclick();assert(u.batchPanel.open);
  p.thread.changes=[];await p.run('refresh()');u.applyBatch.onclick();
  assert.equal(u.prompt.value,'');assert(u.applyBatch.disabled);
  u.batchRows.children[0].children[2].onclick();assert(!u.batchPanel.open);
});
