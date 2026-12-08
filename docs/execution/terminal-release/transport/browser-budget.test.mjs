import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeBrowserBudget} from './browser-budget.mjs';
const p={aggregate:2800,setup:3,sustain:2,verification:1,nonBrowser:50,reserve:100};
test('missing, overcommitted or under-reserved plan is denied',()=>{
 for(const bad of [null,{...p,aggregate:2801},{...p,nonBrowser:38},{...p,reserve:0},{...p,setup:2799}]){
  assert.throws(()=>makeBrowserBudget(bad,90000,()=>0));
 }
});
test('phase allowances fail closed even when other phases have capacity',()=>{
 const x=makeBrowserBudget(p,90000,()=>0);
 assert.throws(()=>x.advance('verification'));
 x.take();x.advance('sustain');x.take();x.take();
 assert.throws(()=>x.take()); assert.equal(x.healthy(),false);
 assert.throws(()=>x.advance('verification'));assert.throws(()=>x.take());
 assert.deepEqual(x.evidence().admitted,{setup:1,sustain:2,verification:0});
});
test('exact completion stays under the aggregate and reserves future phases',()=>{
 const x=makeBrowserBudget(p,90000,()=>0);
 for(let i=0;i<3;i++)x.take();x.advance('sustain');x.take();x.advance('verification');x.take();
 assert.equal(x.healthy(),true);assert.deepEqual(x.evidence().admitted,{setup:3,sustain:1,verification:1});
});
test('expired handoff fails before a network slot is charged',()=>{
 const x=makeBrowserBudget(p,90000,()=>85000);
 assert.throws(()=>x.take());assert.equal(x.evidence().admitted.setup,0);
});

const ws={connections:30,inbound:100,outbound:100,perClientConnections:2,perClientInbound:4,perClientOutbound:4};
test('signed WebSocket messages, reconnections and client ceilings fail closed',()=>{
 const x=makeBrowserBudget({...p,setup:100,websocket:ws},90000,()=>0);let closed=0;
 x.takeConnection('c01');x.track(()=>closed++);
 for(let i=0;i<4;i++)x.takeMessage('c01','outbound');
 assert.throws(()=>x.takeMessage('c01','outbound'),/WebSocket admission/);assert.equal(closed,1);
 assert.equal(x.evidence().websocket.admitted.outbound,4);assert.equal(x.healthy(),false);
});
test('25 clients share aggregate message limits; inbound and outbound counts remain distinct',()=>{
 const x=makeBrowserBudget({...p,setup:100,websocket:{...ws,outbound:25}},90000,()=>0);
 for(let i=0;i<25;i++){x.takeConnection('client'+i);x.takeMessage('client'+i,'outbound');x.takeMessage('client'+i,'inbound')}
 assert.equal(x.evidence().websocket.admitted.outbound,25);assert.equal(x.evidence().websocket.admitted.inbound,25);
 assert.throws(()=>x.takeMessage('client0','outbound'),/WebSocket admission/);assert.equal(x.evidence().websocket.admitted.outbound,25);
});
test('connection limit rejects an extra reconnect before opening the network path',()=>{
 const x=makeBrowserBudget({...p,setup:100,websocket:ws},90000,()=>0);
 x.takeConnection('client0');x.takeConnection('client0');assert.throws(()=>x.takeConnection('client0'),/WebSocket admission/);
 assert.equal(x.evidence().websocket.admitted.connections,2);
});
