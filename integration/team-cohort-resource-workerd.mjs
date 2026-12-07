import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdirSync,readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {hash} from '../worker/index.mjs';
import {v8Team} from '../worker/v8-team.mjs';
import {migrationStatements} from './v7-migrations.mjs';
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:'export default {fetch:()=>new Response(null)}',compatibilityDate:'2026-07-30',d1Databases:{DB:randomUUID()},d1Persist:false}));
const open='sa-v82:open-name:v1',legacy='synthetic-declared';
const id=n=>n.toString(16).padStart(32,'0');
const now=Date.now();
const observed=(db,before,plans)=>{
 const stats={read:0,written:0,calls:0};
 return {stats,db:{prepare(sql){
  const targeted=sql.startsWith('WITH page AS')&&sql.includes('r.evidence_ref IS');
  const compiled=before&&targeted?sql
   .replaceAll("r.evidence_ref IS NOT '"+open+"'","NOT EXISTS(SELECT 1 FROM v8_participant_registry gate WHERE gate.player_id=c.player_id AND gate.evidence_ref='"+open+"')")
   .replaceAll("r.evidence_ref IS '"+open+"'","EXISTS(SELECT 1 FROM v8_participant_registry gate WHERE gate.player_id=c.player_id AND gate.evidence_ref='"+open+"')"):sql;
  async function run(args){
   if(targeted){
    const tag=(compiled.includes('r.evidence_ref IS NOT')||compiled.includes('NOT EXISTS(SELECT 1 FROM v8_participant_registry gate WHERE gate.player_id=i.creator_id')?'legacy':'open')+'-'+(before?'before':'after');
    if(!plans[tag])plans[tag]=(await db.prepare('EXPLAIN QUERY PLAN '+compiled).bind(...args).all()).results.map(x=>x.detail);
   }
   const r=await db.prepare(compiled).bind(...args).all();
   assert.ok(Number.isFinite(r.meta.rows_read)&&Number.isFinite(r.meta.rows_written));
   stats.read+=r.meta.rows_read;stats.written+=r.meta.rows_written;stats.calls++;
   return r;
  }
  return {bind:(...args)=>({all:()=>run(args),first:async()=>((await run(args)).results[0]??null)})};
 }}};
};
const canonical=({observedAt,...x})=>x;
try{
 const db=await mf.getD1Database('DB'),q=(s,...a)=>db.prepare(s).bind(...a);
 for(const name of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())await db.batch(migrationStatements(readFileSync('migrations/'+name,'utf8')).map(s=>db.prepare(s)));
 const users=Array.from({length:50},(_,i)=>({id:'synthetic-'+i,token:(i+1).toString(16).padStart(64,'0'),scope:i<38?'test':'real',evidence:i%2?open:legacy,active:i<32||i>=38}));
 for(const u of users)await db.batch([
  q('INSERT INTO players(id,name,token_hash,active) VALUES(?,?,?,?)',u.id,u.id,u.id,Number(u.active)),
  q('INSERT INTO sessions VALUES(?,?,?)',await hash(u.token),u.id,now+3600000),
  q('INSERT INTO participant_provenance VALUES(?,?,?,?)',u.id,u.scope,u.evidence,now),
  q('INSERT INTO v8_participant_registry VALUES(?,?,?,?,?,?)',u.id,u.active?'active':'suspended','member',now,now,u.evidence)]);
 const response=async(u,env,cursor)=>{
  const request=new Request('https://station-arena.synthetic/api/v8/team?limit=20'+(cursor?'&cursor='+encodeURIComponent(cursor):''),{
   headers:{Cookie:'__Host-sa_new_session='+u.token}});
  return v8Team(request,env,open);
 };
 const clients=users.slice(0,25),report=[],plans={};
 for(const [from,to] of [[0,60],[60,240]]){
  for(let n=from;n<to;n++){
   const creator=users[n%4===0?38:n%2]; // both test cohorts plus a different scope
   const opaque=id(n);
   await db.batch([
    q("INSERT INTO v8_team_items(id,audience,kind,title,description,target,creator_id,create_hash,created_at) VALUES(? ,?,'goal',?,'Synthetic fixture',25,?,?,?)",opaque,creator.scope,creator.scope+'-'+creator.evidence,creator.id,'c'.repeat(64),now+n),
    q("INSERT INTO v8_team_participation(item_id,player_id,joined_at,completed_at,share) SELECT ?,player_id,?,CASE WHEN player_id LIKE '%1' THEN ? END,0 FROM v8_participant_registry",opaque,now,now+1)
   ]);
  }
  for(const cursor of [null,JSON.stringify([now+to-10,id(to-10)])]){
   const before=observed(db,true,plans),after=observed(db,false,plans);
   const get=target=>Promise.all(clients.map(async u=>{
    const r=await response(u,{DB:target.db},cursor);assert.equal(r.status,200);
    const v=await r.json();assert.ok(v.items.length);assert.equal(v.scope,u.scope);
    for(const item of v.items){
     assert.equal(item.title,u.scope+'-'+u.evidence);
     assert.equal(item.joined,16,'Cross-cohort or suspended membership leaked into total');
    }
    return canonical(v);
   }));
   const x=cursor?await get(after):await get(before);
   const y=cursor?await get(before):await get(after);
   assert.deepEqual(x,y);
   assert.equal(before.stats.calls,after.stats.calls);
   assert.equal(before.stats.written+after.stats.written,0);
   assert.ok(after.stats.read<before.stats.read,JSON.stringify({before:before.stats,after:after.stats}));
   report.push({itemsSeeded:to,page:cursor?'cursor':'first',before:before.stats,after:after.stats});
  }
 }
 assert.equal((await response(users[34],{DB:db},null)).status,401);
 console.log(JSON.stringify({result:'PASS',production:false,clients:clients.length,report,plans}));
}finally{await mf.dispose();}
