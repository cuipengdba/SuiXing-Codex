import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';

export const settle = () => new Promise(resolve => setImmediate(resolve));
const asset = file => readFileSync(new URL('../public-v2/' + file,import.meta.url),'utf8');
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
  get lastChild() { return this.children.at(-1); }
  get isConnected() { return true; }
  getAttribute(key) { return this[key]; }
  append(...nodes) {
    for (const node of nodes) if (node instanceof Element) node.parent=this;
    this.children.push(...nodes);
  }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  replaceWith(node) { node.parent=this.parent;this.parent.children.splice(this.parent.children.indexOf(this),1,node); }
  remove() { if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this); }
  scrollIntoView() { this.scrolled=(this.scrolled || 0)+1; }
  addEventListener(name,callback) {
    const old=this['on'+name];
    this['on'+name] = (...args)=>{old?.(...args);callback(...args);};
  }
  setAttribute(key,value) { this[key] = value; }
  blur() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); }
  contains(...nodes) { return nodes.every(node => this.children.includes(node)); }
}
export function fakeStorage() {
  const store = new Map();
  return {getItem:key=>store.get(key) ?? null,setItem:(key,v)=>store.set(key,v),removeItem:key=>store.delete(key)};
}
export function mockPage({storage = fakeStorage(),local = fakeStorage(),search='',scope='test-scope',route,windowProps={},confirm=true,transfer=false}={}) {
  const ui = Object.fromEntries(Array.from(asset('index.html').matchAll(/<(\w+)\b[^<>]*\bid="([^"]+)"/g),
    m => [m[2],new Element(m[1])]));
  const dialogs = Object.values(ui).filter(el => el.tag === 'dialog');
  const document = {
    body:new Element('body'), createElement:tag => {
      const el = new Element(tag);
      if (tag === 'dialog') dialogs.push(el);
      return el;
    },
    createElementNS:(_,tag) => new Element(tag),
    getElementById:id => ui[id], addEventListener(name,fn){this['on'+name]=fn;},
    querySelector:() => null,
    querySelectorAll:q => q === 'dialog' ? dialogs : q === 'dialog[open]' ? dialogs.filter(el => el.open) : []
  };
  const requests = [];
  const thread = {id:'a',rootId:'r',dir:'',source:'desktop',revision:'revA',status:'idle',messages:[],progress:'最近进度',syncedAt:Date.now()};
  const state = {roots:[{id:'r',primary:true,name:'Test'}],threads:[thread],activeIds:[],limit:3,ready:true,draftScope:scope};
  const fetch = async (path,opts) => {
    const body=opts.body && JSON.parse(opts.body);
    requests.push({path,body});
    const result = (data,status=200) => ({ok:status<400,status,json:async () => structuredClone(data)});
    const response = route?.({path,body,state,thread,result});
    if (response) return response;
    if (path === '/api/session') return result({authenticated:true});
    if (path === '/api/state') return result(state);
    if (path === '/api/thread?id=a') return result(thread);
    throw Error('Unexpected mock request');
  };
  const browser = {
    document,location:{hash:'',search,href:'https://localhost/'},navigator:{userAgent:'iPhone'},
    window:{addEventListener(name,fn){this['on'+name]=fn;},setTimeout() {},clearTimeout() {},...windowProps},
    requestAnimationFrame:callback => callback(),setTimeout() {},clearTimeout() {},confirm:()=>confirm,
    sessionStorage:storage,localStorage:local,URL,URLSearchParams,AbortController,Blob,File,fetch,crypto:webcrypto,
    Option:class {constructor(text,value) {this.text=text;this.value=value;}}
  };
  const context = vm.createContext(browser);
  const run = src => vm.runInContext(src,context);
  run(asset('voice.js'));
  if (transfer) run(asset('transfer.js'));
  run(asset('app.js'));
  const type=text=>{ui.prompt.value=text;ui.prompt.oninput();};
  const send=()=>ui.compose.onsubmit({preventDefault(){}});
  return {ui,requests,run,type,send,storage,state,thread,browser};
}
