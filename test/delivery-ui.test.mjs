import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('long Unicode filenames use a versioned preview action, stale cards are replaced without markup',async()=>{
  const p=mockPage({search:'?thread=a',transfer:true});
  const name='项目周报与附件'.repeat(8)+'.docx';
  const message={role:'assistant',text:'已生成',deliveries:[{name,size:2048,token:'file1'}]};
  p.thread.messages=[message];await settle();
  const card=()=>p.ui.messages.children[0].children.find(el=>el.className?.includes('sxDelivery'));
  assert.equal(card().download,name);
  assert.equal(card().href,'/api/file?delivery=file1');
  assert.equal(typeof card().onclick,'function');
  assert.match(card().children.at(-1).textContent,/2 KB · 预览与下载/);
  await p.run("current.messages[0].deliveries=[{error:'文件已移动'}];renderThread(current)");
  assert.equal(card().textContent,'文件已移动');
  assert(!card().href);
});
