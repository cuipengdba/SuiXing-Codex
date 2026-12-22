import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';
const models=[{id:'one',name:'模型甲',efforts:['high']},{id:'two',name:'模型乙',efforts:['low']}];
function apply(p,id='',effort='',persist=true){
  const u=p.ui;
  u.settings.onclick();u.model.value=id;u.model.onchange();u.effort.value=effort;
  if(persist) u.saveDefault.onclick();
  u.preferences.onsubmit({preventDefault(){}});
}
test('项目模型仅显式记住，对话设置独立，换设备授权时重置',async()=>{
  const p=mockPage({search:'?thread=a'});p.state.models=models;await settle();
  apply(p,'one','high');apply(p,'two','low',false);
  assert.equal(p.run('draft().model'),'two');
  const q=mockPage({storage:p.storage});q.state.models=models;await settle();
  q.ui.new.onclick();await settle();
  assert.equal(q.run('draft().model+draft().effort'),'onehigh');
  assert.equal(q.run('projectDefault("other").model'),'');
  const other=mockPage({storage:p.storage,scope:'next'});other.state.models=models;await settle();
  assert.equal(other.run('projectModels.size'),0);
  apply(q);assert.equal(q.run('projectModels.size'),0);
});
test('失效偏好不会用于新对话，旧表单不可把偏好写到其他对话',async()=>{
  const p=mockPage({search:'?thread=a'});p.state.models=models;await settle();
  apply(p,'one','high');p.state.models=[models[1]];await p.run('refresh()');
  assert.equal(p.run('projectDefault("r").model'),'');
  assert.match(p.run('defaultLabel("r")'),/不可用/);
  p.ui.settings.onclick();p.ui.new.onclick();await settle();
  p.ui.preferences.onsubmit({preventDefault(){}});
  assert.equal(p.run('draft().model'),'');
  p.state.threads=[];p.state.roots=[];await p.run('refresh()');
  assert.equal(p.run('projectModels.size'),0);
});
