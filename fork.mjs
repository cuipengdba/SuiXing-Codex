import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {Receipts} from './receipts.mjs';
import {fault} from './jobs.mjs';

const uncertain=()=>fault('分支结果待核对，请先查看电脑对话，勿重复创建。',503);
const stale=()=>fault('原对话已变化或仍在执行，请刷新并等本轮结束。',409);

export class Forks{
  constructor(jobs,file){
    this.jobs=jobs;
    this.active=new Map();
    this.log=new Receipts(file);
  }
  close(owner){
    for(const op of this.active.values())if(!owner||op.owner===owner){
      op.cancelled=true;
      op.worker?.close();
    }
  }
  visible(id,allowed){
    const row=this.jobs.threads.find(t=>t.id===id);
    return !!row?.forked&&this.jobs.visible(row)&&allowed(row);
  }
  receipt(requestId,owner,allowed){
    return this.log.read(requestId,owner,this.jobs.bridge.accountKey,id=>this.visible(id,allowed));
  }
  async create(input,owner,allowed,queue){
    const {id,revision,requestId}=input;
    if(typeof id!=='string'||!id||typeof revision!=='string'||!revision||
       Object.keys(input).some(key=>!['id','revision','requestId'].includes(key)))
      fault('需要当前对话、已读版本和分支请求编号。');
    const j=this.jobs,t=j.find(id),account=j.bridge.accountKey;
    if(!owner||!account||!allowed(t))fault('请重新确认账户和项目权限。',403);
    const expected={generation:j.catalog.generation,id:t.lastId,key:t.headKey};
    const {rootId,dir,workspace,remote}=t;
    const authorized=()=>account===j.bridge.accountKey&&allowed(t)&&
      expected.generation===j.catalog.generation&&j.catalog.current();
    return this.log.send({id,revision,requestId},owner,account,
      dest=>authorized()&&this.visible(dest,allowed),async reserve=>{
        if(this.active.has(id)||this.active.size>=j.limit)fault('正在创建分支，请稍后查看。',409);
        const op={owner};
        this.active.set(id,op);
        const guard=()=>{
          if(op.cancelled||!authorized()||t.accountKey!==account||t.rootId!==rootId||
             t.dir!==dir||t.workspace!==workspace||t.remote!==remote||j.find(id)!==t)
            fault('账户、授权或项目已变化，请刷新。',403);
          if(!remote||!expected.key||!expected.id||!t.checked||t.seenGeneration!==expected.generation||
             t.revision!==revision||t.lastId!==expected.id||t.headKey!==expected.key||
             t.desktopBusy||j.catalog.blocked(remote)||t.syncing||j.active.has(id)||
             ['running','approval'].includes(t.status))stale();
          if(j.relay?.blocked(t))fault('请先核对发往电脑原会话的消息。',409);
          if(queue?.pendingFor(id))fault('原对话还有排队任务，请先完成或移除。',409);
          if(j.failedSave)fault('电脑暂时无法保存记录，请稍后再试。',503);
          if(op.worker&&(!op.worker.ready||op.worker.accountKey!==account))
            fault('创建分支前无法核对 Codex 账户。',409);
        };
        try{
          guard();
          const worker=op.worker=j.create(workspace);
          worker.on('request',m=>worker.reject(m.id));
          await worker.connect();
          guard();
          await j.verifyHead(t,expected);
          guard();
          const previous=j.catalog.entries;
          // Persist a reservation before the only side-effecting call. A lost
          // response or abrupt restart must never replay thread/fork.
          const bind=reserve(id);
          try{
            const child=await worker.fork(remote,expected.id);
            if(!child||child===remote||previous.has(child))uncertain();
            guard();
            // A new thread can take a moment to appear in the account's list.
            // Poll metadata only. Never retry the creation RPC.
            for(const delay of [0,250,750,1500]){
              if(delay)await pause(delay);
              guard();await j.catalog.refresh(true);guard();
              if(j.catalog.entries.has(child))break;
            }
            const entry=j.catalog.entries.get(child);
            if(!entry||j.catalog.blocked(child)||!path.isAbsolute(entry.cwd)||
               path.relative(workspace,entry.cwd)!==''||j.threads.some(row=>row.remote===child))
              uncertain();
            // Keep desktop imports subject to desktop-sharing permissions.
            const branch={id:t.source==='desktop'?'desk-'+child:randomUUID(),remote:child,
              accountKey:account,source:t.source,forked:true,rootId,dir,workspace,
              title:'分支 · '+String(t.title||'对话').slice(0,68),model:entry.model||t.model||'',
              effort:entry.effort||t.effort||'',messages:[],files:[],status:'idle',updatedAt:Date.now()};
            if(!j.visible(branch)||!allowed(branch)||j.threads.some(row=>row.id===branch.id))uncertain();
            j.threads.push(branch);
            if(!j.save()){j.threads.pop();uncertain()}
            bind(branch.id);
            return {id:branch.id};
          }catch(e){
            if(e?.rpcCode===-32601)fault('当前电脑的 Codex 不支持创建分支，请升级 Codex。',501);
            if(e?.rpcCode===-32602)fault('电脑端未接受分支参数，请刷新对话或检查 Codex 版本。',409);
            if(!authorized()||op.cancelled)fault('授权已变化，请到电脑核对分支。',403);
            uncertain();
          }
        }finally{
          op.worker?.close();
          this.active.delete(id);
        }
      });
  }
}
