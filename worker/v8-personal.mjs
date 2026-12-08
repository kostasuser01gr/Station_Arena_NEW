import { ROOM_IDLE_MS } from './room-lifecycle.mjs';
// Authoritative private workspace routes; never return raw answers or credentials.
import {verifyDatabase,auth,body,cookie,hash,json,HttpError,publicQuestion,pick,pickMistake,pickSpaced,enforcePracticeIsolation,viableExamSql} from './index.mjs';
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>q(db,sql,...args).first();
const all=async(db,sql,...args)=>(await q(db,sql,...args).all()).results;
const fail=(s,m)=>{throw new HttpError(s,m)};
export const isOperationId=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
export async function reserveMutation(db,id){
 const day=new Date().toISOString().slice(0,10);
 const r=await q(db,'INSERT INTO daily_budget VALUES(?,?,1) ON CONFLICT(player_id,day) DO UPDATE SET mutations=mutations+1 WHERE mutations<250',id,day).run();
 if(!r.meta.changes)fail(429,'Daily activity limit reached');
}
export async function readPreferences(db,id){
 const p=await first(db,'SELECT locale,theme,daily_goal,avatar,share_contributions,revision,updated_at FROM v8_preferences WHERE player_id=?',id);
 return p?{locale:p.locale,theme:p.theme,dailyGoal:p.daily_goal,avatar:p.avatar,shareContributions:!!p.share_contributions,revision:p.revision,updatedAt:p.updated_at}:{locale:'el',theme:'dark',dailyGoal:5,avatar:'mint',shareContributions:false,revision:0,updatedAt:0};
}
async function preferences(db,p,b){
 if(Object.keys(b).sort().join(',')!=='avatar,dailyGoal,expectedRevision,locale,operationId,shareContributions,theme'||!isOperationId(b.operationId)||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0||!['el','en'].includes(b.locale)||!['light','dark','oled','contrast'].includes(b.theme)||!Number.isInteger(b.dailyGoal)||b.dailyGoal<1||b.dailyGoal>50||!['mint','blue','amber','violet'].includes(b.avatar)||typeof b.shareContributions!=='boolean')fail(400,'Invalid preference update');
 const fingerprint=await hash(JSON.stringify([b.expectedRevision,b.locale,b.theme,b.dailyGoal,b.avatar,b.shareContributions]));
 const receipt=()=>first(db,'SELECT request_hash,applied_revision FROM v8_preference_operations WHERE player_id=? AND operation_id=?',p.id,b.operationId);
 let prior=await receipt();
 if(prior){if(prior.request_hash!==fingerprint)fail(409,'Operation identifier conflict');return json({preferences:await readPreferences(db,p.id),appliedRevision:prior.applied_revision,replayed:true})}
 await reserveMutation(db,p.id);
 const t=Date.now();
 await db.batch([
  q(db,'INSERT OR IGNORE INTO v8_preferences(player_id) VALUES(?)',p.id),
  q(db,'INSERT OR IGNORE INTO v8_preference_operations(player_id,operation_id,request_hash,applied_revision,created_at) SELECT player_id,?,?,revision+1,? FROM v8_preferences WHERE player_id=? AND revision=?',b.operationId,fingerprint,t,p.id,b.expectedRevision),
  q(db,'UPDATE v8_preferences SET locale=?,theme=?,daily_goal=?,avatar=?,share_contributions=?,revision=revision+1,updated_at=? WHERE player_id=? AND revision=? AND EXISTS(SELECT 1 FROM v8_preference_operations o WHERE o.player_id=v8_preferences.player_id AND o.operation_id=? AND o.request_hash=? AND o.applied_revision=v8_preferences.revision+1)',b.locale,b.theme,b.dailyGoal,b.avatar,Number(b.shareContributions),t,p.id,b.expectedRevision,b.operationId,fingerprint)
 ]);
 prior=await receipt();
 if(!prior||prior.request_hash!==fingerprint)fail(409,'Saved preferences changed; reload before updating');
 return json({preferences:await readPreferences(db,p.id),appliedRevision:prior.applied_revision,replayed:false});
}
const completed="(a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished'))";
async function history(db,p,url){
 const raw=url.searchParams.get('limit')??'25';
 if(!/^\d{1,2}$/.test(raw)||Number(raw)<1||Number(raw)>50)fail(400,'Invalid history page size');
 const limit=Number(raw),cursor=url.searchParams.get('cursor');let args=[p.id],where='';
 if(cursor!==null){
  if(cursor.length>240)fail(400,'Invalid history cursor');
  let c;try{c=JSON.parse(cursor)}catch{fail(400,'Invalid history cursor')}
  if(!Array.isArray(c)||c.length!==2||!Number.isSafeInteger(c[0])||c[0]<0||typeof c[1]!=='string'||c[1].length>160)fail(400,'Invalid history cursor');
  where=' AND (a.created,a.id)<(?,?)';args.push(c[0],c[1]);
 }
 const rows=await all(db,"SELECT a.id,a.created,a.question_id questionId,q.category categoryId,a.correct,a.points,CASE WHEN a.room_id IS NOT NULL THEN 'multiplayer' WHEN a.id LIKE 'exam:%' THEN 'exam' ELSE 'practice' END mode FROM attempts a JOIN questions q ON q.id=a.question_id WHERE a.player_id=? AND "+completed+where+" ORDER BY a.created DESC,a.id DESC LIMIT ?",...args,limit+1);
 const items=rows.slice(0,limit),last=items.at(-1);
 return json({items:items.map(x=>({...x,correct:!!x.correct,completedAt:new Date(x.created).toISOString()})),nextCursor:rows.length>limit?JSON.stringify([last.created,last.id]):null});
}
const pendingSql="SELECT pr.id,pr.started,pr.expires,q.id question_id,q.category,q.difficulty,q.prompt,q.options FROM practice pr JOIN questions q ON q.id=pr.question_id AND q.enabled=1 WHERE pr.player_id=? AND pr.expires>=? AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.id=pr.id AND a.player_id=pr.player_id)";
const pendingPractice=(db,p,t)=>first(db,pendingSql+' ORDER BY pr.started DESC,pr.id DESC LIMIT 1',p.id,t);
const practiceDto=r=>r?{id:r.id,expiresAt:r.expires,question:publicQuestion({id:r.question_id,category:r.category,difficulty:r.difficulty,prompt:r.prompt,options:r.options},r.id)}:null;
async function startPractice(db,p,b){
 if(!isOperationId(b.operationId)||Object.keys(b).some(k=>!['category','review','spaced','operationId'].includes(k))||(b.category!==null&&b.category!==undefined&&(typeof b.category!=='string'||!b.category.trim()||b.category.length>40))||(b.review!==undefined&&typeof b.review!=='boolean')||(b.spaced!==undefined&&typeof b.spaced!=='boolean')||(b.review&&b.spaced))fail(400,'Invalid practice request');
 const category=b.category?.trim()||null,review=!!b.review,spaced=!!b.spaced;
 const digest=await hash(JSON.stringify([category,review,spaced]));
 const receipt=()=>first(db,'SELECT request_hash,practice_id FROM v8_practice_operations WHERE player_id=? AND operation_id=?',p.id,b.operationId);
 const response=async prior=>{
  if(prior.request_hash!==digest)fail(409,'Operation identifier conflict');
  const row=await first(db,pendingSql+' AND pr.id=?',p.id,Date.now(),prior.practice_id);
  if(!row)fail(410,'Practice already completed, withdrawn or expired');
  await enforcePracticeIsolation(db,p);
  return json({...practiceDto(row),resumed:true});
 };
 let prior=await receipt();if(prior)return response(prior);
 await enforcePracticeIsolation(db,p);await reserveMutation(db,p.id);
 const t=Date.now(),id=crypto.randomUUID();
 const existing=await pendingPractice(db,p,t);
 const selected=existing?null:review?await pickMistake(db,p,category):spaced?await pickSpaced(db,p,category,t):await pick(db,p,category);
 if(!existing&&!selected)fail(404,review?'No mistakes to review':'No approved questions');
 const batch=[];
 if(selected)batch.push(q(db,`INSERT INTO practice(id,player_id,question_id,started,expires) SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM v8_practice_operations WHERE player_id=? AND operation_id=?) AND NOT EXISTS(SELECT 1 FROM practice pr JOIN questions q ON q.id=pr.question_id AND q.enabled=1 WHERE pr.player_id=? AND pr.expires>=? AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.id=pr.id AND a.player_id=pr.player_id)) AND NOT EXISTS(SELECT 1 FROM exams e WHERE e.player_id=? AND e.status='active' AND e.expires>=? AND ${viableExamSql('e')}) AND EXISTS (SELECT 1 FROM questions WHERE id=? AND enabled=1)`,id,p.id,selected.id,t,t+900000,p.id,b.operationId,p.id,t,p.id,t,selected.id));
 batch.push(q(db,`INSERT OR IGNORE INTO v8_practice_operations(player_id,operation_id,request_hash,practice_id,created_at) SELECT pr.player_id,?,?,pr.id,? FROM practice pr JOIN questions q ON q.id=pr.question_id AND q.enabled=1 WHERE pr.player_id=? AND pr.expires>=? AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.id=pr.id AND a.player_id=pr.player_id) AND NOT EXISTS(SELECT 1 FROM exams e WHERE e.player_id=? AND e.status='active' AND e.expires>=? AND ${viableExamSql('e')}) ORDER BY pr.started DESC,pr.id DESC LIMIT 1`,b.operationId,digest,t,p.id,t,p.id,t));
 await db.batch(batch);prior=await receipt();if(!prior){if(selected&&!await first(db,'SELECT 1 FROM questions WHERE id=? AND enabled=1',selected.id))throw new HttpError(409,'Question withdrawn','QUESTION_WITHDRAWN');fail(409,'Practice state changed; resume the active activity');}
 return response(prior);
}
export async function v8Personal(request,env){
 const url=new URL(request.url),path=url.pathname,methods={'/api/v8/preferences':['GET','POST'],'/api/v8/history':['GET'],'/api/v8/activities':['GET'],'/api/v8/practice/resume':['GET'],'/api/practice/new':['POST']};
 if(!Object.hasOwn(methods,path))return null;
 try{
  if(!methods[path].includes(request.method))fail(405,'Method not allowed');
  if(request.method==='POST'&&request.headers.get('Origin')!==url.origin)fail(403,'Origin rejected');
  if(!cookie(request))fail(401,'Sign in required');
  const db=env.DB;await verifyDatabase(db);const p=await auth(request,db);
  if(path==='/api/v8/preferences')return request.method==='GET'?json(await readPreferences(db,p.id)):await preferences(db,p,await body(request));
  if(path==='/api/v8/history')return await history(db,p,url);
  if(path==='/api/practice/new')return await startPractice(db,p,await body(request));
  if(path==='/api/v8/practice/resume'){await enforcePracticeIsolation(db,p);return json({practice:practiceDto(await pendingPractice(db,p,Date.now()))})}
  const t=Date.now();
  const managed=env.SA_ARENA_MODEL==='1';
  const [practice,exam,room]=await Promise.all([pendingPractice(db,p,t),first(db,`SELECT e.id,e.expires FROM exams e WHERE e.player_id=? AND e.status='active' AND e.expires>=? AND ${viableExamSql('e')} ORDER BY e.created DESC,e.id DESC LIMIT 1`,p.id,t),
   first(db,managed?`SELECT r.id,r.status,r.deadline,l.code AS lobbyCode
    FROM rooms r JOIN members m ON r.id=m.room_id
    LEFT JOIN arena_matches a ON a.id=r.id
    LEFT JOIN arena_lobbies l ON l.code=a.lobby_code AND l.state='open' AND EXISTS(SELECT 1 FROM arena_lobby_members lm WHERE lm.lobby_code=l.code AND lm.player_id=m.player_id)
    WHERE m.player_id=? AND ((a.ordinal>1 AND a.state='playing' AND l.code IS NOT NULL) OR
      ((a.ordinal IS NULL OR a.ordinal=1 AND a.state='playing') AND r.status<>'finished' AND MAX(r.created,r.deadline)>?))
    ORDER BY r.created DESC,r.id DESC LIMIT 1`:"SELECT r.id,r.status,r.deadline FROM rooms r JOIN members m ON r.id=m.room_id WHERE m.player_id=? AND r.status<>'finished' AND MAX(r.created,r.deadline)>? ORDER BY r.created DESC,r.id DESC LIMIT 1",p.id,t-ROOM_IDLE_MS)]);
  return json({practice:exam?null:practiceDto(practice),exam,room,observedAt:t});
 }catch(e){if(e instanceof HttpError)return json({error:e.message,...(e.code?{code:e.code}:{})},e.status);return json({error:'Service temporarily unavailable'},503)}
}
