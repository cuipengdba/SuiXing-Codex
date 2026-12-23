// Local Codex PermissionRequest entry point. No CLI arguments contain a
// command, credentials or a decision. Empty stdout delegates to Codex.
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {createInterface} from 'node:readline';

const link='approval-link.json';
const token=()=>randomBytes(32).toString('hex');
const line=(s,o)=>s.write(JSON.stringify(o)+'\n');
const next=async stream=>{
  const v=await stream.next();
  if(v.done||v.value.length>100000)throw Error();
  return JSON.parse(v.value);
};
function lines(socket){
  let total=0;
  socket.on('error',()=>socket.destroy());
  socket.on('data',buf=>{total+=buf.length;if(total>120000)socket.destroy()});
  const input=createInterface({input:socket,crlfDelay:Infinity});
  input.on('error',()=>input.close());
  socket.on('close',()=>input.close());
  return input[Symbol.asyncIterator]();
}

export async function listenApproval(store,broker){
  return listenLocal(store,broker,link,98000);
}
export async function listenLocal(store,broker,link,wait){
  const file=path.join(store,link), client=token(), server=token();
  const sockets=new Set();
  const listener=net.createServer(socket=>{
    const signal=new AbortController(),stream=lines(socket);
    sockets.add(socket);
    socket.setTimeout(3000,()=>socket.destroy());
    socket.once('close',()=>{sockets.delete(socket);signal.abort()});
    (async()=>{
      if((await next(stream)).client!==client)return;
      line(socket,{server});
      const request=await next(stream);
      socket.setTimeout(wait);
      const deliver=async allow=>{
        if(socket.destroyed)return false;
        const receipt=token();
        socket.setTimeout(3000);
        line(socket,{allow,receipt});
        try{return (await next(stream)).receipt===receipt}catch{return false}
      };
      await broker.receive(request,signal.signal,deliver);
    })().catch(()=>{}).finally(()=>socket.destroy());
  });
  listener.maxConnections=16;
  await new Promise((ok,bad)=>{
    listener.once('error',bad);
    listener.listen(0,'127.0.0.1',()=>{listener.off('error',bad);ok()});
  });
  const port=listener.address().port;
  const tmp=file+'.'+token()+'.part';
  try{
    fs.writeFileSync(tmp,JSON.stringify({port,client,server}),{mode:0o600,flag:'wx'});
    fs.renameSync(tmp,file);
  }catch(e){listener.close();throw e}
  listener.unref();
  return {close(){
    try{if(JSON.parse(fs.readFileSync(file,'utf8')).client===client)fs.unlinkSync(file)}catch{}
    for(const s of sockets)s.destroy();
    listener.close();
  }};
}

export async function exchange(link,request,wait,respond,signal){
  const store=path.join(process.env.LOCALAPPDATA,'SuixingCodexCommunity-v01');
  const f=path.join(store,link),stat=fs.lstatSync(f);
  if(!stat.isFile()||stat.nlink!==1||stat.size>500||path.relative(f,fs.realpathSync.native(f)))return;
  const {port,client,server}=JSON.parse(fs.readFileSync(f,'utf8'));
  if(!Number.isInteger(port)||port<1||port>65535||![client,server].every(s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)))return;
  if(signal?.aborted)return;
  const socket=net.createConnection({port,host:'127.0.0.1'}),stream=lines(socket);
  const stop=()=>socket.destroy();
  signal?.addEventListener('abort',stop,{once:true});
  socket.setTimeout(3000,()=>socket.destroy());
  try{
    line(socket,{client});
    if((await next(stream)).server!==server)return;
    socket.setTimeout(wait);
    line(socket,request);
    const {allow,receipt}=await next(stream);
    if(signal?.aborted||typeof receipt!=='string'||!/^[a-f0-9]{64}$/.test(receipt)||
       !await respond(allow))return;
    socket.end(JSON.stringify({receipt})+'\n');
    return true;
  }catch{socket.destroy()}
  finally{signal?.removeEventListener('abort',stop);if(!socket.writableEnded)socket.destroy()}
}
export async function readHook(){
  const data=[];let length=0;
  for await(const chunk of process.stdin){
    length+=chunk.length;if(length>95000)return;
    data.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(data)));
}
async function run(){
  const request=await readHook();
  if(request?.hook_event_name!=='PermissionRequest')return;
  await exchange(link,request,99000,async allow=>{
    if(typeof allow!=='boolean')return false;
    const decision=allow?{behavior:'allow'}:{behavior:'deny',message:'用户已在随行Codex拒绝本次操作。'};
    const reply={hookSpecificOutput:{hookEventName:'PermissionRequest',decision}};
    await new Promise((ok,bad)=>process.stdout.write(JSON.stringify(reply)+'\n',err=>err?bad(err):ok()));
    return true;
  });
}
if(process.argv[2]==='--permission-request'&&process.argv[1]&&
    path.relative(fileURLToPath(import.meta.url),process.argv[1])===''){
  try{await run()}catch{}
}
