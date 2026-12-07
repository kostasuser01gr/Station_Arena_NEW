import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {migrationStatements} from './v7-migrations.mjs';
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const files=['integration/arena-model-fixture.mjs',...readdirSync('worker').filter(p=>p.endsWith('.mjs')).map(p=>'worker/'+p)];
const mf=new Miniflare(convertV4MiniflareOptions({modules:files.map(path=>({type:'ESModule',path:resolve(path),contents:readFileSync(path,'utf8')})),modulesRoot:resolve('.'),compatibilityDate:'2026-07-30',bindings:{SA_ARENA_MODEL:'1'},d1Databases:{DB:randomUUID()},d1Persist:false,durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}},durableObjectsPersist:false}));
const base='http://station-arena.test',sockets=[];
async function waitFor(test){for(let i=0;i<120;i++){if(test())return;await new Promise(r=>setTimeout(r,25));}assert.fail('Managed WebSocket convergence timed out');}
async function call(path,payload,cookie,status=200){
 const p=payload!==undefined,headers={...(p?{Origin:base,'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})};
 const r=await mf.dispatchFetch(base+'/api/'+path,{method:p?'POST':'GET',headers,body:p?JSON.stringify(payload):undefined});
 const data=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(data));return {data,cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
try{
 const db=await mf.getD1Database('DB'),run=(sql,...args)=>db.prepare(sql).bind(...args).run();
 for(const path of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())await db.batch(migrationStatements(readFileSync('migrations/'+path,'utf8')).map(s=>db.prepare(s)));
 await db.batch(migrationStatements(readFileSync('deployment/arena-match-model.candidate.sql','utf8')).map(s=>db.prepare(s)));
 for(let i=0;i<8;i++)await run('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)','q'+i,'synthetic',1,JSON.stringify({en:'Synthetic',el:'Synthetic'}),JSON.stringify([{id:'a',text:{en:'A',el:'A'}},{id:'b',text:{en:'B',el:'B'}}]),'a',JSON.stringify({en:'Synthetic',el:'Synthetic'}),'SYNTHETIC',1);
 const register=async name=>(await call('login',{name},(await call('register/prepare',{})).cookie));
 const owner=await register('Κώστας'),guest=await register('Νίκος'),outsider=await register('Μάνος');
 const p=owner.data.profile.id,g=guest.data.profile.id,code='a'.repeat(24);
 await run("INSERT INTO rooms(id,host,created,status,round) VALUES(?,?,?,'finished',5)",code,p,Date.now()-40000);
 await run('INSERT INTO members(room_id,player_id) VALUES(?,?),(?,?)',code,p,code,g);
 await run('INSERT INTO attempts(id,player_id,question_id,room_id,round,answer,correct,points,created) VALUES(?,?,?,?,?,?,?,?,?)','original-score',p,'q0',code,1,'a',1,120,Date.now()-40000);
 const old=(await db.prepare("SELECT * FROM attempts WHERE id='original-score'").all()).results;
 const root='v8/arena-lobbies/'+code;
 await call(root,undefined,null,401);
 await call(root+'/adopt',{},outsider.cookie,404);
 await call(root,undefined,outsider.cookie,404);
 const a=(await call(root+'/adopt',{},owner.cookie)).data;
 assert.equal(a.code,code);assert.equal(a.memberCount,2);assert.equal(a.matchId,null);
 const cohort=[owner,guest,outsider];
 for(let batch=0;batch<6;batch++){
  const size=Math.min(4,22-batch*4);
  cohort.push(...await Promise.all(Array.from({length:size},()=>register('Δοκιμή'))));
 }
 await Promise.all(cohort.slice(2).map(x=>call(root+'/join',{},x.cookie)));
 const populated=(await call(root,undefined,owner.cookie)).data;
 assert.equal(populated.memberCount,25);
 const op={revision:populated.revision,operationId:randomUUID()};
 await call(root+'/rematch',op,owner.cookie,409);
 await Promise.all(cohort.map(x=>call(root+'/presence',{},x.cookie)));
 await Promise.all(cohort.map(x=>call(root+'/ready',{epoch:a.readyEpoch},x.cookie)));
 const m=(await call(root+'/rematch',op,owner.cookie)).data;
 assert.notEqual(m.matchId,code);
 assert.equal((await call(root+'/rematch',op,owner.cookie)).data.matchId,m.matchId);
 const prefix='rooms/'+m.matchId;
 await call(prefix+'/advance',{round:0},owner.cookie,409);
 await call('rooms/join',{id:m.matchId},guest.cookie,404);
 const advance=(action,round,generation,cookie=owner.cookie,operationId=randomUUID(),status=200)=>
  call(root+'/round',{operationId,matchId:m.matchId,action,round,generation},cookie,status);
 let socketFailure;
 async function connect(who){
  const upgrade=await mf.dispatchFetch(base+'/api/'+prefix+'/events',{headers:{Origin:base,Upgrade:'websocket',Cookie:who.cookie}});
  assert.equal(upgrade.status,101);const socket=upgrade.webSocket;
  const entry={socket,revision:0,ready:false,closed:false};sockets.push(entry);
  socket.addEventListener('close',()=>{entry.closed=true;});
  socket.addEventListener('message',e=>{
   try{
    const frame=JSON.parse(e.data);assert.equal(frame.room,m.matchId);
    if(frame.kind==='snapshot'){assert.equal(frame.snapshot.players.length,25);entry.ready=true;}
    else {assert.equal(frame.kind,'events');for(const event of frame.events)assert.equal(Object.hasOwn(event,'answer'),false);}
    entry.revision=Math.max(entry.revision,frame.kind==='snapshot'?frame.revision:frame.events.at(-1)?.revision??0);
   }catch(e){socketFailure=e;}
  });socket.accept();return entry;
 }
 const online=await Promise.all(cohort.map(connect));
 await waitFor(()=>socketFailure||online.every(x=>x.ready&&!x.closed));if(socketFailure)throw socketFailure;
 const opened=(await advance('open',0,0)).data;
 assert.equal(opened.round,1);assert.equal(opened.generation,1);
 const latest=(await db.prepare('SELECT MAX(revision) n FROM room_events WHERE room_id=?').bind(m.matchId).first()).n;
 assert.ok(latest>=1);
 await waitFor(()=>socketFailure||online.every(x=>x.revision>=latest&&!x.closed));if(socketFailure)throw socketFailure;
 online[24].socket.close();online[24]=await connect(cohort[24]);
 await waitFor(()=>socketFailure||(online[24].ready&&online[24].revision>=latest));if(socketFailure)throw socketFailure;
 assert.equal((await call(root,undefined,cohort[24].cookie)).data.matchId,m.matchId);
 await call(prefix+'/answer',{round:1,generation:0,option:'a'},guest.cookie,409);
 await call(prefix+'/answer',{round:1,generation:1,option:'a'},guest.cookie);
 await call(prefix+'/answer',{round:1,generation:1,option:'a'},guest.cookie);
 await run('UPDATE rooms SET deadline=? WHERE id=?',Date.now()-1000,m.matchId);
 await run('UPDATE arena_match_round_lifecycle SET deadline=? WHERE match_id=? AND round=1',Date.now()-1000,m.matchId);
 const reviewed=(await advance('deadline',1,1,guest.cookie)).data;
 assert.equal(reviewed.phase,'review');
 const next=(await advance('next',1,1)).data;
 assert.equal(next.round,2);
 await run('UPDATE rooms SET deadline=? WHERE id=?',Date.now()-1000,m.matchId);
 await run('UPDATE arena_match_round_lifecycle SET deadline=? WHERE match_id=? AND round=2',Date.now()-1000,m.matchId);
 const paused=(await advance('deadline',2,1,guest.cookie)).data;
 assert.equal(paused.phase,'paused');
 await advance('next',2,1,owner.cookie,randomUUID(),409);
 await call(root+'/presence',{},owner.cookie);await call(root+'/presence',{},guest.cookie);
 await call(root+'/ready',{epoch:paused.readyEpoch},owner.cookie);
 await call(root+'/ready',{epoch:paused.readyEpoch},guest.cookie);
 const again=(await advance('resume',2,1)).data;
 assert.equal(again.round,2);assert.equal(again.generation,2);
 await call(prefix+'/answer',{round:2,generation:1,option:'a'},guest.cookie,409);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM attempts WHERE room_id=?').bind(m.matchId).first()).n,1);
 assert.deepEqual((await db.prepare("SELECT * FROM attempts WHERE id='original-score'").all()).results,old);
 assert.equal((await db.prepare('SELECT status FROM rooms WHERE id=?').bind(code).first()).status,'finished');
 assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 console.log(JSON.stringify({result:'PASS',scenario:'managed-room-match-round-worker',authorization:true,idempotentScoring:true,stableCode:true,managedSimultaneousSockets:25,managedReconnect:true,emptyRoundPause:true,staleGenerationDenied:true,historyUnchanged:true,production:false}));
}finally{for(const entry of sockets){if(entry.socket.readyState===1)entry.socket.close();}await mf.dispose()}
