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
let statusData = null;
let busy = false, stopped = false, pollTimer, toastTimer;
let bundled = false;
let version = 0;
let requestKey, deviceKey, rootKey, taskKey, modelKey;
let endpoint = '';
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
function chooseAccess(device,first){
  const editor=byId('scopeEditor');
  const selected=new Set(device.roots||statusData.roots.map(r=>r.id));
  put('scopeTitle',first?'允许连接前选择项目':'调整这台设备的项目权限');
  const viewOnly=byId('viewOnly'),relay=byId('desktopRelay');
  viewOnly.checked=device.readOnly===true;
  relay.checked=!first && device.desktopRelay===true;
  viewOnly.onchange=()=>{
    relay.disabled=viewOnly.checked;
    if(viewOnly.checked)relay.checked=false;
  };
  viewOnly.onchange();
  byId('deviceRoots').replaceChildren(...statusData.roots.map(root=>{
    const row=make('label','rootOption'),input=make('input');
    input.type='checkbox';input.value=root.id;input.checked=selected.has(root.id);
    const copy=make('span','');
    copy.append(make('strong','',root.name),make('small','',root.path));
    row.append(input,copy);return row;
  }));
  byId('cancelScope').onclick=()=>editor.close();
  byId('saveScope').onclick=async()=>{
    const roots=[...byId('deviceRoots').querySelectorAll('input:checked')].map(x=>x.value);
    if(!roots.length)return toast('至少选择一个项目。需要停止访问时请选择撤销。');
    const readOnly=viewOnly.checked;
    const desktopRelay=!readOnly && relay.checked;
    const scopeVersion=first?undefined:device.scopeVersion??0;
    editor.close();
    await post(first?'decision':'scope',{id:device.id,allow:true,roots,readOnly,desktopRelay,scopeVersion},first?'已允许连接':'已更新项目权限');
  };
  editor.showModal();
  byId('scopeBody').scrollTop=0;
}
function connectionInfo(data){
  put('proxyTarget','手机服务转发目标  http://127.0.0.1:'+data.phonePort);
  const priv=data.networkMode==='private';
  show('privatePanel',!['online','connecting'].includes(data.network));
  put('routeNote',priv?'已验证自有 HTTPS 入口。上次验证 '+time(data.verifiedAt):'Wi-Fi 和移动网络均经 Cloudflare 中转。网址变化后请重新配对并更新主屏幕图标。');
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
      block.append(make('h2','', '核对 '+describe(p.device)+' 上的数字'),make('p','small','只有本人正在配对，且两端数字相同时才允许。'),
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
  const key = JSON.stringify(list.map(d=>[d.id,d.device,time(d.lastSeen),d.expires,d.roots,d.readOnly,d.desktopRelay,d.scopeVersion]));
  if (deviceKey === key) return;
  deviceKey = key;
  if (!list.length) {
    byId('devices').replaceChildren(make('p','small','暂无授权设备。配对后可在这里撤销访问。'));
    return;
  }
  byId('devices').replaceChildren(...list.map((d,i) => {
    const row = make('div','device');
    const info = make('div');
    const label = describe(d.device) + (list.length>1 ? ' · '+(i+1) : '');
    info.append(make('strong','',label), make('div','caption','上次访问 '+time(d.lastSeen)+' · '+time(d.expires)+' 到期'));
    const relay=!d.readOnly && d.desktopRelay===true;
    const permissions=make('div','deviceAccess');
    permissions.append(button('项目权限 · '+(d.roots?.length??statusData.roots.length)+(d.readOnly?' · 只读':' · 可操作'),'link',()=>chooseAccess(d,false)),
      make('span',relay?'relayOn':'caption',relay?'原会话发送已开启':'原会话发送未开启'));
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
async function shareRoot(root) {
  const enable = !root.desktop;
  const title = enable ? '在手机上开放桌面对话？' : '关闭此目录的桌面对话？';
  const detail = enable
    ? '获此项目授权的设备将能查看并接续此目录和子目录的桌面对话，包括其中的历史消息。'
    : '手机将隐藏已接入的桌面对话。文件访问与任务权限仍然保留。';
  if (await confirmWith(title, root.path + '\n\n' + detail + '目录重叠时按更具体的目录设置。', enable ? '允许接续' : '关闭接续')) {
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
  if (await confirmWith('移除这个工作区？',root.path + '\n\n' + detail,'移除工作区')) {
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
    '获此项目授权的设备都可浏览、下载和上传文件，执行任务，并查看、接续这些目录及子目录的历史对话。已单独添加的子目录优先使用自己的设置。\n\n' + paths,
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
function controls() {
  const disabled = busy || !statusData || stopped;
  for (const b of document.querySelectorAll('main button')) b.disabled = disabled;
  byId('generate').disabled = disabled || !endpoint || statusData.network!=='online';
  byId('shutdown').disabled = disabled || !!statusData?.running;
  byId('backup').disabled = disabled || !!statusData?.running || !statusData?.diagnostics?.canSave;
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
    : '首次启动仅限本机，可先点「打开对话」试用。需要手机访问时，请先检查下方工作区范围，再开启 Cloudflare 临时隧道。');
  show('localNote',data.network==='local');
  const needsTunnel = ['local','offline'].includes(data.network);
  show('prepareTunnel',needsTunnel && !bundled);
  show('pairText',!needsTunnel || bundled);
  const approval = data.tasks?.some(task=>task.status==='approval');
  const active = !!data.tasks?.length || data.running;
  statusBadge('hostStatus', !data.ready ? 'Codex 未就绪' : approval ? '等待审批' : active ? '任务运行中' : 'Codex 已就绪', data.ready && !approval ? 'good' : 'wait');
  if (data.tasks?.length) byId('hostStatus').setAttribute('href','#liveTasks');
  else byId('hostStatus').removeAttribute('href');
  const state = {online:['已连接','good'], connecting:['正在连接','wait'], offline:['暂不可用','wait'],local:['仅本机','']}[data.network] || ['未知',''];
  statusBadge('network',...state);
  endpoint = data.network==='online' ? shortUrl(data.publicUrl) : '';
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
  put('codeHint',endpoint ? '每个配对码仅可使用一次' : data.network==='connecting' ? '正在准备手机网址，请稍候。' : '请先开启手机访问，再生成配对码。');
  put('networkToggle',data.network==='online'||data.network==='connecting'?'关闭手机访问':data.networkMode==='private'?'开启 Cloudflare 临时入口':data.network==='offline'?'重新连接':'开启手机访问');
  byId('networkToggle').className = needsTunnel ? 'solid' : 'link';
  drawDevices(data.devices || []);
  renderPair();
  controls();
}
function disconnect() {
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
  put('diagnostics','电脑服务未连接。');
  byId('scopeEditor').close();byId('deviceRoots').replaceChildren();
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
      const reply=await call(path,payload);
      if(path==='backup')put('backupNote','已核对 '+reply.count+' 个文件。备份位置 %LOCALAPPDATA%\\SuixingCodexCommunity-v01\\upgrades\\'+reply.name+'。请勿对外分享。');
    if (path==='shutdown') {
      stopped = true;
      disconnect();
    } else if (message) toast(message);
    return true;
  } catch (err) {
    onError(err.name==='AbortError'?'请求超时，请检查当前状态。':err.message);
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
  show('rootError',false);
  if (await post('root-add',{path,desktop},'',rootError)) {
    byId('chooseRoot').close();
    toast(desktop ? '已添加工作区并开放桌面对话' : '已添加工作区');
  }
};
byId('generate').onclick = () => post('code',{});
byId('cancelCode').onclick = () => post('cancel-code',{},'配对码已作废');
byId('networkToggle').onclick = async () => {
  if (!statusData) return;
  const enabled = !['online','connecting'].includes(statusData.network);
  const tunnelIntro = bundled ? '确认后，程序会启动内置的 Cloudflare 官方工具 cloudflared 并生成临时 HTTPS 网址。' :
    '请先在本机运行 scripts/setup-tunnel.ps1 下载并校验官方 cloudflared。确认后，程序会启动该工具并生成临时 HTTPS 网址。';
  const ok = enabled ? await confirmWith('允许通过公网访问手机配对页？',
    tunnelIntro + '任何拿到网址的人都能打开配对页，请只允许自己的设备配对。\n\nWi-Fi 和移动网络下的配对、消息和文件都会经 Cloudflare 中转。重启服务或隧道后，临时网址会变化，需要重新配对并更新主屏幕图标。','确认开启手机访问')
    : await confirmWith('关闭手机访问？','手机将无法使用当前网址。重新开启后网址会变，需要重新配对。','关闭访问');
  if (ok) await post('network',{enabled});
};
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
  if (await confirmWith('停止随行Codex 服务？','手机将断开连接。再次使用时需要在电脑上重新启动服务并配对。','停止服务')) await post('shutdown',{});
};
setInterval(() => { if (statusData) renderPair(); },1000);
poll();
