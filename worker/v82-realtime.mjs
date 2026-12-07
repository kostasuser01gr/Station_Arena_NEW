// Keeps the existing Durable Object and all existing storage bindings.
import realtime,{StationArenaRoomEvents,coordinatedLogout} from './realtime.mjs';
import {v8Api} from './v8-api.mjs';
import {v8Personal} from './v8-personal.mjs';
import {v8Team} from './v8-team.mjs';
import {v8Legacy} from './v8-legacy.mjs';
import {v8Activity} from './v8-activity.mjs';
import {openRegistrationApi,OPEN_MARKER} from './v82-open.mjs';
export {StationArenaRoomEvents};
export function openGateway(scope='production'){
 if(!['production','synthetic'].includes(scope))throw Error('Invalid candidate scope');
 return {async fetch(r,env,ctx){
  if(r.method==='POST'&&new URL(r.url).pathname==='/api/logout')return coordinatedLogout(r,env,()=>openRegistrationApi(r,env,scope));
  return (await openRegistrationApi(r,env,scope))
   ??(await v8Api(r,env,OPEN_MARKER))??(await v8Personal(r,env))
   ??(await v8Team(r,env,OPEN_MARKER))??(await v8Legacy(r,env))
   ??(await v8Activity(r,env))??realtime.fetch(r,{...env,SA_OPEN_SESSION_MARKER:OPEN_MARKER},ctx);
 }};
}
export default openGateway();
