import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

const endpoint='/api/desktop-relay',check='/api/desktop-images';
const writes=p=>p.requests.filter(r=>r.body);
const paths=p=>writes(p).map(r=>r.path);
async function phone(files,route,confirm=true){
  const p=mockPage({search:'?thread=a',confirm,route:ctx=>{
    const match=route?.(ctx);
    if(match)return match;
    const {path,body,result}=ctx;
    if(path===check)return result({attachments:body.paths.map(path=>({path,version:'a'.repeat(64)})),total:1200});
    if(path===endpoint)return result({id:'a',requestId:body.requestId,status:'accepted',delivery:'received'});
  }});
  p.state.desktopRelay=true;
  p.state.roots[0].desktop=true;
  p.thread.control={mode:'ready',writerBusy:true,canSend:true};
  await settle();p.type('核对这几个文件');
  p.run('draft().files='+JSON.stringify(files.map(name=>({path:name,name})))+';controls();renderAttachments();saveDrafts()');
  return p;
}
const images=['标注.png','照片.jpeg','界面.webp'];
test('desktop images require a checked preview and confirmation, cancel preserves the entire draft',async()=>{
  const p=await phone(images);
  let prompt='';
  p.browser.confirm=msg=>{prompt=msg;return false};
  assert.match(p.ui.desktopHint.textContent,/3 张图片/);
  assert.match(p.ui.relayReadiness.textContent,/图片直发前须核对/);
  p.send();await settle();
  assert.deepEqual(paths(p),[check]);
  for(const name of images)assert(prompt.includes(name));
  assert.equal(p.ui.attachments.children.length,3);
  assert.equal(p.ui.prompt.value,'核对这几个文件');
  p.browser.confirm=()=>true;
  await p.ui.desktopRelaySend.onclick();await settle();
  assert.deepEqual(paths(p),[check,check,endpoint]);
  assert.deepEqual(writes(p).at(-1).body.attachments,images.map(path=>({path,version:'a'.repeat(64)})));
  assert.equal(p.ui.prompt.value,'');
  assert.equal(p.ui.attachments.children.length,0);
});
test('documents and mixed drafts offer keep, normal send or explicitly confirmed text with retained attachments',async()=>{
  const docs=['文档.docx',...images];
  const p=await phone(docs);
  assert.match(p.ui.relayReadiness.textContent,/附件用普通发送/);
  assert(p.ui.desktopRelaySend.hidden&&!p.ui.relayTextOnly.hidden&&!p.ui.retryOrdinary.hidden);
  p.ui.keepAttachmentDraft.onclick();
  assert.deepEqual(paths(p),[]);
  p.browser.confirm=msg=>{assert.match(msg,/仅发送文字，4 个附件将留在草稿中/);return false};
  await p.ui.relayTextOnly.onclick();
  assert.equal(p.ui.prompt.value,'核对这几个文件');
  assert.equal(p.ui.attachments.children.length,4);
  assert.deepEqual(paths(p),[]);
  p.browser.confirm=()=>true;
  await p.ui.relayTextOnly.onclick();await settle();
  assert.deepEqual(paths(p),[endpoint]);
  assert(!('attachments' in writes(p)[0].body));
  assert.equal(p.ui.prompt.value,'');
  assert.equal(p.ui.attachments.children.length,4);
  const q=await phone(docs,({path,result})=>path==='/api/send'?result({error:'占用'},423):null);
  q.ui.retryOrdinary.onclick();await settle();
  assert.deepEqual(paths(q),['/api/send']);
  assert.deepEqual(writes(q)[0].body.attachments,docs);
  assert.equal(q.ui.attachments.children.length,4);
});
test('stale image preview, changed draft, or rejected image delivery never resends or discards attachments',async()=>{
  for(const issue of ['stale','edited','rejected']){
    const p=await phone(images,({path,result})=>{
      if(issue==='stale'&&path===check)return result({error:'图片不存在'},409);
      if(issue==='rejected'&&path===endpoint)return result({error:'文件已替换'},409);
    });
    if(issue==='edited')p.browser.confirm=()=>{p.run('draft().files[0].path="另一个.png"');return true};
    await p.ui.desktopRelaySend.onclick();await settle();
    assert.deepEqual(paths(p),issue==='rejected'?[check,endpoint]:[check]);
    assert.equal(p.ui.prompt.value,'核对这几个文件');
    assert.equal(p.ui.attachments.children.length,3);
  }
});
