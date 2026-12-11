import {frozenV2} from './staging-upload.mjs';
import {assessCapability,assessTransactionTelemetry} from './telemetry.mjs';
import {qualifyBrowser,browserEvidenceMayContinue} from '../transport/boundary.mjs';
import {hash} from '../policy.mjs';
import {canonicalBrowserBudget,reconcileBrowserBudgetReceipt,inspectCollectionPlan,validateCollectionReceipt} from './observations.mjs';
import {inspectWebSocketBudget} from '../transport/browser-budget.mjs';
import {LIVE_MAX_EXPOSURE_MS} from './two-phase.mjs';

export const RELEASE_LIFECYCLE_COMPLETENESS='RELEASE_LIFECYCLE_COMPLETENESS';
export const release=Object.freeze({
 appSource:frozenV2.source,
 behaviorDigest:'6808fa13f128d506b80764208b190f0c1b93058e682064b891cc1cc7c5847a42',
 managedZip:'32497d27373b3791a0866bfdc62997a7fb58bb03bc214806fa0872840fb62a91',
 rollbackZip:'942972240c9911950531817f150ee747f26f663d5290cb39de269bed2dd78058',
 assetDigest:'553f1f197b932ea4f75277c58a648bd6a1ed61579a9313e45b5d456f2d3e0ef9'
});
const sha=/^[a-f0-9]{40}$/;
const hex=/^[a-f0-9]{32}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const tag=/^[a-f0-9]{64}$/;
const tx=/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/;
const liveScope='LIVE_ISOLATED_V2';
const base='https://';
const suffix='.kostasfoskolakis19.workers.dev';
const eq=(a,b)=>a!=null&&b!=null&&hash(a)===hash(b);
const check=(v,m)=>{if(!v)throw Error(m)};
const copy=a=>structuredClone(a);
const exactTime=n=>Number.isSafeInteger(n)&&n>0;
const immutable=['id','owner','ownerApproval','release','production','intent','plannedWorkflow','quota','mode','authorizedUntil','cleanupDeadline','exposureTargetMs','budget'];
const stages=['CLAIMED','WORKER_BOUND','D1_BOUND','MANAGED_BOUND','BROWSER_BOUND','EXPOSURE_DECLARED','BROWSER_VERIFIED','REGRESSIONS_VERIFIED','INGRESS_DISABLED','ROLLBACK_VERIFIED','FORWARD_VERIFIED','TELEMETRY_OBSERVED','CLEANUP_PENDING','CLEANED','PROVIDER_VERIFIED'];
export const regressionNames=Object.freeze(['expiredLegacyRematch','withdrawnRoundRecovery','emptyBankPauses','practiceEligibility','examEligibility','idempotentScoreAndEvents','exactStateRecovery','historyUnchanged']);
const flags=(o,n)=>n.every(k=>o?.[k]===true);

export function inspectAuthorization(p,now){
 check(tx.test(p?.id??'')&&p.owner==='CHATGPT'&&typeof p.ownerApproval==='string'&&p.ownerApproval.length>0&&
  p.phase==='AUTHORIZED'&&p.attempts===0&&p.authorizedTransactions===1&&p.maxAdditionalEur===0&&p.residualCleanupRiskAccepted===true&&
  (p.mode==='PROVIDER'?exactTime(p.exposureTargetMs)&&p.exposureTargetMs>=1_200_000&&p.exposureTargetMs<=LIVE_MAX_EXPOSURE_MS:p.exposureTargetMs===1_200_000),'not the unconsumed owner-authorized transaction');
 check(exactTime(now)&&exactTime(p.authorizedUntil)&&exactTime(p.cleanupDeadline)&&
  now+900000<=Math.min(p.authorizedUntil,p.cleanupDeadline),'expired or insufficient authorization window');
 check(p.mode==='PROVIDER'||p.mode==='FIXTURE','explicit observation scope required');
 check(p.revision!=null&&eq(p.release,release),'immutable application identity differs');
 const q=p.production,w=p.plannedWorkflow,n=p.intent;
 check(hex.test(q?.accountId??'')&&hex.test(q?.workerId??'')&&uuid.test(q?.d1Id??'')&&hex.test(q?.doId??'')&&
  uuid.test(q?.versionId??'')&&uuid.test(q?.deploymentId??'')&&tag.test(q?.historyDigest??''),'production baseline incomplete');
 check(w?.repositoryId===1483780054&&w.actorId===75499796&&w.workflowId===445267989&&
  w.ref==='refs/heads/candidate/simplified-25-client-20261210'&&sha.test(w.reviewedHead??'')&&typeof w.workflowPath==='string'&&
  w.workflowPath==='.github/workflows/arena-live-isolated.yml','unexpected live workflow');
 check(/^station-arena-isolated-[a-f0-9]{6,16}$/.test(n?.workerName??'')&&
  /^station-arena-synthetic-[a-f0-9]{6,16}$/.test(n?.d1Name??'')&&
  n.d1Name==='station-arena-synthetic-'+n.workerName.split('-').at(-1)&&n.origin===base+n.workerName+suffix&&n.transactionTag===p.id.toLowerCase(),'invalid allocation intent');
 check(assessCapability(p.quota,p.budget).pass&&p.budget?.workerRequests===2800&&Number.isFinite(p.budget?.d1RowsRead)&&p.budget.d1RowsRead>0&&
  Number.isFinite(p.budget?.d1RowsWritten)&&p.budget.d1RowsWritten>0&&Number.isFinite(p.budget?.doRequests)&&p.budget.doRequests>0&&
  Number.isFinite(p.budget?.doGbSeconds)&&p.budget.doGbSeconds>0,'unverified bounded consumption budget');
 if(p.mode==='PROVIDER'){
  canonicalBrowserBudget(p.budget.browserBudget);
  inspectWebSocketBudget(p.budget.browserBudget.websocket);
  check(now+900000<=inspectCollectionPlan(p).runtimeDeadlineMs,'insufficient admitted runtime window');
 }
 return true;
}

function identity(p,s,{full=false,closed=true,requireNoRoutes=true}={}){
 check(s?.transaction===p.id&&s.accountId===p.production.accountId&&s.workerName===p.intent.workerName&&
  s.workerTag===p.intent.transactionTag&&hex.test(s.workerId??'')&&s.workerId!==p.production.workerId&&
  (!p.workerId||s.workerId===p.workerId)&&(!requireNoRoutes||s.noOtherIngress===true)&&s.previewsEnabled===false,'Worker identity, owner or ingress differs');
 if(closed)check(s.hostnameEnabled===false,'expected closed staging ingress');
 if(p.d1Id||full)check(p.d1Id===s.d1Id&&uuid.test(s.d1Id??'')&&s.d1Id!==p.production.d1Id&&
  s.d1Name===p.intent.d1Name&&s.syntheticOnly===true,'D1 identity or provenance differs');
 if(full)check(hex.test(s.doId??'')&&s.doId!==p.production.doId&&(!p.doId||s.doId===p.doId)&&s.sqliteClass==='StationArenaRoomEvents'&&
  uuid.test(s.versionId??'')&&uuid.test(s.deploymentId??'')&&s.trafficPercent===100&&s.independentOwnerAndBindings===true,'isolated active SQLite namespace or bindings differ');
 return s;
}
function checkedRun(p,x){
 const w=p.plannedWorkflow;
 check(x?.source==='github_actions'&&x.repositoryId===w.repositoryId&&x.actorId===w.actorId&&x.triggeringActorId===w.actorId&&
  x.workflowId===w.workflowId&&x.workflowPath===w.workflowPath&&x.ref===w.ref&&x.attempt===1&&
  Number.isSafeInteger(x.runId)&&x.runId>0&&Number.isSafeInteger(x.readyArtifactId)&&x.readyArtifactId>0&&
  tag.test(x.readyArtifactHash??'')&&x.parent===w.reviewedHead&&sha.test(x.head??'')&&x.head!==x.parent&&
  x.soleAddedPath==='.arena-live/start.json'&&x.transaction===p.id&&
  (p.mode!=='PROVIDER'||/^[A-Za-z0-9_-]{59}$/.test(x.controllerKey??'')),'wrong runner or preparation receipt');
}
function bindEvidence(p,x,label){
 check(x?.transaction===p.id&&x.appSource===p.release.appSource&&x.workerId===p.workerId&&
  x.d1Id===p.d1Id&&x.doId===p.doId&&x.versionId===p.managedVersion,'wrong '+label+' scope');
}

export async function executeStagingLifecycle({registry,ops,clock=Date.now},id){
 const required=['verifyPreflight','stageWorker','observe','stageDatabase','deployManaged','initializeSynthetic',
 'prepareRunner','activateOnce','browserEvidence','regressions','disableIngress','rollback','forward','telemetry','cleanup','observeProduction'];
 check(typeof registry?.read==='function'&&typeof registry?.compareAndSet==='function'&&
  required.every(k=>typeof ops?.[k]==='function'),'missing executable operator');
 let row=await registry.read(id);
 check(row?.id===id,'registry transaction differs');
 inspectAuthorization(row,clock());
 const input=()=>Object.freeze(copy(row));
 let pendingStep=null;
 const content=({revision,...rest})=>rest;
 const step=async(phase,patch={},strictRevision=false)=>{
  const fresh=await registry.read(id);
  check(fresh?.revision!=null&&eq(content(fresh),content(row))&&(!strictRevision||fresh.revision===row.revision),'transaction registry conflict');
  row=fresh;const before=row;
  const next={...copy(before),...copy(patch),phase};
  check(immutable.every(k=>eq(before[k],next[k])),'immutable transaction fields changed');
  pendingStep=next;
  const revision=await registry.compareAndSet(id,before.revision,next);
  check(revision!=null&&revision!==before.revision,'transaction registry conflict');
  const confirmed=await registry.read(id);
  check(confirmed?.revision===revision&&eq({...confirmed,revision:before.revision},next),'independent registry readback mismatch');
  row=confirmed;pendingStep=null;
 };
 const call=(name,...args)=>ops[name](input(),...args);
 // Projection for the already-reviewed encrypted handoff. This records a
 // subclaim on the lifecycle row; it never creates or consumes another
 // staging authorization. The controller must not publish or open ingress
 // until the existing makeAdmission() has used this compareAndClaim.
 const grantRegistry=Object.freeze({
  async read(idFromRunner){
   check(row.mode==='PROVIDER'&&idFromRunner===id&&row.phase==='EXPOSURE_DECLARED'&&row.attempts===1&&
    !row.runnerAdmission&&clock()<row.exposureEndsAt,'runner handoff is not available in this transaction');
   const fresh=await registry.read(id);
   check(fresh?.revision!=null&&eq(content(fresh),content(row)),'private lifecycle changed before browser grant');
   row=fresh;
   return {state:'AUTHORIZED',scope:liveScope,revision:row.revision,release:row.release,
    controllerKey:row.runner.controllerKey,ownerApproval:row.ownerApproval,browserBudget:row.budget.browserBudget,boundRunId:row.runner.runId,
    boundAttempt:row.runner.attempt,boundHead:row.runner.head};
  },
  async compareAndClaim(idFromRunner,revision,claim){
   const b=row.runner,k=claim?.run;
   if(row.mode!=='PROVIDER'||idFromRunner!==id||row.phase!=='EXPOSURE_DECLARED'||row.attempts!==1||row.runnerAdmission||
    revision!==row.revision||claim?.revision!==revision||claim?.state!=='CLAIMED'||claim.ownerApproval!==row.ownerApproval||
    claim.expires!==row.exposureEndsAt||clock()>=claim.expires||!tag.test(claim.readyHash??'')||!tag.test(claim.scopeHash??'')||
    claim.browserBudgetDigest!==canonicalBrowserBudget(row.budget.browserBudget)||
    !k||k.runId!==b.runId||k.attempt!==1||k.head!==b.head||k.repositoryId!==b.repositoryId||k.actorId!==b.actorId||
    k.event!=='push'||k.workflowId!==b.workflowId||k.ref!==b.ref||k.workflowPath!==b.workflowPath)return false;
   await step('EXPOSURE_DECLARED',{runnerAdmission:{runId:k.runId,attempt:k.attempt,head:k.head,readyHash:claim.readyHash,scopeHash:claim.scopeHash,browserBudgetDigest:claim.browserBudgetDigest,expires:claim.expires}},true);
   return true;
  }
 });
 const runtimeLimit=()=>row.mode==='PROVIDER'?inspectCollectionPlan(row).runtimeDeadlineMs:row.cleanupDeadline;
 const distant=ms=>check(clock()+ms<=Math.min(row.authorizedUntil,runtimeLimit(),row.exposureEndsAt??Infinity),'bounded release window exhausted');
 const pre=await call('verifyPreflight');
 check(pre?.mode===row.mode&&flags(pre,['admitted','archivePairVerified','baselineVerified','cleanupReady','runnerAvailable','adaptersExecutable']), 'operational preflight incomplete');
 inspectAuthorization(row,clock());
 await step(stages[0],{attempts:1,startedAt:clock()}); // CAS, before any provider mutation.
 let failure, primaryFailure, cleanupFailure, cleanup, metrics, browser, processor,latencyFailed=false;
 // Keep exact, independently observed identities until the durable write is
 // read back; a failed write must not erase the only same-turn cleanup scope.
 const allocation={};
 try{
  distant(900000);
  const a=await call('stageWorker');
  const w=identity(row,await call('observe'));
  check(a?.workerId===w.workerId,'allocation response differs from Worker readback');
  allocation.workerId=w.workerId;
  await step(stages[1],{workerId:w.workerId});
  distant(1000);const b=await call('stageDatabase');
  const d=await call('observe');
  const provisional={...row,d1Id:b?.d1Id};identity(provisional,d);
  check(uuid.test(b?.d1Id??'')&&b.d1Id===d.d1Id,'allocation response differs from D1 readback');
  allocation.d1Id=d.d1Id;
  await step(stages[2],{d1Id:d.d1Id});
  distant(1000);const uploaded=await call('deployManaged');
  const observationFailure=uploaded?.managedObservation&&uploaded.managedObservationFailure;
  const s=identity(row,uploaded?.managedObservation??await call('observe'),{full:true,requireNoRoutes:!observationFailure});
  check(s.moduleHash===frozenV2.managed&&s.versionId===uploaded?.versionId&&s.deploymentId===uploaded?.deploymentId&&
    s.initializations===1&&s.migrationTag==='sa-arena-staging-sqlite-v1','initial managed deployment not independently verified');
  allocation.doId=s.doId;
  if(observationFailure)throw observationFailure;
  await step(stages[3],{doId:s.doId,managedVersion:s.versionId,managedDeployment:s.deploymentId});
  distant(1000);const fixtures=await call('initializeSynthetic');
  bindEvidence(row,fixtures,'fixture');
  check(fixtures.syntheticOnly===true&&fixtures.fixtureQuestionCount>=8,'fixture provenance or count incomplete');
  distant(840000);const runner=await call('prepareRunner');checkedRun(row,runner);
  await step(stages[4],{runner});
  distant(840000);
  const opensAt=clock(), exposureEndsAt=Math.min(opensAt+row.exposureTargetMs,row.authorizedUntil,runtimeLimit());
  await step(stages[5],{exposureStartsAt:opensAt,exposureEndsAt});
  distant(1000);await call('activateOnce',grantRegistry);
  check(row.mode!=='PROVIDER'||row.runnerAdmission?.runId===row.runner.runId,'runner did not consume the lifecycle-owned handoff');
  check(identity(row,await call('observe'),{full:true,closed:false}).hostnameEnabled===true,'exact ingress handshake absent');
  browser=await call('browserEvidence');
  check(browser?.origin===row.intent.origin&&browser.runId===row.runner.runId&&browser.attempt===1&&browser.artifactVerified===true&&
   browser.receipt?.binding?.transaction===id&&browser.receipt.binding.source===row.release.appSource&&
   browser.receipt.binding.stagingVersion===row.managedVersion&&browser.receipt?.meta?.postWindowReloadVerified===true,'wrong browser receipt or persistence missing');
  if(row.mode==='PROVIDER')reconcileBrowserBudgetReceipt(row.budget.browserBudget,browser.receipt.requestBudget,row.runnerAdmission?.browserBudgetDigest);
  const bGate=qualifyBrowser(browser.receipt);
  check(browserEvidenceMayContinue(browser.receipt,bGate,{beforeProvider:true}),'browser continuity gate failed');
  latencyFailed=browser.receipt.outcome==='LATENCY_FAILED';
  await step(stages[6],{browserEvidenceHash:hash(browser.receipt),browserLatencyStatus:latencyFailed?'FAIL':'PASS',browserLatencyP95Ms:bGate.latency.p95Ms});
  distant(180000);
  const regression=await call('regressions');bindEvidence(row,regression,'regression');
  check(regression.mode===row.mode&&flags(regression,regressionNames),'mandatory successor regression failed');
  await step(stages[7],{regressionHash:hash(regression)});
  await call('disableIngress');
  identity(row,await call('observe'),{full:true});
  await step(stages[8],{ingressClosedAt:clock()});
  distant(1000);const retained=await call('rollback');
  const observedRollback=identity(row,await call('observe'),{full:true});
  check(retained?.deploymentId===observedRollback.deploymentId&&retained?.versionId===observedRollback.versionId&&
   observedRollback.versionId!==row.managedVersion&&observedRollback.moduleHash===frozenV2.rollback&&
   observedRollback.initializations===1&&flags(retained,['fenceVerified','historyPreserved','readOnlyVerified']),'rollback did not retain the exact fenced state');
  await step(stages[9],{rollbackVersion:observedRollback.versionId,rollbackStateHash:retained.stateHash});
  distant(1000);const restored=await call('forward');
  const f=identity(row,await call('observe'),{full:true});
  check(f.deploymentId===restored?.deploymentId&&f.versionId===restored?.versionId&&f.versionId!==row.rollbackVersion&&
   f.moduleHash===frozenV2.managed&&f.initializations===1&&flags(restored,['historyPreserved','fenceReleased','stateRecovered'])&&
   tag.test(restored.stateHash??'')&&restored.stateHash===row.rollbackStateHash,'forward did not restore the same fenced state');
  await step(stages[10],{forwardVersion:f.versionId});
  // Both fenced probes have reclosed public ingress. Collection follows its
  // own admitted deadlines even if the public handoff has expired.
  check(clock()<=Math.min(row.authorizedUntil,runtimeLimit()),'bounded runtime exhausted before collection');
  metrics=await call('telemetry');
   if(row.mode==='PROVIDER'){
    const upper=validateCollectionReceipt(row,metrics);
    check(clock()<inspectCollectionPlan(row).collectionDeadlineMs&&Object.entries(upper).every(([k,v])=>v<=row.budget[k]),'telemetry deadline or confidence interval exceeds admitted budget');
   }
  const t=assessTransactionTelemetry({...metrics,cleanupVerified:false,deletedAt:row.cleanupDeadline},{transaction:id,namespaceId:row.doId,versionId:row.managedVersion});
  check(metrics?.ingressClosedAt===row.ingressClosedAt&&metrics?.startedAt===row.exposureStartsAt&&metrics?.receiptAt<=clock()&&
   t.missing.every(x=>x==='CLEANUP_NOT_VERIFIED'),'transaction-scoped provider telemetry unavailable');
  processor={transaction:id,source:row.release.appSource,stagingVersion:row.managedVersion,kind:'cloudflare_observed',isolated:true,artifactMatched:true,
   telemetry:{status:'VERIFIED',workerRequests:metrics.workerRequests,d1Reads:metrics.d1RowsRead,d1Writes:metrics.d1RowsWritten,
    doRequests:metrics.requests.value,doGbSeconds:metrics.duration.value}};
  const used={workerRequests:metrics.workerRequests,d1RowsRead:metrics.d1RowsRead,d1RowsWritten:metrics.d1RowsWritten,
    doRequests:metrics.requests.value,doGbSeconds:metrics.duration.value};
  check(Object.entries(used).every(([k,v])=>Number.isFinite(v)&&v>=0&&Number.isFinite(metrics.aggregate?.[k])&&metrics.aggregate[k]>=v&&metrics.aggregate[k]<=row.budget[k])&&
   browserEvidenceMayContinue(browser.receipt,qualifyBrowser(browser.receipt,{provider:processor})),'full provider evidence or budget failed');
  await step(stages[11],{telemetryHash:hash(metrics)});
 }catch(e){
  failure=e;
  primaryFailure={phase:row.phase,...(pendingStep?{checkpoint:pendingStep.phase}:{}),
   name:e?.name??'Error',message:String(e?.message??e).slice(0,1024)};
 }
 finally{
  // Cleanup must run even when registry persistence fails. The adapter recovers
  // any partial allocation from independent exact inventory and the durable intent.
  try{
   // Recover only our exact last attempted checkpoint or our unchanged row.
   // An unrelated document edit can change the revision, not this transaction.
   // A conflicting row or expired recovery deadline must not authorize deletion.
   let admitted=false;
   for(let retry=0;retry<2;retry++){
    check(clock()<row.cleanupDeadline,'cleanup deadline exceeded');
    const fresh=await registry.read(id);
    check(fresh?.revision!=null&&fresh.id===id&&fresh.attempts===1&&
     (eq(content(fresh),content(row))||(pendingStep&&eq(content(fresh),content(pendingStep)))),'cleanup registry state diverged');
    check(stages.slice(0,13).includes(fresh.phase),'cleanup phase is not recoverable');
    row=fresh;pendingStep=null;
    check(Object.entries(allocation).every(([k,v])=>row[k]==null||row[k]===v),'cleanup identity conflicts with the confirmed registry');
    if(row.phase===stages[12]){
     check(Object.entries(allocation).every(([k,v])=>row[k]===v),'cleanup checkpoint missing verified allocation');
     admitted=true;break;
    }
    try{
     await step(stages[12],{...allocation,failure:primaryFailure?'STAGING_PHASE_FAILED':latencyFailed?'LATENCY_THRESHOLD':null,
      ...(primaryFailure?{primaryFailure}:{})});
     admitted=true;break;
    }catch(e){cleanupFailure??=e;}
   }
   check(admitted,'cleanup checkpoint could not be reconciled');
   cleanup=await ops.cleanup(input());
   check(cleanup?.transaction===id&&flags(cleanup,['workerAbsent','d1Absent','doAbsent','publicDenied'])&&
    exactTime(cleanup.verifiedAt)&&cleanup.verifiedAt<=clock(),'cleanup remains unresolved');
   const p=await call('observeProduction');
   check(eq(row.production,p),'production differs from verified baseline');
   await step(stages[13],{cleanupHash:hash(cleanup),cleanedAt:cleanup.verifiedAt});
  }catch(e){cleanupFailure=e;}
 }
 if(primaryFailure||cleanupFailure||row.phase!==stages[13]){
  const result={transaction:id,phase:row.phase,providerAdmission:false,
   error:failure?.message??primaryFailure?.message??cleanupFailure?.message??'cleanup not verified',
   ...(primaryFailure?{primaryFailure}:{}),...(cleanupFailure?{cleanupError:cleanupFailure.message}:{})};
  if(failure)Object.defineProperty(result,'cause',{value:failure});
  return result;
 }
 const t=assessTransactionTelemetry({...metrics,cleanupVerified:true,deletedAt:cleanup.verifiedAt},{transaction:id,namespaceId:row.doId,versionId:row.managedVersion});
 check(t.pass,'provider measurement and cleanup time do not reconcile');
 if(latencyFailed)return {transaction:id,phase:row.phase,providerAdmission:false,error:'LATENCY_THRESHOLD',latencyP95Ms:row.browserLatencyP95Ms};
 if(row.mode==='FIXTURE')return {transaction:id,phase:row.phase,providerAdmission:false,synthetic:true};
 await step(stages[14],{providerEvidenceHash:hash({metrics,processor,cleanup})});
 return {transaction:id,phase:row.phase,providerAdmission:true,productionAdmission:false};
}
