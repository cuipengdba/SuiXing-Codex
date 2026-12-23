import {exchange,listenLocal} from './approval-hook.mjs';

const file='question-link.json';
export const listenQuestions=(store,broker)=>listenLocal(store,broker,file,250000);
export const exchangeQuestions=(request,respond,signal)=>exchange(file,request,252000,respond,signal);

export const uuid=v=>typeof v==='string'&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(v);
export const callKey=v=>typeof v==='string'&&/^[\w-]{1,200}$/.test(v);
const sensitive=/密码|口令|验证码|校验码|私钥|密钥|银行卡|助记词|访问令牌|身份证|password|passwd|passphrase|one.time.code|\botp\b|private.key|api[_ -]?key|access[_ -]?token|authorization:|bearer\s|(?:ghp_|sk-)[a-z\d_-]{12,}/i;
export const plain=(v,n)=>typeof v==='string'&&v.trim()&&v.length<=n&&v.isWellFormed()&&
  !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(v)&&!sensitive.test(v);

// A large tool result can be truncated by the host. Require room for the
// question text and all selectable choices before offering the form.
function fits(items){
  const answers=items.map(q=>({question:q.text,answer:q.multiple?q.options.map(o=>o.label):
    q.options.map(o=>o.label).reduce((a,b)=>Buffer.byteLength(JSON.stringify(a))>Buffer.byteLength(JSON.stringify(b))?a:b,'…')}));
  return Buffer.byteLength(JSON.stringify({answers}))<=10000;
}
export function validItems(items){
  return Array.isArray(items)&&items.length>=1&&items.length<=6&&
    items.every(q=>{
      const o=q?.options;
      return plain(q?.text,1600)&&(q.header===''||plain(q.header,120))&&
        typeof q.free==='boolean'&&typeof q.multiple==='boolean'&&Array.isArray(o)&&o.length<=8&&
        (q.multiple?!q.free&&o.length>=2:q.free||o.length>0)&&
        o.every(a=>plain(a?.label,200)&&(a.description===''||plain(a.description,600)))&&
        new Set(o.map(a=>a.label.trim())).size===o.length;
    })&&new Set(items.map(q=>q.text.trim())).size===items.length&&Buffer.byteLength(JSON.stringify(items))<=56000&&fits(items);
}
export function mcpItems(args){
  if(!Array.isArray(args?.questions)||Object.keys(args).length!==1)return;
  const items=[];
  for(const q of args.questions){
    if(!q||Object.keys(q).some(k=>!['text','options','free','multiple'].includes(k))||
       (q.options!==undefined&&!Array.isArray(q.options)))return;
    const options=(q.options??[]).map(label=>({label,description:''}));
    items.push({text:q.text,header:'',options,free:q.free??!options.length,multiple:q.multiple??false});
  }
  return validItems(items)?items:undefined;
}
export function decodeAnswers(items,values){
  if(!validItems(items)||!Array.isArray(values)||values.length!==items.length)return;
  const answers=[];
  for(const [i,q] of items.entries()){
    const v=values[i];
    const option=n=>Number.isInteger(n)&&n>=0&&n<q.options.length?q.options[n].label:undefined;
    let answer;
    if(q.multiple){
      if(!Array.isArray(v)||!v.length||new Set(v).size!==v.length||!v.every(option))return;
      answer=v.map(option);
    }else{
      answer=option(v)??(q.free&&plain(v,1600)?v.trim():undefined);
      if(!answer)return;
    }
    answers.push({question:q.text,answer});
  }
  return {answers};
}
