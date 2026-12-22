import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle,fakeStorage} from './mobile-page.mjs';

function speechPage(local=fakeStorage()) {
  const spoken=[],inputs=[];
  const synth={
    getVoices:()=>[
      {voiceURI:'online',name:'在线',localService:false,lang:'zh-CN'},
      {voiceURI:'local',name:'本地',localService:true,lang:'zh-CN'}
    ],
    speak(u){spoken.push(u);},pause(){},resume(){},cancel(){spoken.at(-1)?.onend();}
  };
  class Recognition {
    start(){inputs.push(this);}
    say(transcript){this.onresult({results:[[{transcript}]]});}
    stop(){this.onend();}
    abort(){this.onend();}
  }
  const p=mockPage({local,search:'?thread=a',windowProps:{
    webkitSpeechRecognition:Recognition,SpeechSynthesisUtterance:class {constructor(text){this.text=text;}},
    speechSynthesis:synth,PointerEvent:class {}
  },route:({path,body,result,thread})=>{
    if (path!=='/api/send') return;
    thread.status='running';
    thread.messages.push({role:'user',text:body.text});
    return result({id:thread.id,requestId:body.requestId});
  }});
  return {...p,spoken,inputs};
}

test('按住说话在松手时写入，向上滑动可取消，点击和迟到事件均不会发送',async()=>{
  const {ui,browser,inputs,requests}=speechPage();
  await settle();
  ui.dictate.onclick();ui.acceptMic.onclick();ui.cancelMic.onclick();
  const down={pointerId:10,button:0,timeStamp:300,clientY:150};
  ui.dictate.onpointerdown(down);
  inputs[1].say('按住输入');
  browser.window.onpointerup({...down,timeStamp:1100});
  ui.dictate.onclick({detail:1});
  assert.equal(ui.prompt.value,'按住输入');
  ui.dictate.onpointerdown(down);
  inputs[2].say('不保留');
  ui.dictate.onpointermove({...down,clientY:30});
  assert.match(ui.micState.textContent,/取消/);
  browser.window.onpointerup({...down,timeStamp:1200});
  inputs[2].onend();
  assert.equal(ui.prompt.value,'按住输入');
  assert.equal(inputs.length,3);
  assert(!requests.some(r=>r.body));
});

test('自动朗读仅限本页新完成的回答，后台及音频中断后手动从当前句恢复',async()=>{
  const local=fakeStorage();
  const {ui,browser,run,thread,spoken,type,send}=speechPage(local);
  await settle();
  ui.voiceSettings.onclick();
  assert.equal(ui.autoRead.getAttribute('aria-checked'),'false');
  assert.equal(ui.narrator.children[1].value,'local');
  ui.autoRead.onclick();
  ui.narrator.value='online';ui.pace.value='1.5';
  ui.voicePreferences.onsubmit({preventDefault(){}});
  type('读给我听'); send(); await settle();
  assert.equal(spoken.length,0);
  thread.messages.push({role:'assistant',text:'第一句。第二句。'});
  thread.status='idle';
  await run('refresh()');
  assert.equal(spoken.length,1);
  assert.equal(spoken[0].voice.voiceURI,'online');
  assert.equal(spoken[0].rate,1.5);
  spoken[0].onend();
  assert.equal(spoken[1].text,'第二句。');
  browser.document.hidden=true;browser.document.onvisibilitychange();
  assert.equal(run('voice.state().paused'),true);
  browser.document.hidden=false;browser.document.onvisibilitychange();await settle();
  assert.equal(spoken.length,2);
  ui.toggleReader.onclick();
  assert.equal(spoken[2].text,'第二句。');
  spoken[2].onerror({error:'interrupted'});
  assert.equal(run('voice.state().interrupted'),true);
  ui.toggleReader.onclick();spoken[3].onend();await run('refresh()');
  assert.equal(spoken.length,4);
  assert.equal(run('voice.state().source'),null);
  const next=speechPage(local); await settle();
  assert.equal(next.run('voice.state().voiceURI'),'online');
  assert.equal(next.run('voice.state().rate'),1.5);
  assert.equal(next.run('autoRead'),false);
});
test('默认不朗读，页面隐藏时保留已识别草稿且不发送',async()=>{
  const {ui,browser,run,thread,spoken,type,send,inputs,requests}=speechPage();
  await settle();type('普通任务');send();await settle();
  thread.messages.push({role:'assistant',text:'静默显示'});thread.status='idle';
  await run('refresh()');
  assert.equal(spoken.length,0);
  ui.dictate.onclick();ui.acceptMic.onclick();inputs[0].say('保留的草稿');
  browser.document.hidden=true;browser.document.onvisibilitychange();
  assert.equal(ui.prompt.value,'保留的草稿');
  assert.equal(requests.filter(r=>r.body).length,1);
});
