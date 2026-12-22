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

// Activate this fixture explicitly after the interrupted-response test. Never
// touch its accepted request, counters, or receipts during the retry sequence.
const handoffText='接着电脑上的原对话继续核对';
function handoffFixture(thread){
  let phase='inactive',attempts=0,busyRead=false,firstRequest='';
  const state=()=>({phase,attempts,busyRead});
  return {
    get active(){return phase!=='inactive'&&phase!=='reset';},
    control(req){
      const action=new URL(req.url,'http://127.0.0.1').searchParams.get('action');
      if(req.method==='POST'){
        if(action==='start'&&phase==='inactive')phase='ready';
        else if(action==='release'&&phase==='busy'&&busyRead&&attempts===1)phase='released';
        else if(action==='reset'&&phase==='accepted'&&attempts===2)phase='reset';
        else phase='invalid';
      }
      return state();
    },
    detail(req){
      if(!this.active)return {};
      if(new URL(req.url,'http://127.0.0.1').searchParams.get('id')!==thread.id)phase='invalid';
      const writerBusy=phase==='busy';
      if(writerBusy)busyRead=true;
      const note=writerBusy?'电脑占用，释放后可重试。':'原对话接续演示';
      return {source:'desktop',revision:phase==='ready'?'original':'refreshed',
        control:{mode:'ready',source:'history',canSend:true,writerBusy,note},
        ...(phase==='accepted'?{messages:[...messages,{role:'user',text:handoffText},
          {role:'assistant',text:'原对话接续成功。'}]}:{})};
    },
    async send(req){
      let body='';for await(const chunk of req)body+=chunk;
      const data=JSON.parse(body);
      attempts++;
      const scoped=req.method==='POST'&&data.id===thread.id&&data.id==='sample'&&data.text===handoffText&&
        data.requestId&&data.attachments?.length===0;
      if(scoped&&attempts===1&&phase==='ready'&&data.revision==='original'){
        firstRequest=data.requestId;
        phase='busy';
        return {status:423,data:{ok:false,error:'电脑占用，原文保留。'}};
      }
      if(scoped&&attempts===2&&phase==='released'&&busyRead&&data.revision==='refreshed'&&data.requestId!==firstRequest){
        phase='accepted';
        return {status:200,data:{id:thread.id,status:'accepted',requestId:data.requestId}};
      }
      phase='invalid';
      return {status:400,data:{ok:false,error:'原对话请求不符合预期。'}};
    }
  };
}

// Simulate one running task awaiting input without issuing a second /api/send.
export function createWorkerFixture(thread){
  let question=null,submissions=0,accepted=false;
  const change={id:'fixture-patch',kind:'update',path:'demo-a.txt',available:true,
    stats:{added:2,removed:2,sections:2}};
  const first='@@ -2 +2 @@\n-first\n+second\n';
  const diff={...change,text:first+'@@ -21 +22 @@\n-before\n+after\n',pages:[0],nextOffset:null,
    hunks:[{offset:0,before:2,after:2},{offset:first.length,before:21,after:22}]};
  return {
    handoff:handoffFixture(thread),
    state(sent){
      const row=question?{...thread,status:'approval',decision:'answer'}:thread;
      return {appVersion:'4.0.0',threads:sent?[row]:[],activeIds:question?[thread.id]:[]};
    },
    detail(){
      if(!question)return {changes:[change],timeline:{events:[
        {at:thread.updatedAt-1200,label:'任务开始'},{at:thread.updatedAt,label:'任务完成'}
      ]}};
      return {status:'approval',control:{mode:'local',canSend:false,canAnswer:true,canApprove:false,canStop:true},
        activity:{
          plan:[{text:'检查项目',status:'completed'},{text:'生成报告',status:'inProgress'}],
          usage:{used:1024,capacity:4096},
          actions:[{type:'commandExecution',status:'completed',durationMs:1200}]
        },question};
    },
    async request(key,req){
      if(key==='/api/search'||key==='/api/source'){
        if(req.method!=='POST')return {ok:false};
        let body='';for await(const chunk of req)body+=chunk;
        const data=JSON.parse(body);
        const path='src/demo.ts',sha256='a'.repeat(64);
        if(data.rootId!=='default'||data.dir!==''||data.thread!==thread.id)return {ok:false};
        if(key==='/api/search'){
          if(data.kind!=='text'||data.word!=='核对示例')return {ok:false};
          return {files:1,skipped:0,limited:false,
            hits:[{name:'demo.ts',path,sha256,size:765,line:59,excerpt:'// 核对示例'}]};
        }
        if(data.path!==path||data.sha256!==sha256)return {ok:false};
        const lines=Array.from({length:64},(_,i)=>'// 示例行 '+(i+1));
        lines[58]='// 核对示例';
        if(data.to!==undefined)return data.line===59&&data.to===61?{lines:lines.slice(58,61)}:{ok:false};
        const first=data.line===59?1:data.line===61?61:0;
        return first?{sha256,first,total:lines.length,lines:lines.slice(first-1,first+59)}:{ok:false};
      }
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
  await verifySourceReader({id,wait,log,check,input});
  await verifyHandoff({id,wait,log,check,input});
  await verifyAdditionalTools({id,wait,log,check,input,dismiss});
  id('openHub').click();id('hubStation').click();
  check(id('station').open&&id('stationRows').querySelector('.navGroup button'),'station recent items');
  check(id('station').scrollWidth<=id('station').clientWidth+1,'station narrow width');
  input('stationQuery','任务总览');
  const board=id('stationRows').querySelector('.navActions button');
  check(board&&board.textContent.includes('任务总览'),'station filtered actions');
  board.click();check(id('taskBoard').open&&!id('station').open,'station navigation');
  dismiss('taskBoard');
  await log('V4 action search and navigation verified');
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
  check(!id('attention').hidden&&id('attentionCount').textContent==='1','one pending inbox item');
  id('attention').click();
  input('inboxRoot','default','change');
  const item=id('inboxRows').querySelector('button');
  check(id('inbox').open&&item?.textContent.includes('待回答')&&id('inboxAll').disabled,'inbox preserves pending requests');
  check(id('inbox').scrollWidth<=id('inbox').clientWidth+1,'inbox width');
  item.click();
  await wait(()=>!id('inbox').open&&!id('openQuestions').hidden,'return to waiting conversation');
  check(id('prompt').value===checklist,'pending item kept original draft');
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
  id('openHub').click();
  id('hubInbox').click();
  await wait(()=>id('inbox').open&&id('inboxRows').textContent.includes('有新结果'),'completion in inbox');
  id('inboxAll').click();
  check(id('inboxAll').disabled&&!id('inboxRows').childElementCount&&id('attention').hidden,'mark result as read');
  id('inbox').querySelector('[data-dismiss]').click();
  check(id('prompt').value===checklist,'inbox dismissal kept draft');
  await log('Action inbox, pending question navigation and mark completed result as read verified');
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
  id('holdComment').click();
  check(!id('showBatch').hidden&&id('prompt').value==='审阅示例','stage without changing draft');
  id('showBatch').click();
  check(id('batchPanel').open&&id('batchRows').textContent.includes('请补充说明')&&!id('applyBatch').disabled,'staged comment');
  id('applyBatch').click();
  const note=id('prompt').value;
  check(!id('review').open&&note.startsWith('审阅示例\n')&&note.includes('demo-a.txt')&&
    note.includes('22')&&note.endsWith('请补充说明'),'review appends to draft');
  await log('Scoped file mention, cancellation, attachment and staged review draft verified');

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

async function verifySourceReader({id,wait,log,check,input}){
  const draft='待核对';
  input('prompt',draft);
  id('project').click();
  await wait(()=>id('browser').open&&!id('deepSearch').hidden&&id('entries').childElementCount,'file search entry');
  id('deepSearch').click();
  check(id('projectSearch').open,'project search dialog');
  id('matchText').click();
  input('searchWord','核对示例');
  id('searchProjectForm').requestSubmit();
  const hit=()=>id('searchRows').querySelector('a');
  await wait(()=>hit()?.textContent.includes('第 59 行'),'scoped search hit');
  check(hit().textContent.includes('src/demo.ts')&&hit().textContent.includes('// 核对示例'),'path and text excerpt');
  check(id('projectSearch').scrollWidth<=id('projectSearch').clientWidth+1,'search width');
  hit().click();
  const target=()=>id('sourceLines').querySelector('button.lineTarget');
  await wait(()=>id('sourceReader').open&&target()?.textContent.includes('核对示例'),'reader starts at hit');
  check(id('sourceReader').scrollWidth<=id('sourceReader').clientWidth+1,'source width');
  target().click();
  id('lineNext').click();
  await wait(()=>target()?.textContent.includes('示例行 61')&&!id('linePrev').disabled,'page forward');
  target().click();
  check(!id('lineQuote').disabled&&id('lineQuote').textContent.includes('3 行')&&
    id('prompt').value===draft,'cross-page selection before apply');
  id('lineQuote').click();
  await wait(()=>!document.querySelector('dialog[open]')&&!id('sourceLines').childElementCount&&
    !id('searchRows').childElementCount,'close reader and clear results');
  check(id('prompt').value===draft+'\n引用 src/demo.ts:59-61\n> // 核对示例\n> // 示例行 60\n> // 示例行 61','exact scoped quote');
  input('prompt','');
  check(JSON.parse(sessionStorage.getItem('sx.drafts.v2')).selected==='sample'&&!id('attachments').childElementCount&&
    !id('prompt').value&&!document.querySelector('dialog[open]'),'restore clean sample after quote');
  await log('Project content search, line focus and cross-page code quotation verified');
}

async function verifyHandoff({id,wait,log,check,input}){
  const control=async action=>(await fetch('/fixture-handoff?action='+action,{method:'POST'})).json();
  const counts=async()=>(await fetch('/counts')).json();
  const cache=()=>JSON.parse(sessionStorage.getItem('sx.drafts.v2'));
  const original=await counts();
  check(original.attempts===1&&original.receipts>0&&cache().selected==='sample','initial interrupted send resolved once');
  check((await control('start')).phase==='ready','arm synthetic desktop writer');
  id('syncNow').click();
  await wait(()=>id('desktopHint').textContent==='原对话接续演示'&&!id('prompt').readOnly,'synchronized desktop thread');
  input('prompt',handoffText);
  check(!id('send').disabled,'send to original enabled');
  id('send').click();
  await wait(()=>id('controlBadge').textContent==='原对话占用'&&!id('continueBranch').hidden&&!id('send').disabled,
    'HTTP 423 writer status after refresh');
  const saved=cache().entries.find(d=>d.id==='sample');
  check(cache().selected==='sample'&&saved?.text===handoffText&&!saved.pending&&
    id('receipt').hidden&&id('prompt').value===handoffText,'rejected send kept the original draft without a queued retry');
  const released=await control('release');
  check(released.phase==='released'&&released.attempts===1&&released.busyRead,'no auto-send before explicit retry');
  id('send').click();
  await wait(()=>id('messages').textContent.includes('原对话接续成功。')&&id('continueBranch').hidden&&
    !id('prompt').value&&!id('prompt').readOnly,'same thread accepted retry with refreshed revision');
  const done=await control('reset');
  check(done.phase==='reset'&&done.attempts===2,'one rejection and one accepted follow-up');
  id('syncNow').click();
  await wait(()=>!id('messages').textContent.includes('原对话接续成功。')&&id('messages').textContent.includes('模拟回答')&&
    !id('prompt').readOnly,'restore sample thread');
  const after=await counts();
  check(after.attempts===original.attempts&&after.receipts===original.receipts,'original receipt and attempt counts unchanged');
  check(cache().selected==='sample'&&!cache().entries.some(d=>d.id==='sample'&&(d.text||d.pending))&&
    !id('prompt').value&&!id('attachments').childElementCount&&!document.querySelector('dialog[open]'),'clean sample after retry');
  await log('HTTP 423 kept the desktop draft. Manual retry used the exact original thread and refreshed revision');
}

async function verifyAdditionalTools({id,wait,log,check,input,dismiss}){
  const hub=name=>{id('openHub').click();id(name).click();};
  id('openHub').click();
  check(!id('phoneVersion').hidden&&id('phoneVersion').textContent==='v4.0.0','synthetic service version');
  id('hubTimeline').click();
  check(id('traceSheet').open&&id('traceRows').childElementCount===2&&
    id('traceRows').firstElementChild.textContent.includes('任务完成'),'latest timeline event first');
  dismiss('traceSheet');
  hub('hubParallel');
  check(id('parallelPanel').open&&!id('parallelSetup').hidden,'parallel setup');
  input('parallelText','比较两个方案');
  for(const side of ['A','B'])input('parallelRoot'+side,'default','change');
  check(id('parallelStart').disabled,'no parallel run in the same folder');
  dismiss('parallelPanel');
  hub('hubCompare');
  check(id('comparePanel').open&&id('compareThreadA').value==='sample'&&id('compareRead').disabled,'comparison without second thread');
  dismiss('comparePanel');
  await log('Service version, newest-first task timeline and parallel and comparison entry guards verified');

  id('add').click();
  let intercepted=false;
  id('markInput').addEventListener('click',event=>{event.preventDefault();intercepted=true;},{once:true});
  id('markImage').click();
  check(intercepted&&id('markInput').accept.includes('image/png'),'screenshot entry without native picker');
  id('markInput').dispatchEvent(new Event('cancel'));
  dismiss('picker');
  hub('hubTalk');
  check(id('talkPanel').open&&id('talkAnswer').textContent.includes('模拟回答')&&
    !id('talkDraft').readOnly&&id('talkMic').getAttribute('aria-pressed')==='false','silent voice focus view');
  input('talkDraft','只保留到草稿');
  check(id('prompt').value==='只保留到草稿'&&!id('talkSend').disabled,'shared keyboard draft');
  dismiss('talkPanel');
  await wait(()=>!id('talkDraft').value&&!id('talkAnswer').textContent,'clear focus panel');
  check(id('prompt').value==='只保留到草稿','keyboard draft retained');
  input('prompt','');
  check(JSON.parse(sessionStorage.getItem('sx.drafts.v2')).selected==='sample'&&!id('attachments').childElementCount&&
    !id('prompt').value&&!document.querySelector('dialog[open]'),'clean sample after tool previews');
  await log('Screenshot picker intercepted and cancelled. Voice focus keyboard draft verified without audio');
}
