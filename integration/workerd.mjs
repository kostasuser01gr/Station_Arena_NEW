import {migrationStatements} from './v7-migrations.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';

const packagePath=process.env.SA_MINIFLARE_MODULE;
assert.ok(packagePath,'Set SA_MINIFLARE_MODULE to the isolated runner package entry');
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(packagePath).href);
assert.equal(typeof convertV4MiniflareOptions,'function');
const mf=new Miniflare(convertV4MiniflareOptions({modules:['worker/index.mjs','worker/room-lifecycle.mjs','worker/lifetime-totals.mjs'].map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',d1Databases:{DB:randomUUID()},d1Persist:false}));
const base='http://station-arena.test';
let requests=0;
async function call(path,body,cookie){
 requests++;
 const headers={...(body===undefined?{}:{Origin:base,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{})};
 const r=await mf.dispatchFetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)});
 return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
function eq(r,status){assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
function publicOnly(q){assert.ok(q);for(const field of ['answer','correctOptionId','explanation','source'])assert.equal(Object.hasOwn(q,field),false)}
try{
 const db=await mf.getD1Database('DB');
 eq(await call('health'),503);
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort()){
   const sql=readFileSync('migrations/'+name,'utf8');
   const statements=migrationStatements(sql);
   await db.batch(statements.map(x=>db.prepare(x)));
 }
 eq(await call('health'),200);
 const names=Array.from({length:26},(_,i)=>'Synthetic '+i);
 await db.batch(Array.from({length:8},(_,i)=>db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic '+i,en:'Synthetic '+i}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic explanation',en:'Synthetic explanation'}),'SYNTHETIC',i===7?0:1)));
 const start=performance.now();
 const logins=await Promise.all(names.map(name=>call('login',{name})));
 const cookies=logins.map(r=>{eq(r,200);assert.ok(r.cookie);return r.cookie});
 const room=eq(await call('rooms/create',{},cookies[0]),200);
 (await Promise.all(cookies.slice(1,25).map(c=>call('rooms/join',{id:room.id},c)))).forEach(r=>eq(r,200));
 eq(await call('rooms/join',{id:room.id},cookies[25]),404);
 eq(await call('rooms/'+room.id,undefined,cookies[25]),404);
 eq(await call('rooms/'+room.id+'/advance',{round:0},cookies[1]),403);
 const seen=new Set();
 for(let i=1;i<=5;i++){
   const snapshot=eq(await call('rooms/'+room.id+'/advance',{round:i-1},cookies[0]),200);
   assert.equal(snapshot.round,i);assert.equal(snapshot.players.length,25);publicOnly(snapshot.question);
   assert.equal(seen.has(snapshot.question.id),false);seen.add(snapshot.question.id);
   const payload={round:i,option:'a'};
   (await Promise.all(cookies.slice(0,25).map(c=>call('rooms/'+room.id+'/answer',payload,c)))).forEach(r=>eq(r,200));
   (await Promise.all(cookies.slice(0,25).map(c=>call('rooms/'+room.id+'/answer',payload,c)))).forEach(r=>eq(r,200));
   assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=?').bind(room.id,i).first()).n,25);
 }
 const final=eq(await call('rooms/'+room.id+'/advance',{round:5},cookies[0]),200);
 assert.equal(final.status,'finished');assert.equal(final.players.length,25);assert.ok(final.players.every(p=>p.points===600));
 const profiles=await Promise.all(cookies.slice(0,25).map(c=>call('me',undefined,c)));
 profiles.forEach(r=>{const p=eq(r,200);assert.deepEqual(p.totals,{attempts:5,correct:5,xp:600});assert.equal(p.mastered.length,5)});
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(room.id).first()).n,125);
 console.log(JSON.stringify({result:'PASS',runtime:'Miniflare/workerd D1 simulator',clients:25,rounds:5,uniqueAnswers:125,duplicateSubmissions:125,requests,elapsedMs:Math.round(performance.now()-start),production:false}));

 // R20 synthetic preflight: independent exams under simultaneous active clients.
 // Reuse the same 25 sessions after the verified multiplayer round, not new accounts.
 const active=cookies.slice(0,25),examStart=performance.now(),beforeExamRequests=requests;
 const starting=await Promise.all(active.map(async cookie=>{
   const [first,retry]=await Promise.all([call('exams/start',{},cookie),call('exams/start',{},cookie)]);
   const a=eq(first,200),b=eq(retry,200);
   assert.equal(a.id,b.id);assert.equal(a.position,1);assert.deepEqual(a.question,b.question);publicOnly(a.question);
   return a.id;
 }));
 assert.equal(new Set(starting).size,25);
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM exams WHERE status='active'").first()).n,25);
 const denied=await Promise.all(active.map((cookie,i)=>call('exams/'+starting[(i+1)%25],undefined,cookie)));
 denied.forEach(r=>eq(r,404));
 const before=await Promise.all(active.map(cookie=>call('me',undefined,cookie)));
 before.forEach(r=>assert.deepEqual(eq(r,200).totals,{attempts:5,correct:5,xp:600}));
 const seenPerExam=active.map(()=>new Set());
 for(let position=1;position<=5;position++){
   // Read state in parallel and simulate re-entry using the existing session.
   const views=await Promise.all(active.map((cookie,i)=>call('exams/'+starting[i],undefined,cookie)));
   views.forEach((r,i)=>{
     const v=eq(r,200);assert.equal(v.position,position);assert.equal(v.answered,position-1);
     assert.equal(Object.hasOwn(v,'points'),false);assert.equal(Object.hasOwn(v,'correct'),false);publicOnly(v.question);
     assert.equal(seenPerExam[i].has(v.question.id),false);seenPerExam[i].add(v.question.id);
   });
   if(position===3){
     const recovered=await Promise.all(active.map(cookie=>call('resume',undefined,cookie)));
     recovered.forEach((r,i)=>assert.deepEqual(eq(r,200),{examId:starting[i],roomId:null}));
   }
   if(position===1){
     const future=await Promise.all(active.map((cookie,i)=>call('exams/'+starting[i]+'/answer',{position:2,option:'a'},cookie)));
     future.forEach(r=>eq(r,409));
   }
   // Submit each position twice simultaneously, without assuming request order.
   // Identical retries must never award additional XP or create duplicate rows.
   const answers=await Promise.all(active.map(async(cookie,i)=>{
     const payload={position,option:'a'};
     return Promise.all([call('exams/'+starting[i]+'/answer',payload,cookie),call('exams/'+starting[i]+'/answer',payload,cookie)]);
   }));
   answers.forEach(pair=>pair.forEach(r=>{
     const v=eq(r,200);
     if(position<5){assert.equal(v.status,'active');assert.equal(v.position,position+1);assert.equal(Object.hasOwn(v,'points'),false);publicOnly(v.question);}
     else{assert.equal(v.status,'finished');assert.equal(v.correct,5);assert.equal(v.points,600);assert.equal(v.question,null);}
   }));
   assert.equal((await db.prepare('SELECT COUNT(*) n FROM exam_answers').first()).n,position*25);
   if(position<5){
     assert.equal((await db.prepare("SELECT COUNT(*) n FROM attempts WHERE id LIKE 'exam:%'").first()).n,0);
     const incomplete=await Promise.all(active.map(cookie=>call('me',undefined,cookie)));
     incomplete.forEach(r=>assert.deepEqual(eq(r,200).totals,{attempts:5,correct:5,xp:600}));
   }
 }
 const completed=await Promise.all(active.map((cookie,i)=>call('exams/'+starting[i]+'/answer',{position:5,option:'b'},cookie)));
 completed.forEach(r=>{const v=eq(r,200);assert.equal(v.correct,5);assert.equal(v.points,600);});
 const finalProfiles=await Promise.all(active.map(cookie=>call('me',undefined,cookie)));
 finalProfiles.forEach(r=>assert.deepEqual(eq(r,200).totals,{attempts:10,correct:10,xp:1200}));
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM exams WHERE status='finished'").first()).n,25);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM exam_answers').first()).n,125);
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM attempts WHERE id LIKE 'exam:%'").first()).n,125);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts').first()).n,250);
 const foreign=await Promise.all(starting.map(id=>call('exams/'+id,undefined,cookies[25])));
 foreign.forEach(r=>eq(r,404));
 const resumed=await Promise.all(active.map(cookie=>call('resume',undefined,cookie)));
 resumed.forEach(r=>assert.deepEqual(eq(r,200),{examId:null,roomId:null}));
 console.log(JSON.stringify({result:'PASS',runtime:'Miniflare/workerd D1 simulator',scenario:'concurrent-independent-exams',clients:25,completedExams:25,uniqueAnswers:125,duplicateSubmissions:125,postCompletionReplays:25,duplicateStarts:25,outOfOrderRejected:25,crossParticipantAccessRejected:50,preCompletionResultsHidden:true,atomicPublication:true,perParticipantLifetimeXp:1200,requests:requests-beforeExamRequests,elapsedMs:Math.round(performance.now()-examStart),production:false}));

 // R21/R23: full-sized synthetic content import through the actual D1 simulator.
 // None of these fabricated strings, approvals or IDs represents production content.
 const {createHash}=await import('node:crypto');
 const {prepareContentVersion,stageContent,activateContent,disableContent}=await import('../scripts/private-content-import.mjs');
 const sha=x=>createHash('sha256').update(x).digest('hex');
 const sourceSha='b'.repeat(64),count=196;
 const bank=Array.from({length:count},(_,i)=>{
  const kind=i%5===0?'multiple':i%7===0?'sequence':'single';
  return {id:'om-'+(i+1),category:'syntheticimport',difficulty:1,prompt:{el:'Συνθετική δοκιμή '+i+' '+('Δοκιμή δεδομένων. '.repeat(6)),en:'Synthetic question '+i+' '+('Test fixture only. '.repeat(6)),...(kind==='single'?{}:{kind})},options:['a','b','c','d'].map(x=>({id:x,text:{el:'Επιλογή '+x,en:'Option '+x}})),answer:kind==='multiple'?['a','b']:kind==='sequence'?['d','c','b','a']:'a',explanation:{el:'Συνθετική αιτιολόγηση',en:'Synthetic rationale'},source:'OM XML ¶1-2',enabled:0};
 });
 const bankText=JSON.stringify(bank),indexText=JSON.stringify(bank.map(q=>({question_id:q.id,category:q.category,source:q.source,source_sha256:sourceSha})));
 const plan=prepareContentVersion(bankText,indexText,{bankSha256:sha(bankText),indexSha256:sha(indexText),sourceSha256:sourceSha,count,sourceParagraphs:3});
 const approval={version:plan.version,operational:true,translation:true,assessment:true,sourceCompleteness:true,nameOnlyDistributionCleared:true,approvedIds:plan.rows.map(r=>r.id)};
 const startImport=performance.now();
 // Real workerd D1 recovery transaction and same-name isolation.
 const recA=await call('login',{name:'RecoveryFixture'}),recB=await call('login',{name:'RecoveryFixture'});
 assert.equal(recA.status,200);assert.equal(recB.status,200);assert.notEqual(recA.body.profile.id,recB.body.profile.id);
 const issued=await call('recovery/issue',{},recA.cookie);assert.equal(issued.status,200);
 const exchanges=await Promise.all([call('recovery/exchange',{code:issued.body.code}),call('recovery/exchange',{code:issued.body.code})]);
 assert.deepEqual(exchanges.map(x=>x.status).sort(),[200,401]);const recovered=exchanges.find(x=>x.status===200);assert.equal(recovered.body.profile.id,recA.body.profile.id);
 assert.equal((await call('me',undefined,recB.cookie)).body.profile.id,recB.body.profile.id);
 assert.equal((await call('me',undefined,recovered.cookie)).body.profile.id,recA.body.profile.id);
 console.log(JSON.stringify({scenario:'v7-workerd-recovery',result:'PASS',atomicSingleUse:true,sameNameIsolation:true,production:false}));
 const totalBefore=(await db.prepare('SELECT COUNT(*) n FROM questions').first()).n;
 const activeBefore=(await db.prepare('SELECT COUNT(*) n FROM questions WHERE enabled=1').first()).n;
 let batches=0;
 const interrupted={prepare:sql=>db.prepare(sql),batch:async statements=>{if(++batches===4)throw Error('synthetic interruption');return db.batch(statements)}};
 await assert.rejects(stageContent(interrupted,plan),/synthetic interruption/);
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM questions WHERE category='syntheticimport'").first()).n,60);
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM questions WHERE category='syntheticimport' AND enabled=1").first()).n,0);
 await assert.rejects(activateContent(db,plan,approval),/did not verify/);
 await stageContent(db,plan);await stageContent(db,plan);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM questions').first()).n,totalBefore+196);
 eq(await call('practice/new',{category:'syntheticimport'},active[0]),404);
 await assert.rejects(activateContent(db,plan,{...approval,sourceCompleteness:false}),/approval/);
 assert.equal((await activateContent(db,plan,approval)).enabled,196);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM questions WHERE enabled=1').first()).n,activeBefore+196);
 const imported=eq(await call('practice/new',{category:'syntheticimport'},active[0]),200);
 publicOnly(imported.question);assert.ok(imported.question.options.every(o=>!Object.hasOwn(o,'correct')));
 const exact=bank.find(q=>q.id===imported.question.id);
 eq(await call('practice/answer',{id:imported.id,option:exact.answer},active[0]),200);
 const profileBeforeRollback=eq(await call('me',undefined,active[0]),200);
 assert.equal(profileBeforeRollback.totals.attempts,11);
 assert.equal(profileBeforeRollback.totals.xp,1320);
 // Rollback disables the exact version, rather than deleting its rows/history.
 assert.equal((await disableContent(db,plan)).enabled,0);
 assert.equal((await disableContent(db,plan)).enabled,0);
 eq(await call('practice/new',{category:'syntheticimport'},active[0]),404);
 const afterRollback=eq(await call('me',undefined,active[0]),200);
 assert.deepEqual(afterRollback.totals,profileBeforeRollback.totals);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts').first()).n,251);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM questions').first()).n,totalBefore+196);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM questions WHERE enabled=1').first()).n,activeBefore);
 console.log(JSON.stringify({result:'PASS',runtime:'Miniflare/workerd D1 simulator',scenario:'private-content-import-and-rollback',syntheticRows:196,stagedAfterInterruption:60,duplicateRows:0,activationBeforeApproval:'DENIED',activationOfPartialVersion:'DENIED',privateAnswerProjection:'PASS',historyPreserved:true,unrelatedQuestionsPreserved:true,rollbackEnabledRows:0,elapsedMs:Math.round(performance.now()-startImport),production:false}));
}finally{await mf.dispose()}
