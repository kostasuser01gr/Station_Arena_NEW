import test from 'node:test';
import assert from 'node:assert/strict';
import {optionalRefreshGovernor,optionalRefreshMode,deviceRequestsDataSaving,roomFallbackGovernor} from '../src/services/optional-refresh.ts';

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

test('legacy fallback is continuous in foreground, never polls offline or hidden, and has no 15-minute cutoff',()=>{
 let time=0;
 const g=roomFallbackGovernor(()=>time);
 assert.equal(g.delay(),5000);
 time=5000;assert.equal(g.tryStart(true,true),true);
 assert.equal(g.tryStart(true,true),false);g.finish(true);
 time=1800000;
 assert.equal(g.tryStart(false,true),false);assert.equal(g.tryStart(true,false),false);
 assert.equal(g.tryStart(true,true),true);g.finish(false);
 assert.equal(g.delay(),10000);
});
test('fallback honors pressure hints across visibility events and restores normal cadence after success',()=>{
 let time=0;
 const g=roomFallbackGovernor(()=>time);
 time=5000;assert.equal(g.tryStart(true,true),true);
 g.finish(false,{retryAfterMs:180000});
 time=184999;assert.equal(g.tryStart(true,true),false);
 time=185000;assert.equal(g.tryStart(true,true),true);g.finish(false,{});
 assert.equal(g.delay(),20000);
 time=205000;assert.equal(g.tryStart(true,true),true);g.finish(true);
 assert.equal(g.delay(),5000);
 for(let i=0;i<10;i++){time+=g.delay();assert.equal(g.tryStart(true,true),true);g.finish(false,{})}
 assert.equal(g.delay(),120000);
});
test('25 idle foreground fallback tabs over 60s use 150 reads instead of 300 five-second polls',()=>{
 let time=0,calls=0;
 const tabs=Array.from({length:25},()=>roomFallbackGovernor(()=>time));
 for(time=1000;time<=60000;time+=1000)for(const g of tabs)if(g.tryStart(true,true)){calls++;g.finish(false)}
 assert.equal(calls,150);
});

test('new idle lobby refreshes within five seconds, and successive idle reads stay below the browser convergence threshold',()=>{
 let time=0;
 const g=roomFallbackGovernor(()=>time);
 assert.equal(g.delay(),5000);
 time=4999;assert.equal(g.tryStart(true,true),false);
 time=5000;assert.equal(g.tryStart(true,true),true);g.finish(false);
 assert.equal(g.delay(),10000);
 time=14999;assert.equal(g.tryStart(true,true),false);
 time=15000;assert.equal(g.tryStart(true,true),true);g.finish(true);
 assert.equal(g.delay(),5000);
});
