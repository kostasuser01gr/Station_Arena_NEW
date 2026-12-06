import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {LEGACY_TOTALS_SQL,LIFETIME_TOTALS_SQL,BACKFILL_TOTALS_SQL} from '../worker/lifetime-totals.mjs';
import {migrationStatements} from '../integration/v7-migrations.mjs';
const migrations=new URL('../migrations/',import.meta.url);
const sql=name=>readFileSync(new URL(name,migrations),'utf8');
test('derived cache migration, V6 writes, duplicate answers, mixed room completion, invalidation and backfill parity',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('PRAGMA foreign_keys=ON');
  for(const name of readdirSync(migrations).filter(n=>n.endsWith('.sql')&&n<'0007').sort())db.exec(sql(name));
  db.exec("INSERT INTO players VALUES('old','Same','h1',1); INSERT INTO questions VALUES('q','c',1,'p','[]','a','e','s',1); INSERT INTO attempts VALUES('old-a','old','q',NULL,NULL,'a',1,120,1);");
  for(const statement of migrationStatements(sql('0007_incremental_totals.sql')))db.exec(statement);
  const old=id=>db.prepare(LEGACY_TOTALS_SQL).get(id),current=id=>db.prepare(LIFETIME_TOTALS_SQL).get(id,id),parity=id=>assert.deepEqual(current(id),old(id));
  parity('old');assert.equal(db.prepare("SELECT COUNT(*) n FROM player_lifetime_totals").get().n,0);
  db.prepare(BACKFILL_TOTALS_SQL).run('old','old');parity('old');
  db.exec("INSERT INTO players VALUES('new','Same','h2',1); INSERT INTO rooms VALUES('room','old','active',1,'q',0,1); INSERT INTO members VALUES('room','old'),('room','new'); INSERT INTO attempts VALUES('a','new','q',NULL,NULL,'a',1,120,2),('b','old','q','room',1,'a',1,120,3),('c','new','q','room',1,'b',0,0,3);");
  parity('old');parity('new');
  db.exec("INSERT OR IGNORE INTO attempts VALUES('a','new','q',NULL,NULL,'a',1,120,2);");parity('new');
  db.exec("UPDATE rooms SET status='finished' WHERE id='room'; UPDATE rooms SET status='finished' WHERE id='room';");parity('old');parity('new');assert.equal(current('new').attempts,2);
  db.exec("BEGIN; INSERT INTO attempts VALUES('rollback','new','q',NULL,NULL,'a',1,120,5); ROLLBACK;");parity('new');
  db.exec("UPDATE rooms SET status='active' WHERE id='room';");parity('old');parity('new');assert.equal(db.prepare("SELECT COUNT(*) n FROM player_lifetime_totals").get().n,0);
  db.prepare(BACKFILL_TOTALS_SQL).run('new','new');parity('new');
  db.exec("UPDATE attempts SET correct=0,points=0 WHERE id='a'");parity('new');
  db.prepare(BACKFILL_TOTALS_SQL).run('new','new');db.exec("DELETE FROM attempts WHERE id='a'");parity('new');
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
 }finally{db.close()}
});
test('incremental cache matched six history sizes and write amplification',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('PRAGMA foreign_keys=ON');
  for(const name of readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort())db.exec(sql(name));
  db.exec("INSERT INTO players VALUES('p','Fixture','h1',1); INSERT INTO questions VALUES('q','c',1,'p','[]','a','e','s',1);");
  const add=db.prepare("INSERT INTO attempts VALUES(?,'p','q',NULL,NULL,'a',1,120,?)"),old=db.prepare(LEGACY_TOTALS_SQL),next=db.prepare(LIFETIME_TOTALS_SQL);
  const measure=(stmt,args)=>{const t=performance.now();for(let i=0;i<100;i++)stmt.get(...args);return performance.now()-t};
  let previous=0;
  for(const n of [0,5,125,500,5000,20000]){
   const before=db.prepare('SELECT total_changes() n').get().n;
   db.exec('BEGIN');for(let i=previous;i<n;i++)add.run('a'+i,i);db.exec('COMMIT');
   const changes=db.prepare('SELECT total_changes() n').get().n-before;
   assert.deepEqual(next.get('p','p'),old.get('p'));
   console.log(JSON.stringify({scenario:'incremental-totals',history:n,legacyMs:measure(old,['p']),cachedMs:measure(next,['p','p']),sourceInserts:n-previous,sqliteTotalChanges:changes,qualification:'Synthetic SQLite elapsed time and logical writes; not D1 billing'}));previous=n;
  }
 }finally{db.close()}
});
