'use strict';
// All preview text stays in text nodes. Neither office XML nor HTML is embedded.
globalThis.SxTransfer=(()=>{
  function modal(title){
    const dlg=make('dialog','sheet transfer'), bar=make('div','sxBar'),box=make('div','sxPreview');
    const close=make('button','sxLink','关闭');
    close.type='button';close.onclick=()=>dlg.close();
    bar.append(make('h2','',title),close);dlg.append(bar,box);document.body.append(dlg);
    const urls=[];
    dlg.addEventListener('close',()=>{
      if(dlg.contains($('toast')))document.body.append($('toast'));
      urls.forEach(u=>URL.revokeObjectURL(u));dlg.remove();
    },{once:true});
    dlg.showModal();
    return {dlg,box,link:b=>{const url=URL.createObjectURL(b);urls.push(url);return url}};
  }
  async function hash(data){
    const bytes=await crypto.subtle.digest('SHA-256',data);
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  }
  const photo=/\.(?:png|jpe?g|gif|webp|avif|heic|heif)$/i;
  function confirmFiles(files,where){
    return new Promise(resolve=>{
      const {dlg,box,link}=modal('上传前确认');
      let agreed=false;
      box.append(make('p','','文件会保存到 '+where+' / 手机上传。移除附件不会删除电脑文件。'));
      for(const file of files){
        const row=make('div','sxBar');
        if(photo.test(file.name)&&file.size<=12*1024*1024){
          const thumb=make('img','sxThumb');thumb.alt='';thumb.src=link(file);thumb.onerror=()=>thumb.remove();row.append(thumb);
        }
        row.append(make('span','',file.name),make('small','',bytes(file.size)));box.append(row);
      }
      const heic=files.some(f=>/\.hei[cf]$/i.test(f.name));
      const opt=make('input');opt.type='checkbox';
      if(heic){
        const label=make('label','sxBar');label.append(opt,make('span','','尝试将 HEIC 转为 JPEG 方便识图。如浏览器不支持，将保留原文件。'));box.append(label);
      }
      const btn=make('button','sxPrimary','确认上传 '+files.length+' 个文件');
      btn.onclick=()=>{agreed=true;dlg.close()};
      box.append(btn);
      dlg.addEventListener('close',()=>resolve(agreed?{convert:heic&&opt.checked}:null),{once:true});
    });
  }
  async function convert(file){
    if(!/\.hei[cf]$/i.test(file.name))return file;
    const img=new Image(),url=URL.createObjectURL(file);
    try{
      img.src=url;await img.decode();
      if(!img.naturalWidth||!img.naturalHeight)throw Error();
      const factor=Math.min(1,3072/Math.max(img.naturalWidth,img.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(img.naturalWidth*factor));canvas.height=Math.max(1,Math.round(img.naturalHeight*factor));
      canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
      const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',.91));
      if(!blob)throw Error();
      return new File([blob],file.name.replace(/\.hei[cf]$/i,'.jpg'),{type:'image/jpeg'});
    }catch{toast('浏览器无法转为 JPEG，已保留原图。');return file}
    finally{URL.revokeObjectURL(url)}
  }
  function upload(path,file,progress,signal){
    return new Promise((resolve,reject)=>{
      const req=new XMLHttpRequest();
      if(signal?.aborted)return reject(Error('传输已取消。'));
      const abort=()=>req.abort();
      signal?.addEventListener('abort',abort,{once:true});
      req.onloadend=()=>signal?.removeEventListener('abort',abort);
      req.open('POST','/api/'+path);
      req.setRequestHeader('X-Panel','1');req.setRequestHeader('Content-Type','application/octet-stream');
      req.responseType='json';req.timeout=240000;
      req.upload.onprogress=e=>{if(e.lengthComputable)progress(Math.min(99,Math.floor(100*e.loaded/e.total)))};
      req.ontimeout=req.onerror=req.onabort=()=>reject(Error('传输中断，请检查电脑目录后重试。'));
      req.onload=()=>{
        if(req.status===200&&req.response?.path&&req.response?.size===file.size)return resolve(req.response);
        reject(Object.assign(Error(req.response?.error||'传输未完成。'),{status:req.status}));
      };
      req.send(file);
    });
  }
  async function view(href){
    const {dlg,box,link}=modal('文件预览');
    const scope=screen;
    const status=make('p','tip','正在核对文件…');box.append(status);
    const stop=new AbortController();
    dlg.addEventListener('close',()=>stop.abort(),{once:true});
    try{
      const url=new URL(href,location.href);
      const info=await api('inspect?'+url.searchParams.toString());
      if(!dlg.open||scope!==screen)return;
      box.prepend(make('strong','',info.name+' · '+bytes(info.size)));
      if(info.text)box.append(make('pre','sxText',info.text));
      else if(info.kind!=='photo')box.append(make('p','tip','该格式或文件大小仅支持摘要预览。'));
      box.append(make('small','sxHash','SHA-256 '+info.sha256));
      const rootId=url.searchParams.get('rootId'), path=url.searchParams.get('path');
      if (info.kind==='text'&&info.size<=524288&&path&&canReadSource(rootId,path)) {
        const read=make('button','sxLink','按行阅读'+(snapshot.readOnly?'':'与引用'));
        read.onclick=()=>{if (dlg.open&&scope===screen) openSourceReader(rootId,path,1,info.sha256);};
        box.append(read);
      }
      const action=make('button','sxPrimary','校验并准备下载');
      const load=async()=>{
        action.disabled=true;status.textContent='正在下载和核对 SHA-256…';
        try{
          const res=await fetch(url.href,{credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'X-Panel':'1'},signal:stop.signal});
          if(res.status===401){dlg.close();return notifyError(Object.assign(Error(),{status:401}))}
          if(!res.ok)throw Error('没有读取权限或文件已变动。');
          const data=await res.arrayBuffer();
          if(data.byteLength!==info.size||await hash(data)!==info.sha256)throw Error('校验未通过，请关闭并重新预览。');
          if(!dlg.open||scope!==screen)return;
          const blob=new Blob([data],{type:'application/octet-stream'});
          if(info.kind==='photo'){
            const image=make('img','sxPhoto');image.alt='此浏览器无法显示缩略图，可保存后查看。';image.src=link(blob);box.prepend(image);
          }
          const save=make('a','sxPrimary','保存到本机');save.href=link(blob);save.download=info.name;
          action.replaceWith(save);status.textContent='已核对文件长度和 SHA-256。';
        }catch(e){status.textContent=e.name==='AbortError'?'已取消':e.message;action.disabled=false}
      };
      status.textContent='摘要仅供预览，请核对文件来源。';action.onclick=load;box.append(action);
      if(info.kind==='photo')await load();
    }catch(e){if(dlg.open)status.textContent=e.message;if(e.status===401)notifyError(e)}
  }
  function attach(a){
    a.onclick=e=>{e.preventDefault();view(a.href)};
    a.setAttribute('aria-label','预览并校验下载 '+a.download);
  }
  return {upload,convert,confirmFiles,attach,hash};
})();
