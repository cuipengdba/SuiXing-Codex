import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

async function open() {
  const p = mockPage({route:({path,state,result}) => {
    if (path.startsWith('/api/thread?')) return result(state.threads.find(t => path.endsWith('=' + t.id)));
  }});
  p.thread.title = '检查修改';
  p.thread.status = 'approval';
  p.state.roots.push({id:'s',name:'第二项目'});
  p.state.threads.push(
    {id:'b',rootId:'s',title:'执行指令',status:'running'},
    {id:'c',rootId:'s',title:'另一端',status:'idle',desktopBusy:true},
    {id:'d',rootId:'s',title:'异常退出',status:'error'},
    {id:'e',rootId:'s',title:'已完成',status:'idle'},
    {id:'f',rootId:'hidden',title:'未授权',status:'running'}
  );
  p.state.queue = [
    {id:'x',rootId:'r',title:'挂起',status:'paused'},
    {id:'y',rootId:'s',title:'等待',status:'waiting',conflict:'目录占用'},
    {id:'z',rootId:'s',title:'暂未发送',status:'failed',error:'需核对'},
    {id:'q',rootId:'s',title:'已交付',status:'sent'},
    {id:'p',rootId:'hidden',title:'未授权',status:'failed'}
  ];
  await settle();
  const {ui} = p;
  ui.queueToggle.onclick();
  ui.openBoard.onclick();
  assert(!ui.queueSheet.open && ui.taskBoard.open);
  const filter = group => ui.boardFilters.children.find(el => el.dataset.group === group).onclick();
  const counts = () => ui.boardFilters.children.map(el => Number(el.children[0].textContent));
  const rows = () => ui.boardRows.children.filter(el => el.className === 'boardTask');
  const titles = () => rows().map(row => row.children[1].children[0].textContent);
  return {...p,filter,counts,rows,titles};
}

test('总览按项目和状态统计，只显示授权内待处理或失败的任务，跳转不提交审批',async () => {
  const {ui,counts,filter,titles,rows,requests,run} = await open();
  assert.deepEqual(counts(),[7,1,2,2,2]);
  assert.deepEqual(titles(),['检查修改','执行指令','另一端','挂起','等待','异常退出','暂未发送']);
  ui.boardRoot.value = 's'; ui.boardRoot.onchange();
  assert.deepEqual(counts(),[5,0,2,1,2]);
  filter('approval'); assert.deepEqual(titles(),[]);
  filter('failed'); assert.deepEqual(titles(),['异常退出','暂未发送']);
  filter('running'); rows()[0].onclick();
  await settle();
  assert.equal(run('selected'),'b');
  assert(!ui.taskBoard.open);
  assert(!requests.some(r => r.body));
});

test('点选排队任务只定位队列行，状态更新后旧按钮无效，不自动交付或重试',async () => {
  const {ui,rows,filter,titles,state,run,requests} = await open();
  filter('waiting');
  const stale = rows()[0];
  state.queue[0].status = 'sent';
  state.queue[1].status = 'running';
  await run('refresh()');
  stale.onclick();
  assert(ui.taskBoard.open);
  assert.deepEqual(titles(),['等待']);
  assert.equal(rows()[0].children[0].textContent,'交付中');
  rows()[0].onclick();
  assert(ui.queueSheet.open && !ui.taskBoard.open);
  const target = ui.queueRows.children.filter(el => el.classList.contains('queueTarget'));
  assert.equal(target.length,1);
  assert.equal(target[0].dataset.queueId,'y');
  assert(!requests.some(r => r.body));
});

test('总览断线标注并禁用，重连后沿用筛选，撤权和退出清空内容及旧导航',async () => {
  for (const action of ['revoke','logout']) {
    const {ui,rows,filter,state,browser,run,requests} = await open();
    filter('approval');
    browser.window.onoffline();
    assert.match(ui.boardHint.textContent,/断开/);
    assert(rows()[0].disabled);
    rows()[0].onclick();
    assert(ui.taskBoard.open);
    await run('refresh()');
    assert.equal(rows().length,1);
    const old = rows()[0];
    assert(!old.disabled);
    if (action === 'logout') run("authorizeView('login')");
    else {
      state.roots.shift();
      await run('refresh()');
    }
    old.onclick();
    assert(!ui.taskBoard.open);
    assert.equal(run('board'),null);
    assert.equal(run('selected'),null);
    assert.equal(ui.boardHint.textContent,'');
    for (const el of [ui.boardRoot,ui.boardRows,ui.boardFilters]) assert.equal(el.childElementCount,0);
    assert(!requests.some(r => r.body));
  }
});
