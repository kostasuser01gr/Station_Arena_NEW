import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {composeStagingOperators,executeBoundStaging,bindPrivateExecution} from './compose.mjs';
import {regressionNames,release} from './lifecycle.mjs';
import {frozenV2} from './staging-upload.mjs';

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
 const r=createReviewedPackageReader(async request=>{assert.equal(request.role,'managed');assert.equal(request.name,'Station-Arena-managed-bdb4f03e.zip');return Buffer.alloc(request.bytes)});
 await assert.rejects(r.read('managed'),/SHA/);
});

test('native private execution refuses unadmitted existing lifecycle before a lease or provider call',async()=>{
 let writes=0;const docId='private-fixture',tabId='t.0',record={id,owner:'CHATGPT',phase:'AUTHORIZED',attempts:0};
 const docs={documentId:docId,tabId,getDocument:async()=>({result:{documentId:docId,revisionId:'1',tabs:[{tabId,body:{content:[{paragraph:{elements:[{textRun:{content:'SA-V2-LIFECYCLE '+id+' '+JSON.stringify(record)+'\n'}}]}}]}}]}}),getFileMetadata:async()=>({result:{id:docId,mime_type:'application/vnd.google-apps.document',shared:false,permissions:[{role:'owner'}]}}),batchUpdateDocument:async()=>{writes++;assert.fail('write before admission')}};
 await assert.rejects(bindPrivateExecution({docs,id,executorId:dig('1'),verifyMutation:assert.fail,reconcilePending:assert.fail}),/not the unconsumed owner-authorized/);assert.equal(writes,0);
});
