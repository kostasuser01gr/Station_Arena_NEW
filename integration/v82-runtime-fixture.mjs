// Test-only expiry clock and alarm access. The production gateway exposes neither.
import {openGateway,StationArenaRoomEvents as RuntimeRoom} from '../worker/v82-realtime.mjs';
export class StationArenaRoomEvents extends RuntimeRoom {
 async testAlarm(){await this.alarm();return true}
 async testHostGrace(){const away=await this.ctx.storage.get('host-away');if(!away)return false;await this.ctx.storage.put('host-away',{...away,since:Date.now()-91000});return true}
}
const runtime=openGateway('synthetic');
export default {async fetch(r,env){
 const control=new URL(r.url).pathname.match(/^\/__v82_lifecycle\/([a-f0-9]{24})\/(alarm|grace)$/);
 if(control){const s=env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(control[1]));if(control[2]==='grace')return Response.json(await s.testHostGrace());await s.testAlarm();return Response.json(true)}
 return runtime.fetch(r,env);
}};
