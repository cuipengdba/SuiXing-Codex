import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

function png(w=800,h=1200,animated=false){
  const b=Buffer.alloc(50);
  b.write('89504e470d0a1a0a0000000d49484452','hex');
  b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);
  b.write(animated?'acTL':'IDAT',37);
  return new File([b],'example.png',{type:'image/png'});
}
async function page(){
  const p=mockPage({transfer:true});await settle();
  p.type('原草稿');
  const {ui,browser}=p;
  const calls=[],pngBlob=()=>new Blob(['flattened'],{type:'image/png'});
  const noop=()=>{},ctx=new Proxy({},{get:()=>noop});
  const element=browser.document.createElement;
  browser.document.createElement=tag=>Object.assign(element(tag),{getContext:()=>ctx});
  browser.createImageBitmap=async()=>({width:800,height:1200,close:noop});
  Object.assign(ui.markCanvas,{getContext:()=>ctx,setPointerCapture:noop,
    getBoundingClientRect:()=>({left:10,top:30,width:200,height:300}),
    toBlob:f=>f(pngBlob())});
  browser.SxTransfer.upload=async(path,file)=>{
    calls.push({path,file});
    return {path:'手机上传/copy.png',name:file.name};
  };
  ui.markInput.click=noop;
  const open=async(file=png())=>{
    ui.add.onclick();ui.markImage.onclick();ui.markInput.files=[file];await ui.markInput.onchange();
  };
  const event=(x,y)=>({clientX:x,clientY:y,pointerId:1,button:0});
  const mark=(x=60,y=105)=>{
    ui.markCanvas.onpointerdown(event(60,105));
    ui.markCanvas.onpointerup(event(x,y));
  };
  return {...p,open,calls,mark,event,pngBlob};
}
test('标注过滤文件类型、动画、过大尺寸及体积，解码前拒绝',async()=>{
  const p=await page();let reads=0;
  p.browser.createImageBitmap=()=>{reads++;throw Error('unexpected decode');};
  for(const file of [png(8193,200),png(6000,3000),png(800,1200,true),
    new File(['fake'],'example.svg',{type:'image/png'}),new File([png()],'bad.gif',{type:'image/gif'}),
    {size:12*1024*1024+1}]){
    await p.open(file);assert.ok(!p.ui.markSheet.open);
    assert.match(p.ui.toast.textContent,/请选|截图不能/);
  }
  assert.equal(reads,0);assert.equal(p.calls.length,0);
});
test('标注坐标按画布缩放，取消拖动不留框，撤销保留前一条说明，取消不修改草稿',async()=>{
  const p=await page(),u=p.ui;
  await p.open();
  assert.ok(u.markApply.disabled);
  p.mark();u.markMemo.value='点的说明';u.markMemo.oninput();
  assert.equal(p.run('marking.marks[0].x'),200);
  assert.equal(p.run('marking.marks[0].y'),300);
  u.markCanvas.onpointerdown(p.event(14,33));u.markCanvas.onpointercancel(p.event(120,230));
  assert.equal(p.run('marking.marks.length'),1);
  p.mark(215,430);
  assert.equal(p.run('marking.marks[1].width'),600);
  assert.equal(p.run('marking.marks[1].height'),900);
  u.markUndo.onclick();assert.equal(u.markMemo.value,'点的说明');
  for(let i=0;i<10;i++)p.mark();
  assert.equal(p.run('marking.marks.length'),8);
  u.markClear.onclick();assert.ok(u.markApply.disabled);p.mark();
  u.cancelMarks.onclick();
  assert.equal(u.markCanvas.width,1);assert.equal(u.markMemo.value,'');
  assert.equal(p.calls.length,0);assert.equal(u.prompt.value,'原草稿');
});
test('明确确认后只上传标注副本，说明按编号写入当前草稿，重复点击不重复上传',async()=>{
  const p=await page(),u=p.ui;
  await p.open();p.mark();
  u.markMemo.value='第一处';u.markMemo.oninput();
  p.mark(155,166);u.markMemo.value='第二处';u.markMemo.oninput();
  assert.equal(p.calls.length,0);
  assert.ok(!p.storage.getItem('sx.drafts.v2').includes('第一处'));
  await Promise.all([u.markApply.onclick(),u.markApply.onclick()]);
  assert.equal(p.calls.length,1);
  assert.match(p.calls[0].path,/upload\?rootId=r&dir=&name=/);
  assert.equal(await p.calls[0].file.text(),'flattened');
  assert.equal(p.calls[0].file.type,'image/png');
  assert.notEqual(p.calls[0].file.name,'example.png');
  assert.match(u.prompt.value,/^原草稿\n截图标注（.*）\n1\. 第一处\n2\. 第二处$/);
  assert.equal(p.run('draft().files[0].path'),'手机上传/copy.png');
  assert.ok(!p.requests.some(req=>req.body));
});
test('撤权或切换对话时作废延迟生成的图片，清空临时画布和说明',async()=>{
  for(const cause of ['revoke','switch','cancel']){
    const p=await page(),u=p.ui;await p.open();p.mark();
    u.markMemo.value='未上传';u.markMemo.oninput();
    let done;u.markCanvas.toBlob=f=>{done=f;};
    const action=u.markApply.onclick();
    if(cause==='revoke'){p.state.roots=[];p.state.threads=[];await p.run('refresh()');}
    else if(cause==='switch')p.run("switchTo('a')");
    else u.markSheet.close();
    done(p.pngBlob());await action;await settle();
    assert.equal(p.calls.length,0);
    assert.equal(p.run('marking'),null);
    assert.equal(u.markMemo.value,'');assert.equal(u.markCanvas.width,1);
    assert.ok(!p.storage.getItem('sx.drafts.v2')?.includes('未上传'));
  }
});
test('只读、上传占用、附件已满、草稿过长及断网时禁止提交标注',async()=>{
  for(const block of ['snapshot.readOnly=true','draft().files=[{uploading:true}]','draft().files=Array(8).fill({path:"a"})']){
    const p=await page();p.run(block+';controls()');assert.ok(p.ui.markImage.disabled);
    await p.open();assert.ok(!p.ui.markSheet.open);
  }
  const p=await page(),u=p.ui;p.type('x'.repeat(16000));await p.open();p.mark();
  await u.markApply.onclick();assert.match(u.toast.textContent,/16000/);
  p.run('online=false;controls()');assert.ok(u.markApply.disabled);assert.equal(p.calls.length,0);
});
test('授权拒绝上传后不遗留孤立说明',async()=>{
  const p=await page();
  p.browser.SxTransfer.upload=async()=>{throw Object.assign(Error('denied'),{status:403});};
  await p.open();p.mark();await p.ui.markApply.onclick();await settle();
  assert.equal(p.ui.prompt.value,'原草稿');assert.equal(p.run('draft().files.length'),0);
});
