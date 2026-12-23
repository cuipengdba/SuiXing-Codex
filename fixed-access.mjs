import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {privateOrigin} from './network.mjs';
import {Pairing} from './pairing.mjs';
import {fault} from './jobs.mjs';

function endpoint(input){
  const origin=privateOrigin(input);
  if(/(^|\.)trycloudflare\.com$/i.test(new URL(origin).hostname))
    fault('临时网址不能用作固定入口。请使用你长期控制的 HTTPS 主机。');
  return origin;
}

function save(file,data){
  const tmp=file+'.'+randomUUID()+'.part';
  try{
    fs.writeFileSync(tmp,JSON.stringify(data),{encoding:'utf8',flag:'wx',mode:0o600,flush:true});
    fs.renameSync(tmp,file);
  }catch{
    try{fs.unlinkSync(tmp)}catch{}
    fault('固定入口设置无法写入。请检查本机存储。',503);
  }
}

// Only the current Windows account can normally decrypt a tunnel token.
// No user data is interpolated into a command or printed to the service log.
export function protectToken(value,open=false){
  if(process.platform!=='win32')fault('命名隧道令牌需要 Windows 用户数据保护。',409);
  const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const script="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; "+
    "$b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); "+
    "$p=[Security.Cryptography.ProtectedData]::"+(open?'Unprotect':'Protect')+
    "($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); "+
    "[Console]::Out.Write([Convert]::ToBase64String($p))";
  const proc=spawnSync(exe,['-NoProfile','-NonInteractive','-Command',script],{
    // A cold Windows PowerShell start can exceed nine seconds on busy hosts.
    windowsHide:true,encoding:'utf8',timeout:18000,maxBuffer:65536,
    input:open?value:Buffer.from(value,'utf8').toString('base64')});
  if(proc.status!==0||!proc.stdout||!/^[a-zA-Z0-9+/]+=*$/.test(proc.stdout))
    fault('Windows 无法保护或恢复隧道令牌，请用安装时的账户重新设置。',503);
  return open?Buffer.from(proc.stdout,'base64').toString('utf8'):proc.stdout;
}
function launchNamed(token,exit){
  const exe=path.join(import.meta.dirname,'tools','cloudflared.exe');
  if(!/^[\w+/=-]{40,8192}$/.test(token)||!fs.existsSync(exe)||
     createHash('sha256').update(fs.readFileSync(exe)).digest('hex')!=='6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264')
    fault('请检查隧道令牌和内置 Cloudflare 工具。',409);
  const env={TUNNEL_TOKEN:token};
  for(const k of ['SystemRoot','WINDIR','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','PATH'])if(process.env[k])env[k]=process.env[k];
  const p=spawn(exe,['tunnel','--no-autoupdate','--metrics','127.0.0.1:0','run'],
    {cwd:path.dirname(exe),env,windowsHide:true,stdio:'ignore'});
  p.once('error',()=>exit(p));p.once('exit',()=>exit(p));
  return p;
}

export class FixedAccess{
  constructor(store,tunnel,pairs,bridge,spaces,{protect=protectToken,launch=launchNamed}={}){
    Object.assign(this,{tunnel,pairs,bridge,spaces,protect,launch});
    this.file=path.join(store,'fixed-access.json');
    this.devices=path.join(store,'trusted-phones.json');
    this.problem='';this.retryAt=0;this.attempts=0;
    try{
      const stat=fs.lstatSync(this.file);
      if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>32000)throw Error();
      const c=JSON.parse(fs.readFileSync(this.file,'utf8'));
      if(c.version!==1||typeof c.enabled!=='boolean'||![7,30].includes(c.days)||
         !['proxy','cloudflare'].includes(c.provider)||!Number.isSafeInteger(c.port)||c.port<1024||c.port>65535||
         !/^[0-9a-f]{64}$/.test(c.accountKey)||endpoint(c.origin)!==c.origin||
         c.provider==='cloudflare'&&(!c.sealed||typeof c.sealed!=='string'))throw Error();
      this.config=c;
    }catch(e){
      if(e.code!=='ENOENT'){this.invalid=true;this.problem='固定入口配置无法读取。请忘记后重新设置。'}
    }
  }
  get port(){return this.config?.port||0}
  get configured(){return !!(this.config||this.invalid)}
  get enabled(){return !!this.config?.enabled}
  get verified(){
    return this.enabled&&this.bridge.ready&&this.config.accountKey===this.bridge.accountKey&&
      this.tunnel.networkMode==='fixed'&&this.tunnel.publicUrl===this.config.origin&&this.pairs.persistent;
  }
  info(){
    const c=this.config;
    return {configured:this.configured,enabled:this.enabled,provider:c?.provider||'proxy',
      origin:c?.origin||'',days:c?.days||30,port:this.port||this.tunnel.port,problem:this.problem};
  }
  configure({origin,days,provider,token=''}){
    if(this.invalid||this.enabled||this.tunnel.p||this.tunnel.session||this.tunnel.publicUrl)
      fault('请先暂停或关闭当前入口。',409);
    if(!this.bridge.ready||!this.bridge.accountKey||!this.tunnel.port)fault('请等待 Codex 和手机服务就绪。',409);
    if(this.port&&this.port!==this.tunnel.port)fault('原手机端口被占用，请释放后重启，或忘记固定网址后重新配置。',409);
    origin=endpoint(origin);
    if(![7,30].includes(days)||!['proxy','cloudflare'].includes(provider)||typeof token!=='string')fault('固定入口参数无效。');
    const prev=this.config,accountKey=this.bridge.accountKey;
    const same=prev&&prev.accountKey===accountKey&&prev.origin===origin&&prev.provider===provider&&prev.days===days;
    const next={version:1,origin,provider,days,port:this.tunnel.port,accountKey,enabled:true};
    if(provider==='cloudflare'){
      if(token&& !/^[\w+/=-]{40,8192}$/.test(token))fault('请只粘贴命名隧道的令牌。');
      if(!token&&(!prev?.sealed||prev.origin!==origin||prev.accountKey!==accountKey))fault('请输入命名隧道令牌。');
      next.sealed=token?this.protect(token):prev.sealed;
    }else if(token)fault('已有代理不需要令牌。');
    if(!same)this.pairs.reset(this.devices);
    save(this.file,next);this.config=next;
    this.problem='';this.retryAt=0;this.attempts=0;
    this.tick();
  }
  matches(c){
    return this.config===c&&c.enabled&&this.bridge.ready&&c.accountKey===this.bridge.accountKey&&
      this.tunnel.port===c.port;
  }
  grants(c){
    return {file:this.devices,origin:c.origin,days:c.days,accountKey:c.accountKey,roots:this.spaces.list()};
  }
  // Never attach offline records to the phone listener. Local administration
  // can still list and revoke a lost phone before the network comes back.
  stored(){
    const c=this.config;
    if(this.pairs.persistent||!c)return this.pairs;
    const offline=new Pairing();
    offline.resume(this.grants(c));
    return offline;
  }
  deviceInfo(){
    const live=this.pairs.info();
    if(this.config&&!live.persistent){
      try{live.devices=this.stored().info().devices}
      catch{this.problem='无法读取手机授权，请暂停并检查存储，或忘记固定网址。'}
    }
    return live;
  }
  bind(c){
    if(!this.matches(c))return false;
    if(this.tunnel.networkMode==='fixed'&&this.tunnel.verifiedAt&&!this.pairs.persistent)return false;
    this.pairs.resume(this.grants(c));
    this.problem='';this.attempts=0;
    return true;
  }
  rootsChanged(){
    if(!this.configured)return;
    this.pairs.reset(this.devices);
    if(this.tunnel.network==='online'&&this.matches(this.config))this.pairs.resume(this.grants(this.config));
  }
  pause(){
    if(!this.config)fault('没有已保存的固定入口。',409);
    this.disconnect();
    this.config.enabled=false;
    save(this.file,this.config);
    this.problem='';
  }
  resume(){
    const c=this.config;
    if(!c||c.enabled||this.tunnel.publicUrl)fault('请先检查固定入口状态。',409);
    if(!this.bridge.ready||c.accountKey!==this.bridge.accountKey)fault('请使用原 Codex 账户，或重新设置入口。',409);
    if(this.tunnel.port!==c.port)fault('手机端口被占用，请释放原端口后重启。',409);
    save(this.file,{...c,enabled:true});c.enabled=true;
    this.retryAt=0;this.problem='';this.tick();
  }
  remove(){
    if(!this.configured)fault('没有已保存的入口。',409);
    this.disconnect();
    if(this.config){this.config.enabled=false;save(this.file,this.config)}
    this.pairs.reset(this.devices);
    try{fs.unlinkSync(this.file)}catch(e){if(e.code!=='ENOENT')fault('未能移除固定设置，请检查文件权限。',503)}
    this.config=null;this.invalid=false;this.problem='';
  }
  accountChanged(){
    if(!this.config)return;
    this.disconnect();
    this.config.enabled=false;
    save(this.file,this.config);
    this.pairs.reset(this.devices);
    this.problem='Codex 账户已改变，固定入口暂停。请重新核对项目和授权。';
  }
  disconnect(){
    const p=this.proc;this.proc=null;
    if(p)try{p.kill()}catch{}
    this.tunnel.stop();
  }
  retry(){
    this.retryAt=Date.now()+Math.min(60000,5000*2**Math.min(this.attempts++,4));
  }
  tick(){
    const c=this.config;
    if(!c?.enabled)return;
    const t=this.tunnel;
    if(!this.bridge.ready){
      if(this.proc||t.session)this.disconnect();
      this.problem='等待本机 Codex 登录后恢复。';return;
    }
    if(this.bridge.accountKey!==c.accountKey){this.accountChanged();return}
    if(t.port!==c.port){this.problem='原手机端口被占用，未开放访问。请释放端口后重启。';return}
    if(t.session&&t.network==='online'&&!this.pairs.persistent){
      this.disconnect();this.config.enabled=false;
      save(this.file,this.config);this.problem='请检查授权文件并重新配置。';return;
    }
    if(t.session||this.retryAt>Date.now())return;
    this.retry();
    try{
      if(c.provider==='cloudflare'&&!this.proc){
        this.proc=this.launch(this.protect(c.sealed,true),p=>{
          if(this.proc!==p)return;
          this.proc=null;t.stop('命名隧道已断开，等待重连。');this.retry();
          this.problem='请检查命名隧道令牌和网络。将自动重试。';
        });
      }
      const check=t.startPrivate(c.origin,()=>this.bind(c));
      check.then(ok=>{
        if(!ok&&this.matches(c)&&!t.session)this.problem='等待固定网址验证通过。请检查 HTTPS 域名和转发目标，稍后自动重试。';
      }).catch(()=>{if(this.matches(c))this.problem='暂时无法验证入口，稍后重试。'});
    }catch{this.problem='请检查本机隧道工具和凭据，稍后自动重试。'}
  }
}
