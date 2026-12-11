import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {composeStagingOperators,executeBoundStaging,bindPrivateExecution,makePreflightPackageCache,bindProtectedPreflight} from './compose.mjs';
import {regressionNames,release} from './lifecycle.mjs';
import {frozenV2} from './staging-upload.mjs';
import {boundedPortNames} from './bounded-operations.mjs';
import {makeInitialOperationalRecord,makeDurableOperationalJournal} from './durable-operational-journal.mjs';

const hid=x=>x.repeat(32);
const uid=x=>[8,4,4,4,12].map(n=>x.repeat(n)).join('-');
const dig=x=>x.repeat(64);
const id='SA-V2-LIVE-FIXTURE-ABC123';
const transaction={id,workerId:hid('a'),d1Id:uid('b'),doId:hid('c'),production:{accountId:hid('d'),workerId:hid('e'),d1Id:uid('e'),doId:hid('e')},
 managedVersion:uid('f'),release,mode:'FIXTURE',
 intent:{workerName:'station-arena-isolated-567abc',d1Name:'station-arena-synthetic-567abc',transactionTag:id.toLowerCase()}};
function portOf(overrides={}){
 const keys=['verifyPreflight','stageWorker','stageDatabase','observe','readStaging','uploadAssets','uploadWorker','initializeSynthetic',
 'prepareRunner','activateOnce','getBrowserArtifact','runSuccessorScenarios','disableIngress','fence','rollbackProbe','forwardProbe',
 'releaseFence','graphql','readDeploymentIntervals','readCleanupInventory','probeIngress','disableExactIngress','deleteExactWorker',
 'deleteExactD1','readProductionBaseline'];
 return Object.assign(Object.fromEntries(keys.map(k=>[k,()=>{throw Error('unused '+k)}])),overrides);
}
test('missing concrete operator prevents even claiming a transaction',()=>{
 assert.throws(()=>executeBoundStaging({registry:null,port:portOf({runSuccessorScenarios:undefined}),packages:{read(){}}},id),/not operationally connected/);
});
test('regression adapter requires transaction-local evidence hashes for every successor scenario',async()=>{
 const good={transaction:id,workerId:transaction.workerId,d1Id:transaction.d1Id,doId:transaction.doId,versionId:transaction.managedVersion,syntheticOnly:true,
  scenarios:Object.fromEntries(regressionNames.map(k=>[k,{pass:true,evidenceHash:dig('1')}]))};
 let current=good;
 const ops=composeStagingOperators({port:portOf({runSuccessorScenarios:()=>current}),packages:{read(){}}});
 assert.equal((await ops.regressions(transaction)).appSource,release.appSource);
 delete current.scenarios.examEligibility;await assert.rejects(ops.regressions(transaction));
 current={...good,transaction:'SA-V2-LIVE-OTHER-ABC123'};await assert.rejects(ops.regressions(transaction));
});
test('actual archive bytes travel through the same operational first/rollback/forward path and preserved fence identity',
 {skip:!process.env.SA_V2_VERIFIED_PACKAGE_DIR},async()=>{
 const events=[], historyDigest=dig('6'), t=transaction;
 let current={...t,doId:null,versionId:null,deploymentId:null,role:null,migrations:0,writeFenceVerified:false};
 const readRole=(role,file)=>readFileSync(resolve(process.env.SA_V2_VERIFIED_PACKAGE_DIR,role,file));
 const packages={read:async role=>({packageSha256:release[role==='managed'?'managedZip':'rollbackZip'],
  moduleBytes:readRole(role,'bundle/index.js'),headersBytes:readRole(role,'assets/_headers')})};
 const port=portOf({
  uploadAssets:async(tx,expected,role)=>{assert.equal(tx.id,id);events.push('assets '+role);return {workerId:expected.workerId,completionJwt:'test-only'}},
  readStaging:async(tx,expected)=>({name:tx.intent.workerName,accountId:tx.production.accountId,workerId:tx.workerId,d1Id:tx.d1Id,doId:current.doId,
   verifiedDoNamespaceId:current.doId,journalDoNamespaceId:current.doId,journalMigrationTag:current.migrations?'sa-arena-staging-sqlite-v1':null,
   migrationTag:current.migrations?'sa-arena-staging-sqlite-v1':null,deploymentCount:current.migrations,ownershipVerified:true,identityAndOwnershipVerified:true,
   hostnameEnabled:false,previewsEnabled:false,aliasesEnabled:false,otherIngressCount:0,doSqlite:true,doOwnerWorkerId:tx.workerId,
   versionId:current.versionId,deploymentId:current.deploymentId,trafficPercent:100,writeFenceVerified:current.writeFenceVerified,
   moduleSha256:current.role?frozenV2[current.role]:null,historyDigest,bindings:[
    {name:'DB',type:'d1',database_id:tx.d1Id},{name:'ROOM_EVENTS',type:'durable_object_namespace',namespace_id:current.doId,class_name:'StationArenaRoomEvents'},
    {name:'ASSETS',type:'assets'},{name:'SA_ARENA_MODEL',type:'plain_text',text:'1'}]}),
  uploadWorker:async(tx,expected,request)=>{
   const m=JSON.parse(await request.body.get('metadata').text());assert.equal(request.method,'PUT');assert.equal(expected.workerId,t.workerId);assert.equal(tx.id,id);
   const role=m.annotations['workers/tag'].endsWith('-rollback')?'rollback':'managed';
   assert.equal(m.bindings.find(b=>b.name==='DB').database_id,t.d1Id);
   assert.equal(m.exports,undefined);assert.deepEqual(Buffer.from(await request.body.get('index.js').arrayBuffer()),readRole(role,'bundle/index.js'));
   if(!current.role){assert.equal(m.migrations.new_sqlite_classes[0],'StationArenaRoomEvents');current.doId=t.doId;current.migrations++;}
   else assert.equal(m.migrations,undefined);
   const n=current.versionId==null?'f':current.role==='managed'?'9':'8';
   Object.assign(current,{role,versionId:uid(n),deploymentId:uid(n)});events.push('deploy '+role);
   return {versionId:current.versionId,deploymentId:current.deploymentId};
  },
  fence:async()=>{events.push('fence');current.writeFenceVerified=true;return {verified:true,historyDigest};},
  rollbackProbe:async(t,r)=>{events.push('rollback probe');return {...r,readOnlyVerified:true,fenceVerified:true,publicAccessReclosed:true};},
  forwardProbe:async(t,r)=>{events.push('forward probe');return {...r,stateRecovered:true,publicAccessReclosed:true};},
  releaseFence:async(t,r)=>{assert.equal(current.writeFenceVerified,true);current.writeFenceVerified=false;events.push('release fence');return {...r,verified:true};}
 });
 const ops=composeStagingOperators({port,packages});
 const initial=await ops.deployManaged({...t,doId:undefined});
 assert.equal(initial.versionId,t.managedVersion);
 const r=await ops.rollback({...t,phase:'INGRESS_DISABLED'});assert.equal(r.stateHash,historyDigest);
 const f=await ops.forward({...t,phase:'ROLLBACK_VERIFIED',rollbackVersion:r.versionId,rollbackStateHash:r.stateHash});
 assert.equal(f.stateHash,historyDigest);assert.equal(f.fenceReleased,true);
 assert.equal(current.doId,t.doId);assert.equal(current.migrations,1);
 assert.deepEqual(events,['assets managed','deploy managed','fence','assets rollback','deploy rollback','rollback probe','assets managed','deploy managed','forward probe','release fence']);
});

test('reviewed composition binds the actual release reader before any provider operation',async()=>{
 const {createReviewedPackageReader}=await import('./compose.mjs');
 const r=createReviewedPackageReader(async request=>{assert.equal(request.role,'managed');assert.equal(request.name,'Station-Arena-managed-56d82966.zip');return Buffer.alloc(request.bytes)});
 await assert.rejects(r.read('managed'),/SHA/);
});

test('native private execution refuses unadmitted existing lifecycle before a lease or provider call',async()=>{
 let writes=0;const docId='private-fixture',tabId='t.0',record={id,owner:'CHATGPT',phase:'AUTHORIZED',attempts:0};
 const docs={documentId:docId,tabId,getDocument:async()=>({result:{documentId:docId,revisionId:'1',tabs:[{tabId,body:{content:[{paragraph:{elements:[{textRun:{content:'SA-V2-LIFECYCLE '+id+' '+JSON.stringify(record)+'\n'}}]}}]}}]}}),getFileMetadata:async()=>({result:{id:docId,mime_type:'application/vnd.google-apps.document',shared:false,permissions:[{role:'owner'}]}}),batchUpdateDocument:async()=>{writes++;assert.fail('write before admission')}};
 await assert.rejects(bindPrivateExecution({docs,id,executorId:dig('1'),verifyMutation:assert.fail,reconcilePending:assert.fail}),/not the unconsumed owner-authorized/);assert.equal(writes,0);
});

test('native Docs registry and atomic journal compose into a metered independent settlement path',async()=>{
 const ids=hid,H=dig,t=2000000,origin='https://station-arena-isolated-567abc.kostasfoskolakis19.workers.dev';
 const auth={id,owner:'CHATGPT',ownerApproval:'fixture-only',revision:'0',phase:'AUTHORIZED',attempts:0,authorizedTransactions:1,maxAdditionalEur:0,residualCleanupRiskAccepted:true,exposureTargetMs:1200000,authorizedUntil:t+1900000,cleanupDeadline:t+1900000,mode:'FIXTURE',release,production:{accountId:ids('1'),workerId:ids('2'),d1Id:uid('2'),doId:ids('3'),deploymentId:uid('4'),versionId:uid('5'),historyDigest:H('2')},intent:{workerName:'station-arena-isolated-567abc',d1Name:'station-arena-synthetic-567abc',origin,transactionTag:id.toLowerCase()},plannedWorkflow:{repositoryId:1483780054,actorId:75499796,workflowId:445267989,workflowPath:'.github/workflows/arena-live-isolated.yml',ref:'refs/heads/candidate/simplified-25-client-20261210',reviewedHead:'a'.repeat(40)},quota:{provider:'cloudflare_graphql',namespaceFilterVerified:true,authenticationVerified:true,requestDataset:'durableObjectsInvocationsAdaptiveGroups',durationDataset:'durableObjectsPeriodicGroups',durationUnit:'GB*s',samplingQualified:true,delayQualified:true,boundedCollectionPlan:true,quotaHeadroomVerified:true,collectionPlan:{runtimeDeadlineMs:t+1500000,collectionDeadlineMs:t+1650000,cleanupReserveMs:250000,minLagMs:1000,maxReadMs:10000}},budget:{workerRequests:2800,d1RowsRead:100000,d1RowsWritten:2000,doRequests:1000,doGbSeconds:1000,browserBudget:{aggregate:2800,setup:450,sustain:1000,verification:200,nonBrowser:700,reserve:450,websocket:{connections:100,inbound:1000,outbound:1000,perClientConnections:4,perClientInbound:40,perClientOutbound:40}}}};
 const lanes=['normal','recovery','collection','cleanup'],resources=['cloudflareApi','githubApi','driveApi','workerHttp','websocketConnections','websocketMessages','d1Operations','doOperations'];
 const plan={recoveryReserveMs:1000,journalTimeoutMs:100,lanes:Object.fromEntries(lanes.map(k=>[k,20])),ports:Object.fromEntries(boundedPortNames.map(k=>[k,{maxCalls:4,timeoutMs:100,unitCaps:Object.fromEntries(resources.map(x=>[x,10]))}])),units:Object.fromEntries(resources.map(k=>[k,Object.fromEntries(lanes.map(p=>[p,100]))]))};
 const tx={...auth,mode:'PROVIDER',budget:{...auth.budget,operationalPlan:plan}};delete tx.revision;
 const journalRecord=makeInitialOperationalRecord({transaction:tx,plan});
 let lines=['SA-V2-LIFECYCLE '+id+' '+JSON.stringify(tx),'SA-V2-OPERATION-JOURNAL '+id+' '+JSON.stringify(journalRecord)],rev=1,writes=0,reads=0,charged=0;
 const docs={documentId:'private-fixture',tabId:'t.0',getDocument:async()=>({result:{documentId:'private-fixture',revisionId:String(rev),tabs:[{tabId:'t.0',body:{content:lines.map(line=>({paragraph:{elements:[{textRun:{content:line+'\n'}}]}}))}}]}}),getFileMetadata:async()=>({result:{id:'private-fixture',mime_type:'application/vnd.google-apps.document',shared:false,permissions:[{role:'owner'}]}}),batchUpdateDocument:async q=>{assert.equal(q.write_control.requiredRevisionId,String(rev));const x=q.requests[0].replaceAllText,i=lines.indexOf(x.containsText.text);assert.ok(i>=0);lines[i]=x.replaceText;writes++;rev++;return {result:{replies:[{replaceAllText:{occurrencesChanged:1}}]}}}};
 const wid=hid('6'),did=uid('7'),p=tx.production,wn=tx.intent.workerName;
 const data={workers:[{id:p.workerId,name:'station-arena-new'},{id:wid,name:wn,tags:[tx.intent.transactionTag],created_on:new Date(t+1).toISOString(),subdomain:{enabled:false,previews_enabled:false}}],d1:[{uuid:p.d1Id,name:'prod'},{uuid:did,name:tx.intent.d1Name,created_at:new Date(t+2).toISOString()}],objects:[{id:p.doId,script:'station-arena-new'}],domains:[]};
 const request=async q=>{assert.equal(q.method,'GET');reads++;assert.equal(reads,charged);const k=q.path.endsWith('/workers/workers')?'workers':q.path.endsWith('/d1/database')?'d1':q.path.endsWith('/namespaces')?'objects':'domains',result=data[k];return {success:true,result,result_info:{page:1,per_page:30,count:result.length,total_count:result.length}}};
 const bound=await bindPrivateExecution({docs,id,executorId:dig('1'),verifyMutation:assert.fail,reconcilePending:assert.fail,cloudflareRequest:request,clock:()=>t});
 assert.equal(writes,0);assert.equal((await bound.registry.read(id)).attempts,0);
 const journal=bound.operationControl.journal;await journal.claimExecutor();
 const op={transaction:id,operationId:dig('a'),phase:'CLAIMED',port:'stageWorker',lane:'normal',state:'INTENT'};
 await journal.reserveMutation(op);
 const observed=await bound.operationControl.verifyMutation(op,{workerId:wid},{transaction:{...tx,phase:'CLAIMED',attempts:1,startedAt:t},account:k=>{assert.equal(k,'cloudflareApi');charged++}});
 assert.equal(observed.outcome,'APPLIED');assert.equal(reads,4);
 await journal.finish({...op,state:'VERIFIED',outcome:observed.outcome,allocationReceipt:observed.allocationReceipt});assert.equal((await journal.evidence()).calls.stageWorker,1);
 await journal.releaseExecutor();assert.equal((await bound.registry.read(id)).attempts,0);
 assert.equal(JSON.parse(lines[1].slice(('SA-V2-OPERATION-JOURNAL '+id+' ').length)).executor,null);
 const before=await bound.registry.read(id),prior=before.revision;let chargedDocs=0;
 await journal.claimExecutor();
 const fresh=await bound.operationControl.refreshTransaction(before,{account:(k,n)=>{assert.equal(k,'driveApi');chargedDocs+=n}});
 assert.notEqual(fresh.revision,prior);assert.equal(fresh.revision,String(rev));assert.equal(chargedDocs,2);
 await assert.rejects(bound.operationControl.refreshTransaction({...before,owner:'OTHER'},{account:()=>{}}),/lifecycle changed/);
 await journal.releaseExecutor();
 let preflightCalls=0;
 const ports=portOf({verifyPreflight:async(t,...args)=>{preflightCalls++;assert.equal(t.revision,String(rev));assert.equal(t.attempts,0);assert.ok(args.at(-1).operationId);return {mode:'PROVIDER',admitted:false}}});
 const packages={read:async role=>({packageSha256:release[role==='managed'?'managedZip':'rollbackZip']})};
 await assert.rejects(executeBoundStaging({port:ports,packages,clock:()=>t,privateExecution:{docs,executorId:dig('2'),verifyMutation:assert.fail,reconcilePending:assert.fail},providerTransport:{request,fetchAsset:assert.fail,readOwner:assert.fail,fetcher:assert.fail,observe:assert.fail,queryD1:assert.fail}},id),/operational preflight incomplete/);
 assert.equal(preflightCalls,1);assert.equal((await bound.registry.read(id)).attempts,0);
 assert.equal(JSON.parse(lines[1].slice(('SA-V2-OPERATION-JOURNAL '+id+' ').length)).executor,null);
});

test('provider archive pair is loaded once only after the nested reservation, then isolated from consumer mutation',async()=>{
 const events=[],source={read:async(role,ctx)=>{assert.equal(ctx.operationId,'preflight');events.push(role);return {packageSha256:release[role==='managed'?'managedZip':'rollbackZip'],moduleBytes:Buffer.from([1,2,3])}}};
 const cache=makePreflightPackageCache(source);
 await assert.rejects(cache.read('managed'),/not preflight-verified/);
 const context={operationId:'preflight',account:k=>{assert.equal(k,'driveApi');events.push(k)}};
 await cache.preload(context);const a=await cache.read('managed');a.moduleBytes[0]=255;
 assert.deepEqual([...((await cache.read('managed')).moduleBytes)],[1,2,3]);
 assert.deepEqual(events,['driveApi','managed','driveApi','rollback']);
 await assert.rejects(cache.preload(context),/not admitted/);
 const bad=makePreflightPackageCache({read:assert.fail});await assert.rejects(bad.preload({account:()=>{throw Error('budget exhausted')}}),/budget exhausted/);
 await assert.rejects(bad.read('managed'),/not preflight-verified/);
});

function singleControllerFixture(){
 const lanes=['normal','recovery','collection','cleanup'],resources=['cloudflareApi','githubApi','driveApi','workerHttp','websocketConnections','websocketMessages','d1Operations','doOperations'];
 const plan={cleanupMode:'single-controller',lanes:Object.fromEntries(lanes.map(k=>[k,20])),ports:Object.fromEntries(boundedPortNames.map(k=>[k,{maxCalls:4,unitCaps:Object.fromEntries(resources.map(x=>[x,1]))}])),units:Object.fromEntries(resources.map(k=>[k,Object.fromEntries(lanes.map(p=>[p,100]))]))};
 const tx={id,owner:'CHATGPT',mode:'PROVIDER',attempts:1,authorizedUntil:3000,cleanupDeadline:2800,plannedWorkflow:{reviewedHead:'a'.repeat(40)},production:{workerId:hid('e'),d1Id:uid('e'),doId:hid('f')},budget:{operationalPlan:plan}};
 let record=makeInitialOperationalRecord({transaction:tx,plan}),rev=0;
 const store={read:async()=>({revision:String(rev),record:structuredClone(record)}),compareAndSet:async(key,r,next)=>{if(key!==id||r!==String(rev))return false;record=structuredClone(next);rev++;return true}};
 const create=x=>makeDurableOperationalJournal({store,transaction:tx,plan,executorId:dig(x),clock:()=>1000});
 const op=(port,n,lane='normal',phase='CLAIMED')=>({transaction:id,operationId:dig(n),port,phase,lane,state:'INTENT'});
 return {create,op,plan,store,tx};
}
test('single-controller cleanup fences the previous lease without a witness and retains exact allocation IDs',async()=>{
 const x=singleControllerFixture(),a=x.create('a'),b=x.create('b');
 await a.claimExecutor();const o=x.op('stageWorker','c');await a.reserveMutation(o);
 await a.finish({...o,state:'VERIFIED',outcome:'APPLIED',allocationReceipt:{workerId:hid('d')}});
 const receipt=await b.claimRecoveryExecutor();assert.equal(receipt.identities.workerId,hid('d'));
 await assert.rejects(a.reserveMutation(x.op('stageDatabase','e')),/lease/);
 await assert.rejects(b.reserveMutation(x.op('stageDatabase','e')),/cleanup-only/);
 const d=x.op('deleteExactWorker','f','cleanup','CLEANUP_PENDING');await b.reserveMutation(d);
 await b.finish({...d,state:'VERIFIED',outcome:'APPLIED'});await b.releaseExecutor();
 assert.equal((await x.store.read()).record.executor,null);
});
test('single-controller cleanup cannot adopt an unresolved provider mutation or orphan reservation',async()=>{
 for(const orphan of [false,true]){
  const x=singleControllerFixture(),a=x.create('a'),b=x.create('b');await a.claimExecutor();
  const o=x.op('stageWorker','c');if(orphan)await a.reserveCall(o);else await a.reserveMutation(o);
  await assert.rejects(b.claimRecoveryExecutor(),/unresolved mutation or allocation/);
  assert.equal((await x.store.read()).record.executor,dig('a'));
 }
});
test('single-controller cleanup takeover is exclusive under concurrent CAS',async()=>{
 const x=singleControllerFixture();await x.create('a').claimExecutor();
 const r=await Promise.allSettled([x.create('b').claimRecoveryExecutor(),x.create('c').claimRecoveryExecutor()]);
 assert.equal(r.filter(v=>v.status==='fulfilled').length,1);assert.equal(r.filter(v=>v.status==='rejected').length,1);
});
test('single-controller preflight requires real cleanup adapters, not a third witness',()=>{
 const {plan}=singleControllerFixture(),request=()=>{},protectedRuntime={readHistoryDigest:()=>{},observeRunner:()=>{},observeAdmission:()=>{}};
 const cleanup=Object.fromEntries(['readCleanupInventory','probeIngress','disableExactIngress','deleteExactWorker','deleteExactD1'].map(k=>[k,()=>{}]));
 assert.doesNotThrow(()=>bindProtectedPreflight({request,protectedRuntime,cleanup,plan}));
 assert.throws(()=>bindProtectedPreflight({request,protectedRuntime,plan}),/exact cleanup adapters unavailable/);
 assert.throws(()=>bindProtectedPreflight({request,protectedRuntime,cleanup}),/protected runtime observations unavailable/);
});
