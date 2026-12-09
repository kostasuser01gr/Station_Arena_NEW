import { ROOM_IDLE_MS } from './room-lifecycle.mjs';
// Read-only unified historical lifecycle and one idempotent personal challenge mutation.
import {httpErrorResponse,verifyDatabase,auth,body,cookie,hash,json,HttpError} from './index.mjs';
import {isOperationId,reserveMutation} from './v8-personal.mjs';
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>q(db,sql,...args).first();
const all=async(db,sql,...args)=>(await q(db,sql,...args).all()).results;
const fail=(s,m)=>{throw new HttpError(s,m)};
const progress="(SELECT COUNT(*) FROM attempts a JOIN practice pr ON pr.id=a.id AND pr.player_id=a.player_id WHERE a.player_id=c.player_id AND a.created>=c.created_at AND a.created<=c.expires_at AND a.created<=pr.expires)";
const challengeSelect="SELECT c.id,c.target,c.created_at,c.expires_at,"+progress+" progress FROM v8_individual_challenges c";
const challengeState=(c,t)=>c.progress>=c.target?'completed':c.expires_at<t?'expired':'active';
async function start(db,p,b){
 if(Object.keys(b).sort().join(',')!=='operationId,target'||!isOperationId(b.operationId)||!Number.isInteger(b.target)||b.target<1||b.target>50)fail(400,'Invalid individual challenge');
 const t=Date.now(),id=(await hash('v8-personal-challenge:'+p.id+':'+b.operationId)).slice(0,32);
 const read=()=>first(db,challengeSelect+' WHERE c.player_id=? AND c.operation_id=?',p.id,b.operationId);
 let prior=await read();
 if(prior){if(prior.target!==b.target)fail(409,'Operation identifier conflict');return json({id:prior.id,state:challengeState(prior,t),replayed:true})}
 await reserveMutation(db,p.id);
 await q(db,"INSERT OR IGNORE INTO v8_individual_challenges(id,player_id,operation_id,target,created_at,expires_at) SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM v8_individual_challenges c WHERE c.player_id=? AND c.expires_at>=? AND "+progress+"<c.target)",id,p.id,b.operationId,b.target,t,t+86400000,p.id,t).run();
 prior=await read();if(!prior||prior.target!==b.target)fail(409,'An individual challenge is already active or the operation changed');
 return json({id:prior.id,state:challengeState(prior,t),replayed:false});
}
const lobbyCode=/^[a-f0-9]{24}$/;
async function recoverArena(db,p,url){
 const cursor=url.searchParams.get('cursor')??'';
 if(cursor&&!lobbyCode.test(cursor))fail(400,'Invalid cursor');
 const rows=await all(db,`SELECT l.code FROM arena_lobby_members m JOIN arena_lobbies l ON l.code=m.lobby_code
  WHERE m.player_id=? AND m.lobby_code>? AND l.state='open' ORDER BY m.lobby_code LIMIT 11`,p.id,cursor);
 const lobbies=rows.slice(0,10);
 return json({lobbies,nextCursor:rows.length>10?lobbies.at(-1).code:null});
}
async function archive(db,p,url,managed){
 const t=Date.now(),raw=url.searchParams.get('limit')??'25',cursor=url.searchParams.get('cursor');
 if(!/^\d{1,2}$/.test(raw)||Number(raw)<1||Number(raw)>50)fail(400,'Invalid page size');
 let where='',args=[p.id,p.id,t,t,t,t,t-ROOM_IDLE_MS,t];
 if(cursor!==null){
  if(cursor.length>220)fail(400,'Invalid cursor');let c;try{c=JSON.parse(cursor)}catch{fail(400,'Invalid cursor')}
  if(!Array.isArray(c)||c.length!==2||!Number.isSafeInteger(c[0])||c[0]<0||typeof c[1]!=='string'||c[1].length>100)fail(400,'Invalid cursor');
  where=' WHERE createdAt<? OR (createdAt=? AND key<?)';args.push(c[0],c[0],c[1]);
 }
 const sql="WITH owned AS (SELECT ? id), current AS (SELECT ? id), clock AS (SELECT ? t,? practiceTime,? examTime,? challengeTime,? roomCutoff,? observed), archive AS ("+
 "SELECT 'practice:'||pr.id key,'practice' kind,pr.started createdAt,pr.expires expiresAt,CASE WHEN a.id IS NOT NULL THEN 'completed' WHEN pr.expires<(SELECT practiceTime FROM clock) THEN 'expired' WHEN q.enabled<>1 OR pr.player_id<>(SELECT id FROM current) THEN 'interrupted' ELSE 'interrupted' END state,CASE WHEN a.id IS NOT NULL THEN 1 ELSE 0 END progress,1 target,NULL title,CASE WHEN a.id IS NULL AND q.enabled=1 AND pr.player_id=(SELECT id FROM current) AND pr.expires>=(SELECT t FROM clock) AND NOT EXISTS(SELECT 1 FROM exams e WHERE e.player_id=pr.player_id AND e.status='active' AND e.expires>=(SELECT t FROM clock)) AND pr.id=(SELECT x.id FROM practice x JOIN questions y ON y.id=x.question_id AND y.enabled=1 WHERE x.player_id=pr.player_id AND x.expires>=(SELECT t FROM clock) AND NOT EXISTS(SELECT 1 FROM attempts z WHERE z.id=x.id AND z.player_id=x.player_id) ORDER BY x.started DESC,x.id DESC LIMIT 1) THEN 1 ELSE 0 END resumable FROM practice pr JOIN questions q ON q.id=pr.question_id LEFT JOIN attempts a ON a.id=pr.id AND a.player_id=pr.player_id WHERE pr.player_id IN(SELECT id FROM owned) UNION ALL "+
 "SELECT 'exam:'||e.id,'exam',e.created,e.expires,CASE WHEN e.status='finished' THEN 'completed' WHEN e.expires<(SELECT examTime FROM clock) THEN 'expired' ELSE 'interrupted' END,(SELECT COUNT(*) FROM exam_answers a WHERE a.exam_id=e.id),(SELECT COUNT(*) FROM exam_items i WHERE i.exam_id=e.id),NULL,CASE WHEN e.player_id=(SELECT id FROM current) AND e.status='active' AND e.expires>=(SELECT t FROM clock) AND e.id=(SELECT x.id FROM exams x WHERE x.player_id=e.player_id AND x.status='active' AND x.expires>=(SELECT t FROM clock) ORDER BY x.created DESC,x.id DESC LIMIT 1) AND EXISTS(SELECT 1 FROM exam_items i JOIN questions q ON q.id=i.question_id WHERE i.exam_id=e.id AND q.enabled=1 AND i.position=(SELECT MIN(j.position) FROM exam_items j WHERE j.exam_id=e.id AND NOT EXISTS(SELECT 1 FROM exam_answers a WHERE a.exam_id=j.exam_id AND a.position=j.position))) THEN 1 ELSE 0 END FROM exams e WHERE e.player_id IN(SELECT id FROM owned) UNION ALL "+
 "SELECT 'room:'||r.id||':'||m.player_id,'multiplayer',r.created,MAX(r.created,r.deadline)+"+ROOM_IDLE_MS+",CASE WHEN r.status='finished' THEN 'completed' WHEN MAX(r.created,r.deadline)<=(SELECT roomCutoff FROM clock) THEN 'expired' ELSE 'active' END,(SELECT COUNT(*) FROM attempts a WHERE a.room_id=r.id AND a.player_id=m.player_id),5,NULL,CASE WHEN m.player_id=(SELECT id FROM current) AND r.status<>'finished' AND MAX(r.created,r.deadline)>(SELECT roomCutoff FROM clock) THEN 1 ELSE 0 END FROM rooms r JOIN members m ON m.room_id=r.id WHERE m.player_id IN(SELECT id FROM owned) UNION ALL "+
 "SELECT 'team:'||i.id||':'||c.player_id,CASE WHEN i.kind='challenge' THEN 'collective_challenge' ELSE 'collaboration' END,c.joined_at,i.closed_at,CASE WHEN c.completed_at IS NOT NULL THEN 'completed' WHEN i.state='closed' THEN 'interrupted' ELSE 'active' END,CASE WHEN c.completed_at IS NOT NULL THEN 1 ELSE 0 END,1,i.title,CASE WHEN c.player_id=(SELECT id FROM current) AND c.completed_at IS NULL AND i.state='open' AND EXISTS(SELECT 1 FROM v8_participant_registry r JOIN participant_provenance v ON v.player_id=r.player_id WHERE r.player_id=c.player_id AND r.state='active' AND v.classification=i.audience) THEN 1 ELSE 0 END FROM v8_team_participation c JOIN v8_team_items i ON i.id=c.item_id WHERE c.player_id IN(SELECT id FROM owned) UNION ALL "+
 "SELECT 'individual:'||c.id,'individual_challenge',c.created_at,c.expires_at,CASE WHEN "+progress+">=c.target THEN 'completed' WHEN c.expires_at<(SELECT challengeTime FROM clock) THEN 'expired' ELSE 'active' END,"+progress+",c.target,NULL,CASE WHEN c.player_id=(SELECT id FROM current) AND c.expires_at>=(SELECT observed FROM clock) AND "+progress+"<c.target THEN 1 ELSE 0 END FROM v8_individual_challenges c WHERE c.player_id IN(SELECT id FROM owned)) SELECT * FROM archive"+where+" ORDER BY createdAt DESC,key DESC LIMIT ?";
 const limit=Number(raw),rows=await all(db,sql,...args,limit+1),items=rows.slice(0,limit),last=items.at(-1);
 // The permanent lobby is a navigation target, not a rewrite of a match or result.
 const matchIds=managed?items.filter(x=>x.kind==='multiplayer').map(x=>x.key.split(':')[1]).filter(x=>lobbyCode.test(x)):[];
 const links=matchIds.length?await all(db,`SELECT a.id,a.lobby_code AS code,a.ordinal,a.state AS matchState,l.state AS lobbyState
  FROM arena_matches a JOIN arena_lobbies l ON l.code=a.lobby_code
  LEFT JOIN arena_lobby_members lm ON lm.lobby_code=a.lobby_code AND lm.player_id=?
  WHERE a.id IN (${matchIds.map(()=>'?').join(',')}) AND lm.player_id IS NOT NULL`,p.id,...matchIds):[];
 const byMatch=new Map(links.map(x=>[x.id,x]));
 return json({items:items.map(x=>{
  const link=x.kind==='multiplayer'?byMatch.get(x.key.split(':')[1]):null;
  const managedMatch=link?.ordinal>1,open=link?.lobbyState==='open';
  return {...x,...(managedMatch?{state:link.matchState==='playing'?'active':link.matchState==='finished'?'completed':'interrupted',expiresAt:null}:{}),
   resumable:managedMatch?open&&link.matchState==='playing':!!x.resumable,...(open?{lobbyCode:link.code}:{})};
 }),nextCursor:rows.length>limit?JSON.stringify([last.createdAt,last.key]):null,observedAt:t});
}
export async function v8Activity(request,env){
 const url=new URL(request.url),path=url.pathname;
 const recovery=path==='/api/v8/arena-recovery',managed=env.SA_ARENA_MODEL==='1';
 if(recovery?!managed:!['/api/v8/activity-history','/api/v8/individual-challenge/start'].includes(path))return null;
 try{
  if(request.method!==(path.endsWith('/start')?'POST':'GET'))fail(405,'Method not allowed');
  if(request.method==='POST'&&request.headers.get('Origin')!==url.origin)fail(403,'Origin rejected');
  if(!cookie(request))fail(401,'Sign in required');const db=env.DB;await verifyDatabase(db);const p=await auth(request,db);
  return recovery?await recoverArena(db,p,url):path.endsWith('/start')?await start(db,p,await body(request)):await archive(db,p,url,managed);
 }catch(e){if(e instanceof HttpError)return httpErrorResponse(e);return json({error:'Service temporarily unavailable'},503)}
}
