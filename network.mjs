import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import {isIP} from 'node:net';
import {createHash,randomBytes} from 'node:crypto';
import {createInterface} from 'node:readline';
import QRCode from 'qrcode';

function reject(message,httpStatus=400){throw Object.assign(new Error(message),{httpStatus})}
const interval=30000,deadline=8000;
export function privateOrigin(value){
  const invalid=()=>reject('请填写完整 HTTPS 源地址，仅包含主机和可选端口。');
  if(typeof value!=='string'||value.length>280||value.trim()!==value)invalid();
  // The URL parser normalizes credentials, dot paths and non-canonical IPv4.
  // Reject them before normalization, including empty query/fragment markers.
  const match=/^https:\/\/(\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::[1-9][0-9]{0,4})?\/?$/i.exec(value);
  if(!match||!URL.canParse(value))invalid();
  const u=new URL(value),h=u.hostname;
  if(match[1].toLowerCase()!==h||h.length>253)invalid();
  if(h.startsWith('[')){
    if(isIP(h.slice(1,-1))!==6||!/^\[f[cd][a-f0-9]{2}:/.test(h))invalid();
  }else if(isIP(h)===4){
    const [a,b]=h.split('.').map(Number);
    if(!(a===10||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127))invalid();
  }else if(!h.includes('.')||h.endsWith('.localhost')||
    h.split('.').some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))invalid();
  return u.origin;
}

// A fresh response value is held only by the phone listener. Echoing the
// request path, a cached success or a different server cannot satisfy it.
function verifyRoute(url,proof,controller){
  return new Promise(resolve=>{
    const timer=setTimeout(()=>controller.abort(),deadline);
    let finished=false;
    const finish=ok=>{if(!finished){finished=true;clearTimeout(timer);resolve(ok)}};
    controller.signal.addEventListener('abort',()=>finish(false),{once:true});
    try{
      const request=https.get(url,{agent:false,rejectUnauthorized:true,signal:controller.signal,
        headers:{'X-Panel':'1','Cache-Control':'no-store','Accept':'application/json'}},res=>{
        if(res.statusCode!==200||!/^application\/json(?:;|$)/i.test(res.headers['content-type']||'')){
          finish(false);res.destroy();return;
        }
        let data='';
        res.setEncoding('utf8');
        res.on('error',()=>finish(false));
        res.on('data',s=>{data+=s;if(data.length>256){finish(false);res.destroy()}});
        res.on('end',()=>{
          try{finish(JSON.parse(data)?.proof===proof)}catch{finish(false)}
        });
        res.on('close',()=>finish(false));
      });
      request.on('error',()=>finish(false));
    }catch{finish(false)}
  });
}

async function probePhone(origin,s){
  s.probe='/api/connection-check/'+randomBytes(24).toString('hex');
  s.proof=randomBytes(32).toString('hex');
  s.controller=new AbortController();
  const started=Date.now();
  const ok=await verifyRoute(origin+s.probe,s.proof,s.controller);
  s.probe=s.proof=s.controller=null;
  return ok&&Date.now()-started<=deadline;
}

export class Tunnel{
  constructor(store,port,drop){
    this.store=store;this.port=port;this.drop=drop;this.state='local';this.networkNote='仅本机可用。';
    this.url=null;this.p=null;this.privateOrigin=null;this.networkMode='local';this.verifiedAt=null;
  }
  get network(){this.expire();return this.state}
  get publicUrl(){this.expire();return this.url}
  expire(){
    // After system sleep, do not trust stale status while a new probe runs.
    if(this.session&&this.verifiedAt!==null&&Date.now()-this.verifiedAt>interval+deadline+5000)
      this.stop(this.networkMode==='fixed'?'固定网址暂时离线，等待重新验证。':'私有 HTTPS 连接验证已过期，请重新连接并配对。');
  }
  stop(note){
    const p=this.p;this.p=null;p?.kill();
    const s=this.session;this.session=null;
    clearTimeout(s?.timer);s?.controller?.abort();
    const quick=this.quick;this.quick=null;
    clearTimeout(quick?.timer);quick?.controller?.abort();
    clearTimeout(this.timeout);this.url=null;this.installQr=null;this.verifiedAt=null;
    if(!note){this.networkMode='local';this.privateOrigin=null}
    this.state=note?'offline':'local';
    this.networkNote=note||'远程连接已关闭。';
    this.drop();
  }
  startPrivate(value,activate=null){
    const origin=privateOrigin(value);
    if(this.p||this.session)reject('请先关闭当前手机访问。',409);
    this.networkMode=activate?'fixed':'private';this.privateOrigin=origin;
    this.state='connecting';this.networkNote='正在验证私有 HTTPS 入口，尚未开放手机访问。';
    this.session={host:new URL(origin).host,activate};
    return this.checkPrivate();
  }
  probeReply(req){
    const s=this.session||this.quick;
    if(!s?.probe||req.method!=='GET'||req.url!==s.probe||req.headers.host!==s.host||
      req.headers['x-panel']!=='1'||req.headers['x-forwarded-proto']!=='https')return null;
    return {proof:s.proof};
  }
  // The connector can register minutes before the hostname resolves. Only
  // report verification after a fresh HTTPS round trip to this phone server.
  // A PC-side DNS failure must not revoke access for a working phone.
  async checkQuick(){
    const s=this.quick;
    if(!s||s.controller)return false;
    clearTimeout(s.timer);
    const ok=await probePhone(this.url,s);
    if(this.quick!==s)return false;
    this.verifiedAt=ok?Date.now():null;
    this.networkNote=ok?'电脑已通过临时网址访问本机配对服务。重启后网址会变。':
      '电脑暂时无法验证临时网址。新网址可能需要几分钟生效，程序会自动重试。请保留当前网址。';
    s.timer=setTimeout(()=>this.checkQuick(),ok?120000:20000);s.timer.unref();
    return ok;
  }
  async checkPrivate(){
    this.expire();
    const s=this.session;
    if(!s||s.controller)return false;
    clearTimeout(s.timer);
    const ok=await probePhone(this.privateOrigin,s);
    if(this.session!==s)return false;
    if(!ok){
      this.stop(s.activate?'固定网址未通过验证，已暂停访问，稍后自动重试。':'未验证私有 HTTPS 连接，手机授权已撤销。请核对证书、手机端口及反代请求头后重新连接。');
      return false;
    }
    if(s.activate){
      try{if(!s.activate())throw Error()}
      catch{this.stop('尚未确认当前账户或配对记录，已暂停访问。');return false}
    }
    this.verifiedAt=Date.now();this.url=this.privateOrigin;this.state='online';
    this.networkNote=s.activate?'固定网址已验证。升级或重启后，授权有效的手机可继续使用。':'私有 HTTPS 入口已从本机验证。手机还需能访问该网络。';
    s.timer=setTimeout(()=>this.checkPrivate(),interval);s.timer.unref();
    if(!this.installQr){
      try{
        const qr=await QRCode.toDataURL(this.url+'/',{margin:4,width:250,color:{dark:'#103438',light:'#ffffff'}});
        if(this.session===s)this.installQr=qr;
      }catch{if(this.session===s)this.networkNote='私有入口已验证，无法生成网址二维码。'}
    }
    return this.session===s;
  }
  start(){
    if(this.session)reject('请先关闭私有 HTTPS 入口。',409);
    if(this.p)return;
    this.networkMode='cloudflare';this.privateOrigin=null;
    const exe=path.join(import.meta.dirname,'tools','cloudflared.exe');
    if(!fs.existsSync(exe)||createHash('sha256').update(fs.readFileSync(exe)).digest('hex')!=='6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'){
      return this.stop('缺少经校验的 Cloudflare 程序，请参考使用说明。');
    }
    this.state='connecting';this.networkNote='正在建立临时 HTTPS 连接…';
    const args=['tunnel','--no-autoupdate','--protocol','auto','--metrics','127.0.0.1:0','--url','http://127.0.0.1:'+this.port];
    const env={};for(const k of ['SystemRoot','WINDIR','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','PATH'])if(process.env[k])env[k]=process.env[k];
    const p=this.p=spawn(exe,args,{env,cwd:path.dirname(exe),windowsHide:true,stdio:['ignore','pipe','pipe']});
    let url,registered=false,err='连接未建立。请检查网络后重试。';
    const onLine=line=>{
      if(this.p!==p)return;
      const m=line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i);if(m)url=m[0];
      if(/Registered tunnel connection/i.test(line))registered=true;
      if(/timeout|deadline exceeded/i.test(line))err='Cloudflare 连接超时。请检查网络和出站连接。';
      if(/failed to request quick tunnel|failed to unmarshal/i.test(line))err='临时地址申请失败，请稍后重试。';
      if(/ERR|error=/i.test(line)){
        const info=line.replace(/\b\w[\w.-]*\.trycloudflare\.com/ig,'[host]').replace(/https?:\/\/\S+/g,'[url]').replace(/(?:[a-fA-F0-9-]{24,})/g,'*').slice(0,260);
        if(this.network!=='online')console.warn(info);
      }
      if(url&&registered&&this.network!=='online'){
        this.url=url;this.state='online';this.networkNote='临时网址已分配，正在验证能否打开手机配对页。';clearTimeout(this.timeout);
        this.quick={host:new URL(url).host};
        this.quick.timer=setTimeout(()=>this.checkQuick(),3000);this.quick.timer.unref();
        QRCode.toBuffer(url+'/',{margin:4,width:250,color:{dark:'#103438',light:'#ffffff'}}).then(png=>{
          if(this.p!==p||this.publicUrl!==url)return;
          this.installQr='data:image/png;base64,'+png.toString('base64');
        }).catch(()=>console.warn('Could not update entry QR'));
      }
    };
    for(const stream of [p.stdout,p.stderr])createInterface({input:stream}).on('line',onLine);
    const exit=()=>{if(this.p===p)this.stop(err)};
    p.once('error',exit);p.once('exit',exit);
    this.timeout=setTimeout(()=>{if(this.p===p)this.stop(err)},90000);this.timeout.unref();
  }
}
