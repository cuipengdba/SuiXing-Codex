import {savedHint} from './desktop-hint.mjs';

// A second app-server sees saved history, not the desktop's live RPC stream.
// Keep only public commentary and allow-listed action summaries for this turn.
const tools=new Set(['commandExecution','fileChange','mcpToolCall','dynamicToolCall',
  'collabAgentToolCall','webSearch','imageGeneration','contextCompaction','subAgentActivity']);
const secret=/密码|验证码|身份证|口令|银行卡|密钥|私钥|password|one.time.code|api[_ -]?key|secret|access[_ -]?token|authorization:|bearer\s|(?:ghp_|sk-)[a-z\d_-]{12,}/i;
const clean=(s,max=480)=>typeof s==='string'&&!secret.test(s)&&!s.includes('codex-file-citation')?
  s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,max):'';
function questions(items){
  if (!Array.isArray(items)||!items.length||items.length>6) return;
  const result=[];
  for(const q of items){
    if(q?.isSecret||!clean(q?.title)||q.title.length>900||!Array.isArray(q.options??[])||(q.options?.length||0)>8)return;
    const choices=q.options||[];
    if(!choices.every(s=>clean(s)&&s.length<=180))return;
    result.push({title:clean(q.title,900),options:choices.map(s=>clean(s,180))});
  }
  return result;
}
export function summarizeTurn(turn,hint){
  const notes=[],actions=[],pending=new Map();
  let count=0;
  for(const i of turn.items||[]){
    if(i?.type==='agentMessage'){
      if(i.phase==='commentary'&&clean(i.text))notes.push(clean(i.text));
      if(i.id&&i.questions?.length)pending.set(i.id,i.questions);
    }else if(i?.type==='userMessage'&&pending.size){
      for(const v of i.content||[]){
        if(v.type!=='text'||typeof v.text!=='string'||!v.text.trimStart().startsWith('<send_user_message_question_reply>'))continue;
        try{
          const batch=JSON.parse(v.text.trim().replace(/^<send_user_message_question_reply>\s*|\s*<\/send_user_message_question_reply>$/g,''));
          for(const q of batch)pending.delete(JSON.parse(q.questionItemId)[1]);
        }catch{}
      }
    }else if(tools.has(i?.type)){
      const status=i.status==='inProgress'?'running':['completed','failed','declined','interrupted'].includes(i.status)?i.status:'recorded';
      actions.push({type:i.type,status,...(i.type==='fileChange'&&Array.isArray(i.changes)?{files:i.changes.length}:{})});
      count++;
    }
  }
  const ask=hint?.kind==='question'?hint.questions:[...pending.values()].at(-1);
  const kind=ask?'question':hint?.kind==='approval'?'approval':undefined;
  return {notes:notes.slice(-3),actions:actions.slice(-8).reverse(),count,
    ...(kind?{hint:kind,questions:questions(ask)}:{}),
    ...(Number.isFinite(turn.startedAt)&&turn.startedAt>0?{since:turn.startedAt*1000}:{})};
}
export async function desktopProgress(bridge,remote,file,head){
  let turn=head;
  try{
    if(head.itemsView!=='full'){
      const fresh=await bridge.call('thread/turns/list',{threadId:remote,limit:1,sortDirection:'desc',itemsView:'full'});
      turn=fresh?.data?.[0];
      if(!turn||turn.id!==head.id||turn.status!==head.status||turn.completedAt)return;
    }
    const hint=file?await savedHint({file,remote,turnId:turn.id}):undefined;
    return summarizeTurn(turn,hint);
  }catch{return}
}
