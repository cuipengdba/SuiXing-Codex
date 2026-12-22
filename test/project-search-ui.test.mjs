import assert from 'node:assert/strict';
import test from 'node:test';
import {mockPage,settle} from './mobile-page.mjs';

const submit=ui=>ui.searchProjectForm.onsubmit({preventDefault(){}});
const rows={hits:[{name:'demo.txt',path:'src/demo.txt',line:3,excerpt:'<img> example',size:15}],files:1,limited:true};
test('directory search is explicit, scoped, text-only and leaves drafts untouched',async()=>{
  const page=mockPage({route:({path,result})=>{
    if (path.startsWith('/api/browse?')) return result({entries:[]});
    if (path==='/api/search') return result(rows);
  }});
  await settle();
  const {ui,requests}=page;
  page.run("draft().dir='src'");
  page.type('keep');
  ui.project.onclick();await settle();
  assert.equal(ui.deepSearch.hidden,false);
  ui.fileQuery.value='example';
  ui.deepSearch.onclick();
  assert.equal(ui.searchWord.value,'example');
  ui.matchText.onclick();
  await submit(ui);
  assert.deepEqual(requests.at(-1).body,{rootId:'r',dir:'src',word:'example',kind:'text',thread:null});
  const a=ui.searchRows.children[0];
  assert.match(a.href,/src%2Fdemo\.txt/);
  assert.equal(a.children[2].textContent,'<img> example');
  assert.match(ui.searchReport.textContent,/限制/);
  ui.searchWord.oninput();
  assert.equal(ui.searchRows.childElementCount,0);
  let blocked=false;
  a.onclick({preventDefault(){blocked=true;}});
  assert.ok(blocked);
  ui.projectSearch.close();
  await page.run("goTo('')");
  assert.equal(ui.deepSearch.hidden,true);
  ui.deepSearch.onclick();
  assert.equal(ui.projectSearch.open,false);
  assert.equal(ui.prompt.value,'keep');
});
test('losing access clears an open search and discards late results',async()=>{
  let resolve;
  const p=mockPage({route:({path,result})=>{
    if(path==='/api/search')return new Promise(done=>{resolve=()=>done(result(rows));});
  }});
  p.state.readOnly=true;
  await settle();
  p.run('openProjectSearch()');
  p.ui.searchWord.value='example';
  const work=submit(p.ui);
  p.state.roots=[];p.state.threads=[];
  await p.run('refresh()');
  resolve();await work;
  assert.equal(p.ui.projectSearch.open,false);
  assert.equal(p.ui.searchWord.value,'');
  assert.equal(p.ui.searchRows.childElementCount,0);
});

const sourceFixture=async({viewer=false,change=false,delay=false}={})=>{
  let resolve;
  const p=mockPage({transfer:true,route:({path,result,body})=>{
    if(path==='/api/search')return result({...rows,hits:[{...rows.hits[0],line:60,sha256:'version'}]});
    if(path==='/api/source'){
      if(body.to&&change)return result({error:'文件已改动'},409);
      if(body.to&&delay)return new Promise(done=>{resolve=()=>done(result({lines:['late']}));});
      if(body.to)return result({lines:['line 60','line 61']});
      const first=body.line>60?61:1;
      return result({first,sha256:'version',total:67,lines:Array.from({length:first===1?60:7},(_,i)=>'line '+(first+i))});
    }
  }});
  p.state.readOnly=viewer;
  await settle();
  p.run("draft().dir='src'");
  if (!viewer) p.type('review');
  p.run('openProjectSearch()');
  p.ui.searchWord.value='line';
  await submit(p.ui);
  await p.ui.searchRows.children[0].onclick({preventDefault(){}});
  return {...p,finish:()=>resolve()};
};
test('two line taps across page boundaries append exact text with relative path, without sending',async()=>{
  const {ui,requests}=await sourceFixture();
  assert.ok(ui.sourceReader.open);
  assert.equal(ui.lineJump.value,'60');
  assert.equal(ui.sourceLines.children[59].className,'lineTarget');
  const stale=ui.sourceLines.children[0].onclick;
  ui.sourceLines.children[59].onclick();
  await ui.lineNext.onclick();
  assert.equal(ui.lineJump.value,'61');
  stale();
  ui.sourceLines.children[0].onclick();
  assert.equal(ui.lineQuote.textContent,'引用 2 行到草稿');
  await ui.lineQuote.onclick();
  assert.equal(ui.prompt.value,'review\n引用 demo.txt:60-61\n> line 60\n> line 61');
  assert.equal(ui.sourceReader.open,false);
  assert.equal(ui.sourceLines.childElementCount,0);
  assert.equal(ui.lineHint.textContent,'');
  assert.equal(ui.projectSearch.open,false);
  assert.equal(requests.some(r=>r.path==='/api/send'),false);
  assert.deepEqual(requests.at(-1).body,{rootId:'r',dir:'src',path:'src/demo.txt',line:60,to:61,sha256:'version',thread:null});
});
test('viewer can jump and page through code but cannot quote it',async()=>{
  const {ui}=await sourceFixture({viewer:true});
  assert.ok(ui.lineActions.hidden);
  assert.equal(ui.sourceLines.children[0].tag,'div');
  ui.lineJump.value='64';
  await ui.lineForm.onsubmit({preventDefault(){}});
  assert.equal(ui.sourceLines.children[3].className,'lineTarget');
  await ui.linePrev.onclick();
  assert.equal(ui.lineJump.value,'1');
  await ui.lineQuote.onclick();
  assert.equal(ui.prompt.value,'');
});
test('source changes invalidate the selection and never overwrite a draft',async()=>{
  const {ui}=await sourceFixture({change:true});
  ui.sourceLines.children[59].onclick();
  await ui.lineQuote.onclick();
  assert.equal(ui.prompt.value,'review');
  assert.ok(ui.lineQuote.disabled);
  assert.match(ui.lineHint.textContent,/已改动/);
  assert.equal(ui.sourceLines.childElementCount,0);
});
test('revoked device cannot append a late quotation',async()=>{
  const p=await sourceFixture({delay:true});
  p.ui.sourceLines.children[59].onclick();
  const task=p.ui.lineQuote.onclick();
  p.state.roots=[];p.state.threads=[];
  await p.run('refresh()');
  p.finish();await task;
  assert.equal(p.ui.sourceReader.open,false);
  assert.equal(p.ui.sourceLines.childElementCount,0);
  assert.equal(p.ui.sourcePath.textContent,'');
  assert.equal(p.ui.prompt.value,'');
});
test('file preview also opens the numbered reader for ordinary text files',async()=>{
  const p=mockPage({transfer:true,route:({path,result})=>{
    if(path.startsWith('/api/browse?')) return result({entries:[{name:'a.txt',path:'a.txt',size:14}]});
    if(path.startsWith('/api/inspect?')) return result({name:'a.txt',size:14,text:'example',kind:'text',sha256:'version'});
    if(path==='/api/source') return result({first:1,sha256:'version',total:1,lines:['example']});
  }});
  await settle();p.ui.project.onclick();await settle();
  p.ui.entries.children[0].children[1].onclick({preventDefault(){}});await settle();
  const preview=p.browser.document.body.children.find(el=>el.tag==='dialog'&&el.open);
  preview.children[1].children.find(el=>el.textContent==='按行阅读与引用').onclick();
  await settle();
  assert.equal(p.ui.sourceReader.open,true);
  assert.equal(p.ui.sourceLines.children[0].children[1].textContent,'example');
});
