import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const asset = file => readFileSync(new URL('../public-v2/' + file,import.meta.url),'utf8');
const html = asset('index.html');
const settle = () => new Promise(resolve => setImmediate(resolve));

// Small DOM for exercising the real composer and browser event handlers offline.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.value = '';
    this.className = '';
    this.scrollTop = this.scrollHeight = this.clientHeight = 0;
    this.classList = {
      add:cls => { this.className += ' ' + cls; },
      contains:cls => this.className.split(' ').includes(cls),
      toggle:() => {}
    };
  }
  get childElementCount() { return this.children.length; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  addEventListener() {}
  setAttribute(key,value) { this[key] = value; }
  blur() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function mockPage() {
  const elements = Object.fromEntries(Array.from(html.matchAll(/<(\w+)\b[^<>]*\bid="([^"]+)"/g),
    match => [match[2],new Element(match[1])]));
  const dialogs = Object.values(elements).filter(el => el.tag === 'dialog');
  const document = {
    body:new Element('body'), createElement:tag => new Element(tag),
    createElementNS:(_,tag) => new Element(tag),
    getElementById:id => elements[id], addEventListener() {},
    querySelector:() => null,
    querySelectorAll:q => q === 'dialog' ? dialogs : q === 'dialog[open]' ? dialogs.filter(el => el.open) : []
  };
  const inputs = [], requests = [];
  class Recognition {
    start() { inputs.push(this); }
    stop() { this.onend(); }
    abort() { this.aborted = true; this.onend(); }
    say(transcript) { this.onresult({results:[[{transcript}]]}); }
  }
  const thread = {id:'a',rootId:'r',dir:'',source:'desktop',revision:'revA',status:'idle',messages:[]};
  const state = {roots:[{id:'r',primary:true,name:'Test'}],threads:[thread],activeIds:[],limit:3,ready:true};
  const fetch = async (path,opts) => {
    requests.push({path,body:opts.body});
    const result = data => ({ok:true,json:async () => structuredClone(data)});
    if (path === '/api/session') return result({authenticated:true});
    if (path === '/api/state') return result(state);
    if (path === '/api/thread?id=a') return result(thread);
    if (path === '/api/send') {
      thread.revision = 'revB';
      return {ok:false,status:409,json:async () => ({error:'电脑对话已更新。'})};
    }
    throw Error('Unexpected mock request');
  };
  const browser = {
    document,location:{hash:'',search:'?thread=a'},navigator:{userAgent:'iPhone'},
    window:{webkitSpeechRecognition:Recognition,addEventListener() {},setTimeout() {},clearTimeout() {}},
    requestAnimationFrame:callback => callback(),setTimeout() {},clearTimeout() {},
    URLSearchParams,AbortController,File,fetch
  };
  const context = vm.createContext(browser);
  const run = src => vm.runInContext(src,context);
  run(asset('voice.js'));
  run(asset('app.js'));
  return {elements,requests,inputs,run};
}

test('首次语音需确认，听写保留原文，不自动发送，冲突后保留草稿并刷新版本',async () => {
  const {elements:ui,inputs,requests,run} = mockPage();
  await settle();
  ui.prompt.value = '原来的草稿';
  ui.prompt.oninput();
  ui.dictate.onclick();
  assert(ui.voiceHelp.open);
  assert.match(ui.micReason.textContent,/在线服务/);
  assert.match(ui.micReason.textContent,/不接收或保存音频/);
  assert.equal(inputs.length,0);
  ui.acceptMic.onclick();
  inputs[0].say('补充文字');
  assert(ui.send.disabled);
  assert.equal(ui.prompt.value,'原来的草稿');
  assert.equal(ui.speechPreview.textContent,'补充文字');
  ui.finishMic.onclick();
  assert.equal(ui.prompt.value,'原来的草稿\n补充文字');
  assert(!ui.prompt.readOnly);
  assert(!requests.some(request => request.body));
  ui.prompt.value += '，已核对';
  ui.prompt.oninput();
  ui.compose.onsubmit({preventDefault() {}});
  await settle();
  const send = requests.filter(req => req.path === '/api/send');
  assert.equal(send.length,1);
  const body = JSON.parse(send[0].body);
  assert.equal(body.revision,'revA');
  assert.equal(body.text,'原来的草稿\n补充文字，已核对');
  assert.equal(ui.prompt.value,body.text);
  assert.equal(run('current.revision'),'revB');
  assert.match(ui.toast.textContent,/草稿已保留/);
});

test('语音取消和切换会话不会串稿，权限拒绝后可改用系统听写',async () => {
  const {elements:ui,inputs,run} = mockPage();
  await settle();
  ui.prompt.value = '保留';
  ui.prompt.oninput();
  ui.dictate.onclick();
  ui.acceptMic.onclick();
  inputs[0].say('不要追加');
  ui.cancelMic.onclick();
  assert(inputs[0].aborted);
  assert.equal(ui.prompt.value,'保留');
  ui.dictate.onclick();
  inputs[1].say('旧会话');
  ui.new.onclick();
  await settle();
  inputs[1].say('迟到');
  inputs[1].onend();
  assert(inputs[1].aborted);
  assert.equal(ui.prompt.value,'');
  assert.equal(run("drafts.get('a').text"),'保留');
  ui.dictate.onclick();
  inputs[2].onerror({error:'not-allowed'});
  assert(ui.voiceHelp.open);
  assert(ui.acceptMic.hidden);
  assert.match(ui.micReason.textContent,/权限/);
  assert.match(html,/启用听写/);
});
