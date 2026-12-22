import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {version,backup,diagnostics} from '../maintenance.mjs';
test('build version matches diagnostics and bridge, summary omits raw private fields',()=>{
  assert.equal(version,JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url))).version);
  assert.ok(fs.readFileSync(new URL('../bridge.mjs',import.meta.url),'utf8').includes("version:'"+version+"'"));
  const raw='never-share-this';
  const data=diagnostics({bundled:true,bridge:{ready:true,accountKey:raw},jobs:{root:raw},tunnel:{publicUrl:raw,network:'online'}});
  assert.ok(data.connected&&data.bundled);assert.ok(!JSON.stringify(data).includes(raw));
});
test('migration snapshot excludes pairing, host tickets, journal, session text and unknown fields',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sx-backup-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const original=JSON.stringify([{id:'demo',title:'demo',remote:'x',files:[],messages:['hidden'],token:'hidden'}]);
  fs.writeFileSync(path.join(root,'threads-v2.json'),original);
  for(const file of ['host.json','settings.json','send-receipts.json','login.json'])fs.writeFileSync(path.join(root,file),'{"token":"hidden"}');
  const result=backup(root),copy=path.join(root,'upgrades',result.name);
  assert.deepEqual(fs.readdirSync(copy),['threads-v2.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(copy,'threads-v2.json'))),[{id:'demo',title:'demo',remote:'x',files:[]}]);
  assert.equal(fs.readFileSync(path.join(root,'threads-v2.json'),'utf8'),original);
  assert.notEqual(backup(root).name,result.name);
});
