'use strict';
const byId = id => document.getElementById(id);
const show = (id, value) => { byId(id).hidden = !value; };
const put = (id, value) => {
  const node = byId(id);
  if (node.textContent !== (value || '')) node.textContent = value || '';
};
const make = (tag, cls, text) => {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text) element.textContent = text;
  return element;
};
let checkingVersion = false;
let statusData = null;
let busy = false, stopped = false, pollTimer, toastTimer;
let bundled = false;
let version = 0;
let requestKey, deviceKey, rootKey, taskKey, modelKey;
let endpoint = '';
let pairDeadline = 0;
let pairOrigin = '';
let projects = [], batchRunning = false, batchFinished = false;

async function call(method, payload) {
  const signal = new AbortController();
  const timeout = setTimeout(() => signal.abort(), payload ? 20000 : 7500);
  try {
    const res = await fetch('/admin/' + method, {
      method: payload ? 'POST' : 'GET',
      headers: { 'X-Panel': '1', ...(payload && { 'Content-Type': 'application/json' }) },
      ...(payload && {body: JSON.stringify(payload)}),
      redirect: 'error', signal: signal.signal, cache: 'no-store'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(Error(data.error || data.message || '操作未成功，请检查连接状态。'),{httpStatus:res.status});
    return data;
  } finally {
    clearTimeout(timeout);
  }
}
function toast(message) {
  clearTimeout(toastTimer);
  put('toast', message);
  show('toast', true);
  toastTimer = setTimeout(() => show('toast', false), 3900);
}
function confirmWith(title, description, label) {
  const dialog = byId('confirmation');
  put('question', title);
  put('details', description);
  put('confirmAction', label);
  return new Promise(resolve => {
    dialog.returnValue = 'no';
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
    dialog.showModal();
  });
}
function statusBadge(id, text, style) {
  put(id, text);
  byId(id).className = 'badge ' + (style || '');
}
function time(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleString('zh-CN', {
    month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false
  });
}
function countdown(ms) {
  const seconds = Math.max(0, Math.ceil((ms-Date.now())/1000));
  return Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
}
function describe(device) {
  const hint = String(device || '');
  if (/ipad/i.test(hint)) return 'iPad';
  if (/iphone|ios/i.test(hint)) return 'iPhone';
  if (/android/i.test(hint)) return '安卓设备';
  return '浏览器设备';
}
function shortUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.origin;
  } catch {}
  return '';
}
function button(text, className, action) {
  const b = make('button', className, text);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}
function hasDesktopProject(roots,selected){
  // An unchecked child also blocks its parent in DevicePolicy.
  const hidden=roots.filter(r=>!selected.has(r.id)).map(r=>normalizedPath(r.path));
  return roots.some(r=>r.desktop===true && selected.has(r.id) &&
    !hidden.some(path=>path.startsWith(normalizedPath(r.path)+'/')));
}
function chooseAccess(device,first){
  const editor=byId('scopeEditor');
  const projects=statusData.roots;
  const selected=new Set(device.roots||projects.map(r=>r.id));
  put('scopeTitle',first?'选择设备权限和项目':'调整这台设备的项目权限');
  const persisted=statusData.persistent&&statusData.fixed?.configured;
  show('scopeExpiry',persisted);
  put('scopeExpiry',persisted?'固定网址会保留授权，'+termLabel(statusData.fixed.days)+'。可随时在电脑上撤销。':'');
  show('scopeChangeWarning',!first);
  const viewOnly=byId('viewOnly'),relay=byId('desktopRelay'),ordinary=byId('ordinarySend');
  const approval=byId('desktopApproval');
  const save=byId('saveScope'),list=byId('deviceRoots');
  const granted=!first && device.desktopRelay===true && !device.readOnly;
  const approved=granted && device.desktopApproval===true;
  let preferApproval=first;
  put('relayNote',first?'电脑本轮结束后可直接追问，也可普通发送。新配对默认勾选逐项审批，可取消。仅授权自己的可信手机。':
    '保留普通发送，也可以在电脑本轮结束后直接追问。仅授权自己的可信手机。');
  approval.checked=approved;
  viewOnly.checked=device.readOnly===true;
  relay.checked=granted;
  ordinary.checked=!first && !granted;
  function updateChoice(){
    const roots=[...list.querySelectorAll('input:checked')].map(x=>x.value);
    const readOnly=viewOnly.checked;
    const eligible=!readOnly && hasDesktopProject(projects,new Set(roots));
    show('sendMode',eligible);
    relay.disabled=ordinary.disabled=!eligible;
    if(!eligible)relay.checked=ordinary.checked=false;
    const undecided=eligible && relay.checked===ordinary.checked;
    const desktopRelay=eligible && relay.checked;
    approval.disabled=!desktopRelay || undecided;
    show('approvalOption',!approval.disabled);
    if(approval.disabled)approval.checked=false;
    const desktopApproval=!approval.disabled && approval.checked;
    const revoking=granted && !desktopRelay;
    put('scopeStatus',!roots.length?'请至少选择一个项目。':
      undecided?'请先选择上方的发送方式。':
      revoking?approved?'保存后将关闭直发和原会话审批。':'保存后，这台设备将失去直发权限。':
      approved && !desktopApproval?'保存后将关闭原会话审批。':
      desktopApproval?'这台手机可按电脑权限逐项审批，请核对所选项目。':
      readOnly?'只读设备不能发送消息。':
      !eligible?'所选项目未开放可用的桌面对话。':'');
    put('saveScope',revoking && !undecided?'保存并关闭直发':'保存授权');
    save.disabled=!roots.length||undecided;
    return {roots,readOnly,desktopRelay,desktopApproval};
  }
  viewOnly.onchange=ordinary.onchange=updateChoice;
  relay.onchange=()=>{
    // Only an explicit choice in a new pairing may apply the default.
    if(first && relay.checked)approval.checked=preferApproval;
    updateChoice();
  };
  approval.onchange=()=>{
    if(!approval.disabled)preferApproval=approval.checked;
    updateChoice();
  };
  list.replaceChildren(...projects.map(root=>{
    const row=make('label','rootOption'),input=make('input');
    input.type='checkbox';input.value=root.id;input.checked=selected.has(root.id);
    input.onchange=()=>{
      // Adding a new project (including a previously hidden child) may
      // enlarge the scope. Ask for a fresh check before granting it.
      if(input.checked)approval.checked=false;
      updateChoice();
    };
    const copy=make('span','');
    const name=make('strong','',root.name);
    if(root.desktop)name.append(make('span','tag','桌面对话'));
    copy.append(name,make('small','',root.path));
    row.append(input,copy);return row;
  }));
  updateChoice();
  byId('cancelScope').onclick=()=>editor.close();
  save.onclick=async()=>{
    if(!editor.open||busy||!statusData)return;
    const {roots,readOnly,desktopRelay,desktopApproval}=updateChoice();
    if(save.disabled)return;
    if(JSON.stringify(projects)!==JSON.stringify(statusData.roots)){
      editor.close();return toast('项目已变化，请重新选择授权。');
    }
    const scopeVersion=first?undefined:device.scopeVersion??0;
    editor.close();
    if(!first && readOnly===!!device.readOnly && desktopRelay===!!device.desktopRelay && desktopApproval===!!device.desktopApproval &&
       roots.length===selected.size && roots.every(id=>selected.has(id)))return;
    await post(first?'decision':'scope',{id:device.id,allow:true,roots,readOnly,desktopRelay,scopeVersion,
      ...(desktopApproval || approved || first && desktopRelay ? {desktopApproval} : {})},first?'已允许连接':'已更新项目权限');
  };
  editor.showModal();
  byId('scopeBody').scrollTop=0;
}
function termLabel(days){
  return days===30?'连续 30 天不使用才过期':'配对后 7 天到期';
}
function fixedState(data){
  const f=data?.fixed;
  return JSON.stringify([!!f?.configured,!!f?.enabled,f?.provider,f?.origin,f?.days,f?.port||data?.phonePort,
    !f?.configured&&['connecting','online'].includes(data?.network),!!data?.startup?.enabled]);
}
function fixedInfo(data){
  const f=data.fixed, boot=data.startup;
  show('fixedPanel',!!f || !!boot?.available);
  show('editFixed',!!f);
  put('editFixed',f?.configured?'查看设置':'设置');
  put('fixedSummary',!f ? '' : f.configured ? !f.origin ? '配置异常，请在设置中移除后重新添加。' :
    [!endpoint&&shortUrl(f.origin),f.provider==='cloudflare'?'Cloudflare 命名隧道':'HTTPS 反向代理',
      '端口 '+(f.port||data.phonePort),termLabel(f.days)].filter(Boolean).join(' · ') :
    '使用自己的固定 HTTPS 网址。升级、重启后可继续使用原图标和有效配对。');
  put('fixedProblem',f?.problem||'');
  show('pairingWarning',!!f?.configured);
  show('startupPanel',!!boot?.available);
  byId('startupToggle').setAttribute('aria-pressed',String(!!boot?.enabled));
  put('startupHint',!boot?.enabled?'关闭时，重启电脑后需手动打开随行Codex。':
    f?.configured&&f.enabled?'登录后会在后台启动，并自动恢复固定入口。':'程序会在后台启动。临时或已暂停的入口不会自动开启。');
  if(byId('fixedEditor').open && editorState!==fixedState(data)){
    byId('fixedToken').value='';
    byId('fixedEditor').close();
    if(!updatingFixed)toast('连接配置已变化，请重新打开设置。');
  }
}
let editorState, updatingFixed=false;
function fixedEditable(){
  const f=statusData?.fixed;
  return !!f && !f.enabled && (!f.configured || !!f.origin) && !['connecting','online'].includes(statusData.network);
}
function sameTunnel(){
  const f=statusData?.fixed;
  return !!f?.configured && f.provider===byId('fixedProvider').value &&
    shortUrl(byId('fixedOrigin').value.trim())===f.origin;
}
function showFixedInputs(){
  const editable=fixedEditable(), named=byId('fixedProvider').value==='cloudflare';
  const reuse=sameTunnel();
  put('fixedHelp',named ? '在 Cloudflare 创建命名隧道，设置你管理的域名，将服务指向以下地址。流量经 Cloudflare 中转。' :
    '将反向代理转发到以下地址。保留原始 Host、X-Panel 和 X-SX-Active，设置 X-Forwarded-Proto 为 https。');
  if(!named || !editable)byId('fixedToken').value='';
  show('fixedTokenBox',named && editable);
  put('fixedTokenHint',(reuse?'同一隧道可留空。':'仅粘贴此隧道的令牌，不要粘贴安装命令。')+'请勿截屏或发送给他人。');
  byId('fixedToken').placeholder=reuse?'留空沿用已保存的令牌':'在本机填写隧道令牌';
}
function fixedError(text){
  put('fixedError',text);show('fixedError',true);
  byId('fixedError').scrollIntoView?.({block:'nearest'});
}
async function changeFixed(route,body,message){
  updatingFixed=true;
  try{
    const onError=text=>fixedError(body.token&&text.includes(body.token)?'请检查隧道令牌后重试。':text);
    if(await post(route,body,message,onError))byId('fixedEditor').close();
  }finally{updatingFixed=false}
}
function openFixed(){
  if(busy || !statusData?.fixed)return;
  const f=statusData.fixed, editable=fixedEditable();
  editorState=fixedState(statusData);
  byId('fixedProvider').value=f.configured?f.provider:'cloudflare';
  byId('fixedDays').value=f.configured ? String(f.days) : '30';
  byId('fixedOrigin').value=f.origin||'';
  byId('fixedToken').value='';
  put('fixedTarget','http://127.0.0.1:'+(f.port||statusData.phonePort));
  put('fixedNote',f.configured&&!f.origin ? f.problem : editable ?
    (f.configured?'更换固定网址、连接方式或配对期限后，所有设备需要重新配对。':'固定入口验证通过后，请在手机上使用新网址配对一次。') :
    f.configured?'如需修改，请先在首页暂停手机访问。暂停会保留有效配对。':'请先在首页关闭当前手机访问，再设置固定网址。');
  for(const id of ['fixedProvider','fixedOrigin','fixedToken','fixedDays'])byId(id).disabled=!editable;
  showFixedInputs();
  show('fixedError',false);
  show('removeFixed',f.configured && !f.enabled);
  show('saveFixed',editable);
  put('cancelFixed',editable?'取消':'关闭');
  byId('fixedEditor').showModal();
  byId('fixedBody').scrollTop=0;
}
byId('editFixed').onclick=openFixed;
byId('fixedEditor').onclose=()=>{byId('fixedToken').value=''};
byId('cancelFixed').onclick=()=>byId('fixedEditor').close();
byId('fixedProvider').onchange=showFixedInputs;
byId('fixedOrigin').oninput=showFixedInputs;
byId('copyTarget').onclick=async()=>{
  try {
    await navigator.clipboard.writeText(byId('fixedTarget').textContent);
    put('fixedHelp','已复制手机服务转发目标。');
  } catch {put('fixedHelp','请选中下方地址手动复制。')}
};
byId('saveFixed').onclick=async()=>{
  if(!fixedEditable() || busy || editorState!==fixedState(statusData)) return;
  const provider=byId('fixedProvider').value, days=Number(byId('fixedDays').value);
  const origin=byId('fixedOrigin').value.trim();
  if(!shortUrl(origin)||!/^https:\/\/(\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::[1-9][0-9]{0,4})?\/?$/i.test(origin))return fixedError('请填写完整的 HTTPS 网址，仅包含域名或地址与可选端口。');
  if(/(^|\.)trycloudflare\.com$/i.test(new URL(origin).hostname))return fixedError('临时网址会变化，请使用你长期控制的 HTTPS 域名。');
  const f=statusData.fixed;
  const changing=f.configured && (!sameTunnel() || days!==f.days);
  const note=(changing?'修改后所有设备需要重新配对。\n\n':'')+
    (provider==='cloudflare'?'知道该网址的人可以访问配对页，连接、消息和文件会经 Cloudflare 中转。':'请确认仅转发手机入口，并且你控制此 HTTPS 网址。')+
    '\n\n'+termLabel(days)+'。'+(statusData.startup?.enabled?'登录 Windows 后将自动恢复访问。':'手动启动程序后将自动恢复访问。');
  if(!await confirmWith('保存并开启固定网址？',note,'保存并开启')){
    byId('fixedToken').value='';
    return;
  }
  if(!byId('fixedEditor').open || !fixedEditable() || busy || editorState!==fixedState(statusData))return;
  const token=provider==='cloudflare'?byId('fixedToken').value.trim():'';
  byId('fixedToken').value='';
  if(provider==='cloudflare' && !sameTunnel() && !token)return fixedError('请在电脑上填写此隧道的令牌。');
  show('fixedError',false);
  await changeFixed('fixed',{provider,origin,days,token},'已保存，正在验证固定入口。');
};
byId('removeFixed').onclick=async()=>{
  if(!statusData?.fixed?.configured || statusData.fixed.enabled || busy)return;
  if(!await confirmWith('忘记固定网址并撤销所有设备？','将从本机移除固定入口配置和保存的授权。下次使用需要重新设置网址并为每台设备配对。','忘记并撤销'))return;
  if(!byId('fixedEditor').open || editorState!==fixedState(statusData))return;
  byId('fixedToken').value='';
  await changeFixed('fixed-remove',{},'已忘记固定网址并撤销设备授权。');
};
byId('startupToggle').onclick=async()=>{
  if(!statusData?.startup?.available || busy)return;
  const enabled=!statusData.startup.enabled;
  const ok=enabled ? await confirmWith('登录 Windows 后自动启动？',
    '本用户登录后，随行Codex 会在后台启动。已启用的固定手机入口将自动恢复，临时和已暂停的入口不会自动开启。','允许自动启动') :
    await confirmWith('关闭自动启动？','当前连接保持不变。下次登录 Windows 后需手动打开随行Codex。','关闭自动启动');
  if(ok && statusData?.startup?.available && statusData.startup.enabled!==enabled)await post('startup',{enabled});
};
function connectionInfo(data){
  put('proxyTarget','手机服务转发目标  http://127.0.0.1:'+data.phonePort);
  const priv=data.networkMode==='private';
  fixedInfo(data);
  show('privatePanel',!data.fixed?.configured && !['online','connecting'].includes(data.network));
  put('routeNote',data.fixed?.configured?'请从配对时的主屏幕图标或原浏览器打开，保留网站数据。':
    priv?'已验证自有 HTTPS 入口。上次验证 '+time(data.verifiedAt):'Wi-Fi 和移动网络均经 Cloudflare 中转。网址变化后请重新配对并更新主屏幕图标。');
  const events={pair:'申请配对',allow:'允许连接',deny:'拒绝连接',scope:'调整权限',revoke:'撤销设备',logout:'主动退出',expire:'已过期',connect:'开启入口',disconnect:'关闭入口'};
  const lines=(data.audit||[]).map(e=>make('div','caption',time(e.at)+' · '+e.device+' · '+(events[e.action]||'状态变化')+(e.count?' · '+e.count+' 个项目':'')));
  byId('auditList').replaceChildren(...(lines.length?lines:[make('p','caption','暂无记录。关闭服务后清空。')]));
}
byId('enablePrivate').onclick=async()=>{
  const origin=byId('privateOrigin').value.trim();
  if(!origin)return toast('请先填写你控制的 HTTPS 网址。');
  if(await confirmWith('验证并启用自有入口？','确认已配置安全的 HTTPS 代理，且仅转发手机入口。连接时会定期检查网址，验证失败将停用入口。','验证并开启'))await post('private',{origin});
};
function drawRequests(list) {
  const key = JSON.stringify(list.map(({id,check,expires})=>[id,check,expires]));
  if (requestKey !== key) {
    requestKey = key;
    byId('requests').replaceChildren(...list.map(p => {
      const block = make('div', 'request');
      const actions = make('div', 'actions');
      const decide = allow => allow?chooseAccess(p,true):post('decision',{id:p.id,allow:false},'已拒绝连接');
      actions.append(button('拒绝','outline',()=>decide(false)),button('数字一致，选择项目','solid',()=>decide(true)));
      block.append(make('h2','', '核对 '+describe(p.device)+' 上的数字'),make('p','small','请先核对两端数字。要在电脑保持原会话打开时追问，请在下一步选择「可直发电脑原会话」。'),
        make('div','digits',String(p.check).padStart(4,'0')),make('p','hint expires'),actions);
      block.querySelector('.expires').setAttribute('aria-live','off');
      return block;
    }));
  }
  for (const [index,p] of list.entries()) {
    byId('requests').children[index].querySelector('.expires').textContent = countdown(p.expires) + ' 后失效';
  }
}
function drawDevices(list) {
  put('total', String(list.length));
  const suspended=statusData?.fixed?.configured && !statusData.persistent;
  const roots=statusData?.roots||[];
  const key = JSON.stringify([suspended,roots,list.map(d=>[d.id,d.device,time(d.lastSeen),d.expires,d.roots,d.readOnly,d.desktopRelay,d.desktopApproval,d.scopeVersion])]);
  if (deviceKey === key) return;
  deviceKey = key;
  if (!list.length) {
    byId('devices').replaceChildren(make('p','small',suspended?'暂无已保存的有效配对。':'暂无授权设备。配对后可在这里撤销访问。'));
    return;
  }
  byId('devices').replaceChildren(...list.map((d,i) => {
    const row = make('div','device');
    const info = make('div');
    const label = describe(d.device) + (list.length>1 ? ' · '+(i+1) : '');
    info.append(make('strong','',label), make('div','caption','上次访问 '+time(d.lastSeen)+' · '+time(d.expires)+' 到期'));
    const relay=!d.readOnly && d.desktopRelay===true;
    const permissions=make('div','deviceAccess');
    const scopeLabel='项目权限 · '+(d.roots?.length??roots.length)+(d.readOnly?' · 只读':' · 可操作');
    const canChoose=!suspended && !d.readOnly && hasDesktopProject(roots,new Set(d.roots||roots.map(r=>r.id)));
    permissions.append(suspended?make('span','caption','已暂停 · '+scopeLabel):button(scopeLabel,'link',()=>chooseAccess(d,false)),
      relay?make('span','relayOn','原会话直发已开启'):
      canChoose?button('直发未开启 · 去设置','link relayOff',()=>chooseAccess(d,false)):
      make('span','caption','原会话直发未开启'));
    if(relay && canChoose)permissions.append(d.desktopApproval===true?
      make('span','relayOn','原会话逐项审批已开启'):button('原会话审批未开启 · 去设置','link relayOff',()=>chooseAccess(d,false)));
    info.append(permissions);
    row.append(info,button('撤销','link',async()=>{
      if (await confirmWith('撤销 '+label+' 的访问权限？','这台设备需要重新配对才能再次访问电脑。','撤销访问')) {
        await post('revoke',{id:d.id},'已撤销设备授权');
      }
    }));
    return row;
  }));
}
function folderInfo(root) {
  const info = make('div','folderInfo');
  const name = make('strong','', root.name || root.path);
  if (root.primary) name.append(make('span','tag','默认'));
  info.append(name, make('div','caption',root.path));
  return info;
}
function normalizedPath(path) {
  return path.replace(/\\/g,'/').replace(/\/+$/,'').toLowerCase();
}
function scopeWarning(){
  return statusData?.fixed?.configured && (statusData.devices?.length||statusData.pending?.length)?
    '\n\n工作区范围变化后，固定网址的所有设备都需要重新配对。':'';
}
async function shareRoot(root) {
  const enable = !root.desktop;
  const title = enable ? '在手机上开放桌面对话？' : '关闭此目录的桌面对话？';
  const detail = enable
    ? '获此项目授权的设备将能查看并接续此目录和子目录的桌面对话，包括其中的历史消息。'
    : '手机将隐藏已接入的桌面对话。文件访问与任务权限仍然保留。';
  if (await confirmWith(title, root.path + '\n\n' + detail + '目录重叠时按更具体的目录设置。'+scopeWarning(), enable ? '允许接续' : '关闭接续')) {
    await post('root-share', {id:root.id,desktop:enable}, enable ? '已开放此目录的桌面对话' : '已关闭此目录的桌面对话');
  }
}
async function removeRoot(root) {
  const current = normalizedPath(root.path);
  const parent = (statusData?.roots || []).filter(r=>current.startsWith(normalizedPath(r.path)+'/'))
    .sort((a,b)=>b.path.length-a.path.length)[0];
  let detail = '撤销这项工作区授权，保留电脑上的文件和对话记录。';
  if (parent) {
    detail += '\n\n上级目录 ' + parent.path + ' 的授权仍然有效。移除后手机还可访问文件、执行任务，'
      + (parent.desktop ? '还可以查看并接续此目录的桌面对话。' : '桌面对话将按上级目录的设置关闭。');
  }
  if (await confirmWith('移除这个工作区？',root.path + '\n\n' + detail + scopeWarning(),'移除工作区')) {
    await post('root-remove',{id:root.id},'已移除工作区');
  }
}
function drawRoots(list) {
  const key = JSON.stringify(list);
  if (rootKey === key) return;
  rootKey = key;
  byId('roots').replaceChildren(...list.map(root => {
    const row = make('div','item folder');
    const actions = make('div','rootActions');
    const toggle = button('桌面对话','toggle',()=>shareRoot(root));
    toggle.setAttribute('aria-pressed', String(!!root.desktop));
    toggle.setAttribute('aria-label', root.path + ' 的桌面对话');
    toggle.title = root.desktop ? '已开启，点击关闭接续' : '已关闭，点击允许接续';
    actions.append(toggle);
    if (!root.primary) {
      const remove = button('移除','link danger',()=>removeRoot(root));
      remove.setAttribute('aria-label','移除工作区 ' + root.path);
      actions.append(remove);
    }
    row.append(folderInfo(root),actions);
    return row;
  }));
}
function drawTasks(list) {
  const key = JSON.stringify([!!statusData,list]);
  if (taskKey === key) return;
  taskKey = key;
  put('taskCount', String(list.length));
  if (!list.length) {
    byId('tasks').replaceChildren(make('p','small',statusData ? '暂无活动任务。' : ''));
    return;
  }
  const labels = {approval:'等待审批',running:'运行中',stopping:'正在停止',queued:'排队中',waiting:'等待回复'};
  byId('tasks').replaceChildren(...list.map(task => {
    const row = make('div','item task');
    const info = make('div','taskInfo');
    const waiting = task.status === 'approval' || task.status === 'waiting';
    const link = make('a','link',waiting ? '查看请求 ↗' : '打开对话 ↗');
    link.href = '/preview?thread=' + encodeURIComponent(task.id);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    info.append(make('strong','',task.title || '新对话'),make('div','caption',task.model));
    row.append(make('span','badge ' + (waiting?'wait':'good'),labels[task.status] || '进行中'), info, link);
    return row;
  }));
}
function drawModels(list) {
  const key = JSON.stringify(list);
  if (modelKey === key) return;
  modelKey = key;
  put('modelCount',list.length ? '可用模型 · ' + list.length : '可用模型');
  if (!list.length) {
    byId('modelList').replaceChildren(make('p','small','暂未获取到模型列表。'));
    return;
  }
  byId('modelList').replaceChildren(...list.map(model => {
    const row = make('div','item model');
    row.append(make('strong','',model.name || model.id));
    if (model.isDefault) row.append(make('span','tag','默认'));
    if (model.name && model.id !== model.name) row.append(make('span','caption', model.id));
    return row;
  }));
}
function projectOptions(data) {
  const known = new Set((data.roots || []).map(r=>normalizedPath(r.path)));
  const options = [];
  for (const option of data.suggestions || []) {
    if (!option.path) continue;
    const key = normalizedPath(option.path);
    if (known.has(key)) continue;
    known.add(key);
    options.push(option);
  }
  return options;
}
function projectControls() {
  if (!byId('chooseProjects').open) return;
  const selected = projects.filter(p=>p.box.checked).length;
  const blocked = busy || !statusData?.ready || statusData.running || stopped;
  byId('saveProjects').disabled = blocked || !selected || batchFinished;
  byId('cancelProjects').disabled = batchRunning;
  for (const {box} of projects) box.disabled = batchRunning || batchFinished;
  if (batchRunning || batchFinished) return;
  const hint = blocked ? '请等待本机 Codex 就绪且当前任务结束。'
    : projects.length ? '已选 ' + selected + ' / ' + projects.length + ' 个目录。只共享文件时请使用「添加文件夹」。'
    : '没有可添加的项目。你也可以返回工作区，手动添加文件夹或开启已有目录的桌面对话。';
  put('batchNote',hint);
}
function openProjects() {
  if (busy || !statusData?.ready || statusData.running) return;
  batchFinished = false;
  projects = projectOptions(statusData).map(option=>{
    const row = make('label','project');
    const box = make('input');
    box.type = 'checkbox';
    box.checked = false;
    box.addEventListener('change',projectControls);
    const info = folderInfo(option);
    const result = make('p','result');
    info.append(result);
    row.append(box,info);
    return {path:option.path,row,box,result};
  });
  byId('projectList').replaceChildren(...projects.map(p=>p.row));
  put('cancelProjects','取消');
  show('saveProjects',!!projects.length);
  byId('chooseProjects').showModal();
  projectControls();
}
async function saveProjects() {
  if (batchFinished || busy || !statusData?.ready || statusData.running) return;
  const selected = projects.filter(p=>p.box.checked);
  if (!selected.length) return;
  const paths = selected.map(p=>p.path).join('\n');
  const confirmed = await confirmWith('授权这 ' + selected.length + ' 个目录和桌面对话？',
    '获此项目授权的设备都可浏览、下载和上传文件，执行任务，并查看、接续这些目录及子目录的历史对话。已单独添加的子目录优先使用自己的设置。\n\n' + paths + scopeWarning(),
    '授权并添加');
  if (!confirmed || busy || !statusData?.ready || statusData.running) return;
  busy = batchRunning = true;
  ++version;
  clearTimeout(pollTimer);
  controls();
  let count = 0;
  let stopReason = '';
  try {
    // Recheck the selected paths against this PC's current catalog before any grants.
    const latest = await call('status');
    if (!latest.ready || latest.running) throw Error('请等待 Codex 就绪且当前任务结束后重试。');
    const candidates = new Set(projectOptions(latest).map(item=>normalizedPath(item.path)));
    for (const [i,project] of selected.entries()) {
      const {path,result} = project;
      put('batchNote','正在添加第 ' + (i+1) + ' / ' + selected.length + ' 个目录…');
      if (!candidates.has(normalizedPath(path))) {
        result.textContent = '目录清单已变化，已跳过。';
        result.className = 'result failed';
        continue;
      }
      try {
        const {root} = await call('root-add',{path,desktop:true});
        if (!root?.path || normalizedPath(root.path)!==normalizedPath(path) || !root.desktop) {
          result.textContent = '未确认桌面对话权限，请返回列表核对。';
          result.className = 'result failed';
          continue;
        }
        result.textContent = '已添加并开放桌面对话';
        count++;
      } catch (error) {
        result.className = 'result failed';
        result.textContent = error.name==='AbortError' ? '请求超时，请返回列表核对。' : error.message;
        if (![400,403,404].includes(error.httpStatus)) {
          stopReason = '已停止提交，请返回工作区核对后再试。';
          break;
        }
      }
    }
  } catch (error) {
    stopReason = error.name==='AbortError' ? '读取目录超时，请稍后重试。' : error.message;
  } finally {
    for (const {result} of selected) {
      if (!result.textContent) result.textContent = '未提交';
    }
    put('batchNote','已确认授权 ' + count + ' / ' + selected.length + ' 个目录。' + stopReason);
    put('cancelProjects','完成');
    show('saveProjects',false);
    batchFinished = true;
    busy = batchRunning = false;
    projectControls();
    await poll();
  }
}
function openRootForm() {
  const data = statusData;
  if (!data || busy) return;
  byId('rootForm').reset();
  show('rootError',false);
  const input = byId('rootPath');
  const options = projectOptions(data);
  byId('suggestions').replaceChildren(...options.map(option=>{
    const select = button('','suggestion',()=>{
      input.value = option.path;
      input.focus();
      show('rootError',false);
    });
    select.append(folderInfo(option));
    return select;
  }));
  show('suggestionsGroup',!!options.length);
  byId('chooseRoot').showModal();
  input.focus();
}
function rootError(message) {
  put('rootError',message);
  show('rootError',true);
}
function pendingQuickCheck(data) {
  return data.networkMode==='cloudflare' && data.network==='online' && data.verifiedAt===null;
}
function pairOptions(data) {
  const fixed=data.fixed?.configured;
  const paused=fixed && !data.fixed.enabled && !!data.fixed.origin;
  const temporary=!fixed && ['local','offline'].includes(data.network);
  const canStart=paused || temporary || (fixed && !endpoint);
  show('generate',!!endpoint);
  show('pairStart',!!canStart);
  put('pairAction',paused?'恢复手机访问':fixed?'查看固定网址设置':'开启临时访问并配对');
  if(endpoint&&pendingQuickCheck(data)){
    put('pairIntro','正在验证临时网址。请保留当前页面，无需重新开启。');
    put('codeHint',pairDeadline?'验证通过后自动出码。手机能访问时也可手动生成。':'可稍后再试，或手动生成配对码，用手机验证。');
  }else if(endpoint){
    put('pairIntro','用手机相机扫码，核对两端数字后在电脑上允许连接。');
    put('codeHint','每个配对码仅可使用一次，5 分钟内有效。');
  }else if(fixed){
    put('pairIntro',paused?'手机访问已暂停。恢复后，已授权的手机可继续使用。':'固定网址暂时不可用。');
    put('codeHint',data.fixed.problem||(!paused?data.networkNote:''));
  }else if(temporary){
    put('pairIntro','确认开启后，这里会显示配对二维码。用手机相机扫码即可。');
    put('codeHint',data.network==='offline'&&data.networkNote?data.networkNote:'通过 Cloudflare 临时访问，重启后需重新配对。');
  }else{
    put('pairIntro','正在建立手机连接…');
    put('codeHint',pairDeadline?'连接成功后会自动显示配对码。':'连接成功后即可生成配对码。');
  }
}
// A single confirmed click applies only to this attempt. Never renew or replace
// an existing pairing code (including one issued from another open dashboard).
function finishPairStart() {
  if(!pairDeadline)return;
  const d=statusData;
  if(!d||stopped||Date.now()>=pairDeadline||d.fixed?.configured||d.networkMode!=='cloudflare'||
     d.pending?.length||d.link||!['connecting','online'].includes(d.network)){
    pairDeadline=0;return;
  }
  if(pairOrigin&&pairOrigin!==endpoint){pairDeadline=0;return}
  if(d.network==='connecting')return;
  pairOrigin=endpoint;
  if(pendingQuickCheck(d))return;
  pairDeadline=0;
  if(endpoint&&!busy)return post('code',{expectedOrigin:endpoint});
}
function renderPair() {
  const now = Date.now();
  const pending = (statusData?.pending || []).filter(r=>r.expires>now);
  const link = statusData?.link;
  const valid = !!(link && link.expires>now && !pending.length);
  show('pairNew',!pending.length && !valid);
  show('pairScan',valid);
  show('requests',pending.length>0);
  drawRequests(pending);
  const qr = byId('qr');
  if (valid) {
    if (qr.getAttribute('src') !== link.qr && /^data:image\/png;base64,/.test(link.qr)) qr.src = link.qr;
    put('code',String(link.code).replace(/\s/g,'').match(/.{1,4}/g)?.join(' '));
    put('expires',countdown(link.expires)+' 后失效');
  } else {
    qr.removeAttribute('src');
    put('code','');
  }
}
const approvalSteps={
  ready:['已启用','请在「已授权设备 → 项目权限」核对手机的逐项审批权限。'],
  review:['待审核','钩子已安装。请到 Codex「设置 → Hooks」核对并信任，再点「检查状态」。'],
  absent:['未安装','在这台电脑上一次性安装审批钩子后，才能向手机转交请求。'],
  unknown:['未能确认','请检查本机 Codex 的 Hooks 设置，再重新检查状态。'],
  offline:['暂不可用','请确认本机 Codex 和随行Codex 已启动，再重新检查状态。']
};
let approvalState='',approvalRequest=null,approvalChanged=false;
function approvalControls(){
  const available=statusData?.bundled===true && !stopped;
  show('approvalSetup',available);
  if(!available){
    approvalState='';approvalRequest=null;approvalChanged=false;
  }
  const [label,hint]=approvalSteps[approvalState]||['尚未检查',''];
  const working=approvalRequest?.action;
  statusBadge('approvalSetupState',working==='status'?'检查中':label,
    working?'':approvalState==='ready'?'good':approvalState?'wait':'');
  put('approvalSetupHint',hint+(approvalChanged?' 已打开的会话可能需要重启 Codex 后才会生效。':''));
  show('approvalInstall',approvalState==='absent');
  show('approvalRemove',['review','ready'].includes(approvalState));
  for(const id of ['approvalCheck','approvalInstall','approvalRemove'])
    byId(id).disabled=!available || busy || !!approvalRequest;
}
async function configureApproval(action){
  if(stopped || busy || approvalRequest || statusData?.bundled!==true)return;
  const install=action==='install';
  if(action!=='status' && (install ? approvalState!=='absent' :
      action!=='remove'||!['ready','review'].includes(approvalState)))return;
  const request=approvalRequest={action};
  approvalControls();
  try{
    if(action!=='status'){
      const change=install?'安装':'移除';
      const accepted=await confirmWith(change+'电脑原会话审批钩子？',
        '将修改本机 Codex 的 hooks.json，仅'+change+'随行Codex 的审批钩子。'+
        (install?'信任后，获授权的手机可按电脑权限逐次决定新请求，超时仍在电脑处理。':
          '移除后，手机将不再接收新的电脑审批请求。')+
        '已打开的会话可能需要重启 Codex 后才会生效。','确认'+change);
      if(!accepted || request!==approvalRequest || busy || stopped || statusData?.bundled!==true)return;
    }
    const result=await call('approval-setup',{action});
    if(request!==approvalRequest)return;
    approvalState=Object.hasOwn(approvalSteps,result?.state)?result.state:'unknown';
    approvalChanged=result?.changed===true;
  }catch{
    if(request===approvalRequest){approvalState='unknown';approvalChanged=false;}
  }finally{
    if(request===approvalRequest){approvalRequest=null;approvalControls();}
  }
}
byId('approvalCheck').onclick=()=>configureApproval('status');
byId('approvalInstall').onclick=()=>configureApproval('install');
byId('approvalRemove').onclick=()=>configureApproval('remove');
const questionSetup={hook:'',tool:''};
let questionBusy=false;
function questionControls(){
  const available=statusData?.bundled===true&&!stopped;
  show('questionSetup',available);
  const disabled=!available||busy||!statusData?.ready||questionBusy;
  byId('questionCheck').disabled=disabled;
  for(const component of ['hook','tool']){
    const hook=component==='hook', state=questionSetup[component];
    const labels={configured:'已配置',ready:'已启用',absent:'未安装',review:'待审核',offline:'暂不可用',unknown:'未能确认'};
    const installed=['configured','review','ready'].includes(state);
    statusBadge(component+'State',questionBusy?'处理中':labels[state]||'尚未检查',
      !questionBusy&&['ready','configured'].includes(state)?'good':'');
    const button=byId(component+'Toggle');
    show(component+'Toggle',installed||state==='absent');
    button.disabled=disabled;
    button.textContent=installed?'移除':'安装';
    button.className=installed?'link danger':'link';
    put(component+'Hint',state==='unknown'?'无法核对，可能存在同名规则或配置冲突。请在 Codex 中检查。':
      state==='offline'?'请先启动 Codex 并登录。':hook?
        state==='review'?'在 Codex 设置 → Hooks 审核 PreToolUse，再检查状态。':
        '新题先交给手机。已回答时取消重复弹窗，通过钩子反馈把答案交回本轮。':
        '可在原会话说「用 ask_phone 问我」。工具变更后，已打开的会话可能需要重启 Codex。');
  }
}
async function configureQuestions(component){
  if(stopped||busy||questionBusy||statusData?.bundled!==true||!statusData.ready)return;
  questionBusy=true;
  questionControls();
  try{
    for(const part of component?[component]:['hook','tool']){
      let action='status';
      if(component){
        const state=questionSetup[part];
        if(!['absent','review','ready','configured'].includes(state))return;
        const install=state==='absent',verb=install?'安装':'移除';
        action=install?'install':'remove';
        const hint=part==='hook'?'仅更新 hooks.json 中随行的 PreToolUse 提问钩子。安装后须在 Codex 审核。':
          '仅更新 config.toml 中的本机 suixing_ask 工具。它可以在原会话等待已授权手机回答。';
        if(!await confirmWith(verb+(part==='hook'?'电脑提问钩子？':'手机答题工具？'),
          hint+' 答案可能出现在 Codex 历史或诊断记录。已打开的会话可能需要重启 Codex。','确认'+verb)||busy||stopped)return;
      }
      try{questionSetup[part]=(await call('question-setup',{component:part,action})).state}
      catch{questionSetup[part]='unknown'}
    }
  }finally{questionBusy=false;questionControls()}
}
byId('questionCheck').onclick=()=>configureQuestions();
for(const part of ['hook','tool'])byId(part+'Toggle').onclick=()=>configureQuestions(part);
function controls() {
  const disabled = busy || !statusData || stopped;
  for (const b of document.querySelectorAll('main button')) b.disabled = disabled;
  approvalControls();
  questionControls();
  byId('generate').disabled = disabled || !endpoint || statusData.network!=='online';
  byId('pairStart').disabled = disabled;
  byId('networkToggle').disabled=disabled || !!statusData?.fixed?.configured && !statusData.fixed.origin;
  byId('startupToggle').disabled=disabled || !statusData?.startup?.available;
  byId('editFixed').disabled=disabled || !statusData?.fixed;
  byId('saveFixed').disabled=disabled || !fixedEditable() || !statusData?.ready;
  byId('removeFixed').disabled=disabled || !!statusData?.fixed?.enabled;
  byId('cancelFixed').disabled=busy;
  if(byId('fixedEditor').open){
    for(const id of ['fixedProvider','fixedOrigin','fixedToken','fixedDays'])byId(id).disabled=disabled || !fixedEditable();
  }
  const waiting=!!statusData?.tasks?.length || !!statusData?.running || !!statusData?.queuedTasks;
  byId('shutdown').disabled = disabled || waiting;
  byId('backup').disabled = disabled || waiting || !statusData?.diagnostics?.canSave;
  byId('checkUpdate').disabled = disabled || checkingVersion;
  byId('findPair').disabled = disabled;
  const cannotEdit = disabled || !!statusData?.running;
  byId('addProjects').disabled = cannotEdit || !statusData?.ready;
  byId('addRoot').disabled = cannotEdit;
  for (const b of document.querySelectorAll('#roots button')) b.disabled = cannotEdit;
  show('workspaceBusy',!!statusData?.running);
  byId('saveRoot').disabled = cannotEdit;
  byId('cancelAdd').disabled = busy;
  byId('rootPath').readOnly = busy;
  byId('rootDesktop').disabled = busy;
  for (const b of byId('suggestions').children) b.disabled = busy;
  projectControls();
}
function showUpgrade(data) {
  const remaining=data.tasks?.length||0;
  const queueNote=data.queuedTasks?'队列中有 '+data.queuedTasks+' 项未完成。请在对应设备的「队列」中处理后再备份或停服。':'';
  put('queueNotice',queueNote);
  show('queueNotice',!!queueNote);
  put('upgradeJobs',data.running||remaining||queueNote?
    (data.running||remaining?'还有'+(remaining?' '+remaining+' 项':'')+'任务待处理，请先完成或确认，再升级。':'')+queueNote:
    '随行任务已结束，可以备份设置和对话索引。');
  const devices=data.devices||[];
  const note=data.fixed?.configured?'已配置固定入口，请核对连接和设备有效期。':
    data.networkMode==='private'?'请在手机访问区域核对私有入口。':
    data.pending?.some(r=>r.expires>Date.now())?'请核对两端数字，选择项目和发送方式，再保存授权。':
    data.network==='connecting'||data.network==='online'&&!data.verifiedAt?'正在验证手机入口，验证后再扫码。':
    data.network!=='online'?'重启后点「开启临时访问并配对」，等待入口验证。旧网址和配对将失效。':
    data.link?.expires>Date.now()?'入口已验证，请扫码。核对两端数字，为自己的可信手机选择项目和直发权限。':
    devices.length?'已配对 '+devices.length+' 台，允许直发 '+devices.filter(d=>d.desktopRelay&&!d.readOnly).length+' 台。可在项目权限中核对。':
    '入口已验证。生成一次性配对码，扫码后重新选择项目和发送方式。';
  put('upgradePair',note);
}
byId('findPair').onclick=()=>{
  if(!statusData||stopped)return;
  renderPair();
  const id=!byId('requests').hidden?'requests':!byId('pairScan').hidden?'pairScan':
    statusData.devices?.length&&statusData.network==='online'?'total':'pairNew';
  byId(id).scrollIntoView?.({block:'center'});
};
byId('checkUpdate').onclick=async()=>{
  if(checkingVersion||busy||stopped||!statusData)return;
  checkingVersion=true;
  controls();
  put('versionResult','正在核对 GitHub 最新正式版…');
  try {
    const r=await call('check-update',{});
    if(!statusData||stopped)return;
    const here=statusData.diagnostics?.version;
    put('versionResult','本机 v'+here+' · 正式版 v'+r.latest+
      (r.newer?' · 有新版可用':r.match?' · 已是最新正式版':' · 本机版本较新'));
    byId('releasePage').href='https://github.com/cuipengdba/SuiXing-Codex/releases/tag/v'+r.latest;
  }catch{
    put('versionResult','暂时无法核对正式版。可稍后再试或打开发布页。');
    byId('releasePage').href='https://github.com/cuipengdba/SuiXing-Codex/releases/latest';
  }finally{
    checkingVersion=false;
    controls();
  }
};
function render(data) {
  if (!data.network) throw Error('状态不可用');
  statusData = data;
  bundled = data.bundled === true;
  show('connectionError',false);
  put('notice',data.notice);
  const setup = !data.ready && !/保存记录|磁盘空间/.test(data.notice || '');
  show('notice',!!data.notice);
  show('setup',setup);
  show('sourceSetup',setup && !bundled);
  show('bundledSetup',setup && bundled);
  put('localNote', bundled
    ? '使用本机已登录的 Codex。安装包已包含 Node.js 和 Cloudflare 官方工具，无需另装其他依赖。默认仅限本机，确认开启后才会开放公网配对页。'
    : '首次启动仅限本机，可先点「打开对话」试用。需要手机访问时，请先检查下方工作区范围，再设置固定网址或开启临时访问。');
  const fixed=data.fixed?.configured;
  show('localNote',!fixed && data.network==='local');
  const needsTunnel = !fixed && ['local','offline'].includes(data.network);
  show('prepareTunnel',needsTunnel && !bundled);
  show('pairText',!needsTunnel || bundled);
  const approval = data.tasks?.some(task=>task.status==='approval');
  const active = !!data.tasks?.length || data.running;
  statusBadge('hostStatus', !data.ready ? 'Codex 未就绪' : approval ? '等待审批' : active ? '任务运行中' : 'Codex 已就绪', data.ready && !approval ? 'good' : 'wait');
  if (data.tasks?.length) byId('hostStatus').setAttribute('href','#liveTasks');
  else byId('hostStatus').removeAttribute('href');
  const state = fixed&&!data.fixed.enabled?['已暂停','']:
    pendingQuickCheck(data)?['待验证','wait']:
    data.networkMode==='cloudflare'&&data.network==='online'&&data.verifiedAt?['入口已验证','good']:
    {online:['已连接','good'], connecting:['正在连接','wait'], offline:['暂不可用','wait'],local:['仅本机','']}[data.network] || ['未知',''];
  statusBadge('network',...state);
  endpoint = data.network==='online' && (!fixed || data.fixed.enabled && data.persistent) ? shortUrl(data.publicUrl) : '';
  put('url',endpoint);
  const entry = byId('installQr');
  const qrAvailable=!!endpoint && /^data:image\/png;base64,/.test(data.installQr || '');
  if (qrAvailable && entry.getAttribute('src')!==data.installQr) entry.src=data.installQr;
  show('installQr',qrAvailable);
  show('address',!!endpoint);
  show('routeNote',!!endpoint);
  const desktop = {shared:['已连接桌面','good'],history:['历史接续',''],offline:['暂不可用','wait']}[data.desktopMode] || ['未连接',''];
  statusBadge('desktopMode',...desktop);
  put('desktopNote', data.desktopNote || (data.desktopMode==='history' ? '请等待电脑当前一轮结束再到手机续聊。同一对话请勿两端同时发送，手机任务结束后可在桌面版重新打开原对话查看更新。' : ''));
  drawRoots(data.roots || []);
  drawTasks(data.tasks || []);
  drawModels(data.models || []);
  put('networkNote',data.networkNote);
  connectionInfo(data);
  showUpgrade(data);
  const diag=data.diagnostics;
  byId('appVersion').hidden=!diag?.version;
  put('appVersion',diag?.version?'v'+diag.version:'');
  if(diag)put('diagnostics',[
    '随行Codex v'+diag.version+(diag.bundled?' 安装版':' 源码版'),
    'Node.js '+diag.runtime+' '+diag.arch,
    diag.connected?'Codex 已连接':'请确认 Codex 登录状态',
    diag.history?'历史已就绪':'等待读取历史',
    diag.canSave?'保存正常':'检查磁盘与权限'
  ].join(' · '));
  put('pairTitle',data.devices?.length ? '配对另一台手机' : '配对手机');
  pairOptions(data);
  put('networkToggle',fixed?(data.fixed.enabled?'暂停手机访问':'恢复手机访问'):
    data.network==='online'||data.network==='connecting'?'关闭手机访问':data.networkMode==='private'?'开启 Cloudflare 临时入口':data.network==='offline'?'重新连接':'开启临时访问');
  byId('networkToggle').className = needsTunnel || (fixed&&!data.fixed.enabled) ? 'solid' : 'link';
  drawDevices(data.devices || []);
  renderPair();
  controls();
  if(data.bundled===true && data.ready && !approvalState)void configureApproval('status');
  if(data.bundled===true && data.ready && !questionSetup.hook)void configureQuestions();
  void finishPairStart();
}
function disconnect() {
  pairDeadline=0;
  show('pairStart',false);
  show('generate',false);
  put('pairIntro','等待电脑服务重新连接…');
  statusData = null;
  endpoint = '';
  renderPair();
  drawDevices([]);
  show('address',false);
  show('installQr',false);
  show('notice',false);
  show('setup',false);
  show('localNote',false);
  show('prepareTunnel',false);
  show('pairText',true);
  show('routeNote',false);
  put('desktopNote','');
  statusBadge('desktopMode','未连接','');
  drawRoots([]);
  drawTasks([]);
  drawModels([]);
  put('networkNote','');
  byId('auditList').replaceChildren();
  byId('appVersion').hidden=true;
  show('queueNotice',false);
  put('upgradeJobs','服务未连接，暂时无法核对待处理任务。');
  put('upgradePair','服务未连接，暂时无法核对配对状态。');
  put('diagnostics','电脑服务未连接。');
  byId('scopeEditor').close();byId('deviceRoots').replaceChildren();
  byId('fixedEditor').close();byId('fixedToken').value='';
  show('fixedPanel',false);
  show('pairingWarning',false);
  put('codeHint','');
  show('connectionError',true);
  const restart = bundled ? '服务已停止。再次使用时，请双击「打开随行Codex」。' : '服务已停止。再次使用时，请双击「启动随行Codex.cmd」或在项目根目录运行 npm start。';
  put('connectionError',stopped ? restart : '暂时无法连接本机服务。请确认程序正在运行，页面会自动重试。');
  statusBadge('hostStatus',stopped?'已停止':'重新连接中','wait');
  byId('hostStatus').removeAttribute('href');
  statusBadge('network','未连接','');
  show('panels',!stopped);
  show('install',!stopped);
  show('voiceHelp',!stopped);
  controls();
}
async function poll() {
  if (stopped || busy) return;
  clearTimeout(pollTimer);
  const seq = ++version;
  try {
    const data = await call('status');
    if (seq === version) render(data);
  } catch {
    if (seq === version) disconnect();
  } finally {
    if (seq === version && !stopped) pollTimer = setTimeout(poll, 2000);
  }
}
async function post(path,payload,message,onError=toast) {
  if (busy || stopped || !statusData) return false;
  busy = true;
  ++version;
  clearTimeout(pollTimer);
  controls();
  try {
    if(path==='backup')put('backupNote','正在备份并核对项目设置和对话索引…');
    const reply=await call(path,payload);
    if(path==='backup'){
      if(!Number.isInteger(reply.count)||reply.count<1||!reply.name)throw Error('未收到完整的备份结果，请核对后重试。');
      put('backupNote','已核对 '+reply.count+' 个文件。备份位置 %LOCALAPPDATA%\\SuixingCodexCommunity-v01\\upgrades\\'+reply.name+'。请勿对外分享。');
    }
    if (path==='shutdown') {
      stopped = true;
      disconnect();
    } else if (message) toast(message);
    return true;
  } catch (err) {
    const reason=err.name==='AbortError'?'请求超时，请检查当前状态。':err.message;
    if(path==='backup')put('backupNote','本次备份未确认成功。'+reason);
    onError(reason);
    return false;
  } finally {
    busy = false;
    if (!stopped) await poll();
  }
}
byId('backup').onclick = () => post('backup',{},'本机备份已完成');
byId('viewModels').onclick = () => byId('models').showModal();
byId('addRoot').onclick = openRootForm;
byId('addProjects').onclick = openProjects;
byId('saveProjects').onclick = saveProjects;
byId('cancelProjects').onclick = () => byId('chooseProjects').close();
byId('chooseProjects').oncancel = event => { if (batchRunning) event.preventDefault(); };
byId('chooseProjects').onclose = () => {
  projects = [];
  byId('projectList').replaceChildren();
};
byId('cancelAdd').onclick = () => byId('chooseRoot').close();
byId('chooseRoot').oncancel = event => { if (busy) event.preventDefault(); };
byId('rootForm').onsubmit = async event => {
  event.preventDefault();
  const path = byId('rootPath').value.trim().replace(/^"(.+)"$/,'$1');
  if (!path) return rootError('请选择文件夹或填写完整路径。');
  if (statusData?.roots?.some(r=>normalizedPath(r.path) === normalizedPath(path))) {
    return rootError('该文件夹已添加。请直接在工作区列表中设置桌面对话。');
  }
  const desktop = byId('rootDesktop').checked;
  if(scopeWarning()&&!await confirmWith('添加这个工作区？',path+scopeWarning(),'确认添加'))return;
  show('rootError',false);
  if (await post('root-add',{path,desktop},'',rootError)) {
    byId('chooseRoot').close();
    toast(desktop ? '已添加工作区并开放桌面对话' : '已添加工作区');
  }
};
byId('generate').onclick = () => {
  if(!endpoint||busy||!statusData||statusData.network!=='online')return;
  pairDeadline=0;
  return post('code',{expectedOrigin:endpoint});
};
byId('pairStart').onclick=()=>{
  if(!statusData||busy||endpoint||stopped)return;
  if(statusData.fixed?.configured){
    if(statusData.fixed.enabled||!statusData.fixed.origin)return openFixed();
    return toggleNetwork(false);
  }
  if(['local','offline'].includes(statusData.network))return toggleNetwork(true);
};
byId('cancelCode').onclick = () => post('cancel-code',{},'配对码已作废');
byId('networkToggle').onclick = () => toggleNetwork(false);
async function toggleNetwork(andPair) {
  if (!statusData||busy||stopped) return;
  pairDeadline=0;
  if(statusData.fixed?.configured){
    const initial=fixedState(statusData), pause=statusData.fixed.enabled;
    const ok=pause ? await confirmWith('暂停固定网址的手机访问？','手机会断开连接。固定网址和有效配对将保留，暂停期间仍会计算有效期。','暂停访问') :
      await confirmWith('恢复固定网址的手机访问？','验证成功后，仍在有效期内的设备可再次访问。以后启动随行Codex 时也会恢复此入口。','恢复访问');
    if(ok && initial===fixedState(statusData))await post(pause?'fixed-pause':'fixed-resume',{});
    return;
  }
  const enabled = !['online','connecting'].includes(statusData.network);
  const tunnelIntro = bundled ? '确认后，程序会启动内置的 Cloudflare 官方工具 cloudflared 并生成临时 HTTPS 网址。' :
    '请先在本机运行 scripts/setup-tunnel.ps1 下载并校验官方 cloudflared。确认后，程序会启动该工具并生成临时 HTTPS 网址。';
  const ok = enabled ? await confirmWith(andPair?'开启临时访问并生成配对码？':'允许通过公网访问手机配对页？',
    tunnelIntro + '任何拿到网址的人都能打开配对页，请只允许自己的设备配对。\n\nWi-Fi 和移动网络下的配对、消息和文件都会经 Cloudflare 中转。重启服务或隧道后，临时网址会变化，需要重新配对并更新主屏幕图标。'+(andPair?'\n\n请保持页面打开。15 分钟内验证通过会自动显示一次性配对码，仍需在电脑核对数字并授权。':''),andPair?'开启并生成配对码':'确认开启手机访问')
    : await confirmWith('关闭手机访问？','手机将断开连接，当前设备授权会失效。重新开启后需要重新配对。','关闭访问');
  if(!ok||!statusData||busy||stopped||statusData.fixed?.configured||
     enabled===['online','connecting'].includes(statusData.network))return;
  const started=await post('network',{enabled});
  if(started&&enabled&&andPair&&statusData){
    pairOrigin='';
    pairDeadline=Date.now()+15*60000;
    pairOptions(statusData);
    await finishPairStart();
  }
}
byId('copyCommand').onclick = async () => {
  try {
    await navigator.clipboard.writeText(byId('tunnelCommand').textContent);
    toast('已复制命令，请在项目根目录的 PowerShell 中运行。');
  } catch {
    toast('请选中命令后手动复制。');
  }
};
byId('copyUrl').onclick = async () => {
  try {
    if (!endpoint) return;
    await navigator.clipboard.writeText(endpoint);
    toast('手机网址已复制，不含配对码');
  } catch {
    toast('请选中网址后手动复制');
  }
};
byId('shutdown').onclick = async () => {
  const note=statusData?.fixed?.configured?'手机将断开连接。固定网址和有效配对将保留，已启用的固定入口会在下次启动时恢复。':
    '手机将断开连接。再次打开服务后需开启手机访问并重新配对。';
  if (await confirmWith('停止随行Codex 服务？',note,'停止服务')) await post('shutdown',{});
};
setInterval(() => { if (statusData) renderPair(); },1000);
poll();
