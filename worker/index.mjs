import { ROOM_IDLE_MS, roomExpiresAt, liveRoomSql } from './room-lifecycle.mjs';
import { LIFETIME_TOTALS_SQL } from './lifetime-totals.mjs';
const encoder = new TextEncoder();
const DEPLOYMENT_ID = 'station-arena-new:ed77168a-1734-4671-9bb5-88efb5c18205';
async function verifyDatabase(db) {
 if (!db) fail(503,'Database unavailable');
 const identity = await first(db,'SELECT deployment_id FROM sa_new_identity WHERE singleton=1');
 if(identity?.deployment_id !== DEPLOYMENT_ID) fail(503,'Database identity rejected');
}
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2,'0')).join('');
export const hash = async s => hex(await crypto.subtle.digest('SHA-256',encoder.encode(s)));
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const documentSecurity = {'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; worker-src 'self'; manifest-src 'self'",'Permissions-Policy':"camera=(), microphone=(), geolocation=(), payment=(), usb=()"};
const security = {...documentSecurity,'Cache-Control':'no-store'};
function protectAsset(response,origin){const headers=new Headers(response.headers);for(const [key,value] of Object.entries(documentSecurity))headers.set(key,value);if(headers.get('content-type')?.toLowerCase().includes('text/html')){headers.set('Cache-Control','no-store');const u=new URL(origin);if(u.protocol==='https:')headers.set('Content-Security-Policy',documentSecurity['Content-Security-Policy'].replace("connect-src 'self'","connect-src 'self' wss://"+u.host));}return new Response(response.body,{status:response.status,statusText:response.statusText,headers});}
const json = (body,status=200,headers={}) => new Response(JSON.stringify(body),{status,headers:{...security,'Content-Type':'application/json; charset=utf-8',...headers}});
class HttpError extends Error {constructor(status,message,code){super(message);this.status=status;this.code=code;}}
const fail=(s,m,code)=>{throw new HttpError(s,m,code)};
const query=(db,sql,...params)=>db.prepare(sql).bind(...params);
const first=(db,sql,...params)=>query(db,sql,...params).first();
const all=async(db,sql,...params)=>(await query(db,sql,...params).all()).results;
const run=(db,sql,...params)=>query(db,sql,...params).run();
const now=()=>Date.now();
// Shared authenticated mutation pressure guard. Never a daily usage quota.
async function reserveAuthenticatedMutation(db,playerId){
 const t=now(),windowMs=60000,burst=120;
 const result=await run(db,`INSERT INTO authenticated_activity_burst(player_id,window_start,mutations) VALUES(?,?,1)
  ON CONFLICT(player_id) DO UPDATE SET
  window_start=CASE WHEN window_start<=?-? THEN excluded.window_start ELSE window_start END,
  mutations=CASE WHEN window_start<=?-? THEN 1 ELSE mutations+1 END
  WHERE window_start<=?-? OR mutations<?`,playerId,t,t,windowMs,t,windowMs,t,windowMs,burst);
 if(!result.meta.changes)fail(429,'Temporarily busy; retry shortly','ACTIVITY_BURST_PRESSURE');
}
function httpErrorResponse(e){return json({error:e.message,...(e.code?{code:e.code}:{})},e.status,e.code==='ACTIVITY_BURST_PRESSURE'?{'Retry-After':'60'}:{})}

const cookie=(r)=>r.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-sa_new_session=([a-f0-9]{64})(?:;|$)/)?.[1];
const sessionCookie=(v,age)=>`__Host-sa_new_session=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
function text(v,max=100){if(typeof v!=='string'||!v.trim()||v.length>max)fail(400,'Invalid input');return v.trim()}
async function body(r){
 if(r.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')fail(415,'JSON required');
 const size=r.headers.get('content-length');if(size!==null&&(!/^\d+$/.test(size)||Number(size)>4096))fail(413,'Request too large');
 if(!r.body)fail(400,'Invalid JSON');const reader=r.body.getReader(), chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>4096){await reader.cancel();fail(413,'Request too large')}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 try{const b=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!b||Array.isArray(b)||typeof b!=='object')throw Error();return b}catch{fail(400,'Invalid JSON')}
}
// Stable per-attempt permutation; option IDs remain authoritative, never positions.
// The public DTO is a whitelist, including nested localized text. Never forward raw bank objects.
function publicLocalizedText(value){if(!value||typeof value.el!=='string'||typeof value.en!=='string')fail(503,'Question content unavailable');return {el:value.el,en:value.en};}
// Optional format metadata uses the existing prompt JSON envelope. Legacy rows remain single-choice.
function questionFormat(q){
 const prompt=JSON.parse(q.prompt),kind=prompt.kind??'single',options=JSON.parse(q.options);
 if(!['single','multiple','sequence'].includes(kind)||!Array.isArray(options)||options.length<2||new Set(options.map(o=>o?.id)).size!==options.length||options.some(o=>typeof o?.id!=='string'||!o.id||o.id.length>40))fail(503,'Question content unavailable');
 const ids=options.map(o=>o.id);
 return {kind,prompt,options,ids};
}
function gradeQuestion(q,submitted){
 const {kind,ids}=questionFormat(q);
 let key;
 try{key=kind==='single'?[q.answer]:JSON.parse(q.answer)}catch{fail(503,'Question content unavailable')}
 if(!Array.isArray(key)||new Set(key).size!==key.length||key.some(id=>!ids.includes(id))||(kind==='single'&&key.length!==1)||(kind==='multiple'&&(key.length<2||key.length>=ids.length))||(kind==='sequence'&&key.length!==ids.length))fail(503,'Question content unavailable');

 if(kind==='single'){const option=text(submitted,40);if(!ids.includes(option))fail(400,'Invalid option');return {option,correct:option===key[0],feedback:{correctOptionId:key[0]}}}
 if(!Array.isArray(submitted)||!submitted.length||submitted.length>ids.length||new Set(submitted).size!==submitted.length||submitted.some(id=>typeof id!=='string'||!ids.includes(id))||(kind==='sequence'&&submitted.length!==ids.length))fail(400,'Invalid options');
 const chosen=kind==='multiple'?[...submitted].sort():submitted;
 const expected=kind==='multiple'?[...key].sort():key;
 const correct=chosen.length===expected.length&&chosen.every((id,i)=>id===expected[i]);
 return {option:JSON.stringify(chosen),correct,feedback:{correctOptionIds:key}};
}
function publicQuestion(q,scope){const {kind,prompt,options:stored}=questionFormat(q);const options=stored.map(o=>({id:o.id,text:publicLocalizedText(o.text)}));let seed=2166136261;for(const c of String(scope)){seed=Math.imul(seed^c.charCodeAt(0),16777619)>>>0}for(let i=options.length-1;i>0;i--){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const j=seed%(i+1);[options[i],options[j]]=[options[j],options[i]]}return {id:q.id,categoryId:q.category,difficulty:q.difficulty,prompt:publicLocalizedText(prompt),options,...(kind==='single'?{}:{kind})}}
const publicPlayer=p=>({id:p.id,displayName:p.name,createdAt:''});
async function auth(r,db){const c=cookie(r);if(!c)fail(401,'Sign in required');const p=await first(db,'SELECT p.id,p.name,s.expires sessionExpires FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.expires>? AND p.active=1',await hash(c),now());if(!p)fail(401,'Session expired');return p;}
// Renew only an already authenticated browser session, at most once per 12-hour window.
// Expired, revoked and inactive identities cannot be revived by a name or cookie.
async function continuingSessionHeaders(r,db,p,openMarker){
 const t=now();
 if(p.sessionExpires>t+1296000000)return {};
 // Only new browser-associated profiles use the longer rolling session. Legacy
 // deployments without the V8 schema never pass the successor environment flag.
 const extended=openMarker&&await first(db,'SELECT 1 FROM v8_participant_registry WHERE player_id=? AND evidence_ref=?',p.id,openMarker);
 const age=extended?2592000:86400, window=age*500;
 if(p.sessionExpires>t+window)return {};
 const token=cookie(r);
 if(!token)fail(401,'Sign in required');
 const sid=await hash(token);
 const renewed=await run(db,`UPDATE sessions SET expires=? WHERE id=? AND player_id=? AND expires>? AND expires<=? AND EXISTS (SELECT 1 FROM players WHERE id=? AND active=1)`,t+age*1000,sid,p.id,t,t+window,p.id);
 if(renewed.meta.changes)return {'Set-Cookie':sessionCookie(token,age)};
 const current=await first(db,'SELECT s.expires FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.player_id=? AND s.expires>? AND p.active=1',sid,p.id,t);
 if(!current)fail(401,'Session expired');
 return {'Set-Cookie':sessionCookie(token,Math.max(1,Math.floor((current.expires-t)/1000)))};
}
// Journal statements execute in the same D1 batch as their authoritative mutation.
// A rejected or rolled-back mutation cannot create an event. Retries reuse its operation ID.
const appendEvent=(db,select,...args)=>query(db,`INSERT INTO room_events(room_id,revision,operation,kind,player_id,round,status) ${select} ON CONFLICT(room_id,operation) DO NOTHING`,...args);
const memberEvent=(db,id,player)=>appendEvent(db,`SELECT r.id,COALESCE((SELECT MAX(e.revision) FROM room_events e WHERE e.room_id=r.id),0)+1,'member:'||m.player_id,'membership',m.player_id,r.round,r.status FROM rooms r JOIN members m ON m.room_id=r.id WHERE r.id=? AND m.player_id=?`,id,player);
const roundEvent=(db,id,round,status)=>appendEvent(db,`SELECT r.id,COALESCE((SELECT MAX(e.revision) FROM room_events e WHERE e.room_id=r.id),0)+1,'round:'||r.round||':'||r.status,'round',NULL,r.round,r.status FROM rooms r WHERE r.id=? AND r.round=? AND r.status=?`,id,round,status);
const answerEvent=(db,id,room,player,round)=>appendEvent(db,`SELECT a.room_id,COALESCE((SELECT MAX(e.revision) FROM room_events e WHERE e.room_id=a.room_id),0)+1,'answer:'||a.round||':'||a.player_id,'answered',a.player_id,a.round,'active' FROM attempts a WHERE a.id=? AND a.room_id=? AND a.player_id=? AND a.round=?`,id,room,player,round);
// One SQL statement: room metadata, membership, scores, revision and question are read from one snapshot.
async function snapshot(db,id,p){
 const rows=await all(db,`WITH score AS MATERIALIZED (
 SELECT a.player_id, SUM(CASE WHEN a.round<mr.round OR mr.status='finished' THEN a.points ELSE 0 END) points,
 MAX(CASE WHEN a.round=mr.round THEN 1 ELSE 0 END) answered
 FROM attempts a JOIN rooms mr ON mr.id=a.room_id
 WHERE a.room_id=?2 AND EXISTS(SELECT 1 FROM members mv WHERE mv.room_id=?2 AND mv.player_id=?1)
 GROUP BY a.player_id
 )
 SELECT r.id room_id,r.host,r.status,r.round,r.deadline,r.created,
 COALESCE((SELECT MAX(e.revision) FROM room_events e WHERE e.room_id=r.id),0) revision,
 p.id player_id,p.name,COALESCE(score.points,0) points,COALESCE(score.answered,0) answered,
 q.id question_id,q.category,q.difficulty,q.prompt,q.options
 FROM rooms r JOIN members viewer ON viewer.room_id=r.id AND viewer.player_id=?1
 JOIN members m ON m.room_id=r.id JOIN players p ON p.id=m.player_id
 LEFT JOIN score ON score.player_id=m.player_id
 LEFT JOIN questions q ON q.id=r.question_id AND q.enabled=1 AND r.status='active'
 WHERE r.id=?2 ORDER BY points DESC,p.id`,p.id,id);
 if(!rows.length)fail(404,'Room not found');const r=rows[0];
 const serverNow=now(),expiresAt=roomExpiresAt(r);
 if(r.status!=='finished'&&expiresAt<=serverNow)fail(410,'Room expired');
 const question=r.question_id?publicQuestion({id:r.question_id,category:r.category,difficulty:r.difficulty,prompt:r.prompt,options:r.options},`${id}:${r.round}:${p.id}`):null;
 return {id,status:r.status,round:r.round,revision:r.revision,deadline:r.deadline,serverNow,expiresAt,host:r.host===p.id,players:rows.map(x=>({id:x.player_id,name:x.name,points:x.points,answered:x.answered})),question};
}
export const viableExamSql=(alias)=>`NOT EXISTS (SELECT 1 FROM exam_items ei JOIN questions eq ON eq.id=ei.question_id WHERE ei.exam_id=${alias}.id AND eq.enabled<>1
  AND NOT EXISTS (SELECT 1 FROM exam_answers ea WHERE ea.exam_id=ei.exam_id AND ea.position=ei.position))`;
async function activeExam(db,p){return first(db,`SELECT e.id FROM exams e WHERE e.player_id=? AND e.status='active' AND e.expires>=? AND ${viableExamSql('e')} ORDER BY e.created DESC,e.id DESC LIMIT 1`,p.id,now());}
// Both authenticated HTTP progression and the room coordinator use the same D1 guards.
async function advanceRoom(db,id,p,expectedRound,arenaModel=false){
 const room=await snapshot(db,id,p),t=now();
  if(expectedRound!==room.round)fail(409,'Stale round');
  if(room.status==='finished')fail(409,'Match finished');
  if(!room.host&&(room.status!=='active'||room.deadline>t))fail(403,'Host only');
  if(room.round===0){const count=await first(db,'SELECT COUNT(*) n FROM questions WHERE enabled=1');if(count.n<5)fail(409,'Insufficient approved questions');}
  if(room.status==='active'&&room.deadline>t&&!room.players.every(x=>x.answered))fail(409,'Round still active');
  // After the stored deadline, any existing member may advance; only the host can start.
  // Concurrent admissions and advance retries are each checked inside the D1 write.
  const canAdvance=`id=? AND round=? AND status<>'finished' AND ${liveRoomSql()}
    ${arenaModel?"AND NOT EXISTS (SELECT 1 FROM arena_matches am WHERE am.id=rooms.id AND (am.ordinal>1 OR (am.ordinal=1 AND am.state='abandoned')))":""}
    AND EXISTS (SELECT 1 FROM members m WHERE m.room_id=rooms.id AND m.player_id=?)
    AND (? IS NULL OR EXISTS (SELECT 1 FROM sessions s JOIN players p ON p.id=s.player_id AND p.active=1 WHERE s.id=? AND s.player_id=? AND s.expires>?))
    AND ((status='active' AND deadline<=?) OR (host=? AND (status='lobby' OR NOT EXISTS
      (SELECT 1 FROM members m WHERE m.room_id=rooms.id AND NOT EXISTS
        (SELECT 1 FROM attempts a WHERE a.room_id=m.room_id AND a.player_id=m.player_id AND a.round=rooms.round)))))`;
  const session=p.automationSession??null,guard=[id,room.round,t-ROOM_IDLE_MS,p.id,session,session,p.id,t,t,p.id];
  if(room.round>=5){await db.batch([query(db,`UPDATE rooms SET status='finished' WHERE ${canAdvance} AND status='active'`,...guard),roundEvent(db,id,5,'finished')]);}
  else{
   const q=await first(db,`SELECT q.* FROM questions q WHERE q.enabled=1 AND NOT EXISTS (SELECT 1 FROM room_rounds a WHERE a.room_id=? AND a.question_id=q.id) AND q.id<>COALESCE(?, '') ORDER BY RANDOM() LIMIT 1`,id,room.question?.id??null);
   if(!q)fail(409,'Insufficient approved questions');
   await db.batch([query(db,`INSERT OR IGNORE INTO room_rounds(room_id,round,question_id) SELECT id,round+1,? FROM rooms WHERE ${canAdvance}`,q.id,...guard),query(db,`UPDATE rooms SET status='active',round=round+1,question_id=(SELECT question_id FROM room_rounds WHERE room_id=? AND round=?),deadline=? WHERE ${canAdvance}`,id,room.round+1,t+45000,...guard),roundEvent(db,id,room.round+1,'active')]);
  }
  const next=await snapshot(db,id,p);
  if(next.round===room.round&&next.status===room.status)fail(409,'Round still active');
  return next;
}
async function enforcePracticeIsolation(db,p){if(await activeExam(db,p))fail(409,'Finish the active exam before practicing');}
async function pick(db,p,category,linked=false){
 const scope=linked?'a.player_id IN (SELECT ? UNION ALL SELECT legacy_player_id FROM v8_legacy_links WHERE registry_player_id=?)':'a.player_id=?',ids=linked?[p.id,p.id]:[p.id];
 const completed="(a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished'))";
 const recent=await all(db,`SELECT a.question_id,a.correct FROM attempts a WHERE ${scope} AND ${completed} ORDER BY a.created DESC LIMIT 8`,...ids);
 const accuracy=recent.length?recent.reduce((n,a)=>n+a.correct,0)/recent.length:0;
 const target=recent.length<3?1:accuracy>=.85?3:accuracy>=.6?2:1;
 const filter=category?' AND q.category=?':'';
 return first(db,`SELECT q.* FROM questions q WHERE q.enabled=1${filter} ORDER BY CASE WHEN q.id IN (SELECT a.question_id FROM attempts a WHERE ${scope} AND ${completed} ORDER BY a.created DESC LIMIT 5) THEN 1 ELSE 0 END, ABS(q.difficulty-?), (SELECT COUNT(*) FROM attempts a WHERE ${scope} AND a.question_id=q.id AND a.correct=1 AND ${completed}), RANDOM() LIMIT 1`,...(category?[category,...ids,target,...ids]:[...ids,target,...ids]));
}
// Opt-in spaced practice. Bounded completed history, no client authority, no answer exposure.
async function pickSpaced(db,p,category,t,linked=false){
 const scope=linked?'a.player_id IN (SELECT ? UNION ALL SELECT legacy_player_id FROM v8_legacy_links WHERE registry_player_id=?)':'a.player_id=?',ids=linked?[p.id,p.id]:[p.id];
 const filter=category?' AND q.category=?':'';
 const row=await first(db,`WITH recent AS (
 SELECT a.question_id,a.correct,a.created,a.id FROM attempts a
 WHERE ${scope} AND (a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished'))
 ORDER BY a.created DESC,a.id DESC LIMIT 500
 ), ranked AS (
 SELECT question_id,correct,created,id,ROW_NUMBER() OVER(PARTITION BY question_id ORDER BY created DESC,id DESC) pos FROM recent
 ), latest AS (
 SELECT a.question_id,a.created + CASE WHEN a.correct=0 THEN 0
 WHEN b.correct=1 AND c.correct=1 THEN 604800000 WHEN b.correct=1 THEN 259200000 ELSE 86400000 END due
 FROM ranked a LEFT JOIN ranked b ON a.question_id=b.question_id AND b.pos=2
 LEFT JOIN ranked c ON a.question_id=c.question_id AND c.pos=3 WHERE a.pos=1
 )
 SELECT q.* FROM questions q JOIN latest l ON l.question_id=q.id
 WHERE q.enabled=1 AND l.due<=? AND q.id NOT IN(SELECT question_id FROM recent ORDER BY created DESC,id DESC LIMIT 5)${filter}
 ORDER BY l.due,q.id LIMIT 1`,...(category?[...ids,t,category]:[...ids,t]));
 return row??pick(db,p,category,linked);
}
async function pickMistake(db,p,category,linked=false){
 const scope=linked?'a.player_id IN (SELECT ? UNION ALL SELECT legacy_player_id FROM v8_legacy_links WHERE registry_player_id=?)':'a.player_id=?',ids=linked?[p.id,p.id]:[p.id];
 const filter=category?' AND q.category=?':'';
 // Only the authenticated player's completed history. Bounded by the same 500-attempt profile window.
 return first(db,`WITH recent AS (
 SELECT a.question_id,a.correct,a.created,a.id FROM attempts a
 WHERE ${scope} AND (a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished'))
 ORDER BY a.created DESC,a.id DESC LIMIT 500
 ), ranked AS (
 SELECT question_id,correct,created,ROW_NUMBER() OVER (PARTITION BY question_id ORDER BY created DESC,id DESC) AS position FROM recent
 )
 SELECT q.* FROM ranked a JOIN questions q ON q.id=a.question_id
 WHERE a.position=1 AND a.correct=0 AND q.enabled=1${filter}
 ORDER BY a.created ASC,q.id ASC LIMIT 1`,...(category?[...ids,category]:ids));
}
async function answer(db,q,p,id,submitted,room=null,round=null,started=now(),deadline=now()+1,managed=null){const {option,correct,feedback}=gradeQuestion(q,submitted);const points=correct?80+40*q.difficulty:0;const at=now();let result;if(room){const gate=managed?` AND EXISTS (SELECT 1 FROM arena_matches am JOIN arena_match_round_lifecycle l ON l.match_id=am.id WHERE am.id=r.id AND am.state='playing' AND l.round=r.round AND l.generation=? AND l.phase='open' AND l.deadline>?) AND EXISTS (SELECT 1 FROM sessions s JOIN players a ON a.id=s.player_id AND a.active=1 WHERE s.id=? AND s.player_id=? AND s.expires>?)`:'';const extra=managed?[managed.generation,at,managed.sessionId,p.id,at]:[];await db.batch([query(db,`INSERT OR IGNORE INTO attempts(id,player_id,question_id,room_id,round,answer,correct,points,created) SELECT ?,?,?,?,?,?,?,?,? FROM rooms r JOIN members m ON r.id=m.room_id WHERE r.id=? AND m.player_id=? AND r.status='active' AND r.round=? AND r.question_id=? AND r.deadline>? AND EXISTS (SELECT 1 FROM questions current_question WHERE current_question.id=r.question_id AND current_question.enabled=1)${gate}`,id,p.id,q.id,room,round,option,Number(correct),points,at,room,p.id,round,q.id,at,...extra),answerEvent(db,id,room,p.id,round)])}else{result=await run(db,`INSERT OR IGNORE INTO attempts(id,player_id,question_id,answer,correct,points,created) SELECT ?,?,?,?,?,?,? FROM practice WHERE id=? AND player_id=? AND question_id=? AND expires>=? AND EXISTS (SELECT 1 FROM questions current_question WHERE current_question.id=practice.question_id AND current_question.enabled=1) AND NOT EXISTS (SELECT 1 FROM exams e WHERE e.player_id=? AND e.status='active' AND e.expires>=? AND ${viableExamSql('e')})`,id,p.id,q.id,option,Number(correct),points,at,id,p.id,q.id,at,p.id,at)}const a=await first(db,'SELECT * FROM attempts WHERE id=? AND player_id=?',id,p.id);if(!a){if(!room&&!await first(db,'SELECT 1 FROM questions WHERE id=? AND enabled=1',q.id))fail(409,'Question withdrawn','QUESTION_WITHDRAWN');fail(409,'Answer window closed',room?'ROUND_EXPIRED':undefined);}return {attempt:{id:a.id,questionId:a.question_id,categoryId:q.category,correct:!!a.correct,responseMs:Math.max(0,a.created-started),points:a.points,completedAt:new Date(a.created).toISOString()},...feedback,explanation:JSON.parse(q.explanation),source:q.source};}
async function examSnapshot(db,id,p){const e=await first(db,'SELECT * FROM exams WHERE id=? AND player_id=?',id,p.id);if(!e)fail(404,'Exam not found');if(e.status==='active'&&e.expires<now())fail(410,'Exam expired');const total=await first(db,'SELECT COUNT(*) n FROM exam_items WHERE exam_id=?',id);const answered=await first(db,'SELECT COUNT(*) n,COALESCE(SUM(correct),0) correct,COALESCE(SUM(points),0) points FROM exam_answers WHERE exam_id=?',id);if(e.status==='finished')return {id,status:e.status,total:total.n,answered:answered.n,correct:answered.correct,points:answered.points,question:null};const item=await first(db,`SELECT i.position,q.* FROM exam_items i JOIN questions q ON q.id=i.question_id WHERE i.exam_id=? AND NOT EXISTS(SELECT 1 FROM exam_answers a WHERE a.exam_id=i.exam_id AND a.position=i.position) ORDER BY i.position LIMIT 1`,id);if(!item)fail(409,'Exam state requires recovery');if(!item.enabled)fail(409,'Question withdrawn','QUESTION_WITHDRAWN');return {id,status:e.status,total:total.n,answered:answered.n,position:item.position,question:publicQuestion(item,`${id}:${item.position}`),expires:e.expires};}
export default {async fetch(r,env){try{
 const u=new URL(r.url), db=env.DB;
 if(u.pathname==='/api')fail(404,'Not found');
 if(!u.pathname.startsWith('/api/')){if(!['GET','HEAD'].includes(r.method))fail(405,'Method not allowed');if(!env.ASSETS)fail(404,'Not found');return protectAsset(await env.ASSETS.fetch(r),u.origin)}
 // Reject requests which cannot access application data before spending D1 quota.
 if(!['GET','POST'].includes(r.method))fail(405,'Method not allowed');
 if(r.method==='POST' && r.headers.get('Origin')!==u.origin)fail(403,'Origin rejected');
 const path=u.pathname;
 if(path==='/api/health'&&r.method==='GET'){await verifyDatabase(db);return json({status:'ok',application:'station-arena-new'});}
 if(path==='/api/login'&&r.method==='POST'){
  const b=await body(r);
  if(Object.keys(b).length!==1||!Object.hasOwn(b,'name'))fail(400,'Enter a name only');
  const name=text(b.name,96).normalize('NFC');
  if(!name||/[\p{Cc}\p{Cf}]/u.test(name))fail(400,'Invalid name');
  await verifyDatabase(db);
  const current=cookie(r);
  if(current){
   const existing=await first(db,'SELECT p.id,p.name FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.expires>? AND p.active=1',await hash(current),now());
   if(existing){if(existing.name!==name)fail(409,'Sign out before starting a new profile');return json({profile:publicPlayer(existing)})}
  }
  // Names are display labels, never identity keys. Existing profiles cannot be claimed by name.
  const id=crypto.randomUUID(),secret=random(),t=now(),day=new Date(t).toISOString().slice(0,10);
  // Reuse the existing daily activity budget table; atomically bound new registrations.
  // Existing sessions and all existing participant records remain untouched.
  await db.batch([
   query(db,'INSERT INTO players(id,name,token_hash) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM (SELECT 1 FROM daily_budget WHERE day=? LIMIT 250))<250',id,name,await hash(random()),day),
   query(db,'INSERT INTO sessions(id,player_id,expires) SELECT ?,id,? FROM players WHERE id=?',await hash(secret),t+86400000,id),
   query(db,'INSERT INTO daily_budget(player_id,day,mutations) SELECT id,?,0 FROM players WHERE id=?',day,id)
  ]);
  if(!await first(db,'SELECT id FROM players WHERE id=?',id))fail(429,'Daily registration capacity reached');
  return json({profile:publicPlayer({id,name})},200,{'Set-Cookie':sessionCookie(secret,86400)});
 }
 // Recovery is optional and consumes a one-time 256-bit credential. Names never enter this path.
 if(path==='/api/recovery/exchange'&&r.method==='POST'){
  const b=await body(r);
  if(Object.keys(b).length!==1||typeof b.code!=='string'||! /^[a-f0-9]{64}$/.test(b.code))fail(400,'Invalid recovery code');
  await verifyDatabase(db);
  const t=now(),minute=Math.floor(t/60000),day=Math.floor(t/86400000),current=cookie(r);
  if(current&&await first(db,'SELECT 1 FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.expires>? AND p.active=1',await hash(current),t))fail(409,'Sign out before recovering a profile');
  const verifier=await hash('station-arena-recovery-v1:'+b.code);
  // A valid high-entropy one-time credential must not be blocked by unrelated invalid attempts.
  // Keep the existing abuse guard for invalid/replayed credentials; never disclose a profile.
  if(!await first(db,'SELECT 1 FROM recovery_credentials c JOIN players p ON p.id=c.player_id WHERE c.verifier=? AND p.active=1',verifier)){
   const rate=await run(db,`INSERT INTO recovery_budget VALUES(1,?,?,1,1)
   ON CONFLICT(singleton) DO UPDATE SET minute=excluded.minute,day=excluded.day,
   minute_count=CASE WHEN recovery_budget.minute=excluded.minute THEN minute_count+1 ELSE 1 END,
   day_count=CASE WHEN recovery_budget.day=excluded.day THEN day_count+1 ELSE 1 END
   WHERE (recovery_budget.minute<>excluded.minute OR minute_count<25) AND (recovery_budget.day<>excluded.day OR day_count<250)`,minute,day);
   if(!rate.meta.changes)return json({error:'Recovery temporarily limited'},429,{'Retry-After':'60'});
   fail(401,'Recovery code invalid or already used');
  }
  const secret=random(),sid=await hash(secret);
  // D1 batch is atomic. Only the winning exchange inserts a session and consumes the code.
  await db.batch([
   query(db,`INSERT INTO sessions(id,player_id,expires) SELECT ?,c.player_id,? FROM recovery_credentials c JOIN players p ON p.id=c.player_id WHERE c.verifier=? AND p.active=1`,sid,t+86400000,verifier),
   query(db,`DELETE FROM recovery_credentials WHERE verifier=? AND EXISTS(SELECT 1 FROM sessions s WHERE s.id=? AND s.player_id=recovery_credentials.player_id)`,verifier,sid)
  ]);
  const p=await first(db,'SELECT p.id,p.name FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.expires>? AND p.active=1',sid,t);
  if(!p)fail(401,'Recovery code invalid or already used');
  return json({profile:publicPlayer(p)},200,{'Set-Cookie':sessionCookie(secret,86400)});
 }
 if(!cookie(r))fail(401,'Sign in required');
 await verifyDatabase(db);
 const p=await auth(r,db);
 // Limit abusive bursts, not a participant's total daily learning or play.
 // One bounded row per participant; no reset task and no daily lockout.
 if(r.method==='POST'&&path!=='/api/logout'){
  await reserveAuthenticatedMutation(db,p.id);
 }

 if(path==='/api/recovery/status'&&r.method==='GET'){
  const enabled=!!await first(db,'SELECT 1 FROM recovery_credentials WHERE player_id=?',p.id);
  return json({enabled});
 }
 if(path==='/api/recovery/issue'&&r.method==='POST'){
  const b=await body(r);if(Object.keys(b).length)fail(400,'Invalid input');
  const code=random(),t=now(),sid=await hash(cookie(r)),verifier=await hash('station-arena-recovery-v1:'+code);
  const issued=await run(db,`INSERT INTO recovery_credentials(player_id,verifier,issued_at)
   SELECT p.id,?,? FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.player_id=? AND s.expires>? AND p.active=1
   ON CONFLICT(player_id) DO UPDATE SET verifier=excluded.verifier,issued_at=excluded.issued_at`,verifier,t,sid,p.id,t);
  if(!issued.meta.changes)fail(401,'Session expired');
  return json({code});
 }
 if(path==='/api/recovery/revoke'&&r.method==='POST'){
  const b=await body(r);if(Object.keys(b).length)fail(400,'Invalid input');
  const t=now(),sid=await hash(cookie(r));
  await run(db,`DELETE FROM recovery_credentials WHERE player_id=? AND EXISTS(SELECT 1 FROM sessions s JOIN players p ON p.id=s.player_id WHERE s.id=? AND s.player_id=? AND s.expires>? AND p.active=1)`,p.id,sid,p.id,t);
  return json({ok:true});
 }
 if(path==='/api/me'&&r.method==='GET'){const continuationHeaders=await continuingSessionHeaders(r,db,p,env.SA_OPEN_SESSION_MARKER);const totals=await first(db,LIFETIME_TOTALS_SQL,p.id,p.id);const rows=await all(db,`WITH recent AS (
 SELECT a.* FROM attempts a WHERE a.player_id=? AND (a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished'))
 ORDER BY a.created DESC,a.id DESC LIMIT 500
)
SELECT a.id,a.question_id questionId,q.category categoryId,a.correct,a.points,a.created,
CASE
 WHEN p.id IS NOT NULL AND a.created BETWEEN p.started AND p.expires THEN a.created-p.started
 WHEN e.id IS NOT NULL AND ea.created=a.created AND a.created BETWEEN e.created AND e.expires
 AND (i.position=1 OR prev.created IS NOT NULL)
 AND a.created>=CASE WHEN i.position=1 THEN e.created ELSE prev.created END
 THEN a.created-CASE WHEN i.position=1 THEN e.created ELSE prev.created END
 ELSE NULL END responseMs
FROM recent a JOIN questions q ON q.id=a.question_id
LEFT JOIN practice p ON p.id=a.id AND p.player_id=a.player_id AND p.question_id=a.question_id AND a.room_id IS NULL
LEFT JOIN exams e ON e.id=substr(a.id,6,36) AND a.id LIKE 'exam:%' AND e.player_id=a.player_id AND e.status='finished' AND a.room_id IS NULL
LEFT JOIN exam_items i ON i.exam_id=e.id AND i.question_id=a.question_id AND a.id='exam:'||e.id||':'||i.position
LEFT JOIN exam_answers ea ON ea.exam_id=e.id AND ea.position=i.position
LEFT JOIN exam_answers prev ON prev.exam_id=e.id AND prev.position=i.position-1
ORDER BY a.created DESC,a.id DESC`,p.id);const enabled=await all(db,`SELECT q.id,q.category,EXISTS(SELECT 1 FROM attempts a WHERE a.player_id=? AND a.question_id=q.id AND a.correct=1 AND (a.room_id IS NULL OR EXISTS (SELECT 1 FROM rooms r WHERE r.id=a.room_id AND r.status='finished'))) mastered FROM questions q WHERE q.enabled=1 ORDER BY q.category,q.id`,p.id);const categoryCounts=new Map();for(const q of enabled)categoryCounts.set(q.category,(categoryCounts.get(q.category)||0)+1);const counts=Array.from(categoryCounts,([category,n])=>({category,n}));const mastered=enabled.filter(q=>q.mastered).map(({id,category})=>({id,category}));return json({profile:publicPlayer(p),attempts:rows.reverse().map(a=>({...a,correct:!!a.correct,completedAt:new Date(a.created).toISOString()})),counts,mastered,totals},200,continuationHeaders);}
 if(path==='/api/resume'&&r.method==='GET'){const t=now();const e=await activeExam(db,p);const room=await first(db,`SELECT r.id FROM rooms r JOIN members m ON r.id=m.room_id WHERE m.player_id=? AND r.status<>'finished' AND ${liveRoomSql("r.")} ORDER BY r.created DESC LIMIT 1`,p.id,t-ROOM_IDLE_MS);return json({examId:e?.id??null,roomId:room?.id??null});}
 if(path==='/api/logout'&&r.method==='POST'){await run(db,'DELETE FROM sessions WHERE id=?',await hash(cookie(r)));return json({ok:true},200,{'Set-Cookie':sessionCookie('',0)});}
 if(path==='/api/practice/new'&&r.method==='POST'){await enforcePracticeIsolation(db,p);const b=await body(r),category=b.category?text(b.category,40):null;if((b.review!==undefined&&typeof b.review!=='boolean')||(b.spaced!==undefined&&typeof b.spaced!=='boolean')||(b.review&&b.spaced))fail(400,'Invalid review mode');const q=b.review?await pickMistake(db,p,category):b.spaced?await pickSpaced(db,p,category,now()):await pick(db,p,category);if(!q)fail(404,b.review?'No mistakes to review':'No approved questions');const id=crypto.randomUUID(),t=now();const inserted=await run(db,'INSERT INTO practice SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM questions WHERE id=? AND enabled=1)',id,p.id,q.id,t,t+900000,q.id);if(!inserted.meta.changes)fail(409,'Question withdrawn','QUESTION_WITHDRAWN');return json({id,question:publicQuestion(q,id)});}
 if(path==='/api/practice/answer'&&r.method==='POST'){await enforcePracticeIsolation(db,p);const b=await body(r),id=text(b.id,64),opt=b.option;const a=await first(db,'SELECT * FROM practice WHERE id=? AND player_id=?',id,p.id);if(!a)fail(404,'Attempt not found');const q=await first(db,'SELECT * FROM questions WHERE id=? AND enabled=1',a.question_id);if(!q)fail(409,'Question withdrawn','QUESTION_WITHDRAWN');const result=await answer(db,q,p,id,opt,null,null,a.started,a.expires);await enforcePracticeIsolation(db,p);return json(result);}
 if(path==='/api/exams/start'&&r.method==='POST'){
  const existing=await activeExam(db,p);if(existing)return json(await examSnapshot(db,existing.id,p));
  const q=await all(db,'SELECT id FROM questions WHERE enabled=1 ORDER BY RANDOM() LIMIT 5');if(q.length!==5)fail(409,'Insufficient approved questions');
  const id=crypto.randomUUID(),t=now();
  await db.batch([query(db,`UPDATE exams AS e SET expires=? WHERE e.player_id=? AND e.status='active' AND e.expires>=? AND NOT (${viableExamSql('e')}) AND (SELECT COUNT(*) FROM questions WHERE enabled=1 AND id IN (?,?,?,?,?))=5`,t-1,p.id,t,...q.map(x=>x.id)),
   query(db,"INSERT INTO exams SELECT ?,?,?,?,'active' WHERE NOT EXISTS (SELECT 1 FROM exams WHERE player_id=? AND status='active' AND expires>=?) AND (SELECT COUNT(*) FROM questions WHERE enabled=1 AND id IN (?,?,?,?,?))=5",id,p.id,t,t+1800000,p.id,t,...q.map(x=>x.id)),...q.map((x,i)=>query(db,'INSERT INTO exam_items SELECT id,?,? FROM exams WHERE id=?',i+1,x.id,id))]);
  const winner=await activeExam(db,p);if(!winner)fail(409,'Exam state requires recovery');return json(await examSnapshot(db,winner.id,p));
 }
 const exam=path.match(/^\/api\/exams\/([a-f0-9-]{36})(?:\/(answer))?$/);if(exam){const [,id,act]=exam;const state=await examSnapshot(db,id,p);if(!act&&r.method==='GET')return json(state);if(act==='answer'&&r.method==='POST'){const b=await body(r);if(state.status==='finished')return json(state);if(!Number.isInteger(b.position)||b.position<1||b.position>5)fail(400,'Invalid position');if(b.position<state.position)return json(state);if(b.position!==state.position)fail(409,'Stale position');const q=await first(db,'SELECT q.* FROM exam_items i JOIN questions q ON q.id=i.question_id WHERE i.exam_id=? AND i.position=? AND q.enabled=1',id,b.position);if(!q)fail(409,'Question withdrawn','QUESTION_WITHDRAWN');const {option,correct}=gradeQuestion(q,b.option);const t=now();await db.batch([query(db,`INSERT OR IGNORE INTO exam_answers(exam_id,position,option_id,correct,points,created) SELECT e.id,?,?,?,?,? FROM exams e WHERE e.id=? AND e.player_id=? AND e.status='active' AND e.expires>=? AND (SELECT COUNT(*) FROM exam_answers WHERE exam_id=e.id)=? AND EXISTS (SELECT 1 FROM exam_items ei JOIN questions eq ON eq.id=ei.question_id AND eq.enabled=1 WHERE ei.exam_id=e.id AND ei.position=? AND eq.id=?)`,b.position,option,Number(correct),correct?80+40*q.difficulty:0,t,id,p.id,t,b.position-1,b.position,q.id),query(db,`UPDATE exams SET status='finished' WHERE id=? AND player_id=? AND status='active' AND (SELECT COUNT(*) FROM exam_answers WHERE exam_id=?)=5`,id,p.id,id),query(db,`INSERT OR IGNORE INTO attempts(id,player_id,question_id,answer,correct,points,created) SELECT 'exam:'||e.id||':'||i.position,e.player_id,i.question_id,a.option_id,a.correct,a.points,a.created FROM exams e JOIN exam_items i ON i.exam_id=e.id JOIN exam_answers a ON a.exam_id=i.exam_id AND a.position=i.position WHERE e.id=? AND e.player_id=? AND e.status='finished'`,id,p.id)]);return json(await examSnapshot(db,id,p));}}
 if(path==='/api/rooms/create'&&r.method==='POST'){
  const input=await body(r),t=now();
  // Explicit creates never reopen a prior match. Replaying a request is idempotent.
  if(input.operationId!==undefined){
   if(typeof input.operationId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.operationId))fail(400,'Invalid room creation request');
   const id=(await hash(JSON.stringify(['room:create:v1',p.id,input.operationId.toLowerCase()]))).slice(0,24);
   await db.batch([query(db,'INSERT OR IGNORE INTO rooms(id,host,created) VALUES(?,?,?)',id,p.id,t),query(db,'INSERT OR IGNORE INTO members(room_id,player_id) SELECT id,? FROM rooms WHERE id=? AND host=?',p.id,id,p.id),memberEvent(db,id,p.id)]);
   return json(await snapshot(db,id,p));
  }
  const id=random().slice(0,24);
  await db.batch([query(db,`INSERT INTO rooms(id,host,created) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM rooms WHERE host=? AND status<>'finished' AND ${liveRoomSql()})`,id,p.id,t,p.id,t-ROOM_IDLE_MS),query(db,'INSERT INTO members SELECT id,? FROM rooms WHERE id=?',p.id,id),memberEvent(db,id,p.id)]);
  const winner=await first(db,`SELECT id FROM rooms WHERE host=? AND status<>'finished' AND ${liveRoomSql()} ORDER BY created DESC,id LIMIT 1`,p.id,t-ROOM_IDLE_MS);
  if(!winner)fail(409,'Room state requires recovery');return json(await snapshot(db,winner.id,p));
 }
 if(path==='/api/rooms/join'&&r.method==='POST'){const b=await body(r),id=text(b.id,24);await db.batch([query(db,`INSERT OR IGNORE INTO members(room_id,player_id) SELECT id,? FROM rooms WHERE id=? AND status IN('lobby','active') AND ${liveRoomSql()} AND (SELECT COUNT(*) FROM members WHERE room_id=?)<25`,p.id,id,now()-ROOM_IDLE_MS,id),query(db,`UPDATE rooms SET deadline=? WHERE id=? AND status='lobby' AND ${liveRoomSql()} AND deadline<=? AND EXISTS (SELECT 1 FROM members m WHERE m.room_id=rooms.id AND m.player_id=?)`,now(),id,now()-ROOM_IDLE_MS,now()-60000,p.id),memberEvent(db,id,p.id)]);return json(await snapshot(db,id,p));}
 const match=path.match(/^\/api\/rooms\/([a-f0-9]{24})(?:\/(advance|answer))?$/);
 if(match){const [,id,action]=match;
 // Submissions require only the requesting member and current question, not all room
 // participants and historical attempts. Keep the final conditional insert authoritative.
 if(action==='answer'&&r.method==='POST'){
  const b=await body(r);
  const room=await first(db,`SELECT r.status,r.round,r.deadline,r.created,r.question_id FROM rooms r JOIN members m ON m.room_id=r.id AND m.player_id=? WHERE r.id=?`,p.id,id);
  if(!room)fail(404,'Room not found');
  if(room.status!=='finished'&&roomExpiresAt(room)<=now())fail(410,'Room expired');
  if(room.status!=='active'||b.round!==room.round||!room.question_id)fail(409,'Stale round');
  const q=await first(db,'SELECT * FROM questions WHERE id=? AND enabled=1',room.question_id);
  if(!q)fail(409,'Question withdrawn');
  let managed=null;
  if(env.SA_ARENA_MODEL==='1'){
   const v=await first(db,`SELECT a.state,l.phase,l.generation FROM arena_matches a LEFT JOIN arena_match_round_lifecycle l ON l.match_id=a.id AND l.round=? WHERE a.id=? AND a.ordinal>1`,room.round,id);
   if(v){
    if(v.state!=='playing'||v.phase!=='open'||v.generation!==b.generation)fail(409,'Managed round is stale or closed','MANAGED_ROUND_CLOSED');
    managed={generation:b.generation,sessionId:await hash(cookie(r))};
   }
  }
  await answer(db,q,p,`${id}:${room.round}:${p.id}`,b.option,id,room.round,room.deadline-45000,room.deadline,managed);
  return json({accepted:true});
 }
 const room=await snapshot(db,id,p);if(!action&&r.method==='GET')return json(room);
 if(action==='advance'&&r.method==='POST'){
  if(env.SA_ARENA_MODEL==='1'&&await first(db,'SELECT 1 FROM arena_matches WHERE id=? AND ordinal>1',id))fail(409,'Managed match transition required','MANAGED_MATCH_TRANSITION_REQUIRED');
  return json(await advanceRoom(db,id,p,(await body(r)).round,env.SA_ARENA_MODEL==='1'));
 }
 }
 fail(404,'Not found');
 }catch(e){if(e instanceof HttpError)return httpErrorResponse(e);return json({error:'Service temporarily unavailable'},503)}}};

// Internal helpers used only by the authenticated room event gateway.
export {reserveAuthenticatedMutation,httpErrorResponse,auth,verifyDatabase,snapshot,advanceRoom,body,cookie,json,HttpError,publicQuestion,pick,pickMistake,pickSpaced,enforcePracticeIsolation};
