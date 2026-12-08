import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {bindHostedBrowserReceipt,collectScopedTelemetry,canonicalBrowserBudget} from './observations.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const h=c=>c.repeat(32);
const uid=c=>[8,4,4,4,12].map(n=>c.repeat(n)).join('-');
const id='SA-V2-LIVE-FIXTURE-ABC123';
const plan={aggregate:2800,setup:450,sustain:1000,verification:200,nonBrowser:700,reserve:450};
const budgetReceipt={aggregate:2800,nonBrowser:700,reserve:450,browser:1650,allocation:{setup:450,sustain:1000,verification:200},admitted:{setup:100,sustain:500,verification:20},failed:false};
const transaction={id,workerId:h('a'),d1Id:uid('b'),doId:h('c'),production:{accountId:h('d'),d1Id:uid('e'),doId:h('e')},
 budget:{browserBudget:plan},runnerAdmission:{browserBudgetDigest:canonicalBrowserBudget(plan)},managedVersion:uid('f'),forwardVersion:uid('9'),exposureStartsAt:2000,ingressClosedAt:4000,cleanupDeadline:8000,
 release:{appSource:'1'.repeat(40)},intent:{origin:'https://synthetic.invalid',workerName:'station-arena-isolated-567abc'},
 runner:{attempt:1,runId:15,head:'9'.repeat(40),workflowId:66,workflowPath:'.github/workflows/arena-live-isolated.yml',repositoryId:16,actorId:17,triggeringActorId:17,readyArtifactId:18}};
const q=transaction.runner;
const run={id:q.runId,run_attempt:q.attempt,head_sha:q.head,workflow_id:q.workflowId,path:q.workflowPath,repository:{id:q.repositoryId},head_repository:{id:q.repositoryId},actor:{id:q.actorId},triggering_actor:{id:q.triggeringActorId},
 event:'push',head_branch:'candidate/constitutional-v2-20261208',status:'completed',conclusion:'success'};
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
const analytics=(scale=1)=>({data:{viewer:{accounts:[{w:[{sum:{requests:3*scale}}],d:[{sum:{rowsRead:12*scale,rowsWritten:2*scale}}],
 r:[{sum:{requests:5*scale}}],p:[{sum:{duration:.5*scale}}]}]}}});
test('queries exact Worker, database and namespace with independent managed interval and whole-stage budget',async()=>{
 const seen=[];
 const r=await collectScopedTelemetry({transaction,readDeploymentIntervals:async()=>interval,clock:()=>5900,
 graphql:async({variables})=>{seen.push(variables);return analytics(seen.length);}});
 assert.deepEqual(seen.map(({a,w,d,n})=>[a,w,d,n]),Array(2).fill([transaction.production.accountId,transaction.intent.workerName,transaction.d1Id,transaction.doId]));
 assert.equal(r.versionAttribution,'deployment_interval_join_not_namespace_version_meter');
 assert.equal(r.requests.value,5);assert.equal(r.aggregate.doRequests,10);
 assert.equal(seen[0].s,new Date(transaction.exposureStartsAt).toISOString());
 assert.equal(seen[1].s,new Date(interval.firstManagedActivatedAt).toISOString());
});
test('missing analytics or unverified deployment interval fails rather than substituting zero',async()=>{
 await assert.rejects(collectScopedTelemetry({transaction,readDeploymentIntervals:async()=>interval,clock:()=>5900,
  graphql:async()=>({data:{viewer:{accounts:[{w:[]}]}}})}),/missing or invalid scoped/);
 await assert.rejects(collectScopedTelemetry({transaction,readDeploymentIntervals:async()=>({...interval,rollbackActivatedAt:3000}),clock:()=>5900,
  graphql:async()=>{throw Error('must not fetch');}}),/do not prove scope/);
});

test('hosted receipt must reconcile the exact signed allocation and every phase counter',()=>{
 for(const bad of [undefined,{...budgetReceipt,failed:true},{...budgetReceipt,reserve:449},{...budgetReceipt,browser:1649},{...budgetReceipt,allocation:{...budgetReceipt.allocation,sustain:999}},...[-1,1.5,1001,null].map(sustain=>({...budgetReceipt,admitted:{...budgetReceipt.admitted,sustain}})),{...budgetReceipt,admitted:{...budgetReceipt.admitted,unknown:1}}]){
  assert.throws(()=>bindHostedBrowserReceipt({...opts,contents:()=>({...receipt,requestBudget:bad})}));
 }
 assert.throws(()=>bindHostedBrowserReceipt({...opts,transaction:{...transaction,runnerAdmission:{browserBudgetDigest:'0'.repeat(64)}}}));
});
