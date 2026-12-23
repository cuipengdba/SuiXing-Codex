import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

function pages(options={}) {
  const p=mockPage({search:'?thread=a',...options,route:r=>{
    if (r.path==='/api/thread?id=b') return r.result(r.state.threads[1]);
    return options.route?.(r);
  }});
  Object.assign(p.thread,{title:'甲',desktopBusy:true,control:{mode:'desktop',canSend:false},
    turnReport:{phase:'running',key:'alpha'},messages:[{role:'assistant',at:1,text:'先前的回答'}]});
  p.state.threads.push({...p.thread,id:'b',title:'乙',turnReport:{phase:'running',key:'beta'}});
  return p;
}
function done(t,phase='completed') {
  t.desktopBusy=false;t.control={mode:'ready',canSend:true};t.turnReport.phase=phase;
  t.messages=[...t.messages,{role:'assistant',at:2,text:'新的回答'}];
}

test('等待结束时可以切到其他对话，原会话完成后只提醒，不提交草稿',async()=>{
  const p=pages(), u=p.ui; await settle();
  assert(!u.watchStart.hidden);
  p.type('甲草稿');u.watchStart.onclick();
  assert(u.send.disabled && !u.watchClear.hidden);
  p.run("switchTo('b')"); await settle();
  p.type('乙草稿');u.watchStart.onclick();
  done(p.thread);
  p.browser.document.hidden=true; p.browser.document.onvisibilitychange();
  p.browser.document.hidden=false; p.browser.document.onvisibilitychange(); await settle();
  assert(!u.otherWatch.hidden);
  assert.match(u.otherWatch.textContent,/已结束.*甲/);
  assert.equal(u.prompt.value,'乙草稿');
  u.otherWatch.onclick(); await settle();
  assert.equal(u.prompt.value,'甲草稿');assert(!u.send.disabled);
  assert(!u.watchAnswer.hidden);assert.match(u.watchHint.textContent,/手动发送/);
  let jumps=0;u.messages.children[1].scrollIntoView=()=>jumps++;
  u.watchAnswer.onclick(); assert.equal(jumps,1);
  u.watchClear.onclick();assert(u.turnWatch.hidden);
  p.run("switchTo('b')");await settle();
  assert.equal(u.prompt.value,'乙草稿');assert.match(u.watchHint.textContent,/执行中/);
  assert(!p.requests.some(r=>r.body));
  assert(!p.storage.getItem('sx.drafts.v2').includes('回答'));
});
test('审批和提问提示回原设备处理，未知状态不算完成，刷新后能补查失败与中止',async()=>{
  for (const [phase,label] of [['failed','失败'],['interrupted','停止']]) {
    const p=pages(); await settle();p.type('追问');p.ui.watchStart.onclick();
    for(const [state,hint] of [['approval',/等待审批.*原设备/],['question',/等待回答.*原设备/],['checking',/核对本轮状态/]]) {
      p.thread.turnReport.phase=state;
      await p.run('refresh()');
      assert.match(p.ui.watchHint.textContent,hint);
      assert(p.ui.watchAnswer.hidden);
    }
    const q=pages({storage:p.storage});
    done(q.thread,phase); await settle();
    assert(q.ui.watchHint.textContent.includes(label));
    assert.equal(q.ui.prompt.value,'追问');
    assert(![...p.requests,...q.requests].some(r=>r.body));
  }
});
test('跨轮次、取消与授权变化均不得误报或恢复原提醒',async()=>{
  const p=pages();await settle();p.ui.watchStart.onclick();
  p.thread.turnReport.key='later'; await p.run('refresh()');
  assert.match(p.ui.watchHint.textContent,/已进入下一轮/);
  p.ui.watchClear.onclick();
  p.ui.watchStart.onclick();p.ui.watchClear.onclick();
  done(p.thread);await p.run('refresh()');
  assert(p.ui.turnWatch.hidden);
  p.run("switchTo('b')");await settle();p.type('不可复用');p.ui.watchStart.onclick();
  p.state.draftScope='new-account';await p.run('refresh()');await settle();
  assert.equal(p.run('turnWatches.size'),0);assert(p.ui.otherWatch.hidden);
  assert(!p.storage.getItem('sx.drafts.v2')?.includes('不可复用'));
  assert(!p.requests.some(r=>r.body));
});
test('只读模式没有提醒，失效的异步查询无法恢复已撤销的对话',async()=>{
  let release,hold=false;
  const p=pages({route:({path,thread,result})=>{
    if(hold && path==='/api/thread?id=a')return new Promise(resolve=>{release=()=>resolve(result(thread));});
  }});
  await settle();p.ui.watchStart.onclick();hold=true;
  p.run("switchTo('b')");await settle();
  p.state.roots=[];p.state.threads=[];await p.run('refresh()');
  done(p.thread);release();await settle();
  assert.equal(p.run('turnWatches.size'),0);assert(p.ui.otherWatch.hidden);
  const q=pages();q.state.readOnly=true;
  await settle();assert(q.ui.turnWatch.hidden);q.ui.watchStart.onclick();
  assert.equal(q.run('turnWatches.size'),0);
  assert(![...p.requests,...q.requests].some(r=>r.body));
});
