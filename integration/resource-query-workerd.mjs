import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {hash,snapshot} from '../worker/index.mjs';
import {v8Personal} from '../worker/v8-personal.mjs';
import {v8Team} from '../worker/v8-team.mjs';
import {migrationStatements} from './v7-migrations.mjs';
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:'export default {fetch:()=>new Response(null)}',compatibilityDate:'2026-07-30',d1Databases:{DB:randomUUID()},d1Persist:false}));
const plan={};
const mode=t=>Math.floor(t/2)+10000;
const id=x=>x.toString(16).padStart(32,'0');
const oldSnapshot=`SELECT r.id room_id,r.host,r.status,r.round,r.deadline,r.created,
 COALESCE((SELECT MAX(e.revision) FROM room_events e WHERE e.room_id=r.id),0) revision,
 p.id player_id,p.name,COALESCE(SUM(CASE WHEN a.round<r.round OR r.status='finished' THEN a.points ELSE 0 END),0) points,
 MAX(CASE WHEN a.round=r.round THEN 1 ELSE 0 END) answered,
 q.id question_id,q.category,q.difficulty,q.prompt,q.options
 FROM rooms r JOIN members viewer ON viewer.room_id=r.id AND viewer.player_id=?
 JOIN members m ON m.room_id=r.id JOIN players p ON p.id=m.player_id
 LEFT JOIN attempts a ON a.room_id=m.room_id AND a.player_id=m.player_id
 LEFT JOIN questions q ON q.id=r.question_id AND q.enabled=1 AND r.status='active'
 WHERE r.id=? GROUP BY p.id ORDER BY points DESC,p.id`;
const variants={
 snapshot:[()=>oldSnapshot,a=>a],
 history:[s=>s.replace(' AND (a.created,a.id)<(?,?)',' AND (a.created<? OR (a.created=? AND a.id<?))'),a=>[a[0],a[1],...a.slice(1)]],
 team:[s=>s.replace(' AND (i.created_at,i.id)<(?,?)',' AND (i.created_at<? OR (i.created_at=? AND i.id<?))'),a=>[a[0],a[1],...a.slice(1)]],
};
function distribution(values){
 const sorted=[...values].sort((a,b)=>a-b),n=sorted.length;
 if(!n)return null;
 return {samples:n,median:(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2,
  p95:sorted[Math.ceil(n*0.95)-1],worst:sorted.at(-1)};
}
function metered(db,kind,before){
 const stats={read:0,written:0,calls:0,sqlMs:[],executeMs:[]};
 return {stats,db:{prepare(sql){
  const [rewrite,args]=variants[kind];
  const target=sql.includes(kind==='snapshot'?'WITH score AS MATERIALIZED':kind==='history'?'(a.created,a.id)':'(i.created_at,i.id)');
  async function run(bind){
   const statement=(before&&target?rewrite(sql):sql);const bindings=before&&target?args(bind):bind;
   const side=before?'before':'after';
   if(target&&!plan[kind+'-'+side]){
    plan[kind+'-'+side]=(await db.prepare('EXPLAIN QUERY PLAN '+statement).bind(...bindings).all()).results.map(x=>x.detail);
   }
   const started=performance.now();
   const r=await db.prepare(statement).bind(...bindings).all();
   stats.executeMs.push(performance.now()-started);
   if(Number.isFinite(r?.meta?.timings?.sql_duration_ms))stats.sqlMs.push(r.meta.timings.sql_duration_ms);
   assert.ok(Number.isFinite(r.meta.rows_read)&&Number.isFinite(r.meta.rows_written));
   stats.read+=r.meta.rows_read;stats.written+=r.meta.rows_written;stats.calls++;
   return r;
  }
  return {bind:(...a)=>({all:()=>run(a),first:async()=>((await run(a)).results[0]??null)})};
 }}};
}
const view=({serverNow,observedAt,...x})=>x;
const room='a'.repeat(24),stamp=Date.now();
try{
 const db=await mf.getD1Database('DB'), q=(sql,...args)=>db.prepare(sql).bind(...args), N=25;
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())await db.batch(migrationStatements(readFileSync('migrations/'+name,'utf8')).map(s=>db.prepare(s)));
 const users=Array.from({length:N},(_,i)=>({id:'player-'+i,token:(i+1).toString(16).padStart(64,'0')}));
 for(const u of users){
  await db.batch([q('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)',u.id,'Synthetic '+u.id,u.id),
   q('INSERT INTO sessions VALUES(?,?,?)',await hash(u.token),u.id,stamp+3600000),
   q("INSERT INTO participant_provenance VALUES(?,'test','synthetic',?)",u.id,stamp),
   q("INSERT INTO v8_participant_registry VALUES(?,'active','member',?,?,?)",u.id,stamp,stamp,'sa-v82:open-name:v1')]);
 }
 await q('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)','q','synthetic',1,JSON.stringify({en:'Synthetic',el:'Synthetic'}),JSON.stringify([{id:'a',text:{en:'A',el:'A'}},{id:'b',text:{en:'B',el:'B'}}]),'a',JSON.stringify({en:'Synthetic',el:'Synthetic'}),'SYNTHETIC',1).run();
 await q("INSERT INTO rooms(id,host,status,round,question_id,deadline,created) VALUES(?,?,'active',2,'q',?,?)",room,users[0].id,stamp+3600000,stamp).run();
 for(const u of users)for(let k=0;k<6;k++){
  const pending=Array.from({length:70},(_,i)=>q('INSERT INTO attempts(id,player_id,question_id,answer,correct,points,created) VALUES(?,?,?,\'a\',1,120,?)',u.id+':'+id(k*70+i),u.id,'q',mode(k*70+i)));
  if(k===0){pending.push(q('INSERT INTO members VALUES(?,?)',room,u.id));
   if(u!==users[N-1])pending.push(q("INSERT INTO attempts(id,player_id,question_id,room_id,round,answer,correct,points,created) VALUES(?,?,'q',?,1,'a',1,120,?)",u.id+':match',u.id,room,stamp));}
  await db.batch(pending);
 }
 for(let k=0;k<6;k++)await db.batch(Array.from({length:70},(_,i)=>{
  const n=k*70+i;
  return q("INSERT INTO v8_team_items(id,audience,kind,title,description,target,creator_id,create_hash,created_at) VALUES(?,'test','goal','Synthetic','Synthetic',2,?,?,?)",id(n),users[0].id,'b'.repeat(64),mode(n));
 }));
 const origin='https://station-arena.synthetic';
 async function lookup(kind,env,u,n){
  if(kind==='snapshot')return snapshot(env.DB,room,u);
  const c=encodeURIComponent(JSON.stringify([mode(n),kind==='history'?u.id+':'+id(n):id(n)]));
  const path=kind==='history'?'/api/v8/history':'/api/v8/team';
  const req=new Request(origin+path+'?cursor='+c+'&limit=20',{headers:{Cookie:'__Host-sa_new_session='+u.token}});
  const r=await (kind==='history'?v8Personal(req,env):v8Team(req,env,'sa-v82:open-name:v1'));
  assert.equal(r.status,200);return r.json();
 }
 const runs=[];
 const sum=values=>values.reduce((a,b)=>a+b,0);
 const total=(list,property)=>sum(list.map(x=>x[property]));
 const compact=s=>({read:s.read,written:s.written,calls:s.calls,
   sql:distribution(s.sqlMs),bindingElapsed:distribution(s.executeMs)});
 const storage=async()=>{
  const size=(await db.prepare('SELECT 1').all()).meta?.size_after;
  return Number.isFinite(size)?size:null;
 };
 const beforeBytes=await storage();
 for(let pair=0;pair<5;pair++){
  for(const n of [20,130,300]){
   for(const kind of ['snapshot','history','team']){
    const a=metered(db,kind,true),b=metered(db,kind,false);
    const get=target=>Promise.all(users.map(u=>lookup(kind,{DB:target.db},u,n)));
    const aFirst=(pair%2===0);
    const x=aFirst?await get(a):await get(b),y=aFirst?await get(b):await get(a);
    assert.deepEqual(x.map(view),y.map(view));
    assert.equal(a.stats.calls,b.stats.calls);assert.equal(a.stats.written+b.stats.written,0);
    assert.ok(b.stats.read<a.stats.read,JSON.stringify({kind,n,before:a.stats.read,after:b.stats.read}));
    runs.push({pair,kind,cursor:n,before:compact(a.stats),after:compact(b.stats)});
   }
  }
 }
 const afterBytes=await storage();
 assert.equal(afterBytes,beforeBytes);
 const summarize=side=>{
  const pairs=[0,1,2,3,4].map(pair=>runs.filter(r=>r.pair===pair).map(r=>r[side]));
  return Object.fromEntries(['read','written','calls'].map(k=>[k,distribution(pairs.map(xs=>total(xs,k)))]));
 };
 const paired={before:summarize('before'),after:summarize('after')};
 for(const before of [true,false]){
  const m=metered(db,'snapshot',before);await assert.rejects(snapshot(m.db,room,{id:'outsider'}),e=>e.status===404);
  assert.equal((await snapshot(m.db,room,users[0])).players.find(x=>x.id===users[N-1].id).points,0);
 }
 await q("UPDATE rooms SET status='finished' WHERE id=?",room).run();
 const compare=async flag=>snapshot(metered(db,'snapshot',flag).db,room,users[0]);
 assert.deepEqual(view(await compare(true)),view(await compare(false)));
 console.log(JSON.stringify({result:'PASS',clients:users.length,pairCount:5,production:false,paired,storageBytes:{before:beforeBytes,after:afterBytes},runs,plan}));
}finally{await mf.dispose();}
