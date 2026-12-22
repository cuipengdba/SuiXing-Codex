import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('未授权任何项目时禁用发送，授权非默认项目后自动绑定，收回后不再显示旧资料',async()=>{
  const p=mockPage();
  p.state.threads=[];p.state.roots=[];p.state.queue=[];
  await settle();
  assert(p.ui.send.disabled && p.ui.prompt.readOnly && p.ui.project.disabled);
  assert.match(p.ui.notice.textContent,/未获准访问/);
  p.state.roots=[{id:'selected',path:'selected',name:'项目甲'}];
  await p.run('refresh()');
  p.type('草稿不可泄露');
  assert.equal(p.run('draft().rootId'),'selected');
  assert(!p.ui.send.disabled);
  p.ui.queueToggle.onclick();
  assert.match(p.ui.enqueueDraft.textContent,/项目甲/);
  p.run("toast('项目甲已上传')");
  assert(!p.ui.toast.hidden);
  p.state.roots=[];await p.run('refresh()');
  assert(p.ui.toast.hidden);
  assert(!p.ui.queueSheet.open && p.ui.send.disabled);
  assert.equal(p.ui.prompt.value,'');
  assert(!p.storage.getItem('sx.drafts.v2').includes('草稿不可泄露'));
  assert(!p.ui.project.title.includes('项目甲'));
});

test('设备失效后清理上次会话、附件和本地草稿',async()=>{
  let rejected=false;
  const p=mockPage({search:'?thread=a',route:({path,result})=>{
    if (rejected && path==='/api/state') return result({},401);
  }});
  p.thread.messages=[{role:'assistant',text:'合成消息'}];
  await settle();
  p.type('示例草稿');
  p.ui.history.onclick();
  rejected=true;
  await p.run('refresh()');
  assert(p.ui.chat.hidden && !p.ui.drawer.open);
  assert.equal(p.ui.prompt.value,'');
  assert.equal(p.ui.messages.children.length,0);
  assert.equal(p.storage.getItem('sx.drafts.v2'),null);
});

test('完成提醒默认关闭，主动开启后仅在状态转变时发通用通知，关闭后停止',async()=>{
  const notices=[];let prompts=0;
  class Notification {
    static permission='default';
    static async requestPermission(){prompts++;return 'granted';}
    constructor(name,opts){notices.push([name,opts]);}
    close(){}
  }
  const p=mockPage({windowProps:{Notification}});p.state.queue=[];
  p.thread.status='running';p.thread.title='私有标题';p.state.roots[0].name='私有项目';
  await settle();
  p.thread.status='idle';await p.run('refresh()');
  assert.equal(prompts,0);assert.equal(notices.length,0);
  p.ui.queueToggle.onclick();await p.ui.notifyTasks.onclick();
  assert.equal(prompts,1);
  p.thread.status='approval';await p.run('refresh()');
  p.thread.status='idle';await p.run('refresh()');await p.run('refresh()');
  assert.equal(notices.length,1);
  assert(!JSON.stringify(notices).includes('私有'));
  await p.ui.notifyTasks.onclick();
  p.thread.status='running';await p.run('refresh()');
  p.thread.status='error';await p.run('refresh()');
  assert.equal(notices.length,1);
});

test('浏览器不支持通知时用页内提醒，撤权不触发完成事件',async()=>{
  const p=mockPage();p.state.queue=[];p.thread.status='running';await settle();
  p.ui.queueToggle.onclick();await p.ui.notifyTasks.onclick();
  assert.equal(p.run('notificationMode'),'page');
  p.thread.status='idle';await p.run('refresh()');
  assert.match(p.ui.toast.textContent,/任务已结束/);
  p.thread.status='running';await p.run('refresh()');
  p.state.roots=[];p.state.threads=[];await p.run('refresh()');
  assert.equal(p.run('notificationMode'),'');
});
