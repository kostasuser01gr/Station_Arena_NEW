import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {migrationStatements} from './v7-migrations.mjs';

const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const scratch=mkdtempSync(join(tmpdir(),'arena-managed-rollback-'));
const database=randomUUID(),base='http://station-arena.test';
const files=readdirSync('worker').filter(p=>p.endsWith('.mjs')).sort().map(p=>'worker/'+p);
const preview=process.env.SA_ARENA_TEST_PREVIEW_LOOPBACK==='1';
const options=rollback=>{
 const entry=preview
  ?(rollback?'worker/arena-preview-rollback-gateway.mjs':'worker/arena-preview-gateway.mjs')
  :(rollback?'integration/arena-rollback-fixture.mjs':'integration/arena-model-fixture.mjs');
 return convertV4MiniflareOptions({
  // The simulator registers the class under an unused alias. The Preview
  // adapter uses the real Workerd ctx.exports in the Worker and the DO.
  modules:[entry,...files.filter(p=>p!==entry)].map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),
  modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',
  bindings:{SA_ARENA_MODEL:preview?'1':rollback?'0':'1'},d1Databases:{DB:database},d1Persist:join(scratch,'d1'),
  durableObjects:{[preview?'SIMULATOR_EXPORT_REGISTRATION':'ROOM_EVENTS']:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:join(scratch,'do')
 });
};
const mf=new Miniflare(options(false));
const cookieHeader=cookie=>cookie?{Cookie:cookie}:{};
async function call(path,payload,cookie,status=200){
 const p=payload!==undefined,headers={...(p?{Origin:base,'Content-Type':'application/json'}:{}),...cookieHeader(cookie)};
 const r=await mf.dispatchFetch(base+'/api/'+path,{method:p?'POST':'GET',headers,body:p?JSON.stringify(payload):undefined});
 const data=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(data));return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
const run=(db,q,...args)=>db.prepare(q).bind(...args).run();
const tables=['rooms','members','room_rounds','attempts','room_events','arena_lobbies','arena_lobby_members','arena_lobby_presence','arena_matches','arena_match_round_lifecycle','arena_match_operations','arena_match_round_operations'];
const snapshot=async db=>Object.fromEntries(await Promise.all(tables.map(async table=>[table,(await db.prepare(`SELECT * FROM ${table}`).all()).results.map(r=>JSON.stringify(r)).sort()])));
const room='a'.repeat(24),root='v8/arena-lobbies/'+room;
let ws;
try{
 let db=await mf.getD1Database('DB');
 for(const path of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())await db.batch(migrationStatements(readFileSync('migrations/'+path,'utf8')).map(s=>db.prepare(s)));
 for(const name of ['arena-match-model','arena-managed-write-fence'])await db.batch(migrationStatements(readFileSync('deployment/'+name+'.candidate.sql','utf8')).map(s=>db.prepare(s)));
 for(let i=0;i<3;i++)await run(db,'INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)','q'+i,'synthetic',1,JSON.stringify({en:'Synthetic',el:'Synthetic'}),JSON.stringify([{id:'a',text:{en:'A',el:'A'}},{id:'b',text:{en:'B',el:'B'}}]),'a','{}','SYNTHETIC',1);
 const register=async name=>call('login',{name},(await call('register/prepare',{})).cookie);
 const owner=await register('Κώστας'),guest=await register('Νίκος'),outsider=await register('Μάνος');
 const p=owner.data.profile.id,g=guest.data.profile.id,now=Date.now();
 if(preview)assert.equal((await db.prepare("SELECT classification FROM participant_provenance WHERE player_id=?").bind(p).first()).classification,'test');
 await run(db,"INSERT INTO rooms(id,host,created,status,round) VALUES(?,?,?,'finished',1)",room,p,now-30000);
 await run(db,'INSERT INTO members(room_id,player_id) VALUES(?,?),(?,?)',room,p,room,g);
 await run(db,'INSERT INTO attempts(id,player_id,question_id,room_id,round,answer,correct,points,created) VALUES(?,?,?,?,?,?,?,?,?)','original-score',p,'q0',room,1,'a',1,120,now-25000);
 const a=(await call(root+'/adopt',{},owner.cookie)).data;
 for(const who of [owner,guest]){
  await call(root+'/presence',{},who.cookie);await call(root+'/ready',{epoch:a.readyEpoch},who.cookie);
 }
 const m=(await call(root+'/rematch',{revision:a.revision,operationId:randomUUID()},owner.cookie)).data;
 const prefix='rooms/'+m.matchId;
 const advance=(action,round,generation,cookie=owner.cookie,status=200)=>
  call(root+'/round',{operationId:randomUUID(),matchId:m.matchId,action,round,generation},cookie,status);
 await advance('open',0,0);
 await call(prefix+'/answer',{round:1,generation:1,option:'a'},guest.cookie);
 async function expire(db,round){
  await run(db,'UPDATE arena_match_round_lifecycle SET deadline=? WHERE match_id=? AND round=?',Date.now()-1,m.matchId,round);
  await run(db,'UPDATE rooms SET deadline=? WHERE id=?',Date.now()-1,m.matchId);
 }
 await expire(db,1);
 assert.equal((await advance('deadline',1,1,guest.cookie)).data.phase,'review');
 assert.equal((await advance('next',1,1)).data.round,2);
 await expire(db,2);
 const before=await snapshot(db);
 assert.ok(before.attempts.some(r=>r.includes(m.matchId)));
 // Freeze on the authoritative write path before changing provider traffic. A previous Worker
 // that already received an action still cannot persist it after this conditional D1 commit.
 const freeze=(await db.prepare("UPDATE arena_write_fence SET frozen=1,epoch=epoch+1 WHERE singleton=1 AND frozen=0 AND epoch=0 RETURNING epoch").first());
 assert.equal(freeze.epoch,1);
 await advance('deadline',2,1,guest.cookie,503);
 await assert.rejects(db.batch([db.prepare("UPDATE questions SET difficulty=2 WHERE id='q0'"),
  db.prepare("UPDATE rooms SET status='finished' WHERE id=?").bind(m.matchId)]),/SA_MULTIPLAYER_WRITE_FROZEN/);
 assert.equal((await db.prepare("SELECT difficulty FROM questions WHERE id='q0'").first()).difficulty,1);
 assert.deepEqual(await snapshot(db),before);

 // Same D1 database and DO namespace, different Worker bundle. Intentionally omit model
 // opt-in from the legacy fixture environment. The Preview adapter always requires its own setup.
 await mf.setOptions(options(true));
 db=await mf.getD1Database('DB');
 const frozen=(await call(root,undefined,guest.cookie)).data;
 assert.equal(frozen.code,room);assert.equal(frozen.matchId,m.matchId);
 assert.equal(frozen.round,2);assert.equal(frozen.generation,1);assert.equal(frozen.phase,'open');
 await call(root,undefined,outsider.cookie,404);
 await call(root,undefined,null,401);
 assert.equal((await call('v8/arena-lobbies-capability',undefined,guest.cookie)).data.enabled,true);
 assert.equal((await call('me',undefined,guest.cookie)).data.profile.id,g);
 assert.ok((await call('practice/new',{operationId:randomUUID()},outsider.cookie)).data.id);
 const denied=await mf.dispatchFetch(base+'/api/'+prefix+'/events',{headers:{Origin:base,Upgrade:'websocket',...cookieHeader(outsider.cookie)}});
 assert.equal(denied.status,404);
 // Same-origin authenticated participant can still reconnect and receive an authorized view.
 const upgrade=await mf.dispatchFetch(base+'/api/'+prefix+'/events',{headers:{Origin:base,Upgrade:'websocket',...cookieHeader(guest.cookie)}});
 assert.equal(upgrade.status,101);ws=upgrade.webSocket;
 const firstEvent=new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Rollback read-only WebSocket did not send a snapshot')),2000);
  ws.addEventListener('message',e=>{clearTimeout(timer);resolve(JSON.parse(e.data));},{once:true});
 });
 ws.accept();
 const event=await firstEvent;assert.equal(event.kind,'snapshot');assert.equal(event.room,m.matchId);
 for(const [path,payload] of [
  ['rooms/create',{}],['rooms/join',{id:m.matchId}],[prefix+'/advance',{round:2}],
  [prefix+'/answer',{round:2,generation:1,option:'a'}],[root+'/ready',{epoch:frozen.readyEpoch}],
  [root+'/adopt',{}],[root+'/join',{}],[root+'/presence',{}],[root+'/rematch',{revision:frozen.revision,operationId:randomUUID()}]
 ]){
  assert.equal((await call(path,payload,guest.cookie,503)).data.code,'MULTIPLAYER_READ_ONLY');
 }
 assert.equal((await advance('deadline',2,1,guest.cookie,503)).data.code,'MULTIPLAYER_READ_ONLY');
 assert.equal((await call(root,undefined,guest.cookie)).data.phase,'open');
 assert.deepEqual(await snapshot(db),before);
 assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()).results,[]);
 ws.close();ws=null;

 await mf.setOptions(options(false));
 db=await mf.getD1Database('DB');
 // Returning traffic to the active artifact does not lift the database fence. Reopen only
 // after independent provider readback / authorization with the exact expected fence epoch.
 await advance('deadline',2,1,guest.cookie,503);
 assert.deepEqual(await snapshot(db),before);
 const release=await db.prepare("UPDATE arena_write_fence SET frozen=0,epoch=epoch+1 WHERE singleton=1 AND frozen=1 AND epoch=1 RETURNING epoch").first();
 assert.equal(release.epoch,2);
 assert.equal((await advance('deadline',2,1,guest.cookie)).data.phase,'paused');
 const paused=(await call(root,undefined,owner.cookie)).data;
 for(const who of [owner,guest]){
  await call(root+'/presence',{},who.cookie);await call(root+'/ready',{epoch:paused.readyEpoch},who.cookie);
 }
 const resumed=(await advance('resume',2,1)).data;
 assert.equal(resumed.round,2);assert.equal(resumed.generation,2);
 assert.deepEqual((await snapshot(db)).attempts,before.attempts);
 assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()).results,[]);
 console.log(JSON.stringify({result:'PASS',scenario:'managed-aware-worker-rollback-and-recovery',previewLoopback:preview,multiplayerWritesFrozen:true,previousWriterFenced:true,wholeBatchRollback:true,managedStateAndScoresPreserved:true,participantIsolation:true,reconnect:true,sameRoundResumed:true,production:false}));
}finally{ws?.close();await mf.dispose();rmSync(scratch,{recursive:true,force:true});}
