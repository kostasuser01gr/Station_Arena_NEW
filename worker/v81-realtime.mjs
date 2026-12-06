// V8.1 candidate only. V7 and frozen V8 entrypoints are untouched.
import v8,{StationArenaRoomEvents} from './v8-realtime.mjs';
import {firstEntryApi} from './v81-api.mjs';
export {StationArenaRoomEvents};
export function candidateGateway(scope='production'){
 if(scope!=='production'&&scope!=='synthetic')throw Error('Invalid candidate scope');
 return {async fetch(request,env,ctx){
   return (await firstEntryApi(request,env,scope))??v8.fetch(request,env,ctx);
 }};
}
export default candidateGateway();
