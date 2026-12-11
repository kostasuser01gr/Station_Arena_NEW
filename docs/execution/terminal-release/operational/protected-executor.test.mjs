import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hash} from '../policy.mjs';
import {boundedPortNames} from './bounded-operations.mjs';
import {makeInitialOperationalRecord,githubExecutorIdentity,inspectRecoveryAllocation,makeDurableOperationalJournal,makePrivateOperationalStore} from './durable-operational-journal.mjs';
import {makeNativeDocsTransport} from './native-docs-transport.mjs';
import {recoverBoundStaging,bindProtectedPreflight,finalizePrimaryLease} from './compose.mjs';
import {bindProductionBaseline} from './provider-readback.mjs';
import {release} from './lifecycle.mjs';

const id='SA-V2-LIVE-FIXTURE-ABC123', now=2000000;
const hid=c=>c.repeat(32), uid=c=>[8,4,4,4,12].map(n=>c.repeat(n)).join('-');
const lanes=['normal','recovery','collection','cleanup'],resources=['cloudflareApi','githubApi','driveApi','workerHttp','websocketConnections','websocketMessages','d1Operations','doOperations'];
const pin={repositoryId:1483780054,workflowId:123,attempt:1,head:'a'.repeat(40),actorId:75499796,triggeringActorId:75499796,path:'.github/workflows/arena-protected-executor.yml',event:'workflow_dispatch',branch:'candidate/bounded-operations-20261208'};
const primary={...pin,runId:101},recovery={...pin,runId:102};
const plan={recoveryReserveMs:1000,journalTimeoutMs:2000,recovery:{primary,recovery},lanes:Object.fromEntries(lanes.map(k=>[k,30])),
 ports:Object.fromEntries(boundedPortNames.map(k=>[k,{maxCalls:20,timeoutMs:4000,unitCaps:Object.fromEntries(resources.map(x=>[x,x==='cloudflareApi'?200:x==='driveApi'?20:1]))}])),
 units:Object.fromEntries(resources.map(k=>[k,Object.fromEntries(lanes.map(l=>[l,k==='cloudflareApi'?10000:k==='workerHttp'?100:1000]))]))};
const history=hash([{fixture:'immutable synthetic history'}]);
const production={accountId:hid('1'),workerId:hid('2'),d1Id:uid('2'),doId:hid('3'),deploymentId:uid('4'),versionId:uid('5'),historyDigest:history};
const wn='station-arena-isolated-567abc',pn='station-arena-new',wid=hid('6'),did=uid('7');
const intent={workerName:wn,d1Name:'station-arena-synthetic-567abc',origin:'https://'+wn+'.kostasfoskolakis19.workers.dev',transactionTag:id.toLowerCase()};
const workflow={repositoryId:1483780054,actorId:75499796,workflowId:445267989,workflowPath:'.github/workflows/arena-live-isolated.yml',ref:'refs/heads/candidate/simplified-25-client-20261210',reviewedHead:'b'.repeat(40)};
const quota={provider:'cloudflare_graphql',namespaceFilterVerified:true,authenticationVerified:true,requestDataset:'durableObjectsInvocationsAdaptiveGroups',durationDataset:'durableObjectsPeriodicGroups',durationUnit:'GB*s',samplingQualified:true,delayQualified:true,boundedCollectionPlan:true,quotaHeadroomVerified:true,collectionPlan:{runtimeDeadlineMs:now+1500000,collectionDeadlineMs:now+1650000,cleanupReserveMs:250000,minLagMs:1000,maxReadMs:10000}};
const budget={workerRequests:2800,d1RowsRead:100000,d1RowsWritten:2000,doRequests:1000,doGbSeconds:1000,browserBudget:{aggregate:2800,setup:450,sustain:1000,verification:200,nonBrowser:700,reserve:450,websocket:{connections:100,inbound:1000,outbound:1000,perClientConnections:4,perClientInbound:40,perClientOutbound:40}},operationalPlan:plan};
const auth={id,owner:'CHATGPT',ownerApproval:'fixture-only',revision:'0',phase:'AUTHORIZED',attempts:0,authorizedTransactions:1,maxAdditionalEur:0,residualCleanupRiskAccepted:true,exposureTargetMs:1200000,authorizedUntil:now+1900000,cleanupDeadline:now+1900000,mode:'PROVIDER',release,production,intent,plannedWorkflow:workflow,quota,budget};
const tx={...auth,phase:'WORKER_BOUND',attempts:1,startedAt:now-1000,workerId:wid};
delete tx.revision;
const op=(port,phase,c)=>({transaction:id,operationId:c.repeat(64),port,phase,lane:'normal',state:'INTENT'});
const runner=(p,status,conclusion)=>({id:p.runId,repository:{id:p.repositoryId},head_repository:{id:p.repositoryId},workflow_id:p.workflowId,run_attempt:p.attempt,head_sha:p.head,actor:{id:p.actorId},triggering_actor:{id:p.triggeringActorId},path:p.path,event:p.event,head_branch:p.branch,status,conclusion});
const observeRun=async n=>n===primary.runId?runner(primary,'completed','cancelled'):runner(recovery,'in_progress',null);
function fixtureProvider(productionBaseline=production){
 const production=productionBaseline;
 const worker={id:wid,name:wn,tags:[intent.transactionTag],created_on:new Date(now-900).toISOString(),deployed_on:null,subdomain:{enabled:false,previews_enabled:false},references:{workers:[],domains:[],dispatch_namespace_outbounds:[],durable_objects:[],queues:[]}};
 const data={workers:[{id:production.workerId,name:pn,deployed_on:'confirmed'},worker],d1:[{uuid:production.d1Id,name:'production'},{uuid:did,name:intent.d1Name,created_at:new Date(now-800).toISOString()}],objects:[{id:production.doId,script:pn,class:'StationArenaRoomEvents',use_sqlite:true}],domains:[]};
 const writes=[];let reads=0;
 const request=async q=>{
  if(q.method==='DELETE'){
   writes.push(q.path);
   if(q.path.endsWith('/workers/workers/'+wid))data.workers=data.workers.filter(w=>w.id!==wid);
   else if(q.path.endsWith('/d1/database/'+did))data.d1=data.d1.filter(d=>d.uuid!==did);
   else assert.fail('foreign mutation');
   return {success:true,result:{}};
  }
  assert.equal(q.method,'GET');reads++;
  if(q.path.endsWith('/workers/workers/'+wid))return {success:true,result:worker};
  if(q.path.endsWith('/subdomain'))return {success:true,result:worker.subdomain};
  if(q.path.endsWith('/deployments'))return {success:true,result:{deployments:q.path.includes('/scripts/'+pn+'/')?[{id:production.deploymentId,versions:[{version_id:production.versionId,percentage:100}]}]:[]}};
  if(q.path.endsWith('/versions/'+production.versionId))return {success:true,result:{id:production.versionId,resources:{bindings:[{name:'DB',type:'d1',database_id:production.d1Id},{name:'ROOM_EVENTS',type:'durable_object_namespace',namespace_id:production.doId},{name:'ASSETS',type:'assets'},{name:'SA_ARENA_MODEL',type:'plain_text'}]}}};
  const key=q.path.endsWith('/workers/workers')?'workers':q.path.endsWith('/d1/database')?'d1':q.path.endsWith('/namespaces')?'objects':'domains';
  const result=q.path==='/zones'?[]:data[key],per_page=q.query?.per_page??30;
  return {success:true,result,result_info:{page:1,per_page,count:result.length,total_count:result.length}};
 };
 const fetcher=async url=>({url,status:404,redirected:false,headers:new Map([['cf-ray','synthetic']])});
 const readHistoryDigest=async ({databaseId},c)=>{assert.equal(databaseId,production.d1Id);c.account('d1Operations');return {databaseId,readOnly:true,digest:hash([{fixture:'immutable synthetic history'}])}};
 return {request,fetcher,readHistoryDigest,writes,data,reads:()=>reads};
}
function fixtureDocs(t,record){
 let rows=['SA-V2-LIFECYCLE '+id+' '+JSON.stringify(t),'SA-V2-OPERATION-JOURNAL '+id+' '+JSON.stringify(record)],rev=1;
 const docs={documentId:'synthetic',tabId:'t.0',
  getDocument:async()=>({result:{documentId:'synthetic',revisionId:String(rev),tabs:[{tabId:'t.0',body:{content:rows.map(line=>({paragraph:{elements:[{textRun:{content:line+'\n'}}]}}))}}]}}),
  getFileMetadata:async()=>({result:{id:'synthetic',mime_type:'application/vnd.google-apps.document',shared:false,permissions:[{role:'owner'}]}}),
  batchUpdateDocument:async q=>{assert.equal(q.write_control.requiredRevisionId,String(rev));const x=q.requests[0].replaceAllText,i=rows.indexOf(x.containsText.text);assert.ok(i>=0);rows[i]=x.replaceText;rev++;return {result:{replies:[{replaceAllText:{occurrencesChanged:1}}]}}}};
 return {docs,read:()=>rows.map(x=>JSON.parse(x.slice(x.indexOf('{'))))};
}
test('exact old production baseline independently reproduced; altered history fails closed',async()=>{
 const p=fixtureProvider(),context={signal:new AbortController().signal,deadlineMs:now+30000,account:()=>{}};
 const baseline=bindProductionBaseline({...p,clock:()=>now});
 assert.deepEqual(await baseline(auth,context),production);
 await assert.rejects(bindProductionBaseline({...p,clock:()=>now,readHistoryDigest:async()=>({databaseId:production.d1Id,readOnly:true,digest:'0'.repeat(64)})})(auth,context),/historical scope/);
 assert.equal(p.writes.length,0);
});
test('adopted v2 baseline requires fresh receipt in the exact transaction scope',async()=>{
 const v2={method:'sha256-v2-d1-json-rowid',cutoff:1796724907450,databaseId:'6955c847-d8c4-4255-a73a-ba12682e4985',
  counts:{attempts:638,exam_answers:186,questions:202},readOnly:true,rowsRead:1026,rowsWritten:0,digest:'c'.repeat(64)};
 const authorized={...auth,id:'SA-V2-LIVE-7F3BA2F5-20261210',
  production:{...production,d1Id:v2.databaseId,historyDigest:v2.digest},
  productionHistoryBaselineV2:{...v2,originalV1Digest:production.historyDigest}};
 const p=fixtureProvider(authorized.production),context={signal:new AbortController().signal,deadlineMs:now+30000,account:()=>{}};
 let observed=v2;
 let observedTransaction=authorized.id;
 const baseline=bindProductionBaseline({...p,clock:()=>now,readHistoryDigest:async scope=>{
  assert.deepEqual(scope,{accountId:production.accountId,databaseId:v2.databaseId,transaction:observedTransaction,
   method:v2.method,cutoff:v2.cutoff,expectedCounts:v2.counts});
  return observed;
 }});
 assert.deepEqual(await baseline(authorized,context),authorized.production);
 observedTransaction='SA-V2-LIVE-09451F14-20261211';
 const successor={...authorized,id:observedTransaction};
 assert.deepEqual(await baseline(successor,context),authorized.production);
 await assert.rejects(baseline({...successor,productionHistoryBaselineV2:undefined},context),/adoption scope/);
 observedTransaction=authorized.id;
 for(const mismatch of [{method:'legacy'},{cutoff:v2.cutoff-1},{counts:{...v2.counts,attempts:639}},{rowsWritten:1},{digest:production.historyDigest}]){
  observed={...v2,...mismatch};
  await assert.rejects(baseline(authorized,context),/historical scope/);
 }
 await assert.rejects(baseline({...authorized,id},context),/adoption scope/);
 await assert.rejects(baseline({...authorized,productionHistoryBaselineV2:undefined},context),/adoption scope/);
 assert.equal(p.writes.length,0);
});
test('protected preflight requires exact controller distinct from browser pin and independently observed admission',async()=>{
 const p=fixtureProvider(),context={signal:new AbortController().signal,deadlineMs:now+30000,account:()=>{}};
 const runtime={readHistoryDigest:p.readHistoryDigest,observeRunner:async()=>({...workflow,active:true,unarmed:true}),observeRecovery:async()=>({transaction:id,controllerSha:primary.head,independent:true,ready:true,deadlineMs:auth.cleanupDeadline,journalBound:true,terminationVerified:true}),observeAdmission:async()=>({transaction:id,controllerSha:primary.head,planHash:hash(plan),resourceAdmitted:true,telemetryAdmitted:true,additionalEur:0,cleanupReserveVerified:true,transportsExecutable:true})};
 const pair=[{source:release.appSource,packageSha256:release.managedZip},{source:release.appSource,packageSha256:release.rollbackZip}];
 const pre=bindProtectedPreflight({request:p.request,protectedRuntime:runtime,clock:()=>now});
 assert.equal((await pre.verifyPreflight(auth,...pair,context)).admitted,true);
 await assert.rejects(bindProtectedPreflight({request:p.request,protectedRuntime:{...runtime,observeAdmission:async()=>({})},clock:()=>now}).verifyPreflight(auth,...pair,context),/admission unavailable/);
 assert.equal(p.writes.length,0);
});
test('killed primary process leaves durable exact IDs; independent recovery takes only cleanup lease',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'arena-synthetic-recovery-')),file=join(dir,'journal.json');
 const journalUrl=new URL('./durable-operational-journal.mjs',import.meta.url).href;
 try{
  await writeFile(file,JSON.stringify({revision:'0',record:makeInitialOperationalRecord({transaction:tx,plan})}),{mode:0o600});
  const script="import {readFileSync,writeFileSync,renameSync} from 'node:fs';import {makeDurableOperationalJournal,githubExecutorIdentity} from "+JSON.stringify(journalUrl)+";const file=process.argv[1],t="+JSON.stringify(tx)+",p=t.budget.operationalPlan;const store={read:async()=>JSON.parse(readFileSync(file,'utf8')),compareAndSet:async(id,r,n)=>{const a=JSON.parse(readFileSync(file,'utf8'));if(a.revision!==r)return false;writeFileSync(file+'.tmp',JSON.stringify({revision:String(+r+1),record:n}),{mode:0o600});renameSync(file+'.tmp',file);return true}};const j=makeDurableOperationalJournal({store,transaction:t,plan:p,executorId:githubExecutorIdentity(p.recovery.primary)});await j.claimExecutor();for(const [op,allocationReceipt] of "+JSON.stringify([[op('stageWorker','CLAIMED','c'),{workerId:wid}],[op('stageDatabase','WORKER_BOUND','d'),{d1Id:did}]])+"){await j.reserveMutation(op);await j.finish({...op,state:'VERIFIED',outcome:'APPLIED',allocationReceipt});}console.log('PERSISTED');setInterval(()=>{},1000);";
  const child=spawn(process.execPath,['--input-type=module','-e',script,file],{stdio:['ignore','pipe','pipe']});
  let timer;const exited=once(child,'exit');
  try{await Promise.race([new Promise((resolve,reject)=>{let buf='';child.stdout.on('data',d=>{buf+=d;if(buf.includes('PERSISTED'))resolve();});child.once('error',reject);child.once('exit',()=>reject(Error('primary exited before persistence')))}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('primary fixture timeout')),10000)})]);}
  finally{clearTimeout(timer);child.kill('SIGKILL');}
  const [code,signal]=await exited;assert.equal(signal,'SIGKILL');assert.equal(code,null);
  const record=JSON.parse(await readFile(file,'utf8')).record;
  assert.deepEqual(inspectRecoveryAllocation({transaction:tx,record}).identities,{workerId:wid,d1Id:did});
  const p=fixtureProvider(),f=fixtureDocs(tx,record);
  const unknown=structuredClone(record);unknown.mutations['d'.repeat(64)].state='INTENT';delete unknown.mutations['d'.repeat(64)].allocationReceipt;
  await assert.rejects(recoverBoundStaging({...p,docs:fixtureDocs(tx,unknown).docs,id,observeRun,clock:()=>now}),/unresolved provider outcome/);
  await assert.rejects(recoverBoundStaging({...p,docs:fixtureDocs(tx,record).docs,id,observeRun:async n=>n===primary.runId?runner(primary,'in_progress',null):runner(recovery,'in_progress',null),clock:()=>now}),/termination/);
  assert.equal(p.writes.length,0);
  const out=await recoverBoundStaging({...p,docs:f.docs,id,observeRun,clock:()=>now});
  assert.equal(out.status,'CLEANED_AFTER_PRIMARY_TERMINATION');assert.equal(out.providerAdmission,false);
  assert.equal(f.read()[0].phase,'CLEANED');assert.equal(f.read()[0].attempts,1);assert.equal(f.read()[1].executor,null);
  assert.equal(f.read()[1].recovery.primaryRunId,primary.runId);
  assert.deepEqual(p.writes,['/accounts/'+production.accountId+'/workers/workers/'+wid,'/accounts/'+production.accountId+'/d1/database/'+did]);
  assert.equal(p.data.workers.length,1);assert.equal(p.data.d1.length,1);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('single-controller cleanup entry point takes over only settled provider operations',async()=>{
 const singlePlan={...plan,cleanupMode:'single-controller'};
 delete singlePlan.recovery;
 const primaryFailure={phase:'D1_BOUND',checkpoint:'MANAGED_BOUND',name:'Error',message:'managed checkpoint interrupted'};
 const scope={...tx,budget:{...budget,operationalPlan:singlePlan},failure:'STAGING_PHASE_FAILED',primaryFailure};
 const f=fixtureDocs(scope,makeInitialOperationalRecord({transaction:scope,plan:singlePlan}));
 const p=fixtureProvider();
 const primaryId=hash('single primary'),cleanupId=hash('single cleanup');
 const store=makePrivateOperationalStore({...f.docs,...makeNativeDocsTransport(f.docs)});
 const journal=makeDurableOperationalJournal({store,transaction:scope,plan:singlePlan,executorId:primaryId,clock:()=>now});
 await journal.claimExecutor();
 const worker=op('stageWorker','CLAIMED','c'),database=op('stageDatabase','WORKER_BOUND','d');
 await journal.reserveMutation(worker);
 await journal.finish({...worker,state:'VERIFIED',outcome:'APPLIED',allocationReceipt:{workerId:wid}});
 await journal.reserveMutation(database);
 const cleanup={...p,docs:f.docs,id,executorId:cleanupId,clock:()=>now};
 await assert.rejects(recoverBoundStaging(cleanup),/unresolved provider outcome/);
 assert.deepEqual(p.writes,[]);
 assert.equal(f.read()[1].executor,primaryId);
 await journal.finish({...database,state:'VERIFIED',outcome:'APPLIED',allocationReceipt:{d1Id:did}});
 assert.equal((await recoverBoundStaging(cleanup)).status,'CLEANED_AFTER_CAS_FENCE');
 assert.equal(f.read()[0].phase,'CLEANED');
 assert.equal(f.read()[0].recoveryStatus,'PRIMARY_LEASE_FENCED');
 assert.equal(f.read()[0].failure,'STAGING_PHASE_FAILED');
 assert.deepEqual(f.read()[0].primaryFailure,primaryFailure);
 assert.equal(f.read()[1].executor,null);
 assert.deepEqual(p.writes,['/accounts/'+production.accountId+'/workers/workers/'+wid,'/accounts/'+production.accountId+'/d1/database/'+did]);
});

test('primary cannot release a settled lease while lifecycle cleanup is incomplete',async()=>{
 let record=makeInitialOperationalRecord({transaction:tx,plan}),rev=0;
 const store={read:async()=>({revision:String(rev),record:structuredClone(record)}),compareAndSet:async(id,r,n)=>{if(r!==String(rev))return false;record=structuredClone(n);rev++;return true}};
 const journal=makeDurableOperationalJournal({store,transaction:tx,plan,executorId:githubExecutorIdentity(primary)});
 await journal.claimExecutor();
 const alloc=op('stageWorker','CLAIMED','c');await journal.reserveMutation(alloc);
 await journal.finish({...alloc,state:'VERIFIED',outcome:'APPLIED',allocationReceipt:{workerId:wid}});
 assert.equal((await journal.pending({transaction:id})).length,0);
 for(const phase of ['WORKER_BOUND','CLEANUP_PENDING','CLEANED']){
  await assert.rejects(finalizePrimaryLease({registry:{read:async()=>({...tx,phase})},journal,id}),/primary lease retained/);
  assert.equal(record.executor,githubExecutorIdentity(primary));
 }
 const failRead={read:async()=>{throw Error('journal transport unavailable')}};
 await assert.rejects(finalizePrimaryLease({registry:failRead,journal,id}),/unavailable/);
 assert.equal(record.executor,githubExecutorIdentity(primary));
 await finalizePrimaryLease({registry:{read:async()=>({...tx,phase:'CLEANED',cleanedAt:now,cleanupHash:hash({exact:true})})},journal,id});
 assert.equal(record.executor,null);
});
test('controller journal pins protected executor head rather than separate browser head',()=>{
 const record=makeInitialOperationalRecord({transaction:tx,plan});
 assert.equal(record.controller,primary.head);assert.notEqual(record.controller,workflow.reviewedHead);
 assert.throws(()=>inspectRecoveryAllocation({transaction:tx,record:{...record,controller:workflow.reviewedHead}}),/scope differs/);
 const drift={...plan,recovery:{primary,recovery:{...recovery,head:'c'.repeat(40)}}};
 assert.throws(()=>makeInitialOperationalRecord({transaction:{...tx,budget:{...budget,operationalPlan:drift}},plan:drift}),/controller pin/);
});
