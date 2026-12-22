import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fault} from './jobs.mjs';

const app=import.meta.dirname;
const launcher=path.join(app,'SuiXing.exe');
const off=10;
function installed(){
  try{
    const base=process.env.LOCALAPPDATA;
    return process.platform==='win32'&&!!base&&path.isAbsolute(base)&&
      path.relative(app,path.join(base,'Programs','SuiXingCodexDesktop'))===''&&
      path.relative(process.execPath,path.join(app,'tools','node.exe'))===''&&
      fs.lstatSync(launcher).isFile()&&path.relative(launcher,fs.realpathSync.native(launcher))==='';
  }catch{return false}
}

// The browser supplies a boolean only. Only the installed launcher knows the
// current user's logon command. Do not expose the environment or a shell.
function invoke(option){
  return new Promise(resolve=>{
    if(!installed())return resolve(-1);
    const env={};
    for(const name of ['SystemRoot','WINDIR','LOCALAPPDATA','APPDATA','USERPROFILE','TEMP','TMP'])
      if(process.env[name])env[name]=process.env[name];
    const child=spawn(launcher,[option],{cwd:app,env,stdio:'ignore',windowsHide:true,timeout:8000});
    child.once('error',()=>resolve(-1));
    child.once('close',code=>resolve(code??-1));
  }).catch(()=>-1);
}

export class Startup{
  #bundled;
  #tail=Promise.resolve();
  constructor(bundled){
    this.#bundled=bundled===true;
    this.available=this.#bundled&&installed();
    this.enabled=false;
  }
  #serialize(fn){
    const op=this.#tail.then(fn);
    this.#tail=op.catch(()=>{});
    return op;
  }
  async #read(){
    const code=this.#bundled?await invoke('--startup-status'):-1;
    this.available=code===0||code===off;
    this.enabled=code===0;
    return this.enabled;
  }
  async refresh(){
    return this.#serialize(()=>this.#read());
  }
  async set(enabled){
    if(typeof enabled!=='boolean')fault('请选择是否在登录 Windows 后启动。');
    return this.#serialize(async()=>{
      if(!this.#bundled||!installed())fault('登录后启动仅适用于 Windows 安装版。',409);
      const result=await invoke(enabled?'--startup-on':'--startup-off');
      await this.#read();
      if(result!==0||!this.available||this.enabled!==enabled)
        fault('无法更新登录启动项，请检查 Windows 启动应用设置和组织策略。',409);
      return this.enabled;
    });
  }
}
