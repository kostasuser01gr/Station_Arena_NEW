import {bindings,defineConfig,exports as workerExports} from 'cf/config';
// Credential-free build rehearsal only: not a deployable provider configuration.
if(process.env.SA_ARENA_PREVIEW_REHEARSAL!=='1'||process.argv.includes('deploy')||process.argv.includes('previews'))
 throw Error('Station Arena Preview config is build-only');
if(['CLOUDFLARE_API_TOKEN','CLOUDFLARE_API_KEY','CLOUDFLARE_ACCOUNT_ID','CF_API_TOKEN','CF_API_KEY','CF_ACCOUNT_ID'].some(k=>process.env[k]))
 throw Error('Remove provider credentials before Preview build rehearsal');

export default defineConfig({worker:{
 name:'station-arena-preview-rehearsal',
 entrypoint:process.env.SA_ARENA_PREVIEW_ROLLBACK_REHEARSAL==='1'?'./worker/arena-preview-rollback-gateway.mjs':'./worker/arena-preview-gateway.mjs',
 compatibilityDate:'2026-07-30',
 workersDev:false,previewUrls:false,
 assets:{htmlHandling:'none',notFoundHandling:'single-page-application',runWorkerFirst:true},
 env:{DB:bindings.d1({name:'station-arena-preview-rehearsal-db',id:'00000000-0000-4000-8000-000000000001'}),ASSETS:bindings.assets(),SA_ARENA_MODEL:bindings.text('1')},
 exports:{StationArenaRoomEvents:workerExports.durableObject({storage:'sqlite'})}
}});
