import {randomBytes,randomInt,randomUUID,timingSafeEqual,createHash} from 'node:crypto';
import QRCode from 'qrcode';
import {fault} from './jobs.mjs';
import {binding,forget,restore,save} from './device-store.mjs';
const token=()=>randomBytes(32).toString('base64url');
const hash=s=>createHash('sha256').update(s).digest();
const same=(a,b)=>timingSafeEqual(hash(a),hash(b));
export const cookie='__Host-sx';
export const maxAge=60*60*24*7;
export function readCookie(headers,key){
  const x=String(headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(key+'='));
  return x.length===1?x[0].slice(key.length+1):'';
}
export class Pairing{
  #context=null;
  #file=null;
  constructor(revoke){this.records=new Map();this.revoke=revoke;this.failures=[];this.challenge=null}
  get persistent(){return !!this.#context}
  get cookieAge(){return this.#context?.days===30?30*86400:maxAge}
  resume(options){
    try{
      const ctx=binding(options);
      if(this.#context?.key!==ctx.key||this.#file!==ctx.file){
        this.suspend();
        if(this.#file&&this.#file!==ctx.file)forget(this.#file);
        this.#file=ctx.file;
        this.records=restore(ctx);
        this.#context=ctx;
      }
      this.clean();
      return [...this.records.values()].filter(d=>!d.pending).length;
    }catch{
      this.suspend();
      fault('无法恢复固定入口授权，请在电脑检查设置。',503);
    }
  }
  persist(){
    if(!this.#context)return;
    try{save(this.#context,this.records)}
    catch{
      this.suspend();
      fault('设备授权保存失败，已暂停授权，请在电脑检查。',503);
    }
  }
  suspend(){
    this.challenge=null;
    this.#context=null;
    const ids=[...this.records.keys()];
    for(const d of this.records.values())d.desktopApproval=false;
    this.records.clear();
    for(const id of ids)this.revoke?.(id);
  }
  reset(file=this.#file){
    this.suspend();
    try{
      if(this.#file)forget(this.#file);
      if(file&&file!==this.#file)forget(file);
      this.#file=null;
    }catch{fault('未能清除保存的设备授权，请检查存储目录。',503)}
  }
  clean(){
    const now=Date.now();
    this.failures=this.failures.filter(t=>now-t<60000);
    if(this.challenge?.expires<now)this.challenge=null;
    for(const d of this.records.values())if(d.expires<=now)this.remove(d.id);
  }
  async issue(url){
    this.clean();
    if(!url||this.#context&&this.#context.origin!==url)fault('远程连接还未就绪。',409);
    const code=String(randomInt(1e12)).padStart(12,'0'),secret=token();
    const challenge={code,secret,expires:Date.now()+5*60000,attempts:0};
    this.challenge=challenge;
    challenge.qr=await QRCode.toDataURL(url+'/#pair='+secret,{errorCorrectionLevel:'M',margin:4,width:420,color:{dark:'#103438',light:'#ffffff'}});
  }
  pair(input,agent){
    this.clean();
    if(this.failures.length>=18)fault('尝试次数过多，请稍后再试。',429);
    const c=this.challenge,code=typeof input==='string'?input.replace(/\s/g,''):'';
    if(!c||!code||!same(code,c.secret)&&!same(code,c.code)){
      this.failures.push(Date.now());
      if(c&&++c.attempts>=6)this.challenge=null;
      fault('配对码无效或已过期，请在电脑重新生成。',403);
    }
    if(this.records.size>=8)fault('已达设备上限，请在电脑上移除旧设备。',409);
    this.challenge=null;
    const value=token();
    const d={id:randomUUID(),pending:true,digest:hash(value),check:String(randomInt(10000)).padStart(4,'0'),
      device:/iphone/i.test(agent)?'iPhone':/ipad/i.test(agent)?'iPad':/android/i.test(agent)?'Android':'浏览器',
      expires:Date.now()+2*60000,lastSeen:Date.now()};
    this.records.set(d.id,d);return {value,check:d.check};
  }
  lookup(value,active=true){
    this.clean();
    if(typeof value!=='string'||value.length!==43)return null;
    const h=hash(value);
    for(const r of this.records.values())if(timingSafeEqual(r.digest,h)){
      if(!active&&this.#context)return r;
      r.lastSeen=Date.now();
      // Only trusted, active devices refresh the optional inactivity window.
      if(!r.pending&&this.#context?.days===30&&r.lastSeen+this.cookieAge*1000-r.expires>=300000){
        r.expires=r.lastSeen+this.cookieAge*1000;
        this.persist();
      }
      return r;
    }
    return null;
  }
  decide(id,allow){
    this.clean();const d=this.records.get(id);if(!d?.pending||typeof allow!=='boolean')fault('配对申请已过期。',409);
    if(allow){d.pending=false;d.lastSeen=Date.now();d.expires=d.lastSeen+this.cookieAge*1000;delete d.check;this.persist()}
    else this.remove(id);
  }
  remove(id){
    const d=this.records.get(id);
    if(!this.records.delete(id))return;
    d.desktopApproval=false;
    try{this.revoke?.(id)}finally{if(!d.pending)this.persist()}
  }
  info(){
    this.clean();const c=this.challenge;
    const arr=[...this.records.values()].map(({id,device,expires,lastSeen,pending,check,roots,scopeVersion,readOnly,desktopRelay,desktopApproval})=>
      ({id,device,expires,lastSeen,pending,...(pending?{check}:{roots:roots?.slice(),scopeVersion,readOnly,desktopRelay,
        desktopApproval:desktopApproval===true&&desktopRelay===true&&readOnly===false,persistent:this.persistent})}));
    return {persistent:this.persistent,pairingDays:this.cookieAge/86400,
      link:c&&c.qr?{qr:c.qr,code:c.code,expires:c.expires}:null,
      pending:arr.filter(d=>d.pending),devices:arr.filter(d=>!d.pending)};
  }
}
