import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('工作台连到查找、任务、交接和偏好，导航不发指令',async()=>{
  const p=mockPage({search:'?thread=a'});p.thread.title='示例';
  p.thread.messages=[{role:'assistant',text:'回复'}];
  await settle();
  const {ui}=p;
  p.type('草稿内容保留');ui.openHub.onclick();
  assert.equal(ui.hubProject.textContent,'Test');
  assert.equal(ui.hubThread.textContent,'示例');
  assert.equal(ui.hubDrafts.children.length,1);
  ui.hubFind.onclick();assert(!ui.findBar.hidden);ui.findClose.onclick();
  for (const [btn,to] of [['Board','taskBoard'],['Export','exportSheet'],['Display','displayOptions'],['Prompts','recipes'],['Voice','voiceOptions']]){
    ui.openHub.onclick();ui['hub'+btn].onclick();
    assert(!ui.hub.open && ui[to].open,to);
    ui[to].close();
  }
  assert.equal(ui.prompt.value,'草稿内容保留');
  assert(!p.requests.some(r=>r.body));
});
test('工作台可跳转已授权草稿，取消授权后不保留项目名或草稿入口',async()=>{
  const p=mockPage();await settle();
  p.type('草稿甲');p.run('switchTo("a")');await settle();
  p.type('草稿乙');p.ui.openHub.onclick();
  assert.equal(p.ui.hubDrafts.children.length,2);
  p.ui.hubDrafts.children[0].onclick();await settle();
  assert.equal(p.ui.prompt.value,'草稿甲');
  p.ui.openHub.onclick();p.state.roots=[];p.state.threads=[];await p.run('refresh()');
  assert(!p.ui.hub.open);
  assert.equal(p.ui.hubDrafts.children.length,0);
  assert.equal(p.ui.hubProject.textContent,'');
  assert(!p.requests.some(r=>r.body));
});
test('只读工作台允许查看但不开放指令与模型入口',async()=>{
  const p=mockPage({search:'?thread=a'});p.state.readOnly=true;
  await settle();p.ui.openHub.onclick();
  assert.match(p.ui.hubStatus.textContent,/只读/);
  assert(p.ui.hubPrompts.hidden&&p.ui.hubModel.hidden);
  p.ui.hubPrompts.onclick();p.ui.hubModel.onclick();
  assert(p.ui.hub.open&&!p.ui.recipes.open&&!p.ui.models.open);
  assert(!p.ui.hubFiles.disabled&&!p.ui.hubExport.disabled);
});
