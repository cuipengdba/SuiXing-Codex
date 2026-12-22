import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

async function setup({viewer=false,supported=true,route,blank=false}={}) {
  const mic=[],spoken=[];
  class Recognition {
    start(){mic.push(this);}
    say(transcript){this.onresult({results:[[{transcript}]]});}
    stop(){this.onend();}
    abort(){this.onend();}
  }
  const p=mockPage({search:blank?'':'?thread=a',windowProps:supported?{
    webkitSpeechRecognition:Recognition,SpeechSynthesisUtterance:class {constructor(text){this.text=text;}},
    speechSynthesis:{speak(u){spoken.push(u);},pause(){},resume(){},cancel(){spoken.at(-1)?.onend();}}
  }:{},route});
  p.state.readOnly=viewer;
  p.thread.messages=[{role:'assistant',text:'第一句。第二句。'}];
  await settle();
  p.ui.openHub.onclick();p.ui.hubTalk.onclick();
  assert.ok(p.ui.talkPanel.open && !p.ui.hub.open);
  return {...p,mic,spoken};
}
const sends=p=>p.requests.filter(r=>r.path==='/api/send');
function type(u,text){u.talkDraft.value=text;u.talkDraft.oninput();}
test('focus dictation only updates the bound draft; manual send uses current revision and one receipt',async()=>{
  const p=await setup({route:r=>{
    if(r.path==='/api/send')return r.result({id:'a',requestId:r.body.requestId});
  }});
  const u=p.ui;
  type(u,'原文');
  u.talkMic.onclick();assert.ok(u.voiceHelp.open);assert.equal(p.mic.length,0);
  u.acceptMic.onclick();p.mic[0].say('听写');
  assert.equal(u.talkTranscript.textContent,'听写');
  assert.ok(u.talkSend.disabled);u.talkSend.onclick();
  u.talkMic.onclick();assert.equal(u.prompt.value,'原文\n听写');
  assert.equal(u.talkDraft.value,u.prompt.value);
  u.talkMic.onclick();p.mic[1].say('丢弃');u.talkCancel.onclick();
  assert.equal(u.talkDraft.value,'原文\n听写');
  assert.equal(sends(p).length,0);
  u.talkSend.onclick();u.talkSend.onclick();await settle();
  assert.equal(sends(p).length,1);
  const body=sends(p)[0].body;
  assert.equal(body.id,'a');assert.ok(body.requestId);
  assert.equal(body.text,'原文\n听写');assert.equal(body.revision,p.thread.revision);
  assert.ok(u.talkPanel.open);assert.equal(u.talkDraft.value,'');
});
test('focus mode allows read-only listening, pause, resume, segment choice and stop',async()=>{
  const p=await setup({viewer:true}),u=p.ui;
  assert.equal(u.talkAnswer.textContent,'第一句。第二句。');
  assert.equal(u.talkComposer.hidden,true);
  u.talkMic.onclick();type(u,'no');u.talkSend.onclick();
  assert.equal(p.mic.length,0);assert.equal(sends(p).length,0);assert.equal(u.prompt.value,'');
  u.talkPick.onclick();assert.equal(p.spoken.length,0);
  u.readLines.children[1].onclick();
  assert.equal(p.spoken[0].text,'第二句。');
  u.talkRead.onclick();assert.equal(p.run('voice.state().paused'),true);
  u.talkRead.onclick();assert.equal(p.run('voice.state().paused'),false);
  u.talkStop.onclick();assert.equal(p.run('voice.state().source'),null);
  u.talkRead.onclick();u.talkPanel.close();assert.equal(p.run('voice.state().source'),null);
  assert.equal(u.talkAnswer.textContent,'');
});
test('closing, switching and revoking stop recognition; late events cannot move drafts',async()=>{
  for(const action of ['close','switch','revoke']) {
    const p=await setup(),u=p.ui;
    type(u,'keep');u.talkMic.onclick();u.acceptMic.onclick();p.mic[0].say('late');
    if(action==='close')u.talkPanel.close();
    if(action==='switch')p.run('switchTo(null)');
    if(action==='revoke'){p.state.roots=[];p.state.threads=[];await p.run('refresh()');}
    await settle();p.mic[0].say('stale');p.mic[0].onend();
    assert.equal(p.run('voice.state().listening'),false);
    assert.equal(u.talkDraft.value,'');assert.equal(u.talkPanel.open,false);
    assert.equal(u.prompt.value,action==='close'?'keep':'');
    assert.equal(sends(p).length,0);
  }
});
test('keyboard fallback and /talk share the same draft without automatic submission',async()=>{
  const p=await setup({supported:false}),u=p.ui;
  assert.ok(u.talkMic.hidden && u.talkRead.disabled);
  u.talkKeyboard.onclick();type(u,'键盘输入');u.talkPanel.close();
  assert.equal(u.prompt.value,'键盘输入');
  p.type('/talk');u.slashList.children[0].onclick();
  assert.ok(u.talkPanel.open);assert.equal(u.talkDraft.value,'');
  type(u,'/edit');u.talkSend.onclick();assert.equal(sends(p).length,0);
});
test('a lost response leaves the receipt protected and disables a duplicate send',async()=>{
  const p=await setup({route:r=>{
    if (r.path==='/api/send') throw Error('response lost');
    if (r.path.startsWith('/api/receipt?')) return r.result({status:'pending',requestId:r.path.split('=')[1]});
  }}),u=p.ui;
  type(u,'保护草稿');u.talkSend.onclick();await settle();
  assert.ok(u.talkDraft.readOnly && u.talkSend.disabled);
  assert.match(u.talkHint.textContent,/回执/);
  u.talkSend.onclick();assert.equal(sends(p).length,1);
  u.talkPanel.close();assert.equal(u.prompt.value,'保护草稿');
});
test('the same voice panel follows a new conversation after explicit submission',async()=>{
  const p=await setup({blank:true,route:r=>{
    if(r.path==='/api/send')return r.result({id:'a',requestId:r.body.requestId});
  }}),u=p.ui;
  type(u,'new');u.talkSend.onclick();await settle();
  assert.equal(sends(p)[0].body.rootId,'r');
  assert.equal(p.run('selected'),'a');
  assert.ok(u.talkPanel.open);assert.equal(u.talkAnswer.textContent,'第一句。第二句。');
});

test('an old consent button cannot open the microphone in another conversation',async()=>{
  const p=await setup();p.ui.talkMic.onclick();
  assert.ok(p.ui.voiceHelp.open);
  p.run('switchTo(null)');await settle();
  p.ui.acceptMic.onclick();
  assert.equal(p.mic.length,0);
});
