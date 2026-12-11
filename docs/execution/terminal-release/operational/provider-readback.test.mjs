import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {frozenV2,serializeV2StagingUpload} from './staging-upload.mjs';
import {frozenV2ServedAssets,readProductionParity,switchVerifiedStaging,verifyProductionReadback,verifyStagingReadback,readDownloadedModuleHash,bindStagingProviderOperations} from './provider-readback.mjs';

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

test('provider download parser uses the exact single multipart module, not a desired hash',async()=>{
 const raw='--test-boundary\r\nContent-Disposition: form-data; name="index.js"\r\n\r\nexport default {}\r\n--test-boundary--\r\n';
 const {createHash}=await import('node:crypto');
 assert.equal(await readDownloadedModuleHash(raw),createHash('sha256').update('export default {}').digest('hex'));
 await assert.rejects(readDownloadedModuleHash(raw.replace('index.js','other.js')),/inventory/);
 await assert.rejects(readDownloadedModuleHash({hash:frozenV2.managed}),/module download/);
});
test('direct provider ports refuse unclaimed and production-overlapping targets before transport',async()=>{
 const id='SA-V2-LIVE-FIXTURE-ABC123',t={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,phase:'INGRESS_DISABLED',release:{appSource:frozenV2.source},production,workerId:production.workerId,d1Id:production.d1Id,doId:production.doId,intent:{workerName:expected.name,d1Name:'station-arena-synthetic-123abc',origin:'https://station-arena-isolated-123abc.kostasfoskolakis19.workers.dev',transactionTag:id.toLowerCase()},startedAt:1,cleanupDeadline:10000,authorizedUntil:10000};
 const ops=bindStagingProviderOperations({request:assert.fail,clock:()=>10});
 const context={deadlineMs:10000,account:assert.fail};
 await assert.rejects(ops.fence(t,{...expected,workerId:t.workerId,d1Id:t.d1Id,doId:t.doId},context),/unclaimed, foreign/);
 await assert.rejects(ops.uploadWorker({...t,phase:'D1_BOUND'},expected,{},context),/unclaimed, foreign/);
 await assert.rejects(ops.verifyMutation({transaction:id,port:'fence'},null,{...context,transaction:t}),/unclaimed, foreign/);
 assert.equal(ops.supports('releaseFence'),true);assert.equal(ops.supports('initializeSynthetic'),false);
});
test('exact private bundle multipart and primary SQL receipts traverse direct staging fence and release adapters',{skip:!packageRoot},async()=>{
 const id='SA-V2-LIVE-FIXTURE-ABC123',tag=id.toLowerCase(),wn=expected.name;
 const t={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,phase:'INGRESS_DISABLED',release:{appSource:frozenV2.source},production,workerId:expected.workerId,d1Id:expected.d1Id,doId:expected.doId,intent:{workerName:wn,d1Name:'station-arena-synthetic-123abc',origin:'https://'+wn+'.kostasfoskolakis19.workers.dev',transactionTag:tag},startedAt:1,cleanupDeadline:10000,authorizedUntil:10000,managedVersion:uid('1'),rollbackVersion:uid('2'),budget:{d1RowsRead:100000,d1RowsWritten:1000}};
 let version=t.managedVersion,kind='managed',frozen=0,epoch=0,charges=0,requests=0,d1Charges=0,mutations=0,failPrimary=false;
 const inventory={workers:[{id:production.workerId,name:'station-arena-new'},{id:t.workerId,name:wn,tags:[tag],created_on:new Date(2).toISOString(),deployed_on:new Date(3).toISOString(),subdomain:{enabled:false,previews_enabled:false}}],d1:[{uuid:production.d1Id,name:'production'},{uuid:t.d1Id,name:t.intent.d1Name,created_at:new Date(2).toISOString()}],objects:[{id:production.doId,script:'station-arena-new'},{id:t.doId,script:wn,class:'StationArenaRoomEvents',use_sqlite:true}],domains:[]};
 const bindings=runtime(expected).bindings;
 const request=async q=>{
  requests++;assert.equal(requests,charges);
  if(q.path.endsWith('/subdomain'))return {success:true,result:{enabled:false,previews_enabled:false}};
  if(q.path.endsWith('/deployments'))return {success:true,result:{deployments:[{id:uid('7'),versions:[{version_id:version,percentage:100}]}]}};
  if(q.path.includes('/versions/'))return {success:true,result:{id:version,annotations:{'workers/tag':'sa-v2-123abc-'+kind},resources:{bindings}}};
  if(q.path.endsWith('/query')){
   assert.ok(q.path.includes(t.d1Id));assert.ok(!q.path.includes(production.d1Id));
   const batch=q.body.batch??[q.body];
   return {success:true,result:batch.map(x=>{
    let results=[],changes=0;
    if(x.sql.startsWith('SELECT frozen'))results=[{frozen,epoch}];
    else if(x.sql.startsWith('UPDATE arena_write_fence')){mutations++;frozen=epoch===0?1:0;epoch++;results=[{epoch}];changes=1;}
    else assert.match(x.sql,/^SELECT \* FROM [a-z_]+ LIMIT 1001$/);
    return {success:true,results,meta:{served_by_primary:!failPrimary,rows_read:1,rows_written:changes,changes}};
   })};
  }
  if(q.path.endsWith('/scripts/'+wn)){assert.equal(q.method,'GET');const bytes=readPkg('managed','bundle/index.js').toString('utf8');return '--fixture-boundary\r\nContent-Disposition: form-data; name="index.js"\r\n\r\n'+bytes+'\r\n--fixture-boundary--\r\n';}
  const k=q.path.endsWith('/workers/workers')?'workers':q.path.endsWith('/d1/database')?'d1':q.path.endsWith('/namespaces')?'objects':'domains',result=inventory[k];return {success:true,result,result_info:{page:1,per_page:30,count:result.length,total_count:result.length}};
 };
 const context={deadlineMs:10000,account:k=>{if(k==='cloudflareApi')charges++;else if(k==='d1Operations')d1Charges++;else assert.fail(k);}};
 const ops=bindStagingProviderOperations({request,clock:()=>10});
 const f=await ops.fence(t,expected,context);assert.equal(f.epoch,1);
 const op={transaction:id,operationId:'freeze',phase:'INGRESS_DISABLED',port:'fence'};
 assert.equal((await ops.verifyMutation(op,f,{...context,transaction:t})).outcome,'APPLIED');
 const fwd={...t,phase:'ROLLBACK_VERIFIED',rollbackStateHash:f.historyDigest};version=uid('3');kind='forward';
 const r=await ops.releaseFence(fwd,{versionId:version,historyDigest:f.historyDigest},context);
 assert.equal(r.epoch,2);
 assert.equal((await ops.verifyMutation({...op,operationId:'release',phase:'ROLLBACK_VERIFIED',port:'releaseFence'},r,{...context,transaction:fwd})).outcome,'APPLIED');
 assert.equal(mutations,2);assert.equal(requests,charges);assert.ok(d1Charges>0);
 failPrimary=true;await assert.rejects(ops.reconcilePending({...op,port:'releaseFence'},{...context,transaction:fwd}),/primary D1/);
 assert.equal(mutations,2);
});

test('direct initial upload and initialization use exact private archives, real SQLite schema and independently verified readbacks',{skip:!packageRoot},async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {createHash}=await import('node:crypto');
 const {release}=await import('./lifecycle.mjs');
 const id='SA-V2-LIVE-FIXTURE-ABC123',tag=id.toLowerCase(),wn=expected.name;
 const t={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,phase:'D1_BOUND',release,production,workerId:expected.workerId,d1Id:expected.d1Id,intent:{workerName:wn,d1Name:'station-arena-synthetic-123abc',origin:'https://'+wn+'.kostasfoskolakis19.workers.dev',transactionTag:tag},startedAt:1,cleanupDeadline:10000,authorizedUntil:10000,budget:{d1RowsRead:100000,d1RowsWritten:1000}};
 const planFiles=role=>({role,source:release.appSource,packageSha256:release[role==='managed'?'managedZip':'rollbackZip'],moduleBytes:readPkg(role,'bundle/index.js'),headersBytes:readPkg(role,'assets/_headers'),
  migrations:[],schemaCompanions:[]});
 const {readdirSync}=await import('node:fs');
 const a=planFiles('managed'),sql=path=>{const bytes=readPkg('managed',path);return {path,bytes,sha256:createHash('sha256').update(bytes).digest('hex')}};
 a.migrations=readdirSync(resolve(packageRoot,'managed','migrations')).sort().map(p=>sql('migrations/'+p));
 a.schemaCompanions=['deployment/arena-managed-write-fence.candidate.sql','deployment/arena-match-model.candidate.sql'].map(sql);
 const db=new DatabaseSync(':memory:');
 let deployed=false,puts=0,requests=0,charged=0,statements=0,spent=0;
 const iw={id:t.workerId,name:wn,tags:[tag],created_on:new Date(2).toISOString(),deployed_on:null,subdomain:{enabled:false,previews_enabled:false}};
 const objects=[{id:production.doId,script:'station-arena-new'}];
 const inv={workers:[{id:production.workerId,name:'station-arena-new'},iw],d1:[{uuid:production.d1Id,name:'prod'},{uuid:t.d1Id,name:t.intent.d1Name,created_at:new Date(2).toISOString()}],objects,domains:[]};
 const context={deadlineMs:10000,account:(k,n=1)=>{if(k==='cloudflareApi')charged+=n;else if(k==='d1Operations')spent+=n;else assert.fail(k);}};
 const request=async q=>{
  requests++;assert.equal(requests,charged);
  if(q.path.endsWith('/subdomain'))return {success:true,result:{enabled:false,previews_enabled:false}};
  if(q.path.endsWith('/deployments'))return {success:true,result:{deployments:deployed?[{id:uid('7'),versions:[{version_id:uid('8'),percentage:100}]}]:[]}};
  if(q.path.includes('/versions/'))return {success:true,result:{id:uid('8'),annotations:{'workers/tag':'sa-v2-123abc-managed'},resources:{bindings:runtime(expected).bindings}}};
  if(q.path.endsWith('/scripts/'+wn)){
   if(q.method==='PUT'){
    puts++;const m=JSON.parse(await q.body.get('metadata').text());assert.deepEqual(m.tags,[tag]);assert.deepEqual(m.migrations,{new_tag:'sa-arena-staging-sqlite-v1',new_sqlite_classes:['StationArenaRoomEvents']});
    assert.deepEqual(Buffer.from(await q.body.get('index.js').arrayBuffer()),a.moduleBytes);
    deployed=true;iw.deployed_on=new Date(3).toISOString();objects.push({id:expected.doId,script:wn,class:'StationArenaRoomEvents',use_sqlite:true});return {success:true,result:{}};
   }
   return '--fixture-boundary\r\nContent-Disposition: form-data; name="index.js"\r\n\r\n'+a.moduleBytes.toString('utf8')+'\r\n--fixture-boundary--\r\n';
  }
  if(q.path.endsWith('/query')){
   assert.ok(q.path.includes(t.d1Id));assert.ok(!q.path.includes(production.d1Id));
   const batch=q.body.batch??[q.body];statements+=batch.length;
   const result=batch.map(x=>{const s=db.prepare(x.sql),results=s.all(...(x.params??[])).map(r=>({...r}));
    return {success:true,results,meta:{served_by_primary:true,rows_read:1,rows_written:/^(INSERT|UPDATE|CREATE|ALTER)/i.test(x.sql)?1:0,changes:0}};});
   return {success:true,result};
  }
  if(q.path==='/zones')return {success:true,result:[],result_info:{page:1,per_page:50,count:0,total_count:0}};
  const k=q.path.endsWith('/workers/workers')?'workers':q.path.endsWith('/d1/database')?'d1':q.path.endsWith('/namespaces')?'objects':'domains',result=inv[k];return {success:true,result,result_info:{page:1,per_page:30,count:result.length,total_count:result.length}};
 };
 try{
  const ops=bindStagingProviderOperations({request,packages:{read:async role=>{assert.equal(role,'managed');return a}},clock:()=>10});
  const upload=serializeV2StagingUpload({phase:'first-deploy',authorized:true,expected,production,observed:{...expected,ownershipVerified:true,hostnameEnabled:false,previewsEnabled:false,otherIngressCount:0,deploymentCount:0,doId:null,migrationTag:null},
   versionTag:'sa-v2-123abc-managed',assetReceipt:{workerId:t.workerId,completionJwt:'test-only'},moduleBytes:a.moduleBytes,headersBytes:a.headersBytes});
  const receipt=await ops.uploadWorker(t,expected,upload,context);assert.equal(receipt.doId,expected.doId);
  assert.equal((await ops.verifyMutation({transaction:id,operationId:'upload',phase:'D1_BOUND',port:'uploadWorker'},receipt,{...context,transaction:t})).outcome,'APPLIED');
  const tx={...t,phase:'MANAGED_BOUND',doId:expected.doId,managedVersion:uid('8')};
  const seeded=await ops.initializeSynthetic(tx,context);assert.equal(seeded.fixtureQuestionCount,8);
  assert.equal((await ops.verifyMutation({transaction:id,operationId:'seed',phase:'MANAGED_BOUND',port:'initializeSynthetic'},seeded,{...context,transaction:tx})).outcome,'APPLIED');
  await assert.rejects(ops.initializeSynthetic(tx,context),/empty independently bound/);assert.equal(puts,1);assert.equal(requests,charged);assert.equal(statements,spent);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM questions').get().n,8);
 }finally{db.close()}
});

test('fenced runtime ports never open ingress with missing exposure reserve or foreign target',async()=>{
 const id='SA-V2-LIVE-FIXTURE-ABC123',t={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,phase:'INGRESS_DISABLED',release:{appSource:frozenV2.source},production,workerId:expected.workerId,d1Id:expected.d1Id,doId:expected.doId,intent:{workerName:expected.name,d1Name:'station-arena-synthetic-123abc',origin:'https://'+expected.name+'.kostasfoskolakis19.workers.dev',transactionTag:id.toLowerCase()},startedAt:1,cleanupDeadline:10000,authorizedUntil:10000,exposureEndsAt:9000};
 const ops=bindStagingProviderOperations({request:assert.fail,fetcher:assert.fail,clock:()=>10});
 const context={deadlineMs:10000,account:assert.fail};
 assert.equal(ops.supports('runSuccessorScenarios'),true);assert.equal(ops.supports('rollbackProbe'),true);assert.equal(ops.supports('forwardProbe'),true);
 await assert.rejects(ops.rollbackProbe(t,{versionId:uid('1'),historyDigest:'a'.repeat(64)},context),/exposure reserve/);
 await assert.rejects(ops.forwardProbe({...t,phase:'ROLLBACK_VERIFIED'},{versionId:uid('2'),historyDigest:'a'.repeat(64)},context),/exposure reserve/);
});

for(const delegated of [false,true])test('paired asset settlement checks exact attachment on actual archives '+(delegated?'with a delegated native upload':'with local upload'),{skip:!packageRoot},async()=>{
 const {release}=await import('./lifecycle.mjs');
 const {extname}=await import('node:path');
 const id='SA-V2-LIVE-FIXTURE-ABC123',tag=id.toLowerCase(),wn=expected.name;
 const t={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,phase:'D1_BOUND',revision:'fixture',release,production,workerId:expected.workerId,d1Id:expected.d1Id,
  budget:{d1RowsRead:100,d1RowsWritten:100},
  intent:{workerName:wn,d1Name:'station-arena-synthetic-123abc',origin:'https://'+wn+'.kostasfoskolakis19.workers.dev',transactionTag:tag},startedAt:1,cleanupDeadline:100000,authorizedUntil:100000};
 const type={'.html':'text/html','.js':'application/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
 const a={role:'managed',source:release.appSource,packageSha256:release.managedZip,moduleBytes:readPkg('managed','bundle/index.js'),headersBytes:readPkg('managed','assets/_headers'),
  expectedDigests:frozenV2ServedAssets,files:Object.keys(frozenV2ServedAssets).map(p=>p==='/'?'/index.html':p).map(path=>({path,mime:type[extname(path)],base64:readPkg('managed','assets'+path).toString('base64')}))};
 let puts=0,uploads=0,sessions=0,charges=0,requests=0,open=false,workerCalls=0,workerCharges=0,remoteCharges=0,routeAttached=false;
 const iw={id:t.workerId,name:wn,tags:[tag],created_on:new Date(2).toISOString(),deployed_on:null,subdomain:{enabled:false,previews_enabled:false}};
 const objects=[{id:production.doId,script:'station-arena-new'}];
 const inv={workers:[{id:production.workerId,name:'station-arena-new'},iw],d1:[{uuid:production.d1Id,name:'prod'},{uuid:t.d1Id,name:t.intent.d1Name,created_at:new Date(2).toISOString()}],objects,domains:[]};
 const context={deadlineMs:100000,remaining:k=>k==='cloudflareApi'?200:0,account:(k,n=1)=>{if(k==='cloudflareApi')charges+=n;else if(k==='workerHttp')workerCharges+=n;else assert.fail(k);}};
 const request=async q=>{
  requests++;assert.ok(requests+uploads<=charges+remoteCharges);
  if(q.path==='/zones'){
   const result=routeAttached?[{id:wid('9'),account:{id:production.accountId}}]:[];
   return {success:true,result,result_info:{page:1,per_page:50,count:result.length,total_count:result.length}};
  }
  if(q.path==='/zones/'+wid('9')+'/workers/routes')return {success:true,result:[{id:wid('8'),pattern:'fixture.invalid/*',script:wn}]};
  if(q.path.endsWith('/assets-upload-session')){sessions++;assert.equal(Object.keys(q.body.manifest).length,9);return {success:true,result:{jwt:'aaa.bbb.ccc',buckets:[Object.values(q.body.manifest).map(x=>x.hash)]}};}
  if(q.path.endsWith('/subdomain'))return {success:true,result:{enabled:open,previews_enabled:false}};
  if(q.path.endsWith('/deployments'))return {success:true,result:{deployments:puts?[{id:uid('7'),versions:[{version_id:uid('8'),percentage:100}]}]:[]}};
  if(q.path.includes('/versions/'))return {success:true,result:{id:uid('8'),annotations:{'workers/tag':'sa-v2-123abc-managed'},resources:{bindings:runtime(expected).bindings}}};
  if(q.path.endsWith('/scripts/'+wn)){
   if(q.method==='PUT'){puts++;const meta=JSON.parse(await q.body.get('metadata').text());assert.equal(meta.assets.jwt,'xyz.abc.def');
    iw.deployed_on=new Date(3).toISOString();objects.push({id:expected.doId,script:wn,class:'StationArenaRoomEvents',use_sqlite:true});return {success:true,result:{}};}
   return '--fixture-boundary\r\nContent-Disposition: form-data; name="index.js"\r\n\r\n'+a.moduleBytes.toString('utf8')+'\r\n--fixture-boundary--\r\n';
  }
  const k=q.path.endsWith('/workers/workers')?'workers':q.path.endsWith('/d1/database')?'d1':q.path.endsWith('/namespaces')?'objects':'domains',result=inv[k];return {success:true,result,result_info:{page:1,per_page:30,count:result.length,total_count:result.length}};
 };
 const fetchAsset=async(url,init)=>{uploads++;assert.equal(init.headers.Authorization,'Bearer aaa.bbb.ccc');assert.equal([...init.body].length,9);return {status:201,redirected:false,url,json:async()=>({success:true,result:{jwt:'xyz.abc.def'}})};};
 const fetcher=async(url,init)=>{workerCalls++;assert.equal(workerCalls,workerCharges);const path=new URL(url).pathname;
  return {status:200,url,redirected:false,arrayBuffer:async()=>readPkg('managed','assets'+(path==='/'?'/index.html':path))};};
 const executePairedUpload=delegated?async({transaction,target,plan,archive,deadlineMs,limits,d1Budget})=>{
  assert.equal(archive,a);
  assert.deepEqual(d1Budget,{rowsRead:100,rowsWritten:100});
  const statuses=[];
  const remote=bindStagingProviderOperations({request,packages:{read:async()=>archive},clock:()=>10,
   fetchAsset:async(...args)=>{const response=await fetchAsset(...args);statuses.push(response.status);return response;}});
  const {versionId,deploymentId,doId,assetAttachment}=await remote.uploadPair(transaction,target,plan,{deadlineMs,
   account(kind,n=1){assert.equal(kind,'cloudflareApi');remoteCharges+=n;assert.ok(remoteCharges<=limits[kind]);}});
  const used={cloudflareApi:remoteCharges,d1Operations:0};
  remoteCharges=0;
  return {ok:true,used,statuses,d1Usage:{rowsRead:0,rowsWritten:0},receipt:{versionId,deploymentId,doId,assetAttachment}};
 }:undefined;
 const ops=bindStagingProviderOperations({request,fetchAsset:delegated?undefined:fetchAsset,fetcher,executePairedUpload,packages:{read:async()=>a},clock:()=>10});
 const target={...expected,doId:undefined};
 const receipt=await ops.uploadPair(t,target,{phase:'first-deploy',role:'managed',versionTag:'sa-v2-123abc-managed'},context);
 assert.equal(puts,1);assert.equal(sessions,1);assert.equal(uploads,1);assert.equal(receipt.assetAttachment.attachmentVerified,true);
 assert.equal(receipt.assetAttachment.servedBytesStatus,'REQUIRES_HTTP_READBACK');assert.ok(!JSON.stringify(receipt).includes('xyz.abc.def'));
 const op={transaction:id,operationId:'pair',phase:'D1_BOUND',port:'uploadWorker'};
 const settled=await ops.verifyMutation(op,receipt,{...context,transaction:t});
 assert.equal(settled.outcome,'APPLIED');
 assert.equal(settled.managedObservation.moduleHash,frozenV2.managed);
 assert.equal(settled.managedObservation.doId,receipt.doId);
 assert.equal(settled.managedObservation.deploymentId,receipt.deploymentId);
 assert.equal(settled.managedObservation.hostnameEnabled,false);
 routeAttached=true;
 const routed=await ops.verifyMutation(op,receipt,{...context,transaction:t});
 assert.equal(routed.outcome,'APPLIED');
 assert.equal(routed.allocationReceipt.doId,receipt.doId);
 assert.equal(routed.managedObservation.noOtherIngress,false);
 assert.match(routed.managedObservationFailure.message,/unexpected active staging zone route/);
 routeAttached=false;
 await assert.rejects(ops.verifyMutation(op,{...receipt,assetAttachment:{...receipt.assetAttachment,manifestDigest:'a'.repeat(64)}},{...context,transaction:t}),/attachment receipt differs/);
 await assert.rejects(ops.uploadPair(t,target,{phase:'first-deploy',role:'managed',versionTag:'sa-v2-123abc-managed'},context),/repeated/);assert.equal(puts,1);
 open=true;iw.subdomain.enabled=true;
 const scoped={...t,doId:expected.doId,managedVersion:uid('8'),exposureEndsAt:90000};
 const observed=await ops.verifyServedAssets(scoped,context,'managed',uid('8'));assert.equal(observed.verifiedAssetCount,9);
 assert.equal(charges,requests+uploads);assert.equal(workerCharges,9);
});

test('interval and ingress ports reject invalid phase and unreserved calls before transport',async()=>{
 const ops=bindStagingProviderOperations({request:assert.fail,clock:()=>10});
 const a=new AbortController();
 await assert.rejects(ops.readDeploymentIntervals({phase:'ROLLBACK_VERIFIED'},{deadlineMs:1000,signal:a.signal},{deadlineMs:1000,signal:a.signal,account:assert.fail}),/reservation/);
 await assert.rejects(ops.readDeploymentIntervals({phase:'FORWARD_VERIFIED'},{deadlineMs:1000},{deadlineMs:1000,signal:a.signal,account:assert.fail}),/reservation/);
 await assert.rejects(ops.disableIngress({phase:'AUTHORIZED'},{deadlineMs:1000,signal:a.signal,account:assert.fail}),/phase/);
});
