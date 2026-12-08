import test from 'node:test';
import assert from 'node:assert/strict';
import {providerPreviewDefinition} from '../deployment/arena-provider-preview.mjs';
import {onlyAdmittedPreviewHost} from '../worker/arena-provider-preview-host.mjs';
const bindings={d1:x=>({type:'d1',...x}),assets:()=>({type:'assets'}),text:value=>({type:'text',value})};
const workerExports={durableObject:x=>({type:'durable-object',...x})};
const inputs={SA_ARENA_PROVIDER_PREVIEW_ADMITTED:'1',SA_ARENA_PREVIEW_D1_ID:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 SA_ARENA_LIVE_D1_ID:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',SA_ARENA_PREVIEW_ACCESS:'hostname-access-websocket',
 SA_ARENA_PROVIDER_PREVIEW_ROLE:'managed',SA_ARENA_WORKERS_DEV_LABEL:'station-account'};
const define=(i,isPreview=true)=>providerPreviewDefinition({isPreview,inputs:i,bindings,exports:workerExports});
test('provider configuration refuses production context, sentinel, shared D1 and WebSocket-incompatible Access',()=>{
 for(const item of [{...inputs,SA_ARENA_PREVIEW_D1_ID:inputs.SA_ARENA_LIVE_D1_ID.toUpperCase()},
  {...inputs,SA_ARENA_PREVIEW_D1_ID:'00000000-0000-4000-8000-000000000001'},
  {...inputs,SA_ARENA_LIVE_D1_ID:''},{...inputs,SA_ARENA_PREVIEW_ACCESS:'worker-level'},
  {...inputs,SA_ARENA_PROVIDER_PREVIEW_ADMITTED:'0'}])assert.throws(()=>define(item));
 assert.throws(()=>define(inputs,false));
});
test('provider config emits a local class export and no live binding for either artifact',()=>{
 const managed=define(inputs).worker, rollback=define({...inputs,SA_ARENA_PROVIDER_PREVIEW_ROLE:'rollback'}).worker;
 assert.equal(managed.name,'station-arena-new');
 assert.deepEqual(managed.env,rollback.env);
 assert.deepEqual(managed.exports,rollback.exports);
 assert.equal(managed.env.DB.id,inputs.SA_ARENA_PREVIEW_D1_ID);
 assert.equal(managed.assets.runWorkerFirst,true);
 assert.match(managed.entrypoint,/provider-preview-gateway/);
 assert.match(rollback.entrypoint,/provider-preview-rollback/);
 assert.doesNotMatch(JSON.stringify(managed),/ROOM_EVENTS|bbbbbbbb|routes|secrets/);
 assert.equal(rollback.exports.StationArenaRoomEvents.storage,'sqlite');
});
test('stable preview host guard denies production and immutable URL traffic before the gateway',async()=>{
 const host='arena-validation-station-arena-new.station-account.workers.dev';let calls=0;
 const boundary=onlyAdmittedPreviewHost({fetch(){calls++;return new Response('ok');}});
 const env={SA_ARENA_PROVIDER_PREVIEW_HOST:host};
 for(const target of ['http://'+host,'https://'+host+':444','https://station-arena-new.station-account.workers.dev',
  'https://immutable-id-station-arena-new.station-account.workers.dev','https://'+host+'.example.test'])
  assert.equal((await boundary.fetch(new Request(target),env,{})).status,404);
 assert.equal((await boundary.fetch(new Request('https://'+host),{},{})).status,404);
 assert.equal(calls,0);
 assert.equal((await boundary.fetch(new Request('https://'+host+'/assets/test.js'),env,{})).status,200);
 assert.equal(calls,1);
});
test('OIDC provider build is a hard NO-GO without protection before Worker invocation',()=>{
 for(const role of ['managed','rollback'])
  assert.throws(()=>define({...inputs,SA_ARENA_PROVIDER_PREVIEW_ROLE:role,
   SA_ARENA_PREVIEW_ACCESS:'github-actions-oidc'}),/pre-invocation protection of shared Workers quota/);
});
