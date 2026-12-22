import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function adminPermissions(){
  const html=readFileSync(new URL('../admin-v2/index.html',import.meta.url),'utf8');
  const code=readFileSync(new URL('../admin-v2/admin.js',import.meta.url),'utf8');
  const node=()=>({
    items:[],append(...items){this.items.push(...items)},replaceChildren(...items){this.items=items},
    addEventListener(name,fn){this['on'+name]=fn},
    showModal(){this.open=true},close(){this.open=false},
    querySelectorAll(){return this.items.map(row=>row.items[0]).filter(item=>item.checked)}
  });
  const ui=Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],node()]));
  const requests=[];
  const ctx=vm.createContext({document:{createElement:node,getElementById:id=>ui[id]},requests,
    setInterval(){},setTimeout(){},clearTimeout(){},AbortController,fetch:()=>new Promise(()=>{})});
  vm.runInContext(code,ctx);
  const run=script=>vm.runInContext(script,ctx);
  run("statusData={roots:[{id:'r'}]};post=(route,data)=>requests.push({route,data})");
  return {ui,requests,run};
}

test('电脑确认配对和编辑权限分别提交只读选择，重新打开不会沿用上一台设备的选择',async()=>{
  const {ui,requests,run}=adminPermissions();
  run("chooseAccess({id:'new'},true)");
  assert.equal(ui.viewOnly.checked,false);
  ui.viewOnly.checked=true;
  await ui.saveScope.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0])),{route:'decision',data:{id:'new',allow:true,roots:['r'],readOnly:true,desktopRelay:false}});
  run("chooseAccess({id:'other',readOnly:false},false)");
  assert.equal(ui.viewOnly.checked,false);
  run("chooseAccess({id:'new',readOnly:true,scopeVersion:3,roots:['r']},false)");
  assert.equal(ui.viewOnly.checked,true);
  ui.viewOnly.checked=false;
  await ui.saveScope.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(requests[1])),{route:'scope',data:{id:'new',allow:true,roots:['r'],readOnly:false,desktopRelay:false,scopeVersion:3}});
});

test('原会话发送要求电脑单独勾选，配对申请和上次编辑都不能预先授权',async()=>{
  const {ui,requests,run}=adminPermissions();
  run("chooseAccess({id:'new',desktopRelay:true},true)");
  assert.equal(ui.desktopRelay.checked,false);
  assert.equal(ui.desktopRelay.disabled,false);
  ui.desktopRelay.checked=true;
  await ui.saveScope.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0])),{route:'decision',data:{id:'new',allow:true,roots:['r'],readOnly:false,desktopRelay:true}});
  run("chooseAccess({id:'old'},false)");
  assert.equal(ui.desktopRelay.checked,false);
  ui.desktopRelay.checked=true;
  ui.cancelScope.onclick();
  run("chooseAccess({id:'another'},true)");
  assert.equal(ui.desktopRelay.checked,false);
  assert.equal(requests.length,1);
});

test('只读设备不能启用原会话发送，切换到只读后原授权不会自行恢复',async()=>{
  const {ui,requests,run}=adminPermissions();
  run("chooseAccess({id:'x',readOnly:true,desktopRelay:true},false)");
  assert.equal(ui.desktopRelay.disabled,true);
  assert.equal(ui.desktopRelay.checked,false);
  ui.viewOnly.checked=false;ui.viewOnly.onchange();
  assert.equal(ui.desktopRelay.disabled,false);
  assert.equal(ui.desktopRelay.checked,false);
  ui.desktopRelay.checked=true;
  ui.viewOnly.checked=true;ui.viewOnly.onchange();
  assert.equal(ui.desktopRelay.disabled,true);
  assert.equal(ui.desktopRelay.checked,false);
  ui.desktopRelay.checked=true;
  await ui.saveScope.onclick();
  assert.equal(requests[0].data.desktopRelay,false);
});

test('已授权设备显示原会话发送权限，支持重新授权和单独撤回',async()=>{
  const {ui,requests,run}=adminPermissions();
  const access=()=>ui.devices.items[0].items[0].items[2].items;
  run("drawDevices([{id:'x',scopeVersion:7,roots:['r']}])");
  assert.match(access()[1].textContent,/未开启/);
  access()[0].onclick();
  ui.desktopRelay.checked=true;
  await ui.saveScope.onclick();
  run("drawDevices([{id:'x',scopeVersion:8,roots:['r'],desktopRelay:true}])");
  assert.match(access()[1].textContent,/已开启/);
  access()[0].onclick();
  assert.equal(ui.desktopRelay.checked,true);
  ui.desktopRelay.checked=false;
  await ui.saveScope.onclick();
  for(const [index,desktopRelay] of [true,false].entries()){
    assert.deepEqual(JSON.parse(JSON.stringify(requests[index])),{route:'scope',data:{id:'x',allow:true,roots:['r'],readOnly:false,desktopRelay,scopeVersion:7+index}});
  }
  run("drawDevices([{id:'x',scopeVersion:8,roots:['r'],desktopRelay:false}])");
  assert.match(access()[1].textContent,/未开启/);
});

test('只读设备可查看对话和浏览文件，不能发送、审批、排队或上传',async()=>{
  const p=mockPage({search:'?thread=a',route:({path,result})=>{
    if(path.startsWith('/api/browse?'))return result({entries:[]});
  }});
  p.state.readOnly=true;p.state.queue=[];
  p.thread.messages=[{role:'assistant',text:'测试回答'}];
  // Even if a stale response showed owner controls, the device grant wins.
  p.thread.control={mode:'ready',canStop:true,canApprove:true,canSend:true};
  await settle();
  assert.match(p.ui.connection.textContent,/只读/);
  assert(p.ui.useRecipe.hidden && p.ui.useRecipe.disabled);
  assert.equal(p.ui.messages.children[0].children.some(n => n.className?.includes('quoteAnswer')),false);
  p.ui.useRecipe.onclick();
  assert(!p.ui.recipes.open);
  p.ui.exportOpen.onclick();
  assert.match(p.ui.exportPreview.value,/测试回答/);
  p.ui.exportSheet.close();
  assert.equal(p.ui.messages.children.length,1);
  assert(!p.ui.project.disabled);
  assert(p.ui.new.disabled&&p.ui.prompt.readOnly&&p.ui.send.disabled&&p.ui.add.disabled&&p.ui.dictate.disabled);
  assert(p.ui.stop.disabled&&p.ui.deny.disabled&&p.ui.allow.disabled&&p.ui.settings.disabled);
  p.ui.project.onclick();await settle();
  assert(p.ui.browser.open&&p.ui.useDir.hidden);
  assert.match(p.ui.folderHint.textContent,/只读/);
  p.ui.queueToggle.onclick();
  assert(p.ui.enqueue.disabled);
  await p.run("postTask('send',{text:'x'})");
  p.ui.enqueue.onclick();
  assert(!p.requests.some(r=>r.body));
});

test('轮询发现权限转为只读时清空旧草稿、关闭上传入口，解除只读后不恢复旧操作',async()=>{
  const p=mockPage();
  p.state.queue=[];
  await settle();
  p.type('原来的草稿');
  p.ui.add.onclick();
  assert(p.ui.picker.open&&!p.ui.send.disabled);
  p.state.readOnly=true;
  await p.run('refresh()');await settle();
  assert(!p.ui.picker.open&&p.ui.prompt.readOnly&&p.ui.send.disabled);
  assert.equal(p.ui.prompt.value,'');
  p.state.readOnly=false;
  await p.run('refresh()');await settle();
  assert(!p.ui.prompt.readOnly&&!p.ui.add.disabled);
  assert.equal(p.ui.prompt.value,'');
  assert(!p.requests.some(r=>r.body));
});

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
