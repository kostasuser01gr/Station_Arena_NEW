// Candidate entry point only; the accepted normal Worker entrypoint is unchanged.
import {openGateway,StationArenaRoomEvents as LegacyRoomEvents} from './v82-realtime.mjs';
import {observedGateway} from './reliability-telemetry.mjs';
import {arenaLobbyApi,guardManagedMatchMutation} from './arena-lobby-api.mjs';
import {transitionMatchRound} from './arena-match-store.mjs';
import {notifyManagedLobby} from './arena-lobby-events.mjs';
import {arenaInvitationsApi,upgradeArenaInbox,invalidateArenaInbox} from './arena-invitations.mjs';
export class StationArenaRoomEvents extends LegacyRoomEvents {
 async fetch(request){if(new URL(request.url).pathname==='/api/v8/arena-invitations/events')return upgradeArenaInbox(this,request);return super.fetch(request)}
 async invalidateArenaInbox(id){return invalidateArenaInbox(this,id)}
 async syncManagedRoom(id){return this.publish(id)}
 async coordinate(id,room,live){
  if(this.env.SA_ARENA_MODEL!=='1')return super.coordinate(id,room,live);
  const managed=await this.env.DB.prepare("SELECT 1 FROM arena_matches WHERE id=? AND ordinal>1").bind(id).first();
  if(!managed)return super.coordinate(id,room,live);
  // Managed authority is the verified lobby presence lease. Core host election is legacy only.
  if(room.status!=='active')return;
  const phase=await this.env.DB.prepare(`SELECT am.lobby_code code,mr.round,mr.generation,mr.deadline,mr.phase
   FROM arena_matches am JOIN arena_match_round_lifecycle mr ON mr.match_id=am.id
   WHERE am.id=? AND am.ordinal>1 AND am.state='playing' AND mr.round=?`).bind(id,room.round).first();
  if(!phase||phase.phase!=='open'||!Number.isSafeInteger(phase.deadline))return;
  const now=Date.now();
  if(now<phase.deadline){this.lifecycleWake=Math.min(this.lifecycleWake,phase.deadline);return;}
  const self=live.find(x=>x.ws.readyState===1&&x.a.expires>now);
  if(!self)return;
  // Deadline can enter pause/review only, and the same generation can be applied once.
  try{
   const result=await transitionMatchRound(this.env.DB,{...phase,actorId:self.a.player,sessionId:self.a.session,now,matchId:id,action:'deadline',operationId:crypto.randomUUID()});
   if(result?.ok)notifyManagedLobby(this.env,phase.code,this.ctx);
  }catch(e){
   // During a planned write freeze, keep authenticated readers connected and do not retry
   // the expired deadline in a tight loop. A re-opened runtime reconciles normally.
   if(![e,e?.cause].some(x=>x?.message?.includes('SA_MULTIPLAYER_WRITE_FROZEN')))throw e;
  }
 }
}
export function createArenaGateway(scope='production'){const standard=openGateway(scope);return {async fetch(r,env,ctx){
 const invitation=await arenaInvitationsApi(r,env,ctx);if(invitation)return invitation;
 const response=await arenaLobbyApi(r,env,ctx);
 if(response){
  if(response.ok&&r.method==='POST'&&env.ROOM_EVENTS&&new URL(r.url).pathname.endsWith('/round')){
   const data=await response.clone().json().catch(()=>null);
   if(/^[a-f0-9]{24}$/.test(data?.matchId??'')){
    const stub=env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(data.matchId));
    ctx.waitUntil(stub.syncManagedRoom(data.matchId));
   }
  }
  return response;
 }
 return (await guardManagedMatchMutation(r,env))??standard.fetch(r,env,ctx);
}}}
export default observedGateway(createArenaGateway());
