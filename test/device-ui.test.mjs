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
    get children(){return this.items},
    setAttribute(name,value){this[name]=value},getAttribute(name){return this[name]},removeAttribute(name){delete this[name]},
    showModal(){this.open=true},close(){this.open=false;this.onclose?.()},
    querySelector(selector){return this.items.find(n=>n.className?.split(" ").includes(selector.slice(1)))},
    querySelectorAll(){return this.items.map(row=>row.items[0]).filter(item=>item.checked)}
  });
  const ui=Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],node()]));
  const requests=[];
  const ctx=vm.createContext({document:{createElement:node,getElementById:id=>ui[id],querySelectorAll:()=>[]},requests,URL,
    setInterval(){},setTimeout(){},clearTimeout(){},AbortController,fetch:()=>new Promise(()=>{})});
  vm.runInContext(code,ctx);
  const run=script=>vm.runInContext(script,ctx);
  run("const originalPost=post;statusData={roots:[{id:'r'}]};post=(route,data)=>requests.push({route,data})");
  return {ui,requests,run};
}

function adminNetwork(){
  const view=adminPermissions();
  view.run(`let answer=true,question=[];
    confirmWith=async(...args)=>{question=args;return answer};
    render({network:'local',ready:true,bundled:true,phonePort:12345,
      fixed:{configured:false,enabled:false,provider:'proxy',days:30},
      startup:{available:true,enabled:false}})`);
  return view;
}

test('仅安装版提供电脑原会话审批配置，首次就绪检查一次，安装和移除均须明确同意',async()=>{
  const {run,ui,requests}=adminPermissions();
  run(`let approve=false,question=[],state='absent';
    confirmWith=async(...args)=>{question=args;return approve};
    call=async(method,payload)=>{if(method==='approval-setup')requests.push({method,...payload});return {state,changed:payload.action!=='status'}};
    render({...statusData,network:'local',ready:true,bundled:false})`);
  assert(ui.approvalSetup.hidden);await ui.approvalCheck.onclick();assert.equal(requests.length,0);
  run("render({...statusData,bundled:true,ready:false})");
  assert(!ui.approvalSetup.hidden);assert.equal(ui.approvalSetupState.textContent,'尚未检查');
  assert(ui.approvalInstall.hidden && ui.approvalRemove.hidden);
  run("render({...statusData,ready:true});render(statusData)");await settle();
  run("render(statusData)");
  assert.equal(requests.length,1);assert.equal(requests[0].method,'approval-setup');
  assert.equal(requests[0].action,'status');assert(!ui.approvalInstall.hidden);
  await ui.approvalInstall.onclick();
  assert.equal(requests.length,1);assert.match(run('question[1]'),/hooks\.json.*逐次.*超时.*重启/);
  run("approve=true;state='review'");
  await ui.approvalInstall.onclick();
  assert.match(ui.approvalSetupHint.textContent,/Hooks.*信任.*重启/);
  assert(ui.approvalInstall.hidden && !ui.approvalRemove.hidden);
  run("state='ready'");await ui.approvalCheck.onclick();
  assert.equal(ui.approvalSetupState.textContent,'已启用');
  run('approve=false');await ui.approvalRemove.onclick();
  assert.match(run('question[1]'),/hooks\.json.*不再接收/);
  assert.equal(requests.length,3);
  run("approve=true;state='absent'");await ui.approvalRemove.onclick();
  assert.equal(ui.approvalSetupState.textContent,'未安装');
  assert.deepEqual(requests.map(r=>r.action),['status','install','status','remove']);
});
test('审批钩子检查失败不回显错误，断开后过期的确认和响应均作废',async()=>{
  const {run,ui,requests}=adminPermissions();
  run(`let resolveSetup;
    call=async()=>{throw Error('SECRET_PATH')};
    render({...statusData,network:'local',ready:true,bundled:true})`);
  await settle();
  assert.equal(ui.approvalSetupState.textContent,'未能确认');
  assert(!ui.approvalSetupHint.textContent.includes('SECRET_PATH'));
  run("call=async()=>({state:'offline'})");await ui.approvalCheck.onclick();
  assert.equal(ui.approvalSetupState.textContent,'暂不可用');
  run("call=()=>new Promise(done=>{resolveSetup=done})");
  const pending=ui.approvalCheck.onclick();
  assert(ui.approvalCheck.disabled);
  run("disconnect();resolveSetup({state:'ready'})");await pending;
  assert(ui.approvalSetup.hidden);assert.equal(ui.approvalSetupState.textContent,'尚未检查');
  run(`call=async(method,payload)=>{if(method==='approval-setup')requests.push(payload.action);return {state:'absent'}};
    confirmWith=()=>new Promise(done=>{resolveSetup=done});
    render({network:'local',bundled:true,ready:true})`);
  await settle();
  const install=ui.approvalInstall.onclick();
  await ui.approvalInstall.onclick();run('disconnect();resolveSetup(true)');await install;
  assert.deepEqual(requests,['status']);
});

test('手机答题只自动检查一次，两个组件分别确认，取消不写配置',async()=>{
  const {run,ui,requests}=adminPermissions();
  run(`let approved=false;
    confirmWith=async()=>approved;
    call=async(method,v)=>{
      if(method==='question-setup')requests.push(v.component+' '+v.action);
      return {state:v.action==='install'?(v.component==='hook'?'review':'configured'):'absent'}
    };
    render({...statusData,network:'local',ready:true,bundled:false})`);
  assert(ui.questionSetup.hidden);
  run('render({...statusData,bundled:true});render(statusData)');
  await settle();
  run('render(statusData)');
  assert(!ui.questionSetup.hidden);
  await ui.hookToggle.onclick();
  assert.deepEqual(requests,['hook status','tool status']);
  run('approved=true');
  await ui.hookToggle.onclick();
  assert.equal(ui.hookState.textContent,'待审核');
  await ui.toolToggle.onclick();
  assert.equal(ui.toolState.textContent,'已配置');
  await ui.toolToggle.onclick();
  assert.equal(ui.toolState.textContent,'未安装');
  assert.deepEqual(requests.slice(2),['hook install','tool install','tool remove']);
});

test('临时入口在线时固定设置只读，关闭后可创建命名隧道，令牌仅提交一次',async()=>{
  const {ui,requests,run}=adminNetwork();
  run("render({...statusData,network:'online',publicUrl:'https://demo.'+'trycloudflare.com'})");
  ui.editFixed.onclick();
  assert.equal(ui.fixedOrigin.disabled,true);
  assert.equal(ui.fixedTokenBox.hidden,true);
  assert.equal(ui.saveFixed.hidden,true);
  await ui.saveFixed.onclick();
  assert.equal(requests.length,0);
  ui.cancelFixed.onclick();
  await ui.networkToggle.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0])),{route:'network',data:{enabled:false}});
  run("render({...statusData,network:'local',publicUrl:''})");
  ui.editFixed.onclick();
  assert.equal(ui.fixedTarget.textContent,'http://127.0.0.1:12345');
  assert.equal(ui.fixedTokenBox.hidden,false);
  ui.fixedOrigin.value='https://demo.'+'trycloudflare.com';
  await ui.saveFixed.onclick();
  assert.match(ui.fixedError.textContent,/临时网址/);
  ui.fixedOrigin.value='https://panel.example.org';
  const sample='test-only-'.repeat(5);
  ui.fixedToken.value=sample;
  run('answer=false');
  await ui.saveFixed.onclick();
  assert.equal(requests.length,1);
  assert.equal(ui.fixedToken.value,'');
  run('answer=true');
  ui.fixedToken.value=sample;
  await ui.saveFixed.onclick();
  assert.equal(ui.fixedToken.value,'');
  assert.equal(ui.fixedEditor.open,false);
  assert.equal(run('question.join("")').includes(sample),false);
  assert.deepEqual(JSON.parse(JSON.stringify(requests[1])),{route:'fixed',data:{
    provider:'cloudflare',origin:'https://panel.example.org',days:30,token:sample
  }});
});

test('固定入口支持暂停和恢复，只有暂停并确认后才能忘记网址并撤销所有设备',async()=>{
  const {ui,requests,run}=adminNetwork();
  run(`render({...statusData,network:'online',persistent:true,networkMode:'fixed',publicUrl:'https://panel.example.org',
    fixed:{enabled:true,configured:true,provider:'proxy',origin:'https://panel.example.org',days:7,port:12346}})`);
  assert.equal(ui.privatePanel.hidden,true);
  assert.equal(ui.pairingWarning.hidden,false);
  assert.match(ui.fixedSummary.textContent,/7 天到期/);
  ui.editFixed.onclick();
  assert.equal(ui.removeFixed.hidden,true);
  assert.equal(ui.saveFixed.hidden,true);
  ui.cancelFixed.onclick();
  await ui.networkToggle.onclick();
  run("render({...statusData,network:'local',publicUrl:'',fixed:{...statusData.fixed,enabled:false}})");
  assert.match(ui.fixedSummary.textContent,/panel.example.org/);
  assert.equal(ui.privatePanel.hidden,true);
  await ui.networkToggle.onclick();
  ui.editFixed.onclick();
  assert.equal(ui.fixedTarget.textContent,'http://127.0.0.1:12346');
  assert.equal(ui.removeFixed.hidden,false);
  run('answer=false');
  await ui.removeFixed.onclick();
  assert.match(run('question[0]'),/撤销所有设备/);
  assert.equal(requests.length,2);
  run('answer=true');
  await ui.removeFixed.onclick();
  assert.deepEqual(requests.map(r=>r.route),['fixed-pause','fixed-resume','fixed-remove']);
});

test('命名隧道仅同网址可复用令牌，切换代理或设置变化清空输入',async()=>{
  const {ui,requests,run}=adminNetwork();
  run(`render({...statusData,fixed:{enabled:false,configured:true,provider:'cloudflare',
    origin:'https://panel.example.org',days:30,port:12346,problem:'请输入令牌'}})`);
  assert.equal(ui.fixedProblem.textContent,'请输入令牌');
  ui.editFixed.onclick();
  await ui.saveFixed.onclick();
  assert.equal(requests[0].data.token,'');
  ui.editFixed.onclick();
  ui.fixedOrigin.value='https://other.example.org';
  ui.fixedOrigin.oninput();
  await ui.saveFixed.onclick();
  assert.equal(requests.length,1);
  assert.equal(ui.fixedError.hidden,false);
  ui.fixedToken.value='sample';
  ui.fixedProvider.value='proxy';ui.fixedProvider.onchange();
  assert.equal(ui.fixedToken.value,'');
  assert.equal(ui.fixedTokenBox.hidden,true);
  await ui.saveFixed.onclick();
  assert.match(run('question[1]'),/重新配对/);
  assert.equal(requests[1].data.provider,'proxy');
  assert.equal(requests[1].data.token,'');
  ui.editFixed.onclick();
  ui.fixedToken.value='sample';
  run("render({...statusData,fixed:{...statusData.fixed,enabled:true},network:'connecting'})");
  assert.equal(ui.fixedEditor.open,false);
  assert.equal(ui.fixedToken.value,'');
});

test('登录 Windows 后启动独立确认，说明自动恢复的范围且不可用时不显示',async()=>{
  const {ui,requests,run}=adminNetwork();
  assert.equal(ui.startupToggle['aria-pressed'],'false');
  run('answer=false');
  await ui.startupToggle.onclick();
  assert.match(run('question[1]'),/固定手机入口将自动恢复/);
  assert.equal(requests.length,0);
  run('answer=true');
  await ui.startupToggle.onclick();
  run('render({...statusData,startup:{available:true,enabled:true}})');
  assert.equal(ui.startupToggle['aria-pressed'],'true');
  await ui.startupToggle.onclick();
  run('render({...statusData,startup:{available:false,enabled:false}})');
  assert.equal(ui.startupPanel.hidden,true);
  await ui.startupToggle.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(requests)),[
    {route:'startup',data:{enabled:true}},{route:'startup',data:{enabled:false}}
  ]);
});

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

test('首次配对有桌面对话时必须明确选择发送方式，其他设备的选择不会沿用',async()=>{
  const {ui,requests,run}=adminPermissions();
  run("statusData.roots[0].desktop=true");
  run("chooseAccess({id:'new',desktopRelay:true},true)");
  assert.equal(ui.sendMode.hidden,false);
  assert.equal(ui.desktopRelay.checked,false);
  assert.equal(ui.ordinarySend.checked,false);
  assert.equal(ui.desktopRelay.disabled,false);
  assert.equal(ui.saveScope.disabled,true);
  assert.match(ui.scopeStatus.textContent,/选择.*发送方式/);
  await ui.saveScope.onclick();
  assert(ui.scopeEditor.open);
  assert.equal(requests.length,0);
  ui.desktopRelay.checked=true;ui.desktopRelay.onchange();
  assert.equal(ui.saveScope.disabled,false);
  await ui.saveScope.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0])),{route:'decision',data:{id:'new',allow:true,roots:['r'],readOnly:false,desktopRelay:true,desktopApproval:true}});
  run("chooseAccess({id:'old'},false)");
  assert.equal(ui.desktopRelay.checked,false);
  assert.equal(ui.ordinarySend.checked,true);
  ui.ordinarySend.checked=false;ui.desktopRelay.checked=true;
  ui.cancelScope.onclick();
  run("chooseAccess({id:'another'},true)");
  assert.equal(ui.desktopRelay.checked,false);
  assert.equal(ui.ordinarySend.checked,false);
  assert.equal(ui.saveScope.disabled,true);
  assert.equal(requests.length,1);
  ui.ordinarySend.checked=true;ui.ordinarySend.onchange();
  assert.equal(ui.saveScope.disabled,false);
  await ui.saveScope.onclick();
  assert.equal(requests[1].data.desktopRelay,false);
  assert.equal(requests[1].data.readOnly,false);
});

test('只读设备不能启用原会话发送，切换到只读后原授权不会自行恢复',async()=>{
  const {ui,requests,run}=adminPermissions();
  run("statusData.roots[0].desktop=true");
  run("chooseAccess({id:'x',readOnly:true,desktopRelay:true},false)");
  assert.equal(ui.desktopRelay.disabled,true);
  assert.equal(ui.desktopRelay.checked,false);
  assert.equal(ui.sendMode.hidden,true);
  ui.viewOnly.checked=false;ui.viewOnly.onchange();
  assert.equal(ui.desktopRelay.disabled,false);
  assert.equal(ui.desktopRelay.checked,false);
  assert.equal(ui.saveScope.disabled,true);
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
  run("statusData.roots[0].desktop=true");
  const access=()=>ui.devices.items[0].items[0].items[2].items;
  run("drawDevices([{id:'x',scopeVersion:7,roots:['r']}])");
  assert.match(access()[1].textContent,/未开启.*去设置/);
  access()[1].onclick();
  assert.equal(ui.ordinarySend.checked,true);
  assert.equal(ui.scopeChangeWarning.hidden,false);
  ui.ordinarySend.checked=false;ui.desktopRelay.checked=true;
  await ui.saveScope.onclick();
  run("drawDevices([{id:'x',scopeVersion:8,roots:['r'],desktopRelay:true}])");
  assert.match(access()[1].textContent,/已开启/);
  access()[0].onclick();
  assert.equal(ui.desktopRelay.checked,true);
  ui.desktopRelay.checked=false;ui.ordinarySend.checked=true;ui.ordinarySend.onchange();
  assert.match(ui.saveScope.textContent,/关闭直发/);
  await ui.saveScope.onclick();
  for(const [index,desktopRelay] of [true,false].entries()){
    assert.deepEqual(JSON.parse(JSON.stringify(requests[index])),{route:'scope',data:{id:'x',allow:true,roots:['r'],readOnly:false,desktopRelay,scopeVersion:7+index}});
  }
  run("drawDevices([{id:'x',scopeVersion:8,roots:['r'],desktopRelay:false}])");
  assert.match(access()[1].textContent,/未开启/);
});

test('新配对选择直发后默认勾选逐项审批，改为普通或只读立即关闭',async()=>{
  const {run,ui,requests}=adminPermissions();
  run("statusData.roots[0].desktop=true;chooseAccess({id:'new',desktopRelay:true,desktopApproval:true},true)");
  assert(ui.approvalOption.hidden && ui.desktopApproval.disabled && !ui.desktopApproval.checked);
  const relay=()=>{ui.ordinarySend.checked=false;ui.desktopRelay.checked=true;ui.desktopRelay.onchange()};
  relay();
  assert(!ui.approvalOption.hidden && !ui.desktopApproval.disabled && ui.desktopApproval.checked);
  assert.match(ui.relayNote.textContent,/默认勾选逐项审批，可取消/);
  assert.match(ui.scopeStatus.textContent,/逐项审批/);
  ui.ordinarySend.checked=true;ui.desktopRelay.checked=false;ui.ordinarySend.onchange();
  assert(!ui.desktopApproval.checked && ui.desktopApproval.disabled);
  relay();assert(ui.desktopApproval.checked);
  ui.viewOnly.checked=true;ui.viewOnly.onchange();
  assert(ui.approvalOption.hidden && !ui.desktopApproval.checked);
  ui.viewOnly.checked=false;relay();
  assert(ui.desktopApproval.checked);await ui.saveScope.onclick();
  assert.equal(requests[0].route,'decision');
  assert(requests[0].data.desktopRelay && requests[0].data.desktopApproval);
  run("chooseAccess({id:'old',desktopRelay:false,roots:['r']},false)");
  relay();assert(!ui.desktopApproval.checked);
});

test('新配对取消审批后，控制台轮询、重选和保存均不会重新勾选',async()=>{
  const {run,ui,requests}=adminPermissions();
  run("statusData.roots=[{id:'r',name:'demo',path:'work',desktop:true}];chooseAccess({id:'new'},true)");
  ui.desktopRelay.checked=true;ui.desktopRelay.onchange();
  ui.desktopApproval.checked=false;ui.desktopApproval.onchange();
  run("render({...statusData,network:'local',bundled:true,ready:true})");
  assert(!ui.desktopApproval.checked && ui.scopeEditor.open);
  ui.desktopRelay.checked=false;ui.ordinarySend.checked=true;ui.ordinarySend.onchange();
  ui.desktopRelay.checked=true;ui.ordinarySend.checked=false;ui.desktopRelay.onchange();
  assert(!ui.desktopApproval.checked);
  await ui.saveScope.onclick();
  assert.equal(requests[0].data.desktopApproval,false);
  run("chooseAccess({id:'another'},true)");
  ui.desktopRelay.checked=true;ui.desktopRelay.onchange();
  assert(ui.desktopApproval.checked);
});

test('设备权限可单独开关审批，新增项目需重新勾选，未改动不保存',async()=>{
  const {run,ui,requests}=adminPermissions();
  run("statusData.roots=[{id:'r',path:'work',desktop:true},{id:'other',path:'other',desktop:true}];const saved={id:'old',roots:['r'],scopeVersion:4,desktopRelay:true,desktopApproval:true};drawDevices([saved])");
  const options=ui.devices.items[0].items[0].items[2].items;
  assert.match(options[2].textContent,/审批已开启/);options[0].onclick();
  assert(ui.desktopApproval.checked);
  await ui.saveScope.onclick();assert.equal(requests.length,0);
  run("chooseAccess(saved,false)");
  const extra=ui.deviceRoots.items[1].items[0];
  extra.checked=true;extra.onchange();
  assert(!ui.desktopApproval.checked);assert.match(ui.scopeStatus.textContent,/关闭原会话审批/);
  await ui.saveScope.onclick();
  assert.equal(requests[0].data.desktopApproval,false);assert(requests[0].data.desktopRelay);
  run("chooseAccess({...saved,scopeVersion:5,desktopApproval:false},false)");
  ui.desktopApproval.checked=true;ui.desktopApproval.onchange();await ui.saveScope.onclick();
  assert.equal(requests[1].route,'scope');assert.equal(requests[1].data.scopeVersion,5);
  assert.equal(requests[1].data.desktopApproval,true);
});

test('仅选未开放桌面对话的项目时不授权直发，恢复勾选需要重新确认',async()=>{
  const {ui,requests,run}=adminPermissions();
  run("statusData.roots=[{id:'r',path:'work',desktop:true},{id:'f',path:'files',desktop:false}];chooseAccess({id:'new'},true)");
  const project=ui.deviceRoots.items[0].items[0];
  ui.desktopRelay.checked=true;ui.desktopRelay.onchange();
  project.checked=false;project.onchange();
  assert.equal(ui.sendMode.hidden,true);
  assert.equal(ui.desktopRelay.checked,false);
  assert.equal(ui.desktopRelay.disabled,true);
  project.checked=true;project.onchange();
  assert.equal(ui.saveScope.disabled,true);
  await ui.saveScope.onclick();
  assert.equal(requests.length,0);
  project.checked=false;project.onchange();
  ui.desktopRelay.checked=true;
  await ui.saveScope.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0])),{route:'decision',data:{id:'new',allow:true,roots:['f'],readOnly:false,desktopRelay:false}});
});

test('未选子项目导致上级项目暂停时明确提示将关闭直发，未改权限不清空队列',async()=>{
  const {ui,requests,run}=adminPermissions();
  run("statusData.roots=[{id:'r',path:'work',desktop:true},{id:'f',path:'work/private',desktop:false}];const saved={id:'x',roots:['r','f'],desktopRelay:true,scopeVersion:1};chooseAccess(saved,false)");
  assert(ui.desktopRelay.checked);
  await ui.saveScope.onclick();
  assert.equal(requests.length,0);
  run('chooseAccess(saved,false)');
  const child=ui.deviceRoots.items[1].items[0];
  child.checked=false;child.onchange();
  assert.equal(ui.sendMode.hidden,true);
  assert.equal(ui.desktopRelay.checked,false);
  assert.match(ui.saveScope.textContent,/关闭直发/);
  const parent=ui.deviceRoots.items[0].items[0];
  parent.checked=false;parent.onchange();
  assert.equal(ui.saveScope.disabled,true);
  await ui.saveScope.onclick();
  assert.equal(requests.length,0);
});

test('选择发送方式后桌面共享范围发生变化，要求重新核对',async()=>{
  const {ui,requests,run}=adminPermissions();
  run("statusData.roots[0].desktop=true;chooseAccess({id:'new'},true)");
  ui.desktopRelay.checked=true;ui.desktopRelay.onchange();
  run("statusData.roots=[{id:'r',desktop:false}]");
  await ui.saveScope.onclick();
  assert.equal(requests.length,0);
  assert.equal(ui.scopeEditor.open,false);
  assert.match(ui.toast.textContent,/项目已变化/);
  run("disconnect()");
  assert.equal(ui.scopeEditor.open,false);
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

test('安装版仅本机时可直接从配对卡片开启临时访问，取消不会联网，连接完成只自动申请一次',async()=>{
  const {ui,requests,run}=adminNetwork();
  assert.equal(ui.generate.hidden,true);
  assert.equal(ui.pairStart.hidden,false);
  assert.equal(ui.pairStart.disabled,false);
  assert.equal(ui.pairAction.textContent,'开启临时访问并配对');
  await ui.generate.onclick();run("answer=false");
  await ui.pairStart.onclick();
  assert.equal(requests.length,0);
  assert.match(run('question[1]'),/Cloudflare/);
  run("answer=true;post=async(route,data)=>{requests.push({route,data});if(route==='network')render({...statusData,networkMode:'cloudflare',network:'connecting'});return true}");
  await ui.pairStart.onclick();
  assert.equal(requests.length,1);
  assert.equal(requests[0].data.enabled,true);
  assert.equal(ui.generate.hidden,true);
  assert.equal(ui.pairStart.hidden,true);
  assert.match(ui.codeHint.textContent,/自动/);
  run("render({...statusData,network:'online',publicUrl:'https://demo.example.org'});render(statusData)");
  assert.equal(ui.generate.hidden,false);
  assert.equal(ui.generate.disabled,false);
  assert.deepEqual(requests.map(x=>x.route),['network','code']);
  assert.equal(requests[1].data.expectedOrigin,'https://demo.example.org');
  assert.equal(run('pairDeadline'),0);
});

test('临时入口直接在线时可以出码，旧尝试中断或有其他配对请求时不会补发',async()=>{
  for(const next of [
    "network:'offline',networkNote:'连接超时'",
    "network:'online',networkMode:'private',publicUrl:'https://demo.example.org'",
    "network:'connecting',pending:[{id:'p',expires:Date.now()+60000}]",
    "network:'online',publicUrl:'https://demo.example.org'"
  ]){
    const {ui,requests,run}=adminNetwork();
    run("post=async(route,data)=>{requests.push({route,data});if(route==='network')render({...statusData,networkMode:'cloudflare',"+next+"});return true}");
    await ui.pairStart.onclick();
    run("render({...statusData,network:'online',networkMode:'cloudflare',pending:[],publicUrl:'https://demo.example.org'})");
    assert.equal(requests.length,next.startsWith("network:'online',publicUrl")?2:1);
  }
});

async function pendingTemporaryEntry(){
  const view=adminNetwork();
  view.run(`post=async(route,data)=>{
    requests.push({route,data});
    if(route==='network')render({...statusData,networkMode:'cloudflare',network:'connecting',verifiedAt:null});
    return true;
  }`);
  await view.ui.pairStart.onclick();
  view.run("render({...statusData,network:'online',publicUrl:'https://demo.example.org'});render(statusData)");
  assert.deepEqual(view.requests.map(r=>r.route),['network']);
  return view;
}

test('临时隧道已启动时等待入口验证，验证成功后只自动出码一次',async()=>{
  const {ui,requests,run}=await pendingTemporaryEntry();
  assert.equal(ui.network.textContent,'待验证');
  assert.match(ui.codeHint.textContent,/自动/);
  assert.equal(ui.generate.hidden,false);
  assert.equal(ui.generate.disabled,false);
  run('render({...statusData,verifiedAt:Date.now()});render(statusData)');
  assert.equal(ui.network.textContent,'入口已验证');
  assert.deepEqual(requests.map(r=>r.route),['network','code']);
  assert.equal(requests[1].data.expectedOrigin,'https://demo.example.org');
});

test('等待验证期间临时网址变化，原来的自动出码请求不会转到新网址',async()=>{
  const {requests,run}=await pendingTemporaryEntry();
  run("render({...statusData,publicUrl:'https://other.example.org',verifiedAt:Date.now()});render(statusData)");
  assert.deepEqual(requests.map(r=>r.route),['network']);
  assert.equal(run('pairDeadline'),0);
});

test('临时入口待验证时可手动出码，稍后验证成功不会再自动出码',async()=>{
  const {ui,requests,run}=await pendingTemporaryEntry();
  await ui.generate.onclick();
  assert.deepEqual(requests.map(r=>r.route),['network','code']);
  assert.equal(requests[1].data.expectedOrigin,'https://demo.example.org');
  run('render({...statusData,verifiedAt:Date.now()});render(statusData)');
  assert.deepEqual(requests.map(r=>r.route),['network','code']);
});

test('固定入口暂停只恢复原网址，连接异常可查看设置，两种情况都不启动临时隧道',async()=>{
  const {ui,requests,run}=adminNetwork();
  run("render({...statusData,fixed:{configured:true,enabled:false,provider:'proxy',days:30,origin:'https://demo.example.org'}})");
  assert.equal(ui.pairAction.textContent,'恢复手机访问');
  await ui.pairStart.onclick();
  assert.equal(requests[0].route,'fixed-resume');
  run("render({...statusData,fixed:{...statusData.fixed,enabled:true},network:'offline'})");
  await ui.pairStart.onclick();
  assert.equal(ui.fixedEditor.open,true);
  assert.equal(requests.length,1);
});

test('升级向导明确区分忙碌、可备份、入口核验和新配对状态',async()=>{
  const {ui,run}=adminNetwork();
  run("render({...statusData,diagnostics:{version:'4.9.0',canSave:true},tasks:[{id:'a',status:'running'}]})");
  assert.match(ui.upgradeJobs.textContent,/1 项/);
  assert(ui.backup.disabled);
  run("render({...statusData,tasks:[],networkMode:'cloudflare',network:'online',verifiedAt:null})");
  assert.match(ui.upgradePair.textContent,/正在验证/);
  assert(!ui.backup.disabled);
  run("render({...statusData,verifiedAt:1})");
  assert.match(ui.upgradePair.textContent,/生成一次性配对码/);
  run("render({...statusData,devices:[{id:'d',desktopRelay:true}]})");
  assert.match(ui.upgradePair.textContent,/允许直发 1 台/);
  run("call=async method=>{if(method==='check-update')return {latest:'4.11.0',newer:true}; throw Error()}");
  await ui.checkUpdate.onclick();
  assert.match(ui.versionResult.textContent,/本机 v4.9.0.*正式版 v4.11.0.*有新版/);
  assert.match(ui.releasePage.href,/releases\/tag\/v4.11.0$/);
  run("call=async()=>{throw Error()}");
  await ui.checkUpdate.onclick();
  assert.match(ui.versionResult.textContent,/暂时无法/);
  assert(!ui.checkUpdate.disabled);
});

test('向导显示尚未交付的队列数量，处理完毕后允许停服和备份',()=>{
  const {ui,run}=adminNetwork();
  run("render({...statusData,diagnostics:{canSave:true},tasks:[],queuedTasks:3})");
  assert(ui.backup.disabled&&ui.shutdown.disabled);
  assert.match(ui.upgradeJobs.textContent,/队列中有 3 项/);
  assert(!ui.queueNotice.hidden);
  run("render({...statusData,queuedTasks:0})");
  assert(!ui.backup.disabled&&!ui.shutdown.disabled);
  assert(ui.queueNotice.hidden);
  assert.match(ui.upgradeJobs.textContent,/可以备份/);
});

test('向导跳转至当前可见的扫码、授权或配对卡片，配对码优先于已有设备',()=>{
  const {ui,run}=adminNetwork();
  let target='';
  for(const id of ['pairNew','pairScan','requests','total'])ui[id].scrollIntoView=()=>{
    assert(!ui[id].hidden);
    target=id;
  };
  ui.findPair.onclick();
  assert.equal(target,'pairNew');
  run("render({...statusData,network:'online',verifiedAt:1,devices:[{id:'d'}],link:{code:'1234',expires:Date.now()+60000}})");
  assert.match(ui.upgradePair.textContent,/请扫码/);
  ui.findPair.onclick();assert.equal(target,'pairScan');
  run("render({...statusData,pending:[{id:'p',expires:Date.now()+60000}]})");
  ui.findPair.onclick();assert.equal(target,'requests');
  run("render({...statusData,pending:[],link:null})");
  ui.findPair.onclick();assert.equal(target,'total');
});

test('再次备份时立即替换旧结果，失败提示一直保留至下次操作',async()=>{
  const {ui,run}=adminNetwork();
  run("post=originalPost;poll=async()=>{};call=async()=>({count:2,name:'previous-success'})");
  await ui.backup.onclick();
  assert.match(ui.backupNote.textContent,/previous-success/);
  run("call=async()=>{throw Error('测试磁盘不可用')}");
  const failed=ui.backup.onclick();
  assert.match(ui.backupNote.textContent,/正在备份/);
  await failed;
  run("render(statusData)");
  assert.match(ui.backupNote.textContent,/本次备份未确认成功.*磁盘/);
  assert.doesNotMatch(ui.backupNote.textContent,/previous-success/);
  run("call=async()=>({})");
  await ui.backup.onclick();
  assert.match(ui.backupNote.textContent,/未收到完整/);
});
