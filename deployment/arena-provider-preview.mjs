import {providerPreviewHost,PROVIDER_WORKER_NAME} from '../worker/arena-provider-preview-host.mjs';

const sentinel='00000000-0000-4000-8000-000000000001';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export function providerPreviewDefinition({isPreview,inputs,bindings,exports:workerExports}){
 // This assertion is an operator's opt-in, not proof of provider admission.
 // Only load the file after the independent financial and permission checks.
 if(isPreview!==true||inputs.SA_ARENA_PROVIDER_PREVIEW_ADMITTED!=='1')
  throw new Error('An authorized Cloudflare Preview build is required');
 const db=inputs.SA_ARENA_PREVIEW_D1_ID,live=inputs.SA_ARENA_LIVE_D1_ID;
 if(!uuid.test(db??'')||!uuid.test(live??'')||db.toLowerCase()===live.toLowerCase()||
    db===sentinel||live===sentinel)
  throw new Error('Verified separate Preview and live D1 identities are required');
 if(inputs.SA_ARENA_PREVIEW_ACCESS==='github-actions-oidc')
  throw new Error('OIDC Preview blocked: pre-invocation protection of shared Workers quota is not verified');
 if(inputs.SA_ARENA_PREVIEW_ACCESS!=='hostname-access-websocket')
  throw new Error('An approved WebSocket-capable hostname Access policy is required');
 const role=inputs.SA_ARENA_PROVIDER_PREVIEW_ROLE;
 if(!['managed','rollback'].includes(role))throw new Error('Expected an explicit Preview artifact role');
 const host=providerPreviewHost(inputs.SA_ARENA_WORKERS_DEV_LABEL);
 return {worker:{
  name:PROVIDER_WORKER_NAME,
  entrypoint:role==='rollback'?'./worker/arena-provider-preview-rollback-gateway.mjs':'./worker/arena-provider-preview-gateway.mjs',
  compatibilityDate:'2026-07-30',
  assets:{htmlHandling:'none',notFoundHandling:'single-page-application',runWorkerFirst:true},
  env:{DB:bindings.d1({name:'station-arena-preview-validation-db',id:db}),ASSETS:bindings.assets(),
   SA_ARENA_MODEL:bindings.text('1'),SA_ARENA_PROVIDER_PREVIEW_HOST:bindings.text(host)},
  exports:{StationArenaRoomEvents:workerExports.durableObject({storage:'sqlite'})}
 }};
}
