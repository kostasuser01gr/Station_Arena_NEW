// Managed lobby events deliver only a bounded invalidation; storage remains authoritative.
export const lobbyEventsPath=/^\/api\/v8\/arena-lobbies\/([a-f0-9]{24})\/events$/;
export const lobbyCodePattern=/^[a-f0-9]{24}$/;
export const lobbySocketName=code=>'arena-lobby:'+code;
export const managedLobbyEvents=(env,code)=>env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(lobbySocketName(code)));
export function notifyManagedLobby(env,code,ctx){
 if(env?.SA_ARENA_MODEL!=='1'||!env.ROOM_EVENTS||!lobbyCodePattern.test(code))return Promise.resolve();
 const send=Promise.resolve().then(()=>managedLobbyEvents(env,code).invalidateManagedLobby(code)).catch(()=>{});
 if(ctx?.waitUntil)ctx.waitUntil(send);
 return send;
}
