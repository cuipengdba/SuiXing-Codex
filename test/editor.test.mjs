import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';
test('原提问可追加编辑，取消和超长指令不会覆盖原有草稿',async()=>{
  const p=mockPage({search:'?thread=a'});p.thread.messages=[{role:'user',text:'旧问题'}];await settle();
  const u=p.ui;p.type('新要求');
  u.messages.children[0].children.find(x=>x.className==='reuseQuestion').onclick();
  assert.equal(u.editorText.value,'新要求\n\n旧问题');
  u.draftEditor.close(); assert.equal(u.prompt.value,'新要求');
  u.expandPrompt.onclick(); u.editorText.value='x'.repeat(16001);u.editorText.oninput();
  assert(u.editorApply.disabled);u.editorApply.onclick();assert.equal(u.prompt.value,'新要求');
  u.editorText.value='A\nB';u.editorText.selectionStart=0;u.editorText.selectionEnd=3;
  u.insertChecklist.onclick();u.editorApply.onclick();
  assert.equal(u.prompt.value,'- [ ] A\n- [ ] B');
  assert.equal(p.thread.messages[0].text,'旧问题');assert(!p.requests.some(r=>r.body));
});
test('编辑器绑定原对话且拒绝覆盖变化后的输入',async()=>{
  const p=mockPage({search:'?thread=a'});await settle();const u=p.ui;
  p.type('内容');u.expandPrompt.onclick();u.insertCode.onclick();
  assert(u.editorText.value.includes('\x60\x60\x60'));
  p.type('已更新');u.editorApply.onclick();assert.equal(u.prompt.value,'已更新');
  p.run('switchTo(null)');await settle();
  assert.equal(u.editorText.value,'');assert(!u.draftEditor.open);
});
