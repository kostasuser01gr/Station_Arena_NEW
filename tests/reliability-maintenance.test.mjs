import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {inspectMaintenance,planRetention,prepareRetention,prepareHistoricalReconciliation,RETENTION_MS} from '../scripts/reliability-maintenance.mjs';
const a='11111111-1111-4111-8111-111111111111';
test('retention preserves history, operation receipts and unidentified profiles; bounds and identity fail closed',async()=>{
 const sqlite=new DatabaseSync(':memory:');
 try{
  sqlite.exec('PRAGMA foreign_keys=ON');
  for(const f of ['0000_isolation.sql','0001.sql','0005_participant_provenance.sql','0006_recovery.sql','0008_v8_registry.sql','0009_v8_personal.sql'])sqlite.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../deployment/arena-match-model.candidate.sql',import.meta.url),'utf8'));
  const now=100*86400000,old=now-RETENTION_MS-1;
  sqlite.prepare('INSERT INTO players VALUES(?,?,?,1)').run(a,'Same','hash');
  sqlite.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,1)').run('q','fleet',1,'{}','[]','a','{}','fixture');
  const practice=sqlite.prepare('INSERT INTO practice VALUES(?,?,?,?,?)');
  practice.run('safe',a,'q',old-100,old);practice.run('history',a,'q',old-100,old);practice.run('receipt',a,'q',old-100,old);practice.run('recent',a,'q',now-200,now-100);
  sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('history',a,'q','a',1,120,old-1);
  sqlite.prepare('INSERT INTO v8_practice_operations VALUES(?,?,?,?,?)').run(a,'operation','a'.repeat(64),'receipt',old);
  sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run('expired',a,old);sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run('current',a,now+1000);
  const db={prepare:sql=>({bind:(...args)=>({first:async()=>sqlite.prepare(sql).get(...args)??null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>sqlite.prepare(sql).run(...args)})})};
  const r=await inspectMaintenance(db,now);assert.equal(r.stats.unclassified,1);assert.equal(r.stats.unclassifiedWithAttempts,1);assert.equal(r.stats.eligiblePractice,1);assert.equal(r.stats.eligibleSessions,1);
  const plan=await planRetention(db,now);assert.deepEqual(plan.entries,[{table:'practice',id:'safe'},{table:'sessions',id:'expired'}]);
  await assert.rejects(prepareRetention(db,{...plan,cutoff:now},now));
  await assert.rejects(prepareRetention(db,{...plan,entries:[{table:'players',id:a}]},now));
  // Race after dry-run: a practice has acquired history, so its prepared delete becomes a no-op.
  sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('safe',a,'q','a',1,120,old);
  const changes=[];for(const stmt of await prepareRetention(db,plan,now))changes.push((await stmt.run()).changes);
  assert.deepEqual(changes,[0,1]);assert.equal(sqlite.prepare('SELECT count(*) n FROM practice').get().n,4);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM attempts').get().n,2);assert.equal(sqlite.prepare('SELECT count(*) n FROM players').get().n,1);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM participant_provenance').get().n,0);
  await assert.rejects(prepareHistoricalReconciliation(db,{schema:1,entries:[{playerId:'Same',classification:'real'}]},now));
  const map={schema:1,evidenceSha256:'c'.repeat(64),entries:[{playerId:a,classification:'real'}]};
  for(const stmt of await prepareHistoricalReconciliation(db,map,now))await stmt.run();
  assert.equal(sqlite.prepare('SELECT classification FROM participant_provenance').get().classification,'real');
  sqlite.exec('DELETE FROM sa_new_identity');
  await assert.rejects(planRetention(db,now),/identity mismatch/);
 }finally{sqlite.close()}
});
