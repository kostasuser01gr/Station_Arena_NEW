import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {previewLocalEnvironment,previewOnlyFetch} from '../worker/arena-preview-bindings.mjs';

const DB={prepare(){throw Error('No DB reads in boundary test');}};
const DO={idFromName(){}, get(){}};
const base={DB,ASSETS:{},SA_ARENA_MODEL:'1'};
const ctx={exports:{StationArenaRoomEvents:DO}};
test('Preview environment only admits the local class export and only passes approved bindings',()=>{
 const approved=previewLocalEnvironment({...base,UNREVIEWED_SERVICE:{}},ctx);
 assert.equal(approved.ROOM_EVENTS,DO);
 assert.equal(approved.DB,DB);
 assert.deepEqual(Object.keys(approved).sort(),['ASSETS','DB','ROOM_EVENTS','SA_ARENA_MODEL']);
 for(const env of [{...base,ROOM_EVENTS:DO},{...base,ROOM_EVENTS:undefined},{...base,SA_ARENA_MODEL:'0'},{}])
  assert.throws(()=>previewLocalEnvironment(env,ctx));
 assert.throws(()=>previewLocalEnvironment(base,{}));
});
test('Preview denies the request before reaching the gateway if the local namespace is unavailable',async()=>{
 let calls=0;
 const boundary=previewOnlyFetch({fetch(_request,env){calls++;assert.equal(env.ROOM_EVENTS,DO);return new Response('ok');}});
 const request=new Request('https://preview.test/api/v8/arena-lobbies-capability');
 assert.equal((await boundary.fetch(request,{...base,ROOM_EVENTS:DO},ctx)).status,503);
 assert.equal((await boundary.fetch(request,base,{})).status,503);
 assert.equal(calls,0);
 assert.equal(await (await boundary.fetch(request,base,ctx)).text(),'ok');
 assert.equal(calls,1);
});
test('the credential-free rehearsal declares a SQLite export without any named DO binding',()=>{
 const config=readFileSync(new URL('../cloudflare.arena-preview-rehearsal.config.ts',import.meta.url),'utf8');
 assert.match(config,/StationArenaRoomEvents:workerExports\.durableObject\(\{storage:'sqlite'\}\)/);
 assert.doesNotMatch(config,/bindings\.durableObject|ROOM_EVENTS/);
 assert.match(config,/SA_ARENA_PREVIEW_REHEARSAL/);
 assert.match(config,/00000000-0000-4000-8000-000000000001/);
});
