import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Startup} from '../startup.mjs';

test('source mode and non-boolean requests never invoke the Windows launcher',async()=>{
  const api=new Startup(false);
  assert.equal(await api.refresh(),false);
  assert.equal(api.available,false);
  assert.equal(api.enabled,false);
  for(const arg of ['--startup-on','1',1,null,{},['--background']])
    await assert.rejects(api.set(arg),e=>e.httpStatus===400);
  for(const arg of [true,false])await assert.rejects(api.set(arg),e=>e.httpStatus===409);
});

// The only launcher in the disposable tree is a text placeholder. Mock the
// process boundary so this test never accesses the Windows startup settings.
async function fixture(t){
  const local=fs.mkdtempSync(path.join(os.tmpdir(),'sx-logon-'));
  const app=path.join(local,'Programs','SuiXingCodexDesktop');
  const launcher=path.join(app,'SuiXing.exe');
  const env=process.env.LOCALAPPDATA,exe=process.execPath;
  t.after(()=>{
    t.mock.restoreAll();
    syncBuiltinESMExports();
    if(env===undefined)delete process.env.LOCALAPPDATA;else process.env.LOCALAPPDATA=env;
    process.execPath=exe;
    assert.equal(path.dirname(local),path.resolve(os.tmpdir()));
    assert.match(path.basename(local),/^sx-logon-[A-Za-z0-9]{6}$/);
    fs.rmSync(local,{recursive:true,force:true,maxRetries:3});
  });
  fs.mkdirSync(app,{recursive:true});
  for(const f of ['startup.mjs','jobs.mjs'])
    fs.copyFileSync(path.resolve(import.meta.dirname,'..',f),path.join(app,f));
  fs.writeFileSync(launcher,'not an executable');
  const state={calls:[],status:10};
  t.mock.method(childProcess,'spawn',(file,args,options)=>{
    state.calls.push({file,args,options});
    const child=new EventEmitter();
    setImmediate(()=>{
      const action=args[0];
      if(state.error)return child.emit('error',new Error('test'));
      if(!state.refused&&action==='--startup-on')state.status=0;
      if(!state.refused&&action==='--startup-off')state.status=10;
      child.emit('close',action==='--startup-status'?state.status:0);
    });
    return child;
  });
  syncBuiltinESMExports();
  process.env.LOCALAPPDATA=local;
  process.execPath=path.join(app,'tools','node.exe');
  const m=await import(pathToFileURL(path.join(app,'startup.mjs')));
  return {api:new m.Startup(true),state,launcher};
}

test('installed startup is opt-in, serialized and verified by readback',{skip:process.platform!=='win32'},async t=>{
  const {api,state,launcher}=await fixture(t);
  assert.equal(await api.refresh(),false);
  assert(api.available);
  assert.deepEqual(await Promise.all([api.set(true),api.set(false)]),[true,false]);
  assert(!api.enabled);
  assert.deepEqual(state.calls.map(c=>c.args),[
    ['--startup-status'],['--startup-on'],['--startup-status'],['--startup-off'],['--startup-status']
  ]);
  for(const c of state.calls){
    assert.equal(c.file,launcher);
    assert(c.options.windowsHide&&!c.options.shell);
    assert.deepEqual(Object.keys(c.options.env).filter(k=>/TOKEN|CODEX|KEY/i.test(k)),[]);
  }
  state.refused=true;
  await assert.rejects(api.set(true),e=>e.httpStatus===409);
  assert(!api.enabled);
  state.error=true;
  await api.refresh();
  assert(!api.available&&!api.enabled);
  state.error=false;
  state.status=11;
  await api.refresh();
  assert(!api.available&&!api.enabled);
  state.status=0;
  await api.refresh();
  assert(api.available&&api.enabled);
  fs.unlinkSync(launcher);
  await api.refresh();
  assert(!api.available&&!api.enabled);
});
