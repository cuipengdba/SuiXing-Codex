'use strict';

const $ = id => document.getElementById(id);
const visible = (id, yes) => { $(id).hidden = !yes; };
const write = (id, str) => { if ($(id).textContent !== str) $(id).textContent = str; };
function make(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const use = document.createElementNS(svg.namespaceURI,'use');
  if (name !== 'plane') svg.classList.add('icon');
  use.setAttribute('href','#' + name);
  svg.append(use);
  return svg;
}

// This browser only stores the three appearance choices, independently of chat and login data.
(function appearance() {
  const key = 'sx.appearance.v1';
  const defaults = {theme:'system',size:'17',spacing:'normal'};
  const root = document.documentElement || document.body;
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  const bar = document.querySelector('meta[name="theme-color"]');
  const dialog = $('displayOptions');
  const themes = {system:$('displaySystem'),light:$('displayLight'),dark:$('displayDark')};
  function validate(input) {
    return {
      theme:Object.keys(themes).includes(input?.theme) ? input.theme : defaults.theme,
      size:['15','17','19','21'].includes(input?.size) ? input.size : defaults.size,
      spacing:['compact','normal','relaxed'].includes(input?.spacing) ? input.spacing : defaults.spacing
    };
  }
  let saved = defaults;
  try { saved = validate(JSON.parse(localStorage.getItem(key))); } catch {}
  let preview = saved;
  function paint() {
    const dark = preview.theme === 'dark' || (preview.theme === 'system' && media?.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.messageSize = preview.size;
    root.dataset.messageSpacing = preview.spacing;
    bar?.setAttribute('content',dark ? '#111c20' : '#ffffff');
  }
  function edit(value) {
    preview = validate(value);
    for (const [theme,button] of Object.entries(themes)) {
      button.setAttribute('aria-pressed',String(theme === preview.theme));
    }
    $('displaySize').value = preview.size;
    $('displaySpacing').value = preview.spacing;
    paint();
  }
  if (media?.addEventListener) media.addEventListener('change',paint);
  else media?.addListener?.(paint);
  paint();
  $('displaySettings').onclick = () => {
    if ($('drawer').open) $('drawer').close();
    edit(saved);
    show('displayOptions');
  };
  for (const [theme,button] of Object.entries(themes)) button.onclick = () => edit({...preview,theme});
  $('displaySize').onchange = $('displaySpacing').onchange = () =>
    edit({...preview,size:$('displaySize').value,spacing:$('displaySpacing').value});
  $('displayReset').onclick = () => edit(defaults);
  dialog.addEventListener('close',() => {
    if (!dialog.open) { preview = saved; paint(); }
  });
  $('displayPreferences').onsubmit = event => {
    event.preventDefault();
    saved = preview;
    dialog.close();
    try { localStorage.setItem(key,JSON.stringify(saved)); }
    catch { return toast('浏览器无法保存设置，显示偏好仅在本页生效。'); }
    toast('已保存显示设置。');
  };
})();

let mode = 'boot', screen = 0, timer, toastTimer, retries = 0;
let snapshot = {}, current = null, selected = null, first = true, online = false;
let ticket = 0, posting = false, lastNav = '', contentKey = '';
let findState = null;
const drafts = new Map();
const aliases = new Map();
const projectModels = new Map();
const savedProjects = new Map();
let openChats = [], tabSignature = '', lastViewed = null;
let recipes = [];
const presets = [
  '请结合当前进度，列出已完成、待解决和下一步，先不要改动文件。',
  '请检查最近的改动，按影响大小列出问题、所在文件和修复建议。',
  '请补充回归测试并运行，列出通过、失败和未能验证的项目。',
  '请整理本轮交接说明，写清关键决定、变更文件和回退方法。'
];
let onlyPinned = false, editingId = null, filterKey = '', queueKey = '';
const byThread = id => snapshot.threads?.find(t => t.id === id);
const titleOf = t => aliases.get(t?.id)?.name || t?.title || '未命名对话';
// A tab can recover its own draft after reload. Never persist history, tokens,
// audio or unconfirmed local uploads. Re-pairing changes the server scope.
const draftKey = 'sx.drafts.v2';
let scope = '', saveWarning = false, lastSync = 0;
let serverDelta = 0, expiresTimer, review = null, chosenApproval = null;
const allowedResponses = () => {
  const a = current?.approval;
  const active = !snapshot.readOnly && !!a && (!a.desktop||snapshot.desktopApproval===true&&online&&scope===snapshot.draftScope) && current.control?.canApprove === true && (!a.expires || a.expires > Date.now() + serverDelta);
  return {deny:active,allow:active && a.canAccept !== false};
};
function discardDrafts() {
  clearDesktopUpdate();
  turnWatches.clear();
  hideTurnWatch();
  forgetReading();
  clearCompare();
  clearParallel();
  clearMention();
  resetNotices();
  clearRecipes();
  for (const d of drafts.values()) cancelTransfers(d);
  aliases.clear(); onlyPinned = false; editingId = null; filterKey = queueKey = '';
  $('nickname').value = '';
  $('pinnedOnly').setAttribute('aria-pressed','false');
  for (const id of ['queueRows','enqueueDraft','filterRoot']) $(id).replaceChildren();
  scope = ''; saveWarning = false; drafts.clear();
  resetReviewBatch();seenResults.clear(); clearInbox(); savedProjects.clear(); clearProjects();
  projectModels.clear(); clearModelTarget();
  clearChatTabs();
  try { sessionStorage.removeItem(draftKey); sessionStorage.removeItem('conversation'); } catch {}
}
function saveDrafts() {
  if (!scope || mode !== 'chat') return;
  const entries = [];
  for (const [id,d] of drafts) {
    const files = d.files.filter(f => !f.uploading && f.path).map(({path,name}) => ({path,name}));
    const skipped = d.files.length - files.length;
    if (!d.text && !files.length && !d.pending && !d.forkRequest && id !== null && !skipped) continue;
    if (id === selected && isReadOnly(threadState())) d.waiting = !!d.text;
    entries.push({id,text:d.text,files,rootId:d.rootId,dir:d.dir,model:d.model,effort:d.effort,pending:d.pending,forkRequest:d.forkRequest,waiting:d.waiting,skipped,
      resumeIssue:d.resumeIssue,rootPath:rootById(d.rootId)?.path});
  }
  try {
    sessionStorage.setItem(draftKey,JSON.stringify({scope,entries,selected,watches:[...turnWatches.values()],seenResults:[...seenResults],savedProjects:[...savedProjects.values()],openChats,projectModels:[...projectModels.values()],marks:[...aliases.values()],recipes}));
    saveWarning = false;
  } catch {
    // A stale persisted draft must not come back as an unsent instruction.
    try { sessionStorage.removeItem(draftKey); } catch {}
    if (!saveWarning) toast('浏览器未能保存草稿，请先复制内容再刷新。');
    saveWarning = true;
  }
}
function restoreDrafts(s) {
  scope = s.draftScope || '';
  restoreParallel();
  restoreBookmarks();
  if (!scope) return;
  let cache;
  try { cache = JSON.parse(sessionStorage.getItem(draftKey)); } catch {}
  if (cache?.scope !== scope || !Array.isArray(cache.entries)) return;
  if (!s.readOnly && Array.isArray(cache.watches)) for (const w of cache.watches.slice(-6)) {
    if (w?.room && w.room === readingRoom(byThread(w.id)) &&
        typeof w.lastAnswer === 'string' && typeof w.key === 'string' && Object.hasOwn(watchLabels,w.phase))
      turnWatches.set(w.id,{id:w.id,room:w.room,key:w.key,phase:w.phase,lastAnswer:w.lastAnswer});
  }
  if (Array.isArray(cache.seenResults)) for (const row of cache.seenResults.slice(-120)) {
    if (Array.isArray(row) && row.length===2 && byThread(row[0]) && typeof row[1]==='string') seenResults.set(...row);
  }
  if (!s.readOnly && Array.isArray(cache.savedProjects)) for (const entry of cache.savedProjects) {
    if (entry && rootById(entry.rootId) && entry.rootPath===rootById(entry.rootId).path && typeof entry.dir==='string' && typeof entry.text==='string' &&
        Array.isArray(entry.files) && entry.files.length<=8 &&
        entry.files.every(f=>typeof f?.name==='string' && typeof f?.path==='string')) {
      savedProjects.set(entry.rootId,projectCopy(entry));
    }
  }
  if (Array.isArray(cache.openChats)) {
    for (const item of cache.openChats.slice(0,8)) {
      if (!validChatTab(item) || openChats.some(t=>t.id===item.id)) continue;
      openChats.push({id:item.id,rootId:item.rootId,pin:item.pin===true && openChats.filter(t=>t.pin).length<4});
    }
  }
  if (!s.readOnly && Array.isArray(cache.projectModels)) for (const record of cache.projectModels) {
    if (!record || !rootById(record.rootId) || typeof record.model !== 'string' || typeof record.effort !== 'string') continue;
    if (record.model && record.model.length <= 200 && record.effort.length <= 40)
      projectModels.set(record.rootId,{rootId:record.rootId,model:record.model,effort:record.effort});
  }
  if (Array.isArray(cache.recipes)) recipes = cache.recipes.filter(r => r && rootById(r.rootId) &&
    typeof r.text === 'string' && r.text.trim() && r.text.length <= 4000).slice(0,30);
  if (Array.isArray(cache.marks)) for (const mark of cache.marks) {
    const t = byThread(mark?.id);
    if (t && t.rootId === mark.rootId && rootById(t.rootId) && typeof mark.name === 'string') {
      aliases.set(t.id,{id:t.id,rootId:t.rootId,name:mark.name.slice(0,60),pin:mark.pin === true});
    }
  }
  for (const d of cache.entries) {
    if (!d || typeof d.text !== 'string' || !Array.isArray(d.files) || d.files.length > 8 ||
        !d.files.every(f => typeof f?.name === 'string' && typeof f.path === 'string') ||
        typeof d.dir !== 'string' || !rootById(d.rootId)) continue;
    if (d.rootPath!==undefined && d.rootPath!==rootById(d.rootId).path) continue;
    const t = s.threads.find(t => t.id === d.id);
    if (d.id !== null && (!t || t.rootId !== d.rootId || (t.dir || '') !== d.dir)) continue;
    if (d.pending && (!d.pending.body?.requestId || d.pending.body.id !== d.id ||
        d.pending.body.text !== d.text.trim())) continue;
    if (d.pending?.relay && (s.readOnly || !t || t.source !== 'desktop' ||
        d.pending.body.draftScope !== scope || typeof d.pending.body.requestId !== 'string')) continue;
    if (t?.source!=='desktop' || d.pending || !['policy','occupied'].includes(d.resumeIssue)) delete d.resumeIssue;
    if (!t || s.readOnly || typeof d.forkRequest !== 'string' || !/^[a-z0-9_-]{16,96}$/i.test(d.forkRequest)) delete d.forkRequest;
    drafts.set(d.id,{...d,posting:false,checking:false,forking:false});
  }
  if (drafts.has(null)) savedProjects.delete(drafts.get(null).rootId);
  return cache.selected || 'new';
}
const busy = s => s === 'running' || s === 'approval';
const phone = /iPhone|iPad|iPod|Android/.test(navigator.userAgent);
const scrollPane = $('scroll');

function toast(text) {
  (document.querySelector('dialog[open]') || document.body).append($('toast'));
  write('toast', text);
  visible('toast',true);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => visible('toast',false),4400);
}
// A background poll by itself must never renew the inactivity window.
let lastInteraction=document.hidden?0:Date.now();
function noteInteraction(){if(!document.hidden)lastInteraction=Date.now()}
for(const name of ['pointerdown','keydown','touchstart','visibilitychange'])
  document.addEventListener(name,noteInteraction,{passive:true,capture:true});
async function api(path, body) {
  const activity=!document.hidden&&Date.now()-lastInteraction<60000?lastInteraction:0;
  const abort = new AbortController();
  const binary = body instanceof File;
  const timeout = setTimeout(() => abort.abort(), binary ? 240000 : body ? 30000 : 15000);
  try {
    const response = await fetch('/api/' + path,{
      method:body ? 'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',
      signal:abort.signal,
      headers:{'X-Panel':'1',...(activity?{'X-SX-Active':'1'}:{}),
        ...(body?{'Content-Type':binary?'application/octet-stream':'application/json'}:{})},
      body:binary ? body : body ? JSON.stringify(body):undefined
    });
    if(response.ok&&activity===lastInteraction)lastInteraction=0;
    const data = await response.json().catch(() => null);
    if (response.ok && !data) throw new Error('响应不完整。');
    if (!response.ok || data.ok === false) {
      const error = new Error(data?.error?.message || data?.error || data?.message || '请求失败，请重试');
      error.status = response.status;
      if (path==='send' && response.status===423 && body?.requestId && data?.requestId===body.requestId &&
          data.resumeBlocked==='writerBusy' && typeof data.busyRevision==='string') error.busyRevision=data.busyRevision;
      throw error;
    }
    return data;
  } catch (e) {
    if (e.status) throw e;
    throw new Error(e.name === 'AbortError' ? '电脑响应超时，请先核对当前状态' : '连接中断，请检查手机和电脑的网络');
  } finally { clearTimeout(timeout); }
}
let micConfirmed = false, readingButton = null;
let heldMic = null, autoRead = false, waitingAnswer = null;
let readChoice = null;
const readPageSize = 24;
const voice = globalThis.CodexVoice?.create({
  env:window, changed:voiceChanged, notice:toast, help:reason => explainMic(reason),
  commit(target,text) {
    // A delayed recognizer event must never write into a different conversation or a replaced draft.
    const d = drafts.get(selected);
    if (mode !== 'chat' || target.screen !== screen || target.id !== selected || target.draft !== d) return;
    if (target.focus && !talkBound(target.focus)) return;
    if (d.posting || $('prompt').value !== target.original) return toast('草稿已变更，未写入这次听写。');
    const separator = target.original && !/\s$/.test(target.original) ? '\n' : '';
    d.text = target.original + separator + text;
    setDraft(d.text);
    saveDrafts();
    $('prompt').scrollTop = $('prompt').scrollHeight;
  }
});
function readLabel(button,active,paused) {
  button.setAttribute('aria-pressed',String(active));
  button.replaceChildren(icon(active ? (paused ? 'playVoice':'pauseVoice') : 'speaker'),
    active ? (paused ? '继续':'暂停') : '朗读');
}
function voiceChanged(state) {
  const pinned = nearBottom();
  visible('dictation',state.listening);
  if (!state.listening) heldMic = null;
  $('dictate').classList.toggle('holding',!!heldMic);
  $('dictate').classList.toggle('discarding',!!heldMic?.cancel);
  visible('dictate',!state.listening || heldMic);
  write('micState',state.stopping ? '正在整理…' : heldMic ? (heldMic.cancel ? '松开取消' : '松开写入') : '正在听写…');
  $('finishMic').disabled = state.stopping;
  write('speechPreview',state.transcript);
  $('speechPreview').scrollTop = $('speechPreview').scrollHeight;
  if (readingButton && readingButton !== state.source) readLabel(readingButton,false,false);
  if (readChoice && readChoice.source !== state.source) clearReadChoices(false);
  readingButton = state.source;
  visible('reader',!!state.source && !state.listening);
  $('toggleReader').disabled=state.listening;
  write('readPreview',state.preview);
  write('readPosition',state.source ? (state.interrupted ? '从本句续听 ' : state.paused ? '已暂停 ' : '朗读中 ') + state.index + '/' + state.total : '');
  $('readPrev').disabled = state.index <= 1;
  $('readNext').disabled = state.index >= state.total;
  if (state.source) {
    readLabel(state.source,true,state.paused);
    $('toggleReader').setAttribute('aria-label',state.paused ? '继续朗读' : '暂停朗读');
    $('toggleReader').replaceChildren(icon(state.paused ? 'playVoice' : 'pauseVoice'));
    $('readRate').value = String(state.rate);
    $('readPosition').title = state.interrupted ? '音频已中断，点继续将从本句恢复' : '当前句数 / 总句数';
  }
  controls();
  if (pinned && selected) requestAnimationFrame(end);
}
function explainMic(reason = '') {
  if (mode !== 'chat') return;
  if (reason) micConfirmed = false;
  write('voiceTitle',reason ? '使用键盘听写' : '中文语音输入');
  write('micReason',reason || '语音可能由浏览器或系统的在线服务处理。随行Codex 服务不接收或保存音频。听写文字只追加到当前草稿，请核对后手动发送。');
  visible('acceptMic',!reason);
  visible('holdGuide',!reason);
  show('voiceHelp');
}
function beginMic() {
  if (mode !== 'chat' || document.hidden || $('prompt').readOnly || !voice?.supported) return;
  waitingAnswer = null;
  $('prompt').blur();
  voice.listen({screen,id:selected,focus:talk,draft:draft(),original:$('prompt').value});
}
// Use the pointer sequence only after explicit mic consent. A short tap
// keeps dictation open. A long press commits to the draft on release.
$('dictate').onpointerdown = e => {
  if (e.button !== 0 || !micConfirmed || heldMic || !voice?.supported || $('prompt').readOnly) return;
  heldMic = {id:e.pointerId,at:e.timeStamp,y:e.clientY,cancel:false};
  try { $('dictate').setPointerCapture(e.pointerId); } catch {}
  beginMic();
  if (!voice.state().listening) heldMic = null;
};
$('dictate').onpointermove = e => {
  if (heldMic && heldMic.id === e.pointerId) {
    const cancel = e.clientY < heldMic.y - 52;
    if (cancel !== heldMic.cancel) { heldMic.cancel = cancel; voiceChanged(voice.state()); }
  }
};
function releaseMic(e) {
  if (!heldMic || heldMic.id !== e.pointerId) return;
  const hold = heldMic;
  heldMic = null;
  if (hold.cancel || e.type === 'pointercancel') voice.cancel();
  else if (e.timeStamp - hold.at >= 320) voice.complete();
  else voiceChanged(voice.state());
}
window.addEventListener('pointerup',releaseMic);
window.addEventListener('pointercancel',releaseMic);
$('dictate').oncontextmenu = e => e.preventDefault();
$('dictate').onclick = e => {
  if (micConfirmed && e?.detail && window.PointerEvent) return;
  if (!voice?.supported) return explainMic('当前页面无法使用浏览器语音识别。');
  if (!micConfirmed) return explainMic();
  beginMic();
};
$('acceptMic').onclick = () => {
  if (!$('voiceHelp').open || $('acceptMic').hidden || (talk && !talkBound())) return;
  $('voiceHelp').close();
  micConfirmed = true;
  beginMic();
};
$('finishMic').onclick = () => voice?.complete();
$('cancelMic').onclick = () => voice?.cancel();
function clearReadChoices(cancel) {
  const choice = readChoice;
  readChoice = null;
  $('readLines').replaceChildren();
  write('readRange','');
  if ($('readChoices').open) $('readChoices').close();
  if (cancel && choice?.fresh && readingButton === choice.source) voice.stop();
}
function showReadPage(offset) {
  const choice = readChoice;
  if (!choice || choice.source !== readingButton || offset < 0) return;
  const {index,total} = voice.state();
  if (offset >= total) return;
  choice.offset = offset;
  const lines = voice.segments(offset,readPageSize);
  const buttons = lines.map((text,i) => {
    const position = offset + i + 1;
    const button = make('button');
    button.append(make('span','readNumber',String(position)),make('span','',text));
    if (position === index) button.setAttribute('aria-current','true');
    button.onclick = () => {
      if (readChoice !== choice || choice.offset !== offset || readingButton !== choice.source ||
          !$('readChoices').open || document.hidden || !choice.source.isConnected) return;
      clearReadChoices(false);
      voice.seek(position,true);
    };
    return button;
  });
  $('readLines').replaceChildren(...buttons);
  $('readLines').scrollTop = 0;
  visible('readPages',total > readPageSize);
  $('readBack').disabled = !offset;
  $('readMore').disabled = offset + lines.length >= total;
  write('readRange', (offset + 1) + '–' + (offset + lines.length) + ' / ' + total);
  buttons[index - offset - 1]?.scrollIntoView?.({block:'nearest'});
}
function chooseReading(source,text) {
  if (!source?.isConnected || mode !== 'chat' || document.hidden || readChoice) return;
  const fresh = source !== readingButton;
  waitingAnswer = null;
  if (!voice?.prepare(source,text)) return;
  readChoice = {source,fresh};
  show('readChoices');
  showReadPage(Math.floor((voice.state().index - 1) / readPageSize) * readPageSize);
}
$('readChoices').addEventListener('close',() => {
  if (!$('readChoices').open && readChoice) clearReadChoices(true);
});
$('readBack').onclick = () => { if (readChoice) showReadPage(readChoice.offset - readPageSize); };
$('readMore').onclick = () => { if (readChoice) showReadPage(readChoice.offset + readPageSize); };
$('readPick').onclick = () => chooseReading(readingButton);
$('readPrev').onclick = () => voice?.seek(voice.state().index - 1);
$('readNext').onclick = () => voice?.seek(voice.state().index + 1);
$('toggleReader').onclick = () => voice?.toggle();
$('stopReader').onclick = () => { waitingAnswer = null; voice?.stop(); };
$('readRate').onchange = () => {
  voice?.changeRate(Number($('readRate').value));
  saveSpeechOptions();
  toast('新语速从下一句开始生效。');
};
function saveSpeechOptions() {
  if (!voice) return;
  const {rate,voiceURI} = voice.state();
  try { localStorage.setItem('sx.speech',JSON.stringify({rate,voiceURI})); } catch {}
}
function loadSpeechOptions() {
  try {
    const prefs = JSON.parse(localStorage.getItem('sx.speech'));
    if (prefs) { voice?.chooseVoice(prefs.voiceURI); voice?.changeRate(prefs.rate); }
  } catch {}
}
function showVoices(selectedURI) {
  const list = voice?.voices() || [];
  $('narrator').replaceChildren(new Option('系统默认 · 优先本机中文',''),
    ...list.map(v => new Option(v.name + (v.localService ? ' · 本机' : ' · 可能联网'),v.voiceURI)));
  $('narrator').value = list.some(v => v.voiceURI === selectedURI) ? selectedURI : '';
}
window.speechSynthesis?.addEventListener?.('voiceschanged',() => {
  if ($('voiceOptions').open) showVoices($('narrator').value || voice?.state().voiceURI);
});
$('voiceSettings').onclick = () => {
  $('drawer').close();
  showVoices(voice?.state().voiceURI);
  $('pace').value = String(voice?.state().rate || 1);
  $('autoRead').setAttribute('aria-checked',String(autoRead));
  show('voiceOptions');
};
$('autoRead').onclick = () => {
  const enabled = $('autoRead').getAttribute('aria-checked') === 'true';
  $('autoRead').setAttribute('aria-checked',String(!enabled));
};
$('voicePreferences').onsubmit = event => {
  event.preventDefault();
  voice?.chooseVoice($('narrator').value);
  voice?.changeRate(Number($('pace').value));
  autoRead = $('autoRead').getAttribute('aria-checked') === 'true';
  if (!autoRead) waitingAnswer = null;
  saveSpeechOptions();
  $('voiceOptions').close(); toast('已保存语音设置。');
};
// Focus mode mirrors the actual conversation draft. It owns neither a
// second outbox nor a second recognizer.
let talk=null;
function talkBound(view=talk) {
  return view && view===talk && $('talkPanel').open && mode==='chat' && view.screen===screen &&
    view.scope===scope && view.id===selected && view.d===drafts.get(selected) &&
    view.dir===view.d.dir && view.rootId===view.d.rootId && rootById(view.rootId)?.path===view.path &&
    !!rootById(view.rootId) && view.viewer===!!snapshot.readOnly;
}
function clearTalk() {
  if (!talk) return;
  talk=null;waitingAnswer=null;
  if ($('talkPanel').open) $('talkPanel').close();
  if ($('voiceHelp').open) $('voiceHelp').close();
  if (readChoice) clearReadChoices(false);
  voice?.reset();
  $('talkDraft').value='';
  for (const key of ['Target','Context','Answer','Preview','Files','Hint','Transcript'])
    write('talk'+key,'');
}
function openTalk() {
  if (talk || first || mode!=='chat' || selected && !current || voice?.state().listening) return;
  const d=draft(),root=rootById(d.rootId);
  if (!root) return toast('请先选择有权限的项目。');
  clearHub();closeFind();waitingAnswer=null;voice?.stop();
  talk={d,id:selected,screen,scope,rootId:d.rootId,path:root.path,dir:d.dir,viewer:!!snapshot.readOnly};
  show('talkPanel');renderTalk();
}
function renderTalk() {
  $('hubTalk').disabled=first || !snapshot.roots?.length || !!selected&&!current;
  if (!talk) return;
  // A successful new conversation gets an ID without changing its draft.
  if (talk.newChat && !talk.id && selected && drafts.get(selected)===talk.d) talk.id=selected;
  if (!talkBound()) return clearTalk();
  const d=talk.d, root=rootById(d.rootId), state=voice?.state() || {};
  const answer=current?.messages?.findLast(m=>m.role==='assistant' && m.text)?.text || '';
  write('talkTarget',selected?titleOf(current):'新对话');
  write('talkContext',[root.path || root.name,d.dir,$('modelName').textContent,$('connection').textContent].filter(Boolean).join(' · '));
  write('talkAnswer',answer || (running()?'正在等待回答…':'最近的回答会显示在这里。'));
  if (talk.answer!==answer) {
    talk.answer=answer;
    $('talkAnswer').scrollTop=0;
    if (state.source===$('talkRead')) {
      voice.stop();
      return;
    }
  }
  const supported=!!(voice && window.speechSynthesis && window.SpeechSynthesisUtterance);
  const canRead=!!answer && supported && !state.listening;
  $('talkRead').disabled=$('talkPick').disabled=!canRead;
  $('talkStop').disabled=!state.source;
  if (state.source!==$('talkRead')) readLabel($('talkRead'),!!state.source,state.paused);
  write('talkPreview',state.source?(state.interrupted?'从本句续听 ':state.paused?'暂停 ':'朗读 ')+state.index+'/'+state.total+' · '+state.preview:
    supported?'可选段朗读，自动跳过部分代码与网址。':'当前浏览器不支持朗读，可选中文字使用系统朗读。');
  visible('talkComposer',!talk.viewer);
  if (talk.viewer) return write('talkHint','只读模式，可以查看和朗读回答。');
  if ($('talkDraft').value!==d.text) $('talkDraft').value=d.text;
  $('talkDraft').readOnly=$('prompt').readOnly;
  const listening=!!state.listening;
  visible('talkKeyboard',!listening);
  $('talkKeyboard').disabled=$('talkDraft').readOnly;
  visible('talkMic',!!voice?.supported);
  $('talkMic').setAttribute('aria-pressed',String(listening));
  $('talkMic').disabled=listening?state.stopping:$('prompt').readOnly;
  write('talkMicLabel',listening?(state.stopping?'整理中…':'完成听写'):'开始听写');
  visible('talkTranscript',listening);visible('talkCancel',listening);
  write('talkTranscript',listening?state.transcript || '正在听写…':'');
  $('talkTranscript').scrollTop=$('talkTranscript').scrollHeight;
  visible('talkFiles',!!d.files.length);
  write('talkFiles',d.files.length?'将随附 '+d.files.length+' 个文件 · '+d.files.map(f=>f.name).join('、'):'');
  $('talkSend').disabled=$('send').disabled || !!current?.question || !!d.forkRequest || d.text.length>16000;
  write('talkSend',d.posting?'正在发送…':running()?'确认追加指令':'确认发送');
  write('talkHint',d.posting?'正在提交本次指令。':d.pending?'回执待核对，请回原对话查看，勿重复发送。':
    current?.approval || current?.question?'请回到原对话处理待确认事项。':
    d.text.length>16000?'草稿超过 16000 字符，请先缩短。':
    !voice?.supported?'请点系统键盘，使用键盘听写。核对后手动发送。':
    '听写只写入当前草稿，核对后手动发送。关闭会取消未完成的听写。');
}
$('hubTalk').onclick=openTalk;
$('talkPanel').addEventListener('close',()=>{if (!$('talkPanel').open) clearTalk();});
$('talkRead').onclick=()=>{
  if (!talkBound() || $('talkRead').disabled || document.hidden) return;
  waitingAnswer=null;
  if (voice.state().source) voice.toggle();
  else voice.read($('talkRead'),talk.answer);
};
$('talkPick').onclick=()=>{
  if (!talkBound() || $('talkPick').disabled) return;
  chooseReading(voice.state().source || $('talkRead'),talk.answer);
};
$('talkStop').onclick=()=>{if (talkBound()) {waitingAnswer=null;voice?.stop();}};
$('talkMic').onclick=()=>{
  if (!talkBound() || talk.viewer || $('talkMic').disabled || !voice?.supported || document.hidden) return;
  if (voice.state().listening) return voice.complete();
  $('talkDraft').blur();voice.interrupt();
  if (!micConfirmed) return explainMic();
  beginMic();
};
$('talkCancel').onclick=()=>{if (talkBound()) voice?.cancel();};
$('talkKeyboard').onclick=()=>{
  if (!talkBound() || talk.viewer || $('talkDraft').readOnly) return;
  voice?.interrupt();$('talkDraft').focus?.();
};
$('talkDraft').oninput=()=>{
  if (!talkBound() || talk.viewer || $('talkDraft').readOnly || !editableDraft()) return;
  setDraft($('talkDraft').value);
  $('prompt').oninput();
};
$('talkSend').onclick=()=>{
  if (!talkBound() || talk.viewer || $('talkSend').disabled || $('send').disabled || !editableDraft() ||
      $('talkDraft').value!==talk.d.text || $('prompt').value!==talk.d.text || document.hidden) return;
  talk.newChat=!selected;
  voice?.stop();$('talkDraft').blur();
  submitDraft('send');
};

function interruptSpeech() {
  waitingAnswer = null;
  if (heldMic?.cancel) voice?.cancel();
  heldMic = null;
  voice?.interrupt();
}
navigator.mediaDevices?.addEventListener?.('devicechange',interruptSpeech);
window.addEventListener('pagehide',interruptSpeech);

function authorizeView(next, msg = '', check = '') {
  clearStation();clearTrace();
  clearEditor();
  closeSlash();
  renderActivity();
  clearQuestions();
  clearHub();
  closeFind();
  waitingAnswer = heldMic = null; autoRead = false;
  clearReview();
  voice?.reset();
  micConfirmed = false;
  clearTimeout(timer);
  screen++; ticket++; mode = next; retries = 0;
  closeDialogs();
  visible('login',next !== 'chat');
  visible('chat',next === 'chat');
  visible('pairEntry',next !== 'waiting');
  visible('waiting',next === 'waiting');
  visible('install', next === 'login' && !navigator.standalone);
  write('pairError',msg);
  write('digits',String(check).padStart(4,'0'));
  $('code').value = '';
  $('code').disabled = next !== 'login';
  $('pair').disabled = next !== 'login';
  write('pair',next === 'boot' ? '正在检查连接…' : '连接电脑');
  if (next === 'chat') {
    loadSpeechOptions();
    first = true; clearThread(); controls();
    refresh();
  } else if (next === 'waiting') {
    write('waitState','等待电脑确认…');
    timer = setTimeout(checkSession,2000);
  } else {
    selected = current = null;
    snapshot = {}; lastNav = contentKey = '';
    discardDrafts(); setDraft('');
    for (const id of ['messages','files','threads','detail','host','folderPath','approvalTitle','workspace','title','notice']) $(id).replaceChildren();
    online = false; desktopThreads = []; desktopCursor = null; listTicket++; fileTicket++; olderTicket++;
    for (const id of ['entries','model','effort','path','root','older','attachments','threadInfo','fileInfo','projectName','modelName','toast',
      'step','synced','desktopHint','relayChecked','relayReadiness','pairReadiness','speechPreview','queueCount','receiptText','returnTask','loading','diffHint','fileInfo']) $(id).replaceChildren();
    $('query').value = ''; $('project').title = $('settings').title = ''; visible('toast',false);
  }
}
async function checkSession() {
  const stamp = screen;
  try {
    const s = await api('session');
    if (stamp !== screen) return;
    if (s.authenticated) { snapshot = s; visible('logout',!s.computer); return authorizeView('chat'); }
    if (s.pending) return authorizeView('waiting','',s.check || '');
    authorizeView('login',mode === 'waiting' ? '配对已取消或失效，请使用新的配对码。':'');
  } catch (err) {
    if (stamp !== screen) return;
    if (mode === 'boot' && (!err.status || err.status >= 500)) {
      write('pairError','正在尝试重新连接电脑…');
      timer = setTimeout(checkSession,3000);
    } else if (mode === 'waiting' && !err.status) {
      write('waitState','连接中断，正在重试…');
      timer = setTimeout(checkSession,2000);
    } else authorizeView('login', err.status === 401 ? '' : err.message);
  }
}
async function pair(code) {
  if (posting) return;
  posting = true;
  $('pair').disabled = $('code').disabled = true;
  write('pair','正在配对…'); write('pairError','');
  try {
    const s = await api('pair',{code});
    if (s.pending) authorizeView('waiting','',s.check || '');
    else await checkSession();
  } catch(err) { authorizeView('login',err.message); }
  finally { posting = false; }
}
$('code').oninput = () => {
  $('code').value = $('code').value.replace(/\s/g,'').replace(/(.{4})(?=.)/g,'$1 ');
  write('pairError','');
};
$('pairForm').onsubmit = e => {
  e.preventDefault();
  if (mode !== 'login') return;
  const code = $('code').value.replace(/\s/g,'');
  if (!/^\d{12}$/.test(code)) return write('pairError','请输入电脑显示的 12 位数字配对码');
  pair(code);
};
async function logout() {
  const waiting = mode === 'waiting';
  if (!waiting && !confirm('退出后，这台设备下次使用时需要重新配对。确定退出吗？')) return;
  voice?.reset();
  for (const d of drafts.values()) {
    cancelTransfers(d);
    d.files = d.files.filter(f => !f.uploading);
  }
  saveDrafts(); renderAttachments();
  clearTimeout(timer); ticket++; screen++;
  closeDialogs();
  try {
    await api('logout',{});
    authorizeView('login');
  } catch(err) {
    if (err.status === 401) return authorizeView('login');
    toast('操作未完成，' + err.message);
    if (waiting) checkSession(); else refresh();
  }
}
$('cancelPair').onclick = $('logout').onclick = logout;

const threadState = () => current || snapshot.threads?.find(t => t.id === selected);
const isReadOnly = t => !!snapshot.readOnly || !!t?.desktopBusy || ['other','desktop','waiting','readOnly'].includes(t?.control?.mode);
const controlLabels = {local:'可操作',other:'其他设备',desktop:'电脑执行中',ready:'可继续',waiting:'待同步'};
function resumeProjectDraft(rootId) {
  if (selected!==null || !savedProjects.has(rootId) || !rootById(rootId) || snapshot.readOnly) return false;
  const restored=savedProjects.get(rootId);
  savedProjects.delete(rootId);
  drafts.set(null,restored);
  setDraft(restored.text); renderAttachments(); saveDrafts();
  return true;
}
const draft = () => {
  if (!drafts.has(selected)) {
    const thread = threadState();
    const root = snapshot.roots?.find(r => r.primary) || snapshot.roots?.[0];
    if (resumeProjectDraft(root?.id)) return drafts.get(null);
    const defaults = selected === null ? projectDefault(root?.id) : null;
    const model = modelById(thread?.model || defaults?.model);
    drafts.set(selected,{
      text:'', files:[], rootId:thread?.rootId || root?.id || '', dir:thread?.dir || '',
      model:model?.id || '', effort:defaults?.effort || (model?.efforts?.includes(thread?.effort) ? thread.effort : ''), posting:false
    });
  }
  return drafts.get(selected);
};
const rootById = id => snapshot.roots?.find(r => r.id === id);
const modelById = id => snapshot.models?.find(m => m.id === id);
const active = () => (snapshot.threads || []).filter(t => busy(t.status) || snapshot.activeIds?.includes(t.id));
const running = () => !!selected && (busy(current?.status) || active().some(t => t.id === selected));
const params = values => new URLSearchParams(values).toString();
const leaf = path => path?.split(/[\\/]/).filter(Boolean).pop() || '';
const bytes = size => size >= 1048576 ? (size/1048576).toFixed(1) + ' MB' : Math.ceil(size/1024) + ' KB';
const labels = {none:'无',minimal:'最小',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最高',ultra:'极高',persistent:'持续'};
const effortLabel = effort => labels[effort] || effort;
const uploading = d => d.files.some(f => f.uploading);
let desktopTab = false, desktopThreads = [], desktopCursor, listTicket = 0, listError = '', loadingList = false;
let opening = '', olderTicket = 0, olderCursor, fileTicket = 0, browseRoot = '', browseDir = '', fileOffset;
let historyId = null, historyPage = null;

function closeDialogs() {
  clearMarks();
  clearBoard();
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
}
function show(id) {
  voice?.cancel();
  const modal = $(id);
  if (!modal.open) modal.showModal();
}
for (const button of document.querySelectorAll('[data-dismiss]')) {
  button.onclick = () => button.closest('dialog').close();
}
for (const modal of document.querySelectorAll('dialog')) {
  modal.onclick = e => {
    if (e.target !== modal) return;
    const box = modal.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) modal.close();
  };
  modal.addEventListener('close',() => {
    if (modal.contains($('toast'))) document.body.append($('toast'));
  });
}
function notifyError(err) {
  if (err.status === 401) authorizeView('login','授权已失效，请重新配对。');
  else toast(err.message);
}

function pinLabel(pin) {
  $('togglePin').setAttribute('aria-pressed',String(pin));
  write('togglePin',pin ? '★ 已收藏并置顶' : '☆ 收藏并置顶');
}
function editThread(id) {
  const t = byThread(id);
  if (!t || !rootById(t.rootId)) return;
  editingId = id;
  $('nickname').value = aliases.get(id)?.name || '';
  pinLabel(!!aliases.get(id)?.pin);
  show('threadMeta');
}
$('togglePin').onclick = () => pinLabel($('togglePin').getAttribute('aria-pressed') !== 'true');
$('threadEdit').onsubmit = e => {
  e.preventDefault();
  const t = byThread(editingId);
  $('threadMeta').close();
  if (!t || !rootById(t.rootId)) return;
  const name = $('nickname').value.trim().slice(0,60), pin = $('togglePin').getAttribute('aria-pressed') === 'true';
  $('nickname').value = ''; editingId = null;
  if (!name && !pin) aliases.delete(t.id);
  else aliases.set(t.id,{id:t.id,rootId:t.rootId,name,pin});
  lastNav = '';
  saveDrafts(); controls(); renderNav();
};
$('pinnedOnly').onclick = () => {
  onlyPinned = !onlyPinned;
  $('pinnedOnly').setAttribute('aria-pressed',String(onlyPinned));
  $('threadPane').scrollTop = 0; renderNav();
};
$('filterRoot').onchange = () => { $('threadPane').scrollTop = 0; renderNav(); };
function renderNav() {
  if (!$('drawer').open) return;
  const roots = snapshot.roots || [], rootKey = JSON.stringify(roots);
  if (filterKey !== rootKey) {
    filterKey = rootKey;
    const existing = $('filterRoot').value;
    $('filterRoot').replaceChildren(new Option('全部项目',''),...roots.map(r => new Option(r.name || r.path,r.id)));
    $('filterRoot').value = rootById(existing) ? existing : '';
  }
  const project = $('filterRoot').value;
  const search = $('query').value.trim().toLowerCase();
  const list = [...(desktopTab ? desktopThreads : (snapshot.threads || []))];
  list.sort((a,b) => Number(!!aliases.get(b.id)?.pin) - Number(!!aliases.get(a.id)?.pin));
  const key = JSON.stringify([desktopTab,selected,search,project,onlyPinned,list,loadingList,listError,desktopCursor,opening]);
  if (key === lastNav) return;
  lastNav = key;
  const buttons = [];
  for (const t of list) {
    if (!rootById(t.rootId) || (project && project !== t.rootId) || (onlyPinned && !aliases.get(t.id)?.pin)) continue;
    const name = titleOf(t);
    const desktop = desktopTab || t.source === 'desktop';
    const dir = t.workspace || t.dir || rootById(t.rootId)?.name || '';
    if (search && ![name,t.title,dir,rootById(t.rootId)?.name].join(' ').toLowerCase().includes(search)) continue;
    const button = make('button','thread');
    button.classList.toggle('chosen',selected === t.id);
    button.classList.toggle('busy',busy(t.status));
    button.classList.toggle('pending',t.status === 'approval');
    const date = new Date(t.updatedAt);
    const time = opening === t.id ? '正在打开…' : t.status === 'approval' ? (t.decision==='answer'?'待回答':'待确认') : t.status === 'running' ? '进行中'
      : t.status === 'error' ? '异常' : Number.isNaN(+date) ? '' : (date.getMonth()+1) + '/' + date.getDate();
    const label = make('span','rowLabel');
    label.append(make('strong','',name),make('span','',(desktop ? '电脑' : '手机') + (dir ? ' · ' + leaf(dir) : '')));
    button.append(icon(desktop ? 'pc':'mobile'),label,make('small','',time));
    button.disabled = !!opening;
    button.onclick = () => desktopTab ? openDesktop(t.id) : switchTo(t.id);
    if (byThread(t.id)) {
      const row = make('div','threadRow'), pin = aliases.get(t.id)?.pin;
      const edit = make('button',pin ? 'editThread pinned':'editThread');
      edit.append(pin ? '★' : icon('edit'));
      edit.setAttribute('aria-label','改名或收藏 ' + name);
      edit.onclick = () => editThread(t.id);
      row.append(button,edit); buttons.push(row);
    } else buttons.push(button);
  }
  $('threads').replaceChildren(...buttons);
  const more = desktopTab && !!desktopCursor;
  const granted = snapshot.roots?.some(r => r.desktop);
  const empty = onlyPinned ? '未找到收藏。可在最近对话右侧点编辑图标收藏。' :
    search || project ? (more ? '已加载的对话里没有匹配项' : '没找到匹配的对话')
    : desktopTab ? (granted ? '还没有可接续的电脑对话' : '请先在电脑管理页授权桌面对话所在的目录。') : '还没有对话';
  const info = listError || (buttons.length ? '' : loadingList ? '正在读取电脑对话…' : empty);
  visible('threadInfo',!!info);
  write('threadInfo',info);
  visible('moreThreads',more || !!listError);
  write('moreThreads',loadingList ? '正在加载…' : listError ? '重试' : search ? '继续搜索更早的对话' : '加载更多对话');
  $('moreThreads').disabled = loadingList || !!opening;
  $('refreshList').disabled = loadingList || !!opening;
}
async function loadDesktop(more = false) {
  const request = ++listTicket, stamp = screen;
  if (!more) { desktopThreads = []; desktopCursor = null; }
  loadingList = true; listError = ''; renderNav();
  try {
    const s = await api('desktop' + (desktopCursor ? '?' + params({cursor:desktopCursor}) : ''));
    if (stamp !== screen || request !== listTicket) return;
    const ids = new Set(desktopThreads.map(t => t.id));
    desktopThreads.push(...s.threads.filter(t => !ids.has(t.id)));
    desktopCursor = s.nextCursor;
  } catch (err) {
    if (stamp !== screen || request !== listTicket) return;
    if (err.status === 401) return notifyError(err);
    listError = err.message;
  } finally {
    if (stamp === screen && request === listTicket) { loadingList = false; renderNav(); }
  }
}
function tab(desktop) {
  desktopTab = desktop; listTicket++; listError = ''; loadingList = false; opening = '';
  onlyPinned = false; $('pinnedOnly').setAttribute('aria-pressed','false');
  $('query').value = ''; $('threadPane').scrollTop = 0;
  $('desktop').setAttribute('aria-pressed',String(desktop));
  $('recent').setAttribute('aria-pressed',String(!desktop));
  if (desktop) loadDesktop();
  else renderNav();
}
function openDrawer(desktop) {
  show('drawer'); tab(desktop);
}
async function openDesktop(id) {
  if (opening) return;
  const request = ++listTicket, stamp = screen;
  loadingList = false; opening = id; renderNav();
  try {
    const result = await api('open',{id});
    if (stamp === screen && request === listTicket && $('drawer').open) switchTo(result.id);
  } catch (err) {
    if (stamp === screen && request === listTicket) notifyError(err);
  } finally {
    if (stamp === screen && request === listTicket) { opening = ''; renderNav(); }
  }
}
$('history').onclick = () => openDrawer(false);
$('resume').onclick = () => openDrawer(true);
$('desktop').onclick = () => tab(true);
$('recent').onclick = () => tab(false);
$('query').oninput = () => { $('threadPane').scrollTop = 0; renderNav(); };
$('moreThreads').onclick = () => loadDesktop(true);
$('refreshList').onclick = () => desktopTab ? loadDesktop() : refresh();
$('drawer').addEventListener('close',() => { listTicket++; opening = ''; });

function setDraft(value) {
  $('prompt').value = value;
  $('grow').dataset.text = value;
}
function switchTo(id) {
  rememberReading();
  waitingAnswer = heldMic = null;
  voice?.reset();
  closeDialogs();
  selected = id; current = null; first = false;
  setDraft(id ? '' : drafts.get(null)?.text || '');
  saveDrafts();
  clearThread();
  controls();
  refresh();
}
let conversationView=0;
function clearThread() {
  conversationView++;
  readingPaused = !!selected;
  readingNotice = null;
  clearArrivals();
  showRecovery();
  clearEditor();
  closeSlash();
  clearQuestions();
  renderActivity();
  clearMention();
  forkNavigation++;
  clearHub();
  clearHandoff();
  closeFind();
  clearReview();
  contentKey = ''; olderTicket++; olderCursor = null; historyId = historyPage = null;
  for (const id of ['older','messages','files','attachments']) $(id).replaceChildren();
  lastSync = 0;
  clearDesktopUpdate();
  for (const id of ['earlier','approval','working','bottom','attachments','progress','receipt']) visible(id,false);
  write('loading','正在加载对话…'); visible('loading',true);
  visible('welcome',!selected); visible('timeline',!!selected);
  scrollPane.scrollTop = 0;
  if (!selected && drafts.has(null)) renderAttachments();
}
function relayWaiting(thread,d) {
  return !!d?.pending?.relay || d?.relayQueued || ['queued','unknown'].includes(thread?.control?.desktopDelivery);
}
function queueSupport(){
  return current?.queueSupport||snapshot.queueSupport;
}
function showReadiness(thread,root,d,ready){
  const count=snapshot.roots?.filter(r=>r.desktop).length||0;
  const desktop=thread?.source==='desktop';
  const initial=!selected;
  visible('pairReadiness',initial&&!first);
  visible('relayReadiness',desktop&&!!current&&!thread.question?.desktop);
  const id=initial?'pairReadiness':'relayReadiness';
  if(!initial&&(!desktop||!current))return;
  const queue=queueSupport();
  const why=!ready?'等待电脑连接后复查':
    snapshot.readOnly?'设备只读，无法发送':
    !count?'请在电脑为项目开启「桌面对话」':
    !initial&&!root?.desktop?'请在电脑为此项目开启「桌面对话」':
    !snapshot.desktopRelay?'仅普通发送。可在电脑「项目权限」开启直发':
    queue==='unsupported'?'不支持原会话队列，请升级电脑 Codex':
    queue==='checking'?'已授权，正在核对电脑队列':
    queue==='supported'?'已授权，支持原会话队列':
    queue==='unknown'?'已授权，暂时无法核对队列，请稍后刷新':'已授权，打开原会话时核对队列';
  if(initial)return write(id,(count?count+' 个项目开放桌面对话 · ':'')+why);
  if(!ready||snapshot.readOnly||!root?.desktop)return write(id,why);
  const mode=thread.control?.mode;
  const stage=mode==='desktop'?'电脑正在回答，等本轮结束':mode==='local'?'本轮使用已有模型':
    mode!=='ready'?'等待本轮结束':thread.control?.writerBusy?'电脑仍占用原会话':'写入权发送时核对';
  const route=!snapshot.desktopRelay||queue==='unsupported'?why+' · 普通发送用手机所选模型':
    imageDraft(d)?'图片直发前须核对，沿用桌面设置':
    d.files?.length?'附件用普通发送，使用手机所选模型':
    (queue==='supported'?'可直发':why)+' · 普通用手机所选模型，直发沿用桌面设置';
  write(id,stage+' · '+(mode==='ready'?route:why));
}
function imageDraft(d) {
  return !!d.files?.length && d.files.every(f=>f.path && !f.error && !f.uploading && /\.(png|jpe?g|webp)$/i.test(f.path));
}
function sameFiles(paths,d) {
  return paths.length===d.files.length && paths.every((path,i)=>path===d.files[i].path);
}
function relayAvailable(d) {
  return mode==='chat' && !first && !!selected && current?.id===selected && current.source==='desktop' &&
    current.control?.mode==='ready' && current.control.canSend===true &&
    !current.approval && !current.question && !isReadOnly(current) && !running() && !relayWaiting(current,d) &&
    snapshot.desktopRelay===true && queueSupport()!=='unsupported' && !!scope && snapshot.draftScope===scope && !!current.revision &&
    !!d?.rootId && current.rootId===d.rootId && (current.dir||'')===d.dir && byThread(selected)?.rootId===d.rootId &&
    !!rootById(d.rootId) && rootById(d.rootId).desktop!==false;
}
function relayBlock(d,textOnly=false) {
  if (!online || !snapshot.ready) return '请等待电脑重新连接。';
  if (!globalThis.crypto?.randomUUID) return '请使用支持生成请求编号的浏览器。';
  if (d.posting || d.pending || d.checking || d.forking || d.forkRequest) return '请先核对上一次提交的结果。';
  if (d.files.some(f=>!f.path||f.uploading||f.error)) return '请先完成附件上传。';
  if (d.files.length && !textOnly && !imageDraft(d)) return '这些附件需要普通发送。仅直发文字会把附件留在草稿中。';
  if (voice?.state().listening || slashQuery()!==null) return '请先完成当前输入。';
  if (snapshot.queue?.some(row=>row.threadId===selected && ['running','waiting','paused'].includes(row.status)))
    return '请先在队列中处理这条对话的任务。';
  if (!d.text.trim() || $('prompt').value!==d.text) return '输入文字，交给电脑在原会话中处理。';
  if (d.text.trim().length>16000) return '请将消息缩短到 16000 字符以内。';
  return '';
}
function resumeGuidance(d,direct,reason) {
  if (!online || !snapshot.ready) return '请等待电脑重新连接。';
  if (direct && current.control?.writerBusy && !d.files.length)
    return reason || '点发送箭头确认直发，沿用电脑端权限。电脑已关闭对话时可重试普通发送。';
  if (direct) return reason || '核对草稿后点「发送到电脑原会话」，沿用电脑端的模型和权限。';
  if (snapshot.desktopRelay===false)
    return (d.text?'请先复制草稿。':'')+'在电脑「已授权设备 → 项目权限」选择「可直发电脑原会话」，保存后刷新手机。';
  if (queueSupport()==='unsupported') return '此版本不能直发，请更新电脑 Codex，或在电脑释放后重试普通发送。';
  if (snapshot.desktopRelay && d.files?.length) return '直发暂不可用，附件已保留。';
  return '请刷新进度，核对电脑端的原会话和工作区设置。';
}
function controls() {
  if (mode !== 'chat') return;
  showRecovery();
  const thread = threadState(), tasks = active(), isRunning = running();
  const other = tasks.filter(t => t.id !== selected);
  const pending = other.find(t => t.status === 'approval');
  const desktop = thread?.source === 'desktop', locked = isReadOnly(thread), control = thread?.control;
  const d = drafts.get(selected) || (selected && !thread ? {} : draft());
  const root = rootById(d.rootId);
  const ready = online && snapshot.ready !== false;
  const noProjects = ready && Array.isArray(snapshot.roots) && !snapshot.roots.length;
  const viewer = !!snapshot.readOnly;
  $('chat').dataset.viewer = String(viewer);
  $('new').disabled = $('start').disabled = viewer;
  visible('new',!viewer); visible('start',!viewer);
  $('useRecipe').disabled = viewer;
  visible('useRecipe',!viewer);
  write('welcomeTitle',viewer ? '查看电脑上的进展' : '想让电脑做什么？');
  write('resumeLabel',viewer ? '查看电脑上的对话' : '继续电脑上的对话');
  const available = ready && (!selected || !!current) && !locked;
  const limit = !isRunning && tasks.length >= snapshot.limit;
  const hasUploads = !!d.files && uploading(d);
  const failedUploads = d.files?.some(f => f.error);
  const frozen = !!(d.posting || d.pending);
  const deskAsk=ready&&pendingQuestions()?.desktop===true;
  const status = !online ? (retries ? '断线重连中…':'正在连接…') : !ready ? '电脑未就绪' :
    deskAsk ? '等你回答' :
    thread?.approval?.desktop ? '等你审批' :
    desktop&&thread?.turnReport?.phase==='approval'?'电脑待审批':
    desktop&&thread?.turnReport?.phase==='question'?'电脑待回答':
    desktop&&thread?.turnReport?.desktop?'同步进度中':locked ? '仅查看' :
    thread?.status === 'approval' ? '等待确认' : d.posting ? '提交中…' : isRunning ? '正在执行' :
    hasUploads ? '正在上传…' : '电脑在线';
  write('connection',viewer ? '只读 · ' + (ready ? '电脑在线' : status) :
    (selected && thread ? (desktop ? '电脑对话 · ' : '手机对话 · ') : '') + status);
  $('connection').className = !ready || locked ? 'wait':'online';
  write('title',thread ? titleOf(thread) : '随行Codex');
  write('host',snapshot.name || '我的电脑');
  const path = thread?.workspace || (root ? [root.path,d.dir].filter(Boolean).join('\\') : snapshot.workspace);
  write('folderPath',path || '手机工作区');
  write('workspace',noProjects ? '等待电脑分配项目' : root ? '工作目录 · ' + (leaf(d.dir) || root.name) : '在这里发送任务，随时查看进度');
  const notice = snapshot.notice || (online && !ready ? '请在电脑上检查 Codex 的登录状态。' :
    noProjects ? '当前设备尚未获准访问项目。请在电脑管理页为这台设备选择目录。' :
    ready && !root && (!selected || current) ? '工作目录不可用，请在电脑端授权，或新建对话选择其他目录。' :
    limit ? '已有 ' + snapshot.limit + ' 个任务，请点顶部「队列」安排稍后发送。' : thread?.conflict || '');
  visible('notice',!!notice); write('notice',notice);
  $('history').classList.toggle('active',!!tasks.length);
  $('history').classList.toggle('pending',tasks.some(t => t.status === 'approval'));
  visible('returnTask',!!other.length);
  $('returnTask').classList.toggle('pending',!!pending);
  write('returnTask',pending ? '有其他任务需要确认，点此查看' : '另有 ' + other.length + ' 个任务进行中 · 查看');
  const waitingDraft = d.waiting && !!d.text && !locked && control?.mode === 'ready';
  const previousDelivery=control?.desktopDelivery;
  const delivery=desktop&&!viewer && (d.pending?.relay?'unknown':d.relayQueued?'queued':
    previousDelivery==='received'&&(control.writerBusy||locked&&control.mode!=='desktop')?null:previousDelivery);
  const answering=delivery==='received'&&control?.desktopStage==='answering';
  const checked=delivery&&delivery===previousDelivery&&control?.desktopCheckedAt;
  const checkedText=Number.isFinite(checked)&&checked>0?new Date(checked).toTimeString().slice(0,8)+' 核对':'';
  write('relayChecked',checkedText);
  visible('relayChecked',!!checkedText);
  const waitingRelay=relayWaiting(thread,d);
  const occupied=!!control?.writerBusy&&!viewer&&!locked&&!waitingRelay;
  showReadiness(thread,root,d,ready);
  const direct=relayAvailable(d), reason=direct?relayBlock(d):'';
  const hasFiles=direct && !!d.files?.length && !hasUploads && !failedUploads;
  const unsupported=hasFiles && !imageDraft(d);
  const useDesktop=occupied && direct && !unsupported;
  const grantNeeded=occupied && snapshot.desktopRelay===false;
  const blockedDraft=desktop && !locked && !isRunning && !waitingRelay && !frozen &&
    control?.mode==='ready' && d.text?.trim() && d.resumeIssue;
  visible('handoff',desktop || locked || isRunning || waitingDraft || occupied);
  visible('desktopRelaySend',direct && !unsupported);
  write('desktopRelaySend',hasFiles?'核对图片并直发':'发送到电脑原会话');
  $('desktopRelaySend').disabled=!direct||!!reason;
  visible('keepAttachmentDraft',unsupported);
  visible('relayTextOnly',hasFiles);
  $('relayTextOnly').disabled=!hasFiles||!!relayBlock(d,true);
  visible('retryOrdinary',useDesktop||hasFiles);
  write('retryOrdinary',hasFiles?'普通发送附件':'重试普通发送');
  visible('continueBranch',occupied && !useDesktop && !hasFiles);
  $('continueBranch').disabled=!occupied||useDesktop||!!forkBlock(d);
  write('continueBranch',d.forkRequest?'核对分支回执':'带历史建分支并复制当前草稿');
  $('handoff').classList.toggle('locked',locked);
  const relayLabel=delivery==='queued'?'已交桌面':delivery==='unknown'?'待核对':
    blockedDraft==='policy'?'工作区限制':blockedDraft?'原对话占用':answering?'已开始回答':delivery==='received'?'桌面已收到':'';
  write('controlBadge',viewer ? '只读' : useDesktop ? '原会话直发' : grantNeeded ? '未开直发' :
    deskAsk ? '待回答' : thread?.approval?.desktop ? '等你审批' : relayLabel || (occupied ? '原对话占用' : desktop&&control?.mode==='ready' ? '待核验' : controlLabels[control?.mode] || (locked ? '仅查看':'同步中')));
  write('desktopHint',viewer ? '仅可查看对话和下载授权文件。' :
    deskAsk?'提交后继续本轮任务。':
    thread?.approval?.desktop?'核对电脑操作后逐项决定，超时交回电脑。':
    delivery==='queued'?'已排入原会话，等待电脑接收。请勿重复发送。' :
    delivery==='unknown'?'正在核对原会话的接收情况，请勿重复发送。' :
    answering&&control.mode==='desktop'?'已在原会话读到回复，等待本轮结束。' :
    hasFiles ? (unsupported ? '原会话无法直收这类附件。无需移除附件，可保留草稿、普通发送或仅直发文字。' :
      '可核对后直发 '+d.files.length+' 张图片，合计上限 8 MB。仅直发文字会保留图片。') :
    blockedDraft || (occupied && desktop && snapshot.desktopRelay!==undefined) ? resumeGuidance(d,direct,reason) :
    direct ? reason || (delivery==='received'?'可继续发到电脑原会话，沿用桌面设置。':
      '电脑上还开着这条对话？可直接发到原会话。') :
    delivery==='received'?'已收到上次消息，请在原会话查看最新进度。' :
    occupied ? control.note : waitingDraft ? '已读到最新进度。草稿还未发送，请先核对。' :
    control?.note || (locked ? '可以写草稿，请等待本轮结束。' : '正在核对任务状态。'));
  visible('reload',locked&&!deskAsk);
  visible('progress',!!current);
  const step = !online ? '正在重连，显示上次进度' :
    delivery==='queued' ? '等待电脑接收' : delivery==='unknown' ? '原会话回执待核对' :
    verifiedProgress(thread);
  write('step',step);
  const stamp = thread?.syncedAt || lastSync;
  const clock = stamp ? new Date(stamp).toTimeString().slice(0,8) : '';
  write('synced',clock ? clock + ' 同步' : '刷新');
  renderEvidence(current,clock);
  visible('receipt',!!d.pending && !d.posting);
  if (d.pending) {
    const missing = !d.pending.relay && d.pending.status === 'missing';
    const uncertain = d.pending.status === 'unknown';
    write('receiptText',d.pending.relay ? '草稿已保留，仅查询原会话回执。' : uncertain ? '执行结果待核对，请查看最近对话，勿重复发送。' :
      missing ? '电脑尚未返回回执。重试会沿用同一请求编号。' : '正在核对回执，未自动重发。');
    visible('retrySend',missing);
    visible('clearPending',!d.pending.relay && (uncertain || missing));
    visible('checkReceipt',!missing);
    $('checkReceipt').disabled = d.checking;
    $('retrySend').disabled = !available || control?.canSend === false || d.checking || limit || !root;
  }
  visible('stop',isRunning && !locked && control?.canStop === true);
  const listening = !!voice?.state().listening;
  $('send').disabled = listening || !available || control?.canSend === false || limit || frozen || waitingRelay || hasUploads || failedUploads || !root ||
    !$('prompt').value.trim() || !!thread?.approval || !!thread?.question;
  $('retryOrdinary').disabled=!(useDesktop||hasFiles) || $('send').disabled;
  $('send').setAttribute('aria-label',useDesktop?'确认发送到电脑原会话':'发送');
  if (useDesktop && reason) $('send').disabled=true;
  $('stop').disabled = d.posting || !ready || !current || locked || control?.canStop !== true;
  const choices = allowedResponses();
  syncQuestions();
  const reviewLocked=locked && !current?.approval?.desktop;
  $('deny').disabled = d.posting || !ready || reviewLocked || !choices.deny;
  $('allow').disabled = d.posting || !ready || reviewLocked || !choices.allow;
  visible('jumpApproval',!!current?.approval?.desktop && choices.deny && ready);
  if(current?.turnReport?.desktop)desktopClock(current);
  $('prompt').readOnly = viewer || listening || first || frozen || noProjects || (!!selected && !current);
  $('dictate').disabled = $('prompt').readOnly && !heldMic;
  visible('dictate',!listening || heldMic);
  for (const btn of document.querySelectorAll('[data-prompt]')) btn.disabled = viewer || listening || first || frozen || noProjects;
  $('resume').disabled = noProjects;
  $('prompt').placeholder = deskAsk ? '先写草稿，点上方作答…' : locked ? '只写草稿，完成后手动发送…' : thread?.question ? '点上方提问卡片作答…' : thread?.approval ? '请先确认上面的操作…' :
    isRunning ? '给当前任务补充指令…' : '给电脑发消息…';
  $('add').disabled = !available || !root || frozen || hasUploads || d.files?.length >= 8;
  syncMarks();
  updateMention();
  $('project').disabled = !online || noProjects || frozen || (!!selected && !current) || hasUploads;
  $('settings').disabled = !available || noProjects || isRunning || frozen;
  write('projectName',(viewer ? '浏览文件 · ' : '') + (leaf(d.dir) || root?.name || '工作目录'));
  $('project').title = path || '选择工作目录';
  const model = modelById(d.model);
  const label = (model?.name || d.model || '模型 · 自动') + (d.effort ? ' · ' + effortLabel(d.effort) : '');
  write('modelName',label);
  $('settings').title = isRunning ? '任务结束后可切换模型' : label;
  renderQueue();
  renderTurnWatch();
  renderBoard();
  renderParallel();
  renderCompare();
  renderHub();
  refreshChatTabs();
  renderProjects();
  renderInbox();syncTrace();renderReviewBatch();
  $('welcomeProjects').disabled = noProjects || first;
  renderSlash();
  renderTalk();syncStation();
  $('expandPrompt').disabled = !editableDraft();
  if ($('draftEditor').open && !validEditor()) clearEditor();
}
$('reload').onclick = $('syncNow').onclick = $('checkReceipt').onclick = refresh;
$('retrySend').onclick = () => {
  const d = draft();
  if (!d.pending?.relay && d.pending?.status === 'missing' && !$('retrySend').disabled) postTask('send',d.pending.body);
};
$('clearPending').onclick = () => {
  const d = draft();
  if (d.posting || !d.pending || d.pending.relay || !confirm('清除本页待核对的草稿？此操作不会取消电脑上已收到的任务。')) return;
  delete d.pending; d.text = ''; d.files = [];
  setDraft(''); renderAttachments(); saveDrafts(); controls(); refresh();
};
$('returnTask').onclick = () => {
  const others = active().filter(t => t.id !== selected);
  const pending = others.find(t => t.status === 'approval');
  if (pending || others.length === 1) switchTo((pending || others[0]).id);
  else openDrawer(false);
};

// A reminder is a local observation. It never creates a queued instruction.
const turnWatches = new Map();
const watchLabels = {
  running:'本轮执行中', checking:'正在核对本轮状态', approval:'等待审批', question:'等待回答',
  completed:'本轮已结束', failed:'本轮执行失败', interrupted:'本轮已停止', advanced:'电脑已进入下一轮'
};
const watchDone = phase => ['completed','failed','interrupted','advanced'].includes(phase);
const watchActive = phase => ['running','approval','question'].includes(phase);
const lastAnswerStamp = t => messageStamp(t.messages?.findLast(m=>m.role==='assistant' && m.text));
function watchPhase(t) {
  if (!t) return 'checking';
  if (Object.hasOwn(watchLabels,t.turnReport?.phase)) return t.turnReport.phase;
  if (t.question || t.decision==='answer') return 'question';
  if (t.approval || t.status==='approval') return 'approval';
  if (t.control?.mode==='waiting') return 'checking';
  if (t.status==='running' || t.desktopBusy || t.control?.mode==='desktop') return 'running';
  if (t.status==='error') return 'failed';
  return t.status==='idle' && t.control?.mode==='ready' ? 'completed' : 'checking';
}
function hideTurnWatch() {
  visible('turnWatch',false); visible('otherWatch',false);
  write('watchHint',''); write('otherWatch',''); $('otherWatch').onclick=null;
}
function watchValid(w,t) {
  return w && t && w.id===t.id && w.room===readingRoom(t) && turnWatches.get(w.id)===w &&
    !snapshot.readOnly && !!scope && scope===snapshot.draftScope;
}
function updateWatch(t) {
  const w=turnWatches.get(t.id);
  if (!watchValid(w,t) || watchDone(w.phase)) return;
  const key=t.turnReport?.key || '';
  const phase=w.key && key && key!==w.key ? 'advanced' : watchPhase(t);
  if (w.phase===phase && (w.key || !key)) return;
  w.key ||= key;
  w.phase=phase;
  saveDrafts();
}
function renderTurnWatch() {
  if (first || !online || !snapshot.ready || snapshot.readOnly || !scope || snapshot.draftScope!==scope)
    return hideTurnWatch();
  const other=[...turnWatches.values()].find(w=>w.id!==selected && watchValid(w,byThread(w.id)) &&
    (watchDone(w.phase) || w.phase==='approval' || w.phase==='question'));
  visible('otherWatch',!!other);
  write('otherWatch',other ? watchLabels[other.phase] + ' · 返回「' + titleOf(byThread(other.id)) + '」' : '');
  $('otherWatch').onclick=()=>{
    if (other && online && watchValid(other,byThread(other.id))) switchTo(other.id);
  };
  const w=turnWatches.get(selected), d=drafts.get(selected);
  const watching=watchValid(w,current);
  const offer=current?.id===selected && !watching && watchActive(watchPhase(current)) && !d?.pending && !d?.posting;
  visible('turnWatch',watching || offer);
  visible('watchStart',offer); visible('watchClear',watching);
  const done=watching && watchDone(w.phase);
  const answer=done && lastAnswerStamp(current);
  visible('watchAnswer',answer && answer!==w.lastAnswer);
  write('watchClear',done ? '知道了' : '取消提醒');
  const desktop=current?.control?.mode==='desktop' || current?.control?.mode==='other';
  const hint=!watching?'页面内提醒，不会自动发送。':
    done ? watchLabels[w.phase] + (d?.text?.trim() ? '，请核对草稿后手动发送。' : '，可查看最新进度。') :
    ['approval','question'].includes(w.phase) ? watchLabels[w.phase]+(desktop&&!pendingQuestions()&&!allowedResponses().deny?'，请在原设备处理。':'，处理后继续提醒。') :
    watchLabels[w.phase] + '，回到本页会补查。';
  write('watchHint',watching || offer ? hint : '');
}
$('watchStart').onclick=()=>{
  if ($('watchStart').hidden || !online || !snapshot.ready || !selected || current?.id!==selected ||
      !scope || scope!==snapshot.draftScope || snapshot.readOnly || !watchActive(watchPhase(current))) return;
  if (turnWatches.size>=6) return toast('已有 6 条提醒，请先在原会话取消一条。');
  turnWatches.set(selected,{id:selected,room:readingRoom(current),key:current.turnReport?.key || '',
    lastAnswer:lastAnswerStamp(current),phase:watchPhase(current)});
  saveDrafts(); renderTurnWatch();
};
$('watchClear').onclick=()=>{
  turnWatches.delete(selected); saveDrafts(); renderTurnWatch();
};
$('watchAnswer').onclick=()=>{
  const w=turnWatches.get(selected);
  if (!online || !watchValid(w,current) || !watchDone(w.phase) || lastAnswerStamp(current)===w.lastAnswer) return;
  closeFind();
  const i=current.messages.findLastIndex(m=>m.role==='assistant' && m.text);
  $('messages').children[i]?.scrollIntoView?.({block:'start'});
};
function pruneWatches() {
  let changed=false;
  for (const [id,w] of turnWatches) if (!watchValid(w,byThread(id))) {
    turnWatches.delete(id); changed=true;
  }
  if (changed) saveDrafts();
}
// The desktop index can lag the actual thread. Only read other conversations
// explicitly requested by this tab. Never store their response bodies.
const watchChecks=new WeakMap();
function checkOtherWatches(force) {
  if (document.hidden || snapshot.readOnly || !online || !snapshot.ready) return;
  for (const w of turnWatches.values()) {
    if (w.id===selected || watchDone(w.phase) || !watchValid(w,byThread(w.id))) continue;
    const prior=watchChecks.get(w);
    if (!force && prior && Date.now()-prior.at<6000) continue;
    const check={at:Date.now(),screen,view:conversationView};
    watchChecks.set(w,check);
    const valid=()=>screen===check.screen && conversationView===check.view && mode==='chat' && online &&
      !document.hidden && watchChecks.get(w)===check && w.id!==selected && watchValid(w,byThread(w.id));
    api('thread?id='+encodeURIComponent(w.id)).then(t=>{
      if (!valid() || !watchValid(w,t)) return;
      updateWatch(t); renderTurnWatch();
    }).catch(err=>{
      if (!valid()) return;
      if (err.status===401) return notifyError(err);
      if ([403,404].includes(err.status)) {
        turnWatches.delete(w.id); saveDrafts(); renderTurnWatch();
      }
    });
  }
}

// Store only identifiers and update stamps, never the response text.
const seenResults=new Map();
let inboxKey='', inboxRoots='';
const resultStamp=t=>[t.rootId,t.status,t.updatedAt].join('.');
function recordResult(t,unread) {
  seenResults.delete(t.id);
  seenResults.set(t.id,(unread?'new:':'seen:')+resultStamp(t));
  if(seenResults.size>120)seenResults.delete(seenResults.keys().next().value);
}
function trackResults(prev,next){
  if (!prev.ready || !next.ready || prev.draftScope!==next.draftScope) return;
  const old=new Map(prev.threads.map(t=>[t.id,t]));
  let changed=false;
  for(const t of next.threads) {
    const before=old.get(t.id);
    if (before?.rootId===t.rootId && (busy(before.status)||before.desktopBusy) &&
        !busy(t.status)&&!t.desktopBusy) {recordResult(t,true);changed=true;}
  }
  if(changed)saveDrafts();
}
function inboxItems(){
  const rows=[];
  for(const t of snapshot.threads||[]){
    if(!rootById(t.rootId))continue;
    const stamp=seenResults.get(t.id);
    const request=!snapshot.readOnly&&t.status==='approval'&&t.decision;
    const unread=stamp==='new:'+resultStamp(t) || t.status==='error'&&stamp!=='seen:'+resultStamp(t);
    if(!request && (!unread || busy(t.status)||t.desktopBusy))continue;
    rows.push({t,label:request==='answer'?'待回答':request?'待审批':t.status==='error'?'未完成':'有新结果',
      rank:request?0:t.status==='error'?1:2});
  }
  return rows.sort((a,b)=>a.rank-b.rank||b.t.updatedAt-a.t.updatedAt);
}
function clearInbox(){
  inboxKey=inboxRoots='';
  if($('inbox').open)$('inbox').close();
  $('inboxRoot').value='';
  for(const id of ['inboxRoot','inboxRows'])$(id).replaceChildren();
  visible('attention',false);write('inboxHint','');write('attentionCount','');write('hubUnread','');
}
let traceId='',traceSignature='';
function clearTrace(){
  traceId=traceSignature='';
  $('traceRows').replaceChildren();write('traceInfo','');write('traceCount','');write('phoneVersion','');
  if($('traceSheet').open)$('traceSheet').close();
}
function openTrace(){
  if(!canExport()||snapshot.readOnly)return;
  clearHub();traceId=selected;show('traceSheet');syncTrace();
}
function syncTrace(){
  const events=current?.timeline?.events||[];
  visible('hubTimeline',!!current&&!snapshot.readOnly);
  write('traceCount',events.length?events.length+' 项':'');
  write('phoneVersion',snapshot.appVersion?'v'+snapshot.appVersion:'');
  visible('phoneVersion',!!snapshot.appVersion);
  if(!$('traceSheet').open)return;
  if(!canExport()||snapshot.readOnly||traceId!==selected)return clearTrace();
  const sig=JSON.stringify(current.timeline)||'empty';
  if(sig===traceSignature)return;
  traceSignature=sig;
  write('traceInfo',!events.length?'本次服务尚无这条对话的随行任务记录。只显示本机或发起设备可见的步骤。':
    current.timeline.trimmed?'仅显示最近 80 条事件，新事件在上方。':'最近一次随行任务 · 最新事件在上方');
  $('traceRows').replaceChildren(...events.slice().reverse().map(e=>{
    const row=make('div');row.append(make('time','',new Date(e.at).toTimeString().slice(0,8)),make('span','',e.label));return row;
  }));
}
$('hubTimeline').onclick=openTrace;
$('hubSearch').onclick=()=>{clearHub();openProjectSearch()};
$('traceSheet').addEventListener('close',()=>{if(!$('traceSheet').open){traceId=traceSignature='';$('traceRows').replaceChildren();write('traceInfo','');}});
function openInbox(){
  if(mode!=='chat'||first)return;
  closeFind();clearHub();show('inbox');renderInbox();
}
function renderInbox(){
  if(mode!=='chat'||first)return;
  const all=inboxItems();
  visible('attention',!!all.length);
  write('attentionCount',all.length>99?'99+':String(all.length));
  write('hubUnread',all.length?all.length+' 项':'已清空');
  if(!$('inbox').open)return;
  const key=JSON.stringify(snapshot.roots);
  if(inboxRoots!==key){
    inboxRoots=key;
    const id=$('inboxRoot').value;
    $('inboxRoot').replaceChildren(new Option('全部项目',''),...snapshot.roots.map(r=>new Option(r.name,r.id)));
    $('inboxRoot').value=rootById(id)?id:'';
  }
  const id=$('inboxRoot').value,items=all.filter(x=>!id||x.t.rootId===id);
  const stamp=JSON.stringify([id,key,items.map(({t,label})=>[t.id,label,titleOf(t),resultStamp(t)])]);
  $('inboxAll').disabled=!items.some(i=>i.rank);
  write('inboxHint',!online?'正在重连，以下为上次同步的内容。':items.length?'标为已读只清理结果，待回答和待审批会保留。':'暂无待办。页面在线时，任务结束后会出现在这里。');
  if(inboxKey===stamp)return;
  inboxKey=stamp;
  $('inboxRows').replaceChildren(...items.map(({t,rank,label})=>{
    const b=make('button','inboxItem'),info=make('span'),status=make('small');
    info.append(make('strong','',titleOf(t)),make('small','',rootById(t.rootId).name));
    status.textContent=label;status.dataset.rank=String(rank);
    b.append(info,status,icon('chevron'));
    b.onclick=()=>{
      if(!$('inbox').open||stamp!==inboxKey||byThread(t.id)?.rootId!==t.rootId)return;
      if(rank){recordResult(t,false);saveDrafts();}
      $('inbox').close();switchTo(t.id);
    };
    return b;
  }));
}
$('inbox').addEventListener('close',()=>{
  if(!$('inbox').open){inboxKey='';$('inboxRows').replaceChildren();}
});
$('inboxRoot').onchange=renderInbox;
$('attention').onclick=$('hubInbox').onclick=openInbox;
$('inboxAll').onclick=()=>{
  if(!$('inbox').open)return;
  const root=$('inboxRoot').value;
  for(const {t,rank} of inboxItems())if(rank&&(!root||t.rootId===root))recordResult(t,false);
  saveDrafts();renderInbox();
};

let notificationMode = '', lastNotification = null;
function resetNotices() {
  notificationMode = '';
  lastNotification?.close?.(); lastNotification = null;
  $('notifyTasks').setAttribute('aria-checked','false');
  write('notifyTasks','开启');
  write('notifyHint','仅此页面运行且在线时有效。通知不包含项目名、对话或任务内容。');
}
$('notifyTasks').onclick = async () => {
  if (notificationMode) return resetNotices();
  if (!snapshot.roots?.length || mode !== 'chat') return toast('请先在电脑上授权一个项目。');
  const stamp = screen, start = scope, N = window.Notification;
  $('notifyTasks').disabled = true;
  let system = false;
  try {
    if (typeof N === 'function') {
      const permission = N.permission === 'default' ? await N.requestPermission() : N.permission;
      system = permission === 'granted';
    }
  } catch {} finally { $('notifyTasks').disabled = false; }
  if (stamp !== screen || start !== scope || !snapshot.roots?.length) return;
  notificationMode = system ? 'browser' : 'page';
  $('notifyTasks').setAttribute('aria-checked','true');
  write('notifyTasks','关闭');
  write('notifyHint',system ? '浏览器通知已开启。此页面须保持运行并在线，提醒不含工作内容。' :
    '系统通知不可用，已改用页面内提醒。离开页面后不会推送。');
};
function observeCompletion(before,after) {
  if (!notificationMode || !before?.ready || !after.ready || before.draftScope !== after.draftScope) return;
  const finished = after.threads.some(t => !t.desktopBusy && ['idle','error'].includes(t.status) &&
    before.threads?.some(old => t.id === old.id && t.rootId === old.rootId && busy(old.status)));
  if (!finished) return;
  const message = '电脑上的任务已结束，请打开随行Codex查看。';
  if (notificationMode === 'browser') {
    try {
      lastNotification?.close?.();
      lastNotification = new window.Notification('随行Codex',{body:message,tag:'sx-complete',silent:true});
      return;
    } catch {
      notificationMode = 'page';
      write('notifyHint','当前浏览器无法发送系统通知，已改用页面内提醒。');
    }
  }
  toast(message);
}
const queueLabel = {waiting:'等待中',paused:'已暂停',running:'交付中',sent:'已发送',failed:'交付失败'};
const boardGroups = [['all','全部'],['approval','待确认'],['running','执行中'],['waiting','待交付'],['failed','失败']];
let board = null;
function clearBoard() {
  board = null;
  for (const id of ['boardFilters','boardRoot','boardRows']) $(id).replaceChildren();
  $('boardRoot').value = '';
  write('boardHint','');
}
// A pair is two normal sends, never an all-or-nothing operation. Keep their
// IDs before dispatch so a browser reload can only look up existing receipts.
const parallelKey='sx.parallel.v1', parallelSides=['A','B'];
let parallelRun=null, parallelFormKey='';
function clearParallel() {
  parallelRun=null;
  if ($('parallelPanel').open) $('parallelPanel').close();
  clearParallelForm();
  try { sessionStorage.removeItem(parallelKey); } catch {}
}
function clearParallelForm() {
  parallelFormKey='';
  $('parallelText').value='';
  $('parallelResults').replaceChildren();
  write('parallelHint','');
  for (const side of parallelSides) {
    for (const key of ['Root','Model','Effort']) {
      const el=$('parallel'+key+side);
      el.replaceChildren();el.value='';
    }
    write('parallelPath'+side,'');
  }
}
function parallelAllowed() {
  return mode==='chat' && !snapshot.readOnly && !!scope &&
    (scope===snapshot.draftScope || snapshot.ready===false && snapshot.draftScope==null);
}
function parallelCurrent(run) {
  return run && run===parallelRun && parallelAllowed() && scope===run.scope &&
    run.rows.every(r=>r.path && rootById(r.rootId)?.path===r.path);
}
function storeParallel(run) {
  if (!parallelCurrent(run)) return false;
  const rows=run.rows.map(({requestId,rootId,path,id,model,effort,failed})=>
    ({requestId,rootId,path,id,model,effort,failed}));
  try { sessionStorage.setItem(parallelKey,JSON.stringify({scope,rows}));return true; }
  catch { return false; }
}
function restoreParallel() {
  let record;
  try { record=JSON.parse(sessionStorage.getItem(parallelKey)); } catch {}
  if (!parallelAllowed() || record?.scope!==scope || !Array.isArray(record.rows) || record.rows.length!==2 ||
      !record.rows.every(r=>typeof r?.requestId==='string' && /^[a-z0-9_-]{16,96}$/i.test(r.requestId) &&
        typeof r.model==='string' && typeof r.effort==='string' && (!r.id || typeof r.id==='string') &&
        (!r.failed || typeof r.failed==='string') && r.path && rootById(r.rootId)?.path===r.path) ||
      record.rows[0].requestId===record.rows[1].requestId) return clearParallel();
  parallelRun={scope,rows:record.rows.map(({requestId,rootId,path,id,model,effort,failed})=>
    ({requestId,rootId,path,id,model,effort,failed}))};
}
function parallelChoices(side) {
  const root=rootById($('parallelRoot'+side).value), model=$('parallelModel'+side).value;
  return {rootId:root?.id,path:root?.path,model,effort:$('parallelEffort'+side).value};
}
function parallelEfforts(side,preferred='') {
  const dropdown=$('parallelEffort'+side), efforts=modelById($('parallelModel'+side).value)?.efforts || [];
  dropdown.replaceChildren(new Option('强度 · 自动',''),...efforts.map(e=>new Option(effortLabel(e),e)));
  dropdown.value=efforts.includes(preferred)?preferred:'';
  dropdown.disabled=!efforts.length;
}
function parallelBlocked(rows) {
  if (!online || !snapshot.ready || !parallelAllowed()) return '请等待电脑恢复连接。';
  if (snapshot.roots.length<2) return '请先在电脑上授权两个独立项目目录。';
  if (rows.some(r=>!r.path)) return '请分别选择两个项目，核对目录。';
  const norm=p=>p.replaceAll('\\','/').replace(/\/+$/,'').toLowerCase()+'/';
  const overlaps=(a,b)=>norm(a).startsWith(norm(b)) || norm(b).startsWith(norm(a));
  if (overlaps(rows[0].path,rows[1].path)) return '两个目录不能相同或相互包含。';
  if (rows.some(r=>r.model && !modelById(r.model) || r.effort && !modelById(r.model)?.efforts?.includes(r.effort)))
    return '模型或推理强度已变化，请重新选择。';
  if (active().length+2>snapshot.limit) return '至少需要两个空闲任务位置。';
  if (snapshot.threads.some(t=>(busy(t.status) || t.desktopBusy || snapshot.activeIds?.includes(t.id)) &&
      rows.some(r=>overlaps(r.path,t.workspace || rootById(t.rootId)?.path || r.path)))) return '目录有任务正在执行，请稍后再试。';
  if (!globalThis.crypto?.randomUUID) return '当前浏览器无法生成安全请求编号。';
  const text=$('parallelText').value;
  if (!text.trim() || text.length>16000) return '请输入 1 至 16000 字符的共同指令。';
  return '';
}
function renderParallel() {
  visible('hubParallel',!snapshot.readOnly);
  $('hubParallel').disabled=!parallelAllowed();
  if (parallelRun && !parallelCurrent(parallelRun)) return clearParallel();
  if (!$('parallelPanel').open) return;
  if (!parallelAllowed()) return clearParallel();
  const run=parallelRun;
  visible('parallelCompare',!!run && run.rows.every(r=>r.id && byThread(r.id)?.rootId===r.rootId));
  visible('parallelSetup',!run);
  visible('parallelStart',!run);visible('parallelAgain',!!run);
  visible('parallelCheck',!!run?.rows.some(r=>!r.id&&!r.failed));
  if (!run) {
    const key=JSON.stringify([snapshot.roots,snapshot.models]);
    if (key!==parallelFormKey) {
      if (parallelFormKey) return clearParallel();
      parallelFormKey=key;
      for (const side of parallelSides) {
        const root=$('parallelRoot'+side), model=$('parallelModel'+side);
        root.replaceChildren(new Option('选择项目目录',''),...snapshot.roots.map(r=>new Option(r.name || r.path,r.id)));
        model.replaceChildren(new Option('模型 · 自动',''),...(snapshot.models||[]).map(m=>new Option(m.name || m.id,m.id)));
        root.value=model.value='';
        parallelEfforts(side);
      }
    }
    const rows=parallelSides.map(parallelChoices);
    rows.forEach((r,i)=>write('parallelPath'+parallelSides[i],r.path || ''));
    const reason=parallelBlocked(rows);
    $('parallelStart').disabled=!!reason;
    write('parallelHint',reason || '两项任务都可能改动各自的文件，并分别消耗额度。');
    return;
  }
  const locking=run.rows.some(r=>r.inflight);
  $('parallelAgain').disabled=locking;
  $('parallelCheck').disabled=locking || !online || !snapshot.ready;
  const accepted=run.rows.filter(r=>r.id).length;
  write('parallelHint',locking?'正在核对两项独立请求…':'电脑已接收 '+accepted+' / 2 项。核对不会重发。关闭此页不会停止已接收的任务。');
  const cards=run.rows.map((r,i)=>{
    const thread=byThread(r.id);
    const status=thread && thread.rootId===r.rootId ? thread.status==='approval'?'等待确认':
      busy(thread.status)?'执行中':thread.status==='error'?'执行未完成':'已结束':r.id?'已接收，等待同步':
      r.failed || (r.inflight?'等待响应':'回执待核对，请先检查最近对话');
    const item=make('div','parallelSide');
    item.append(make('strong','','方案 '+parallelSides[i]+' · '+status),make('small','',r.path),
      make('small','',(modelById(r.model)?.name || r.model || '模型自动')+' · '+(effortLabel(r.effort)||'强度自动')));
    if (thread && thread.rootId===r.rootId) {
      const button=make('button','','打开对话 →');
      button.disabled=!online;
      button.onclick=()=>{
        if (!online || !parallelCurrent(run) || !$('parallelPanel').open || byThread(r.id)?.rootId!==r.rootId) return;
        switchTo(r.id);
      };
      item.append(button);
    }
    return item;
  });
  $('parallelResults').replaceChildren(...cards);
}
function openParallel() {
  if (!parallelAllowed() || $('parallelPanel').open) return;
  clearHub(); clearParallelForm(); show('parallelPanel');renderParallel();
  if (parallelRun) checkParallel();
}
async function resolveParallel(run,row,body) {
  row.inflight=true;
  try {
    const answer=body ? await api('send',body) : await api('receipt?'+params({requestId:row.requestId}));
    if (!parallelCurrent(run)) return;
    if (answer.requestId===row.requestId && answer.status==='accepted' && typeof answer.id==='string' && answer.id)
      row.id=answer.id;
  } catch(err) {
    if (!parallelCurrent(run)) return;
    if (err.status===401) return notifyError(err);
    if (err.status===403) return clearParallel();
    if (body && [400,409].includes(err.status)) row.failed='未接收 · '+err.message;
  } finally {
    row.inflight=false;
    if (parallelCurrent(run)) {storeParallel(run);renderParallel();}
  }
}
async function checkParallel() {
  const run=parallelRun;
  if (!parallelCurrent(run) || !online || !snapshot.ready || !$('parallelPanel').open || run.rows.some(r=>r.inflight)) return;
  const pending=run.rows.filter(r=>!r.id && !r.failed);
  if (!pending.length) return;
  const results=pending.map(r=>resolveParallel(run,r));
  renderParallel();
  await Promise.all(results);
  if (parallelCurrent(run)) refresh();
}
$('parallelCheck').onclick=checkParallel;
$('parallelStart').onclick=async()=>{
  if (parallelRun || !$('parallelPanel').open) return;
  const rows=parallelSides.map(parallelChoices),text=$('parallelText').value.trim();
  if (parallelBlocked(rows)) return renderParallel();
  const paths=rows.map((r,i)=>parallelSides[i]+' · '+(modelById(r.model)?.name || r.model || '模型自动')+
    ' · '+(effortLabel(r.effort)||'强度自动')+'\n'+r.path);
  if (!confirm(paths.join('\n\n')+'\n\n将同一指令分两次发送，可能分别计费并修改文件。单侧失败不会撤销另一侧。确认开始？')) return;
  if (parallelRun || !$('parallelPanel').open || parallelBlocked(rows)) return;
  for (const row of rows) row.requestId=crypto.randomUUID();
  const run=parallelRun={scope,rows};
  if (rows[0].requestId===rows[1].requestId || !storeParallel(run)) {
    parallelRun=null;return toast('无法在本标签页保存请求编号，两项任务均未发送。');
  }
  $('parallelText').value='';
  const results=rows.map(({requestId,rootId,model,effort},i)=>resolveParallel(run,rows[i],{
    requestId,id:null,rootId,parallelScope:scope,parallelRoot:rows[1-i].rootId,dir:'',model,effort,text,attachments:[]
  }));
  renderParallel();
  await Promise.all(results);
  if (parallelCurrent(run)) refresh();
};
$('parallelAgain').onclick=()=>{
  if (!parallelCurrent(parallelRun) || !$('parallelPanel').open || parallelRun.rows.some(r=>r.inflight)) return;
  if (!confirm('请先核对最近对话。清除回执后本页不再核对，已接收的任务会继续执行。确认清除？')) return;
  clearParallel();openParallel();
};
for (const side of parallelSides) {
  $('parallelRoot'+side).onchange=()=>{
    const pref=projectDefault($('parallelRoot'+side).value);
    $('parallelModel'+side).value=pref.model;
    parallelEfforts(side,pref.effort);renderParallel();
  };
  $('parallelModel'+side).onchange=()=>{ parallelEfforts(side);renderParallel(); };
  $('parallelEffort'+side).onchange=renderParallel;
}
$('parallelText').oninput=renderParallel;
$('parallelPanel').addEventListener('close',()=>{ if (!$('parallelPanel').open) clearParallelForm(); });
$('hubParallel').onclick=openParallel;

// Comparison is a user-requested snapshot. Retain only the latest answer
// excerpt and change metadata while this dialog is open.
let compareView=null;
const compareId=side=>$('compareThread'+side).value;
function compareTarget(t) {
  const root=t && rootById(t.rootId);
  return root && JSON.stringify([t.id,t.rootId,root.path,t.dir || '']);
}
const compareRevision=t=>JSON.stringify([t.updatedAt,t.status,t.progress,t.desktopBusy,t.model,t.effort]);
const compareStatus=t=>t.status==='approval'?'待确认':busy(t.status) || t.desktopBusy?'执行中':
  t.status==='error'?'执行未完成':'已结束';
function clearCompareRows() {
  if (compareView) { compareView.pending=null;compareView.data=null;compareView.key=''; }
  for (const side of parallelSides) {
    $('compareCard'+side).replaceChildren();write('compareShow'+side,'');
  }
  visible('compareSwitch',false);visible('compareResults',false);
}
function clearCompare() {
  compareView=null;
  if ($('comparePanel').open) $('comparePanel').close();
  clearCompareRows();
  for (const side of parallelSides) {
    const el=$('compareThread'+side);el.value='';el.replaceChildren();
  }
  write('compareHint','');
}
function validCompare(view) {
  return !!view && compareView===view && mode==='chat' && $('comparePanel').open &&
    view.scope===scope && view.screen===screen && view.identities.every((key,i)=>
      !key || compareTarget(byThread(compareId(parallelSides[i])))===key);
}
function pickCompare(side) {
  const view=compareView;
  if (!validCompare(view) || !view.data) return;
  $('compareResults').dataset.side=side;
  for (const s of parallelSides) $('compareShow'+s).setAttribute('aria-pressed',String(s===side));
}
function changeCompareSelection() {
  if (!compareView) return;
  clearCompareRows();
  compareView.identities=parallelSides.map(s=>compareTarget(byThread(compareId(s))));
  renderCompare();
}
function openCompare() {
  if (mode!=='chat' || first || !snapshot.roots?.length || $('comparePanel').open) return;
  clearHub();
  if ($('parallelPanel').open) $('parallelPanel').close();
  clearCompare();
  const pair=parallelCurrent(parallelRun) && parallelRun.rows.every(r=>r.id && byThread(r.id)?.rootId===r.rootId);
  compareView={scope,screen,identities:[],options:'',data:null};
  show('comparePanel');renderCompare();
  $('compareThreadA').value=pair ? parallelRun.rows[0].id : byThread(selected)?.id || '';
  $('compareThreadB').value=pair ? parallelRun.rows[1].id : '';
  changeCompareSelection();
}
function canQuoteCompare(view,data,i) {
  if (!validCompare(view) || view.data!==data || !online || !snapshot.ready || snapshot.readOnly) return false;
  const source=data[i],target=data[1-i],draft=drafts.get(target.id);
  return !!source.text && source.rootId===target.rootId && data.every(r=>
      r.revision===compareRevision(byThread(r.id)) && !busy(r.status) && !r.desktopBusy) &&
    (!draft || draft.rootId===target.rootId && draft.dir===target.dir && !draft.pending &&
      !draft.posting && !draft.forkRequest && !uploading(draft));
}
function quoteCompare(view,data,i) {
  if (!canQuoteCompare(view,data,i)) return;
  const source=data[i],target=data[1-i],d=drafts.get(target.id);
  const excerpt=source.text.slice(0,2000).replace(/[\ud800-\udbff]$/,'');
  const old=d?.text || '';
  const next=old+(old?'\n\n':'')+'引用另一条对话的回答'+(source.text.length>2000?'（节选）':'')+
    '\n> '+excerpt.replaceAll('\n','\n> ')+'\n\n';
  if (next.length>16000) return toast('合并后超过 16000 字符，请缩短目标草稿。');
  if (!confirm('引用到「'+titleOf(byThread(target.id))+'」的草稿末尾？最多 2000 字符，不会发送。')) return;
  if (!canQuoteCompare(view,data,i)) return;
  if (d) d.text=next;
  else {
    const m=modelById(target.model);
    drafts.set(target.id,{text:next,rootId:target.rootId,dir:target.dir,files:[],model:m?.id || '',
      effort:m?.efforts?.includes(target.effort)?target.effort:''});
  }
  switchTo(target.id);
}
function compareCard(view,data,i) {
  const card=$('compareCard'+parallelSides[i]), result=data[i], live=byThread(result.id);
  const counts=result.changes.length+' 项变更';
  const model=(modelById(result.model)?.name || result.model || '模型自动')+' · '+(effortLabel(result.effort)||'强度自动');
  write('compareShow'+parallelSides[i],parallelSides[i]+' · '+compareStatus(live)+' · '+counts);
  card.replaceChildren(make('strong','',parallelSides[i]+' · '+titleOf(live)),
    make('small','',result.path),make('small','',model+' · '+compareStatus(live)));
  const actions=make('div','actions');
  const open=make('button','',snapshot.readOnly?'打开对话':'打开并追问');
  open.disabled=!online || !snapshot.ready;
  open.onclick=()=>{
    if (validCompare(view) && view.data===data && online && snapshot.ready) switchTo(result.id);
  };
  actions.append(open);
  if (!snapshot.readOnly && result.rootId===data[1-i].rootId) {
    const quote=make('button','','引用至 '+parallelSides[1-i]+' 草稿');
    quote.disabled=!canQuoteCompare(view,data,i);
    quote.onclick=()=>quoteCompare(view,data,i);
    actions.append(quote);
  }
  card.append(actions);
  if (result.changes.length) {
    const detail=make('details');detail.open=result.changes.length<=4;
    detail.append(make('summary','',counts+' · 本轮上报'));
    for (const change of result.changes) {
      const kind={add:'新增',delete:'删除',update:'修改'}[change.kind] || '变更';
      const stats=change.stats?'  +'+change.stats.added+'  −'+change.stats.removed:'';
      detail.append(make('small','',kind+' · '+change.path+stats));
    }
    card.append(detail);
  } else card.append(make('small','','没有已上报的变更'));
  card.append(make('p','',result.text || '本轮还没有回答。'));
  if (result.truncated) card.append(make('small','','当前仅展示节选，打开对话查看完整回答。'));
}
function renderCompare() {
  $('hubCompare').disabled=first || !snapshot.roots?.length;
  const view=compareView;
  if (!view) return;
  if (!validCompare(view)) return clearCompare();
  const options=snapshot.threads.filter(t=>rootById(t.rootId)).map(t=>[
    t.id,rootById(t.rootId).name+' · '+titleOf(t)+' · '+t.id.slice(-6)]);
  const key=JSON.stringify(options);
  if (key!==view.options) {
    view.options=key;
    for (const side of parallelSides) {
      const el=$('compareThread'+side), id=el.value;
      el.replaceChildren(new Option('选择最近对话',''),...options.map(([id,name])=>new Option(name,id)));
      el.value=byThread(id)?id:'';
    }
  }
  const problem=!online || !snapshot.ready?'正在重连，请稍后刷新。':
    options.length<2?'请先打开至少两条对话。可从项目工作台载入电脑对话。':
    !compareId('A') || !compareId('B')?'选择两条最近对话，读取各自最新一轮回答和文件变更。':
    compareId('A')===compareId('B')?'请选择不同的对话。':'';
  const data=view.data;
  $('compareRead').disabled=!!problem || !!view.pending;
  write('compareRead',view.pending?'读取中…':data?'刷新两侧结果':'读取两侧结果');
  const stale=data?.some(r=>r.revision!==compareRevision(byThread(r.id)));
  write('compareHint',problem || (view.pending?'正在读取两条对话…':stale?'对话进度已变化，请刷新两侧结果。':
    data && data[0].rootId!==data[1].rootId?'仅对比已上报结果。不同项目间不可引用。':'仅对比已上报的记录，打开原对话可继续查看。'));
  if (!data) return;
  const stamp=JSON.stringify([data.map(r=>compareRevision(byThread(r.id))),problem,
    canQuoteCompare(view,data,0),canQuoteCompare(view,data,1)]);
  if (view.key===stamp) return;
  view.key=stamp;
  visible('compareSwitch',true);visible('compareResults',true);
  for (const i of [0,1]) compareCard(view,data,i);
}
async function readCompare() {
  const view=compareView;
  if (!validCompare(view) || view.pending || !online || !snapshot.ready ||
      !view.identities[0] || !view.identities[1] || compareId('A')===compareId('B')) return;
  const pending={};
  clearCompareRows();view.pending=pending;
  renderCompare();
  try {
    const rows=await Promise.all(parallelSides.map(async(side,i)=>{
      const id=compareId(side);
      const t=await api('thread?'+params({id}));
      if (!validCompare(view) || view.pending!==pending || compareTarget(t)!==view.identities[i])
        throw Error('对话已变化，请重新选择。');
      // Never attribute the previous turn's answer to a new unanswered prompt.
      let text='';
      for (const msg of t.messages || []) {
        if (msg.role==='user') text='';
        if (msg.role==='assistant' && typeof msg.text==='string') text=msg.text;
      }
      return {id,rootId:t.rootId,dir:t.dir || '',path:t.workspace || [rootById(t.rootId).path,t.dir].filter(Boolean).join('/'),
        revision:compareRevision(t),model:t.model,effort:t.effort,status:t.status,desktopBusy:t.desktopBusy,
        text:text.slice(0,8000).replace(/[\ud800-\udbff]$/,''),truncated:text.length>8000,
        changes:(t.changes || []).slice(0,100).map(({kind,path,stats})=>({kind,path,stats}))};
    }));
    if (!validCompare(view) || view.pending!==pending) return;
    view.pending=null;view.data=rows;
    renderCompare();pickCompare('A');
  } catch(err) {
    if (!validCompare(view) || view.pending!==pending) return;
    clearCompareRows();renderCompare();notifyError(err);
  }
}
for (const side of parallelSides) {
  $('compareThread'+side).onchange=changeCompareSelection;
  $('compareShow'+side).onclick=()=>pickCompare(side);
}
$('hubCompare').onclick=$('parallelCompare').onclick=openCompare;
$('compareRead').onclick=readCompare;
$('comparePanel').addEventListener('close',()=>{ if (!$('comparePanel').open) clearCompare(); });

function openBoard() {
  if (mode !== 'chat' || !snapshot.roots?.length) return;
  if ($('taskBoard').open) return renderBoard();
  if ($('queueSheet').open) $('queueSheet').close();
  clearBoard();
  const view = board = {filter:'all',revision:0,filters:[]};
  for (const [group,label] of boardGroups) {
    const button = make('button'), count = make('strong');
    button.dataset.group = group;
    button.append(count,label);
    button.onclick = () => {
      if (view !== board) return;
      view.filter = group;
      $('boardRows').scrollTop = 0;
      renderBoard();
    };
    view.filters.push({group,button,count});
    $('boardFilters').append(button);
  }
  show('taskBoard');
  renderBoard();
}
function boardQueue(id) {
  if (!board || !$('taskBoard').open || !Array.isArray(snapshot.queue)) return;
  clearBoard(); $('taskBoard').close();
  $('queueToggle').onclick();
  if (!id) return;
  const target = [...$('queueRows').children].find(el => el.dataset.queueId === id);
  if (!target) return;
  target.classList.add('queueTarget');
  target.tabIndex = -1;
  target.focus?.({preventScroll:true});
  target.scrollIntoView?.({block:'center'});
}
function renderBoard() {
  const view = board;
  if (!view || !$('taskBoard').open || mode !== 'chat') return;
  const roots = new Map(snapshot.roots.map(r => [r.id,r.name || leaf(r.path) || '项目']));
  const rootKey = JSON.stringify([...roots]);
  if (view.rootKey !== rootKey) {
    const previous = $('boardRoot').value;
    $('boardRoot').replaceChildren(new Option('全部项目',''),...[...roots].map(([id,name]) => new Option(name,id)));
    $('boardRoot').value = roots.has(previous) ? previous : '';
    view.rootKey = rootKey;
  }
  const project = $('boardRoot').value, tasks = [], activeIds = new Set(snapshot.activeIds);
  const allowed = row => roots.has(row.rootId) && (!project || row.rootId === project);
  for (const t of snapshot.threads || []) {
    if (!allowed(t)) continue;
    const group = t.status === 'approval' ? 'approval' : t.status === 'error' ? 'failed' :
      t.status === 'running' || activeIds.has(t.id) || t.desktopBusy ? 'running' : '';
    if (!group) continue;
    const label = group === 'approval' ? (t.decision==='answer'?'待回答':'待确认') : group === 'failed' ? '执行失败' : t.desktopBusy ? '电脑忙碌' : '执行中';
    const alias = aliases.get(t.id);
    tasks.push({id:t.id,rootId:t.rootId,status:t.status,group,label,
      title:(alias?.rootId === t.rootId && alias.name) || t.title || '未命名对话',detail:t.conflict || t.progress});
  }
  for (const row of snapshot.queue || []) {
    if (!allowed(row) || !['waiting','paused','running','failed'].includes(row.status)) continue;
    tasks.push({id:row.id,rootId:row.rootId,status:row.status,queue:true,
      group:row.status === 'failed' ? 'failed' : 'waiting',label:queueLabel[row.status],
      title:row.title,detail:row.error || row.conflict});
  }
  const ready = online && snapshot.ready !== false;
  write('boardHint',!online ? '连接已断开，重连后可打开上次同步的任务。' :
    !ready ? '电脑尚未就绪，等待恢复同步。' : '自动更新已载入的对话和本设备的队列。');
  visible('boardQueue',!snapshot.readOnly && Array.isArray(snapshot.queue));
  const key = JSON.stringify([rootKey,project,view.filter,ready,tasks]);
  if (key === view.key) return;
  view.key = key;
  const revision = ++view.revision, rows = [];
  for (const {group,button,count} of view.filters) {
    const items = group === 'all' ? tasks : tasks.filter(t => t.group === group);
    count.textContent = String(items.length);
    button.setAttribute('aria-pressed',String(view.filter === group));
    if (group === 'all' || (view.filter !== 'all' && view.filter !== group)) continue;
    for (const task of items) {
      const row = make('button','boardTask'), body = make('span','boardBody');
      row.dataset.group = group;
      row.disabled = !ready;
      body.append(make('strong','',task.title),make('small','',roots.get(task.rootId) + (task.queue ? ' · 队列' : ' · 对话')));
      if (task.detail) body.append(make('small','',task.detail));
      row.append(make('span','boardBadge',task.label),body,icon('chevron'));
      row.onclick = () => {
        // Only navigate to an entry still present in this device's current view.
        if (board !== view || view.revision !== revision || !$('taskBoard').open || !online ||
            snapshot.ready === false || !rootById(task.rootId)) return;
        const live = task.queue ? snapshot.queue?.find(q => q.id === task.id) : byThread(task.id);
        if (live?.rootId !== task.rootId || live.status !== task.status) return renderBoard();
        if (task.queue) boardQueue(task.id);
        else switchTo(task.id);
      };
      rows.push(row);
    }
  }
  $('boardRows').replaceChildren(...(rows.length ? rows : [make('p','empty',tasks.length ? '没有符合该状态的任务' : '暂无待处理或失败的任务')]));
}
$('openBoard').onclick = openBoard;
$('boardQueue').onclick = () => boardQueue();
$('boardRoot').onchange = () => { $('boardRows').scrollTop = 0; renderBoard(); };
$('boardRefresh').onclick = refresh;
$('taskBoard').addEventListener('close',() => { if (!$('taskBoard').open) clearBoard(); });
const changingQueue = new Set();
function queueReason() {
  if (relayWaiting(current,drafts.get(selected))) return '请等电脑接收原会话消息后再排队。';
  if (slashQuery() !== null) return '请先选择或取消快捷命令。';
  if (snapshot.readOnly) return '只读设备不能提交或调整队列。';
  const d = drafts.get(selected);
  if (!Array.isArray(snapshot.queue) || !online || !snapshot.ready) return '请先连接到电脑。';
  if (d?.forkRequest) return '请先在工作台核对分支结果。';
  if (!d || !d.text.trim()) return '在输入框写好任务后，可在这里加入队列。';
  if (!rootById(d.rootId)) return '当前项目不可用。';
  if (d.posting || d.pending || voice?.state().listening || d.files.some(f => !f.path)) return '请先完成当前的输入或传输。';
  if (selected && (!current?.revision || running() || isReadOnly(current) || !current.control?.canSend)) return '请等待这一轮结束，再排队接续。';
  return '';
}
async function changeQueue(row,action) {
  if (snapshot.readOnly || changingQueue.has(row.id) || !online) return;
  if (action === 'remove' && !confirm(row.status === 'sent' ? '移除队列记录？已发送的任务会继续运行。' : '从队列移除此项？')) return;
  const stamp = screen;
  changingQueue.add(row.id); renderQueue();
  try {
    await api('queue-control',{id:row.id,action});
  } catch (err) {
    if (screen === stamp) notifyError(err);
  } finally {
    changingQueue.delete(row.id);
    if (screen === stamp) await refresh();
  }
}
function renderQueue() {
  const list = snapshot.queue;
  visible('queueToggle',Array.isArray(list) && !!snapshot.roots?.length);
  if (!Array.isArray(list)) return;
  const count = list.filter(r => rootById(r.rootId) && ['waiting','paused','running'].includes(r.status)).length;
  write('queueCount',count ? String(count) : '');
  if (!$('queueSheet').open) return;
  const reason = queueReason(), d = drafts.get(selected);
  $('enqueue').disabled = !!reason;
  const target = selected ? titleOf(current) : '新对话';
  write('enqueueDraft',reason || target + ' · ' + (leaf(d.dir) || rootById(d.rootId).name) + ' · ' + d.text);
  const key = JSON.stringify([list,online,[...changingQueue]]);
  if (queueKey === key) return;
  queueKey = key;
  const rows = [];
  for (const row of list) {
    const root = rootById(row.rootId);
    if (!root) continue;
    const node = make('section','queueRow');
    node.dataset.queueId = row.id;
    node.append(make('strong','',row.title),make('p','',[queueLabel[row.status],root.name,row.dir].filter(Boolean).join(' · ')));
    if (row.error || row.conflict) node.append(make('p','qWarning',row.error || row.conflict));
    const actions = make('div','qActions');
    const item = (label,fn) => {
      const button = make('button','',label);
      button.disabled = changingQueue.has(row.id) || !online;
      button.onclick = fn;
      actions.append(button);
    };
    if (row.threadId && byThread(row.threadId)) item('查看对话',() => switchTo(row.threadId));
    if (snapshot.readOnly) { node.append(actions); rows.push(node); continue; }
    if (row.status === 'waiting') item('暂停',() => changeQueue(row,'pause'));
    if (row.status === 'paused') item('继续排队',() => changeQueue(row,'resume'));
    if (row.status !== 'running') item('移除',() => changeQueue(row,'remove'));
    node.append(actions); rows.push(node);
  }
  $('queueRows').replaceChildren(...(rows.length ? rows : [make('p','empty','队列中还没有任务')]));
}
$('queueToggle').onclick = () => { queueKey = ''; show('queueSheet'); renderQueue(); };
$('queueSheet').addEventListener('close',() => {
  if ($('queueSheet').open) return;
  queueKey = ''; $('queueRows').replaceChildren(); write('enqueueDraft','');
});
$('enqueue').onclick = () => {
  if (!queueReason()) submitDraft('queue');
};
// Keep positions in this tab only. The opaque scope changes with origin,
// account and device permissions. No message text goes into a bookmark.
const readingKey = 'sx.reading.v1';
const bookmarks = new Map();
let readingPaused = false, readingNotice = null, readingTimer;
function readingTag(value) {
  let n = 0;
  for (let i=0; i<value.length; i++) n = (Math.imul(n,31) + value.charCodeAt(i)) >>> 0;
  return value.length + '-' + n;
}
const messageStamp = m => m ? [m.role,m.at || 0,readingTag(m.text || '')].join('/') : '';
const readingRoom = t => t && rootById(t.rootId) && t.rootId + '/' +
  readingTag(JSON.stringify([rootById(t.rootId).path,t.dir || '',t.source]));
function persistBookmarks() {
  try {
    if (scope && bookmarks.size) sessionStorage.setItem(readingKey,JSON.stringify({scope,rows:[...bookmarks]}));
    else sessionStorage.removeItem(readingKey);
  } catch { /* Preserve drafts if the tab runs out of storage. */ }
}
function forgetReading() {
  clearTimeout(readingTimer);
  readingPaused = false; readingNotice = null;
  clearArrivals(); write('turnEvidence',''); visible('turnEvidence',false);
  bookmarks.clear(); persistBookmarks();
  visible('recovery',false); write('recoveryText','');
}
function restoreBookmarks() {
  let data;
  try { data = JSON.parse(sessionStorage.getItem(readingKey)); } catch {}
  if (scope && data?.scope === scope && Array.isArray(data.rows)) {
    for (const entry of data.rows.slice(-40)) {
      if (!Array.isArray(entry)) continue;
      const [id,b] = entry;
      if (b?.room && b.room === readingRoom(byThread(id)) && Number.isFinite(b.y) &&
          Number.isFinite(b.offset) && typeof b.last === 'string') bookmarks.set(id,b);
    }
  }
  persistBookmarks();
}
function pruneBookmarks() {
  const previous = bookmarks.size;
  for (const [id,b] of bookmarks) if (b.room !== readingRoom(byThread(id))) bookmarks.delete(id);
  if (bookmarks.size !== previous) persistBookmarks();
}
function rememberReading() {
  clearTimeout(readingTimer);
  if (readingPaused || !scope || mode !== 'chat' || !selected || current?.id !== selected ||
      !readingRoom(current) || !contentKey || findState) return;
  const items = current.messages || [], rows = $('messages').children;
  const top = scrollPane.getBoundingClientRect?.().top;
  const pinned = nearBottom();
  const index = !pinned && Number.isFinite(top) ?
    Array.from(rows).findIndex(row => row.getBoundingClientRect().bottom > top) : -1;
  const offset = index < 0 ? 0 : rows[index].getBoundingClientRect().top - top;
  const mark = {room:readingRoom(current),y:scrollPane.scrollTop,pinned,offset,
    anchor:messageStamp(items[index]),last:messageStamp(items.at(-1)),count:items.length,
    at:items.at(-1)?.at,previous:messageStamp(items.at(-2)),details:arrivalStamp(current)};
  bookmarks.delete(selected); bookmarks.set(selected,mark);
  if (bookmarks.size > 40) bookmarks.delete(bookmarks.keys().next().value);
  persistBookmarks();
}
function pauseReading() {
  if (mode !== 'chat') return;
  rememberReading();
  saveDrafts();
  readingPaused = true;
  online = false;
  ticket++;
  clearTimeout(timer);
  timer = setTimeout(refresh,document.hidden ? 25000 : 3000);
  controls();
}
function verifyReturn() {
  if (mode !== 'chat') return;
  pauseReading();
  refresh();
}
function verifiedProgress(t) {
  if (t?.question || t?.turnReport?.phase==='question') return '等待回答';
  if (t?.approval || t?.turnReport?.phase==='approval') return '等待审批';
  if (t?.progress) return t.progress;
  const phase=t?.turnReport?.phase;
  return phase && phase!=='checking' && Object.hasOwn(watchLabels,phase) ? watchLabels[phase] : '暂无进度事件';
}
function renderEvidence(t,clock) {
  const report=t?.turnReport;
  const label=report?.modelSource==='turn'?'本轮模型':report?.modelSource==='thread'?'电脑记录的会话模型':'';
  const model=label && modelById(report.model);
  const empty=verifiedProgress(t)==='暂无进度事件';
  const pieces=[];
  if (model) pieces.push(label+' · '+(model.name || model.id));
  if (((!model && !t?.question?.desktop) || empty || !online) && clock) pieces.push('上次同步 '+clock);
  visible('turnEvidence',!!t && !!pieces.length);
  write('turnEvidence',t ? pieces.join('　') : '');
}
function arrivalStamp(t) {
  return readingTag(JSON.stringify([t.changes?.map(c=>c.id),t.approval?.id,t.question?.id,
    ['question','approval'].includes(t.turnReport?.phase) ? t.turnReport.phase : '']));
}
// Head pages slide as turns accumulate. Match the old boundary by content
// and server timestamp. Prefer the previous index for repeated messages.
function arrivalBoundary(items,b) {
  if (!b.count) return {from:0};
  const same=(item,key)=>item && messageStamp(item)===key;
  if (same(items[b.count-1],b.last)) return {from:b.count};
  const match=items.findLastIndex(m=>same(m,b.last));
  if (match>=0) return {from:match+1};
  if (b.previous && same(items[b.count-2],b.previous)) return {from:b.count-1,edited:true};
  if (b.at>0) {
    const next=items.findIndex(m=>m.at>=b.at);
    if (next>=0) return {from:next,edited:items[next].at===b.at,partial:true};
  }
  // Never present all loaded messages as new when the previous page was lost.
  return {from:items.length,partial:true};
}
let markedArrival;
function clearArrivals() {
  if (markedArrival) delete markedArrival.dataset.arrival;
  markedArrival=null;
  visible('arrivalLinks',false);
  $('arrivalLinks').replaceChildren();
}
function jumpArrival(view,node) {
  if (!node?.isConnected || !online || !snapshot.ready || !view || view!==readingNotice ||
      current?.id!==view.id || selected!==view.id || view.base.room!==readingRoom(current)) return;
  closeFind();
  node.scrollIntoView?.({block:'start'});
}
function renderArrivals(t) {
  clearArrivals();
  const view=readingNotice;
  if (!view || view.id!==t.id || view.base.room!==readingRoom(t)) return;
  const items=t.messages || [], rows=$('messages').children;
  const {from,partial,edited}=arrivalBoundary(items,view.base);
  const answers=[];
  for (let i=from;i<items.length;i++) if (items[i].role==='assistant') answers.push(rows[i]);
  const files=[...$('changedFiles').children,...$('approvalFiles').children];
  const pending=pendingQuestions();
  const approval=t.approval && t.control?.canApprove===true && (!t.approval.expires || t.approval.expires>Date.now()+serverDelta);
  const links=$('arrivalLinks');
  function link(label,nodes) {
    if (!nodes.length) return;
    const button=make('button','',label);
    button.type='button';
    let index=0;
    button.onclick=()=>{
      if (!button.isConnected || view!==readingNotice || !online) return;
      const node=nodes[index];
      if (node.hidden) return toast('内容已变化，请刷新后查看。');
      jumpArrival(view,node);
      if (nodes.length>1) {
        index=(index+1)%nodes.length;
        button.textContent=label+' · 再点看第 '+(index+1)+' 项';
      }
    };
    links.append(button);
  }
  link(answers.length+' 条回答',answers);
  link(files.length+' 项文件改动',files);
  if (pending) link('待答 '+pending.items.length+' 题',[$('openQuestions')]);
  if (approval) link('待审批',[$('approval')]);
  if (!pending && !approval && ['approval','question'].includes(t.turnReport?.phase))
    link(watchLabels[t.turnReport.phase]+' · 原设备',[$('progress')]);
  view.label=partial?'历史已更新 · 仅统计已加载内容':edited?'上次离开后回答已更新':
    from<items.length?'上次离开后新增':'上次离开后进度有变化';
  markedArrival=rows[from];
  if (markedArrival) markedArrival.dataset.arrival=view.label;
  view.first=markedArrival || files[0] || (pending && $('openQuestions')) || (approval && $('approval')) || $('progress');
  showRecovery();
}
function showRecovery() {
  const stale = !!current && (!online || !snapshot.ready || readingPaused);
  const updated = !stale && !!readingNotice && readingNotice.id === selected;
  const at = current?.syncedAt || lastSync;
  const time = at ? new Date(at).toTimeString().slice(0,8) : '';
  visible('recovery',stale || updated);
  write('recoveryText',stale ? '正在重连 · 消息和进度为' + (time || '上次') + '的快照' :
    updated ? readingNotice.label : '');
  visible('arrivalLinks',updated && !!$('arrivalLinks').childElementCount);
  write('recoveryJump',updated && markedArrival?'从首条读':'查看更新');
  visible('recoveryJump',updated); visible('recoveryClose',updated);
}
$('recoveryJump').onclick = () => {
  if (readingNotice?.id !== selected || !online) return;
  jumpArrival(readingNotice,readingNotice.first);
};
$('recoveryClose').onclick = () => { readingNotice = null; clearArrivals(); showRecovery(); rememberReading(); };
function resumeReading(t) {
  const b = bookmarks.get(t.id), items = t.messages || [];
  readingPaused = false;
  if (b && b.room === readingRoom(t)) {
    if (b.last !== messageStamp(items.at(-1)) || b.count !== items.length ||
        b.details && b.details !== arrivalStamp(t)) {
      readingNotice = {id:t.id,base:b};
      renderArrivals(t);
    }
    showRecovery();
    if (!findState && !b.pinned) {
      const index = b.anchor ? items.findIndex(m => messageStamp(m) === b.anchor) : -1;
      const row = $('messages').children[index];
      const y = row?.getBoundingClientRect ? scrollPane.scrollTop + row.getBoundingClientRect().top -
        scrollPane.getBoundingClientRect().top - b.offset : b.y;
      scrollPane.scrollTop = Math.max(0,y);
      visible('bottom',!nearBottom());
    } else if (b.pinned && markedArrival) jumpArrival(readingNotice,markedArrival);
    else if (b.pinned) end();
  } else end();
  rememberReading();
}
function nearBottom() {
  return scrollPane.scrollHeight - scrollPane.scrollTop - scrollPane.clientHeight < 90;
}
function end() { if (findState) return; scrollPane.scrollTop = scrollPane.scrollHeight; visible('bottom',false); }
scrollPane.onscroll = () => {
  visible('bottom',!!selected && !nearBottom());
  clearTimeout(readingTimer);
  if (selected && !document.hidden && !readingPaused) readingTimer = setTimeout(rememberReading,250);
};
$('bottom').onclick = () => { closeFind(); end(); };
// Scan only already-loaded message rows. No search text is stored or sent to the host.
function clearFindHit() {
  const hit = findState?.hits[findState.index];
  if (hit) delete hit.dataset.found;
  const mark = findState?.mark;
  if (mark) {
    const parent = mark.parentNode;
    mark.replaceWith(mark.textContent);
    parent?.normalize();
    findState.mark = null;
  }
}
function closeFind() {
  clearFindHit();
  findState = null;
  $('findText').value = '';
  $('findText').blur();
  $('findQuestions').setAttribute('aria-pressed','false');
  $('findToggle').setAttribute('aria-expanded','false');
  visible('findBar',false);
  visible('findClear',false);
  write('findCount','');
}
function markFindHit(row,query) {
  if (!query || !document.createTreeWalker) return;
  const body = row.querySelector('.text');
  if (!body) return;
  const walker = document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
  const literal = new RegExp(query.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&'),'iu');
  for (let part = walker.nextNode(); part; part = walker.nextNode()) {
    if (part.parentElement.closest('.codeToolbar')) continue;
    const match = literal.exec(part.data);
    if (!match) continue;
    const word = part.splitText(match.index);
    word.splitText(match[0].length);
    const mark = make('mark','',word.data);
    word.replaceWith(mark);
    return mark;
  }
}
function focusFindHit() {
  const hit = findState?.hits[findState.index];
  if (!hit) return;
  const target = findState.mark || hit;
  target.scrollIntoView?.({block:findState.mark ? 'center' : 'start',inline:'nearest'});
}
function showFindHit(scroll) {
  const f = findState;
  const hit = f.hits[f.index];
  $('findPrev').disabled = $('findNext').disabled = !hit;
  visible('findClear',!!$('findText').value || f.mine);
  write('findCount',hit ? (f.index+1)+' / '+f.hits.length+' 条' :
    f.query || f.mine ? '没有匹配的消息' : '可直接跳转到提问');
  if (!hit) return;
  hit.dataset.found = 'true';
  f.mark = markFindHit(hit,f.query);
  if (scroll) requestAnimationFrame(focusFindHit);
}
function updateFind(preserve = false) {
  const f = findState;
  if (!f) return;
  const last = f.hits[f.index];
  f.query = $('findText').value.trim().slice(0,120);
  const term = f.query.toLowerCase();
  const hits = term || f.mine ? [...$('older').children,...$('messages').children].filter(row =>
    (row.classList.contains('user') || (!f.mine && row.classList.contains('assistant'))) &&
    (row.sourceText || '').toLowerCase().includes(term)) : [];
  const previous = preserve ? hits.indexOf(last) : -1;
  clearFindHit();
  f.hits = hits;
  f.index = previous >= 0 ? previous : hits.length-1;
  showFindHit(!preserve || previous < 0);
}
function stepFind(delta) {
  const f = findState;
  if (!f?.hits.length) return;
  clearFindHit();
  f.index = (f.index + delta + f.hits.length) % f.hits.length;
  showFindHit(true);
}
function openFind() {
  if (!selected || !current || mode !== 'chat') return;
  if (!findState) findState = {hits:[],index:-1,mine:false};
  visible('findBar',true);
  $('findToggle').setAttribute('aria-expanded','true');
  updateFind();
  $('findText').focus?.({preventScroll:true});
}
$('findToggle').onclick = openFind;
$('findClose').onclick = closeFind;
$('findText').oninput = () => updateFind();
$('findText').onkeydown = e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
  if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
};
$('findPrev').onclick = () => stepFind(-1);
$('findNext').onclick = () => stepFind(1);
$('findQuestions').onclick = () => {
  if (!findState) return;
  findState.mine = !findState.mine;
  $('findQuestions').setAttribute('aria-pressed',String(findState.mine));
  $('findText').blur();
  updateFind();
};
$('findClear').onclick = () => {
  if (!findState) return;
  $('findText').value = '';
  findState.mine = false;
  $('findQuestions').setAttribute('aria-pressed','false');
  updateFind();
};

// Treat model output as inert text. Only the tags and attributes below are generated.
function codeSample(language,source) {
  const sample = make('div','codeSample');
  const bar = make('div','codeToolbar');
  const pre = make('pre','',source);
  pre.tabIndex = 0;
  bar.append(make('span','',language || '代码'));
  const wrap = make('button','','换行');
  wrap.type = 'button';
  wrap.setAttribute('aria-pressed','false');
  wrap.onclick = () => {
    const active = wrap.getAttribute('aria-pressed') !== 'true';
    wrap.setAttribute('aria-pressed',String(active));
    pre.className = active ? 'wrapCode' : '';
  };
  bar.append(wrap);
  if (source && navigator.clipboard?.writeText) {
    const copy = make('button','copyCode','复制代码');
    copy.type = 'button';
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(source); toast('已复制代码'); }
      catch { toast('请长按代码，选择要复制的内容'); }
    };
    bar.append(copy);
  }
  sample.append(bar,pre);
  return sample;
}
function answerText(text) {
  // Cap markup expansion on phones. A long or densely marked answer stays readable in full.
  const plain = () => make('div','text',text);
  if (text.length > 131072) return plain();
  const lines = text.split('\n');
  if (lines.length > 1800) return plain();
  const block = make('div','text formatted');
  let budget = 2600;
  function inline(target,line) {
    let start = 0;
    for (const m of line.matchAll(/\x60([^\x60]+)\x60|\*\*([^*]+)\*\*/g)) {
      if (--budget < 0) return;
      if (m.index > start) target.append(line.slice(start,m.index));
      target.append(m[1] ? make('code','',m[1]) : make('strong','',m[2]));
      start = m.index + m[0].length;
    }
    if (start < line.length) target.append(line.slice(start));
  }
  let list = null, kind = '', paragraph = null;
  for (let i=0;i<lines.length;i++) {
    if (--budget < 0) return plain();
    const line = lines[i].replace(/\r$/,'');
    const fence = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    const title = /^(#{1,6})\s+(\S.*)$/.exec(line);
    const bullet = /^ {0,3}(?:[-+*]|(\d{1,6})[.)])\s+(\S.*)$/.exec(line);
    if (!bullet) list = null;
    if (!line.trim() || fence || title || bullet) paragraph = null;
    if (fence) {
      const token = fence[1], start = i + 1;
      const name = fence[2].trim().split(/\s/,1)[0];
      const language = /^[a-z0-9_.+#-]{1,32}$/i.test(name) ? name : '';
      while (++i < lines.length) {
        const close = /^ {0,3}(\x60{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1][0] === token[0] && close[1].length >= token.length) break;
      }
      let source = lines.slice(start,i).join('\n');
      if (i < lines.length) source = source.replace(/\r$/,'');
      block.append(codeSample(language,source));
      budget -= 6;
    } else if (title) {
      const heading = make('strong','heading');
      heading.setAttribute('role','heading');
      heading.setAttribute('aria-level',String(title[1].length));
      inline(heading,title[2]); block.append(heading);
    } else if (bullet) {
      const tag = bullet[1] ? 'ol' : 'ul';
      if (!list || kind !== tag) {
        kind = tag;
        list = make(tag);
        if (bullet[1]) list.start = Number(bullet[1]);
        block.append(list);
      }
      const item = make('li');
      inline(item,bullet[2]); list.append(item);
    } else if (line.trim()) {
      if (!paragraph) { paragraph = make('p'); block.append(paragraph); }
      else paragraph.append('\n');
      inline(paragraph,line);
    }
  }
  return budget < 0 || !block.childElementCount ? plain() : block;
}
function deliveryCard(file) {
  if (file.error) return make('div','sxDelivery tip',file.error);
  const link=make('a','sxDelivery');
  link.download=file.name;
  link.href='/api/file?delivery='+encodeURIComponent(file.token);
  link.append(icon('document'),make('strong','',file.name),icon('download'),
    make('small','',(file.size<1024?file.size+' B':bytes(file.size))+' · 预览与下载'));
  globalThis.SxTransfer?.attach(link);
  return link;
}
function piece(item) {
  const role = ['user','assistant','status','error'].includes(item.role) ? item.role:'status';
  const node = make('article','message ' + role);
  node.sourceText = item.text;
  node.deliveryKey = JSON.stringify(item.deliveries);
  if (role === 'user' && item.text && !snapshot.readOnly) {
    const reuse = make('button','reuseQuestion');
    reuse.append(icon('edit')); reuse.setAttribute('aria-label','再次编辑这条提问');
    const owner = selected, stamp = screen;
    reuse.onclick = () => {
      if (owner === selected && screen === stamp && node.isConnected) editPrompt(item.text);
    };
    node.append(reuse);
  }
  if (role === 'assistant') {
    const title = make('div','author');
    title.append(icon('plane'),'Codex');
    node.append(title);
  }
  node.append(role === 'assistant' ? answerText(item.text || '') : make('div','text',item.text || ''));
  if (role === 'assistant' && item.deliveries) node.append(...item.deliveries.map(deliveryCard));
  if (role === 'assistant' && item.text && voice) {
    const read = make('button','copy voiceRead');
    read.title = '用浏览器或系统语音朗读';
    readLabel(read,false,false);
    const readThread = selected;
    read.onclick = () => {
      if (mode !== 'chat' || readThread !== selected || document.hidden || !read.isConnected) return;
      waitingAnswer = null; voice.read(read,item.text);
    };
    node.reader = read;
    node.append(read);
    if (item.text.length > 76 || /[。！？!?；;\n]\s*\S/.test(item.text)) {
      const pick = make('button','copy voicePick');
      pick.append(icon('listVoice'),'选段');
      pick.setAttribute('aria-controls','readChoices');
      pick.setAttribute('aria-haspopup','dialog');
      pick.onclick = () => { if (readThread === selected) chooseReading(read,item.text); };
      node.append(pick);
    }
  }
  if (role === 'assistant' && navigator.clipboard && item.text) {
    const button = make('button','copy');
    button.append(icon('copy'),'复制');
    button.onclick = async () => {
      try { await navigator.clipboard.writeText(item.text); toast('已复制'); }
      catch { toast('请长按文字，选择要复制的内容'); }
    };
    node.append(button);
  }
  if (role === 'assistant' && item.text && !snapshot.readOnly) {
    const quote = make('button','copy quoteAnswer','引用');
    quote.type = 'button';
    const owner = selected, generation = screen;
    quote.onclick = () => {
      if (owner !== selected || screen !== generation || !node.isConnected) return;
      const selection = window.getSelection?.();
      const part = selection && !selection.isCollapsed && node.contains(selection.anchorNode) &&
        node.contains(selection.focusNode) ? selection.toString() : item.text;
      const text = part.trim();
      if (!text) return;
      const shortened = text.length > 2000 ? text.slice(0,2000) + '…（节选）' : text;
      appendPrompt('> ' + shortened.replace(/\r?\n/g,'\n> ') + '\n\n');
    };
    node.append(quote);
  }
  return node;
}
const changeLabels = {add:'新增',delete:'删除',update:'修改'};
function clearReview() {
  clearTimeout(expiresTimer);
  resetDiffTools();
  review = null;
  if ($('review').open) $('review').close();
  for (const name of ['diffBody','changedFiles','approvalFiles','approvalDir','approvalRisk','approvalTime','detail','reviewPath']) $(name).replaceChildren();
  visible('changeSummary',false);
}
function validReview(item) {
  if (!item || selected !== item.thread || mode !== 'chat') return false;
  if (item.approval && current?.approval?.id !== item.approval) return false;
  const changes = item.approval ? current?.approval?.changes : current?.changes;
  return changes?.some(c => c.id === item.id && c.available && c.path === item.path);
}
function diffStats(stats) {
  return stats ? '+' + stats.added + '  −' + stats.removed : '';
}
function clearComment() {
  if (review) review.comment = null;
  $('diffComment').value = '';
  write('diffTarget','');
  visible('diffNote',false);
}
function resetDiffTools() {
  clearComment();
  write('diffStats','');
  $('diffJump').replaceChildren();
  visible('diffJump',false);
}
function mayComment(r) {
  return validReview(r) && $('review').open && online && editableDraft() && !isReadOnly(current) &&
    (!r.approval || !current.approval.expires || current.approval.expires > Date.now()+serverDelta);
}
function selectDiffLine(r,record,el) {
  if (r !== review || r.loading || !mayComment(r) || !el.isConnected) return;
  if (r.comment?.key !== record.key && $('diffComment').value.trim() &&
      !confirm('将正在写的意见改到这一行？')) return;
  r.comment = record;
  for (const line of $('diffBody').children) if (line.tagName === 'BUTTON') line.setAttribute('aria-pressed',String(el===line));
  write('diffTarget',record.label);
  visible('diffNote',true);
  $('diffComment').focus?.();
}
$('dropComment').onclick = () => {
  clearComment();
  for (const line of $('diffBody').children) if (line.tagName === 'BUTTON') line.setAttribute('aria-pressed','false');
};
// Keep the actual notes in this page only, keyed by conversation and diff identity.
const reviewNotes=new Map();
let batchKey='';
function resetReviewBatch(){
  reviewNotes.clear();batchKey='';
  $('batchRows').replaceChildren();write('batchHint','');
  if($('batchPanel').open)$('batchPanel').close();
  visible('hubBatch',false);visible('showBatch',false);
}
function reviewBatch(){return reviewNotes.get(selected)||[];}
function batchValid(row){
  return !!current&&current.rootId===row.rootId&&rootById(row.rootId)&&validReview(row)&&
    (!row.approval||!current.approval.expires||current.approval.expires>Date.now()+serverDelta);
}
function renderReviewBatch(){
  for(const id of reviewNotes.keys())if(!byThread(id)&&selected!==id)reviewNotes.delete(id);
  const notes=reviewBatch(), enabled=!snapshot.readOnly&&!!current&&notes.length>0;
  visible('hubBatch',enabled);visible('showBatch',enabled);
  write('showBatch','查看意见 · '+notes.length);
  write('batchCount',String(notes.length));
  if(!$('batchPanel').open)return;
  if(!enabled){$('batchPanel').close();return;}
  const rows=notes.map(n=>[n,batchValid(n)]);
  const invalid=rows.some(([,valid])=>!valid);
  const key=JSON.stringify(rows);
  $('applyBatch').disabled=invalid||!online||!editableDraft()||isReadOnly(current);
  write('batchHint',invalid?'有意见对应的改动已过期，请移除后重新审阅。':'仅暂存在此页面，刷新前请加入草稿。不会自动发送或批准操作。');
  if(key===batchKey)return;
  batchKey=key;
  $('batchRows').replaceChildren(...rows.map(([row,valid])=>{
    const card=make('section'),del=make('button','','移除');
    card.append(make('strong','',(valid?'':'已过期 · ')+row.path+' · '+row.label),make('p','',row.note),del);
    del.onclick=()=>{
      if(!$('batchPanel').open||batchKey!==key||notes!==reviewBatch()||!notes.includes(row))return;
      notes.splice(notes.indexOf(row),1);
      if(!notes.length)reviewNotes.delete(selected);
      renderReviewBatch();
    };
    return card;
  }));
}
$('holdComment').onclick=()=>{
  const r=review,note=$('diffComment').value.trim();
  if(!r?.comment||!mayComment(r))return toast('请重新核对改动。');
  if(!note||note.length>2000)return toast('请填写 1 至 2000 字符的意见。');
  const notes=reviewBatch(),label=r.comment.label;
  if(notes.some(n=>n.label===label&&n.id===r.id&&n.note===note))return toast('这条意见已暂存。');
  if(notes.length>=24||(!notes.length&&reviewNotes.size>=12))return toast('请先把已有的意见加入草稿。');
  notes.push({thread:selected,rootId:current.rootId,id:r.id,approval:r.approval,path:r.path,label,note});
  reviewNotes.set(selected,notes);
  $('dropComment').onclick();renderReviewBatch();
};
function openBatch(){
  if(!current||!reviewBatch().length||snapshot.readOnly)return;
  clearHub();show('batchPanel');renderReviewBatch();
}
$('hubBatch').onclick=$('showBatch').onclick=openBatch;
$('batchPanel').addEventListener('close',()=>{if(!$('batchPanel').open){
  batchKey='';$('batchRows').replaceChildren();write('batchHint','');
}});
$('applyBatch').onclick=()=>{
  const notes=reviewBatch();
  if(!$('batchPanel').open||!notes.length||!editableDraft()||isReadOnly(current)||!online||!notes.every(batchValid))return renderReviewBatch();
  if($('review').open&&$('diffComment').value.trim())return toast('请先暂存或取消未完成的意见。');
  const text=notes.map((n,i)=>(i+1)+'. 审阅「'+n.path+'」'+n.label+'\n'+n.note).join('\n\n');
  if($('prompt').value.length+text.length+1>16000)return toast('加入后超过 16000 字符，请先缩短意见或草稿。');
  $('batchPanel').close();if($('review').open)$('review').close();
  appendPrompt(text);reviewNotes.delete(selected);renderReviewBatch();
  toast('审阅意见已加入草稿，请核对后发送。');
};
$('addComment').onclick = () => {
  const r = review, note = $('diffComment').value.trim();
  if (!r?.comment || !mayComment(r)) return toast('改动或权限已变化，请重新核对。');
  if (!note || note.length>2000) return toast('请填写 1 至 2000 字符的意见。');
  const text = '审阅「' + r.path + '」' + r.comment.label + '\n' + note;
  if ($('prompt').value.length + text.length + 1 > 16000) return toast('加入后草稿过长，请缩短意见。');
  clearComment();
  $('review').close();
  appendPrompt(text);
  toast('已加入草稿，尚未发送。');
};
function paintDiff() {
  if (!review) return;
  const r = review, {view,text,anchor} = r;
  for (const id of ['reviewAll','reviewBefore','reviewAfter']) $(id).setAttribute('aria-pressed',String(id === view));
  const lines = [];
  const editable = mayComment(r);
  let before=anchor?.before || 0,after=anchor?.after || 0,inHunk=!!anchor?.inHunk;
  let offset=r.offsets[r.page],first=true,target=null;
  for (const line of text.split('\n')) {
    const pos=offset,continued=first && anchor?.continued;
    first=false; offset+=line.length+1;
    if (pos === r.offsets[r.page]+text.length && !line) break;
    const hunk = !continued && /^@@ -(\d{1,9})(?:,\d+)? \+(\d{1,9})(?:,\d+)? @@/.exec(line);
    if (hunk) { before=Number(hunk[1]);after=Number(hunk[2]);inHunk=true; }
    const sign = continued ? anchor.sign : line[0];
    const header = continued ? sign==='@' : line.startsWith('@@') || (!inHunk && /^(?:--- |\+\+\+ |diff --git )/.test(line));
    const added = !header && sign==='+', removed = !header && sign==='-';
    const old = before, next = after;
    if (before && (removed || sign===' ')) before++;
    if (after && (added || sign===' ')) after++;
    if (view === 'reviewBefore' && added || view === 'reviewAfter' && removed) continue;
    const cls = header ? 'diffHeader' : added ? 'diffAdd' : removed ? 'diffRemove' : '';
    const safe = line.replace(/[\u202a-\u202e\u2066-\u2069]/gu,ch => '\\u' + ch.charCodeAt(0).toString(16));
    const original = removed || view === 'reviewBefore';
    const number = (added || removed || sign===' ') && (original ? old : next);
    const node = make(editable && number ? 'button':'span',cls,safe);
    if (number) {
      const label = (original ? '改动前' : '改动后') + '第 ' + number + ' 行';
      node.dataset.number = String(number);
      if (editable) {
        const key = (original ? 'old':'new')+'-'+number+'-'+pos;
        node.setAttribute('aria-label',label+'，'+safe);
        node.setAttribute('aria-pressed',String(r.comment?.key===key));
        node.onclick = () => selectDiffLine(r,{key,label},node);
      }
    }
    if (pos === r.jump) { target=node;node.classList.add('hunkFocus'); }
    lines.push(node);
  }
  $('diffBody').replaceChildren(...lines);
  $('diffBody').scrollTop = 0;
  if (target) target.scrollIntoView?.({block:'start'});
}
function setDiffDirectory(r,part) {
  const jumps=part.hunks || [];
  write('diffStats',diffStats(part.stats));
  const truncated = part.stats?.sections > jumps.length;
  const options=[new Option(truncated ? '前 '+jumps.length+' 块' : '变更块 · '+jumps.length,'')];
  jumps.forEach((h,i) => options.push(new Option('第 '+(i+1)+' 块 · −'+h.before+' +'+h.after,String(h.offset))));
  $('diffJump').replaceChildren(...options);
  $('diffJump').value = r.jump == null ? '' : String(r.jump);
  visible('diffJump',jumps.length>0);
  $('diffJump').disabled = false;
  if (Array.isArray(part.pages) && part.pages[r.page] === r.offsets[r.page]) r.offsets=part.pages;
}
$('diffJump').onchange = () => {
  if (!validReview(review) || review.loading || !$('diffJump').value) return;
  const offset = Number($('diffJump').value);
  const page = review.offsets.findLastIndex(start=>start<=offset);
  if (page === review.page) { review.jump=offset;paintDiff(); }
  else if (page >= 0) loadDiff(page,offset);
};
async function loadDiff(page,jump=null) {
  const r = review;
  if (!validReview(r) || r.loading || r.offsets[page] == null) return;
  const offset = r.offsets[page];
  r.loading = true;
  r.jump = jump;
  $('diffJump').disabled = true;
  $('prevDiff').disabled = $('nextDiff').disabled = true;
  $('diffBody').replaceChildren();
  r.text = '';
  write('diffHint','正在读取本段改动…');
  write('diffPage','第 ' + (page+1) + ' 段');
  try {
    const part = await api('diff?' + params({id:r.thread,changeId:r.id,offset}));
    if (review !== r || !validReview(r)) return;
    if (part.id !== r.id || part.path !== r.path || typeof part.text !== 'string') throw Error('改动已更新，请关闭后重新查看。');
    r.page = page; r.text = part.text;
    r.offsets.length = page + 1;
    if (Number.isSafeInteger(part.nextOffset) && part.nextOffset > offset) r.offsets.push(part.nextOffset);
    r.anchor = part.anchor;
    setDiffDirectory(r,part);
    paintDiff();
    write('diffHint',mayComment(r) ? '点行号写意见。+ 新增，− 删除。' : '仅显示变更片段。+ 新增，− 删除。');
    write('nextDiff','下一段');
    $('nextDiff').disabled = r.offsets[page+1] == null;
    r.retry = null;
  } catch (err) {
    if (review !== r) return;
    if (err.status === 401) return notifyError(err);
    write('diffHint',err.message);
    write('nextDiff','重试'); $('nextDiff').disabled = false;
    r.retry = page;
  } finally {
    if (review === r) { r.loading = false; $('prevDiff').disabled = page === 0; }
  }
}
for (const name of ['reviewAll','reviewBefore','reviewAfter']) $(name).onclick = () => {
  if (review) { review.view = name; paintDiff(); }
};
$('nextDiff').onclick = () => { if (review) loadDiff(review.retry ?? review.page + 1); };
$('prevDiff').onclick = () => { if (review) loadDiff((review.retry ?? review.page) - 1); };
$('review').addEventListener('close',() => {
  if ($('review').open) return;
  resetDiffTools();
  review = null; $('diffBody').replaceChildren(); write('reviewPath','');
});
function changeButtons(list,approval = null) {
  return list.map(c => {
    const btn = make('button','changeFile ' + c.kind);
    btn.append(make('strong','',changeLabels[c.kind] || '变更'),make('span','',c.path));
    if (c.available && c.stats) btn.append(make('small','',diffStats(c.stats)));
    btn.disabled = !c.available;
    btn.append(c.available ? icon('chevron') : make('small','','无法预览'));
    btn.onclick = () => {
      const item = {id:c.id,path:c.path,approval,thread:selected,offsets:[0],page:0,view:'reviewAll',text:''};
      if (!validReview(item)) return toast('改动已更新，请刷新后重试。');
      resetDiffTools();
      review = item;
      write('reviewPath',c.path); show('review'); loadDiff(0);
    };
    return btn;
  });
}
// A question batch is separate from task approvals and never enters saved drafts.
let answerView = null, questionTimer;
// Retain only the receipt state in memory. An ambiguous POST must never be
// retried automatically or converted into an ordinary chat message.
const deskAnswerReceipts=new Map();
function pendingQuestions() {
  const batch=current?.question;
  if(mode!=='chat'||snapshot.readOnly||current?.id!==selected||current?.control?.canAnswer!==true||
    current.approval||!batch?.id||!batch.items?.length||!(batch.expires>Date.now()+serverDelta))return null;
  if(batch.desktop===true){
    if(current.source!=='desktop'||current.control.mode!=='desktop'||snapshot.desktopApproval!==true||
       !scope||scope!==snapshot.draftScope)return null;
  }else if(current.control.mode!=='local')return null;
  return batch;
}
function sameQuestions(view,batch){
  return !!batch && selected===view.thread && view.scope===scope && view.id===batch.id &&
    view.desktop===(batch.desktop===true) && (!view.desktop ||
      (view.expires===batch.expires && view.items===JSON.stringify(batch.items) && !deskAnswerReceipts.has(batch.id)));
}
function discardAnswers() {
  for (const area of answerView?.inputs || []) area.value='';
  if (answerView) answerView.values.length=0;
  answerView=null;
  $('askFields').replaceChildren();
  write('askHint',''); write('askTarget','');
  $('answerQuestions').onclick=$('skipQuestions').onclick=null;
  if ($('questionSheet').open) $('questionSheet').close();
}
function clearQuestions() {
  clearTimeout(questionTimer);
  discardAnswers();
  visible('openQuestions',false);
  visible('jumpQuestion',false);
  write('askHeading',''); write('askRemaining',''); write('askPreview','');
}
$('questionSheet').addEventListener('close',()=>{if (!$('questionSheet').open) discardAnswers();});
function syncQuestions() {
  clearTimeout(questionTimer);
  const batch=pendingQuestions();
  if (!batch || !online || snapshot.ready===false) {
    if (answerView || !$('openQuestions').hidden){
      const expired=answerView?.desktop && answerView.expires<=Date.now()+serverDelta;
      clearQuestions();
      if(expired)toast('本次问题已过期，请核对原会话。');
    }
    return;
  }
  if (answerView && !sameQuestions(answerView,batch)) discardAnswers();
  const follow=$('openQuestions').hidden && batch.desktop && !readingPaused && nearBottom();
  const desktop=batch.desktop===true, receipt=desktop&&deskAnswerReceipts.get(batch.id);
  const total=batch.items.length, sec=Math.max(0,Math.ceil((batch.expires-Date.now()-serverDelta)/1000));
  const countdown=Math.floor(sec/60)+' 分 '+sec%60+' 秒后过期';
  write('askHeading',receipt || (desktop?'手机答题':'Codex 正在等待回答')+' · '+total+' 题');
  visible('askPreview',desktop&&!receipt);
  write('askPreview',desktop&&!receipt?batch.items[0].text:'');
  write('askRemaining',receipt?'请核对原会话进度，勿重复提交。':'点此作答 · '+countdown);
  visible('openQuestions',true);
  const posting=!!drafts.get(selected)?.posting || !!receipt;
  $('openQuestions').disabled=$('jumpQuestion').disabled=posting;
  visible('jumpQuestion',desktop&&!receipt);
  if (receipt)write('desktopHint',receipt+'，请核对原会话。');
  if(follow)requestAnimationFrame(()=>{if(current?.question===batch && !readingPaused)end()});
  if (answerView) {
    const answered=answerView.values.filter(v=>Number.isInteger(v)||(Array.isArray(v)?v.length:!!v?.trim())).length;
    let tooLong=false;
    if(desktop&&answered===total){
      const answers=batch.items.map((q,i)=>{
        const v=answerView.values[i],label=n=>q.options[n]?.label;
        return {question:q.text,answer:Array.isArray(v)?v.map(label):Number.isInteger(v)?label(v):v.trim()};
      });
      tooLong=new Blob([JSON.stringify({answers})]).size>10000;
    }
    write('askHint',tooLong?'整份答卷过长，请缩短文字后再提交。':'已回答 ' + answered + '/' + total + ' · ' + countdown);
    $('answerQuestions').disabled=posting || answered!==total || tooLong;
    $('skipQuestions').disabled=posting;
  }
  questionTimer=setTimeout(()=>{
    if (desktop && batch.expires<=Date.now()+serverDelta)controls();
    else syncQuestions();
  },1000);
}
$('jumpQuestion').onclick=$('openQuestions').onclick=()=>{
  const batch=pendingQuestions();
  if (!batch || !online || snapshot.ready===false || $('openQuestions').disabled || answerView) return;
  const desktop=batch.desktop===true;
  if (desktop&&deskAnswerReceipts.has(batch.id))return;
  const view=answerView={id:batch.id,thread:selected,scope,desktop,values:[],inputs:[],
    items:desktop?JSON.stringify(batch.items):'',expires:batch.expires};
  const valid=()=>view===answerView && $('questionSheet').open && sameQuestions(view,pendingQuestions()) &&
    online && snapshot.ready!==false && !drafts.get(selected)?.posting;
  $('questionSheet').dataset.desktop=String(desktop);
  visible('skipQuestions',!desktop);
  visible('askTarget',desktop);
  write('askTarget',desktop?'电脑原会话 · '+titleOf(current):'');
  write('askTitle',desktop?'回答电脑上的问题':'回答 Codex');
  write('askSafety',(desktop?'答案可能写入 Codex 记录。':'回答将发给当前任务。')+'请勿填写密码、验证码或密钥。操作审批仍需单独确认。');
  write('answerQuestions',desktop?'提交到电脑原会话':'提交回答');
  for (const [index,q] of batch.items.entries()) {
    const multiple=desktop&&q.multiple===true;
    const group=make('fieldset',multiple?'multiple':''), buttons=[];
    const prefix=(index+1) + '. ' + (q.header ? q.header+' · ' : '');
    const legend=make('legend','',prefix+q.text);
    if(desktop)legend.prepend(make('span','askType',multiple?'多选 · 至少选一项':q.options.length?'单选':'填写文字'));
    group.append(legend);
    const area=make('textarea');
    function choice(value,label,description) {
      const button=make('button','',label);
      button.type='button';
      if(description) button.append(make('small','',description));
      button.setAttribute('aria-pressed','false');
      button.onclick=()=>{
        if (!valid()) return;
        if(multiple){
          button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
          view.values[index]=buttons.flatMap((b,i)=>b.getAttribute('aria-pressed')==='true'?[i]:[]);
          syncQuestions();
          return;
        }
        for(const b of buttons)b.setAttribute('aria-pressed',String(b===button));
        area.hidden=value!==null;
        view.values[index]=area.hidden?value:area.value;
        syncQuestions();
        if (!area.hidden) area.focus?.();
      };
      buttons.push(button);
      group.append(button);
    }
    q.options.forEach((o,k)=>choice(k,o.label,o.description));
    if(q.free&&!multiple) {
      if(q.options.length) choice(null,'自行填写');
      area.hidden=!!q.options.length;
      area.autocomplete='off';area.spellcheck=false;area.maxLength=1600;area.rows=3;
      area.setAttribute('aria-label','第 '+(index+1)+' 题的回答');
      area.placeholder='填写回答，最多 1600 字符';
      area.oninput=()=>{
        if (!valid() || area.hidden)return;
        view.values[index]=area.value;
        syncQuestions();
      };
      view.inputs.push(area);group.append(area);
    }
    $('askFields').append(group);
  }
  function submit(cancel) {
    if(!valid() || (cancel&&desktop) || $(cancel?'skipQuestions':'answerQuestions').disabled)return;
    if(cancel && !confirm('跳过本次所有问题？不会向 Codex 提交已填写的回答。'))return;
    if(desktop && (document.hidden || !confirm('把这 '+batch.items.length+' 题的回答提交到电脑原会话？提交后本轮任务可以继续，无法撤回。')))return;
    if(!valid())return;
    const body={id:view.thread,questionId:view.id,...(cancel?{cancel:true}:{answers:view.values.slice()})};
    discardAnswers();
    if(desktop){
      deskAnswerReceipts.set(view.id,'正在提交回答');
      while(deskAnswerReceipts.size>64)deskAnswerReceipts.delete(deskAnswerReceipts.keys().next().value);
      return postTask('desktop-answer',{...body,draftScope:view.scope});
    }
    return postTask('answer',body);
  }
  $('answerQuestions').onclick=()=>submit(false);
  $('skipQuestions').onclick=desktop?null:()=>submit(true);
  show('questionSheet');syncQuestions();
};
function updateExpiry() {
  clearTimeout(expiresTimer);
  const a = current?.approval;
  if (!a?.expires) { write('approvalTime','等待你的确认'); return; }
  const left = a.expires - Date.now() - serverDelta;
  if (left <= 0) {
    visible('jumpApproval',false);
    write('approvalTime',a.desktop?'手机审批已过期，请在电脑核对。':'确认已过期，请刷新。');
    $('deny').disabled = $('allow').disabled = true;
    return;
  }
  const seconds = Math.ceil(left/1000);
  write('approvalTime','等待你的确认 · 剩余 ' + Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0'));
  expiresTimer = setTimeout(updateExpiry,Math.min(left,1000));
}
function renderChanges(t) {
  const a = t.approval, files = a?.changes || [], ids = new Set(files.map(c => c.id));
  const changes = (t.changes || []).filter(c => !ids.has(c.id));
  if (review && !validReview(review)) { review = null; $('review').close(); toast('文件改动已更新，请重新查看。'); }
  visible('changeSummary',!!changes.length);
  write('changeTitle','文件改动 · ' + changes.length);
  $('changedFiles').replaceChildren(...changeButtons(changes));
  $('approvalFiles').replaceChildren(...changeButtons(files,a?.id));
  const risk = [a?.risk,a?.canAccept === false && '操作内容不完整，只能拒绝。'].filter(Boolean).join(' ');
  visible('approvalRisk',!!risk); write('approvalRisk',risk);
  visible('approvalDir',!!a?.cwd); write('approvalDir',a?.cwd ? '工作目录 ' + a.cwd : '');
  updateExpiry();
}
const liveLabels = {
  pending:'待处理',inProgress:'进行中',running:'进行中',completed:'已完成',
  failed:'失败',declined:'已拒绝',interrupted:'已中断'
};
const liveTypes = {
  commandExecution:'执行命令',fileChange:'更改文件',webSearch:'网页搜索',imageGeneration:'生成图片',
  mcpToolCall:'调用 MCP 工具',dynamicToolCall:'调用工具',collabAgentToolCall:'协作任务',contextCompaction:'压缩上下文'
};
function clearDesktopUpdate(){
  for(const key of ['desktopUpdates','deskAwait','deskHistory','jumpApproval','approvalReason']) visible(key,false);
  $('deskHistory').open=false;
  for(const key of ['deskPrevious','deskTools','deskQuestions']) $(key).replaceChildren();
  for(const key of ['deskLatest','deskTime','deskWaitTitle','deskWaitNote','deskSummary','desktopElapsed','approvalReason','detail','approvalDir','approvalRisk'])write(key,'');
}
function desktopClock(t){
  const now=Date.now()+serverDelta, info=t.turnReport?.desktop;
  const seconds=info?.since>0?Math.floor((now-info.since)/1000):-1;
  const elapsed=seconds<0?'':seconds<60?seconds+' 秒':Math.floor(seconds/60)+' 分 '+(seconds%60)+' 秒';
  write('desktopElapsed',elapsed?'本轮已过 '+elapsed:'');
  const stamp=t.syncedAt>0?new Date(t.syncedAt).toTimeString().slice(0,8):'';
  write('deskTime',(!online?'连接中断，显示上次记录':stamp?'已同步至 '+stamp:'等待同步')+' · 仅显示电脑已保存的步骤');
}
function renderDesktopUpdate(t){
  const report=t.turnReport, state=report?.desktop;
  const wait=['question','approval'].includes(report?.phase)?report.phase:'';
  const showDesk=t.source==='desktop'&&!snapshot.readOnly&&['desktop','waiting'].includes(t.control?.mode)&&
    (state||wait||t.approval?.desktop);
  visible('desktopUpdates',!!showDesk);
  if(!showDesk){
    $('deskHistory').open=false;
    for(const key of ['deskPrevious','deskQuestions','deskTools']) $(key).replaceChildren();
    write('deskLatest','');return;
  }
  const notes=state?.notes||[],actions=state?.actions||[];
  const actionTitle=a=>liveTypes[a.type] || (a.type==='subAgentActivity'?'协作进度':'已记录操作');
  const actionState=a=>liveLabels[a.status]||'已记录';
  const summary=actions[0]?actionTitle(actions[0])+' · '+actionState(actions[0]):'等待电脑保存下一步。';
  const canReply=pendingQuestions()?.desktop===true;
  write('desktopHeadline',t.approval?.desktop?'原会话 · 等你审批':wait&&!canReply?'原会话 · 等待确认':'电脑原会话进度');
  write('deskLatest',notes.at(-1)||summary);
  const kind=canReply?'':wait||state?.hint;
  visible('deskAwait',!!kind&&!t.approval?.desktop);
  write('deskWaitTitle',!kind?'':kind==='question'?(wait?'电脑正在等你回答':'电脑发来问题，请核对'):(wait?'电脑正在等待审批':'检测到权限请求，请核对'));
  write('deskWaitNote',kind==='question'?'此提示仅供查看。如问题仍在等待，请在电脑原会话作答。':kind?(wait?'请在电脑原会话处理。':'已保存的请求可能已经处理，请在电脑原会话核对。'):'');
  $('deskQuestions').replaceChildren(...(kind==='question'&&state?.hint==='question'?state.questions||[]:[]).map(q=>
    make('p','',q.title+(q.options?.length?'\n'+q.options.join(' / '):''))));
  visible('deskHistory',!!actions.length||notes.length>1);
  write('deskSummary',actions.length?'已记录 '+state.count+' 项操作 · 查看最近 '+actions.length+' 项':'查看前面的进度');
  $('deskPrevious').replaceChildren(...notes.slice(0,-1).map(s=>make('p','',s)));
  $('deskTools').replaceChildren(...actions.map(a=>{
    const row=make('li');
    row.append(make('span','',actionTitle(a)+(a.files===undefined?'':' · '+a.files+' 项')),make('span','',actionState(a)));
    return row;
  }));
  desktopClock(t);
}
$('jumpApproval').onclick=()=>{
  if(!current?.approval?.desktop||!allowedResponses().deny)return;
  $('approval').scrollIntoView({block:'center'});
};
function renderActivity(t) {
  const panel = $('liveActivity');
  const activity = !snapshot.readOnly && t?.control?.mode==='local' ? t.activity : null;
  visible('liveActivity',!!activity);
  if (!activity) {
    panel.open = false;
    panel.revision = '';
    $('liveSteps').replaceChildren(); $('liveTools').replaceChildren();
    write('liveHeading','任务动态'); write('liveUsage','');
    return;
  }
  const revision = JSON.stringify(activity);
  if (panel.revision === revision) return;
  panel.revision = revision;
  const {plan,usage,actions,trimmed} = activity;
  const complete = plan.filter(p=>p.status==='completed').length;
  const title = plan.length ? '计划已完成 ' + complete + '/' + plan.length + (trimmed?'（前 40 步）':'') :
    actions.length ? liveTypes[actions[0].type] + ' · ' + liveLabels[actions[0].status] : '最新用量';
  const ratio = usage?.capacity ? '约 ' + Math.round(100*usage.used/usage.capacity) + '%' : '';
  write('liveHeading','任务动态 · ' + title + (ratio ? ' · 上下文' + ratio : ''));
  write('liveUsage',usage ? '最近一次报告 ' + usage.used.toLocaleString() + ' tokens' +
    (usage.capacity ? '，上下文窗口 ' + usage.capacity.toLocaleString() + '。占比为估算值。' : '，未返回窗口大小。') : '');
  function row(tag,status,text) {
    const el = make(tag);
    el.append(make('span','phase '+status,liveLabels[status]),make('span','',text));
    return el;
  }
  $('liveSteps').replaceChildren(...plan.map((p,i)=>row('li',p.status,(i+1) + '. ' + p.text)));
  $('liveTools').replaceChildren(...actions.map(a=>row('p',a.status,liveTypes[a.type] +
    (a.files===undefined ? '' : ' · ' + a.files + ' 项') +
    (a.durationMs===undefined ? '' : ' · ' + (a.durationMs/1000).toFixed(1) + ' 秒'))));
}
function renderThread(t) {
  const key = JSON.stringify(t);
  const newApproval = (t.approval && current?.approval?.id !== t.approval.id) ||
    (t.question && current?.question?.id !== t.question.id);
  if (findState && (newApproval || current?.rootId !== t.rootId || current?.dir !== t.dir)) closeFind();
  const beforeY = scrollPane.scrollTop;
  const pinned = !contentKey || scrollPane.scrollHeight-beforeY-scrollPane.clientHeight < 8;
  current = t;
  if (key === contentKey) return;
  contentKey = key;
  const rows = $('messages');
  const items = t.messages || [];
  visible('loading',!items.length && !t.approval && !busy(t.status));
  write('loading','这条对话还没有消息');
  let changed = historyId !== selected || historyPage !== t.olderCursor;
  if (changed) {
    olderTicket++;
    historyId = selected; historyPage = t.olderCursor; olderCursor = t.olderCursor;
    $('older').replaceChildren();
    $('earlier').disabled = false; write('earlier','查看更早的消息');
    visible('earlier',!!olderCursor);
  }
  if (rows.childElementCount !== items.length) changed = true;
  while (rows.childElementCount > items.length) rows.lastChild.remove();
  items.forEach((m,i) => {
    const old = rows.children[i];
    if (!old) rows.append(piece(m));
    else if (old.sourceText !== m.text || old.deliveryKey !== JSON.stringify(m.deliveries) || !old.classList.contains(m.role)) {
      changed = true; old.replaceWith(piece(m));
    }
  });
  if (changed) updateFind(true);
  if (readingButton && !readingButton.isConnected) voice.stop();
  if (waitingAnswer && waitingAnswer.id === selected && !busy(t.status) && !t.desktopBusy) {
    const sent = waitingAnswer;
    waitingAnswer = null;
    const lastUser = items.findLastIndex(m => m.role === 'user');
    const answer = items.findLastIndex(m => m.role === 'assistant' && m.text);
    const button = rows.children[answer]?.reader;
    const text = items[lastUser]?.text;
    if (autoRead && !document.hidden && t.status === 'idle' && lastUser >= 0 && answer > lastUser &&
        (text === sent.text || text?.startsWith(sent.text + '\n\n随附的项目文件（相对于当前目录）\n')) &&
        button && !voice.state().listening && !readingButton) {
      voice.read(button,items[answer].text);
    }
  }
  const files = (t.files || []).map(f => {
    const a = make('a','file');
    a.download = f.name;
    a.href = '/api/file?id=' + encodeURIComponent(f.id);
    globalThis.SxTransfer?.attach(a);
    a.append(icon('document'),make('span','fileName',f.name),make('small','',bytes(f.size)),icon('download'));
    return a;
  });
  $('files').replaceChildren(...files);
  visible('approval',!!t.approval && t.control?.canApprove === true);
  renderActivity(t);
  renderDesktopUpdate(t);
  $('approval').dataset.desktop=String(!!t.approval?.desktop);
  visible('approvalReason',!!t.approval?.description);
  write('approvalReason',t.approval?.description||'');
  visible('working',t.status === 'running' && !t.approval && !isReadOnly(t));
  write('approvalTitle',t.approval?.label || '允许这项操作吗？');
  const detail = t.approval?.detail || '', prefix = t.approval?.risk + '\n';
  write('detail',!t.approval?.desktop&&detail.startsWith(prefix) ? detail.slice(prefix.length) : detail);
  visible('detail',!!t.approval?.detail);
  renderChanges(t);
  if (readingNotice) renderArrivals(t);
  if (pinned && !readingPaused) requestAnimationFrame(() => {
    if (current === t && selected === t.id && !readingPaused && scrollPane.scrollTop >= beforeY) end();
  });
}
$('earlier').onclick = async () => {
  if (!olderCursor) return;
  const request = ++olderTicket;
  $('earlier').disabled = true; write('earlier','正在加载…');
  try {
    const result = await api('earlier?' + params({id:selected,cursor:olderCursor}));
    if (request !== olderTicket) return;
    const before = scrollPane.scrollHeight;
    $('older').prepend(...result.messages.map(piece));
    olderCursor = result.olderCursor;
    visible('earlier',!!olderCursor);
    scrollPane.scrollTop += scrollPane.scrollHeight - before;
    updateFind(true);
  } catch(err) { if (request === olderTicket) notifyError(err); }
  finally {
    if (request === olderTicket) { $('earlier').disabled = false; write('earlier','查看更早的消息'); }
  }
};
function fail(err) {
  if (err.status === 401) return notifyError(err);
  rememberReading();
  readingPaused = true;
  online = false;
  if (retries === 0) toast(err.message);
  retries++;
}
// Only the desktop can author a turn while it owns the conversation. Never
// replay an uncertain handoff through /send, /queue or the desktop endpoint.
function acceptDesktopReceipt(d,pending,result) {
  const {id,requestId,text,draftScope}=pending.body;
  if (d.pending!==pending || drafts.get(id)!==d || draftScope!==scope) return;
  if (result?.requestId!==requestId || result.id!==id || result.status!=='accepted' ||
      !['queued','received'].includes(result.delivery)) {
    pending.status='unknown';
    saveDrafts();
    return;
  }
  delete d.pending;
  delete d.resumeIssue;
  d.relayQueued=result.delivery==='queued';
  const attached=pending.body.attachments?.map(a=>a.path) || [];
  if (d.text.trim()===text && (pending.keepFiles || sameFiles(attached,d))) {
    d.text=''; d.waiting=false;
    if (attached.length && !pending.keepFiles) {
      d.files=[];
      if (selected===id) renderAttachments();
    }
    if (selected===id && $('prompt').value.trim()===text) setDraft('');
  }
  saveDrafts();
  if (selected===id) toast(d.relayQueued?'已排入电脑原会话，等待接收。':'电脑已收到，请查看原会话进度。');
}
$('desktopRelaySend').onclick=()=>sendToDesktop(false);
$('keepAttachmentDraft').onclick=()=>{
  if ($('keepAttachmentDraft').hidden) return;
  saveDrafts();$('prompt').blur();
  toast('文字和附件已保留，未发送。');
};
$('relayTextOnly').onclick=()=>{
  if (!$('relayTextOnly').disabled && !$('relayTextOnly').hidden) return sendToDesktop(false,true);
};
async function sendToDesktop(occupied,textOnly=false) {
  const from=selected, d=drafts.get(from), stamp=screen;
  if (document.hidden || !relayAvailable(d) || relayBlock(d,textOnly)) return;
  const revision=current.revision, text=d.text.trim(), draftScope=scope;
  const valid=()=>mode==='chat' && stamp===screen && drafts.get(from)===d && scope===draftScope && !snapshot.readOnly;
  const paths=d.files.map(f=>f.path),view=conversationView;
  const unchanged=()=>!document.hidden && valid() && view===conversationView && selected===from &&
    relayAvailable(d) && !relayBlock(d,textOnly) && current.revision===revision && d.text.trim()===text && sameFiles(paths,d);
  let attachments,detail='只发送文字，';
  if (textOnly) detail='仅发送文字，'+paths.length+' 个附件将留在草稿中。';
  else if (paths.length) {
    d.posting=true; controls();
    let result;
    try {
      result=await api('desktop-images',{id:from,revision,draftScope,paths});
    } catch(err) {
      if (valid() && (selected===from || err.status===401)) notifyError(err);
      return;
    } finally { d.posting=false;if (valid() && selected===from) controls(); }
    if (!unchanged()) return;
    attachments=result?.attachments;
    if (!Array.isArray(attachments) || attachments.length!==paths.length ||
        attachments.some((a,i)=>a?.path!==paths[i] || !/^[\da-f]{64}$/.test(a.version)))
      return toast('无法核对图片，附件仍在草稿中。');
    detail='随文字直发以下 '+paths.length+' 张图片（'+bytes(result.total)+'）\n'+
      paths.map(path=>leaf(path)).join('\n')+'\n\n';
  }
  const intro=occupied?'电脑端仍打开这条对话。草稿尚未发送。\n\n':'';
  if (!confirm(intro+'发送到电脑原会话？\n\n电脑端需保持原会话打开。若未加载，可能要等到电脑重新打开这条会话才能接收。\n\n沿用桌面端的模型、权限和审批设置，权限可能比手机端更大。'+detail+'可能需要等待审批。入队后无法从手机撤回。')) return;
  if (!unchanged()) return;
  const body={id:from,revision,text,requestId:crypto.randomUUID(),draftScope};
  if (attachments) body.attachments=attachments;
  const pending=d.pending={relay:true,body,status:'pending',time:Date.now()};
  if (textOnly) pending.keepFiles=true;
  d.posting=true;
  if (phone) $('prompt').blur();
  saveDrafts(); controls();
  try {
    const result=await api('desktop-relay',body);
    if (valid()) acceptDesktopReceipt(d,pending,result);
  } catch (err) {
    if (!valid() || d.pending!==pending) return;
    if (err.status===501 || (err.status>=400 && err.status<500 && ![408,429].includes(err.status))) {
      delete d.pending;
      if (selected===from || err.status===401) notifyError(err);
    } else pending.status='unknown';
  } finally {
    d.posting=false;
    if (valid()) {
      saveDrafts();
      if (selected===from) { controls(); refresh(); }
    }
  }
}
async function reconcile(req) {
  if (snapshot.readOnly) return;
  const from = selected, d = drafts.get(from), pending = d?.pending;
  if (!pending || d.posting || d.checking) return;
  const {requestId} = pending.body;
  if (pending.relay) {
    if (!scope || pending.body.draftScope!==scope || snapshot.desktopRelay!==true) return;
    d.checking=true;
    try {
      const result=await api('desktop-relay?'+params({requestId}));
      if (ticket===req && selected===from) acceptDesktopReceipt(d,pending,result);
    } catch (err) {
      // An unavailable receipt is not a missing conversation. Keep the
      // draft locked and continue refreshing the authorized history.
      if (err.status===401) throw err;
      if (ticket===req && d.pending===pending) { pending.status='unknown'; saveDrafts(); }
    } finally { d.checking=false; }
    return;
  }
  if (pending.queue) {
    const row = snapshot.queue?.find(r => r.requestId === requestId);
    if (row) {
      delete d.pending; d.text = ''; d.files = []; d.waiting = false;
      setDraft(''); renderAttachments(); toast('已在队列中找到本次提交，请查看队列。');
    } else pending.status = 'unknown';
    saveDrafts();
    return;
  }
  d.checking = true;
  try {
    let result;
    try { result = await api('receipt?' + params({requestId})); }
    catch (err) {
      if (err.status !== 404) throw err;
      result = {requestId,status:'missing'};
    }
    if (ticket !== req || d.pending !== pending || result.requestId !== requestId) return;
    if (result.status === 'accepted' && result.id && (!from || from === result.id)) {
      delete d.pending;
      drafts.delete(from);
      saveDrafts();
      toast('电脑已接收，已恢复原对话。');
      switchTo(result.id);
    } else if (result.status === 'missing' && pending.conflict) {
      delete d.pending;
      saveDrafts();
      toast('电脑对话已更新，草稿已保留，请核对后再发送。');
    } else {
      pending.status = result.status === 'pending' ? 'pending' :
        result.status === 'missing' && Date.now() - pending.time < 86400000 ? 'missing' : 'unknown';
      saveDrafts();
    }
  } finally { d.checking = false; }
}
async function refresh() {
  clearTimeout(timer);
  if (mode !== 'chat') return;
  const req = ++ticket;
  try {
    const s = await api('state');
    if (ticket !== req) return;
    if ((!first && !!s.readOnly !== !!snapshot.readOnly) || (scope && s.ready !== false && s.draftScope !== scope)) {
      discardDrafts();
      authorizeView('login','配对或账户发生变化，请重新连接。');
      checkSession();
      return;
    }
    const revoked = new Set(snapshot.roots?.filter(old =>
      !s.roots.some(r => r.id === old.id && r.path === old.path && (!old.desktop || r.desktop))).map(r => r.id));
    if (revoked.size) {
      closeFind();
      voice?.reset(); waitingAnswer = null;
      clearTimeout(toastTimer); visible('toast',false);
      closeDialogs(); fileTicket++; listTicket++; olderTicket++; lastNav = filterKey = queueKey = '';
      desktopThreads = []; desktopCursor = null; editingId = null;
      browseRoot = browseDir = ''; $('nickname').value = $('query').value = '';
      for (const id of ['threads','entries','fileInfo','path','root','threadInfo','filterRoot','queueRows','enqueueDraft',
        'approvalFiles','diffBody','reviewPath','toast']) $(id).replaceChildren();
      clearRecipes(revoked);
      for (const id of revoked) {projectModels.delete(id); savedProjects.delete(id);}
      for (const [id] of seenResults) if (revoked.has(byThread(id)?.rootId)) seenResults.delete(id);
      clearStation();resetReviewBatch();clearInbox();clearProjects();
      clearModelTarget();
      for (const [id,d] of drafts) if (revoked.has(d.rootId)) { cancelTransfers(d); drafts.delete(id); }
      for (const [id,m] of aliases) if (revoked.has(m.rootId)) aliases.delete(id);
      if (!s.roots.length) resetNotices();
      if (selected && revoked.has(threadState()?.rootId) || !selected && !drafts.has(null)) {
        selected = current = null;
        clearThread(); setDraft(drafts.get(null)?.text || '');
      }
      saveDrafts();
    }
    if (!first && !revoked.size) {
      trackResults(snapshot,s);
      observeCompletion(snapshot,s);
    }
    snapshot = s;
    if (Number.isFinite(s.serverTime)) serverDelta = s.serverTime - Date.now();
    if (s.ready === false) {
      rememberReading(); readingPaused = true; online = false;
      return;
    }
    if (!first && bookmarks.size) pruneBookmarks();
    if (!first && turnWatches.size) pruneWatches();
    for (const [id,mark] of aliases) {
      if (byThread(id)?.rootId !== mark.rootId || !rootById(mark.rootId)) {
        aliases.delete(id); lastNav = ''; saveDrafts();
        if (editingId === id) { editingId = null; $('nickname').value = ''; $('threadMeta').close(); }
      }
    }
    if (first) {
      const last = restoreDrafts(s);
      const requested = new URLSearchParams(location.search).get('thread');
      const target = requested || last;
      selected = s.threads.find(t => t.id === target)?.id || null;
      if (requested && !selected) toast('找不到指定的对话，请从电脑对话中重新选择。');
      else if (!target) selected = s.activeIds?.[0] || s.activeId || null;
      first = false;
      setDraft(selected ? '' : drafts.get(null)?.text || '');
      clearThread();
      if (!selected && drafts.get(null)?.skipped) toast('上次上传尚未完成，请检查附件并重新选择。');
      else if (!selected && drafts.get(null)?.text && !drafts.get(null)?.pending) toast('已恢复当前标签页的草稿。');
      saveDrafts();
    }
    for (const [id,d] of drafts) {
      if ((d.rootId && !rootById(d.rootId)) || (id && !s.threads.some(t => t.id === id) && id !== selected)) {
        cancelTransfers(d); drafts.delete(id);
        if (selected === id) { switchTo(null); return; }
        saveDrafts();
      }
    }
    if (!selected && drafts.has(null) && !drafts.get(null).rootId) {
      const empty=draft();
      empty.rootId=(s.roots?.find(r => r.primary) || s.roots?.[0])?.id || '';
      if (!empty.text && !empty.pending && !empty.files.length && !resumeProjectDraft(empty.rootId))
        Object.assign(empty,projectDefault(empty.rootId));
    }
    renderNav();
    if (document.hidden && readingPaused) return;
    const returning=readingPaused || !online;
    await reconcile(req);
    if (ticket !== req) return;
    if (selected) {
      const t = await api('thread?id=' + encodeURIComponent(selected));
      if (ticket !== req) return;
      if (t.id !== selected || !rootById(t.rootId)) throw new Error('对话已变化，正在重新核对。');
      const opened = !current;
      const d = drafts.get(selected);
      if (d && d.rootId && t.rootId && (d.rootId !== t.rootId || d.dir !== (t.dir || ''))) {
        voice?.reset();
        cancelTransfers(d); drafts.delete(selected); setDraft(''); renderAttachments(); saveDrafts();
        toast('工作目录已变更，原草稿已清空。');
      }
      if (d?.relayQueued && t.id===selected && t.control?.desktopDelivery) delete d.relayQueued;
      renderThread(t);
      online = true;
      updateWatch(t);
      if (readingPaused) {
        if (opened) {
          const saved = drafts.get(selected);
          setDraft(saved?.text || '');
          renderAttachments();
        }
        resumeReading(t);
        const saved = opened && drafts.get(selected);
        if (saved?.skipped) toast('上次上传尚未完成，请检查附件并重新选择。');
        else if (saved?.text && !saved.pending && !readingNotice) toast('已恢复当前标签页的草稿。');
      }
    } else {
      online = true; readingPaused = false;
    }
    checkOtherWatches(returning);
    lastSync = Date.now();
    retries = 0;
    return true;
  } catch(err) {
    if (ticket !== req) return;
    if (selected && [403,404].includes(err.status)) {
      readingPaused = true;
      turnWatches.delete(selected);
      bookmarks.delete(selected); persistBookmarks();
      cancelTransfers(drafts.get(selected)); drafts.delete(selected); switchTo(null); toast(err.message); return;
    }
    if (selected && !current) write('loading',err.message + '，正在重试…');
    fail(err);
  } finally {
    if (ticket === req && mode === 'chat') {
      controls();
      const delay = retries ? Math.min(retries * 2600,12000) :
        (running() || (isReadOnly(current) && !snapshot.readOnly) || current?.desktopBusy || active().length || drafts.get(selected)?.pending || relayWaiting(current,drafts.get(selected)) || !snapshot.ready ||
          snapshot.queue?.some(row => ['waiting','running'].includes(row.status))) ? 1800 : 7000;
      timer = setTimeout(refresh,document.hidden ? 25000 : delay);
    }
  }
}
async function postTask(path,body,offerRelay=false) {
  const from = selected, d = draft();
  if (snapshot.readOnly || d.posting || mode !== 'chat') return;
  const stamp = screen, view=conversationView, grant=scope;
  let busyRevision;
  const resuming=path==='send' && from && from===body.id && current?.source==='desktop' &&
    current.control?.mode==='ready' && !running();
  if (path==='send' || path==='queue') delete d.resumeIssue;
  if ((path === 'send' || path === 'queue') && !d.pending) {
    if (globalThis.crypto?.randomUUID) body.requestId = crypto.randomUUID();
    else if (scope) return toast('浏览器无法生成安全请求编号，请使用新版浏览器。');
    if (body.requestId) {
      d.pending = {body,status:'pending',time:Date.now(),queue:path === 'queue'};
      saveDrafts();
    }
  }
  d.posting = true; controls();
  try {
    const s = await api(path,body);
    if (stamp !== screen || drafts.get(from) !== d) return;
    if (path === 'desktop-answer') {
      if (s.ok!==true) throw Error('缺少答题回执。');
      deskAnswerReceipts.set(body.questionId,'已提交回答');
      if(selected===from && view===conversationView)toast('已向电脑原会话提交回答。');
    }
    if (path === 'answer') toast(body.cancel ? '已跳过本次提问。' : '已向 Codex 提交回答。');
    if (path === 'desktop-approve') toast(body.allow?'已向电脑提交本次允许。':'已向电脑提交本次拒绝。');
    if (path === 'approve') toast(body.allow ? '已允许本次操作。' : '已拒绝本次操作。');
    if (path === 'stop') toast('已请求停止，已完成的修改将保留。');
    if (path === 'queue') {
      if (!s.id) throw Error('尚未收到队列编号，请先核对队列。');
      delete d.pending; d.files = []; d.text = ''; d.waiting = false;
      if (selected === from) { setDraft(''); renderAttachments(); }
      saveDrafts(); toast('已加入队列，满足条件时自动发送。');
    }
    if (path === 'send') {
      if (!s.id || (from && from !== s.id) || (body.requestId && s.requestId !== body.requestId)) {
        throw new Error('回执不完整，请先确认任务状态。');
      }
      delete d.pending;
      d.files = []; d.text = ''; d.waiting = false;
      if (from !== s.id) { drafts.delete(from); drafts.set(s.id,d); }
      saveDrafts();
      if (selected !== from) return;
      closeFind();
      selected = s.id;
      waitingAnswer = autoRead && !document.hidden ? {id:s.id,text:body.text} : null;
      saveDrafts();
      setDraft(''); renderAttachments();
      visible('welcome',false); visible('timeline',true); visible('loading',false);
      current = {...current,id:selected,status:'running',title:current?.title || body.text};
      contentKey = '';
      $('messages').append(piece({role:'user',text:body.text}));
      visible('working',true);
      end();
    }
  } catch(err) {
    if (stamp !== screen) return;
    if(path==='desktop-answer'){
      if(err.status===401)return notifyError(err);
      const rejected=err.status>=400 && err.status<500 && err.status!==408;
      if(rejected && ![403,404,409,410].includes(err.status))deskAnswerReceipts.delete(body.questionId);
      else deskAnswerReceipts.set(body.questionId,rejected?'问题或授权已变化':'尚未确认回答是否送达');
      if(selected===from && view===conversationView)toast(rejected ? err.message : '未能确认回答是否送达，请先核对电脑原会话，勿重复提交。');
      return;
    }
    if (path === 'queue' && d.pending) {
      if (err.status >= 400 && err.status < 500 && err.status !== 408) delete d.pending;
      else d.pending.status = 'unknown';
      saveDrafts();
    }
    if (path === 'send' && d.pending) {
      // Only a rejected pre-start request can offer an alternate send. A
      // timeline error, an active turn or a missing receipt is not proof.
      if (resuming && err.status===423 && drafts.get(from)===d && d.pending.body===body && body.text===d.text.trim()) {
        if (err.busyRevision && offerRelay && snapshot.desktopRelay===true && sameFiles(body.attachments||[],d) &&
            (!d.files.length || imageDraft(d))) {
          busyRevision=err.busyRevision;
          d.resumeIssue='occupied';
        } else if (/安全策略|工作区保护启动失败/.test(err.message)) d.resumeIssue='policy';
        else if (/占用/.test(err.message)) d.resumeIssue='occupied';
      }
      if (err.status === 409) d.pending.conflict = true;
      else if (err.status >= 400 && err.status < 500 && err.status !== 408) delete d.pending;
      else d.pending.status = 'pending';
      saveDrafts();
    }
    if (resuming && d.resumeIssue) {
      if (!busyRevision && selected===from) toast(d.resumeIssue==='policy'?'工作区安全策略阻止了本次启动，草稿已保留。':'电脑仍占用原会话，草稿已保留。');
    } else if (path === 'send' && err.status === 409) {
      if (from && from === selected && current?.revision === body.revision) current.revision = null;
      toast(err.message + ' 草稿已保留，正在更新对话，请核对后再发送。');
    } else notifyError(err);
  } finally {
    if (stamp === screen) {
      if (busyRevision && selected===from && view===conversationView) {
        // Keep the draft locked until we have read the post-rejection revision.
        // Never offer to replay a draft after switching threads or permissions.
        let refreshed;
        try { refreshed=await refresh(); }
        finally { d.posting=false; controls(); }
        if (refreshed && stamp===screen && view===conversationView && grant===scope &&
            selected===from && drafts.get(from)===d && d.text.trim()===body.text && sameFiles(body.attachments||[],d) &&
            current?.control?.writerBusy===true && current.revision===busyRevision &&
            !document.hidden && !document.querySelectorAll('dialog[open]').length)
          await sendToDesktop(true);
      } else { d.posting=false; controls(); refresh(); }
    }
  }
}
$('compose').onsubmit = event => {
  event.preventDefault();
  if ($('send').disabled) return;
  submitDraft('send');
};
// A shortcut is a local navigation gesture, never an RPC method or shell string.
const shortcuts = [
  ['edit','放大编辑指令',()=>editPrompt(),editableDraft],
  ['model','模型与推理强度',()=>$('settings').onclick(),()=>!$('settings').disabled],
  ['files','电脑文件',openBrowser,()=>!$('project').disabled],
  ['projects','项目工作台',openProjects,()=>!!snapshot.roots?.length],
  ['inbox','待办收件箱',openInbox],
  ['tabs','会话标签',showChatTabs],
  ['tasks','任务总览',openBoard,()=>!!snapshot.roots?.length],
  ['timeline','任务时间线',openTrace,()=>!!current&&!snapshot.readOnly],
  ['compare','对话对比',openCompare,()=>snapshot.threads?.length>=2],
  ['parallel','并行试方案',openParallel,()=>!snapshot.readOnly&&snapshot.roots?.length>1],
  ['find','查找对话',openFind,()=>!!current],
  ['search','项目搜索',openProjectSearch,()=>!$('project').disabled],
  ['handoff','交接导出',openHandoff,canExport],
  ['prompts','常用指令',openRecipes,editableDraft],
  ['desktop','电脑对话',()=>openDrawer(true),()=>online && snapshot.roots?.some(r=>r.desktop!==false)],
  ['recent','最近对话',()=>openDrawer(false)],
  ['talk','语音专注',openTalk,()=>!$('hubTalk').disabled],
  ['voice','语音设置',()=>$('voiceSettings').onclick()],
  ['check','检查这台手机',checkPhone],
  ['go','指挥台',openStation],
  ['theme','显示设置',()=>$('displaySettings').onclick()],
  ['hub','工作台',()=>$('openHub').onclick()]
];
let slashIndex = 0, slashSignature = '', slashMatches = [];
function slashQuery() {
  const input = $('prompt').value;
  if (!/^\/[a-zA-Z\u3400-\u9fff]{0,24}$/.test(input)) return null;
  const query = input.slice(1).toLowerCase();
  return shortcuts.some(([name,label])=>name.startsWith(query)||label.includes(query)) ? query : null;
}
function closeSlash() {
  visible('slashBox',false);
  $('slashList').replaceChildren();
  slashMatches = []; slashSignature = ''; slashIndex = 0;
  $('prompt').setAttribute('aria-expanded','false');
  $('prompt').setAttribute('aria-activedescendant','');
}
function renderSlash() {
  const query = slashQuery();
  if (query === null || !editableDraft()) {
    if (slashSignature) closeSlash();
    return;
  }
  $('send').disabled = true;
  const matches = shortcuts.filter(([name,label,,enabled])=>
    (name.startsWith(query)||label.includes(query)) && (!enabled || enabled()));
  const signature = JSON.stringify([screen,selected,query,matches.map(a=>a[0])]);
  if (signature === slashSignature) return;
  slashSignature = signature; slashMatches = matches; slashIndex = 0;
  visible('slashBox',true);
  $('prompt').setAttribute('aria-controls','slashList');
  $('prompt').setAttribute('aria-expanded','true');
  write('slashCount',matches.length ? String(matches.length) : '当前不可用');
  $('slashList').replaceChildren(...matches.map(([name,label],index)=>{
    const row = make('button'); row.id = 'shortcut-'+name;
    row.setAttribute('role','option');
    row.append(make('span','','/'+name),make('strong','',label));
    row.onclick = () => { if (slashSignature === signature) chooseSlash(index); };
    return row;
  }));
  markSlash(0);
}
function markSlash(index) {
  const count = slashMatches.length;
  if (!count) return;
  slashIndex = (index+count)%count;
  const rows = $('slashList').children;
  for (let n=0;n<count;n++) rows[n].setAttribute('aria-selected',String(n===slashIndex));
  $('prompt').setAttribute('aria-activedescendant',rows[slashIndex].id);
  rows[slashIndex].scrollIntoView?.({block:'nearest'});
}
function chooseSlash(index) {
  const command = slashMatches[index];
  if (!editableDraft() || slashQuery() === null || !command || (command[3] && !command[3]())) return;
  cancelSlash();
  $('prompt').blur();
  command[2]();
}
function cancelSlash() {
  if (editableDraft() && slashQuery()!==null) { setDraft(''); $('prompt').oninput(); }
  closeSlash();
}
$('slashClose').onclick = cancelSlash;
$('slashOpen').onclick = () => {
  if (!editableDraft()) return;
  $('picker').close();
  if ($('prompt').value) return $('openHub').onclick();
  setDraft('/'); $('prompt').oninput(); $('prompt').focus?.();
};
$('retryOrdinary').onclick=()=>{
  if (!$('retryOrdinary').disabled && !$('retryOrdinary').hidden) submitDraft('send',true);
};
function submitDraft(path,ordinaryOnly=false) {
  if (slashQuery() !== null) return;
  const text = $('prompt').value.trim(), d = draft();
  if (d.forkRequest) return toast('请先在工作台核对分支结果。');
  if (!text) return;
  if (phone) $('prompt').blur();
  if (path==='send' && !ordinaryOnly && current?.control?.writerBusy && relayAvailable(d) && (!d.files.length || imageDraft(d)))
    return sendToDesktop(true);
  const body = {id:selected,text,attachments:d.files.map(f => f.path)};
  if (!selected) Object.assign(body,{rootId:d.rootId,dir:d.dir});
  else {
    if (!current?.revision) { toast('正在更新对话，请稍后再发送。'); refresh(); return; }
    body.revision = current.revision;
  }
  if (!running() && d.model && snapshot.models?.length && (!modelById(d.model) ||
      (d.effort && !modelById(d.model).efforts?.includes(d.effort)))) return toast('当前模型或强度不可用，请重新选择。');
  if (!running()) Object.assign(body,{model:d.model,effort:d.effort});
  postTask(path,body,!ordinaryOnly);
}
$('prompt').oninput = () => {
  draft().text = $('prompt').value;
  if (!$('prompt').value.trim()) delete draft().resumeIssue;
  $('grow').dataset.text = $('prompt').value;
  saveDrafts();
  controls();
};
$('prompt').onkeydown = e => {
  if (slashSignature && !e.isComposing && e.keyCode !== 229 && !e.shiftKey) {
    if (e.key === 'Escape') { e.preventDefault(); return cancelSlash(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); return markSlash(slashIndex+(e.key==='ArrowUp' ? -1 : 1)); }
    if (e.key === 'Enter') { e.preventDefault(); return chooseSlash(slashIndex); }
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && (!phone || e.ctrlKey || e.metaKey)) {
    e.preventDefault(); $('compose').requestSubmit();
  }
};
$('stop').onclick = () => {
  if (!$('stop').disabled && current?.control?.canStop && confirm('停止当前任务？已完成的操作会保留。')) {
    waitingAnswer = null; postTask('stop',{id:selected});
  }
};
for (const id of ['deny','allow']) {
  // A queued approval may change while a finger is resting on a button.
  $(id).onpointerdown = $(id).onkeydown = () => { chosenApproval = current?.approval?.id; };
  $(id).onclick = () => {
    const intended = chosenApproval;
    chosenApproval = null;
    if (intended && intended !== current?.approval?.id) return toast('确认请求已变化，请重新核对。');
    if (!$(id).disabled && allowedResponses()[id]) {
      const a=current.approval;
      if(a.desktop){
        const from=selected,grant=scope;
        if(id==='allow'&&!confirm('已核对完整操作和工作目录？这次操作将使用电脑端权限，仅允许这一次。'))return;
        if(selected!==from||grant!==scope||current?.approval?.id!==a.id||!allowedResponses()[id])return toast('审批已变化，请重新核对。');
        return postTask('desktop-approve',{id:from,approvalId:a.id,allow:id==='allow',draftScope:grant});
      }
      postTask('approve',{id:selected,approvalId:current.approval.id,allow:id === 'allow'});
    }
  };
}
$('new').onclick = $('start').onclick = () => switchTo(null);
for (const btn of document.querySelectorAll('[data-prompt]')) btn.onclick = () => {
  const d = draft();
  d.text = btn.dataset.prompt;
  saveDrafts();
  setDraft(d.text); controls(); $('prompt').focus();
};

function projectDefault(id) {
  const pref = projectModels.get(id);
  const m = modelById(pref?.model);
  return {model:m?.id || '',effort:m?.efforts?.includes(pref?.effort) ? pref.effort : ''};
}
function defaultLabel(id) {
  const pref = projectModels.get(id);
  if (!pref) return '自动';
  const model = modelById(pref.model);
  if (!model) return '原模型不可用，改用自动';
  return (model.name || model.id) + (pref.effort ? ' · '+(model.efforts?.includes(pref.effort) ? effortLabel(pref.effort) : '推理强度自动') : '');
}
let modelTarget = null;
function clearModelTarget() {
  modelTarget = null;
  write('defaultLabel','');
  $('saveDefault').setAttribute('aria-checked','false');
}
$('saveDefault').onclick=()=>{
  const button=$('saveDefault');
  button.setAttribute('aria-checked',String(button.getAttribute('aria-checked') !== 'true'));
};
$('models').addEventListener('close',()=>{if (!$('models').open) clearModelTarget();});
function setEfforts(value) {
  const model = modelById($('model').value);
  const options = model?.efforts || [];
  const fallback = model?.defaultEffort ? '自动 · ' + effortLabel(model.defaultEffort) : '自动';
  $('effort').replaceChildren(new Option(fallback,''),...options.map(v => new Option(effortLabel(v),v)));
  $('effort').value = options.includes(value) ? value : '';
  $('effort').disabled = !options.length;
  write('modelHint',!snapshot.models?.length ? '电脑尚未返回可用模型。可使用自动设置继续。'
    : model ? '从下一次发送开始生效。较高的推理强度通常需要更多时间。'
    : '自动使用电脑端的设置。选择具体模型后可查看支持的推理强度。');
}
$('settings').onclick = () => {
  if (snapshot.readOnly || $('settings').disabled) return;
  const d = draft();
  clearModelTarget();
  modelTarget = {d,id:selected,root:d.rootId,stamp:screen};
  write('defaultLabel',(rootById(d.rootId)?.name || '当前项目')+' · 新对话默认值 · '+defaultLabel(d.rootId));
  $('model').replaceChildren(new Option('自动',''),...(snapshot.models || []).map(m => new Option(m.name || m.id,m.id)));
  $('model').value = modelById(d.model) ? d.model : '';
  setEfforts(d.effort);
  show('models');
};
$('model').onchange = () => setEfforts('');
$('preferences').onsubmit = e => {
  e.preventDefault();
  if ($('settings').disabled) return toast('请在当前任务结束后再切换模型。');
  const d = draft();
  if (!modelTarget || !$('models').open || snapshot.readOnly || modelTarget.d!==d || modelTarget.root!==d.rootId ||
      selected!==modelTarget.id || modelTarget.stamp!==screen || !rootById(d.rootId)) return;
  const model=$('model').value,effort=$('effort').value;
  if ((model && !modelById(model)) || (effort && !modelById(model)?.efforts?.includes(effort)))
    return write('modelHint','可用模型已更新，请重新打开设置。');
  d.model=model;d.effort=effort;
  if ($('saveDefault').getAttribute('aria-checked')==='true') {
    if (model) projectModels.set(d.rootId,{rootId:d.rootId,model,effort});
    else projectModels.delete(d.rootId);
    const fresh=drafts.get(null);
    if (selected && fresh?.rootId===d.rootId && !fresh.text && !fresh.files.length && !fresh.pending && !fresh.posting)
      Object.assign(fresh,projectDefault(d.rootId));
  }
  saveDrafts();
  $('models').close(); controls();
};

function renderAttachments() {
  const d = drafts.get(selected), files = d?.files || [];
  const chips = files.map(file => {
    const chip = make('div','chip');
    const title = make('span','',file.name);
    title.title = file.path || file.name;
    chip.append(icon('document'),title);
    if (file.uploading) {
      const state = make('small','',file.percent == null ? '等待上传' : file.percent + '%');
      file.indicator = state; chip.append(state);
    } else {
      if (file.error) {
        chip.classList.add('uploadIssue');
        chip.title = file.error;
        const retry = make('button','sxLink','重试');
        retry.type = 'button';
        retry.onclick = () => retryUpload(d,file);
        chip.append(make('small','','上传失败'),retry);
      }
      const remove = make('button','iconBtn');
      remove.type = 'button';
      remove.setAttribute('aria-label','移除 ' + file.name);
      remove.append(icon('cross'));
      remove.onclick = () => {
        if (d.posting || d.pending) return;
        d.files = d.files.filter(f => f !== file);
        if (file.path && d.text.includes('@') && d.text.includes(file.name)) toast('已移除附件。草稿中的文件名请按需手动删除。');
        saveDrafts();
        renderAttachments(); controls();
      };
      chip.append(remove);
    }
    return chip;
  });
  $('attachments').replaceChildren(...chips);
  visible('attachments',!!files.length);
}
function cancelTransfers(d) {
  for (const file of d?.files || []) file.controller?.abort();
}

// Keep unconfirmed screenshots in memory, bound to the draft that opened
// the chooser. Only the flattened canvas is eligible for transfer.
let marking=null;
function markAllowed(){
  const d=drafts.get(selected);
  return !!globalThis.SxTransfer?.screenshot && d && !isReadOnly(threadState()) && editableDraft() &&
    d.files.length<8 && !d.files.some(f=>f.uploading||f.error);
}
function currentMark(m){
  return !!m && m===marking && m.screen===screen && m.scope===scope && m.thread===selected &&
    m.d===drafts.get(selected) && m.root===m.d.rootId && m.dir===m.d.dir &&
    rootById(m.root)?.path===m.path && markAllowed() && (m.choosing?$('picker').open:$('markSheet').open);
}
function clearMarks(){
  const m=marking;
  marking=null;
  if(!m)return;
  m.abort.abort();
  m.stop?.();
  if(m.base)m.base.width=m.base.height=1;
  const canvas=$('markCanvas');
  canvas.width=canvas.height=1;
  $('markChoice').replaceChildren();
  $('markMemo').value=$('markInput').value='';
  write('markGuide','');write('markWhere','');
  visible('markStage',false);
  if($('markSheet').open)$('markSheet').close();
}
function syncMarks(){
  const m=marking;
  $('markImage').disabled=!online || snapshot.ready===false || !markAllowed();
  if(!m)return;
  if(!currentMark(m))return clearMarks();
  if(m.choosing)return;
  const locked=m.busy || !m.marks.length || m.dragging;
  for(const id of ['markChoice','markUndo','markClear','markMemo'])$(id).disabled=!!locked;
  $('markApply').disabled=!!locked || !online || snapshot.ready===false;
  write('markGuide',!m.base?'正在读取图片…':m.busy?'正在生成标注副本…':
    !online||snapshot.ready===false?'连接恢复后可上传。':m.marks.length>=8?'已标注 8 处，可撤销后重新标注。':'轻点添加编号，拖动画框。最多标注 8 处。');
}
function displayMarks(m){
  SxTransfer.paintMarks($('markCanvas'),m.base,m.marks);
  $('markChoice').replaceChildren(...m.marks.map((item,i)=>new Option('标注 '+(i+1)+(item.width?' · 方框':' · 点'),String(i))));
  if(!m.marks.length)$('markChoice').append(new Option('尚未标注',''));
  $('markChoice').value=m.marks.length?String(m.marks.length-1):'';
  $('markMemo').value=m.marks.at(-1)?.memo || '';
  syncMarks();
}
$('markImage').onclick=()=>{
  if(!$('picker').open || $('markImage').disabled || !markAllowed())return;
  clearMarks();
  const d=draft(),root=rootById(d.rootId);
  marking={scope,screen,thread:selected,d,root:d.rootId,path:root.path,dir:d.dir,
    marks:[],choosing:true,abort:new AbortController()};
  $('markInput').value='';
  $('markInput').click();
};
$('markInput').oncancel=()=>{if(marking?.choosing)clearMarks();};
$('picker').addEventListener('close',()=>{if(!$('picker').open&&marking?.choosing)clearMarks();});
$('markInput').onchange=async()=>{
  const file=$('markInput').files[0],m=marking;
  $('markInput').value='';
  if(!m?.choosing)return;
  if(!file || !currentMark(m))return clearMarks();
  m.choosing=false;
  $('picker').close();show('markSheet');
  const where=[m.path || rootById(m.root).name,m.dir,'手机上传'].filter(Boolean).join(' / ');
  write('markWhere','标注副本将保存到 '+where+'。请先核对隐私，移除附件不会删除电脑文件。');
  syncMarks();
  try{
    const base=await SxTransfer.screenshot(file,m.abort.signal);
    if(!currentMark(m)){if(base)base.width=base.height=1;return;}
    const canvas=$('markCanvas');
    m.base=base;
    canvas.width=base.width;canvas.height=base.height;
    visible('markStage',true);displayMarks(m);
    m.stop=SxTransfer.drawMarks(canvas,m,()=>currentMark(m),()=>displayMarks(m),syncMarks);
  }catch(err){
    if(!currentMark(m))return;
    clearMarks();
    toast(/^请|^截图/.test(err.message)?err.message:'无法读取图片，请换一张较小的截图。');
  }
};
$('markChoice').onchange=()=>{
  if(currentMark(marking))$('markMemo').value=marking.marks[$('markChoice').value]?.memo || '';
};
$('markMemo').oninput=()=>{
  const m=marking;
  if(!currentMark(m)||m.busy)return;
  const item=m.marks[$('markChoice').value];
  if(item)item.memo=$('markMemo').value.slice(0,300);
};
function removeMarks(all){
  const m=marking;
  if(!currentMark(m)||m.busy||m.dragging||!m.marks.length)return;
  if(all)m.marks.length=0;
  else m.marks.pop();
  displayMarks(m);
}
$('markUndo').onclick=()=>removeMarks(false);
$('markClear').onclick=()=>removeMarks(true);
$('cancelMarks').onclick=clearMarks;
$('markSheet').addEventListener('close',()=>{if(!$('markSheet').open&&!marking?.choosing)clearMarks();});
window.addEventListener('pagehide',clearMarks);
$('markApply').onclick=async()=>{
  const m=marking;
  if(!currentMark(m)||m.choosing||m.busy||m.dragging||!m.marks.length||$('markApply').disabled)return;
  const fileName='标注-'+Date.now()+'.png';
  const notes=m.marks.map((p,i)=>(i+1)+'. '+(p.memo.trim()||'请查看此处')).join('\n');
  const old=m.d.text;
  const next=old+(old&&!old.endsWith('\n')?'\n':'')+'截图标注（'+fileName+'）\n'+notes;
  if(next.length>16000)return toast('合并后超过 16000 字符，请先缩短说明。');
  m.busy=true;syncMarks();
  let blob;
  try{blob=await new Promise(resolve=>$('markCanvas').toBlob(resolve,'image/png'));}catch{}
  if(!currentMark(m))return;
  m.busy=false;syncMarks();
  if(!blob?.size||blob.type!=='image/png')return toast('生成副本失败，请换一张较小的图片。');
  if($('markApply').disabled||m.d.text!==old||$('prompt').value!==old)return toast('连接或草稿已变更，请核对后重试。');
  const item={name:fileName,file:new File([blob],fileName,{type:'image/png'})};
  clearMarks();
  m.d.files.push(item);
  m.d.text=next;setDraft(next);
  await transferBatch(m.d,[item]);
  if(!item.path&&!m.d.files.includes(item)&&drafts.get(m.thread)===m.d&&m.d.text===next){
    // The server rejected the attachment and it cannot be retried.
    m.d.text=old;
    if(m.thread===selected)setDraft(old);
    saveDrafts();controls();
  }
};

async function retryUpload(d,item) {
  if (drafts.get(selected) !== d || !item.error || !item.file || d.posting || d.pending || uploading(d)) return;
  if (!online || !rootById(d.rootId) || isReadOnly(current)) return toast('请等连接恢复、任务可操作后再重试。');
  if (!confirm(item.name + ' 未确认上传成功。请先核对电脑上的「手机上传」目录，重试可能会生成副本。继续吗？')) return;
  await transferBatch(d,[item]);
}
async function transferBatch(d,items) {
  const stamp = screen, from = selected;
  const valid = () => !snapshot.readOnly && stamp === screen && drafts.get(from) === d && rootById(d.rootId) && mode === 'chat';
  const update = () => {
    if (!valid()) return;
    saveDrafts();
    if (from === selected) { renderAttachments(); controls(); }
  };
  for (const item of items) Object.assign(item,{uploading:true,error:'',percent:null});
  update();
  let failed = 0;
  for (const item of items) {
    if (!valid()) return;
    try {
      if (item.convert) {
        item.file = await SxTransfer.convert(item.file);
        if (!valid()) return;
        item.convert = false; item.name = item.file.name;
      }
      if (item.file.size > 50 * 1024 * 1024) throw Error('单个文件不能超过 50 MB。');
      item.controller = new AbortController();
      const path = 'upload?' + params({rootId:d.rootId,dir:d.dir,name:item.name});
      const progress = value => {
        if (!valid() || !item.uploading) return;
        item.percent = value;
        if (item.indicator) item.indicator.textContent = value + '%';
      };
      progress(0);
      const result = await SxTransfer.upload(path,item.file,progress,item.controller.signal);
      if (!valid()) return;
      Object.assign(item,{name:result.name || item.name,path:result.path});
      delete item.file;
    } catch (err) {
      if (!valid()) return;
      if (err.status === 401) return notifyError(err);
      if (err.status === 403) {
        d.files = d.files.filter(f => !f.uploading);
        update(); toast('上传授权发生变化，剩余传输已停止。'); refresh(); return;
      }
      item.error = err.message || '传输中断。';
      failed++;
    } finally {
      delete item.controller; delete item.indicator; item.uploading = false;
    }
    update();
  }
  if (failed && selected === from) toast(failed + ' 个文件上传失败，点「重试」或移除后再发送。');
}
async function uploadFiles(files) {
  if (!files.length || mode !== 'chat' || $('add').disabled) return;
  if (!globalThis.SxTransfer) return toast('文件功能加载失败，请刷新后重试。');
  const d = draft(), from = selected, stamp = screen;
  if (d.files.length + files.length > 8) return toast('本次最多还能添加 ' + (8-d.files.length) + ' 个文件。');
  const large = files.find(f => f.size > 50 * 1024 * 1024);
  if (large) return toast(large.name + ' 超过 50 MB，请重新选择。');
  const where = [rootById(d.rootId)?.path || rootById(d.rootId)?.name,d.dir].filter(Boolean).join(' / ');
  const choice = await SxTransfer.confirmFiles(files,where);
  if (!choice || stamp !== screen || selected !== from || drafts.get(from) !== d || $('add').disabled || !rootById(d.rootId)) return;
  const items = files.map(file => ({name:file.name,file,convert:choice.convert}));
  d.files.push(...items);
  await transferBatch(d,items);
}
let forkNavigation = 0;
function forkBlock(d) {
  if (!d || !online || first || snapshot.ready === false) return '请等电脑重新连接。';
  if (relayWaiting(current,d)) return '请等电脑接收原会话消息后再创建分支。';
  if (d.forking) return '请等待电脑返回分支结果。';
  if (d.forkRequest) return '';
  if (!globalThis.crypto?.randomUUID) return '浏览器无法生成分支请求编号。';
  if (d.posting || d.pending || uploading(d)) return '请先完成传输或核对发送回执。';
  if (!current?.revision || current.control?.mode !== 'ready' || !current.control.canSend ||
      current.approval || running() || isReadOnly(current)) return '请等当前轮次结束并刷新。';
  if (snapshot.queue?.some(row=>row.threadId===selected && ['running','waiting','paused'].includes(row.status)))
    return '请先完成或移除原对话的排队任务。';
  return '';
}
async function forkConversation(copyDraft=false) {
  copyDraft=copyDraft===true;
  const from = selected, d = drafts.get(from), stamp = screen;
  const navigation = forkNavigation;
  const valid = () => mode === 'chat' && screen === stamp && navigation === forkNavigation && !!d && !snapshot.readOnly &&
    from === selected && drafts.get(from) === d && canExport() && current.rootId === d.rootId;
  if (!valid() || forkBlock(d)) return;
  const revision = current.revision, existing = d.forkRequest;
  if (copyDraft && (!current.control?.writerBusy || d.files.some(f=>!f.path||f.error||f.uploading) || d.pending || d.posting)) return;
  const handoff=copyDraft?projectCopy(d):null;
  if(copyDraft&&!confirm('带最近已完成的历史创建另一条对话，并复制当前草稿和附件引用？原对话保持不变，共用相同目录。请核对后手动发送。'))return;
  if (!copyDraft && !existing && !confirm('从最近已结束的一轮创建独立对话？\n\n原对话和草稿会保留。新分支沿用相同工作目录，两边修改的是同一批文件。此操作不会发送新任务。')) return;
  if (!valid() || forkBlock(d) || current.revision !== revision || existing !== d.forkRequest) return;
  const requestId = d.forkRequest = existing || crypto.randomUUID();
  d.forking = true; saveDrafts(); renderHub();
  const clearAfterCheck = () => {
    if (confirm('暂时无法确认是否创建成功。请先查看电脑和最近对话，避免创建重复分支。\n\n已经核对过，清除此处的待查记录吗？')) delete d.forkRequest;
  };
  try {
    const result = existing ? await api('fork-receipt?' + params({requestId})) :
      await api('fork',{id:from,revision,requestId});
    if (!valid() || requestId !== d.forkRequest) return;
    if (result.requestId === requestId && result.status === 'accepted' &&
        typeof result.id === 'string' && result.id && result.id !== from) {
      delete d.forkRequest;
      // Verify the returned thread and working directory before moving any text.
      let copied=false;
      if(handoff && !drafts.has(result.id)){
        const child=await api('thread?id='+encodeURIComponent(result.id));
        if(!valid()||current.revision!==revision)return;
        if(child.id===result.id&&child.forked&&child.rootId===d.rootId&&(child.dir||'')===d.dir&&
           !drafts.has(result.id)&&JSON.stringify(handoff)===JSON.stringify(projectCopy(d))){
          drafts.set(result.id,handoff);copied=true;
        }
      }
      switchTo(result.id);
      toast(copied?'已带历史打开分支。请核对草稿后发送。':'已打开分支，原草稿留在原对话中。');
    } else if (result.status === 'pending') toast('电脑正在创建分支，请稍后核对。');
    else clearAfterCheck();
  } catch (err) {
    if (!valid()) return;
    if (existing && err.status === 404) clearAfterCheck();
    else if (err.status === 501 || (err.status >= 400 && err.status < 500 && err.status !== 408)) {
      delete d.forkRequest;
      notifyError(err);
      if (err.status === 409 || err.status === 403) refresh();
    } else toast('分支结果待核对，请从工作台查询回执。');
  } finally {
    d.forking = false;
    if (screen === stamp && drafts.get(from) === d) { saveDrafts(); renderHub(); }
  }
}
$('hubFork').onclick = ()=>forkConversation();
$('continueBranch').onclick=()=>forkConversation(true);

// Only fixed labels and validated version numbers can enter the preview.
// A check may inspect the current folder listing, never a file or a trial turn.
const healthLabels={Link:'连接',Auth:'配对',Relay:'原会话',Files:'文件',Voice:'语音'};
let healthTicket=0,healthSummary='';
function resetHealth(){
  healthTicket++;
  healthSummary='';
  visible('healthReport',false);
  $('healthReview').setAttribute('aria-expanded','false');
  $('healthReview').disabled=true;
  for (const name of ['Preview','Note','Status']) write('health'+name,'');
  for (const name of Object.keys(healthLabels)) {
    write('health'+name,'待检查');
    $('health'+name).dataset.grade='';
  }
}
function relayHealth(s,root,t){
  if (s.readOnly) return ['当前只读。需要发送时，请在电脑调整设备权限。'];
  if (!root?.desktop) return ['请在电脑为当前项目开启「桌面对话」。'];
  if (!s.desktopRelay) return ['仅可普通发送。在电脑「项目权限」中允许发送到电脑原会话。'];
  if (!t) return ['直发已授权。打开电脑原会话后再检查当前轮次。','info'];
  if (t.control?.desktopDelivery==='unknown') return ['上次发送结果待核对，请勿重复发送。'];
  if (t.control?.desktopDelivery==='queued') return ['已交桌面，请等待回执。','info'];
  if (t.control?.mode!=='ready' || !t.control.canSend) return ['请等待当前轮次或审批结束后重查。','info'];
  const support=t.queueSupport || s.queueSupport;
  if (support==='unsupported') return ['当前 Codex 不支持原会话队列，请在电脑更新 Codex。'];
  if (support!=='supported') return ['直发已授权，队列能力待确认。请稍后重查。','info'];
  return ['本轮已结束，支持直发。发送时再核对写入权与桌面设置。','ok'];
}
async function checkPhone(){
  if (mode!=='chat') return;
  clearHub();closeFind();resetHealth();show('phoneCheck');
  const token=healthTicket,stamp=screen,id=selected,session=scope;
  const active=()=>token===healthTicket && $('phoneCheck').open && mode==='chat' &&
    screen===stamp && selected===id && session===scope;
  const draftInfo=drafts.get(id),thread=threadState();
  const rootId=thread?.rootId || draftInfo?.rootId || (snapshot.roots?.find(r=>r.primary)||snapshot.roots?.[0])?.id;
  const dir=thread?.dir ?? draftInfo?.dir ?? '';
  const rows={},mark=(key,text,grade='attention')=>{
    if(!active())return;
    rows[key]=text;
    write('health'+key,text);
    $('health'+key).dataset.grade=grade;
  };
  write('healthStatus','正在核对电脑和当前项目…');
  const mic=!!voice?.supported,read=!!(window.speechSynthesis && window.SpeechSynthesisUtterance);
  mark('Voice',(mic?'支持浏览器听写。':'请使用键盘听写。')+(read?'可在语音设置试听。':'当前浏览器无朗读接口。'),mic&&read?'ok':'info');
  let version='',revoked=false;
  try {
    const s=await api('state');
    if (!active())return;
    if (typeof s.appVersion==='string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(s.appVersion)) version=' v'+s.appVersion;
    if (!s.ready){
      mark('Link','电脑已连接，请检查 Codex 是否登录。');
      mark('Auth','已连接，等待 Codex 就绪后核对权限。','info');
      return;
    }
    mark('Link','电脑在线，Codex 已就绪。','ok');
    if (!session || session!==s.draftScope || !!s.readOnly!==!!snapshot.readOnly){
      mark('Auth','授权已变化。请刷新页面并重新核对设备。');
      return;
    }
    mark('Auth',s.readOnly?'已配对，仅可查看。':s.computer?'当前为电脑本机视图。':'已配对，可操作授权项目。',s.readOnly?'info':'ok');
    const root=s.roots?.find(r=>r.id===rootId);
    if (!root || root.path!==rootById(rootId)?.path) {
      mark('Files','当前项目不可用。请在电脑核对授权范围。');
      return;
    }
    const inspect=async(key,path,decode)=>{
      try {
        const data=await api(path);
        if (active()) mark(key,...decode(data));
      } catch(err) {
        if (err.status===401)revoked=true;
        mark(key,key==='Files'?'无法列出当前目录，请核对目录和访问权限。':'原会话暂时无法读取，请刷新后检查项目权限。');
      }
    };
    const tasks=[inspect('Files','browse?'+params({rootId,dir,offset:0}),data=>Array.isArray(data.entries)?
      ['当前目录可列出。下载时会再次核对文件。','ok']:['目录响应不完整，请重查。'])];
    if (id && thread?.source==='desktop' && root.desktop && !s.readOnly && s.desktopRelay) {
      tasks.push(inspect('Relay','thread?id='+encodeURIComponent(id),t=>
        t.id===id && t.rootId===rootId && t.source==='desktop'?relayHealth(s,root,t):['会话信息已变化，请重新打开原会话。']));
    } else mark('Relay',...relayHealth(s,root,null));
    await Promise.all(tasks);
  } catch(err) {
    revoked=err.status===401 || err.status===403;
    mark('Link',revoked?'电脑可达，请核对授权。':'连接失败，请检查网络和电脑上的临时网址。');
    if (!revoked) mark('Auth','未能核对。请恢复连接后重试。','info');
  } finally {
    if (active()) {
      if (revoked) mark('Auth','配对已失效，请用电脑上的新码配对。');
      for(const key of ['Relay','Files'])if(revoked || !rows[key])mark(key,'待连接和授权恢复后重新检查。','info');
      healthSummary=['随行Codex'+version,...Object.entries(healthLabels).map(([key,name])=>name+' · '+rows[key])].join('\n');
      write('healthStatus','本次检查已结束。调整权限或网络后可重新检查。');
      $('healthReview').disabled=false;
    }
  }
}
$('hubHealth').onclick=$('healthAgain').onclick=checkPhone;
$('phoneCheck').addEventListener('close',()=>{if (!$('phoneCheck').open) resetHealth();});
$('healthReview').onclick=()=>{
  if (!healthSummary || !$('phoneCheck').open) return;
  write('healthPreview',healthSummary);
  visible('healthReport',true);
  $('healthReview').setAttribute('aria-expanded','true');
  $('healthPreview').scrollIntoView({block:'nearest'});
};
$('healthCopy').onclick=async()=>{
  if (!healthSummary || !$('phoneCheck').open || $('healthReport').hidden) return;
  const token=healthTicket;
  try {
    await navigator.clipboard.writeText(healthSummary);
    if(token===healthTicket)write('healthNote','摘要已复制。');
  } catch {
    if(token===healthTicket)write('healthNote','请长按上面的摘要，手动复制。');
  }
};

// The hub links to existing controls. It never sends, approves or resumes tasks.
let hubRevision = '';
function clearHub() {
  hubRevision = '';
  if ($('hub').open) $('hub').close();
  for (const key of ['hubProject','hubStatus','hubThread','hubProgress']) write(key,'');
  $('hubDrafts').replaceChildren();
  visible('hubDraftSection',false);
  visible('hubFork',false); visible('forkHint',false); write('forkHint','');
}
// Park only unsent text and confirmed file references. A receipt or upload
// stays with its original draft until the user has resolved it.
function projectCopy(d) {
  return {rootId:d.rootId,rootPath:rootById(d.rootId)?.path,dir:d.dir,text:d.text,model:typeof d.model==='string'?d.model:'',
    effort:typeof d.effort==='string'?d.effort:'',files:d.files.map(f=>({path:f.path,name:f.name}))};
}
const navKeys=new Map(),wideLayout=window.matchMedia?.('(min-width: 1000px)');
function clearStation(){
  navKeys.clear();
  if($('station').open)$('station').close();
  for(const key of ['station','rail']){
    $(key+'Query').value='';$(key+'Rows').replaceChildren();
  }
  write('railVersion','');
}
function openStation(){
  if(first||mode!=='chat')return;
  closeFind();clearHub();
  show('station');renderStation('station');
}
function syncStation(){
  if(first||mode!=='chat')return;
  if(wideLayout?.matches)renderStation('rail');
  if($('station').open)renderStation('station');
}
function renderStation(key){
  if(mode!=='chat'||first)return;
  const box=$(key+'Rows'),input=$(key+'Query'),q=input.value.trim().toLowerCase();
  const matches=(...fields)=>!q||fields.some(s=>String(s||'').toLowerCase().includes(q));
  const roots=snapshot.roots||[],threads=(snapshot.threads||[]).filter(t=>rootById(t.rootId));
  const rows=[],header=label=>rows.push({header:label}),actions=[];
  const inbox=inboxItems();
  const action=(label,glyph,run,enabled=true,count='')=>{
    if(matches(label)&&enabled)actions.push({label,glyph,run,meta:count});
  };
  action('待办收件箱','listVoice',openInbox,true,inbox.length?String(inbox.length):'');
  action('电脑对话','pc',()=>openDrawer(true),roots.some(r=>r.desktop!==false));
  action('新建对话','edit',()=>switchTo(null),!snapshot.readOnly&&!!roots.length);
  action('检查这台手机','check',checkPhone,true);
  action('语音专注','mic',openTalk,!$('hubTalk').disabled);
  action('项目搜索','search',openProjectSearch,!$('project').disabled);
  action('并行试方案','forkIcon',openParallel,!snapshot.readOnly&&roots.length>1);
  action('对话对比','copy',openCompare,threads.length>=2);
  action('任务总览','listVoice',openBoard,!!roots.length);
  if(q){
    action('模型与推理强度','tune',()=>$('settings').onclick(),!$('settings').disabled);
    action('任务时间线','listVoice',openTrace,!!current&&!snapshot.readOnly);
    action('显示设置','displayIcon',()=>$('hubDisplay').onclick());
    action('浏览电脑文件','folder',openBrowser,!$('project').disabled);
    action('会话标签','bars',showChatTabs);
    action('创建对话分支','forkIcon',()=>forkConversation(),!!current&&!snapshot.readOnly&&!forkBlock(drafts.get(selected)));
  }
  if(actions.length){header('快捷操作');rows.push(...actions);}
  const recent=threads.filter(t=>matches(titleOf(t),t.title,t.workspace,rootById(t.rootId)?.name))
    .sort((a,b)=>Number(!!aliases.get(b.id)?.pin)-Number(!!aliases.get(a.id)?.pin)||(b.updatedAt||0)-(a.updatedAt||0));
  const projects=roots.filter(r=>matches(r.name,r.path));
  if(recent.length)header('最近对话 · '+recent.length);
  for(const t of recent.slice(0,q?60:7)){
    const status=t.decision==='answer'?'待回答':t.decision==='approve'?'待审批':
      busy(t.status)||t.desktopBusy?'进行中':drafts.get(t.id)?.text?'有草稿':
      t.status==='error'?'未完成':t.source==='desktop'?'电脑':'手机';
    rows.push({id:t.id,label:(aliases.get(t.id)?.pin?'★ ':'')+titleOf(t),glyph:t.source==='desktop'?'pc':'mobile',
      active:t.id===selected,sub:rootById(t.rootId).name,meta:status,run:()=>{
        if(byThread(t.id)?.rootId===t.rootId)switchTo(t.id);
      }});
  }
  if(recent.length>(q?60:7))rows.push({label:'更多对话',glyph:'bars',run:()=>{
    openDrawer(false);$('filterRoot').value='';$('query').value=q;renderNav();
  }});
  if(projects.length)header('项目 · '+projects.length);
  for(const r of projects){
    const draftHere=drafts.get(null)?.rootId===r.id?drafts.get(null):savedProjects.get(r.id);
    rows.push({id:r.id,label:r.name||r.path,glyph:'folder',sub:r.path,meta:draftHere&&(draftHere.text||draftHere.files.length)?'有草稿':'',
      run:()=>{if(rootById(r.id)?.path===r.path){openProjects();$('projectChoice').value=r.id;$('projectChoice').onchange();}}});
  }
  const signature=JSON.stringify([screen,q,rows]);
  if(key==='rail')write('railVersion',snapshot.appVersion?'v'+snapshot.appVersion:'');
  if(navKeys.get(key)===signature)return;
  navKeys.set(key,signature);
  let group;
  const blocks=[];
  for(const row of rows){
    if(row.header){
      blocks.push(make('h3','',row.header));
      group=make('div',row.header==='快捷操作'?'navActions':'navGroup');
      blocks.push(group);continue;
    }
    const button=make('button'),info=make('span');
    info.append(make('strong','',row.label));if(row.sub)info.append(make('small','',row.sub));
    button.append(icon(row.glyph),info);
    if(row.meta)button.append(make('em','',row.meta));
    if(row.active)button.setAttribute('aria-current','page');
    button.onclick=()=>{
      if(mode!=='chat'||navKeys.get(key)!==signature||key==='station'&&!$('station').open)return;
      if($('station').open)$('station').close();
      row.run();
    };
    group.append(button);
  }
  if(!blocks.length)blocks.push(make('p','tip','没有匹配项。更早的历史可从「电脑对话」查找。'));
  box.replaceChildren(...blocks);
}
for(const key of ['station','rail'])$(key+'Query').oninput=()=>{renderStation(key);$(key+'Rows').scrollTop=0};
$('station').addEventListener('close',()=>{if(!$('station').open){
  $('stationQuery').value='';$('stationRows').replaceChildren();navKeys.delete('station');
}});
$('welcomeStation').onclick=$('hubStation').onclick=openStation;
$('railMore').onclick=()=>$('openHub').onclick();
wideLayout?.addEventListener?.('change',syncStation);
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key?.toLowerCase()==='k'&&!e.isComposing&&!first&&mode==='chat'&&!document.querySelector('dialog[open]')){
    e.preventDefault();openStation();$('stationQuery').focus?.();
  }
});
let projectSelection='', projectListKey='', projectRowsKey='';
function clearProjects() {
  projectSelection=projectListKey=projectRowsKey='';
  if ($('projectsPanel').open) $('projectsPanel').close();
  for (const id of ['projectChoice','projectThreads','projectStats']) $(id).replaceChildren();
  for (const id of ['projectLocation','projectPreference','projectHelp','beginProject']) write(id,'');
}
function openProjects() {
  if (mode!=='chat' || !snapshot.roots?.length) return;
  closeFind(); clearHub(); clearProjects();
  const id=drafts.get(selected)?.rootId || current?.rootId;
  projectSelection=rootById(id)?.id || snapshot.roots[0].id;
  show('projectsPanel');renderProjects();
}
function selectedProject() {
  return mode==='chat' && $('projectsPanel').open && rootById(projectSelection);
}
function openingBlocked() {
  const d=drafts.get(null);
  return !online || !snapshot.ready || first || snapshot.readOnly || posting ||
    (d && (d.pending || d.posting || d.files.some(f=>f.uploading || f.error || !f.path)));
}
function renderProjects() {
  if (!$('projectsPanel').open) return;
  const root=selectedProject();
  if (!root) return clearProjects();
  const rootId=root.id, roots=snapshot.roots, key=JSON.stringify(roots);
  if (key!==projectListKey) {
    projectListKey=key;
    $('projectChoice').replaceChildren(...roots.map(r=>new Option(r.name || r.path,r.id)));
    $('projectChoice').value=rootId;
  }
  const threads=(snapshot.threads || []).filter(t=>t.rootId===rootId);
  const running=threads.filter(t=>busy(t.status) || t.desktopBusy || snapshot.activeIds?.includes(t.id));
  const waiting=(snapshot.queue||[]).filter(q=>q.rootId===rootId && ['waiting','paused'].includes(q.status));
  const rows=threads.sort((a,b)=>Number(!!aliases.get(b.id)?.pin)-Number(!!aliases.get(a.id)?.pin) ||
    (b.updatedAt||0)-(a.updatedAt||0)).slice(0,6).map(t=>({
      id:t.id,name:titleOf(t),pin:aliases.get(t.id)?.pin,
      status:t.status==='approval'?'等待确认':running.includes(t)?'执行中':drafts.get(t.id)?.text?'有草稿':
        t.status==='error'?'执行未完成':t.source==='desktop'?'电脑对话':'手机对话'
    }));
  write('projectLocation',root.path || root.name);
  write('projectPreference',snapshot.readOnly?'只读设备':'新对话 · '+defaultLabel(rootId));
  const old=drafts.get(null);
  const prior=old?.rootId===rootId?old:savedProjects.get(rootId);
  const hasDraft=prior && (prior.text || prior.files.length);
  visible('beginProject',!snapshot.readOnly);
  $('beginProject').disabled=!!openingBlocked();
  write('beginProject',hasDraft?'继续未发草稿':'在此项目新建对话');
  $('projectDesktop').disabled=!online || !snapshot.ready || root.desktop===false;
  $('projectAll').disabled=!threads.length;
  write('projectHelp',snapshot.readOnly?'只读模式可查看授权内容。':!online?'正在重连，显示上次同步的进度。':
    openingBlocked()?'请先处理上传、发送或待核对回执。':hasDraft?'将恢复草稿和原工作目录，不会自动发送。':
    '切换项目时，已输入的草稿会保留在当前标签页。');
  const counts=[[threads.length,'最近会话'],[running.length,'进行中'],[waiting.length,'待交付']];
  const signature=JSON.stringify([rootId,rows,counts]);
  if (signature===projectRowsKey) return;
  projectRowsKey=signature;
  $('projectStats').replaceChildren(...counts.map(([n,label])=>{
    const group=make('div');group.append(make('strong','',String(n)),make('span','',label));return group;
  }));
  $('projectThreads').replaceChildren(...rows.map(t=>{
    const b=make('button');
    b.append(make('strong','',(t.pin?'★ ':'')+t.name),make('small','',t.status),icon('chevron'));
    b.onclick=()=>{
      if (selectedProject()?.id!==rootId || byThread(t.id)?.rootId!==rootId) return;
      clearProjects();switchTo(t.id);
    };
    return b;
  }));
  if (!rows.length) $('projectThreads').append(make('p','tip','还没有最近对话，可以打开电脑对话查找历史。'));
}
function beginProject() {
  const root=selectedProject();
  if (!root || openingBlocked()) return;
  const currentDraft=drafts.get(null), id=root.id;
  if (currentDraft?.rootId!==id) {
    if (currentDraft && rootById(currentDraft.rootId) && (currentDraft.text || currentDraft.files.length))
      savedProjects.set(currentDraft.rootId,projectCopy(currentDraft));
    const next=savedProjects.get(id) || {rootId:id,dir:'',text:'',files:[],...projectDefault(id)};
    savedProjects.delete(id);drafts.set(null,next);
  } else if (!currentDraft.text && !currentDraft.files.length) {
    Object.assign(currentDraft,{dir:'',...projectDefault(id)});
  }
  clearProjects();switchTo(null);
}
function projectHistory(desktop) {
  const r=selectedProject();
  if (!r || (desktop && (!online || !snapshot.ready || r.desktop===false))) return;
  clearProjects();openDrawer(desktop);
  $('filterRoot').value=r.id;renderNav();
}
$('projectBoard').onclick=()=>{
  const r=selectedProject();
  if (!r) return;
  clearProjects();openBoard();$('boardRoot').value=r.id;renderBoard();
};
$('projectDesktop').onclick=()=>projectHistory(true);
$('projectAll').onclick=()=>projectHistory(false);
$('beginProject').onclick=beginProject;
$('projectChoice').onchange=()=>{
  if (!selectedProject() || !rootById($('projectChoice').value)) return clearProjects();
  projectSelection=$('projectChoice').value;renderProjects();
};
$('hubProjects').onclick=$('welcomeProjects').onclick=openProjects;
$('projectsPanel').addEventListener('close',()=>{if (!$('projectsPanel').open) clearProjects();});
function validChatTab(item) {
  return !!item && !!item.id && !!rootById(item.rootId) && byThread(item.id)?.rootId===item.rootId;
}
function clearChatTabs() {
  openChats=[]; lastViewed=null; tabSignature='';
  $('quickChats').replaceChildren(); $('tabRows').replaceChildren();
  visible('tabRail',false); write('tabCount','');
  if ($('chatTabs').open) $('chatTabs').close();
}
function removeChatTabs(match) {
  openChats=openChats.filter(t=>!match(t));
  refreshChatTabs(); saveDrafts();
}
function showChatTabs() {
  if (mode!=='chat') return;
  closeFind();
  if ($('hub').open) clearHub();
  show('chatTabs'); tabSignature=''; refreshChatTabs();
}
function refreshChatTabs() {
  if (first || mode!=='chat') return;
  const before=openChats.length;
  openChats=openChats.filter(validChatTab);
  let changed=before!==openChats.length;
  if (!selected) lastViewed=null;
  const thread=byThread(selected);
  if (thread && selected!==lastViewed && rootById(thread.rootId)) {
    lastViewed=selected;
    const existing=openChats.find(t=>t.id===selected);
    openChats=openChats.filter(t=>t!==existing);
    openChats.unshift(existing || {id:selected,rootId:thread.rootId,pin:false});
    if (openChats.length>8) openChats.splice(openChats.findLastIndex(t=>!t.pin),1);
    changed=true;
  }
  if (changed) saveDrafts();
  const rows = openChats.slice().sort((a,b)=>Number(b.pin)-Number(a.pin)).map(t=>{
    const d=drafts.get(t.id), info=byThread(t.id);
    const status=info.status==='approval'?'待确认':busy(info.status)||info.desktopBusy?'执行中':
      d?.pending?'待核对':(d?.text || d?.files.length)?'草稿':'';
    return {...t,name:titleOf(info),status,project:rootById(t.rootId).name};
  });
  const key=JSON.stringify([selected,rows,$('chatTabs').open]);
  if (tabSignature===key) return;
  tabSignature=key;
  const live=t=>mode==='chat' && validChatTab(t) && openChats.some(a=>a.id===t.id && a.rootId===t.rootId);
  const go=t=>{
    if (!live(t)) return;
    if ($('chatTabs').open) $('chatTabs').close();
    if (selected!==t.id) switchTo(t.id);
  };
  write('tabCount',String(rows.length));
  visible('tabRail',rows.length>1 || rows.some(t=>t.pin));
  const rail=$('quickChats'), x=rail.scrollLeft || 0;
  rail.replaceChildren(...rows.map(t=>{
    const b=make('button');
    b.setAttribute('aria-current',String(t.id===selected));
    b.title=t.project+' · '+t.name;
    b.append(make('span','',(t.pin?'★ ':'')+t.name));
    if (t.status) b.append(make('small','',t.status));
    b.onclick=()=>go(t);
    return b;
  }));
  rail.scrollLeft=changed ? 0 : x;
  if (!$('chatTabs').open) return;
  $('tabRows').replaceChildren(...rows.map(t=>{
    const line=make('div','chatTabItem'), title=make('button'),pin=make('button','',t.pin?'取消固定':'固定'),close=make('button');
    title.append(make('strong','',t.name),make('small','',[t.project,t.status].filter(Boolean).join(' · ')));
    title.onclick=()=>go(t);
    pin.setAttribute('aria-pressed',String(t.pin));
    pin.onclick=()=>{
      if (!live(t)) return;
      if (!t.pin && openChats.filter(i=>i.pin).length>=4) return toast('最多固定四个会话。');
      openChats.find(i=>i.id===t.id).pin=!t.pin;
      saveDrafts();refreshChatTabs();
    };
    close.append(icon('cross'));close.setAttribute('aria-label','移除标签 '+t.name);
    close.onclick=()=>{if (live(t)) removeChatTabs(i=>i.id===t.id);};
    line.append(title,pin,close);
    return line;
  }));
  if (!rows.length) $('tabRows').append(make('p','tip','打开对话后，会在这里保留入口。'));
  $('clearTabs').disabled=!rows.some(t=>!t.pin);
}
$('hubTabs').onclick=$('manageChats').onclick=showChatTabs;
$('clearTabs').onclick=()=>removeChatTabs(t=>!t.pin);
$('chatTabs').addEventListener('close',()=>{if (!$('chatTabs').open) $('tabRows').replaceChildren();});

function draftVisible(id,d) {
  const t = id === null ? null : byThread(id);
  return !snapshot.readOnly && d && !!rootById(d.rootId) && (id === null ||
    (t && d.rootId === t.rootId && d.dir === (t.dir || ''))) && !!(d.text || d.files.length || d.pending);
}
function renderHub() {
  if (!$('hub').open) return;
  if (mode !== 'chat') return clearHub();
  const d = drafts.get(selected);
  const project = rootById(current?.rootId || d?.rootId);
  const ready = online && snapshot.ready !== false && !first;
  const viewer = !!snapshot.readOnly;
  const loaded = canExport();
  const tasks = active().filter(t=>rootById(t.rootId));
  write('hubProject',project?.name || '未选择项目');
  write('hubRootCount',(snapshot.roots?.length || 0)+' 个项目');
  $('hubProjects').disabled = !snapshot.roots?.length;
  write('hubStatus',!ready ? '连接中' : viewer ? '只读设备' : tasks.length ? tasks.length + ' 项进行中' : '电脑在线');
  write('hubThread',loaded ? titleOf(current) : selected ? '正在同步对话' : '新对话');
  write('hubProgress',!ready ? '连接恢复后再操作电脑。' : !project ? '请先在电脑上分配项目。' :
    (loaded && (current.approval ? '当前任务等待确认。' : current.control?.note || current.progress)) ||
    (viewer ? '可以查看已授权的历史和文件。' : '查看之前的工作，或在输入框写下新任务。'));
  $('hubDesktop').disabled = !ready || !snapshot.roots?.some(r=>r.desktop !== false);
  $('hubFiles').disabled = !ready || $('project').disabled;
  $('hubBoard').disabled = !snapshot.roots?.length;
  $('hubFind').disabled = $('hubExport').disabled = !loaded;
  visible('hubPrompts',!viewer); visible('hubModel',!viewer);
  $('hubPrompts').disabled = viewer || !editableDraft();
  $('hubModel').disabled = viewer || $('settings').disabled;
  const offer = loaded && !viewer;
  visible('hubFork',offer);
  const reason = offer ? forkBlock(d) : '';
  $('hubFork').disabled = !offer || !!reason;
  write('forkLabel',d?.forking ? '正在核对分支…' : d?.forkRequest ? '核对分支回执' : '创建对话分支');
  write('forkHint',reason || (d?.forkRequest ? '结果待核对，只查询回执，不会重复创建。' : ''));
  visible('forkHint',offer && !!(reason || d?.forkRequest));
  const list = [];
  for (const [id,item] of drafts) {
    if (!draftVisible(id,item)) continue;
    list.push([id,item.rootId,id === null ? '新对话' : titleOf(byThread(id)),
      item.pending ? '待核对' : item.text.length + ' 字' + (item.files.length ? ' · ' + item.files.length + ' 个附件' : '')]);
  }
  const revision = JSON.stringify([selected,list]);
  if (hubRevision === revision) return;
  hubRevision = revision;
  visible('hubDraftSection',!!list.length);
  $('hubDrafts').replaceChildren(...list.map(([id,root,title,detail]) => {
    const row = make('button');
    row.append(make('strong','',title),make('small','',id === selected ? '当前 · ' + detail : detail),icon('chevron'));
    row.onclick = () => {
      const target = drafts.get(id);
      if (!$('hub').open || hubRevision !== revision || target?.rootId !== root || !draftVisible(id,target)) return;
      clearHub();
      if (id !== selected) switchTo(id);
      else if (!$('prompt').readOnly) $('prompt').focus?.();
    };
    return row;
  }));
}
$('openHub').onclick = () => {
  if (mode !== 'chat') return;
  closeFind();
  show('hub'); renderHub();
};
$('hub').addEventListener('close',()=>{if (!$('hub').open) clearHub();});
const hubActions = {
  Desktop:()=>openDrawer(true), Board:openBoard, Files:openBrowser, Find:openFind,
  Export:openHandoff, Prompts:openRecipes, Model:()=>$('settings').onclick(),
  Voice:()=>$('voiceSettings').onclick(), Display:()=>$('displaySettings').onclick()
};
for (const [name,action] of Object.entries(hubActions)) {
  const button = $('hub'+name);
  button.onclick = () => {
    if (!$('hub').open || mode !== 'chat') return;
    renderHub();
    if (button.disabled || button.hidden) return;
    clearHub(); action();
  };
}

let handoffView = null;
function clearHandoff() {
  handoffView = null;
  $('exportPreview').value = '';
  write('exportHint','');
  if ($('exportSheet').open) $('exportSheet').close();
}
function canExport() {
  return !!(mode === 'chat' && current && selected && rootById(current.rootId) && current.id === selected);
}
function buildHandoff(full) {
  const rows = [...$('older').children,...$('messages').children].filter(row =>
    row.sourceText && (row.classList.contains('user') || row.classList.contains('assistant')));
  const user = row => row.classList.contains('user');
  const last = rows.findLastIndex(user);
  const recent = full ? rows : rows.slice(last >= 0 ? last : -1);
  const status = current.approval ? '等待确认' : current.status === 'failed' ? '执行失败' :
    busy(current.status) ? '执行中' : isReadOnly(current) ? '仅查看' : '本轮已停下';
  const pieces = [full ? '# 已载入的问答' : '# 交接摘要'];
  if (!full) pieces.push('记录状态 · ' + status + (online ? '' : '（离线快照）'));
  let size = 0;
  for (const row of recent) {
    let text = row.sourceText;
    if (!full && text.length > 1200) text = text.slice(0,1200) + '…（节选）';
    // Indent untrusted content as literal Markdown, including embedded HTML and fences.
    if ((size += text.length) > 1500000) return {text:'',hint:'内容过长，请改用交接摘要。'};
    pieces.push(user(row) ? '## 我的提问' : '## Codex 回答',
      '    ' + text.replace(/\r\n?|\n/g,'\n    '));
    if (!full && pieces.length >= 12 && recent.length > 5) { pieces.push('本轮仅列前五条，更多内容见原对话。'); break; }
  }
  if (!recent.length) return {text:'',hint:'暂无可导出的问答。'};
  const hint = full ? '已载入 ' + recent.length + ' 条问答' + (olderCursor ? '，还有历史消息未加载。' : '。') :
    '从最近一次已加载的提问开始，每条最多摘录 1200 字符。';
  return {text:pieces.join('\n\n')+'\n',hint};
}
function previewHandoff() {
  if (!canExport()) return clearHandoff();
  const result = buildHandoff($('exportMode').value === 'full');
  handoffView = {thread:selected,root:current.rootId,stamp:screen,text:result.text};
  $('exportPreview').value = result.text;
  write('exportHint',result.hint);
  $('exportSave').disabled = !result.text;
  $('exportCopy').disabled = !result.text || !navigator.clipboard?.writeText;
}
function openHandoff() {
  if (!canExport()) return toast('请先打开一条已授权的对话。');
  $('exportMode').value = 'summary';
  previewHandoff(); show('exportSheet');
}
function confirmedText() {
  const v = handoffView;
  return v && $('exportSheet').open && canExport() && v.thread === selected && v.stamp === screen &&
    current.rootId === v.root ? v.text : '';
}
$('exportOpen').onclick = openHandoff;
$('exportMode').onchange = previewHandoff;
$('exportSheet').addEventListener('close',()=>{if (!$('exportSheet').open) clearHandoff();});
$('exportCopy').onclick = async () => {
  const text = confirmedText();
  if (!text) return;
  try { await navigator.clipboard.writeText(text); write('exportHint','已复制，请只粘贴到可信位置。'); }
  catch { write('exportHint','复制受限，请长按预览文字复制。'); }
};
$('exportSave').onclick = () => {
  const text = confirmedText();
  if (!text) return;
  const file = new Blob([text],{type:'text/markdown;charset=utf-8'});
  const a = make('a'), url = URL.createObjectURL(file);
  a.download = 'SuiXing-' + new Date().toISOString().slice(0,10) + '.md';
  a.href = url; document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
};
let promptEdit = null;
function clearEditor() {
  promptEdit = null;
  $('editorText').value = '';
  write('editorCount',''); write('editorNote','');
  if ($('draftEditor').open) $('draftEditor').close();
}
function validEditor() {
  const e=promptEdit;
  return e && e.id === selected && e.stamp === screen && editableDraft() &&
    draft() === e.draft && draft().rootId === e.root && draft().dir === e.dir;
}
function editPrompt(question='') {
  if (!editableDraft()) return toast('当前输入框不可编辑。');
  closeFind();
  const d=draft(), original=$('prompt').value;
  promptEdit={id:selected,stamp:screen,root:d.rootId,dir:d.dir,draft:d,original};
  const field=$('editorText');
  field.value = original + (original && question ? '\n\n' : '') + question;
  write('editorTitle',question ? '再次编辑提问' : '编辑草稿');
  write('editorNote',question ? '原消息保持不变。应用后只更新本次草稿。' : '只编辑文字，附件不变。关闭前请先应用。');
  updateEditor();
  show('draftEditor');
  field.focus?.();
  field.setSelectionRange?.(field.value.length,field.value.length);
}
function updateEditor() {
  const length=$('editorText').value.length;
  write('editorCount',length+' / 16000');
  $('editorApply').disabled = length>16000;
}
function formatDraft(kind) {
  if (!validEditor()) return;
  const field=$('editorText'), value=field.value;
  const start=field.selectionStart??value.length, end=field.selectionEnd??start;
  const before=value.slice(0,start), marked=value.slice(start,end), after=value.slice(end);
  const fence='\x60\x60\x60';
  const insert = kind === 'code' ? fence+'\n'+marked+'\n'+fence :
    marked.split('\n').map(line=>(kind==='quote'?'> ':'- [ ] ')+line).join('\n');
  const prefix=before && !before.endsWith('\n') ? before+'\n' : before;
  field.value=prefix+insert+(after && !after.startsWith('\n') ? '\n':'')+after;
  const caret=prefix.length+insert.length-(kind==='code'?4:0);
  field.focus?.(); field.setSelectionRange?.(caret,caret); updateEditor();
}
$('expandPrompt').onclick=()=>editPrompt();
$('editorText').oninput=updateEditor;
$('insertCode').onclick=()=>formatDraft('code');
$('insertChecklist').onclick=()=>formatDraft('tasks');
$('insertQuote').onclick=()=>formatDraft('quote');
$('draftEditor').addEventListener('close',()=>{if (!$('draftEditor').open) clearEditor()});
$('editorApply').onclick=()=>{
  if (!$('draftEditor').open || !validEditor()) return clearEditor();
  const next=$('editorText').value;
  if (next.length>16000) return;
  if ($('prompt').value!==promptEdit.original) return write('editorNote','草稿已经变化，请先复制编辑内容再取消。');
  clearEditor();setDraft(next);$('prompt').oninput();
};
function clearRecipes(revoked) {
  recipes = revoked ? recipes.filter(r => !revoked.has(r.rootId)) : [];
  $('recipeRows').replaceChildren();
}
function editableDraft() {
  return mode === 'chat' && !snapshot.readOnly && !first && !$('prompt').readOnly && (!selected || !!current) &&
    !draft().pending && !draft().posting && !!rootById(draft().rootId);
}
function appendPrompt(text) {
  if (!editableDraft()) return toast('请等待输入框可编辑后重试。');
  const old = $('prompt').value;
  const next = old + (old && !old.endsWith('\n') ? '\n' : '') + text;
  if (next.length > 16000) return toast('合并后超过 16000 字符，请先缩短草稿。');
  if ($('recipes').open) $('recipes').close();
  closeFind();
  setDraft(next);
  $('prompt').oninput();
  $('prompt').focus?.();
  $('prompt').setSelectionRange?.(next.length,next.length);
}
function openRecipes() {
  if (!editableDraft()) return toast('请等待输入框可编辑后重试。');
  const d = draft(), rootId = d.rootId, container = $('recipeRows');
  const valid = () => $('recipes').open && editableDraft() && draft() === d && d.rootId === rootId;
  const mine = recipes.filter(r => r.rootId === rootId);
  container.replaceChildren();
  function row(text,record) {
    const line = make('div','recipeRow'), use = make('button','',text);
    use.onclick = () => { if (valid()) appendPrompt(text); };
    line.append(use);
    if (record) {
      const del = make('button','removeRecipe','删除');
      del.onclick = () => {
        if (!valid() || !confirm('删除这条常用指令？')) return;
        recipes = recipes.filter(r => r !== record);
        saveDrafts(); openRecipes();
      };
      line.append(del);
    }
    container.append(line);
  }
  for (const r of mine) row(r.text,r);
  container.append(make('h3','','内置指令'));
  for (const text of presets) row(text);
  const value = d.text.trim();
  const reason = !value ? '先写草稿，再保存为常用指令' : value.length > 4000 ? '指令限 4000 字符' :
    mine.some(r => r.text === value) ? '此指令已保存' : mine.length >= 10 || recipes.length >= 30 ? '已达上限，请先删除旧指令' : '';
  write('saveRecipe',reason || '保存当前草稿文字');
  $('saveRecipe').disabled = !!reason;
  $('saveRecipe').onclick = () => {
    if (reason || !valid() || d.text.trim() !== value) return;
    recipes.unshift({rootId,text:value});
    saveDrafts(); openRecipes();
  };
  if ($('picker').open) $('picker').close();
  show('recipes');
}
$('recipes').addEventListener('close',() => {
  if (!$('recipes').open) { $('recipeRows').replaceChildren(); $('saveRecipe').onclick = null; }
});
$('useRecipe').onclick = openRecipes;
$('add').onclick = () => show('picker');
for (const [btn,input] of [['upload','uploadInput'],['cameraBtn','cameraInput']]) {
  $(btn).onclick = () => { $(input).value = ''; $(input).click(); };
  $(input).onchange = () => {
    const files = Array.from($(input).files);
    $('picker').close();
    $(input).value = '';
    uploadFiles(files);
  };
}
// A trailing @ offers a local action. No user text is sent while typing. The
// picker only reads the current directory and folders opened by the user.
let mention = null, dismissMention = null;
function mentionSuffix(text) {
  const match = /(?:^|[\s（(，,。:：\u3400-\u9fff])@([^\s@/\\:"<>|?*]{0,160})$/u.exec(text);
  if (!match) return null;
  const query = match[1];
  return {query,prefix:text.slice(0,-1-query.length)};
}
function canMention() {
  return online && snapshot.ready !== false && editableDraft() && !isReadOnly(threadState()) &&
    !uploading(draft());
}
function mentionValid(m) {
  return m && mention === m && m.screen === screen && m.thread === selected && m.scope === scope &&
    m.draft === drafts.get(selected) && m.rootId === m.draft.rootId && m.dir === m.draft.dir &&
    m.text === m.draft.text && m.text === $('prompt').value && browseRoot === m.rootId &&
    $('browser').open && canMention();
}
function updateMention() {
  if (mention && !mentionValid(mention)) {
    mention = null;
    fileTicket++;
    clearFileFilter();
    if ($('browser').open) $('browser').close();
  }
  const text = $('prompt').value;
  if (dismissMention !== text) dismissMention = null;
  const suffix = canMention() && dismissMention == null && mentionSuffix(text);
  visible('mentionOffer',!!suffix);
  write('mentionTerm',suffix ? '@'+suffix.query : '');
}
function clearMention() {
  mention = null; dismissMention = null;
  visible('mentionOffer',false);write('mentionTerm','');
}
function openMention(fromSuffix) {
  if (!canMention()) return;
  const d = draft(), text = $('prompt').value;
  const suffix = mentionSuffix(text);
  if (d.text !== text || fromSuffix && !suffix) return;
  const prefix = suffix ? suffix.prefix : text + (text && !/\s$/.test(text) ? ' ' : '');
  showFileBrowser({screen,thread:selected,scope,draft:d,rootId:d.rootId,dir:d.dir,text,prefix,query:suffix?.query || ''});
}
function underMention(dir,base) {
  return typeof dir === 'string' && (!base || dir === base || dir.startsWith(base + '/')) &&
    (!dir || dir.split('/').every(s => s && !/^[. ]|[. ]$|[\\:<>"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s)));
}
function mentionEntry(entry,dir) {
  return typeof entry?.name === 'string' && !entry.name.includes('/') &&
    entry.path === (dir ? dir + '/' : '') + entry.name && underMention(entry.path,dir) &&
    (entry.isDir === true || Number.isSafeInteger(entry.size) && entry.size >= 0);
}
function insertMention(m,entry) {
  if (!mentionValid(m) || entry.isDir || !underMention(browseDir,m.dir) || !mentionEntry(entry,browseDir)) return;
  const d = m.draft, attached = d.files.some(f => f.path === entry.path);
  if (!attached && d.files.length >= 8) return toast('每次最多添加 8 个附件。');
  if (entry.size > 50 * 1024 * 1024) return toast('附件不能超过 50 MB。');
  const relative = m.dir ? entry.path.slice(m.dir.length+1) : entry.path;
  const text = m.prefix + '@' + (/\s/u.test(relative) ? JSON.stringify(relative) : relative) + ' ';
  if (text.length > 16000) return toast('引用后超过 16000 字符，请缩短草稿。');
  if (!attached) d.files.push({name:entry.name,path:entry.path});
  mention = null;
  $('browser').close();
  setDraft(text); $('prompt').oninput();
  renderAttachments();
  $('prompt').focus?.();
  $('prompt').setSelectionRange?.(text.length,text.length);
}
$('mentionPick').onclick = () => openMention(true);
$('mentionFromPicker').onclick = () => openMention(false);
$('mentionDismiss').onclick = () => {
  dismissMention = $('prompt').value;
  updateMention();
  $('prompt').focus?.();
};
function updateBrowser() {
  const d = draft();
  const switching = browseRoot !== d.rootId;
  const outside = d.dir && browseDir !== d.dir && !browseDir.startsWith(d.dir + '/');
  const locked = isReadOnly(current) || d.posting || d.pending;
  visible('deepSearch',!mention && !outside && !switching);
  visible('useDir',!mention && !selected && !snapshot.readOnly);
  write('doneFiles',mention ? '取消引用' : d.files.length ? '完成 · 已选 ' + d.files.length : '完成');
  write('folderHint',mention ? '点文件后将相对路径写入草稿并附加文件。只可浏览当前工作目录及下级目录。' :
    snapshot.readOnly ? '只读设备可点右侧箭头预览并下载文件。' : outside && !switching ? (selected ? '可下载文件。附件应位于本对话的工作目录内。' : '请先设为工作目录，再添加文件。') :
    selected ? '当前对话已绑定目录。点文件附加，点右侧箭头预览并校验下载。' :
    switching ? '切换工作区后，先设为工作目录，再添加文件。' : '点文件添加附件，点右侧箭头预览并校验下载。');
  for (const row of $('entries').children) {
    if (!row.filePath) continue;
    const chosen = d.files.some(f => f.path === row.filePath);
    row.pick.disabled = !!(switching || locked || outside);
    row.pick.setAttribute('aria-pressed',String(chosen));
    row.badge.classList.toggle('chosen',chosen);
    row.badge.replaceChildren(icon(chosen ? 'check' : 'plus'));
  }
}
// Only filter the pages the user has already opened. Never traverse subdirectories.
let loadedEntries = [];
function clearFileFilter() {
  loadedEntries = [];
  $('fileQuery').value = '';
  $('fileKind').value = 'any';
  $('fileOrder').value = 'default';
  $('entries').replaceChildren();
  write('fileMatches','');
}
function fileKindOf(entry) {
  if (entry.isDir) return 'folder';
  if (/\.(?:avif|png|jpg|jpeg|gif|webp|heif|heic|svg|bmp)$/i.test(entry.name)) return 'image';
  if (/\.(?:txt|pdf|md|docx?|pptx?|xlsx?|csv|rtf|odt|epub)$/i.test(entry.name)) return 'doc';
  if (/\.(?:cs|go|cpp|hpp|tsx?|jsx?|java|py|rs|sh|json|mjs|sql|html?|css|xml|ya?ml|ps1|php|swift|kt|c|h)$/i.test(entry.name)) return 'code';
  return 'other';
}
function matchingFiles(all,needle,kind,order) {
  const word = needle.trim().toLowerCase();
  const hits = all.filter(e => (kind === 'any' || kind === fileKindOf(e)) && e.name.toLowerCase().includes(word));
  if (order !== 'default') {
    const cmp = new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
    hits.sort((a,b) => Number(b.isDir)-Number(a.isDir) ||
      (order==='size' && !a.isDir ? b.size-a.size : 0) || cmp.compare(a.name,b.name));
  }
  return hits;
}
function displayFiles(reset=false) {
  const matches = matchingFiles(loadedEntries,$('fileQuery').value,$('fileKind').value,$('fileOrder').value);
  const y = reset ? 0 : $('listing').scrollTop;
  $('entries').replaceChildren(...matches.map(fileRow));
  $('listing').scrollTop = y;
  write('fileMatches',loadedEntries.length ?
    '匹配 ' + matches.length + ' / 已加载 ' + loadedEntries.length + (fileOffset != null ? ' · 还可加载更多' : '') : '');
  updateBrowser();
}
$('fileQuery').oninput = $('fileKind').onchange = $('fileOrder').onchange = () => displayFiles(true);
function fileRow(entry) {
  const ref = mention, directory = browseDir;
  const valid = () => $('browser').open && directory === browseDir && loadedEntries.includes(entry) &&
    (ref ? mentionValid(ref) : !mention);
  const row = make('div','entry'), button = make('button','entryBtn');
  const label = make('span','rowLabel');
  label.append(make('strong','',entry.name));
  button.append(icon(entry.isDir ? 'folder':'document'),label);
  row.append(button);
  if (entry.isDir) {
    button.append(icon('chevron'));
    button.onclick = () => { if (valid()) goTo(entry.path); };
  } else {
    label.append(make('span','',bytes(entry.size)));
    row.pick = button; row.filePath = entry.path;
    row.badge = make('span','iconBtn');
    button.append(row.badge);
    button.onclick = () => {
      if (!valid() || button.disabled) return;
      if (ref) return insertMention(ref,entry);
      const d = draft();
      if (d.posting || d.pending || isReadOnly(current) || d.rootId !== browseRoot) return;
      if (entry.size > 50 * 1024 * 1024) return toast('附件不能超过 50 MB。');
      const existing = d.files.find(f => f.path === entry.path);
      if (existing) d.files = d.files.filter(f => f !== existing);
      else if (d.files.length >= 8) return toast('每次最多添加 8 个附件。');
      else d.files.push({name:entry.name,path:entry.path});
      saveDrafts();
      updateBrowser(); renderAttachments(); controls();
    };
    if (ref) return row;
    const tooLarge = entry.size > 50 * 1024 * 1024;
    const a = make(tooLarge ? 'button' : 'a','iconBtn');
    if (tooLarge) a.onclick = () => toast('单个文件超过 50 MB，无法直接下载。');
    else {
      a.download = entry.name;
      a.href = '/api/download?' + params({rootId:browseRoot,path:entry.path});
    }
    a.setAttribute('aria-label','下载 ' + entry.name);
    if (!tooLarge) globalThis.SxTransfer?.attach(a);
    a.append(icon('download'));
    row.append(a);
  }
  return row;
}
async function goTo(dir,offset = 0) {
  const ref = mention;
  if (ref && (!mentionValid(ref) || !underMention(dir,ref.dir))) return;
  const request = ++fileTicket, stamp = screen;
  if (!offset) {
    browseDir = dir;
    clearFileFilter(); $('listing').scrollTop = 0;
    write('path',[rootById(browseRoot)?.path,dir].filter(Boolean).join('\\'));
    $('up').disabled = !dir || ref?.dir === dir;
  }
  fileOffset = offset;
  $('useDir').disabled = true;
  visible('moreFiles',false); visible('fileInfo',true); write('fileInfo','正在读取…');
  updateBrowser();
  try {
    const result = await api('browse?' + params({rootId:browseRoot,dir,offset}));
    if (stamp !== screen || request !== fileTicket) return;
    if (ref && !mentionValid(ref)) return;
    loadedEntries.push(...(ref ? result.entries.filter(entry => mentionEntry(entry,dir)) : result.entries));
    fileOffset = result.nextOffset;
    displayFiles();
    visible('fileInfo',!loadedEntries.length); write('fileInfo','这个目录是空的');
    visible('moreFiles',fileOffset != null); write('moreFiles','加载更多文件');
    $('useDir').disabled = false;
    updateBrowser();
  } catch(err) {
    if (stamp !== screen || request !== fileTicket) return;
    if (err.status === 401) return notifyError(err);
    write('fileInfo',err.message); write('moreFiles','重试'); visible('moreFiles',true);
  }
}
function openBrowser() { showFileBrowser(null); }
function showFileBrowser(ref) {
  $('picker').close();
  const d = draft(), roots = snapshot.roots || [];
  if (!roots.length) return toast('请先在电脑端授权工作目录。');
  browseRoot = rootById(d.rootId) ? d.rootId : roots[0].id;
  if (selected && d.rootId !== browseRoot) return toast('此目录的授权已失效，请在电脑端检查。');
  write('browserHeading',ref ? '引用电脑文件' : '电脑文件');
  $('root').replaceChildren(...roots.filter(r => !ref || r.id===browseRoot).map(r => new Option(r.name || r.path,r.id)));
  $('root').value = browseRoot; $('root').disabled = !!ref || (!!selected && !snapshot.readOnly) || roots.length === 1;
  show('browser');
  mention = ref;
  goTo(browseRoot === d.rootId ? d.dir : '');
  if (ref?.query) $('fileQuery').value = ref.query;
}
$('browse').onclick = $('project').onclick = openBrowser;
$('browser').addEventListener('close',() => {
  if (!$('browser').open) { mention = null; fileTicket++; clearFileFilter(); }
});
$('root').onchange = () => { if (!mention) { browseRoot = $('root').value; goTo(''); } };
$('up').onclick = () => goTo(browseDir.split(/[\\/]/).filter(Boolean).slice(0,-1).join('/'));
$('moreFiles').onclick = () => goTo(browseDir,fileOffset);
let projectSearchView=null;
const searchKinds={all:'matchAll',text:'matchText',name:'matchName'};
function validProjectSearch(view) {
  return view && view===projectSearchView && $('projectSearch').open && mode==='chat' &&
    screen===view.screen && selected===view.thread && scope===view.scope && draft()===view.draft &&
    view.draft.rootId===view.rootId && rootById(view.rootId) && underMention(view.dir,view.draft.dir);
}
function clearSearchResults() {
  $('searchRows').replaceChildren();
  write('searchReport','');
  $('searchGo').disabled=false;
  if(projectSearchView) projectSearchView.ticket++;
}
function clearProjectSearch() {
  projectSearchView=null;
  clearSearchResults();
  $('searchWord').value='';
  write('searchFolder','');
}
function setSearchKind(kind) {
  if (!validProjectSearch(projectSearchView)) return;
  clearSearchResults();
  projectSearchView.kind=kind;
  for (const [k,id] of Object.entries(searchKinds)) $(id).setAttribute('aria-pressed',String(k===kind));
}
function openProjectSearch() {
  if (mode!=='chat'||first||!online||!snapshot.ready||mention||selected&&!current) return;
  const d=draft(), root=rootById(d.rootId), browsing=$('browser').open;
  const dir=browsing?browseDir:d.dir;
  if (!root||browsing&&browseRoot!==root.id||!underMention(dir,d.dir)) return;
  clearProjectSearch();
  projectSearchView={draft:d,rootId:root.id,dir,thread:selected,screen,scope,ticket:0};
  show('projectSearch');
  setSearchKind('all');
  write('searchFolder',[root.name,dir].filter(Boolean).join(' / '));
  $('searchWord').value=browsing?$('fileQuery').value.slice(0,100):'';
  $('searchWord').focus?.();
}
function searchResult(view,ticket,row) {
  const a=make('a');
  a.href='/api/download?'+params({rootId:view.rootId,path:row.path});
  a.download=row.name;
  a.append(make('strong','',row.path),make('small','',row.line?'第 '+row.line+' 行':'文件名 · '+bytes(row.size)));
  if (row.line) a.append(make('code','',row.excerpt));
  globalThis.SxTransfer?.attach(a);
  if (row.line) a.setAttribute('aria-label','阅读 '+row.path+' 第 '+row.line+' 行');
  const preview=a.onclick;
  a.onclick=e=>{
    if (!validProjectSearch(view)||view.ticket!==ticket) return e.preventDefault();
    if (row.line) {
      e.preventDefault();
      return openSourceReader(view.rootId,row.path,row.line,row.sha256);
    }
    preview?.(e);
  };
  return a;
}
$('deepSearch').onclick=openProjectSearch;
$('searchWord').oninput=clearSearchResults;
$('projectSearch').addEventListener('close',()=>{if (!$('projectSearch').open) clearProjectSearch();});
for (const [kind,id] of Object.entries(searchKinds)) $(id).onclick=()=>setSearchKind(kind);
$('searchProjectForm').onsubmit=async e=>{
  e.preventDefault();
  const view=projectSearchView, word=$('searchWord').value.trim();
  if (!word||!validProjectSearch(view)||$('searchGo').disabled) return;
  clearSearchResults();
  const {rootId,dir,ticket,kind}=view;
  $('searchGo').disabled=true;
  write('searchReport','正在电脑上搜索…');
  const valid=()=>validProjectSearch(view)&&ticket===view.ticket;
  try {
    const result=await api('search',{rootId,dir,word,kind,thread:view.thread});
    if (!valid()) return;
    $('searchRows').replaceChildren(...result.hits.map(row=>searchResult(view,ticket,row)));
    $('searchRows').scrollTop=0;
    write('searchReport','找到 '+result.hits.length+' 项 · 检查 '+result.files+' 个文件'+
      (result.skipped?' · 跳过 '+result.skipped+' 项':'')+(result.limited?' · 已达限制，请缩小范围':''));
  } catch(err) {
    if (!valid()) return;
    if (err.status===401) return notifyError(err);
    write('searchReport',err.message);
  } finally {if (valid()) $('searchGo').disabled=false;}
};
let sourceView=null;
function canReadSource(rootId,path) {
  if (mode!=='chat'||first||!rootById(rootId)||selected&&!current) return false;
  const d=draft();
  return d.rootId===rootId&&underMention(path,d.dir)&&path!==d.dir;
}
function sourceValid(s) {
  return s&&s===sourceView&&$('sourceReader').open&&scope===s.scope&&screen===s.screen&&
    selected===s.thread&&canReadSource(s.rootId,s.path)&&draft()===s.draft&&s.dir===s.draft.dir;
}
function clearSourceReader() {
  sourceView=null;
  $('sourceLines').replaceChildren();
  $('lineJump').value='';
  for (const id of ['sourcePath','lineHint','linePosition','lineQuote']) write(id,'');
}
function openSourceReader(rootId,path,line,sha256) {
  if (!canReadSource(rootId,path)) return;
  clearSourceReader();
  const d=draft(),dir=d.dir;
  sourceView={rootId,path,dir,scope,screen,thread:selected,draft:d,sha256,from:0,to:0};
  write('sourcePath',dir?path.slice(dir.length+1):path);
  show('sourceReader');
  return loadSource(line);
}
function updateSource(s,message='') {
  const blocked=s.busy||!s.page||s.changed;
  const {first=0,total=0,lines=[]}=s.page||{};
  const start=Math.min(s.from,s.to||s.from), end=Math.max(s.from,s.to);
  $('lineJump').disabled=$('lineGo').disabled=!!blocked;
  $('linePrev').disabled=!!blocked||first<=1;
  $('lineNext').disabled=!!blocked||first+lines.length>total;
  visible('lineActions',!snapshot.readOnly);
  $('lineClear').disabled=!!blocked||!start;
  $('lineQuote').disabled=!!blocked||!start||!editableDraft()||end-start>=60;
  write('lineQuote',start?'引用 '+(end-start+1)+' 行到草稿':'加入草稿');
  for (const row of $('sourceLines').children) {
    if (!snapshot.readOnly) row.setAttribute('aria-pressed',String(start>0&&row.number>=start&&row.number<=end));
  }
  write('lineHint',message||(snapshot.readOnly?'只读设备可翻页查看。':
    !start?'点一行选择起点，再点另一行选择终点。可跨页，最多 60 行。':
    end-start>=60?'所选范围超过 60 行，请重新选择。':
    s.to?'已选第 '+start+'–'+end+' 行。再点一行重新选择。':'已选第 '+start+' 行。点另一行扩展范围。'));
}
async function readSource(s,range,apply) {
  if (!sourceValid(s)||s.busy||s.changed) return;
  const {rootId,path,dir,thread,sha256}=s;
  s.busy=true;
  updateSource(s,range.to?'正在核对文件版本…':'正在读取…');
  try {
    const data=await api('source',{rootId,path,dir,thread,sha256,...range});
    if (!sourceValid(s)) return;
    s.busy=false;
    const message=apply(data);
    if (sourceValid(s)) updateSource(s,message);
  } catch(err) {
    if (!sourceValid(s)) return;
    s.busy=false;
    if (err.status===401) return notifyError(err);
    if ([403,404,409].includes(err.status)) {
      s.changed=true;
      $('sourceLines').replaceChildren();
      write('linePosition','');
    }
    updateSource(s,err.message);
  }
}
function loadSource(line) {
  const s=sourceView;
  if (!sourceValid(s)||!Number.isSafeInteger(line)||line<1||line>(s.page?.total??Infinity)) return;
  return readSource(s,{line},page=>{
    const {lines,first,total,sha256}=page;
    s.page=page;
    s.sha256=sha256;
    $('lineJump').value=String(line);
    $('lineJump').max=String(total);
    write('linePosition','第 '+first+'–'+(first+lines.length-1)+' 行 · 共 '+total+' 行');
    const rows=lines.map((text,i)=>{
      const number=first+i;
      const node=make(snapshot.readOnly?'div':'button',number===line?'lineTarget':'');
      node.number=number;
      node.append(make('span','',String(number)),make('code','',text));
      if (!snapshot.readOnly) node.onclick=()=>{
        if (!sourceValid(s)||s.page!==page||s.busy||s.changed||snapshot.readOnly) return;
        if (s.from&&!s.to) s.to=number;
        else {s.from=number;s.to=0;}
        updateSource(s);
      };
      return node;
    });
    $('sourceLines').replaceChildren(...rows);
    rows[line-first].scrollIntoView?.({block:'center'});
  });
}
$('linePrev').onclick=()=>{if (sourceView?.page) return loadSource(Math.max(1,sourceView.page.first-60));};
$('lineNext').onclick=()=>{
  const p=sourceView?.page;
  if (p) return loadSource(p.first+p.lines.length);
};
$('lineForm').onsubmit=e=>{e.preventDefault();return loadSource(Number($('lineJump').value));};
$('lineClear').onclick=()=>{
  const s=sourceView;
  if (!sourceValid(s)||s.busy||s.changed) return;
  s.from=s.to=0;
  updateSource(s);
};
$('lineQuote').onclick=()=>{
  const s=sourceView;
  if (!sourceValid(s)||!s.from||!editableDraft()||$('lineQuote').disabled) return;
  const line=Math.min(s.from,s.to||s.from),to=Math.max(s.from,s.to), before=$('prompt').value;
  return readSource(s,{line,to},({lines})=>{
    if (!editableDraft()||$('prompt').value!==before) return '草稿已变化，请核对后再引用。';
    const path=s.dir?s.path.slice(s.dir.length+1):s.path;
    const note='引用 '+path+':'+line+(to===line?'':'-'+to)+'\n'+lines.map(text=>'> '+text).join('\n');
    if (note.length+before.length+(before&&!before.endsWith('\n')?1:0)>16000) return '草稿超过 16000 字符，请减少引用行数。';
    closeDialogs();
    appendPrompt(note);
  });
};
$('sourceReader').addEventListener('close',()=>{if (!$('sourceReader').open) clearSourceReader();});
$('useDir').onclick = () => {
  const d = draft();
  if (mention || snapshot.readOnly || selected || d.posting || uploading(d) || !rootById(browseRoot)) return;
  const changing = browseRoot !== d.rootId || browseDir !== d.dir;
  if (changing && d.rootId !== browseRoot && savedProjects.has(browseRoot)) {
    return toast('此项目已有未发草稿，请在项目工作台打开。');
  }
  if (changing && (d.text || d.files.length)) {
    if (!confirm('更换工作目录会清空未发送的文字和附件。确定更换吗？')) return;
    d.files = []; d.text = ''; setDraft(''); renderAttachments();
  }
  if (d.rootId !== browseRoot) Object.assign(d,projectDefault(browseRoot));
  d.rootId = browseRoot; d.dir = browseDir;
  saveDrafts();
  $('browser').close(); controls();
};

document.addEventListener('visibilitychange',() => {
  if (document.hidden) { interruptSpeech(); pauseReading(); return; }
  if (posting) return;
  if (mode === 'chat') verifyReturn();
  if (mode === 'waiting') { clearTimeout(timer); checkSession(); }
});
window.addEventListener('offline', () => {
  if (mode !== 'chat') return;
  retries++; pauseReading();
});
window.addEventListener('online', () => {
  if (mode === 'chat') verifyReturn();
  else if (mode === 'boot') { clearTimeout(timer); checkSession(); }
});
window.addEventListener('pagehide',pauseReading);
window.addEventListener('pageshow', e => { if (e.persisted) verifyReturn(); });
navigator.connection?.addEventListener?.('change',verifyReturn);

// iPhone Safari does not always reduce 100dvh when the soft keyboard opens.
if (window.visualViewport && phone) {
  const viewport = window.visualViewport;
  const sync = () => {
    if (viewport.scale !== 1) return;
    const pinned = nearBottom();
    document.documentElement.style.setProperty('--chat-height',Math.round(viewport.height)+'px');
    if (findState) requestAnimationFrame(focusFindHit);
    else if (mode === 'chat' && pinned && selected) requestAnimationFrame(end);
  };
  viewport.addEventListener('resize',sync);
  window.addEventListener('pageshow',sync);
  sync();
}

(function boot() {
  const code = new URLSearchParams(location.hash.slice(1)).get('pair');
  if (location.hash) history.replaceState(null,'',location.pathname + location.search);
  if (code) pair(code);
  else checkSession();
})();
