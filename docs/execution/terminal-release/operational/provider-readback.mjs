import {createHash} from 'node:crypto';
import {frozenV2,serializeV2StagingUpload,verifyUploadScope} from './staging-upload.mjs';
import {productionSmoke} from '../../../../scripts/production-smoke.mjs';
import {readCloudflareInventory,readWorkerRoutes,readPinnedProbeTarget} from './provider-inventory.mjs';
import {migrationStatements} from '../../../../integration/v7-migrations.mjs';
import {bindSuccessorProbes} from './successor-probes.mjs';
import {uploadExactAssetBuckets} from './dot-assets.mjs';
import {historyBaselineMethod,historyCutoff} from './production-history-baseline.mjs';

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
 let receipt;
 if(typeof provider.uploadPair==='function'){
   // Upload-only content-addressed blobs have no independent GET receipt.
   // Their application effect is settled together with the actual Worker
   // version attachment, under the single existing uploadWorker intent.
   receipt=await provider.uploadPair(expected,{phase,role:newRole,versionTag,historicalDigest,priorDeploymentId:old.deploymentId});
 }else{
   const assetReceipt=await provider.uploadAssets(expected,newRole);
   const refreshed=await read();
   const current=verifyStagingReadback({expected,production,readback:refreshed,role:oldRole,historicalDigest});
   check(current.versionId===old.versionId&&current.deploymentId===old.deploymentId,'staging changed during assets upload');
   const request=serializeV2StagingUpload({phase,expected,observed:refreshed,production,authorized,assetReceipt,moduleBytes,headersBytes,versionTag});
   receipt=await provider.uploadWorker(expected,request);
 }
 check(uuid.test(receipt?.versionId??'')&&uuid.test(receipt?.deploymentId??'')&&receipt.versionId!==old.versionId&&receipt.deploymentId!==old.deploymentId,'exact new switch receipt unavailable');
 const next={...expected,versionId:receipt.versionId,deploymentId:receipt.deploymentId};
 const after=await provider.readStaging(next);
 return verifyStagingReadback({expected:next,production,readback:after,role:newRole,historicalDigest});
}

// Serving files (not the provider-only _headers configuration) pinned to the same V2 manifest.
export const frozenV2ServedAssets=Object.freeze({
 '/':'26e22afe1418358c436bf3f8d601f9a7d894922d0da1b6b7dfdce92830f90304',
 '/assets/index-6AvDKHQk.js':'553f1f197b932ea4f75277c58a648bd6a1ed61579a9313e45b5d456f2d3e0ef9',
 '/assets/index-B6rE59F6.css':'5afc8bbe461feb2f80e14af69e798a4a912667b111b83dd5eb33c9f72c10256b',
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

// Existing Core history scope, not a fingerprint of all database contents.
// The fence itself is excluded because its epoch is intentionally advanced.
const historyTables=['rooms','members','room_rounds','attempts','room_events','arena_lobbies','arena_lobby_members','arena_lobby_presence','arena_matches','arena_match_round_lifecycle','arena_match_operations','arena_match_round_operations'];
const workerUploadPhase={D1_BOUND:'managed',INGRESS_DISABLED:'rollback',ROLLBACK_VERIFIED:'forward'};
const scopeId=/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/;
const fixedRole=tag=>tag==='rollback'?'rollback':'managed';
const canonicalRow=row=>JSON.stringify(Object.fromEntries(Object.keys(row).sort().map(k=>[k,row[k]])));

// GET /workers/scripts/{name} returns the raw multipart entity through the
// existing authenticated connector, not a JSON metadata or source hash field.
export async function readDownloadedModuleHash(raw){
 const s=typeof raw==='string'?raw:raw instanceof Uint8Array?new TextDecoder('utf-8',{fatal:true}).decode(raw):null;
 check(s&&s.length<=2_000_000,'invalid module download');
 const m=s.match(/^--([A-Za-z0-9_.-]{1,70})\r\n/);
 check(m,'unsupported provider module multipart envelope');
 const form=await new Response(s,{headers:{'content-type':'multipart/form-data; boundary='+m[1]}}).formData();
 const entries=[...form.entries()];
 check(entries.length===1&&entries[0][0]==='index.js','unexpected downloaded module inventory');
 const v=entries[0][1],bytes=typeof v==='string'?Buffer.from(v):Buffer.from(await v.arrayBuffer());
 return hash(bytes);
}

// Direct Cloudflare REST operations for the existing three lifecycle ports.
// The caller supplies the existing authenticated request transport. There
// are no credentials, retries, production mutation paths or synthetic
// acceptance flags in this implementation.
export function bindStagingProviderOperations({request,packages,fetcher,fetchAsset,executePairedUpload,clock=Date.now}){
 check(typeof request==='function'&&typeof clock==='function','authenticated provider request unavailable');
 const names=new Set(['uploadWorker','fence','releaseFence',...(packages?['initializeSynthetic']:[]),...(typeof fetcher==='function'?['runSuccessorScenarios','rollbackProbe','forwardProbe']:[])]);
 const usage=new Map();
 const schemaPlans=new Map();
 const nativePair=typeof executePairedUpload==='function';
 const pairedAssets=typeof packages?.read==='function'&&(nativePair||typeof fetchAsset==='function');
 const preparations=new Map(),attachments=new Map();
 const prepKey=t=>t.id+':'+t.phase;
 function guard(t,c){
  const n=t?.intent,pr=t?.production;
  check(scopeId.test(t?.id??'')&&t.owner==='CHATGPT'&&t.mode==='PROVIDER'&&t.attempts===1&&t.release?.appSource===frozenV2.source&&
   workerId.test(pr?.accountId??'')&&workerId.test(pr?.workerId??'')&&uuid.test(pr?.d1Id??'')&&workerId.test(pr?.doId??'')&&
   workerId.test(t.workerId??'')&&uuid.test(t.d1Id??'')&&t.workerId!==pr.workerId&&t.d1Id!==pr.d1Id&&
   /^station-arena-isolated-[a-f0-9]{6,16}$/.test(n?.workerName??'')&&n.d1Name==='station-arena-synthetic-'+n.workerName.split('-').at(-1)&&
   n.transactionTag===t.id.toLowerCase()&&n.origin==='https://'+n.workerName+'.kostasfoskolakis19.workers.dev'&&
   Number.isSafeInteger(t.startedAt)&&Number.isSafeInteger(t.cleanupDeadline)&&Number.isSafeInteger(t.authorizedUntil)&&
   Number.isSafeInteger(c?.deadlineMs)&&clock()<Math.min(c.deadlineMs,t.cleanupDeadline,t.authorizedUntil)&&
   typeof c.account==='function'&&!c.signal?.aborted,'unclaimed, foreign or expired provider operation');
  return '/accounts/'+pr.accountId;
 }
 const script=t=>'/workers/scripts/'+t.intent.workerName;
 const versionTag=(t,tag)=>'sa-v2-'+t.intent.workerName.split('-').at(-1)+'-'+tag;
 async function send(t,c,method,path,body){
  const a=guard(t,c);c.account('cloudflareApi');
  return request({method,path:a+path,...(body===undefined?{}:{body})},c);
 }
 async function closed(t,c,{initial=false,open=false}={}){
  guard(t,c);
  const x=await readCloudflareInventory({accountId:t.production.accountId,request,readActive:false,operationContext:c});
  const w=x.workers.filter(v=>v.name===t.intent.workerName),d=x.d1.filter(v=>v.name===t.intent.d1Name),o=x.objects.filter(v=>v.script===t.intent.workerName);
  check(x.completeInventory===true&&w.length===1&&d.length===1&&w[0].id===t.workerId&&d[0].uuid===t.d1Id&&
   w[0].tags?.includes(t.intent.transactionTag)&&Date.parse(w[0].created_on)>=t.startedAt&&Date.parse(d[0].created_at)>=t.startedAt&&
   w[0].subdomain?.enabled===open&&w[0].subdomain?.previews_enabled===false&&x.domains.every(v=>v.service!==t.intent.workerName)&&
   x.workers.some(v=>v.id===t.production.workerId)&&x.d1.some(v=>v.uuid===t.production.d1Id)&&x.objects.some(v=>v.id===t.production.doId),
   'independent closed staging inventory differs');
  const ingress=await send(t,c,'GET',script(t)+'/subdomain');
  check(ingress?.success===true&&ingress.result?.enabled===open&&ingress.result?.previews_enabled===false,'provider ingress does not match required state');
  if(initial){check(o.length===0&&w[0].deployed_on===null,'unsafe repeated initialization');return {doId:null};}
  check(o.length===1&&o[0].class===klass&&o[0].use_sqlite===true&&workerId.test(o[0].id??'')&&o[0].id!==t.production.doId&&(!t.doId||t.doId===o[0].id),'isolated SQLite namespace differs');
  return {doId:o[0].id};
 }
 async function active(t,c,tag,expectedVersion,{open=false,verifyModule=true}={}){
  const {doId}=await closed(t,c,{open});
  const d=await send(t,c,'GET',script(t)+'/deployments');
  const a=d?.result?.deployments?.[0],v=a?.versions;
  check(d?.success===true&&uuid.test(a?.id??'')&&Array.isArray(v)&&v.length===1&&v[0].percentage===100&&uuid.test(v[0].version_id??'')&&(!expectedVersion||v[0].version_id===expectedVersion),'exact active deployment not observed');
  const id=v[0].version_id,raw=await send(t,c,'GET',script(t)+'/versions/'+id);
  check(raw?.success===true&&raw.result?.id===id&&raw.result.annotations?.['workers/tag']===versionTag(t,tag),'active version tag differs');
  exactBindings(raw.result.resources?.bindings,{name:t.intent.workerName,d1Id:t.d1Id,doId});
  const moduleHash=verifyModule?await readDownloadedModuleHash(await send(t,c,'GET',script(t))):null;
  if(verifyModule)check(moduleHash===frozenV2[fixedRole(tag)],'active module bytes differ from frozen release');
  // A second deployment read brackets the content observation.
  const after=await send(t,c,'GET',script(t)+'/deployments'),z=after?.result?.deployments?.[0];
  check(after?.success===true&&z?.id===a.id&&z.versions?.length===1&&z.versions[0].version_id===id&&z.versions[0].percentage===100,'staging deployment changed during module readback');
  return {versionId:id,deploymentId:a.id,doId,moduleHash,bindings:raw.result.resources.bindings};
 }
 const validRows=r=>Number.isSafeInteger(r)&&r>=0;
 async function queryBatch(t,c,statements,{write=false}={}){
  guard(t,c);
  check(Number.isFinite(t.budget?.d1RowsRead)&&t.budget.d1RowsRead>0&&Number.isFinite(t.budget?.d1RowsWritten)&&t.budget.d1RowsWritten>0,'D1 row budgets are not admitted');
  check(Array.isArray(statements)&&statements.length>0&&statements.length<=100&&statements.every(x=>typeof x.sql==='string'&&x.sql.length>0&&x.sql.length<=100000&&(!x.params||Array.isArray(x.params))),'invalid bounded D1 statement batch');
  c.account('d1Operations',statements.length);
  const x=await send(t,c,'POST','/d1/database/'+t.d1Id+'/query',statements.length===1?statements[0]:{batch:statements});
  const rows=x?.result;
  check(x?.success===true&&Array.isArray(rows)&&rows.length===statements.length&&rows.every(r=>r.success===true&&Array.isArray(r.results)&&
   r.meta?.served_by_primary===true&&validRows(r.meta.rows_read)&&validRows(r.meta.rows_written)&&(write||r.meta.rows_written===0)),'unverified primary D1 query receipt');
  const used=usage.get(t.id)??{rowsRead:0,rowsWritten:0};
  for(const r of rows){used.rowsRead+=r.meta.rows_read;used.rowsWritten+=r.meta.rows_written;}
  usage.set(t.id,used);
  check(used.rowsRead<=t.budget.d1RowsRead&&used.rowsWritten<=t.budget.d1RowsWritten,'observed direct D1 row usage exceeded admitted limit');
  return rows;
 }
 const query=async(t,c,sql,options)=>(await queryBatch(t,c,[{sql}],options))[0];
 const fenceState=async(t,c)=>{
  const r=await query(t,c,'SELECT frozen,epoch FROM arena_write_fence WHERE singleton=1');
  check(r.results.length===1&&[0,1].includes(r.results[0].frozen)&&validRows(r.results[0].epoch),'exact fence state unavailable');
  return r.results[0];
 };
 const history=async(t,c)=>{
  const all={};
  const rows=await queryBatch(t,c,historyTables.map(name=>({sql:'SELECT * FROM '+name+' LIMIT 1001'})));
  for(const [i,name] of historyTables.entries()){
   const r=rows[i];
   check(r.results.length<=1000,'bounded synthetic history snapshot incomplete');
   all[name]=r.results.map(canonicalRow).sort();
  }
  return hash(Buffer.from(JSON.stringify(all)));
 };
 async function uploadWorker(t,target,upload,c){
  guard(t,c);
  const tag=workerUploadPhase[t.phase],role=fixedRole(tag);
  check(tag&&target?.name===t.intent.workerName&&target.accountId===t.production.accountId&&target.workerId===t.workerId&&target.d1Id===t.d1Id&&
   upload?.method==='PUT'&&upload.pathSuffix===script(t)&&upload.body instanceof FormData,'unrecognized staging upload');
  const fields=[...upload.body.keys()].sort();
  check(fields.join(',')==='index.js,metadata','unexpected upload parts');
  const part=upload.body.get('metadata'),module=upload.body.get('index.js');
  check(part&&module&&typeof part.text==='function'&&typeof module.arrayBuffer==='function','upload parts unavailable');
  const m=JSON.parse(await part.text()),bytes=Buffer.from(await module.arrayBuffer());
  check(hash(bytes)===frozenV2[role]&&m.main_module==='index.js'&&m.compatibility_date==='2026-07-30'&&m.annotations?.['workers/tag']===versionTag(t,tag)&&
   Object.keys(m).sort().join(',')===['annotations','assets','bindings','compatibility_date','main_module',...(tag==='managed'?['migrations']:[])].sort().join(',')&&
   typeof m.assets?.jwt==='string'&&m.assets.jwt.length>0&&m.assets.config?.html_handling==='none'&&m.assets.config?.not_found_handling==='single-page-application'&&m.assets.config?.run_worker_first===true&&
   hash(Buffer.from(m.assets.config?._headers??''))===frozenV2.headers&&Array.isArray(m.bindings)&&m.bindings.length===4,'immutable upload contents differ');
  const binding=(name)=>m.bindings.find(b=>b.name===name);
  check(binding('DB')?.database_id===t.d1Id&&binding('DB')?.type==='d1'&&binding('ROOM_EVENTS')?.type==='durable_object_namespace'&&
   binding('ROOM_EVENTS')?.class_name===klass&&Object.keys(binding('ROOM_EVENTS')).sort().join(',')==='class_name,name,type'&&
   binding('ASSETS')?.type==='assets'&&binding('SA_ARENA_MODEL')?.type==='plain_text'&&binding('SA_ARENA_MODEL')?.text==='1','upload bindings differ');
  if(tag==='managed'){
   check(JSON.stringify(m.migrations)===JSON.stringify({new_tag:migrationTag,new_sqlite_classes:[klass]}),'unexpected initial migration');
   await closed(t,c,{initial:true});
  }else{
   const before=await active(t,c,tag==='rollback'?'managed':'rollback',tag==='rollback'?t.managedVersion:t.rollbackVersion);
   check(before.doId===t.doId&&before.versionId===target.versionId,'switch baseline differs');
   const f=await fenceState(t,c);check(f.frozen===1&&f.epoch===1,'switch fence is not closed');
  }
  // Explicitly preserve the original isolated ownership tag on the full PUT.
  const body=new FormData();
  body.append('metadata',new Blob([JSON.stringify({...m,tags:[t.intent.transactionTag]})],{type:'application/json'}),'metadata.json');
  body.append('index.js',new Blob([bytes],{type:'application/javascript+module'}),'index.js');
  const accepted=await send(t,c,'PUT',script(t),body);
  check(accepted?.success===true,'provider did not acknowledge Worker upload');
  const observed=await active(t,c,tag);
  check(tag==='managed'||observed.versionId!==target.versionId,'Worker switch did not change version');
  return observed;
 }
 async function fence(t,target,c){
  check(t?.phase==='INGRESS_DISABLED'&&target?.name===t.intent.workerName&&target.workerId===t.workerId&&target.d1Id===t.d1Id&&target.doId===t.doId,'wrong fence phase or target');
  await active(t,c,'managed',t.managedVersion);
  const old=await fenceState(t,c);check(old.frozen===0&&old.epoch===0,'initial fence epoch differs');
  const r=await query(t,c,'UPDATE arena_write_fence SET frozen=1,epoch=epoch+1 WHERE singleton=1 AND frozen=0 AND epoch=0 RETURNING epoch',{write:true});
  check(r.results.length===1&&r.results[0].epoch===1&&r.meta.changes===1,'conditional freeze not acknowledged');
  const state=await fenceState(t,c);check(state.frozen===1&&state.epoch===1,'freeze primary readback differs');
  return {verified:true,epoch:1,historyDigest:await history(t,c)};
 }
 async function releaseFence(t,restored,c){
  check(t?.phase==='ROLLBACK_VERIFIED'&&digest.test(t.rollbackStateHash??'')&&restored?.historyDigest===t.rollbackStateHash&&uuid.test(restored.versionId??''),'wrong forward fence scope');
  await active(t,c,'forward',restored.versionId);
  const f=await fenceState(t,c);check(f.frozen===1&&f.epoch===1&&await history(t,c)===t.rollbackStateHash,'forward history or frozen epoch differs');
  const r=await query(t,c,'UPDATE arena_write_fence SET frozen=0,epoch=epoch+1 WHERE singleton=1 AND frozen=1 AND epoch=1 RETURNING epoch',{write:true});
  check(r.results.length===1&&r.results[0].epoch===2&&r.meta.changes===1,'conditional fence release not acknowledged');
  const state=await fenceState(t,c);
  check(state.frozen===0&&state.epoch===2&&await history(t,c)===t.rollbackStateHash,'released fence or history differs');
  return {verified:true,epoch:2,versionId:restored.versionId,historyDigest:t.rollbackStateHash};
 }
 const bank=Array.from({length:8},(_,i)=>({id:'sa-v2-synth-'+i,category:'synthetic',difficulty:1,
  prompt:JSON.stringify({en:'Synthetic',el:'Synthetic'}),options:JSON.stringify([{id:'a',text:{en:'A',el:'A'}},{id:'b',text:{en:'B',el:'B'}}]),answer:'a',
  explanation:JSON.stringify({en:'Synthetic',el:'Synthetic'}),source:'SYNTHETIC-FIXTURE',enabled:1}));
 const schemaRows=async(t,c)=>(await query(t,c,"SELECT type,name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT IN ('_cf_KV','d1_migrations') ORDER BY type,name")).results;
 async function schemaPlan(t,c){
  if(schemaPlans.has(t.id))return schemaPlans.get(t.id);
  check(typeof packages?.read==='function','verified private schema archive unavailable');
  const a=await packages.read('managed',c);
  check(a?.packageSha256===t.release.managedZip&&a.source===frozenV2.source&&a.role==='managed'&&
   Array.isArray(a.migrations)&&a.migrations.length===14&&Array.isArray(a.schemaCompanions)&&a.schemaCompanions.length===2,'immutable migration package differs');
  const entries=[...a.migrations,...['deployment/arena-match-model.candidate.sql','deployment/arena-managed-write-fence.candidate.sql'].map(path=>a.schemaCompanions.find(x=>x.path===path))];
  const schema=[],groups=[];
  for(const e of entries){
   check(e&&e.bytes instanceof Uint8Array&&hash(e.bytes)===e.sha256,'migration bytes not verified');
   const sql=new TextDecoder('utf-8',{fatal:true}).decode(e.bytes);
   const statements=migrationStatements(sql);
   check(statements.length>0&&statements.length<=100,'migration statement inventory invalid');
   groups.push(statements.map(sql=>({sql})));
   for(const s of statements){const m=s.match(/^CREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX|VIEW|TRIGGER)\s+(?:IF NOT EXISTS\s+)?([a-z0-9_]+)/i);if(m)schema.push(m[1].toLowerCase()+':'+m[2]);}
  }
  check(schema.length===101&&new Set(schema).size===schema.length,'exact frozen schema inventory differs');
  const plan={groups,schema:schema.sort()};schemaPlans.set(t.id,plan);return plan;
 }
 async function verifySynthetic(t,c){
  await active(t,c,'managed',t.managedVersion);
  const plan=await schemaPlan(t,c);
  const observed=(await schemaRows(t,c)).map(x=>x.type+':'+x.name).sort();
  check(JSON.stringify(observed)===JSON.stringify(plan.schema),'synthetic schema inventory incomplete');
  const q=(await query(t,c,'SELECT * FROM questions ORDER BY id')).results;
  check(JSON.stringify(q.map(canonicalRow))===JSON.stringify(bank.map(canonicalRow)),'synthetic question bank differs');
  const f=await fenceState(t,c);
  check(f.frozen===0&&f.epoch===0,'initial fence is not open at epoch zero');
  const clean=await queryBatch(t,c,[{sql:'SELECT COUNT(*) AS n FROM players'},{sql:'SELECT COUNT(*) AS n FROM rooms'},{sql:'SELECT COUNT(*) AS n FROM attempts'},{sql:'PRAGMA foreign_key_check'}]);
  check(clean.slice(0,3).every(x=>x.results.length===1&&x.results[0].n===0)&&clean[3].results.length===0,'database is not a clean synthetic fixture');
  return {transaction:t.id,appSource:frozenV2.source,workerId:t.workerId,d1Id:t.d1Id,doId:t.doId,versionId:t.managedVersion,syntheticOnly:true,fixtureQuestionCount:8};
 }
 async function initializeSynthetic(t,c){
  check(t?.phase==='MANAGED_BOUND','incorrect synthetic initialization phase');
  await active(t,c,'managed',t.managedVersion);
  check((await schemaRows(t,c)).length===0,'initialization requires an empty independently bound staging D1');
  const plan=await schemaPlan(t,c);
  for(const group of plan.groups)await queryBatch(t,c,group,{write:true});
  const seed=bank.map(q=>({sql:'INSERT INTO questions(id,category,difficulty,prompt,options,answer,explanation,source,enabled) VALUES(?,?,1,?,?,?,?,?,1)',
   params:[q.id,q.category,q.prompt,q.options,q.answer,q.explanation,q.source]}));
  await queryBatch(t,c,seed,{write:true});
  return verifySynthetic(t,c);
 }
 // Complete the already-existing probe paths on the authenticated REST
 // transport. The runtime HTTP callback is restricted to the same isolated
 // hostname by bindSuccessorProbes; every nested provider read is metered.
 const probeTag=t=>t.phase==='BROWSER_VERIFIED'?'managed':t.phase==='INGRESS_DISABLED'?'rollback':t.phase==='ROLLBACK_VERIFIED'?'forward':null;
 const probeReceipts=new Map();
 const probeSql=new Set([
  "SELECT id,enabled FROM questions WHERE id GLOB 'sa-v2-synth-[0-7]' AND source GLOB 'SYNTHETIC-*' ORDER BY id",
  "INSERT INTO rooms(id,host,created,status,round,deadline) VALUES(?,?,?,'active',1,?)",
  'INSERT INTO members(room_id,player_id) VALUES(?,?),(?,?)','SELECT * FROM rooms WHERE id=?','SELECT state FROM arena_matches WHERE id=?',
  'SELECT question_id FROM room_rounds WHERE room_id=? AND round=1','UPDATE rooms SET deadline=? WHERE id=?',
  'UPDATE arena_match_round_lifecycle SET deadline=? WHERE match_id=? AND round=1',
  "UPDATE questions SET enabled=0 WHERE id GLOB 'sa-v2-synth-[0-7]' AND source GLOB 'SYNTHETIC-*'",
  "UPDATE questions SET enabled=1 WHERE id=? AND source GLOB 'SYNTHETIC-*'",
  'SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=1 AND player_id=?','SELECT COUNT(*) n FROM room_events WHERE room_id=? AND operation=?',
  "UPDATE questions SET enabled=1 WHERE id GLOB 'sa-v2-synth-[0-7]' AND source GLOB 'SYNTHETIC-*'",
  'SELECT question_id FROM practice WHERE id=?',"UPDATE questions SET enabled=0 WHERE id=? AND source GLOB 'SYNTHETIC-*'",
  'SELECT COUNT(*) n FROM attempts WHERE id=?','SELECT question_id FROM exam_items WHERE exam_id=? AND position=2',
  'SELECT COUNT(*) n FROM exam_answers WHERE exam_id=?','SELECT id FROM exams WHERE id=?','PRAGMA foreign_key_check'
 ]);
 // Full account/route observations bracket each probe series. The
 // immutable version and binding proof is reusable only within that series.
 const probeScopes=new Map();
 async function probeBoundary(t,c,tag,version){
  const a=await active(t,c,tag,version,{open:true,verifyModule:false});
  const routes=await readWorkerRoutes({accountId:t.production.accountId,request,operationContext:c});
  check(routes.every(r=>r.script!==t.intent.workerName),'unexpected staging zone route');
  return a;
 }
 async function withProbeScope(t,c,tag,version,run){
  check(!probeScopes.has(t.id),'concurrent probe series forbidden');
  const first=await probeBoundary(t,c,tag,version);
  probeScopes.set(t.id,{...first,transaction:t.id,phase:t.phase,accountId:t.production.accountId,workerId:t.workerId,d1Id:t.d1Id});
  try{
   const result=await run();
   const last=await probeBoundary(t,c,tag,first.versionId);
   check(last.deploymentId===first.deploymentId&&last.doId===first.doId,'probe series boundary changed');
   return result;
  }finally{probeScopes.delete(t.id);}
 }
 const probes=typeof fetcher==='function'?bindSuccessorProbes({fetcher,clock,queryD1Metered:true,
  observe:async(t,c)=>{
   const tag=probeTag(t);check(tag,'unexpected probe phase');
   const b=probeScopes.get(t.id);check(b,'probe series boundary unavailable');
   const a=await readPinnedProbeTarget({transaction:t,baseline:b,request,operationContext:c,clock});
   return {transaction:t.id,workerId:t.workerId,accountId:t.production.accountId,d1Id:t.d1Id,doId:a.doId,
    versionId:a.versionId,syntheticOnly:true,independentOwnerAndBindings:true,noOtherIngress:true,previewsEnabled:false,hostnameEnabled:true};
  },
  queryD1:async(t,sql,params,c)=>{
   check(t.phase==='BROWSER_VERIFIED'&&probeSql.has(sql)&&Array.isArray(params)&&params.length<=4,'unapproved successor D1 statement');
   const r=(await queryBatch(t,c,[{sql,params}],{write:/^(INSERT|UPDATE) /i.test(sql)}))[0];
   return {success:true,results:r.results};
  },
  queryD1Batch:async(t,statements,c)=>{
   check(t.phase==='BROWSER_VERIFIED'&&Array.isArray(statements)&&statements.length===11&&statements.every(x=>probeSql.has(x.sql)&&/^(SELECT |PRAGMA foreign_key_check$)/.test(x.sql)&&Array.isArray(x.params)&&x.params.length<=4),'unapproved successor settlement batch');
   return (await queryBatch(t,c,statements)).map(r=>({success:true,results:r.results}));
  }
 }):null;
 // All three deployment intervals are independently joined to exact
 // version IDs recorded by the existing lifecycle; no inferred timestamps.
 async function observeBoundRuntime(t,c){
  const roles={D1_BOUND:'managed',EXPOSURE_DECLARED:'managed',REGRESSIONS_VERIFIED:'managed',INGRESS_DISABLED:'rollback',ROLLBACK_VERIFIED:'forward'};
  const tag=roles[t?.phase];check(tag,'unexpected runtime observation phase');
  const a=await active(t,c,tag,tag==='managed'?t.managedVersion:undefined,{open:t.phase==='EXPOSURE_DECLARED'});
  return runtimeObservation(t,a);
 }
 function runtimeObservation(t,a){
  return {transaction:t.id,accountId:t.production.accountId,workerName:t.intent.workerName,workerTag:t.intent.transactionTag,
   workerId:t.workerId,d1Id:t.d1Id,d1Name:t.intent.d1Name,syntheticOnly:true,noOtherIngress:true,previewsEnabled:false,
   hostnameEnabled:t.phase==='EXPOSURE_DECLARED',doId:a.doId,sqliteClass:klass,versionId:a.versionId,deploymentId:a.deploymentId,
   trafficPercent:100,independentOwnerAndBindings:true,moduleHash:a.moduleHash,initializations:1,migrationTag};
 }
 async function readDeploymentIntervals(t,options,context){
  const deadlineMs=Math.min(options?.deadlineMs,context?.deadlineMs);
  check(t?.phase==='FORWARD_VERIFIED'&&Number.isSafeInteger(deadlineMs)&&
   options?.signal instanceof AbortSignal&&context?.signal instanceof AbortSignal&&
   !options.signal.aborted&&!context.signal.aborted,'deployment interval reservation unavailable');
  const c={...context,deadlineMs,signal:AbortSignal.any([options.signal,context.signal])};
  guard(t,c);
  const versions=[t.managedVersion,t.rollbackVersion,t.forwardVersion];
  check(versions.every(x=>uuid.test(x??''))&&new Set(versions).size===3&&uuid.test(t.managedDeployment??''),'deployment journal pins incomplete');
  const a=await active(t,c,'forward',t.forwardVersion);
  const history=await send(t,c,'GET',script(t)+'/deployments');
  const rows=history?.result?.deployments;
  check(history?.success===true&&Array.isArray(rows)&&rows.length===3&&rows[0].id===a.deploymentId,
   'unexpected deployment interval inventory');
  const ordered=[...rows].reverse();
  const ids=new Set(),times=[];
  for(let i=0;i<ordered.length;i++){
   const d=ordered[i],v=d?.versions;
   check(uuid.test(d?.id??'')&&!ids.has(d.id)&&Array.isArray(v)&&v.length===1&&v[0].percentage===100&&v[0].version_id===versions[i]&&
    (i!==0||d.id===t.managedDeployment),'deployment interval identity differs');
   ids.add(d.id);
   const at=Date.parse(d.created_on);
   check(Number.isSafeInteger(at)&&at>=t.startedAt&&(i===0||at>times[i-1]),'deployment activation time unavailable');
   times.push(at);
   const raw=await send(t,c,'GET',script(t)+'/versions/'+versions[i]);
   check(raw?.success===true&&raw.result?.id===versions[i]&&raw.result.annotations?.['workers/tag']===versionTag(t,['managed','rollback','forward'][i]),'deployment interval version tag differs');
   exactBindings(raw.result.resources?.bindings,{name:t.intent.workerName,d1Id:t.d1Id,doId:t.doId});
  }
  const last=await active(t,c,'forward',t.forwardVersion,{verifyModule:false});
  check(last.deploymentId===a.deploymentId&&last.doId===a.doId&&!c.signal.aborted&&clock()<deadlineMs,'deployment interval changed during readback');
  return {workerId:t.workerId,d1Id:t.d1Id,doId:a.doId,managedVersion:t.managedVersion,forwardVersion:t.forwardVersion,
   firstManagedActivatedAt:times[0],rollbackActivatedAt:times[1],forwardActivatedAt:times[2],ingressDisabled:true};
 }
 async function disableIngress(t,c){
  check(t?.phase==='REGRESSIONS_VERIFIED','unexpected normal ingress closure phase');
  await active(t,c,'managed',t.managedVersion,{open:true});
  await setProbeIngress(t,c,false);
  const a=await active(t,c,'managed',t.managedVersion,{verifyModule:false});
  check(a.deploymentId===t.managedDeployment,'managed deployment changed during ingress closure');
  return {workerId:t.workerId,ingressDisabled:true};
 }
 async function readStaging(t,target,c){
  check(target?.name===t.intent.workerName&&target.accountId===t.production.accountId&&target.workerId===t.workerId&&target.d1Id===t.d1Id,'staging read target differs');
  const common={name:target.name,accountId:target.accountId,workerId:target.workerId,d1Id:target.d1Id,ownershipVerified:true,hostnameEnabled:false,previewsEnabled:false,otherIngressCount:0};
  if(t.phase==='D1_BOUND'){
   await closed(t,c,{initial:true});
   return {...common,deploymentCount:0,doId:null,migrationTag:null};
  }
  check(['INGRESS_DISABLED','ROLLBACK_VERIFIED'].includes(t.phase)&&target.doId===t.doId&&uuid.test(target.versionId??''),'unexpected staging switch read');
  const tag=t.phase==='INGRESS_DISABLED'?(target.versionId===t.managedVersion?'managed':'rollback'):(target.versionId===t.rollbackVersion?'rollback':'forward');
  const a=await active(t,c,tag,target.versionId),f=await fenceState(t,c);
  return {...common,doId:a.doId,versionId:a.versionId,deploymentId:a.deploymentId,trafficPercent:100,doSqlite:true,doOwnerWorkerId:t.workerId,
   deploymentCount:1,migrationTag,writeFenceVerified:f.frozen===1&&f.epoch===1,moduleSha256:a.moduleHash,bindings:a.bindings,historyDigest:await history(t,c)};
 }
 // Reuse the existing asset bucket transport and Worker PUT, together.
 // No second live mutation intent, no new endpoint, and no completion
 // bearer in the durable journal. The paired attachment is independently
 // checked by the existing active module/version/bindings observation.
 async function uploadPair(t,target,plan,c){
  guard(t,c);
  const tag=workerUploadPhase[t.phase],role=fixedRole(tag),phase=tag==='managed'?'first-deploy':tag;
  check(pairedAssets&&tag&&plan?.phase===phase&&plan.role===role&&plan.versionTag===versionTag(t,tag)&&
   !preparations.has(prepKey(t)),'unrecognized or repeated paired asset upload');
  const a=await packages.read(role,c);
  check(a?.packageSha256===t.release[role==='managed'?'managedZip':'rollbackZip']&&a.source===frozenV2.source,'paired private archive differs');
  if(nativePair){
   const kinds=['cloudflareApi','d1Operations'];
   const limits=Object.fromEntries(kinds.map(kind=>[kind,c.remaining(kind)]));
   const prior=usage.get(t.id)??{rowsRead:0,rowsWritten:0};
   const d1Budget={rowsRead:t.budget.d1RowsRead-prior.rowsRead,rowsWritten:t.budget.d1RowsWritten-prior.rowsWritten};
   check(Number.isSafeInteger(d1Budget.rowsRead)&&d1Budget.rowsRead>0&&Number.isSafeInteger(d1Budget.rowsWritten)&&d1Budget.rowsWritten>0,
    'native paired D1 budget exhausted');
   const report=await executePairedUpload({transaction:t,target,plan,archive:a,deadlineMs:c.deadlineMs,limits,d1Budget},c.signal);
   for(const kind of kinds){
    const n=report?.used?.[kind];
    check(Number.isSafeInteger(n)&&n>=0&&n<=limits[kind],'invalid paired provider usage receipt');
    if(n)c.account(kind,n);
   }
   const {rowsRead,rowsWritten}=report?.d1Usage??{};
   check(validRows(rowsRead)&&rowsRead<=d1Budget.rowsRead&&rowsWritten===0,'invalid native paired D1 usage');
   usage.set(t.id,{rowsRead:prior.rowsRead+rowsRead,rowsWritten:prior.rowsWritten});
   const statuses=report?.statuses;
   check(report?.ok===true&&Array.isArray(statuses)&&statuses.length<=a.files.length&&
    statuses.every((status,i)=>status===(i===statuses.length-1?201:202)),'native Cloudflare paired upload failed');
   const {versionId,deploymentId,doId,assetAttachment}=report.receipt??{};
   const proof=assetAttachment;
   check(uuid.test(versionId??'')&&uuid.test(deploymentId??'')&&workerId.test(doId??'')&&
    doId!==t.production.doId&&digest.test(proof?.completionDigest??'')&&
    proof?.manifestDigest==='e88a89642d7a35a96f09b295683ba61a49880fa4d4f3c52d38243c0cf7bcdd40'&&
    proof.workerId===t.workerId&&proof.role===role&&proof.phase===t.phase&&proof.versionId===versionId&&
    proof.deploymentId===deploymentId&&proof.attachmentVerified===true&&proof.servedBytesStatus==='REQUIRES_HTTP_READBACK',
    'native paired attachment receipt differs');
   const attachment={role,manifestDigest:proof.manifestDigest,completionDigest:proof.completionDigest,workerId:t.workerId,
    phase:t.phase,versionId,deploymentId,attachmentVerified:true,servedBytesStatus:'REQUIRES_HTTP_READBACK'};
   preparations.set(prepKey(t),attachment);
   attachments.set(prepKey(t),attachment);
   return {versionId,deploymentId,doId,assetAttachment:attachment};
  }
  const before=await readStaging(t,target,c);
  if(phase!=='first-deploy')check(before.historyDigest===plan.historicalDigest&&before.deploymentId===plan.priorDeploymentId&&before.writeFenceVerified===true,'paired baseline differs');
  const assetReceipt=await uploadExactAssetBuckets({transaction:t,target,files:a.files,expectedDigests:a.expectedDigests,request,fetchAsset,clock,operationContext:c,
   readOwner:async ctx=>{
    await closed(t,ctx,{initial:phase==='first-deploy'});
    return {id:t.workerId,accountId:t.production.accountId,name:t.intent.workerName,tag:t.intent.transactionTag,hostEnabled:false,previewsEnabled:false,otherIngressCount:0,claimRevision:t.revision};
   }});
  const after=await readStaging(t,target,c);
  check(after.versionId===before.versionId&&after.deploymentId===before.deploymentId&&after.historyDigest===before.historyDigest&&after.writeFenceVerified===before.writeFenceVerified,'staging changed during paired asset preparation');
  const manifestDigest=hash(Buffer.from(JSON.stringify(Object.entries(a.expectedDigests).sort())));
  check(manifestDigest==='e88a89642d7a35a96f09b295683ba61a49880fa4d4f3c52d38243c0cf7bcdd40','paired manifest differs');
  const privateProof={role,manifestDigest,completionDigest:hash(Buffer.from(assetReceipt.completionJwt)),workerId:t.workerId,phase:t.phase};
  preparations.set(prepKey(t),privateProof);
  const u=serializeV2StagingUpload({phase,authorized:true,expected:target,production:t.production,observed:after,assetReceipt,moduleBytes:a.moduleBytes,headersBytes:a.headersBytes,versionTag:plan.versionTag});
  const deployed=await uploadWorker(t,target,u,c);
  const attachment={...privateProof,versionId:deployed.versionId,deploymentId:deployed.deploymentId,attachmentVerified:true,servedBytesStatus:'REQUIRES_HTTP_READBACK'};
  attachments.set(prepKey(t),attachment);
  return {...deployed,assetAttachment:attachment};
 }
 async function verifyServedAssets(t,c,tag,versionId){
  check(typeof fetcher==='function'&&['managed','rollback','forward'].includes(tag),'served asset transport unavailable');
  const first=await active(t,c,tag,versionId,{open:true});
  const digests={};
  for(const [path,expected] of Object.entries(frozenV2ServedAssets)){
   check(!c.signal?.aborted&&clock()+10000<Math.min(c.deadlineMs,t.exposureEndsAt),'insufficient bounded asset observation time');
   c.account('workerHttp');const url=t.intent.origin+path;
   const r=await fetcher(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)},c);
   check(r?.status===200&&r.url===url&&r.redirected===false&&typeof r.arrayBuffer==='function','served asset response differs');
   const bytes=Buffer.from(await r.arrayBuffer());
   check(bytes.length>0&&bytes.length<=1_000_000&&hash(bytes)===expected,'served asset bytes differ: '+path);
   digests[path]=expected;
  }
  const last=await active(t,c,tag,versionId,{open:true});
  check(last.deploymentId===first.deploymentId,'asset observation crossed a deployment change');
  return {versionId,verifiedAssetCount:9,digests};
 }
 async function runSuccessorScenarios(t,c){
  check(probes&&t.phase==='BROWSER_VERIFIED','successor provider probes unavailable');
  return withProbeScope(t,c,'managed',t.managedVersion,()=>probes.runSuccessorScenarios(t,c));
 }
 async function observeActivation(t,c,production,preflight){
  check(t.phase==='EXPOSURE_DECLARED'&&JSON.stringify(production)===JSON.stringify(t.production)&&preflight?.mode==='PROVIDER'&&
   ['admitted','archivePairVerified','baselineVerified','cleanupReady','runnerAvailable','adaptersExecutable'].every(k=>preflight[k]===true),'activation preflight or production baseline differs');
  const a=await active(t,c,'managed',t.managedVersion),attachment=attachments.get(t.id+':D1_BOUND');
  check(pairedAssets&&attachment?.versionId===a.versionId&&attachment.deploymentId===a.deploymentId&&a.deploymentId===t.managedDeployment,'exact managed asset attachment missing');
  return {transaction:t.id,staging:{origin:t.intent.origin,accountId:t.production.accountId,workerId:t.workerId,d1Id:t.d1Id,doId:t.doId,versionId:a.versionId,deploymentId:a.deploymentId,browserBudget:t.budget.browserBudget},
   production,isolationVerified:true,ingressDisabled:true,noAliases:true,cleanupReady:true,quotaAdmitted:true,exactArtifactReadbackVerified:true,productionUnchanged:true,
   activationWindowEndsMs:t.exposureEndsAt,actualDeploymentId:a.deploymentId};
 }
 async function openActivation(t,c){
  check(t.phase==='EXPOSURE_DECLARED'&&clock()+840000<t.exposureEndsAt,'insufficient activation window');
  await active(t,c,'managed',t.managedVersion);
  await setProbeIngress(t,c,true);
  return verifyServedAssets(t,c,'managed',t.managedVersion);
 }
 async function closeActivation(t,c){return setProbeIngress(t,c,false);}
 async function verifyActivation(t,c){return verifyServedAssets(t,c,'managed',t.managedVersion);}
 async function setProbeIngress(t,c,enabled){
  const x=await send(t,c,'POST',script(t)+'/subdomain',{enabled,previews_enabled:false});
  check(x?.success===true,'provider did not acknowledge probe ingress transition');
  await closed(t,c,{open:enabled});
 }
 async function fencedProbe(t,restored,c,role){
  const tag=role==='rollback'?'rollback':'forward',phase=role==='rollback'?'INGRESS_DISABLED':'ROLLBACK_VERIFIED';
  check(probes&&t.phase===phase&&uuid.test(restored?.versionId??'')&&digest.test(restored?.historyDigest??'')&&
   Number.isSafeInteger(t.exposureEndsAt)&&clock()+(pairedAssets?120000:60000)<Math.min(t.exposureEndsAt,t.cleanupDeadline,t.authorizedUntil,c.deadlineMs),'fenced probe scope or exposure reserve invalid');
  const before=await active(t,c,tag,restored.versionId),f=await fenceState(t,c);
  check(before.deploymentId===restored.deploymentId&&f.frozen===1&&f.epoch===1&&await history(t,c)===restored.historyDigest,'fenced probe baseline differs');
  let result,primary,assetProof;
  // Same hostname, same absolute exposure deadline; no second staging grant.
  // Never reopen previews. A failed operation does not count as acceptance.
  try{
   await setProbeIngress(t,c,true);
   if(pairedAssets)assetProof=await verifyServedAssets(t,c,tag,restored.versionId);
   result=await withProbeScope(t,c,tag,restored.versionId,()=>probes.fencedRuntimeProbe(t,restored.versionId,role,c));
   check(result?.readOnlyVerified===true&&result.versionId===restored.versionId,'fenced runtime result differs');
  }catch(e){primary=e;}
  try{await setProbeIngress(t,c,false);}catch(e){throw primary?new AggregateError([primary,e],'fenced probe and ingress closure failed'):e;}
  if(primary)throw primary;
  const after=await active(t,c,tag,restored.versionId),end=await fenceState(t,c);
  check(after.deploymentId===before.deploymentId&&end.frozen===1&&end.epoch===1&&await history(t,c)===restored.historyDigest,'fenced probe changed historical state');
  const receipt={versionId:restored.versionId,historyDigest:restored.historyDigest,fenceVerified:true,readOnlyVerified:true,publicAccessReclosed:true,
   ...(role==='managed'?{stateRecovered:true}:{}),...(pairedAssets?{assetProof}:{})};
  probeReceipts.set(t.id+':'+tag,structuredClone(receipt));return receipt;
 }
 const rollbackProbe=(t,r,c)=>fencedProbe(t,r,c,'rollback');
 const forwardProbe=(t,r,c)=>fencedProbe(t,r,c,'managed');
 async function settle(op,result,c){
  const t=c?.transaction;
  guard(t,c);
  check(op?.transaction===t.id&&names.has(op.port),'unrecognized provider settlement');
  let managedObservation,managedObservationFailure;
  if(op.port==='uploadWorker'){
   const tag=workerUploadPhase[op.phase];check(tag,'unknown upload intent phase');
   const a=await active(t,c,tag,result?.versionId);
   if(result)check(a.deploymentId===result.deploymentId&&a.doId===result.doId,'upload receipt differs from independent readback');
   check(tag==='managed'||a.versionId!==(tag==='rollback'?t.managedVersion:t.rollbackVersion),'upload did not advance exact version');
   if(pairedAssets){
    const proof=preparations.get(prepKey(t)),attachment=attachments.get(prepKey(t));
    check(proof&&proof.workerId===t.workerId&&proof.phase===op.phase&&a.bindings.some(x=>x.name==='ASSETS'&&x.type==='assets'),'paired upload preparation or attachment unverified');
    if(result)check(attachment&&JSON.stringify(result.assetAttachment)===JSON.stringify(attachment)&&attachment.versionId===a.versionId&&attachment.deploymentId===a.deploymentId,'paired attachment receipt differs');
   }
   if(op.phase==='D1_BOUND'&&result){
    managedObservation=runtimeObservation(t,a);
    try {
     const routes=await readWorkerRoutes({accountId:t.production.accountId,request,operationContext:c});
     check(routes.every(r=>r.script!==t.intent.workerName),'unexpected active staging zone route');
    }catch(error){
     // The upload and exact allocation were observed. Ingress qualification
     // may fail the lifecycle checkpoint without discarding the cleanup ID.
     managedObservation.noOtherIngress=false;
     managedObservationFailure=error;
    }
   }
  }else if(op.port==='runSuccessorScenarios'){
   check(probes,'successor settlement transport unavailable');
   await withProbeScope(t,c,'managed',t.managedVersion,()=>probes.verifySuccessorSettlement(t,result,c));
  }else if(op.port==='rollbackProbe'||op.port==='forwardProbe'){
   const tag=op.port==='rollbackProbe'?'rollback':'forward',proof=probeReceipts.get(t.id+':'+tag);
   check(proof&&(!result||JSON.stringify(proof)===JSON.stringify(result))&&(!pairedAssets||proof.assetProof?.verifiedAssetCount===9&&proof.assetProof.versionId===proof.versionId),'completed fenced probe receipt unavailable');
   await active(t,c,tag,proof.versionId);
   const f=await fenceState(t,c);check(f.frozen===1&&f.epoch===1&&await history(t,c)===proof.historyDigest,'independent fenced probe postconditions differ');
  }else if(op.port==='initializeSynthetic'){
   const a=await verifySynthetic(t,c);
   if(result)check(JSON.stringify(a)===JSON.stringify(result),'synthetic initialization receipt differs');
  }else{
   const freeze=op.port==='fence';
   await active(t,c,freeze?'managed':'forward',freeze?t.managedVersion:result?.versionId);
   const state=await fenceState(t,c);
   check(state.frozen===(freeze?1:0)&&state.epoch===(freeze?1:2),'provider fence intent unresolved');
   const hd=await history(t,c);
   if(result)check(result.verified===true&&result.historyDigest===hd&&result.epoch===state.epoch,'fence receipt differs');
   if(!freeze)check(hd===t.rollbackStateHash,'reopened history differs');
  }
  return {transaction:t.id,operationId:op.operationId,independent:true,settled:true,outcome:'APPLIED',
   ...(managedObservation?{allocationReceipt:{doId:managedObservation.doId},managedObservation,managedObservationFailure}:{})};
 }
 return Object.freeze({uploadWorker,uploadPair,pairedAssets,verifyServedAssets,observeActivation,openActivation,closeActivation,verifyActivation,fence,releaseFence,initializeSynthetic,readStaging,observeBoundRuntime,readDeploymentIntervals,disableIngress,runSuccessorScenarios,rollbackProbe,forwardProbe,supports:name=>names.has(name),verifyMutation:settle,
  reconcilePending:(op,c)=>settle(op,null,c),observedDirectD1Usage:id=>({...usage.get(id)})});
}

// Existing Core production baseline. Read-only and bracketed around the
// independently reproduced historical digest. Never reuse the V2 release
// module hash as the old production baseline or echo the recorded digest.
export function bindProductionBaseline({request,readHistoryDigest,clock=Date.now}){
 check(typeof request==='function'&&typeof readHistoryDigest==='function','production baseline transports unavailable');
 return async(t,c)=>{
  const p=t?.production;
  check(t?.mode==='PROVIDER'&&t.owner==='CHATGPT'&&scopeId.test(t.id??'')&&
   workerId.test(p?.accountId??'')&&workerId.test(p.workerId??'')&&uuid.test(p.d1Id??'')&&workerId.test(p.doId??'')&&
   uuid.test(p.versionId??'')&&uuid.test(p.deploymentId??'')&&digest.test(p.historyDigest??'')&&
   typeof c?.account==='function'&&c.signal instanceof AbortSignal&&!c.signal.aborted&&
   Number.isSafeInteger(c.deadlineMs)&&clock()<Math.min(c.deadlineMs,t.authorizedUntil,t.cleanupDeadline),'production observation scope unavailable');
  const read=async()=>{
   const x=await readCloudflareInventory({accountId:p.accountId,request,readActive:true,operationContext:c});
   const w=x.workers.filter(v=>v.id===p.workerId&&v.name==='station-arena-new'),a=x.active.filter(v=>v.id===p.workerId&&v.name==='station-arena-new');
   const d=x.d1.filter(v=>v.uuid===p.d1Id),o=x.objects.filter(v=>v.id===p.doId&&v.script==='station-arena-new'&&v.class===klass&&v.use_sqlite===true);
   check(x.completeInventory&&x.completeBindings&&w.length===1&&a.length===1&&d.length===1&&o.length===1&&
    a[0].deploymentId===p.deploymentId&&a[0].versions.length===1&&a[0].versions[0].versionId===p.versionId&&a[0].versions[0].trafficPercent===100,'production identity or traffic changed');
   const bindings=a[0].versions[0].bindings;
   const db=bindings.filter(v=>v.name==='DB'&&v.type==='d1'),events=bindings.filter(v=>v.name==='ROOM_EVENTS'&&v.type==='durable_object_namespace');
   check(bindings.length===4&&db.length===1&&(db[0].databaseId??db[0].id)===p.d1Id&&events.length===1&&
    (events[0].namespaceId??events[0].id)===p.doId&&bindings.some(v=>v.name==='ASSETS'&&v.type==='assets')&&
    bindings.some(v=>v.name==='SA_ARENA_MODEL'&&v.type==='plain_text'),'production active bindings differ');
   return {accountId:p.accountId,workerId:w[0].id,d1Id:d[0].uuid,doId:o[0].id,versionId:a[0].versions[0].versionId,deploymentId:a[0].deploymentId};
  };
  const v2=t.productionHistoryBaselineV2;
  const usesV2=['SA-V2-LIVE-7F3BA2F5-20261210','SA-V2-LIVE-09451F14-20261211'].includes(t.id);
  function matchesV2Scope(receipt){
   const counts=receipt?.counts;
   return receipt?.method===historyBaselineMethod&&receipt.cutoff===historyCutoff&&
    receipt.databaseId==='6955c847-d8c4-4255-a73a-ba12682e4985'&&receipt.databaseId===p.d1Id&&
    receipt.readOnly===true&&receipt.rowsWritten===0&&Number.isSafeInteger(receipt.rowsRead)&&receipt.rowsRead>=1026&&
    counts&&Object.keys(counts).length===3&&counts.attempts===638&&counts.exam_answers===186&&counts.questions===202;
  }
  check(usesV2?matchesV2Scope(v2)&&v2.digest===p.historyDigest&&
   digest.test(v2.originalV1Digest??'')&&v2.originalV1Digest!==v2.digest:v2===undefined,
  'production history adoption scope differs');
  const first=await read();
  const scope={accountId:first.accountId,databaseId:first.d1Id,transaction:t.id};
  if(usesV2)Object.assign(scope,{method:v2.method,cutoff:v2.cutoff,expectedCounts:{...v2.counts}});
  // The protected adapter computes a fresh digest without exposing row contents.
  const observed=await readHistoryDigest(scope,c);
  check(observed?.databaseId===first.d1Id&&observed.readOnly===true&&digest.test(observed.digest??'')&&
   observed.digest===p.historyDigest&&(!usesV2||matchesV2Scope(observed)),
  'production historical scope not independently reproduced');
  const after=await read();
  check(JSON.stringify(first)===JSON.stringify(after)&&!c.signal.aborted&&clock()<c.deadlineMs,'production baseline changed during history observation');
  return {...after,historyDigest:observed.digest};
 };
}
