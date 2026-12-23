import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

async function phone(route){
  const p=mockPage({search:'?thread=a',scope:'privateScope',route:c=>{
    const reply=route?.(c);
    if(reply)return reply;
    if(c.path.startsWith('/api/browse?'))return c.result({entries:[{name:'privateFile'}]});
  }});
  Object.assign(p.state,{appVersion:'4.12.0',desktopRelay:true,queueSupport:'supported'});
  Object.assign(p.state.roots[0],{desktop:true,path:'D:/privateHome'});
  Object.assign(p.thread,{title:'privateTitle',control:{mode:'ready',canSend:true},messages:[{role:'user',text:'privateChat'}]});
  await settle();
  p.requests.length=0;
  return p;
}
test('phone checks are read-only, preview and clipboard contain only fixed summaries',async()=>{
  const p=await phone();
  const copied=[];
  p.browser.navigator.clipboard={writeText:t=>copied.push(t)};
  p.type('privateDraft');
  await p.ui.hubHealth.onclick();
  assert.match(p.ui.healthRelay.textContent,/支持直发/);
  assert.match(p.ui.healthFiles.textContent,/目录可列出/);
  assert.match(p.ui.healthVoice.textContent,/键盘听写/);
  assert.deepEqual(p.requests.map(r=>r.path.split('?')[0]).sort(),['/api/browse','/api/state','/api/thread']);
  assert.ok(p.requests.every(r=>!r.body));
  await p.ui.healthCopy.onclick();
  assert.equal(copied.length,0);
  p.ui.healthReview.onclick();
  await p.ui.healthCopy.onclick();
  assert.deepEqual(copied,[p.ui.healthPreview.textContent]);
  assert.match(copied[0],/v4\.12\.0/);
  assert.doesNotMatch(copied[0],/private|https?:|D:|revA|trycloudflare|[0-9]{6}/);
  assert.equal(p.ui.prompt.value,'privateDraft');
  p.ui.phoneCheck.close();
  assert.equal(p.ui.healthPreview.textContent,'');
  assert.equal(p.ui.healthReport.hidden,true);
});
test('check reports permission, queue and execution separately and does not submit to test capability',async()=>{
  const p=await phone();
  p.state.desktopRelay=false;
  await p.ui.hubHealth.onclick();
  assert.match(p.ui.healthRelay.textContent,/项目权限/);
  assert(!p.requests.some(r=>r.path.startsWith('/api/thread')));
  p.state.desktopRelay=true;
  p.thread.queueSupport='unsupported';
  await p.ui.healthAgain.onclick();
  assert.match(p.ui.healthRelay.textContent,/更新 Codex/);
  p.thread.control.mode='desktop';
  await p.ui.healthAgain.onclick();
  assert.match(p.ui.healthRelay.textContent,/等待/);
  assert(p.requests.every(r=>!r.body));
});
test('scope changes, revoked sessions and missing connections never include raw errors or identifiers',async()=>{
  let fail=0;
  const p=await phone(({path,result})=>{
    if(fail && path==='/api/state')return result({error:'privateCookie'},fail);
  });
  p.state.appVersion='private https://local.invalid 012345678901';
  p.state.draftScope='changed';
  await p.ui.hubHealth.onclick();
  assert.match(p.ui.healthAuth.textContent,/已变化/);
  assert.equal(p.requests.length,1);
  for (const code of [0,401,503]){
    fail=code;
    await p.ui.healthAgain.onclick();
    p.ui.healthReview.onclick();
    assert.doesNotMatch(p.ui.healthPreview.textContent,/private|https?:|012345|undefined/);
    if(code===401)assert.match(p.ui.healthAuth.textContent,/失效/);
    if(code===503)assert.match(p.ui.healthLink.textContent,/连接失败/);
  }
});
test('late directory responses cannot restore a closed report; failed checks can be retried',async()=>{
  let release;
  const p=await phone(({path,result})=>{
    if(path.startsWith('/api/browse?'))return release?result({error:'privateError'},403):
      new Promise(resolve=>{release=()=>resolve(result({entries:[]}));});
  });
  const first=p.ui.hubHealth.onclick();
  await settle();
  p.ui.phoneCheck.close();
  await p.ui.hubHealth.onclick();
  release();
  await first;
  p.ui.healthReview.onclick();
  assert.match(p.ui.healthPreview.textContent,/无法列出/);
  assert.doesNotMatch(p.ui.healthPreview.textContent,/private/);
  await p.ui.healthCopy.onclick();
  assert.match(p.ui.healthNote.textContent,/手动复制/);
});
