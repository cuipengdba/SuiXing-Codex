import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';
function pages(opts={}){
  const p=mockPage({...opts,route:({path,state,result})=>{
    if (path.startsWith('/api/thread?id=b'))return result(state.threads[1]);
  }});
  p.thread.title='甲';p.state.threads.push({...p.thread,id:'b',title:'乙'});return p;
}
test('跨会话切换保留草稿，固定后刷新可见，移除入口不删除历史',async()=>{
  const p=pages({search:'?thread=a'});await settle();
  p.type('草稿甲');p.run('switchTo("b")');await settle();p.type('草稿乙');
  const u=p.ui;
  assert.equal(u.quickChats.children.length,2);
  u.quickChats.children[1].onclick();await settle();
  assert.equal(u.prompt.value,'草稿甲');
  u.manageChats.onclick();u.tabRows.children[0].children[1].onclick();
  u.clearTabs.onclick();assert.equal(p.run('openChats.length'),1);
  assert.equal(p.state.threads.length,2);assert.equal(p.run('drafts.get("b").text'),'草稿乙');
  const q=pages({storage:p.storage});await settle();assert(q.run('openChats[0].pin'));
  assert(!p.requests.some(r=>r.body));
});
test('撤权时标签及弹窗清空，旧入口不能跳回原线程',async()=>{
  const p=pages({search:'?thread=a'});await settle();
  p.ui.manageChats.onclick();
  const old=p.ui.quickChats.children[0];
  p.state.roots=[];p.state.threads=[];await p.run('refresh()');old.onclick();
  assert.equal(p.run('selected'),null);
  assert(!p.ui.quickChats.children.length && !p.ui.tabRows.children.length);
});
