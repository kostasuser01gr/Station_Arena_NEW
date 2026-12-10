import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {permitBytes} from '../transport/admission.mjs';
import {collectAuthorizedBrowserEvidence} from '../transport/driver.mjs';
import {LIVE_MAX_EXPOSURE_MS,LIVE_WORKFLOW,makeAdmission,makeControllerKey,prepareRunner,prepareLiveRunner,redeemLiveGrant} from './two-phase.mjs';
const hash=x=>createHash('sha256').update(permitBytes(x)).digest('hex');
const now=Date.now, mode='LIVE_ISOLATED_V2';
const tx='SA-V2-LIVE-FIXED-TEST-012345';
const run={repositoryId:1483780054,actorId:75499796,event:'push',attempt:1,runId:291,workflowId:318,ref:'refs/heads/candidate/constitutional-v2-20261208',head:'c'.repeat(40),workflowPath:LIVE_WORKFLOW};
const release={appSource:'d'.repeat(40),behaviorDigest:'a'.repeat(64),managedZip:'b'.repeat(64),rollbackZip:'c'.repeat(64),assetDigest:'d'.repeat(64)};
const staging={browserBudget:{aggregate:2800,setup:450,sustain:1000,verification:200,nonBrowser:700,reserve:450,websocket:{connections:100,inbound:1000,outbound:1000,perClientConnections:4,perClientInbound:40,perClientOutbound:40}},origin:'https://station-arena-isolated-123456.kostasfoskolakis19.workers.dev',accountId:'a'.repeat(32),workerId:'1'.repeat(32),doId:'2'.repeat(32),d1Id:'10000000-0000-4000-8000-000000000001',versionId:'50000000-0000-4000-8000-000000000001',deploymentId:'60000000-0000-4000-8000-000000000001'};
const production={accountId:'a'.repeat(32),workerId:'3'.repeat(32),doId:'4'.repeat(32),d1Id:'20000000-0000-4000-8000-000000000001'};
function setup(){
 const key=makeControllerKey(),runner=prepareLiveRunner({run,transaction:tx,controllerKey:key.publicKey,nowMs:now()}),deadlineMs=now()+880000;
 let claimed=false;
 const row={state:'AUTHORIZED',scope:mode,boundRunId:run.runId,boundAttempt:run.attempt,boundHead:run.head,revision:1,controllerKey:key.publicKey,release,browserBudget:staging.browserBudget,ownerApproval:'SYNTHETIC_LAB_NOT_PROVIDER_APPROVAL'};
 const args={ready:runner.ready,control:{purpose:mode,transaction:tx,run,deadlineMs,controllerKey:key.publicKey,artifactId:194,release},key:key.privateKey,registry:{read:async()=>claimed?{state:'CLAIMED'}:row,compareAndClaim:async()=>{if(claimed)return false;claimed=true;return true;}},observeRun:async()=>({run,artifactId:194,readyHash:hash(runner.ready),preparationReady:true}),observeStage:async()=>({transaction:tx,staging,production,isolationVerified:true,ingressDisabled:true,noAliases:true,cleanupReady:true,quotaAdmitted:true,exactArtifactReadbackVerified:true,productionUnchanged:true,activationWindowEndsMs:deadlineMs,actualDeploymentId:staging.deploymentId}),nowMs:now()};
 return {runner,args,row,claimed:()=>claimed};
}
test('exact push encrypted live handle reaches browser entry only once; no real browser or network used',async()=>{
 const x=setup(),receipt=await makeAdmission(x.args),handle=x.runner.accept(receipt,now());
 assert.equal(Object.keys(handle).length,0);
 let count=0;const directory=mkdtempSync(join(tmpdir(),'arena-driver-failed-'));
 try{
 const chromium={launch:async()=>{count++;throw Error('synthetic browser boundary only');}};
 await assert.rejects(collectAuthorizedBrowserEvidence({liveHandle:handle,chromium,directory}),/BROWSER_SCENARIO_FAILED/);
 await assert.rejects(collectAuthorizedBrowserEvidence({liveHandle:handle,chromium,directory}),/already redeemed/);
 try{assert.throws(()=>x.runner.accept(receipt,now()),/already used/);}finally{assert.equal(count,1);}
 }finally{rmSync(directory,{recursive:true,force:true});}
});
test('fixture, guessed, serialized and spoofed grants cannot reach the actual driver',async()=>{
 const x=setup(),fake=JSON.parse(JSON.stringify({purpose:mode,staging,release}));
 let count=0;const chromium={launch:async()=>{count++;}};
 for(const x of [undefined,{},fake])await assert.rejects(collectAuthorizedBrowserEvidence({liveHandle:x,chromium,directory:'/must-not-create'}),/unconfigured/);
 assert.equal(count,0);
 assert.throws(()=>prepareRunner({run,transaction:tx,controllerKey:x.args.control.controllerKey,nowMs:now()}),/fixture cannot arm/);
 assert.throws(()=>prepareLiveRunner({run:{...run,workflowPath:'.github/workflows/arena-preparation-fixtures.yml'},transaction:tx,controllerKey:x.args.control.controllerKey,nowMs:now()}),/identity invalid/);
});
test('tampered or late provider receipt cannot be used; exact production external bindings remain required',async()=>{
 const x=setup(),stage=await x.args.observeStage();
 await assert.rejects(makeAdmission({...x.args,observeStage:async()=>({...stage,staging:{...staging,accountId:'0'.repeat(32)}})}),/provider readback/);
 await assert.rejects(makeAdmission({...x.args,observeStage:async()=>({...stage,actualDeploymentId:staging.versionId})}),/provider readback/);
 assert.equal(x.claimed(),false);
 const r=await makeAdmission(x.args);
 assert.throws(()=>x.runner.accept({...r,ciphertext:r.tag},now()),/signature/);
 assert.throws(()=>x.runner.accept(r,r.expires-599999),/duration mismatch/);
 const y=x.runner.accept(r,now());
 assert.throws(()=>redeemLiveGrant(y,r.expires-100),/stale/);
});
test('private synthetic-only approval or a cross-run release cannot mint a live receipt',async()=>{
 const x=setup();
 const orig=x.args.registry.read;
 await assert.rejects(makeAdmission({...x.args,registry:{...x.args.registry,read:async()=>({...await orig(),scope:'FIXTURE_ONLY'})}}),/unauthorized/);
 await assert.rejects(makeAdmission({...x.args,registry:{...x.args.registry,read:async()=>({...await orig(),boundRunId:1})}}),/unauthorized/);
 assert.equal(x.claimed(),false);
});


test('missing or altered signed stage allocation is rejected before the handoff subclaim',async()=>{
 const x=setup(), stage=await x.args.observeStage();
 const {browserBudget,...withoutBudget}=stage.staging;
 await assert.rejects(makeAdmission({...x.args,observeStage:async()=>({...stage,staging:withoutBudget})}),/canonical browser budget/);
 await assert.rejects(makeAdmission({...x.args,observeStage:async()=>({...stage,staging:{...staging,browserBudget:{...browserBudget,setup:449}}})}),/differs from canonical/);
 assert.equal(x.claimed(),false);
});

test('legacy HTTP-only browser budget cannot consume the live subclaim',async()=>{
 const x=setup(),stage=await x.args.observeStage();
 const {websocket,...legacy}=staging.browserBudget;
 await assert.rejects(makeAdmission({...x.args,registry:{...x.args.registry,read:async()=>({...x.row,browserBudget:legacy})},observeStage:async()=>({...stage,staging:{...stage.staging,browserBudget:legacy}})}),/WebSocket message budget required/);
 assert.equal(x.claimed(),false);
});

test('the revised live handoff lifetime is checked by both controller and hosted receiver',async()=>{
 const x=setup(),stage=await x.args.observeStage();
 const deadlineMs=x.args.nowMs+LIVE_MAX_EXPOSURE_MS;
 const args={...x.args,control:{...x.args.control,deadlineMs},observeStage:async()=>({...stage,activationWindowEndsMs:deadlineMs})};
 await assert.rejects(makeAdmission({...args,control:{...args.control,deadlineMs:deadlineMs+1}}),/deadline stale/);
 assert.equal(x.claimed(),false);
 const receipt=await makeAdmission(args);
 assert.throws(()=>x.runner.accept({...receipt,expires:deadlineMs+1},args.nowMs),/expired receipt/);
 const grant=redeemLiveGrant(x.runner.accept(receipt,args.nowMs),args.nowMs);
 assert.equal(grant.expiresMs,deadlineMs);
});

 test('passive DOM correlation uses bounded compatible clocks, without changing latency verdict',async()=>{
 const {roundClockBounds}=await import('../transport/driver.mjs');
 assert.deepEqual(roundClockBounds(1000,200,1002,260,1020),{lo:40,hi:42});
 for(const a of [[1002,200,1000,260,1020],[1000,200,1002,199,1020],[1000,200,NaN,260,1020]])assert.equal(roundClockBounds(...a),null);
 });
