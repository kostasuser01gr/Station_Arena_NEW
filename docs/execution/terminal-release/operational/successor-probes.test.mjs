import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {bindSuccessorProbes} from './successor-probes.mjs';
import {bindStagingProviderOperations} from './provider-readback.mjs';
import {release,regressionNames} from './lifecycle.mjs';
import {migrationStatements} from '../../../../integration/v7-migrations.mjs';
const a=x=>x.repeat(32);
const uid=x=>[8,4,4,4,12].map(n=>x.repeat(n)).join('-');
const tx={mode:'FIXTURE',id:'SA-V2-LIVE-FIXTURE-ABC123',phase:'BROWSER_VERIFIED',attempts:1,release,workerId:a('a'),d1Id:uid('b'),doId:a('c'),managedVersion:uid('d'),
 production:{accountId:a('1'),workerId:a('2'),d1Id:uid('2'),doId:a('2')},intent:{
 workerName:'station-arena-isolated-567abc',origin:'https://station-arena-isolated-567abc.kostasfoskolakis19.workers.dev'},
 exposureEndsAt:Date.now()+240000,cleanupDeadline:Date.now()+250000};
const noOp=()=>{throw Error('must not reach port')};
test('real probe adapter rejects production DB, fake staging URL and wrong operational phase before any call',async()=>{
 const p=bindSuccessorProbes({fetcher:noOp,observe:noOp,queryD1:noOp});
 for(const change of [{d1Id:tx.production.d1Id},{intent:{...tx.intent,origin:'https://station-arena-new.kostasfoskolakis19.workers.dev'}},{phase:'AUTHORIZED'}]){
  await assert.rejects(p.runSuccessorScenarios({...tx,...change}),/invalid isolated|regression phase/);
 }
});

test('same successor port drives all eight assertions through the pinned V2 bundled runtime',
 {skip:!process.env.SA_MINIFLARE_MODULE||!process.env.SA_V2_VERIFIED_PACKAGE_DIR},async()=>{
 const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
 const scratch=mkdtempSync(join(tmpdir(),'arena-v2-connected-probes-'));
 const frozen=process.env.SA_V2_VERIFIED_PACKAGE_DIR, role='managed';
 const options=role=>convertV4MiniflareOptions({
  modules:[{type:'ESModule',path:join(scratch,'index.js'),contents:readFileSync(resolve(frozen,role,'bundle/index.js'),'utf8')}],
  modulesRoot:scratch,compatibilityDate:'2026-07-30',bindings:{SA_ARENA_MODEL:'1'},d1Databases:{DB:tx.d1Id},
  d1Persist:join(scratch,'d1'),durableObjectsPersist:join(scratch,'do'),
  durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}}
 });
 const mf=new Miniflare(options('managed'));let versionId=tx.managedVersion;
 try{
  let db=await mf.getD1Database('DB');
  const files=[...readdirSync(resolve(frozen,role,'migrations')).sort().map(p=>'migrations/'+p),
    'deployment/arena-match-model.candidate.sql','deployment/arena-managed-write-fence.candidate.sql'];
  for(const name of files){
   const statements=migrationStatements(readFileSync(resolve(frozen,role,name),'utf8'));
   await db.batch(statements.map(s=>db.prepare(s)));
  }
  for(let i=0;i<8;i++){
   await db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind(
    'sa-v2-synth-'+i,'synthetic',1,JSON.stringify({en:'Synthetic',el:'Synthetic'}),
    JSON.stringify([{id:'a',text:{en:'A',el:'A'}},{id:'b',text:{en:'B',el:'B'}}]),'a',
    JSON.stringify({en:'Synthetic',el:'Synthetic'}),'SYNTHETIC-FIXTURE',1).run();
  }
  // Exercise the new direct provider binding, not merely the underlying
  // probes. The authenticated REST/ingress responses are fixtures; the two
  // exact frozen Worker modules, D1 statements and HTTP responses are real
  // Miniflare execution on the same isolated persistent SQLite state.
  const now=Date.now(),live={...tx,mode:'PROVIDER',owner:'CHATGPT',startedAt:now-1000,authorizedUntil:now+300000,
   exposureEndsAt:now+240000,cleanupDeadline:now+290000,budget:{d1RowsRead:10000000,d1RowsWritten:1000000},
   intent:{...tx.intent,d1Name:'station-arena-synthetic-567abc',transactionTag:tx.id.toLowerCase()}};
  let tag='managed',deployed=uid('a'),host=true,charges=0,requests=0,d1Charges=0,statements=0,workerCharges=0,httpCalls=0;
  let ingressChanges=0;
  const iw={id:live.workerId,name:live.intent.workerName,tags:[live.intent.transactionTag],created_on:new Date(now-500).toISOString(),deployed_on:new Date(now).toISOString(),subdomain:{enabled:true,previews_enabled:false}};
  const inventory={workers:[{id:live.production.workerId,name:'station-arena-new'},iw],d1:[{uuid:live.production.d1Id,name:'prod'},{uuid:live.d1Id,name:live.intent.d1Name,created_at:new Date(now-500).toISOString()}],
   objects:[{id:live.production.doId,script:'station-arena-new'},{id:live.doId,script:live.intent.workerName,class:'StationArenaRoomEvents',use_sqlite:true}],domains:[]};
  const context={deadlineMs:now+285000,account:(k,n=1)=>{if(k==='cloudflareApi')charges+=n;else if(k==='d1Operations')d1Charges+=n;else if(k==='workerHttp')workerCharges+=n;else assert.fail(k);}};
  const request=async q=>{
   requests++;assert.ok(requests<=charges,'unaccounted Cloudflare API call');
   if(q.path==='/zones')return {success:true,result:[],result_info:{page:1,per_page:50,count:0,total_count:0}};
   if(q.path.endsWith('/workers/workers/'+live.workerId))return {success:true,result:{...iw,references:{domains:[]}}};
   if(q.path.endsWith('/d1/database/'+live.d1Id))return {success:true,result:inventory.d1[1]};
   if(q.path.endsWith('/subdomain')){
    if(q.method==='POST'){assert.deepEqual(q.body,{enabled:q.body.enabled,previews_enabled:false});host=q.body.enabled;iw.subdomain.enabled=host;ingressChanges++;}
    return {success:true,result:{enabled:host,previews_enabled:false}};
   }
   if(q.path.endsWith('/deployments'))return {success:true,result:{deployments:[{id:deployed,versions:[{version_id:versionId,percentage:100}]}]}};
   if(q.path.includes('/versions/'))return {success:true,result:{id:versionId,annotations:{'workers/tag':'sa-v2-567abc-'+tag},resources:{bindings:[
    {name:'ASSETS',type:'assets'},{name:'DB',type:'d1',database_id:live.d1Id},{name:'ROOM_EVENTS',type:'durable_object_namespace',class_name:'StationArenaRoomEvents',namespace_id:live.doId},{name:'SA_ARENA_MODEL',type:'plain_text',text:'1'}]}}};
   if(q.path.endsWith('/query')){
    assert.ok(q.path.endsWith('/'+live.d1Id+'/query'));assert.ok(!q.path.includes(live.production.d1Id));
    const batch=q.body.batch??[q.body];statements+=batch.length;assert.equal(statements,d1Charges);
    const result=[];
    for(const x of batch){const r=await db.prepare(x.sql).bind(...(x.params??[])).all();assert.equal(r.success,true);
     // Explicitly model the independent REST envelope, retaining actual SQL
     // results. Simulator row counters are not a provider billing observation.
     result.push({...r,meta:{...r.meta,served_by_primary:true,rows_read:r.meta?.rows_read??0,rows_written:r.meta?.rows_written??0}});
    }
    return {success:true,result};
   }
   if(q.path.endsWith('/scripts/'+live.intent.workerName)){
    assert.equal(q.method,'GET');const module=readFileSync(resolve(frozen,tag==='rollback'?'rollback':'managed','bundle/index.js'),'utf8');
    return '--fixture-boundary\r\nContent-Disposition: form-data; name="index.js"\r\n\r\n'+module+'\r\n--fixture-boundary--\r\n';
   }
   const k=q.path.endsWith('/workers/workers')?'workers':q.path.endsWith('/d1/database')?'d1':q.path.endsWith('/namespaces')?'objects':q.path.endsWith('/domains')?'domains':null;
   assert.ok(k,'unexpected provider path');const result=inventory[k];return {success:true,result,result_info:{page:1,per_page:30,count:result.length,total_count:result.length}};
  };
  const fetcher=async(url,init)=>{httpCalls++;assert.equal(workerCharges,httpCalls);assert.equal(new URL(url).origin,live.intent.origin);assert.equal(host,true);
   const r=await mf.dispatchFetch(url,init);return {status:r.status,url,redirected:false,headers:r.headers,text:()=>r.text()};};
  const port=bindStagingProviderOperations({request,fetcher,clock:Date.now});
  const result=await port.runSuccessorScenarios(live,context);
  assert.equal(result.syntheticOnly,true);
  assert.deepEqual(Object.keys(result.scenarios).sort(),[...regressionNames].sort());
  assert.ok(Object.values(result.scenarios).every(x=>x.pass===true&&/^[a-f0-9]{64}$/.test(x.evidenceHash)));
  const op={transaction:live.id,operationId:'regression',phase:live.phase,port:'runSuccessorScenarios'};
  assert.equal((await port.verifyMutation(op,result,{...context,transaction:live})).outcome,'APPLIED');
  await assert.rejects(port.verifyMutation(op,{...result,syntheticOnly:false},{...context,transaction:live}),/changed/);
  await assert.rejects(port.runSuccessorScenarios(live,context),/already used/);
  // Model the independently disabled ingress before switching the same D1/DO.
  host=false;iw.subdomain.enabled=false;
  const rb={...live,phase:'INGRESS_DISABLED'};
  const target={name:live.intent.workerName,accountId:live.production.accountId,workerId:live.workerId,d1Id:live.d1Id,doId:live.doId,versionId:live.managedVersion};
  const fence=await port.fence(rb,target,context);assert.equal(fence.epoch,1);
  await mf.setOptions(options('rollback'));db=await mf.getD1Database('DB');versionId=uid('e');tag='rollback';deployed=uid('b');
  const rollbackTarget={...target,versionId};const read=await port.readStaging(rb,rollbackTarget,context);assert.equal(read.historyDigest,fence.historyDigest);
  const rollback=await port.rollbackProbe(rb,{versionId,deploymentId:deployed,historyDigest:fence.historyDigest},context);
  assert.equal(rollback.readOnlyVerified,true);assert.equal(host,false);
  assert.equal((await port.verifyMutation({...op,operationId:'rollback',phase:rb.phase,port:'rollbackProbe'},rollback,{...context,transaction:rb})).outcome,'APPLIED');
  const fw={...live,phase:'ROLLBACK_VERIFIED',rollbackVersion:versionId,rollbackStateHash:fence.historyDigest};
  await mf.setOptions(options('managed'));db=await mf.getD1Database('DB');versionId=uid('f');tag='forward';deployed=uid('c');
  const forward=await port.forwardProbe(fw,{versionId,deploymentId:deployed,historyDigest:fence.historyDigest},context);
  assert.equal(forward.stateRecovered,true);assert.equal(host,false);
  assert.equal((await port.verifyMutation({...op,operationId:'forward',phase:fw.phase,port:'forwardProbe'},forward,{...context,transaction:fw})).outcome,'APPLIED');
  assert.equal(ingressChanges,4);assert.equal(charges,requests);assert.equal(d1Charges,statements);assert.equal(workerCharges,httpCalls);
  // Keep the fence closed until the existing release port verifies it.
  const releaseFence=await port.releaseFence(fw,{versionId,historyDigest:fence.historyDigest},context);
  assert.equal(releaseFence.epoch,2);assert.equal(host,false); 
 }finally{await mf.dispose();rmSync(scratch,{recursive:true,force:true});}
});

test('provider probe must account before any real D1 or HTTP call',async()=>{
 let observations=0,queries=0;const p=bindSuccessorProbes({fetcher:assert.fail,observe:async t=>{observations++;return {transaction:t.id,workerId:t.workerId,accountId:t.production.accountId,d1Id:t.d1Id,doId:t.doId,versionId:t.managedVersion,syntheticOnly:true,independentOwnerAndBindings:true,noOtherIngress:true,previewsEnabled:false}},queryD1:async()=>{queries++;return {success:true,results:[]}}});
 await assert.rejects(p.runSuccessorScenarios({...tx,mode:'PROVIDER'}),/accounting required/);assert.equal(observations,0);
 const units=[];await assert.rejects(p.runSuccessorScenarios({...tx,mode:'PROVIDER'},{account:k=>{units.push(k);if(k==='d1Operations')throw Error('budget exhausted')}}),/budget exhausted/);
 assert.deepEqual(units,['cloudflareApi','d1Operations']);assert.equal(queries,0);
});
