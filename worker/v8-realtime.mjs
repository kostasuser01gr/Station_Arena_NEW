// Preserve the V7 Durable Object runtime; V8 intercepts identity and workspace routes first.
import realtime,{StationArenaRoomEvents} from './realtime.mjs';
import {v8Api} from './v8-api.mjs';
export {StationArenaRoomEvents};
export default {async fetch(request,env,ctx){return (await v8Api(request,env))??realtime.fetch(request,env,ctx)}};
