import {bindHostedBrowserReceipt,collectScopedTelemetry,bindScopedGraphql} from './observations.mjs';
import {cleanupExact} from './exact-cleanup.mjs';
import {switchVerifiedStaging,readProductionParity,frozenV2ServedAssets,bindStagingProviderOperations,bindProductionBaseline} from './provider-readback.mjs';
import {executeStagingLifecycle,regressionNames,release,inspectAuthorization} from './lifecycle.mjs';
import {serializeV2StagingUpload,frozenV2} from './staging-upload.mjs';
import {createPrivatePackageReader} from './package-reader.mjs';
import {makeBoundedOperations,inspectOperationalPlan,boundedPortNames} from './bounded-operations.mjs';
import {makeNativeDocsTransport} from './native-docs-transport.mjs';
import {makePrivateRegistry} from './private-registry.mjs';
import {makePrivateOperationalStore,makeDurableOperationalJournal,recoveryExecutorIdentity,inspectRecoveryAllocation} from './durable-operational-journal.mjs';
import {bindCloudflareSettlement,bindCloudflareAllocation,bindCloudflareCleanup,bindAllocationRecovery,readWorkerRoutes} from './provider-inventory.mjs';
import {uploadExactAssetBuckets} from './dot-assets.mjs';
import {bindSuccessorProbes} from './successor-probes.mjs';
import {inspectWebSocketBudget} from '../transport/browser-budget.mjs';
import {hash} from '../policy.mjs';
import {bindLiveHandoff} from './two-phase.mjs';

const check=(x,m)=>{if(!x)throw Error(m)};
const hex=/^[a-f0-9]{64}$/;
const target=t=>({name:t.intent.workerName,accountId:t.production.accountId,workerId:t.workerId,d1Id:t.d1Id,doId:t.doId});
const caps=['verifyPreflight','stageWorker','stageDatabase','observe','readStaging','uploadAssets','uploadWorker','initializeSynthetic',
 'prepareRunner','activateOnce','getBrowserArtifact','runSuccessorScenarios','disableIngress','fence','rollbackProbe','forwardProbe',
 'releaseFence','graphql','readDeploymentIntervals','readCleanupInventory','probeIngress','disableExactIngress','deleteExactWorker',
 'deleteExactD1','readProductionBaseline'];

export function createReviewedPackageReader(readArchive){
 return createPrivatePackageReader({readArchive,release,workerPins:frozenV2,servedAssets:frozenV2ServedAssets});
}

// The only archive I/O in provider mode occurs in the already-reserved
// preflight. The verified pair is retained in the private executor, never
// published, and copied on read so a consumer cannot alter a later upload.
export function makePreflightPackageCache(packages){
 check(typeof packages?.read==='function','private package reader unavailable');
 let loaded=false,started=false,pair;
 const expected=role=>release[role==='managed'?'managedZip':'rollbackZip'];
 return Object.freeze({
  async preload(context){
   check(!started&&typeof context?.account==='function'&&!context.signal?.aborted,'private archive preload is not admitted');
   started=true;const values={};
   for(const role of ['managed','rollback']){
    // Reserve the fixed one-read archive transport per role (including a
    // conservative reservation for locally materialized private bytes).
    context.account('driveApi');
    const a=await packages.read(role,context);
    check(!context.signal?.aborted&&a?.packageSha256===expected(role),'private package SHA not verified');
    values[role]=structuredClone(a);
   }
   pair=values;loaded=true;
  },
  async read(role){check(loaded&&['managed','rollback'].includes(role),'private archive pair not preflight-verified');return structuredClone(pair[role]);}
 });
}
export function composeStagingOperators({port,packages,readArchive,clock=Date.now,operationControl,providerTransport,packageCache}){
 if(packages==null&&typeof readArchive==='function')packages=createReviewedPackageReader(readArchive);
 check(typeof packages?.read==='function','transaction ports are not operationally connected');
 const cache=packageCache??makePreflightPackageCache(packages);
 const reader=t=>t?.mode==='PROVIDER'?cache:packages;
 if(providerTransport){
  const {request,fetchAsset,executePairedUpload,readOwner,fetcher,observe,queryD1}=providerTransport;
  check([request,readOwner,fetcher,observe,queryD1].every(f=>typeof f==='function')&&
   (typeof fetchAsset==='function'||typeof executePairedUpload==='function'&&operationControl?.stagingProvider?.pairedAssets===true),
   'concrete provider transports missing');
  const probes=bindSuccessorProbes({fetcher,observe,queryD1,clock});
  port={...port,uploadAssets:async(t,target,role,context)=>{
   const a=await reader(t).read(role);
   check(a?.packageSha256===release[role==='managed'?'managedZip':'rollbackZip'],'private package SHA not verified');
   return uploadExactAssetBuckets({transaction:t,target,files:a.files,expectedDigests:a.expectedDigests,request,fetchAsset,readOwner:c=>readOwner(t,target,c),clock,operationContext:context});
  },runSuccessorScenarios:(t,context)=>probes.runSuccessorScenarios(t,context)};
 }
 if(operationControl?.stagingProvider){
  const s=operationControl.stagingProvider;
  port={...port,uploadWorker:s.pairedAssets?s.uploadPair:s.uploadWorker,...(s.pairedAssets?{uploadAssets:()=>{throw Error('provider asset preparation requires the paired Worker mutation')}}:{}),fence:s.fence,releaseFence:s.releaseFence,...(s.supports('initializeSynthetic')?{initializeSynthetic:s.initializeSynthetic}:{}),...(s.supports('runSuccessorScenarios')?{runSuccessorScenarios:s.runSuccessorScenarios,rollbackProbe:s.rollbackProbe,forwardProbe:s.forwardProbe}:{}),...(s.readStaging?{readStaging:s.readStaging}:{}),
   ...(s.readDeploymentIntervals?{readDeploymentIntervals:s.readDeploymentIntervals}:{}),
   ...(s.disableIngress?{disableIngress:s.disableIngress}:{}),
   ...(providerTransport?.request?{graphql:bindScopedGraphql({request:providerTransport.request,clock})}:{})};
 }
 if(operationControl?.allocation){const a=operationControl.allocation;port={...port,stageWorker:a.stageWorker,stageDatabase:a.stageDatabase,observe:a.observe};}
 if(operationControl?.cleanup)port={...port,...operationControl.cleanup};
 if(operationControl?.preflight)port={...port,...operationControl.preflight};
 if(operationControl?.handoff){const h=operationControl.handoff;port={...port,prepareRunner:h.prepareRunner,activateOnce:h.activateOnce,getBrowserArtifact:h.getBrowserArtifact};}
 check(caps.every(name=>typeof port?.[name]==='function'),'transaction ports are not operationally connected');
 const portBeforePreflight=port.verifyPreflight;
 const suppliedPort={...port,verifyPreflight:async(t,...args)=>{
  if(t?.mode!=='PROVIDER')return portBeforePreflight(t,...args);
  const context=args.at(-1);await cache.preload(context);
  const proof=await portBeforePreflight(t,await cache.read('managed'),await cache.read('rollback'),context);
  operationControl?.recordPreflight?.(t,proof);return proof;
 }};
 const rawPort=operationControl?.refreshTransaction?Object.freeze(Object.fromEntries(caps.map(name=>[name,async(t,...args)=>{
  const context=args.at(-1),fresh=await operationControl.refreshTransaction(t,context);
  return suppliedPort[name](fresh,...args);
 }]))):suppliedPort;let bounded;
 // Fixture execution preserves the existing synthetic interface. Actual provider
 // execution requires one immutable, journal-backed controller before preflight.
 port=Object.freeze(Object.fromEntries(caps.map(name=>[name,(t,...args)=>{
  if(t?.mode!=='PROVIDER')return rawPort[name](t,...args);
  if(!bounded){
   check(name==='verifyPreflight'&&operationControl&&typeof operationControl.journal?.reserveCall==='function'&&typeof operationControl.journal?.reserveMutation==='function','bounded provider operation control required before claim');
   inspectWebSocketBudget(t.budget?.browserBudget?.websocket);
   bounded=makeBoundedOperations({...operationControl,transaction:t,port:rawPort,clock});
  }
  return bounded.port[name](t,...args);
 }])));
 const ctx=t=>({...target(t),versionId:t.phase==='ROLLBACK_VERIFIED'?t.rollbackVersion:t.managedVersion});
 const packageFor=async(t,role)=>{
  const a=await reader(t).read(role);
  check(a?.packageSha256===release[role==='managed'?'managedZip':'rollbackZip'],'private package SHA not verified');
  return a;
 };
 const paired=t=>t.mode==='PROVIDER'&&operationControl?.stagingProvider?.pairedAssets===true;
 const switchPort=t=>({
  readStaging:context=>port.readStaging(t,context),
  uploadWorker:(context,upload)=>port.uploadWorker(t,context,upload),
  uploadAssets:(context,role)=>port.uploadAssets(t,context,role),
  ...(paired(t)?{uploadPair:(context,plan)=>port.uploadWorker(t,context,plan)}:{})
 });
 return {
  verifyPreflight:async t=>t.mode==='PROVIDER'?port.verifyPreflight(t):port.verifyPreflight(t,await packageFor(t,'managed'),await packageFor(t,'rollback')),
  stageWorker:t=>port.stageWorker(t),
  stageDatabase:t=>port.stageDatabase(t),
  observe:t=>port.observe(t),
  async deployManaged(t){
   const a=await packageFor(t,'managed'),expected=target(t);
   if(paired(t))return port.uploadWorker(t,expected,{phase:'first-deploy',role:'managed',versionTag:'sa-v2-'+t.intent.workerName.split('-').at(-1)+'-managed'});
   const assetReceipt=await port.uploadAssets(t,expected,'managed');
   const observed=await port.readStaging(t,expected);
   const request=serializeV2StagingUpload({phase:'first-deploy',authorized:true,expected,production:t.production,observed,
    versionTag:'sa-v2-'+t.intent.workerName.split('-').at(-1)+'-managed',assetReceipt,moduleBytes:a.moduleBytes,headersBytes:a.headersBytes});
   return port.uploadWorker(t,expected,request);
  },
  initializeSynthetic:t=>port.initializeSynthetic(t),
  prepareRunner:t=>port.prepareRunner(t),
  activateOnce:(t,grantRegistry)=>port.activateOnce(t,grantRegistry),
  async browserEvidence(t){
   const x=await port.getBrowserArtifact(t);
   return bindHostedBrowserReceipt({transaction:t,...x});
  },
  async regressions(t){
   const r=await port.runSuccessorScenarios(t);
   check(r?.transaction===t.id&&r.workerId===t.workerId&&r.d1Id===t.d1Id&&r.doId===t.doId&&r.versionId===t.managedVersion&&
    r.syntheticOnly===true&&regressionNames.every(k=>r.scenarios?.[k]?.pass===true&&hex.test(r.scenarios[k].evidenceHash??'')),'successor-specific regression evidence incomplete');
   return {transaction:t.id,appSource:t.release.appSource,workerId:t.workerId,d1Id:t.d1Id,doId:t.doId,versionId:t.managedVersion,mode:t.mode,
    ...Object.fromEntries(regressionNames.map(k=>[k,true])),evidence:r.scenarios};
  },
  disableIngress:t=>port.disableIngress(t),
  async rollback(t){
   const expected=ctx(t),a=await packageFor(t,'rollback');
   const fence=await port.fence(t,expected);
   check(fence?.verified===true&&hex.test(fence.historyDigest??''),'verified write fence and historical digest required');
   const restored=await switchVerifiedStaging({phase:'rollback',expected,production:t.production,authorized:true,
    historicalDigest:fence.historyDigest,moduleBytes:a.moduleBytes,headersBytes:a.headersBytes,
    versionTag:'sa-v2-'+t.intent.workerName.split('-').at(-1)+'-rollback',provider:switchPort(t)});
   const p=await port.rollbackProbe(t,restored);
   check(p?.versionId===restored.versionId&&p.historyDigest===restored.historyDigest&&p.fenceVerified===true&&
    p.readOnlyVerified===true&&p.publicAccessReclosed===true,'rollback is not independently verified');
   return {...restored,fenceVerified:true,historyPreserved:true,readOnlyVerified:true,stateHash:restored.historyDigest};
  },
  async forward(t){
   const expected=ctx(t),a=await packageFor(t,'managed');
   const restored=await switchVerifiedStaging({phase:'forward',expected,production:t.production,authorized:true,
    historicalDigest:t.rollbackStateHash,moduleBytes:a.moduleBytes,headersBytes:a.headersBytes,
    versionTag:'sa-v2-'+t.intent.workerName.split('-').at(-1)+'-forward',provider:switchPort(t)});
   const p=await port.forwardProbe(t,restored);
   check(p?.versionId===restored.versionId&&p.historyDigest===restored.historyDigest&&p.stateRecovered===true&&
    p.publicAccessReclosed===true,'forward runtime state not independently verified');
   const released=await port.releaseFence(t,restored);
   check(released?.versionId===restored.versionId&&released.historyDigest===restored.historyDigest&&released.verified===true,'forward fence not safely released');
   return {...restored,historyPreserved:true,stateRecovered:true,fenceReleased:true,stateHash:restored.historyDigest};
  },
  telemetry:t=>collectScopedTelemetry({transaction:t,graphql:(r,options)=>port.graphql(t,r,options),readDeploymentIntervals:(x,options)=>port.readDeploymentIntervals(x,options),clock}),
  cleanup:t=>cleanupExact({context:{
   transaction:t.id,accountId:t.production.accountId,cleanupDeadlineMs:t.cleanupDeadline,production:t.production,
   staging:{hostname:t.intent.origin,worker:t.workerId?{id:t.workerId,name:t.intent.workerName,tag:t.intent.transactionTag}:null,
   d1:t.d1Id?{id:t.d1Id,name:t.intent.d1Name}:null,do:t.doId?{id:t.doId,workerId:t.workerId,className:'StationArenaRoomEvents'}:null}
  },provider:{
   inspect:x=>port.readCleanupInventory(t,x),probeIngress:x=>port.probeIngress(t,x),
   disableIngress:x=>port.disableExactIngress(t,x),deleteWorker:x=>port.deleteExactWorker(t,x),deleteD1:x=>port.deleteExactD1(t,x)
  },now:clock}),
  observeProduction:t=>port.readProductionBaseline(t)
 };
}

// Both records use the same private native document and revision guard. No
// live journal is created here; its immutable admitted plan must already exist.
export async function bindPrivateExecution({docs,id,executorId,executorKey,verifyMutation,reconcilePending,cloudflareRequest,packages,fetcher,fetchAsset,executePairedUpload,githubTransport,readProductionBaseline,protectedRuntime,clock=Date.now}){
 const transport=makeNativeDocsTransport(docs),binding={documentId:docs.documentId,tabId:docs.tabId,...transport};
 const registry=makePrivateRegistry(binding);
 const transaction=await registry.read(id);
 inspectAuthorization(transaction,clock());
 const plan=transaction.budget.operationalPlan;
 inspectOperationalPlan(transaction,plan,clock());
 check(typeof verifyMutation==='function'&&typeof reconcilePending==='function','provider settlement verifiers missing');
 const store=makePrivateOperationalStore(binding);
 // Read the exact pre-existing journal before obtaining a lease. An absent,
 // unbound or already leased record cannot dispatch even a preflight port.
 const current=await store.read(id);
 check(current.record.executor===null,'operational executor already held');
 const journal=makeDurableOperationalJournal({store,transaction,plan,executorId,executorKey,clock});
 const settlement=bindCloudflareSettlement({request:cloudflareRequest});
 const stagingProvider=bindStagingProviderOperations({request:cloudflareRequest,packages,fetcher,fetchAsset,executePairedUpload,clock});
 const allocator=bindCloudflareAllocation({request:cloudflareRequest,clock});
 const allocation={stageWorker:allocator.stageWorker,stageDatabase:allocator.stageDatabase,async observe(t,context){
  // Read the independently settled exact ID from the same existing journal,
  // never infer an allocation ID from a name after a crash.
  context.account('driveApi',2);const e=await journal.evidence();
  const receipts=Object.values(e.mutations).filter(x=>['VERIFIED','RECONCILED'].includes(x.state)&&x.outcome==='APPLIED');
  const pick=port=>{const r=receipts.filter(x=>x.port===port);check(r.length===1&&r[0].allocationReceipt,'exact allocation settlement unavailable');return r[0].allocationReceipt;};
  if(['CLAIMED','WORKER_BOUND'].includes(t.phase))return allocator.observeAllocated(t,context,{...pick('stageWorker'),...(t.phase==='WORKER_BOUND'?pick('stageDatabase'):{})});
  check(receipts.filter(x=>x.port==='uploadWorker'&&x.phase==='D1_BOUND').length===1,'initial deployment journal proof unavailable');
  const routes=await readWorkerRoutes({accountId:t.production.accountId,request:cloudflareRequest,operationContext:context});
  check(routes.every(r=>r.script!==t.intent.workerName),'unexpected active staging zone route');
  return stagingProvider.observeBoundRuntime(t,context);
 }};
 const cleanup=typeof fetcher==='function'?bindCloudflareCleanup({request:cloudflareRequest,fetcher,clock}):null;
 const preflightPorts=protectedRuntime?bindProtectedPreflight({request:cloudflareRequest,protectedRuntime,cleanup,plan,clock}):null;
 if(preflightPorts)readProductionBaseline=preflightPorts.readProductionBaseline;
 let preflight;
 const recordPreflight=(t,proof)=>{check(t.id===id,'preflight scope differs');preflight=structuredClone(proof)};
 const handoff=githubTransport?bindLiveHandoff({...githubTransport,clock,observeStage:async(t,c)=>stagingProvider.observeActivation(t,c,await readProductionBaseline(t,c),preflight),openIngress:stagingProvider.openActivation,closeIngress:stagingProvider.closeActivation,verifyIngress:stagingProvider.verifyActivation}):null;
 // The exact Cloudflare identity/ingress cases always use independent GET
 // verification. A failure is never replaced with a caller-provided success.
 const verify=async(op,r,ctx)=>{
  const proof=await (settlement.supports(op.port)?settlement.verifyMutation(op,r,ctx):stagingProvider.supports(op.port)?stagingProvider.verifyMutation(op,r,ctx):handoff?.supports(op.port)?handoff.verifyMutation(op,r,ctx):verifyMutation(op,r,ctx));
  // Independent provider attachment verification at initial activation;
  // the existing external runner verifier still must prove its own receipt.
  if(op.port==='activateOnce'&&!handoff&&stagingProvider.pairedAssets&&proof?.independent===true&&proof.settled===true&&proof.outcome==='APPLIED')await stagingProvider.verifyServedAssets(ctx.transaction,ctx,'managed',ctx.transaction.managedVersion);
  return proof;
 };
 const reconcile=async(op,ctx)=>{
  const proof=await (settlement.supports(op.port)?settlement.reconcilePending(op,ctx):stagingProvider.supports(op.port)?stagingProvider.reconcilePending(op,ctx):handoff?.supports(op.port)?handoff.reconcilePending(op,ctx):reconcilePending(op,ctx));
  if(op.port==='activateOnce'&&!handoff&&stagingProvider.pairedAssets&&proof?.independent===true&&proof.settled===true&&proof.outcome==='APPLIED')await stagingProvider.verifyServedAssets(ctx.transaction,ctx,'managed',ctx.transaction.managedVersion);
  return proof;
 };
 const refreshTransaction=async(t,context)=>{
  check(t?.id===id&&typeof context?.account==='function'&&!context.signal?.aborted,'private transaction refresh is not budgeted');
  // The actual native read invokes Docs and Drive metadata once each.
  context.account('driveApi',2);
  const fresh=await registry.read(id);
  const content=({revision,...rest})=>rest;
  check(!context.signal?.aborted&&fresh.revision!=null&&hash(content(fresh))===hash(content(t)),'private lifecycle changed during journal reservation');
  return fresh;
 };
 return {registry,operationControl:{plan,journal,verifyMutation:verify,reconcilePending:reconcile,refreshTransaction,stagingProvider,allocation,cleanup,preflight:preflightPorts,handoff,recordPreflight}};
}
export function executeBoundStaging({registry,port,packages,readArchive,clock,operationControl,privateExecution,providerTransport,githubTransport},id){
 if(privateExecution){
  check(!registry&&!operationControl,'ambiguous private execution binding');
  // Validate the full existing port set before touching the private lease.
  check(providerTransport&&caps.filter(n=>!['uploadAssets','runSuccessorScenarios','uploadWorker','fence','releaseFence','initializeSynthetic','rollbackProbe','forwardProbe','readStaging','readDeploymentIntervals','disableIngress','graphql','stageWorker','stageDatabase','observe','readCleanupInventory','probeIngress','disableExactIngress','deleteExactWorker','deleteExactD1',...(privateExecution.protectedRuntime?['verifyPreflight','readProductionBaseline']:[]),...(githubTransport?['prepareRunner','activateOnce','getBrowserArtifact']:[])].includes(n)).every(name=>typeof port?.[name]==='function')&&(typeof packages?.read==='function'||typeof readArchive==='function'),'transaction ports are not operationally connected');
  return (async()=>{
   const packageReader=packages??createReviewedPackageReader(readArchive);
   const packageCache=makePreflightPackageCache(packageReader);
   const bound=await bindPrivateExecution({...privateExecution,id,clock,cloudflareRequest:providerTransport.request,packages:packageCache,fetcher:providerTransport.fetcher,fetchAsset:providerTransport.fetchAsset,executePairedUpload:providerTransport.executePairedUpload,githubTransport,readProductionBaseline:port.readProductionBaseline});
   const ops=composeStagingOperators({port,packages:packageReader,packageCache,clock,operationControl:bound.operationControl,providerTransport});
   await bound.operationControl.journal.claimExecutor();
   let result,primary;
   try{result=await executeStagingLifecycle({registry:bound.registry,ops,clock},id)}catch(error){primary=error}
   try{await finalizePrimaryLease({registry:bound.registry,journal:bound.operationControl.journal,id})}catch(error){
    const failure=primary??result?.cause??(result?.primaryFailure?new Error(result.error):null);
    if(failure){
     const errors=[failure,...(result?.cleanupError?[new Error(result.cleanupError)]:[]),error];
     throw new AggregateError(errors,failure.message,{cause:failure});
    }
    throw error;
   }
   if(primary)throw primary;
   return result;
  })();
 }
 return executeStagingLifecycle({registry,ops:composeStagingOperators({port,packages,readArchive,clock,operationControl,providerTransport}),clock},id);
}

// A completed provider operation is not a completed lifecycle. Retain the
// exact primary lease when cleanup was not independently persisted. The
// recovery runner needs that lease even if every mutation INTENT was settled.
export async function finalizePrimaryLease({registry,journal,id}){
 const t=await registry.read(id);
 check(t?.id===id&&t.owner==='CHATGPT'&&t.mode==='PROVIDER','primary lease lifecycle scope differs');
 const preclaim=t.phase==='AUTHORIZED'&&t.attempts===0;
 const cleaned=['CLEANED','PROVIDER_VERIFIED'].includes(t.phase)&&t.attempts===1&&
  hex.test(t.cleanupHash??'')&&Number.isSafeInteger(t.cleanedAt)&&t.cleanedAt>0;
 check(preclaim||cleaned,'incomplete lifecycle; primary lease retained for independent recovery');
 await journal.releaseExecutor();
 return true;
}

// Read-only companion, explicitly downstream from a separately admitted release.
export function observeAdmittedProduction({expected,port,fetcher,source,fingerprint}){
 return readProductionParity({expected,readProvider:x=>port.readProduction(x),fetcher,source,fingerprint});
}

// Preparation-only host binding. All readiness observations must be obtained
// from the actual protected runtime. This cannot grant the transaction.
export function bindProtectedPreflight({request,protectedRuntime,cleanup,plan,clock=Date.now}){
 const {readHistoryDigest,observeRunner,observeRecovery,observeAdmission}=protectedRuntime??{};
 const single=plan?.cleanupMode==='single-controller'&&!plan.recovery;
 check([request,readHistoryDigest,observeRunner,observeAdmission].every(f=>typeof f==='function')&&(single||typeof observeRecovery==='function'),'protected runtime observations unavailable');
 if(single)check(['readCleanupInventory','probeIngress','disableExactIngress','deleteExactWorker','deleteExactD1'].every(k=>typeof cleanup?.[k]==='function'),'exact cleanup adapters unavailable');
 const readProductionBaseline=bindProductionBaseline({request,readHistoryDigest,clock});
 async function verifyPreflight(t,managed,rollback,c){
  inspectAuthorization(t,clock());inspectOperationalPlan(t,t.budget.operationalPlan,clock());
  check(typeof c?.account==='function'&&c.signal instanceof AbortSignal&&!c.signal.aborted&&
   managed?.packageSha256===release.managedZip&&rollback?.packageSha256===release.rollbackZip&&
   managed.source===release.appSource&&rollback.source===release.appSource,'private archive pair or reservation differs');
  const baseline=await readProductionBaseline(t,c);
  check(hash(baseline)===hash(t.production),'production baseline differs');
  const admittedPlan=t.budget.operationalPlan;
  check(!single||hash(admittedPlan)===hash(plan),'single-controller plan differs');
  const r=await observeRunner(t,c);
  const w=t.plannedWorkflow,controllerSha=single?w.reviewedHead:admittedPlan.recovery?.primary?.head;
  check(/^[a-f0-9]{40}$/.test(controllerSha??''),'protected controller SHA missing');
  check(r?.repositoryId===w.repositoryId&&r.workflowId===w.workflowId&&r.reviewedHead===w.reviewedHead&&r.workflowPath===w.workflowPath&&
   r.ref===w.ref&&r.active===true&&r.unarmed===true,'existing live browser runner unavailable');
  if(!single){
   const recovery=await observeRecovery(t,c);
   check(recovery?.transaction===t.id&&recovery.controllerSha===controllerSha&&recovery.independent===true&&recovery.ready===true&&
    recovery.deadlineMs===t.cleanupDeadline&&recovery.journalBound===true&&recovery.terminationVerified===true,'independent recovery admission missing');
  }
  const admission=await observeAdmission(t,c);
  check(admission?.transaction===t.id&&admission.controllerSha===controllerSha&&admission.planHash===hash(t.budget.operationalPlan)&&
   admission.resourceAdmitted===true&&admission.telemetryAdmitted===true&&admission.additionalEur===0&&admission.cleanupReserveVerified===true&&
   admission.transportsExecutable===true&&!c.signal.aborted&&clock()<c.deadlineMs,'resource, telemetry or transport admission unavailable');
  return {mode:'PROVIDER',admitted:true,archivePairVerified:true,baselineVerified:true,cleanupReady:true,runnerAvailable:true,adaptersExecutable:true};
 }
 return Object.freeze({verifyPreflight,readProductionBaseline});
}

// Cleanup uses the same private registry, journal and exact provider readback.
// Single-controller takeover requires a settled journal. Legacy recovery
// requires proof of primary termination and reconciliation of any pending allocation.
// This intentionally does not resume normal release phases or award acceptance.
export async function recoverBoundStaging({docs,id,request,fetcher,readHistoryDigest,observeRun,observeTermination,executorId:cleanupExecutorId,executorKey,auditRequest,clock=Date.now}){
 const native=makeNativeDocsTransport(docs),binding={documentId:docs.documentId,tabId:docs.tabId,...native};
 const registry=makePrivateRegistry(binding),store=makePrivateOperationalStore(binding);
 let t=await registry.read(id);
 check(t.mode==='PROVIDER'&&t.owner==='CHATGPT'&&t.id===id,'foreign recovery transaction');
 if(t.attempts===0&&t.phase==='AUTHORIZED')return {transaction:id,status:'NOT_STARTED',providerAdmission:false};
 if(['CLEANED','PROVIDER_VERIFIED'].includes(t.phase))return {transaction:id,status:'ALREADY_CLEANED',providerAdmission:false};
 check(t.attempts===1&&['CLAIMED','WORKER_BOUND','D1_BOUND','MANAGED_BOUND','BROWSER_BOUND','EXPOSURE_DECLARED','BROWSER_VERIFIED','REGRESSIONS_VERIFIED','INGRESS_DISABLED','ROLLBACK_VERIFIED','FORWARD_VERIFIED','TELEMETRY_OBSERVED','CLEANUP_PENDING'].includes(t.phase)&&
  clock()<Math.min(t.cleanupDeadline,t.authorizedUntil),'recovery transaction unavailable');
 const plan=t.budget.operationalPlan,p=plan.recovery;
 const single=plan.cleanupMode==='single-controller'&&!p;
 const executorId=single?cleanupExecutorId:recoveryExecutorIdentity(p,'recovery');
 check(hex.test(executorId??''),'cleanup invocation identity unavailable');
 const settlement=bindCloudflareSettlement({request}),cleanup=bindCloudflareCleanup({request,fetcher,clock});
 const baseline=bindProductionBaseline({request,readHistoryDigest,clock});
 const state=await store.read(id);
 let projected=inspectRecoveryAllocation({transaction:t,record:state.record});
 check(projected.cleanupEligible||p?.kind==='local-primary','unresolved provider outcome; no blind recovery');
 inspectOperationalPlan({...t,phase:'CLEANUP_PENDING'},plan,clock(),{recoveryOnly:true});
 const journal=makeDurableOperationalJournal({store,transaction:t,plan,executorId,executorKey,observeRun,observeTermination,clock});
 const claimed=await journal.claimRecoveryExecutor();
 check(hash(claimed)===hash(projected),'recovery allocation changed during takeover');
 if(!projected.cleanupEligible){
  const evidence=await journal.evidence();
  const [pending]=await journal.pending({transaction:id});
  check(pending?.operationId===projected.unresolved[0],'allocation recovery intent differs');
  // Charge the existing cleanup read reservation before independent network
  // reads. Full dependency checks and deletion remain in cleanupExact.
  const port='readCleanupInventory';
  const now=clock(),deadlineMs=Math.min(now+plan.ports[port].timeoutMs,t.cleanupDeadline,t.authorizedUntil);
  check(deadlineMs>now,'allocation recovery deadline exceeded');
  const signal=AbortSignal.timeout(deadlineMs-now);
  const ticket=await journal.reserveCall({transaction:id,operationId:hash({id,recover:pending.operationId}),
   lane:'cleanup',phase:'CLEANUP_PENDING',port,signal});
  const spent={};
  const context={signal,deadlineMs,stoppedAt:evidence.recovery.stoppedAt,account(kind,n=1){
   signal.throwIfAborted();
   spent[kind]=(spent[kind]??0)+n;
   check(Number.isSafeInteger(n)&&n>0&&spent[kind]<=ticket.unitCaps[kind],'allocation recovery unit budget exhausted');
  }};
  const proof=await bindAllocationRecovery({request,auditRequest,clock})(t,pending,context);
  check(proof?.independent===true&&proof.settled===true&&proof.outcome==='APPLIED'&&
   proof.transaction===id&&proof.operationId===pending.operationId,'allocation recovery readback incomplete');
  await journal.finish({...pending,state:'RECONCILED',outcome:'APPLIED',allocationReceipt:proof.allocationReceipt,
   auditEventId:proof.auditEventId,signal});
  projected=inspectRecoveryAllocation({transaction:t,record:await journal.evidence()});
  check(projected.cleanupEligible,'allocation recovery settlement incomplete');
 }

 const content=({revision,...rest})=>rest;
 let fresh=await registry.read(id);
 check(hash(content(fresh))===hash(content(t)),'lifecycle changed during recovery takeover');
 t=fresh;
 const next={...t,...projected.identities,phase:'CLEANUP_PENDING',recoveryStatus:single?'PRIMARY_LEASE_FENCED':'PRIMARY_TERMINATED'};
 if(hash(content(next))!==hash(content(t))){
  const revision=await registry.compareAndSet(id,t.revision,next);check(revision,'recovery lifecycle CAS failed');
  fresh=await registry.read(id);check(fresh.revision===revision&&hash(content(fresh))===hash(content(next)),'recovery lifecycle readback differs');t=fresh;
 }
 const selected={...cleanup,readProductionBaseline:baseline};
 const port=Object.fromEntries(boundedPortNames.map(name=>[name,async(tx,...args)=>{
  check(Object.hasOwn(selected,name),'normal phase forbidden during recovery');
  const c=args.at(-1);c.account('driveApi',2);const current=await registry.read(id);
  check(hash(content(current))===hash(content(tx)),'recovery lifecycle changed');
  return selected[name](current,...args);
 }]));
 const bounded=makeBoundedOperations({transaction:t,plan,port,journal,clock,recoveryOnly:true,
  verifyMutation:settlement.verifyMutation,reconcilePending:settlement.reconcilePending}).port;
 const context={transaction:id,accountId:t.production.accountId,cleanupDeadlineMs:t.cleanupDeadline,production:t.production,
  staging:{hostname:t.intent.origin,worker:t.workerId?{id:t.workerId,name:t.intent.workerName,tag:t.intent.transactionTag}:null,
   d1:t.d1Id?{id:t.d1Id,name:t.intent.d1Name}:null,do:t.doId?{id:t.doId,workerId:t.workerId,className:'StationArenaRoomEvents'}:null}};
 const result=await cleanupExact({context,now:clock,provider:{
  inspect:x=>bounded.readCleanupInventory(t,x),probeIngress:x=>bounded.probeIngress(t,x),
  disableIngress:x=>bounded.disableExactIngress(t,x),deleteWorker:x=>bounded.deleteExactWorker(t,x),deleteD1:x=>bounded.deleteExactD1(t,x)}});
 check(result.complete&&hash(await bounded.readProductionBaseline(t))===hash(t.production),'recovery production baseline differs');
 fresh=await registry.read(id);check(hash(content(fresh))===hash(content(t)),'recovery completion lifecycle changed');
 const done={...fresh,phase:'CLEANED',cleanupHash:hash(result),cleanedAt:result.verifiedAt};
 const revision=await registry.compareAndSet(id,fresh.revision,done);check(revision,'recovery completion CAS failed');
 const confirmed=await registry.read(id);check(confirmed.revision===revision&&hash(content(confirmed))===hash(content(done)),'recovery completion readback differs');
 await journal.releaseExecutor();
 return {transaction:id,status:single?'CLEANED_AFTER_CAS_FENCE':'CLEANED_AFTER_PRIMARY_TERMINATION',providerAdmission:false,productionAdmission:false};
}
