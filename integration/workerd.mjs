import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';

const packagePath=process.env.SA_MINIFLARE_MODULE;
assert.ok(packagePath,'Set SA_MINIFLARE_MODULE to the isolated runner package entry');
const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(packagePath).href);
assert.equal(typeof convertV4MiniflareOptions,'function');
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:resolve('worker/index.mjs'),compatibilityDate:'2026-07-30',d1Databases:{DB:randomUUID()},d1Persist:false}));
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
   const sql=readFileSync('migrations/'+name,'utf8').replace(/^\s*--.*$/gm,'');
   const statements=sql.split(';').map(x=>x.trim()).filter(Boolean);
   await db.batch(statements.map(x=>db.prepare(x)));
 }
 eq(await call('health'),200);
 const credentials=Array.from({length:26},()=>randomUUID().replaceAll('-','')+randomUUID().replaceAll('-',''));
 await db.batch(credentials.map((code,i)=>db.prepare('INSERT INTO players(id,name,token_hash) VALUES(?,?,?)').bind('p'+i,'Synthetic '+i,createHash('sha256').update(code).digest('hex'))));
 await db.batch(Array.from({length:8},(_,i)=>db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind('q'+i,'synthetic',1,JSON.stringify({el:'Synthetic '+i,en:'Synthetic '+i}),JSON.stringify([{id:'a',text:{el:'A',en:'A'}},{id:'b',text:{el:'B',en:'B'}}]),'a',JSON.stringify({el:'Synthetic explanation',en:'Synthetic explanation'}),'SYNTHETIC',i===7?0:1)));
 const start=performance.now();
 const logins=await Promise.all(credentials.map(code=>call('login',{code})));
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
}finally{await mf.dispose()}
