import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

// Local in-memory SQLite only. No Cloudflare bindings, credentials, or network.
const emergencySha='4538a10505de03dbdd7541fe577d45ba1d91e20d';
const legacyRoom='a'.repeat(24), managedMatch='b'.repeat(24);
const token='9'.repeat(64), now=Date.now();
const sql=new DatabaseSync(':memory:');
const text=p=>readFileSync(p,'utf8');
const moduleUri=content=>'data:text/javascript;base64,'+Buffer.from(content).toString('base64');
const gitBlob=p=>execFileSync('git',['show',emergencySha+':'+p],{encoding:'utf8'});
const emergencyCode=gitBlob('worker/index.mjs').replace(
 /from '\.\/(room-lifecycle\.mjs|lifetime-totals\.mjs)'/g,
 (_m,file)=>"from '"+moduleUri(gitBlob('worker/'+file))+"'"
);
const {default:legacy}=await import(moduleUri(emergencyCode));
const wrap=(query,params=[])=>({
 bind:(...values)=>wrap(query,values),
 first:()=>sql.prepare(query).get(...params)??null,
 all:()=>({results:sql.prepare(query).all(...params)}),
 run:()=>({meta:{changes:Number(sql.prepare(query).run(...params).changes)}})
});
const tx=fn=>{sql.exec('BEGIN IMMEDIATE');try{const v=fn();sql.exec('COMMIT');return v;}catch(e){sql.exec('ROLLBACK');throw e;}};
const env={DB:{prepare:wrap,batch:async stmts=>tx(()=>stmts.map(stmt=>stmt.run()))}};
const catalog=()=>sql.prepare("SELECT name,type,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
const rows=table=>sql.prepare('SELECT * FROM "'+table.replaceAll('"','""')+'"').all().map(row=>JSON.stringify(row)).sort();
const manifest=entries=>Object.fromEntries(entries.filter(x=>x.type==='table').map(({name})=>[name,rows(name)]));
async function getLegacyRoom(id){
 const res=await legacy.fetch(new Request('https://station-arena.test/api/rooms/'+id,{headers:{Cookie:'__Host-sa_new_session='+token}}),env);
 assert.equal(res.status,200);
 const {serverNow,...state}=await res.json();
 assert.ok(Number.isSafeInteger(serverNow));
 return state;
}
try{
 sql.exec('PRAGMA foreign_keys=ON');
 for(const path of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())sql.exec(text('migrations/'+path));
 sql.exec("INSERT INTO players(id,name,token_hash) VALUES('host','Synthetic Host','host-test'),('guest','Synthetic Guest','guest-test')");
 sql.prepare('INSERT INTO sessions VALUES(?,?,?)').run(createHash('sha256').update(token).digest('hex'),'host',now+3600000);
 sql.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').run('question-test','synthetic',1,JSON.stringify({en:'Synthetic',el:'Synthetic'}),JSON.stringify([{id:'a',text:{en:'A',el:'A'}},{id:'b',text:{en:'B',el:'B'}}]),'a','{}','SYNTHETIC',1);
 sql.prepare("INSERT INTO rooms(id,host,created,status,round) VALUES(?,'host',?,'finished',1)").run(legacyRoom,now-30000);
 sql.prepare("INSERT INTO members VALUES(?,'host'),(?,'guest')").run(legacyRoom,legacyRoom);
 sql.prepare("INSERT INTO attempts VALUES('historical-test','host','question-test',?,1,'a',1,120,?)").run(legacyRoom,now-20000);
 const baseline=catalog(), data=manifest(baseline), before=await getLegacyRoom(legacyRoom);
 const migration=text('deployment/arena-match-model.candidate.sql');
 assert.throws(()=>tx(()=>{sql.exec(migration);throw Error('rehearsed interruption before commit');}),/rehearsed interruption/);
 assert.deepEqual(catalog(),baseline);assert.deepEqual(manifest(baseline),data);
 tx(()=>sql.exec(migration));
 const extended=catalog();
 assert.ok(extended.some(x=>x.name==='arena_match_round_lifecycle'));
 assert.deepEqual(extended.filter(x=>baseline.some(y=>y.name===x.name)),baseline);
 assert.deepEqual(manifest(baseline),data);
 assert.deepEqual(await getLegacyRoom(legacyRoom),before);
 // A duplicated or partially attempted migration must not damage either schema.
 assert.throws(()=>tx(()=>sql.exec(migration)),/already exists/);
 assert.deepEqual(catalog(),extended);assert.deepEqual(manifest(baseline),data);

 // After activation, a legacy-shaped projection is visible to emergency code.
 // A safe rollback must preserve its managed semantics, not just leave every table readable.
 tx(()=>{
  sql.prepare("INSERT INTO arena_lobbies(code,legacy_room_id,owner_id) VALUES(?,?,'host')").run(legacyRoom,legacyRoom);
  sql.prepare("INSERT INTO arena_matches VALUES(?,?,1,'finished',5)").run(legacyRoom,legacyRoom);
  sql.prepare("INSERT INTO rooms(id,host,created,status,round,deadline,question_id) VALUES(?,'host',?,'active',1,?,'question-test')").run(managedMatch,now,now-1);
  sql.prepare('INSERT INTO arena_matches VALUES(?,?,2,?,5)').run(managedMatch,legacyRoom,'playing');
  sql.prepare("INSERT INTO arena_match_round_lifecycle(match_id,round,generation,phase) VALUES(?,1,1,'paused')").run(managedMatch);
  sql.prepare("INSERT INTO members VALUES(?,'host'),(?,'guest')").run(managedMatch,managedMatch);
 });
 const afterActivation=await getLegacyRoom(managedMatch);
 assert.equal(afterActivation.status,'active');
 assert.equal(Object.hasOwn(afterActivation,'phase'),false);
 assert.deepEqual(await getLegacyRoom(legacyRoom),before);
 assert.deepEqual(sql.prepare('SELECT * FROM attempts WHERE id=?').all('historical-test').map(row=>JSON.stringify(row)),data.attempts);
 assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
 console.log(JSON.stringify({isolated:'node:sqlite :memory:',source:emergencySha,additive:'PASS',interruptedDdlRollback:'PASS',legacyReadCompatibility:'PASS',historicalScorePreserved:'PASS',postActivationEmergencyRollback:'BLOCKED_MANAGED_PROJECTION_VISIBLE_WITHOUT_PHASE',providerWrites:0}));
}finally{sql.close();}
