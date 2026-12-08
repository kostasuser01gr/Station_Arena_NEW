import {createHash} from 'node:crypto';

// V2 release wiring only; never contact the provider or mint access here.
// Keep the historical renderer and its prior frozen bundle pins unchanged.
export const frozenV2 = Object.freeze({
 source:'bdb4f03ed4df511aab5cbaad0088ae33399b6680',
 managed:'c5741e0aa0b01cc996d256599fe2663e19da6180f37c2b6836bfb846feac6db1',
 rollback:'934db7b1cba09d4f2ba9525543260fede045b848dcab6507759adf0a3913df04',
 headers:'aba82ce21d7d2dcc08529b9ca93efe18a6e475e43dc29218e582cd956e1d8954'
});
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hexId = /^[a-f0-9]{32}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const slug = /^station-arena-isolated-[a-f0-9]{6,16}$/;
const check = (v,m) => {if(!v)throw Error(m);};
const migrationTag = 'sa-arena-staging-sqlite-v1';
const className = 'StationArenaRoomEvents';

export function verifyUploadScope({phase,authorized,expected,observed,production}){
 check(authorized===true && ['first-deploy','rollback','forward'].includes(phase),'unapproved staging phase');
 check(slug.test(expected?.name??'') && hexId.test(expected?.workerId??'') && uuid.test(expected?.d1Id??'') &&
   hexId.test(expected?.accountId??'') && expected.accountId===production?.accountId &&
   hexId.test(production?.workerId??'') && uuid.test(production?.d1Id??'') && hexId.test(production?.doId??'') &&
   expected.workerId!==production.workerId && expected.d1Id!==production.d1Id,'staging target is not disjoint');
 check(observed?.name===expected.name && observed.workerId===expected.workerId &&
   observed.d1Id===expected.d1Id && observed.accountId===expected.accountId &&
   observed.ownershipVerified===true && observed.hostnameEnabled===false &&
   observed.previewsEnabled===false && observed.otherIngressCount===0,'staging scope or ingress is unverified');
 if(phase==='first-deploy'){
   check(observed.deploymentCount===0 && observed.doId===null && observed.migrationTag===null,'unsafe namespace initialization');
 }else{
   check(Number.isSafeInteger(observed.deploymentCount) && observed.deploymentCount>0 &&
     hexId.test(expected.doId??'') && expected.doId!==production.doId && observed.doId===expected.doId &&
     observed.migrationTag===migrationTag && observed.writeFenceVerified===true,'unverified same-state switch');
 }
}

export function serializeV2StagingUpload(input){
 verifyUploadScope(input);
 const {phase,expected,moduleBytes,headersBytes,assetReceipt,versionTag}=input;
 const role=phase==='rollback'?'rollback':'managed';
 check(moduleBytes instanceof Uint8Array && hash(moduleBytes)===frozenV2[role],'V2 frozen module hash mismatch');
 check(headersBytes instanceof Uint8Array && hash(headersBytes)===frozenV2.headers,'V2 frozen headers hash mismatch');
 check(assetReceipt?.workerId===expected.workerId && typeof assetReceipt.completionJwt==='string' &&
   assetReceipt.completionJwt.length>0 && /^sa-[a-z0-9-]{1,60}$/.test(versionTag??''),'unverified upload session or tag');
 const metadata={
   annotations:{'workers/tag':versionTag},
   main_module:'index.js',compatibility_date:'2026-07-30',
   bindings:[
     {name:'DB',type:'d1',database_id:expected.d1Id},
     {name:'ROOM_EVENTS',type:'durable_object_namespace',class_name:className},
     {name:'ASSETS',type:'assets'},
     {name:'SA_ARENA_MODEL',type:'plain_text',text:'1'}
   ],
   ...(phase==='first-deploy'?{migrations:{new_tag:migrationTag,new_sqlite_classes:[className]}}:{}),
   assets:{jwt:assetReceipt.completionJwt,config:{
     _headers:new TextDecoder('utf-8',{fatal:true}).decode(headersBytes),
     html_handling:'none',not_found_handling:'single-page-application',run_worker_first:true
   }}
 };
 const body=new FormData();
 body.append('metadata',new Blob([JSON.stringify(metadata)],{type:'application/json'}),'metadata.json');
 body.append('index.js',new Blob([moduleBytes],{type:'application/javascript+module'}),'index.js');
 return {method:'PUT',pathSuffix:'/workers/scripts/'+expected.name,body};
}
