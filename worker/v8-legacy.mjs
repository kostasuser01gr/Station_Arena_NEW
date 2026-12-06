// Private history linking requires simultaneous proof of both identities:
// authenticated approved current profile + one-time recovery token of an inactive
// (signed-out, no live activity) legacy profile. No names, merges or reclassification.
import app,{verifyDatabase,auth,body,cookie,hash,json,HttpError} from './index.mjs';
import {isOperationId,reserveMutation} from './v8-personal.mjs';
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>q(db,sql,...args).first();
const all=async(db,sql,...args)=>(await q(db,sql,...args).all()).results;
const fail=(s,m)=>{throw new HttpError(s,m)};
const owned="SELECT ? AS id UNION ALL SELECT legacy_player_id AS id FROM v8_legacy_links WHERE registry_player_id=?";
const completed="(a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished'))";
async function membership(db,p){
 const v=await first(db,"SELECT v.classification scope FROM v8_participant_registry r JOIN players p ON p.id=r.player_id JOIN participant_provenance v ON v.player_id=r.player_id WHERE r.player_id=? AND r.state='active' AND p.active=1 AND v.classification IN('real','test')",p.id);
 if(!v)fail(403,'Approved profile required');return v.scope;
}
async function count(db,id){return (await first(db,'SELECT count(*) n FROM v8_legacy_links WHERE registry_player_id=?',id)).n}
async function link(db,p,scope,b){
 if(Object.keys(b).sort().join(',')!=='code,confirm,operationId'||!isOperationId(b.operationId)||typeof b.code!=='string'||!/^[a-f0-9]{64}$/.test(b.code)||b.confirm!==true)fail(400,'Invalid link request');
 const proof=await hash('station-arena-v8-link-proof:'+b.code),verifier=await hash('station-arena-recovery-v1:'+b.code);
 const receipt=()=>first(db,'SELECT proof_hash FROM v8_legacy_links WHERE registry_player_id=? AND operation_id=?',p.id,b.operationId);
 let prior=await receipt();if(prior){if(prior.proof_hash!==proof)fail(409,'Operation identifier conflict');return json({linkedCount:await count(db,p.id),replayed:true})}
 await reserveMutation(db,p.id);const t=Date.now();
 await db.batch([
  q(db,"INSERT OR IGNORE INTO v8_legacy_links(legacy_player_id,registry_player_id,operation_id,proof_hash,linked_at) SELECT c.player_id,?,?,?,? FROM recovery_credentials c JOIN players old ON old.id=c.player_id LEFT JOIN participant_provenance v ON v.player_id=c.player_id WHERE c.verifier=? AND c.player_id<>? AND old.active=1 AND NOT EXISTS(SELECT 1 FROM v8_participant_registry r WHERE r.player_id=c.player_id) AND ((?='real' AND (v.classification IS NULL OR v.classification='real')) OR (?='test' AND v.classification='test')) AND NOT EXISTS(SELECT 1 FROM sessions s WHERE s.player_id=c.player_id AND s.expires>?) AND NOT EXISTS(SELECT 1 FROM exams e WHERE e.player_id=c.player_id AND e.status='active' AND e.expires>=?) AND NOT EXISTS(SELECT 1 FROM practice pr WHERE pr.player_id=c.player_id AND pr.expires>=? AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.id=pr.id AND a.player_id=pr.player_id)) AND NOT EXISTS(SELECT 1 FROM members m JOIN rooms r ON r.id=m.room_id WHERE m.player_id=c.player_id AND r.status<>'finished' AND r.created>=?) AND EXISTS(SELECT 1 FROM v8_participant_registry r JOIN players p ON p.id=r.player_id JOIN participant_provenance pv ON pv.player_id=r.player_id WHERE r.player_id=? AND r.state='active' AND p.active=1 AND pv.classification=?)",p.id,b.operationId,proof,t,verifier,p.id,scope,scope,t,t,t,t-3600000,p.id,scope),
  q(db,"DELETE FROM recovery_credentials WHERE verifier=? AND EXISTS(SELECT 1 FROM v8_legacy_links l WHERE l.legacy_player_id=recovery_credentials.player_id AND l.registry_player_id=? AND l.operation_id=? AND l.proof_hash=?)",verifier,p.id,b.operationId,proof),
  q(db,"DELETE FROM sessions WHERE expires<=? AND EXISTS(SELECT 1 FROM v8_legacy_links l WHERE l.legacy_player_id=sessions.player_id AND l.registry_player_id=? AND l.operation_id=? AND l.proof_hash=?)",t,p.id,b.operationId,proof)
 ]);
 prior=await receipt();if(!prior||prior.proof_hash!==proof)fail(409,'Legacy ownership proof invalid or profile not eligible; sign out all older devices and finish active activities first');
 return json({linkedCount:await count(db,p.id),replayed:false});
}
async function linkedMe(request,env){
 const response=await app.fetch(request,env);if(!response.ok)return response;
 const data=await response.clone().json(),id=data.profile.id,db=env.DB;
 const linkedCount=await count(db,id);
 if(!linkedCount)return response;
 const totals=await first(db,"WITH owned AS ("+owned+"), per_profile AS (SELECT t.attempts,t.correct,t.xp FROM player_lifetime_totals t JOIN owned o ON o.id=t.player_id UNION ALL SELECT COUNT(*) attempts,COALESCE(SUM(a.correct),0) correct,COALESCE(SUM(a.points),0) xp FROM attempts a JOIN owned o ON o.id=a.player_id WHERE NOT EXISTS(SELECT 1 FROM player_lifetime_totals t WHERE t.player_id=a.player_id) AND "+completed+" GROUP BY a.player_id) SELECT COALESCE(SUM(attempts),0) attempts,COALESCE(SUM(correct),0) correct,COALESCE(SUM(xp),0) xp FROM per_profile",id,id);
 const recent=await all(db,"WITH owned AS ("+owned+"), recent AS (SELECT a.* FROM attempts a WHERE a.player_id IN (SELECT id FROM owned) AND "+completed+" ORDER BY a.created DESC,a.id DESC LIMIT 500) SELECT a.id,a.question_id questionId,q.category categoryId,a.correct,a.points,a.created,CASE WHEN p.id IS NOT NULL AND a.created BETWEEN p.started AND p.expires THEN a.created-p.started WHEN e.id IS NOT NULL AND ea.created=a.created AND a.created BETWEEN e.created AND e.expires AND (i.position=1 OR prev.created IS NOT NULL) AND a.created>=CASE WHEN i.position=1 THEN e.created ELSE prev.created END THEN a.created-CASE WHEN i.position=1 THEN e.created ELSE prev.created END ELSE NULL END responseMs FROM recent a JOIN questions q ON q.id=a.question_id LEFT JOIN practice p ON p.id=a.id AND p.player_id=a.player_id AND p.question_id=a.question_id AND a.room_id IS NULL LEFT JOIN exams e ON e.id=substr(a.id,6,36) AND a.id LIKE 'exam:%' AND e.player_id=a.player_id AND e.status='finished' AND a.room_id IS NULL LEFT JOIN exam_items i ON i.exam_id=e.id AND i.question_id=a.question_id AND a.id='exam:'||e.id||':'||i.position LEFT JOIN exam_answers ea ON ea.exam_id=e.id AND ea.position=i.position LEFT JOIN exam_answers prev ON prev.exam_id=e.id AND prev.position=i.position-1 ORDER BY a.created DESC,a.id DESC",id,id);
 const mastered=await all(db,"WITH owned AS ("+owned+") SELECT q.id,q.category FROM questions q WHERE q.enabled=1 AND EXISTS(SELECT 1 FROM attempts a WHERE a.player_id IN(SELECT id FROM owned) AND a.question_id=q.id AND a.correct=1 AND "+completed+") ORDER BY q.category,q.id",id,id);
 return new Response(JSON.stringify({...data,totals,attempts:recent.reverse().map(a=>({...a,correct:!!a.correct,completedAt:new Date(a.created).toISOString()})),mastered,linkedCount}),{status:200,headers:response.headers});
}
export async function v8Legacy(request,env){
 const url=new URL(request.url),path=url.pathname;
 if(!['/api/me','/api/v8/legacy','/api/v8/legacy/link','/api/v8/sessions/revoke-other'].includes(path))return null;
 try{
  if(path==='/api/me')return request.method==='GET'?await linkedMe(request,env):null;
  if(request.method!==(path==='/api/v8/legacy'?'GET':'POST'))fail(405,'Method not allowed');
  if(request.method==='POST'&&request.headers.get('Origin')!==url.origin)fail(403,'Origin rejected');
  if(!cookie(request))fail(401,'Sign in required');const db=env.DB;await verifyDatabase(db);const p=await auth(request,db);
  if(path==='/api/v8/sessions/revoke-other'){
   const b=await body(request);if(Object.keys(b).length!==0)fail(400,'Invalid request');await reserveMutation(db,p.id);
   await q(db,'DELETE FROM sessions WHERE player_id=? AND id<>?',p.id,await hash(cookie(request))).run();
   return json({ok:true});
  }
  const scope=await membership(db,p);
  if(path==='/api/v8/legacy')return json({linkedCount:await count(db,p.id)});
  return await link(db,p,scope,await body(request));
 }catch(e){if(e instanceof HttpError)return json({error:e.message},e.status);return json({error:'Service temporarily unavailable'},503)}
}
