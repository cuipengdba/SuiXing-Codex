import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

async function setup(route) {
  const page = mockPage({search:'?thread=a',route});
  page.thread.messages = [
    {role:'user',text:'检查 Demo'},
    {role:'assistant',text:'## Demo\n\n**完成** [a.*b]'},
    {role:'status',text:'内部 Demo'},
    {role:'error',text:'断线 Demo'},
    {role:'user',text:'继续'},
  ];
  page.thread.olderCursor = 'old';
  await settle();
  page.ui.findToggle.onclick();
  page.find = value => { page.ui.findText.value=value; page.ui.findText.oninput(); };
  return page;
}
test('本地按条搜索，忽略状态和错误，导航环绕且不改动消息和草稿',async()=>{
  const {ui,requests,thread,find,type,storage} = await setup();
  type('未发送');
  const count = requests.length;
  const source = ui.messages.children[1].sourceText;
  assert(!ui.findBar.hidden);
  find('demo');
  assert.equal(ui.findCount.textContent,'2 / 2 条');
  assert.equal(ui.messages.children[1].dataset.found,'true');
  ui.findPrev.onclick();
  assert.equal(ui.messages.children[1].dataset.found,undefined);
  assert.equal(ui.messages.children[0].dataset.found,'true');
  ui.findPrev.onclick();
  assert.equal(ui.findCount.textContent,'2 / 2 条');
  ui.findNext.onclick();
  assert.equal(ui.findCount.textContent,'1 / 2 条');
  find('[a.*b]');
  assert.equal(ui.findCount.textContent,'1 / 1 条');
  assert.equal(ui.messages.children[1].sourceText,source);
  assert.equal(thread.messages[1].text,source);
  assert(!storage.getItem('sx.drafts.v2').includes('[a.*b]'));
  find('missing');
  assert(ui.findPrev.disabled && ui.findNext.disabled);
  assert.match(ui.findCount.textContent,/没有/);
  ui.findClear.onclick();
  assert.equal(ui.findText.value,'');
  ui.findClose.onclick();
  assert.equal(ui.prompt.value,'未发送');
  assert(ui.findBar.hidden);
  assert.equal(requests.length,count);
});
test('空关键词可按提问导航，手动加载早期记录后保留当前位置，支持键盘操作',async()=>{
  const {ui,find,run} = await setup(({path,result})=>{
    if (path==='/api/earlier?id=a&cursor=old') return result({messages:[{role:'user',text:'Demo 早期'}]});
  });
  ui.findQuestions.onclick();
  assert.equal(ui.findCount.textContent,'2 / 2 条');
  assert.equal(ui.messages.children[4].dataset.found,'true');
  await ui.earlier.onclick();
  assert.equal(ui.findCount.textContent,'3 / 3 条');
  assert.equal(ui.messages.children[4].dataset.found,'true');
  find('DEMO');
  assert.equal(ui.findCount.textContent,'2 / 2 条');
  const press = (key,isComposing=false)=>ui.findText.onkeydown({key,isComposing,preventDefault(){}});
  press('Enter',true);
  assert.equal(ui.findCount.textContent,'2 / 2 条');
  press('Enter');
  assert.equal(ui.older.children[0].dataset.found,'true');
  press('Escape');
  assert.equal(ui.older.children[0].dataset.found,undefined);
  assert.equal(run('findState'),null);
  assert(ui.findBar.hidden);
});
test('回答更新时移除旧匹配，出现新审批时退出查找',async()=>{
  const {ui,run,thread,find} = await setup();
  find('完成');
  const hit = ui.messages.children[1];
  assert.equal(hit.dataset.found,'true');
  thread.messages[1].text='已更新';
  await run('refresh()');
  assert.equal(hit.dataset.found,undefined);
  assert(ui.findNext.disabled);
  thread.approval={id:'test-check',kind:'file',expires:Date.now()+60000};
  thread.control={mode:'local',canApprove:true};
  await run('refresh()');
  assert(ui.findBar.hidden && !ui.approval.hidden);
  assert.equal(ui.findText.value,'');
});
test('切换对话、收回项目或设备失效时清空关键词、高亮和导航状态',async()=>{
  for (const action of ['switch','revoke','unauthorized']) {
    let denied=false;
    const {ui,state,find,run} = await setup(({path,result})=>{
      if (denied && path==='/api/state') return result({},401);
    });
    find('Demo');
    const hit = ui.messages.children[1];
    assert.equal(hit.dataset.found,'true');
    if (action==='switch') run('switchTo(null)');
    else {
      if (action==='revoke') { state.roots=[]; state.threads=[]; }
      else denied=true;
      await run('refresh()');
    }
    assert.equal(run('findState'),null);
    assert.equal(ui.findText.value,'');
    assert.equal(ui.findCount.textContent,'');
    assert.equal(hit.dataset.found,undefined);
    assert(ui.findBar.hidden);
  }
});
