// Server-only transition policy. Production wiring must derive members, presence,
// clock and answer counts from authoritative storage, never request JSON.
export function matchDecision({room,match,round,member,readiness,answerCount,now},request){
 if(!room||room.state!=='open'||!member?.active)return {ok:false,code:'ROOM_UNAVAILABLE'};
 if(request.action==='start'){
  if(!member.host)return {ok:false,code:'HOST_ONLY'};
  if(match&&match.state!=='finished'&&match.state!=='abandoned')return {ok:false,code:'MATCH_IN_PROGRESS'};
  if(request.roomRevision!==room.revision)return {ok:false,code:'STALE_ROOM'};
  if(new Set(readiness.filter(p=>p.active&&p.present&&p.ready&&p.epoch===room.readyEpoch).map(p=>p.id)).size<2)return {ok:false,code:'NOT_READY'};
  // The persistence layer allocates a fresh internal ID; public code stays constant.
  return {ok:true,transition:'create_match',roomCode:room.code};
 }
 if(!match||match.state!=='playing'||!round||request.matchId!==match.id||request.round!==round.number||request.generation!==round.generation)
  return {ok:false,code:'STALE_MATCH_ROUND'};
 const proceed=(transition)=>({ok:true,transition,matchId:match.id,round:round.number,generation:round.generation});
 if(request.action==='deadline'){
  if(round.phase!=='open'||now<round.deadline)return {ok:false,code:'NO_TRANSITION'};
  // A clock cannot change the match counter or finish a match.
  return proceed(answerCount>0?'review_round':'pause_empty_round');
 }
 if(request.action==='submit'){
  if(round.phase!=='open'||now>=round.deadline)return {ok:false,code:'ROUND_CLOSED'};
  return proceed('accept_once');
 }
 if(request.action==='resume'){
  if(!member.host)return {ok:false,code:'HOST_ONLY'};
  if(round.phase!=='paused'||answerCount!==0)return {ok:false,code:'NOT_EMPTY_PAUSE'};
  if(new Set(readiness.filter(p=>p.active&&p.present&&p.ready&&p.epoch===room.readyEpoch).map(p=>p.id)).size<2)return {ok:false,code:'NOT_READY'};
  return proceed('reopen_same_round_with_new_generation');
 }
 if(request.action==='next'||request.action==='finish'){
  if(!member.host)return {ok:false,code:'HOST_ONLY'};
  if(round.phase!=='review'||answerCount<1)return {ok:false,code:'REVIEW_REQUIRED'};
  const final=round.number===match.targetRounds;
  if((request.action==='finish')!==final)return {ok:false,code:'INVALID_PHASE'};
  return proceed(final?'finish_match':'advance_match');
 }
 return {ok:false,code:'UNKNOWN_ACTION'};
}
