import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {Bridge} from './bridge.mjs';
import {Jobs} from './jobs-v2.mjs';
import {Workspaces} from './workspaces.mjs';
import {Pairing} from './pairing.mjs';
import {Tunnel} from './network.mjs';
import {listener} from './http-v2.mjs';
import {TaskQueue} from './queue.mjs';
import {FixedAccess} from './fixed-access.mjs';
import {DesktopApprovals} from './desktop-approval.mjs';
import {DesktopQuestions} from './desktop-questions.mjs';
import {listenQuestions} from './question-link.mjs';
import {listenApproval} from './approval-hook.mjs';
import {Startup} from './startup.mjs';

const store=path.join(process.env.LOCALAPPDATA,'SuixingCodexCommunity-v01');
const info=path.join(store,'host.json');
function ensureDirectory(d){
  if(!fs.existsSync(d))fs.mkdirSync(d,{mode:0o700});
  const s=fs.lstatSync(d);
  if(!s.isDirectory()||s.isSymbolicLink()||path.relative(d,fs.realpathSync.native(d))!=='')throw Error('不支持链接目录。');
}
ensureDirectory(store);
// An explicitly migrated workspace keeps its original task and attachment paths.
// Never copy an old account or discover folders by scanning the user's drive.
const optionsFile=path.join(store,'settings.json');
const options=fs.existsSync(optionsFile)?JSON.parse(fs.readFileSync(optionsFile,'utf8')):{};
const top=path.join(process.env.USERPROFILE,'随行Codex');
const root=options.defaultWorkspace||path.join(top,'手机任务');
if(!options.defaultWorkspace){ensureDirectory(top);ensureDirectory(root)}
const instance=randomBytes(16).toString('hex');
const secret=randomBytes(32).toString('base64url');
const ticket=path.join(store,'open-'+instance+'.key');
const spaces=new Workspaces(root,store);
const bridge=new Bridge(root);
const jobs=new Jobs(spaces,path.join(store,'threads-v2.json'),bridge);
const queue=new TaskQueue(jobs);
const pairs=new Pairing(id=>{queue.revoke(id);jobs.revoke(id)});
const tunnel=new Tunnel(store,0,()=>pairs.suspend());
const fixed=new FixedAccess(store,tunnel,pairs,bridge,spaces);
function storageError(){
  fixed.disconnect();
  if(fixed.config)fixed.config.enabled=false;
  fixed.problem='无法安全保存设备授权。请检查存储后重新设置固定入口。';
}
bridge.on('accountChanged',()=>{
  // At Windows sign-in the first account/read may still be empty. Let the
  // next authenticated connection verify the stored identity in tick().
  if(fixed.configured&&!bridge.accountKey){fixed.disconnect();return}
  try{if(fixed.configured)fixed.accountChanged();else tunnel.stop('Codex 账号已变化，请检查工作区后重新开启手机访问。')}
  catch{storageError()}
});
bridge.on('offline',()=>{if(fixed.enabled)fixed.disconnect()});
let previousAccount;
bridge.on('connected',()=>{
  if(!fixed.configured&&previousAccount&&previousAccount!==bridge.accountKey)tunnel.stop('Codex 账号已变化，请确认共享范围。');
  try{fixed.tick()}catch{storageError()}
  previousAccount=bridge.accountKey;
});
const bundled=path.relative(process.execPath,path.join(import.meta.dirname,'tools','node.exe'))==='';
const startup=new Startup(bundled);
void startup.refresh();
const services={jobs,queue,bridge,pairs,tunnel,fixed,startup,secret,shutdown,adminHost:'',spaces,ticket,instance,bundled};
const desktopApprovals=new DesktopApprovals(jobs);
let approvalChannel,questionChannel;
const admin=listener(services,true),phone=listener(services,false);
let closing=false;
function shutdown(exitCode=0){
  if(closing)return;closing=true;
  try{approvalChannel?.close()}catch{}
  try{questionChannel?.close()}catch{}
  try{queue.clear();fixed.disconnect();jobs.close();bridge.close();phone.close();admin.close()}catch{}
  try{if(JSON.parse(fs.readFileSync(info,'utf8')).instance===instance)fs.unlinkSync(info)}catch{}
  try{fs.unlinkSync(ticket)}catch{}
  setTimeout(()=>process.exit(exitCode),500);
}
for(const s of ['SIGINT','SIGTERM','SIGHUP'])process.on(s,()=>shutdown());
process.on('uncaughtException',()=>shutdown(1));
process.on('exit',()=>{fixed.proc?.kill();tunnel.p?.kill();bridge.close()});
const bind=(server,port=0)=>new Promise((resolve,reject)=>{
  server.once('error',reject);server.listen(port,'127.0.0.1',()=>{
    server.off('error',reject);resolve(server.address().port);
  });
});
// Reserve the configured phone port first. If busy, leave the fixed route
// disabled, keep local administration reachable and never reroute silently.
try{tunnel.port=await bind(phone,fixed.port)}
catch(e){
  if(!fixed.port||!['EADDRINUSE','EACCES'].includes(e.code))throw e;
  tunnel.port=await bind(phone);
}
const port=await bind(admin);
try{
  approvalChannel=await listenApproval(store,desktopApprovals);
  services.desktopApprovals=desktopApprovals;
}catch{console.warn('手机审批通道不可用，审批保留在电脑端。')}
try{
  const questions=new DesktopQuestions(jobs);
  questionChannel=await listenQuestions(store,questions);
  services.desktopQuestions=questions;
}catch{console.warn('手机答题通道不可用，请在电脑上作答。')}
services.adminHost='127.0.0.1:'+port;
const tmp=info+'.'+instance+'.part';
fs.writeFileSync(tmp,JSON.stringify({pid:process.pid,port,instance}),{flag:'wx',mode:0o600});
fs.renameSync(tmp,info);
setInterval(()=>{
  try{if(!closing)fixed.tick();pairs.clean()}catch{storageError()}
  jobs.tick();
  if(!closing)queue.tick().catch(()=>console.warn('排队检查暂时失败。'));
  try{if(Date.now()-fs.lstatSync(ticket).mtimeMs>60000)fs.unlinkSync(ticket)}catch{}
},5000).unref();
bridge.connect();
