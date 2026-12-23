import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('断线后只显示上次快照，先核对授权及原会话，再允许手动提交', async()=>{
  let hold=false, release;
  const p=mockPage({search:'?thread=a',route:({path,result,thread})=>{
    if (hold && path.startsWith('/api/thread?')) return new Promise(resolve=>{
      release=()=>resolve(result(thread));
    });
  }});
  p.thread.messages=[{role:'assistant',text:'上一条内容',at:10}];
  await settle();
  p.type('保留原文');
  Object.assign(p.ui.scroll,{clientHeight:400,scrollHeight:1900,scrollTop:317});
  p.browser.window.onoffline();
  assert.match(p.ui.recoveryText.textContent,/快照/);
  p.thread.messages.push({role:'assistant',text:'电脑新回复',at:12});
  hold=true; p.browser.window.ononline(); await settle();
  assert.equal(p.requests.at(-2).path,'/api/state');
  assert(p.ui.send.disabled);
  p.send(); p.ui.scroll.scrollTop=0;
  release(); await settle();
  assert.equal(p.ui.scroll.scrollTop,317);
  assert(!p.ui.recoveryJump.hidden);
  assert.equal(p.ui.prompt.value,'保留原文');
  assert(!p.ui.send.disabled);
  assert(!p.storage.getItem('sx.reading.v1').includes('上一条内容'));
  assert(!p.requests.some(r=>r.body));
});

test('刷新时草稿仅在原会话核验后恢复，跨会话的阅读位置彼此独立',async()=>{
  let release,hold=false;
  function page(storage) {
    const p=mockPage({search:'?thread=a',storage,route:({path,result,thread,state})=>{
      if (path==='/api/thread?id=b') return result(state.threads[1]);
      if (hold && path==='/api/thread?id=a') return new Promise(resolve=>{release=()=>resolve(result(thread));});
    }});
    p.state.threads.push({...p.thread,id:'b'});
    Object.assign(p.ui.scroll,{clientHeight:300,scrollHeight:1400});
    return p;
  }
  const p=page(); await settle(); p.type('甲草稿'); p.ui.scroll.scrollTop=245;
  p.run("switchTo('b')"); await settle(); p.type('乙草稿'); p.ui.scroll.scrollTop=519;
  p.browser.window.onpagehide();
  hold=true;
  const q=page(p.storage); await settle();
  assert.equal(q.ui.prompt.value,'');
  assert(q.ui.send.disabled);
  release(); await settle();
  assert.equal(q.ui.prompt.value,'甲草稿');
  assert.equal(q.ui.scroll.scrollTop,245);
  q.run("switchTo('b')"); await settle();
  assert.equal(q.ui.prompt.value,'乙草稿'); assert.equal(q.ui.scroll.scrollTop,519);
  assert(!q.requests.some(r=>r.body));
});

test('锁屏恢复忽略过时响应，撤权、切换账户或临时入口后清理阅读记录与草稿',async()=>{
  for(const change of ['revoked','scope','expired']){
    let stale,hold=false;
    const p=mockPage({search:'?thread=a',route:({path,result,thread})=>{
      if(hold && path==='/api/thread?id=a')return new Promise(resolve=>{stale=()=>resolve(result(thread));});
      if(!hold && path==='/api/state' && change==='expired' && stale)return result({},401);
    }});
    await settle(); p.type('旧草稿');
    hold=true; const pending=p.run('refresh()'); await settle();
    p.browser.document.hidden=true; p.browser.document.onvisibilitychange();
    if(change==='revoked'){p.state.roots=[]; p.state.threads=[];}
    if(change==='scope'){p.state.draftScope='new'; p.state.threads=[];}
    hold=false; p.browser.document.hidden=false; p.browser.document.onvisibilitychange();
    await settle(); stale(); await pending; await settle();
    assert.equal(p.ui.prompt.value,'');
    assert.equal(p.run('selected'),null);
    assert.equal(p.storage.getItem('sx.reading.v1'),null);
    assert(!p.storage.getItem('sx.drafts.v2')?.includes('旧草稿'));
    assert(!p.requests.some(r=>r.body));
  }
});

test('同页刷新与重连按会话恢复文字和已上传的附件，配对变化清空缓存',async()=>{
  const p=mockPage({search:'?thread=a'});
  await settle();
  p.run("draft().files.push({name:'a',path:'a'},{name:'b',uploading:true})");
  p.type('对话草稿');
  p.ui.new.onclick(); await settle();
  p.type('新对话草稿');
  const q=mockPage({storage:p.storage});
  await settle();
  assert.equal(q.ui.prompt.value,'新对话草稿');
  q.run("switchTo('a')"); await settle();
  assert.equal(q.ui.prompt.value,'对话草稿');
  assert.equal(q.run('draft().files.length'),1);
  assert.equal(q.ui.step.textContent,'最近进度');
  assert.match(q.ui.synced.textContent,/同步/);
  q.browser.window.onoffline();
  assert(q.ui.send.disabled);
  q.browser.window.ononline(); await settle();
  assert(!q.ui.send.disabled);
  const other=mockPage({storage:p.storage,scope:'other',search:'?thread=a'});
  await settle();
  assert.equal(other.ui.prompt.value,'');
  assert(!other.storage.getItem('sx.drafts.v2').includes('草稿'));
});
test('发送后丢失响应，刷新只查回执，恢复已被电脑接收的原会话',async()=>{
  let id;
  const p=mockPage({route:({path,body})=>{
    if (path==='/api/send') {id=body.requestId;throw Error('disconnect');}
    if (path.startsWith('/api/receipt')) throw Error('offline');
  }});
  await settle();
  p.type('测试任务'); p.send(); p.send(); await settle();
  assert.match(id,/^[a-f0-9-]{36}$/);
  assert.equal(p.requests.filter(r=>r.path==='/api/send').length,1);
  const q=mockPage({storage:p.storage,route:({path,result})=>{
    if (path==='/api/receipt?requestId='+id) return result({requestId:id,status:'accepted',id:'a'});
  }});
  await settle();
  assert.equal(q.run('selected'),'a');
  assert.equal(q.ui.prompt.value,'');
  assert.equal(q.requests.filter(r=>r.body).length,0);
  assert(!q.storage.getItem('sx.drafts.v2').includes('测试任务'));
});
test('查无回执只能原样手动重试，执行结果未知禁止再次发送',async()=>{
  const commands=[];
  const p=mockPage({search:'?thread=a',route:({path,body,result})=>{
    if (path==='/api/send') {commands.push(body);throw Error('disconnect');}
    if (path.startsWith('/api/receipt')) return commands.length===1?result({},404):
      result({requestId:commands[0].requestId,status:'unknown'});
  }});
  await settle();
  p.type('不要重复'); p.send(); await settle();
  assert.equal(commands.length,1);
  assert(p.ui.prompt.readOnly && p.ui.send.disabled && !p.ui.retrySend.hidden);
  p.thread.revision='other-version';
  p.ui.retrySend.onclick(); await settle();
  assert.equal(commands.length,2);
  assert.deepEqual(commands[0],commands[1]);
  assert(p.ui.retrySend.hidden && p.ui.send.disabled);
  p.ui.clearPending.onclick(); await settle();
  assert.equal(p.ui.prompt.value,'');
  assert.equal(commands.length,2);
});
test('冲突先查回执，未接收的消息仍可编辑；目录撤销后不再显示草稿',async()=>{
  const p=mockPage({search:'?thread=a',route:({path,result})=>{
    if (path==='/api/send') return result({error:'冲突'},409);
    if (path.startsWith('/api/receipt')) return result({},404);
  }});
  await settle();
  p.type('本机草稿'); p.send(); await settle();
  assert.equal(p.ui.prompt.value,'本机草稿');
  assert(!p.ui.prompt.readOnly);
  p.state.roots=[]; p.state.threads=[];
  await p.run('refresh()'); await settle();
  assert.equal(p.ui.prompt.value,'');
  assert(!p.storage.getItem('sx.drafts.v2').includes('本机草稿'));
});
