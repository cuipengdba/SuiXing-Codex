import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {PassThrough} from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {DesktopQuestions,matchesCall} from '../desktop-questions.mjs';
import {nativeItems,hookRequest,feedback} from '../question-hook.mjs';
import {decodeAnswers,mcpItems,validItems} from '../question-link.mjs';
import {configureTool,mcpSpec} from '../question-setup.mjs';
import {serve,questionRequest} from '../phone-questions.mjs';

const native='request_user_input',asyncName=native+'_async';
const ask={questions:[{text:'格式',options:['文档','幻灯片']},{text:'标题'},{text:'章节',options:['起因','结论','建议'],multiple:true}]};
const answers=[1,'第一次回顾',[0,2]];
const items=mcpItems(ask);
const params=(remote=randomUUID(),turn=randomUUID())=>({name:'ask_phone',arguments:ask,
  _meta:{callId:'call_'+randomUUID(),threadId:remote,sessionId:remote,
    'x-codex-turn-metadata':{thread_id:remote,session_id:remote,turn_id:turn}}});
test('同一批答卷按原题顺序提交，拒绝越界、重复、多选少答和超长内容',()=>{
  assert.deepEqual(decodeAnswers(items,answers).answers.map(a=>a.answer),['幻灯片','第一次回顾',['起因','建议']]);
  for(const bad of [[],[0,'x'],[1,' ',[0]],['a','x',[0]],[2,'a',[0]],[true,'x',[1]],
    [0,'x',[0,0]],[0,'x',[]],[0,'x',[0,4]],[0,'x',1],[1,'x'.repeat(1601),[0]]])
    assert(!decodeAnswers(items,bad));
  assert(!validItems([{text:{trim:1}}]));
  assert(!mcpItems({...ask,remote:'elsewhere'}));
  assert(!mcpItems({questions:[{text:'标签',options:['x','x']}]}));
  assert(!mcpItems({questions:[{text:'填写验证码'}]}));
});
test('只从 Codex 元数据获取会话和轮次，题面必须能与调用一一匹配',()=>{
  const p=params(),r=questionRequest(p),call={name:p.name,namespace:'mcp__suixing_ask',arguments:JSON.stringify(ask),call_id:r.callId};
  assert(matchesCall(r,call));
  for(const fields of [{call_id:'replaced'},{namespace:'other'},{name:'request_user_input'},{arguments:'{}'}])
    assert(!matchesCall(r,{...call,...fields}));
  assert(!questionRequest({...p,_meta:{...p._meta,threadId:randomUUID()}}));
  assert(!questionRequest({...p,name:'other'}));
  assert(!questionRequest({...p,_meta:null}));
});
test('原生普通问题按钩子反馈返回，不批准命令，不匹配未知工具、口令或子代理',()=>{
  const q={id:'q1',question:'请选择格式',options:[{label:'文档',description:'推荐'}]};
  const v={hook_event_name:'PreToolUse',tool_name:native,tool_input:{questions:[q]},session_id:randomUUID(),
    turn_id:randomUUID(),tool_use_id:'call_demo',cwd:process.cwd()};
  const r=hookRequest(v);
  assert(matchesCall(r,{namespace:'message_user',name:native,call_id:r.callId,arguments:JSON.stringify(v.tool_input)}));
  const data=feedback(r,decodeAnswers(r.items,['表格'])).hookSpecificOutput;
  assert.equal(data.permissionDecision,'deny');
  assert.match(data.permissionDecisionReason,/表格/);
  assert(!feedback(r,{answers:[{question:'其它',answer:'x'}]}));
  assert(!hookRequest({...v,agent_id:'sub'}));
  for(const k of ['Bash','apply_patch','request_permissions'])assert(!hookRequest({...v,tool_name:k}));
  for(const patch of [{is_secret:true},{isSecret:true},{multiSelect:true},{question:'输入密码'},{options:[{label:'yes',secret:true}]}])
    assert(!nativeItems(native,{questions:[{...q,...patch}]}));
  const asyncArgs={questions:[{title:'新标题'},{title:'要附件吗',options:['要','不要']}]};
  const asyncHook=hookRequest({...v,tool_name:asyncName,tool_input:asyncArgs});
  assert(matchesCall(asyncHook,{name:asyncName,call_id:r.callId,arguments:JSON.stringify(asyncArgs)}));
  assert.deepEqual(decodeAnswers(asyncHook.items,['报告',1]).answers.map(a=>a.answer),['报告','不要']);
});
test('MCP 取消会关闭等待中的题卡且不回填，不暴露任意动作',async()=>{
  const input=new PassThrough(), sent=[];
  let signal;
  serve(input,async value=>sent.push(value),async(_q,reply,s)=>{
    signal=s;
    await new Promise(ok=>s.addEventListener('abort',ok));
    assert(!await reply({answers:[]}));
  });
  const line=v=>input.write(JSON.stringify(v)+'\n');
  line({method:'tools/list',id:1});line({method:'tools/call',id:2,params:params()});
  line({method:'notifications/cancelled',params:{requestId:2}});await delay(5);
  assert(signal.aborted);assert.equal(sent.length,1);
  assert.deepEqual(sent[0].result.tools.map(t=>t.name),['ask_phone']);
  input.end();
});
test('桌面答题工具只写本机专属键，保留版本锁，外部同名配置不覆盖',async()=>{
  const home=path.resolve('demo'),config={};
  let writes=0;
  const b={async call(method,args){
    if(method==='config/read')return {layers:[{name:{type:'user',file:path.join(home,'config.toml')},version:'QA',config}]};
    assert.equal(method,'config/value/write');assert.equal(args.keyPath,'mcp_servers.suixing_ask');
    assert.equal(args.expectedVersion,'QA');
    config.mcp_servers={suixing_ask:args.value??undefined};writes++;return {status:'ok'};
  }};
  const call=action=>configureTool(b,home,home,action);
  assert((await call('install')).changed);
  assert.deepEqual(config.mcp_servers.suixing_ask,mcpSpec(home));
  assert(!(await call('install')).changed);
  assert((await call('remove')).changed);
  config.mcp_servers.suixing_ask={command:'custom'};
  for(const action of ['install','remove'])await assert.rejects(call(action),{httpStatus:409});
  assert.equal(writes,2);
});

async function fixture(t,ttl){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'suixing-test-'));
  const saved=process.env.CODEX_HOME;
  process.env.CODEX_HOME=home;
  const signal=new AbortController(), sent=[];
  t.after(()=>{
    signal.abort();
    if(saved===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=saved;
    assert.equal(path.dirname(home),path.resolve(os.tmpdir()));
    assert.match(path.basename(home),/^suixing-test-[a-zA-Z0-9]{6}$/);
    fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
  });
  const request=questionRequest(params()),{remote,turn,callId}=request;
  const accountKey=randomUUID(), workspace=process.cwd();
  const row={remote,id:'desk-'+remote,accountKey,rootId:'r',workspace,source:'desktop',lastId:turn,desktopBusy:true};
  const file=path.join(home,'sessions','2026','01','12','rollout-2026-01-12T13-15-35-'+remote+'.jsonl');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const log=(type,payload)=>fs.appendFileSync(file,JSON.stringify({type,payload})+'\n');
  log('session_meta',{id:remote});
  log('event_msg',{type:'task_started',turn_id:turn});
  log('response_item',{type:'function_call',call_id:callId,name:'ask_phone',namespace:'mcp__suixing_ask',arguments:JSON.stringify(ask)});
  const jobs={bridge:{ready:true,accountKey},threads:[row],visible:()=>true,active:new Map(),
    catalog:{generation:1,current:()=>true,locate:()=>row,entries:new Map([[remote,{historyFile:file}]]),
      page:async()=>({lastId:row.lastId,desktopBusy:row.desktopBusy})}};
  const broker=new DesktopQuestions(jobs,ttl),device={id:'test',allowed:true};
  const valid=()=>device.allowed;
  broker.watch(row,device,valid);
  const wait=broker.receive(request,signal.signal,async result=>{sent.push(result);return true});
  const view=()=>broker.decorate({},row,device).question;
  for(let i=0;i<100&&!view();i++)await delay(10);
  const card=view();
  assert(card?.desktop);
  const submit=()=>broker.answer(row,device,card.id,answers,valid);
  return {submit,view,wait,device,jobs,sent,broker,row,complete:()=>log('response_item',{type:'function_call_output',call_id:callId})};
}
test('同一原题只能回答一次，两个并发提交只交付第一份',async t=>{
  const f=await fixture(t);
  assert(!f.broker.decorate({},f.row,{...f.device}).question);
  const outcomes=await Promise.allSettled([f.submit(),f.submit()]);
  await f.wait;
  assert.equal(f.sent.length,1);
  assert.equal(outcomes.filter(r=>r.status==='rejected'&&r.reason.httpStatus===409).length,1);
  assert(!f.view());
});
for(const [label,alter] of Object.entries({
  '切换电脑账号':f=>{f.jobs.bridge.accountKey=randomUUID()},
  '设备撤权':f=>{f.device.allowed=false},
  '轮次变化':f=>{f.row.lastId=randomUUID()},
  '原题已有答复':f=>f.complete(),
  '工作区被移除':f=>{f.jobs.catalog.generation++},
  '超过答题时间':async()=>delay(510)
}))test(label+'时旧题无法提交',async t=>{
  const f=await fixture(t,label==='超过答题时间'?450:10000);
  await alter(f);
  await assert.rejects(f.submit(),{httpStatus:409});
  assert.equal(f.sent.length,0);
});
