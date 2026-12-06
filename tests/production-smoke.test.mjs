import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.mjs';
import {approvedOrigin,productionSmoke,verifyReleaseReadback} from '../scripts/production-smoke.mjs';

const host='station-arena-new.synthetic-test.workers.dev',origin='https://'+host;
function fixture(){
 const calls=[];
 const env={ASSETS:{async fetch(){return new Response('<!doctype html><div id="root"></div>',{headers:{'Content-Type':'text/html; charset=utf-8'}})}},DB:{prepare(sql){assert.match(sql,/sa_new_identity/);return {bind(){return {async first(){return {deployment_id:'station-arena-new:ed77168a-1734-4671-9bb5-88efb5c18205'}}}}}}}};
 const fetcher=async(url,init)=>{calls.push({url,method:init.method,redirect:init.redirect});return worker.fetch(new Request(url,init),env)};
 return {calls,fetcher};
}
test('production smoke harness exercises actual Worker security and API boundary without network',async()=>{
 const {calls,fetcher}=fixture();
 const r=await productionSmoke({origin,expectedHost:host,fetcher});
 assert.equal(r.result,'PASS');assert.equal(r.requests,4);assert.equal(r.releaseTraceability,'REQUIRES_PROVIDER_VERSION_READBACK');
 assert.deepEqual(calls.map(x=>new URL(x.url).pathname),['/','/api/health','/api','/api/me']);
 assert.ok(calls.every(x=>x.method==='GET'&&x.redirect==='error'));
});
test('smoke harness rejects unrelated hosts, insecure schemes and URL credentials before requests',async()=>{
 for(const bad of ['http://'+host,'https://station-arena-v13.synthetic-test.workers.dev','https://'+host+'/api','https://'+host+'?a=1','https://user@'+host,'https://'+host+'.evil.invalid']){
  let calls=0;
  await assert.rejects(productionSmoke({origin:bad,expectedHost:host,fetcher:async()=>{calls++;throw Error('unexpected network')}}));
  assert.equal(calls,0);
 }
 assert.throws(()=>approvedOrigin('https://old.synthetic-test.workers.dev','old.synthetic-test.workers.dev'));
});
test('smoke harness fails closed on missing security headers, wrong app identity or SPA API fallback',async()=>{
 for(const failure of ['header','identity','fallback']){
  const {fetcher}=fixture();
  const bad=async(url,init)=>{
   const response=await fetcher(url,init),path=new URL(url).pathname;
   if(failure==='header'&&path==='/'){const h=new Headers(response.headers);h.delete('content-security-policy');return new Response(await response.text(),{status:response.status,headers:h})}
   if(failure==='identity'&&path==='/api/health')return new Response(JSON.stringify({status:'ok',application:'other'}),{status:200,headers:response.headers});
   if(failure==='fallback'&&path==='/api')return new Response('<html></html>',{status:200,headers:{'Content-Type':'text/html'}});
   return response;
  };
  await assert.rejects(productionSmoke({origin,expectedHost:host,fetcher:bad}));
 }
});

function releaseFixture(){
 const receipt={accountId:'a'.repeat(32),namespaceId:'d'.repeat(32),configSha256:'e'.repeat(64),classLifecycle:'StationArenaRoomEvents:created:sqlite',databaseId:'11111111-1111-4111-8111-111111111111',versionId:'22222222-2222-4222-8222-222222222222',deploymentId:'33333333-3333-4333-8333-333333333333',sourceCommit:'b'.repeat(40),bundleSha256:'c'.repeat(64),providerEtag:'synthetic-upload-etag',origin,expectedHost:host};
 const base='/accounts/'+receipt.accountId,worker=base+'/workers/scripts/station-arena-new';
 const data=new Map([[base+'/d1/database/'+receipt.databaseId,{name:'station-arena-new-db',uuid:receipt.databaseId}],[base+'/workers/subdomain',{subdomain:'synthetic-test'}],[worker+'/subdomain',{enabled:true,previews_enabled:false}],[worker+'/deployments',{deployments:[{id:receipt.deploymentId,versions:[{version_id:receipt.versionId,percentage:100}]}]}],[worker+'/versions/'+receipt.versionId,{id:receipt.versionId,resources:{script:{etag:receipt.providerEtag},bindings:[{name:'DB',type:'d1',database_id:receipt.databaseId},{name:'ASSETS',type:'assets'},{name:'ROOM_EVENTS',type:'durable_object_namespace',namespace_id:receipt.namespaceId,class_name:'StationArenaRoomEvents'}]}}],[base+'/workers/durable_objects/namespaces?page=1&per_page=100',[{id:receipt.namespaceId,script:'station-arena-new',class:'StationArenaRoomEvents',use_sqlite:true}]]]);
 const calls=[];
 return {receipt,data,base,worker,calls,request:async({method,path})=>{assert.equal(method,'GET');assert.ok(data.has(path));calls.push(path);return {success:true,result:data.get(path),...(path.includes('/durable_objects/namespaces?')?{result_info:{total_count:data.get(path).length}}:{})}}};
}
test('release readback binds active version, isolated DB and hostname to trusted receipt without writes',async()=>{
 const f=releaseFixture(),r=await verifyReleaseReadback(f);
 assert.equal(r.result,'PASS');assert.equal(r.requests,6);assert.equal(r.origin,origin);assert.equal(r.sourceCommit,f.receipt.sourceCommit);assert.equal(r.namespaceId,f.receipt.namespaceId);assert.equal(f.calls.length,6);
});
test('release readback rejects wrong DB, account hostname, preview, mixed deployment, wrong ETag and unexpected bindings',async()=>{
 for(const failure of ['database','host','preview','deployment','etag','binding','extra','provider']){
  const f=releaseFixture(),v=f.data.get(f.worker+'/versions/'+f.receipt.versionId);
  if(failure==='database')f.data.get(f.base+'/d1/database/'+f.receipt.databaseId).name='unrelated';
  if(failure==='host')f.data.get(f.base+'/workers/subdomain').subdomain='unrelated';
  if(failure==='preview')f.data.get(f.worker+'/subdomain').previews_enabled=true;
  if(failure==='deployment')f.data.get(f.worker+'/deployments').deployments[0].versions[0].percentage=50;
  if(failure==='etag')v.resources.script.etag='wrong';
  if(failure==='binding')v.resources.bindings[0].database_id='other';
  if(failure==='extra')v.resources.bindings.push({name:'EXTRA',type:'kv_namespace'});
  if(failure==='provider')f.request=async()=>({success:false,result:{}});
  await assert.rejects(verifyReleaseReadback(f),undefined,failure);
 }
});
test('release readback refuses malformed or unrelated receipts before network access',async()=>{
 for(const bad of [{accountId:'invalid'},{origin:'https://unrelated.example'},{bundleSha256:'invalid'},{deploymentId:'invalid'}]){
  const f=releaseFixture();Object.assign(f.receipt,bad);await assert.rejects(verifyReleaseReadback(f));assert.equal(f.calls.length,0);
 }
});

test('release readback rejects wrong DO identity, class, external Worker, backend and partial inventory',async()=>{
 for(const failure of ['namespace','class','external','backend','inventory','duplicate']){
  const f=releaseFixture(),v=f.data.get(f.worker+'/versions/'+f.receipt.versionId),ns=f.data.get(f.base+'/workers/durable_objects/namespaces?page=1&per_page=100');
  if(failure==='namespace')v.resources.bindings[2].namespace_id='f'.repeat(32);
  if(failure==='class')v.resources.bindings[2].class_name='OtherClass';
  if(failure==='external')v.resources.bindings[2].script_name='other-worker';
  if(failure==='backend')ns[0].use_sqlite=false;
  if(failure==='duplicate')ns.push({...ns[0],id:'f'.repeat(32)});
  if(failure==='inventory'){const request=f.request;f.request=async a=>{const r=await request(a);if(a.path.includes('/durable_objects/namespaces?'))r.result_info.total_count++;return r}}
  await assert.rejects(verifyReleaseReadback(f),undefined,failure);
 }
});
