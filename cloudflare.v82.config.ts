import {bindings,defineConfig,exports as workerExports} from 'cf/config';
// No default or guessed provider ID. In CI only a generated synthetic UUID is
// used with --dry-run --no-provision. A real release requires provider readback.
const databaseId=process.env.SA_D1_UUID;
if(!databaseId||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(databaseId))throw Error('Verified isolated D1 UUID required');
export default defineConfig({worker:{
 name:'station-arena-new',
 entrypoint:'./worker/v82-realtime.mjs',
 compatibilityDate:'2026-07-30',
 workersDev:true,
 previewUrls:false,
 assets:{htmlHandling:'none',notFoundHandling:'single-page-application',runWorkerFirst:true},
 env:{DB:bindings.d1({name:'station-arena-new-db',id:databaseId}),ASSETS:bindings.assets(),ROOM_EVENTS:bindings.durableObject({worker:'station-arena-new',exportName:'StationArenaRoomEvents'})},
 exports:{StationArenaRoomEvents:workerExports.durableObject({storage:'sqlite'})}
}});
