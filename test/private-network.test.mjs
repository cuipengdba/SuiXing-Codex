import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {spawnSync} from 'node:child_process';
import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Tunnel,privateOrigin} from '../network.mjs';
import {listener} from '../http-v2.mjs';
import {Pairing} from '../pairing.mjs';

test('private ingress requires a canonical HTTPS origin, not a path or credentials',()=>{
  for(const raw of ['','https://user:pw'+'@desk.test','https://@desk.test','https://desk.test@',
    'http://desk.test','https://desk.test:0','https://desk.test:65536','https://desk.test:443:',
    'https://desk.test:80/..','https://desk.test/a/..','https://desk.test/%2e','https://desk.test/./',
    ' https://desk.test','https://desk.test\n','https://desk.test#','https://desk.test/?',
    'https://desk.test//','https://desk.test\\','https://127.1','https://127.0.0.1','https://[::1]',
    'https://localhost','https://a.localhost','https://169.254.169.254','https://0xa000001',
    'https://10.0.0.01','https://a..test','https://-aaa.test','https://desk.test./',null,[]])
    assert.throws(()=>privateOrigin(raw),{httpStatus:400});
  assert.equal(privateOrigin('HTTPS://Desk.TEST:443/'),'https://desk.test');
  for(const h of ['10.1.2.3','192.168.2.3','172.31.2.3','100.80.1.1','[fd00::1]','desk.office.test:9443'])
    assert.equal(privateOrigin('https://'+h),'https://'+h);
});

function transport(t,read){
  t.mock.method(https,'get',(url,options,receive)=>{
    assert.equal(options.rejectUnauthorized,true);
    assert.equal(options.agent,false);
    assert.ok(!options.headers.cookie&&!options.headers.authorization);
    const req=new EventEmitter();
    const u=new URL(url);
    const message={method:'GET',url:u.pathname,headers:{host:u.host,'x-forwarded-proto':'https','x-panel':'1'}};
    const respond=(value,statusCode=200)=>{
      const stream=Readable.from([JSON.stringify(value)]);
      stream.headers={'content-type':'application/json; charset=utf-8'};stream.statusCode=statusCode;
      receive(stream);
    };
    queueMicrotask(()=>read(message,respond,options.signal));
    return req;
  });
}

test('temporary DNS delay keeps the same address and devices until a fresh HTTPS proof succeeds',async t=>{
  let drops=0,mode='waiting',cached;
  const tunnel=new Tunnel('',0,()=>drops++);
  const origin='https://demo.example.org';
  Object.assign(tunnel,{url:origin,networkMode:'cloudflare',state:'online',quick:{host:new URL(origin).host}});
  t.after(()=>tunnel.stop());
  transport(t,(req,reply)=>{
    const proof=tunnel.probeReply(req);
    assert.ok(proof?.proof);
    assert.equal(tunnel.probeReply({...req,headers:{...req.headers,host:'other.test'}}),null);
    if(mode==='waiting')reply({},530);
    else if(mode==='stale')reply(cached);
    else reply(proof);
    cached=proof;
  });
  for(mode of ['waiting','stale','ready','waiting','ready']){
    assert.equal(await tunnel.checkQuick(),mode==='ready');
    assert.equal(!!tunnel.verifiedAt,mode==='ready');
    assert.equal(tunnel.publicUrl,origin);
    assert.equal(drops,0);
    assert.equal(tunnel.quick.probe,null);
    assert.ok(tunnel.quick.timer);
  }
  tunnel.stop();
  assert.equal(drops,1);
  assert.equal(tunnel.verifiedAt,null);
  assert.equal(tunnel.quick,null);
});

test('stopping a temporary route cancels the probe and cannot verify a replacement URL',async t=>{
  const tunnel=new Tunnel('',0,()=>{});
  Object.assign(tunnel,{url:'https://old.test',networkMode:'cloudflare',state:'online',quick:{host:'old.test'}});
  t.after(()=>tunnel.stop());
  transport(t,(req,reply,signal)=>{
    const proof=tunnel.probeReply(req);
    tunnel.stop();
    assert.ok(signal.aborted);
    Object.assign(tunnel,{url:'https://new.test',state:'online',quick:{host:'new.test'}});
    reply(proof);
  });
  assert.equal(await tunnel.checkQuick(),false);
  assert.equal(tunnel.verifiedAt,null);
  assert.equal(tunnel.quick.timer,undefined);
});

test('only a fresh phone proof unlocks pairing; failure revokes devices and a manual retry starts fresh',async t=>{
  let revocations=0,previous,mode='ok';
  const tunnel=new Tunnel('',0,()=>revocations++);
  t.after(()=>tunnel.stop());
  transport(t,(req,reply)=>{
    const proof=tunnel.probeReply(req);
    assert.deepEqual(Object.keys(proof),['proof']);
    assert.match(proof.proof,/^[a-f0-9]{64}$/);
    assert.ok(!req.url.includes(proof.proof));
    assert.equal(tunnel.probeReply({...req,method:'POST'}),null);
    assert.equal(tunnel.probeReply({...req,url:req.url+'?x'}),null);
    for(const [key,value] of [['host','other.test'],['x-panel','0'],['x-forwarded-proto','http']])
      assert.equal(tunnel.probeReply({...req,headers:{...req.headers,[key]:value}}),null);
    if(mode==='cached')reply(previous);
    else if(mode==='redirect')reply(proof,302);
    else if(mode==='oversize')reply({...proof,extra:'x'.repeat(256)});
    else reply(proof);
    previous=proof;
  });
  assert.equal(tunnel.network,'local');
  const first=tunnel.startPrivate('https://office.test');
  assert.equal(tunnel.network,'connecting');
  assert.equal(tunnel.publicUrl,null);
  assert.throws(()=>tunnel.start(),{httpStatus:409});
  assert.throws(()=>tunnel.startPrivate('https://other.test'),{httpStatus:409});
  assert.equal(await first,true);
  assert.equal(tunnel.network,'online');
  assert.equal(tunnel.networkMode,'private');
  assert.equal(tunnel.publicUrl,'https://office.test');
  assert.match(tunnel.installQr,/^data:image\/png/);
  assert.ok(tunnel.verifiedAt);
  mode='cached';
  assert.equal(await tunnel.checkPrivate(),false);
  assert.equal(revocations,1);
  assert.equal(tunnel.network,'offline');
  assert.equal(tunnel.publicUrl,null);
  assert.equal(tunnel.installQr,null);
  for(mode of ['redirect','oversize'])assert.equal(await tunnel.startPrivate('https://office.test'),false);
  mode='ok';
  assert.equal(await tunnel.startPrivate('https://office.test'),true);
  tunnel.verifiedAt-=60000;
  assert.equal(tunnel.publicUrl,null);
  assert.equal(tunnel.network,'offline');
  tunnel.stop();
  assert.equal(tunnel.network,'local');
  assert.equal(tunnel.privateOrigin,null);
});

test('stop aborts in-flight validation and discards a late response',async t=>{
  const tunnel=new Tunnel('',0,()=>{});
  transport(t,(req,reply,signal)=>{
    const proof=tunnel.probeReply(req);
    tunnel.stop();
    assert.equal(signal.aborted,true);
    assert.equal(tunnel.probeReply(req),null);
    reply(proof);
  });
  assert.equal(await tunnel.startPrivate('https://office.test'),false);
  assert.equal(tunnel.network,'local');
  assert.equal(tunnel.publicUrl,null);
  assert.equal(tunnel.installQr,null);
});

test('real TLS reverse proxy validates only the phone listener and never trusts another certificate',async t=>{
  if(spawnSync('openssl',['version']).error?.code==='ENOENT')return t.skip('OpenSSL unavailable');
  const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'sx-probe-'));
  t.after(()=>{
    for(const name of ['tls.key','tls.crt','openssl.cnf'])fs.rmSync(path.join(scratch,name),{force:true});
    fs.rmdirSync(scratch);
  });
  fs.writeFileSync(path.join(scratch,'openssl.cnf'),'[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=office.test\n');
  const generated=spawnSync('openssl',['req','-config','openssl.cnf','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN=office.test','-addext','subjectAltName=DNS:office.test','-keyout','tls.key','-out','tls.crt'],{cwd:scratch});
  assert.equal(generated.status,0,'OpenSSL 1.1.1 or newer is required for the loopback TLS test');
  const cert=fs.readFileSync(path.join(scratch,'tls.crt'));
  const key=fs.readFileSync(path.join(scratch,'tls.key'));
  const pairs=new Pairing();
  const tunnel=new Tunnel('',0,()=>pairs.reset());
  const phone=listener({tunnel,pairs,bridge:{ready:false},spaces:{list:()=>[]},jobs:{}},false);
  await new Promise(resolve=>phone.listen(0,'127.0.0.1',resolve));
  t.after(()=>phone.close());
  tunnel.port=phone.address().port;
  const proxy=https.createServer({cert,key},(request,response)=>{
    const forwarded=http.get({hostname:'127.0.0.1',port:tunnel.port,path:request.url,agent:false,
      headers:{...request.headers,'x-forwarded-proto':'https'}},res=>{
      response.writeHead(res.statusCode,res.headers);res.pipe(response);
    });
    forwarded.on('error',()=>response.destroy());
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  t.after(()=>{tunnel.stop();proxy.close()});
  const origin='https://office.test:'+proxy.address().port;
  const request=https.get;
  let trusted=false;
  t.mock.method(https,'get',(url,options,callback)=>{
    assert.equal(new URL(url).origin,origin);
    return request(url,{...options,ca:trusted?cert:[],family:4,
      lookup:(host,opts,done)=>done(null,'127.0.0.1',4)},callback);
  });
  assert.equal(await tunnel.startPrivate(origin),false);
  assert.equal(tunnel.publicUrl,null);
  trusted=true;
  assert.equal(await tunnel.startPrivate(origin),true);
  const get=route=>new Promise((resolve,reject)=>{
    https.get(origin+route,{agent:false,headers:{'X-Panel':'1'}},res=>{
      res.resume();resolve(res.statusCode);
    }).on('error',reject);
  });
  assert.equal(await get('/api/session'),200);
  assert.equal(await get('/api/state'),401);
  assert.equal(await get('/admin/status'),404);
  await tunnel.checkPrivate();
  assert.equal(tunnel.network,'online');
  tunnel.stop();
  assert.equal(await get('/api/session'),403);
});
