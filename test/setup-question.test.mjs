import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {questionRule,setupQuestion,questionInstalled,setupApproval,approvalInstalled,processHook} from '../setup-approval.mjs';

const windows=process.platform==='win32'?test:test.skip;
function fixture(t){
  const tmp=path.resolve(os.tmpdir());
  const root=fs.mkdtempSync(path.join(tmp,'sx-question-'));
  t.after(()=>{
    assert.equal(path.dirname(root),tmp);
    assert.match(path.basename(root),/^sx-question-[a-zA-Z0-9]{6}$/);
    fs.rmSync(root,{force:true,recursive:true,maxRetries:3});
  });
  const installDir=path.join(root,"本机 $项目 '一'"), home=path.join(root,'隔离目录');
  const node=path.join(installDir,'tools','node.exe'), script=path.join(installDir,'question-hook.mjs');
  const file=path.join(home,'hooks.json');
  fs.mkdirSync(path.dirname(node),{recursive:true});
  fs.mkdirSync(home);
  for(const p of [node,script,path.join(installDir,'approval-hook.mjs')])fs.writeFileSync(p,'// fixture');
  const read=()=>fs.readFileSync(file,'utf8');
  const groups=()=>JSON.parse(read().replace(/^\ufeff/,'')).hooks;
  const run=action=>setupQuestion({action,installDir,home});
  const granted=()=>questionInstalled(home,installDir);
  return {installDir,home,file,node,script,read,groups,run,granted,root};
}

windows('an opt-in question rule is narrowly matched, removable and independent of approvals',t=>{
  const {installDir,home,file,read,groups,run,granted}=fixture(t);
  assert(!granted());
  assert.throws(()=>run('enable-all'));
  assert(!run('remove').changed);
  assert.deepEqual(fs.readdirSync(home),[]);
  const approval=action=>setupApproval({home,installDir,action});
  approval('install');
  const [original]=groups().PermissionRequest;
  assert(!granted());
  assert.equal(original.hooks[0].timeout,110);
  const before=read();
  const result=run('install');
  assert.equal(fs.readFileSync(result.backup,'utf8'),before);
  assert.equal(result.changed,true);
  const rule=questionRule(installDir);
  assert.equal(rule.matcher,'^(request_user_input|request_user_input_async)$');
  assert.equal(rule.hooks.length,1);
  const [handler]=rule.hooks;
  assert.equal(handler.type,'command');
  assert.equal(handler.timeout,265);
  assert.match(handler.command,/question-hook\.mjs" --question-request/);
  assert.doesNotMatch(handler.command,/permission-request|bypass|config\.toml|WriteAllText|Invoke-Expression/i);
  assert.deepEqual(groups(),{PermissionRequest:[original],PreToolUse:[rule]});
  const both=read();
  assert(granted()&&approvalInstalled(home,installDir));
  assert(!run('install').changed);
  assert(!approval('install').changed);
  assert.equal(read(),both);
  approval('remove');
  assert(granted()&&!approvalInstalled(home,installDir));
  assert.deepEqual(groups(),{PermissionRequest:[],PreToolUse:[rule]});
  run('remove');
  assert(!granted());
  assert.deepEqual(groups(),{PermissionRequest:[],PreToolUse:[]});
  assert(!fs.existsSync(path.join(home,'config.toml')));
  assert(fs.existsSync(file));
});

windows('question install and removal preserve unrelated PreToolUse entries, encoding and approvals',t=>{
  const {run,file,read,groups,granted}=fixture(t);
  const other={matcher:'^(Bash|apply_patch)$',hooks:[{type:'command',command:'other'}]};
  const raw='\ufeff{\r\n  "n":9007199254740993,"hooks":{"PermissionRequest":[],"PreToolUse": [ '+JSON.stringify(other)+' ]}\r\n}\r\n';
  fs.writeFileSync(file,raw);
  run('install');
  assert(granted());
  assert.deepEqual(groups().PreToolUse[0],other);
  run('remove');
  assert.equal(read(),raw);
});

windows('a question handler never replaces an ambiguous or edited rule or unsafe installation',t=>{
  const {run,file,read,installDir,root,script}=fixture(t);
  const rule=questionRule(installDir);
  const changed=structuredClone(rule);
  changed.hooks[0].timeout=2;
  for(const entries of [[rule,rule],[changed],null]){
    const before=JSON.stringify({hooks:{PreToolUse:entries}});
    fs.writeFileSync(file,before);
    assert.throws(()=>run('install'));
    assert.throws(()=>run('remove'));
    assert.equal(read(),before);
  }
  for(const matcher of [undefined,'.*','request_user_input','^request_user_input_async$','^(Bash|request_user_input)$']){
    const before=JSON.stringify({hooks:{PreToolUse:[{matcher,hooks:[{type:'command',command:'other'}]}]}});
    fs.writeFileSync(file,before);
    assert.throws(()=>run('install'));
    assert.equal(run('remove').changed,false);
    assert.equal(read(),before);
  }
  assert.throws(()=>questionRule('relative'));
  fs.writeFileSync(file,'{}');
  fs.linkSync(script,path.join(root,'link'));
  assert.throws(()=>run('install'));
  assert.equal(read(),'{}');
});

windows('question handler passes Unicode through stdin against a synthetic script only',t=>{
  const {installDir,home,root,node,script}=fixture(t);
  fs.copyFileSync(process.execPath,node);
  fs.writeFileSync(script,[
    "import fs from 'node:fs';",
    "if(process.argv[2]!=='--question-request'||process.argv.length!==3)process.exit(11);",
    "if(fs.readFileSync(0,'utf8')!=='选择甲，补充乙')process.exit(12);",
    "process.stdout.write('已接收');"
  ].join('\n'));
  const command=questionRule(installDir).hooks[0].command;
  assert.equal(command,processHook(node,script).replace('--permission-request','--question-request'));
  const powershell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const run=()=>spawnSync(powershell,['-NoLogo','-NonInteractive','-NoProfile','-Command',command],{
    cwd:root,windowsHide:true,timeout:15000,encoding:'utf8',input:'选择甲，补充乙',
    env:{SystemRoot:process.env.SystemRoot,USERPROFILE:home,HOME:home,CODEX_HOME:home,TEMP:root,TMP:root}
  });
  const sent=run();
  assert.equal(sent.status,0,sent.stderr);
  assert.equal(sent.stdout,'已接收');
  fs.renameSync(script,script+'.absent');
  const skipped=run();
  assert.equal(skipped.status,0);
  assert.equal(skipped.stdout,'');
});
