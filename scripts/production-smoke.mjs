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
