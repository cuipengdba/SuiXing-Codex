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

// Simulate one running task awaiting input without issuing a second /api/send.
export function createWorkerFixture(thread){
  let question=null,submissions=0,accepted=false;
  const change={id:'fixture-patch',kind:'update',path:'demo-a.txt',available:true,
    stats:{added:2,removed:2,sections:2}};
  const first='@@ -2 +2 @@\n-first\n+second\n';
  const diff={...change,text:first+'@@ -21 +22 @@\n-before\n+after\n',pages:[0],nextOffset:null,
    hunks:[{offset:0,before:2,after:2},{offset:first.length,before:21,after:22}]};
  return {
    state(sent){
      const row=question?{...thread,status:'approval'}:thread;
      return {threads:sent?[row]:[],activeIds:question?[thread.id]:[]};
    },
    detail(){
      if(!question)return {changes:[change]};
      return {status:'approval',control:{mode:'local',canSend:false,canAnswer:true,canApprove:false,canStop:true},
        activity:{
          plan:[{text:'检查项目',status:'completed'},{text:'生成报告',status:'inProgress'}],
          usage:{used:1024,capacity:4096},
          actions:[{type:'commandExecution',status:'completed',durationMs:1200}]
        },question};
    },
    async request(key,req){
      if(key==='/api/diff'){
        const params=new URL(req.url,'http://127.0.0.1').searchParams;
        return req.method==='GET'&&params.get('id')===thread.id&&params.get('changeId')===change.id&&
          params.get('offset')==='0'?diff:{ok:false};
      }
      if(key==='/fixture-worker'){
        if(req.method==='POST'&&!question&&!submissions){
          question={id:'batch',expires:Date.now()+300000,items:[
            {header:'范围',text:'选择报告类型',free:true,options:[
              {label:'完整报告',description:'列出明细'},{label:'摘要',description:'只列重点'}
            ]},
            {header:'说明',text:'需要强调什么？',free:true,options:[]}
          ]};
        }
        return {waiting:!!question,submissions,accepted};
      }
      submissions++;
      if(req.method!=='POST'||!question)return {ok:false};
      let body='';for await(const chunk of req)body+=chunk;
      const data=JSON.parse(body);
      accepted=data.id===thread.id&&data.questionId===question.id&&!data.cancel&&
        JSON.stringify(data.answers)===JSON.stringify([1,'强调交付日期']);
      question=null;
      return {ok:accepted};
    }
  };
}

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
  await verifyTaskInput({id,wait,log,check,input});
  await verifyProjectTools({id,wait,log,check,input,dismiss});
  id('openHub').click();
  id('hubProjects').click();
  check(id('projectsPanel').open&&id('projectChoice').value==='default'&&
    id('projectThreads').querySelector('button'),'project workspace');
  check(id('projectsPanel').scrollWidth<=id('projectsPanel').clientWidth+1,'project width');
  id('projectBoard').click();
  check(id('taskBoard').open&&id('boardRoot').value==='default','project board filter');
  dismiss('taskBoard');
  await log('Project workspace, recent conversation and task filter verified');
  check(document.documentElement.scrollWidth<=innerWidth+1,'task controls overflow');
}

async function verifyTaskInput({id,wait,log,check,input}){
  input('prompt','/edit');
  check(!id('slashBox').hidden&&id('shortcut-edit')&&id('send').disabled,'editor command without send');
  id('shortcut-edit').click();
  check(id('draftEditor').open&&id('slashBox').hidden&&!id('prompt').value,'editor from slash command');
  input('editorText','检查\n交付');
  id('editorText').setSelectionRange(0,id('editorText').value.length);
  id('insertChecklist').click();
  id('editorApply').click();
  const checklist='- [ ] 检查\n- [ ] 交付';
  check(!id('draftEditor').open&&id('prompt').value===checklist,'checklist applied to draft');
  id('expandPrompt').click();
  check(id('draftEditor').open&&id('editorText').value===checklist,'reopen expanded draft');
  input('editorText','不要保留');
  id('editorCancel').click();
  await wait(()=>!id('draftEditor').open&&!id('editorText').value,'dismiss expanded editor');
  check(id('prompt').value===checklist,'cancel kept prior draft');
  await log('Slash command and expanded draft editing, checklist and cancellation verified');

  const start=await (await fetch('/fixture-worker',{method:'POST'})).json();
  check(start.waiting&&start.submissions===0,'start task awaiting input');
  id('syncNow').click();
  await wait(()=>!id('openQuestions').hidden&&!id('liveActivity').hidden,'worker activity and questions');
  id('liveHeading').click();
  const title=id('liveHeading').textContent;
  check(id('liveActivity').open&&title.includes('1/2')&&title.includes('25%'),'plan progress and context usage');
  check(id('liveSteps').children.length===2&&id('liveSteps').textContent.includes('生成报告')&&
    id('liveTools').textContent.includes('执行命令')&&id('liveTools').textContent.includes('已完成'),'plan steps and tool status');
  check(id('approval').hidden&&id('allow').disabled&&id('send').disabled,'questions separate from approvals');
  id('openQuestions').click();
  const fields=id('askFields').querySelectorAll('fieldset');
  check(id('questionSheet').open&&fields.length===2&&id('answerQuestions').disabled&&
    !id('askFields').querySelector('[aria-pressed="true"]'),'no default answers');
  check(id('questionSheet').scrollWidth<=id('questionSheet').clientWidth+1,'question sheet width');
  const summary=fields[0].querySelectorAll('button')[1];
  summary.click();
  check(summary.getAttribute('aria-pressed')==='true'&&id('answerQuestions').disabled,'missing second answer');
  const area=fields[1].querySelector('textarea');
  area.value='强调交付日期';
  area.dispatchEvent(new Event('input',{bubbles:true}));
  check(!id('answerQuestions').disabled,'complete answers');
  id('answerQuestions').click();
  await wait(()=>id('openQuestions').hidden&&id('liveActivity').hidden&&!id('send').disabled,'return to idle');
  const result=await (await fetch('/fixture-worker')).json();
  check(result.accepted&&result.submissions===1&&!result.waiting,'single ordered answer submission');
  check(!id('questionSheet').open&&!id('askFields').childElementCount&&!area.value,'clear submitted answers');
  const saved=sessionStorage.getItem('sx.drafts.v2');
  check(id('prompt').value===checklist&&saved?.includes('交付')&&!saved.includes('强调交付日期'),'answer isolated from draft');
  input('prompt','');
  await log('Worker plan, context usage, tool status, choice and free-text submission verified');
}

async function verifyProjectTools({id,wait,log,check,input,dismiss}){
  const draft='检查 @demo-a';
  const saved=()=>JSON.parse(sessionStorage.getItem('sx.drafts.v2'));
  const list=()=>id('entries').querySelectorAll('.entryBtn');
  input('prompt',draft);
  check(!id('mentionOffer').hidden,'file reference offered');
  id('mentionPick').click();
  await wait(()=>id('browser').open&&list().length===1,'mention filter');
  check(id('root').disabled&&id('up').disabled&&id('useDir').hidden&&
    id('fileQuery').value==='demo-a','mention restricted directory');
  id('doneFiles').click();
  await wait(()=>!id('browser').open&&!list().length,'close mention browser');
  check(id('prompt').value===draft&&!id('attachments').childElementCount,'mention cancel kept input');
  id('mentionPick').click();
  await wait(()=>id('browser').open&&list().length===1,'retry file reference');
  list()[0].click();
  const withFile='检查 @demo-a.txt ';
  check(!id('browser').open&&id('prompt').value===withFile&&id('attachments').childElementCount===1,
    'relative reference and attachment');
  id('attachments').querySelector('button').click();
  check(!id('attachments').childElementCount&&id('prompt').value===withFile,'detach kept editable name');
  input('prompt','审阅示例');
  await wait(()=>id('changedFiles').querySelector('button'),'changed file');
  id('changedFiles').querySelector('button').click();
  await wait(()=>id('review').open&&id('diffJump').options.length===3,'hunk directory');
  check(id('diffStats').textContent.includes('+2')&&id('diffStats').textContent.includes('−2'),'diff summary');
  input('diffJump',id('diffJump').options[2].value,'change');
  const line=id('diffBody').querySelector('button.diffAdd[data-number="22"]');
  check(id('diffBody').querySelector('.hunkFocus')&&line,'selected hunk and numbered line');
  line.click();
  input('diffComment','请补充说明');
  id('addComment').click();
  const note=id('prompt').value;
  check(!id('review').open&&note.startsWith('审阅示例\n')&&note.includes('demo-a.txt')&&
    note.includes('22')&&note.endsWith('请补充说明'),'review appends to draft');
  await log('Scoped file mention, cancellation, attachment and line-specific review draft verified');

  const chooseDefault=(model,effort)=>{
    id('settings').click();
    input('model',model,'change');
    input('effort',effort,'change');
    if(id('saveDefault').getAttribute('aria-checked')!=='true')id('saveDefault').click();
    id('preferences').requestSubmit();
  };
  chooseDefault('example','high');
  await wait(()=>!id('models').open&&saved().projectModels.some(m=>m.rootId==='default'&&
    m.model==='example'&&m.effort==='high'),'save project model');
  chooseDefault('','');
  await wait(()=>!id('models').open&&!saved().projectModels.length,'clear project model');
  id('openHub').click();
  // Only inspect the action. Never accept a confirmation or invoke /api/fork.
  check(id('hub').open&&!id('hubFork').hidden&&!id('hubFork').disabled,'idle fork entry');
  id('hubTabs').click();
  const pin=()=>id('tabRows').querySelector('button[aria-pressed]');
  await wait(()=>id('chatTabs').open&&pin(),'tab manager');
  check(pin().getAttribute('aria-pressed')==='false','initial tab pin');
  pin().click();
  check(pin().getAttribute('aria-pressed')==='true'&&saved().openChats.some(t=>t.id==='sample'&&t.pin),'pin current tab');
  pin().click();
  dismiss('chatTabs');
  check(id('prompt').value===note&&!saved().openChats.some(t=>t.pin),'tab actions keep draft');
  input('prompt','');
  check(saved().selected==='sample'&&!id('prompt').value&&!id('attachments').childElementCount&&
    !document.querySelector('dialog[open]'),'restore clean sample conversation');
  await log('Project model preference, idle fork entry and reversible tab pin verified');
}
