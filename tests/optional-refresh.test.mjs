import test from 'node:test';
import assert from 'node:assert/strict';
import {optionalRefreshGovernor,optionalRefreshMode,deviceRequestsDataSaving} from '../src/services/optional-refresh.ts';

test('normal keeps the original 30s floor and suppresses focus storms and concurrent reads',()=>{
 let time=0;
 const g=optionalRefreshGovernor(()=>time);
 assert.equal(g.tryStart(true,true,false),true);
 time=31_000;
 assert.equal(g.tryStart(true,true,false),false,'slow request still in flight');
 g.finish(200);
 assert.equal(g.tryStart(true,true,false),true);
 g.finish(200);
 assert.equal(g.tryStart(true,true,false),false);
});
test('offline and hidden suppress optional traffic, then recover without a timer',()=>{
 let time=0;
 const g=optionalRefreshGovernor(()=>time);
 assert.equal(g.tryStart(false,true,false),false);
 assert.equal(g.tryStart(true,false,false),false);
 assert.equal(g.tryStart(true,true,false),true);
 g.finish(200);
 time=30_000;
 assert.equal(g.tryStart(true,true,false),true);
 assert.equal(optionalRefreshMode(false,true,true),'OFFLINE');
 assert.equal(optionalRefreshMode(true,false,true),'ECONOMY');
 assert.equal(optionalRefreshMode(true,false,false),'NORMAL');
 assert.equal(deviceRequestsDataSaving({}),false);
 assert.equal(deviceRequestsDataSaving({connection:{saveData:true}}),true);
});
test('provider pressure drives bounded cooldown for this optional read only',()=>{
 let time=0;
 const g=optionalRefreshGovernor(()=>time), start=()=>g.tryStart(true,true,false);
 assert.equal(start(),true);g.finish(429);
 time=119_999;assert.equal(start(),false);
 time=120_000;assert.equal(start(),true);g.finish(503);
 time=359_999;assert.equal(start(),false);
 time=360_000;assert.equal(start(),true);g.finish(200);
 time=390_000;assert.equal(start(),true);
});
test('25 simulated tabs over the same nine foreground events: normal 225, Save-Data 75',()=>{
 function calls(saveData){
  let time=0,count=0;
  const tabs=Array.from({length:25},()=>optionalRefreshGovernor(()=>time));
  for(time=0;time<=240_000;time+=30_000)for(const g of tabs){
   if(g.tryStart(true,true,saveData)){count++;g.finish(200)}
  }
  return count;
 }
 assert.equal(calls(false),225);
 assert.equal(calls(true),75);
});
