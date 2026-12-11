import test from 'node:test';
import assert from 'node:assert/strict';
import {boundedPortNames,makeBoundedOperations,inspectOperationalPlan} from './bounded-operations.mjs';
import {composeStagingOperators} from './compose.mjs';
const lanes=['normal','recovery','collection','cleanup'];
const plan={recoveryReserveMs:1000,journalTimeoutMs:20,lanes:Object.fromEntries(lanes.map(k=>[k,20])),ports:Object.fromEntries(boundedPortNames.map(k=>[k,{maxCalls:4,timeoutMs:40}])),units:Object.fromEntries(['cloudflareApi','githubApi','driveApi','workerHttp','websocketConnections','websocketMessages','d1Operations','doOperations'].map(k=>[k,Object.fromEntries(lanes.map(p=>[p,10]))]))};
const browserBudget={aggregate:2800,setup:450,sustain:1000,verification:200,nonBrowser:700,reserve:450};
const tx={id:'SA-V2-LIVE-FIXTURE-ABC123',mode:'PROVIDER',phase:'AUTHORIZED',authorizedUntil:9000,cleanupDeadline:9000,quota:{collectionPlan:{runtimeDeadlineMs:6000,collectionDeadlineMs:7000,cleanupReserveMs:2000}},budget:{workerRequests:2800,browserBudget,operationalPlan:plan}};
function fixture({overrides={},verify,resolve,record=()=>{},clock=()=>1000}={}){
 const entries=new Map();const port=Object.fromEntries(boundedPortNames.map(k=>[k,async(t,...args)=>{record(k);args.at(-1).account('cloudflareApi');return {ok:true}}]));
 Object.assign(port,overrides);
 const journal={reserve:async e=>{if(entries.has(e.operationId))return {accepted:false};const r={...e,persisted:true,accepted:true};delete r.signal;entries.set(e.operationId,r);return r},finish:async e=>{const r={...e,persisted:true};delete r.signal;entries.set(e.operationId,r);return r},pending:async()=>[...entries.values()].filter(e=>e.state==='INTENT')};
 const proof=op=>({operationId:op.operationId,transaction:tx.id,independent:true,settled:true,outcome:'APPLIED'});
 const x=makeBoundedOperations({transaction:tx,plan,port,journal,verifyMutation:verify??(async op=>proof(op)),reconcilePending:resolve??(async op=>proof(op)),clock});
 return {...x,entries,journal,rawPort:port};
}
test('missing immutable plan, reserves or unit caps fail closed',()=>{
 assert.throws(()=>inspectOperationalPlan(tx,{...plan,lanes:{}},1000),/immutable/);
 assert.throws(()=>inspectOperationalPlan(tx,plan,5000),/reserved/);
 const p=structuredClone(plan);delete p.units.d1Operations;
 assert.throws(()=>inspectOperationalPlan({...tx,budget:{...tx.budget,operationalPlan:p}},p,1000),/incomplete/);
});
test('primary and independent recovery share the signed browser HTTP partition',()=>{
 const admitted=structuredClone(plan);
 Object.assign(admitted.units.workerHttp,{normal:700,recovery:100,collection:150,cleanup:200});
 const primary={...tx,budget:{...tx.budget,operationalPlan:admitted}};
 const recovery={...primary,phase:'CLEANUP_PENDING'},recoveryOptions={recoveryOnly:true};
 assert.equal(inspectOperationalPlan(primary,admitted,1000),true);
 assert.equal(inspectOperationalPlan(recovery,admitted,7500,recoveryOptions),true);
 admitted.units.workerHttp.normal++;
 assert.throws(()=>inspectOperationalPlan(primary,admitted,1000),/allowances overlap/);
 admitted.units.workerHttp.normal--;
 admitted.units.workerHttp.cleanup++;
 assert.throws(()=>inspectOperationalPlan(recovery,admitted,7500,recoveryOptions),/allowances overlap/);
});
test('controller counts operations and units; durable intent and independent receipt precede success',async()=>{
 const x=fixture();await x.port.observe(tx);await x.port.stageWorker(tx);
 assert.equal(x.evidence().calls.observe,1);assert.equal(x.evidence().units.cloudflareApi.normal,2);
 assert.equal([...x.entries.values()][0].state,'VERIFIED');
 await assert.rejects(x.port.stageWorker(tx),/duplicate/);
});
test('initial managed upload exposes only the independent observation after durable settlement',async()=>{
 const t={...tx,phase:'D1_BOUND'};
 const managedObservation={doId:'independent'};
 const uploadWorker=async()=>({versionId:'uploaded',managedObservation:{doId:'unverified'}});
 const verify=async op=>({operationId:op.operationId,transaction:t.id,independent:true,settled:true,outcome:'APPLIED',managedObservation});
 const x=fixture({overrides:{uploadWorker},verify});
 assert.deepEqual(await x.port.uploadWorker(t),{versionId:'uploaded',managedObservation});
 assert.equal([...x.entries.values()][0].state,'VERIFIED');
 const failed=fixture({overrides:{uploadWorker},verify});
 failed.journal.finish=async()=>{throw Error('journal timeout after upload');};
 await assert.rejects(failed.port.uploadWorker(t),/journal timeout after upload/);
 assert.equal([...failed.entries.values()][0].state,'INTENT');
});
test('read budget exhausted without another external call',async()=>{
 let n=0;const x=fixture({record:()=>n++});for(let i=0;i<4;i++)await x.port.observe(tx);
 await assert.rejects(x.port.observe(tx),/count exhausted/);assert.equal(n,4);
});
test('unit exhaustion denies an additional send before it occurs',async()=>{
 let n=0;const x=fixture({overrides:{observe:async(t,c)=>{for(let i=0;i<11;i++){c.account('websocketMessages');n++}}}});
 await assert.rejects(x.port.observe(tx),/unit budget exhausted/);assert.equal(n,10);
});
test('timeout preserves durable intent and prevents duplicate mutation and normal progression',async()=>{
 let n=0;const x=fixture({overrides:{stageWorker:async()=>{n++;return new Promise(()=>{})}}});
 await assert.rejects(x.port.stageWorker(tx),/timeout/);assert.equal(x.evidence().activeMutations,1);
 assert.equal([...x.entries.values()][0].state,'INTENT');await assert.rejects(x.port.stageWorker(tx),/uncertain/);
 await assert.rejects(x.port.stageDatabase(tx),/uncertain/);assert.equal(n,1);
});
test('failed independent verification preserves intent and blocks destructive cleanup until settled',async()=>{
 let n=0;const x=fixture({verify:async()=>({}),resolve:async()=>({}),overrides:{deleteExactWorker:async()=>{n++}}});
 await assert.rejects(x.port.stageWorker(tx),/independently unverified/);
 await assert.rejects(x.port.deleteExactWorker({...tx,phase:'CLEANUP_PENDING'}),/unresolved provider mutation/);
 assert.equal(n,0);assert.equal([...x.entries.values()][0].state,'INTENT');
});
test('independent settlement permits separate cleanup operation without retrying original mutation',async()=>{
 let first=true;const x=fixture({verify:async op=>first?(first=false,{}):({operationId:op.operationId,transaction:tx.id,independent:true,settled:true,outcome:'APPLIED'})});
 await assert.rejects(x.port.stageWorker(tx),/independently unverified/);
 await x.port.deleteExactWorker({...tx,phase:'CLEANUP_PENDING'});
 assert.deepEqual([...x.entries.values()].map(e=>e.state),['RECONCILED','VERIFIED']);assert.equal(x.evidence().calls.stageWorker,1);
});
test('normal reserve cannot be borrowed; recovery and cleanup have separate lanes',async()=>{
 let now=1000;const x=fixture({clock:()=>now});now=4950;
 await assert.rejects(x.port.stageWorker(tx),/protected reserve/);
 now=5500;await x.port.disableIngress({...tx,phase:'REGRESSIONS_VERIFIED'});
 now=7500;await x.port.deleteExactD1({...tx,phase:'CLEANUP_PENDING'});
 assert.equal(x.evidence().counts.normal,0);assert.equal(x.evidence().counts.recovery,1);assert.equal(x.evidence().counts.cleanup,1);
});
test('provider composition requires bound control before the provider preflight',async()=>{
 let touched=0,archiveReads=0;const raw=Object.fromEntries(boundedPortNames.map(k=>[k,async()=>{touched++}]));
 const pkg={read:async role=>(archiveReads++,{packageSha256:role==='managed'?'26d24161ec534895d8c8b3cbfb7c1788ed828eec2d8a03085f5dc53433f1ec21':'e31218d74040874c7a214d985bf745824180e49922ea84e5dde55abc2398ad9b'})};
 const ops=composeStagingOperators({port:raw,packages:pkg});
 await assert.rejects(ops.verifyPreflight(tx),/bounded provider operation control required/);assert.equal(touched,0);assert.equal(archiveReads,0);
});

test('different mutation identities cannot race while the first journal read awaits',async()=>{
 let releaseRead,first=true,touches=0;
 const x=fixture({record:()=>touches++});
 const pending=x.journal.pending;x.journal.pending=async (...args)=>{if(first){first=false;await new Promise(r=>{releaseRead=r})}return pending(...args)};
 const started=x.port.stageWorker(tx);
 await new Promise(r=>setImmediate(r));
 await assert.rejects(x.port.stageDatabase(tx),/concurrent mutation/);
 releaseRead();await started;assert.equal(touches,1);assert.equal(x.entries.size,1);
});
test('late unit accounting is denied after timeout or return',async()=>{
 let context;const x=fixture({overrides:{observe:async(t,c)=>{context=c;return {ok:true}}}});
 await x.port.observe(tx);assert.throws(()=>context.account('d1Operations'),/context closed/);
});
test('changed immutable resource scope or budget cannot reach an adapter',async()=>{
 let touches=0;const x=fixture({record:()=>touches++});
 await assert.rejects(x.port.observe({...tx,production:{workerId:'other'}}),/scope changed/);
 await assert.rejects(x.port.observe({...tx,budget:{...tx.budget,d1RowsRead:100}}),/scope changed/);
 assert.equal(touches,0);
});

test('actual bounded mutation path uses single atomic reservation before provider contact',async()=>{
 const entries=new Map();let sends=0,atomic=0;
 const journal={reserveCall:async()=>assert.fail('separate reservation'),reserve:async()=>assert.fail('separate intent'),pending:async()=>[],finish:async e=>({...e,persisted:true}),reserveMutation:async e=>{atomic++;entries.set(e.operationId,e);return {...e,persisted:true,accepted:true,unitCaps:Object.fromEntries(Object.keys(plan.units).map(k=>[k,1]))}}};
 const port=Object.fromEntries(boundedPortNames.map(k=>[k,async(t,...args)=>{assert.equal(entries.get(args.at(-1).operationId)?.state,'INTENT');args.at(-1).account('cloudflareApi');sends++;return {ok:true}}]));
 const x=makeBoundedOperations({transaction:tx,plan,port,journal,verifyMutation:async op=>({...op,independent:true,settled:true,outcome:'APPLIED'}),reconcilePending:assert.fail,clock:()=>1000});
 await x.port.stageWorker(tx);assert.equal(sends,1);assert.equal(atomic,1);
 await assert.rejects(x.port.stageWorker(tx),/duplicate/);assert.equal(sends,1);
});

test('independent mutation verification consumes the original reserved unit allowance',async()=>{
 let verification=0;const x=fixture({verify:async(op,r,c)=>{verification++;c.account('cloudflareApi');return {transaction:tx.id,operationId:op.operationId,independent:true,settled:true,outcome:'APPLIED'}}});
 await x.port.stageWorker(tx);assert.equal(verification,1);assert.equal(x.evidence().units.cloudflareApi.normal,2);
});

test('nested context carries the actual port timeout, not the longer lane deadline',async()=>{
 const x=fixture({overrides:{observe:async(t,c)=>{assert.equal(c.deadlineMs,1040);return {ok:true}}}});
 await x.port.observe(tx);
});

test('provider effect and independent settlement share one actual deadline and signal',async()=>{
 let ctx;const x=fixture({overrides:{stageWorker:async(t,c)=>{ctx=c;c.account('cloudflareApi');return {ok:true}}},verify:async(op,r,c)=>{
  assert.equal(c.signal,ctx.signal);assert.equal(c.deadlineMs,ctx.deadlineMs);c.account('cloudflareApi');
  return {transaction:tx.id,operationId:op.operationId,independent:true,settled:true,outcome:'APPLIED'};
 }});
 await x.port.stageWorker(tx);assert.equal(x.evidence().units.cloudflareApi.normal,2);assert.equal(ctx.signal.aborted,true);
});
