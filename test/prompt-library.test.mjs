import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('引用回答和指令只追加到草稿。未确认回执时拒绝插入',async()=>{
  const p=mockPage({search:'?thread=a'});
  p.thread.messages=[{role:'assistant',text:'答复\n示例'}];
  await settle();
  p.type('原文');
  const btn=p.ui.messages.children[0].children.find(b=>b.className.includes('quoteAnswer'));
  btn.onclick();
  assert.equal(p.ui.prompt.value,'原文\n> 答复\n> 示例\n\n');
  p.run('draft().pending={};appendPrompt("禁止")');
  assert.ok(!p.ui.prompt.value.includes('禁止'));
  assert.equal(p.requests.filter(r=>r.path==='/api/send').length,0);
});
test('常用指令按项目与标签页保存，主动删除和授权变更生效',async()=>{
  const p=mockPage();
  await settle();
  p.type('我的常用指令');
  p.ui.useRecipe.onclick();p.ui.saveRecipe.onclick();
  const q=mockPage({storage:p.storage});await settle();
  q.type('下一步');q.ui.useRecipe.onclick();
  q.ui.recipeRows.children[0].children[0].onclick();
  assert.equal(q.ui.prompt.value,'下一步\n我的常用指令');
  q.ui.useRecipe.onclick();q.ui.recipeRows.children[0].children[1].onclick();
  assert.equal(q.run('recipes.length'),0);
  q.ui.saveRecipe.onclick();
  assert.equal(q.run('recipes.length'),1);
  q.run('clearRecipes(new Set(["r"]))');
  assert.equal(q.run('recipes.length'),0);
  const other=mockPage({storage:p.storage,scope:'other'});await settle();
  assert.equal(other.run('recipes.length'),0);
});
