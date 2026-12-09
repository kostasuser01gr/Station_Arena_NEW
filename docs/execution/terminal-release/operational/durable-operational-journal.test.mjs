import test from 'node:test';
import assert from 'node:assert/strict';
import {boundedPortNames} from './bounded-operations.mjs';
import {makeInitialOperationalRecord,makeDurableOperationalJournal,makePrivateOperationalStore} from './durable-operational-journal.mjs';
const lanes=['normal','recovery','collection','cleanup'];
const resources=['cloudflareApi','githubApi','driveApi','workerHttp','websocketConnections','websocketMessages','d1Operations','doOperations'];
const plan={ports:Object.fromEntries(boundedPortNames.map(p=>[p,{maxCalls:2,unitCaps:Object.fromEntries(resources.map(k=>[k,1]))}])),lanes:Object.fromEntries(lanes.map(k=>[k,4])),units:Object.fromEntries(resources.map(k=>[k,Object.fromEntries(lanes.map(l=>[l,4]))]))};
const tx={id:'SA-V2-LIVE-FIXTURE-ABC123',owner:'CHATGPT',mode:'PROVIDER',plannedWorkflow:{reviewedHead:'a'.repeat(40)},budget:{operationalPlan:plan}};
const op=(port='stageWorker',n='b')=>({transaction:tx.id,operationId:n.repeat(64),port,phase:'CLAIMED',lane:'normal'});
function harness(){
 let record=makeInitialOperationalRecord({transaction:tx,plan}),rev=0;
 const store={read:async()=>({revision:String(rev),record:structuredClone(record)}),compareAndSet:async(id,r,next)=>{if(id!==tx.id||r!==String(rev))return false;record=structuredClone(next);rev++;return true}};
 const create=(id='a')=>makeDurableOperationalJournal({store,transaction:tx,plan,executorId:id.repeat(64)});
 return {store,create};
}
test('persistent reservation and settlement survive release and new executor',async()=>{
 const x=harness(),a=x.create();await a.claimExecutor();await a.reserveCall(op());await a.reserve({...op(),state:'INTENT'});await a.finish({...op(),state:'VERIFIED',outcome:'APPLIED'});await a.releaseExecutor();
 const b=x.create('c');await b.claimExecutor();assert.equal((await b.evidence()).calls.stageWorker,1);await assert.rejects(b.reserveCall(op()),/duplicate/);assert.equal((await b.evidence()).units.cloudflareApi.normal,1);
 await b.reserveCall(op('stageWorker','d'));await assert.rejects(b.reserveCall(op('stageWorker','e')),/durable operation budget/);assert.equal((await b.evidence()).units.cloudflareApi.normal,2);
});
test('CAS prevents concurrent executor claim and budget reset',async()=>{
 const x=harness(),a=x.create(),b=x.create('c');const r=await Promise.allSettled([a.claimExecutor(),b.claimExecutor()]);
 assert.equal(r.filter(v=>v.status==='fulfilled').length,1);assert.equal(r.filter(v=>v.status==='rejected').length,1);
});
test('cancelled reservation cannot proceed to a late journal CAS',async()=>{
 const x=harness(),journal=x.create(),controller=new AbortController();
 await journal.claimExecutor();
 const originalRead=x.store.read,originalCas=x.store.compareAndSet;
 let writes=0;
 x.store.read=async(id,signal)=>{assert.equal(signal,controller.signal);controller.abort();return originalRead(id)};
 x.store.compareAndSet=async(...args)=>{writes++;return originalCas(...args)};
 await assert.rejects(journal.reserveMutation({...op(),state:'INTENT',signal:controller.signal}),{name:'AbortError'});
 assert.equal(writes,0);
 x.store.read=originalRead;
 assert.deepEqual(await journal.pending({transaction:tx.id}),[]);
});
test('unknown outcome survives restart and blocks release, new mutation and new executor',async()=>{
 const x=harness(),a=x.create();await a.claimExecutor();await a.reserveCall(op());await a.reserve({...op(),state:'INTENT'});
 const restarted=x.create();assert.equal((await restarted.pending({transaction:tx.id})).length,1);
 await assert.rejects(restarted.releaseExecutor(),/unresolved/);await assert.rejects(x.create('c').claimExecutor(),/already held/);
 await assert.rejects(restarted.reserveMutation({...op('stageDatabase','d'),state:'INTENT'}),/unresolved/);
 assert.equal((await restarted.evidence()).calls.stageDatabase,0);
 await restarted.finish({...op(),state:'RECONCILED',outcome:'NOT_APPLIED'});await restarted.releaseExecutor();
});
test('read-only reservations cannot be replenished by a restart',async()=>{
 const x=harness(),a=x.create();await a.claimExecutor();await a.reserveCall(op('observe'));await a.releaseExecutor();
 const b=x.create('c');await b.claimExecutor();await b.reserveCall(op('observe'));await assert.rejects(b.reserveCall(op('observe')),/durable operation budget/);
});
test('private native journal store verifies ownership, exact lifecycle and CAS readback',async()=>{
 const rec=makeInitialOperationalRecord({transaction:tx,plan});let line='SA-V2-OPERATION-JOURNAL '+tx.id+' '+JSON.stringify(rec),revision='1',ownerOnly=true;
 const life='SA-V2-LIFECYCLE '+tx.id+' '+JSON.stringify(tx);
 const store=makePrivateOperationalStore({documentId:'fixture-doc',tabId:'fixture-tab',readDocument:async()=>({documentId:'fixture-doc',tabId:'fixture-tab',revisionId:revision,ownerOnly,paragraphs:[life,line]}),conditionalReplace:async q=>{if(q.requiredRevisionId!==revision||q.oldLine!==line)return {conflict:true};line=q.newLine;revision=String(+revision+1);return {replacements:1}}});
 const a=makeDurableOperationalJournal({store,transaction:tx,plan,executorId:'e'.repeat(64)});await a.claimExecutor();await a.reserveCall(op());await a.reserve({...op(),state:'INTENT'});assert.equal((await a.pending({transaction:tx.id})).length,1);ownerOnly=false;await assert.rejects(a.evidence(),/visibility/);
});
test('immutable plan drift or missing unit ceiling rejects before a reservation',()=>{
 const p=structuredClone(plan);delete p.ports.stageWorker.unitCaps.doOperations;
 assert.throws(()=>makeInitialOperationalRecord({transaction:{...tx,budget:{operationalPlan:p}},plan:p}),/unit ceiling/);
 assert.throws(()=>makeInitialOperationalRecord({transaction:tx,plan:p}),/immutable/);
});

test('unsettled reservation survives restart without another charge; intervening reads do not erase it',async()=>{
 const x=harness(),a=x.create();await a.claimExecutor();await a.reserveCall(op());await a.reserveCall(op('observe','c'));
 const b=x.create();await assert.rejects(b.reserveCall(op()),/duplicate/);
 await b.reserve({...op(),state:'INTENT'});assert.equal((await b.evidence()).calls.stageWorker,1);
});
test('post-construction mutation of the caller plan cannot increase durable limits',async()=>{
 const original=structuredClone(plan),t={...tx,budget:{operationalPlan:original}},record=makeInitialOperationalRecord({transaction:t,plan:original});
 let state=record,rev=0;const store={read:async()=>({revision:String(rev),record:structuredClone(state)}),compareAndSet:async(id,r,n)=>{if(r!==String(rev))return false;state=structuredClone(n);rev++;return true}};
 const a=makeDurableOperationalJournal({store,transaction:t,plan:original,executorId:'e'.repeat(64)});original.ports.observe.maxCalls=99;
 await a.claimExecutor();await a.reserveCall(op('observe'));await a.reserveCall(op('observe'));await assert.rejects(a.reserveCall(op('observe')),/durable operation budget/);
});

test('atomic reserveMutation persists budget and INTENT in one CAS, legacy reservation resumes without another charge',async()=>{
 const x=harness(),a=x.create();await a.claimExecutor();
 await a.reserveCall(op());await assert.rejects(a.releaseExecutor(),/orphan reservation/);
 const first=await x.create().reserveMutation({...op(),state:'INTENT'});
 assert.equal(first.accepted,true);assert.equal(first.unitCaps.cloudflareApi,1);
 assert.equal((await a.evidence()).calls.stageWorker,1);assert.equal((await a.pending({transaction:tx.id})).length,1);
 await assert.rejects(a.reserveMutation({...op(),state:'INTENT'}),/duplicate/);
 await a.finish({...op(),state:'RECONCILED',outcome:'NOT_APPLIED'});
 const second=await a.reserveMutation({...op('stageDatabase','d'),state:'INTENT'});
 assert.equal(second.state,'INTENT');assert.equal((await a.evidence()).calls.stageDatabase,1);
});
test('lost atomic CAS acknowledgement never allows a duplicate or another mutation',async()=>{
 const x=harness(),a=x.create();await a.claimExecutor();const orig=x.store.compareAndSet;
 x.store.compareAndSet=async(...args)=>{await orig(...args);throw Error('lost acknowledgement')};
 await assert.rejects(a.reserveMutation({...op(),state:'INTENT'}),/lost acknowledgement/);
 x.store.compareAndSet=orig;const b=x.create();assert.equal((await b.pending({transaction:tx.id})).length,1);
 await assert.rejects(b.reserveMutation({...op(),state:'INTENT'}),/duplicate/);
 await assert.rejects(b.reserveMutation({...op('stageDatabase','d'),state:'INTENT'}),/unresolved/);
 assert.equal((await b.evidence()).calls.stageWorker,1);assert.equal((await b.evidence()).calls.stageDatabase,0);
});

test('exact independently settled allocation ID survives a controller restart; forged or missing IDs are rejected',async()=>{
 const p={workerId:'1'.repeat(32),d1Id:'11111111-1111-1111-1111-111111111111'},t={...tx,production:p};
 let record=makeInitialOperationalRecord({transaction:t,plan}),rev=0;
 const store={read:async()=>({revision:String(rev),record:structuredClone(record)}),compareAndSet:async(id,r,n)=>{if(r!==String(rev))return false;record=structuredClone(n);rev++;return true}};
 const create=()=>makeDurableOperationalJournal({store,transaction:t,plan,executorId:'e'.repeat(64)});
 const a=create();await a.claimExecutor();await a.reserveMutation({...op(),state:'INTENT'});
 await assert.rejects(a.finish({...op(),state:'VERIFIED',outcome:'APPLIED'}),/allocation receipt/);
 await assert.rejects(a.finish({...op(),state:'VERIFIED',outcome:'APPLIED',allocationReceipt:{workerId:p.workerId}}),/allocation receipt/);
 const workerId='2'.repeat(32);
 await a.finish({...op(),state:'VERIFIED',outcome:'APPLIED',allocationReceipt:{workerId}});
 assert.deepEqual((await create().evidence()).mutations[op().operationId].allocationReceipt,{workerId});
});
