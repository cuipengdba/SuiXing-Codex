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
