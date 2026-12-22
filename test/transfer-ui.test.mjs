import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mockPage,settle} from './mobile-page.mjs';

function transport(p) {
  const pending=[];
  p.browser.XMLHttpRequest = class {
    upload={};
    open(method,path){this.path=path;}
    setRequestHeader(){}
    send(file){this.file=file;pending.push(this);}
    abort(){this.aborted=true;this.onabort();this.onloadend();}
    progress(loaded){this.upload.onprogress({lengthComputable:true,loaded,total:this.file.size});}
    finish(status) {
      this.status=status;
      this.response=status===200?{size:this.file.size,name:this.file.name,path:'手机上传/'+this.file.name}:{error:'网络中断'};
      this.onload();this.onloadend();
    }
  };
  return pending;
}
function openModal(p) {
  return p.browser.document.body.children.find(el=>el.tag==='dialog' && el.open);
}
function upload(p) {
  const task=p.run("uploadFiles([new File(['1234'],'one.txt'),new File(['5678'],'two.txt')])");
  const box=openModal(p).children[1];
  assert.match(box.children[0].textContent,/手机上传/);
  return {task,agree:()=>box.children.at(-1).onclick()};
}

test('上传前先确认，显示逐个进度，只重试失败文件，发送不含上传中或失败附件',async()=>{
  const p=mockPage({transfer:true});await settle();
  const requests=transport(p);
  p.type('看这两个文件');
  const canceled=upload(p);openModal(p).close();await canceled.task;
  assert.equal(requests.length,0);
  const {task,agree}=upload(p);
  assert.equal(requests.length,0);
  agree();await settle();
  assert.equal(requests.length,1);
  requests[0].progress(2);assert.equal(p.ui.attachments.children[0].children[2].textContent,'50%');
  assert(p.ui.send.disabled);
  requests[0].finish(200);await settle();
  requests[1].finish(500);await task;
  assert(p.ui.send.disabled);
  const retry=p.ui.attachments.children[1].children.find(el=>el.textContent==='重试');
  const retried=retry.onclick();
  assert.equal(requests.length,3);assert.equal(requests[2].file.name,'two.txt');
  requests[2].finish(200);await retried;
  assert(!p.ui.send.disabled);
  const data=JSON.parse(p.storage.getItem('sx.drafts.v2'));
  assert.deepEqual(data.entries[0].files.map(f=>f.path),['手机上传/one.txt','手机上传/two.txt']);
});

test('项目撤权中断上传、清理本地引用并跳过待传文件',async()=>{
  const p=mockPage({transfer:true});await settle();
  const requests=transport(p);
  const {task,agree}=upload(p);
  agree();await settle();
  p.state.roots=[];
  await p.run('refresh()');await task;await settle();
  assert(requests[0].aborted);
  assert.equal(requests.length,1);
  assert.equal(p.ui.attachments.children.length,0);
  assert(!p.storage.getItem('sx.drafts.v2').includes('one.txt'));
});

test('文件预览以文字显示，下载校验不通过不提供保存，正确内容准备本机下载',async()=>{
  const bytes=new TextEncoder().encode('demo');
  let digest='',mismatch=true;
  const p=mockPage({transfer:true,search:'?thread=a',route:({path,result})=>{
    if (path==='/api/inspect?id=artifact') return result({kind:'text',name:'demo.txt',text:'<b>demo</b>',size:4,sha256:digest});
    if (path==='https://localhost/api/file?id=artifact') return {ok:true,arrayBuffer:async()=>mismatch?new ArrayBuffer(4):bytes.buffer};
  }});
  p.thread.files=[{id:'artifact',name:'demo.txt',size:4}];await settle();
  digest=await p.browser.SxTransfer.hash(bytes);
  const link=p.ui.files.children[0];
  link.onclick({preventDefault(){}});await settle();
  const box=openModal(p).children[1], action=box.children.at(-1);
  assert.equal(box.children.find(n=>n.tag==='pre').textContent,'<b>demo</b>');
  await action.onclick();
  assert.equal(box.children.at(-1).tag,'button');
  assert.match(box.children.find(n=>n.className==='tip').textContent,/校验未通过/);
  mismatch=false;await action.onclick();
  assert.equal(box.children.at(-1).download,'demo.txt');
  assert.match(box.children.at(-1).href,/^blob:/);
  openModal(p).close();
});

test('不支持 HEIC 解码时保留原文件，拒绝默默丢弃',async()=>{
  const p=mockPage({transfer:true});await settle();
  p.browser.Image=class {decode(){throw Error('unsupported');}};
  const input=new File(['example'],'test.heic');
  const result=await p.browser.SxTransfer.convert(input);
  assert.equal(result,input);
  assert.match(p.ui.toast.textContent,/保留原图/);
});
