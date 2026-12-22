// Run only against the disposable loopback fixture. No microphone, actual
// file picker, OS notification permission or speech output is requested.
window.iosExtras = async ({id,wait,log}) => {
  const check = (condition,label) => { if (!condition) throw Error(label); };
  const update = (name,value,event='input') => {
    id(name).value=value;
    id(name).dispatchEvent(new Event(event,{bubbles:true}));
  };
  const fits = (el,label) => {
    const box=el.getBoundingClientRect();
    check(box.width>0 && box.left>=-1 && box.right<=innerWidth+1 &&
      el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth+1,
      label+' horizontal layout');
  };
  const preview=document.querySelector('dialog.transfer[open]');
  if (preview) {
    fits(preview,'preview');
    preview.querySelector('.sxLink').click();
    await wait(()=>!preview.isConnected,'close preview');
  }
  await wait(()=>!id('prompt').readOnly && !id('add').disabled,'ready after receipt');
  const draft='保留草稿，一会儿继续';
  update('prompt',draft);
  id('queueToggle').click();
  await wait(()=>id('queueSheet').open && !id('enqueue').disabled,'queue enabled');
  fits(id('queueSheet'),'queue');
  check(id('enqueueDraft').textContent.includes(draft),'queue draft missing');
  id('queueSheet').querySelector('[data-dismiss]').click();
  check(!id('queueSheet').open && id('prompt').value===draft,'queue cancel');
  await log('Queue preview and dismissal preserved the draft');

  id('history').click();
  await wait(()=>id('threads').querySelector('.editThread'),'recent thread');
  fits(id('drawer'),'history');
  id('threads').querySelector('.editThread').click();
  const title='模拟器收藏示例';
  update('nickname',title);
  if (id('togglePin').getAttribute('aria-pressed')!=='true') id('togglePin').click();
  id('threadEdit').querySelector('.primary').click();
  id('pinnedOnly').click();
  update('filterRoot','default','change');
  check(id('filterRoot').value==='default','project filter');
  update('query','no-match-fixture');
  check(!id('threads').querySelector('.thread'),'negative search');
  update('query','收藏示例');
  check(id('threads').querySelector('.thread')?.textContent.includes(title),'pinned alias');

  id('voiceSettings').click();
  fits(id('voiceOptions'),'voice settings');
  check(id('autoRead').getAttribute('aria-checked')==='false','unexpected auto-read');
  update('pace','1.5','change');
  id('voicePreferences').querySelector('.primary').click();
  id('history').click();
  id('voiceSettings').click();
  check(id('pace').value==='1.5','voice rate did not persist');
  id('voiceOptions').querySelector('[data-dismiss]').click();
  await log('Project filter, alias search, pin and voice rate verified without audio');

  id('new').click();
  check(id('prompt').value==='','draft leaked into new thread');
  id('history').click();
  await wait(()=>id('threads').querySelector('.thread'),'return to recent');
  id('threads').querySelector('.thread').click();
  await wait(()=>!id('prompt').readOnly && !id('add').disabled && id('prompt').value===draft,'return draft');
  check(id('title').textContent===title,'alias after switching');
  id('add').click();
  const files=new DataTransfer();
  files.items.add(new File(['example'],'example.txt',{type:'text/plain'}));
  id('uploadInput').files=files.files;
  id('uploadInput').dispatchEvent(new Event('change',{bubbles:true}));
  const dialog=()=>document.querySelector('dialog.transfer[open]');
  await wait(()=>dialog()?.textContent.includes('example.txt'),'upload confirmation');
  fits(dialog(),'file confirmation');
  dialog().querySelector('.sxLink').click();
  await wait(()=>!document.querySelector('dialog.transfer'),'cancel upload');
  check(!id('attachments').childElementCount && id('prompt').value===draft,'cancelled attachment');
  update('prompt','');
  fits(id('chat'),'chat');
  await log('Conversation switch, synthetic file selection, cancelled upload and narrow layout verified');
};
