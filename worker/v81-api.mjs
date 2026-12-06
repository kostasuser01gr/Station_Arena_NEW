import {verifyDatabase,body,cookie,hash,json,HttpError} from './index.mjs';
import {configBinding,readEligibility} from './v81-eligibility.mjs';
import {currentCandidateProfile,initializeOnEntry} from './v81-entry.mjs';
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const entropy=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const reject=()=>json({error:'Approved quiz profile unavailable'},401);
const dto=p=>({profile:{id:p.id,displayName:p.name,createdAt:new Date(p.created_at).toISOString()},identityModel:'self-declared'});
export async function firstEntryApi(request,env,scope='production'){
 const url=new URL(request.url);
 if(url.pathname!=='/api/login')return null;
 if(request.method!=='POST')return json({error:'Method not allowed'},405);
 if(request.headers.get('Origin')!==url.origin)return json({error:'Origin rejected'},403);
 try{
  const b=await body(request);
  if(!b||Object.keys(b).length!==1||typeof b.name!=='string')return reject();
  const authority=await readEligibility(env[configBinding],scope);
  const member=await authority.recognize(b.name);
  if(!member)return reject();
  const {DB:db}=env;
  await verifyDatabase(db);
  const now=Date.now(),current=cookie(request);
  if(current){
   const existing=await q(db,'SELECT p.id FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.expires>? AND p.active=1',await hash(current),now).first();
   if(existing){
    if(existing.id!==member.id)return json({error:'Sign out before switching quiz profiles'},409);
    const profile=await currentCandidateProfile(db,member,authority.marker);
    return profile?json(dto(profile)):reject();
   }
  }
  // Existing signed-in behavior and bounded global budget; unapproved names
  // are rejected before reaching D1 and do not consume its eligible-entry reserve.
  const minute=Math.floor(now/60000),day=Math.floor(now/86400000);
  const rate=await q(db,"INSERT INTO v8_activation_budget VALUES(1,?,?,1,1) ON CONFLICT(singleton) DO UPDATE SET minute=excluded.minute,day=excluded.day,minute_count=CASE WHEN v8_activation_budget.minute=excluded.minute THEN minute_count+1 ELSE 1 END,day_count=CASE WHEN v8_activation_budget.day=excluded.day THEN day_count+1 ELSE 1 END WHERE (v8_activation_budget.minute<>excluded.minute OR minute_count<25) AND (v8_activation_budget.day<>excluded.day OR day_count<250)",minute,day).run();
  if(!rate.meta.changes)return json({error:'Entry temporarily limited'},429,{'Retry-After':'60'});
  const secret=entropy();
  const profile=await initializeOnEntry(db,member,authority.marker,{newPlayerVerifier:await hash(entropy()),sessionId:await hash(secret),now,expires:now+86400000});
  if(!profile)return reject();
  return json(dto(profile),200,{'Set-Cookie':'__Host-sa_new_session='+secret+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400'});
 }catch(e){if(e instanceof HttpError)return json({error:e.message},e.status);return json({error:'Service temporarily unavailable'},503);}
}
