import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {admit} from '../transport/admission.mjs';
import {permitBytes} from '../transport/admission.mjs';
import {makeControllerKey,makeAdmission,prepareRunner} from './two-phase.mjs';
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
test('capability preflight does not require metrics from future namespace; final does',()=>{
 const cap={provider:'cloudflare_graphql',namespaceFilterVerified:true,authenticationVerified:true,requestDataset:'durableObjectsInvocationsAdaptiveGroups',durationDataset:'durableObjectsPeriodicGroups',durationUnit:'GB*s',samplingQualified:true,delayQualified:true,boundedCollectionPlan:true,quotaHeadroomVerified:true};
 assert.equal(assessCapability(cap).pass,true);assert.equal(assessCapability({...cap,quotaHeadroomVerified:false}).pass,false);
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
