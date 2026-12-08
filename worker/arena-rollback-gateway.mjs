// Paired post-activation recovery artifact. Never substitute the legacy emergency Worker.
// Preserve the managed schema, authoritative reads, and authentication while quiescing gameplay.
import {json} from './index.mjs';
import {createArenaGateway,StationArenaRoomEvents as ManagedRoomEvents} from './arena-model-gateway.mjs';

const readMethod=request=>['GET','HEAD','OPTIONS'].includes(request.method);
const arenaRoute=request=>/^\/api\/(?:rooms(?:\/|$)|v8\/arena-lobbies(?:\/|$))/.test(new URL(request.url).pathname);
const readOnly=()=>json({error:'MULTIPLAYER_READ_ONLY',code:'MULTIPLAYER_READ_ONLY'},503,{'Retry-After':'60'});

export class StationArenaRoomEvents extends ManagedRoomEvents {
 constructor(ctx,env){super(ctx,{...env,SA_ARENA_MODEL:'1'});}
 // Old Worker requests already dispatched to this namespace cannot write under this class.
 async fetch(request){return readMethod(request)?super.fetch(request):readOnly();}
 async submitMutation(){return readOnly();}
 // Suppress legacy host election and managed deadline transitions, including alarm/reconnect.
 async coordinate(){}
}

export function createArenaRollbackGateway(scope='production'){
 const gateway=createArenaGateway(scope);
 return {async fetch(request,env,ctx){
  if(arenaRoute(request)&&!readMethod(request))return readOnly();
  // This artifact is paired with the additive schema and the same managed frontend.
  // Never fall through to a legacy-only representation when a flag is omitted or stale.
  return gateway.fetch(request,{...env,SA_ARENA_MODEL:'1'},ctx);
 }};
}

export default createArenaRollbackGateway();
