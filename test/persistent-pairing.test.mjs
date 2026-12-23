import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {Pairing,maxAge} from '../pairing.mjs';
import {assignRoots,DevicePolicy} from '../device-policy.mjs';

const day=86400000;
const failed=e=>e.httpStatus===503;
function setup(t,days=7){
  const temp=fs.realpathSync.native(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(temp,'sx-remember-'));
  t.after(()=>{
    assert.equal(path.dirname(dir),temp);
    assert.match(path.basename(dir),/^sx-remember-[a-z0-9]{6}$/i);
    for(const name of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,name));
    fs.rmdirSync(dir);
  });
  const roots=[{id:'default',path:path.join(dir,'workspace'),desktop:true},
    {id:randomUUID(),path:path.join(dir,'workspace','nested'),desktop:false}];
  const binding={file:path.join(dir,'devices.json'),origin:'https://office.invalid',accountKey:randomUUID(),roots,days};
  const spaces={list:()=>roots};
  const revoked=[];
  const phone=new Pairing(id=>revoked.push(id));
  assert.equal(phone.resume(binding),0);
  const restart=()=>{
    const pairs=new Pairing();
    pairs.resume(binding);
    return pairs;
  };
  const add=async(mode='write')=>{
    await phone.issue(binding.origin);
    const {code,secret}=phone.challenge;
    const {value}=phone.pair(code,'iPhone');
    const d=phone.lookup(value);
    if(mode!=='pending'){
      assignRoots(d,[roots[1].id],spaces,mode==='read',undefined,mode==='relay');
      phone.decide(d.id,true);
    }
    return {value,id:d.id,code,secret,d};
  };
  return {phone,revoked,spaces,roots,binding,file:binding.file,restart,add};
}

test('only approved digests and explicit scope survive a process restart',async t=>{
  const {phone,add,binding,roots,file,restart}=setup(t);
  const a=await add('relay'),b=await add('read'),pending=await add('pending');
  await phone.issue(binding.origin);
  phone.persist();
  const data=fs.readFileSync(file,'utf8');
  for(const raw of [a.value,b.value,pending.value,pending.id,a.code,b.secret,phone.challenge.code,
    phone.challenge.secret,binding.accountKey,binding.origin,roots[0].path])assert(!data.includes(raw));
  assert.equal(phone.resume({...binding,roots:roots.slice().reverse()}),2);
  assert.equal(phone.lookup(a.value),a.d);
  assert.equal(phone.lookup(pending.value),pending.d);
  const fresh=restart();
  assert.equal(fresh.challenge,null);
  assert.equal(fresh.lookup(pending.value),null);
  assert.equal(fresh.lookup(a.value).desktopRelay,true);
  assert.equal(fresh.lookup(a.value).scopeVersion,1);
  assert.deepEqual(fresh.lookup(a.value).roots,[roots[1].id]);
  assert.equal(fresh.lookup(b.value).readOnly,true);
  assert.equal(fresh.lookup(b.value).desktopRelay,false);
  assert.equal(fresh.info().persistent,true);
  assert.equal(fresh.info().pairingDays,7);
  assert(fresh.info().devices.every(d=>d.persistent&&d.expires>Date.now()));
  assert(!JSON.stringify(fresh.info()).includes('digest'));
  assert.equal(fresh.lookup(a.d.digest.toString('hex')),null);
});

test('a persisted desktop approval is separate from relay and revocable without keeping old requests live',async t=>{
  const {phone,spaces,roots,restart,add}=setup(t);
  const a=await add('relay'),thread={rootId:'default',source:'desktop'};
  assert.equal(restart().lookup(a.value).desktopApproval,false);
  assignRoots(a.d,roots.map(r=>r.id),spaces,false,1,true,true);
  phone.persist();
  const before=new DevicePolicy(spaces,{},a.d);
  assert(before.canDesktopApprove(thread));
  const restored=restart();
  const d=restored.lookup(a.value);
  assert.equal(d.desktopApproval,true);assert(restored.info().devices[0].desktopApproval);
  const grant=new DevicePolicy(spaces,{},d);
  assert(grant.canDesktopApprove(thread));
  phone.suspend();assert(!before.canDesktopApprove(thread));
  restored.remove(a.id);
  assert(!grant.canDesktopApprove(thread));assert.equal(restart().lookup(a.value),null);
});

test('temporary approval never migrates into the fixed origin, sleep preserves only confirmed grants',async t=>{
  const {binding,phone,revoked,add,file,restart}=setup(t);
  const a=await add('read');
  const b=await add('pending');
  phone.suspend();
  assert.deepEqual(revoked,[a.id,b.id]);assert.equal(phone.lookup(a.value),null);
  assert.equal(phone.resume(binding),1);
  assert.notEqual(phone.lookup(a.value),a.d);assert.equal(phone.lookup(b.value),null);
  phone.suspend();phone.reset();
  assert(!fs.existsSync(file));assert.equal(phone.persistent,false);
  await phone.issue('https://temporary.invalid');
  const {value}=phone.pair(phone.challenge.code,'Android');
  phone.decide(phone.lookup(value).id,true);
  assert.equal(phone.resume(binding),0);
  assert.equal(phone.lookup(value),null);
  assert.equal(restart().lookup(a.value),null);
});

test('scope edits, explicit revocation and a reset before restoration survive restarting',async t=>{
  const {phone,spaces,restart,add,file}=setup(t);
  const a=await add('relay'),b=await add();
  assignRoots(a.d,[],spaces,true,1);
  phone.persist();phone.remove(b.id);
  const fresh=restart();
  const limited=fresh.lookup(a.value);
  assert.deepEqual(limited.roots,[]);
  assert(limited.readOnly&&!limited.desktopRelay);
  assert.equal(limited.scopeVersion,2);
  assert.equal(fresh.lookup(b.value),null);
  new Pairing().reset(file);
  assert.equal(restart().lookup(a.value),null);
});

test('origin, account, root changes and retention changes cannot silently rebind a grant',async t=>{
  const {binding,phone,roots,add}=setup(t);
  const [primary,nested]=roots;
  for(const change of [{origin:'https://office.invalid:8443'},{origin:'https://other.invalid'},
    {accountKey:randomUUID()},{days:30},{roots:[primary]},
    {roots:[{...primary,path:path.join(primary.path,'changed')},nested]},
    {roots:[primary,{...nested,desktop:true}]}]){
    phone.resume(binding);
    const a=await add();
    assert.equal(phone.resume({...binding,...change}),0);
    assert.equal(phone.lookup(a.value),null);
    assert.equal(phone.resume(binding),0);
  }
  await assert.rejects(phone.issue('https://other.invalid'),e=>e.httpStatus===409);
  for(const change of [{origin:'http://office.invalid'},{accountKey:''},{days:0},{file:'relative.json'}])
    assert.throws(()=>phone.resume({...binding,...change}),failed);
});

test('seven days is a fixed deadline, independent of restarts and successful lookups',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {phone,restart,add}=setup(t);
  const a=await add();
  assert.equal(phone.cookieAge,maxAge);
  now+=7*day-1;
  assert.equal(restart().lookup(a.value).expires,now+1);
  now++;
  assert.equal(restart().lookup(a.value),null);
  assert.equal(restart().records.size,0);
});

test('30-day inactivity refreshes on authorized use, throttles disk writes and still expires',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {phone,file,restart,add}=setup(t,30);
  const a=await add(),b=await add('pending');
  assert.equal(phone.cookieAge,30*86400);
  const before=fs.readFileSync(file,'utf8');
  now+=60000;
  assert(phone.lookup(a.value));assert(phone.lookup(b.value).pending);
  assert.equal(fs.readFileSync(file,'utf8'),before);
  now+=29*day;
  assert.equal(phone.lookup(b.value),null);
  assert.equal(phone.lookup('x'.repeat(43)),null);
  assert.equal(fs.readFileSync(file,'utf8'),before);
  assert.equal(phone.lookup(a.value).expires,now+30*day);
  assert.notEqual(fs.readFileSync(file,'utf8'),before);
  now+=2*day;
  assert(restart().lookup(a.value));
  now+=30*day;
  assert.equal(restart().lookup(a.value),null);
});

test('invalid scopes, interrupted writes, corrupt stores and persistence failures fail closed',async t=>{
  const {phone,binding,restart,add,file}=setup(t);
  const a=await add();delete a.d.roots;
  assert.throws(()=>phone.persist(),failed);
  assert.equal(phone.lookup(a.value),null);assert.equal(restart().lookup(a.value),null);
  phone.resume(binding);
  const b=await add();
  fs.writeFileSync(file+'.pending','{}');
  assert.equal(restart().lookup(b.value),null);
  phone.suspend();phone.resume(binding);
  const c=await add();
  fs.writeFileSync(file,'{"version":');
  assert.equal(restart().lookup(c.value),null);
  phone.suspend();phone.resume(binding);
  const d=await add();
  const rename=fs.renameSync;
  t.mock.method(fs,'renameSync',(src,dst)=>{if(dst===file)throw Error('disk full');rename(src,dst)});
  assert.throws(()=>phone.remove(d.id),failed);
  assert.equal(phone.lookup(d.value),null);
  assert.equal(restart().lookup(d.value),null);
});
