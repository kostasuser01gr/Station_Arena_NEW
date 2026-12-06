// V8 candidate boundary. Never route a V8 name submission to V7 unrestricted registration.
import {verifyDatabase,body,cookie,hash,json,HttpError} from './index.mjs';
import {normalizeAlias,inviteVerifier} from './v8-registry.mjs';
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>q(db,sql,...args).first();
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const reject=()=>json({error:'Activation invalid or unavailable'},401);
export async function v8Api(request,env){
 const url=new URL(request.url);
 if(url.pathname!=='/api/login')return null;
 try{
  if(request.method!=='POST')return json({error:'Method not allowed'},405);
  if(request.headers.get('Origin')!==url.origin)return json({error:'Origin rejected'},403);
  const b=await body(request),db=env.DB;
  await verifyDatabase(db);
  const name=normalizeAlias(b.name);
  // A name alone is not proof of ownership. Only an already authenticated
  // session can be recognized by its own approved alias. Do not select or
  // enumerate registry profiles, allocate an identity, or create a session.
  if(Object.keys(b).length===1&&Object.hasOwn(b,'name')){
   const current=cookie(request);
   if(!name||!current)return reject();
   const p=await first(db,"SELECT p.id,p.name,r.created_at FROM sessions s JOIN players p ON p.id=s.player_id JOIN v8_participant_registry r ON r.player_id=p.id JOIN v8_participant_aliases a ON a.player_id=p.id AND a.alias_key=? WHERE s.id=? AND s.expires>? AND p.active=1 AND r.state='active'",name,await hash(current),Date.now());
   if(!p)return reject();
   return json({profile:{id:p.id,displayName:p.name,createdAt:new Date(p.created_at).toISOString()}});
  }
  // Existing proof-bound activation implementation is preserved as an optional
  // legacy API capability; not used by normal entry or approved as the new
  // release enrollment path. The identity decision remains unresolved.
  if(Object.keys(b).length!==2||!name||typeof b.invitation!=='string'||!/^[a-f0-9]{64}$/.test(b.invitation))return reject();
  const t=Date.now(),minute=Math.floor(t/60000),day=Math.floor(t/86400000),current=cookie(request);
  if(current&&await first(db,'SELECT 1 FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.expires>? AND p.active=1',await hash(current),t))return json({error:'Sign out before activating a profile'},409);
  const rate=await q(db,"INSERT INTO v8_activation_budget VALUES(1,?,?,1,1) ON CONFLICT(singleton) DO UPDATE SET minute=excluded.minute,day=excluded.day,minute_count=CASE WHEN v8_activation_budget.minute=excluded.minute THEN minute_count+1 ELSE 1 END,day_count=CASE WHEN v8_activation_budget.day=excluded.day THEN day_count+1 ELSE 1 END WHERE (v8_activation_budget.minute<>excluded.minute OR minute_count<25) AND (v8_activation_budget.day<>excluded.day OR day_count<250)",minute,day).run();
  if(!rate.meta.changes)return json({error:'Activation temporarily limited'},429,{'Retry-After':'60'});
  const verifier=await inviteVerifier(b.invitation),secret=token(),sid=await hash(secret);
  // Invitation + approved alias + pending identity. Even ambiguous aliases never
  // select a profile without the secret bound to that exact stable ID.
  await db.batch([
   q(db,"INSERT INTO sessions(id,player_id,expires) SELECT ?,i.player_id,? FROM v8_activation_invitations i JOIN v8_participant_registry r ON r.player_id=i.player_id JOIN players p ON p.id=i.player_id JOIN v8_participant_aliases a ON a.player_id=i.player_id AND a.alias_key=? WHERE i.verifier=? AND i.expires_at>? AND r.state='pending' AND p.active=1",sid,t+86400000,name,verifier,t),
   q(db,"UPDATE v8_participant_registry SET state='active',activated_at=? WHERE state='pending' AND EXISTS(SELECT 1 FROM sessions s JOIN v8_activation_invitations i ON i.player_id=s.player_id WHERE s.id=? AND i.verifier=? AND s.player_id=v8_participant_registry.player_id)",t,sid,verifier),
   q(db,"DELETE FROM v8_activation_invitations WHERE verifier=? AND EXISTS(SELECT 1 FROM sessions s JOIN v8_participant_registry r ON r.player_id=s.player_id WHERE s.id=? AND r.state='active' AND s.player_id=v8_activation_invitations.player_id)",verifier,sid)
  ]);
  const p=await first(db,"SELECT p.id,p.name,r.created_at FROM sessions s JOIN players p ON p.id=s.player_id JOIN v8_participant_registry r ON r.player_id=p.id WHERE s.id=? AND s.expires>? AND p.active=1 AND r.state='active'",sid,t);
  if(!p)return reject();
  return json({profile:{id:p.id,displayName:p.name,createdAt:new Date(p.created_at).toISOString()}},200,{'Set-Cookie':'__Host-sa_new_session='+secret+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400'});
 }catch(e){if(e instanceof HttpError)return json({error:e.message},e.status);return json({error:'Service temporarily unavailable'},503)}
}
