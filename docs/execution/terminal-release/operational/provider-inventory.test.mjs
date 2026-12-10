import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readCloudflareInventory,bindCloudflareSettlement,bindAllocationRecovery,bindCloudflareAllocation,bindCloudflareCleanup,readWorkerRoutes} from './provider-inventory.mjs';
const a='a'.repeat(32),v='00000000-0000-0000-0000-000000000001',d='00000000-0000-0000-0000-000000000002';
function fixture({drift=false,badPage=false,badVersion=false}={}){
 let hits=[],root='/accounts/'+a, paged={
  '/workers/workers':Array.from({length:5},(_,i)=>({id:String(i),name:'script-'+i,deployed_on:'confirmed'})),
  '/d1/database':[{uuid:'d1'}],'/workers/durable_objects/namespaces':[{id:'do'}],'/workers/domains':[]};
 let workerScans=0;
 const request=async x=>{
  assert.equal(x.method,'GET');assert.ok(x.path.startsWith(root));let p=x.path.slice(root.length);
  hits.push([p,x.query?.page??null]);
  if(p in paged){
   let rows=paged[p];const {page,per_page}=x.query;
   if(p==='/workers/workers'&&page===1)++workerScans;
   if(drift&&p==='/workers/workers'&&workerScans>1)rows=rows.slice(1);
   let result=rows.slice((page-1)*per_page,page*per_page);
   if(badPage&&p==='/workers/workers'&&page===2)result=[rows[0],...result.slice(1)];
   return {success:true,result,result_info:{page,per_page,count:result.length,total_count:rows.length}};
  }
  if(p.endsWith('/deployments'))return {success:true,result:{deployments:[{id:d,versions:[{version_id:v,percentage:100}]}]}};
  assert.ok(p.endsWith('/versions/'+v));
  return {success:true,result:{id:badVersion?d:v,resources:{bindings:[{name:'DB',type:'d1',id:'d1'}]}}};
 };
 return {run:()=>readCloudflareInventory({accountId:a,pageSize:2,request}),hits};
}
test('walks actual Cloudflare pagination envelope and reads every active version without writes',async()=>{
 const p=fixture(),t=await p.run();assert.equal(t.completeBindings,true);assert.equal(t.workers.length,5);
 assert.equal(t.active.length,5);assert.equal(t.active[4].versions[0].bindings[0].id,'d1');
 assert.deepEqual(p.hits.filter(([k])=>k==='/workers/workers').map(x=>x[1]),[1,2,3,1,2,3]);
});
test('refuses duplicate IDs, changed second observation and wrong active version readback',async()=>{
 for(const bad of [{badPage:true},{badVersion:true},{drift:true}])await assert.rejects(fixture(bad).run());
});

test('actual inventory boundary debits before each GET and refuses excess',async()=>{
 let calls=0,charges=0;await assert.rejects(readCloudflareInventory({accountId:a,request:async()=>{calls++;return {success:true,result:[],result_info:{page:1,per_page:30,count:0,total_count:0}}},readActive:false,operationContext:{account:k=>{assert.equal(k,'cloudflareApi');if(++charges>2)throw Error('budget exhausted')}}}),/budget exhausted/);
 assert.equal(calls,2);
});
test('settlement uses exact provider inventory and rejects unknown creation and wrong identity',async()=>{
 const id='SA-V2-LIVE-FIXTURE-ABC123',w='b'.repeat(32),pd='e'.repeat(32),d1='11111111-1111-1111-1111-111111111111',d2='22222222-2222-2222-2222-222222222222',wn='station-arena-isolated-567abc';
 const t={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,startedAt:1000,workerId:w,d1Id:d2,production:{accountId:a,workerId:pd,d1Id:d1,doId:'f'.repeat(32)},intent:{workerName:wn,d1Name:'station-arena-synthetic-567abc',transactionTag:id.toLowerCase()}};
 let rows={workers:[{id:pd,name:'station-arena-new'},{id:w,name:wn,created_on:new Date(1001).toISOString(),tags:[id.toLowerCase()],subdomain:{enabled:false,previews_enabled:false}}],d1:[{uuid:d1,name:'prod'},{uuid:d2,name:t.intent.d1Name,created_at:new Date(1001).toISOString()}],objects:[{id:t.production.doId,script:'station-arena-new'}],domains:[]},calls=0,debits=0;
 const request=async q=>{calls++;assert.equal(q.method,'GET');if(q.path.endsWith('/subdomain'))return {success:true,result:{enabled:false,previews_enabled:false}};const exactD1=q.path.match(/\/d1\/database\/([^/]+)$/);if(exactD1)return {success:true,result:rows.d1.find(x=>x.uuid===exactD1[1])};const key=q.path.endsWith('/workers/workers')?'workers':q.path.endsWith('/d1/database')?'d1':q.path.endsWith('/namespaces')?'objects':'domains',result=rows[key];return {success:true,result,result_info:{page:1,per_page:30,count:result.length,total_count:result.length}}};
 const v=bindCloudflareSettlement({request}),ctx={transaction:t,account:()=>debits++},op=port=>({transaction:id,operationId:port,port});
 assert.equal((await v.verifyMutation(op('stageWorker'),{workerId:w},ctx)).outcome,'APPLIED');
 assert.equal((await v.verifyMutation(op('stageDatabase'),{d1Id:d2},ctx)).settled,true);
 assert.equal((await v.verifyMutation(op('disableIngress'),{},ctx)).independent,true);
 await assert.rejects(v.verifyMutation(op('stageWorker'),{workerId:pd},ctx),/not independently observed/);
 await assert.rejects(v.reconcilePending(op('stageDatabase'),{...ctx,transaction:{...t,d1Id:null}}),/not independently observed/);
 rows.workers=rows.workers.slice(0,1);rows.d1=rows.d1.slice(0,1);
 assert.equal((await v.reconcilePending(op('deleteExactWorker'),ctx)).settled,true);
 assert.equal((await v.reconcilePending(op('deleteExactD1'),ctx)).settled,true);
 assert.equal(calls,debits);assert.equal(v.supports('uploadAssets'),false);
});

test('allocation ports create only isolated closed resources, charge before send and reject collisions',async()=>{
 const id='SA-V2-LIVE-FIXTURE-ABC123',w='b'.repeat(32),pd='e'.repeat(32),d1='11111111-1111-1111-1111-111111111111',d2='22222222-2222-2222-2222-222222222222',wn='station-arena-isolated-567abc';
 const t={id,owner:'CHATGPT',mode:'PROVIDER',phase:'CLAIMED',attempts:1,startedAt:1000,cleanupDeadline:9000,authorizedUntil:9000,production:{accountId:a,workerId:pd,d1Id:d1,doId:'f'.repeat(32)},intent:{workerName:wn,d1Name:'station-arena-synthetic-567abc',origin:'https://'+wn+'.kostasfoskolakis19.workers.dev',transactionTag:id.toLowerCase()}};
 const rows={workers:[{id:pd,name:'station-arena-new'}],d1:[{uuid:d1,name:'prod'}],objects:[{id:t.production.doId,script:'station-arena-new'}],domains:[]};let calls=0,debits=0,writes=0;
 const request=async q=>{assert.equal(++calls,debits);const key=q.path.endsWith('/workers/workers')?'workers':q.path.endsWith('/d1/database')?'d1':q.path.endsWith('/namespaces')?'objects':'domains';
  if(q.method==='POST'){writes++;const r=key==='workers'?{...q.body,id:w,created_on:new Date(1001).toISOString(),deployed_on:null}:{...q.body,uuid:d2,created_at:new Date(1001).toISOString()};rows[key].push(r);return {success:true,result:r};}
  assert.equal(q.method,'GET');const result=q.path==='/zones'?[]:rows[key];return {success:true,result,result_info:{page:1,per_page:q.query?.per_page??30,count:result.length,total_count:result.length}};
 };
 const c={deadlineMs:8000,operationId:'a'.repeat(64),signal:new AbortController().signal,account:k=>{assert.equal(k,'cloudflareApi');debits++}};
 const ops=bindCloudflareAllocation({request,clock:()=>1002});
 const wr=await ops.stageWorker(t,c);assert.deepEqual(wr,{workerId:w});
 assert.equal((await ops.observeAllocated(t,c,wr)).workerId,w);
 await assert.rejects(ops.stageWorker(t,c),/already exists/);
 await assert.rejects(ops.observeAllocated(t,c,{workerId:pd}),/identity differs/);
 const td={...t,phase:'WORKER_BOUND',workerId:w},dr=await ops.stageDatabase(td,c);
 assert.equal((await ops.observeAllocated(td,c,{...wr,...dr})).d1Id,d2);
 await assert.rejects(ops.stageDatabase(td,c),/baseline differs/);
 await assert.rejects(ops.stageWorker(t,{...c,operationId:null}),/unreserved/);
 assert.equal(writes,2);assert.equal(calls,debits);
});

test('settles an acknowledged D1 create by its exact UUID when the immediate collection read is unusable',async()=>{
 const startedAt=Date.parse('2026-12-09T17:39:40.318Z');
 const created='2026-12-09T17:40:48.170Z';
 const id='SA-V2-LIVE-FIXTURE-ABC123',workerId='b'.repeat(32),d1Id='22222222-2222-4222-8222-222222222222';
 const workerName='station-arena-isolated-567abc',d1Name='station-arena-synthetic-567abc';
 const transaction={id,owner:'CHATGPT',mode:'PROVIDER',phase:'WORKER_BOUND',attempts:1,startedAt,
  authorizedUntil:startedAt+600000,cleanupDeadline:startedAt+600000,workerId,
  production:{accountId:a,workerId:'e'.repeat(32),d1Id:d,doId:'f'.repeat(32)},
  intent:{workerName,d1Name,origin:'https://'+workerName+'.kostasfoskolakis19.workers.dev',transactionTag:id.toLowerCase()}};
 const stage={uuid:d1Id,name:d1Name,created_at:created,file_size:8192,num_tables:0,version:'production',read_replication:{mode:'disabled'}};
 const production={uuid:d,name:'production'};
 const rows={
  '/workers/workers':[{id:transaction.production.workerId,name:'station-arena-new'},{id:workerId,name:workerName,
   tags:[id.toLowerCase()],created_on:new Date(startedAt+1).toISOString(),deployed_on:null,subdomain:{enabled:false,previews_enabled:false}}],
  '/workers/durable_objects/namespaces':[{id:transaction.production.doId,script:'station-arena-new'}],
  '/workers/domains':[],
 };
 let writes=0,charges=0,wrongExactIdentity=false, collectionAfterCreate=0;
 const calls=[];
 const request=async q=>{
  calls.push(q);assert.equal(calls.length,charges);
  const path=q.path.replace('/accounts/'+a,'');
  if(q.method==='POST'){
   assert.equal(path,'/d1/database');assert.deepEqual(q.body,{name:d1Name});
   assert.equal(++writes,1);return {success:true,result:stage};
  }
  assert.equal(q.method,'GET');
  if(path==='/d1/database/'+d1Id)return {success:true,result:wrongExactIdentity?production:stage};
  if(path==='/d1/database/'+d)return {success:true,result:production};
  const page=q.query.page,per_page=q.query.per_page;
  if(path==='/d1/database'&&writes){
   collectionAfterCreate++;
   // The audit preserves HTTP 200, but does not retain the failing list body.
   // An unusable pagination receipt models that failure boundary.
   return {success:true,result:[production],result_info:{page,per_page,count:1,total_count:2}};
  }
  const result=path==='/d1/database'?[production]:path==='/zones'?[]:rows[path];
  assert.ok(result);
  return {success:true,result,result_info:{page,per_page,count:result.length,total_count:result.length}};
 };
 const context={deadlineMs:startedAt+120000,operationId:'a'.repeat(64),signal:new AbortController().signal,
  account:k=>{assert.equal(k,'cloudflareApi');charges++}};
 const allocation=bindCloudflareAllocation({request,clock:()=>Date.parse(created)+100});
 const result=await allocation.stageDatabase(transaction,context);
 const settlement=bindCloudflareSettlement({request});
 const op={transaction:id,operationId:context.operationId,port:'stageDatabase'};
 const proof=await settlement.verifyMutation(op,result,{...context,transaction});
 assert.deepEqual(proof.allocationReceipt,{d1Id});
 assert.equal(collectionAfterCreate,0);
 assert.equal(calls.filter(c=>c.method==='GET'&&c.path.endsWith('/d1/database/'+d1Id)).length,1);
 wrongExactIdentity=true;
 await assert.rejects(settlement.verifyMutation(op,result,{...context,transaction}),/exact D1 metadata/);
 await assert.rejects(settlement.reconcilePending(op,{...context,transaction}),/not independently observed/);
 assert.equal(writes,1);
});

test('cleanup raw ports use exact IDs and independent inventory; external bindings and wrong IDs deny deletion',async()=>{
 const id='SA-V2-LIVE-FIXTURE-ABC123',w='b'.repeat(32),pd='e'.repeat(32),d1='11111111-1111-1111-1111-111111111111',d2='22222222-2222-2222-2222-222222222222',wn='station-arena-isolated-567abc',pn='station-arena-new',do1='f'.repeat(32),do2='c'.repeat(32);
 const t={id,owner:'CHATGPT',mode:'PROVIDER',phase:'CLEANUP_PENDING',attempts:1,startedAt:1000,cleanupDeadline:9000,authorizedUntil:9000,production:{accountId:a,workerId:pd,d1Id:d1,doId:do1,versionId:v,deploymentId:d},workerId:w,d1Id:d2,doId:do2,intent:{workerName:wn,d1Name:'station-arena-synthetic-567abc',origin:'https://'+wn+'.kostasfoskolakis19.workers.dev',transactionTag:id.toLowerCase()}};
 const stage={id:w,name:wn,tags:[t.intent.transactionTag],created_on:new Date(1001).toISOString(),deployed_on:'confirmed',subdomain:{enabled:true,previews_enabled:false},references:{workers:[],domains:[],dispatch_namespace_outbounds:[],durable_objects:[],queues:[]}};
 const rows={workers:[{id:pd,name:pn,deployed_on:'confirmed'},stage],d1:[{uuid:d1,name:'prod'},{uuid:d2,name:t.intent.d1Name,created_at:new Date(1001).toISOString()}],objects:[{id:do1,script:pn},{id:do2,script:wn,class:'StationArenaRoomEvents',use_sqlite:true}],domains:[]};let calls=0,charges=0,writes=[],foreign=false;
 const request=async q=>{
  calls++;const path=q.path;
  if(q.method==='POST'){assert.ok(path.endsWith('/scripts/'+wn+'/subdomain'));stage.subdomain={enabled:false,previews_enabled:false};writes.push('close');return {success:true,result:{}};}
  if(q.method==='DELETE'){if(path.endsWith('/workers/workers/'+w)){rows.workers=rows.workers.slice(0,1);rows.objects=rows.objects.slice(0,1);writes.push('worker');}else{assert.ok(path.endsWith('/d1/database/'+d2));rows.d1=rows.d1.slice(0,1);writes.push('d1');}return {success:true,result:{}};}
  assert.equal(q.method,'GET');
  if(path.endsWith('/workers/workers/'+w))return {success:true,result:stage};
  if(path.endsWith('/subdomain'))return {success:true,result:stage.subdomain};
  if(path.endsWith('/deployments'))return {success:true,result:{deployments:[{id:d,versions:[{version_id:v,percentage:100}]}]}};
  if(path.endsWith('/versions/'+v)){const prod=path.includes('/scripts/'+pn+'/');return {success:true,result:{id:v,resources:{bindings:[{name:'DB',type:'d1',database_id:prod?(foreign?d2:d1):d2},{name:'ROOM_EVENTS',type:'durable_object_namespace',namespace_id:prod?do1:do2}]}}};}
  const key=path.endsWith('/workers/workers')?'workers':path.endsWith('/d1/database')?'d1':path.endsWith('/namespaces')?'objects':'domains',result=path==='/zones'?[]:rows[key],per_page=q.query?.per_page??30;return {success:true,result,result_info:{page:1,per_page,count:result.length,total_count:result.length}};
 };
 const context={deadlineMs:8000,operationId:'a'.repeat(64),signal:new AbortController().signal,account:k=>{assert.ok(['cloudflareApi','workerHttp'].includes(k));charges++}};
 const ops=bindCloudflareCleanup({request,clock:()=>1002,fetcher:async url=>({url,status:404,redirected:false,headers:new Map([['cf-ray','fixture']])})});
 const wt={id:w,name:wn,tag:t.intent.transactionTag,accountId:a},dt={id:d2,name:t.intent.d1Name,accountId:a};
 const cx={transaction:id,accountId:a,cleanupDeadlineMs:9000,staging:{hostname:t.intent.origin,worker:wt,d1:dt,do:{id:do2}}};
 assert.equal((await ops.readCleanupInventory(t,cx,context)).worker.ingressEnabled,true);
 await assert.rejects(ops.deleteExactWorker(t,wt,context),/preconditions/);
 await assert.rejects(ops.deleteExactWorker(t,{...wt,id:pd},context),/exact recorded/);
 await ops.disableExactIngress(t,wt,context);assert.equal((await ops.probeIngress(t,t.intent.origin,context)).providerDenial,true);
 foreign=true;await assert.rejects(ops.deleteExactWorker(t,wt,context),/production active bindings/);foreign=false;
 await assert.rejects(ops.deleteExactD1(t,dt,context),/preconditions/);
 await ops.deleteExactWorker(t,wt,context);await ops.deleteExactD1(t,dt,context);
 const after=await ops.readCleanupInventory(t,cx,context);assert.equal(after.worker,null);assert.equal(after.d1,null);assert.equal(after.do,null);assert.deepEqual(writes,['close','worker','d1']);assert.equal(charges,calls+1);
});
test('route inventory refuses incomplete account scope',async()=>{
 const c={account:()=>{}};
 await assert.rejects(readWorkerRoutes({accountId:a,operationContext:c,request:async()=>({success:true,result:[{id:'b'.repeat(32),account:{id:'c'.repeat(32)}}],result_info:{page:1,per_page:50,count:1,total_count:1}})}),/foreign/);
});


test('targeted probe rereads four exact mutable resources, rejects changed identity or deployment, never scans account',async()=>{
 const {readPinnedProbeTarget}=await import('./provider-inventory.mjs');
 const h=c=>c.repeat(32),u=c=>[8,4,4,4,12].map(n=>c.repeat(n)).join('-'),id='SA-V2-LIVE-FIXTURE-ABC123';
 const t={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,phase:'BROWSER_VERIFIED',workerId:h('1'),d1Id:u('2'),doId:h('3'),startedAt:1,authorizedUntil:9000,cleanupDeadline:9000,exposureEndsAt:8000,
  production:{accountId:h('a'),workerId:h('b'),d1Id:u('b'),doId:h('c')},intent:{workerName:'station-arena-isolated-123abc',d1Name:'station-arena-synthetic-123abc',origin:'https://station-arena-isolated-123abc.kostasfoskolakis19.workers.dev',transactionTag:id.toLowerCase()}};
 const b={transaction:id,phase:t.phase,accountId:t.production.accountId,workerId:t.workerId,d1Id:t.d1Id,doId:t.doId,versionId:u('4'),deploymentId:u('5')};
 let calls=[],charges=0,drift='';
 const request=async q=>{
  calls.push(q.path);assert.equal(q.method,'GET');assert.ok(q.path.startsWith('/accounts/'+t.production.accountId+'/'));
  let result;
  if(q.path.endsWith('/workers/workers/'+t.workerId))result={id:t.workerId,name:t.intent.workerName,tags:[t.intent.transactionTag],created_on:new Date(2).toISOString(),subdomain:{enabled:true,previews_enabled:false},references:{domains:drift==='domain'?[{}]:[]}};
  else if(q.path.endsWith('/d1/database/'+t.d1Id))result={uuid:drift==='database'?t.production.d1Id:t.d1Id,name:t.intent.d1Name,created_at:new Date(2).toISOString()};
  else if(q.path.endsWith('/subdomain'))result={enabled:true,previews_enabled:drift==='preview'};
  else if(q.path.endsWith('/deployments'))result={deployments:[{id:b.deploymentId,versions:[{version_id:drift==='version'?u('6'):b.versionId,percentage:100}]}]};
  else assert.fail('unexpected account inventory');
  return {success:true,result};
 };
 const run=()=>readPinnedProbeTarget({transaction:t,baseline:b,request,operationContext:{deadlineMs:8000,account:k=>{assert.equal(k,'cloudflareApi');charges++;}},clock:()=>10});
 for(let i=0;i<37;i++)assert.equal((await run()).versionId,b.versionId);
 assert.equal(calls.length,148);assert.equal(charges,148);
 for(const fault of ['database','domain','preview','version']){drift=fault;await assert.rejects(run(),/changed/);}
 assert.equal(calls.length,charges);
 await assert.rejects(readPinnedProbeTarget({transaction:{...t,d1Id:t.production.d1Id},baseline:b,request,operationContext:{deadlineMs:8000,account:assert.fail},clock:()=>10}),/identity/);
});

test('lost Worker and D1 allocations require unique audit candidates and exact closed isolated readback',async()=>{
 const id='SA-V2-LIVE-FIXTURE-ABC123',actor='3'.repeat(32),w='b'.repeat(32),workerName='station-arena-isolated-abcd12';
 const d1Name='station-arena-synthetic-abcd12',tag=id.toLowerCase(),prefix='/accounts/'+a;
 const production={accountId:a,workerId:'9'.repeat(32),d1Id:v,doId:'8'.repeat(32)};
 const t={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,startedAt:1000,cleanupDeadline:10000,authorizedUntil:10000,
  budget:{operationalPlan:{recovery:{kind:'local-primary',transaction:id,cloudflareActorId:actor}}},production,
  intent:{workerName,d1Name,transactionTag:tag}};
 const created=new Date(1001).toISOString();
 const worker={id:w,name:workerName,created_on:created,deployed_on:null,tags:[tag],subdomain:{enabled:false,previews_enabled:false}};
 const database={uuid:d,name:d1Name,created_at:created},prodD1={uuid:v,name:'prod'};
 const event=(port)=>{const isWorker=port==='stageWorker',spec=isWorker?worker:database;
  return {id:v,account:{id:a},actor:{id:actor},action:{type:'create',result:'success',time:created},
   raw:{uri:prefix+(isWorker?'/workers/workers':'/d1/database'),method:'POST',status_code:200},
   resource:{request:{name:spec.name},response:spec}};
 };
 let variant='',workerMode=true,calls=0,charged=0;
 const request=async q=>{
  assert.equal(q.method,'GET');calls++;
  if(q.path.endsWith('/logs/audit')){
   const x=structuredClone(event(workerMode?'stageWorker':'stageDatabase'));
   if(variant==='invalid')x.resource.response.id='bogus';
   if(variant==='foreign')x.actor.id='0'.repeat(32);
   if(variant==='production')x.resource.response.id=production.workerId;
   return {success:true,result:variant==='empty'?[]:variant==='ambiguous'?[x,x]:[x]};
  }
  if(q.path.endsWith('/'+w))return {success:true,result:{...worker,
   ...(variant==='tag'?{tags:['other']}:variant==='owner'?{id:production.workerId}:variant==='open'?{subdomain:{enabled:true,previews_enabled:false}}:{})}};
  if(q.path.endsWith('/subdomain'))return {success:true,result:worker.subdomain};
  if(q.path.endsWith('/'+d))return {success:true,result:database};
  if(q.path.endsWith('/'+v))return {success:true,result:prodD1};
  const rows={'/workers/workers':[{id:production.workerId,name:'station-arena-new'},worker],'/d1/database':workerMode?[prodD1]:[prodD1,database],
   '/workers/durable_objects/namespaces':[{id:production.doId}],'/workers/domains':[]};
  const result=q.path==='/zones'?[]:rows[q.path.slice(prefix.length)];
  assert.ok(result,q.path);
  return {success:true,result,result_info:{page:1,per_page:q.query.per_page,count:result.length,total_count:result.length}};
 };
 const recover=bindAllocationRecovery({request,clock:()=>2000});
 const context={deadlineMs:8000,stoppedAt:1500,account:()=>charged++};
 const run=(port='stageWorker')=>{workerMode=port==='stageWorker';return recover({...t,...(workerMode?{}:{workerId:w})},
  {port,transaction:id,operationId:'7'.repeat(64),state:'INTENT',lane:'normal',phase:workerMode?'CLAIMED':'WORKER_BOUND'},context);};
 assert.deepEqual((await run()).allocationReceipt,{workerId:w});
 assert.deepEqual((await run('stageDatabase')).allocationReceipt,{d1Id:d});
 for(const key of ['invalid','foreign','production','empty','ambiguous','tag','owner','open']){
  variant=key;await assert.rejects(run(),/allocation/);
 }
 assert.equal(calls,charged);
});
