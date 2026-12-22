// Shared by both loopback emulators. No real identifiers, audio, clipboard,
// filesystem writes or network requests beyond the disposable fixture.
export const messages = [
  {role:'user', text:'上轮问题'},
  {role:'assistant', text:'上轮结果。'},
  {role:'user', text:'本轮问题'},
  {role:'status', text:'状态仅供查看'},
  {role:'assistant', text:'## 模拟回答\n草稿已恢复。文件可以预览。\n~~~html\n<b>demo</b>\n~~~'}
];
export const entries = [
  ['demo-a.txt',8],['demo-z.md',80],['demo.png',20],['other.txt',50]
].map(([name,size])=>({name,path:name,isDir:false,size}));

export async function verifyMobile({id,wait,log}){
  const check=(condition,label)=>{if(!condition)throw Error(label)};
  const input=(name,value,event='input')=>{
    id(name).value=value;
    id(name).dispatchEvent(new Event(event,{bubbles:true}));
  };
  const dismiss=name=>id(name).querySelector('[data-dismiss]').click();
  const preview=document.querySelector('dialog.transfer[open]');
  if(preview){
    preview.querySelector('.sxLink').click();
    await wait(()=>!preview.isConnected,'close preview');
  }
  await wait(()=>!id('prompt').readOnly&&!id('add').disabled,'editable after receipt');
  const draft='未发送的演示草稿';
  input('prompt',draft);
  const latest=id('messages').lastElementChild;
  const code=latest.querySelector('pre');
  check(code?.textContent==='<b>demo</b>'&&!code.querySelector('b'),'literal code');
  const wrap=latest.querySelector('.codeToolbar button[aria-pressed]');
  wrap.click();
  check(code.classList.contains('wrapCode'),'code wrap');
  wrap.click();

  id('findToggle').click();
  input('findText','问题');
  const found=()=>id('messages').querySelector('[data-found="true"] mark');
  check(found()?.textContent==='问题'&&found().parentElement.textContent.includes('本轮'),'recent search hit');
  id('findPrev').click();
  check(found()?.parentElement.textContent.includes('上轮'),'previous search hit');
  id('findClear').click();
  id('findQuestions').click();
  check(id('messages').querySelector('.user[data-found="true"]')&&!id('findNext').disabled,'question list');
  id('findClose').click();
  check(!found()&&id('findBar').hidden&&id('prompt').value===draft,'close search');
  await log('Literal code, wrapping, search and question navigation verified');

  latest.querySelector('.quoteAnswer').click();
  check(id('prompt').value.startsWith(draft+'\n> ## 模拟回答'),'quote appends to draft');
  id('queueToggle').click();
  await wait(()=>id('queueSheet').open&&id('enqueueDraft').textContent.includes('模拟回答'),'quote in queued draft');
  dismiss('queueSheet');
  check(id('prompt').value.includes('> ## 模拟回答'),'queue cancel preserves quote');
  // Quotes are editable text. Remove it and close the recipe picker without submitting.
  input('prompt',draft);
  id('add').click();
  id('useRecipe').click();
  check(id('recipes').open&&id('recipeRows').querySelector('button'),'recipe picker');
  dismiss('recipes');
  check(id('prompt').value===draft,'template cancellation');
  await log('Quote editing, queue cancellation and recipe dismissal verified');

  id('history').click();
  id('voiceSettings').click();
  check(id('autoRead').getAttribute('aria-checked')==='false','auto-read default');
  dismiss('voiceOptions');
  if(window.speechSynthesis&&window.SpeechSynthesisUtterance&&!document.hidden){
    latest.querySelector('.voicePick').click();
    check(id('readChoices').open&&id('readLines').childElementCount>=2,'silent segment picker');
    check(!id('readLines').textContent.includes('demo'),'code excluded from speech');
    dismiss('readChoices');
    await wait(()=>id('reader').hidden&&!id('readLines').childElementCount,'cancel silent picker');
    await log('Silent reading segment preview and dismissal verified');
  }else await log('Auto-read disabled. No visible speech-capable context for segment picker');

  id('exportOpen').click();
  const exported=()=>id('exportPreview').value;
  const checkPrivacy=()=>check(!exported().includes(draft)&&!exported().includes('状态仅供查看'),'export included draft or status');
  check(id('exportSheet').open&&id('exportMode').value==='summary','default handoff mode');
  check(exported().includes('本轮问题')&&exported().includes('模拟回答')&&!exported().includes('上轮'),'summary scope');
  checkPrivacy();
  input('exportMode','full','change');
  check(exported().includes('上轮问题')&&exported().includes('上轮结果')&&exported().includes('本轮问题'),'full scope');
  checkPrivacy();
  dismiss('exportSheet');
  await wait(()=>!exported(),'clear export preview');
  await log('Latest-turn and full handoff previews excluded unsent text and status');

  id('project').click();
  const names=()=>[...id('entries').querySelectorAll('.entry strong')].map(el=>el.textContent).join('|');
  await wait(()=>id('browser').open&&id('entries').childElementCount===entries.length,'sample files');
  input('fileQuery','DEMO');
  input('fileKind','doc','change');
  input('fileOrder','size','change');
  check(names()==='demo-z.md|demo-a.txt','combined document filter and size sort');
  input('fileKind','image','change');
  check(names()==='demo.png','image filter');
  id('doneFiles').click();
  await wait(()=>!id('fileQuery').value&&!id('entries').childElementCount,'reset file filter');
  check(id('prompt').value===draft&&!id('attachments').childElementCount,'browser changed draft');
  id('openHub').click();
  check(id('hub').open && !id('hubDraftSection').hidden && !id('hubExport').disabled,'hub draft and handoff');
  check(id('hub').scrollWidth<=id('hub').clientWidth+1,'hub width');
  id('hubBoard').click();
  check(id('taskBoard').open && id('boardFilters').childElementCount>0,'board from hub');
  dismiss('taskBoard');
  id('openHub').click();
  id('hubDisplay').click();
  check(id('displayOptions').open,'appearance from hub');
  id('displayDark').click();
  input('displaySize','19','change');
  check(document.documentElement.dataset.theme==='dark' && document.documentElement.dataset.messageSize==='19','theme and font size');
  id('displayLight').click();
  id('displaySave').click();
  check(!id('displayOptions').open && id('prompt').value===draft,'save display and keep draft');
  await log('Workspace, drafts, task board and display settings verified');
  input('prompt','');
  check(document.documentElement.scrollWidth<=innerWidth+1,'final page overflow');
  await log('Combined file filters, sorting, dismissal and draft isolation verified');
}
