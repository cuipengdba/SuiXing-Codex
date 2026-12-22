import path from 'node:path';
import fs from 'node:fs';
import {spawn, spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';

const here=path.resolve(import.meta.dirname,'..');
const major=Number(process.versions.node.split('.')[0]);
if(process.platform!=='win32'||!/^(x64|arm64)$/.test(process.arch)||major<22||
  (major===22 && Number(process.versions.node.split('.')[1])<14)) {
  console.error('首版面向 Windows x64，需安装 Node.js 22.14 或更高版本。');
  process.exit(1);
}
const store=path.join(process.env.LOCALAPPDATA,'SuixingCodexCommunity-v01');
const powershell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
const psOptions=['-NoLogo','-NonInteractive','-NoProfile','-Command'];

function desktopBinary(){
  const envBin=process.env.SUIXING_CODEX_BIN;
  if(envBin && path.isAbsolute(envBin) && fs.existsSync(envBin))return envBin;
  const command='$env:PSModulePath=Join-Path $PSHOME Modules; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); (Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation';
  const q=spawnSync(powershell,[...psOptions,command],{encoding:'utf8',windowsHide:true,timeout:12000});
  const pkg=q.stdout?.trim();
  if(pkg && path.isAbsolute(pkg)){
    const file=path.join(pkg,'app','resources','codex.exe');
    if(fs.existsSync(file))return file;
  }
}

async function existing(){
  try{
    const {pid,port,instance}=JSON.parse(fs.readFileSync(path.join(store,'host.json'),'utf8'));
    if(!Number.isSafeInteger(pid)||pid<=0||!Number.isSafeInteger(port)||port<1024||port>65535||!/^[a-f0-9]{32}$/.test(instance))return;
    process.kill(pid,0);
    const url='http://127.0.0.1:'+port;
    const response=await fetch(url+'/_local/instance',{headers:{'X-Panel':'1'},redirect:'error',signal:AbortSignal.timeout(900)});
    if(response.ok&&(await response.json()).instance===instance)return {instance,url};
  }catch{}
}
async function start(){
  fs.mkdirSync(store,{recursive:true,mode:0o700});
  if(fs.lstatSync(store).isSymbolicLink()||path.relative(store,fs.realpathSync.native(store)))throw Error('数据目录不能是链接。');
  let host=await existing();
  if(host)return host;
  const guard=path.join(store,'launch.lock');
  if(fs.existsSync(guard)&&Date.now()-fs.statSync(guard).mtimeMs>60000)fs.unlinkSync(guard);
  let lock;
  try{
    lock=fs.openSync(guard,'wx',0o600);
    host=await existing();
    if(host)return host;
    const env={...process.env};
    for(const k of ['OPENAI_API_KEY','CODEX_API_KEY','GH_TOKEN','GITHUB_TOKEN','NODE_OPTIONS','NODE_PATH'])delete env[k];
    const binary=desktopBinary();
    if(binary)env.SUIXING_CODEX_BIN=binary;
    const child=spawn(process.execPath,['server.mjs'],{cwd:here,env,windowsHide:true,detached:true,stdio:'ignore'});
    let error=false;
    child.on('error',()=>{error=true});
    child.unref();
    for(let n=0;n<60;n++){
      await pause(200);
      host=await existing();
      if(host)return host;
      if(error||child.exitCode!==null)break;
    }
    throw Error('启动失败，请检查目录权限及 npm ci 是否完成。');
  }finally{
    if(lock!==undefined){fs.closeSync(lock);fs.unlinkSync(guard)}
  }
}

try{
  const host=await start();
  const key=randomBytes(32).toString('hex');
  const ticket=path.join(store,'open-'+host.instance+'.key');
  if(fs.existsSync(ticket))fs.unlinkSync(ticket);
  fs.writeFileSync(ticket,key,{encoding:'ascii',mode:0o600,flag:'wx'});
  const browser=spawnSync(powershell,[...psOptions,'$env:PSModulePath=Join-Path $PSHOME Modules; Start-Process -FilePath $env:SUIXING_LOCAL_URL'],{
    windowsHide:true,timeout:15000,stdio:'ignore',env:{...process.env,SUIXING_LOCAL_URL:host.url+'/open#'+key}
  });
  if(browser.status!==0)throw Error('请设置默认浏览器并再次启动。');
  console.log('随行Codex 正在本机运行。请在电脑管理页配对自己的手机，退出时点击「停止服务」。');
}catch(e){
  console.error(e.code==='EEXIST'?'另一个启动请求正在处理，请稍后重试。':e.code?'无法打开本机服务，请检查安装和目录权限。':e.message);
  process.exitCode=1;
}
