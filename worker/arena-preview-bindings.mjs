// Preview-only bridge. Never accept a named Durable Object binding here:
// Cloudflare resolves that to the deployed Worker even when the names match.
export function previewLocalEnvironment(env,ctx){
 if(!env||'ROOM_EVENTS' in env||env.SA_ARENA_MODEL!=='1'||typeof env.DB?.prepare!=='function')
  throw new Error('Station Arena Preview isolation unavailable');
 const local=ctx?.exports?.StationArenaRoomEvents;
 if(typeof local?.idFromName!=='function'||typeof local?.get!=='function')
  throw new Error('Station Arena Preview loopback unavailable');
 // Explicitly exclude unreviewed bindings, secrets and service connections.
 return {DB:env.DB,ASSETS:env.ASSETS,SA_ARENA_MODEL:'1',ROOM_EVENTS:local};
}

export function previewOnlyFetch(gateway){
 return {fetch(request,env,ctx){
  let scoped;
  try{scoped=previewLocalEnvironment(env,ctx);}
  catch{return Response.json({error:'PREVIEW_ISOLATION_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}
  return gateway.fetch(request,scoped,ctx);
 }};
}
