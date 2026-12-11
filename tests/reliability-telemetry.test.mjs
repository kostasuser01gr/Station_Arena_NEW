import test from 'node:test';
import assert from 'node:assert/strict';
import {createTelemetry,routeClass,observedGateway} from '../worker/reliability-telemetry.mjs';
test('allowlisted categories and per-isolate cap, no raw identifiers',()=>{
 let time=0;const logs=[];const observe=createTelemetry({now:()=>time,random:()=>0,write:r=>logs.push(r)});
 for(let i=0;i<20;i++)observe('/api/v8/arena-invitations/private-person-id/accept',503,1200);
 assert.equal(logs.length,12);assert.deepEqual(logs[0],{event:'sa.reliability',route:'invitations',status:503,latencyMs:1200});
 assert.ok(!JSON.stringify(logs).includes('private-person-id'));
 time=60000;observe('/api/me',200,20);assert.equal(logs.length,12);
 observe('/api/me',429,45);assert.equal(logs.length,13);
 assert.equal(routeClass('/api/recovery/issue'),'identity');
});
test('wrapper preserves response and errors with telemetry off',async()=>{
 const response=new Response('ok');const wrapped=observedGateway({fetch:()=>response});
 assert.equal(await wrapped.fetch(new Request('https://example.test/'),{},{}),response);
 const failed=observedGateway({fetch(){throw Error('fixture')}});
 await assert.rejects(failed.fetch(new Request('https://example.test/'),{},{}),/fixture/);
});
