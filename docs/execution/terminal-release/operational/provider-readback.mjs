import {createHash} from 'node:crypto';
import {frozenV2,serializeV2StagingUpload,verifyUploadScope} from './staging-upload.mjs';
import {productionSmoke} from '../../../../scripts/production-smoke.mjs';

const workerId=/^[a-f0-9]{32}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest=/^[a-f0-9]{64}$/;
const klass='StationArenaRoomEvents';
const migrationTag='sa-arena-staging-sqlite-v1';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(condition,message)=>{if(!condition)throw Error(message);};
const sameOptional=(v,x)=>v==null||v===x;

// The adapter normalizes independent provider GET observations, never a deployment command or desired configuration.
function exactBindings(bindings,expected){
 check(Array.isArray(bindings)&&bindings.length===4,'exact four bindings required');
 const byName=new Map(bindings.map(v=>[v?.name,v]));
 const db=byName.get('DB'), events=byName.get('ROOM_EVENTS'), assets=byName.get('ASSETS'), mode=byName.get('SA_ARENA_MODEL');
 check(db?.type==='d1'&&(db.database_id??db.id)===expected.d1Id&&sameOptional(db.id,expected.d1Id)&&sameOptional(db.database_id,expected.d1Id),'D1 binding mismatch');
 check(events?.type==='durable_object_namespace'&&(events.namespace_id??events.id)===expected.doId&&sameOptional(events.namespace_id,expected.doId)&&sameOptional(events.id,expected.doId)&&events.class_name===klass&&sameOptional(events.script_name,expected.name)&&sameOptional(events.environment,'production')&&events.dispatch_namespace==null,'Durable Object binding mismatch');
 check(assets?.type==='assets'&&mode?.type==='plain_text'&&mode.text==='1','assets or managed-mode binding mismatch');
}

function exactRuntime({expected,readback,role,historicalDigest}){
 check(workerId.test(expected?.accountId??'')&&workerId.test(expected?.workerId??'')&&workerId.test(expected?.doId??'')&&uuid.test(expected?.d1Id??''),'runtime target identity incomplete');
 for(const k of ['name','accountId','workerId','d1Id','doId'])check(readback?.[k]===expected[k],'runtime resource mismatch: '+k);
 check(readback.doSqlite===true&&readback.doOwnerWorkerId===expected.workerId,'SQLite namespace ownership mismatch');
 check(uuid.test(readback.versionId??'')&&uuid.test(readback.deploymentId??'')&&readback.trafficPercent===100,'active version and traffic not verified');
 check(sameOptional(expected.versionId,readback.versionId)&&sameOptional(expected.deploymentId,readback.deploymentId),'active deployment differs from expected');
 check((role==='managed'||role==='rollback')&&readback.moduleSha256===frozenV2[role],'active module digest mismatch');
 check(digest.test(historicalDigest??'')&&readback.historyDigest===historicalDigest,'historical data differs');
 exactBindings(readback.bindings,expected);
 return {versionId:readback.versionId,deploymentId:readback.deploymentId,role,historyDigest:historicalDigest};
}

export function verifyStagingReadback({expected,production,readback,role,historicalDigest,requireFence=true}){
 if(requireFence){
   verifyUploadScope({phase:role==='rollback'?'forward':'rollback',authorized:true,expected,observed:readback,production});
 }else{
   // Initial deployed readback can precede synthetic data/fence setup. It must still be wholly private.
   verifyUploadScope({phase:'rollback',authorized:true,expected,observed:{...readback,writeFenceVerified:true},production});
   check(readback.writeFenceVerified===false||readback.writeFenceVerified===true,'initial fence observation missing');
 }
 check(readback.migrationTag===migrationTag,'initial staging migration tag differs');
 return exactRuntime({expected,readback,role,historicalDigest});
}

// This switch has no production path, never enables ingress, never drops the fence,
// and does not retry an uncertain upload. Caller owns the private transaction lock.
export async function switchVerifiedStaging({phase,expected,production,authorized,historicalDigest,moduleBytes,headersBytes,versionTag,provider}){
 check(authorized===true&&(phase==='rollback'||phase==='forward'),'unauthorized noninitial staging switch');
 const [oldRole,newRole]=phase==='rollback'?['managed','rollback']:['rollback','managed'];
 // Detect wrong bundles before asking the provider to upload static assets.
 check(moduleBytes instanceof Uint8Array&&hash(moduleBytes)===frozenV2[newRole],'V2 switch module hash mismatch');
 check(headersBytes instanceof Uint8Array&&hash(headersBytes)===frozenV2.headers,'V2 switch headers hash mismatch');
 const read=async()=>await provider.readStaging(expected);
 const before=await read();
 const old=verifyStagingReadback({expected,production,readback:before,role:oldRole,historicalDigest});
 const assetReceipt=await provider.uploadAssets(expected,newRole);
 const refreshed=await read();
 const current=verifyStagingReadback({expected,production,readback:refreshed,role:oldRole,historicalDigest});
 check(current.versionId===old.versionId&&current.deploymentId===old.deploymentId,'staging changed during assets upload');
 const request=serializeV2StagingUpload({phase,expected,observed:refreshed,production,authorized,assetReceipt,moduleBytes,headersBytes,versionTag});
 const receipt=await provider.uploadWorker(expected,request);
 check(uuid.test(receipt?.versionId??'')&&uuid.test(receipt?.deploymentId??'')&&receipt.versionId!==old.versionId&&receipt.deploymentId!==old.deploymentId,'exact new switch receipt unavailable');
 const next={...expected,versionId:receipt.versionId,deploymentId:receipt.deploymentId};
 const after=await provider.readStaging(next);
 return verifyStagingReadback({expected:next,production,readback:after,role:newRole,historicalDigest});
}

// Serving files (not the provider-only _headers configuration) pinned to the same V2 manifest.
export const frozenV2ServedAssets=Object.freeze({
 '/':'643e68660f951fe4dbade490dbda7a8e1d539e0fe7afe2bf523ffd80e2b7a313',
 '/assets/index-ByQ9VrBZ.js':'04bdcebdfb5de51169e5cb1f836b81961277203ab0ebf21223b283cac158784c',
 '/assets/index-DcQTE6SW.css':'c526a4151a34e54741f053d3da1ec23f28c0d0e67ff770db0d985b90e52d5aec',
 '/favicon.png':'e83dfb12d209c2da1390e424398f81e745992339073f7e6ef38ae8b5aea1b522',
 '/manifest.webmanifest':'f24af715e622d66548ce19501b11a71274864837003063298f350abfa56ea675',
 '/offline.html':'079364fa602505de9a049bfcacbb377f426ed1ea8e4484ca9debf1b511143ec9',
 '/pwa-icon-192.png':'271ab3b2cc767e582f2fbd8cebf1c94883e83f525af5e8290f0a971cea19d742',
 '/pwa-icon-512.png':'2fd0d55d2d10cb4413312de014619a39ae9dcbfb22ecb733d2739300dfbf81bf',
 '/sa-offline-sw.js':'b012a5144c8f54092ef08f39bd1454613b5d644db0ef8509acf5ec97eb85120f'
});

// A readback is not a promotion receipt or authorization. Only read-only HTTPS smoke is accepted.
export function verifyProductionReadback({expected,readback,http,source,fingerprint}){
 check(source===frozenV2.source&&expected?.name==='station-arena-new'&&uuid.test(expected.versionId??'')&&uuid.test(expected.deploymentId??''),'approved V2 production receipt required');
 check(readback?.hostnameEnabled===true&&readback.previewsEnabled===false&&readback.verifiedHostname===expected.expectedHost,'production ingress differs');
 const release=exactRuntime({expected,readback,role:'managed',historicalDigest:fingerprint});
 check(/^station-arena-new\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(expected.expectedHost??'')&&http?.origin==='https://'+expected.expectedHost,'production HTTP origin differs');
 check(http?.smoke?.result==='PASS'&&http.smoke.origin===http.origin&&http.smoke.application===expected.name&&http.smoke.requests===4&&
    http.smoke.methods?.length===1&&http.smoke.methods[0]==='GET'&&http.smoke.htmlSecurity==='PASS'&&http.smoke.apiBoundary==='PASS'&&http.smoke.unauthenticatedProfile==='DENIED','required production HTTP smoke absent');
 const keys=Object.keys(frozenV2ServedAssets);
 check(Object.keys(http.assetDigests??{}).length===keys.length&&keys.every(p=>http.assetDigests[p]===frozenV2ServedAssets[p]),'served asset digest mismatch');
 return {...release,source,verifiedAssetCount:keys.length,method:'GET',productionMutation:false,humanParticipantEvidence:false};
}

export async function readProductionParity({expected,readProvider,fetcher,source,fingerprint}){
 check(typeof readProvider==='function'&&typeof fetcher==='function','read-only provider and HTTPS observers required');
 check(/^station-arena-new\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(expected?.expectedHost??'')&&expected.name==='station-arena-new'&&source===frozenV2.source&&uuid.test(expected.versionId??'')&&uuid.test(expected.deploymentId??''),'approved production scope required before any reads');
 const origin='https://'+expected.expectedHost;
 const readback=await readProvider(expected);
 // Provider identity must pass before any HTTP request goes to the public site.
 exactRuntime({expected,readback,role:'managed',historicalDigest:fingerprint});
 check(readback.verifiedHostname===expected.expectedHost&&readback.hostnameEnabled===true&&readback.previewsEnabled===false,'provider did not observe approved production hostname');
 const assetDigests={};
 const get=async(url,options)=>{
   const response=await fetcher(url,options);
   check(response?.redirected===false&&response.url===url,'production HTTPS did not return exact URL');
   if(url===origin+'/')assetDigests['/']=hash(Buffer.from(await response.clone().arrayBuffer()));
   return response;
 };
 const smoke=await productionSmoke({origin,expectedHost:expected.expectedHost,fetcher:get});
 for(const path of Object.keys(frozenV2ServedAssets).filter(p=>p!=='/')){
   const response=await get(origin+path,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
   check(response.ok&&response.status===200,'production asset could not be read');
   assetDigests[path]=hash(Buffer.from(await response.arrayBuffer()));
 }
 // Bracket HTTP observation with provider state: a mid-smoke release switch cannot certify parity.
 const after=await readProvider(expected);
 return verifyProductionReadback({expected,readback:after,http:{origin,smoke,assetDigests},source,fingerprint});
}
