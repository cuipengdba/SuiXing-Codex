import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {Readable, Writable} from 'node:stream';
import {finished} from 'node:stream/promises';
import {Pairing} from '../pairing.mjs';
import {Workspaces} from '../workspaces.mjs';
import {listener} from '../http-v2.mjs';

// Drive the normal HTTP request handler without listening on a port.
function setup(t) {
  const parent = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, 'sx-httpv2-'));
  t.after(() => {
    const full = path.resolve(dir);
    assert.equal(path.dirname(full), parent);
    assert.match(path.basename(full), /^sx-httpv2-[A-Za-z0-9]{6}$/);
    fs.rmSync(full, {recursive:true, force:true, maxRetries:3});
  });
  const root = path.join(dir, '手机任务');
  const project = path.join(dir, '资料');
  fs.mkdirSync(root);
  fs.mkdirSync(project);
  const spaces = new Workspaces(root, path.join(dir, 'store'));
  const pairs = new Pairing();
  const jobs = {
    root, active:new Map(), invalidations:0,
    invalidate(){ this.invalidations++; },
    state(){ return {roots:spaces.list(),models:[{id:'m1'}],activeIds:[],limit:3,threads:[],activeId:null}; },
    admin(){ return {running:this.active.size>0,roots:spaces.list(),tasks:[],models:[],suggestions:[project],desktopMode:true}; },
    find(id){return {id,rootId:'default'};},
    async desktop(cursor){ return {threads:[{id:'a1',rootId:'default'}],nextCursor:cursor||'more'}; },
    async open(id){ return {id}; },
    async get(id){ return {id,messages:[{text:'one'}]}; },
    async earlier(id,cursor){ return {messages:[{text:id}],olderCursor:cursor}; },
    async send(v,owner,authorized){ this.sent = {v,owner,authorized:authorized()};return {id:'b2'}; },
    file(){ return spaces.file('default', '结果.txt'); },
    stop(id,device){ this.stopped = id;this.stopOwner=device; },
    receipt(requestId,device){this.receiptOwner=device;return {requestId,status:'accepted'};},
    answer(...args){this.answered=args;},
    approve(...args){ this.approved = args; }
  };
  const queue = {list:()=>[],clear(){},revoke(id){this.revoked=id}};
  const opts = {jobs,spaces,pairs,queue,bridge:{ready:true},adminHost:'127.0.0.1:12345',
    secret:randomBytes(32).toString('base64url'),tunnel:{publicUrl:'https://panel.invalid'},shutdown(){}};
  const listeners = [listener(opts,false),listener(opts,true)];
  const client = pc => async (url,{data,token='',headers={},method,stream}={}) => {
    const origin = pc ? 'http://' + opts.adminHost : opts.tunnel.publicUrl;
    const binary = Buffer.isBuffer(data) || stream;
    const bytes = data === undefined ? null : binary ? data : Buffer.from(JSON.stringify(data));
    const req = Readable.from(stream ?? (bytes ? [bytes] : []));
    req.url = url;
    req.method = method ?? (bytes || stream ? 'POST' : 'GET');
    req.headers = {origin,host:new URL(origin).host,cookie:token,'x-panel':'1',
      'content-type':binary?'application/octet-stream':'application/json',
      ...(!pc ? {'x-forwarded-proto':'https'} : {}),
      ...(bytes ? {'content-length':String(bytes.length)} : {}), ...headers};
    const chunks = [];
    const res = new Writable({write(chunk,encoding,done){chunks.push(Buffer.from(chunk));done()}});
    res.headers = {};
    res.setHeader = (k,v) => {res.headers[k.toLowerCase()]=v};
    res.writeHead = (status,values) => {
      res.statusCode = status;
      res.headersSent = true;
      for (const [k,v] of Object.entries(values)) res.setHeader(k,v);
    };
    const done = finished(res);
    listeners[pc ? 1 : 0].emit('request',req,res);
    await done;
    const raw = Buffer.concat(chunks);
    return {status:res.statusCode,headers:res.headers,token:res.headers['set-cookie']?.split(';')[0],
      value:res.headers['content-type']?.startsWith('application/json') ? JSON.parse(raw) : raw};
  };
  const phone = client(false), pc = client(true);
  const unlock = async () => { opts.ticket=path.join(dir,'ticket.key'); const key=randomBytes(32).toString('hex'); fs.writeFileSync(opts.ticket,key); return (await pc('/unlock',{data:{key}})).token; };
  const pair = async (readOnly,desktopRelay) => {
    const admin = await unlock();
    await pc('/admin/code',{token:admin,data:{}});
    const {value:{link}} = await pc('/admin/status',{token:admin});
    const {token,value} = await phone('/api/pair',{data:{code:link.code}});
    const [{id,check}] = pairs.info().pending;
    assert.equal(check, value.check);
    assert.equal((await phone('/api/state',{token})).status,401);
    assert.equal((await pc('/admin/decision',{token:admin,data:{id,allow:true,readOnly,desktopRelay}})).status,200);
    return {token,id,admin};
  };
  return {phone,pc,unlock,pair,jobs,pairs,queue,spaces,project,root,bridge:opts.bridge};
}

const relayUrl='/api/desktop-relay';
const relayInput={id:'a1',revision:'v1',text:'继续原对话',requestId:'01900000-1234-4000-8000-000000000000'};
const relayReceipt=relayUrl+'?requestId='+relayInput.requestId;

test('image preflight verifies grant, revision, working directory, type and total size without sending',async t=>{
  const {jobs,spaces,phone,pair,root}=setup(t);
  spaces.share('default',true);
  const workspace=path.join(root,'任务');fs.mkdirSync(workspace);
  const thread={id:'t',source:'desktop',rootId:'default',dir:'任务',workspace,revision:'rev'};
  jobs.find=()=>thread;
  const {token}=await pair(false,true);
  const restricted=await pair(false,false);
  const {draftScope}=(await phone('/api/state',{token})).value;
  const paths=['任务/图.png'];
  const data={id:'t',draftScope,revision:'rev',paths};
  const check=(more={},as=token)=>phone('/api/desktop-images',{token:as,data:{...data,...more}});
  const png=fs.readFileSync(new URL('../public/icon-180.png',import.meta.url));
  fs.writeFileSync(path.join(workspace,'图.png'),png);
  fs.writeFileSync(path.join(root,'外部.png'),png);
  fs.writeFileSync(path.join(workspace,'损坏.jpg'),'document');
  fs.writeFileSync(path.join(workspace,'超大.webp'),Buffer.alloc(8*1024*1024+1));
  const preview=await check();
  assert.equal(preview.status,200);assert.equal(preview.value.total,png.length);
  assert.deepEqual(preview.value.attachments.map(x=>x.path),paths);
  assert.match(preview.value.attachments[0].version,/^[a-f0-9]{64}$/);
  assert.equal((await check({},restricted.token)).status,403);
  assert.equal((await check({draftScope:'stale'})).status,403);
  assert.equal((await check({revision:'changed'})).status,409);
  assert.equal((await check({paths:['外部.png']})).status,403);
  assert.equal((await check({paths:['任务/超大.webp']})).status,413);
  for(const list of [[],[...paths,...paths],['任务/损坏.jpg'],['任务/文件.pdf'],['任务/图.gif']])
    assert.equal((await check({paths:list})).status,400);
  assert.equal(jobs.sent,undefined);
});

test('desktop relay is a separate explicit grant and delegates only checked text to the owner', async t=>{
  const {phone,pc,pair,jobs,queue,spaces}=setup(t);
  spaces.share('default',true);
  const legacy=await pair(),viewer=await pair(true),user=await pair(false,true);
  let calls=0;
  const {id,requestId}=relayInput;
  const accepted={id,requestId,status:'accepted'};
  jobs.relay={
    async send(input,owner,allowed,scheduler){
      assert.deepEqual(input,relayInput);
      assert.equal(owner,user.id);
      assert.equal(scheduler,queue);
      assert(allowed(jobs.find(id)));
      assert(!allowed({rootId:'private'}));
      calls++;
      return accepted;
    },
    async receipt(key,owner,allowed){
      assert.equal(key,requestId);assert.equal(owner,user.id);
      assert(allowed(jobs.find(id)));calls++;return accepted;
    }
  };
  assert.equal((await phone(relayReceipt)).status,401);
  assert.equal((await pc('/api/state',{token:user.admin})).value.desktopRelay,true);
  assert.equal((await pc('/admin/status',{token:user.admin})).value.devices.find(d=>d.id===user.id).desktopRelay,true);
  for(const {token} of [viewer,legacy]){
    const {desktopRelay,draftScope}=(await phone('/api/state',{token})).value;
    assert.equal(desktopRelay,false);
    assert.equal((await phone(relayUrl,{token,data:{...relayInput,draftScope,desktopRelay:true}})).status,403);
    assert.equal((await phone(relayReceipt,{token})).status,403);
  }
  const {token}=user;
  const {desktopRelay,draftScope}=(await phone('/api/state',{token})).value;
  assert.equal(desktopRelay,true);
  const data={...relayInput,draftScope};
  assert.equal((await phone(relayUrl,{token,data:{...data,draftScope:'stale'}})).status,403);
  for(const extra of [{id:undefined},{revision:''},{text:' '},{requestId:null},{draftScope:null},
    {owner:'desktop'},{model:'other'},{attachments:[]},{rootId:'default'}]){
    assert.equal((await phone(relayUrl,{token,data:{...data,...extra}})).status,400);
  }
  assert.equal((await phone(relayReceipt,{token,data})).status,400);
  assert.equal((await phone(relayReceipt+'&requestId=different',{token})).status,400);
  assert.equal(calls,0);
  assert.deepEqual((await phone(relayUrl,{token,data})).value,accepted);
  assert.deepEqual((await phone(relayReceipt,{token})).value,accepted);
  assert.equal(calls,2);
  assert.equal(jobs.sent,undefined);
  jobs.relay.receipt=async()=>({requestId,status:'pending'});
  assert.deepEqual((await phone(relayReceipt,{token})).value,{requestId,status:'pending'});
});

test('admin grants and revokes desktop approval independently of relay and never grants a desktop browser',async t=>{
  const {phone,pc,unlock,pairs,spaces}=setup(t);
  spaces.share('default',true);
  const admin=await unlock();
  await pc('/admin/code',{token:admin,data:{}});
  const {token}=await phone('/api/pair',{data:{code:pairs.challenge.code}});
  const [{id}]=pairs.info().pending;
  const grant=payload=>pc('/admin/decision',{token:admin,data:{id,allow:true,roots:['default'],...payload}});
  assert.equal((await grant({desktopApproval:true})).status,400);
  assert.equal((await grant({desktopApproval:'true',desktopRelay:true})).status,400);
  assert.equal((await grant({desktopApproval:true,desktopRelay:true})).status,200);
  const state=async()=>(await phone('/api/state',{token})).value;
  const first=await state();assert.equal(first.desktopApproval,true);
  assert.equal((await pc('/api/state',{token:admin})).value.desktopApproval,false);
  assert.equal((await pc('/admin/status',{token:admin})).value.devices[0].desktopApproval,true);
  const scope=async payload=>(await pc('/admin/scope',{token:admin,data:{id,roots:['default'],...payload}})).status;
  assert.equal(await scope({desktopApproval:false}),409);
  assert.equal(await scope({desktopApproval:true,scopeVersion:1,desktopRelay:false}),400);
  assert.equal(await scope({desktopApproval:false,scopeVersion:1,desktopRelay:true}),200);
  const reduced=await state();assert(reduced.desktopRelay);assert.equal(reduced.desktopApproval,false);
  assert.notEqual(reduced.draftScope,first.draftScope);
  assert.equal(await scope({scopeVersion:1,desktopRelay:true,desktopApproval:true}),409);
  assert.equal(await scope({scopeVersion:2,desktopRelay:true,desktopApproval:true}),200);
  assert.equal(await scope({scopeVersion:3,desktopRelay:true}),200);
  assert.equal((await state()).desktopApproval,false);
  assert.equal(await scope({scopeVersion:4,desktopRelay:true,desktopApproval:true}),200);
  assert.equal((await pc('/admin/revoke',{token:admin,data:{id}})).status,200);
  assert.equal((await phone('/api/state',{token})).status,401);
});

test('desktop relay requires both current project access and desktop sharing, even on receipt lookup',async t=>{
  const {phone,pc,pair,jobs,spaces,project}=setup(t);
  const {token,id,admin}=await pair();
  const state=async()=>(await phone('/api/state',{token})).value;
  const initial=await state();
  const scope=async payload=>(await pc('/admin/scope',{token:admin,data:{id,roots:['default'],...payload}})).status;
  assert.equal(await scope({desktopRelay:true}),409);
  assert.equal(await scope({scopeVersion:1,desktopRelay:'true'}),400);
  assert.equal(await scope({scopeVersion:1,desktopRelay:true,readOnly:true}),400);
  assert.equal((await state()).desktopRelay,false);
  assert.equal(await scope({scopeVersion:1,desktopRelay:true}),200);
  const active=await state();
  assert.equal(active.desktopRelay,true);
  assert.notEqual(active.draftScope,initial.draftScope);
  const send=draftScope=>phone(relayUrl,{token,data:{...relayInput,draftScope}});
  let calls=0;
  jobs.relay={
    async send(){calls++;return {id:'a1',status:'accepted'}},
    async receipt(requestId,owner,allowed){
      assert(!allowed(jobs.find('a1')));
      return {id:'a1',requestId,status:'accepted'};
    }
  };
  assert.equal((await send(active.draftScope)).status,403);
  assert.equal((await phone(relayReceipt,{token})).status,403);
  spaces.share('default',true);
  assert.equal((await send(initial.draftScope)).status,403);
  const extra=spaces.add(project,true);
  assert.equal(await scope({scopeVersion:2,roots:[extra.id],desktopRelay:true}),200);
  assert.equal((await send((await state()).draftScope)).status,404);
  assert.equal((await phone(relayReceipt,{token})).status,404);
  assert.equal(await scope({scopeVersion:2,desktopRelay:true}),409);
  assert.equal(await scope({}),200);
  assert.equal((await state()).desktopRelay,false);
  assert.equal(calls,0);
});

test('desktop relay rechecks grants and account before returning asynchronous results',async t=>{
  const {phone,pc,pair,jobs,spaces,bridge}=setup(t);
  spaces.share('default',true);
  const {token,id,admin}=await pair(false,true);
  const {draftScope}=(await phone('/api/state',{token})).value;
  const result={id:'a1',status:'accepted'};
  let sends=0,reads=0;
  jobs.relay={
    async send(input,owner,allowed){
      sends++;
      assert(allowed(jobs.find(input.id)));
      for(const scopeVersion of [1,2]){
        const data={id,roots:['default'],scopeVersion,desktopRelay:scopeVersion===2};
        assert.equal((await pc('/admin/scope',{token:admin,data})).status,200);
      }
      assert(!allowed(jobs.find(input.id)));
      return result;
    },
    async receipt(requestId,owner,allowed){
      reads++;
      assert(allowed(jobs.find('a1')));
      bridge.accountKey='other';
      assert(!allowed(jobs.find('a1')));
      return result;
    }
  };
  const post=await phone(relayUrl,{token,data:{...relayInput,draftScope}});
  assert.equal(post.status,403);assert.equal(post.value.id,undefined);
  const get=await phone(relayReceipt,{token});
  assert.equal(get.status,403);assert.equal(get.value.id,undefined);
  assert.equal(sends,1);assert.equal(reads,1);
});

test('a workspace change while receiving relay text prevents dispatch even if sharing is restored',async t=>{
  const {phone,pc,pair,spaces,jobs}=setup(t);
  spaces.share('default',true);
  const {token,admin}=await pair(false,true);
  const {draftScope}=(await phone('/api/state',{token})).value;
  const raw=JSON.stringify({...relayInput,draftScope});
  let submitted=false;
  jobs.relay={async send(){submitted=true;return {id:'a1',status:'accepted'}}};
  async function* stream(){
    yield Buffer.from(raw.slice(0,5));
    for(const desktop of [false,true]){
      const r=await pc('/admin/root-share',{token:admin,data:{id:'default',desktop}});
      assert.equal(r.status,200);
    }
    yield Buffer.from(raw.slice(5));
  }
  const response=await phone(relayUrl,{token,stream:stream(),headers:{'content-type':'application/json'}});
  assert.equal(response.status,403);
  assert.equal(submitted,false);
});

test('maintenance rechecks pending queue entries on shutdown and backup without exposing drafts',async t=>{
  const {pc,unlock,queue}=setup(t);
  const token=await unlock();
  const status=async()=>(await pc('/admin/status',{token})).value;
  queue.rows=new Map([['old',{status:'sent'}],['error',{status:'failed'}]]);
  assert.equal((await status()).queuedTasks,0);
  for(const state of ['waiting','running','paused']){
    // A job may be queued after the last status poll or confirmation dialog.
    queue.rows.set('private-id',{status:state,owner:'private-device',body:{text:'private-prompt'}});
    for(const action of ['shutdown','backup']){
      const result=await pc('/admin/'+action,{token,data:{}});
      assert.equal(result.status,409);
      assert.match(result.value.error,/队列/);
    }
    const info=await status();
    assert.equal(info.queuedTasks,1);
    assert.doesNotMatch(JSON.stringify(info),/private-id|private-device|private-prompt/);
    assert.equal(queue.rows.size,3);
  }
  queue.rows.delete('private-id');
  assert.equal((await pc('/admin/shutdown',{token,data:{}})).status,200);
});

test('desktop relay blocks workspace changes, snapshots and shutdown during submission',async t=>{
  const {pc,unlock,jobs}=setup(t);
  const token=await unlock();
  jobs.relay={active:new Map([['a1',{}]])};
  for(const action of ['root-share','backup','shutdown']){
    const r=await pc('/admin/'+action,{token,data:{id:'default',desktop:true}});
    assert.equal(r.status,409,action);
  }
});

test('fork creation and receipts are bound to the device and denied for read-only or hidden sources',async t=>{
  const {phone,pair,jobs,pairs}=setup(t);
  const viewer=await pair(true),user=await pair(false);
  let created=0;
  jobs.forks={
    create(body,owner,allowed){
      assert.equal(owner,user.id);assert(allowed({rootId:'default'}));created++;
      return {status:'accepted',id:'child'};
    },
    receipt(requestId,owner,allowed){
      assert.equal(owner,user.id);assert(allowed({rootId:'default'}));
      return {id:'child',status:'accepted',requestId};
    }
  };
  const data={id:'source',requestId:'synthetic-request',revision:'rev'};
  const read=token=>phone('/api/fork-receipt?requestId=synthetic-request',{token});
  const create=token=>phone('/api/fork',{token,data});
  assert.equal((await create(viewer.token)).status,403);
  assert.equal((await read(viewer.token)).status,403);
  assert.equal((await create(user.token)).value.id,'child');
  assert.equal((await read(user.token)).value.id,'child');
  pairs.records.get(user.id).roots=[];
  assert.equal((await create(user.token)).status,404);
  assert.equal(created,1);
});

test('static assets, admin unlock, pairing and request origin checks stay separate', async t => {
  const {phone,pc,pair} = setup(t);
  assert.equal((await pc('/admin/status')).status,401);
  assert.equal((await pc('/unlock',{data:{key:'bad'}})).status,403);
  assert.equal((await phone('/api/desktop')).status,401);
  assert.equal((await phone('/api/session',{headers:{host:'bogus.invalid'}})).status,403);
  assert.equal((await phone('/api/session',{headers:{'x-forwarded-proto':'http'}})).status,403);
  assert.equal((await phone('/api/session',{headers:{'x-panel':undefined}})).status,403);
  const {token,id,admin} = await pair();
  for (const page of ['/','/admin.js','/admin.css','/preview','/unlock.js']) {
    assert.equal((await pc(page,{token:admin})).status,200,page);
  }
  for (const page of ['/','/app.css','/appearance.css','/app.js','/voice.js','/manifest.webmanifest','/icon-180.png']) {
    assert.equal((await phone(page)).status,200,page);
  }
  assert.match((await phone('/')).headers['permissions-policy'], /microphone=\(self\)/);
  assert.equal((await pc('/admin/status',{token:admin,headers:{'x-forwarded-for':'10.0.0.1'}})).status,403);
  assert.equal((await phone('/admin/status',{token})).status,404);
  assert.equal((await phone('/admin/root-add',{token,data:{path:'bad'}})).status,404);
  assert.equal((await phone('/api/session',{token})).value.authenticated,true);
  assert.equal((await phone('/api/session',{token:token+'; '+token})).value.authenticated,false);
  assert.equal((await phone('/api/state',{token,headers:{'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await phone('/api/send',{token,data:{},headers:{origin:'https://other.invalid'}})).status,403);
  assert.equal((await phone('/api/send',{token,data:{text:'x'.repeat(81000)}})).status,413);
  await pc('/admin/revoke',{token:admin,data:{id}});
  assert.equal((await phone('/api/state',{token})).status,401);
});

test('desktop continuation, messages, model selection, approvals and interruption', async t => {
  const {phone,pc,pair,jobs,project} = setup(t);
  const {token,id,admin} = await pair();
  const state = await phone('/api/state',{token});
  assert.equal(state.value.models[0].id,'m1');
  assert.equal(state.value.limit,3);
  assert.equal(state.value.computer,false);
  assert.equal(state.value.suggestions,undefined);
  assert.deepEqual((await pc('/admin/status',{token:admin})).value.suggestions,[project]);
  assert.equal((await phone('/api/desktop?cursor=q%2Bw',{token})).value.nextCursor,'q+w');
  assert.deepEqual((await phone('/api/open',{token,data:{id:'a1'}})).value,{id:'a1'});
  assert.equal((await phone('/api/thread?id=a1',{token})).value.messages[0].text,'one');
  assert.equal((await phone('/api/earlier?id=a1&cursor=prev',{token})).value.olderCursor,'prev');
  const data = {id:'a1',text:'继续',model:'m1',rootId:'default',dir:'',files:[]};
  assert.deepEqual((await phone('/api/send',{token,data})).value,{id:'b2'});
  assert.deepEqual(jobs.sent,{v:data,owner:id,authorized:true});
  await phone('/api/answer',{token,data:{id:'b2',questionId:'batch',answers:[0,'ok'],owner:'desktop'}});
  assert.deepEqual(jobs.answered,['b2','batch',[0,'ok'],undefined,id]);
  await phone('/api/approve',{token,data:{id:'b2',approvalId:'check',allow:false}});
  await phone('/api/stop',{token,data:{id:'b2'}});
  assert.deepEqual(jobs.approved,['b2','check',false,id]);
  assert.equal(jobs.stopOwner,id);
  assert.equal(jobs.stopped,'b2');
});

test('draft scopes isolate devices, adding a root preserves drafts, revocation guards receipts',async t=>{
  const {phone,pc,pair,jobs,project}=setup(t);
  const a=await pair(), b=await pair();
  const state=async token=>(await phone('/api/state',{token})).value;
  const first=await state(a.token);
  assert.match(first.draftScope,/^[0-9a-f]{64}$/);
  assert.equal(first.draftScope,(await state(a.token)).draftScope);
  assert.notEqual(first.draftScope,(await state(b.token)).draftScope);
  const receipt='/api/receipt?requestId=1234567890abcdef';
  assert.equal((await phone(receipt,{token:b.token})).value.status,'accepted');
  assert.equal(jobs.receiptOwner,b.id);
  await pc('/admin/root-add',{token:a.admin,data:{path:project}});
  assert.equal(first.draftScope,(await state(a.token)).draftScope);
  await pc('/admin/revoke',{token:b.admin,data:{id:b.id}});
  assert.equal((await phone(receipt,{token:b.token})).status,401);
});

test('delivery cards scope preview and download to the same thread, device and file version',async t=>{
  const {jobs,root,phone,pair,project}=setup(t);
  const {token}=await pair(true);
  const other=await pair();
  const name='项目周报（中文文件名与空间校验）'.repeat(3);
  const files=[[name+'.pdf','%PDF-1.6 /Count 2','pdf'],[name+'.docx','PK mock','office'],
    [name+'.png',fs.readFileSync(new URL('../public/icon-180.png',import.meta.url)),'photo']];
  const folder=path.join(root,'报告');
  fs.mkdirSync(folder);
  const refs=[];
  for(const [filename,content] of files){
    fs.writeFileSync(path.join(folder,filename),content);
    refs.push(':codex-file-citation{path="'+path.join(folder,filename).replaceAll('\\','/')+'" purpose="output"}');
  }
  const message={role:'assistant',text:'已完成\n'+refs.join('\n'),at:22};
  jobs.get=jobs.earlier=async()=>({messages:[message]});
  jobs.find=id=>({id,rootId:'default',dir:'报告'});
  const get=async()=> (await phone('/api/thread?id=a',{token})).value.messages[0];
  const {text,deliveries}=await get();
  assert.equal(text,'已完成');
  assert.equal(deliveries.length,3);
  assert.deepEqual((await phone('/api/earlier?id=a&cursor=123',{token})).value.messages[0].deliveries,deliveries);
  assert(!JSON.stringify(deliveries).includes('报告'));
  for(const [i,file] of deliveries.entries()){
    const [filename,content,kind]=files[i];
    assert.equal(file.name,filename);
    assert.equal(file.size,Buffer.byteLength(content));
    const query='?delivery='+file.token;
    assert.equal((await phone('/api/inspect'+query,{token})).value.kind,kind);
    assert.deepEqual((await phone('/api/file'+query,{token})).value,Buffer.from(content));
    assert.equal((await phone('/api/file'+query,{token:other.token})).status,409);
    const target=path.join(folder,filename);
    fs.renameSync(target,target+'.old');
    if(i)fs.writeFileSync(target,Buffer.alloc(file.size));
    for(const endpoint of ['inspect','file']){
      const denied=await phone('/api/'+endpoint+query,{token});
      assert.equal(denied.status,409);
      assert.match(denied.value.error,/已移动、已替换/);
    }
    assert.equal((await get()).deliveries[i].token,file.token);
  }
  fs.writeFileSync(path.join(root,'other.txt'),'x');
  message.text=['../other.txt',path.join(root,'other.txt'),path.join(project,'external.txt'),'secret.txt']
    .map(raw=>'::codex-file-citation{path="'+raw+'"}').join('\n');
  const denied=await get();
  assert.equal(denied.text,'');
  assert.equal(denied.deliveries.length,4);
  assert(denied.deliveries.every(d=>d.error&&!d.token));
  assert(!JSON.stringify(denied).includes('.txt'));
});

test('previews use normal file grants and verified bytes, including when removed',async t=>{
  const {phone,pc,pair,root}=setup(t);
  const {token,id,admin}=await pair();
  fs.writeFileSync(path.join(root,'sample.txt'),'abc');
  const url='/api/inspect?rootId=default&path=sample.txt';
  assert.equal((await phone(url)).status,401);
  const summary=(await phone(url,{token})).value;
  assert.equal(summary.sha256,'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(summary.text,'abc');
  assert.equal((await phone('/api/inspect?rootId=default&path=../sample.txt',{token})).status,403);
  assert.match((await phone('/')).headers['content-security-policy'],/img-src 'self' data: blob:/);
  await pc('/admin/revoke',{token:admin,data:{id}});
  assert.equal((await phone(url,{token})).status,401);
});

test('two paired phones can receive distinct projects, including uploads and controls',async t=>{
  const {phone,pc,pair,jobs,spaces,project}=setup(t);
  const a=await pair();
  const extra=spaces.add(project,true);
  const b=await pair();
  const phoneB={token:b.token};
  const change=await pc('/admin/scope',{token:b.admin,data:{id:b.id,roots:[extra.id]}});
  assert.equal(change.status,200);
  assert.deepEqual((await phone('/api/state',{token:a.token})).value.roots.map(r=>r.id),['default']);
  assert.deepEqual((await phone('/api/state',phoneB)).value.roots.map(r=>r.id),[extra.id]);
  assert.equal((await phone('/api/session',phoneB)).value.workspace,'');
  assert.equal((await phone('/api/desktop',phoneB)).value.threads.length,0);
  for(const url of ['browse?rootId=default','download?rootId=default&path=a.txt','inspect?rootId=default&path=a.txt'])
    assert.equal((await phone('/api/'+url,phoneB)).status,403);
  assert.equal((await phone('/api/browse?rootId='+extra.id,phoneB)).status,200);
  assert.equal((await phone('/api/upload?rootId=default&name=test.txt',{...phoneB,data:Buffer.from('x')})).status,403);
  assert.equal((await phone('/api/send',{...phoneB,data:{text:'no'}})).status,403);
  for(const action of ['send','approve','answer','stop','queue'])assert.equal((await phone('/api/'+action,{...phoneB,data:{id:'a1'}})).status,404);
  assert.equal(jobs.stopped,undefined);
  for(const url of ['thread','earlier','diff'])assert.equal((await phone('/api/'+url+'?id=a1',phoneB)).status,404);
  const {audit}= (await pc('/admin/status',{token:a.admin})).value;
  assert.equal(audit[0].action,'scope');
  assert.deepEqual(Object.keys(audit[0]).sort(),['action','at','count','device']);
  assert.equal((await phone('/admin/scope',{...phoneB,data:{id:b.id,roots:['default']}})).status,404);
});

test('read-only pairing allows scoped browsing, but no mutation or approval from that device',async t=>{
  const {phone,pc,pair,jobs,pairs,root,spaces,project}=setup(t);
  const {id,token,admin}=await pair(true);
  const hidden=spaces.add(project,true);
  const get=url=>phone('/api/'+url,{token});
  assert.equal((await get('session')).value.readOnly,true);
  assert.equal((await get('state')).value.readOnly,true);
  assert.equal((await pc('/api/state',{token:admin})).value.readOnly,false);
  assert.equal((await pc('/admin/status',{token:admin})).value.devices[0].readOnly,true);
  assert.equal((await get('desktop')).value.threads[0].id,'a1');
  jobs.open=async(id,can,views)=>({id,visible:can({rootId:'default'}),temporary:views instanceof Map});
  assert.deepEqual((await phone('/api/open',{token,data:{id:'a1'}})).value,{id:'a1',visible:true,temporary:true});
  jobs.get=async()=>({messages:[{text:'read me'}],approval:{id:'x'},question:{id:'y'},activity:{plan:['private']},control:{mode:'local',canStop:true,canApprove:true,canAnswer:true,canSend:true}});
  const detail=(await get('thread?id=a1')).value;
  assert.equal(detail.messages[0].text,'read me');
  assert.equal(detail.approval,undefined);
  assert.equal(detail.question,undefined);assert.equal(detail.activity,undefined);assert(!detail.control.canAnswer);
  for(const action of ['canSend','canApprove','canStop'])assert.equal(detail.control[action],false);
  assert.equal((await get('earlier?id=a1&cursor=prev')).status,200);
  fs.writeFileSync(path.join(root,'结果.txt'),'abc');
  assert.equal((await get('browse?rootId=default')).status,200);
  assert.equal((await get('inspect?rootId=default&path=结果.txt')).value.text,'abc');
  assert.equal((await get('download?rootId=default&path=结果.txt')).value.toString(),'abc');
  assert.equal((await get('file?id=doc')).value.toString(),'abc');
  assert.equal((await get('browse?rootId='+hidden.id)).status,403);
  for(const name of ['queue','queue-control','send','stop','approve','answer','future']){
    const attempt=await phone('/api/'+name,{token,data:{id:'a1',text:'x',allow:true,readOnly:false}});
    assert.equal(attempt.status,403,name);
  }
  assert.equal((await phone('/api/upload?rootId=default&name=x.txt',{token,data:Buffer.from('x')})).status,403);
  assert.equal(fs.existsSync(path.join(root,'手机上传')),false);
  assert.equal(jobs.sent,undefined);assert.equal(jobs.stopped,undefined);assert.equal(jobs.approved,undefined);assert.equal(jobs.answered,undefined);
  assert.equal((await pc('/api/send',{token:admin,data:{text:'allowed'}})).status,200);
  assert.equal(jobs.sent.owner,'desktop');
  assert.equal((await phone('/api/logout',{token,data:{}})).status,200);
  assert.equal(pairs.records.has(id),false);
  assert.equal((await get('state')).status,401);
});

test('permission edits require a current revision and never silently grant writes',async t=>{
  const {phone,pc,pair,jobs,queue}=setup(t);
  const {id,token,admin}=await pair(),other=await pair();
  const scope=async payload=>(await pc('/admin/scope',{token:admin,data:{id,roots:['default'],...payload}})).status;
  const state=async()=>(await phone('/api/state',{token})).value;
  const initial=await state();
  let stopped;
  jobs.revoke=owner=>{stopped=owner};
  assert.equal(await scope({scopeVersion:1,readOnly:'true'}),400);
  assert.equal(await scope({scopeVersion:1,readOnly:true}),200);
  const view=await state();
  assert.equal(stopped,id);assert.equal(queue.revoked,id);
  assert.notEqual(view.draftScope,initial.draftScope);
  assert.equal(await scope({scopeVersion:1,readOnly:false}),409);
  assert.equal(await scope({readOnly:false}),409);
  assert.equal(await scope({}),200);
  assert.equal((await state()).readOnly,true);
  assert.equal((await phone('/api/send',{token:other.token,data:{text:'x'}})).status,200);
  assert.equal(await scope({scopeVersion:3,readOnly:false}),200);
  assert.equal((await state()).readOnly,false);
  assert.notEqual((await state()).draftScope,initial.draftScope);
  assert.equal((await phone('/api/send',{token,data:{text:'x'}})).status,200);
});

test('downgrading a phone cancels in-flight uploads and partial command bodies, even after re-enabling',async t=>{
  const {phone,pc,pair,jobs,root}=setup(t);
  const {id,token,admin}=await pair();
  let scopeVersion=1;
  async function change(readOnly){
    const data={id,roots:['default'],scopeVersion:scopeVersion++,readOnly};
    assert.equal((await pc('/admin/scope',{token:admin,data})).status,200);
  }
  async function* stream(){
    yield Buffer.from('{"text":"');
    await change(true);
    await change(false);
    yield Buffer.from('x"}');
  }
  const upload=await phone('/api/upload?rootId=default&name=x.txt',{token,stream:stream()});
  assert.equal(upload.status,403);
  assert.deepEqual(fs.readdirSync(path.join(root,'手机上传')),[]);
  const command=await phone('/api/send',{token,stream:stream(),headers:{'content-type':'application/json'}});
  assert.equal(command.status,403);
  assert.equal(jobs.sent,undefined);
});

test('a device scope change during a fetch prevents stale responses',async t=>{
  const {phone,pc,pair,jobs}=setup(t);
  const {id,token,admin}=await pair();
  jobs.get=async()=>{
    for(const roots of [[],['default']])await pc('/admin/scope',{token:admin,data:{id,roots}});
    return {messages:['obsolete']};
  };
  const result=await phone('/api/thread?id=old',{token});
  assert.equal(result.status,403);
  assert.equal(result.value.messages,undefined);
});

test('diagnostics and migration snapshots are restricted to the local control panel',async t=>{
  const {phone,pc,pair,jobs}=setup(t);
  const {token,admin}=await pair();
  const diag=(await pc('/admin/status',{token:admin})).value.diagnostics;
  assert.equal(diag.connected,true);
  assert.equal((await phone('/api/state',{token})).value.diagnostics,undefined);
  assert.equal((await phone('/admin/backup',{token,data:{}})).status,404);
  jobs.active.set('task',{});
  assert.equal((await pc('/admin/backup',{token:admin,data:{}})).status,409);
});

test('only idle PC sessions can add, share or revoke a workspace', async t => {
  const {pc,unlock,jobs,project,spaces} = setup(t);
  const token = await unlock();
  jobs.active.set('busy',{});
  for (const path of ['root-add','root-share','root-remove','shutdown']) {
    assert.equal((await pc('/admin/'+path,{token,data:{path:project}})).status,409);
  }
  assert.equal(jobs.invalidations,0);
  jobs.active.clear();
  const add = await pc('/admin/root-add',{token,data:{path:project,desktop:false}});
  const {id} = add.value.root;
  assert.equal(spaces.list().length,2);
  assert.equal((await pc('/admin/root-share',{token,data:{id,desktop:true}})).value.root.desktop,true);
  assert.equal((await pc('/admin/root-remove',{token,data:{id}})).status,200);
  assert.equal(jobs.invalidations,3);
  assert.equal(spaces.list().length,1);
});

test('binary uploads, listings, same-origin links and result downloads', async t => {
  const {phone,pair,root} = setup(t);
  const {token} = await pair();
  fs.writeFileSync(path.join(root,'结果.txt'),'abc');
  const data = Buffer.from([1,0,255,9,4]);
  const target = '/api/upload?rootId=default&dir=&name=photo.jpg';
  assert.equal((await phone(target,{token,data:{name:'photo.jpg'}})).status,415);
  assert.equal((await phone(target,{token,data,headers:{'x-panel':undefined}})).status,403);
  const upload = await phone(target,{token,data});
  assert.equal(upload.value.size,data.length);
  const listing = await phone('/api/browse?rootId=default&dir=手机上传&offset=0',{token});
  assert.equal(listing.value.entries[0].path,upload.value.path);
  assert.equal((await phone('/api/browse?rootId=default&dir=..',{token})).status,403);
  const url = '/api/download?rootId=default&path=' + encodeURIComponent(upload.value.path);
  const direct = {'x-panel':undefined,origin:undefined,'sec-fetch-site':'same-origin'};
  for (const extra of [{'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'},
    {origin:'https://other.invalid'},{referer:'https://other.invalid'}]) {
    assert.equal((await phone(url,{token,headers:{...direct,...extra}})).status,403);
  }
  const out = await phone(url,{token,headers:direct});
  assert.deepEqual(out.value,data);
  assert.match(out.headers['content-disposition'],/^attachment; filename\*=UTF-8''/);
  assert.equal(out.headers['x-content-type-options'],'nosniff');
  assert.equal((await phone('/api/file?id=f1',{token,headers:direct})).value.toString(),'abc');
  await phone('/api/logout',{token,data:{}});
  assert.equal((await phone(url,{token,headers:direct})).status,401);
});

test('revoking a device or changing access invalidates in-flight data', async t => {
  const {phone,pc,pair,jobs,project,pairs,root} = setup(t);
  const {token,id,admin} = await pair();
  jobs.get = async () => {
    await pc('/admin/root-add',{token:admin,data:{path:project}});
    return {messages:['must not be exposed']};
  };
  const result = await phone('/api/thread?id=old',{token});
  assert.equal(result.status,403);
  assert.equal(result.value.messages,undefined);
  const stream = async function* () {
    yield Buffer.from('partial');
    pairs.remove(id);
    yield Buffer.from('chunk');
  };
  const upload = await phone('/api/upload?rootId=default&name=x.txt',{token,stream:stream()});
  assert.equal(upload.status,403);
  assert.deepEqual(fs.readdirSync(path.join(root,'手机上传')),[]);
});

test('in-flight downloads are interrupted when the device loses access', async t => {
  const {phone,pair,jobs,pairs} = setup(t);
  const {token,id} = await pair();
  async function* stream(){
    yield Buffer.from('first');
    pairs.remove(id);
    yield Buffer.from('second');
  }
  jobs.file = () => ({name:'data.txt',size:11,open:()=>Readable.from(stream())});
  await assert.rejects(phone('/api/file?id=demo',{token}),/授权已撤销|premature close/i);
});

test('project search traverses approved children and keeps protected or linked files out',async t=>{
  const {phone,pair,spaces,root,project,jobs}=setup(t);
  const {token}=await pair(true);
  const other=spaces.add(project);
  const search=(word,rest={})=>phone('/api/search',{data:{rootId:'default',word,...rest},token});
  fs.mkdirSync(path.join(root,'src','lib'),{recursive:true});
  fs.mkdirSync(path.join(root,'src','.hidden'));
  fs.writeFileSync(path.join(root,'a.txt'),'Test.*');
  fs.writeFileSync(path.join(root,'src','lib','Test.js'),'first\r\nconst text = "TeSt.*";\r\nTest again');
  for(const file of ['.hidden/private.txt','config.json','password.txt','data.pdf','README.sh.exe']){
    fs.writeFileSync(path.join(root,'src',file),'Test.*');
  }
  fs.writeFileSync(path.join(root,'src','skip.txt'),'Test.*\x00text');
  fs.writeFileSync(path.join(project,'unshared.txt'),'Test.*');
  fs.linkSync(path.join(project,'unshared.txt'),path.join(root,'src','linked.txt'));
  jobs.find=id=>({id,rootId:'default',dir:'src'});
  assert.equal((await search('test',{thread:'current',dir:'sibling'})).status,403);
  const r=await search('test.*',{dir:'src',thread:'current'});
  assert.equal(r.status,200);
  assert.deepEqual(r.value.hits.map(h=>[h.path,h.line,h.excerpt]),[['src/lib/Test.js',2,'const text = "TeSt.*";']]);
  const names=await search('test',{kind:'name'});
  assert.deepEqual(names.value.hits.map(h=>h.line),[0]);
  assert.equal((await search('test',{rootId:other.id})).status,403);
  assert.equal((await search('test',{dir:'../资料'})).status,403);
  assert.equal((await search(' ')).status,400);
  assert.equal((await search('foo',{kind:'regex'})).status,400);
  assert.equal((await phone('/api/search',{data:{word:'test'}})).status,401);
});
test('project search limits matches, concurrent scans and in-flight revocation',async t=>{
  const {phone,pair,root,spaces}=setup(t), {token}=await pair(false);
  const {searchProject}=await import('../project-search.mjs');
  fs.writeFileSync(path.join(root,'sample.txt'),'answer\n'.repeat(100));
  fs.writeFileSync(path.join(root,'large.txt'),'answer'+' '.repeat(524288));
  const search=()=>phone('/api/search',{data:{rootId:'default',word:'answer'},token});
  const r=await search();
  assert.equal(r.status,200);
  assert.equal(r.value.hits.length,48);
  assert.ok(r.value.limited&&r.value.hits.every(h=>h.name==='sample.txt'));
  let allowed=true;
  const run=()=>searchProject(spaces,'same-device','default',{word:'answer'},()=>allowed);
  const pending=run();
  await assert.rejects(run(),{httpStatus:429});
  allowed=false;
  await assert.rejects(pending,{httpStatus:403});
  allowed=true;
  assert.equal((await run()).hits.length,48);
});

test('numbered pages and selections use one immutable text version and require a current grant',async t=>{
  const {phone,pair,root,spaces,project}=setup(t);
  const {token}=await pair(true);
  const dir='src',rel='src/code.ts';
  const source=options=>phone('/api/source',{token,data:{rootId:'default',path:rel,dir,...options}});
  fs.mkdirSync(path.join(root,dir));
  const filename=path.join(root,rel);
  const content=Array.from({length:124},(_,i)=>'note '+(i+1)).join('\r\n')+'\r\n';
  fs.writeFileSync(filename,content);
  const match=await phone('/api/search',{token,data:{rootId:'default',dir,word:'note 61',kind:'text'}});
  assert.equal(match.status,200);
  const {sha256}=match.value.hits[0];
  assert.match(sha256,/^[a-f0-9]{64}$/);
  const page=await source({sha256,line:61});
  assert.equal(page.status,200);
  assert.equal(page.value.first,61);
  assert.equal(page.value.lines.length,60);
  assert.equal(page.value.total,124);
  assert.deepEqual((await source({sha256,line:60,to:61})).value.lines,['note 60','note 61']);
  assert.equal((await source({line:124})).value.lines.length,4);
  assert.equal((await source({line:125})).status,400);
  assert.equal((await source({line:1,to:61,sha256})).status,400);
  assert.equal((await source({line:2,to:3})).status,400);
  assert.equal((await source({dir:'other'})).status,403);
  assert.equal((await source({path:'src/../code.ts'})).status,403);
  assert.equal((await source({rootId:spaces.add(project).id})).status,403);
  fs.writeFileSync(filename,content.replaceAll('note','item'));
  assert.equal((await source({line:1,to:2,sha256})).status,409);
  fs.writeFileSync(filename,'x'.repeat(1201));
  const long=await source({});
  assert.ok(long.value.lines[0].endsWith('〔长行已折叠〕'));
  assert.equal((await source({line:1,to:1,sha256:long.value.sha256})).status,400);
  fs.writeFileSync(filename,'\x00text');
  assert.equal((await source({})).status,409);
  fs.writeFileSync(filename,'x'.repeat(524289));
  assert.equal((await source({})).status,400);
});

test('parallel sends validate both device roots and the current scope at dispatch',async t=>{
  const {phone,pair,pairs,jobs,spaces,project}=setup(t);
  const peer=spaces.add(project);
  const {token,id}=await pair(false);
  const data={rootId:'default',parallelRoot:peer.id,parallelScope:'expired',text:'test'};
  assert.equal((await phone('/api/send',{token,data})).status,403);
  data.parallelScope=(await phone('/api/state',{token})).value.draftScope;
  assert.equal((await phone('/api/send',{token,data})).status,200);
  jobs.sent=null;
  pairs.records.get(id).roots=['default'];
  data.parallelScope=(await phone('/api/state',{token})).value.draftScope;
  assert.equal((await phone('/api/send',{token,data})).status,403);
  assert.equal(jobs.sent,null);
});

test('pair requests guard the current URL, pending phones and codes from other dashboards',async t=>{
  const {pc,phone,unlock,pairs}=setup(t);
  const token=await unlock();
  const issue=expectedOrigin=>pc('/admin/code',{token,data:{expectedOrigin}});
  const origin='https://panel.invalid';
  assert.equal((await issue('https://other.invalid')).status,409);
  assert(!pairs.challenge);
  assert.equal((await issue(origin)).status,200);
  const current=pairs.challenge;
  assert.equal((await issue(origin)).status,409);
  assert.equal(current,pairs.challenge);
  assert.equal((await phone('/api/pair',{data:{code:current.code}})).status,200);
  assert.equal((await issue(origin)).status,409);
  assert(!pairs.challenge);
});

test('ordinary send offers a desktop route only on a confirmed, permitted text-only writer rejection',async t=>{
  const {phone,pair,jobs,spaces}=setup(t);
  spaces.share('default',true);
  const {token}=await pair(false,true);
  const restricted=await pair(false,false);
  const data={...relayInput,attachments:[]};
  const refusal={httpStatus:423,writerBusy:true,busyRevision:'head-after-rejection'};
  jobs.send=async()=>{throw Object.assign(Error('占用'),refusal)};
  const r=await phone('/api/send',{token,data});
  assert.equal(r.status,423);
  assert.equal(r.value.resumeBlocked,'writerBusy');
  assert.equal(r.value.requestId,data.requestId);
  assert.equal(r.value.busyRevision,refusal.busyRevision);
  const noOffer=async opts=>{
    const {status,value}=await phone('/api/send',opts);
    assert.equal(status,423);
    assert(!value.resumeBlocked&&!value.busyRevision&&!value.requestId);
  };
  await noOffer({token:restricted.token,data});
  await noOffer({token,data:{...data,attachments:['a.pdf']}});
  await noOffer({token,data:{...data,requestId:undefined}});
  delete refusal.writerBusy;
  await noOffer({token,data});
});

test('desktop queue support checks require a writable relay grant and a shared project',async t=>{
  const {phone,pair,jobs,spaces}=setup(t);
  let checks=0;
  jobs.find=id=>({id,rootId:'default',source:'desktop'});
  jobs.relay={capability(owner,allow,thread){
    assert(allow(jobs.find('a1')));checks++;
    return thread?'supported':'checking';
  }};
  const {token}=await pair(false,true);
  assert.equal((await phone('/api/state',{token})).value.queueSupport,undefined);
  spaces.share('default',true);
  for(const user of [await pair(false,false),await pair(true,false)]){
    assert.equal((await phone('/api/state',user)).value.queueSupport,undefined);
    assert.equal((await phone('/api/thread?id=a1',user)).value.queueSupport,undefined);
  }
  assert.equal(checks,0);
  assert.equal((await phone('/api/state',{token})).value.queueSupport,'checking');
  assert.equal((await phone('/api/thread?id=a1',{token})).value.queueSupport,'supported');
  assert.equal(checks,2);
});
