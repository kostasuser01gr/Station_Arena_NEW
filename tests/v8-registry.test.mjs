import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {normalizeAlias,transliterateAlias,recognitionKeys,normalizeRoster,provisionSyntheticSelfDeclaredRegistry as provisionSelfDeclaredRegistry} from '../worker/v8-registry.mjs';
import {v8Api} from '../worker/v8-api.mjs';
import app,{hash} from '../worker/index.mjs';
const origin='https://station-arena.test';
function adapter(sqlite){
 function statement(sql,args=[]){return {bind:(...p)=>statement(sql,p),first:async()=>sqlite.prepare(sql).get(...args)??null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}),execute:()=>sqlite.prepare(sql).run(...args)}}
 return {prepare:sql=>statement(sql),batch:async stmts=>{sqlite.exec('BEGIN');try{const result=stmts.map(s=>s.execute());sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
}
const fixture=(id,name,aliases=[])=>({registryId:id,displayName:name,aliases,role:'member',classification:'test',evidenceRef:'synthetic-fixture-only'});
test('exact explicit first-name aliases normalize Unicode without fuzzy or mixed-script matching',()=>{
 assert.equal(normalizeAlias('  ΔΟΚΙΜΉ  '),'δοκιμη');
 assert.equal(normalizeAlias('Δοκιμή'.normalize('NFD')),'δοκιμη');
 assert.equal(normalizeAlias('DEMO'),'demo');
 for(const value of [null,'','a'.repeat(193),'Demo123','Dеmo','Dεmo','Demo\u202e','<script>'])assert.equal(normalizeAlias(value),null);
 const id=crypto.randomUUID();assert.throws(()=>normalizeRoster([fixture(id,'Demo'),fixture(id,'Other')]));
});

test('approved deterministic transliteration and explicit variations remain distinct',()=>{
 assert.deepEqual(recognitionKeys('Δοκιμή'),['δοκιμη','dokimi']);
 assert.deepEqual(recognitionKeys('Latin'),['latin']);
 assert.equal(transliterateAlias('Θεωρία'),'theoria');
 assert.equal(transliterateAlias('ΔΟΚΙΜΉ'.normalize('NFD')),'dokimi');
 assert.deepEqual(recognitionKeys('Δοκιμή',['Demo']),['δοκιμη','demo','dokimi']);
 assert.throws(()=>recognitionKeys('Demo',['Dеmo']));
});
test('historical unknown is unchanged and failed duplicate stable ID provisioning does not insert a partial roster',async()=>{
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON;');
 try{
  for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())sqlite.exec(readFileSync('migrations/'+name,'utf8'));
  const historical=crypto.randomUUID(),id=crypto.randomUUID(),extra=crypto.randomUUID();
  sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(historical,'Demo',await hash(historical));
  await assert.rejects(()=>provisionSelfDeclaredRegistry(adapter(sqlite),[fixture(extra,'Extra'),fixture(historical,'Demo')]));
  assert.equal(sqlite.prepare('SELECT count(*) n FROM players').get().n,1);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM participant_provenance WHERE player_id=?').get(historical).n,0);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM v8_participant_registry').get().n,0);
  await provisionSelfDeclaredRegistry(adapter(sqlite),[fixture(id,'Demo')]);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM players').get().n,2);
  assert.equal(sqlite.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{sqlite.close()}
});
