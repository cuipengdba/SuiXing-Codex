import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('斜杠选模型、任务和搜索只导航，不会提交或排队',async()=>{
  const p=mockPage({search:'?thread=a'});p.state.queue=[];await settle();
  const u=p.ui;
  p.type('/mo');assert.equal(u.slashList.children.length,1);assert(u.send.disabled);
  p.send();p.run("submitDraft('queue')");
  u.prompt.onkeydown({key:'Enter',preventDefault(){}});
  assert(u.models.open && u.slashBox.hidden);assert.equal(u.prompt.value,'');
  u.models.close();
  p.type('/任务');u.slashList.children[0].onclick();assert(u.taskBoard.open);
  u.taskBoard.close();
  p.type('/find');u.slashList.children[0].onclick();assert(!u.findBar.hidden);
  assert(!p.requests.some(r=>r.body));
});
test('取消命令不执行，绝对路径和含正文的草稿保持普通输入',async()=>{
  const p=mockPage();await settle();const u=p.ui;
  p.type('/');u.prompt.onkeydown({key:'ArrowDown',preventDefault(){}});
  assert.equal(u.slashList.children[1].getAttribute('aria-selected'),'true');
  u.prompt.onkeydown({key:'Escape',preventDefault(){}});
  assert(u.slashBox.hidden && !u.prompt.value);
  p.type('/usr/bin/test');assert(!u.send.disabled);
  u.slashOpen.onclick();assert(u.hub.open);assert.equal(u.prompt.value,'/usr/bin/test');
  u.hub.close();p.type('/model 请解释');assert(!u.send.disabled);
  p.type('/find');assert(u.send.disabled && !u.slashList.children.length);
  p.run("authorizeView('login')");assert(u.slashBox.hidden && !u.slashList.children.length);
});
