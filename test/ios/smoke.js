(async()=>{
  const log=async text=>{
    const res=await fetch('/result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})});
    if(!res.ok)throw Error('test report');
  };
  try{
    const id=name=>document.getElementById(name);
    const wait=async(fn,label)=>{
      for(let n=0;n<200;n++){
        if(fn())return;
        await new Promise(r=>setTimeout(r,100));
      }
      throw Error(label);
    };
    addEventListener('error',e=>log('IOS_TEST_FAIL script '+e.message));
    await log('Display '+window.screen.width+'x'+window.screen.height+' DPR '+devicePixelRatio+', viewport '+innerWidth+'x'+innerHeight);
    if(window.screen.width!==393||window.screen.height!==852||devicePixelRatio!==3)throw Error('unexpected simulator display');
    if(!sessionStorage.getItem('sx-emulator')){
      await wait(()=>id('code').offsetWidth&&!id('code').disabled&&!id('pair').disabled,'pairing form');
      id('code').value='000000000001';
      id('code').dispatchEvent(new Event('input',{bubbles:true}));
      id('pair').click();
      await wait(()=>id('digits').textContent.replace(/\s/g,'')==='3141','pairing check digits');
      await fetch('/approve-fixture',{method:'POST'});
      await log('Synthetic pairing form and four-digit confirmation verified');
    }
    await wait(()=>!id('prompt').readOnly&&!id('prompt').disabled&&id('prompt').offsetWidth&&!id('settings').disabled,'composer');
    if(!sessionStorage.getItem('sx-emulator')){
      id('prompt').value='测试恢复';
      id('prompt').dispatchEvent(new Event('input',{bubbles:true}));
      sessionStorage.setItem('sx-emulator','1');
      await wait(()=>!id('send').disabled,'enable send');
      const cache=JSON.parse(sessionStorage.getItem('sx.drafts.v2'));
      if(!cache?.entries.some(d=>d.rootId==='default'&&d.text===id('prompt').value))throw Error('draft not persisted');
      await log('Draft stored under the correct project');
      location.reload();return;
    }
    await wait(()=>id('prompt').value==='测试恢复'&&!id('send').disabled,'restore');
    if(document.documentElement.scrollWidth>innerWidth+1)throw Error('overflow');
    id('settings').click();
    await wait(()=>id('models').open&&id('model').options.length>=2,'models');
    id('model').value='example';id('model').dispatchEvent(new Event('change',{bubbles:true}));
    id('effort').value='high';
    id('preferences').requestSubmit();
    await wait(()=>!id('models').open,'model confirmation');
    id('queueToggle').click();
    await wait(()=>id('queueSheet').open,'queue');
    if(id('notifyTasks').getAttribute('aria-checked')!=='false')throw Error('notifications');
    id('queueSheet').close();
    id('send').click();
    await wait(()=>id('messages').textContent.includes('模拟回答'),'receipt after lost response');
    const counts=await (await fetch('/counts')).json();
    if(counts.attempts!==1||!counts.receipts||counts.model!=='example'||counts.effort!=='high')throw Error('duplicate send, missing receipt or wrong model');
    await log('Restore, model and effort, queue, opt-in and interrupted send verified');
    document.querySelector('#files a').click();
    await wait(()=>document.querySelector('dialog.transfer button.sxPrimary'),'preview');
    document.querySelector('dialog.transfer button.sxPrimary').click();
    await wait(()=>document.querySelector('dialog.transfer a[download]'),'download digest');
    await log('Preview and SHA-256 verified');
    await window.iosExtras({id,wait,log});
    const {verifyMobile}=await import('/mobile-cases.mjs');
    await verifyMobile({id,wait,log});
    if((await (await fetch('/counts')).json()).attempts!==1)throw Error('unexpected extra submission');
    await log('IOS_TEST_PASS iPhone 14 Pro Safari');
  }catch(e){await log('IOS_TEST_FAIL '+e.message)}
})();
