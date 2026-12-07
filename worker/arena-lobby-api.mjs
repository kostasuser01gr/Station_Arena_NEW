// Disabled unless a controlled runtime explicitly binds the additive lobby schema.
import {auth,body,cookie,hash,HttpError,json,verifyDatabase} from './index.mjs';
import {adoptLegacyLobby,joinLobby,lobbySnapshot,markLobbyReady,recordLobbyPresence,startRematch,transitionMatchRound} from './arena-match-store.mjs';
const config=(env)=>env?.SA_ARENA_MODEL==='1';
const pathPattern=/^\/api\/v8\/arena-lobbies\/([a-f0-9]{24})(?:\/(adopt|join|presence|ready|rematch|round))?$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const allowed={adopt:[],join:[],presence:[],ready:['epoch'],rematch:['revision','operationId'],round:['operationId','matchId','round','generation','action']};
const codes=new Set(['open','deadline','resume','next','finish']);
const id=/^[a-f0-9]{24}$/;
const reply=(error,status)=>json({error},status);
const out=(o,now)=>o?json({...o,serverNow:now,
 canStart:!!o.owner&&!!o.ready&&o.readyCount>=2&&!o.matchId&&!o.legacyBusy,
 canResume:!!o.owner&&o.readyCount>=2&&o.phase==='paused'
}):reply('ROOM_UNAVAILABLE',404);
export async function arenaLobbyApi(request,env){
 const u=new URL(request.url),match=u.pathname.match(pathPattern);
 if(!config(env))return null;
 if(u.pathname==='/api/v8/arena-lobbies-capability'&&request.method==='GET'){
  if(!cookie(request))return reply('SIGN_IN_REQUIRED',401);
  try{await verifyDatabase(env.DB);await auth(request,env.DB);return json({enabled:true})}catch(e){return reply('CAPABILITY_UNAVAILABLE',e instanceof HttpError?e.status:503)}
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
  if(op==='adopt'){
   if(!await adoptLegacyLobby(db,context))return reply('ROOM_UNAVAILABLE',404);
   return out(await lobbySnapshot(db,context),now);
  }
  if(op==='join')return out(await joinLobby(db,context),now);
  if(op==='presence'){if(!await recordLobbyPresence(db,context))return reply('ROOM_UNAVAILABLE',404);return out(await lobbySnapshot(db,context),now);}
  if(op==='ready'){
   if(!Number.isSafeInteger(b.epoch)||b.epoch<1)return reply('INVALID_OPERATION',400);
   if(!await markLobbyReady(db,{...context,epoch:b.epoch}))return reply('NOT_READY_OR_STALE',409);
   return out(await lobbySnapshot(db,context),now);
  }
  if(typeof b.operationId!=='string'||!uuid.test(b.operationId))return reply('INVALID_OPERATION',400);
  if(op==='rematch'){
   if(!Number.isSafeInteger(b.revision)||b.revision<0)return reply('INVALID_OPERATION',400);
   const matchId=(await hash(JSON.stringify(['arena-rematch:v1',code,actorId,b.operationId.toLowerCase()]))).slice(0,24);
   const result=await startRematch(db,{...context,revision:b.revision,operationId:b.operationId.toLowerCase(),matchId});
   if(!result.ok)return reply(result.code,409);
   return out(await lobbySnapshot(db,context),now);
  }
  if(!id.test(b.matchId)||!Number.isSafeInteger(b.round)||!Number.isSafeInteger(b.generation)||b.round<0||b.generation<0||!codes.has(b.action))return reply('INVALID_OPERATION',400);
  // A question comes from the approved enabled bank. Never accept a question ID from the browser.
  let questionId;
  if(b.action==='open'||b.action==='next'){
   const q=await db.prepare(`SELECT q.id FROM questions q WHERE q.enabled=1 AND NOT EXISTS
    (SELECT 1 FROM room_rounds rr WHERE rr.room_id=? AND rr.question_id=q.id)
    ORDER BY RANDOM() LIMIT 1`).bind(b.matchId).first();
   questionId=q?.id;
   if(!questionId)return reply('QUESTION_BANK_UNAVAILABLE',409);
  }
  const result=await transitionMatchRound(db,{...context,...b,operationId:b.operationId.toLowerCase(),questionId});
  if(!result?.ok)return reply(result?.code??'ROUND_TRANSITION_REJECTED',409);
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
