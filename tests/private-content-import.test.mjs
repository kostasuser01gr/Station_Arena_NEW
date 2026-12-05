import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {prepareContentVersion,stageContent,activateContent,disableContent,createCloudflareContentDatabase} from '../scripts/private-content-import.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const sourceHash='a'.repeat(64);
function fixture(n=3){
 const bank=Array.from({length:n},(_,i)=>({id:'om-'+(i+1),category:'synthetic',difficulty:1,prompt:{el:'Δοκιμή '+i,en:'Test '+i},options:['a','b','c'].map(x=>({id:x,text:{el:x,en:x}})),answer:'a',explanation:{el:'Δοκιμή',en:'Test'},source:'OM XML ¶1-2',enabled:0}));
 const index=bank.map(q=>({question_id:q.id,category:q.category,source:q.source,source_sha256:sourceHash}));
 const plan=()=>{const a=JSON.stringify(bank),b=JSON.stringify(index);return prepareContentVersion(a,b,{bankSha256:hash(a),indexSha256:hash(b),sourceSha256:sourceHash,count:n,sourceParagraphs:3})};
 return {bank,index,plan};
}
function database(){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())sql.exec(readFileSync('migrations/'+name,'utf8'));
 const db={prepare(q){const build=(args=[])=>({bind(...a){return build(a)},first:async()=>sql.prepare(q).get(...args),run:async()=>sql.prepare(q).run(...args)});return build()},async batch(stmts){sql.exec('BEGIN');try{const out=[];for(const stmt of stmts)out.push(await stmt.run());sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}}};
 return {db,sql};
}
function approve(p){return {version:p.version,operational:true,translation:true,assessment:true,sourceCompleteness:true,nameOnlyDistributionCleared:true,approvedIds:p.rows.map(q=>q.id)}}
test('content import validates hashes, source references, format and duplicate IDs before any write',()=>{
 const f=fixture();assert.equal(f.plan().count,3);
 assert.throws(()=>prepareContentVersion('[]','[]',{bankSha256:'0'.repeat(64),indexSha256:'0'.repeat(64),sourceSha256:sourceHash,count:3,sourceParagraphs:3}),/hash mismatch/);
 f.bank[1].id=f.bank[0].id;assert.throws(f.plan);
 const s=fixture();s.index[0].source='OM XML ¶3';assert.throws(s.plan,/Source-reference mismatch/);
 const k=fixture();k.bank[0].answer='unknown';assert.throws(k.plan,/answer key/);
 const p=fixture();p.bank[1].prompt.el=p.bank[0].prompt.el;assert.throws(p.plan,/Duplicate normalized prompt/);
});
test('disabled staging is idempotent; activation needs exact external version and rollback preserves history',async()=>{
 const {db,sql}=database(),p=fixture(25).plan();
 try{
  assert.equal((await stageContent(db,p)).enabled,0);
  assert.equal((await stageContent(db,p)).count,25);
  await assert.rejects(activateContent(db,p,{...approve(p),operational:false}),/approval/);
  await assert.rejects(activateContent(db,p,{...approve(p),version:'other'}),/approval/);
  assert.equal((await activateContent(db,p,approve(p))).enabled,25);
  assert.equal((await stageContent(db,p)).enabled,25);
  sql.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run('synthetic','Synthetic','hash');
  sql.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('a','synthetic','om-1','a',1,120,1);
  assert.equal((await disableContent(db,p)).enabled,0);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM attempts').get().n,1);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM questions').get().n,25);
  assert.equal((await disableContent(db,p)).enabled,0);
 }finally{sql.close()}
});
test('conflicts and partial staging fail closed; retry resumes without duplicate or active rows',async()=>{
 const {db,sql}=database(),p=fixture(25).plan();
 try{
  let batches=0;const interrupted={...db,batch:async stmts=>{if(++batches===2)throw Error('synthetic interruption');return db.batch(stmts)}};
  await assert.rejects(stageContent(interrupted,p),/interruption/);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM questions').get().n,20);
  assert.equal(sql.prepare('SELECT SUM(enabled) n FROM questions').get().n,0);
  await assert.rejects(activateContent(db,p,approve(p)),/did not verify/);
  assert.equal(sql.prepare('SELECT SUM(enabled) n FROM questions').get().n,0);
  await stageContent(db,p);
  sql.prepare("UPDATE questions SET answer='b' WHERE id='om-1'").run();
  await assert.rejects(stageContent(db,p),/conflict/);
  await assert.rejects(activateContent(db,p,approve(p)),/did not verify/);
  assert.equal(sql.prepare('SELECT SUM(enabled) n FROM questions').get().n,0);
  assert.equal(sql.prepare("SELECT answer FROM questions WHERE id='om-1'").get().answer,'b');
 }finally{sql.close()}
});
test('content operations reject a foreign database before mutation',async()=>{
 const {db,sql}=database(),p=fixture().plan();
 try{sql.exec('DROP TABLE sa_new_identity; CREATE TABLE sa_new_identity(singleton INTEGER,deployment_id TEXT); INSERT INTO sa_new_identity VALUES(1,\'foreign\')');
 await assert.rejects(stageContent(db,p),/Wrong database/);assert.equal(sql.prepare('SELECT COUNT(*) n FROM questions').get().n,0);
 }finally{sql.close()}
});

test('Cloudflare content operator uses only the verified isolated target and scoped parameterized API batches',async()=>{
 const {sql}=database(),p=fixture(25).plan(),accountId='a'.repeat(32),databaseId='11111111-2222-4333-8444-555555555555',base='/accounts/'+accountId+'/d1/database/'+databaseId;
 const calls=[];let admitted=false;let mismatch=false;let admissionChecks=0;
 const request=async args=>{
  calls.push({method:args.method,path:args.path,body:args.body});
  assert.ok([base,base+'/query'].includes(args.path));
  if(args.method==='GET')return {success:true,result:{uuid:databaseId,name:mismatch?'other-db':'station-arena-new-db'}};
  const items=args.body.batch??[args.body],results=[];
  sql.exec('BEGIN');try{
   for(const q of items){assert.ok(Array.isArray(q.params));const stmt=sql.prepare(q.sql);const r=q.sql.startsWith('SELECT')||q.sql.includes('SELECT COUNT(*) total')?stmt.all(...q.params):(stmt.run(...q.params),[]);results.push({success:true,results:r,meta:{}})}
   sql.exec('COMMIT');return {success:true,result:results};
  }catch{sql.exec('ROLLBACK');return {success:false,result:[]}}
 };
 try{
  const db=await createCloudflareContentDatabase({accountId,databaseId,request,admitWrite:async target=>{admissionChecks++;assert.equal(target.databaseId,databaseId);return admitted}});
  assert.throws(()=>db.prepare('DELETE FROM questions'),/scope/);
  await assert.rejects(stageContent(db,p),/not authorized/);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM questions').get().n,0);
  admitted=true;mismatch=true;await assert.rejects(stageContent(db,p),/target mismatch/);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM questions').get().n,0);
  mismatch=false;await stageContent(db,p);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM questions').get().n,25);
  assert.equal((await activateContent(db,p,approve(p))).enabled,25);
  assert.equal((await disableContent(db,p)).enabled,0);
  assert.ok(admissionChecks>=6);
  assert.ok(calls.filter(x=>x.body?.batch).every(x=>x.body.batch.length<=20));
  assert.ok(calls.filter(x=>x.method==='GET').length>=5);
 }finally{sql.close()}
});
