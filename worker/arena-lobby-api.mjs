// Disabled unless a controlled runtime explicitly binds the additive lobby schema.
import {auth,body,cookie,hash,HttpError,json,verifyDatabase} from './index.mjs';
import {adoptLegacyLobby,joinLobby,lobbySnapshot,markLobbyReady,recordLobbyPresence,startRematch,transitionMatchRound} from './arena-match-store.mjs';
import {lobbyEventsPath,managedLobbyEvents,notifyManagedLobby} from './arena-lobby-events.mjs';
const config=(env)=>env?.SA_ARENA_MODEL==='1';
const pathPattern=/^\/api\/v8\/arena-lobbies\/([a-f0-9]{24})(?:\/(adopt|join|presence|ready|rematch|round))?$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const allowed={adopt:[],join:[],presence:[],ready:['epoch'],rematch:['revision','operationId'],round:['operationId','matchId','round','generation','action']};
const codes=new Set(['open','deadline','resume','next','finish']);
const id=/^[a-f0-9]{24}$/;
const reply=(error,status)=>json(error==='QUESTION_BANK_UNAVAILABLE'?{error,code:error}:{error},status);
const out=(o,now)=>o?json({...o,serverNow:now,
 canStart:!!o.owner&&!!o.ready&&o.readyCount>=2&&!o.matchId&&!o.legacyBusy,
 canResume:!!o.owner&&o.readyCount>=2&&o.phase==='paused'
}):reply('ROOM_UNAVAILABLE',404);
export async function arenaLobbyApi(request,env,ctx){
 const u=new URL(request.url),match=u.pathname.match(pathPattern);
 if(!config(env))return null;
 if(u.pathname==='/api/v8/arena-lobbies-capability'&&request.method==='GET'){
  if(!cookie(request))return reply('SIGN_IN_REQUIRED',401);
  try{await verifyDatabase(env.DB);await auth(request,env.DB);return json({enabled:true})}catch(e){return reply('CAPABILITY_UNAVAILABLE',e instanceof HttpError?e.status:503)}
 }
 const events=u.pathname.match(lobbyEventsPath);
 if(events){
  if(request.method!=='GET'||request.headers.get('Origin')!==u.origin||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return reply('ORIGIN_REJECTED',403);
  if(!cookie(request))return reply('SIGN_IN_REQUIRED',401);
  if(!env.ROOM_EVENTS)return reply('ARENA_TEMPORARILY_UNAVAILABLE',503);
  try{
   const db=env.DB;await verifyDatabase(db);
   const player=await auth(request,db);
   const member=await db.prepare(`SELECT 1 FROM arena_lobby_members m JOIN arena_lobbies l ON l.code=m.lobby_code AND l.state='open' WHERE m.lobby_code=? AND m.player_id=?`).bind(events[1],player.id).first();
   if(!member)return reply('ROOM_UNAVAILABLE',404);
   return await managedLobbyEvents(env,events[1]).fetch(request);
  }catch(e){return reply(e instanceof HttpError&&e.status===401?'SIGN_IN_REQUIRED':'ARENA_TEMPORARILY_UNAVAILABLE',e instanceof HttpError?e.status:503);}
 }
 if(!match)return null;
 const [,code,op]=match,db=env.DB;
 if(request.method!==(op?'POST':'GET'))return reply('METHOD_NOT_ALLOWED',405);
 if(op&&request.headers.get('Origin')!==u.origin)return reply('ORIGIN_REJECTED',403);
 const token=cookie(request);
 if(!token)return reply('SIGN_IN_REQUIRED',401);
 try{
  await verifyDatabase(db);
  const player=await auth(request,db),sessionId=await hash(token),actorId=player.id,now=Date.now();
  const context={code,actorId,sessionId,now};
  if(!op)return out(await lobbySnapshot(db,context),now);
  const b=await body(request);
  if(!b||Array.isArray(b)||Object.keys(b).some(k=>!allowed[op].includes(k)))return reply('INVALID_OPERATION',400);
  const signal=async()=>{const p=notifyManagedLobby(env,code,ctx);if(!ctx?.waitUntil)await p;};
  if(op==='adopt'){
   if(!await adoptLegacyLobby(db,context))return reply('ROOM_UNAVAILABLE',404);
   return out(await lobbySnapshot(db,context),now);
  }
  if(op==='join'){const result=await joinLobby(db,{...context,details:true});if(result?.view&&result.changed)await signal();return out(result?.view??null,now);}
  if(op==='presence'){
   const presence=await recordLobbyPresence(db,{...context,details:true});
   if(!presence.member)return reply('ROOM_UNAVAILABLE',404);
   let view=await lobbySnapshot(db,context),transitioned=false;
   // A foreground participant may be in the lobby without opening the question view.
   // Reconcile overdue rounds on the existing authenticated heartbeat, without polling faster.
   // The transaction revalidates the session, exact match/round/generation and only enters review or pause.
   if(view?.canPlay&&view.phase==='open'&&Number.isSafeInteger(view.deadline)&&view.deadline<=now){
    const result=await transitionMatchRound(db,{...context,matchId:view.matchId,round:view.round,generation:view.generation,action:'deadline',operationId:crypto.randomUUID()});
    view=await lobbySnapshot(db,context);
    transitioned=!!result?.ok;
   }
   if(presence.changed||transitioned)await signal();
   if(transitioned&&view?.matchId&&ctx?.waitUntil)ctx.waitUntil(env.ROOM_EVENTS?.get(env.ROOM_EVENTS.idFromName(view.matchId)).syncManagedRoom(view.matchId).catch(()=>{})??Promise.resolve());
   return out(view,now);
  }
  if(op==='ready'){
   if(!Number.isSafeInteger(b.epoch)||b.epoch<1)return reply('INVALID_OPERATION',400);
   if(!await markLobbyReady(db,{...context,epoch:b.epoch}))return reply('NOT_READY_OR_STALE',409);
   await signal();
   return out(await lobbySnapshot(db,context),now);
  }
  if(typeof b.operationId!=='string'||!uuid.test(b.operationId))return reply('INVALID_OPERATION',400);
  if(op==='rematch'){
   if(!Number.isSafeInteger(b.revision)||b.revision<0)return reply('INVALID_OPERATION',400);
   const matchId=(await hash(JSON.stringify(['arena-rematch:v1',code,actorId,b.operationId.toLowerCase()]))).slice(0,24);
   const result=await startRematch(db,{...context,revision:b.revision,operationId:b.operationId.toLowerCase(),matchId});
   if(!result.ok)return reply(result.code,409);
   await signal();
   return out(await lobbySnapshot(db,context),now);
  }
  if(!id.test(b.matchId)||!Number.isSafeInteger(b.round)||!Number.isSafeInteger(b.generation)||b.round<0||b.generation<0||!codes.has(b.action))return reply('INVALID_OPERATION',400);
  // A question comes from the approved enabled bank. Never accept a question ID from the browser.
  let questionId;
  const unusedQuestion=`SELECT q.id FROM questions q WHERE q.enabled=1 AND NOT EXISTS
    (SELECT 1 FROM room_rounds rr WHERE rr.room_id=? AND rr.question_id=q.id) ORDER BY RANDOM() LIMIT 1`;
  if(b.action==='resume'){
   // Evaluate the approved bank only for the owner of the actual paused, unanswered,
   // withdrawn round. SQLite CASE is lazy; healthy resumes never sort the bank.
   const q=await db.prepare(`SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM questions current_q WHERE current_q.id=r.question_id AND current_q.enabled=1)
    AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.room_id=r.id AND a.round=r.round)
    THEN (${unusedQuestion}) END id
    FROM rooms r JOIN arena_matches am ON am.id=r.id AND am.state='playing' AND am.ordinal>1
    JOIN arena_lobbies l ON l.code=am.lobby_code AND l.state='open' AND l.owner_id=?
    JOIN arena_match_round_lifecycle rr ON rr.match_id=r.id AND rr.round=r.round AND rr.phase='paused'
    WHERE l.code=? AND r.id=? AND r.round=? AND rr.generation=?`).bind(b.matchId,actorId,code,b.matchId,b.round,b.generation).first();
   questionId=q?.id;
  }else if(b.action==='open'||b.action==='next'){
   questionId=(await db.prepare(unusedQuestion).bind(b.matchId).first())?.id;
   if(!questionId)return reply('QUESTION_BANK_UNAVAILABLE',409);
  }
  const result=await transitionMatchRound(db,{...context,...b,operationId:b.operationId.toLowerCase(),questionId});
  if(!result?.ok)return reply(result?.code??'ROUND_TRANSITION_REJECTED',409);
  await signal();
  return out(await lobbySnapshot(db,context),now);
 }catch(e){return reply(e instanceof HttpError&&e.status===401?'SIGN_IN_REQUIRED':'ARENA_TEMPORARILY_UNAVAILABLE',e instanceof HttpError?e.status:503)}
}
export async function guardManagedMatchMutation(request,env){
 if(!config(env)||request.method!=='POST')return null;
 const u=new URL(request.url),advance=u.pathname.match(/^\/api\/rooms\/([a-f0-9]{24})\/advance$/),join=u.pathname==='/api/rooms/join';
 if(!advance&&!join)return null;
 if(!cookie(request))return reply('SIGN_IN_REQUIRED',401);
 if(request.headers.get('Origin')!==u.origin)return reply('ORIGIN_REJECTED',403);
 try{
  await verifyDatabase(env.DB);const player=await auth(request,env.DB);
  const target=advance?.[1]??(await body(request.clone()))?.id;
  if(!id.test(target??''))return null;
  const r=await env.DB.prepare(`SELECT EXISTS (SELECT 1 FROM members m WHERE m.room_id=am.id AND m.player_id=?) member
   FROM arena_matches am WHERE am.id=? AND (am.ordinal>1 OR (am.ordinal=1 AND am.state='abandoned'))`).bind(player.id,target).first();
  if(!r)return null;
  // A managed match uses the lobby's ready roster, never the older join route.
  if(join||!r.member)return reply('ROOM_UNAVAILABLE',404);
  return reply('MANAGED_MATCH_TRANSITION_REQUIRED',409);
 }catch(e){return reply('ARENA_TEMPORARILY_UNAVAILABLE',e instanceof HttpError?e.status:503)}
}
