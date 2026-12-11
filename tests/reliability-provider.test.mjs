import test from 'node:test';
import assert from 'node:assert/strict';
import {collectArenaUsage,QUERY,ARENA_WORKER,ARENA_DB} from '../scripts/reliability-provider.mjs';
const at='2026-12-11T12:00:00.000Z',account='a'.repeat(32);
const payload={data:{viewer:{accounts:[{arena:[{sum:{requests:99,errors:1}}],accountWorkers:[{sum:{requests:80000,errors:5}}],arenaD1:[{sum:{rowsRead:100,rowsWritten:5}}],accountD1:[{sum:{rowsRead:3000000,rowsWritten:95000}}]}]}},errors:null};
test('provider collector pins project IDs, reports only aggregates, and distinguishes account quota',async()=>{
 const opts={accountId:account,observedAt:at,request:async r=>{assert.equal(r.method,'POST');assert.equal(r.path,'/graphql');assert.ok(QUERY.includes(ARENA_WORKER));assert.ok(QUERY.includes(ARENA_DB));assert.equal(r.body.variables.start,'2026-12-11T00:00:00Z');return payload}};
 const unverified=await collectArenaUsage(opts);assert.equal(unverified.account.planVerified,false);
 const v=await collectArenaUsage({...opts,plan:{kind:'free',verified:true,observedAt:at}});
 const row=(x,k)=>x.rows.find(r=>r.metric===k);
 assert.equal(row(v.project,'workersRequests').percentage,null);
 assert.equal(row(v.account,'workersRequests').percentage,80);
 assert.equal(row(v.account,'workersRequests').advisory,'HIGH');
 assert.equal(row(v.account,'d1RowsWritten').advisory,'CRITICAL');
 assert.equal(row(v.account,'doRequests').status,'UNAVAILABLE');
 assert.ok(!JSON.stringify(v).includes(account));
 await assert.rejects(collectArenaUsage({...opts,request:async()=>({errors:[{message:'denied'}]})}),/unavailable/);
});
