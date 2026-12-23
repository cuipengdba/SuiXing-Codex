import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {savedHint} from '../desktop-hint.mjs';

const event=(type,p={})=>({type:'event_msg',payload:{type,...p}});
const item=(type,p={})=>({type:'response_item',payload:{type,...p}});
const call=(call_id,name,args)=>item('function_call',{call_id,name,arguments:JSON.stringify(args)});
const output=call_id=>item('function_call_output',{call_id,output:'private answer'});
const question={question:'请选择方案',header:'hidden',id:'private-id',options:[
  {label:'甲',description:'not displayed'}, {label:'乙',description:'hidden'}]};
const ask=call('call_a','request_user_input',{questions:[question,{question:'补充意见？'}]});
const approval=call('call_b','exec_command',{cmd:'private',sandbox_permissions:'require_escalated',justification:'hidden'});
const expected={kind:'question',questions:[{title:'请选择方案',options:['甲','乙']},{title:'补充意见？',options:[]}]};
const lines=rows=>rows.map(v=>JSON.stringify(v)).join('\r\n')+'\r\n';
function fixture(t){
  const temp=path.resolve(os.tmpdir()), dir=fs.mkdtempSync(path.join(temp,'sx-hint-'));
  t.after(()=>{
    assert.equal(path.dirname(dir),temp);
    assert.match(path.basename(dir),/^sx-hint-[a-zA-Z0-9]{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const remote=randomUUID(), turnId=randomUUID(), home=path.join(dir,'隔离测试');
  const file=path.join(home,'sessions','2026','03','08','rollout-2026-03-08T12-34-56-'+remote+'.jsonl');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const meta={type:'session_meta',payload:{id:remote,cwd:'private'}}, start=event('task_started',{turn_id:turnId});
  const read=overrides=>savedHint({file,home,turnId,remote,...overrides});
  const write=(...rows)=>fs.writeFileSync(file,lines([meta,start,...rows]));
  return {dir,home,file,remote,turnId,meta,start,read,write};
}

test('same-turn questions return only labels and titles, including on Windows verbatim local paths',async t=>{
  const {file,read,write}=fixture(t);
  write(item('reasoning',{content:['private']}),ask,event('agent_message',{message:'private'}));
  const before=fs.readFileSync(file);
  assert.deepEqual(await read(),expected);
  assert.deepEqual(await read({file:path.toNamespacedPath(file)}),expected);
  assert.deepEqual(fs.readFileSync(file),before);
  assert.deepEqual(fs.readdirSync(path.dirname(file)),[path.basename(file)]);
});

test('only the newest unresolved recognized call is shown and answers remove that call',async t=>{
  const {read,write}=fixture(t);
  write(ask,approval);
  assert.deepEqual(await read(),{kind:'approval'});
  write(ask,approval,output('call_b'));
  assert.deepEqual(await read(),expected);
  write(ask,approval,output('call_a'),output('call_b'));
  assert.equal(await read(),undefined);
  write(call('call_x','request_permissions',{permissions:{network:{enabled:true}},reason:'private'}));
  assert.deepEqual(await read(),{kind:'approval'});
  write(call('call_z','exec_command',{cmd:JSON.stringify(approval),sandbox_permissions:'use_default'}));
  assert.equal(await read(),undefined);
});

test('rejects nested, namespaced, unrelated, malformed and duplicate records',async t=>{
  const {read,write}=fixture(t);
  for(const rows of [
    [event('function_call',ask.payload)], [item('message',{role:'assistant',content:JSON.stringify(ask)})],
    [item('function_call',{...ask.payload,namespace:'external'})], [output('call_a')],
    [ask,ask], [ask,output(undefined)], [ask,output('call_a'),ask], [output('call_a'),ask],
    [item('function_call',{...ask.payload,arguments:'{'})],
    [item('function_call',{...ask.payload,call_id:''})],
    [item('function_call',{...ask.payload,arguments:{questions:[question]}})],
    [call('call_c','exec_command',{nested:{sandbox_permissions:'require_escalated'}})],
    [call('call_d','custom_tool',{sandbox_permissions:'require_escalated'})],
  ]){
    write(...rows);
    assert.equal(await read(),undefined);
  }
});

test('ignores sensitive, malformed and unbounded question batches',async t=>{
  const {read,write}=fixture(t);
  for(const questions of [
    [],{},[null],Array(7).fill(question),[question,{...question,is_secret:true}],[{...question,isSecret:true}],
    [{question:'\u202e'}],[{question:' '.repeat(5)}],[{question:'a'.repeat(1601)}],
    [{...question,options:['private']}],[{...question,options:Array(9).fill({label:'A'})}],
    [{...question,options:[{label:'a'.repeat(201)}]}]
  ]){
    write(call('call_q','request_user_input',{questions}));
    assert.equal(await read(),undefined);
  }
});

test('requires the exact opening session and an unambiguously open current turn',async t=>{
  const {meta,start,file,read,write}=fixture(t);
  const other=event('task_started',{turn_id:randomUUID()});
  for(const rows of [
    [start,ask], [meta,ask], [meta,other,ask], [meta,other,ask,start],
    [{type:'session_meta',payload:{id:randomUUID()}},start,ask], [meta,start,ask,meta],
    [meta,start,ask,event('task_complete')], [meta,start,ask,event('turn_aborted')],
    [meta,start,ask,other], [meta,start,ask,start], [meta,start,ask,{type:'turn_context',payload:{turn_id:randomUUID()}}]
  ]){
    fs.writeFileSync(file,lines(rows));
    assert.equal(await read(),undefined);
  }
  write(ask);
  assert.equal(await read({turnId:randomUUID()}),undefined);
  assert.equal(await read({remote:randomUUID()}),undefined);
  fs.writeFileSync(file,lines([meta,other,approval,event('task_complete'),start,ask]));
  assert.deepEqual(await read(),expected);
});

test('incomplete, malformed and non-UTF8 history has no fallback hint',async t=>{
  const {meta,start,file,read}=fixture(t);
  assert.equal(await savedHint(null),undefined);
  assert.equal(await savedHint(),undefined);
  assert.equal(await read(),undefined);
  const valid=lines([meta,start,ask]);
  for(const data of ['',valid.trim(),valid+'{',valid+'{\n',valid+'\n',Buffer.concat([Buffer.from(valid),Buffer.from([255,10])])]){
    fs.writeFileSync(file,data);
    assert.equal(await read(),undefined);
  }
});

test('an isolated CODEX_HOME is honored and an unrelated home cannot be used',async t=>{
  const {dir,home,file,remote,turnId,read,write}=fixture(t);
  const original=process.env.CODEX_HOME;
  t.after(()=>{if(original===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=original});
  write(approval);
  process.env.CODEX_HOME=home;
  assert.deepEqual(await savedHint({file,remote,turnId}),{kind:'approval'});
  process.env.CODEX_HOME=dir;
  assert.equal(await savedHint({file,remote,turnId}),undefined);
  assert.deepEqual(await read(),{kind:'approval'});
});

test('large files inspect only a bounded header and one MiB tail, never guessing a missing start',async t=>{
  const {meta,start,file,read}=fixture(t);
  const big=item('reasoning',{text:'甲'.repeat(800000)});
  const open=fsp.open, ranges=[];
  t.mock.method(fsp,'open',async(...args)=>{
    const handle=await open(...args), read=handle.read.bind(handle);
    handle.read=async(buf,offset,length,start)=>{ranges.push({length,start});return read(buf,offset,length,start)};
    return handle;
  });
  fs.writeFileSync(file,lines([meta,big,start,ask]));
  assert.deepEqual(await read(),expected);
  const limit=1024*1024;
  assert.deepEqual(ranges,[{length:limit/4,start:0},{length:limit,start:fs.statSync(file).size-limit}]);
  fs.writeFileSync(file,lines([meta,start,big,ask]));
  assert.equal(await read(),undefined);
  fs.writeFileSync(file,lines([{type:'session_meta',payload:{...meta.payload,extra:big}},start,ask]));
  assert.equal(await read(),undefined);
});

test('untrusted locations, malformed IDs, alternate names and dot traversal fail before opening',async t=>{
  const {file,home,remote,read,write}=fixture(t);
  write(ask);
  t.mock.method(fsp,'open',()=>assert.fail('unexpected file open'));
  for(const fields of [
    {home:path.dirname(home)}, {home:path.join(home,'sessions')}, {file:path.relative(home,file)},
    {file:file+'.bak'}, {file:file+':other'}, {file:file.replace('rollout-','record-')},
    {file:file.replace('03-08T','03-07T')}, {file:file.replace('sessions','archive')},
    {file:file.replace('sessions',['sessions','..','sessions'].join(path.sep))},
    {file:file.replace(remote,'bad'),remote:'bad'}, {remote:'../'+remote}, {turnId:{}},
    {file:'\\\\server\\share\\'+path.basename(file)}, {home:null}, {file:null}
  ])assert.equal(await read(fields),undefined);
  assert.equal(fsp.open.mock.callCount(),0);
});

test('rejects hardlinks, redirected session directories and non-regular files',async t=>{
  const {home,dir,file,read,write}=fixture(t);
  write(ask);
  const alias=path.join(dir,'alias');
  fs.linkSync(file,alias);
  assert.equal(await read(),undefined);
  fs.unlinkSync(alias);
  const sessions=path.join(home,'sessions'), elsewhere=path.join(dir,'elsewhere');
  fs.renameSync(sessions,elsewhere);
  fs.symlinkSync(elsewhere,sessions,process.platform==='win32'?'junction':'dir');
  assert.equal(await read(),undefined);
  fs.unlinkSync(sessions);
  fs.renameSync(elsewhere,sessions);
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.equal(await read(),undefined);
});

test('discards replaced files and concurrent appends even for otherwise valid records',async t=>{
  const {file,read,write}=fixture(t);
  write(ask);
  const open=fsp.open;
  const before=t.mock.method(fsp,'open',async(...args)=>{
    fs.renameSync(file,file+'.old');
    write(ask);
    return open(...args);
  });
  assert.equal(await read(),undefined);
  before.mock.restore();
  t.mock.method(fsp,'open',async(...args)=>{
    const handle=await open(...args), original=handle.read.bind(handle);
    handle.read=async(...args)=>{
      const bytes=await original(...args);
      fs.appendFileSync(file,lines([output('call_a')]));
      return bytes;
    };
    return handle;
  });
  assert.equal(await read(),undefined);
});
