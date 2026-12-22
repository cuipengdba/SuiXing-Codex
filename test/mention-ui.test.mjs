import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

const main={name:'main.ts',path:'work/main.ts',size:1024};
const dir={name:'src',path:'work/src',isDir:true};
const nested={name:'示例 1.ts',path:'work/src/示例 1.ts',size:128};
function page({rows=[main,dir],view=false}={}){
  const p=mockPage({search:'?thread=a',route:({path,result})=>{
    if(!path.startsWith('/api/browse?'))return;
    const active=new URL(path,'https://example.org').searchParams.get('dir');
    assert(['work','work/src'].includes(active));
    return result({entries:active==='work'?rows:[nested]});
  }});
  p.thread.dir='work';p.state.readOnly=view;
  return p;
}
test('引用条仅响应末尾 @，搜索词留在手机，取消不改变输入和附件',async()=>{
  const p=page();await settle();
  for(const s of ['user@example.org','demo@abc','@test value','@../secret']){
    p.type(s);assert(p.ui.mentionOffer.hidden);
  }
  p.type('查看@main');assert(!p.ui.mentionOffer.hidden);
  p.ui.mentionDismiss.onclick();assert(p.ui.mentionOffer.hidden);
  p.type('查看@ma');assert(!p.ui.mentionOffer.hidden);
  assert(!p.requests.some(r=>r.path.startsWith('/api/browse?')));
  p.ui.mentionPick.onclick();await settle();
  assert.equal(p.ui.fileQuery.value,'ma');
  assert.equal(p.ui.entries.children.length,1);
  assert(!p.requests.some(r=>r.path.includes('ma')));
  p.ui.browser.close();
  assert.equal(p.ui.prompt.value,'查看@ma');
  assert.equal(p.ui.attachments.children.length,0);
  assert.equal(p.ui.fileQuery.value,'');
  assert(!p.requests.some(r=>r.body));
});
test('引用只在工作目录内选择，子路径带空格用引号，重复引用不重复附加',async()=>{
  const p=page();await settle();
  const {ui}=p;p.type('请看 @');
  ui.mentionPick.onclick();await settle();
  assert(ui.root.disabled && ui.up.disabled && ui.useDir.hidden);
  const n=p.requests.length;
  ui.up.onclick();ui.root.onchange();await p.run('goTo("work2")');await p.run('goTo("work/../work2")');
  assert.equal(p.requests.length,n);
  ui.entries.children[1].children[0].onclick();await settle();
  assert(!ui.up.disabled);
  ui.entries.children[0].children[0].onclick();
  assert.equal(ui.prompt.value,'请看 @"src/示例 1.ts" ');
  assert.equal(p.run('draft().files[0].path'),nested.path);
  assert(!ui.browser.open);
  ui.mentionFromPicker.onclick();await settle();
  ui.entries.children[1].children[0].onclick();await settle();
  ui.entries.children[0].children[0].onclick();
  assert.equal(ui.prompt.value,'请看 @"src/示例 1.ts" @"src/示例 1.ts" ');
  assert.equal(ui.attachments.children.length,1);
  assert(!p.requests.some(r=>r.body));
});
test('异常路径不展示，旧文件行不能写入切换后的草稿，撤权清理内容',async()=>{
  const p=page({rows:[
    main,{...main,path:'work2/main.ts'},{...main,path:'work/../policies.ts',name:'../policies.ts'},
    {name:'..',path:'work/..',isDir:true},{name:'x\\y',path:'work/x\\y',size:3}
  ]});await settle();p.type('@');
  p.ui.mentionPick.onclick();await settle();
  assert.equal(p.ui.entries.children.length,1);
  const stale=p.ui.entries.children[0].children[0].onclick;
  p.ui.new.onclick();await settle();p.type('新对话');
  stale();
  assert.equal(p.ui.prompt.value,'新对话');
  assert.equal(p.ui.attachments.children.length,0);
  p.run('switchTo("a")');await settle();
  p.ui.mentionPick.onclick();await settle();
  p.state.roots=[];p.state.threads=[];await p.run('refresh()');
  assert(!p.ui.browser.open && p.ui.mentionOffer.hidden);
  assert.equal(p.run('mention'),null);
  assert.equal(p.ui.entries.children.length,0);
  assert.equal(p.ui.mentionTerm.textContent,'');
});
test('只读、待回执、超限文件及过长的草稿不能通过引用修改附件',async()=>{
  const viewer=page({view:true});await settle();
  viewer.ui.mentionFromPicker.onclick();assert(!viewer.ui.browser.open);
  const p=page({rows:[{...main,size:51*1024*1024},nested]});await settle();
  p.type('@');p.ui.mentionPick.onclick();await settle();
  p.ui.entries.children[0].children[0].onclick();
  assert.equal(p.ui.prompt.value,'@');assert.equal(p.ui.attachments.children.length,0);
  p.run('draft().pending={};controls()');
  assert(p.ui.mentionOffer.hidden && !p.ui.browser.open);
  const q=page();await settle();
  q.type('x'.repeat(15995)+' @m');
  q.ui.mentionPick.onclick();await settle();
  q.ui.entries.children[0].children[0].onclick();
  assert.equal(q.ui.prompt.value.length,15998);
  assert.equal(q.ui.attachments.children.length,0);
});
