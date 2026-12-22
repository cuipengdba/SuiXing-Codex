'use strict';
(async()=>{
  const key=location.hash.slice(1);if(!key)return;
  history.replaceState(null,'','/');
  const status=document.getElementById('status');
  const instructions=document.getElementById('instructions');
  instructions.hidden=true;
  status.textContent='正在连接本机…';
  try{
    const r=await fetch('/unlock',{method:'POST',headers:{'X-Panel':'1','Content-Type':'application/json'},body:JSON.stringify({key}),cache:'no-store',redirect:'error'});
    if(!r.ok)throw Error();
    location.replace('/');
  }catch{
    status.textContent='控制台暂时无法打开，启动链接可能已过期。请重新启动随行Codex。';
    instructions.hidden=false;
  }
})();
