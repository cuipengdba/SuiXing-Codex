import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle,fakeStorage} from './mobile-page.mjs';

const key = 'sx.appearance.v1';
const submit = ui => ui.displayPreferences.onsubmit({preventDefault(){}});
function system(dark) {
  const media = {
    matches:dark, addEventListener(name,handler){ this[name] = handler; },
    set(value){ this.matches=value;this.change(); }
  };
  return {media,windowProps:{matchMedia:query=>query.includes('prefers-color-scheme')?media:{matches:false}}};
}
function prefs(page) {
  const {document} = page.browser;
  const {theme,messageSize,messageSpacing} = (document.documentElement || document.body).dataset;
  return [theme,messageSize,messageSpacing];
}
test('默认跟随系统，实时试用深浅色、字号与行距，取消后还原',async()=>{
  const {media,windowProps} = system(true);
  const p = mockPage({windowProps});
  const {ui} = p;
  await settle();
  assert.deepEqual(prefs(p),['dark','17','normal']);
  media.set(false);
  assert.deepEqual(prefs(p),['light','17','normal']);
  ui.history.onclick();
  ui.displaySettings.onclick();
  assert(!ui.drawer.open && ui.displayOptions.open);
  assert.equal(ui.displaySystem.getAttribute('aria-pressed'),'true');
  ui.displayDark.onclick();
  ui.displaySize.value='21';ui.displaySize.onchange();
  ui.displaySpacing.value='relaxed';ui.displaySpacing.onchange();
  media.set(false);
  assert.deepEqual(prefs(p),['dark','21','relaxed']);
  assert.equal(p.browser.localStorage.getItem(key),null);
  ui.displayOptions.close();
  assert.deepEqual(prefs(p),['light','17','normal']);
});
test('保存只写枚举偏好，跨刷新恢复，恢复默认后重新响应系统深色',async()=>{
  const local=fakeStorage();
  const {media,windowProps} = system(true);
  const p=mockPage({local,windowProps});
  await settle();
  const {ui}=p;
  p.type('模拟私人内容');
  const before=p.requests.length;
  ui.displaySettings.onclick();
  ui.displayLight.onclick();
  ui.displaySize.value='19';ui.displaySize.onchange();
  ui.displaySpacing.value='compact';ui.displaySpacing.onchange();
  submit(ui);
  assert(!ui.displayOptions.open);
  assert.deepEqual(prefs(p),['light','19','compact']);
  assert.deepEqual(JSON.parse(local.getItem(key)),{theme:'light',size:'19',spacing:'compact'});
  assert.equal(p.requests.length,before);
  assert.equal(ui.prompt.value,'模拟私人内容');
  const q=mockPage({local,windowProps});
  await settle();
  assert.deepEqual(prefs(q),['light','19','compact']);
  q.ui.displaySettings.onclick();
  assert.equal(q.ui.displaySize.value,'19');
  assert.equal(q.ui.displayLight.getAttribute('aria-pressed'),'true');
  q.ui.displayReset.onclick();
  assert.deepEqual(prefs(q),['dark','17','normal']);
  submit(q.ui);
  media.set(false);
  assert.deepEqual(prefs(q),['light','17','normal']);
  assert.deepEqual(JSON.parse(local.getItem(key)),{theme:'system',size:'17',spacing:'normal'});
});
test('损坏数据或非枚举值回退到默认选项',async()=>{
  const local=fakeStorage();
  for (const raw of ['{','null',JSON.stringify({theme:'__proto__',size:21,spacing:'invalid'})]){
    local.setItem(key,raw);
    const p=mockPage({local});
    await settle();
    assert.deepEqual(prefs(p),['light','17','normal']);
  }
});
test('浏览器拒绝存储时仍可使用，提示仅本页生效',async()=>{
  const blocked=()=>{ throw Error('Storage disabled'); };
  const p=mockPage({local:{getItem:blocked,setItem:blocked,removeItem:blocked}});
  const {ui}=p;
  await settle();
  ui.displaySettings.onclick();
  ui.displayDark.onclick();
  submit(ui);
  assert.match(ui.toast.textContent,/仅在本页/);
  assert.deepEqual(prefs(p),['dark','17','normal']);
  ui.displaySettings.onclick();
  assert.equal(ui.displayDark.getAttribute('aria-pressed'),'true');
  ui.displayReset.onclick();
  ui.displayOptions.close();
  assert.deepEqual(prefs(p),['dark','17','normal']);
});
