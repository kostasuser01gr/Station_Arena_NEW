import {test} from 'node:test';
import assert from 'node:assert/strict';
import {release,executeStagingLifecycle,regressionNames,inspectAuthorization} from './lifecycle.mjs';
import {frozenV2} from './staging-upload.mjs';
import {makeAdmission,makeControllerKey,prepareLiveRunner,redeemLiveGrant} from './two-phase.mjs';
import {permitBytes} from '../transport/admission.mjs';
import {createHash} from 'node:crypto';
import {cleanupExact} from './exact-cleanup.mjs';

const uid=n=>n.repeat(8)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(12);
const ids=n=>n.repeat(32);
const H=n=>n.repeat(64);
const t=2_000_000;
const origin='https://station-arena-isolated-567abc.kostasfoskolakis19.workers.dev';
const id='SA-V2-LIVE-FIXTURE-ABC123';
const auth={id,owner:'CHATGPT',ownerApproval:'fixture-only',revision:'0',phase:'AUTHORIZED',attempts:0,authorizedTransactions:1,maxAdditionalEur:0,residualCleanupRiskAccepted:true,exposureTargetMs:1200000,authorizedUntil:t+1900000,cleanupDeadline:t+1900000,mode:'FIXTURE',release,production:{accountId:ids('1'),workerId:ids('2'),d1Id:uid('2'),doId:ids('3'),deploymentId:uid('4'),versionId:uid('5'),historyDigest:H('2')},intent:{workerName:'station-arena-isolated-567abc',d1Name:'station-arena-synthetic-567abc',origin,transactionTag:id.toLowerCase()},plannedWorkflow:{repositoryId:1483780054,actorId:75499796,workflowId:445267989,workflowPath:'.github/workflows/arena-live-isolated.yml',ref:'refs/heads/candidate/simplified-25-client-20261210',reviewedHead:'a'.repeat(40)},quota:{provider:'cloudflare_graphql',namespaceFilterVerified:true,authenticationVerified:true,requestDataset:'durableObjectsInvocationsAdaptiveGroups',durationDataset:'durableObjectsPeriodicGroups',durationUnit:'GB*s',samplingQualified:true,delayQualified:true,boundedCollectionPlan:true,quotaHeadroomVerified:true,collectionPlan:{runtimeDeadlineMs:t+1500000,collectionDeadlineMs:t+1650000,cleanupReserveMs:250000,minLagMs:1000,maxReadMs:10000}},budget:{workerRequests:2800,d1RowsRead:100000,d1RowsWritten:2000,doRequests:1000,doGbSeconds:1000,browserBudget:{aggregate:2800,setup:450,sustain:1000,verification:200,nonBrowser:700,reserve:450,websocket:{connections:100,inbound:1000,outbound:1000,perClientConnections:4,perClientInbound:40,perClientOutbound:40}}}};
function harness({fail='',change={},phase='AUTHORIZED',onReadback=()=>{},omitTelemetry=false,forgedSwitch=false,cleanupFail=false,browserGap=false,browserLatencyFail=false,overBudget=false, failRegistryAt=null, liveController=null, onLiveActivate=null, cleanupFault=null, strictCleanup=false, settledManaged=false, managedCheckpointFault=null}={}){
 let entry={...structuredClone(auth),phase,...change},calls=[],clock=t,stage={transaction:id,accountId:auth.production.accountId,workerName:auth.intent.workerName,workerTag:auth.intent.transactionTag,noOtherIngress:true,previewsEnabled:false,hostnameEnabled:false,d1Name:auth.intent.d1Name,syntheticOnly:true,sqliteClass:'StationArenaRoomEvents',trafficPercent:100,independentOwnerAndBindings:true};
 const at=n=>{clock+=n};const get=()=>structuredClone(entry);
 let cleanupAttempts=0;
 let failManagedReadback=false;
 const registry={read:async()=>{
  if(failManagedReadback){failManagedReadback=false;throw Error('managed registry readback failed');}
  return get();
 },compareAndSet:async(id,revision,next)=>{
  if(entry.revision!==revision||id!==entry.id||next.phase===failRegistryAt)return null;
  if(next.phase==='CLEANUP_PENDING'){
   const action=cleanupFault?.(++cleanupAttempts);
   if(action==='reject')return null;
   if(action==='unrelated'){entry.revision=String(Number(entry.revision)+1);return null;}
   if(action==='conflict'){entry={...entry,workerId:ids('9'),revision:String(Number(entry.revision)+1)};return null;}
   if(action==='already-cleaned'){entry={...entry,phase:'CLEANED',revision:String(Number(entry.revision)+1)};return null;}
   if(action==='expired'){clock=entry.cleanupDeadline;return null;}
   if(action==='uncertain'){entry={...structuredClone(next),revision:String(Number(revision)+1)};throw Error('uncertain acknowledgement');}
  }
  entry={...structuredClone(next),revision:String(Number(revision)+1)};return entry.revision;
 }};
 const cas=registry.compareAndSet;
 registry.compareAndSet=async(id,revision,next)=>{
  const result=await cas(id,revision,next);
  if(result&&next.phase==='MANAGED_BOUND'){
   if(managedCheckpointFault==='timeout')throw Error('managed registry acknowledgement timed out');
   if(managedCheckpointFault==='readback')failManagedReadback=true;
  }
  return result;
 };
 const recall={fence:true,runs:0};
 const bind=(row)=>({transaction:id,appSource:row.release.appSource,workerId:stage.workerId,d1Id:stage.d1Id,doId:stage.doId,versionId:row.managedVersion});
 const activateVersion=(versionId,deploymentId,moduleHash)=>Object.assign(stage,{versionId,deploymentId,moduleHash});
 const record=(name,action)=>async (row,...args)=>{assert.equal(row.id,id);assert.deepEqual(row.release,release);calls.push(name);const result=await action(row,...args);if(fail===name)throw Error('injected '+name);return result};
 const ops={
  verifyPreflight:record('verifyPreflight',row=>({mode:row.mode,admitted:true,archivePairVerified:true,baselineVerified:true,cleanupReady:true,runnerAvailable:true,adaptersExecutable:true})),
  stageWorker:record('stageWorker',()=>{stage.workerId=ids('6');return {...stage};}),
  observe:record('observe',row=>{const s=structuredClone(stage);onReadback(s,row);return s;}),
  stageDatabase:record('stageDatabase',()=>{stage.d1Id=uid('7');return {...stage};}),
  deployManaged:record('deployManaged',()=>{Object.assign(stage,{doId:ids('8'),initializations:1,migrationTag:'sa-arena-staging-sqlite-v1'});activateVersion(uid('a'),uid('a'),frozenV2.managed);return {...stage,...(settledManaged?{managedObservation:{...stage}}:{})};}),
  initializeSynthetic:record('initializeSynthetic',row=>({...bind(row),syntheticOnly:true,fixtureQuestionCount:8})),
  prepareRunner:record('prepareRunner',row=>({...row.plannedWorkflow,source:'github_actions',parent:row.plannedWorkflow.reviewedHead,head:'b'.repeat(40),runId:12,readyArtifactId:18,readyArtifactHash:H('3'),triggeringActorId:75499796,attempt:1,soleAddedPath:'.arena-live/start.json',transaction:id,...(liveController?{controllerKey:liveController.publicKey}:{})})),
  activateOnce:record('activateOnce',async(row,registry)=>{assert.equal(++recall.runs,1);if(onLiveActivate)await onLiveActivate(row,registry);stage.hostnameEnabled=true}),
  browserEvidence:record('browserEvidence',()=>{at(614000);const clients=Array.from({length:25},(_,i)=>({clientId:'c'+String(i).padStart(2,'0'),contextId:'context'+i}));const connected=clients.map((x,i)=>({clientId:x.clientId,connectionId:'physical'+i}));return {origin,artifactVerified:true,runId:12,attempt:1,receipt:{
    binding:{transaction:id,source:release.appSource,stagingVersion:stage.versionId},meta:{postWindowReloadVerified:true},outcome:browserLatencyFail?'LATENCY_FAILED':'PASS',requestBudget:{failed:false},physical:{startMs:1000,endMs:601000,elapsedMs:600000,windowClosed:true,strictPass:true,saturated:false,interruptedClientsOrEpisodes:0},
    clients,samples:Array.from({length:601},(_,i)=>({atMs:1000+i*1000,connected:i===11&&browserGap?connected.slice(1):connected})),disruptions:[],latency:clients.map(x=>({clientId:x.clientId,ms:browserLatencyFail?2315:200})),logicalRecovery:[{clientId:clients[0].clientId,durationMs:974,exactState:true}]
  }};}),
  regressions:record('regressions',row=>({...bind(row),mode:row.mode,...Object.fromEntries(regressionNames.map(k=>[k,true]))})),
  disableIngress:record('disableIngress',()=>{stage.hostnameEnabled=false;}),
  rollback:record('rollback',()=>{assert.equal(stage.hostnameEnabled,false);activateVersion(uid('b'),uid('b'),frozenV2.rollback);if(forgedSwitch)stage.doId=ids('9');return {...stage,fenceVerified:true,historyPreserved:true,readOnlyVerified:true,stateHash:H('4')};}),
  forward:record('forward',()=>{assert.equal(stage.hostnameEnabled,false);activateVersion(uid('c'),uid('c'),frozenV2.managed);return {...stage,historyPreserved:true,fenceReleased:true,stateRecovered:true,stateHash:H('4')};}),
  telemetry:record('telemetry',row=>({transaction:id,namespaceId:stage.doId,versionId:row.managedVersion,provider:'cloudflare_graphql',startedAt:row.exposureStartsAt,ingressClosedAt:row.ingressClosedAt,receiptAt:clock,aggregate:{workerRequests:800,d1RowsRead:19000,d1RowsWritten:800,doRequests:90,doGbSeconds:2},workerRequests:overBudget?2801:712,d1RowsRead:18300,d1RowsWritten:773,requests:{status:omitTelemetry?'NOT_AVAILABLE':'OBSERVED',unit:'raw_provider_requests',value:82},duration:{status:'OBSERVED',unit:'GB*s',value:1.75}})),
  cleanup:record('cleanup',async(row)=>{if(strictCleanup){
   const guard=()=>{assert.equal(entry.phase,'CLEANUP_PENDING');assert.equal(entry.revision,row.revision);for(const k of ['workerId','d1Id','doId'])assert.equal(entry[k],row[k]);};
   const worker=row.workerId?{id:row.workerId,name:row.intent.workerName,tag:row.intent.transactionTag}:null;
   const d1=row.d1Id?{id:row.d1Id,name:row.intent.d1Name}:null;
   const object=row.doId?{id:row.doId,workerId:row.workerId,className:'StationArenaRoomEvents'}:null;
   return cleanupExact({context:{transaction:id,accountId:row.production.accountId,cleanupDeadlineMs:row.cleanupDeadline,production:row.production,staging:{hostname:origin,worker,d1,do:object}},now:()=>clock,provider:{
    inspect:async()=>{guard();calls.push('guarded-inventory');return {complete:true,accountId:row.production.accountId,production:{...row.production,trafficPct:100},worker:stage.workerId?{id:stage.workerId,name:row.intent.workerName,tag:row.intent.transactionTag,ingressEnabled:stage.hostnameEnabled,aliasesEnabled:false,routesCount:0}:null,d1:stage.d1Id?{id:stage.d1Id,name:row.intent.d1Name}:null,do:stage.doId?{id:stage.doId,workerId:stage.workerId,className:'StationArenaRoomEvents'}:null,foreignReferences:[],unboundResources:[]};},
    probeIngress:async hostname=>{guard();assert.equal(stage.hostnameEnabled,false);return {hostname,status:404,providerDenial:true};},
    disableIngress:async target=>{guard();assert.equal(target.id,stage.workerId);calls.push('guarded-disable');stage.hostnameEnabled=false;},
    deleteWorker:async target=>{guard();assert.equal(target.id,stage.workerId);calls.push('guarded-delete-worker');delete stage.workerId;delete stage.doId;},
    deleteD1:async target=>{guard();assert.equal(target.id,stage.d1Id);calls.push('guarded-delete-d1');delete stage.d1Id;}
   }});
  }const old=stage;for(const k of ['workerId','d1Id','doId'])if(old[k]!==undefined&&(!fail||failRegistryAt))assert.equal(row[k],old[k],k+' absent from cleanup context');stage={};const present=Boolean(old.workerId||old.d1Id);if(present)at(250);return {transaction:id,workerAbsent:true,d1Absent:!cleanupFail,doAbsent:true,publicDenied:true,verifiedAt:clock};}),
  observeProduction:record('observeProduction',row=>row.production)
 };
 return {run:()=>executeStagingLifecycle({registry,ops,clock:()=>clock},id),registry,ops,calls,get,otherDocumentWrite:()=>{entry.revision=String(Number(entry.revision)+1)},changeRecord:patch=>{entry={...entry,...patch,revision:String(Number(entry.revision)+1)}}};
}

test('entire fresh fixture stays synthetic after browser, staged regressions, fenced swaps, measured telemetry and cleanup',async()=>{
 const x=harness();const r=await x.run();
 assert.deepEqual(r,{transaction:id,phase:'CLEANED',providerAdmission:false,synthetic:true});
 assert.deepEqual(x.calls.filter(y=>y!=='observe'),['verifyPreflight','stageWorker','stageDatabase','deployManaged','initializeSynthetic','prepareRunner','activateOnce','browserEvidence','regressions','disableIngress','rollback','forward','telemetry','cleanup','observeProduction']);
 assert.equal(x.get().doId,ids('8'));assert.equal(x.get().d1Id,uid('7'));assert.equal(x.get().attempts,1);
});
test('retired, expired, wrong archive and provider target collisions cannot admit',async()=>{
 for(const patch of [{phase:'CLEANED'},{change:{owner:'DOT'}},{change:{authorizedUntil:t}},{change:{release:{...release,managedZip:H('f')}}}]){
  const x=harness(patch);await assert.rejects(x.run());assert.deepEqual(x.calls,[]);
 }
 const x=harness({onReadback(s){s.workerId=auth.production.workerId;}});
 const r=await x.run();assert.equal(r.providerAdmission,false);assert.equal(x.calls.includes('stageDatabase'),false);
});
test('only one CAS claim wins, retry is rejected even after cleanup',async()=>{
 const x=harness();const results=await Promise.allSettled([x.run(),x.run()]);
 assert.deepEqual(results.map(x=>x.status).sort(),['fulfilled','rejected']);
 assert.equal(x.calls.filter(x=>x==='stageWorker').length,1);await assert.rejects(x.run());
});
test('cleanup runs after partial allocation, failures in live checks, provider swaps and lack of telemetry',async()=>{
 for(const fail of ['stageWorker','stageDatabase','deployManaged','initializeSynthetic','prepareRunner','activateOnce','browserEvidence','regressions','disableIngress','rollback','forward','telemetry']){
  const x=harness({fail});const r=await x.run();assert.equal(r.providerAdmission,false,fail);assert.equal(r.phase,'CLEANED',fail);
  assert.match(r.error,/injected/);assert.equal(x.calls.filter(v=>v==='cleanup').length,1,fail);
 }
});
test('binding drift, socket gap, missing scoped metrics and excessive costs remain fail closed',async()=>{
 for(const bad of [{forgedSwitch:true},{omitTelemetry:true},{browserGap:true},{overBudget:true}]){
  const x=harness(bad);const r=await x.run();assert.equal(r.providerAdmission,false);assert.equal(r.phase,bad.forgedSwitch?'CLEANUP_PENDING':'CLEANED');assert.ok(r.error);
 }
 const x=harness({cleanupFail:true});const r=await x.run();assert.equal(r.phase,'CLEANUP_PENDING');assert.equal(r.providerAdmission,false);
});
test('missing adapters fail before the private registry or provider is accessed',async()=>{
 await assert.rejects(executeStagingLifecycle({ops:{},registry:null},id),/missing executable operator/);
 assert.equal(inspectAuthorization(auth,t),true);
});


test('existing encrypted handoff attaches to the consumed lifecycle row once',async()=>{
 const liveController=makeControllerKey();
 const h=harness({change:{mode:'PROVIDER'},liveController,fail:'browserEvidence',onLiveActivate:async(row,registry)=>{
   const run={repositoryId:row.runner.repositoryId,actorId:row.runner.actorId,event:'push',attempt:1,
     runId:row.runner.runId,workflowId:row.runner.workflowId,ref:row.runner.ref,head:row.runner.head,workflowPath:row.runner.workflowPath};
   const p=prepareLiveRunner({run,transaction:id,controllerKey:liveController.publicKey,nowMs:t});
   const control={purpose:'LIVE_ISOLATED_V2',transaction:id,controllerKey:liveController.publicKey,run,
    artifactId:row.runner.readyArtifactId,deadlineMs:row.exposureEndsAt,release};
   const observeRun=async()=>({run,artifactId:control.artifactId,readyHash:createHash('sha256').update(permitBytes(p.ready)).digest('hex'),preparationReady:true});
   const observeStage=async()=>({isolationVerified:true,ingressDisabled:true,noAliases:true,cleanupReady:true,quotaAdmitted:true,
    exactArtifactReadbackVerified:true,productionUnchanged:true,transaction:id,activationWindowEndsMs:row.exposureEndsAt,actualDeploymentId:row.managedDeployment,
    staging:{accountId:row.production.accountId,workerId:row.workerId,d1Id:row.d1Id,doId:row.doId,versionId:row.managedVersion,deploymentId:row.managedDeployment,origin,browserBudget:row.budget.browserBudget},
    production:row.production});
   const args={ready:p.ready,control,key:liveController.privateKey,observeRun,observeStage,registry,nowMs:t};
   const good=await makeAdmission(args);
   assert.equal(redeemLiveGrant(p.accept(good,t),t).transaction,id);
   await assert.rejects(makeAdmission(args),/handoff is not available/);
 }});
 const result=await h.run();
 assert.equal(result.phase,'CLEANED');assert.equal(result.providerAdmission,false);
 assert.equal(h.get().attempts,1);assert.equal(h.get().runnerAdmission.runId,12);
 assert.equal(h.calls.filter(x=>x==='stageWorker').length,1);
});


test('a failed private allocation checkpoint still passes independently observed exact IDs to cleanup',async()=>{
 for(const phase of ['WORKER_BOUND','D1_BOUND','MANAGED_BOUND']){
   const x=harness({failRegistryAt:phase});
   const r=await x.run();
   assert.equal(r.providerAdmission,false);
   assert.equal(r.phase,'CLEANED');
   assert.match(r.error,/registry conflict/);
   assert.equal(x.calls.filter(k=>k==='cleanup').length,1);
 }
});

test('a settled managed upload supplies the checkpoint without a duplicate provider observation',async()=>{
 const x=harness({settledManaged:true,onReadback(_stage,row){
  if(row.phase==='D1_BOUND')assert.fail('duplicate managed provider read');
 }});
 const initialize=x.ops.initializeSynthetic;
 x.ops.initializeSynthetic=(row)=>{
  assert.equal(row.phase,'MANAGED_BOUND');
  assert.equal(row.doId,ids('8'));
  assert.equal(row.managedVersion,uid('a'));
  assert.equal(row.managedDeployment,uid('a'));
  return initialize(row);
 };
 assert.equal((await x.run()).phase,'CLEANED');
});

test('managed checkpoint timeout and readback failure retain the primary diagnostic through exact cleanup',async()=>{
 for(const [fault,message] of [['timeout','managed registry acknowledgement timed out'],['readback','managed registry readback failed']]){
  const x=harness({settledManaged:true,managedCheckpointFault:fault,strictCleanup:true});
  const result=await x.run();
  assert.equal(result.phase,'CLEANED');
  assert.equal(result.error,message);
  assert.deepEqual(result.primaryFailure,{phase:'D1_BOUND',checkpoint:'MANAGED_BOUND',name:'Error',message});
  assert.deepEqual(x.get().primaryFailure,result.primaryFailure);
  assert.equal(x.calls.includes('initializeSynthetic'),false);
  assert.equal(x.calls.filter(k=>k==='guarded-delete-worker').length,1);
  assert.equal(x.calls.filter(k=>k==='guarded-delete-d1').length,1);
 }
});

test('a failed independent managed read keeps its exception distinct from cleanup failure',async()=>{
 const message='independent managed provider read failed';
 const original=new TypeError(message);
 const x=harness({onReadback(_stage,row){if(row.phase==='D1_BOUND')throw original;}});
 x.ops.cleanup=async()=>{throw Error('exact cleanup receipt unavailable');};
 const result=await x.run();
 assert.equal(result.phase,'CLEANUP_PENDING');
 assert.equal(result.error,message);
 assert.equal(result.cleanupError,'exact cleanup receipt unavailable');
 assert.equal(result.cause,original);
 assert.deepEqual(x.get().primaryFailure,{phase:'D1_BOUND',name:'TypeError',message});
});

test('a managed ingress read failure blocks the checkpoint while retaining the settled namespace for cleanup',async()=>{
 const error=Error('managed zone route read timed out');
 const x=harness({settledManaged:true,strictCleanup:true});
 const upload=x.ops.deployManaged;
 x.ops.deployManaged=async row=>{
  const result=await upload(row);
  return {...result,managedObservation:{...result.managedObservation,noOtherIngress:false},managedObservationFailure:error};
 };
 const result=await x.run();
 assert.equal(result.cause,error);
 assert.equal(result.phase,'CLEANED');
 assert.equal(x.get().doId,ids('8'));
 assert.equal(x.calls.includes('initializeSynthetic'),false);
 assert.equal(x.calls.filter(k=>k==='guarded-delete-worker').length,1);
});

test('actual cleanupExact with phase-checked adapter recovers rejected, unrelated and uncertain journal writes',async()=>{
 for(const fault of ['reject','unrelated','uncertain']){
  const x=harness({fail:'initializeSynthetic',strictCleanup:true,cleanupFault:n=>n===1?fault:null});
  const result=await x.run();
  assert.equal(result.phase,'CLEANED',fault);assert.equal(result.providerAdmission,false);
  assert.equal(x.get().attempts,1);
  assert.equal(x.calls.filter(k=>k==='guarded-delete-worker').length,1);
  assert.equal(x.calls.filter(k=>k==='guarded-delete-d1').length,1);
 }
});
test('cleanup guard never opens on conflicting, expired, already completed or persistently rejected state',async()=>{
 for(const fault of ['conflict','already-cleaned','expired','reject']){
  const x=harness({fail:'initializeSynthetic',strictCleanup:true,cleanupFault:()=>fault});
  const result=await x.run();assert.equal(result.providerAdmission,false);
  assert.ok(result.error);assert.equal(x.calls.includes('guarded-inventory'),false,fault);
  assert.equal(x.calls.some(k=>k.startsWith('guarded-delete')),false,fault);
 }
});
test('partial allocation reconciles exact observed ID before guarded cleanup',async()=>{
 const x=harness({failRegistryAt:'WORKER_BOUND',strictCleanup:true});
 const result=await x.run();assert.equal(result.phase,'CLEANED');assert.equal(result.providerAdmission,false);
 assert.equal(x.calls.filter(k=>k==='guarded-delete-worker').length,1);
 assert.equal(x.calls.includes('guarded-delete-d1'),false);
});

test('provider claim rejects missing or insufficient immutable collection and cleanup plan',()=>{
 const provider={...auth,mode:'PROVIDER'};
 assert.equal(inspectAuthorization(provider,t),true);
 for(const plan of [undefined,{...auth.quota.collectionPlan,cleanupReserveMs:250001},{...auth.quota.collectionPlan,runtimeDeadlineMs:t+899999}]){
  assert.throws(()=>inspectAuthorization({...provider,quota:{...auth.quota,collectionPlan:plan}},t),/collection deadline|cleanup reserve|runtime window/);
 }
});

test('journal-only document revision drift is reconciled without changing lifecycle content',async()=>{
 const x=harness();const pre=x.ops.verifyPreflight;
 x.ops.verifyPreflight=async(...a)=>{const r=await pre(...a);x.otherDocumentWrite();return r};
 const stage=x.ops.stageWorker;x.ops.stageWorker=async(...a)=>{const r=await stage(...a);x.otherDocumentWrite();return r};
 const r=await x.run();assert.equal(r.phase,'CLEANED');assert.equal(x.get().attempts,1);
});
test('lifecycle content drift during preflight never becomes a new claim',async()=>{
 const x=harness();const pre=x.ops.verifyPreflight;x.ops.verifyPreflight=async(...a)=>{const r=await pre(...a);x.changeRecord({owner:'OTHER'});return r};
 await assert.rejects(x.run(),/registry conflict/);assert.equal(x.get().attempts,0);assert(!x.calls.includes('stageWorker'));
});

test('latency-only failure retains all independently safe evidence and closes CLEANED without provider admission',async()=>{
 const x=harness({browserLatencyFail:true}),r=await x.run();
 assert.deepEqual(r,{transaction:id,phase:'CLEANED',providerAdmission:false,error:'LATENCY_THRESHOLD',latencyP95Ms:2315});
 for(const step of ['regressions','disableIngress','rollback','forward','telemetry','cleanup','observeProduction'])assert(x.calls.includes(step),step);
 assert.equal(x.get().browserLatencyStatus,'FAIL');assert.equal(x.get().failure,'LATENCY_THRESHOLD');assert.ok(x.get().telemetryHash);assert.ok(x.get().regressionHash);assert.ok(x.get().cleanupHash);assert.equal(x.get().providerEvidenceHash,undefined);
 for(const bad of [{browserGap:true},{omitTelemetry:true},{overBudget:true},{forgedSwitch:true}]){const y=harness({browserLatencyFail:true,...bad});const result=await y.run();assert.equal(result.providerAdmission,false);assert.ok(result.error);if(bad.browserGap)assert(!y.calls.includes('regressions'));}
});
