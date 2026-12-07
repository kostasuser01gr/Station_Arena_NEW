// Enrollment contract validation ONLY. Isolated ephemeral synthetic D1/Workerd.
// No production binding, provider API, private roster input, transport or enrollment CLI.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {migrationStatements} from './v7-migrations.mjs';
import {normalizeRoster,provisionSyntheticSelfDeclaredRegistry as provisionSelfDeclaredRegistry} from '../worker/v8-registry.mjs';
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const files=['integration/v8-runtime-fixture.mjs','worker/v8-realtime.mjs','worker/realtime.mjs','worker/index.mjs','worker/room-lifecycle.mjs','worker/lifetime-totals.mjs','worker/v8-api.mjs','worker/v8-registry.mjs','worker/v8-personal.mjs','worker/v8-team.mjs','worker/v8-legacy.mjs','worker/v8-activity.mjs'];
const mf=new Miniflare(convertV4MiniflareOptions({modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',d1Databases:{DB:randomUUID()},d1Persist:false,durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false}));
const db=await mf.getD1Database('DB');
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
function roster(){return [...Array.from('ΑΒΓΔΕΖΘΙΚΛΜΝΞΟΠΡΣΤ',x=>'Δοκιμή '+x),'Synthetic Nineteen'].map(displayName=>({registryId:randomUUID(),displayName,aliases:[],role:'member',classification:'test',evidenceRef:'synthetic-fixture-only'}))}
 // Test assertion of the strict release contract, not a production authorization adapter.
function exact(r){const n=normalizeRoster(r);assert.equal(n.entries.length,19,'exact profile count');assert.equal(n.collisionCount,0,'zero collision keys');const keys=n.entries.flatMap(x=>x.keys);assert.equal(keys.length,37,'exact recognition key count');assert.equal(new Set(keys).size,37);assert.ok(n.entries.every(x=>x.classification==='test'&&x.role==='member'));return n}
try{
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
 const approved=roster(),normalized=exact(approved);
 // Strict release admission differs from the generic helper: reject both fully
 // ambiguous and partly ambiguous name sets even when unique alternatives exist.
 const bad=structuredClone(approved);bad[1].displayName=bad[0].displayName;bad[1].aliases=['Synthetic Other'];bad[0].aliases=['Synthetic Unique'];
 assert.ok(normalizeRoster(bad).collisionCount>0);assert.throws(()=>exact(bad),/zero collision keys/);
 assert.throws(()=>exact(approved.slice(0,18)),/exact profile count/);
 const tooManyKeys=structuredClone(approved);tooManyKeys[18].aliases=['Synthetic Extra'];assert.throws(()=>exact(tooManyKeys),/exact recognition key count/);
 const duplicate=structuredClone(approved);duplicate[18].registryId=duplicate[0].registryId;assert.throws(()=>exact(duplicate),/Invalid approved roster entry/);
 const ambiguous=structuredClone(approved);ambiguous[1].displayName=ambiguous[0].displayName;
 await assert.rejects(provisionSelfDeclaredRegistry(db,ambiguous),/Approved unique name variation required/);
 preserve(before,await snapshot(tables));
 // Real constraint failure near the end of the actual D1 batch, after 18
 // participants would have been inserted. Triggers must also roll back.
 const late=structuredClone(approved);late[18].registryId=old;exact(late);
 await assert.rejects(provisionSelfDeclaredRegistry(db,late));
 preserve(before,await snapshot(tables));
 assert.equal((await all('PRAGMA foreign_key_check')).length,0);
 console.log(JSON.stringify({scenario:'enrollment-late-constraint-rollback',result:'PASS',synthetic:true,production:false,preexistingTables:historical.length,registryRows:0,aliasRows:0,historicalRowsUnchanged:true,triggerEffectsRolledBack:true,foreignKeyViolations:0}));
 // Count the batch actually executed, not a simulated SQLite transaction.
 let batchCalls=0,statements=0;
 const tracked={prepare:sql=>db.prepare(sql),batch:async xs=>{batchCalls++;statements+=xs.length;return db.batch(xs)}};
 const result=await provisionSelfDeclaredRegistry(tracked,approved,{now:t});
 assert.deepEqual(result,{count:19,collisionCount:0,invitationCount:0});assert.equal(batchCalls,1);assert.equal(statements,94);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_participant_registry'),19);
 assert.equal(await scalar("SELECT COUNT(*) n FROM v8_participant_registry WHERE role='member' AND state='active'"),19);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_participant_aliases'),37);
 assert.equal(await scalar('SELECT COUNT(DISTINCT alias_key) n FROM v8_participant_aliases'),37);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_activation_invitations'),0);
 assert.equal(await scalar('SELECT COUNT(*) n FROM v8_legacy_links'),0);
 for(const entry of normalized.entries){
  const actual=await all('SELECT alias_key FROM v8_participant_aliases WHERE player_id=? ORDER BY alias_key',entry.id);
  assert.deepEqual(actual.map(x=>x.alias_key),[...entry.keys].sort());
  assert.equal(await scalar('SELECT COUNT(*) n FROM player_lifetime_totals WHERE player_id=? AND attempts=0 AND correct=0 AND xp=0',entry.id),1);
 }
 const after=await snapshot(tables);
 preserve(before,after,{players:19,participant_provenance:19,player_lifetime_totals:19,v8_participant_registry:19,v8_participant_aliases:37});
 assert.equal((await all('PRAGMA foreign_key_check')).length,0);
 console.log(JSON.stringify({scenario:'enrollment-exact-contract',result:'PASS',synthetic:true,production:false,profiles:19,keys:37,collisions:0,batchCalls,statements,historicalTables:historical.length,historicalRowsUnchanged:true,invitations:0,legacyLinks:0,foreignKeyViolations:0,strictPreflightRejections:4,fullyAmbiguousHelperRejected:true}));
 // This is fail-closed replay prevention, NOT successful idempotent retry.
 await assert.rejects(provisionSelfDeclaredRegistry(tracked,approved),/Initial roster must be empty/);
 await assert.rejects(provisionSelfDeclaredRegistry(tracked,roster()),/Initial roster must be empty/);
 assert.equal(batchCalls,1);preserve(after,await snapshot(tables));
 console.log(JSON.stringify({scenario:'enrollment-sequential-replay',result:'PASS',synthetic:true,production:false,sameRosterRejected:true,differentRosterRejected:true,newBatchCalls:0,rowsUnchanged:true,qualification:'Sequential replay is rejected; not retry-success semantics or concurrent independent-writer exclusion.'}));
}finally{await mf.dispose()}
