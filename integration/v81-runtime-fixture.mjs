// Hosted tests only: synthetic config scope cannot be selected by production Worker.
import {candidateGateway,StationArenaRoomEvents} from '../worker/v81-realtime.mjs';
export {StationArenaRoomEvents};
export default candidateGateway('synthetic');
