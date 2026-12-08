import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {serializeV2StagingUpload,verifyUploadScope} from './staging-upload.mjs';

const expected={name:'station-arena-isolated-123abc',accountId:'a'.repeat(32),workerId:'b'.repeat(32),d1Id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',doId:'b'.repeat(31)+'d'};
const production={accountId:expected.accountId,workerId:'c'.repeat(32),d1Id:'cccccccc-cccc-cccc-cccc-cccccccccccc',doId:'d'.repeat(32)};
const input=phase=>({phase,authorized:true,expected,production,observed:{
 ...expected,ownershipVerified:true,hostnameEnabled:false,previewsEnabled:false,otherIngressCount:0,
 ...(phase==='first-deploy'?{deploymentCount:0,doId:null,migrationTag:null}:{deploymentCount:1,migrationTag:'sa-arena-staging-sqlite-v1',writeFenceVerified:true})
},versionTag:'sa-v2-test',assetReceipt:{workerId:expected.workerId,completionJwt:'test-only'}});

test('reject production, wrong account, wrong phase, open ingress, or unverified ownership',()=>{
 for(const delta of [{authorized:false},{phase:'deploy'},{expected:{...expected,workerId:production.workerId}},{expected:{...expected,accountId:'c'.repeat(32)}}]){
   assert.throws(()=>verifyUploadScope({...input('first-deploy'),...delta}));
 }
 const a=input('first-deploy');
 for(const delta of [{previewsEnabled:true},{hostnameEnabled:true},{otherIngressCount:1},{ownershipVerified:false},{d1Id:production.d1Id}]){
   assert.throws(()=>verifyUploadScope({...a,observed:{...a.observed,...delta}}));
 }
});
test('reject repeated initialization, namespace drift and unfenced switches',()=>{
 for(const [phase,delta] of [['first-deploy',{deploymentCount:1}],['first-deploy',{doId:expected.doId}],['rollback',{doId:'f'.repeat(32)}],['rollback',{writeFenceVerified:false}],['forward',{migrationTag:'stale'}]]){
   const a=input(phase);assert.throws(()=>verifyUploadScope({...a,observed:{...a.observed,...delta}}));
 }
 for(const phase of ['first-deploy','rollback','forward'])assert.doesNotThrow(()=>verifyUploadScope(input(phase)));
});
test('arbitrary or unstamped module bytes cannot be packaged as V2',()=>{
 for(const phase of ['first-deploy','rollback','forward'])assert.throws(()=>serializeV2StagingUpload({...input(phase),moduleBytes:Buffer.from('prior or unrelated bytes')}),/V2 frozen module hash mismatch/);
});
test('actual private packages give one initialization, unchanged storage, and reject swapped role', {skip:!process.env.SA_V2_VERIFIED_PACKAGE_DIR},async()=>{
 const root=process.env.SA_V2_VERIFIED_PACKAGE_DIR;
 const read=(role,p)=>readFileSync(resolve(root,role,p));
 for(const phase of ['first-deploy','rollback','forward']){
   const role=phase==='rollback'?'rollback':'managed', x=input(phase);
   const options={...x,moduleBytes:read(role,'bundle/index.js'),headersBytes:read(role,'assets/_headers')};
   const u=serializeV2StagingUpload(options);
   assert.equal(u.method,'PUT');assert.equal(u.pathSuffix,'/workers/scripts/'+expected.name);
   const meta=JSON.parse(await u.body.get('metadata').text());
   assert.equal(meta.bindings.find(b=>b.name==='DB').database_id,expected.d1Id);
   assert.deepEqual(meta.bindings.find(b=>b.name==='ROOM_EVENTS'),{name:'ROOM_EVENTS',type:'durable_object_namespace',class_name:'StationArenaRoomEvents'});
   assert.equal(meta.exports,undefined);
   assert.deepEqual(meta.migrations,phase==='first-deploy'?{new_tag:'sa-arena-staging-sqlite-v1',new_sqlite_classes:['StationArenaRoomEvents']}:undefined);
   assert.deepEqual(Buffer.from(await u.body.get('index.js').arrayBuffer()),options.moduleBytes);
   assert.throws(()=>serializeV2StagingUpload({...options,moduleBytes:read(role==='managed'?'rollback':'managed','bundle/index.js')}));
   assert.throws(()=>serializeV2StagingUpload({...options,assetReceipt:{workerId:production.workerId,completionJwt:'test-only'}}));
 }
});
