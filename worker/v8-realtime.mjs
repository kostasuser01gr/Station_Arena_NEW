// Preserve the V7 Durable Object runtime; V8 intercepts identity and workspace routes first.
import realtime,{StationArenaRoomEvents} from './realtime.mjs';
import {v8Api} from './v8-api.mjs';
import {v8Personal} from './v8-personal.mjs';
import {v8Team} from './v8-team.mjs';
export {StationArenaRoomEvents};
export default {async fetch(request,env,ctx){return (await v8Api(request,env))??(await v8Personal(request,env))??(await v8Team(request,env))??realtime.fetch(request,env,ctx)}};
