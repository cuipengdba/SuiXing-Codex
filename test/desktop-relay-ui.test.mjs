import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

const endpoint='/api/desktop-relay';
const writes=p=>p.requests.filter(r=>r.body);
const policyError='安全策略不符合工作区要求，已阻止启动。';
function phone(opts={}) {
  const p=mockPage({search:'?thread=a',...opts});
  p.state.desktopRelay=true;
  p.state.roots[0].desktop=true;
  p.thread.control={mode:'ready',writerBusy:true,canSend:true,note:'原对话占用'};
  return p;
}

test('relay is restricted to writable, authorized, ready desktop threads with a text-only draft',async()=>{
  const conditions=[
    ['legacy','delete snapshot.desktopRelay'],
    ['denied','snapshot.desktopRelay=false'],
    ['viewer','snapshot.readOnly=true'],
    ['project','snapshot.roots[0].desktop=false'],
    ['source','current.source="phone"'],
    ['waiting','current.control.mode="waiting"'],
    ['busy','current.status="running"'],
    ['blocked','current.control.canSend=false'],
    ['revision','current.revision=null'],
    ['empty','draft().text="";setDraft("")'],
    ['scope','scope=""'],
    ['files','draft().files.push({path:"one.txt",name:"one.txt"})'],
    ['pending','draft().pending={status:"pending"}'],
    ['fork','draft().forkRequest="some-id"'],
    ['queued','snapshot.queue=[{threadId:"a",status:"waiting"}]']
  ];
  for (const [name,condition] of conditions) {
    const p=phone();
    await settle();p.type('测试');
    assert(!p.ui.desktopRelaySend.hidden&&!p.ui.desktopRelaySend.disabled,name);
    p.run(condition+';controls()');
    if (name==='denied') assert.match(p.ui.desktopHint.textContent,/可直发电脑原会话/);
    if (name==='legacy') assert.equal(p.ui.continueBranch.hidden,false);
    if (name==='files') assert.match(p.ui.desktopHint.textContent,/附件/);
    assert(p.ui.desktopRelaySend.disabled || p.ui.desktopRelaySend.hidden,name);
    await p.ui.desktopRelaySend.onclick();
    assert.equal(writes(p).length,0,name);
  }
});

test('confirmation explains desktop settings, waits and withdrawal, and rechecks after confirmation',async()=>{
  const p=phone();
  await settle();p.type('测试');
  let warning;
  p.browser.confirm=text=>{warning=text;return false};
  await p.ui.desktopRelaySend.onclick();
  for(const word of ['原会话打开','重新打开','模型','权限','审批','更大','等待','无法从手机撤回']) assert(warning.includes(word));
  p.browser.confirm=()=>{p.run('current.revision="another"');return true};
  await p.ui.desktopRelaySend.onclick();
  assert.equal(writes(p).length,0);
  assert.equal(p.ui.prompt.value,'测试');
});

test('first message can go directly to an open desktop conversation without a failed ordinary send',async()=>{
  const p=phone({route:({path,body,result,thread})=>{
    if (path===endpoint) {
      thread.control={mode:'ready',canSend:true,desktopDelivery:'received'};
      thread.revision='revNext';
      return result({id:body.id,requestId:body.requestId,status:'accepted',delivery:'received'});
    }
  }});
  delete p.thread.control.writerBusy;
  await settle();
  assert(!p.ui.desktopRelaySend.hidden&&p.ui.desktopRelaySend.disabled);
  p.type('直接接续');
  assert(!p.ui.desktopRelaySend.disabled&&!p.ui.send.disabled&&p.ui.continueBranch.hidden);
  assert.match(p.ui.desktopHint.textContent,/还开着/);
  assert.equal(writes(p).length,0);
  await p.ui.desktopRelaySend.onclick();await settle();
  assert.deepEqual(writes(p).map(r=>r.path),[endpoint]);
  assert.equal(writes(p)[0].body.id,'a');
  assert.equal(writes(p)[0].body.revision,'revA');
  p.type('下一次');
  assert(!p.ui.desktopRelaySend.hidden&&!p.ui.desktopRelaySend.disabled);
  p.state.desktopRelay=false;
  await p.run('refresh()');
  assert(p.ui.desktopRelaySend.hidden);
  await p.ui.desktopRelaySend.onclick();
  assert.equal(writes(p).length,1);
});

test('one confirmed handoff, same original ID, no client model override or optimistic execution',async()=>{
  let resolve;
  const p=phone({route:({path,body,result,thread})=>{
    if (path===endpoint) return new Promise(done=>{resolve=()=>{
      thread.control={mode:'waiting',canSend:false,desktopDelivery:'queued'};
      done(result({id:body.id,requestId:body.requestId,status:'accepted',delivery:'queued'}));
    }});
  }});
  await settle();p.type('  接着检查  ');
  const task=p.ui.desktopRelaySend.onclick();
  await p.ui.desktopRelaySend.onclick();p.send();
  assert.equal(writes(p).length,1);
  const {path,body}=writes(p)[0];
  assert.equal(path,endpoint);
  assert.match(body.requestId,/^[a-f0-9-]{36}$/);
  assert.deepEqual(body,{id:'a',revision:'revA',text:'接着检查',requestId:body.requestId,draftScope:p.state.draftScope});
  resolve();await task;await settle();
  assert.equal(p.ui.prompt.value,'');
  assert.equal(p.run('selected'),'a');
  assert.equal(p.run('current.messages.length'),0);
  assert.equal(p.ui.controlBadge.textContent,'已交桌面');
  assert.match(p.ui.desktopHint.textContent,/等待电脑接收/);
  p.type('新的草稿');
  assert(p.ui.send.disabled);
  p.thread.control.desktopDelivery='unknown';
  await p.run('refresh()');
  assert.equal(p.ui.controlBadge.textContent,'待核对');
  assert(p.ui.send.disabled);
  p.thread.control={mode:'ready',canSend:true,desktopDelivery:'received'};
  p.thread.messages=[{role:'user',text:body.text}];
  await p.run('refresh()');
  assert.equal(p.ui.controlBadge.textContent,'桌面已收到');
  assert.equal(p.ui.prompt.value,'新的草稿');
  assert.equal(p.run('current.messages[0].text'),body.text);
  assert(!p.ui.send.disabled);
  assert.equal(writes(p).length,1);
});

test('after an explicit busy response and desktop receipt, continue directly with a fresh revision and request ID',async()=>{
  let turn=0;
  const p=phone({route:({path,body,result,thread})=>{
    if (path==='/api/send') {
      thread.revision='revBusy';thread.control.writerBusy=true;
      return result({error:'电脑仍占用原会话'},423);
    }
    if (path===endpoint) {
      thread.revision='revReceived'+(++turn);
      thread.control={mode:'ready',canSend:true,desktopDelivery:'received'};
      thread.messages.push({role:'user',text:body.text});
      return result({id:body.id,requestId:body.requestId,status:'accepted',delivery:'received'});
    }
  }});
  delete p.thread.control.writerBusy;
  await settle();p.type('第一次');
  assert(!p.ui.desktopRelaySend.hidden&&!p.ui.send.disabled);
  p.send();await settle();
  assert(!p.ui.desktopRelaySend.hidden&&!p.ui.desktopRelaySend.disabled);
  assert.equal(p.ui.prompt.value,'第一次');
  assert.match(p.ui.desktopHint.textContent,/点发送箭头确认直发/);
  await p.ui.desktopRelaySend.onclick();await settle();
  assert(p.ui.continueBranch.hidden);
  assert.equal(p.ui.controlBadge.textContent,'桌面已收到');
  p.type('后续问题');
  p.run('draft().files.push({name:"one.txt",path:"one.txt"});controls()');
  assert(p.ui.desktopRelaySend.hidden);
  p.run('draft().files=[];controls()');
  assert(!p.ui.desktopRelaySend.hidden&&!p.ui.desktopRelaySend.disabled);
  await p.ui.desktopRelaySend.onclick();await settle();
  assert.deepEqual(writes(p).map(r=>r.path),['/api/send',endpoint,endpoint]);
  assert.deepEqual(writes(p).map(r=>r.body.revision),['revA','revBusy','revReceived1']);
  assert.equal(new Set(writes(p).map(r=>r.body.requestId)).size,3);
  assert.equal(p.run('selected'),'a');
  assert.equal(p.ui.prompt.value,'');
});

test('desktop preflight refusal explains the PC grant, preserves the draft and never auto-sends',async()=>{
  for (const error of [policyError,'电脑仍占用原会话，本次没有发送。']) {
    const p=phone({route:({path,result,thread})=>{
      if (path==='/api/send') {
        thread.status='error';
        thread.messages=[{role:'error',text:error}];
        thread.revision='blocked';
        return result({error},423);
      }
    }});
    p.state.desktopRelay=false;
    delete p.thread.control.writerBusy;
    await settle();p.type('核对上一轮');p.send();await settle();
    assert.equal(p.ui.prompt.value,'核对上一轮');
    assert.equal(p.ui.prompt.readOnly,false);
    assert.equal(p.ui.controlBadge.textContent,error===policyError?'工作区限制':'原对话占用');
    assert.match(p.ui.toast.textContent,/草稿已保留/);
    const hint=p.ui.desktopHint.textContent;
    for (const label of ['先复制草稿','已授权设备 → 项目权限','可直发电脑原会话','刷新手机']) assert(hint.includes(label),label);
    assert(p.ui.desktopRelaySend.hidden && p.ui.receipt.hidden && p.ui.continueBranch.hidden);
    await p.ui.desktopRelaySend.onclick();await p.run('refresh()');
    assert.equal(p.ui.desktopHint.textContent,hint);
    assert.deepEqual(writes(p).map(r=>r.path),['/api/send']);
    const q=phone({storage:p.storage});
    q.state.desktopRelay=false;
    delete q.thread.control.writerBusy;
    await settle();
    assert.equal(q.ui.prompt.value,'核对上一轮');
    assert.equal(q.ui.desktopHint.textContent,hint);
    assert.equal(writes(q).length,0);
  }
});

test('policy rejection offers the exact authorized desktop action only when available',async()=>{
  const p=phone({route:({path,result,body,thread})=>{
    if (path==='/api/send') {
      thread.control.desktopDelivery='received';
      thread.revision='after-block';
      return result({error:policyError},423);
    }
    if (path===endpoint) return result({id:'a',requestId:body.requestId,status:'accepted',delivery:'received'});
  }});
  delete p.thread.control.writerBusy;
  await settle();p.type('请继续检查');p.send();await settle();
  assert.equal(p.ui.controlBadge.textContent,'工作区限制');
  assert.match(p.ui.desktopHint.textContent,/点「发送到电脑原会话」/);
  assert(!p.ui.desktopRelaySend.hidden && !p.ui.desktopRelaySend.disabled);
  p.run('draft().files.push({name:"file.txt",path:"file.txt"});controls()');
  assert(p.ui.desktopRelaySend.hidden);
  assert.match(p.ui.desktopHint.textContent,/移除附件/);
  p.run('draft().files=[];controls()');
  p.browser.confirm=()=>false;
  await p.ui.desktopRelaySend.onclick();
  assert.equal(p.ui.prompt.value,'请继续检查');
  assert.deepEqual(writes(p).map(r=>r.path),['/api/send']);
  p.browser.confirm=()=>true;
  await p.ui.desktopRelaySend.onclick();await settle();
  assert.deepEqual(writes(p).map(r=>r.path),['/api/send',endpoint]);
  assert.equal(writes(p)[1].body.revision,'after-block');
  assert.equal(p.ui.controlBadge.textContent,'桌面已收到');
  assert.equal(p.ui.prompt.value,'');
});

test('history errors, uncertain receipts and a running task do not trigger a preflight refusal hint',async()=>{
  for (const situation of ['history','uncertain','running','accepted']) {
    const p=phone({route:({path,result,body,thread})=>{
      if (path==='/api/send') {
        thread.messages=[{role:'error',text:policyError}];
        if (situation==='accepted') return result({id:body.id,requestId:body.requestId});
        return result({error:policyError},situation==='running'?423:503);
      }
      if (path.startsWith('/api/receipt?')) return result({status:'unknown',requestId:new URLSearchParams(path.split('?')[1]).get('requestId')});
    }});
    p.state.desktopRelay=false;
    delete p.thread.control.writerBusy;
    if (situation==='running') {
      p.thread.status='running';p.thread.control.mode='local';
    }
    if (situation==='history') p.thread.messages=[{role:'error',text:policyError}];
    await settle();p.type('留在原稿');
    if (situation!=='history') {p.send();await settle();}
    assert.doesNotMatch(p.ui.desktopHint.textContent,/可直发电脑原会话|点「发送到电脑原会话」/);
    assert.notEqual(p.ui.controlBadge.textContent,'工作区限制');
    assert.equal(p.run('draft().resumeIssue'),undefined);
    assert.equal(writes(p).length,situation==='history'?0:1);
    if (situation==='uncertain') assert(p.ui.send.disabled && !p.ui.receipt.hidden);
    if (situation==='accepted') assert.equal(p.ui.prompt.value,'');
  }
});

test('uncertain delivery preserves the draft across reload and queries only the original desktop receipt',async()=>{
  for (const code of [0,408,429,503,'unknown','mismatch']) {
    let key;
    const p=phone({route:({path,body,result})=>{
      if (path===endpoint) {
        key=body.requestId;
        if (!code) throw Error('network');
        if (typeof code==='number') return result({},code);
        return result({id:code==='mismatch'?'b':'a',status:'accepted',delivery:code==='unknown'?code:'queued',requestId:key});
      }
      if (path===endpoint+'?requestId='+key) return result({},404);
    }});
    await settle();p.type('断线测试');
    await p.ui.desktopRelaySend.onclick();await settle();
    assert.equal(p.ui.prompt.value,'断线测试');
    assert(p.ui.retrySend.hidden&&p.ui.clearPending.hidden&&p.ui.send.disabled&&p.ui.prompt.readOnly);
    p.ui.retrySend.onclick();p.ui.clearPending.onclick();p.send();await p.ui.desktopRelaySend.onclick();
    assert.equal(writes(p).length,1);
    let delivery='unknown';
    const q=phone({storage:p.storage,route:({path,result,thread})=>{
      if (path===endpoint+'?requestId='+key) {
        if (delivery==='received') thread.control={mode:'ready',canSend:true,desktopDelivery:delivery};
        return result({id:'a',status:'accepted',requestId:key,delivery});
      }
    }});
    await settle();
    assert.equal(q.ui.prompt.value,'断线测试');
    assert(q.ui.send.disabled);
    delivery='received'; await q.ui.checkReceipt.onclick(); await settle();
    assert.equal(q.ui.prompt.value,'');
    assert.equal(q.run('selected'),'a');
    assert.equal(writes(q).length,0);
    assert.equal(q.requests.filter(r=>r.path===endpoint+'?requestId='+key).length,2);
    assert(![...p.requests,...q.requests].some(r=>r.path.startsWith('/api/receipt')));
  }
});

test('confirmed rejection never falls back to a fork, local queue or model call',async()=>{
  for (const code of [403,409,501]) {
    const p=phone({route:({path,result})=>{if(path===endpoint)return result({error:'未受理'},code)}});
    await settle();p.type('保留草稿');
    await p.ui.desktopRelaySend.onclick();await settle();
    assert.equal(p.ui.prompt.value,'保留草稿');
    assert(!p.ui.prompt.readOnly);
    assert.deepEqual(writes(p).map(r=>r.path),[endpoint]);
    assert(!p.requests.some(r=>r.path.startsWith(endpoint+'?')));
  }
});

test('a late acceptance cannot overwrite another draft, restore a revoked project or navigate the user',async()=>{
  for (const scenario of ['switch','change','revoke']) {
    let resolve;
    const p=phone({route:({path,result,body})=>{
      if(path===endpoint)return new Promise(done=>{resolve=()=>done(result({id:'a',requestId:body.requestId,status:'accepted',delivery:'queued'}))});
    }});
    await settle();p.type('原话');
    const task=p.ui.desktopRelaySend.onclick();
    if (scenario==='switch') { p.ui.new.onclick();await settle();p.type('新稿'); }
    if (scenario==='change') p.type('新稿');
    if (scenario==='revoke') { p.state.roots=[];p.state.threads=[];await p.run('refresh()');await settle(); }
    resolve();await task;await settle();
    assert.equal(p.run('selected'),scenario==='change'?'a':null);
    assert.equal(p.ui.prompt.value,scenario==='revoke'?'':'新稿');
    assert.equal(writes(p).length,1);
    if (scenario==='revoke') assert(!p.storage.getItem('sx.drafts.v2')?.includes('原话'));
  }
});

function occupiedPhone(change=()=>{}) {
  const p=phone({route:({path,body,result,thread,state})=>{
    if (path==='/api/send') {
      thread.revision='revBusy';
      thread.control.writerBusy=true;
      const response={error:'电脑仍占用原会话，本次没有发送。',resumeBlocked:'writerBusy',
        requestId:body.requestId,busyRevision:thread.revision};
      change({response,thread,state,p});
      return result(response,423);
    }
    if (path===endpoint) {
      thread.control={mode:'ready',canSend:true,desktopDelivery:'received'};
      thread.revision='revDelivered';
      return result({id:body.id,requestId:body.requestId,status:'accepted',delivery:'received'});
    }
  }});
  delete p.thread.control.writerBusy;
  return p;
}

test('the ordinary arrow offers one confirmed relay after a matching writer rejection',async()=>{
  const p=occupiedPhone();
  await settle();p.type('接着做');
  let prompts=0;
  p.browser.confirm=text=>{
    prompts++;
    assert.match(text,/草稿尚未发送/);
    assert.match(text,/权限和审批/);
    return true;
  };
  p.send();p.send();await settle();
  assert.equal(prompts,1);
  assert.deepEqual(writes(p).map(r=>r.path),['/api/send',endpoint]);
  const [ordinary,relay]=writes(p).map(r=>r.body);
  assert.notEqual(ordinary.requestId,relay.requestId);
  assert.deepEqual([relay.id,relay.text,relay.revision],['a','接着做','revBusy']);
  assert.equal(p.ui.prompt.value,'');
  assert.equal(p.ui.controlBadge.textContent,'桌面已收到');
});

test('cancel keeps the same draft, ordinary retry never escalates, the next arrow asks again',async()=>{
  const p=occupiedPhone();
  await settle();p.type('下一步');
  let prompts=0;
  p.browser.confirm=()=>++prompts>1;
  p.send();await settle();
  assert.equal(prompts,1);
  assert.equal(p.ui.controlBadge.textContent,'原会话直发');
  assert(!p.ui.retryOrdinary.hidden&&!p.ui.retryOrdinary.disabled&&p.ui.continueBranch.hidden);
  assert.equal(p.ui.prompt.value,'下一步');
  await p.ui.retryOrdinary.onclick();await settle();
  assert.equal(prompts,1);
  assert.equal(p.ui.prompt.value,'下一步');
  p.send();p.send();await settle();
  assert.equal(prompts,2);
  assert.deepEqual(writes(p).map(r=>r.path),['/api/send','/api/send',endpoint]);
});

test('a stale, untrusted or ineligible rejection never opens a relay confirmation',async()=>{
  const cases={
    unrelated:({response})=>response.requestId='another',
    legacy:({response})=>delete response.resumeBlocked,
    newer:({thread})=>thread.revision='newer',
    unblocked:({thread})=>thread.control.writerBusy=false,
    revoked:({state})=>state.desktopRelay=false,
    queued:({state})=>state.queue=[{threadId:'a',status:'waiting'}],
    covered:({p})=>p.run("document.querySelectorAll('dialog')[0].showModal()"),
    hidden:({p})=>p.browser.document.hidden=true,
    edited:({p})=>p.type('换成另一条'),
    switched:({p})=>p.run('clearThread()')
  };
  for(const [name,change] of Object.entries(cases)){
    const p=occupiedPhone(change);
    await settle();p.type('不要代发');
    let prompts=0;p.browser.confirm=()=>{prompts++;return true};
    p.send();await settle();
    assert.equal(prompts,0,name);
    assert.deepEqual(writes(p).map(r=>r.path),['/api/send'],name);
    if(name==='revoked') assert.equal(p.ui.controlBadge.textContent,'未开直发');
  }
});

test('the pairing summary and composer explain the project, desktop queue, turn and model without sending',async()=>{
  const p=phone({search:''});
  p.state.queueSupport='supported';
  await settle();
  assert(!p.ui.pairReadiness.hidden);
  assert.match(p.ui.pairReadiness.textContent,/1 个项目.*已授权.*支持原会话队列/);
  assert.equal(writes(p).length,0);
  const a=phone();
  delete a.thread.control.writerBusy;
  a.state.queueSupport='supported';
  await settle();a.type('草稿');
  assert(!a.ui.relayReadiness.hidden);
  assert.match(a.ui.relayReadiness.textContent,/发送时核对.*可直发.*手机所选模型.*沿用桌面设置/);
  a.thread.queueSupport='unsupported';
  await a.run('refresh()');
  assert(a.ui.desktopRelaySend.hidden);
  assert.match(a.ui.relayReadiness.textContent,/不支持.*升级电脑/);
  a.thread.queueSupport='supported';
  a.thread.control={mode:'desktop',canSend:false};
  await a.run('refresh()');
  assert.match(a.ui.relayReadiness.textContent,/正在回答/);
  a.thread.control={mode:'ready',canSend:true};a.state.desktopRelay=false;
  await a.run('refresh()');
  assert.match(a.ui.relayReadiness.textContent,/仅普通发送.*项目权限/);
  assert.equal(writes(a).length,0);
});

test('mobile displays separate desktop delivery stages with a check time and never posts to reconcile a stage',async()=>{
  const p=phone();
  await settle();
  for(const [desktopStage,label,mode] of [['queued','已交桌面','waiting'],['unknown','待核对','waiting'],
      ['received','桌面已收到','desktop'],['answering','已开始回答','desktop'],['answering','已开始回答','ready']]){
    p.thread.control={mode,desktopDelivery:desktopStage==='answering'?'received':desktopStage,desktopStage,
      canSend:mode==='ready',desktopCheckedAt:Date.now()};
    await p.run('refresh()');
    assert.equal(p.ui.controlBadge.textContent,label);
    assert(!p.ui.relayChecked.hidden);
    assert.match(p.ui.relayChecked.textContent,/\d\d:\d\d:\d\d 核对/);
  }
  p.thread.control={mode:'ready',canSend:true};
  await p.run('refresh()');
  assert(p.ui.relayChecked.hidden);
  assert.equal(writes(p).length,0);
});
