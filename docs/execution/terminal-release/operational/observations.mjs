import {createHash} from 'node:crypto';
import {makeBrowserBudget} from '../transport/browser-budget.mjs';
import {permitBytes} from '../transport/admission.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const check=(v,m)=>{if(!v)throw Error(m)};
const isCount=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const sha=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{32}$/;

// The canonical allocation is private and immutable before claim. The runner's
// receipt must describe exactly that allocation, not just any valid partition.
export function canonicalBrowserBudget(p){
 const keys=['aggregate','nonBrowser','reserve','setup','sustain','verification'];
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
 return digest;
}

export function bindHostedBrowserReceipt({transaction,run,artifact,artifactBytes,contents}){
 const r=transaction.runner;
 check(r?.attempt===1&&run?.id===r.runId&&run.run_attempt===r.attempt&&run.head_sha===r.head&&run.workflow_id===r.workflowId&&
  run.path===r.workflowPath&&run.repository?.id===r.repositoryId&&run.head_repository?.id===r.repositoryId&&
  run.actor?.id===r.actorId&&run.triggering_actor?.id===r.triggeringActorId&&run.event==='push'&&
  run.head_branch==='candidate/constitutional-v2-20261208'&&run.status==='completed'&&run.conclusion==='success','hosted run does not match the authorized browser attempt');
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
 check(z?.outcome==='PASS'&&z?.meta?.driverSha===run.head_sha&&z?.meta?.source===binding.source&&z?.meta?.providerTelemetry==='NOT_AVAILABLE'&&
  typeof bindingDigest==='string'&&sha.test(bindingDigest)&&bindingDigest===hash(JSON.stringify(binding)),'browser receipt and exact private binding differ');
 reconcileBrowserBudgetReceipt(transaction.budget?.browserBudget,receipt.requestBudget,transaction.runnerAdmission?.browserBudgetDigest);
 return {origin:transaction.intent.origin,runId:r.runId,attempt:r.attempt,artifactVerified:true,receipt:{...receipt,binding}};
}

const query=`query StationArenaScoped($a:string!,$w:string!,$d:string!,$n:string!,$s:Time!,$e:Time!){
 viewer{accounts(filter:{accountTag:$a}){
  w:workersInvocationsAdaptive(limit:1,filter:{scriptName:$w,datetime_geq:$s,datetime_lt:$e}){sum{requests}}
  d:d1AnalyticsAdaptiveGroups(limit:1,filter:{databaseId:$d,datetime_geq:$s,datetime_lt:$e}){sum{rowsRead rowsWritten}}
  r:durableObjectsInvocationsAdaptiveGroups(limit:1,filter:{namespaceId:$n,datetime_geq:$s,datetime_lt:$e}){sum{requests}}
  p:durableObjectsPeriodicGroups(limit:1,filter:{namespaceId:$n,datetime_geq:$s,datetime_lt:$e}){sum{duration}}
 }}
}`;
function slice(x){
 const list=x?.data?.viewer?.accounts;
 check(!x?.errors?.length&&Array.isArray(list)&&list.length===1,'analytics returned errors or wrong account count');
 const field=(k,name)=>{
  const groups=list[0][k];
  check(Array.isArray(groups)&&groups.length===1&&isCount(groups[0]?.sum?.[name]),'missing or invalid scoped '+k+'.'+name);
  return groups[0].sum[name];
 };
 return {workerRequests:field('w','requests'),d1RowsRead:field('d','rowsRead'),d1RowsWritten:field('d','rowsWritten'),doRequests:field('r','requests'),doGbSeconds:field('p','duration')};
}

export async function collectScopedTelemetry({transaction:t,graphql,readDeploymentIntervals,clock=Date.now}){
 const ms=n=>Number.isSafeInteger(n)&&n>0;
 check(typeof graphql==='function'&&typeof readDeploymentIntervals==='function'&&hex.test(t.production?.accountId??'')&&
  uuid.test(t.d1Id??'')&&t.d1Id!==t.production.d1Id&&hex.test(t.doId??'')&&t.doId!==t.production.doId&&
  /^station-arena-isolated-[a-f0-9]{6,16}$/.test(t.intent?.workerName??'')&&
  ms(t.exposureStartsAt)&&ms(t.ingressClosedAt)&&t.exposureStartsAt<t.ingressClosedAt,'invalid telemetry request scope');
 const interval=await readDeploymentIntervals(t);
 const cutoff=clock();
 check(cutoff<t.cleanupDeadline&&interval?.workerId===t.workerId&&interval?.d1Id===t.d1Id&&interval?.doId===t.doId&&
  interval.managedVersion===t.managedVersion&&interval.ingressDisabled===true&&
  ms(interval.firstManagedActivatedAt)&&interval.firstManagedActivatedAt<=t.exposureStartsAt&&
  ms(interval.rollbackActivatedAt)&&t.ingressClosedAt<=interval.rollbackActivatedAt&&
  ms(interval.forwardActivatedAt)&&interval.rollbackActivatedAt<interval.forwardActivatedAt&&
  interval.forwardActivatedAt<=cutoff&&interval.forwardVersion===t.forwardVersion,'provider deployment times or isolated bindings do not prove scope');
 const queryWindow=(s,e)=>graphql({query,variables:{a:t.production.accountId,w:t.intent.workerName,d:t.d1Id,n:t.doId,s:new Date(s).toISOString(),e:new Date(e).toISOString()}});
 const [windowRaw,totalRaw]=await Promise.all([queryWindow(t.exposureStartsAt,t.ingressClosedAt),queryWindow(interval.firstManagedActivatedAt,cutoff)]);
 const window=slice(windowRaw),total=slice(totalRaw);
 check(Object.keys(window).every(k=>total[k]>=window[k]),'inconsistent aggregate and managed-period usage');
 const receiptAt=clock();check(receiptAt<t.cleanupDeadline,'analytics response exceeded cleanup deadline');
 return {provider:'cloudflare_graphql',transaction:t.id,namespaceId:t.doId,versionId:t.managedVersion,
  versionAttribution:'deployment_interval_join_not_namespace_version_meter',
  startedAt:t.exposureStartsAt,ingressClosedAt:t.ingressClosedAt,receiptAt,
  workerRequests:window.workerRequests,d1RowsRead:window.d1RowsRead,d1RowsWritten:window.d1RowsWritten,
  requests:{status:'OBSERVED',unit:'raw_provider_requests',value:window.doRequests},
  duration:{status:'OBSERVED',unit:'GB*s',value:window.doGbSeconds},aggregate:total};
}
