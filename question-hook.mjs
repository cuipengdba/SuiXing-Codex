import path from 'node:path';
import {readHook} from './approval-hook.mjs';
import {uuid,callKey,exchangeQuestions,validItems} from './question-link.mjs';

export function nativeItems(name,args){
  const async=name==='request_user_input_async';
  if((!async&&name!=='request_user_input')||!Array.isArray(args?.questions)||Object.keys(args).length!==1)return;
  const items=[],keys=new Set();
  const fields=async?['title','options']:['header','question','id','options','is_other','isOther','is_secret','isSecret'];
  for(const q of args.questions){
    if(!q||Object.keys(q).some(k=>!fields.includes(k))||
       [q.is_secret,q.isSecret].some(v=>v!==undefined&&v!==false)||
       [q.is_other,q.isOther].some(v=>v!==undefined&&typeof v!=='boolean')||
       (q.isOther!==undefined&&q.is_other!==undefined&&q.isOther!==q.is_other)||
       (q.options!=null&&!Array.isArray(q.options)))return;
    if(!async&&q.options?.some(o=>!o||Object.keys(o).some(k=>!['label','description'].includes(k))))return;
    const key=async?String(items.length):q.id;
    if(!callKey(key)||keys.has(key)||key in Object.prototype)return;
    keys.add(key);
    const options=(q.options??[]).map(o=>async?{label:o,description:''}:{label:o?.label,description:o?.description??''});
    items.push({text:async?q.title:q.question,header:q.header??'',options,
      free:!options.length||(q.isOther??q.is_other??true),multiple:false});
  }
  return validItems(items)?items:undefined;
}
export function hookRequest(v){
  if(v?.hook_event_name!=='PreToolUse'||v.agent_id||v.agent_type||!uuid(v.session_id)||!uuid(v.turn_id)||
    !callKey(v.tool_use_id)||typeof v.cwd!=='string'||!path.isAbsolute(v.cwd))return;
  const items=nativeItems(v.tool_name,v.tool_input);
  if(items)return {remote:v.session_id,turn:v.turn_id,callId:v.tool_use_id,cwd:v.cwd,items,hook:true};
}
export function feedback(input,reply){
  if(!Array.isArray(reply?.answers)||reply.answers.length!==input.items.length||
     !reply.answers.every((a,i)=>a.question===input.items[i].text&&typeof a.answer==='string'&&a.answer.trim()))return;
  // PreToolUse can stop a duplicate prompt and return a reason to this tool
  // call. It cannot impersonate an app-server requestUserInput RPC response.
  return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',
    permissionDecisionReason:'随行Codex 已收到用户在手机上的逐项回答，取消重复提问。以下仅为这次问题的回答，不代表工具授权。请根据回答继续当前任务。\n'+JSON.stringify(reply)}};
}
if(process.argv[2]==='--question-request'&&process.argv[1]&&!path.relative(process.argv[1],import.meta.filename)){
  try{
    const request=hookRequest(await readHook());
    if(request)await exchangeQuestions(request,async result=>{
      const response=feedback(request,result);
      if(!response)return false;
      await new Promise((ok,bad)=>process.stdout.write(JSON.stringify(response)+'\n',e=>e?bad(e):ok()));
      return true;
    });
  }catch{} // Empty output leaves the question on the desktop.
}
