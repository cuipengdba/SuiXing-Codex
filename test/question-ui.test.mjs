import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

async function setup({viewer=false}={}) {
  const p=mockPage({search:'?thread=a',route:({path,state,thread,result})=>{
    if (path!=='/api/answer')return;
    delete thread.question;thread.control.canAnswer=false;thread.status='running';
    return result({ok:true});
  }});
  p.state.readOnly=viewer;
  Object.assign(p.thread,{status:'approval',control:{mode:'local',canAnswer:true,canSend:false},
    question:{id:'batch-1',expires:Date.now()+300000,items:[
      {header:'选择',text:'<demo>',options:[{label:'选项 1',description:'说明'},{label:'选项 2',description:''}],free:true},
      {header:'补充',text:'文字',options:[],free:true}]}});
  await settle();
  return p;
}

test('追问先选再提交，不覆盖草稿、不写浏览器、普通轮询保留输入',async()=>{
  const p=await setup(),u=p.ui;
  p.type('草稿');
  assert(!u.openQuestions.hidden && u.allow.disabled && u.send.disabled);
  u.openQuestions.onclick();
  assert(u.questionSheet.open && u.answerQuestions.disabled);
  const [first,second]=u.askFields.children;
  assert(first.children[0].textContent.includes('<demo>'));
  first.children[1].onclick();
  assert(u.answerQuestions.disabled);
  const area=second.children.at(-1);
  area.value='临时答案';area.oninput();
  assert(!u.answerQuestions.disabled);
  await p.run('refresh()');
  assert.equal(u.askFields.children[1].children.at(-1).value,'临时答案');
  assert(!p.storage.getItem('sx.drafts.v2').includes('临时答案'));
  assert(!p.requests.some(r=>r.body));
  await u.answerQuestions.onclick();await settle();
  assert.equal(area.value,'');
  assert(u.openQuestions.hidden && !u.questionSheet.open);
  assert.equal(u.prompt.value,'草稿');
  assert.deepEqual(p.requests.filter(r=>r.body),[{path:'/api/answer',body:{id:'a',questionId:'batch-1',answers:[0,'临时答案']}}]);
});

test('更新、过期、切换对话、只读模式会关闭问题栏，旧按钮不能向新问题发回答',async()=>{
  const p=await setup(),u=p.ui;
  u.openQuestions.onclick();
  const stale=u.skipQuestions.onclick;
  p.thread.question.id='batch-2';await p.run('refresh()');
  assert(!u.questionSheet.open && !u.askFields.childElementCount);
  u.openQuestions.onclick();await stale();
  p.thread.question.expires=Date.now()-1000;await p.run('refresh()');
  assert(!u.questionSheet.open&&u.openQuestions.hidden);
  p.thread.question.expires=Date.now()+300000;await p.run('refresh()');
  u.openQuestions.onclick();u.new.onclick();await settle();
  assert(!u.questionSheet.open && !u.askFields.childElementCount);
  assert(!p.requests.some(r=>r.body));
  const readonly=await setup({viewer:true});
  readonly.ui.openQuestions.onclick();
  assert(!readonly.ui.questionSheet.open && readonly.ui.openQuestions.hidden);
});

test('跳过本次只返回取消标记，未发送填写内容',async()=>{
  const p=await setup(),u=p.ui;
  u.openQuestions.onclick();
  const row=u.askFields.children[0];
  row.children[3].onclick();
  const input=row.children.at(-1);
  assert(!input.hidden);
  input.value='不应发送';input.oninput();
  await u.skipQuestions.onclick();
  assert.equal(input.value,'');
  assert.deepEqual(p.requests.filter(r=>r.body),[{path:'/api/answer',body:{id:'a',questionId:'batch-1',cancel:true}}]);
});
