import test from 'node:test';
import assert from 'node:assert/strict';
import {DevicePolicy,DeviceAudit,assignRoots} from '../device-policy.mjs';
import path from 'node:path';

const status=n=>e=>e.httpStatus===n;
function sample(roots,pc=false){
  const device={id:'demo',roots};
  const ids=['default','other','restricted','sub'];
  const folders=['demo','demo-2','demo/private','demo/private/area'];
  const spaces={list:()=>ids.map((id,i)=>({id,path:path.resolve(folders[i])}))};
  const threads=ids.map(rootId=>({id:'t-'+rootId,rootId,title:rootId+' simulated task'}));
  const jobs={root:path.resolve('demo'),find:id=>threads.find(t=>t.id===id),
    catalog:{refresh:async()=>{},locate:()=>threads[2]}};
  const policy=new DevicePolicy(spaces,jobs,device,pc);
  const state=()=>policy.state({threads,queue:threads,roots:spaces.list(),activeIds:threads.map(t=>t.id),activeId:threads[0].id,workspace:jobs.root});
  return {policy,device,threads,state,spaces};
}

test('device access applies to thread metadata, active IDs, attachments, search, queue and home path',async()=>{
  const {policy,threads,state}=sample(['other']);
  const visible=state();
  assert.equal(visible.workspace,'');
  assert.equal(visible.activeId,'t-other');
  assert.deepEqual(visible.activeIds,['t-other']);
  assert.deepEqual(visible.threads,[threads[1]]);
  assert.deepEqual(visible.queue,[threads[1]]);
  assert.deepEqual(policy.desktop({threads}).threads,[threads[1]]);
  assert.deepEqual(policy.queue(threads),[threads[1]]);
  assert.equal(policy.can(threads[1]),true);
  assert.equal(policy.can(threads[2]),false);
  assert.equal(policy.send({id:'t-other'}).id,'t-other');
  assert.equal(policy.root('other'),'other');
  assert.throws(()=>policy.send({}),status(403));
  assert.throws(()=>policy.send({rootId:'other',id:'t-restricted'}),status(404));
  assert.throws(()=>policy.thread('t-default'),status(404));
  assert.throws(()=>policy.thread('not-found'),status(404));
  await assert.rejects(policy.open('desk-'+'00000000-0000-4000-8000-000000000000'),status(404));
});

test('a missing nested grant locks broader workspaces but not peers with similar names',()=>{
  const one=sample(['other','default','restricted']);
  assert.deepEqual(one.state().roots.map(r=>r.id),['other']);
  assert.throws(()=>one.policy.root('default'),status(403));
  const two=sample(['other','restricted','sub']);
  assert.deepEqual(two.state().roots.map(r=>r.id),['other','restricted','sub']);
  assert.deepEqual(sample(['sub']).state().roots.map(r=>r.id),['sub']);
  assert.deepEqual(sample([]).state().roots,[]);
  assert.equal(sample(undefined).state().roots.length,4);
  assert.equal(sample([],true).state().roots.length,4);
  assert.equal(sample('other').state().roots.length,0);
});

test('scope changes invalidate in-flight requests and invalid selections never alter a grant',()=>{
  const {device,policy,spaces,state}=sample(['other']);
  assert.throws(()=>assignRoots(device,['absent'],spaces),status(400));
  assert.equal(policy.current(),true);
  assert.deepEqual(assignRoots(device,['sub','sub'],spaces),['sub']);
  assert.equal(policy.current(),false);
  assert.deepEqual(state().threads,[]);
  assert.throws(()=>policy.root('other'),status(403));
  assert.throws(()=>policy.root('sub'),status(403));
  assert.equal(new DevicePolicy(spaces,{},device).root('sub'),'sub');
  assignRoots(device,['other'],spaces);
  assert.equal(policy.current(),false);
  assert.equal(new DevicePolicy(spaces,{},device).root('other'),'other');
});

test('desktop relay is opt-in, requires a writable grant and cannot extend nested project access',()=>{
  const spaces={list:()=>[
    {id:'default',path:path.resolve('demo'),desktop:true},
    {id:'child',path:path.resolve('demo/private'),desktop:true},
    {id:'local',path:path.resolve('demo-local'),desktop:false}
  ]};
  const d={id:'demo',roots:['default','local']};
  const legacy=new DevicePolicy(spaces,{},d);
  assert.equal(legacy.desktopRelay,false);
  assignRoots(d,d.roots,spaces,false,0,true);
  const phone=new DevicePolicy(spaces,{},d);
  assert(!legacy.current());
  assert(phone.desktopRelay);
  assert(!phone.canRelay({rootId:'default'}));
  assert(!phone.canRelay({rootId:'child'}));
  assert(!phone.canRelay({rootId:'local'}));
  assert.throws(()=>assignRoots(d,['child'],spaces,true,1,true),status(400));
  assert.throws(()=>assignRoots(d,['child'],spaces,false,1,'yes'),status(400));
  assert(phone.current());
  assignRoots(d,['child'],spaces,false,1,true);
  const granted=new DevicePolicy(spaces,{},d);
  assert(granted.canRelay({rootId:'child'}));
  const viewer=new DevicePolicy(spaces,{}, {...d,readOnly:true});
  assert(!viewer.desktopRelay&&!viewer.canRelay({rootId:'child'}));
  assert(new DevicePolicy(spaces,{},d,true).canRelay({rootId:'default'}));
  assignRoots(d,['child'],spaces);
  assert(!granted.canRelay({rootId:'child'}));
  assert.equal(d.desktopRelay,false);
});

test('desktop approvals require a separate live phone grant and a visible desktop root',()=>{
  const spaces={list:()=>[
    {id:'main',path:path.resolve('demo'),desktop:true},
    {id:'child',path:path.resolve('demo/private'),desktop:true},
    {id:'local',path:path.resolve('local'),desktop:false}
  ]};
  const d={id:'phone',pending:false,roots:['child','local']};
  const policy=(device=d,pc=false)=>new DevicePolicy(spaces,{},device,pc);
  const thread={rootId:'child',source:'desktop'};
  const state=p=>p.state({threads:[thread],roots:spaces.list()}).desktopApproval;
  assignRoots(d,d.roots,spaces,false,0,true);
  assert(!policy().canDesktopApprove(thread));assert.equal(state(policy()),false);
  for(const [ids,readOnly,relay,approval] of [
    [d.roots,false,true,'true'],[d.roots,false,false,true],[d.roots,true,true,true],
    [['main'],false,true,true],[['local'],false,true,true],[[],false,true,true]
  ]) assert.throws(()=>assignRoots(d,ids,spaces,readOnly,1,relay,approval),status(400));
  assert.equal(d.scopeVersion,1);
  assignRoots(d,d.roots,spaces,false,1,true,true);
  const granted=policy();
  assert(granted.canDesktopApprove(thread));assert.equal(state(granted),true);
  assert(!granted.canDesktopApprove({...thread,rootId:'main'}));
  assert(!granted.canDesktopApprove({...thread,rootId:'local'}));
  assert(!granted.canDesktopApprove({...thread,source:'phone'}));
  assert(!policy(d,true).canDesktopApprove(thread));assert.equal(state(policy(d,true)),false);
  for(const denied of [{pending:true},{readOnly:true},{desktopRelay:false},{expires:1},{desktopApproval:1}]){
    assert(!policy({...d,...denied}).canDesktopApprove(thread));
  }
  assignRoots(d,d.roots,spaces,false,2,true);
  assert(!granted.canDesktopApprove(thread));assert(!state(granted));
  assert(policy().canRelay(thread));assert(!policy().canDesktopApprove(thread));
  assignRoots(d,d.roots,spaces,false,3,true,true);
  assert(!granted.canDesktopApprove(thread));
  const fresh=policy();assert(fresh.canDesktopApprove(thread));
  d.desktopApproval=false;
  assert(!fresh.current());assert(!fresh.canDesktopApprove(thread));
});

test('read-only previews are isolated from the device record, other devices, other generations and changed grants',()=>{
  const {device,spaces}=sample(['other']);
  const jobs={catalog:{generation:1}};
  assignRoots(device,['other'],spaces,true);
  const viewer=new DevicePolicy(spaces,jobs,device);
  viewer.views.set('private-row',{rootId:'other'});
  assert.equal(JSON.stringify(device).includes('private-row'),false);
  assert.equal(new DevicePolicy(spaces,jobs,device).views.get('private-row').rootId,'other');
  assert.equal(new DevicePolicy(spaces,jobs,{...device}).views.size,0);
  assert.throws(()=>viewer.send({rootId:'other'}),status(403));
  jobs.catalog.generation++;
  const refreshed=new DevicePolicy(spaces,jobs,device);
  assert.equal(refreshed.views.size,0);
  refreshed.views.set('private-row',{rootId:'other'});
  assignRoots(device,['other'],spaces,false);
  assert.equal(refreshed.current(),false);
  assert.equal(new DevicePolicy(spaces,jobs,device).views,undefined);
  assignRoots(device,['other'],spaces,true);
  assert.equal(new DevicePolicy(spaces,jobs,device).views.size,0);
  const pc=new DevicePolicy(spaces,jobs,device,true);
  assert.equal(pc.readOnly,false);
  assert.equal(pc.send({rootId:'other'}),'other');
});

test('device audit is bounded and stores only coarse event metadata',()=>{
  const audit=new DeviceAudit();
  const d={device:'iPhone',agent:'ignored',name:'ignored',ip:'ignored',roots:['ignored']};
  for(let i=0;i<102;i++)audit.record('allow',d,i);
  audit.record('not-an-action',d,9);
  audit.record('scope',{device:'ignored'},'ignored');
  const records=audit.list();
  assert.equal(records.length,100);
  assert.equal(records[1].device,'iPhone');
  assert.equal(records[1].count,101);
  assert.equal(JSON.stringify(records).includes('ignored'),false);
  assert.deepEqual(Object.keys(records[0]).sort(),['action','at','count','device']);
  records[0].device='injected';
  assert.equal(audit.list()[0].device,'浏览器');
})

test('removing direct send permission also hides the previous delivery status and check time',()=>{
  const control={mode:'waiting',desktopDelivery:'received',desktopStage:'answering',desktopCheckedAt:12345,note:'private receipt'};
  const {policy}=sample(['other']);
  const filtered=policy.threadResult({rootId:'other',control}).control;
  for(const field of ['desktopDelivery','desktopStage','desktopCheckedAt'])assert(!(field in filtered));
  assert.notEqual(filtered.note,control.note);
});
