// Enrollment contract validation ONLY. Isolated ephemeral synthetic D1/Workerd.
// No production binding, provider API, private roster input, transport or enrollment CLI.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {migrationStatements} from './v7-migrations.mjs';
import {normalizeRoster,validateApprovedCoreRoster,provisionSelfDeclaredRegistry,provisionSyntheticSelfDeclaredRegistry} from '../worker/v8-registry.mjs';
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const files=['integration/v8-runtime-fixture.mjs','worker/v8-realtime.mjs','worker/realtime.mjs','worker/index.mjs','worker/room-lifecycle.mjs','worker/lifetime-totals.mjs','worker/v8-api.mjs','worker/v8-registry.mjs','worker/v8-personal.mjs','worker/v8-team.mjs','worker/v8-legacy.mjs','worker/v8-activity.mjs'];
const mf=new Miniflare(convertV4MiniflareOptions({modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',d1Databases:Object.fromEntries(['DB','SAME','DIFFERENT','UNKNOWN','FAILURE'].map(k=>[k,randomUUID()])),d1Persist:false,durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false}));
let db;
const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
const all=async(sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const scalar=async(sql,...args)=>(await db.prepare(sql).bind(...args).first()).n;
const historical=['attempts','daily_budget','exam_answers','exam_items','exams','members','participant_provenance','player_lifetime_totals','players','practice','questions','recovery_budget','recovery_credentials','room_events','room_rounds','rooms','sa_new_identity','sessions'];
const registry=['v8_participant_registry','v8_participant_aliases','v8_activation_invitations','v8_activation_budget','v8_legacy_links'];
const canonical=rows=>rows.map(x=>JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))))).sort();
const digest=rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
async function snapshot(tables){return Object.fromEntries(await Promise.all(tables.map(async t=>[t,canonical(await all('SELECT * FROM '+t))])))}
function preserve(before,after,added={}){
 for(const [table,rows] of Object.entries(before)){
  assert.equal(after[table].length,rows.length+(added[table]??0),table+' unexpected cardinality');
  const remaining=new Map();for(const row of after[table])remaining.set(row,(remaining.get(row)??0)+1);
  for(const row of rows){const n=remaining.get(row)??0;assert.ok(n>0,table+' historical row missing or changed');remaining.set(row,n-1)}
  if(!added[table])assert.equal(digest(after[table]),digest(rows),table+' historical digest mismatch');
 }
}
function roster(){return [...Array.from('ΑΒΓΔΕΖΘΙΚΛΜΝΞΟΠΡΣΤ',x=>'Δοκιμή '+x),'Synthetic Nineteen'].map(displayName=>({registryId:randomUUID(),displayName,aliases:[],role:'member',classification:'real',evidenceRef:'invented-strict-contract-fixture'}))}
 // Test assertion of the strict release contract, not a production authorization adapter.
function exact(r){const n=normalizeRoster(r);assert.equal(n.entries.length,19,'exact profile count');assert.equal(n.collisionCount,0,'zero collision keys');const keys=n.entries.flatMap(x=>x.keys);assert.equal(keys.length,37,'exact recognition key count');assert.equal(new Set(keys).size,37);assert.ok(n.entries.every(x=>x.classification==='real'&&x.role==='member'));return n}

async function setup(name){
 db=await mf.getD1Database(name);
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())await db.batch(migrationStatements(readFileSync('migrations/'+name,'utf8')).map(x=>db.prepare(x)));
 const old=randomUUID(),unknown=randomUUID(),t=Date.now();
 await run('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)',old,'Synthetic historical','legacy-token');
 await run('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)',unknown,'Synthetic unknown','unknown-token');
 await run('INSERT INTO participant_provenance VALUES(?,?,?,?)',old,'test','synthetic-history',t);
 await run('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)','historical-q','synthetic',1,JSON.stringify({el:'Synthetic',en:'Synthetic'}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}}]),'a',JSON.stringify({el:'Synthetic',en:'Synthetic'}),'SYNTHETIC',1);
 await run('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)','historical-attempt',old,'historical-q','a',1,120,t);
 await run('INSERT INTO daily_budget VALUES(?,?,?)',old,'2026-12-01',7);
 await run('INSERT INTO sessions VALUES(?,?,?)','synthetic-existing-session',old,t+60000);
 await run('INSERT INTO rooms(id,host,status,round,created) VALUES(?,?,?,?,?)','synthetic-room',old,'finished',1,t);
 await run('INSERT INTO members VALUES(?,?)','synthetic-room',old);
 await run('INSERT INTO room_rounds VALUES(?,?,?)','synthetic-room',1,'historical-q');
 await run('INSERT INTO room_events VALUES(?,?,?,?,?,?,?)','synthetic-room',1,'synthetic-operation','round',null,1,'finished');
 await run('INSERT INTO practice VALUES(?,?,?,?,?)','synthetic-practice',old,'historical-q',t,t+60000);
 await run('INSERT INTO exams VALUES(?,?,?,?,?)','synthetic-exam',old,t,t+60000,'finished');
 await run('INSERT INTO exam_items VALUES(?,?,?)','synthetic-exam',1,'historical-q');
 await run('INSERT INTO exam_answers VALUES(?,?,?,?,?,?)','synthetic-exam',1,'a',1,120,t);
 await run('INSERT INTO recovery_credentials VALUES(?,?,?)',old,'a'.repeat(64),t);
 await run('INSERT INTO recovery_budget VALUES(?,?,?,?,?)',1,1,1,1,1);
 const tables=[...historical,...registry],before=await snapshot(tables);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_participant_registry'),0);
 assert.equal((await all('PRAGMA foreign_key_check')).length,0);

 return {old,t,tables,before};
}
function pairBarrier(db){
 let arrived=0,release;const gate=new Promise(r=>release=r);
 const adapter={prepare:sql=>db.prepare(sql),batch:async xs=>{arrived++;if(arrived===2)release();await gate;return db.batch(xs)}};
 return {adapter,arrived:()=>arrived};
}
async function checkCommitted(context,expected){
 const {tables,before}=context;
 const n=validateApprovedCoreRoster(expected),actual=await all("SELECT player_id FROM v8_participant_registry ORDER BY player_id");
 assert.deepEqual(actual.map(x=>x.player_id),n.entries.map(x=>x.id).sort());
 for(const e of n.entries){
  const rows=await all('SELECT alias_key FROM v8_participant_aliases WHERE player_id=? ORDER BY alias_key',e.id);assert.deepEqual(rows.map(x=>x.alias_key),[...e.keys].sort());
  assert.equal(await scalar("SELECT COUNT(*) n FROM v8_participant_registry r JOIN participant_provenance v ON v.player_id=r.player_id JOIN players p ON p.id=r.player_id JOIN player_lifetime_totals t ON t.player_id=r.player_id WHERE r.player_id=? AND r.role='member' AND r.state='active' AND v.classification='real' AND p.active=1 AND t.attempts=0 AND t.correct=0 AND t.xp=0",e.id),1);
 }
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_participant_registry'),19);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_participant_aliases'),37);
 assert.equal(await scalar('SELECT COUNT(DISTINCT alias_key) n FROM v8_participant_aliases'),37);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_activation_invitations'),0);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_legacy_links'),0);
 assert.equal((await all('PRAGMA foreign_key_check')).length,0);
 const after=await snapshot(tables);preserve(before,after,{players:19,participant_provenance:19,player_lifetime_totals:19,v8_participant_registry:19,v8_participant_aliases:37});return after;
}
try{
 let context=await setup('DB');const approved=roster();
 assert.equal(validateApprovedCoreRoster(approved).entries.length,19);
 const shared=structuredClone(approved);shared[1].displayName=shared[0].displayName;shared[1].aliases=['Synthetic Other'];shared[0].aliases=['Synthetic Unique'];
 const more=structuredClone(approved);more[18].aliases=['Synthetic Extra'];
 const duplicate=structuredClone(approved);duplicate[18].registryId=duplicate[0].registryId;
 const operator=structuredClone(approved);operator[0].role='operator';
 const nonreal=structuredClone(approved);nonreal[0].classification='test';
 const fixture=structuredClone(approved);fixture[0].evidenceRef='synthetic-fixture-only';
 let batchCalls=0;const strictDb={prepare:sql=>db.prepare(sql),batch:async xs=>{batchCalls++;return db.batch(xs)}};
 for(const [input,pattern] of [[approved.slice(0,18),/exactly 19/],[shared,/zero shared/],[more,/exactly 37/],[duplicate,/Invalid approved roster/],[operator,/real member/],[nonreal,/real member/],[fixture,/real member/]])await assert.rejects(provisionSelfDeclaredRegistry(strictDb,input),pattern);
 await assert.rejects(provisionSyntheticSelfDeclaredRegistry(strictDb,approved),/Explicit synthetic/);
 assert.equal(batchCalls,0);preserve(context.before,await snapshot(context.tables));
 console.log(JSON.stringify({scenario:'strict-production-invariants',result:'PASS',synthetic:true,production:false,rejectedCases:8,batchCalls:0,profiles:19,keys:37}));
 // Both requests must reach the batch after their own empty-registry read.
 // Force the stale-check window; actual D1 decides the winner.
 for(const [name,same] of [['SAME',true],['DIFFERENT',false]]){
  context=await setup(name);
  const a=roster(),b=same?structuredClone(a):roster(),barrier=pairBarrier(db);
  const outcomes=await Promise.allSettled([provisionSelfDeclaredRegistry(barrier.adapter,a),provisionSelfDeclaredRegistry(barrier.adapter,b)]);
  assert.equal(barrier.arrived(),2);assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);assert.equal(outcomes.filter(x=>x.status==='rejected').length,1);
  const winner=outcomes[0].status==='fulfilled'?a:b;
  const after=await checkCommitted(context,winner);
  await assert.rejects(provisionSelfDeclaredRegistry(db,winner),/Initial roster must be empty/);
  preserve(after,await snapshot(context.tables));
  console.log(JSON.stringify({scenario:same?'identical-competing-rosters':'different-competing-rosters',result:'PASS',synthetic:true,production:false,competingBatches:2,successfulBatches:1,rejectedBatches:1,profiles:19,keys:37,loserPartialRecords:0,historicalTables:18,foreignKeyViolations:0,sequentialReplayRejected:true}));
 }
 context=await setup('FAILURE');const valid=roster(),late=structuredClone(valid);late[18].registryId=context.old;
 const barrier=pairBarrier(db);
 const outcomes=await Promise.allSettled([provisionSelfDeclaredRegistry(barrier.adapter,late),provisionSelfDeclaredRegistry(barrier.adapter,valid)]);
 assert.equal(outcomes[0].status,'rejected');assert.equal(outcomes[1].status,'fulfilled');assert.equal(barrier.arrived(),2);await checkCommitted(context,valid);
 console.log(JSON.stringify({scenario:'late-failure-competing-valid-batch',result:'PASS',synthetic:true,production:false,validWinner:true,failedBatchPartialRows:0,historicalTables:18}));
 context=await setup('UNKNOWN');const pending=roster();
 // Unknown outcome before submission: no mutation; after commit: readback,
 // never automatic re-execution. Transport error deliberately injected.
 let beforeSubmitCalls=0;
 await assert.rejects(provisionSelfDeclaredRegistry({prepare:sql=>db.prepare(sql),batch:async()=>{beforeSubmitCalls++;throw Error('Synthetic transport outcome unknown before submission')}},pending),/outcome unknown/);
 preserve(context.before,await snapshot(context.tables));assert.equal(beforeSubmitCalls,1);
 let committedCalls=0;
 await assert.rejects(provisionSelfDeclaredRegistry({prepare:sql=>db.prepare(sql),batch:async xs=>{committedCalls++;await db.batch(xs);throw Error('Synthetic transport outcome unknown after commit')}},pending),/outcome unknown/);
 assert.equal(committedCalls,1);const after=await checkCommitted(context,pending);
 await assert.rejects(provisionSelfDeclaredRegistry(db,pending),/Initial roster must be empty/);
 preserve(after,await snapshot(context.tables));
 console.log(JSON.stringify({scenario:'unknown-outcome-reconciliation',result:'PASS',synthetic:true,production:false,beforeSubmissionUnchanged:true,committedReadbackExact:true,automaticRetries:0,sequentialReplayRejected:true}));
}finally{await mf.dispose()}
