import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import path from 'node:path';
import {Catalog, visibleMessages, blockedTurn} from '../catalog.mjs';

const project = path.resolve('演示项目');
const child = path.join(project, '章节');
const other = path.resolve('未授权');
const remote = '0193aedd-1234-7aa8-84e6-922ead70b720';
const thread = {id:remote, source:'vscode', cwd:child, name:'我的桌面对话', updatedAt:20};
const answer = text => ({type:'agentMessage', phase:'final_answer', text});
const prompt = text => ({type:'userMessage', content:[{type:'text', text}]});
const status = expected => err => err.httpStatus === expected;

function fixture(handlers = {}) {
  const calls = [];
  const bridge = new EventEmitter();
  bridge.ready = true;
  bridge.call = async (method, params) => {
    calls.push({method, params});
    if (handlers[method]) return handlers[method](params);
    if (method === 'model/list') return {data:[{model:'standard'}]};
    if (method === 'thread/list') return {data:[thread]};
    throw Error('Unexpected method ' + method);
  };
  const roots = [{id:'main', path:project, desktop:true}];
  const spaces = {
    list: () => roots.map(root => ({...root})),
    match(cwd) {
      const exact = roots.find(r => r.path === cwd);
      if (exact) return {rootId:exact.id, dir:''};
      if (cwd === child && roots.some(r => r.id === 'main')) return {rootId:'main', dir:'章节'};
      return null;
    }
  };
  const catalog = new Catalog(bridge, spaces);
  return {catalog, roots, bridge, callsFor:method => calls.filter(c => c.method === method).map(c => c.params)};
}

test('desktop history retains only visible user and final agent text in chronological order', () => {
  const newest = {startedAt:20, items:[
    prompt('<send_user_message_question_reply>\n[{"question":"哪一章？","answer":"第二章"}]\n</send_user_message_question_reply>'),
    prompt('<send_user_message_question_reply>malformed</send_user_message_question_reply>'),
    {type:'agentMessage', text:'兼容旧版消息'}
  ]};
  const older = {startedAt:10, items:[
    prompt('# AGENTS.md instructions for secret'),
    prompt('  <environment_context>secret</environment_context>'),
    prompt('<system-reminder>secret</system-reminder>'),
    {type:'userMessage', content:[
      {type:'text',text:' 看看附件 '}, {type:'image',url:'secret'}, {type:'localImage',path:'secret'},
      {type:'mention',path:'secret'}
    ]},
    {type:'commandExecution', command:'secret', aggregatedOutput:'secret'},
    {type:'mcpToolCall', result:'secret'},
    {type:'reasoning', text:'secret', summary:['secret']},
    {type:'fileChange', changes:['secret']},
    {type:'agentMessage', phase:'commentary', text:'secret'},
    {...answer('已读取'), startedAtMs:12345}
  ]};
  const turns = [newest, older];
  assert.deepEqual(visibleMessages(turns), [
    {role:'user', text:'看看附件\n〔图片〕\n〔图片〕', at:10000},
    {role:'assistant', text:'已读取', at:12345},
    {role:'user', text:'哪一章？\n第二章', at:20000},
    {role:'assistant', text:'兼容旧版消息', at:20000}
  ]);
  assert.equal(turns[0], newest);
});

test('current account listing follows cursors, skips hidden threads and preserves desktop identity', async () => {
  const {catalog, callsFor} = fixture({
    'thread/list': ({cursor}) => !cursor ? {nextCursor:'threads/2', data:[
      {...thread, status:{type:'active'}, originator:'codex', model:'large', reasoningEffort:'medium', recencyAt:22},
      {...thread, id:'ephemeral', ephemeral:true},
      {...thread, id:'child', parentThreadId:remote},
      {...thread, id:'missing', cwd:''},
      {...thread, id:'agent', source:'subAgent'},
      {...thread, id:'unknown', source:{custom:'other'}}
    ]} : {data:[
      {...thread, id:'cli', source:'cli', name:null, preview:'简短\n  标题'},
      {...thread, id:'server', source:'appServer', name:null, preview:'<environment_context>secret'},
      {...thread, id:'private', cwd:other}
    ]}
  });
  await catalog.refresh();
  const requests = callsFor('thread/list');
  assert.deepEqual(requests.map(r=>r.cursor), [undefined,'threads/2']);
  assert.ok(requests.every(r=>r.currentAccountOnly === true && r.archived === false));
  for (const id of ['ephemeral','child','missing','agent','unknown','private','absent']) {
    assert.equal(catalog.locate(id), null, id);
  }
  assert.deepEqual(catalog.locate(remote), {
    id:'desk-'+remote, source:'desktop', rootId:'main', dir:'章节', workspace:child,
    title:thread.name, updatedAt:22000, model:'large', effort:'medium', desktopBusy:true, status:'idle'
  });
  assert.equal(catalog.locate('cli').title, '简短 标题');
  assert.equal(catalog.locate('server').title, '电脑对话');
  assert.equal(catalog.locate('server').desktopBusy, false);
  assert.deepEqual(catalog.suggestions(), [
    {name:path.basename(child), path:child}, {name:path.basename(other), path:other}
  ]);
});

test('revoking desktop access or removing a directory hides cached threads immediately', async () => {
  const {catalog, roots} = fixture();
  await catalog.refresh();
  assert.equal(catalog.locate(remote).rootId, 'main');
  roots.push({id:'nested', path:child, desktop:false});
  assert.equal(catalog.locate(remote), null);
  roots[1].desktop = true;
  assert.equal(catalog.locate(remote).rootId, 'nested');
  roots[1].desktop = false;
  assert.equal(catalog.locate(remote), null);
  roots.pop();
  assert.equal(catalog.locate(remote).rootId, 'main');
  roots.length = 0;
  assert.equal(catalog.locate(remote), null);
});

test('older page cursor is opaque and the newest turn sets page state', async () => {
  const cursor = 'next/opaque+token==';
  const {catalog, callsFor} = fixture({
    'thread/turns/list': params => !params.cursor ? {nextCursor:cursor, data:[
      {id:'latest', startedAt:12, status:'inProgress', items:[prompt('继续')]},
      {id:'previous', startedAt:10, status:'completed', completedAt:11, items:[answer('好的')]}
    ]} : {data:[{id:'first', startedAt:1, completedAt:4, status:'completed', items:[prompt('开头')]}]}
  });
  await catalog.refresh();
  const {headKey,...head} = await catalog.page(remote, null, 2);
  assert.ok(headKey);
  assert.deepEqual(head, {
    messages:[{role:'assistant',text:'好的',at:10000},{role:'user',text:'继续',at:12000}],
    olderCursor:cursor, desktopBusy:true, lastId:'latest', updatedAt:12000
  });
  const {headKey:olderKey,...tail} = await catalog.page(remote, head.olderCursor, 2);
  assert.notEqual(olderKey,headKey);
  assert.deepEqual(tail, {
    messages:[{role:'user',text:'开头',at:1000}], olderCursor:null, desktopBusy:false, lastId:'first', updatedAt:4000
  });
  for (const bad of [123, {}, 'x'.repeat(2049)]) await assert.rejects(catalog.page(remote,bad),status(400));
  assert.deepEqual(callsFor('thread/turns/list'), [undefined,cursor].map(c => ({
    threadId:remote, sortDirection:'desc', limit:2, cursor:c
  })));
});

test('busy state protects unfinished and incompletely interrupted turns', () => {
  assert.equal(blockedTurn({status:'inProgress'}), true);
  assert.equal(blockedTurn({status:'interrupted', completedAt:null}), true);
  assert.equal(blockedTurn({status:'interrupted', completedAt:11}), false);
  for (const turn of [null,undefined,{}, {status:'unknown'}, {status:'interrupted',completedAt:-1}]) {
    assert.equal(blockedTurn(turn), true);
  }
  for (const turn of [{status:'completed'}, {status:'failed'}]) {
    assert.equal(blockedTurn(turn), false);
  }
});

test('missing status, missing IDs and empty pages cannot authorize a send', async () => {
  let data=[];
  const {catalog}=fixture({'thread/turns/list':()=>({data})});
  await catalog.refresh();
  for(const rows of [[],[{id:'missing-state'}],[{status:'completed'}],[{id:'future',status:'queued'}]]){
    data=rows;
    assert.equal((await catalog.page(remote)).desktopBusy,true);
  }
  data=[{id:'same',status:'completed',items:[answer('first')]}];
  const before=await catalog.page(remote);
  data[0].items=[answer('second')];
  assert.notEqual((await catalog.page(remote)).headKey,before.headKey);
});

test('sensitive form replies do not appear as desktop chat text', () => {
  const question=prompt('<send_user_message_question_reply>[{"question":"输入验证码","answer":"not-visible"}]</send_user_message_question_reply>');
  const messages=visibleMessages([{items:[question]}]);
  assert.equal(messages[0].text,'〔敏感问答已隐藏〕');
});

test('disconnecting invalidates a turn page already in flight', async () => {
  const reply=Promise.withResolvers();
  const {catalog,bridge}=fixture({'thread/turns/list':()=>reply.promise});
  await catalog.refresh();
  const page=catalog.page(remote);
  bridge.ready=false;
  bridge.emit('offline');
  reply.resolve({data:[{id:'old',status:'completed',items:[answer('private')]}]});
  await assert.rejects(page,status(409));
});

test('model list loads visible models and reasoning options across pages, clears on disconnect', async () => {
  const {catalog, bridge, callsFor} = fixture({
    'model/list': ({cursor}) => !cursor ? {nextCursor:'models/2',data:[
      {model:'standard', displayName:'Standard', isDefault:true, defaultReasoningEffort:'medium',
        supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'medium'}]},
      {model:'hidden',hidden:true}, {displayName:'invalid'}
    ]} : {data:[{model:'fast'}]}
  });
  await Promise.all([catalog.refresh(), catalog.refresh()]);
  await catalog.refresh(true);
  const calls = callsFor('model/list');
  assert.deepEqual(calls.map(c=>c.cursor),[undefined,'models/2']);
  assert.ok(calls.every(c=>c.includeHidden === false));
  assert.deepEqual(catalog.models,[
    {id:'standard',name:'Standard',isDefault:true,defaultEffort:'medium',efforts:['low','medium']},
    {id:'fast',name:'fast',isDefault:false,defaultEffort:'',efforts:[]}
  ]);
  assert.equal(callsFor('thread/list').length, 2);
  bridge.ready = false;
  bridge.emit('offline');
  assert.deepEqual(catalog.models, []);
  assert.equal(catalog.locate(remote), null);
  await assert.rejects(catalog.refresh(), status(503));
});

test('a stale refresh cannot repopulate the catalog after permissions change', async () => {
  const started = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const {catalog} = fixture({'thread/list': () => { started.resolve(); return reply.promise; }});
  const refresh = catalog.refresh();
  await started.promise;
  catalog.invalidate();
  reply.resolve({data:[thread]});
  await assert.rejects(refresh, status(409));
  assert.equal(catalog.locate(remote), null);
});
