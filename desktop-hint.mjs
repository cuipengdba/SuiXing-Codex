import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HEAD=256*1024, TAIL=1024*1024;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(s);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const utf8=new TextDecoder('utf-8',{fatal:true});

function localPath(input){
  if(typeof input!=='string'||input.length>32767||!input.isWellFormed())return;
  if(process.platform==='win32'){
    // Codex can return a verbatim local drive path. Never open UNC or device paths.
    input=input.replaceAll('/','\\').replace(/^\\\\\?\\(?=[a-z]:\\)/i,'');
    if(!/^[a-z]:\\/i.test(input))return;
  }
  if(!path.isAbsolute(input))return;
  const rest=input.slice(path.parse(input).root.length);
  if(rest.split(path.sep).some(s=>!s||/[<>:"\\|?*\x00-\x1f]|[ .]$/.test(s)))return;
  return input;
}

function rollout(file,home,remote){
  const base=localPath(home), full=localPath(file);
  if(!base||!full||typeof remote!=='string'||!uuid.test(remote))return;
  const parts=path.relative(base,full).split(path.sep);
  if(parts.length!==5||parts[0]!=='sessions')return;
  const [,year,month,day,name]=parts, date=[year,month,day].join('-');
  if(!/^\d{4}-\d\d-\d\d$/.test(date)||new Date(date).toISOString().slice(0,10)!==date)return;
  if(!name.startsWith('rollout-'+date+'T')||!name.endsWith('-'+remote+'.jsonl')||
     !/^rollout-\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3])-[0-5]\d-[0-5]\d-[\da-f-]{36}\.jsonl$/i.test(name))return;
  return path.join(base,...parts);
}

// Check the entire path before opening, then verify the handle and path against
// the same snapshot before using the result. Discard concurrent appends too.
async function checked(file){
  const root=path.parse(file).root;
  let current=root;
  for(const part of path.dirname(file).slice(root.length).split(path.sep)){
    current=path.join(current,part);
    const s=await fs.lstat(current);
    if(!s.isDirectory()||s.isSymbolicLink())return;
  }
  const s=await fs.lstat(file,{bigint:true});
  if(s.isFile()&&s.nlink===1n&&s.size>0n&&s.size<=BigInt(Number.MAX_SAFE_INTEGER)&&
     !path.relative(file,await fs.realpath(file)))return s;
}
const same=(a,b)=>b?.isFile()&&b.nlink===1n&&a.dev===b.dev&&a.ino===b.ino&&
  a.size===b.size&&a.ctimeNs===b.ctimeNs&&a.mtimeNs===b.mtimeNs;

async function read(handle,start,length){
  const data=Buffer.alloc(length);
  const {bytesRead}=await handle.read(data,0,length,start);
  if(bytesRead!==length)throw Error();
  return data;
}

const label=(s,max)=>typeof s==='string'&&s.length<=max&&s.isWellFormed()&&s.trim()&&
  !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s);
function questionHint(questions){
  if(!Array.isArray(questions)||!questions.length||questions.length>6)return;
  const items=[];
  for(const q of questions){
    if(!object(q)||!label(q.question,1600)||[q.is_secret,q.isSecret].some(v=>v!==undefined&&v!==false))return;
    const choices=q.options??[];
    if(!Array.isArray(choices)||choices.length>8||choices.some(o=>!label(o?.label,200)))return;
    items.push({title:q.question.trim(),options:choices.map(o=>o.label.trim())});
  }
  return {kind:'question',questions:items};
}

// Saved tool calls can already be resolved on the desktop. This is strictly
// a display hint. No request IDs, command text, arguments or outputs leave here.
function currentHint(data,turnId,match){
  let started=false;
  const calls=new Set(), pending=new Map();
  for(const line of utf8.decode(data).split('\n')){
    const row=JSON.parse(line), p=row?.payload;
    if(typeof row?.type!=='string'||!object(p)||row.type==='session_meta')return;
    if((row.type==='event_msg'||row.type==='response_item')&&typeof p.type!=='string')return;
    if(row.type==='event_msg'&&p.type==='task_started'){
      if(started||!id(p.turn_id))return;
      started=p.turn_id===turnId;
      continue;
    }
    if(!started)continue;
    if((row.type==='turn_context'||p.turn_id!=null)&&p.turn_id!==turnId)return;
    if(row.type==='event_msg'&&['task_complete','turn_aborted','turn_complete','turn_started','task_aborted'].includes(p.type))return;
    if(row.type!=='response_item')continue;
    if(p.type==='function_call_output'){
      if(!id(p.call_id))return;
      pending.delete(p.call_id);
      calls.add(p.call_id); // An out-of-order or reused ID cannot become pending again.
      continue;
    }
    if(p.type!=='function_call')continue;
    if(!id(p.call_id)||calls.has(p.call_id))return;
    calls.add(p.call_id);
    if(match){
      if(match(p))pending.set(p.call_id,true);
      continue;
    }
    if(p.namespace!=null||!['request_user_input','request_permissions','exec_command'].includes(p.name))continue;
    if(typeof p.arguments!=='string')return;
    const args=JSON.parse(p.arguments);
    if(!object(args))return;
    if(p.name==='request_user_input'){
      const hint=questionHint(args.questions);
      if(!hint)return;
      pending.set(p.call_id,hint);
    }else if(p.name==='request_permissions'||args.sandbox_permissions==='require_escalated'){
      pending.set(p.call_id,{kind:'approval'});
    }
  }
  return [...pending.values()].at(-1);
}

// Call only for an authorized, still-open desktop turn confirmed by app-server.
export async function savedHint(options,match){
  let handle;
  try{
    const {file,remote,turnId,home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex')}=options??{};
    if(!id(turnId))return;
    const target=rollout(file,home,remote);
    if(!target)return;
    const before=await checked(target);
    if(!before)return;
    handle=await fs.open(target,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
    if(!same(before,await handle.stat({bigint:true})))return;
    // A task can contain large image/tool outputs before a live question.
    // Only the local broker requests the wider window, never passive polling.
    const size=Number(before.size), limit=match?16*TAIL:TAIL, small=size<=limit;
    const head=await read(handle,0,small?size:HEAD), end=head.indexOf(10);
    if(end<0||end>=HEAD)return;
    const meta=JSON.parse(utf8.decode(head.subarray(0,end)));
    if(meta?.type!=='session_meta'||meta.payload?.id!==remote)return;
    // Ignore an incomplete first line of a tail window. A matching task_started
    // must be visible in full, as must the newline after the last record.
    const tail=small?head:await read(handle,size-limit,limit);
    const start=tail.indexOf(10)+1;
    if(!start||tail.at(-1)!==10||start>=tail.length-1)return;
    const result=currentHint(tail.subarray(start,-1),turnId,match);
    if(result&&same(before,await handle.stat({bigint:true}))&&same(before,await checked(target)))return result;
  }catch{
    // Missing, incomplete, moved or unsupported history is normal.
  }finally{
    if(handle)await handle.close().catch(()=>{});
  }
}
