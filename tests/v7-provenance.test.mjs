import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
const sql = name => readFileSync(new URL('../migrations/'+name, import.meta.url),'utf8');
test('additive provenance preserves legacy history and classifies mixed rooms by stable ID',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys=ON;');
    db.exec(sql('0001.sql')); db.exec(sql('0002.sql'));
    db.exec("INSERT INTO players VALUES ('real','Same','h1',1),('test','Same','h2',1),('unknown','TestPrefix','h3',1); INSERT INTO questions VALUES ('q','c',1,'p','[]','a','e','s',1); INSERT INTO rooms VALUES ('done','real','finished',1,'q',0,1),('open','test','active',1,'q',0,2); INSERT INTO members VALUES ('done','real'),('done','test'),('open','real'); INSERT INTO attempts VALUES ('a','real','q','done',1,'x',1,120,1),('b','test','q','done',1,'x',1,120,1),('c','unknown','q',NULL,NULL,'x',0,0,1),('d','real','q','open',1,'x',1,120,1);");
    const before=db.prepare('SELECT * FROM attempts ORDER BY id').all();
    db.exec(sql('0005_participant_provenance.sql'));
    assert.equal(db.prepare("SELECT participants FROM participant_provenance_counts WHERE classification='unknown'").get().participants,3);
    const add=db.prepare('INSERT INTO participant_provenance VALUES (?,?,?,?)');
    add.run('real','real','fixture-real',1); add.run('test','test','fixture-test',1);
    assert.throws(()=>add.run('missing','test','fixture',1));
    assert.throws(()=>add.run('unknown','wrong','fixture',1));
    assert.throws(()=>add.run('unknown','test','',1));
    const totals=db.prepare('SELECT * FROM completed_attempt_provenance_totals ORDER BY classification').all().map(r=>({...r}));
    assert.deepEqual(totals,[{classification:'real',attempts:1,correct:1,points:120},{classification:'test',attempts:1,correct:1,points:120},{classification:'unknown',attempts:1,correct:0,points:0}]);
    assert.deepEqual(db.prepare('SELECT * FROM attempts ORDER BY id').all(),before);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
    // V6 writes remain valid after additive migration; new unverified rows remain unknown.
    db.exec("INSERT INTO players VALUES ('new','Same','h4',1)");
    assert.equal(db.prepare("SELECT participants FROM participant_provenance_counts WHERE classification='unknown'").get().participants,2);
  } finally {db.close()}
});
