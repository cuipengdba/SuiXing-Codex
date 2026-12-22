import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('交接摘要从最后一个问题开始，正文与元数据分离，Markdown 保留为字面量',async()=>{
  const p=mockPage({search:'?thread=a'});
  p.thread.workspace='PRIVATE_PATH';
  p.thread.messages=[{role:'user',text:'之前的问题'},{role:'assistant',text:'上轮回答'},
    {role:'user',text:'当前问题'},{role:'status',text:'隐藏状态'},{role:'assistant',text:'回答\r\n<img src="demo">\n# 伪标题'}];
  await settle();
  p.type('PRIVATE_DRAFT');p.ui.exportOpen.onclick();
  const view=p.ui.exportPreview;
  assert.match(view.value,/当前问题/);
  assert.doesNotMatch(view.value,/之前的问题|上轮回答|PRIVATE|隐藏状态/);
  assert.match(view.value,/\n    <img src="demo">\n    # 伪标题/);
  p.ui.exportMode.value='full';p.ui.exportMode.onchange();
  assert.match(view.value,/之前的问题/);
  assert.doesNotMatch(view.value,/PRIVATE|隐藏状态/);
  assert.equal(p.run('confirmedText()'),view.value);
  p.ui.new.onclick();await settle();
  assert.equal(view.value,'');
  assert.equal(p.run('confirmedText()'),'');
});
test('预览快照不会随刷新偷换内容，撤销后拒绝复制',async()=>{
  const p=mockPage({search:'?thread=a'});
  p.thread.messages=[{role:'assistant',text:'a'.repeat(1500)}];await settle();
  p.ui.exportOpen.onclick();const last=p.ui.exportPreview.value;
  assert.ok(last.includes('节选'));
  p.thread.messages[0].text='new content';
  await p.run('refresh()');
  assert.equal(p.run('confirmedText()'),last);
  p.state.roots=[];p.state.threads=[];await p.run('refresh()');
  assert.equal(p.ui.exportPreview.value,'');
  assert.equal(p.run('confirmedText()'),'');
});
