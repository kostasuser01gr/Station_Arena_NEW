import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {frozenV2} from './staging-upload.mjs';
import {frozenV2ServedAssets,readProductionParity,switchVerifiedStaging,verifyProductionReadback,verifyStagingReadback} from './provider-readback.mjs';

const uid=c=>[8,4,4,4,12].map(n=>c.repeat(n)).join('-');
const wid=c=>c.repeat(32);
const production={accountId:wid('a'),name:'station-arena-new',workerId:wid('c'),d1Id:uid('c'),doId:wid('d'),expectedHost:'station-arena-new.example.workers.dev',versionId:uid('c'),deploymentId:uid('d')};
const expected={name:'station-arena-isolated-123abc',accountId:production.accountId,workerId:wid('b'),d1Id:uid('b'),doId:wid('e')};
const historicalDigest='c'.repeat(64);
const runtime=(scope,role='managed',versionId=uid('1'),deploymentId=uid('2'))=>({
 ...scope,versionId,deploymentId,trafficPercent:100,ownershipVerified:true,doSqlite:true,doOwnerWorkerId:scope.workerId,
 hostnameEnabled:false,previewsEnabled:false,otherIngressCount:0,deploymentCount:1,
 migrationTag:'sa-arena-staging-sqlite-v1',writeFenceVerified:true,moduleSha256:frozenV2[role],historyDigest:historicalDigest,
 bindings:[{name:'DB',type:'d1',id:scope.d1Id},{name:'ROOM_EVENTS',type:'durable_object_namespace',class_name:'StationArenaRoomEvents',namespace_id:scope.doId},
 {name:'ASSETS',type:'assets'},{name:'SA_ARENA_MODEL',type:'plain_text',text:'1'}]
});
const prodRuntime=()=>({...runtime(production,'managed',production.versionId,production.deploymentId),hostnameEnabled:true,verifiedHostname:production.expectedHost});
const smoke=()=>({origin:'https://'+production.expectedHost,smoke:{result:'PASS',origin:'https://'+production.expectedHost,application:production.name,requests:4,methods:['GET'],htmlSecurity:'PASS',apiBoundary:'PASS',unauthenticatedProfile:'DENIED'},assetDigests:{...frozenV2ServedAssets}});

test('rejects changed staging scope, wrong module/SQLite ownership, traffic, fence, and history',()=>{
 const prepare=(readback=runtime(expected))=>({expected,production,readback,role:'managed',historicalDigest});
 assert.equal(verifyStagingReadback(prepare()).versionId,uid('1'));
 for(const patch of [{workerId:production.workerId},{doId:production.doId},{d1Id:production.d1Id},{ownershipVerified:false},{previewsEnabled:true},
  {hostnameEnabled:true},{otherIngressCount:1},{doSqlite:false},{doOwnerWorkerId:production.workerId},{deploymentCount:0},{writeFenceVerified:false},
  {trafficPercent:33},{moduleSha256:frozenV2.rollback},{historyDigest:'a'.repeat(64)},{bindings:runtime(expected).bindings.slice(0,3)}]){
  assert.throws(()=>verifyStagingReadback(prepare({...runtime(expected),...patch})));
 }
 assert.throws(()=>verifyStagingReadback({...prepare(),expected:{...expected,doId:production.doId}}));
});

test('wrong artifact and production-like parity denial stop before transport',async()=>{
 let contacts=0;
 const provider={readStaging:async()=>{contacts++;throw Error('wrong');}};
 await assert.rejects(switchVerifiedStaging({phase:'rollback',expected,production,authorized:true,provider,historicalDigest,
    moduleBytes:Buffer.from('historic bundle'),headersBytes:Buffer.alloc(1)}),/module hash mismatch/);
 assert.equal(contacts,0);
 await assert.rejects(readProductionParity({expected:production,source:frozenV2.source,fingerprint:historicalDigest,
  readProvider:async()=>({...prodRuntime(),trafficPercent:0}),fetcher:async()=>{contacts++;}}),/traffic not verified/);
 assert.equal(contacts,0);
});

test('production parity requires exact deployment, four bindings and safe exact assets',()=>{
 const input={expected:production,readback:prodRuntime(),http:smoke(),source:frozenV2.source,fingerprint:historicalDigest};
 assert.deepEqual(verifyProductionReadback(input),{versionId:production.versionId,deploymentId:production.deploymentId,role:'managed',
  historyDigest:historicalDigest,source:frozenV2.source,verifiedAssetCount:9,method:'GET',productionMutation:false,humanParticipantEvidence:false});
 for(const patch of [{verifiedHostname:'different.invalid'},{previewsEnabled:true},{deploymentId:uid('f')},{moduleSha256:frozenV2.rollback},
  {bindings:input.readback.bindings.slice(0,3)},{bindings:[...input.readback.bindings,{name:'UNAPPROVED'}]},
  {bindings:input.readback.bindings.map(b=>b.name==='DB'?{...b,database_id:uid('0')}:b)}]){
  assert.throws(()=>verifyProductionReadback({...input,readback:{...input.readback,...patch}}));
 }
 assert.throws(()=>verifyProductionReadback({...input,http:{...input.http,assetDigests:{...input.http.assetDigests,'/':'0'.repeat(64)}}}));
 assert.throws(()=>verifyProductionReadback({...input,http:{...input.http,smoke:{...input.http.smoke,unauthenticatedProfile:'OPEN'}}}));
});

const packageRoot=process.env.SA_V2_VERIFIED_PACKAGE_DIR;
const privateTest={skip:!packageRoot};
const readPkg=(role,path)=>readFileSync(resolve(packageRoot,role,path));
const switchInput=(phase,provider)=>({
 phase,expected,production,authorized:true,historicalDigest,
 moduleBytes:readPkg(phase==='rollback'?'rollback':'managed','bundle/index.js'),
 headersBytes:readPkg('managed','assets/_headers'),versionTag:'sa-v2-test',provider
});

test('both exact private modules switch on same identities, one upload per phase and without lifecycle fields',privateTest,async()=>{
 let active=runtime(expected),uploads=0;
 const provider={
  readStaging:async()=>structuredClone(active),
  uploadAssets:async(scope,role)=>{assert.equal(scope.workerId,expected.workerId);assert.equal(role,uploads===0?'rollback':'managed');return {workerId:scope.workerId,completionJwt:'test-only'};},
  uploadWorker:async(scope,r)=>{
   uploads++;
   assert.equal(scope.doId,expected.doId);assert.equal(scope.d1Id,expected.d1Id);
   assert.equal(r.method,'PUT');assert.equal(r.pathSuffix,'/workers/scripts/'+expected.name);
   const meta=JSON.parse(await r.body.get('metadata').text());
   assert.equal(Object.hasOwn(meta,'exports'),false);assert.equal(Object.hasOwn(meta,'migrations'),false);
   const role=uploads===1?'rollback':'managed';
   assert.deepEqual(Buffer.from(await r.body.get('index.js').arrayBuffer()),readPkg(role,'bundle/index.js'));
   active=runtime(expected,role,uid(String(uploads+3)),uid(String(uploads+5)));
   return {versionId:active.versionId,deploymentId:active.deploymentId};
  }
 };
 assert.equal((await switchVerifiedStaging(switchInput('rollback',provider))).role,'rollback');
 assert.equal((await switchVerifiedStaging(switchInput('forward',provider))).role,'managed');
 assert.equal(uploads,2);
 assert.equal(active.writeFenceVerified,true);
});

test('refuses concurrent staging deployment drift; never retries uncertain upload',privateTest,async()=>{
 let reads=0, uploads=0;
 const provider={readStaging:async()=>runtime(expected,'managed',uid(++reads>1?'3':'1')),
   uploadAssets:async()=>({workerId:expected.workerId,completionJwt:'test-only'}),
   uploadWorker:async()=>{uploads++;throw Error('provider timeout');}};
 await assert.rejects(switchVerifiedStaging(switchInput('rollback',provider)),/changed during assets upload/);
 assert.equal(uploads,0);
 provider.readStaging=async()=>runtime(expected);
 await assert.rejects(switchVerifiedStaging(switchInput('rollback',provider)),/provider timeout/);
 assert.equal(uploads,1);
});

test('read-only HTTP verification checks actual private served-file bytes and anonymous denial',privateTest,async()=>{
 const requested=[];
 const origin='https://'+production.expectedHost;
 const fetcher=async(url,options)=>{
   assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(new URL(url).origin,origin);
   const path=new URL(url).pathname;requested.push(path);
   const status=path==='/api/me'?401:path==='/api'?404:200;
   const body=path==='/api/health'?JSON.stringify({status:'ok',application:'station-arena-new'}):path.startsWith('/api')?JSON.stringify({error:'denied'}):
     readPkg('managed','assets'+(path==='/'?'/index.html':path));
   const response=new Response(body,{status,headers:{
    'content-type':path.startsWith('/api')?'application/json':'text/html',
    'x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'no-referrer','cache-control':'no-store',
    'content-security-policy':"script-src 'self'; frame-ancestors 'none'; object-src 'none'",'permissions-policy':'camera=()'
   }});
   Object.defineProperty(response,'url',{value:url});
   return response;
 };
 assert.equal((await readProductionParity({expected:production,readProvider:async()=>prodRuntime(),fetcher,source:frozenV2.source,fingerprint:historicalDigest})).verifiedAssetCount,9);
 assert.equal(requested.length,12);
 let reads=0;
 await assert.rejects(readProductionParity({expected:production,readProvider:async()=>({...prodRuntime(),
   deploymentId:++reads===1?production.deploymentId:uid('0')}),fetcher,source:frozenV2.source,fingerprint:historicalDigest}),/active deployment differs/);
 assert.equal(reads,2);
});
