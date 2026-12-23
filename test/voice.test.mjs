import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const voiceScript = readFileSync(new URL('../public-v2/voice.js',import.meta.url),'utf8');
const context = vm.createContext({});
vm.runInContext(voiceScript,context);
const {spokenChunks,create} = context.CodexVoice;

function setup(overrides = {}) {
  const events = {inputs:[],commits:[],help:[],notice:[],spoken:[],timers:new Map(),cancelled:0};
  class Recognition {
    start() { events.inputs.push(this); }
    abort() { this.aborted = true; this.onend(); }
    stop() { this.stopped = true; }
    result(...parts) { this.onresult({results:parts.map(transcript => [{transcript}])}); }
  }
  const synth = {
    paused:false,
    getVoices() { return [{lang:'en',localService:true},{lang:'zh-CN',localService:true}]; },
    speak(u) { events.spoken.push(u); },
    pause() { this.paused = true; },
    resume() { this.paused = false; },
    cancel() { events.cancelled++; events.spoken.at(-1)?.onend(); }
  };
  const env = {
    webkitSpeechRecognition:Recognition,
    speechSynthesis:synth,
    SpeechSynthesisUtterance:class { constructor(text) { this.text = text; } },
    setTimeout(fn,delay) { events.timers.set(delay,fn); return delay; },
    clearTimeout(delay) { events.timers.delete(delay); },
    ...overrides
  };
  const voice = create({
    env, changed:state => { events.last = state; },
    commit:(target,text) => events.commits.push([target,text]),
    help:message => events.help.push(message),
    notice:message => events.notice.push(message)
  });
  return {voice,events,synth};
}

test('中文听写只在完成后提交一次，临时结果不会重复追加',() => {
  const {voice,events} = setup();
  const draft = {original:'原文'};
  voice.listen(draft);
  voice.listen({});
  assert.equal(events.inputs.length,1);
  const rec = events.inputs[0];
  assert.equal(rec.lang,'zh-CN');
  rec.result('整');
  rec.result('整理','清');
  assert.equal(voice.state().transcript,'整理清');
  assert.deepEqual(events.commits,[]);
  voice.complete();
  assert.equal(rec.stopped,true);
  rec.result('整理','清单');
  rec.onend();
  rec.onend();
  assert.deepEqual(events.commits,[[draft,'整理清单']]);
  assert.equal(events.timers.size,0);
  assert.equal(voice.state().transcript,'');
});

test('取消、切换和过期事件不能污染新草稿',() => {
  const {voice,events} = setup();
  voice.listen('a');
  const a = events.inputs[0];
  a.result('错误片段');
  voice.cancel();
  assert(a.aborted);
  voice.listen('b');
  const b = events.inputs[1];
  a.result('晚到');
  a.onerror({error:'not-allowed'});
  a.onend();
  assert.equal(voice.state().transcript,'');
  assert.equal(events.help.length,0);
  b.result('不写入');
  voice.reset();
  assert(b.aborted);
  assert.deepEqual(events.commits,[]);
});

test('浏览器停止事件缺失时自动收尾，并忽略此后的迟到结果',() => {
  const {voice,events} = setup();
  voice.listen('draft');
  const rec = events.inputs[0];
  rec.result('最后一条');
  events.timers.get(90000)();
  assert.equal(voice.state().stopping,true);
  events.timers.get(3000)();
  rec.onend();
  assert.deepEqual(events.commits,[['draft','最后一条']]);
  assert.equal(events.timers.size,0);
});

test('不支持语音、非安全页面或权限被拒均提示系统听写',() => {
  for (const overrides of [{webkitSpeechRecognition:undefined},{isSecureContext:false}]) {
    const {voice,events} = setup(overrides);
    assert.equal(voice.supported,false);
    voice.listen('a');
    assert.equal(events.inputs.length,0);
    assert.equal(events.help.length,1);
  }
  const {voice,events} = setup();
  voice.listen('a');
  events.inputs[0].onerror({error:'not-allowed'});
  assert.match(events.help[0],/权限/);
  assert.equal(voice.state().listening,false);
  assert.deepEqual(events.commits,[]);
});

test('朗读保留普通文字，跳过链接、代码和过长段落',() => {
  const text = [
    '# 操作步骤','请看[文档](https://example.org/r?q=1)。','\x60\x60\x60js','secret()','\x60\x60\x60',
    '打开 \x60secret.exe\x60 后继续。','~~~','secret','~~~','www.example.net','https://example.org/abc','结束。'
  ].join('\n');
  const spoken = spokenChunks(text).join(' ');
  assert.match(spoken,/操作步骤/);
  assert.match(spoken,/请看文档/);
  assert.match(spoken,/结束/);
  assert.doesNotMatch(spoken,/secret|example|https|www|~~~/);
  assert.equal(spokenChunks('\x60\x60\x60\nsecret').length,0);
  const chunks = spokenChunks('长'.repeat(350));
  assert(chunks.length >= 5);
  assert(chunks.every(part => part.length <= 77));
  assert.equal(chunks.join(''),'长'.repeat(350));
});

test('分段朗读，暂停继续和调速不重复播放，切换回答时清理旧回调',() => {
  const {voice,events,synth} = setup();
  const first = {}, next = {};
  voice.read(first,'第一句。第二句。第三句。');
  const u = events.spoken[0];
  assert.equal(u.lang,'zh-CN');
  assert.equal(u.voice.localService,true);
  voice.read(first,'第一句。第二句。第三句。');
  assert(synth.paused);
  voice.toggle();
  assert(!synth.paused);
  voice.changeRate(1.5);
  voice.changeRate(99);
  assert.equal(events.spoken.length,1);
  u.onend();
  u.onend();
  assert.equal(events.spoken.length,2);
  assert.equal(events.spoken[1].rate,1.5);
  voice.read(next,'另一条回答。');
  assert.equal(events.cancelled,1);
  events.spoken[1].onerror();
  events.spoken[1].onend();
  assert.equal(voice.state().source,next);
  assert.equal(events.spoken.length,3);
  events.spoken[2].onend();
  assert.equal(voice.state().source,null);
  assert.deepEqual(events.notice,[]);
});

test('听写与朗读互斥，退出时停止，浏览器缺少朗读能力仍可输入',() => {
  const {voice,events} = setup();
  voice.read({},'第一句。第二句。');
  voice.listen('a');
  assert.equal(events.cancelled,1);
  voice.read({},'此时不可朗读。');
  assert.equal(events.spoken.length,1);
  voice.cancel();
  voice.read({},'播放中。');
  voice.reset();
  assert.equal(events.cancelled,2);
  assert.equal(voice.state().source,null);
  const fallback = setup({speechSynthesis:undefined});
  fallback.voice.read({},'文字');
  assert.equal(fallback.events.notice.length,1);
  assert(fallback.voice.supported);
});

test('播放时前后跳句，取消回调和无效句号不会错播或重复播',() => {
  const {voice,events} = setup();
  const source = {};
  voice.read(source,'第一句。第二句。第三句。');
  const first = events.spoken[0];
  voice.seek(3);
  assert.equal(voice.state().index,3);
  assert.equal(voice.state().preview,'第三句。');
  first.onend();
  first.onerror({error:'interrupted'});
  for (const position of [0,-1,4,'1',1.2,NaN]) voice.seek(position,true);
  assert.equal(voice.state().paused,false);
  assert.equal(events.spoken.length,2);
  voice.changeRate(1.5);
  voice.seek(2);
  assert.equal(events.spoken.at(-1).rate,1.5);
  events.spoken[1].onend();
  events.spoken[2].onend();
  events.spoken[3].onend();
  assert.deepEqual(events.spoken.map(u => u.text),['第一句。','第三句。','第二句。','第三句。']);
  assert.equal(voice.state().preview,'');
  assert.equal(voice.state().index,0);
  assert.equal(voice.segments(0,1).length,0);
  assert.equal(events.cancelled,2);
  assert.deepEqual(events.notice,[]);
});

test('暂停、中断状态下跳句保持静音，必须显式继续或点选一句',() => {
  const {voice,events} = setup();
  const source = {};
  assert(voice.prepare(source,'第一句。第二句。\n~~~\n跳过\n~~~\n第三句。'));
  assert.equal(voice.state().paused,true);
  const parts = voice.segments(1,2);
  assert.deepEqual([...parts],['第二句。','第三句。']);
  parts[0] = '篡改';
  voice.seek(3);
  assert.equal(events.spoken.length,0);
  voice.seek(2,true);
  assert.equal(events.spoken[0].text,'第二句。');
  voice.toggle();
  events.spoken[0].onend();
  assert.equal(voice.state().index,2);
  voice.seek(1);
  assert.equal(events.spoken.length,1);
  voice.toggle();
  assert.equal(events.spoken[1].text,'第一句。');
  voice.interrupt();
  voice.seek(3);
  events.spoken[1].onerror({error:'audio-hardware'});
  assert.equal(voice.state().interrupted,true);
  assert.equal(events.spoken.length,2);
  voice.toggle();
  assert.equal(events.spoken[2].text,'第三句。');
  assert.equal(voice.state().interrupted,false);
  voice.reset();
  voice.seek(1,true);
  events.spoken[2].onend();
  assert.equal(events.spoken.length,3);
  assert.equal(voice.state().source,null);
});

test('选段不能打断听写，不支持朗读或只含代码时不会创建播放队列',() => {
  const {voice,events} = setup();
  voice.listen('草稿');
  assert(!voice.prepare({},'一段话。'));
  assert(voice.state().listening);
  voice.cancel();
  assert(!voice.prepare({},'~~~\n代码\n~~~'));
  assert.equal(voice.state().total,0);
  assert.equal(events.spoken.length,0);
  assert(!setup({speechSynthesis:undefined}).voice.prepare({},'一段话。'));
});

test('朗读中听写与取消都保留原句，旧回调和未授权听写不触发播放',()=>{
  for(const action of ['cancel','denied','finish']){
    const {voice,events}=setup();
    voice.read({},'第一条。第二条。第三条。');
    events.spoken[0].onend();
    const prior=events.spoken[1];
    voice.listen('current');
    const rec=events.inputs[0];
    prior.onend();voice.toggle();voice.seek(3,true);
    assert.equal(voice.state().index,2);
    assert.equal(voice.state().interrupted,true);
    assert.equal(events.spoken.length,2);
    if(action==='denied')rec.onerror({error:'not-allowed'});
    else if(action==='cancel'){rec.result('忽略');voice.cancel()}
    else{rec.result('核对');rec.onend()}
    assert.deepEqual(events.commits,action==='finish'?[['current','核对']]:[]);
    assert.equal(events.spoken.length,2);
    voice.toggle();
    assert.equal(events.spoken[2].text,prior.text);
    assert.equal(voice.state().index,2);
    voice.reset();prior.onend();
    assert.equal(voice.state().source,null);
  }
});
test('听写中断仅保留已确认的前文，重复回调不会追加两遍',()=>{
  for(const type of ['interrupt','error']){
    const {voice,events}=setup();
    voice.listen('draft');
    const rec=events.inputs[0];
    const part=(transcript,isFinal)=>Object.assign([{transcript}],{isFinal});
    rec.onresult({results:[part('确认的内容',true),part('待确认',false)]});
    if(type==='interrupt')voice.interrupt();else rec.onerror({error:'aborted'});
    rec.onend();rec.result('旧文字');
    assert.deepEqual(events.commits,[['draft','确认的内容']]);
  }
});
