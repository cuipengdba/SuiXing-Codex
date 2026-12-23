import {manageApproval} from './approval-status.mjs';
import {manageQuestions} from './question-setup.mjs';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import {pipeline,Transform} from 'node:stream';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {cookie,maxAge,readCookie} from './pairing.mjs';
import {fault} from './jobs.mjs';
import {inspectFile} from './preview.mjs';
import {DeliveryCards} from './delivery-cards.mjs';
import {imagePaths,checkedImages,relayImages} from './relay-images.mjs';
import {searchProject,sourcePage} from './project-search.mjs';
import {assignRoots,DeviceAudit,DevicePolicy} from './device-policy.mjs';
import {backup,diagnostics,latestRelease,version as appVersion} from './maintenance.mjs';
const base=import.meta.dirname;
const pcCookie='sx_community_admin';
const generation=new WeakMap();
const uploadTimeout=5*60*1000;
const downloadPaths=new Set(['/api/file','/api/download']);
const relayFields=['id','revision','text','requestId','draftScope'];
const allowed=new Map([
  ['/appearance.css','public-v2/appearance.css'],
  ['/transfer.js','public-v2/transfer.js'],['/transfer.css','public-v2/transfer.css'],
  ['/voice.js','public-v2/voice.js'],
  ['/','public-v2/index.html'],['/app.css','public-v2/app.css'],['/app.js','public-v2/app.js'],['/icon-180.png','public/icon-180.png'],
  ['/icon-192.png','public/icon-192.png'],['/icon-512.png','public/icon-512.png'],['/favicon.ico','public/icon-180.png'],['/manifest.webmanifest','public/manifest.webmanifest']
]);
const adminPages=new Map([['/','admin-v2/index.html'],['/admin.js','admin-v2/admin.js'],['/admin.css','admin-v2/admin.css'],['/preview','public-v2/index.html']]);
const mime={'.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8','.png':'image/png','.webmanifest':'application/manifest+json'};
const blocked='请求未获授权。';
function body(req){
  return (async()=>{
    if(req.headers['content-type']?.split(';')[0]!=='application/json')fault('格式无效。',415);
    if(Number(req.headers['content-length'])>80000)fault('请求过长。',413);
    let data='',size=0;req.setEncoding('utf8');
    const timeout=setTimeout(()=>req.destroy(),20000);
    try{
      for await(const s of req.iterator({destroyOnReturn:false})){size+=Buffer.byteLength(s);if(size>80000)fault('请求过长。',413);data+=s}
    }finally{clearTimeout(timeout)}
    let v;try{v=JSON.parse(data)}catch{}
    if(!v||typeof v!=='object'||Array.isArray(v))fault('无法识别请求。');return v;
  })();
}
function serveFile(res,rel){
  const data=fs.readFileSync(path.join(base,rel));
  res.writeHead(200,{'Content-Type':mime[path.extname(rel)]});res.end(data);
}
function equal(a,b){
  return typeof a==='string'&&a.length===b.length&&/^[A-Za-z0-9_-]+$/.test(a)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
}
function download(res,file,authorized){
  const name=encodeURIComponent(file.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
  const stream=file.open();
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+name,'Content-Length':file.size});
  const guard=new Transform({transform(chunk,enc,done){
    if(authorized())done(null,chunk);else done(new Error('设备授权已撤销。'));
  }});
  pipeline(stream,guard,res,err=>{if(err)res.destroy()});
}
export function listener(services,pc){
  const {jobs,queue,bridge,pairs,tunnel,secret,shutdown,spaces,fixed,startup}=services;
  const audit=services.audit??=new DeviceAudit();
  const cards=new DeliveryCards(spaces);
  const computer={device:'电脑'};
  // The admin and the mobile listeners share a revocation counter.
  if(!generation.has(spaces))generation.set(spaces,{version:0,closing:false});
  const access=generation.get(spaces);
  const busy=()=>access.closing||jobs.active.size||jobs.forks?.active.size||jobs.relay?.active?.size||services.desktopQuestions?.pending.size;
  // Queue entries live in memory and are cleared on shutdown. Only expose a
  // count to the admin UI, never a different device's queue contents.
  const queuedTasks=()=>{
    let count=0;
    for(const row of queue?.rows?.values()||[]){
      if(['waiting','paused','running'].includes(row.status))count++;
    }
    return count;
  };
  const checkQueue=()=>{
    if(queuedTasks())fault('还有未完成的排队任务。请在对应设备的「队列」中处理后再试。',409);
  };
  const basic=()=>({ready:bridge.ready&&!jobs.failedSave,notice:jobs.failedSave?'电脑无法保存记录，正在重试。请检查磁盘空间。':bridge.notice,workspace:jobs.root,name:'我的 Windows 电脑'});
  async function route(req,res){
    const write=req.method==='POST';
    const json=(obj={ok:true},code=200)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))};
    if(!pc&&req.method==='GET'){
      const proof=tunnel.probeReply?.(req);
      if(proof)return json(proof);
    }
    const origin=pc?'http://'+services.adminHost:tunnel.publicUrl;
    if(!pc&&!origin&&fixed?.enabled&&req.headers.host===new URL(fixed.info().origin).host)
      fault('固定手机网址正在验证，稍后自动重试。',503);
    if(!origin||req.headers.host!==new URL(origin).host||!req.url.startsWith('/')||req.url.startsWith('//'))fault('服务未开放。',403);
    if(!pc&&req.headers['x-forwarded-proto']!=='https')fault('请使用 HTTPS。',403);
    if(pc&&(req.headers['cf-connecting-ip']||req.headers['x-forwarded-for']||req.headers.forwarded))fault(blocked,403);
    const url=new URL(req.url,origin);if(url.origin!==origin)fault(blocked,403);
    const key=url.pathname;
    if(!write&&req.method!=='GET')fault('请求方式不支持。',405);
    if(write&&(req.headers.origin!==origin||req.headers['x-panel']!=='1'))fault(blocked,403);
    if(write||key.startsWith('/api/')||key.startsWith('/admin/')){
      const site=req.headers['sec-fetch-site'];
      if(site&&site!=='same-origin'&&site!=='none')fault(blocked,403);
      if(req.headers.origin!==undefined&&req.headers.origin!==origin)fault(blocked,403);
      if(downloadPaths.has(key)&&req.headers.referer){
        if(!URL.canParse(req.headers.referer)||new URL(req.headers.referer).origin!==origin)fault(blocked,403);
      }
    }
    if(pc&&!write&&key==='/_local/instance'&&services.instance)return json({instance:services.instance});
    if(pc&&write&&key==='/unlock'){
      const input=(await body(req)).key;
      let issued='';
      try{
        const s=fs.lstatSync(services.ticket);
        if(s.isFile()&&s.nlink===1&&s.size===64&&Date.now()-s.mtimeMs<60000)
          issued=fs.readFileSync(services.ticket,'ascii');
      }catch{}
      if(!issued||!equal(input,issued))fault(blocked,403);
      fs.unlinkSync(services.ticket);
      res.setHeader('Set-Cookie',pcCookie+'='+secret+'; HttpOnly; SameSite=Strict; Path=/');return json();
    }
    if(pc&&!write&&key==='/unlock.js')return serveFile(res,'admin/unlock.js');
    if(pc&&!equal(readCookie(req.headers,pcCookie),secret)){
      if(!write&&(key==='/'||key==='/preview'||key==='/open'))return serveFile(res,'admin/unlock.html');
      fault('请在电脑上用启动快捷方式打开。',401);
    }
    if(!write){
      if(pc&&key==='/open')return serveFile(res,'admin/unlock.html');
      if(pc&&adminPages.has(key))return serveFile(res,adminPages.get(key));
      if(allowed.has(key))return serveFile(res,allowed.get(key));
      if(req.headers['x-panel']!=='1'&&!downloadPaths.has(key))fault(blocked,403);
    }
    if(pc&&key.startsWith('/admin/')){
      if(!write&&key==='/admin/status')return json({...basic(),bundled:services.bundled===true,network:tunnel.network,networkNote:tunnel.networkNote,publicUrl:tunnel.publicUrl,installQr:tunnel.installQr,...(fixed?.deviceInfo()??pairs.info()),...jobs.admin(),
        queuedTasks:queuedTasks(),fixed:fixed?.info(),startup:{available:startup?.available===true,enabled:startup?.enabled===true},
        networkMode:tunnel.networkMode,privateOrigin:tunnel.privateOrigin,verifiedAt:tunnel.verifiedAt,phonePort:tunnel.port,audit:audit.list(),diagnostics:diagnostics(services)});
      if(!write)fault('无此功能。',404);
      const v=await body(req);
      switch(key){
        case '/admin/startup':
          if(!startup||typeof v.enabled!=='boolean')fault('当前安装方式不支持登录自启。',409);
          await startup.set(v.enabled);break;
        case '/admin/fixed':
        case '/admin/fixed-pause':
        case '/admin/fixed-resume':
        case '/admin/fixed-remove': {
          if(!fixed)fault('当前版本不支持保存固定入口。',409);
          if(busy())fault('请先等待任务结束。',409);
          if(key==='/admin/fixed')fixed.configure(v);
          else if(key==='/admin/fixed-pause')fixed.pause();
          else if(key==='/admin/fixed-resume')fixed.resume();
          else fixed.remove();
          audit.record(fixed.enabled?'connect':'disconnect',computer);
          break;
        }
        case '/admin/code':
          if(v?.expectedOrigin!==undefined){
            pairs.clean();
            if(!tunnel.publicUrl||v.expectedOrigin!==tunnel.publicUrl)fault('手机网址已变化，请重新确认入口。',409);
            if(pairs.challenge||[...pairs.records.values()].some(d=>d.pending))
              fault('已有配对码或待确认的手机，请先处理。',409);
          }
          if(fixed?.configured&&!fixed.verified)fault('请等固定网址和账户验证通过。',409);
          await pairs.issue(tunnel.publicUrl);break;
        case '/admin/cancel-code':pairs.challenge=null;break;
        case '/admin/decision':{
          pairs.clean();
          if(v.allow===true&&fixed?.configured&&!fixed.verified)fault('请等固定网址和账户验证通过。',409);
          const device=pairs.records.get(v.id);
          if(!device?.pending)fault('配对请求已过期。',409);
          if(v.allow===true)assignRoots(device,v.roots===undefined?spaces.list().map(r=>r.id):v.roots,spaces,v.readOnly,undefined,v.desktopRelay,v.desktopApproval);
          pairs.decide(v.id,v.allow);
          audit.record(v.allow?'allow':'deny',device,device.roots?.length);break;
        }
        case '/admin/scope':{
          pairs.clean();
          const device=pairs.records.get(v.id);
          if(!device||device.pending)fault('该设备未配对。',409);
          // Legacy project-only edits may not enable new access modes.
          if((v.readOnly!==undefined||v.desktopRelay!==undefined||v.desktopApproval!==undefined)&&v.scopeVersion===undefined)fault('请刷新管理页后再调整权限。',409);
          assignRoots(device,v.roots,spaces,v.readOnly,v.scopeVersion,v.desktopRelay,v.desktopApproval);
          pairs.persist();
          queue?.revoke(device.id);jobs.revoke?.(device.id);
          audit.record('scope',device,device.roots.length);break;
        }
        case '/admin/revoke':{
          const grants=fixed?.stored()??pairs;
          const device=grants.records.get(v.id);
          if(!device&&fixed?.configured)fault('未找到该设备，请刷新后核对。',409);
          grants.remove(v.id);
          if(device)audit.record('revoke',device);
          break;
        }
        case '/admin/private':
          if(fixed?.configured)fault('请先忘记固定入口，再切换连接方式。',409);
          tunnel.startPrivate(v.origin);audit.record('connect',computer);break;
        case '/admin/network':
          if(fixed?.configured)fault('请先忘记固定入口，再切换连接方式。',409);
          if(typeof v.enabled!=='boolean')fault('参数无效。');
          if(v.enabled)tunnel.start();else tunnel.stop();
          audit.record(v.enabled?'connect':'disconnect',computer);break;
        case '/admin/root-add':
        case '/admin/root-share':
        case '/admin/root-remove': {
          if(busy())fault('请等待任务结束后再修改工作区。',409);
          const before=fixed?.configured&&JSON.stringify(spaces.list());
          let root;
          if(key==='/admin/root-add')root=spaces.add(v.path,v.desktop);
          else if(key==='/admin/root-share')root=spaces.share(v.id,v.desktop);
          else spaces.remove(v.id);
          if(before&&before===JSON.stringify(spaces.list()))return json({ok:true,root});
          access.version++;
          queue?.clear();
          fixed?.rootsChanged();
          jobs.invalidate();
          return json({ok:true,root});
        }
        case '/admin/question-setup':{
          if(!services.bundled||!['status','install','remove'].includes(v.action)||!['hook','tool'].includes(v.component)||Object.keys(v).length!==2)
            fault('请在正式安装版的电脑控制台操作。',409);
          return json(await manageQuestions(services,v.component,v.action));
        }
        case '/admin/approval-setup':{
          if(!services.bundled||!['status','install','remove'].includes(v.action)||Object.keys(v).length!==1)
            fault('请在正式安装版的电脑控制台操作。',409);
          return json(await manageApproval(services,v.action));
        }
        case '/admin/check-update':return json(await latestRelease());
        case '/admin/backup':
          checkQueue();
          if(busy()||jobs.failedSave)fault('请等任务和保存完成后再备份。',409);
          return json(backup(path.dirname(services.ticket)));
        case '/admin/shutdown':
          checkQueue();
          if(busy())fault('请等待任务结束后再关闭。',409);
          access.closing=true;
          setTimeout(shutdown,180);break;
        default:fault('无此功能。',404);
      }return json();
    }
    if(!key.startsWith('/api/'))fault('未找到页面。',404);
    if(!pc&&fixed?.configured&&!fixed.verified)fault('固定入口正在恢复，请稍后重试。',503);
    const phoneCookie=pc?'':readCookie(req.headers,cookie);
    const active=req.headers['x-sx-active']==='1'&&req.headers['x-panel']==='1';
    const d=pc?{id:'desktop',pending:false}:pairs.lookup(phoneCookie,active);
    const setPhone=(v,age)=>res.setHeader('Set-Cookie',cookie+'='+v+'; Path=/; SameSite=Strict; Secure; HttpOnly; Max-Age='+age);
    if(!pc&&active&&d&&!d.pending&&pairs.persistent&&pairs.cookieAge>maxAge){
      setPhone(phoneCookie,Math.max(1,Math.ceil((d.expires-Date.now())/1000)));
    }
    const policy=new DevicePolicy(spaces,jobs,d,pc);
    if(key==='/api/session'&&!write){
      if(!d||d.pending)return json({authenticated:false,pending:!!d?.pending,check:d?.check});
      return json({authenticated:true,computer:pc,...basic(),workspace:policy.workspace(),readOnly:policy.readOnly});
    }
    if(!pc&&write&&key==='/api/pair'){
      const v=await body(req);
      if(!tunnel.publicUrl||tunnel.publicUrl!==origin)fault('连接已关闭。',403);
      if(d)return json(d.pending?{ok:true,pending:true,check:d.check}:{ok:true,authenticated:true});
      if(fixed?.configured&&!fixed.verified)fault('请等固定入口恢复后重试。',503);
      const r=pairs.pair(v.code,req.headers['user-agent']||'');setPhone(r.value,pairs.cookieAge);
      audit.record('pair',pairs.lookup(r.value));
      return json({ok:true,pending:true,check:r.check});
    }
    if(write&&key==='/api/logout'){
      if(!pc){if(d){audit.record('logout',d);pairs.remove(d.id)}setPhone('',0)}
      else {queue?.revoke('desktop');res.setHeader('Set-Cookie',pcCookie+'=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')}
      return json();
    }
    if(!d||d.pending)fault('请先在电脑上完成配对。',401);
    const version=access.version;
    const authorized=()=>!access.closing&&version===access.version&&policy.current()&&
      (pc||(!fixed?.configured||fixed.verified)&&tunnel.publicUrl===origin&&pairs.records.get(d.id)===d&&!d.pending&&d.expires>Date.now());
    const check=()=>{if(!authorized())fault('授权已变化，请刷新后重试。',403)};
    const finish=async (promise,threadId)=>{const result=await promise;check();if(threadId)policy.thread(threadId);return json(result)};
    check();
    const currentScope=()=>bridge.ready?createHmac('sha256',!pc&&pairs.persistent?phoneCookie:secret)
      .update(JSON.stringify([origin,d.id,bridge.accountKey||'',d.roots,d.scopeVersion,policy.readOnly,policy.desktopRelay])).digest('hex'):null;
    const query=url.searchParams;
    const rootId=query.get('rootId'),dir=query.get('dir')??'';
    const support=t=>{
      if(!policy.desktopRelay||!policy.roots.some(r=>r.desktop)||t&&!policy.canRelay(t))return;
      const scope=currentScope();
      if(!scope)return;
      try{return jobs.relay?.capability?.(d.id,row=>authorized()&&scope===currentScope()&&policy.canRelay(row),t)}
      catch{return 'unknown'}
    };
    if(key==='/api/desktop-images'&&write){
      const v=await body(req);
      if(query.size||Object.keys(v).length!==4||!imagePaths(v.paths)||!v.revision||typeof v.revision!=='string')
        fault('请选择 PNG、JPEG 或 WebP 图片。',400);
      const t=policy.thread(v.id);
      const guard=()=>{
        check();
        const scope=currentScope();
        if(!scope||!policy.canRelay(t)||policy.thread(v.id)!==t||t.source!=='desktop'||!equal(v.draftScope,scope))
          fault('原会话授权已变化，请刷新。',403);
        if(t.revision!==v.revision)fault('原会话进度已更新，请刷新。',409);
      };
      const {attachments,total}=await relayImages(spaces,t,v.paths,guard);
      guard();
      return json({attachments,total});
    }
    if(key==='/api/desktop-relay'){
      if(!policy.desktopRelay)fault('请在电脑上为此设备选择「可直发电脑原会话」。',403);
      const scope=currentScope();
      const allowed=t=>authorized()&&policy.canRelay(t)&&!!scope&&scope===currentScope();
      const verify=id=>{
        check();
        if(!scope||scope!==currentScope())fault('账户或授权已变化，请刷新后重试。',403);
        if(id!==undefined&&!policy.canRelay(policy.thread(id)))fault('请先在电脑上为该项目开启桌面对话。',403);
      };
      let result;
      if(write){
        const v=await body(req);
        if(query.size||Object.keys(v).length!==relayFields.length+('attachments' in v?1:0)||
          ('attachments' in v&&!checkedImages(v.attachments))||
          relayFields.some(k=>typeof v[k]!=='string'||!v[k].trim()))fault('原会话发送参数无效。',400);
        verify(v.id);
        const {draftScope,...input}=v;
        if(!equal(draftScope,scope))fault('项目授权已变化，请刷新后重新核对草稿。',403);
        result=await jobs.relay.send(input,d.id,allowed,queue);
        verify(v.id);
      }else{
        const requestId=query.get('requestId');
        if(query.size!==1||!requestId?.trim())fault('发送编号无效。',400);
        verify();
        result=await jobs.relay.receipt(requestId,d.id,allowed);
        verify(result.id);
      }
      return json(result);
    }
    if(!write){
      const id=query.get('id'),cursor=query.get('cursor');
      if(query.has('delivery')&&(key==='/api/inspect'||key==='/api/file')){
        const scope=currentScope();
        const file=cards.open(query.get('delivery'),policy,scope);
        const valid=()=>authorized()&&scope===currentScope();
        if(key==='/api/file')return download(res,file,valid);
        const info=await inspectFile(file,valid);
        check();cards.open(query.get('delivery'),policy,currentScope());
        return json(info);
      }
      switch(key){
        case '/api/state':{
          const draftScope=currentScope();
          const state=policy.state({...basic(),computer:pc,...jobs.state(policy.views,d.id),appVersion,draftScope,queueSupport:support(),serverTime:Date.now(),queue:queue?.list(d.id)??[]});
          if(policy.desktopApproval)for(const t of state.threads){
            if(!policy.canDesktopApprove(t))continue;
            if(services.desktopApprovals?.current(t.id,d)){
              t.status='approval';t.decision='approve';t.progress='等待你审批电脑操作';
            }else if(services.desktopQuestions?.current(t.id,d)){
              t.status='approval';t.decision='answer';t.progress='电脑正在等你回答';
            }
          }
          return json(state);
        }
        case '/api/fork-receipt':
          if(policy.readOnly)fault('此设备只有查看权限。',403);
          return finish(jobs.forks.receipt(query.get('requestId'),d.id,t=>policy.can(t)));
        case '/api/receipt':return finish(jobs.receipt(query.get('requestId'),d.id,t=>policy.can(t)));
        case '/api/thread':{
          policy.thread(id);
          const data=await jobs.get(id,d.id,policy.views);
          check();
          const t=policy.thread(id);
          let result=policy.threadResult({...data,queueSupport:t.source==='desktop'?support(t):undefined});
          const approvals=services.desktopApprovals;
          if(approvals&&policy.canDesktopApprove(t)){
            approvals.watch(t,d,row=>authorized()&&policy.canDesktopApprove(row));
            result=approvals.decorate(result,t,d);
          }
          const questions=services.desktopQuestions;
          if(questions&&policy.canDesktopApprove(t)){
            questions.watch(t,d,row=>authorized()&&policy.canDesktopApprove(row));
            result=questions.decorate(result,t,d);
          }
          if(result.turnReport?.desktop&&!policy.canRelay(t)){
            const {desktop,...report}=result.turnReport;
            result={...result,turnReport:report};
          }
          return json(cards.render(result,t,currentScope()));
        }
        case '/api/diff':policy.thread(id);return finish(jobs.diff(id,query.get('changeId'),query.get('offset'),d.id,policy.views));
        case '/api/desktop':return finish(jobs.desktop(cursor,t=>policy.can(t)).then(data=>policy.desktop(data)));
        case '/api/earlier':{
          policy.thread(id);
          const data=await jobs.earlier(id,cursor,policy.views);
          check();
          return json(cards.render(data,policy.thread(id),currentScope()));
        }
        case '/api/browse':return json(spaces.browse(policy.root(rootId),dir,Number(query.get('offset')??0)));
        case '/api/file':return download(res,jobs.file(id,t=>policy.can(t)),authorized);
        case '/api/inspect':return finish(inspectFile(id?jobs.file(id,t=>policy.can(t)):spaces.file(policy.root(rootId),query.get('path')),authorized));
        case '/api/download':return download(res,spaces.file(policy.root(rootId),query.get('path')),authorized);
      }
    }else{
      // Read-only search uses a POST body to keep private search text out of URL logs.
      if(key==='/api/search'||key==='/api/source'){
        const input=await body(req);check();
        const folder=policy.root(input.rootId);
        const withinThread=()=>{
          if(input.thread==null)return true;
          const t=policy.thread(input.thread);
          return t.rootId===folder&&typeof input.dir==='string'&&
            (!t.dir||input.dir===t.dir||input.dir.startsWith(t.dir+'/'));
        };
        if(!withinThread())fault('搜索仅限当前工作目录。',403);
        const read=key==='/api/search'?searchProject:sourcePage;
        return finish(read(spaces,d.id,folder,input,()=>authorized()&&!res.destroyed&&withinThread()));
      }
      // A viewer may only open an existing desktop thread in its private
      // in-memory view. All other authenticated writes (including future
      // endpoints and streaming uploads) are denied before reading the body.
      if(policy.readOnly&&key!=='/api/open')fault('此设备只有查看权限。',403);
      if(key==='/api/upload'){
        if(req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/octet-stream')fault('请用二进制格式上传文件。',415);
        return finish(spaces.upload(req,policy.root(rootId),dir,query.get('name'),authorized));
      }
      const v=await body(req);
      check();
      switch(key){
        case '/api/open':return finish(jobs.open(v.id,t=>authorized()&&policy.can(t),policy.views));
        case '/api/queue':policy.send(v);return json(queue.add(v,d.id,authorized));
        case '/api/fork':{
          const source=policy.thread(v.id);
          const result=await jobs.forks.create(v,d.id,t=>authorized()&&policy.can(t)&&policy.can(source),queue);
          check();policy.thread(v.id);policy.thread(result.id);
          return json(result);
        }
        case '/api/queue-control':return json(queue.control(v.id,d.id,v.action));
        case '/api/send':{
          policy.send(v);
          if(v.parallelRoot!==undefined){
            policy.root(v.parallelRoot);
            if(!v.parallelScope||v.parallelScope!==currentScope())fault('项目授权已变化，请刷新后重新选择。',403);
          }
          try{return await finish(jobs.send(v,d.id,authorized))}
          catch(e){
            // Offer the other route only for this rejected request, before
            // turn/start. A generic 423 (e.g. failed policy) is insufficient.
            if(e.httpStatus!==423||e.writerBusy!==true||!v.requestId||
               typeof e.busyRevision!=='string'||!e.busyRevision)throw e;
            check();
            if(!policy.canRelay(policy.thread(v.id))||v.attachments?.length&&!imagePaths(v.attachments))throw e;
            return json({ok:false,error:e.message,resumeBlocked:'writerBusy',
              requestId:v.requestId,busyRevision:e.busyRevision},423);
          }
        }
        case '/api/answer':policy.thread(v.id);jobs.answer(v.id,v.questionId,v.answers,v.cancel,d.id);return json();
        case '/api/desktop-answer':{
          const t=policy.thread(v.id), questions=services.desktopQuestions;
          if(!questions||!v.draftScope||v.draftScope!==currentScope()||!policy.canDesktopApprove(t))
            fault('手机答题需要直发和逐项审批权限，请在电脑上核对。',403);
          if(Object.keys(v).length!==4||query.size||typeof v.questionId!=='string'||!Array.isArray(v.answers))
            fault('请重新核对本次问题。',400);
          await questions.answer(t,d,v.questionId,v.answers,row=>authorized()&&v.draftScope===currentScope()&&policy.canDesktopApprove(row));
          check();return json();
        }
        case '/api/desktop-approve':{
          const t=policy.thread(v.id), approvals=services.desktopApprovals;
          if(!approvals||!v.draftScope||v.draftScope!==currentScope()||!policy.canDesktopApprove(t))
            fault('手机审批权限不可用，请在电脑上核对。',403);
          if(Object.keys(v).length!==4||query.size||typeof v.approvalId!=='string'||typeof v.allow!=='boolean')
            fault('请重新核对本次审批。',400);
          await approvals.decide(t,d,v.approvalId,v.allow,row=>authorized()&&v.draftScope===currentScope()&&policy.canDesktopApprove(row));
          check();return json();
        }
        case '/api/approve':policy.thread(v.id);jobs.approve(v.id,v.approvalId,v.allow,d.id);return json();
        case '/api/stop':policy.thread(v.id);jobs.stop(v.id,d.id);return json();
      }
    }fault('无此功能。',404);
  }
  const server=http.createServer({maxHeaderSize:16384,requestTimeout:uploadTimeout,headersTimeout:13000},(req,res)=>{
    res.setHeader('Cache-Control','private, no-store, max-age=0');
    res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'");
    res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');res.setHeader('Permissions-Policy','camera=(), microphone=(self), geolocation=()');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    route(req,res).catch(e=>{
      if(res.headersSent)return res.destroy();
      req.resume();
      if(!e.httpStatus)console.warn('Request failed:',e.code||e.name);
      res.writeHead(e.httpStatus||500,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({ok:false,error:e.httpStatus?e.message:'电脑暂时不能处理此请求。'}));
    });
  });
  server.maxConnections=60;return server;
}
