import path from 'node:path';
import os from 'node:os';
import {setupApproval,processHook,approvalInstalled} from './setup-approval.mjs';
import {fault} from './jobs.mjs';

export async function manageApproval(services,action){
  const dir=import.meta.dirname, node=path.join(dir,'tools','node.exe');
  if(!process.env.LOCALAPPDATA||path.relative(node,process.execPath)||
     path.relative(path.join(process.env.LOCALAPPDATA,'Programs','SuiXingCodexDesktop'),dir))
    fault('请从已安装的随行Codex 控制台操作。',409);
  const home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex');
  const {bridge,desktopApprovals}=services;
  let changed=false;
  if(action!=='status'){
    if(desktopApprovals?.pending.size)fault('请先处理已有的审批。',409);
    try{changed=setupApproval({action,home,installDir:dir}).changed}
    catch{fault('未能安全更新审批配置，请核对 hooks.json 是否存在冲突或缺少写入权限。',409)}
  }
  if(!desktopApprovals||!bridge.ready)return {state:'offline',changed};
  let state='unknown';
  try{
    if(!approvalInstalled(home,dir))return {state:'absent',changed};
    const command=processHook(node,path.join(dir,'approval-hook.mjs'));
    const [layer]=(await bridge.call('hooks/list',{cwds:[services.jobs.root]})).data;
    const row=layer.hooks.find(h=>h.eventName==='permissionRequest'&&(!h.command||h.command===command)&&
      h.matcher==='^(Bash|apply_patch)$'&&typeof h.sourcePath==='string'&&
      !path.relative(path.join(home,'hooks.json'),h.sourcePath.replace(/^\\\\\?\\/,'')));
    if(row)state=row.enabled&&row.trustStatus==='trusted'?'ready':'review';
    else if(!layer.errors?.length)state='review';
  }catch{}
  return {state,changed};
}
