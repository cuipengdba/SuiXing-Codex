import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle,fakeStorage} from './mobile-page.mjs';

async function reader() {
  const local = fakeStorage(), spoken = [];
  const page = mockPage({local,search:'?thread=a',windowProps:{
    speechSynthesis:{
      speak(u) { spoken.push(u); },
      pause() {}, resume() {},
      cancel() { spoken.at(-1)?.onend(); }
    },
    SpeechSynthesisUtterance:class { constructor(text) { this.text = text; } }
  }});
  const text = Array.from({length:26},(_,i) => '演示句子' + (i+1) + '。').join('');
  page.thread.messages = [{role:'assistant',text}];
  await settle();
  const row = page.ui.messages.children[0];
  const pick = row.children.find(el => el.classList?.contains('voicePick'));
  return {...page,local,spoken,pick,read:row.reader};
}

test('长回答静音选段，分页跳播，再选段、前后切换及停止时同步界面',async () => {
  const {ui,spoken,pick,requests,local,storage} = await reader();
  pick.onclick();
  assert(ui.readChoices.open);
  assert.equal(spoken.length,0);
  assert.equal(ui.readLines.childElementCount,24);
  assert.equal(ui.readLines.children[0].getAttribute('aria-current'),'true');
  assert(ui.readBack.disabled);
  const stale = ui.readLines.children[2];
  ui.readMore.onclick();
  stale.onclick();
  assert.equal(spoken.length,0);
  assert.equal(ui.readLines.childElementCount,2);
  assert(ui.readMore.disabled);
  assert.equal(ui.readRange.textContent,'25–26 / 26');
  ui.readLines.children[0].onclick();
  assert.equal(ui.readChoices.open,false);
  assert.equal(ui.readLines.childElementCount,0);
  assert.equal(spoken.length,1);
  assert.equal(spoken[0].text,'演示句子25。');
  assert.equal(ui.readPosition.textContent,'朗读中 25/26');
  assert.equal(ui.readPreview.textContent,spoken[0].text);
  ui.readNext.onclick();
  assert(ui.readNext.disabled);
  ui.readPrev.onclick();
  assert.equal(spoken.length,3);
  ui.readPick.onclick();
  assert.equal(ui.readPosition.textContent,'已暂停 25/26');
  assert.equal(ui.readRange.textContent,'25–26 / 26');
  ui.readBack.onclick();
  ui.readLines.children[0].onclick();
  assert(ui.readPrev.disabled);
  assert.equal(spoken.at(-1).text,'演示句子1。');
  ui.readRate.value = '1.5'; ui.readRate.onchange();
  ui.stopReader.onclick();
  spoken.at(-1).onend();
  assert(ui.reader.hidden);
  assert.equal(ui.readPreview.textContent,'');
  assert.equal(ui.readPosition.textContent,'');
  assert.doesNotMatch(local.getItem('sx.speech'),/演示句子/);
  assert.doesNotMatch(storage.getItem('sx.drafts.v2') || '',/演示句子/);
  assert(!requests.some(r => r.body));
});

test('取消选段不会启动播放，已有朗读等待手动继续，后台不能点选播放',async () => {
  const {ui,spoken,pick,read,browser} = await reader();
  pick.onclick();
  const stale = ui.readLines.children[0];
  ui.readChoices.close();
  assert(ui.reader.hidden);
  assert.equal(ui.readLines.childElementCount,0);
  stale.onclick();
  assert.equal(spoken.length,0);
  read.onclick();
  spoken[0].onend();
  ui.readPick.onclick();
  assert.equal(ui.readLines.children[1].getAttribute('aria-current'),'true');
  browser.document.hidden = true;
  browser.document.onvisibilitychange();
  ui.readLines.children[3].onclick();
  assert.equal(spoken.length,2);
  ui.readChoices.close();
  browser.document.hidden = false;
  assert.equal(ui.readPosition.textContent,'从本句续听 2/26');
  ui.toggleReader.onclick();
  assert.equal(spoken[2].text,'演示句子2。');
});

test('选段中切换对话、撤销目录、退出授权均清空预览和列表，旧操作不能复播',async () => {
  for (const action of ['switch','revoke','logout']) {
    const {ui,state,run,read,spoken} = await reader();
    read.onclick();
    ui.readPick.onclick();
    const stale = ui.readLines.children[3];
    if (action === 'switch') ui.new.onclick();
    if (action === 'revoke') {
      state.roots = []; state.threads = [];
      await run('refresh()');
    }
    if (action === 'logout') run("authorizeView('login')");
    await settle();
    stale.onclick();
    spoken[0].onend();
    spoken[0].onerror({error:'interrupted'});
    assert.equal(spoken.length,1);
    assert(ui.reader.hidden);
    assert.equal(ui.readChoices.open,false);
    assert.equal(ui.readPreview.textContent,'');
    assert.equal(ui.readLines.childElementCount,0);
    assert.equal(ui.readRange.textContent,'');
    assert.equal(run('voice.state().source'),null);
    assert.equal(run('readChoice'),null);
  }
});
