import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {cleanupExact} from './exact-cleanup.mjs';
const h=x=>x.repeat(32);
const u=x=>[8,4,4,4,12].map(n=>x.repeat(n)).join('-');
const transaction='SA-V2-LIVE-FIXTURE-ABCDEF',hostname='https://station-arena-isolated-123abc.kostasfoskolakis19.workers.dev';
const production={workerId:h('a'),d1Id:u('a'),doId:h('b'),versionId:u('b'),deploymentId:u('c'),trafficPct:100};
const worker={id:h('c'),name:'station-arena-isolated-123abc',tag:transaction.toLowerCase()};
const d1={id:u('d'),name:'station-arena-synthetic-123abc'};
const roomEvents={id:h('d'),workerId:worker.id,className:'StationArenaRoomEvents'};
function fixture(partial={}){
 const accountId=h('e'),staging={hostname,worker,d1,do:roomEvents,...partial};
 const context={transaction,accountId,cleanupDeadlineMs:1000,production,staging},ops=[];
 const state={complete:true,accountId,production:{...production},worker:staging.worker&&
  {...staging.worker,ingressEnabled:true,aliasesEnabled:true,routesCount:0},
  d1:staging.d1&&{...staging.d1},do:staging.do&&{...staging.do},foreignReferences:[],unboundResources:[]};
 const provider={
  async inspect(c){assert.strictEqual(c,context);return structuredClone(state);},
  async probeIngress(target){assert.equal(target,hostname);const disabled=!state.worker?.ingressEnabled&&!state.worker?.aliasesEnabled;return {hostname,status:disabled?404:200,providerDenial:disabled};},
  async disableIngress(t){assert.deepEqual(t,{accountId,...worker});ops.push('disable');Object.assign(state.worker,{ingressEnabled:false,aliasesEnabled:false});},
  async deleteWorker(t){assert.deepEqual(t,{accountId,...worker});ops.push('worker');state.worker=null;state.do=null;},
  async deleteD1(t){assert.deepEqual(t,{accountId,...d1});ops.push('d1');state.d1=null;}
 };
 return {context,state,ops,provider,run:(now=()=>1)=>cleanupExact({context,provider,now})};
}
test('exact owned cleanup is idempotent and keeps disjoint production unchanged',async()=>{
 const x=fixture();assert.equal((await x.run()).verifiedAt,1);await x.run();assert.deepEqual(x.ops,['disable','worker','d1']);
});
test('partial allocation, exact Worker and exact D1',async()=>{
 const w=fixture({d1:null,do:null});await w.run();assert.deepEqual(w.ops,['disable','worker']);
 const d=fixture({worker:null,do:null});await d.run();assert.deepEqual(d.ops,['d1']);
});
test('wrong ownership, namespace, account address or incomplete pagination refuses deletion',async()=>{
 for(const bad of [{accountId:h('f')},{worker:{...worker,tag:'other'}},{do:{...roomEvents,id:h('f')}},{complete:false}]){
  const x=fixture();Object.assign(x.state,bad);await assert.rejects(x.run());assert.deepEqual(x.ops,[]);
 }
});
test('external bindings, missing claimed identities and changed production refuse destructive calls',async()=>{
 for(const bad of [{foreignReferences:[{target:worker.id}]},{unboundResources:[{kind:'d1'}]},{production:{...production,deploymentId:u('8')}}]){
  const x=fixture();Object.assign(x.state,bad);await assert.rejects(x.run());assert.deepEqual(x.ops,['disable']);
 }
});
test('HTTP denial must be provider-backed and readbacks must be within cleanup window',async()=>{
 const x=fixture();x.provider.probeIngress=async()=>({hostname,status:404,providerDenial:false});
 await assert.rejects(x.run());assert.deepEqual(x.ops,['disable']);
 const stale=fixture();await assert.rejects(stale.run(()=>1000));assert.deepEqual(stale.ops,[]);
});
test('transport loss is not blindly retried, but verified deletion still advances',async()=>{
 const x=fixture();x.provider.deleteWorker=async()=>{x.ops.push('worker');throw Error('timeout');};
 await assert.rejects(x.run(),/mutation outcome uncertain/);assert.deepEqual(x.ops,['disable','worker']);
 const y=fixture(),del=y.provider.deleteWorker;y.provider.deleteWorker=async t=>{await del(t);throw Error('response lost');};
 await y.run();assert.deepEqual(y.ops,['disable','worker','d1']);
});
test('new references after Worker retirement prevent D1 deletion',async()=>{
 const x=fixture(),del=x.provider.deleteWorker;x.provider.deleteWorker=async t=>{await del(t);x.state.foreignReferences=[{target:d1.id}];};
 await assert.rejects(x.run(),/D1 deletion preconditions/);assert.deepEqual(x.ops,['disable','worker']);
});
