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
  // Inspect a bounded header before allocating decoded pixels. Skip animated
  // images to keep a single, predictable frame in the preview and the upload.
  function markSize(w,h){
    if(!Number.isInteger(w)||!Number.isInteger(h)||Math.min(w,h)<64||Math.max(w,h)>8192||w*h>16000000)
      throw Error('请选宽高 64 至 8192 像素、总计不超过 1600 万像素的截图。');
    const ratio=Math.min(1,2304/Math.max(w,h),Math.sqrt(4000000/(w*h)));
    return [Math.round(w*ratio),Math.round(h*ratio)];
  }
  async function checkScreenshot(file){
    if(file.size>12*1024*1024)throw Error('截图不能超过 12 MB。');
    const bytes=new Uint8Array(await file.slice(0,524288).arrayBuffer());
    const at=(i,s)=>i+s.length<=bytes.length&&[...s].every((c,j)=>c.charCodeAt(0)===bytes[i+j]);
    const view=new DataView(bytes.buffer);
    if(file.type==='image/png'&&at(0,'\x89PNG\r\n\x1a\n')&&at(8,'\0\0\0\rIHDR')){
      for(let i=8;i+8<=bytes.length;i+=12+view.getUint32(i)){
        if(at(i+4,'acTL'))break;
        if(at(i+4,'IDAT'))return markSize(view.getUint32(16),view.getUint32(20));
      }
    }
    if(file.type==='image/jpeg'&&at(0,'\xff\xd8')){
      let i=2;
      while(i+9<=bytes.length&&bytes[i++]===255){
        while(bytes[i]===255)i++;
        const tag=bytes[i++];
        if(i+7>bytes.length||tag===218||tag===217)break;
        const size=view.getUint16(i);
        if(size<2)break;
        if([192,193,194].includes(tag)&&size>=8)return markSize(view.getUint16(i+5),view.getUint16(i+3));
        i+=size;
      }
    }
    if(file.type==='image/webp'&&bytes.length>=30&&at(0,'RIFF')&&at(8,'WEBP')){
      if(at(12,'VP8 ')&&at(23,'\x9d\x01\x2a'))
        return markSize(view.getUint16(26,true)&16383,view.getUint16(28,true)&16383);
      if(at(12,'VP8L')&&bytes[20]===47){
        const size=view.getUint32(21,true);
        return markSize(1+(size&16383),1+((size>>>14)&16383));
      }
      if(at(12,'VP8X')&&!(bytes[20]&2)){
        const dim=i=>1+view.getUint16(i,true)+65536*bytes[i+2];
        return markSize(dim(24),dim(27));
      }
    }
    throw Error('请选择有效的静态 PNG、JPEG 或 WebP 图片。');
  }
  async function screenshot(file,signal){
    await checkScreenshot(file);
    if(signal.aborted)return;
    let bitmap,img,url;
    const stop=()=>img?.removeAttribute('src');
    try{
      if(typeof createImageBitmap==='function')bitmap=await createImageBitmap(file);
      else{
        img=new Image();url=URL.createObjectURL(file);
        signal.addEventListener('abort',stop,{once:true});
        img.src=url;await img.decode();
      }
      if(signal.aborted)return;
      const [w,h]=bitmap?markSize(bitmap.width,bitmap.height):markSize(img.naturalWidth,img.naturalHeight);
      const canvas=document.createElement('canvas');
      canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
      ctx.drawImage(bitmap||img,0,0,w,h);
      return canvas;
    }finally{
      signal.removeEventListener('abort',stop);
      bitmap?.close();
      stop();if(url)URL.revokeObjectURL(url);
    }
  }
  function paintMarks(canvas,base,marks){
    const ctx=canvas.getContext('2d'),w=base.width,h=base.height;
    ctx.drawImage(base,0,0);
    const r=Math.max(8,Math.round(Math.min(w,h)*.046)),line=Math.max(1,r*.13);
    ctx.lineJoin='round';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font='bold '+Math.round(r*1.3)+'px sans-serif';
    const red='#d3273e';
    marks.forEach(({x,y,width,height},i)=>{
      if(width&&height){
        ctx.strokeStyle='#fff';ctx.lineWidth=line*2;
        ctx.strokeRect(x,y,width,height);
        ctx.strokeStyle=red;ctx.lineWidth=line;
        ctx.strokeRect(x,y,width,height);
      }
      let cx=Math.max(r+line,Math.min(w-r-line,x)),cy=Math.max(r+line,Math.min(h-r-line,y));
      if(!width){
        // Offset the badge so the tap target remains visible under its tip.
        cx=x+(x>w/2?-1:1)*1.85*r;
        cy=y+(y>h/2?-1:1)*1.85*r;
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(cx,cy);
        ctx.lineWidth=line*3;ctx.strokeStyle='#fff';ctx.stroke();
        ctx.lineWidth=line*1.8;ctx.strokeStyle=red;ctx.stroke();
      }
      ctx.beginPath();ctx.arc(cx,cy,r,0,2*Math.PI);
      ctx.fillStyle=red;ctx.fill();
      ctx.lineWidth=line;ctx.strokeStyle='#fff';ctx.stroke();
      ctx.fillStyle='#fff';ctx.fillText(String(i+1),cx,cy);
    });
  }
  function drawMarks(canvas,m,valid,display,update){
    let start=null,pending=false;
    function point(e){
      const box=canvas.getBoundingClientRect();
      if(!box.width||!box.height)return;
      const pos=(p,side,n)=>Math.round(Math.min(1,Math.max(0,p/side))*n);
      return {x:pos(e.clientX-box.left,box.width,canvas.width),y:pos(e.clientY-box.top,box.height,canvas.height)};
    }
    function shape(e){
      const end=point(e);
      if(!end)return;
      const width=Math.abs(start.x-end.x),height=Math.abs(start.y-end.y);
      const min=Math.min(canvas.width,canvas.height)*.025;
      return width<min||height<min?{x:start.x,y:start.y}:
        {x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width,height};
    }
    canvas.onpointerdown=e=>{
      if(e.button!==0||e.isPrimary===false||start||!valid()||m.busy||m.marks.length>=8)return;
      const p=point(e);
      if(!p)return;
      try{canvas.setPointerCapture(e.pointerId);}catch{return;}
      start={...p,id:e.pointerId};
      m.dragging=true;update();
    };
    canvas.onpointermove=e=>{
      if(!start||e.pointerId!==start.id||pending)return;
      const original=start;
      pending=true;
      requestAnimationFrame(()=>{
        pending=false;
        if(!valid()||start!==original)return;
        const item=shape(e);
        if(item)paintMarks(canvas,m.base,[...m.marks,item]);
      });
    };
    const finish=(e,commit)=>{
      if(!start||e.pointerId!==start.id||!valid())return;
      const item=commit&&shape(e);
      start=null;m.dragging=false;
      if(item){m.marks.push({...item,memo:''});display();}
      else {paintMarks(canvas,m.base,m.marks);update();}
    };
    canvas.onpointerup=e=>finish(e,true);
    canvas.onpointercancel=canvas.onlostpointercapture=e=>finish(e,false);
    return ()=>{
      canvas.onpointerdown=canvas.onpointermove=canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=null;
      try{if(start)canvas.releasePointerCapture?.(start.id);}catch{}
      start=null;
    };
  }
  return {upload,convert,confirmFiles,attach,hash,screenshot,paintMarks,drawMarks};
})();
