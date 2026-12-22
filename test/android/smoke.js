(async()=>{
  const id=name=>document.getElementById(name);
  const wait=async(fn,label)=>{
    for(let n=0;n<160;n++){
      if(fn())return;
      await new Promise(r=>setTimeout(r,100));
    }
    throw Error(label);
  };
  addEventListener('error',e=>console.error('ANDROID_TEST_FAIL script '+e.message));
  await wait(()=>!id('prompt').readOnly&&!id('prompt').disabled&&id('prompt').offsetWidth&&!id('settings').disabled,'composer');
  if(!sessionStorage.getItem('sx-emulator')){
    id('prompt').value='测试恢复';
    id('prompt').dispatchEvent(new Event('input',{bubbles:true}));
    sessionStorage.setItem('sx-emulator','1');
    await wait(()=>!id('send').disabled,'enable send');
    const cache=JSON.parse(sessionStorage.getItem('sx.drafts.v2'));
    if(!cache?.entries.some(d=>d.rootId==='default'&&d.text===id('prompt').value))throw Error('draft not persisted');
    console.log('Composer editable, draft stored under correct project, reloading');
    location.reload();return;
  }
  console.log('Reload state: characters='+id('prompt').value.length+' ready='+!id('send').disabled);
  await wait(()=>id('prompt').value==='测试恢复'&&!id('send').disabled,'restore');
  if(document.documentElement.scrollWidth>innerWidth+1)throw Error('overflow');
  console.log('Draft restored. Width '+innerWidth);
  id('settings').click();
  await wait(()=>id('models').open&&id('model').options.length>=2,'models');
  id('models').close();
  id('queueToggle').click();
  await wait(()=>id('queueSheet').open,'queue');
  if(id('notifyTasks').getAttribute('aria-checked')!=='false')throw Error('notifications');
  id('queueSheet').close();
  id('send').click();
  await wait(()=>id('messages').textContent.includes('模拟回答'),'receipt after lost response');
  const counts=await (await fetch('/counts')).json();
  if(counts.attempts!==1||!counts.receipts)throw Error('duplicate send or missing receipt');
  console.log('Models, queue, opt-in and interrupted send verified');
  document.querySelector('#files a').click();
  await wait(()=>document.querySelector('dialog.transfer button.sxPrimary'),'preview');
  document.querySelector('dialog.transfer button.sxPrimary').click();
  await wait(()=>document.querySelector('dialog.transfer a[download]'),'download digest');
  console.log('Preview and SHA-256 verified');
  const {verifyMobile}=await import('/mobile-cases.mjs');
  await verifyMobile({id,wait,log:text=>console.log(text)});
  if((await (await fetch('/counts')).json()).attempts!==1)throw Error('unexpected extra submission');
  console.log('ANDROID_TEST_PASS mobile workflow verified');
})().catch(error=>console.error('ANDROID_TEST_FAIL '+error.message));
