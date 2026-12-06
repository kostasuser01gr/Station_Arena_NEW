import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepareProvenance} from '../scripts/v7-provenance.mjs';
test('operator mapping uses exact UUIDs, is bounded, conflict atomic and does not infer names',()=>{
 const db=new DatabaseSync(':memory:');try{
 db.exec('PRAGMA foreign_keys=ON');for(const f of ['0001.sql','0005_participant_provenance.sql'])db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
 db.prepare("INSERT INTO players VALUES(?,?,?,1)").run(a,'Same','h1');db.prepare("INSERT INTO players VALUES(?,?,?,1)").run(b,'Same','h2');
 const adapter={prepare:sql=>({bind:(...args)=>()=>db.prepare(sql).run(...args)})};
 const manifest=entries=>({schema:1,evidenceSha256:'a'.repeat(64),entries});
 const apply=m=>{const s=prepareProvenance(adapter,m,1);db.exec('BEGIN');try{s.forEach(fn=>fn());db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}};
 apply(manifest([{playerId:a,classification:'test'}]));apply(manifest([{playerId:a,classification:'test'}]));
 assert.throws(()=>apply(manifest([{playerId:b,classification:'real'},{playerId:a,classification:'real'}])));
 assert.equal(db.prepare("SELECT COUNT(*) n FROM participant_provenance").get().n,1);
 assert.equal(db.prepare("SELECT participants FROM participant_provenance_counts WHERE classification='unknown'").get().participants,1);
 assert.throws(()=>apply(manifest([{playerId:'Same',classification:'test'}])));
 }finally{db.close()}
});
