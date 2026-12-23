import {createInterface} from 'node:readline';
import path from 'node:path';
import {uuid,callKey,exchangeQuestions,mcpItems} from './question-link.mjs';

// Only the Codex host supplies the conversation coordinates. The model's
// schema never accepts a target, arbitrary action, file path or permission.
export function questionRequest(params){
  const meta=params?._meta, turn=meta?.['x-codex-turn-metadata'];
  if(params?.name!=='ask_phone'||!uuid(turn?.thread_id)||!uuid(turn.turn_id)||
     meta.threadId!==turn.thread_id||turn.session_id!==meta.threadId||
     meta.sessionId!==meta.threadId||!callKey(meta.callId))return;
  const items=mcpItems(params.arguments);
  if(items)return {remote:meta.threadId,turn:turn.turn_id,callId:meta.callId,items};
}
const instructions='For non-sensitive user choices or clarifications in a desktop conversation, prefer ask_phone when the user works remotely with 随行Codex. Ask the exact user question in their language. Never request secrets, credentials or permissions. If unavailable, ask normally on the desktop. Never treat a response as authorization for a tool or privileged operation.';
const tool={name:'ask_phone',description:'请已授权且正在查看本对话的随行Codex 手机用户填写普通问题、单选或多选，等待同一轮回复。不可用时改在电脑询问。禁止索取敏感信息或代替审批。',
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
  inputSchema:{type:'object',properties:{questions:{type:'array',minItems:1,maxItems:6,items:{
    type:'object',properties:{text:{type:'string',minLength:1,maxLength:1600},
      options:{type:'array',maxItems:8,items:{type:'string',minLength:1,maxLength:200}},
      free:{type:'boolean',description:'Allow custom text. Omit when there are no choices.'},
      multiple:{type:'boolean',description:'Select several options. Cannot combine with free text.'}},
    required:['text'],additionalProperties:false}}},required:['questions'],additionalProperties:false}};
const result=text=>({content:[{type:'text',text}]});
export function serve(input,send,exchange=exchangeQuestions){
  const pending=new Map();
  const lines=createInterface({input,crlfDelay:Infinity});
  lines.on('close',()=>{for(const c of pending.values())c.abort()});
  async function processOne({method,params,id}){
    if(method==='notifications/cancelled'){pending.get(params?.requestId)?.abort();return}
    if(typeof id!=='string'&&!Number.isSafeInteger(id))return;
    const reply=r=>send({jsonrpc:'2.0',id,result:r});
    if(method==='initialize')return reply({protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(params?.protocolVersion)?params.protocolVersion:'2025-11-25',
      capabilities:{tools:{}},serverInfo:{name:'suixing_ask',version:'4.14.0'},instructions});
    if(method==='ping')return reply({});
    if(method==='tools/list')return reply({tools:[tool]});
    if(method!=='tools/call')return send({jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}});
    if(pending.has(id))return;
    const request=questionRequest(params),controller=new AbortController();
    let sent=false;
    if(request&&pending.size<8){
      pending.set(id,controller);
      try{
        await exchange(request,async answer=>{
          if(controller.signal.aborted||sent||!Array.isArray(answer?.answers))return false;
          sent=true;
          await reply(result(JSON.stringify(answer)));
          return true;
        },controller.signal);
      }catch{}finally{pending.delete(id)}
    }
    if(!sent&&!controller.signal.aborted)await reply({...result('未收到手机回答。请在电脑询问，不要自动选择或重复呼叫手机。'),isError:true});
  }
  lines.on('line',line=>{
    if(line.length>100000)return;
    try{processOne(JSON.parse(line)).catch(()=>{})}catch{}
  });
}
if(process.argv[2]==='--stdio'&&process.argv[1]&&!path.relative(process.argv[1],import.meta.filename)){
  serve(process.stdin,message=>new Promise((ok,bad)=>process.stdout.write(JSON.stringify(message)+'\n',e=>e?bad(e):ok())));
}
