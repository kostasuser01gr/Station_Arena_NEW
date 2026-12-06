import {body,hash,json,HttpError,snapshot,verifyDatabase} from './index.mjs';
import realtime,{StationArenaRoomEvents} from './realtime.mjs';
import standard from './v82-realtime.mjs';

export {StationArenaRoomEvents};
const prefix='/api/v82-accept/';
const validHex=(s,n)=>typeof s==='string'&&s.length===n&&/^[a-f0-9]+$/.test(s);
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const one=(db,s,...p)=>q(db,s,...p).first();
const reject=()=>json({error:'Not found'},404);
const encoder=new TextEncoder();
const equal=(a,b)=>{if(!validHex(a,64)||!validHex(b,64))return false;let d=0;for(let i=0;i<64;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;};
function config(raw,now){
 try{
  if(typeof raw!=='string'||raw.length>500)return null;
  const c=JSON.parse(raw);
  if(!validHex(c.run,32)||!validHex(c.bearerHash,64)||!validHex(c.internalKey,64)||
   !Number.isSafeInteger(c.starts)||!Number.isSafeInteger(c.ends)||c.ends-c.starts>750000||
   c.ends-c.starts<60000||now<c.starts||now>=c.ends+120000)return null;
  return c;
 }catch{return null;}
}
async function signer(key){
 const bytes=Uint8Array.from(key.match(/../g),x=>parseInt(x,16));
 const k=await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return async v=>Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',k,encoder.encode(v))),x=>x.toString(16).padStart(2,'0')).join('');
}
function uuid(h){return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);}
const clientCookie=r=>r.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-sa_accept_session=([a-f0-9]{64})(?:;|$)/)?.[1];
function internal(req,path,secret,payload){
 const u=new URL(path,new URL(req.url).origin);
 const headers=new Headers({Cookie:'__Host-sa_new_session='+secret});
 const origin=req.headers.get('Origin');
 if(origin)headers.set('Origin',origin);
 if(req.headers.get('Upgrade')?.toLowerCase()==='websocket')headers.set('Upgrade','websocket');
 if(payload!==undefined)headers.set('Content-Type','application/json');
 return new Request(u,{method:req.method,headers,body:payload===undefined?undefined:JSON.stringify(payload)});
}
// The run has at most 25 numeric slots; an internal HMAC binds slot, profile,
// cookie and lobby to one run. The public participant gateway never receives
// the underlying test session credential or a path to the test authority.
export async function isolated(request,env,clock=Date.now){
 const url=new URL(request.url);if(!url.pathname.startsWith(prefix))return null;
 const op=url.pathname.slice(prefix.length),now=clock(),c=config(env.SA_V82_ISOLATED,now);
 if(!c||!['login','me','lobby','join','room','events','logout','finish'].includes(op))return reject();
 if(now>=c.ends&&op!=='finish'&&op!=='logout')return reject();
 const credentials=request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 const slotText=request.headers.get('X-SA-Test-Client');
 if(!credentials||!slotText||!/^(?:[0-9]|1[0-9]|2[0-4])$/.test(slotText))return reject();
 if(!equal(await hash(credentials),c.bearerHash))return reject();
 const slot=+slotText,post=['login','lobby','join','logout','finish'].includes(op);
 if(request.method!==(post?'POST':'GET')||((post||op==='events')&&request.headers.get('Origin')!==url.origin))return reject();
 try{
  if(post&&Object.keys(await body(request.clone())).length)return reject();
  const key=await signer(c.internalKey),domain='sa-v82-accept:'+c.run+':';
  const [stamp,secret,sessionCookie,roomHash,hostStamp]=await Promise.all([
   key(domain+'profile:'+slot),key(domain+'session:'+slot),key(domain+'browser:'+slot),key(domain+'lobby'),key(domain+'profile:0')
  ]);
  if(op!=='login'&&!equal(sessionCookie,clientCookie(request)))return reject();
  const id=uuid(stamp),room=roomHash.slice(0,24),marker='sa-v82:accept:'+c.run,sid=await hash(secret),host=uuid(hostStamp);
  const db=env.DB;
  await verifyDatabase(db);
  const get=()=>one(db,`SELECT p.id,p.name,r.created_at,s.expires FROM players p
    JOIN v8_participant_registry r ON r.player_id=p.id AND r.evidence_ref=? AND r.role='member' AND r.state='active'
    JOIN participant_provenance v ON v.player_id=p.id AND v.evidence_ref=? AND v.classification='test'
    JOIN sessions s ON s.player_id=p.id AND s.id=?
    WHERE p.id=? AND p.token_hash=? AND p.active=1`,marker,marker,sid,id,stamp);
  if(op==='login'){
   // An individual slot may create a profile once, never reactivate a retired one.
   const name='Synthetic Capacity '+slotText;
   const closed="NOT EXISTS(SELECT 1 FROM rooms WHERE id=? AND status='finished')";
   await db.batch([
    q(db,`INSERT INTO players(id,name,token_hash) SELECT ?,?,? WHERE ${closed} ON CONFLICT(token_hash) DO NOTHING`,id,name,stamp,room),
    q(db,"INSERT OR IGNORE INTO v8_participant_registry(player_id,state,role,created_at,activated_at,evidence_ref) SELECT id,'active','member',?,?,? FROM players WHERE id=? AND token_hash=? AND active=1",now,now,marker,id,stamp),
    q(db,"INSERT OR IGNORE INTO participant_provenance(player_id,classification,evidence_ref,recorded_at) SELECT id,'test',?,? FROM players WHERE id=? AND token_hash=? AND active=1",marker,now,id,stamp),
    q(db,`INSERT OR IGNORE INTO sessions(id,player_id,expires) SELECT ?,p.id,? FROM players p JOIN v8_participant_registry r ON r.player_id=p.id AND r.evidence_ref=? AND r.state='active' JOIN participant_provenance v ON v.player_id=p.id AND v.evidence_ref=? AND v.classification='test' WHERE p.id=? AND p.token_hash=? AND p.active=1 AND ${closed}`,sid,now+90000,marker,marker,id,stamp,room)
   ]);
   const p=await get();
   if(!p||p.expires<=now)return reject();
   return json({profile:{id:p.id},expiresAt:p.expires,provenance:'test'},200,{'Set-Cookie':'__Host-sa_accept_session='+sessionCookie+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+Math.max(1,Math.floor((c.ends-now)/1000))});
  }
  if(op==='finish'){
   if(slot!==0)return reject();
   const owner=await one(db,"SELECT 1 FROM v8_participant_registry r JOIN participant_provenance v ON v.player_id=r.player_id WHERE r.player_id=? AND r.evidence_ref=? AND v.evidence_ref=? AND v.classification='test'",host,marker,marker);
   if(!owner)return reject();
   const cohort="SELECT r.player_id FROM v8_participant_registry r JOIN participant_provenance v ON v.player_id=r.player_id WHERE r.evidence_ref=? AND v.evidence_ref=? AND v.classification='test'";
   const totals=await one(db,`SELECT (SELECT COUNT(*) FROM (${cohort})) profiles,
    (SELECT COUNT(*) FROM attempts WHERE player_id IN (${cohort})) attempts,
    (SELECT COUNT(*) FROM members WHERE room_id=?) memberships`,marker,marker,marker,marker,room);
   await db.batch([
    q(db,"INSERT INTO rooms(id,host,created,status) VALUES(?,?,?,'finished') ON CONFLICT(id) DO UPDATE SET status='finished' WHERE host=excluded.host",room,host,c.ends-3600000),
    q(db,`DELETE FROM sessions WHERE player_id IN (${cohort})`,marker,marker),
    q(db,`UPDATE players SET active=0 WHERE id IN (${cohort})`,marker,marker),
    q(db,`UPDATE v8_participant_registry SET state='suspended' WHERE player_id IN (${cohort})`,marker,marker)
   ]);
   return json({closed:true,...totals});
  }
  const p=await get();if(!p||p.expires<=now)return reject();
  const exists=()=>one(db,"SELECT host FROM rooms WHERE id=? AND status='lobby'",room);
  if(op==='me'){
   const response=await realtime.fetch(internal(request,'/api/me',secret),{...env,SA_OPEN_SESSION_MARKER:marker});
   if(!response.ok)return reject();
   const result=await response.json(),current=await get();
   if(result.profile?.id!==id||!current)return reject();
   return json({profile:{id},expiresAt:current.expires,provenance:'test',attemptCount:result.totals?.attempts});
  }
  if(op==='logout'){
   const response=await realtime.fetch(internal(request,'/api/logout',secret,{}),env);
   if(!response.ok)return reject();
   await db.batch([q(db,'UPDATE players SET active=0 WHERE id=? AND token_hash=?',id,stamp),q(db,"UPDATE v8_participant_registry SET state='suspended' WHERE player_id=? AND evidence_ref=?",id,marker)]);
   return json({ok:true});
  }
  if(op==='lobby'){
   if(slot!==0)return reject();
   // Expiration reuses the real room lifetime and is enforced inside the existing DO.
   await db.batch([
    q(db,'INSERT OR IGNORE INTO rooms(id,host,created) VALUES(?,?,?)',room,id,c.ends-3600000),
    q(db,'INSERT OR IGNORE INTO members(room_id,player_id) SELECT id,? FROM rooms WHERE id=? AND host=?',id,room,id)
   ]);
   if((await exists())?.host!==id)return reject();
   return json({...await snapshot(db,room,{id}),realtime:true});
  }
  if((await exists())?.host!==host)return reject();
  if(op==='join')return realtime.fetch(internal(request,'/api/rooms/join',secret,{id:room}),env);
  if(op==='room')return realtime.fetch(internal(request,'/api/rooms/'+room,secret),env);
  if(op==='events')return realtime.fetch(internal(request,'/api/rooms/'+room+'/events',secret),env);
  return reject();
 }catch(e){if(e instanceof HttpError)return json({error:e.message},e.status);return json({error:'Temporary test access unavailable'},503);}
}
export default {async fetch(r,env,ctx){
 const response=await isolated(r,env);
 if(response)return response;
 return standard.fetch(r,env,ctx);
}};
