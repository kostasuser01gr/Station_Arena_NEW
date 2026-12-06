import {auth,verifyDatabase,body,cookie,hash,json,HttpError} from './index.mjs';
import {normalizeAlias} from './v8-registry.mjs';

export const OPEN_MARKER='sa-v82:open-name:v1';
export const OPEN_SESSION_AGE=30*24*60*60;
const INTENT_AGE=900;
const q=(db,s,...p)=>db.prepare(s).bind(...p);
const first=(db,s,...p)=>q(db,s,...p).first();
const intent=r=>r.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-sa_open_attempt=([a-f0-9]{64})(?:;|$)/)?.[1];
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const setCookie=(name,value,age)=>`__Host-${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const profile=p=>({profile:{id:p.id,displayName:p.name,createdAt:p.created_at?new Date(p.created_at).toISOString():''},identityModel:'browser-session'});
const no=(message,code)=>json({error:message},code);
const openIn=(db,id)=>first(db,'SELECT 1 FROM v8_participant_registry WHERE player_id=? AND evidence_ref=?',id,OPEN_MARKER);
const historyJoin=async (request,db,id)=>{
 const p=await auth(request,db);
 const r=await first(db,'SELECT m.host,r.evidence_ref FROM rooms m LEFT JOIN v8_participant_registry r ON r.player_id=m.host WHERE m.id=?',id);
 if(!r)return null;
 if(r.evidence_ref?.startsWith('sa-v82:accept:'))return no('Room not found',404);
 const [playerOpen,hostOpen]=await Promise.all([openIn(db,p.id),openIn(db,r.host)]);
 return Boolean(playerOpen)===Boolean(hostOpen)?null:no('Room not found',404);
};

export async function openRegistrationApi(request,env,scope='production'){
 const url=new URL(request.url),path=url.pathname,post=request.method==='POST';
 const routes=['/api/register/reset','/api/register/prepare','/api/login','/api/logout','/api/rooms/join'];
 if(!routes.includes(path))return null;
 if(!post)return path==='/api/login'||path.startsWith('/api/register/')?no('Method not allowed',405):null;
 if(request.headers.get('Origin')!==url.origin)return no('Origin rejected',403);
 try{
  if(path==='/api/register/reset'){
   if(Object.keys(await body(request)).length)return no('Invalid request',400);
   return json({ready:true},200,{'Set-Cookie':setCookie('sa_open_attempt','',0)});
  }
  if(path==='/api/register/prepare'){
   const b=await body(request);
   if(Object.keys(b).some(k=>k!=='resume')||(b.resume!==undefined&&typeof b.resume!=='boolean'))return no('Invalid request',400);
   const id=intent(request);
   if(b.resume&&!id)return no('Registration attempt expired; recover or start again',409);
   return json({ready:true},200,id?{}:{'Set-Cookie':setCookie('sa_open_attempt',random(),INTENT_AGE)});
  }
  const db=env.DB;
  if(path==='/api/rooms/join'){
   const b=await body(request.clone());
   if(typeof b.id!=='string'||!/^[a-f0-9]{24}$/.test(b.id))return no('Room not found',404);
   await verifyDatabase(db);
   return await historyJoin(request,db,b.id);
  }
  if(path==='/api/logout'){
   if(cookie(request)){await verifyDatabase(db);await q(db,'DELETE FROM sessions WHERE id=?',await hash(cookie(request))).run();}
   const res=json({ok:true});
   res.headers.append('Set-Cookie',setCookie('sa_new_session','',0));
   res.headers.append('Set-Cookie',setCookie('sa_open_attempt','',0));
   return res;
  }
  const b=await body(request);
  if(Object.keys(b).length!==1||typeof b.name!=='string'||/[\p{Cc}\p{Cf}]/u.test(b.name))return no('Enter a valid first name',400);
  const name=b.name.trim().replace(/\p{Zs}+/gu,' ').normalize('NFC');
  const normal=normalizeAlias(name);
  if(!normal||name.length>96)return no('Enter a valid first name',400);
  await verifyDatabase(db);
  const now=Date.now(),current=cookie(request);
  if(current){
   const existing=await first(db,'SELECT p.id,p.name,r.created_at FROM sessions s JOIN players p ON p.id=s.player_id LEFT JOIN v8_participant_registry r ON r.player_id=p.id WHERE s.id=? AND s.expires>? AND p.active=1',await hash(current),now);
   if(existing)return normalizeAlias(existing.name)===normal?json(profile(existing)):no('Sign out before creating a different profile',409);
  }
  const seed=intent(request);
  if(!seed)return no('Prepare this browser before registering',428);
  // A protected, random per-attempt cookie is never a display name or a device fingerprint.
  // Distinct domain hashes bind one new UUID and one session to a retry, with no new schema.
  const [stamp,secret]=await Promise.all([hash('station-arena/v82/register:'+seed),hash('station-arena/v82/session:'+seed)]);
  const sid=await hash(secret),id=crypto.randomUUID(),minute=Math.floor(now/60000),day=Math.floor(now/86400000);
  const find=()=>first(db,`SELECT p.id,p.name,r.created_at,s.expires FROM players p
   JOIN v8_participant_registry r ON r.player_id=p.id AND r.evidence_ref=? AND r.role='member' AND r.state='active'
   LEFT JOIN sessions s ON s.player_id=p.id AND s.id=? WHERE p.token_hash=? AND p.active=1`,OPEN_MARKER,sid,stamp);
  const send=p=>!p||normalizeAlias(p.name)!==normal||!p.expires||p.expires<=now||p.created_at+INTENT_AGE*1000<=now
   ?no('This registration attempt is closed; recover or start again',409)
   :json(profile(p),200,{'Set-Cookie':setCookie('sa_new_session',secret,Math.max(1,Math.floor((p.expires-now)/1000)))});
  const prior=await find();
  if(prior)return send(prior);
  // All eligibility, budget, identity, provenance and session writes commit together.
  // Only the request holding the winning random UUID can insert its dependent rows.
  const classification=scope==='synthetic'?'test':'real';
  await db.batch([
   q(db,`INSERT INTO players(id,name,token_hash) SELECT ?,?,? WHERE NOT EXISTS(
    SELECT 1 FROM v8_activation_budget WHERE singleton=1 AND ((minute=? AND minute_count>=25) OR (day=? AND day_count>=250))
   ) ON CONFLICT(token_hash) DO NOTHING`,id,name,stamp,minute,day),
   q(db,`INSERT INTO v8_activation_budget SELECT 1,?,?,1,1 FROM players WHERE id=? AND token_hash=?
    ON CONFLICT(singleton) DO UPDATE SET minute=excluded.minute,day=excluded.day,
    minute_count=CASE WHEN v8_activation_budget.minute=excluded.minute THEN minute_count+1 ELSE 1 END,
    day_count=CASE WHEN v8_activation_budget.day=excluded.day THEN day_count+1 ELSE 1 END`,minute,day,id,stamp),
   q(db,"INSERT INTO v8_participant_registry(player_id,state,role,created_at,activated_at,evidence_ref) SELECT id,'active','member',?,?,? FROM players WHERE id=? AND token_hash=?",now,now,OPEN_MARKER,id,stamp),
   q(db,'INSERT INTO participant_provenance(player_id,classification,evidence_ref,recorded_at) SELECT id,?,?,? FROM players WHERE id=? AND token_hash=?',classification,OPEN_MARKER,now,id,stamp),
   q(db,'INSERT INTO sessions(id,player_id,expires) SELECT ?,id,? FROM players WHERE id=? AND token_hash=?',sid,now+OPEN_SESSION_AGE*1000,id,stamp),
   q(db,'INSERT INTO daily_budget(player_id,day,mutations) SELECT id,?,0 FROM players WHERE id=? AND token_hash=?',new Date(now).toISOString().slice(0,10),id,stamp)
  ]);
  const winner=await find();
  if(!winner)return json({error:'New registration temporarily limited'},429,{'Retry-After':'60'});
  return send(winner);
 }catch(e){if(e instanceof HttpError)return no(e.message,e.status);return no('Service temporarily unavailable',503);}
}
