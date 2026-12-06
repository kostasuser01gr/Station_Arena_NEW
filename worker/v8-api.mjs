// Owner-approved self-declared quiz access. No authentication by name is claimed.
import {verifyDatabase,body,cookie,hash,json,HttpError} from './index.mjs';
import {normalizeAlias} from './v8-registry.mjs';
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>q(db,sql,...args).first();
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const reject=()=>json({error:'Approved quiz profile unavailable'},401);
const eligible="r.state='active' AND p.active=1 AND v.classification IN('real','test') AND NOT EXISTS(SELECT 1 FROM v8_legacy_links l WHERE l.registry_player_id=p.id)";
const joins=" JOIN v8_participant_registry r ON r.player_id=p.id JOIN participant_provenance v ON v.player_id=p.id ";
const dto=p=>({profile:{id:p.id,displayName:p.name,createdAt:new Date(p.created_at).toISOString()},identityModel:'self-declared'});
export async function v8Api(request,env,openMarker=null){
 const url=new URL(request.url),path=url.pathname;
 if(!['/api/login','/api/recovery/issue','/api/recovery/revoke','/api/recovery/exchange'].includes(path))return null;
 try{
  const db=env.DB;
  if(path!=='/api/login'){
   // Preserve the independently proof-bound legacy recovery path; never issue
   // or exchange recovery credentials for a self-declared registry identity.
   if(request.method!=='POST')return null;
   if(request.headers.get('Origin')!==url.origin)return json({error:'Origin rejected'},403);
   await verifyDatabase(db);
   if(path==='/api/recovery/exchange'){
    const b=await body(request.clone());
    if(typeof b.code==='string'&&/^[a-f0-9]{64}$/.test(b.code)&&await first(db,"SELECT 1 FROM recovery_credentials c JOIN v8_participant_registry r ON r.player_id=c.player_id WHERE c.verifier=? AND r.evidence_ref IS NOT ?",await hash('station-arena-recovery-v1:'+b.code),openMarker))return reject();
   }else if(cookie(request)&&await first(db,"SELECT 1 FROM sessions s JOIN v8_participant_registry r ON r.player_id=s.player_id WHERE s.id=? AND s.expires>? AND r.evidence_ref IS NOT ?",await hash(cookie(request)),Date.now(),openMarker))return json({error:'Quiz profiles use their approved name'},403);
   return null;
  }
  if(request.method!=='POST')return json({error:'Method not allowed'},405);
  if(request.headers.get('Origin')!==url.origin)return json({error:'Origin rejected'},403);
  const b=await body(request),name=normalizeAlias(b.name);
  if(Object.keys(b).length!==1||!Object.hasOwn(b,'name')||!name)return reject();
  await verifyDatabase(db);
  const t=Date.now(),current=cookie(request);
  if(current){
   const existing=await first(db,'SELECT p.id FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.expires>? AND p.active=1',await hash(current),t);
   if(existing){
    const same=await first(db,"SELECT p.id,p.name,r.created_at FROM players p"+joins+"JOIN v8_participant_aliases a ON a.player_id=p.id WHERE p.id=? AND a.alias_key=? AND "+eligible,existing.id,name);
    if(!same)return json({error:'Sign out before switching quiz profiles'},409);
    return json(dto(same));
   }
  }
  // Existing bounded signup budget, now for name recognition; never allocates a player.
  const minute=Math.floor(t/60000),day=Math.floor(t/86400000);
  const rate=await q(db,"INSERT INTO v8_activation_budget VALUES(1,?,?,1,1) ON CONFLICT(singleton) DO UPDATE SET minute=excluded.minute,day=excluded.day,minute_count=CASE WHEN v8_activation_budget.minute=excluded.minute THEN minute_count+1 ELSE 1 END,day_count=CASE WHEN v8_activation_budget.day=excluded.day THEN day_count+1 ELSE 1 END WHERE (v8_activation_budget.minute<>excluded.minute OR minute_count<25) AND (v8_activation_budget.day<>excluded.day OR day_count<250)",minute,day).run();
  if(!rate.meta.changes)return json({error:'Entry temporarily limited'},429,{'Retry-After':'60'});
  const secret=token(),sid=await hash(secret);
  // All alias associations count, including suspended profiles. A collision
  // must never become another person's access path just because one is disabled.
  // Resolution and session insertion are one statement, not a read-then-write race.
  await q(db,"INSERT INTO sessions(id,player_id,expires) SELECT ?,p.id,? FROM players p"+joins+"JOIN v8_participant_aliases a ON a.player_id=p.id WHERE a.alias_key=? AND "+eligible+" AND (SELECT COUNT(*) FROM v8_participant_aliases WHERE alias_key=?)=1",sid,t+86400000,name,name).run();
  const p=await first(db,"SELECT p.id,p.name,r.created_at FROM sessions s JOIN players p ON p.id=s.player_id"+joins+"WHERE s.id=? AND s.expires>? AND "+eligible,sid,t);
  if(!p)return reject();
  return json(dto(p),200,{'Set-Cookie':'__Host-sa_new_session='+secret+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400'});
 }catch(e){if(e instanceof HttpError)return json({error:e.message},e.status);return json({error:'Service temporarily unavailable'},503)}
}
