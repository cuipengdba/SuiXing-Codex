import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('当前轮次的真实进度按文本显示，轮次结束、切换和撤权时移除',async()=>{
  const p=mockPage({search:'?thread=a'});
  const activity={plan:[{text:'检查 <demo>',status:'completed'},{text:'测试',status:'pending'}],
    usage:{used:430,capacity:2000},actions:[{status:'completed',type:'fileChange',files:2,durationMs:1200}]};
  Object.assign(p.thread,{status:'running',activity,control:{mode:'local'}});
  await settle();
  const {ui}=p;
  assert(!ui.liveActivity.hidden);
  assert.match(ui.liveHeading.textContent,/1\/2.*22%/);
  assert.equal(ui.liveSteps.children[0].children[1].textContent,'1. 检查 <demo>');
  assert.match(ui.liveTools.children[0].children[1].textContent,/更改文件.*2 项.*1.2 秒/);
  ui.liveActivity.open=true;
  activity.plan[1].status='completed';
  await p.run('refresh()');
  assert(ui.liveActivity.open);
  assert.match(ui.liveHeading.textContent,/2\/2/);
  p.thread.control.mode='other';
  await p.run('refresh()');
  assert(ui.liveActivity.hidden&&!ui.liveActivity.open);
  assert.equal(ui.liveSteps.childElementCount,0);
  assert.equal(ui.liveUsage.textContent,'');
  p.thread.control.mode='local';
  await p.run('refresh()');
  assert(!ui.liveActivity.hidden);
  ui.new.onclick();await settle();
  assert(ui.liveActivity.hidden&&!ui.liveActivity.open);
  assert.equal(ui.liveTools.childElementCount,0);
});
