import { ROOM_IDLE_MS, roomExpiresAt, liveRoomSql } from './room-lifecycle.mjs';
// Production room transport. D1 owns all authoritative state and the event journal.
// The DO holds only connection attachments and a bounded recovery/expiry alarm.
import {DurableObject} from 'cloudflare:workers';
import {lobbyCodePattern,lobbyEventsPath,lobbySocketName} from './arena-lobby-events.mjs';
import app,{auth,verifyDatabase,snapshot,body,cookie,hash,json,HttpError} from './index.mjs';
const roomPattern=/^\/api\/rooms\/([a-f0-9]{24})(?:\/(events|advance|answer))?$/;
const HOST_AWAY_MS=90000;
const validId=id=>typeof id==='string'&&/^[a-f0-9]{24}$/.test(id);
const read=async(db,sql,...params)=>(await db.prepare(sql).bind(...params).all()).results;
const first=(db,sql,...params)=>db.prepare(sql).bind(...params).first();
const safeError=e=>e instanceof HttpError?json({error:e.message,...(e.code?{code:e.code}:{})},e.status):json({error:'Synchronization temporarily unavailable'},503);
// Refuse unauthenticated/unknown room traffic before invoking a DO namespace.
// The object independently revalidates the operation at its authoritative boundary.
async function admitRoom(request,db,id,join=false){
 if(!cookie(request))return json({error:'Sign in required'},401);
 await verifyDatabase(db);
 const p=await auth(request,db);
 const r=await first(db,'SELECT r.status,r.created,r.deadline,EXISTS(SELECT 1 FROM members m WHERE m.room_id=r.id AND m.player_id=?) member FROM rooms r WHERE r.id=?',p.id,id);
 if(!r||(!r.member&&(!join||!['lobby','active'].includes(r.status))))return json({error:'Room not found'},404);
 if(r.status!=='finished'&&roomExpiresAt(r)<=Date.now())return json({error:'Room expired'},410);
 return null;
}
function withCapability(response){
 if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))return response;
 return response.json().then(data=>data?.id&&Array.isArray(data.players)?json({...data,realtime:true},response.status):json(data,response.status));
}
function close(ws,code=1011,reason='Reconnect'){try{ws.close(code,reason)}catch{}}
export class StationArenaRoomEvents extends DurableObject {
 constructor(ctx,env){super(ctx,env);this.ctx=ctx;this.env=env;this.tail=Promise.resolve();this.inFlightMutations=0;this.mutationArm=null;this.dirty=false;this.publication=null;this.pendingUpgrades=new Map();this.upgradeArm=null;this.lifecycleWake=Infinity}
 serial(work){const result=this.tail.then(work);this.tail=result.catch(()=>{});return result}
 sockets(){return this.ctx.getWebSockets().filter(ws=>ws.readyState===1)}
 // Do not serialize independent D1 membership and answer transactions behind remote broadcast reads.
 // D1's conditional membership/attempt inserts and journal append still share one atomic batch.
 // Only alarm setup, connections, round transitions and publication are serialized.
 async submitMutation(request,id){
  this.inFlightMutations++;
  let response;
  try{
   if(!this.mutationArm)this.mutationArm=this.serial(async()=>{
    if(this.sockets().length)await this.arm(Date.now()+5000);
   });
   await this.mutationArm;
   response=await app.fetch(request,this.env);
  }catch(e){response=safeError(e)}
  finally{this.inFlightMutations--;if(!this.inFlightMutations)this.mutationArm=null}
  // Mark the journal dirty before any await. The shared drain covers mutations
  // committed during a flush as well as a lost/duplicate submission response.
  if(this.sockets().length)this.ctx.waitUntil(this.publish(id));
  return withCapability(response);
 }
 publish(id){
  this.dirty=true;
  if(!this.publication)this.publication=this.serial(async()=>{
   try{
    do{
     this.dirty=false;
     if(this.sockets().length)await this.flush(id);
     await this.schedule();
    }while(this.dirty);
   }catch{
    this.dirty=false;
    for(const socket of this.sockets())close(socket);
    try{await this.schedule()}catch{}
   }finally{this.publication=null}
  });
  return this.publication;
 }
 // Prepare independent upgrades concurrently, and atomically attach the authenticated
 // snapshot in the JS turn. The durable alarm is armed before any socket is accepted.
 // A queued journal drain repairs the snapshot-to-attachment race without polling.
 async upgrade(request,id){
  const url=new URL(request.url);
  if(request.method!=='GET'||request.headers.get('Origin')!==url.origin||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return json({error:'Origin or upgrade rejected'},403);
  const token=cookie(request);if(!token)return json({error:'Sign in required'},401);
  const session=await hash(token),pending={revoked:false};
  const group=this.pendingUpgrades.get(session)??new Set();
  group.add(pending);this.pendingUpgrades.set(session,group);
  let attached=null;
  try{
   if(!this.upgradeArm)this.upgradeArm=this.serial(()=>this.arm(Date.now()+5000));
   await this.upgradeArm;
   await verifyDatabase(this.env.DB);
   const p=await auth(request,this.env.DB);
   const view=await snapshot(this.env.DB,id,p);
   // Only the final attachment is serialized with election; auth and snapshot I/O stay concurrent.
   return await this.serial(()=>{
    if(pending.revoked||p.sessionExpires<=Date.now())return json({error:'Session ended'},401);
    if(view.status==='finished')return json({error:'Match finished'},409);
    const expires=view.expiresAt;
    if(expires<=Date.now())return json({error:'Room expired'},410);
    const [client,server]=Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);attached=server;
    server.serializeAttachment({room:id,session,player:p.id,revision:view.revision,expires:p.sessionExpires,roomExpires:expires});
    server.send(JSON.stringify({version:1,kind:'snapshot',room:id,revision:view.revision,snapshot:{...view,realtime:true}}));
    return new Response(null,{status:101,webSocket:client});
   });
  }catch(e){if(attached)close(attached);return safeError(e)}
  finally{
   group.delete(pending);if(!group.size)this.pendingUpgrades.delete(session);
   if(!this.pendingUpgrades.size)this.upgradeArm=null;
   // Reconcile any journal revisions committed while the snapshot was being read.
   // If interrupted, the prearmed durable alarm recovers from persistent attachments.
   this.ctx.waitUntil(this.publish(id));
  }
 }
 // Lobby observers are in disjoint DO instances (namespaced keys), and never drive room rounds.
 async upgradeManagedLobby(request,code){
  const url=new URL(request.url),token=cookie(request);
  if(this.env.SA_ARENA_MODEL!=='1'||request.method!=='GET'||request.headers.get('Origin')!==url.origin||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return json({error:'Origin or upgrade rejected'},403);
  if(!token)return json({error:'Sign in required'},401);
  const session=await hash(token),pending={revoked:false};
  const group=this.pendingUpgrades.get(session)??new Set();group.add(pending);this.pendingUpgrades.set(session,group);
  try{
   const db=this.env.DB;await verifyDatabase(db);
   const p=await auth(request,db);
   const member=await first(db,`SELECT 1 FROM arena_lobby_members m JOIN arena_lobbies l ON l.code=m.lobby_code AND l.state='open' WHERE m.lobby_code=? AND m.player_id=?`,code,p.id);
   if(!member)return json({error:'Room not found'},404);
   return await this.serial(()=>{
    if(pending.revoked||p.sessionExpires<=Date.now())return json({error:'Session ended'},401);
    if(this.sockets().length>=32)return json({error:'Lobby stream busy'},429);
    const [client,server]=Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({managedLobby:code,session,player:p.id,expires:p.sessionExpires});
    // The initial invalidation closes GET-to-upgrade races without using a replay queue.
    try{server.send(JSON.stringify({version:1,kind:'lobby-dirty',code}));}catch{close(server);}
    return new Response(null,{status:101,webSocket:client});
   });
  }catch(e){return safeError(e)}finally{group.delete(pending);if(!group.size)this.pendingUpgrades.delete(session);}
 }
 invalidateManagedLobby(code){
  if(this.env.SA_ARENA_MODEL!=='1'||!lobbyCodePattern.test(code)||!this.sockets().length)return Promise.resolve();
  this.lobbyDirty=true;
  if(!this.lobbyPublish){
   this.lobbyPublish=(async()=>{
    try{
     // A short merge window bounds simultaneous readiness or round invalidations.
     do{
      await new Promise(resolve=>setTimeout(resolve,75));
      this.lobbyDirty=false;
      await this.serial(()=>this.flushManagedLobby(code));
     }while(this.lobbyDirty);
    }catch{for(const socket of this.sockets())close(socket);}
    finally{this.lobbyPublish=null;}
   })();
  }
  return this.lobbyPublish;
 }
 async flushManagedLobby(code){
  const candidates=this.sockets().map(ws=>({ws,a:ws.deserializeAttachment()})).filter(({ws,a})=>{
   if(a?.managedLobby===code&&typeof a.session==='string')return true;
   close(ws,1008,'Invalid lobby observer');return false;
  });
  if(!candidates.length)return;
  const ids=[...new Set(candidates.map(x=>x.a.session))],marks=ids.map(()=>'?').join(',');
  const now=Date.now();
  const allowed=new Map((await read(this.env.DB,`SELECT s.id session,s.player_id player,s.expires FROM sessions s JOIN players p ON p.id=s.player_id AND p.active=1
   JOIN arena_lobby_members m ON m.player_id=s.player_id AND m.lobby_code=? JOIN arena_lobbies l ON l.code=m.lobby_code AND l.state='open'
   WHERE s.expires>? AND s.id IN (${marks})`,code,now,...ids)).map(a=>[a.session,a]));
  const message=JSON.stringify({version:1,kind:'lobby-dirty',code});
  for(const {ws,a} of candidates){
   const current=allowed.get(a.session);
   if(!current||current.player!==a.player||current.expires<=Date.now()){close(ws,1008,'Session ended');continue;}
   // One small no-data frame; client coalesces snapshots and recovers by HTTP heartbeat.
   try{if(typeof ws.bufferedAmount==='number'&&ws.bufferedAmount>4096)close(ws,1013,'Retry lobby observation');else ws.send(message);}catch{close(ws);}
  }
 }
 async fetch(request){
  const managed=new URL(request.url).pathname.match(lobbyEventsPath);
  if(managed)return this.upgradeManagedLobby(request,managed[1]);
  const match=new URL(request.url).pathname.match(roomPattern);
  if(match?.[2]==='events')return this.upgrade(request,match[1]);
  if(request.method==='POST'){
   if(match?.[2]==='answer')return this.submitMutation(request,match[1]);
   if(new URL(request.url).pathname==='/api/rooms/join'){
    try{const id=(await body(request.clone())).id;if(!validId(id))return json({error:'Room not found'},404);return this.submitMutation(request,id)}catch(e){return safeError(e)}
   }
  }
  return this.serial(async()=>{
  try{
   const url=new URL(request.url),match=url.pathname.match(roomPattern);
   let id=match?.[1];
   if(url.pathname==='/api/rooms/join'&&request.method==='POST')id=(await body(request.clone())).id;
   if(!validId(id))return json({error:'Room not found'},404);
   if(request.method!=='POST'||match?.[2]!=='advance')return json({error:'Not found'},404);
   // Arm a durable recovery alarm before any D1 mutation with live listeners.
   // If the process disappears after committing, the alarm recovers from D1.
   if(this.sockets().length)await this.arm(Date.now()+5000);
   const response=await app.fetch(request,this.env);
   // Even failed/duplicate mutation responses may follow an earlier committed operation.
   // Never replace an accepted authoritative response with a publication error.
   if(this.sockets().length){
    try{await this.flush(id);await this.schedule()}
    catch{for(const socket of this.sockets())close(socket);try{await this.schedule()}catch{}}
   }
   return withCapability(response);
  }catch(e){return safeError(e)}
 })}
 async arm(at){const existing=await this.ctx.storage.getAlarm();if(existing===null||existing>at)await this.ctx.storage.setAlarm(at)}
 async schedule(){
  const sockets=this.sockets();
  // Do not replace the durable recovery alarm while a mutation is in flight or an
  // unflushed commit is queued. This is a one-shot recovery alarm, not polling.
  if(this.pendingUpgrades.size||(sockets.length&&(this.inFlightMutations||this.dirty))){await this.arm(Date.now()+5000);return}
  if(!sockets.length){if(await this.ctx.storage.getAlarm()!==null)await this.ctx.storage.deleteAlarm();return}
  const earliest=Math.min(...sockets.map(s=>{const a=s.deserializeAttachment();return a?Math.min(a.expires,a.roomExpires):Date.now()}));
  const when=Math.max(Date.now()+1,Math.min(earliest,this.lifecycleWake));
  if(await this.ctx.storage.getAlarm()!==when)await this.ctx.storage.setAlarm(when);
 }
 async flush(id){
  const db=this.env.DB;await verifyDatabase(db);
  const sockets=this.sockets(),now=Date.now();
  const candidates=sockets.map(ws=>({ws,a:ws.deserializeAttachment()})).filter(({ws,a})=>{
   if(!a||a.room!==id||!Number.isSafeInteger(a.revision)){close(ws,1008,'Session or room expired');return false}return true
  });
  if(!candidates.length)return;
  // Validate current D1 session and room membership once per bounded group, not once per event.
  // Never rely on cached authorization after hibernation.
  const ids=[...new Set(candidates.map(x=>x.a.session))],allowed=new Map();
  for(let i=0;i<ids.length;i+=40){
   const part=ids.slice(i,i+40),marks=part.map(()=>'?').join(',');
   const rows=await read(db,'SELECT s.id session,s.player_id player,s.expires,r.created,r.deadline,r.host,r.status,r.round FROM sessions s JOIN players p ON p.id=s.player_id AND p.active=1 JOIN members m ON m.player_id=s.player_id AND m.room_id=? JOIN rooms r ON r.id=m.room_id WHERE s.expires>? AND s.id IN ('+marks+')',id,now,...part);
   for(const r of rows)allowed.set(r.session,r);
  }
  const live=candidates.filter(({ws,a})=>{
   const auth=allowed.get(a.session);
   if(!auth||auth.player!==a.player||auth.expires<=Date.now()){close(ws,1008,'Session ended');return false}
   a.expires=auth.expires;a.roomExpires=roomExpiresAt(auth);if(a.roomExpires<=Date.now()){close(ws,1008,'Room expired');return false}return true
  });
  this.lifecycleWake=Infinity;
  if(!live.length)return;
  await this.coordinate(id,allowed.get(live[0].a.session),live);
  const min=Math.min(...live.map(x=>x.a.revision));
  // The journal is indexed by (room_id, revision). It contains no scores or answer keys.
  const rows=await read(db,'SELECT e.revision,e.operation,e.kind,e.player_id playerId,e.round,e.status,CASE WHEN e.kind=\'membership\' THEN p.name ELSE NULL END playerName FROM room_events e LEFT JOIN players p ON p.id=e.player_id WHERE e.room_id=? AND e.revision>? ORDER BY e.revision LIMIT 256',id,min);
  for(const {ws,a} of live){
   if(a.expires<=Date.now()||a.roomExpires<=Date.now()){close(ws,1008,'Session or room expired');continue}
   const events=rows.filter(e=>e.revision>a.revision);
   if(events.some((e,i)=>e.revision!==a.revision+i+1)){close(ws,1011,'Revision gap');continue}
   try{
    if(events.length){
     ws.send(JSON.stringify({version:1,kind:'events',room:id,events}));
     a.revision=events[events.length-1].revision;
    }
    ws.serializeAttachment(a);
   }catch{close(ws)}
  }
 }
 // Only sockets whose session and membership were just rechecked may drive a room.
 // The D1 journal is still the authoritative ordering, including host election.
 async coordinate(id,room,live){
  if(room.status==='finished')return;
  const now=Date.now(),db=this.env.DB;
  const effective=live.filter(({ws,a})=>ws.readyState===1&&a.expires>now);
  if(!effective.length)return;
  const online=new Set(effective.map(x=>x.a.player));
  const away=await this.ctx.storage.get('host-away');
  if(online.has(room.host)){
   if(away)await this.ctx.storage.delete('host-away');
  }else if(!away||away.host!==room.host){
   await this.ctx.storage.put('host-away',{host:room.host,since:now});
   this.lifecycleWake=Math.min(this.lifecycleWake,now+HOST_AWAY_MS);
  }else if(now>=away.since+HOST_AWAY_MS){
   const next=effective.slice().sort((a,b)=>a.a.player.localeCompare(b.a.player))[0].a;
   if(!effective.some(({ws,a})=>a.player===room.host&&a.expires>Date.now()&&ws.readyState===1)){
    const operation='host:'+room.host+':'+next.player+':'+crypto.randomUUID();
    const result=await db.batch([
     db.prepare(`UPDATE rooms SET host=? WHERE id=? AND host=? AND status<>'finished'
       AND ${liveRoomSql()} AND EXISTS(SELECT 1 FROM sessions s JOIN players p ON p.id=s.player_id AND p.active=1
         JOIN members m ON m.player_id=s.player_id AND m.room_id=rooms.id
         WHERE s.id=? AND s.player_id=? AND s.expires>?)`).bind(next.player,id,room.host,now-ROOM_IDLE_MS,next.session,next.player,now),
     db.prepare(`INSERT INTO room_events(room_id,revision,operation,kind,player_id,round,status)
       SELECT r.id,COALESCE((SELECT MAX(e.revision) FROM room_events e WHERE e.room_id=r.id),0)+1,?,'round',NULL,r.round,r.status
       FROM rooms r WHERE r.id=? AND r.host=? AND r.status<>'finished' AND changes()=1 ON CONFLICT(room_id,operation) DO NOTHING`).bind(operation,id,next.player)
    ]);
    if(result[0]?.meta?.changes===1)await this.ctx.storage.delete('host-away');
    else this.lifecycleWake=Math.min(this.lifecycleWake,Date.now()+2000);
   }
  }else this.lifecycleWake=Math.min(this.lifecycleWake,away.since+HOST_AWAY_MS);
  // Emergency invariant: a legacy deadline never advances or finishes a match.
 }
 async alarm(){return this.serial(async()=>{
  const sockets=this.sockets();
  const ids=[...new Set(sockets.map(s=>s.deserializeAttachment()?.room).filter(validId))];
  try{for(const id of ids)await this.flush(id)}
  catch{for(const s of sockets)close(s)}
  await this.schedule();
 })}
 async revoke(session){
  for(const pending of this.pendingUpgrades.get(session)??[])pending.revoked=true;
  return this.serial(async()=>{
  for(const ws of this.sockets())if(ws.deserializeAttachment()?.session===session)close(ws,1008,'Session ended');
  if(!this.sockets().some(ws=>{const a=ws.deserializeAttachment();return a?.managedLobby||a?.invitePlayer}))await this.schedule();
 })}
 webSocketMessage(ws){close(ws,1008,'Read-only event stream')}
 webSocketClose(ws,code){const id=ws.deserializeAttachment()?.room;close(ws,code===1006?1011:code,'Closed');if(validId(id))this.ctx.waitUntil(this.publish(id))}
 webSocketError(ws){const id=ws.deserializeAttachment()?.room;close(ws);if(validId(id))this.ctx.waitUntil(this.publish(id))}
}
// Preserve V8.2's own logout response/cookie clearing while revoking open room sockets.
export async function coordinatedLogout(request,env,perform){
 const token=cookie(request);
 if(!token||!env.ROOM_EVENTS||request.headers.get('Origin')!==new URL(request.url).origin)return perform();
 const session=await hash(token);
 let rooms=[],lobbies=[],inboxPlayer=null;
 try{
  await verifyDatabase(env.DB);
  rooms=await read(env.DB,`SELECT r.id FROM rooms r JOIN members m ON m.room_id=r.id
    WHERE m.player_id=(SELECT player_id FROM sessions WHERE id=?) AND r.status<>'finished' AND ${liveRoomSql("r.")}`,
    session,Date.now()-ROOM_IDLE_MS);
  if(env.SA_ARENA_MODEL==='1'){
   inboxPlayer=(await read(env.DB,'SELECT player_id FROM sessions WHERE id=?',session))[0]?.player_id??null;
   lobbies=await read(env.DB,`SELECT m.lobby_code code FROM arena_lobby_members m JOIN arena_lobbies l ON l.code=m.lobby_code AND l.state='open' WHERE m.player_id=(SELECT player_id FROM sessions WHERE id=?)`,session);
  }
 }catch{/* Logout must still invalidate the D1 session; each flush rechecks authorization. */}
 const response=await perform();
 if(response?.ok)await Promise.allSettled([...rooms.map(r=>r.id),...lobbies.map(r=>lobbySocketName(r.code)),...(inboxPlayer?['arena-inbox:'+inboxPlayer]:[])].map(id=>env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(id)).revoke(session)));
 return response;
}
export default {async fetch(request,env){
 try{
  const url=new URL(request.url),path=url.pathname,match=path.match(roomPattern);
  if(!env.ROOM_EVENTS)return json({error:'Room coordination unavailable'},503);
  // Only authenticated same-origin upgrades are forwarded. The object rechecks
  // the actual session and membership, never trusts client-supplied identity headers.
  if(match?.[2]==='events'){
   if(request.method!=='GET'||request.headers.get('Origin')!==url.origin||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return json({error:'Origin or upgrade rejected'},403);
   const denied=await admitRoom(request,env.DB,match[1]);if(denied)return denied;
   return await env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(match[1])).fetch(request);
  }
  if(request.method==='POST'&&(path==='/api/rooms/join'||['advance','answer'].includes(match?.[2]))){
   if(request.headers.get('Origin')!==url.origin)return json({error:'Origin rejected'},403);
   const id=match?.[1]??(await body(request.clone())).id;
   if(!validId(id))return json({error:'Room not found'},404);
   const denied=await admitRoom(request,env.DB,id,path==='/api/rooms/join');if(denied)return denied;
   return await env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(id)).fetch(request);
  }
  if(path==='/api/logout'&&request.method==='POST'&&request.headers.get('Origin')===url.origin){
   if(!cookie(request))return json({error:'Sign in required'},401);
   await verifyDatabase(env.DB);const p=await auth(request,env.DB),session=await hash(cookie(request));
   const rooms=await read(env.DB,`SELECT r.id FROM rooms r JOIN members m ON m.room_id=r.id AND m.player_id=? WHERE r.status<>'finished' AND ${liveRoomSql("r.")}`,p.id,Date.now()-ROOM_IDLE_MS);
   const response=await app.fetch(request,env);
   if(response.ok)await Promise.allSettled(rooms.map(r=>env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(r.id)).revoke(session)));
   return response;
  }
  const response=await app.fetch(request,env);
  if((match&&!match[2]&&request.method==='GET')||(path==='/api/rooms/create'&&request.method==='POST'))return withCapability(response);
  return response;
 }catch(e){return safeError(e)}
}};
