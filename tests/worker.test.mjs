import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import worker,{hash} from '../worker/index.mjs';
const origin='https://station-arena.test';
function adapter(sqlite){
 function statement(sql,args=[]){return {bind:(...p)=>statement(sql,p),first:async()=>sqlite.prepare(sql).get(...args)??null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}),execute:()=>sqlite.prepare(sql).run(...args)}}
 return {prepare:sql=>statement(sql),batch:async stmts=>{sqlite.exec('BEGIN');try{const result=stmts.map(s=>s.execute());sqlite.exec('COMMIT');return result}catch(e){sqlite.exec('ROLLBACK');throw e}}};
}
async function setup(){const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON;');for(const name of readdirSync(new URL('../migrations/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())sqlite.exec(readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8'));const env={DB:adapter(sqlite)};let requests=0;
 for(let i=0;i<26;i++){const code=(i+1).toString(16).padStart(64,'0');sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(`p${i}`,`Synthetic ${i}`,await hash(code));}
 for(let i=0;i<8;i++){const t={el:`Synthetic question ${i}`,en:`Synthetic question ${i}`};const opts=[{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}];sqlite.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').run(`q${i}`,'synthetic',1,JSON.stringify(t),JSON.stringify(opts),'a',JSON.stringify({el:'Synthetic explanation',en:'Synthetic explanation'}),'SYNTHETIC',i===7?0:1);}
 async function call(path,body,cookie,overrides={}){requests++;const headers={...(body===undefined?{}:{'Content-Type':'application/json',Origin:origin}),...(cookie?{Cookie:cookie}:{}),...overrides};const r=await worker.fetch(new Request(origin+'/api/'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)}),env);return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers};}
 // Fixed synthetic IDs are needed for direct SQL fixtures in existing regression tests.
 // This helper inserts a test session only; public registration is exercised independently below.
 async function login(i){const secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await hash(secret),'p'+i,Date.now()+86400000);return '__Host-sa_new_session='+secret}
 return {sqlite,env,call,login,requests:()=>requests};}
function eq(r,status){assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
function noKeys(q){assert.ok(q);assert.deepEqual(Object.keys(q).sort(),['categoryId','difficulty','id','options','prompt']);assert.deepEqual(Object.keys(q.prompt).sort(),['el','en']);for(const option of q.options){assert.deepEqual(Object.keys(option).sort(),['id','text']);assert.deepEqual(Object.keys(option.text).sort(),['el','en']);}}
test('session origin, isolation, logout and deactivation',async()=>{const {sqlite,call,login}=await setup();eq(await call('me'),401);eq(await call('login',{name:'Synthetic'},undefined,{Origin:'https://other.invalid'}),403);const a=await login(0),b=await login(1);assert.equal(eq(await call('me',undefined,a),200).profile.id,'p0');assert.equal(eq(await call('me',undefined,b),200).profile.id,'p1');eq(await call('logout',{},a),200);eq(await call('me',undefined,a),401);assert.equal(eq(await call('me',undefined,b),200).profile.id,'p1');sqlite.prepare('UPDATE players SET active=0 WHERE id=?').run('p1');eq(await call('me',undefined,b),401);sqlite.close();});
test('practice protects keys, checks options, enforces ownership and idempotent XP',async()=>{const {sqlite,call,login}=await setup();const a=await login(0),b=await login(1);const q=eq(await call('practice/new',{category:'synthetic'},a),200);noKeys(q.question);assert.notEqual(q.question.id,'q7');eq(await call('practice/answer',{id:q.id,option:'a'},b),404);eq(await call('practice/answer',{id:q.id,option:'no'},a),400);const ans=eq(await call('practice/answer',{id:q.id,option:'a'},a),200);assert.equal(ans.attempt.points,120);const dup=eq(await call('practice/answer',{id:q.id,option:'b'},a),200);assert.equal(dup.attempt.points,120);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attempts').get().n,1);const q2=eq(await call('practice/new',{},a),200);sqlite.prepare('UPDATE practice SET expires=0 WHERE id=?').run(q2.id);eq(await call('practice/answer',{id:q2.id,option:'a'},a),409);eq(await call('practice/new',{category:'nonexistent'},a),404);const me=eq(await call('me',undefined,a),200);assert.equal(me.attempts.length,1);assert.equal(me.counts[0].n,7);assert.equal(eq(await call('me',undefined,b),200).attempts.length,0);});
test('25 authenticated concurrent clients: room cap, five rounds, duplicate submissions, recovery, authorization and exact scores',async(t)=>{const {sqlite,call,login,requests}=await setup();const start=performance.now();const cookies=await Promise.all(Array.from({length:26},(_,i)=>login(i)));const room=eq(await call('rooms/create',{},cookies[0]),200);const joined=await Promise.all(cookies.slice(1,25).map(c=>call('rooms/join',{id:room.id},c)));joined.forEach(r=>eq(r,200));eq(await call('rooms/join',{id:room.id},cookies[25]),404);eq(await call(`rooms/${room.id}`,undefined,cookies[25]),404);const lobby=eq(await call(`rooms/${room.id}`,undefined,cookies[0]),200);assert.equal(lobby.players.length,25);eq(await call(`rooms/${room.id}/advance`,{round:0},cookies[1]),403);let snapshot=lobby;const used=new Set();for(let i=1;i<=5;i++){snapshot=eq(await call(`rooms/${room.id}/advance`,{round:i-1},cookies[0]),200);assert.equal(snapshot.round,i);noKeys(snapshot.question);assert.equal(used.has(snapshot.question.id),false);used.add(snapshot.question.id);eq(await call(`rooms/${room.id}/advance`,{round:i-1},cookies[0]),409);eq(await call(`rooms/${room.id}/advance`,{round:i},cookies[0]),409);const results=await Promise.all(cookies.slice(0,25).map((c,j)=>call(`rooms/${room.id}/answer`,{round:i,option:j%2===0?'a':'b'},c)));results.forEach(r=>{const b=eq(r,200);assert.deepEqual(b,{accepted:true})});const duplicate=await Promise.all(cookies.slice(0,25).map(c=>call(`rooms/${room.id}/answer`,{round:i,option:'a'},c)));duplicate.forEach(r=>eq(r,200));const views=await Promise.all(cookies.slice(0,25).map(c=>call(`rooms/${room.id}`,undefined,c)));views.forEach(r=>{const b=eq(r,200);assert.equal(b.players.filter(p=>p.answered).length,25);assert.equal(b.round,i);noKeys(b.question);assert.equal(b.players.find(p=>p.id==='p0').points,(i-1)*120)});assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').get(room.id).n,i*25);eq(await call('rooms/join',{id:room.id},cookies[5]),200);eq(await call(`rooms/${room.id}/answer`,{round:i-1,option:'a'},cookies[0]),409);const m=eq(await call('me',undefined,cookies[0]),200);assert.equal(m.attempts.length,0);}
 const final=eq(await call(`rooms/${room.id}/advance`,{round:5},cookies[0]),200);assert.equal(final.status,'finished');assert.equal(final.question,null);assert.equal(final.players.find(p=>p.id==='p0').points,600);assert.equal(final.players.find(p=>p.id==='p1').points,0);assert.equal(eq(await call('me',undefined,cookies[0]),200).attempts.length,5);eq(await call(`rooms/${room.id}/advance`,{round:5},cookies[0]),409);t.diagnostic(JSON.stringify({environment:'in-process worker handler + SQLite D1 adapter',clients:25,rounds:5,uniqueAnswers:125,duplicateSubmissions:125,requests:requests(),elapsedMs:Math.round(performance.now()-start)}));});
test('deadline and stale round reject late submissions',async()=>{const {sqlite,call,login}=await setup();const c=await login(0);const r=eq(await call('rooms/create',{},c),200);eq(await call(`rooms/${r.id}/advance`,{round:0},c),200);sqlite.prepare('UPDATE rooms SET deadline=0 WHERE id=?').run(r.id);eq(await call(`rooms/${r.id}/answer`,{round:1,option:'a'},c),409);eq(await call(`rooms/${r.id}/advance`,{round:1},c),200);});
test('exam: five items, no answer keys before completion, atomic result publication and replay protection',async()=>{const {sqlite,call,login}=await setup();const c=await login(0),d=await login(1);let exam=eq(await call('exams/start',{},c),200);const id=exam.id;eq(await call(`exams/${id}`,undefined,d),404);eq(await call(`exams/${id}/answer`,{position:2,option:'a'},c),409);const seen=new Set();for(let i=1;i<=5;i++){assert.equal(exam.position,i);noKeys(exam.question);assert.ok(!seen.has(exam.question.id));seen.add(exam.question.id);exam=eq(await call(`exams/${id}/answer`,{position:i,option:'a'},c),200);if(i<5){assert.equal(exam.status,'active');assert.equal(Object.hasOwn(exam,'points'),false);assert.equal(eq(await call('me',undefined,c),200).attempts.length,0);const retry=eq(await call(`exams/${id}/answer`,{position:i,option:'b'},c),200);assert.equal(retry.position,i+1);}}assert.equal(exam.status,'finished');assert.equal(exam.points,600);assert.equal(exam.correct,5);eq(await call(`exams/${id}/answer`,{position:5,option:'b'},c),200);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attempts').get().n,5);});
test('normal learning has no daily mutation ceiling; burst pressure and expiry stay fail closed',async()=>{
 const {sqlite,call,login}=await setup();
 try{
  const c=await login(0),other=await login(1);
  const r=eq(await call('rooms/create',{},c),200);
  sqlite.prepare('UPDATE rooms SET created=0 WHERE id=?').run(r.id);
  eq(await call(`rooms/${r.id}`,undefined,c),410);
  const day=new Date().toISOString().slice(0,10);
  sqlite.prepare('INSERT INTO daily_budget VALUES(?,?,?)').run('p0',day,250);
  for(let window=0;window<3;window++){
   sqlite.prepare('UPDATE authenticated_activity_burst SET window_start=0 WHERE player_id=?').run('p0');
   for(let i=0;i<45;i++){
    const p=eq(await call('practice/new',{},c),200);
    eq(await call('practice/answer',{id:p.id,option:'b'},c),200);
   }
  }
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attempts WHERE player_id=?').get('p0').n,135);
  assert.equal(sqlite.prepare('SELECT mutations FROM daily_budget WHERE player_id=? AND day=?').get('p0',day).mutations,250);
  sqlite.prepare('UPDATE authenticated_activity_burst SET window_start=?,mutations=119 WHERE player_id=?').run(Date.now(),'p0');
  const results=await Promise.all([call('practice/new',{},c),call('practice/new',{},c)]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,429]);
  const denied=results.find(x=>x.status===429);
  assert.equal(denied.body.code,'ACTIVITY_BURST_PRESSURE');
  assert.equal(denied.headers.get('retry-after'),'60');
  eq(await call('practice/new',{},other),200);
  sqlite.prepare('UPDATE authenticated_activity_burst SET window_start=0 WHERE player_id=?').run('p0');
  eq(await call('practice/new',{},c),200);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM authenticated_activity_burst WHERE player_id=?').get('p0').n,1);
 }finally{sqlite.close()}
});
test('bounded UTF-8 request body and strict media type',async()=>{const {call,login,env}=await setup();const c=await login(0);eq(await call('practice/new',{category:'a'.repeat(5000)},c),413);eq(await call('practice/new',{category:'α'.repeat(3000)},c),413);eq(await call('practice/new',{},c,{'Content-Type':'application/jsonx'}),415);const r=await worker.fetch(new Request(origin+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','Content-Length':'9999999'},body:'{}'}),env);assert.equal(r.status,413);let pulls=0;const chunks=new ReadableStream({pull(controller){pulls++;controller.enqueue(new Uint8Array(1024));if(pulls>=100)controller.close()}});const streamed=await worker.fetch(new Request(origin+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:chunks,duplex:'half'}),env);assert.equal(streamed.status,413);assert.ok(pulls<100);});
test('lifetime totals are not truncated by recent history; unfinished multiplayer XP excluded',async()=>{const {sqlite,call,login}=await setup();const c=await login(0);const insert=sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)');for(let i=0;i<501;i++)insert.run('history-'+i,'p0','q0','a',1,120,i+1);const profile=eq(await call('me',undefined,c),200);assert.equal(profile.attempts.length,500);assert.deepEqual(profile.totals,{attempts:501,correct:501,xp:60120});const room=eq(await call('rooms/create',{},c),200);eq(await call(`rooms/${room.id}/advance`,{round:0},c),200);eq(await call(`rooms/${room.id}/answer`,{round:1,option:'a'},c),200);assert.deepEqual(eq(await call('me',undefined,c),200).totals,profile.totals);});
test('resume only returns owned live sessions; expired lobby cannot gain members',async()=>{const {sqlite,call,login}=await setup();const a=await login(0),b=await login(1);const room=eq(await call('rooms/create',{},a),200);const exam=eq(await call('exams/start',{},a),200);assert.deepEqual(eq(await call('resume',undefined,a),200),{roomId:room.id,examId:exam.id});assert.deepEqual(eq(await call('resume',undefined,b),200),{roomId:null,examId:null});const view=eq(await call(`exams/${exam.id}`,undefined,a),200);assert.deepEqual(view.question.options,exam.question.options);sqlite.prepare('UPDATE rooms SET created=0 WHERE id=?').run(room.id);sqlite.prepare('UPDATE exams SET expires=0 WHERE id=?').run(exam.id);eq(await call('rooms/join',{id:room.id},b),404);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM members WHERE room_id=?').get(room.id).n,1);assert.deepEqual(eq(await call('resume',undefined,a),200),{roomId:null,examId:null});});
test('25 simultaneous TCP/HTTP clients, five rounds, server authoritative results',async(t)=>{const {env,sqlite}=await setup();const server=createServer(async(req,res)=>{try{const url=`http://${req.headers.host}${req.url}`;const r=new Request(url,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});const result=await worker.fetch(r,env);res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));}catch{res.writeHead(500);res.end()}});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));const base=`http://127.0.0.1:${server.address().port}`;let requests=0;async function call(path,body,cookie){requests++;const r=await fetch(`${base}/api/${path}`,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{Origin:base,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]}}const started=performance.now();const cookies=await Promise.all(Array.from({length:25},async(_,i)=>{const r=await call('login',{name:'Synthetic network '+i});eq(r,200);return r.cookie}));const room=eq(await call('rooms/create',{},cookies[0]),200);(await Promise.all(cookies.slice(1).map(c=>call('rooms/join',{id:room.id},c)))).forEach(r=>eq(r,200));for(let round=1;round<=5;round++){eq(await call(`rooms/${room.id}/advance`,{round:round-1},cookies[0]),200);const views=await Promise.all(cookies.map(c=>call(`rooms/${room.id}`,undefined,c)));views.forEach(r=>{const b=eq(r,200);noKeys(b.question);assert.equal(b.players.length,25)});const answers=await Promise.all(cookies.map(c=>call(`rooms/${room.id}/answer`,{round,option:'a'},c)));answers.forEach(r=>eq(r,200));}const final=eq(await call(`rooms/${room.id}/advance`,{round:5},cookies[0]),200);assert.equal(final.status,'finished');assert.equal(final.players.length,25);assert.ok(final.players.every(p=>p.points===600));assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attempts').get().n,125);t.diagnostic(JSON.stringify({environment:'loopback TCP HTTP + Node Fetch + SQLite adapter',clients:25,rounds:5,requests,elapsedMs:Math.round(performance.now()-started)}));});

test('concurrent start retries produce one live exam and one set of five items',async()=>{const {sqlite,call,login}=await setup();const c=await login(0);const results=await Promise.all(Array.from({length:12},()=>call('exams/start',{},c)));const ids=results.map(r=>eq(r,200).id);assert.equal(new Set(ids).size,1);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM exams').get().n,1);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM exam_items').get().n,5);sqlite.prepare('UPDATE exams SET expires=0').run();const next=eq(await call('exams/start',{},c),200);assert.notEqual(next.id,ids[0]);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM exam_items').get().n,10)});
test('active exam blocks practice answers and previously issued question keys',async()=>{const {sqlite,call,login}=await setup();const a=await login(0),b=await login(1);const practice=eq(await call('practice/new',{},a),200);const exam=eq(await call('exams/start',{},a),200);eq(await call('practice/new',{},a),409);eq(await call('practice/answer',{id:practice.id,option:'a'},a),409);eq(await call('practice/new',{},b),200);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attempts').get().n,0);sqlite.prepare('UPDATE exams SET expires=0 WHERE id=?').run(exam.id);eq(await call('practice/answer',{id:practice.id,option:'a'},a),200)});
test('concurrent room create retries resume the same hosted room; expiry permits a fresh room',async()=>{const {sqlite,call,login}=await setup();const c=await login(0);const results=await Promise.all(Array.from({length:12},()=>call('rooms/create',{},c)));const ids=results.map(r=>eq(r,200).id);assert.equal(new Set(ids).size,1);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM rooms').get().n,1);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM members').get().n,1);sqlite.prepare('UPDATE rooms SET created=0').run();const next=eq(await call('rooms/create',{},c),200);assert.notEqual(next.id,ids[0])});

test('isolated Worker rejects absent, foreign and uninitialized D1 before login or health',async()=>{
 const {sqlite,env,call,login}=await setup();
 const good=await call('health');assert.equal(good.status,200);assert.equal(good.body.application,'station-arena-new');
 const c=await login(0);assert.match(c,/^__Host-sa_new_session=/);
 eq(await call('me',undefined,c.replace('__Host-sa_new_session=','sa_session=')),401);
 const other=new DatabaseSync(':memory:');other.exec("CREATE TABLE players(id TEXT PRIMARY KEY); INSERT INTO players VALUES('legacy');");
 const r=await worker.fetch(new Request(origin+'/api/health'),{DB:adapter(other)});assert.equal(r.status,503);
 assert.equal(other.prepare('SELECT id FROM players').get().id,'legacy');
 other.exec('CREATE TABLE sa_new_identity(singleton INTEGER PRIMARY KEY,deployment_id TEXT); INSERT INTO sa_new_identity VALUES(1,\'wrong-instance\');');
 const f=await worker.fetch(new Request(origin+'/api/health'),{DB:adapter(other)});assert.equal(f.status,503);
 sqlite.exec('DELETE FROM sa_new_identity');eq(await call('me',undefined,c),503);
});
test('fresh identity migration rejects an occupied legacy database',()=>{
 const old=new DatabaseSync(':memory:');old.exec("CREATE TABLE players(id TEXT PRIMARY KEY); INSERT INTO players VALUES('old');");
 const migration=readFileSync(new URL('../migrations/0000_isolation.sql',import.meta.url),'utf8');
 old.exec('BEGIN');try{assert.throws(()=>old.exec(migration),/CHECK constraint failed/)}finally{old.exec('ROLLBACK')}
 assert.equal(old.prepare('SELECT id FROM players').get().id,'old');
 assert.equal(old.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name='sa_new_identity'").get().n,0);
});

test('mistake review is scoped to the player, category and latest completed outcome',async()=>{const {sqlite,call,login}=await setup();const a=await login(0),b=await login(1);eq(await call('practice/new',{review:true},a),404);eq(await call('practice/new',{review:'true'},a),400);const q=eq(await call('practice/new',{category:'synthetic'},a),200);const wrong=eq(await call('practice/answer',{id:q.id,option:'b'},a),200);assert.equal(wrong.attempt.correct,false);eq(await call('practice/new',{review:true},b),404);eq(await call('practice/new',{review:true,category:'unrelated'},a),404);const review=eq(await call('practice/new',{review:true,category:'synthetic'},a),200);assert.equal(review.question.id,q.question.id);noKeys(review.question);sqlite.prepare('UPDATE attempts SET created=created-1000 WHERE id=?').run(q.id);eq(await call('practice/answer',{id:review.id,option:'a'},a),200);eq(await call('practice/new',{review:true},a),404);const q2=eq(await call('practice/new',{},a),200);eq(await call('practice/answer',{id:q2.id,option:'b'},a),200);sqlite.prepare('UPDATE questions SET enabled=0 WHERE id=?').run(q2.question.id);eq(await call('practice/new',{review:true},a),404);sqlite.close();});

test('campaign mastery uses distinct approved questions and completed private history across the 500-attempt window',async()=>{const {sqlite,call,login}=await setup();const a=await login(0),b=await login(1);const insert=sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)');insert.run('old-correct','p0','q0','a',1,120,1);insert.run('other-player','p1','q1','a',1,120,2);insert.run('withdrawn','p0','q7','a',1,120,3);for(let i=0;i<501;i++)insert.run('window-'+i,'p0','q2','a',1,120,10+i);let me=eq(await call('me',undefined,a),200);assert.equal(me.attempts.length,500);assert.deepEqual(me.mastered,[{id:'q0',category:'synthetic'},{id:'q2',category:'synthetic'}]);assert.deepEqual(eq(await call('me',undefined,b),200).mastered,[{id:'q1',category:'synthetic'}]);const room=eq(await call('rooms/create',{},a),200);sqlite.prepare("UPDATE rooms SET status='active',round=1,question_id='q3',deadline=? WHERE id=?").run(Date.now()+45000,room.id);eq(await call(`rooms/${room.id}/answer`,{round:1,option:'a'},a),200);assert.equal(eq(await call('me',undefined,a),200).mastered.some(q=>q.id==='q3'),false);sqlite.prepare("UPDATE rooms SET status='finished' WHERE id=?").run(room.id);assert.equal(eq(await call('me',undefined,a),200).mastered.some(q=>q.id==='q3'),true);sqlite.prepare("UPDATE questions SET enabled=0 WHERE id='q0'").run();assert.equal(eq(await call('me',undefined,a),200).mastered.some(q=>q.id==='q0'),false);sqlite.close();});

test('analytics reconstructs real practice and exam intervals, preserves unknown history and excludes unfinished rooms',async()=>{const {sqlite,call,login}=await setup();const a=await login(0),b=await login(1);const q=eq(await call('practice/new',{},a),200);sqlite.prepare('UPDATE practice SET started=started-2000 WHERE id=?').run(q.id);const answer=eq(await call('practice/answer',{id:q.id,option:'a'},a),200);assert.ok(answer.attempt.responseMs>=2000);const retry=eq(await call('practice/answer',{id:q.id,option:'b'},a),200);assert.equal(retry.attempt.responseMs,answer.attempt.responseMs);let me=eq(await call('me',undefined,a),200);assert.equal(me.attempts.find(x=>x.id===q.id).responseMs,answer.attempt.responseMs);sqlite.prepare('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,?,?,?,?)').run('legacy-unknown','p0','q0','a',1,120,1);let exam=eq(await call('exams/start',{},a),200);const examId=exam.id;sqlite.prepare('UPDATE exams SET created=created-1000 WHERE id=?').run(examId);for(let i=1;i<=5;i++)exam=eq(await call(`exams/${examId}/answer`,{position:i,option:'a'},a),200);assert.equal(exam.status,'finished');me=eq(await call('me',undefined,a),200);assert.equal(me.attempts.find(x=>x.id==='legacy-unknown').responseMs,null);const times=me.attempts.filter(x=>x.id.startsWith('exam:'));assert.equal(times.length,5);assert.ok(times.every(x=>Number.isInteger(x.responseMs)&&x.responseMs>=0));assert.ok(times.find(x=>x.id.endsWith(':1')).responseMs>=1000);assert.equal(eq(await call('me',undefined,b),200).attempts.length,0);const room=eq(await call('rooms/create',{},a),200);eq(await call(`rooms/${room.id}/advance`,{round:0},a),200);eq(await call(`rooms/${room.id}/answer`,{round:1,option:'a'},a),200);assert.equal(eq(await call('me',undefined,a),200).attempts.length,7);sqlite.prepare("UPDATE rooms SET status='finished' WHERE id=?").run(room.id);assert.equal(eq(await call('me',undefined,a),200).attempts.find(x=>x.id.startsWith(room.id+':')).responseMs,null);sqlite.close();});

test('document and API security headers; static methods and exact API boundary',async()=>{const {env,sqlite}=await setup();let assetCalls=0;env.ASSETS={async fetch(req){assetCalls++;const html=new URL(req.url).pathname==='/';return new Response(req.method==='HEAD'?null:html?'<!doctype html>':'asset',{headers:{'Content-Type':html?'text/html':'text/javascript','Cache-Control':'public, max-age=3600','X-Frame-Options':'SAMEORIGIN'}})}};const get=path=>worker.fetch(new Request(origin+path),env);const home=await get('/');assert.equal(home.status,200);assert.equal(home.headers.get('cache-control'),'no-store');assert.equal(home.headers.get('x-frame-options'),'DENY');assert.match(home.headers.get('content-security-policy'),/script-src 'self';/);assert.match(home.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.ok(!home.headers.get('content-security-policy').includes("'unsafe-eval'"));assert.equal(home.headers.get('permissions-policy'),'camera=(), microphone=(), geolocation=(), payment=(), usb=()');const js=await get('/assets/test.js');assert.equal(js.headers.get('cache-control'),'public, max-age=3600');assert.equal(js.headers.get('x-content-type-options'),'nosniff');const head=await worker.fetch(new Request(origin+'/',{method:'HEAD'}),env);assert.equal(head.status,200);assert.equal(await head.text(),'');const before=assetCalls;assert.equal((await get('/api')).status,404);assert.equal((await get('/api/nope')).status,401);assert.equal((await worker.fetch(new Request(origin+'/',{method:'POST'}),env)).status,405);assert.equal(assetCalls,before);const health=await get('/api/health');assert.equal(health.status,200);assert.equal(health.headers.get('cache-control'),'no-store');assert.match(health.headers.get('content-type'),/application\/json/);sqlite.close();});

test('name-only registration accepts Greek and English, never claims existing identity, rejects extra authentication fields',async()=>{const {sqlite,call,login}=await setup();sqlite.prepare('UPDATE players SET name=? WHERE id=?').run('Δοκιμή Όνομα','p0');const original=await login(0);const a=await call('login',{name:'  Δοκιμή Όνομα  '});eq(a,200);assert.equal(a.body.profile.displayName,'Δοκιμή Όνομα');assert.notEqual(a.body.profile.id,'p0');assert.match(a.cookie,/^__Host-sa_new_session=[a-f0-9]{64}$/);assert.match(a.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);assert.deepEqual(Object.keys(a.body),['profile']);const b=await call('login',{name:'Δοκιμή Όνομα'});eq(b,200);assert.notEqual(a.body.profile.id,b.body.profile.id);const c=await call('login',{name:'Test Name'});eq(c,200);assert.equal(c.body.profile.displayName,'Test Name');for(const payload of [{},{name:' '},{name:'a'.repeat(97)},{name:'Name',code:'x'},{code:'1'.padStart(64,'0')},{name:'Name',email:'x'},{name:'Name',password:'x'},{name:'Name',pin:'x'}])eq(await call('login',payload),400);const q=eq(await call('practice/new',{},a.cookie),200);eq(await call('practice/answer',{id:q.id,option:'a'},a.cookie),200);assert.equal(eq(await call('me',undefined,b.cookie),200).totals.attempts,0);eq(await call('practice/answer',{id:q.id,option:'a'},b.cookie),404);assert.equal(eq(await call('me',undefined,original),200).profile.id,'p0');const resumed=eq(await call('login',{name:'Δοκιμή Όνομα'},a.cookie),200);assert.equal(resumed.profile.id,a.body.profile.id);eq(await call('login',{name:'Other'},a.cookie),409);eq(await call('players',undefined,a.cookie),404);eq(await call('admin',undefined,a.cookie),404);eq(await call('logout',{},a.cookie),200);eq(await call('me',undefined,a.cookie),401);assert.equal(eq(await call('me',undefined,b.cookie),200).profile.id,b.body.profile.id);sqlite.close();});
test('registration admission shares the existing bounded daily activity table and leaves records untouched on rejection',async()=>{const {sqlite,call}=await setup();const day=new Date().toISOString().slice(0,10);for(let i=0;i<249;i++){const id='budget-fixture-'+i;sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').run(id,'Fixture',await hash(id));sqlite.prepare('INSERT INTO daily_budget VALUES(?,?,0)').run(id,day)}const before=sqlite.prepare('SELECT COUNT(*) n FROM players').get().n;const results=await Promise.all([call('login',{name:'One'}),call('login',{name:'Two'})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,429]);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM players').get().n,before+1);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM daily_budget WHERE day=?').get(day).n,250);const accepted=results.find(r=>r.status===200);eq(await call('me',undefined,accepted.cookie),200);sqlite.close();});

test('question DTO excludes nested private bank metadata in practice, exam and room snapshots',async()=>{
 const {sqlite,call,login}=await setup();
 try{
  const marker='SYNTHETIC_PRIVATE_METADATA';
  for(const row of sqlite.prepare('SELECT id,prompt,options FROM questions').all()){
   const prompt={...JSON.parse(row.prompt),answer:marker,privateNote:marker};
   const options=JSON.parse(row.options).map(o=>({...o,correct:o.id==='a',answer:marker,internal:{note:marker},text:{...o.text,privateNote:marker}}));
   sqlite.prepare('UPDATE questions SET prompt=?,options=? WHERE id=?').run(JSON.stringify(prompt),JSON.stringify(options),row.id);
  }
  const a=await login(0),b=await login(1),c=await login(2);
  const practice=eq(await call('practice/new',{},a),200);noKeys(practice.question);assert.ok(!JSON.stringify(practice).includes(marker));
  const result=eq(await call('practice/answer',{id:practice.id,option:'a'},a),200);assert.equal(result.attempt.points,120);
  const exam=eq(await call('exams/start',{},b),200);noKeys(exam.question);assert.ok(!JSON.stringify(exam).includes(marker));
  const room=eq(await call('rooms/create',{},c),200);
  const round=eq(await call(`rooms/${room.id}/advance`,{round:0},c),200);noKeys(round.question);assert.ok(!JSON.stringify(round).includes(marker));
  const again=eq(await call(`rooms/${room.id}`,undefined,c),200);assert.deepEqual(again.question,round.question);
 }finally{sqlite.close()}
});

test('approved multiple-answer and procedure-sequence formats grade on the server in all existing modes',async()=>{
 const {sqlite,call,login}=await setup();
 try{
  const setFormat=(kind,key)=>{for(const row of sqlite.prepare('SELECT id,prompt FROM questions').all()){const options=['a','b','c'].map(id=>({id,text:{el:id,en:id},correct:id!=='c'}));sqlite.prepare('UPDATE questions SET prompt=?,options=?,answer=? WHERE id=?').run(JSON.stringify({...JSON.parse(row.prompt),kind}),JSON.stringify(options),JSON.stringify(key),row.id)}};
  const a=await login(0),b=await login(1),c=await login(2);
  setFormat('multiple',['a','b']);
  const p=eq(await call('practice/new',{},a),200);assert.equal(p.question.kind,'multiple');assert.equal(Object.hasOwn(p.question,'answer'),false);assert.ok(p.question.options.every(o=>!Object.hasOwn(o,'correct')));
  for(const opt of ['a',['a','a'],['a','missing'],[],null])eq(await call('practice/answer',{id:p.id,option:opt},a),400);
  const correct=eq(await call('practice/answer',{id:p.id,option:['b','a']},a),200);assert.equal(correct.attempt.points,120);assert.deepEqual(correct.correctOptionIds,['a','b']);
  const retry=eq(await call('practice/answer',{id:p.id,option:['c']},a),200);assert.equal(retry.attempt.points,120);
  const wrong=eq(await call('practice/new',{},a),200);assert.equal(eq(await call('practice/answer',{id:wrong.id,option:['a']},a),200).attempt.points,0);
  const exam=eq(await call('exams/start',{},b),200);assert.equal(exam.question.kind,'multiple');
  let view=exam;for(let position=1;position<=5;position++){view=eq(await call(`exams/${exam.id}/answer`,{position,option:['b','a']},b),200);assert.equal(Object.hasOwn(view,'correctOptionIds'),false)}
  assert.equal(view.correct,5);assert.equal(view.points,600);
  setFormat('sequence',['c','a','b']);
  const seq=eq(await call('practice/new',{},a),200);assert.equal(seq.question.kind,'sequence');
  eq(await call('practice/answer',{id:seq.id,option:['c','a']},a),400);
  const seqWrong=eq(await call('practice/answer',{id:seq.id,option:['a','c','b']},a),200);assert.equal(seqWrong.attempt.points,0);assert.deepEqual(seqWrong.correctOptionIds,['c','a','b']);
  const seq2=eq(await call('practice/new',{},a),200);assert.equal(eq(await call('practice/answer',{id:seq2.id,option:['c','a','b']},a),200).attempt.points,120);
  const room=eq(await call('rooms/create',{},c),200);const r=eq(await call(`rooms/${room.id}/advance`,{round:0},c),200);assert.equal(r.question.kind,'sequence');
  eq(await call(`rooms/${room.id}/answer`,{round:1,option:['c','a']},c),400);
  assert.deepEqual(eq(await call(`rooms/${room.id}/answer`,{round:1,option:['c','a','b']},c),200),{accepted:true});
  assert.equal(sqlite.prepare('SELECT points FROM attempts WHERE room_id=?').get(room.id).points,120);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').get(room.id).n,1);
 }finally{sqlite.close()}
});

test('valid continuing browser sessions renew the same private profile without reviving expired or revoked sessions',async()=>{
 const {sqlite,call,login}=await setup();
 try{
  const a=await login(0),b=await login(1),sid=await hash(a.split('=')[1]);
  const initial=eq(await call('me',undefined,a),200);assert.equal(initial.profile.id,'p0');
  const q=eq(await call('practice/new',{},a),200);eq(await call('practice/answer',{id:q.id,option:'a'},a),200);
  const old=Date.now()+3600000;sqlite.prepare('UPDATE sessions SET expires=? WHERE id=?').run(old,sid);
  const responses=await Promise.all([call('me',undefined,a),call('me',undefined,a)]);
  for(const r of responses){const p=eq(r,200);assert.equal(p.profile.id,'p0');assert.equal(p.totals.xp,120);assert.equal(r.cookie,a);assert.match(r.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);}
  const expiration=sqlite.prepare('SELECT expires FROM sessions WHERE id=?').get(sid).expires;
  assert.ok(expiration>=Date.now()+86390000);assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM sessions WHERE player_id=?').get('p0').n,1);
  const subsequent=await call('me',undefined,a);eq(subsequent,200);assert.equal(subsequent.cookie,undefined);assert.equal(sqlite.prepare('SELECT expires FROM sessions WHERE id=?').get(sid).expires,expiration);
  const other=eq(await call('me',undefined,b),200);assert.equal(other.profile.id,'p1');assert.equal(other.totals.xp,0);
  sqlite.prepare('UPDATE sessions SET expires=0 WHERE id=?').run(sid);eq(await call('me',undefined,a),401);
  assert.equal(sqlite.prepare('SELECT expires FROM sessions WHERE id=?').get(sid).expires,0);
  const c=await login(0);eq(await call('logout',{},c),200);eq(await call('me',undefined,c),401);
  const d=await login(0);sqlite.prepare('UPDATE players SET active=0 WHERE id=?').run('p0');eq(await call('me',undefined,d),401);
 }finally{sqlite.close()}
});

test('single Greek or English first names create isolated sessions without roster or extra credentials',async()=>{const {sqlite,call}=await setup();try{const a=await call('login',{name:'  Δοκιμή  '});eq(a,200);assert.equal(a.body.profile.displayName,'Δοκιμή');const b=await call('login',{name:'Δοκιμή'});eq(b,200);assert.notEqual(a.body.profile.id,b.body.profile.id);const c=await call('login',{name:'Alex'});eq(c,200);assert.equal(c.body.profile.displayName,'Alex');const resumed=eq(await call('login',{name:'Δοκιμή'},a.cookie),200);assert.equal(resumed.profile.id,a.body.profile.id);const round=eq(await call('practice/new',{},a.cookie),200);eq(await call('practice/answer',{id:round.id,option:'a'},a.cookie),200);assert.equal(eq(await call('me',undefined,a.cookie),200).totals.attempts,1);assert.equal(eq(await call('me',undefined,b.cookie),200).totals.attempts,0);assert.equal(eq(await call('me',undefined,c.cookie),200).totals.attempts,0);}finally{sqlite.close();}});

test('daily admission count uses day-leading index and retains historical activity',async(t)=>{
 const {sqlite}=await setup();
 try{
  const player=sqlite.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)');
  const budget=sqlite.prepare('INSERT INTO daily_budget VALUES(?,?,?)');
  sqlite.exec('BEGIN');
  for(let i=0;i<250;i++){
   const id='indexed-budget-'+i;
   player.run(id,'Synthetic',id);
   for(let d=1;d<=28;d++)budget.run(id,'2026-11-'+String(d).padStart(2,'0'),d);
   if(i<25)budget.run(id,'2026-12-06',0);
  }
  sqlite.exec('COMMIT');
  const countSql='SELECT COUNT(*) n FROM (SELECT 1 FROM daily_budget WHERE day=? LIMIT 250)';
  const explain=()=>sqlite.prepare('EXPLAIN QUERY PLAN '+countSql).all('2026-12-06').map(x=>x.detail);
  const indexedPlan=explain();
  assert.ok(indexedPlan.some(x=>/SEARCH daily_budget USING COVERING INDEX daily_budget_day_player/.test(x)));
  assert.equal(sqlite.prepare(countSql).get('2026-12-06').n,25);
  assert.equal(sqlite.prepare(countSql).get('2026-11-01').n,250);
  const total=sqlite.prepare('SELECT COUNT(*) n FROM daily_budget').get().n;
  sqlite.exec('DROP INDEX daily_budget_day_player');
  const baselinePlan=explain();
  assert.equal(sqlite.prepare(countSql).get('2026-12-06').n,25);
  assert.equal(sqlite.prepare(countSql).get('2026-11-01').n,250);
  const migration=readFileSync(new URL('../migrations/0003_daily_budget_day.sql',import.meta.url),'utf8');
  sqlite.exec(migration);sqlite.exec(migration);
  assert.deepEqual(explain(),indexedPlan);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM daily_budget').get().n,total);
  t.diagnostic(JSON.stringify({dailyBudgetIndex:'PASS',syntheticRows:total,baselinePlan,indexedPlan,historyPreserved:true,identicalCounts:true}));
 }finally{sqlite.close()}
});

test('transactional room journal records ordered, idempotent and private-data-free mutations',async(t)=>{
 const {sqlite,call,login}=await setup();
 try{
  const a=await login(0),b=await login(1),outsider=await login(2);
  const room=eq(await call('rooms/create',{},a),200);assert.equal(room.revision,1);
  const id=room.id,events=()=>sqlite.prepare('SELECT revision,operation,kind,player_id,round,status FROM room_events WHERE room_id=? ORDER BY revision').all(id);
  assert.equal(eq(await call('rooms/join',{id},b),200).revision,2);
  assert.equal(eq(await call('rooms/join',{id},b),200).revision,2);
  eq(await call('rooms/'+id+'/advance',{round:0},outsider),404);
  assert.equal(events().length,2);
  assert.equal(eq(await call('rooms/'+id+'/advance',{round:0},a),200).revision,3);
  eq(await call('rooms/'+id+'/answer',{round:1,option:'not-valid'},a),400);
  assert.equal(events().length,3);
  // Inject a journal write failure. The accepted attempt and its event must roll back together.
  sqlite.exec("CREATE TRIGGER fail_event BEFORE INSERT ON room_events WHEN NEW.kind='answered' BEGIN SELECT RAISE(ABORT,'synthetic event failure'); END");
  eq(await call('rooms/'+id+'/answer',{round:1,option:'a'},a),503);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').get(id).n,0);
  assert.equal(events().length,3);sqlite.exec('DROP TRIGGER fail_event');
  await Promise.all([a,b,a,b].map(c=>call('rooms/'+id+'/answer',{round:1,option:'a'},c))).then(results=>results.forEach(r=>eq(r,200)));
  const view=eq(await call('rooms/'+id,undefined,a),200);assert.equal(view.revision,5);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').get(id).n,2);
  assert.deepEqual(events().map(e=>e.revision),[1,2,3,4,5]);
  assert.deepEqual(events().map(e=>e.kind),['membership','membership','round','answered','answered']);
  assert.ok(events().every(e=>Object.keys(e).sort().join(',')==='kind,operation,player_id,revision,round,status'));
  const other=eq(await call('rooms/create',{},outsider),200);assert.notEqual(other.id,id);assert.equal(other.revision,1);
  t.diagnostic(JSON.stringify({transactionalEventJournal:'PASS',rollbackAtomic:true,duplicateEventsPrevented:true,monotonicRevisions:true,roomIsolation:true,privateAnswerFieldsAbsent:true}));
 }finally{sqlite.close()}
});


test('AUTH-02 invalid and unauthenticated requests reject before D1 quota consumption',async()=>{
 let prepares=0;
 const env={DB:{prepare(){prepares++;throw new Error('D1 must not be accessed by rejected requests')}}};
 const send=async(path,init,expected)=>{const response=await worker.fetch(new Request(origin+'/api/'+path,init),env);assert.equal(response.status,expected,await response.text());assert.equal(prepares,0)};
 await send('health',{method:'PUT'},405);
 await send('login',{method:'POST',headers:{Origin:'https://other.invalid','Content-Type':'application/json'},body:'{}'},403);
 await send('login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{"name":""}'},400);
 await send('login',{method:'POST',headers:{Origin:origin,'Content-Type':'text/plain'},body:'{}'},415);
 await send('me',{},401);
 await send('me',{headers:{Cookie:'__Host-sa_new_session=invalid'}},401);
 await send('practice/new',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'},401);
 await send('logout',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'},401);
 // The deployment identity boundary still runs for a legitimate health or login request.
 assert.equal((await worker.fetch(new Request(origin+'/api/health'),env)).status,503);
 assert.equal(prepares,1);
 assert.equal((await worker.fetch(new Request(origin+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{"name":"Synthetic"}'}),env)).status,503);
 assert.equal(prepares,2);
});

test('optional recovery: same-name isolation, one-time exchange, revocation, origin and rate boundary',async()=>{
 const {sqlite,call}=await setup();
 try{
  const a=await call('login',{name:'Same'}),b=await call('login',{name:'Same'});
  eq(a,200);eq(b,200);assert.notEqual(a.body.profile.id,b.body.profile.id);
  eq(await call('recovery/issue',{}),401);
  const firstCode=eq(await call('recovery/issue',{},a.cookie),200).code;
  assert.match(firstCode,/^[a-f0-9]{64}$/);
  const code=eq(await call('recovery/issue',{},a.cookie),200).code;
  assert.notEqual(code,firstCode);
  assert.notEqual(sqlite.prepare('SELECT verifier FROM recovery_credentials WHERE player_id=?').get(a.body.profile.id).verifier,code);
  eq(await call('recovery/exchange',{code:firstCode}),401);
  eq(await call('recovery/exchange',{code},undefined,{Origin:'https://foreign.invalid'}),403);
  eq(await call('recovery/exchange',{code},b.cookie),409);
  const recovered=await Promise.all([call('recovery/exchange',{code}),call('recovery/exchange',{code})]);
  assert.deepEqual(recovered.map(r=>r.status).sort(),[200,401]);
  const winner=recovered.find(r=>r.status===200);assert.equal(winner.body.profile.id,a.body.profile.id);
  assert.match(winner.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);
  assert.equal(eq(await call('me',undefined,b.cookie),200).profile.id,b.body.profile.id);
  assert.equal(eq(await call('me',undefined,a.cookie),200).profile.id,a.body.profile.id);
  eq(await call('logout',{},a.cookie),200);eq(await call('me',undefined,a.cookie),401);
  eq(await call('me',undefined,winner.cookie),200);
  const revoke=eq(await call('recovery/issue',{},winner.cookie),200).code;
  eq(await call('recovery/revoke',{},winner.cookie),200);
  eq(await call('recovery/exchange',{code:revoke}),401);
  const minute=Math.floor(Date.now()/60000),day=Math.floor(Date.now()/86400000);
  const validAfterPressure=eq(await call('recovery/issue',{},winner.cookie),200).code;
  sqlite.prepare('UPDATE recovery_budget SET minute=?,day=?,minute_count=25,day_count=250 WHERE singleton=1').run(minute,day);
  eq(await call('recovery/exchange',{code:'a'.repeat(64)}),429);
  const valid=await call('recovery/exchange',{code:validAfterPressure});
  assert.equal(eq(valid,200).profile.id,a.body.profile.id);
  eq(await call('recovery/exchange',{code:validAfterPressure}),429);
  assert.equal(eq(await call('me',undefined,valid.cookie),200).profile.id,a.body.profile.id);
  assert.equal(eq(await call('me',undefined,b.cookie),200).profile.id,b.body.profile.id);
  eq(await call('login',{name:'Normal'}),200);
 }finally{sqlite.close()}
});

test('optional spaced practice preserves enabled question and exam boundaries',async()=>{
 const {sqlite,call,login}=await setup();
 try{
 const a=await login(0),t=Date.now()-8*86400000;
 sqlite.prepare("INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?,?)").run('old','p0','q0',null,null,'b',0,0,t);
 for(let i=1;i<=5;i++)sqlite.prepare("INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?,?)").run('recent'+i,'p0','q'+i,null,null,'a',1,120,t+i);
 const r=eq(await call('practice/new',{category:'synthetic',spaced:true},a),200);assert.equal(r.question.id,'q0');noKeys(r.question);
 eq(await call('practice/new',{review:true,spaced:true},a),400);
 eq(await call('exams/start',{},a),200);eq(await call('practice/new',{spaced:true},a),409);
 }finally{sqlite.close()}
});
