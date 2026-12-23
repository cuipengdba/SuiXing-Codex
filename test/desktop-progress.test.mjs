import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopProgress,summarizeTurn} from '../desktop-progress.mjs';
import {mockPage,settle} from './mobile-page.mjs';

const notes=Array.from({length:4},(_,i)=>({type:'agentMessage',phase:'commentary',text:'步骤 '+i}));
const ops=Array.from({length:10},(_,i)=>({type:'commandExecution',command:'private',aggregatedOutput:'secret',id:'op'+i,status:'completed'}));
const full={id:'same',itemsView:'full',status:'interrupted',startedAt:1721111111,completedAt:null,
  items:[{type:'reasoning',summary:['privateThought']},...ops,...notes,
    {type:'agentMessage',phase:'commentary',text:'password=private'},
    {type:'agentMessage',phase:'final_answer',text:'privateAnswer'}]};
test('fetch full original turn for unfinished history; never forward thoughts, commands, outputs or prior turns',async()=>{
  const head={id:full.id,status:'interrupted',itemsView:'summary'};
  let remote=full;
  const b={call:async(method,args)=>{
    assert.equal(method,'thread/turns/list');
    assert.deepEqual(args,{threadId:'original',limit:1,sortDirection:'desc',itemsView:'full'});
    return {data:[remote]};
  }};
  const data=await desktopProgress(b,'original',null,head);
  assert.deepEqual(data.notes,['步骤 1','步骤 2','步骤 3']);
  assert.equal(data.count,10);
  assert.equal(data.actions.length,8);
  assert(!/private|secret|op1|reasoning|same/.test(JSON.stringify(data)));
  for(const change of [{id:'new'},{status:'completed'},{completedAt:5}]){
    remote={...full,...change};
    assert.equal(await desktopProgress(b,'original',null,head),undefined);
  }
});
test('saved async questions are advisory and disappear on a matching answer',()=>{
  const items=[{type:'agentMessage',id:'example',questions:[{title:'选择颜色',options:['蓝色','灰色']}]}];
  const data=summarizeTurn({items});
  assert.equal(data.hint,'question');
  assert.deepEqual(data.questions,items[0].questions);
  const reply=JSON.stringify([{questionItemId:JSON.stringify(['request_user_input_async','example',0]),answer:'蓝色'}]);
  items.push({type:'userMessage',content:[{type:'text',text:'<send_user_message_question_reply>'+reply+'</send_user_message_question_reply>'}]});
  assert.equal(summarizeTurn({items}).hint,undefined);
  const hidden=summarizeTurn({items},{kind:'question',questions:[{title:'输入验证码',options:['private']}]});
  assert.equal(hidden.questions,undefined);
});
async function phone(confirm=true){
  const p=mockPage({confirm,search:'?thread=a',route({path,result}){if(path==='/api/desktop-approve')return result({ok:true})}});
  Object.assign(p.state,{desktopRelay:true,desktopApproval:true});
  Object.assign(p.thread,{desktopBusy:true,status:'idle',turnReport:{phase:'checking',desktop:summarizeTurn(full,{kind:'approval'})},
    control:{mode:'waiting',canApprove:false,canSend:false}});
  await settle();return p;
}
test('mobile shows an advisory and a saved progress card even when a separate writer has no active flags',async()=>{
  const p=await phone();
  assert.equal(p.ui.desktopUpdates.hidden,false);
  assert.equal(p.ui.deskLatest.textContent,'步骤 3');
  assert.match(p.ui.deskSummary.textContent,/10 项/);
  assert.match(p.ui.deskWaitTitle.textContent,/核对/);
  assert(p.ui.allow.disabled&&p.ui.deny.disabled&&p.ui.approval.hidden);
  p.thread.turnReport={phase:'approval'};
  await p.run('refresh()');
  assert.match(p.ui.deskWaitTitle.textContent,/等待审批/);
  p.thread.turnReport={phase:'completed'};
  p.thread.control.mode='ready';
  await p.run('refresh()');
  assert(p.ui.desktopUpdates.hidden);
  assert.equal(p.ui.deskLatest.textContent,'');
});
async function showDecision(p){
  p.thread.control={mode:'desktop',canApprove:true,canSend:false};
  p.thread.status='approval';
  p.thread.approval={desktop:true,id:'one',detail:'只显示本轮完整操作',description:'示例',canAccept:true,expires:Date.now()+90000};
  await p.run('refresh()');
}
test('an approval is independent of desktop send access, requires confirmation and cannot become a chat message',async()=>{
  for (const confirm of [false,true]){
    const p=await phone(confirm);
    await showDecision(p);
    assert(!p.ui.allow.disabled&&!p.ui.deny.disabled&&p.ui.send.disabled&&!p.ui.jumpApproval.hidden);
    assert.equal(p.ui.detail.textContent,'只显示本轮完整操作');
    p.ui.allow.onpointerdown();
    await p.ui.allow.onclick();
    const edits=p.requests.filter(r=>r.body);
    assert.equal(edits.length,Number(confirm));
    if(confirm){
      assert.equal(edits[0].path,'/api/desktop-approve');
      assert.deepEqual(edits[0].body,{id:'a',approvalId:'one',allow:true,draftScope:'test-scope'});
    }
  }
});
test('changed or expired desktop requests cannot reuse an earlier touch or disabled permission',async()=>{
  const p=await phone();
  await showDecision(p);
  p.ui.allow.onpointerdown();
  p.thread.approval.id='next';
  await p.run('refresh()');
  await p.ui.allow.onclick();
  p.state.desktopApproval=false;
  await p.run('refresh()');
  assert(p.ui.allow.disabled&&p.ui.deny.disabled);
  p.state.desktopApproval=true;
  p.thread.approval.expires=1;
  await p.run('refresh()');
  assert(p.ui.allow.disabled&&p.ui.deny.disabled);
  assert(!p.requests.some(r=>r.body));
});
