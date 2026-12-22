import http from 'node:http';
import {messages,entries,createWorkerFixture} from '../ios/mobile-cases.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'../..');
const file=Buffer.from('Android attachment');
const thread={id:'sample',title:'示例',status:'idle',updatedAt:Date.now(),source:'phone',rootId:'default',dir:'',workspace:'Demo'};
const worker=createWorkerFixture(thread);
const shared={authenticated:true,ready:true,workspace:'Demo',name:'Demo',computer:false};
let sent=null,attempts=0,receipts=0;
http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1:38247');
  const key=url.pathname, json=(v,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(v))};
  res.setHeader('Cache-Control','no-store');
  if(key==='/api/session')return json(shared);
  if(['/fixture-worker','/api/answer','/api/diff','/api/search','/api/source'].includes(key))return json(await worker.request(key,req));
  if(key==='/api/state')return json({...shared,...worker.state(sent),draftScope:'demo',models:[{id:'example',name:'示例模型',efforts:['low','high']}],
    limit:3,roots:[{id:'default',name:'示例',path:'Demo',primary:true,desktop:true}],queue:[],serverTime:Date.now()});
  if(key==='/fixture-handoff')return json(worker.handoff.control(req));
  if(key==='/api/send'&&worker.handoff.active){
    const {data,status}=await worker.handoff.send(req);
    return json(data,status);
  }
  if(key==='/api/send'){
    let body='';for await(const chunk of req)body+=chunk;
    sent=JSON.parse(body);attempts++;
    // Simulate an interrupted response after the service has accepted the command.
    res.writeHead(200,{'Content-Type':'application/json'});return res.end('{');
  }
  if(key==='/api/receipt'&&sent?.requestId&&url.searchParams.get('requestId')===sent.requestId){
    receipts++;return json({requestId:sent.requestId,id:thread.id,status:'accepted',acceptedAt:Date.now()});
  }
  if(key==='/api/thread')return json({...thread,revision:'revision',syncedAt:Date.now(),control:{mode:'ready',canSend:true},...worker.detail(),
    messages,files:[{id:'demo',name:'demo.txt',size:file.length}],...worker.handoff.detail(req)});
  if(key==='/favicon.ico'){res.writeHead(204);return res.end()}
  if(key==='/api/browse')return json({entries,nextOffset:null});
  if(key==='/mobile-cases.mjs'){
    res.setHeader('Content-Type','text/javascript; charset=utf-8');
    return res.end(fs.readFileSync(path.join(root,'test','ios','mobile-cases.mjs')));
  }
  if(key==='/api/inspect')return json({name:'demo.txt',text:file.toString(),kind:'text',sha256:createHash('sha256').update(file).digest('hex'),size:file.length});
  if(key==='/api/file')return res.end(file);
  if(key==='/counts')return json({attempts,receipts});
  const name=key==='/'?'index.html':key.slice(1);
  const type={'.css':'text/css','.js':'text/javascript','.html':'text/html','.png':'image/png','.webmanifest':'application/manifest+json'}[path.extname(name)];
  if(type&&/^[\w.-]+$/.test(name)){
    const base=name==='smoke.js'?import.meta.dirname:path.join(root,name.startsWith('icon-')||name==='manifest.webmanifest'?'public':'public-v2');
    const full=path.join(base,name);
    if(fs.existsSync(full)){
      res.setHeader('Content-Type',type+'; charset=utf-8');
      if(name==='index.html')return res.end(fs.readFileSync(full,'utf8').replace('</body>','<script defer src="/smoke.js"></script></body>'));
      return res.end(fs.readFileSync(full));
    }
  }
  res.writeHead(404);res.end();
}).listen(38247,'127.0.0.1');
