import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {processHook,setupApproval,approvalInstalled} from '../setup-approval.mjs';

const windows=process.platform==='win32'?test:test.skip;
function fixture(t){
  const temp=path.resolve(os.tmpdir()), dir=fs.mkdtempSync(path.join(temp,'sx-approval-'));
  t.after(()=>{
    assert.equal(path.dirname(dir),temp);
    assert.match(path.basename(dir),/^sx-approval-[a-zA-Z0-9]{6}$/);
    fs.rmSync(dir,{force:true,recursive:true,maxRetries:3});
  });
  const local=path.join(dir,"本机 $目录 '有 空格'"), installDir=path.join(local,'Programs','SuiXingCodexDesktop');
  const script=path.join(installDir,'approval-hook.mjs'), node=path.join(installDir,'tools','node.exe');
  const home=path.join(dir,'隔离的 Codex'), file=path.join(home,'hooks.json');
  fs.mkdirSync(path.dirname(node),{recursive:true});
  fs.mkdirSync(home);
  fs.writeFileSync(node,'fixture');
  fs.writeFileSync(script,'// fixture');
  const options={home,installDir};
  const run=action=>setupApproval({...options,action});
  const contents=()=>fs.readFileSync(file,'utf8');
  const groups=()=>JSON.parse(contents().replace(/^\ufeff/,'')).hooks.PermissionRequest;
  const env={LOCALAPPDATA:local,CODEX_HOME:home,USERPROFILE:dir,HOME:dir,SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir};
  return {dir,local,home,installDir,script,node,file,run,contents,groups,options,env};
}

windows('only explicit actions change the isolated installation and no trust is written',t=>{
  const {home,installDir,env,file,groups,dir}=fixture(t);
  const setup=path.join(installDir,'setup-approval.mjs');
  fs.copyFileSync(path.resolve(import.meta.dirname,'../setup-approval.mjs'),setup);
  const run=(...args)=>spawnSync(process.execPath,[setup,...args],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(run().status,0);
  assert.equal(run('--install','--remove').status,1);
  assert.equal(run('--unknown').status,1);
  assert.deepEqual(fs.readdirSync(home),[]);
  const install=run('--install');
  assert.equal(install.status,0,install.stderr);
  assert.match(install.stdout,/\/hooks/);
  assert.deepEqual(fs.readdirSync(home),['hooks.json']);
  assert.equal(groups().length,1);
  assert.equal(run('--remove').status,0);
  assert.deepEqual(groups(),[]);
  assert(fs.existsSync(file));
  assert(!fs.existsSync(path.join(home,'config.toml')));
});

windows('the approved handler has exact matcher and timeout, stable absolute paths and no log or bypass',t=>{
  const {run,groups,contents,home,node,script}=fixture(t);
  assert.throws(()=>run());
  assert.deepEqual(run('remove'),{changed:false,backup:undefined});
  assert.deepEqual(run('install'),{changed:true,backup:undefined});
  const created=contents(),command=processHook(node,script);
  assert.deepEqual(groups(),[{matcher:'^(Bash|apply_patch)$',hooks:[{type:'command',command,timeout:110}]}]);
  assert(command.includes(node.replaceAll("'","''")));
  assert(command.includes(script.replaceAll("'","''")));
  assert.match(command,/--permission-request/);
  assert.doesNotMatch(command,/runlog|WriteAllText|config\.toml|bypass|Invoke-Expression|Start-Process/i);
  assert.equal(run('install').changed,false);
  assert.deepEqual(fs.readdirSync(home),['hooks.json']);
  const removal=run('remove');
  assert.equal(fs.readFileSync(removal.backup,'utf8'),created);
  assert.deepEqual(groups(),[]);
  assert.equal(run('remove').changed,false);
});

windows('PowerShell forwards UTF-8 stdin unchanged and runs a synthetic script from an unrelated cwd',t=>{
  const {script,node,dir,env}=fixture(t);
  fs.copyFileSync(process.execPath,node);
  fs.writeFileSync(script,[
    "import fs from 'node:fs';",
    "if(process.argv[2]!=='--permission-request'||process.argv.length!==3)process.exit(11);",
    "if(fs.readFileSync(0,'utf8')!=='仅隔离测试 🚀')process.exit(12);",
    "process.stderr.write('ignored');process.stdout.write('已收到');"
  ].join('\n'));
  const cmd=processHook(node,script);
  const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const run=()=>spawnSync(ps,['-NoLogo','-NoProfile','-NonInteractive','-Command',cmd],{
    cwd:dir,env,windowsHide:true,input:'仅隔离测试 🚀',encoding:'utf8',timeout:15000
  });
  const result=run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout,'已收到');
  assert.equal(result.stderr,'');
  assert(!fs.existsSync(path.join(dir,'runlog.txt')));
  for(const missing of [script,node]){
    fs.renameSync(missing,missing+'.absent');
    const fallback=run();
    assert.equal(fallback.status,0);
    assert.equal(fallback.stdout,'');
    assert.equal(fallback.stderr,'');
    fs.renameSync(missing+'.absent',missing);
  }
});

windows('unrelated configuration, duplicate-looking strings, whitespace, BOM and large numbers survive updates',t=>{
  const {file,home,run,groups,contents}=fixture(t);
  const config=path.join(home,'config.toml');
  fs.writeFileSync(config,'# untouched');
  const existing={matcher:'^mcp__sample__search$',hooks:[{type:'command',command:'other'}]};
  const value=JSON.stringify(existing);
  const raw='\ufeff{\r\n  "other":900719925474099199,\r\n  "hooks" : {"Stop":[], "PermissionRequest" : [ '+value+' ]}, "s":"}, \\"key\\" ]"\r\n}\r\n';
  fs.writeFileSync(file,raw);
  const installed=run('install'), beforeRemove=contents();
  assert.equal(fs.readFileSync(installed.backup,'utf8'),raw);
  assert.equal(groups().length,2);
  assert.deepEqual(groups()[0],existing);
  assert.match(contents(),/900719925474099199/);
  const removed=run('remove');
  assert.notEqual(installed.backup,removed.backup);
  assert.equal(fs.readFileSync(removed.backup,'utf8'),beforeRemove);
  assert.deepEqual(groups(),[existing]);
  assert.equal(contents(),raw);
  assert.equal(fs.readFileSync(config,'utf8'),'# untouched');
});

windows('missing event and empty event arrays support adding and removing exactly one owned group',t=>{
  const {file,run,groups,contents}=fixture(t);
  const other={matcher:'^unrelated$',hooks:[{type:'command',command:'other'}]};
  for(const initial of [{x:true},{hooks:{}},{hooks:{Stop:[other]}},{hooks:{PermissionRequest:[]}}]){
    fs.writeFileSync(file,JSON.stringify(initial));
    run('install');
    assert.equal(groups().length,1);
    const data=JSON.parse(contents());
    data.hooks.PermissionRequest.push(other);
    fs.writeFileSync(file,JSON.stringify(data));
    run('remove');
    assert.deepEqual(groups(),[other]);
    assert.deepEqual(JSON.parse(contents()).hooks.Stop,initial.hooks?.Stop);
  }
});

windows('invalid UTF-8, malformed JSON, duplicate or escaped keys and ambiguous structures are untouched',t=>{
  const {file,run,home}=fixture(t);
  for(const value of ['','{','{}{}','null','[]','{"hooks":null}','{"hooks":{},"h\\u006foks":{}}',
    '{"hooks":{"PermissionRequest":null}}','{"hooks":{"PermissionRequest":[{"hooks":true}]}}',
    Buffer.from([0xff,0xfe]),Buffer.alloc(1024*1024+1)]){
    fs.writeFileSync(file,value);
    for(const action of ['install','remove'])assert.throws(()=>run(action));
    assert.deepEqual(fs.readFileSync(file),Buffer.from(value));
    assert.deepEqual(fs.readdirSync(home),['hooks.json']);
  }
});

windows('conflicts include aliases, modified managed commands and multiple exact copies',t=>{
  const {file,run,contents,groups}=fixture(t);
  run('install');
  const [entry]=groups(), edited=structuredClone(entry);
  edited.hooks[0].timeout=1;
  for(const list of [[entry,entry],[edited]]){
    const raw=JSON.stringify({hooks:{PermissionRequest:list}});
    fs.writeFileSync(file,raw);
    assert.throws(()=>run('install'));
    assert.throws(()=>run('remove'));
    assert.equal(contents(),raw);
  }
  for(const matcher of [undefined,'*','Bash','apply_patch','Edit','Write','[invalid','^(Edit|Write)$']){
    const raw=JSON.stringify({hooks:{PermissionRequest:[{matcher,hooks:[{type:'command',command:'other'}]}]}});
    fs.writeFileSync(file,raw);
    assert.throws(()=>run('install'));
    assert.equal(run('remove').changed,false);
    assert.equal(contents(),raw);
  }
});

windows('unsafe paths, redirected directories, hardlinked executables and configuration are rejected',t=>{
  const {options,home,dir,run,file,node,script}=fixture(t);
  for(const bad of ['relative','C:\\a\\..\\b','\\\\server\\share\\example','C:\\evil\u2019path','C:\\a\nb','C:\\file:stream']){
    assert.throws(()=>processHook(bad,script));
    assert.throws(()=>processHook(node,bad));
  }
  const alias=path.join(dir,'alias');
  fs.symlinkSync(home,alias,'junction');
  assert.throws(()=>setupApproval({...options,home:alias,action:'install'}));
  fs.unlinkSync(alias);
  fs.writeFileSync(file,'{}');
  for(const f of [file,node,script]){
    fs.linkSync(f,alias);
    assert.throws(()=>run('install'));
    fs.unlinkSync(alias);
  }
  assert.equal(fs.readFileSync(file,'utf8'),'{}');
});

windows('partial write, failed backup and failed rename preserve the original and remove only owned staging',t=>{
  const {file,run,contents,home}=fixture(t);
  const initial='{"hooks":{"Stop":[]}}';
  fs.writeFileSync(file,initial);
  for(const phase of ['stage','backup','rename']){
    let count=0;
    const write=fs.writeFileSync;
    const fake=phase==='rename'?t.mock.method(fs,'renameSync',()=>{throw Error('rename failed')}):
      t.mock.method(fs,'writeFileSync',(fd,bytes)=>{
        if(++count===(phase==='stage'?1:2)){
          write(fd,bytes.subarray(0,2));
          throw Error('write failed');
        }
        return write(fd,bytes);
      });
    assert.throws(()=>run('install'),/failed/);
    fake.mock.restore();
    assert.equal(contents(),initial);
    assert(!fs.existsSync(file+'.suixing.tmp'));
    for(const name of fs.readdirSync(home))assert.equal(fs.readFileSync(path.join(home,name),'utf8'),initial);
  }
  fs.writeFileSync(file+'.suixing.tmp','unrelated');
  assert.throws(()=>run('install'));
  assert.equal(fs.readFileSync(file+'.suixing.tmp','utf8'),'unrelated');
  assert.equal(contents(),initial);
});

windows('concurrent changes are not overwritten',t=>{
  const {file,run,contents}=fixture(t);
  fs.writeFileSync(file,'{}');
  const sync=fs.fsyncSync;
  t.mock.method(fs,'fsyncSync',fd=>{
    sync(fd);
    fs.writeFileSync(file,'{"edited":true}');
  });
  assert.throws(()=>run('install'));
  assert.equal(contents(),'{"edited":true}');
  assert(!fs.existsSync(file+'.suixing.tmp'));
});

windows('the dashboard checks the exact hook configuration without rewriting it',t=>{
  const {home,installDir,run,contents}=fixture(t);
  assert(!approvalInstalled(home,installDir));
  run('install');
  const original=contents();
  assert(approvalInstalled(home,installDir));
  assert.equal(contents(),original);
  run('remove');
  assert(!approvalInstalled(home,installDir));
});
