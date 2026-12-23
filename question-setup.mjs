import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {isDeepStrictEqual} from 'node:util';
import {fault} from './jobs.mjs';
import {questionInstalled,questionRule,setupQuestion} from './setup-approval.mjs';

const canonical=s=>s.replace(/^\\\\\?\\(?=[a-z]:\\)/i,'');
const at=(file,target)=>typeof file==='string'&&path.isAbsolute(file)&&!path.relative(canonical(file),target);
const conflict=()=>fault('答题工具配置有冲突或已更改，请在电脑核对后重试。',409);
export const mcpSpec=dir=>({command:path.join(dir,'tools','node.exe'),
  args:[path.join(dir,'phone-questions.mjs'),'--stdio'],tool_timeout_sec:270});
export async function configureTool(bridge,home,dir,action){
  const entry=mcpSpec(dir);
  const read=async()=>{
    const config=await bridge.call('config/read',{includeLayers:true});
    const layer=config.layers?.find(row=>row.name.type==='user'&&at(row.name.file,path.join(home,'config.toml')));
    if(!layer?.version||layer.disabledReason||config.layers.some(row=>row!==layer&&row.config?.mcp_servers?.suixing_ask!==undefined))conflict();
    const current=layer.config?.mcp_servers?.suixing_ask;
    if(current!==undefined&&!isDeepStrictEqual(current,entry))conflict();
    return {state:current?'configured':'absent',version:layer.version};
  };
  const before=await read();
  if(action==='status'||action==='install'&&before.state==='configured'||action==='remove'&&before.state==='absent')
    return {state:before.state,changed:false};
  if(action!=='install'&&action!=='remove')conflict();
  const result=await bridge.call('config/value/write',{keyPath:'mcp_servers.suixing_ask',mergeStrategy:'replace',
    value:action==='install'?entry:null,expectedVersion:before.version});
  if(result.status!=='ok')conflict();
  const after=await read();
  if(after.state===before.state)conflict();
  return {state:after.state,changed:true};
}

export async function manageQuestions(services,component,action){
  const dir=import.meta.dirname,app=process.env.LOCALAPPDATA;
  if(!app||!at(process.execPath,path.join(dir,'tools','node.exe'))||!at(dir,path.join(app,'Programs','SuiXingCodexDesktop')))
    fault('请从正式安装版电脑控制台操作。',409);
  const home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex');
  const {bridge,desktopQuestions}=services;
  if(!desktopQuestions||!bridge.ready)return {state:'offline',changed:false};
  if(action!=='status'&&desktopQuestions.pending.size)fault('请先处理当前问题。',409);
  try{
    if(component==='tool'){
      if(action!=='status'){
        if(!path.isAbsolute(home)||!fs.lstatSync(home).isDirectory()||!at(fs.realpathSync.native(home),home))conflict();
        for(const file of [path.join(home,'config.toml'),process.execPath,path.join(dir,'phone-questions.mjs')]){
          const s=fs.lstatSync(file,{throwIfNoEntry:false});
          if(!s&&file===path.join(home,'config.toml'))continue;
          if(!s?.isFile()||s.nlink!==1||!at(fs.realpathSync.native(file),file))conflict();
        }
      }
      return await configureTool(bridge,home,dir,action);
    }
    const changed=action!=='status'&&setupQuestion({action,home,installDir:dir}).changed;
    if(!questionInstalled(home,dir))return {state:'absent',changed};
    const rule=questionRule(dir);
    const [layer]=(await bridge.call('hooks/list',{cwds:[services.jobs.root]})).data;
    const row=layer.hooks.find(h=>h.eventName==='preToolUse'&&h.matcher===rule.matcher&&
      (!h.command||h.command===rule.hooks[0].command)&&at(h.sourcePath,path.join(home,'hooks.json')));
    return {state:row?.enabled&&row.trustStatus==='trusted'?'ready':'review',changed};
  }catch{conflict()}
}
