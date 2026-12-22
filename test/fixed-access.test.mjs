import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {Readable} from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {randomBytes} from 'node:crypto';
import {FixedAccess,protectToken} from '../fixed-access.mjs';
import {Pairing} from '../pairing.mjs';
import {Workspaces} from '../workspaces.mjs';
import {Tunnel} from '../network.mjs';
import {listener} from '../http-v2.mjs';
import {setTimeout as sleep} from 'node:timers/promises';

const origin='https://trusted.example.test';
const cfg={origin,provider:'proxy',days:30,token:''};
const accountKey='a'.repeat(64);
async function fixture(t){
  const store=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'sx-fixed-'));
  const project=path.join(store,'root');fs.mkdirSync(project);
  const folder=path.join(store,'config');
  const spaces=new Workspaces(project,folder);
  const bridge={ready:true,accountKey};
  const state={fail:false};
  let active;
  t.mock.method(https,'get',(url,options,receive)=>{
    const u=new URL(url);
    assert.equal(u.origin,origin);
    assert.equal(options.rejectUnauthorized,true);
    assert(!options.headers.cookie);
    const req=new EventEmitter();
    const peer=active;
    queueMicrotask(()=>{
      const proof=peer.tunnel.probeReply({method:'GET',url:u.pathname,headers:{host:u.host,'x-forwarded-proto':'https','x-panel':'1'}});
      const stream=Readable.from([JSON.stringify(state.fail?{}:proof)]);
      stream.headers={'content-type':'application/json'};stream.statusCode=200;receive(stream);
    });
    return req;
  });
  const boot=async(options={})=>{
    if(active)await active.close();
    const pairs=new Pairing();
    const tunnel=new Tunnel(folder,0,()=>pairs.suspend());
    const fixed=new FixedAccess(folder,tunnel,pairs,bridge,spaces,options);
    const jobs={root:project,active:new Map(),state(){return {threads:[],roots:spaces.list(),activeIds:[]}},admin(){return {}},invalidate(){}};
    const services={pairs,tunnel,fixed,bridge,spaces,jobs,secret:randomBytes(32).toString('hex'),adminHost:'127.0.0.1:45100',ticket:path.join(folder,'ticket'),
      startup:{enabled:false,available:true,async set(enabled){this.enabled=enabled}}};
    const admin=listener(services,true),phone=listener(services,false);
    admin.listen(0,'127.0.0.1');await once(admin,'listening');
    phone.listen(fixed.port,'127.0.0.1');await once(phone,'listening');
    tunnel.port=phone.address().port;
    const client=pc=>(route,token='',body,active=true)=>new Promise((resolve,reject)=>{
      const data=body===undefined?null:JSON.stringify(body);
      const req=http.request({host:'127.0.0.1',port:(pc?admin:phone).address().port,method:data?'POST':'GET',
        path:route,agent:false,headers:{host:pc?services.adminHost:new URL(origin).host,
          origin:pc?'http://'+services.adminHost:origin,'x-panel':'1',...(active?{'x-sx-active':'1'}:{}),cookie:token,...(pc?{}:{'x-forwarded-proto':'https'}),
          ...(data?{'content-type':'application/json','content-length':Buffer.byteLength(data)}:{})}},res=>{
        let raw='';res.on('data',b=>raw+=b);res.on('end',()=>{
          const header=res.headers['set-cookie']?.[0];
          resolve({status:res.statusCode,body:JSON.parse(raw),header,token:header?.split(';')[0]});
        });
      });
      req.on('error',reject);req.end(data);
    });
    const pc=client(true),mobile=client(false);
    const close=async()=>{
      fixed.disconnect();
      await Promise.all([admin,phone].map(s=>new Promise(resolve=>s.close(resolve))));
    };
    active={pc,mobile,tunnel,pairs,fixed,close};
    const key=randomBytes(32).toString('hex');fs.writeFileSync(services.ticket,key);
    const root=(await pc('/unlock','',{key})).token;
    assert(root);
    const host=(url,body)=>pc('/admin/'+url,root,body);
    const pair=async()=>{
      assert.equal((await host('code',{})).status,200);
      const {token,header}=await mobile('/api/pair','',{code:pairs.info().link.code});
      assert(header.includes('Secure; HttpOnly; Max-Age=2592000'));
      const [{id}]=pairs.info().pending;
      assert.equal((await host('decision',{id,allow:true,roots:['default'],readOnly:false,desktopRelay:true})).status,200);
      return {token,id};
    };
    fixed.tick();
    return {...active,host,pair,root,port:tunnel.port};
  };
  t.after(async()=>{await active?.close();fs.rmSync(store,{recursive:true,force:true})});
  return {boot,spaces,bridge,state};
}
async function until(fn){
  for(let i=0;i<150;i++){if(fn())return;await sleep(15)}
  assert.fail('expected fixed route transition');
}
test('one approval persists over a service restart, pause and route recovery, but never resurrects a revoked phone',async t=>{
  const {boot,bridge,state}=await fixture(t);
  const a=await boot();
  assert(!a.fixed.configured);
  assert.equal((await a.host('fixed',{...cfg,origin:'https://quick.'+'trycloudflare.com'})).status,400);
  assert.equal((await a.host('startup',{enabled:true})).status,200);
  assert((await a.host('status')).body.startup.enabled);
  assert.equal((await a.host('fixed',cfg)).status,200);
  await until(()=>a.fixed.verified);
  const {token,id}=await a.pair();
  const first=await a.mobile('/api/session',token);
  assert(first.body.authenticated);assert.equal(first.token,token);
  const original=(await a.mobile('/api/state',token)).body;
  assert(original.desktopRelay&&original.draftScope);
  assert.equal((await a.mobile('/admin/status',token)).status,404);
  const b=await boot();
  assert.equal(a.port,b.port);
  await until(()=>b.fixed.verified);
  assert.equal((await b.pc('/admin/status',a.root)).status,401);
  assert((await b.mobile('/api/session',token)).body.authenticated);
  assert.equal((await b.mobile('/api/state',token)).body.draftScope,original.draftScope);
  assert.equal((await b.host('scope',{id,scopeVersion:1,readOnly:true,desktopRelay:false,roots:['default']})).status,200);
  assert.equal((await b.host('fixed-pause',{})).status,200);
  assert.notEqual((await b.mobile('/api/state',token)).status,200);
  const c=await boot();
  assert(!c.fixed.enabled);
  assert.equal((await c.host('fixed-resume',{})).status,200);
  await until(()=>c.fixed.verified);
  assert((await c.mobile('/api/state',token)).body.readOnly);
  assert.notEqual((await c.mobile('/api/state',token)).body.draftScope,original.draftScope);
  assert(!(await c.mobile('/api/state',token)).body.desktopRelay);
  state.fail=true;
  assert.equal(await c.tunnel.checkPrivate(),false);
  assert(!c.pairs.records.size);
  state.fail=false;c.fixed.retryAt=0;c.fixed.tick();
  await until(()=>c.fixed.verified);
  bridge.ready=false;
  assert.equal((await c.mobile('/api/session',token)).status,503);
  bridge.ready=true;
  assert.equal((await c.mobile('/api/state',token)).status,200);
  assert.equal((await c.host('revoke',{id})).status,200);
  bridge.ready=false;
  const d=await boot();
  assert(!d.fixed.verified&&d.fixed.enabled);
  bridge.ready=true;d.fixed.tick();
  await until(()=>d.fixed.verified);
  assert(!(await d.mobile('/api/session',token)).body.authenticated);
  assert.equal((await d.host('fixed-remove',{})).status,200);
  assert(!(await boot()).fixed.configured);
});
test('saved routes remain closed on a changed account, and changed project grants do not transfer',async t=>{
  const {boot,bridge}=await fixture(t);
  const a=await boot();
  await a.host('fixed',cfg);await until(()=>a.fixed.verified);
  const {token}=await a.pair();
  await a.host('root-share',{id:'default',desktop:true});
  assert.equal((await a.mobile('/api/state',token)).status,401);
  await a.pair();
  bridge.accountKey='b'.repeat(64);
  const b=await boot();
  assert.equal(b.fixed.enabled,false);assert(!b.tunnel.publicUrl);
  assert.equal((await b.host('fixed-resume',{})).status,409);
  assert(!b.pairs.records.size);
  assert(!fs.existsSync(b.fixed.devices));
});
test('the named connector receives its secret privately and never returns it in status or config',async t=>{
  const {boot}=await fixture(t);
  const token=randomBytes(50).toString('base64url');
  let launched=0,killed=0;
  const options={protect:(v,decode)=>decode?token:'protected',launch(v){assert.equal(v,token);launched++;return {kill(){killed++}}}};
  const a=await boot(options);
  assert.equal((await a.host('fixed',{...cfg,provider:'cloudflare',token})).status,200);
  await until(()=>a.fixed.verified);
  assert(!fs.readFileSync(a.fixed.file,'utf8').includes(token));
  assert(!JSON.stringify((await a.host('status')).body).includes(token));
  const b=await boot(options);await until(()=>b.fixed.verified);
  assert.equal(launched,2);assert.equal(killed,1);
  await b.host('fixed-remove',{});assert.equal(killed,2);
});
test('Windows user protection round trips a synthetic named tunnel token',{skip:process.platform!=='win32'},()=>{
  const secret=randomBytes(48).toString('base64url'),sealed=protectToken(secret);
  assert(!sealed.includes(secret));assert.equal(protectToken(sealed,true),secret);
});

test('a suspended or offline device can be revoked without activating a route or losing other devices',async t=>{
  const {boot,state,spaces}=await fixture(t);
  const a=await boot();
  await a.host('fixed',cfg);await until(()=>a.fixed.verified);
  const first=await a.pair(),second=await a.pair(),third=await a.pair();
  await a.host('root-add',{path:spaces.list()[0].path,desktop:false});
  await a.host('root-share',{id:'default',desktop:false});
  assert.equal(a.pairs.records.size,3);
  state.fail=true;assert(!await a.tunnel.checkPrivate());
  assert.equal((await a.host('revoke',{id:first.id})).status,200);
  assert.equal((await a.host('revoke',{id:first.id})).status,409);
  await a.host('fixed-pause',{});
  const b=await boot();
  assert.equal((await b.host('status')).body.devices.length,2);
  assert.equal((await b.host('revoke',{id:second.id})).status,200);
  assert.equal((await b.host('status')).body.devices.length,1);
  assert.equal(b.pairs.records.size,0);
  state.fail=false;
  await b.host('fixed-resume',{});await until(()=>b.fixed.verified);
  for(const phone of [first,second])assert(!(await b.mobile('/api/session',phone.token)).body.authenticated);
  assert((await b.mobile('/api/session',third.token)).body.authenticated);
});
test('background polling cannot extend a phone session, recent interaction renews the correct cookie',async t=>{
  const {boot}=await fixture(t);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const a=await boot();
  await a.host('fixed',cfg);await until(()=>a.fixed.verified);
  const idle=await a.pair(),active=await a.pair();
  const advance=async days=>{
    now+=days*86400000;a.tunnel.verifiedAt=now;
    assert(await a.tunnel.checkPrivate());
  };
  await advance(29);
  const background=await a.mobile('/api/state',idle.token,undefined,false);
  assert.equal(background.status,200);assert(!background.header);
  const foreground=await a.mobile('/api/state',active.token);
  assert(foreground.header.includes('Max-Age=2592000'));
  await advance(2);
  assert(!(await a.mobile('/api/session',idle.token)).body.authenticated);
  assert((await a.mobile('/api/session',active.token)).body.authenticated);
});
