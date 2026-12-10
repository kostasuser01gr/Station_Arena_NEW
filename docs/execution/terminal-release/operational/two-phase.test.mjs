import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {admit} from '../transport/admission.mjs';
import {permitBytes} from '../transport/admission.mjs';
import {makeControllerKey,makeAdmission,prepareRunner,prepareLiveRunner,redeemLiveGrant,bindLiveHandoff,readHandoffJson} from './two-phase.mjs';
import {assessCapability,assessTransactionTelemetry} from './telemetry.mjs';
const tx='SYNTHETIC-FIXTURE-V2', now=1_000_000;
const run={repositoryId:1483780054,actorId:75499796,event:'push',attempt:1,runId:291,workflowId:318,ref:'refs/heads/candidate/constitutional-v2-20261208',head:'c'.repeat(40),workflowPath:'.github/workflows/arena-preparation-fixtures.yml'};
const release={appSource:'d'.repeat(40),behaviorDigest:'a'.repeat(64),managedZip:'b'.repeat(64),rollbackZip:'c'.repeat(64),assetDigest:'d'.repeat(64)};
const staging={origin:'https://station-arena-isolated-123456.kostasfoskolakis19.workers.dev',workerId:'1'.repeat(32),doId:'2'.repeat(32),d1Id:'10000000-0000-4000-8000-000000000001',versionId:'50000000-0000-4000-8000-000000000001'};
const production={workerId:'3'.repeat(32),doId:'4'.repeat(32),d1Id:'20000000-0000-4000-8000-000000000001'};
const hash=x=>createHash('sha256').update(permitBytes(x)).digest('hex');
function setup(){
 const key=makeControllerKey(),runner=prepareRunner({run,transaction:tx,controllerKey:key.publicKey,nowMs:now-50});let state={state:'AUTHORIZED',revision:4,release,controllerKey:key.publicKey,ownerApproval:'synthetic-fixture-only'};
 const registry={read:async()=>structuredClone(state),compareAndClaim:async(_id,rev,v)=>{if(state.revision!==rev||state.state!=='AUTHORIZED')return false;state={...v,revision:rev+1};return true;}};
 const args={ready:runner.ready,control:{transaction:tx,run,deadlineMs:now+700000,controllerKey:key.publicKey,artifactId:194,release},key:key.privateKey,registry,observeRun:async()=>({run,artifactId:194,readyHash:hash(runner.ready),preparationReady:true}),observeStage:async()=>({staging,production,isolationVerified:true,ingressDisabled:true,noAliases:true,cleanupReady:true,quotaAdmitted:true}),nowMs:now};
 return {key,runner,args,state:()=>state};
}
test('exact claimed run decodes private details once, opaque transport contains no staging IDs',async()=>{
 const {runner,args,state}=setup(),receipt=await makeAdmission(args);
 assert(!JSON.stringify(receipt).includes(staging.origin));assert(!JSON.stringify(receipt).includes(staging.d1Id));
 assert.deepEqual(runner.accept(receipt,now).staging,staging);assert.equal(state().state,'CLAIMED');
 assert.throws(()=>runner.accept(receipt,now),/already used/);
});
test('wrong ready artifact, run, attempt and stale claims are rejected before issuance',async()=>{
 const x=setup(),a=x.args;
 await assert.rejects(makeAdmission({...a,observeRun:async()=>({run:{...run,runId:retry()},artifactId:194,readyHash:hash(x.runner.ready),preparationReady:true})}),/unverified GitHub/);
 await assert.rejects(makeAdmission({...a,ready:{...a.ready,run:{...run,attempt:2}}}),/untrusted run/);
 await assert.rejects(makeAdmission({...a,nowMs:now+310000}),/stale/);
 await assert.rejects(makeAdmission({...a,control:{...a.control,deadlineMs:now+1200001}}),/stale/);
 assert.equal(x.state().state,'AUTHORIZED');
});
function retry(){return 292}
test('CAS race issues exactly one receipt; replay is rejected at controller',async()=>{
 const {args}=setup(),many=await Promise.allSettled([makeAdmission(args),makeAdmission(args)]);
 assert.deepEqual(many.map(x=>x.status).sort(),['fulfilled','rejected']);
 await assert.rejects(makeAdmission(args),/used|authorized|claimed/);
});
test('another runner cannot replay same-run ciphertext; candidate cannot self sign',async()=>{
 const x=setup(),peer=prepareRunner({run,transaction:tx,controllerKey:x.key.publicKey,nowMs:now-50});
 const receipt=await makeAdmission(x.args);
 assert.throws(()=>peer.accept(receipt,now),/wrong-run/);
 assert.throws(()=>x.runner.accept({...receipt,ciphertext:receipt.tag},now),/signature/);
 assert.throws(()=>x.runner.accept(receipt,receipt.expires),/expired/);
 const forged=makeControllerKey();await assert.rejects(makeAdmission({...setup().args,key:forged.privateKey}),/private controller key/);
});
test('production bindings or open ingress cannot obtain a grant',async()=>{
 const x=setup(),o=await x.args.observeStage();
 await assert.rejects(makeAdmission({...x.args,observeStage:async()=>({...o,staging:{...staging,doId:production.doId}})}),/production/);
 await assert.rejects(makeAdmission({...x.args,observeStage:async()=>({...o,ingressDisabled:false})}),/staging preflight/);
 assert.equal(x.state().state,'AUTHORIZED');
});
test('no change to existing live admission when no independent control is configured',async()=>assert.rejects(admit({}),/unconfigured/));
test('preflight accepts a bounded collection plan while final acceptance requires observed metrics',()=>{
 const cap={provider:'cloudflare_graphql',namespaceFilterVerified:true,authenticationVerified:true,requestDataset:'durableObjectsInvocationsAdaptiveGroups',durationDataset:'durableObjectsPeriodicGroups',durationUnit:'GB*s',samplingQualified:true,delayQualified:false,boundedCollectionPlan:true,quotaHeadroomVerified:true};
 assert.equal(assessCapability(cap).pass,true);
 assert.deepEqual(assessCapability({...cap,boundedCollectionPlan:false}).missing,['COLLECTION_PROCEDURE']);
 assert.deepEqual(assessCapability({...cap,quotaHeadroomVerified:false}).missing,['BOUNDED_QUOTA']);
 assert.equal(assessTransactionTelemetry(null,null).pass,false);
});
test('actual telemetry has independently observed values and correct close-to-cleanup order',()=>{
 const scoped={transaction:tx,namespaceId:'test-ns',versionId:'test-version'},
 e={...scoped,provider:'cloudflare_graphql',startedAt:10,ingressClosedAt:20,receiptAt:22,deletedAt:24,cleanupVerified:true,requests:{status:'OBSERVED',unit:'raw_provider_requests',value:55},duration:{status:'OBSERVED',unit:'GB*s',value:2.1}};
 assert(assessTransactionTelemetry(e,scoped).pass);
 assert(!assessTransactionTelemetry({...e,receiptAt:25},scoped).pass);
 assert(!assessTransactionTelemetry({...e,requests:{status:'NOT_AVAILABLE',unit:'raw_provider_requests',value:0}},scoped).pass);
 assert(!assessTransactionTelemetry(e,{...scoped,namespaceId:'different'}).pass);
});
test('R23 admits historically evidenced Free limits and explicitly unknown DO usage',()=>{
 const basis={method:'R23_PROJECT_ATTRIBUTABLE_ZERO_COST_20261206',planEvidence:'HISTORICAL_SAME_ACCOUNT_WORKERS_FREE',
  residualSharedFreeQuotaAvailabilityRiskAccepted:true,billingActivation:false,
  observed:{workerUpper:221,d1RowsRead:14292,d1RowsWritten:0,d1Databases:7,doRequests:null,doGbSeconds:null}};
 const cap={provider:'cloudflare_graphql',namespaceFilterVerified:true,authenticationVerified:true,
  requestDataset:'durableObjectsInvocationsAdaptiveGroups',durationDataset:'durableObjectsPeriodicGroups',durationUnit:'GB*s',
  samplingQualified:true,boundedCollectionPlan:true,quotaHeadroomVerified:false,r23QuotaAdmission:basis};
 const budget={workerRequests:2800,d1RowsRead:1000000,d1RowsWritten:25000,doRequests:10000,doGbSeconds:3000};
 assert.equal(assessCapability(cap,budget).pass,true);
 assert.deepEqual(assessCapability(cap,{...budget,doGbSeconds:13001}).missing,['BOUNDED_QUOTA']);
 assert.deepEqual(assessCapability({...cap,r23QuotaAdmission:{...basis,residualSharedFreeQuotaAvailabilityRiskAccepted:false}},budget).missing,['BOUNDED_QUOTA']);
 assert.deepEqual(assessCapability({...cap,r23QuotaAdmission:{...basis,observed:{...basis.observed,d1RowsRead:4900000}}},budget).missing,['BOUNDED_QUOTA']);
 assert.equal(basis.observed.doRequests,null);
});

test('direct metered GitHub start/receipt handoff preserves exact commit scope and consumes one private grant',async()=>{
 const id='SA-V2-LIVE-FIXTURE-ABC123',ref='refs/heads/candidate/simplified-25-client-20261210',branch=ref.slice(11),workflowPath='.github/workflows/arena-live-isolated.yml';
 const parent='1'.repeat(40),workflowId=445267989,repoId=1483780054,actorId=75499796;
 const budget={aggregate:2800,setup:450,sustain:1000,verification:200,nonBrowser:700,reserve:450,websocket:{connections:100,inbound:1000,outbound:1000,perClientConnections:4,perClientInbound:40,perClientOutbound:40}};
 const base={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,phase:'MANAGED_BOUND',authorizedUntil:now+1500000,cleanupDeadline:now+1500000,
  plannedWorkflow:{repositoryId:repoId,actorId,workflowId,workflowPath,ref,reviewedHead:parent},release,budget:{browserBudget:budget}};
 let head=parent,sequence=2,receiver,runInfo,readyBytes,readyArtifact,opened=false,claims=0,gitCalls=0,charged=0,drive=0;
 const trees=new Map(),commits=new Map([[parent,{sha:parent,tree:{sha:parent},parents:[],files:[]}]]),content=new Map();
 function zipJson(name,obj){
  const data=Buffer.from(JSON.stringify(obj)),n=Buffer.from(name),local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(n.length,26);
  central.writeUInt32LE(0x02014b50);central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(n.length,28);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(46+n.length,12);end.writeUInt32LE(30+n.length+data.length,16);
  return Buffer.concat([local,n,data,central,n,end]);
 }
 const api=(obj)=>({result:{content:JSON.stringify(obj)}});
 const github={
  fetch:async({url})=>{gitCalls++;
   const path=url.split('/repos/kostasuser01gr/Station_Arena_NEW')[1];
   if(path==='')return api({id:repoId,private:false});
   if(path.startsWith('/actions/workflows/'))return api({id:workflowId,path:workflowPath,state:'active'});
   if(path.startsWith('/git/ref/'))return api({ref,object:{sha:head}});
   if(path.startsWith('/git/commits/'))return api(commits.get(path.split('/').at(-1)));
   if(path.startsWith('/git/trees/'))return api({truncated:false,tree:[]});
   if(path.startsWith('/commits/'))return api(commits.get(path.split('/').at(-1)));
   if(path.startsWith('/actions/runs/'))return api(runInfo);
   assert.fail(path);
  },
  fetch_file:async({ref,path})=>{gitCalls++;return {result:{content:content.get(ref+path)}}},
  create_tree:async a=>{gitCalls++;assert.equal(a.tree_elements.length,1);const sha=String(sequence++).repeat(40);trees.set(sha,a.tree_elements[0]);return {result:{sha}}},
  create_commit:async a=>{gitCalls++;const file=trees.get(a.tree_sha),sha=String(sequence++).repeat(40);
   commits.set(sha,{sha,tree:{sha:a.tree_sha},parents:[{sha:a.parent_sha}],files:[{filename:file.path,status:'added'}]});content.set(sha+file.path,file.content);return {result:{sha}}},
  update_ref:async a=>{gitCalls++;assert.equal(a.expected_sha,head);assert.equal(a.force,false);head=a.sha;
   const file=commits.get(head).files[0].filename;
   if(file==='.arena-live/start.json'){
    const pin=JSON.parse(content.get(head+file));const run={repositoryId:repoId,actorId,event:'push',attempt:1,runId:291,workflowId,ref,head,workflowPath};
    receiver=prepareLiveRunner({run,transaction:id,controllerKey:pin.controllerKey,nowMs:now});
    runInfo={id:291,repository:{id:repoId},head_repository:{id:repoId},actor:{id:actorId},triggering_actor:{id:actorId},event:'push',run_attempt:1,workflow_id:workflowId,path:workflowPath,head_branch:branch,head_sha:head,status:'in_progress'};
    readyBytes=zipJson('ready.json',receiver.ready);readyArtifact={id:194,name:'arena-live-ready-291-attempt-1',expired:false,workflow_run:{id:291,head_sha:head,repository_id:repoId,head_repository_id:repoId},digest:'sha256:'+createHash('sha256').update(readyBytes).digest('hex')};
   }
   return {result:{success:true}}
  },
  fetch_commit_workflow_runs:async()=>{gitCalls++;return {result:{workflow_runs:[runInfo]}}},
  fetch_workflow_run_artifacts:async()=>{gitCalls++;return {result:{artifacts:[readyArtifact]}}},
  download_workflow_artifact:async a=>{gitCalls++;return {result:{artifact_id:a.artifact_id,file_uri:{id:a.artifact_id}}}}
 };
 const scope={...staging,accountId:'a'.repeat(32),deploymentId:'50000000-0000-4000-8000-000000000002',browserBudget:budget};
 const prod={...production,accountId:scope.accountId};
 const port=bindLiveHandoff({github,readConnectorFile:async f=>{assert.equal(f.id,194);return readyBytes},clock:()=>now,observeStage:async t=>({transaction:id,staging:scope,production:prod,isolationVerified:true,ingressDisabled:true,noAliases:true,cleanupReady:true,quotaAdmitted:true,exactArtifactReadbackVerified:true,productionUnchanged:true,activationWindowEndsMs:t.exposureEndsAt,actualDeploymentId:scope.deploymentId}),
  openIngress:async()=>{assert.equal(claims,1);opened=true},closeIngress:async()=>{opened=false},verifyIngress:async()=>assert.equal(opened,true),wait:assert.fail});
 const c={deadlineMs:now+1500000,account:(k,n=1)=>{if(k==='githubApi')charged+=n;else if(k==='driveApi')drive+=n;else assert.fail(k);}};
 const prepared=await port.prepareRunner(base,c);
 assert.equal((await port.verifyMutation({transaction:id,operationId:'prepare',port:'prepareRunner'},prepared,{...c,transaction:base})).outcome,'APPLIED');
 const t={...base,phase:'EXPOSURE_DECLARED',runner:prepared,exposureEndsAt:now+1200000};
 const registry={read:async()=>({state:'AUTHORIZED',scope:'LIVE_ISOLATED_V2',revision:4,release,controllerKey:prepared.controllerKey,ownerApproval:'fixture-only',browserBudget:budget,boundRunId:291,boundAttempt:1,boundHead:prepared.head}),compareAndClaim:async()=>{claims++;return claims===1}};
 const activated=await port.activateOnce(t,registry,c);assert.equal(opened,true);assert.equal(claims,1);
 const receipt=JSON.parse(content.get(activated.receiptCommit+'.arena-live/receipt.json'));
 assert.ok(!JSON.stringify(receipt).includes(scope.origin));assert.ok(!JSON.stringify(receipt).includes(scope.d1Id));
 const grant=redeemLiveGrant(receiver.accept(receipt,now),now);assert.deepEqual(grant.staging,scope);
 assert.equal((await port.verifyMutation({transaction:id,operationId:'activate',port:'activateOnce'},activated,{...c,transaction:t})).outcome,'APPLIED');
 await assert.rejects(port.activateOnce(t,registry,c),/wrong or expired/);assert.equal(claims,1);assert.equal(gitCalls,charged);assert.equal(drive,15);
 assert.throws(()=>readHandoffJson(readyBytes,'wrong.json',['ready.json']),/invalid handoff/);
});
