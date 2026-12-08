import {createArenaGateway,StationArenaRoomEvents as ManagedRoomEvents} from './arena-model-gateway.mjs';
import {previewLocalEnvironment,previewOnlyFetch} from './arena-preview-bindings.mjs';

export class StationArenaRoomEvents extends ManagedRoomEvents {
 constructor(ctx,env){super(ctx,previewLocalEnvironment(env,ctx));}
}
export default previewOnlyFetch(createArenaGateway('synthetic'));
