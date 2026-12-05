import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.mjs';
import {approvedOrigin,productionSmoke} from '../scripts/production-smoke.mjs';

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
