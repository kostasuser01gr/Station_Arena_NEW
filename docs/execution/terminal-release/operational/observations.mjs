import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {makeBrowserBudget,inspectWebSocketBudget} from '../transport/browser-budget.mjs';
import {permitBytes} from '../transport/admission.mjs';
import {qualifyBrowser,browserEvidenceMayContinue} from '../transport/boundary.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const check=(v,m)=>{if(!v)throw Error(m)};
const isCount=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const sha=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{32}$/;

// The canonical allocation is private and immutable before claim. The runner's
// receipt must describe exactly that allocation, not just any valid partition.
export function canonicalBrowserBudget(p){
 const keys=['aggregate','nonBrowser','reserve','setup','sustain','verification',...(p?.websocket?['websocket']:[])];
 check(p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).sort().join(',')===keys.join(','),'canonical browser budget missing or malformed');
 makeBrowserBudget(p,1,()=>0);
 return hash(permitBytes(p));
}
export function reconcileBrowserBudgetReceipt(plan,receipt,admittedDigest){
 const digest=canonicalBrowserBudget(plan);
 check(admittedDigest===digest,'signed browser budget digest differs');
 const phases=['setup','sustain','verification'];
 const allocation=Object.fromEntries(phases.map(k=>[k,plan[k]]));
 const browser=phases.reduce((sum,k)=>sum+plan[k],0);
 check(receipt?.failed===false&&receipt.aggregate===plan.aggregate&&receipt.nonBrowser===plan.nonBrowser&&
  receipt.reserve===plan.reserve&&receipt.browser===browser&&
  receipt.allocation&&permitBytes(receipt.allocation).equals(permitBytes(allocation)),'browser receipt allocation or budget status differs');
 check(receipt.admitted&&Object.keys(receipt.admitted).sort().join(',')===phases.slice().sort().join(',')&&
  phases.every(k=>Number.isSafeInteger(receipt.admitted[k])&&receipt.admitted[k]>=0&&receipt.admitted[k]<=plan[k]),'browser receipt phase counters invalid');
 const used=phases.reduce((sum,k)=>sum+receipt.admitted[k],0);
 check(used+plan.nonBrowser+plan.reserve<=plan.aggregate,'browser receipt consumes reserved aggregate capacity');
 if(plan.websocket){
  inspectWebSocketBudget(plan.websocket);const w=receipt.websocket;
  check(w&&permitBytes(w.allocation).equals(permitBytes(plan.websocket))&&w.clients&&Object.keys(w.clients).length<=25,'WebSocket receipt allocation differs');
  for(const k of ['connections','inbound','outbound']){
   const max=plan.websocket['perClient'+k[0].toUpperCase()+k.slice(1)];
   check(Number.isSafeInteger(w.admitted?.[k])&&w.admitted[k]>=0&&w.admitted[k]<=plan.websocket[k]&&Object.values(w.clients).every(c=>Number.isSafeInteger(c[k])&&c[k]>=0&&c[k]<=max)&&Object.values(w.clients).reduce((a,c)=>a+c[k],0)===w.admitted[k],'WebSocket receipt counter differs: '+k);
  }
  check(w.admitted.connections<=used,'WebSocket connections exceed browser requests');
 }
 return digest;
}

export function bindHostedBrowserReceipt({transaction,run,artifact,artifactBytes,contents}){
 const r=transaction.runner;
 check(r?.attempt===1&&run?.id===r.runId&&run.run_attempt===r.attempt&&run.head_sha===r.head&&run.workflow_id===r.workflowId&&
  run.path===r.workflowPath&&run.repository?.id===r.repositoryId&&run.head_repository?.id===r.repositoryId&&
  run.actor?.id===r.actorId&&run.triggering_actor?.id===r.triggeringActorId&&run.event==='push'&&
  r.ref==='refs/heads/candidate/device-first-20261209'&&run.head_branch===r.ref.slice(11)&&run.status==='completed'&&['success','failure'].includes(run.conclusion),'hosted run does not match the authorized browser attempt');
 check(Number.isSafeInteger(artifact?.id)&&artifact.id>0&&artifact.id!==r.readyArtifactId&&artifact.expired===false&&
  artifact.name==='arena-live-sanitized-'+r.runId+'-attempt-'+r.attempt&&artifact.workflow_run?.id===r.runId&&
  artifact.workflow_run?.head_sha===r.head&&artifact.workflow_run?.repository_id===r.repositoryId&&
  artifact.workflow_run?.head_repository_id===r.repositoryId&&
  artifactBytes instanceof Uint8Array&&artifactBytes.length>0&&artifactBytes.length<=15_000_000&&
  artifact.digest==='sha256:'+hash(artifactBytes),'wrong hosted diagnostic artifact bytes');
 check(typeof contents==='function','trusted archive decoder required');
 const z=contents(artifactBytes);
 check(!Object.hasOwn(z,'binding'),'public browser artifact contains private scope');
 const {bindingDigest,...receipt}=z;
 const binding={transaction:transaction.id,source:transaction.release.appSource,stagingVersion:transaction.managedVersion};
 check(((z?.outcome==='PASS'&&run.conclusion==='success')||(z?.outcome==='LATENCY_FAILED'&&run.conclusion==='failure'))&&z?.meta?.driverSha===run.head_sha&&z?.meta?.source===binding.source&&z?.meta?.providerTelemetry==='NOT_AVAILABLE'&&
  typeof bindingDigest==='string'&&sha.test(bindingDigest)&&bindingDigest===hash(JSON.stringify(binding)),'browser receipt and exact private binding differ');
 reconcileBrowserBudgetReceipt(transaction.budget?.browserBudget,receipt.requestBudget,transaction.runnerAdmission?.browserBudgetDigest);
 const bound={...receipt,binding};
 if(run.conclusion==='failure')check(browserEvidenceMayContinue(bound,qualifyBrowser(bound),{beforeProvider:true}),'failed browser receipt is not a complete latency-only result');
 return {origin:transaction.intent.origin,runId:r.runId,attempt:r.attempt,artifactVerified:true,receipt:bound};
}

// The immutable preflight policy reserves time for cleanup. Its values must
// be admitted from real operational evidence, not inferred from analytics.
const positiveMs=n=>Number.isSafeInteger(n)&&n>0;
const maxTimer=2147483647;
export function inspectCollectionPlan(t){
 const p=t?.quota?.collectionPlan;
 check(p&&['runtimeDeadlineMs','collectionDeadlineMs','cleanupReserveMs','minLagMs','maxReadMs'].every(k=>positiveMs(p[k]))&&
  p.maxReadMs<=maxTimer&&p.minLagMs<=maxTimer&&positiveMs(t.authorizedUntil)&&positiveMs(t.cleanupDeadline)&&
  p.runtimeDeadlineMs+Math.max(p.minLagMs,p.maxReadMs)+p.maxReadMs<p.collectionDeadlineMs&&
  p.collectionDeadlineMs+p.cleanupReserveMs<=t.cleanupDeadline&&t.cleanupDeadline<=t.authorizedUntil,
  'unadmitted telemetry collection deadline or cleanup reserve');
 return p;
}

const query=`query StationArenaScoped($a:string!,$w:string!,$d:string!,$n:string!,$s:Time!,$e:Time!){
 viewer{accounts(filter:{accountTag:$a}){
  w:workersInvocationsAdaptive(limit:1,filter:{scriptName:$w,datetime_geq:$s,datetime_lt:$e}){sum{requests} avg{sampleInterval} confidence(level:0.95){sum{requests{estimate lower upper sampleSize}}}}
  d:d1AnalyticsAdaptiveGroups(limit:1,filter:{databaseId:$d,datetime_geq:$s,datetime_lt:$e}){sum{rowsRead rowsWritten} avg{sampleInterval} confidence(level:0.95){sum{rowsRead{estimate lower upper sampleSize} rowsWritten{estimate lower upper sampleSize}}}}
  r:durableObjectsInvocationsAdaptiveGroups(limit:1,filter:{namespaceId:$n,datetime_geq:$s,datetime_lt:$e}){sum{requests} avg{sampleInterval} confidence(level:0.95){sum{requests{estimate lower upper sampleSize}}}}
  p:durableObjectsPeriodicGroups(limit:1,filter:{namespaceId:$n,datetime_geq:$s,datetime_lt:$e}){
   sum{duration rowsRead rowsWritten outboundWebsocketMsgCount}
   avg{sampleInterval}
   confidence(level:0.95){sum{
    duration{estimate lower upper sampleSize}
    rowsRead{estimate lower upper sampleSize}
    rowsWritten{estimate lower upper sampleSize}
    outboundWebsocketMsgCount{estimate lower upper sampleSize}
   }}
  }
  storage:durableObjectsSqlStorageGroups(limit:1,filter:{namespaceId:$n,datetime_geq:$s,datetime_lt:$e}){max{storedBytes}}
 }}
}`;
// Raw read port for the existing bounded executor. Only the exact scoped
// collection query is allowed; the outer operation owns the reservation.
export function bindScopedGraphql({request,clock=Date.now}){
 check(typeof request==='function'&&typeof clock==='function','authenticated analytics transport missing');
 return async(t,body,options,c)=>{
  const v=body?.variables;
  check(t?.mode==='PROVIDER'&&t.owner==='CHATGPT'&&t.attempts===1&&t.phase==='FORWARD_VERIFIED'&&
   body?.query===query&&v&&Object.keys(v).sort().join(',')==='a,d,e,n,s,w'&&
   hex.test(t.production?.accountId??'')&&v.a===t.production.accountId&&
   v.w===t.intent?.workerName&&/^station-arena-isolated-[a-f0-9]{6,16}$/.test(v.w)&&
   uuid.test(v.d??'')&&v.d===t.d1Id&&v.d!==t.production.d1Id&&
   hex.test(v.n??'')&&v.n===t.doId&&v.n!==t.production.doId,
   'unapproved scoped analytics request');
  const plan=inspectCollectionPlan(t),start=Date.parse(v.s),end=Date.parse(v.e);
  check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&new Date(start).toISOString()===v.s&&new Date(end).toISOString()===v.e&&
   start<end&&((start===t.exposureStartsAt&&end===t.ingressClosedAt)||
   (start===t.startedAt&&end>=t.ingressClosedAt&&end<=plan.runtimeDeadlineMs)),
   'unapproved analytics observation window');
  const deadlineMs=Math.min(options?.deadlineMs,c?.deadlineMs,plan.collectionDeadlineMs,t.cleanupDeadline,t.authorizedUntil);
  check(Number.isSafeInteger(deadlineMs)&&clock()<deadlineMs&&typeof c?.account==='function'&&
   options?.signal instanceof AbortSignal&&c.signal instanceof AbortSignal&&!options.signal.aborted&&!c.signal.aborted,
   'analytics reservation or deadline unavailable');
  const signal=AbortSignal.any([options.signal,c.signal]);
  c.account('cloudflareApi');
  const response=await request({method:'POST',path:'/graphql',body},{...c,signal,deadlineMs});
  check(!signal.aborted&&clock()<deadlineMs,'analytics response exceeded reservation');
  return response;
 };
}

const metricFields={workerRequests:['w','requests'],d1RowsRead:['d','rowsRead'],d1RowsWritten:['d','rowsWritten'],doRequests:['r','requests'],doGbSeconds:['p','duration']};
const periodicFields=['rowsRead','rowsWritten','outboundWebsocketMsgCount'];
function validateSample(value,e,name){
 check(isCount(value)&&Number.isFinite(e?.sampleInterval)&&e.sampleInterval>=1&&
  e.estimate===value&&Number.isFinite(e.lower)&&e.lower<=value&&isCount(e.upper)&&e.upper>=value&&
  Number.isSafeInteger(e.sampleSize)&&e.sampleSize>0,'missing or invalid sampling evidence '+name);
 return e.upper;
}
function observedSum(account,alias,field,name){
 const groups=account[alias];
 check(Array.isArray(groups)&&groups.length===1&&isCount(groups[0]?.sum?.[field]),'missing or invalid scoped '+alias+'.'+field);
 const g=groups[0],value=g.sum[field],c=g.confidence?.sum?.[field];
 const sampling={sampleInterval:g.avg?.sampleInterval,estimate:c?.estimate,lower:c?.lower,upper:c?.upper,sampleSize:c?.sampleSize};
 validateSample(value,sampling,name);
 return {value,sampling};
}
function slice(x){
 const list=x?.data?.viewer?.accounts;
 check(!x?.errors?.length&&Array.isArray(list)&&list.length===1,'analytics returned errors or wrong account count');
 const account=list[0],values={},sampling={};
 for(const [name,[k,field]] of Object.entries(metricFields)){
  const observed=observedSum(account,k,field,name);
  values[name]=observed.value;sampling[name]=observed.sampling;
 }
 const periodic=Object.fromEntries(periodicFields.map(field=>[field,observedSum(account,'p',field,field)]));
 const storage=account.storage,peakSampledBytes=storage?.[0]?.max?.storedBytes;
 check(Array.isArray(storage)&&(storage.length===0||(storage.length===1&&Number.isSafeInteger(peakSampledBytes)&&peakSampledBytes>=0)),
  'missing or invalid scoped DO storage');
 return {values,sampling,doObservations:{periodic,peakSampledBytes:peakSampledBytes??null}};
}

// This qualifies the observed receipt, not ingestion completeness or a
// deterministic billing bound. Preflight still requires independent admission.
export function validateCollectionReceipt(t,r){
 const p=inspectCollectionPlan(t),c=r?.collection;
 check(c?.confidenceLevel===0.95&&positiveMs(c.cutoffAt)&&positiveMs(c.queryStartedAt)&&positiveMs(r?.receiptAt)&&
  c.cutoffAt>=t.ingressClosedAt&&c.cutoffAt<=p.runtimeDeadlineMs&&
  c.queryStartedAt>=c.cutoffAt+p.minLagMs&&r.receiptAt>=c.queryStartedAt&&
  r.receiptAt<p.collectionDeadlineMs&&r.receiptAt-c.queryStartedAt<p.maxReadMs&&
  positiveMs(t.startedAt)&&t.startedAt<=t.exposureStartsAt&&c.aggregateStartsAt===t.startedAt&&
  c.scope==='claim_to_fixed_pre_cleanup_cutoff',
  'telemetry receipt exceeded collection deadline or lacks qualified window');
 const w={workerRequests:r.workerRequests,d1RowsRead:r.d1RowsRead,d1RowsWritten:r.d1RowsWritten,doRequests:r.requests?.value,doGbSeconds:r.duration?.value},upper={};
 for(const k of Object.keys(metricFields)){
  validateSample(w[k],r.sampling?.window?.[k],k);
  upper[k]=validateSample(r.aggregate?.[k],r.sampling?.aggregate?.[k],k);
  check(r.aggregate[k]>=w[k],'inconsistent aggregate and managed-period usage');
 }
 for(const scope of ['window','aggregate']){
  const observation=r.doObservations?.[scope],peak=observation?.peakSampledBytes;
  check(peak===null||(Number.isSafeInteger(peak)&&peak>=0),'invalid sampled DO storage receipt');
  for(const field of periodicFields){
   const metric=observation.periodic?.[field];
   validateSample(metric?.value,metric?.sampling,field);
  }
 }
 return upper;
}

export async function collectScopedTelemetry({transaction:t,graphql,readDeploymentIntervals,clock=Date.now,wait=(ms,signal)=>sleep(ms,undefined,{signal})}){
 const ms=positiveMs,p=inspectCollectionPlan(t);
 check(typeof graphql==='function'&&typeof readDeploymentIntervals==='function'&&hex.test(t.production?.accountId??'')&&
  uuid.test(t.d1Id??'')&&t.d1Id!==t.production.d1Id&&hex.test(t.doId??'')&&t.doId!==t.production.doId&&
  /^station-arena-isolated-[a-f0-9]{6,16}$/.test(t.intent?.workerName??'')&&
  ms(t.startedAt)&&ms(t.exposureStartsAt)&&ms(t.ingressClosedAt)&&t.startedAt<=t.exposureStartsAt&&t.exposureStartsAt<t.ingressClosedAt,'invalid telemetry request scope');
 const cutoff=clock();
 check(ms(cutoff)&&cutoff<=p.runtimeDeadlineMs&&cutoff+Math.max(p.minLagMs,p.maxReadMs)+p.maxReadMs<p.collectionDeadlineMs,
  'insufficient time before protected cleanup reserve');
 // Only read-only ports use this race. Abort is a transport cancellation
 // request, not proof the remote service stopped. No mutation is retried.
 const boundedRead=async(fn,maxMs)=>{
  const started=clock(),timeout=Math.min(maxMs,p.collectionDeadlineMs-started,maxTimer);
  check(ms(started)&&ms(timeout),'telemetry collection deadline exceeded');
  const controller=new AbortController();let timer;
  try{
   const result=await Promise.race([
    new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('telemetry read timeout'));},timeout);}),
    Promise.resolve().then(()=>fn(controller.signal,started+timeout))
   ]);
   check(clock()<p.collectionDeadlineMs&&clock()-started<maxMs,'telemetry collection deadline exceeded');
   return result;
  }finally{clearTimeout(timer);controller.abort();}
 };
 const interval=await boundedRead((signal,deadlineMs)=>readDeploymentIntervals(t,{signal,deadlineMs}),p.maxReadMs);
 check(interval?.workerId===t.workerId&&interval?.d1Id===t.d1Id&&interval?.doId===t.doId&&
  interval.managedVersion===t.managedVersion&&interval.ingressDisabled===true&&
  ms(interval.firstManagedActivatedAt)&&t.startedAt<=interval.firstManagedActivatedAt&&interval.firstManagedActivatedAt<=t.exposureStartsAt&&
  ms(interval.rollbackActivatedAt)&&t.ingressClosedAt<=interval.rollbackActivatedAt&&
  ms(interval.forwardActivatedAt)&&interval.rollbackActivatedAt<interval.forwardActivatedAt&&
  interval.forwardActivatedAt<=cutoff&&interval.forwardVersion===t.forwardVersion,'provider deployment times or isolated bindings do not prove scope');
 const remainingLag=cutoff+p.minLagMs-clock();
 if(remainingLag>0)await boundedRead(signal=>wait(remainingLag,signal),p.collectionDeadlineMs-clock());
 const queryStartedAt=clock();
 check(queryStartedAt>=cutoff+p.minLagMs&&queryStartedAt+p.maxReadMs<p.collectionDeadlineMs,'insufficient time for bounded analytics read');
 const queryWindow=(s,e,signal,deadlineMs)=>graphql({query,variables:{a:t.production.accountId,w:t.intent.workerName,d:t.d1Id,n:t.doId,s:new Date(s).toISOString(),e:new Date(e).toISOString()}},{signal,deadlineMs});
 const [windowRaw,totalRaw]=await boundedRead(async(signal,deadlineMs)=>{
  // Two parallel calls contend for the same durable Docs CAS. Serialize
  // within the existing shared collection deadline; do not extend the reserve.
  const first=await queryWindow(t.exposureStartsAt,t.ingressClosedAt,signal,deadlineMs);
  check(!signal.aborted&&clock()<deadlineMs,'analytics collection deadline exceeded');
  const second=await queryWindow(t.startedAt,cutoff,signal,deadlineMs);
  return [first,second];
 },p.maxReadMs);
 const w=slice(windowRaw),a=slice(totalRaw),window=w.values,total=a.values,receiptAt=clock();
 const result={provider:'cloudflare_graphql',transaction:t.id,namespaceId:t.doId,versionId:t.managedVersion,
  versionAttribution:'deployment_interval_join_not_namespace_version_meter',
  startedAt:t.exposureStartsAt,ingressClosedAt:t.ingressClosedAt,receiptAt,
  workerRequests:window.workerRequests,d1RowsRead:window.d1RowsRead,d1RowsWritten:window.d1RowsWritten,
  requests:{status:'OBSERVED',unit:'raw_provider_requests',value:window.doRequests},
  duration:{status:'OBSERVED',unit:'GB*s',value:window.doGbSeconds},aggregate:total,
  collection:{confidenceLevel:0.95,aggregateStartsAt:t.startedAt,cutoffAt:cutoff,queryStartedAt,scope:'claim_to_fixed_pre_cleanup_cutoff'},
  sampling:{window:w.sampling,aggregate:a.sampling},
  // Hibernating inbound events are not measured by the periodic message counter.
  // An empty storage series provides no sampled peak for this window.
  doObservations:{window:w.doObservations,aggregate:a.doObservations}};
 validateCollectionReceipt(t,result);
 return result;
}
