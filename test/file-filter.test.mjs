import test from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

test('文件类型、名称和大小组合筛选不修改分页数据',async()=>{
  const p=mockPage();await settle();
  const rows=[['a10.txt',60],['a2.TXT',80],['pic.HEIC',20],['.hidden',0],['b.tsx',120],['a1.txt',0,true]]
    .map(([name,size,isDir=false])=>({name,size,isDir}));
  p.browser.rows=rows;
  const names=(k,sort='default',q='')=>p.run('matchingFiles(rows,"'+q+'","'+k+'","'+sort+'").map(r=>r.name).join("|")');
  assert.equal(names('any','name','A'),'a1.txt|a2.TXT|a10.txt');
  assert.equal(names('doc','size'),'a2.TXT|a10.txt');
  assert.equal(names('image'),'pic.HEIC');
  assert.equal(names('code'),'b.tsx');
  assert.equal(names('other'),'.hidden');
  assert.equal(names('folder'),'a1.txt');
  assert.equal(rows[0].name,'a10.txt');
});
test('切换目录和关闭文件页清空查找内容以及缓存',async()=>{
  const p=mockPage({route:({path,result})=>path.startsWith('/api/browse?')?result({entries:[{isDir:true,name:'Demo',path:'Demo'}]}):null});
  await settle();
  p.ui.project.onclick();await settle();
  p.ui.fileQuery.value='missing';p.ui.fileQuery.oninput();
  assert.equal(p.ui.entries.children.length,0);
  p.run('goTo("Demo")');await settle();
  assert.equal(p.ui.fileQuery.value,'');
  assert.equal(p.ui.entries.children.length,1);
  p.ui.browser.close();
  assert.equal(p.run('loadedEntries.length'),0);
});
