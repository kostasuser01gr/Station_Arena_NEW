import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {sourceDigest, verifyConstitution} from '../constitution.mjs';

export const states=Object.freeze(['CANDIDATE_VERIFIED','PROVIDER_ACCEPTANCE_PENDING','PROVIDER_VERIFIED','PRODUCTION_ADMITTED','DEPLOYED','PRODUCTION_VERIFIED','TERMINAL_RELEASE_SEALED']);
const sha=/^[a-f0-9]{40}$/, digest=/^[a-f0-9]{64}$/, uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, opaque=/^[a-f0-9]{32}$/;
const check=(condition,label)=>{if(!condition)throw Error(label)};
const isId=x=>typeof x==='string'&&(uuid.test(x)||opaque.test(x));
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const flags=(o,names)=>names.every(k=>o?.[k]===true);
const safeUTC=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x)&&Number.isFinite(Date.parse(x));
const metrics=['workerRequests','d1RowsRead','d1RowsWritten','doRequests','doGbSeconds'];
const disjoint=(a,b)=>a.worker!==b.worker&&a.d1!==b.d1&&a.durableObject!==b.durableObject;
const ids=x=>isId(x?.worker)&&isId(x?.d1)&&isId(x?.durableObject);
const same=(a,b)=>a?.worker===b?.worker&&a?.d1===b?.d1&&a?.durableObject===b?.durableObject;
const contract={
 CANDIDATE_VERIFIED:['github_actions','exact hosted evidence'],
 PROVIDER_ACCEPTANCE_PENDING:['owner_and_operator','authorization, packages, quota and isolation safeguards'],
 PROVIDER_VERIFIED:['cloudflare_staging','isolated real browser and provider observations'],
 PRODUCTION_ADMITTED:['operator_readback','cleanup, live historical baseline and rollback'],
 DEPLOYED:['cloudflare_production','actual version, exact bytes and traffic'],
 PRODUCTION_VERIFIED:['cloudflare_and_edge','parity, historical integrity and non-mutating checks'],
 TERMINAL_RELEASE_SEALED:['github_and_drive','canonical main and private report readback']
};
function validatePhase(state,p,c){
 switch(state){
 case 'CANDIDATE_VERIFIED':
  check(p?.namedChecks===17&&p.hostedExactSource===true&&p.constitutionPassed===true,'all 17 exact-source hosted checks required');
  break;
 case 'PROVIDER_ACCEPTANCE_PENDING':
  check(typeof p?.ownerApprovalRef==='string'&&p.ownerApprovalRef.length>0&&p.authorizedTransactions===1&&p.maxAdditionalEur===0&&p.residualCleanupRiskAccepted===true,'missing bounded owner authorization');
  check(flags(p,['freeAdmission','quotaHeadroom','assetsVerified','migrationsVerified','lockfilesVerified','cleanupExecutable','noPermissionChanges']),'preflight not satisfied');
  check([p.managedArtifact,p.rollbackArtifact,p.managedModuleHash,p.rollbackModuleHash].every(x=>digest.test(x??''))&&p.managedArtifact!==p.rollbackArtifact&&p.managedModuleHash!==p.rollbackModuleHash,'immutable package pair required');
  break;
 case 'PROVIDER_VERIFIED':
  check(ids(p?.isolated)&&ids(p.production)&&disjoint(p.isolated,p.production)&&uuid.test(p.stagingVersion??'')&&digest.test(p.providerWorkerHash??''),'provider identity or isolation mismatch');
  check(p.managedArtifact===c.managedArtifact&&p.rollbackArtifact===c.rollbackArtifact&&p.providerWorkerHash===c.managedModuleHash&&p.rollbackWorkerHash===c.rollbackModuleHash,'provider used different package');
  check(p.independentSessions===25&&p.minimumConcurrent===25&&Number.isSafeInteger(p.sustainedMs)&&p.sustainedMs>=600000&&Number.isFinite(p.p95Ms)&&p.p95Ms>=0&&p.p95Ms<=2000,'browser concurrency, duration or latency failed');
  check(p.clientType==='real_browser_synthetic_accounts'&&metrics.every(k=>Number.isFinite(p.usage?.[k])&&p.usage[k]>=0),'browser provenance or resource readback missing');
  check(flags(p,['https','websocket','expiredLegacyRematch','withdrawnRoundRecovery','emptyBankPauses','practiceEligibility','examEligibility','idempotentScoreAndEvents','reconnect','exactStateRecovery','rollback','forward','sameBindings','historyUnchanged','budgetWithinLimits']),'mandatory provider regression/recovery failed');
  break;
 case 'PRODUCTION_ADMITTED':
  check(same(p?.production,c.production)&&uuid.test(p.priorVersion??'')&&uuid.test(p.pairedRollbackVersion??'')&&p.priorVersion!==p.pairedRollbackVersion,'production/rollback identity unverified');
  check(p.maxAdditionalEur===0&&flags(p,['hostnameDisabled','workerAbsent','d1Absent','durableObjectAbsent','productionUnchanged','currentFinancialAdmission','historyBaselineVerified','productionBindingsVerified','compatibleRollbackVerified','noInitialMigration']),'cleanup, history, financial or production readback missing');
  break;
 case 'DEPLOYED':
  check(same(p?.production,c.production)&&uuid.test(p.version??'')&&uuid.test(p.deployment??'')&&p.version!==c.priorVersion&&p.trafficPercent===100&&p.managedArtifact===c.managedArtifact&&p.providerWorkerHash===c.providerWorkerHash&&p.dataMutationBySmoke===0,'deployment, bindings, traffic or artifact mismatch');
  break;
 case 'PRODUCTION_VERIFIED':
  check(same(p?.production,c.production)&&p.version===c.version&&p.deployment===c.deployment&&p.dataMutationBySmoke===0&&p.realParticipantObservation==='NOT_CLAIMED'&&flags(p,['exactAssets','liveHealth','anonymousAccessDenied','historicalIntegrity','existingStorageUnchanged','persistenceReadback','resourceUsageVerified','rollbackReady']),'missing production parity or integrity');
  break;
 case 'TERMINAL_RELEASE_SEALED':
  check(sha.test(p?.mainCommit??'')&&p.version===c.version&&p.deployment===c.deployment&&flags(p,['mainSourceEquivalent','governanceInMain','privateDriveReadback','reportHashVerified','machineEvidenceHashVerified']),'canonical synchronization not verified');
 }
}
// Validates a chain and fails closed if a privileged receipt has no independently
// observed matching readback. A JSON assertion alone is deliberately insufficient.
export async function verifyJournal(j,{verifyHosted,observe,now=new Date().toISOString()}={}){
 check(j?.schema===1&&sha.test(j.source??'')&&digest.test(j.behaviorDigest??'')&&Array.isArray(j.transitions)&&j.transitions.length>0&&j.transitions.length<=states.length,'invalid journal identity');
 check(safeUTC(now)&&typeof verifyHosted==='function','trusted clock and hosted verifier required');
 let binding={}, last=null, previousAt=-Infinity;
 for(const [i,t] of j.transitions.entries()){
  const phase=states[i], [provider,evidenceScope]=contract[phase];
  check(t&&t.state===phase&&t.provider===provider&&t.evidenceScope===evidenceScope&&t.source===j.source&&t.behaviorDigest===j.behaviorDigest&&t.previous===last,'skipped transition, wrong source or broken evidence chain');
  check(safeUTC(t.observedAt)&&Date.parse(t.observedAt)>=previousAt&&Date.parse(t.observedAt)<=Date.parse(now),'invalid evidence time');
  if(i===0){
   check(await verifyHosted({source:j.source,behaviorDigest:j.behaviorDigest})===true,'independent exact-source hosted readback required');
  }else{
   check(typeof observe==='function','independent readback required for '+phase);
   const attested=await observe({phase,source:j.source,behaviorDigest:j.behaviorDigest});
   check(attested&&hash(attested)===hash(t.measurement),'readback differs from claimed evidence for '+phase);
  }
  validatePhase(phase,t.measurement,binding);
  if(i===1)binding={...binding,managedArtifact:t.measurement.managedArtifact,rollbackArtifact:t.measurement.rollbackArtifact,managedModuleHash:t.measurement.managedModuleHash,rollbackModuleHash:t.measurement.rollbackModuleHash};
  if(i===2)binding={...binding,production:t.measurement.production,providerWorkerHash:t.measurement.providerWorkerHash};
  if(i===3)binding={...binding,priorVersion:t.measurement.priorVersion};
  if(i===4)binding={...binding,version:t.measurement.version,deployment:t.measurement.deployment};
  last=hash(t); previousAt=Date.parse(t.observedAt);
 }
 const state=states[j.transitions.length-1];
 check(j.state===state,'current status not derived from evidence');
 return {state,terminal:state==='TERMINAL_RELEASE_SEALED',last,behaviorDigest:j.behaviorDigest};
}
export function readJournal(cwd){return JSON.parse(readFileSync(resolve(cwd,'docs/execution/terminal-release/JOURNAL.json'),'utf8'));}
export async function verifyRepositoryRelease({cwd,hosted,observe}){
 const j=readJournal(cwd);
 check(sourceDigest(cwd)===j.behaviorDigest&&sourceDigest(cwd,j.source)===j.behaviorDigest,'release behavioral bytes changed; renew affected evidence');
 if(!hosted){
  check(j.state===states[0]&&j.transitions?.length===1,'local metadata mode cannot advance a release');
  return {state:states[0],terminal:false,mode:'METADATA_ONLY'};
 }
 return verifyJournal(j,{observe,verifyHosted:async()=> {
  const result=await verifyConstitution({cwd,hosted:true});
  const candidate=JSON.parse(readFileSync(resolve(cwd,'docs/execution/CONSTITUTION_CANDIDATE.json'),'utf8'));
  return result.hosted==='ATTESTED_BY_GITHUB_API'&&result.checks===17&&candidate.hosted_evidence.every(x=>x.source_commit===j.source);
 }});
}
