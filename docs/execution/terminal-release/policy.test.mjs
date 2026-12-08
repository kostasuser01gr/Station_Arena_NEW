import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hash,states,verifyJournal} from './policy.mjs';

const db='10000000-0000-4000-8000-000000000001', sid='20000000-0000-4000-8000-000000000001';
const uuid=n=>n+'0000000-0000-4000-8000-000000000001';
const yes=(keys)=>Object.fromEntries(keys.split(' ').map(k=>[k,true]));
const production={worker:'1'.repeat(32),d1:db,durableObject:'2'.repeat(32)};
const isolated={worker:'3'.repeat(32),d1:sid,durableObject:'4'.repeat(32)};
const artifacts={managedArtifact:'d'.repeat(64),rollbackArtifact:'e'.repeat(64),managedModuleHash:'f'.repeat(64),rollbackModuleHash:'c'.repeat(64)};
const version=uuid(5),deployment=uuid(6),providerWorkerHash='f'.repeat(64);
const facts=[
 {namedChecks:17,hostedExactSource:true,constitutionPassed:true},
 {ownerApprovalRef:'owner-confirmed',authorizedTransactions:1,maxAdditionalEur:0,residualCleanupRiskAccepted:true,...artifacts,...yes('freeAdmission quotaHeadroom assetsVerified migrationsVerified lockfilesVerified cleanupExecutable noPermissionChanges')},
 {production,isolated,...artifacts,stagingVersion:uuid(4),providerWorkerHash,rollbackWorkerHash:artifacts.rollbackModuleHash,independentSessions:25,minimumConcurrent:25,sustainedMs:600000,p95Ms:2000,clientType:'real_browser_synthetic_accounts',usage:{workerRequests:2000,d1RowsRead:200000,d1RowsWritten:3500,doRequests:500,doGbSeconds:3},...yes('https websocket expiredLegacyRematch withdrawnRoundRecovery emptyBankPauses practiceEligibility examEligibility idempotentScoreAndEvents reconnect exactStateRecovery rollback forward sameBindings historyUnchanged budgetWithinLimits')},
 {production,maxAdditionalEur:0,priorVersion:uuid(3),pairedRollbackVersion:uuid(7),...yes('hostnameDisabled workerAbsent d1Absent durableObjectAbsent productionUnchanged currentFinancialAdmission historyBaselineVerified productionBindingsVerified compatibleRollbackVerified noInitialMigration')},
 {production,version,deployment,trafficPercent:100,managedArtifact:artifacts.managedArtifact,providerWorkerHash,dataMutationBySmoke:0},
 {production,version,deployment,realParticipantObservation:'NOT_CLAIMED',dataMutationBySmoke:0,...yes('exactAssets liveHealth anonymousAccessDenied historicalIntegrity existingStorageUnchanged persistenceReadback resourceUsageVerified rollbackReady')},
 {mainCommit:'9'.repeat(40),version,deployment,...yes('mainSourceEquivalent governanceInMain privateDriveReadback reportHashVerified machineEvidenceHashVerified')}
];
const descriptors=[['github_actions','exact hosted evidence'],['owner_and_operator','authorization, packages, quota and isolation safeguards'],['cloudflare_staging','isolated real browser and provider observations'],['operator_readback','cleanup, live historical baseline and rollback'],['cloudflare_production','actual version, exact bytes and traffic'],['cloudflare_and_edge','parity, historical integrity and non-mutating checks'],['github_and_drive','canonical main and private report readback']];
const observe=async({phase})=>facts[states.indexOf(phase)];
const ctx={observe,verifyHosted:async()=>true,now:'2026-12-08T07:58:00Z'};
function fixture({count=7,mutate}={}){
 const source='a'.repeat(40),behaviorDigest='b'.repeat(64),transitions=[];
 for(let i=0;i<count;i++){
  const t={source,behaviorDigest,state:states[i],provider:descriptors[i][0],evidenceScope:descriptors[i][1],previous:i?hash(transitions.at(-1)):null,observedAt:'2026-12-08T07:57:00Z',measurement:structuredClone(facts[i])};
  mutate?.(t,i);transitions.push(t);
 }
 return {schema:1,source,behaviorDigest,state:states[count-1],transitions};
}
const mirrored=j=>({...ctx,observe:async({phase})=>j.transitions[states.indexOf(phase)].measurement});
test('all seven gates and at every incomplete prefix',async()=>{
 for(let count=1;count<=7;count++){
  const r=await verifyJournal(fixture({count}),ctx);
  assert.equal(r.state,states[count-1]);assert.equal(r.terminal,count===7);
 }
});
test('rejects a hosted metadata assertion and a caller with no independent observer',async()=>{
 await assert.rejects(verifyJournal(fixture({count:1}),{...ctx,verifyHosted:async()=>false}),/exact-source/);
 await assert.rejects(verifyJournal(fixture(),{...ctx,observe:undefined}),/independent readback/);
});
test('rejects provider readback disagreement even when values satisfy thresholds',async()=>{
 const j=fixture({mutate:(t,i)=>{if(i===2)t.measurement.p95Ms=1999;}});
 await assert.rejects(verifyJournal(j,ctx),/readback differs/);
});
const cases=[
 [1,'authorizedTransactions',2,/owner authorization/],
 [1,'maxAdditionalEur',0.01,/owner authorization/],
 [2,'isolated',{...isolated,d1:db},/isolation/],
 [2,'managedArtifact','8'.repeat(64),/different package/],
 [2,'minimumConcurrent',24,/concurrency/],
 [2,'sustainedMs',599999,/duration/],
 [2,'p95Ms',2001,/latency/],
 [2,'clientType','synthetic_workerd',/provenance/],
 [2,'usage',{},/resource readback/],
 [2,'emptyBankPauses',false,/regression\/recovery/],
 [3,'d1Absent',false,/cleanup/],
 [4,'providerWorkerHash','8'.repeat(64),/artifact mismatch/],
 [4,'trafficPercent',99,/traffic/],
 [5,'realParticipantObservation','CLAIMED',/parity/],
 [6,'privateDriveReadback',false,/canonical synchronization/]
];
for(const [i,key,value,err] of cases)test('rejects independently read but inadmissible '+key,async()=>{
 const j=fixture({mutate:(t,k)=>{if(k===i)t.measurement[key]=value;}});
 await assert.rejects(verifyJournal(j,mirrored(j)),err);
});
test('rejects altered provenance, source, chain and future time',async()=>{
 for(const [key,value] of [['provider','local'],['source','8'.repeat(40)],['previous','8'.repeat(64)]]){
  const j=fixture({mutate:(t,i)=>{if(i===2)t[key]=value;}});
  await assert.rejects(verifyJournal(j,ctx),/broken evidence/);
 }
 const j=fixture({mutate:(t,i)=>{if(i===2)t.observedAt='2026-12-08T07:59:00Z';}});
 await assert.rejects(verifyJournal(j,ctx),/evidence time/);
});
test('cannot jump directly to a terminal label',async()=>{
 const j=fixture({count:1});j.state='TERMINAL_RELEASE_SEALED';
 await assert.rejects(verifyJournal(j,ctx),/not derived/);
});
