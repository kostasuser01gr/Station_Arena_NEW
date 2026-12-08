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
