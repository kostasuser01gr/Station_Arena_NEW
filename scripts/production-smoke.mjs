import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

// No discovery, redirects, credentials or writes. The caller must supply the exact
// newly provisioned workers.dev hostname independently read back from Cloudflare.
export function approvedOrigin(value,expectedHost){
 if(typeof value!=='string'||typeof expectedHost!=='string'||!/^station-arena-new\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(expectedHost))throw Error('Isolated Worker hostname required');
 const u=new URL(value);
 if(u.protocol!=='https:'||u.hostname!==expectedHost||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash)throw Error('Origin does not match isolated Worker readback');
 return u.origin;
}

// Read-only operator guard. The receipt must be independently captured from the
// approved upload, not supplied by participants or synthesized from readback.
// Matching a provider ETag is receipt traceability, not a local content hash.
export async function verifyReleaseReadback({receipt,request}){
 const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
 const hex=(x,n)=>typeof x==='string'&&x.length===n&&/^[a-f0-9]+$/i.test(x);
 const r=receipt;
 assert.ok(r&&typeof request==='function'&&hex(r.accountId,32)&&hex(r.namespaceId,32)&&hex(r.configSha256,64)&&r.classLifecycle==='StationArenaRoomEvents:created:sqlite'&&uuid(r.databaseId)&&uuid(r.versionId)&&uuid(r.deploymentId)&&hex(r.sourceCommit,40)&&hex(r.bundleSha256,64)&&typeof r.providerEtag==='string'&&r.providerEtag.length>0&&r.providerEtag.length<=256,'Trusted release receipt required');
 const origin=approvedOrigin(r.origin,r.expectedHost);
 const base='/accounts/'+r.accountId,worker=base+'/workers/scripts/station-arena-new';
 let requests=0;
 const get=async (path,inventory=false)=>{
  let envelope;
  try{envelope=await request({method:'GET',path})}catch{throw Error('Cloudflare release readback unavailable')}
  requests++;
  assert.ok(envelope?.success===true&&Object.hasOwn(envelope,'result'),'Cloudflare release readback failed');
  if(inventory){assert.ok(Array.isArray(envelope.result)&&Number.isSafeInteger(envelope.result_info?.total_count)&&envelope.result_info.total_count===envelope.result.length,'Incomplete namespace inventory');}
  return envelope.result;
 };
 const database=await get(base+'/d1/database/'+r.databaseId);
 assert.ok(database?.uuid===r.databaseId&&database.name==='station-arena-new-db','Isolated D1 mismatch');
 const accountSubdomain=await get(base+'/workers/subdomain');
 assert.equal('station-arena-new.'+accountSubdomain?.subdomain+'.workers.dev',r.expectedHost,'Account hostname mismatch');
 const subdomain=await get(worker+'/subdomain');
 assert.ok(subdomain?.enabled===true&&subdomain.previews_enabled===false,'Unexpected Worker hostname/preview configuration');
 // Provider API documents the first returned deployment as actively serving.
 const deployments=await get(worker+'/deployments');
 const active=deployments?.deployments?.[0];
 assert.ok(active?.id===r.deploymentId&&Array.isArray(active.versions)&&active.versions.length===1&&active.versions[0].version_id===r.versionId&&active.versions[0].percentage===100,'Active production version mismatch');
 const version=await get(worker+'/versions/'+r.versionId);
 assert.ok(version?.id===r.versionId&&version.resources?.script?.etag===r.providerEtag,'Uploaded version receipt mismatch');
 const bindings=version.resources?.bindings;
 assert.ok(Array.isArray(bindings)&&bindings.length===3,'Unexpected release bindings');
 const db=bindings.find(b=>b.name==='DB'&&b.type==='d1'),assets=bindings.find(b=>b.name==='ASSETS'&&b.type==='assets');
 assert.ok(db&&assets&&(db.database_id??db.id)===r.databaseId&&(db.id===undefined||db.id===r.databaseId)&&(db.database_id===undefined||db.database_id===r.databaseId),'Isolated binding mismatch');
 const events=bindings.find(b=>b.name==='ROOM_EVENTS'&&b.type==='durable_object_namespace');
 assert.ok(events&&events.namespace_id===r.namespaceId&&events.class_name==='StationArenaRoomEvents'&&(events.script_name===undefined||events.script_name==='station-arena-new')&&(events.environment===undefined||events.environment==='production')&&events.dispatch_namespace===undefined,'Isolated Durable Object binding mismatch');
 const namespaces=await get(base+'/workers/durable_objects/namespaces?page=1&per_page=100',true);
 const isolated=namespaces.filter(n=>n.script==='station-arena-new'&&n.class==='StationArenaRoomEvents');
 assert.ok(isolated.length===1&&isolated[0].id===r.namespaceId&&isolated[0].use_sqlite===true,'Isolated SQLite Durable Object namespace mismatch');
 return {result:'PASS',scope:'Provider resource, SQLite class lifecycle result and upload-receipt identity only; financial, asset, D1 migration and live acceptance remain separate',requests,origin,sourceCommit:r.sourceCommit,bundleSha256:r.bundleSha256,configSha256:r.configSha256,versionId:r.versionId,deploymentId:r.deploymentId,namespaceId:r.namespaceId,classLifecycle:r.classLifecycle};
}

function security(response){
 assert.equal(response.headers.get('x-content-type-options'),'nosniff');
 assert.equal(response.headers.get('x-frame-options'),'DENY');
 assert.equal(response.headers.get('referrer-policy'),'no-referrer');
 assert.match(response.headers.get('cache-control')??'',/(?:^|,\s*)no-store(?:,|$)/i);
 const csp=response.headers.get('content-security-policy')??'';
 assert.match(csp,/(?:^|;\s*)script-src 'self'(?:;|$)/);
 assert.match(csp,/(?:^|;\s*)frame-ancestors 'none'(?:;|$)/);
 assert.match(csp,/(?:^|;\s*)object-src 'none'(?:;|$)/);
 assert.match(response.headers.get('permissions-policy')??'',/camera=\(\)/);
 assert.equal(response.headers.has('set-cookie'),false);
 assert.notEqual(response.headers.get('access-control-allow-origin'),'*');
}
export async function productionSmoke({origin,expectedHost,fetcher=globalThis.fetch}){
 const base=approvedOrigin(origin,expectedHost);
 let requests=0;
 const read=async(path,status,contentType)=>{
  const response=await fetcher(base+path,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),headers:{Accept:contentType}});
  requests++;
  assert.equal(response.status,status,'Unexpected status for '+path);
  assert.match(response.headers.get('content-type')??'',new RegExp('^'+contentType.replace('/','\\/')+'(?:;|$)','i'));
  security(response);
  return response;
 };
 const home=await read('/',200,'text/html');
 assert.match(await home.text(),/<div[^>]*\bid=["']root["']/i,'Expected application shell');
 const health=await read('/api/health',200,'application/json');
 assert.deepEqual(await health.json(),{status:'ok',application:'station-arena-new'});
 const boundary=await read('/api',404,'application/json');
 assert.equal(typeof (await boundary.json()).error,'string');
 const me=await read('/api/me',401,'application/json');
 const denied=await me.json();
 assert.deepEqual(Object.keys(denied),['error']);
 assert.equal(typeof denied.error,'string');
 return {result:'PASS',origin:base,requests,methods:['GET'],application:'station-arena-new',htmlSecurity:'PASS',apiBoundary:'PASS',unauthenticatedProfile:'DENIED',releaseTraceability:'REQUIRES_PROVIDER_VERSION_READBACK'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.env.SA_PRODUCTION_SMOKE_APPROVED!=='1')throw Error('Live execution requires the existing financial, deployment and authorization gates');
 console.log(JSON.stringify(await productionSmoke({origin:process.env.SA_DEPLOYMENT_ORIGIN,expectedHost:process.env.SA_VERIFIED_WORKER_HOST})));
}
