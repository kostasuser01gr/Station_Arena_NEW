import {bindings,defineConfig,exports as workerExports} from 'cf/config';
// Only for an isolated checkout with `cf deploy --dry-run --no-provision`.
// This fixed sentinel is deliberately not configurable; no live bindings/routes.
if(process.env.SA_ARENA_NO_PROVISION!=='1')throw Error('Explicit isolated dry-run required');
if(['CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CLOUDFLARE_ACCOUNT_ID','CF_API_TOKEN','CF_API_KEY','CF_ACCOUNT_ID'].some(k=>process.env[k]))throw Error('Remove provider credentials before candidate preflight');
if(process.argv.includes('deploy')&&(!process.argv.includes('--dry-run')||!process.argv.includes('--no-provision')))throw Error('Only --dry-run --no-provision is allowed');
const rollback=process.env.SA_ARENA_ROLLBACK_DRY_RUN==='1';
const name=rollback?'station-arena-rollback-dryrun':'station-arena-managed-dryrun';
export default defineConfig({worker:{
 name,entrypoint:rollback?'./worker/arena-rollback-gateway.mjs':'./worker/arena-model-gateway.mjs',compatibilityDate:'2026-07-30',
 workersDev:false,previewUrls:false,
 assets:{htmlHandling:'none',notFoundHandling:'single-page-application',runWorkerFirst:true},
 env:{DB:bindings.d1({name:'station-arena-managed-dryrun-db',id:'00000000-0000-4000-8000-000000000001'}),ASSETS:bindings.assets(),ROOM_EVENTS:bindings.durableObject({worker:name,exportName:'StationArenaRoomEvents'}),SA_ARENA_MODEL:bindings.text('1')},
 exports:{StationArenaRoomEvents:workerExports.durableObject({storage:'sqlite'})}
}});
