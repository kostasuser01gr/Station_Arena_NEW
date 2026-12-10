import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {evaluate} from './gate.mjs';
import {admit,permitBytes} from './admission.mjs';
function good(){
 const clients=Array.from({length:25},(_,i)=>({clientId:'c'+String(i).padStart(2,'0'),contextId:'context-'+i}));
 const connected=clients.map((x,i)=>({clientId:x.clientId,connectionId:'socket-'+i}));
 return {clients,samples:Array.from({length:601},(_,i)=>({atMs:1000+1000*i,connected:structuredClone(connected)})),disruptions:[],window:{startMs:1000,endMs:601000},captureComplete:true,executionComplete:true,
 latency:clients.map((c,i)=>({clientId:c.clientId,ms:100+i})),provider:{kind:'synthetic_fixture',telemetry:{status:'VERIFIED',workerRequests:4,d1Reads:0,d1Writes:0,doRequests:0,doGbSeconds:0}},logicalRecovery:[{clientId:'c00',durationMs:147,exactState:true}]};
}
test('distinct fixture is green only in explicit fixture mode',()=>{const r=evaluate(good(),{fixture:true});assert.equal(r.pass,true); assert.deepEqual(r.latency,{n:25,p50Ms:112,p95Ms:123,p99Ms:124,maxMs:124});assert.equal(r.admission,'FIXTURE_ONLY');assert.equal(evaluate(good()).pass,false);});
const cases=[
 ['one unexpectedly closed socket',x=>x.disruptions.push({kind:'socket_close',atMs:4500,code:1006}),'SOCKET_CLOSE'],
 ['multiple clean or abnormal closures',x=>x.disruptions.push({kind:'socket_close',atMs:4500,code:1000},{kind:'socket_close',atMs:4520,code:1006}),'SOCKET_CLOSE'],
 ['browser termination',x=>x.disruptions.push({kind:'browser_terminated',atMs:4500}),'BROWSER_TERMINATED'],
 ['network interruption',x=>x.disruptions.push({kind:'network_interruption',atMs:4500}),'NETWORK_INTERRUPTION'],
 ['failed handshake',x=>x.disruptions.push({kind:'handshake_failed',atMs:4500}),'HANDSHAKE_FAILED'],
 ['late reconnection',x=>x.logicalRecovery[0].durationMs=10001,'RECOVERY'],
 ['short measurement',x=>x.window.endMs-=1,'DURATION'],
 ['missing latency',x=>x.latency=[],'LATENCY_MISSING'],
 ['latency threshold exceeded',x=>x.latency.forEach(v=>v.ms=2001),'LATENCY_THRESHOLD'],
 ['missing telemetry is not zero',x=>x.provider.telemetry={status:'NOT_AVAILABLE'},'TELEMETRY_NOT_AVAILABLE'],
 ['duplicated context',x=>x.clients[1].contextId=x.clients[0].contextId,'CLIENT_IDENTITY'],
 ['duplicate physical socket',x=>x.samples[2].connected[1].connectionId=x.samples[2].connected[0].connectionId,'SOCKET_IDENTITY'],
 ['inadequate sampling',x=>x.samples.splice(2,1),'SAMPLING_GAP'],
 ['one lost client sampled',x=>x.samples[2].connected.pop(),'CONCURRENCY'],
 ['recovered replacement cannot mask old socket loss',x=>x.samples[2].connected[0].connectionId='new-id','SOCKET_REPLACED'],
 ['incomplete run',x=>x.executionComplete=false,'INCOMPLETE'],
 ['incomplete capture',x=>x.captureComplete=false,'INCOMPLETE']
];
for(const [name,mutate,cause] of cases)test(name,()=>{const x=good();mutate(x);const r=evaluate(x,{fixture:true});assert.equal(r.pass,false);assert(r.failures.includes(cause));if(!name.includes('latency'))assert(r.latency);});
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const context={repository:'kostasuser01gr/Station_Arena_NEW',repositoryId:1483780054,actorId:75499796,workflowEvent:'workflow_dispatch',controlRef:'refs/heads/verified-control'};
const p={schema:1,transaction:'SA-FIXTURE-ONLY-1',notBeforeMs:2000,expiresMs:900000,run:{id:123,attempt:1,driverSha:'1'.repeat(40),trustContext:context},source:'2'.repeat(40),behaviorDigest:'3'.repeat(64),managedZip:'4'.repeat(64),rollbackZip:'5'.repeat(64),assetDigest:'6'.repeat(64),limits:{sessions:25,durationMs:600000,p95Ms:2000,maximumAdditionalEur:0,maximumRequests:2800},staging:{slug:'station-arena-isolated-123456',origin:'https://station-arena-isolated-123456.kostasfoskolakis19.workers.dev',accountId:'d'.repeat(32),workerId:'a'.repeat(32),d1Id:'10000000-0000-4000-8000-000000000001',doId:'b'.repeat(32),versionId:'20000000-0000-4000-8000-000000000001'},production:{accountId:'d'.repeat(32),workerId:'f'.repeat(32),d1Id:'20000000-0000-4000-8000-000000000001',doId:'e'.repeat(32)}};
const fixture=x=>({permit:x,signature:sign(null,permitBytes(x),privateKey).toString('base64url'),trust:{verifiedIndependent:true,publicKey:publicKey.export({type:'spki',format:'pem'}),context},run:x.run,nowMs:3000,observe:async()=>({staging:x.staging,production:x.production,stagingOwned:true,syntheticOnly:true,zeroIncrementalCost:true,quotaHeadroom:true,cleanupReady:true,noAliases:true,stagingIngressIsUnarmed:true}),claim:async()=>true});
test('synthetic permit contract requires independent readback and one-shot claim',async()=>{const a=fixture(p);assert((await admit(a)).oneShot);await assert.rejects(admit({...a,claim:async()=>false}),/already consumed/);await assert.rejects(admit({...a,observe:async()=>null}),/preflight/);await assert.rejects(admit({...a,trust:null}),/unconfigured/);});
test('permit tampering and expired permit rejected',async()=>{const a=fixture(p);await assert.rejects(admit({...a,permit:{...a.permit,source:'9'.repeat(40)}}),/signature/);await assert.rejects(admit({...a,nowMs:300000}),/lifetime/);});
test('even correctly signed scope mistakes fail closed',async()=>{
 for(const [x,err] of [[{...p,staging:{...p.staging,origin:'https://unrelated.example'}},/arbitrary/],[{...p,staging:{...p.staging,d1Id:p.production.d1Id}},/production/],[{...p,limits:{...p.limits,durationMs:599999}},/thresholds/],[{...p,run:{...p.run,attempt:2}},/untrusted/],[{...p,run:{...p.run,trustContext:{...context,actorId:6}}},/wrong runner/]]){
  await assert.rejects(admit(fixture(x)),err);
 }
});
test('staged scenario cannot call anything without the independent authority',async()=>{
 const {collectAuthorizedBrowserEvidence}=await import('./driver.mjs');
 let launch=0,ingress=0;
 const chromium={launch:async()=>{launch++;}};
 await assert.rejects(collectAuthorizedBrowserEvidence({authority:{waitForExpectedIngress:async()=>{ingress++;}},chromium,directory:'/not-created'}),/unconfigured/);
 assert.equal(launch,0);assert.equal(ingress,0);
});
test('live capture receipt is wired into the strict gate without minting provider evidence',async()=>{
 const {qualifyBrowser}=await import('./boundary.mjs'),g=good();
 const binding={transaction:'test-private-transaction',source:'1'.repeat(40),stagingVersion:'synthetic-fixture'};
 const browser={...g,binding,outcome:'PASS',physical:{startMs:g.window.startMs,endMs:g.window.endMs,elapsedMs:600000,windowClosed:true,strictPass:true,saturated:false,interruptedClientsOrEpisodes:0}};
 const synthetic={...g.provider,...binding};
 assert(qualifyBrowser(browser,{fixture:true,provider:synthetic}).pass);
 const missing=qualifyBrowser(browser);assert(!missing.pass);assert(missing.failures.includes('TELEMETRY_NOT_AVAILABLE'));
 assert(!qualifyBrowser(browser,{fixture:true,provider:{...synthetic,stagingVersion:'foreign'}}).pass);
 const interrupted={...browser,physical:{...browser.physical,interruptedClientsOrEpisodes:1}};
 assert(!qualifyBrowser(interrupted,{fixture:true,provider:synthetic}).pass);
 assert(!qualifyBrowser({...browser,outcome:'FAIL'},{fixture:true,provider:synthetic}).pass);
});

 test('latency-only completion stays failed but permits independent evidence collection; no other failure is waived',async()=>{
 const {qualifyBrowser,browserEvidenceMayContinue}=await import('./boundary.mjs'),g=good();
 const binding={transaction:'tx',source:'source',stagingVersion:'version'};
 const b={...g,latency:g.latency.map(x=>({...x,ms:2315})),binding,outcome:'LATENCY_FAILED',meta:{postWindowReloadVerified:true},requestBudget:{failed:false},physical:{startMs:g.window.startMs,endMs:g.window.endMs,elapsedMs:600000,windowClosed:true,strictPass:true,saturated:false,interruptedClientsOrEpisodes:0}};
 const p={...g.provider,...binding};
 const report=qualifyBrowser(b,{fixture:true,provider:p});assert.deepEqual(report.failures,['LATENCY_THRESHOLD']);assert.equal(report.pass,false);assert(browserEvidenceMayContinue(b,report));
 assert(browserEvidenceMayContinue(b,qualifyBrowser(b),{beforeProvider:true}));
 for(const v of [{...b,outcome:'PASS'},{...b,outcome:'FAIL'},{...b,latency:g.latency},{...b,latency:[]},{...b,requestBudget:{failed:true}},{...b,meta:{}},{...b,physical:{...b.physical,saturated:true}},{...b,physical:{...b.physical,endMs:1000}},{...b,logicalRecovery:[]}])assert.equal(browserEvidenceMayContinue(v,qualifyBrowser(v),{beforeProvider:true}),false);
 assert.equal(browserEvidenceMayContinue(b,qualifyBrowser(b)),false);
 });
