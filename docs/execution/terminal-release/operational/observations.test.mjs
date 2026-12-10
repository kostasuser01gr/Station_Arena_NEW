import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {bindHostedBrowserReceipt,collectScopedTelemetry,canonicalBrowserBudget,validateCollectionReceipt,inspectCollectionPlan,reconcileBrowserBudgetReceipt,bindScopedGraphql} from './observations.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const h=c=>c.repeat(32);
const uid=c=>[8,4,4,4,12].map(n=>c.repeat(n)).join('-');
const id='SA-V2-LIVE-FIXTURE-ABC123';
const plan={aggregate:2800,setup:450,sustain:1000,verification:200,nonBrowser:700,reserve:450};
const budgetReceipt={aggregate:2800,nonBrowser:700,reserve:450,browser:1650,allocation:{setup:450,sustain:1000,verification:200},admitted:{setup:100,sustain:500,verification:20},failed:false};
const transaction={id,workerId:h('a'),d1Id:uid('b'),doId:h('c'),production:{accountId:h('d'),d1Id:uid('e'),doId:h('e')},
 budget:{browserBudget:plan},runnerAdmission:{browserBudgetDigest:canonicalBrowserBudget(plan)},managedVersion:uid('f'),forwardVersion:uid('9'),startedAt:500,exposureStartsAt:2000,ingressClosedAt:4000,cleanupDeadline:8000,authorizedUntil:8000,
 quota:{collectionPlan:{runtimeDeadlineMs:6100,collectionDeadlineMs:6700,cleanupReserveMs:1300,minLagMs:100,maxReadMs:100}},
 release:{appSource:'1'.repeat(40)},intent:{origin:'https://synthetic.invalid',workerName:'station-arena-isolated-567abc'},
 runner:{ref:'refs/heads/candidate/device-first-20261209',attempt:1,runId:15,head:'9'.repeat(40),workflowId:66,workflowPath:'.github/workflows/arena-live-isolated.yml',repositoryId:16,actorId:17,triggeringActorId:17,readyArtifactId:18}};
const q=transaction.runner;
const run={id:q.runId,run_attempt:q.attempt,head_sha:q.head,workflow_id:q.workflowId,path:q.workflowPath,repository:{id:q.repositoryId},head_repository:{id:q.repositoryId},actor:{id:q.actorId},triggering_actor:{id:q.triggeringActorId},
 event:'push',head_branch:'candidate/device-first-20261209',status:'completed',conclusion:'success'};
const artifactBytes=Buffer.from('fixture transport only');
const artifact={id:19,expired:false,name:'arena-live-sanitized-15-attempt-1',digest:'sha256:'+hash(artifactBytes),workflow_run:{id:15,head_sha:q.head,repository_id:q.repositoryId,head_repository_id:q.repositoryId}};
const binding={transaction:id,source:transaction.release.appSource,stagingVersion:transaction.managedVersion};
const receipt={requestBudget:budgetReceipt,bindingDigest:hash(JSON.stringify(binding)),outcome:'PASS',meta:{driverSha:q.head,source:binding.source,providerTelemetry:'NOT_AVAILABLE'}};
const opts={transaction,run,artifact,artifactBytes,contents:()=>receipt};
test('sanitized hosted evidence rejoins exact private scope at the known digest',()=>{
 assert.deepEqual(bindHostedBrowserReceipt(opts).receipt.binding,binding);
});
test('wrong hosted run, unauthorized fork, altered artifact or mismatched private binding never pass',()=>{
 for(const bad of [{run:{...run,run_attempt:2}},{run:{...run,head_repository:{id:42}}},{artifactBytes:Buffer.from('other')},{artifact:{...artifact,id:q.readyArtifactId}},
 {contents:()=>({...receipt,bindingDigest:'0'.repeat(64)})},{contents:()=>({...receipt,binding})}]){
  assert.throws(()=>bindHostedBrowserReceipt({...opts,...bad}));
 }
});
const interval={workerId:transaction.workerId,d1Id:transaction.d1Id,doId:transaction.doId,managedVersion:transaction.managedVersion,
 ingressDisabled:true,firstManagedActivatedAt:1000,rollbackActivatedAt:4500,forwardActivatedAt:4900,forwardVersion:transaction.forwardVersion};
const group=(sum,sampleInterval=1)=>[{sum,avg:{sampleInterval},confidence:{sum:Object.fromEntries(Object.entries(sum).map(([k,v])=>[k,{estimate:v,lower:v,upper:v,sampleSize:1}]))}}];
const analytics=(scale=1)=>({data:{viewer:{accounts:[{w:group({requests:3*scale}),d:group({rowsRead:12*scale,rowsWritten:2*scale}),
 r:group({requests:5*scale}),
 p:group({duration:.5*scale,rowsRead:8*scale,rowsWritten:3*scale,outboundWebsocketMsgCount:12*scale}),
 storage:[{max:{storedBytes:4096*scale}}]}]}}});
const collect=(overrides={})=>{
 let now=5900;
 return collectScopedTelemetry({transaction,readDeploymentIntervals:async()=>interval,clock:()=>now,
  wait:async ms=>{now+=ms;},graphql:async()=>analytics(),...overrides});
};
test('queries exact Worker, database and namespace with independent managed interval and whole-stage budget',async()=>{
 const seen=[];
 const r=await collect({graphql:async({query,variables},{signal,deadlineMs})=>{assert.match(query,/sampleInterval/);assert.match(query,/confidence\(level:0.95\)/);assert.equal(signal.aborted,false);assert.ok(deadlineMs<transaction.cleanupDeadline);seen.push(variables);return analytics(seen.length);}});
 assert.deepEqual(seen.map(({a,w,d,n})=>[a,w,d,n]),Array(2).fill([transaction.production.accountId,transaction.intent.workerName,transaction.d1Id,transaction.doId]));
 assert.equal(r.versionAttribution,'deployment_interval_join_not_namespace_version_meter');
 assert.equal(r.requests.value,5);assert.equal(r.aggregate.doRequests,10);
 assert.equal(seen[0].s,new Date(transaction.exposureStartsAt).toISOString());
 assert.equal(seen[1].s,new Date(transaction.startedAt).toISOString());
 assert.ok(seen[1].s<new Date(interval.firstManagedActivatedAt).toISOString());
 assert.equal(r.collection.aggregateStartsAt,transaction.startedAt);
 assert.equal(r.collection.scope,'claim_to_fixed_pre_cleanup_cutoff');
 assert.equal(seen[1].e,new Date(5900).toISOString());assert.equal(r.collection.queryStartedAt,6000);
 assert.equal(r.sampling.aggregate.doRequests.sampleInterval,1);assert.equal(validateCollectionReceipt(transaction,r).doRequests,10);
 assert.deepEqual(r.doObservations.window.periodic.rowsRead,{value:8,sampling:{sampleInterval:1,estimate:8,lower:8,upper:8,sampleSize:1}});
 assert.equal(r.doObservations.aggregate.periodic.rowsWritten.value,6);
 assert.equal(r.doObservations.aggregate.periodic.outboundWebsocketMsgCount.value,24);
 assert.equal(r.doObservations.aggregate.peakSampledBytes,8192);
});
test('missing analytics or unverified deployment interval fails rather than substituting zero',async()=>{
 await assert.rejects(collect({graphql:async()=>({data:{viewer:{accounts:[{w:[]}]}}})}),/missing or invalid scoped/);
 await assert.rejects(collect({readDeploymentIntervals:async()=>({...interval,rollbackActivatedAt:3000}),graphql:async()=>{throw Error('must not fetch');}}),/do not prove scope/);
});

test('hosted receipt must reconcile the exact signed allocation and every phase counter',()=>{
 for(const bad of [undefined,{...budgetReceipt,failed:true},{...budgetReceipt,reserve:449},{...budgetReceipt,browser:1649},{...budgetReceipt,allocation:{...budgetReceipt.allocation,sustain:999}},...[-1,1.5,1001,null].map(sustain=>({...budgetReceipt,admitted:{...budgetReceipt.admitted,sustain}})),{...budgetReceipt,admitted:{...budgetReceipt.admitted,unknown:1}}]){
  assert.throws(()=>bindHostedBrowserReceipt({...opts,contents:()=>({...receipt,requestBudget:bad})}));
 }
 assert.throws(()=>bindHostedBrowserReceipt({...opts,transaction:{...transaction,runnerAdmission:{browserBudgetDigest:'0'.repeat(64)}}}));
});

test('one millisecond remaining and missing or insufficient protected reserve reject before any external read',async()=>{
 let calls=0;
 await assert.rejects(collect({clock:()=>7999,readDeploymentIntervals:async()=>{calls++;return interval;}}),/protected cleanup reserve/);
 assert.equal(calls,0);
 for(const p of [undefined,{...transaction.quota.collectionPlan,cleanupReserveMs:1301},{...transaction.quota.collectionPlan,collectionDeadlineMs:6300}]){
  assert.throws(()=>inspectCollectionPlan({...transaction,quota:{collectionPlan:p}}),/cleanup reserve/);
 }
});
test('late receipt at exact collection deadline fails before teardown reserve is consumed',async()=>{
 let now=5900;
 await assert.rejects(collect({clock:()=>now,wait:async ms=>{now+=ms;},graphql:async()=>{now=6700;return analytics();}}),/collection deadline/);
});
test('missing, unsupported or malformed dataset sampling evidence fails closed',async()=>{
 for(const bad of [g=>delete g.avg,g=>delete g.confidence,g=>{g.avg.sampleInterval=.5;},g=>{g.confidence.sum.requests.upper=2;},g=>{g.confidence.sum.requests.sampleSize=0;}]){
  await assert.rejects(collect({graphql:async()=>{const v=analytics();bad(v.data.viewer.accounts[0].w[0]);return v;}}),/sampling evidence/);
 }
 const r=await collect({graphql:async()=>{const v=analytics(),g=v.data.viewer.accounts[0].w[0];g.avg.sampleInterval=1.1;g.confidence.sum.requests.lower=2;g.confidence.sum.requests.upper=4;return v;}});
 assert.equal(r.sampling.window.workerRequests.sampleInterval,1.1);
 assert.equal(validateCollectionReceipt(transaction,r).workerRequests,4);
 assert.throws(()=>validateCollectionReceipt(transaction,{...r,sampling:undefined}),/sampling evidence/);
});
test('requires a sample to observe zero and retains absent SQL storage samples as unknown',async()=>{
 const zeroAndUnknown=analytics(),account=zeroAndUnknown.data.viewer.accounts[0];
 account.storage=[];
 account.d=group({rowsRead:12,rowsWritten:0});
 const r=await collect({graphql:async()=>zeroAndUnknown});
 assert.equal(r.d1RowsWritten,0);
 assert.equal(r.doObservations.window.peakSampledBytes,null);
 account.d[0].confidence.sum.rowsWritten.sampleSize=0;
 await assert.rejects(collect({graphql:async()=>zeroAndUnknown}),/sampling evidence d1RowsWritten/);
 account.d[0].confidence.sum.rowsWritten.sampleSize=1;
 account.storage=[{max:{storedBytes:null}}];
 await assert.rejects(collect({graphql:async()=>zeroAndUnknown}),/missing or invalid scoped DO storage/);
});
test('hung read is bounded and signals cancellation; no extra attempt or provider mutation',async()=>{
 let calls=0,signals=[];
 const t={...transaction,quota:{collectionPlan:{...transaction.quota.collectionPlan,maxReadMs:10}}};
 await assert.rejects(collect({transaction:t,graphql:(_r,{signal})=>{calls++;signals.push(signal);return new Promise(()=>{});}}),/telemetry read timeout/);
 assert.equal(calls,1);assert.ok(signals.every(s=>s.aborted));
});

test('signed WebSocket receipt reconciles each direction and every client; altered counters fail',()=>{
 const plan={aggregate:2800,setup:100,sustain:100,verification:100,nonBrowser:100,reserve:100,websocket:{connections:30,inbound:25,outbound:25,perClientConnections:2,perClientInbound:2,perClientOutbound:2}};
 const digest=canonicalBrowserBudget(plan),clients=Object.fromEntries(Array.from({length:25},(_,i)=>['client'+i,{connections:1,inbound:1,outbound:1}]));
 const receipt={aggregate:2800,nonBrowser:100,reserve:100,browser:300,allocation:{setup:100,sustain:100,verification:100},admitted:{setup:25,sustain:0,verification:0},failed:false,websocket:{allocation:plan.websocket,admitted:{connections:25,inbound:25,outbound:25},clients}};
 assert.equal(reconcileBrowserBudgetReceipt(plan,receipt,digest),digest);
 const forged=structuredClone(receipt);forged.websocket.clients.client0.outbound=0;
 assert.throws(()=>reconcileBrowserBudgetReceipt(plan,forged,digest),/WebSocket receipt counter differs/);
 const missing=structuredClone(receipt);delete missing.websocket;assert.throws(()=>reconcileBrowserBudgetReceipt(plan,missing,digest),/WebSocket receipt allocation differs/);
});

test('aggregate receipt cannot omit pre-activation allocation or migrations',async()=>{
 const r=await collect();
 assert.throws(()=>validateCollectionReceipt(transaction,{...r,collection:{...r.collection,aggregateStartsAt:interval.firstManagedActivatedAt}}),/qualified window/);
 assert.throws(()=>validateCollectionReceipt(transaction,{...r,collection:{...r.collection,scope:'managed_activation_to_fixed_cutoff_not_full_transaction'}}),/qualified window/);
 let calls=0;
 await assert.rejects(collect({transaction:{...transaction,startedAt:1100},graphql:async()=>{calls++;return analytics()}}),/do not prove scope/);
 assert.equal(calls,0);
});

test('real analytics transport only sends exact lifecycle query under reserved deadline',async()=>{
 const t={...transaction,owner:'CHATGPT',mode:'PROVIDER',attempts:1,phase:'FORWARD_VERIFIED'};
 const parent=new AbortController(),child=new AbortController();let calls=0,units=0,now=5900,body;
 const raw=bindScopedGraphql({clock:()=>now,request:async(q,c)=>{calls++;assert.equal(q.path,'/graphql');assert.equal(q.method,'POST');assert.equal(c.deadlineMs,6500);assert.equal(c.signal.aborted,false);return analytics();}});
 const c={deadlineMs:6600,signal:parent.signal,account:k=>{assert.equal(k,'cloudflareApi');units++}};
 const result=await collect({transaction:t,graphql:async(b)=>{body=b;return raw(t,b,{deadlineMs:6500,signal:child.signal},c)}});
 assert.equal(result.doId,undefined);assert.equal(result.namespaceId,t.doId);assert.equal(calls,2);assert.equal(units,2);
 for(const b of [{...body,query:'query arbitrary'}, {...body,variables:{...body.variables,d:t.production.d1Id}}, {...body,variables:{...body.variables,s:new Date(1).toISOString()}}]){
  await assert.rejects(raw(t,b,{deadlineMs:6500,signal:child.signal},c));
 }
 parent.abort();await assert.rejects(raw(t,body,{deadlineMs:6500,signal:child.signal},c),/reservation/);
 assert.equal(calls,2);
});

test('failed hosted job binds only an exact completed latency-only receipt, never cancellation or a generic failure',()=>{
 const clients=Array.from({length:25},(_,i)=>({clientId:'c'+String(i).padStart(2,'0'),contextId:'context'+i}));const connected=clients.map((x,i)=>({clientId:x.clientId,connectionId:'physical'+i}));
 const completed={...receipt,outcome:'LATENCY_FAILED',meta:{...receipt.meta,postWindowReloadVerified:true},clients,samples:Array.from({length:601},(_,i)=>({atMs:1000+i*1000,connected})),physical:{startMs:1000,endMs:601000,elapsedMs:600000,windowClosed:true,strictPass:true,saturated:false,interruptedClientsOrEpisodes:0},latency:clients.map(x=>({clientId:x.clientId,ms:2315})),logicalRecovery:[{clientId:clients[0].clientId,durationMs:5202,exactState:true}]};
 const failed={...run,conclusion:'failure'};
 assert.equal(bindHostedBrowserReceipt({...opts,run:failed,contents:()=>completed}).receipt.outcome,'LATENCY_FAILED');
 for(const bad of [{run,contents:()=>completed},{run:{...run,conclusion:'cancelled'},contents:()=>completed},{run:{...failed,head_branch:'candidate/resource-efficient-use-20261208'},contents:()=>completed},{run:failed,contents:()=>receipt},{run:failed,contents:()=>({...completed,outcome:'FAIL'})},{run:failed,contents:()=>({...completed,latency:[]})},{run:failed,contents:()=>({...completed,physical:{...completed.physical,saturated:true}})}])assert.throws(()=>bindHostedBrowserReceipt({...opts,...bad}));
});
