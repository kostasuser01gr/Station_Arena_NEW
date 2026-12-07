import {createArenaRollbackGateway,StationArenaRoomEvents as RollbackRoomEvents} from './arena-rollback-gateway.mjs';
import {previewLocalEnvironment,previewOnlyFetch} from './arena-preview-bindings.mjs';

// Keep the same exported class name within the same private Preview across swaps.
export class StationArenaRoomEvents extends RollbackRoomEvents {
 constructor(ctx,env){super(ctx,previewLocalEnvironment(env,ctx));}
}
export default previewOnlyFetch(createArenaRollbackGateway('synthetic'));
