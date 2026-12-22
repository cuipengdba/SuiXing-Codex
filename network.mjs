import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createInterface} from 'node:readline';
import QRCode from 'qrcode';

export class Tunnel{
  constructor(store,port,drop){
    this.store=store;this.port=port;this.drop=drop;this.network='local';this.networkNote='仅本机可用。';
    this.publicUrl=null;this.p=null;
  }
  stop(note){
    const p=this.p;this.p=null;p?.kill();
    clearTimeout(this.timeout);this.publicUrl=null;this.installQr=null;this.drop();
    this.network=note?'offline':'local';
    this.networkNote=note||'远程连接已关闭。';
  }
  start(){
    if(this.p)return;
    const exe=path.join(import.meta.dirname,'tools','cloudflared.exe');
    if(!fs.existsSync(exe)||createHash('sha256').update(fs.readFileSync(exe)).digest('hex')!=='6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'){
      return this.stop('缺少经校验的 Cloudflare 程序，请参考使用说明。');
    }
    this.network='connecting';this.networkNote='正在建立临时 HTTPS 连接…';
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
        this.publicUrl=url;this.network='online';this.networkNote='电脑和手机都需要联网。临时网址重启后会变。';clearTimeout(this.timeout);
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
