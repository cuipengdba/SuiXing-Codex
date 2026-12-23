import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

const submissions=p=>p.requests.filter(r=>r.body);
async function desktop({confirm=true,reply}={}){
  const p=mockPage({confirm,search:'?thread=a',route({path,result,thread}){
    if(path!=='/api/desktop-answer')return;
    if(reply)return reply(result);
    delete thread.question;
    thread.control.canAnswer=false;
    thread.turnReport={phase:'running'};
    return result({ok:true});
  }});
  Object.assign(p.state,{desktopApproval:true,desktopRelay:true});
  Object.assign(p.thread,{title:'计划与交付',desktopBusy:true,status:'approval',decision:'answer',
    control:{mode:'desktop',canAnswer:true,canSend:false},
    turnReport:{phase:'question',desktop:{hint:'question',questions:[{title:'旧问题',options:[]}]}},
    question:{id:'phone-1',expires:Date.now()+180000,desktop:true,items:[
      {header:'主题',text:'选择 <主题>',options:[{label:'报告',description:'附摘要'},{label:'演示稿'}],free:true},
      {text:'补充说明',options:[],free:true},
      {text:'选择语言',multiple:true,options:[{label:'中文'},{label:'法语'},{label:'英语'}]}
    ]}});
  await settle();
  return p;
}

function fill(u){
  u.openQuestions.onclick();
  const [one,two,many]=u.askFields.children;
  one.children[1].onclick();
  const area=two.children.at(-1);
  area.value='回答内容';area.oninput();
  many.children[1].onclick();
  return area;
}

test('电脑答题区分历史提示和可提交的问题，单选、填空、多选均需手动操作并二次确认',async()=>{
  const p=await desktop(), u=p.ui;
  p.type('普通聊天草稿');
  assert(!u.jumpQuestion.hidden&&!u.openQuestions.hidden&&u.deskAwait.hidden);
  assert(!u.attention.hidden&&u.relayReadiness.hidden);
  assert.equal(u.askPreview.textContent,'选择 <主题>');
  assert(u.send.disabled&&u.allow.disabled);
  u.jumpQuestion.onclick();
  assert(u.questionSheet.open&&u.answerQuestions.disabled&&u.skipQuestions.hidden);
  assert.equal(u.skipQuestions.onclick,null);
  assert.match(u.askTarget.textContent,/计划与交付/);
  assert.match(u.askSafety.textContent,/答案可能写入 Codex 记录.*请勿填写密码.*审批仍需单独确认/);
  const [one,two,many]=u.askFields.children;
  assert.equal(one.children[1].getAttribute('aria-pressed'),'false');
  assert.equal(many.children[3].getAttribute('aria-pressed'),'false');
  one.children[1].onclick();one.children[2].onclick();
  assert.equal(one.children[1].getAttribute('aria-pressed'),'false');
  assert.equal(one.children[2].getAttribute('aria-pressed'),'true');
  const area=two.children.at(-1);
  area.value='   ';area.oninput();
  many.children[3].onclick();
  assert(u.answerQuestions.disabled);
  area.value='只在这里填写';area.oninput();
  assert(!u.answerQuestions.disabled);
  many.children[3].onclick();
  assert(u.answerQuestions.disabled);
  many.children[3].onclick();many.children[1].onclick();
  await p.run('refresh()');
  assert.equal(area.value,'只在这里填写');
  assert.equal(u.askFields.children[2],many);
  assert.equal(many.children[3].getAttribute('aria-pressed'),'true');
  assert(!p.storage.getItem('sx.drafts.v2').includes(area.value));
  assert.equal(submissions(p).length,0);
  const submit=u.answerQuestions.onclick;
  await Promise.all([submit(),submit()]); await settle();
  assert.equal(area.value,'');
  assert(!u.questionSheet.open&&u.jumpQuestion.hidden&&u.openQuestions.hidden);
  assert.equal(u.prompt.value,'普通聊天草稿');
  assert.deepEqual(submissions(p),[{path:'/api/desktop-answer',body:{
    id:'a',questionId:'phone-1',draftScope:'test-scope',answers:[1,'只在这里填写',[0,2]]}}]);
  assert.match(u.toast.textContent,/已向电脑原会话提交/);
});

test('过长的多题答卷不发送，原文留在输入框等待修改',async()=>{
  const p=await desktop(),u=p.ui;
  p.thread.question.items=Array.from({length:3},(_,i)=>({text:'问题'+i,options:[],free:true}));
  await p.run('refresh()');await settle();
  u.openQuestions.onclick();
  const areas=u.askFields.children.map(row=>row.children.at(-1));
  for(const area of areas){area.value='答'.repeat(1500);area.oninput()}
  assert(u.answerQuestions.disabled);assert.match(u.askHint.textContent,/过长/);
  await u.answerQuestions.onclick();
  assert.equal(submissions(p).length,0);assert.equal(areas[0].value.length,1500);
  areas[2].value='短答';areas[2].oninput();
  assert(!u.answerQuestions.disabled);
});

test('取消确认保留填写，关闭后清除；自行填写与选项互斥',async()=>{
  const p=await desktop({confirm:false}), u=p.ui;
  const area=fill(u);
  const row=u.askFields.children[0],other=row.children.at(-1);
  row.children[3].onclick();
  assert(u.answerQuestions.disabled&&!other.hidden);
  other.value='自定主题';other.oninput();
  await u.answerQuestions.onclick();
  assert(u.questionSheet.open&&!u.answerQuestions.disabled);
  assert.equal(area.value,'回答内容');
  assert.equal(submissions(p).length,0);
  u.questionSheet.close();
  assert.equal(area.value,'');assert.equal(other.value,'');
  assert.equal(u.askTarget.textContent,'');
  u.openQuestions.onclick();
  assert(u.answerQuestions.disabled);
});

test('仅提示的原生问题、只读、缺少授权、错误来源与正在审批时无法作答',async()=>{
  for(const change of [
    p=>delete p.thread.question, p=>p.state.readOnly=true, p=>p.state.desktopApproval=false,
    p=>p.thread.source='mobile', p=>p.thread.control.mode='other', p=>p.thread.control.canAnswer=false,
    p=>p.thread.approval={id:'approval'}
  ]){
    const p=await desktop();
    change(p);await p.run('refresh()');await settle();
    p.ui.openQuestions.onclick();
    assert(!p.ui.questionSheet.open&&p.ui.openQuestions.hidden&&p.ui.jumpQuestion.hidden);
    assert.equal(submissions(p).length,0);
    if(!p.thread.question)assert.match(p.ui.deskWaitNote.textContent,/仅供查看/);
  }
});

test('过期、题目替换、账户或设备权限变化、桌面已答、切会话，都不能复用旧按钮',async()=>{
  for(const change of [
    p=>p.thread.question.id='phone-2',p=>p.thread.question.items[1].text='新问题',
    p=>p.thread.question.expires=Date.now()-1,p=>p.state.draftScope='another-scope',
    p=>p.state.desktopApproval=false,p=>delete p.thread.question,p=>p.ui.new.onclick()
  ]){
    const p=await desktop(),area=fill(p.ui),old=p.ui.answerQuestions.onclick;
    change(p);
    await p.run('refresh()');await settle();
    assert.equal(area.value,'');
    assert(!p.ui.questionSheet.open);
    await old();
    assert.equal(submissions(p).length,0);
  }
});

test('确认过程中题目已过期，无法再次提交',async()=>{
  const p=await desktop();
  fill(p.ui);
  p.browser.confirm=()=>{p.run('current.question.expires=1');return true;};
  await p.ui.answerQuestions.onclick();
  assert.equal(submissions(p).length,0);
});

test('电脑已处理或回执不明时不重发，不生成聊天消息、待发或持久化答案',async()=>{
  for(const reply of [
    result=>result({error:'问题已被处理'},409),
    result=>result({error:'等待电脑确认'},503),
    result=>result({}),
    ()=>{throw Error('timeout')}
  ]){
    const p=await desktop({reply}), u=p.ui;
    p.type('草稿');
    const area=fill(u),old=u.answerQuestions.onclick;
    await old();await settle();await old();await p.run('refresh()');
    assert.equal(area.value,'');
    assert.match(u.askHeading.textContent,/授权已变化|尚未确认/);
    assert(u.openQuestions.disabled&&u.jumpQuestion.hidden);
    u.openQuestions.onclick();
    assert(!u.questionSheet.open);
    assert.equal(u.prompt.value,'草稿');
    assert.equal(submissions(p).length,1);
    assert(!p.storage.getItem('sx.drafts.v2').includes('回答内容'));
    p.thread.question.id='new';
    await p.run('refresh()');
    assert(!u.openQuestions.disabled&&!u.jumpQuestion.hidden);
  }
});
