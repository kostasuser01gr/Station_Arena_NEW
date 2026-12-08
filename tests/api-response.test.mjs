import assert from 'node:assert/strict';
import test from 'node:test';
import {api,ApiError} from '../src/services/api.ts';

const json=(value,init)=>Response.json(value,init);

test('valid object responses preserve null fields and the GET/POST transport contract',async t=>{
 const profile={profile:{displayName:'Synthetic'},examId:null};
 const fetch=t.mock.method(globalThis,'fetch',async()=>json(profile));
 assert.deepEqual(await api('me'),profile);
 assert.deepEqual(await api('practice/new',{category:null}),profile);
 const [[readPath,read],[writePath,write]]=fetch.mock.calls.map(call=>call.arguments);
 assert.equal(readPath,'/api/me');
 assert.equal(read.method,'GET');
 assert.equal(read.body,undefined);
 assert.equal(writePath,'/api/practice/new');
 assert.equal(write.method,'POST');
 assert.equal(write.body,'{"category":null}');
 assert.equal(write.headers['Content-Type'],'application/json');
 for(const args of [read,write]){
  assert.equal(args.credentials,'same-origin');
  assert.equal(args.cache,'no-store');
  assert.ok(args.signal instanceof AbortSignal);
 }
});

test('invalid HTTP 200 never confirms a mutation or a read',async t=>{
 let response;
 t.mock.method(globalThis,'fetch',async()=>response);
 for(const invalid of [
  new Response('<!doctype html>',{status:200}),
  new Response('{"truncated":',{status:200}),
  new Response(null,{status:200}),
  json(null),json([]),json('yes'),json(42),json(false),json({error:'not actually saved'})
 ]){
  response=invalid;
  await assert.rejects(api('v8/preferences',{operationId:'fixture'}),{
   name:'ApiError',status:200,kind:'invalid-response',message:'Invalid server response'
  });
 }
});

test('HTTP 401 with null JSON preserves unauthorized state as ApiError',async t=>{
 t.mock.method(globalThis,'fetch',async()=>json(null,{status:401,headers:{'Retry-After':'12'}}));
 await assert.rejects(api('me'),error=>{
  assert.ok(error instanceof ApiError);
  assert.equal(error.status,401);
  assert.equal(error.kind,'http');
  assert.equal(error.message,'Request failed');
  assert.equal(error.retryAfterMs,12000);
  return true;
 });
});

test('nonobject and malformed HTTP error bodies use a safe fallback',async t=>{
 let response;
 t.mock.method(globalThis,'fetch',async()=>response);
 for (const invalid of [json([],{status:503}),json('gateway info',{status:503}),
  json({error:{detail:'not a public message'}},{status:503}),json({error:' '},{status:503}),
  new Response('<html>gateway detail</html>',{status:503}),new Response(null,{status:503})]){
  response=invalid;
  await assert.rejects(api('resume'),{name:'ApiError',status:503,kind:'http',message:'Request failed'});
 }
});

test('structured error code and server message retain existing consumer semantics',async t=>{
 t.mock.method(globalThis,'fetch',async()=>json({error:'Question withdrawn',code:'QUESTION_WITHDRAWN'},{
  status:409,headers:{'Retry-After':'not a delay'}
 }));
 await assert.rejects(api('exams/example/answer',{position:1}),error=>{
  assert.ok(error instanceof ApiError);
  assert.equal(error.status,409);
  assert.equal(error.message,'Question withdrawn');
  assert.equal(error.code,'QUESTION_WITHDRAWN');
  assert.equal(error.retryAfterMs,undefined);
  return true;
 });
});

test('Retry-After HTTP dates respect clock and expired hints without preventing status handling',async t=>{
 const now=Date.parse('2026-12-07T15:00:00Z');
 t.mock.method(Date,'now',()=>now);
 let retryAt=now+17000;
 t.mock.method(globalThis,'fetch',async()=>json(null,{status:429,headers:{'Retry-After':new Date(retryAt).toUTCString()}}));
 await assert.rejects(api('me'),{name:'ApiError',status:429,retryAfterMs:17000});
 retryAt=now-2000;
 await assert.rejects(api('me'),{name:'ApiError',status:429,retryAfterMs:0});
});

test('network failures are not mistaken for HTTP authentication or mutation acknowledgements',async t=>{
 const failure=new TypeError('Failed to fetch');
 t.mock.method(globalThis,'fetch',async()=>{throw failure});
 await assert.rejects(api('logout',{}),error=>error===failure);
});

test('concurrent dashboard reads share only the in-flight request and return independent values',async t=>{
 let finish;
 const fetch=t.mock.method(globalThis,'fetch',()=>new Promise(resolve=>{finish=resolve}));
 const a=api('me'),b=api('me');
 assert.equal(fetch.mock.callCount(),1);
 finish(json({profile:{displayName:'Synthetic'}}));
 const [one,two]=await Promise.all([a,b]);
 one.profile.displayName='Changed locally';
 assert.equal(two.profile.displayName,'Synthetic');
 const fresh=api('me');assert.equal(fetch.mock.callCount(),2);
 finish(json({profile:{displayName:'Fresh'}}));
 assert.equal((await fresh).profile.displayName,'Fresh');
});
test('mutations invalidate in-flight reads and are never coalesced; live reads remain independent',async t=>{
 const pending=[];
 const fetch=t.mock.method(globalThis,'fetch',()=>new Promise(resolve=>pending.push(resolve)));
 const old=api('me'),write=api('logout',{}),fresh=api('me'),write2=api('logout',{});
 const room1=api('rooms/example'),room2=api('rooms/example');
 assert.equal(fetch.mock.callCount(),6);
 pending.forEach((resolve,i)=>resolve(json({i})));
 assert.deepEqual((await Promise.all([old,write,fresh,write2,room1,room2])).map(x=>x.i),[0,1,2,3,4,5]);
});
test('coalesced read errors clear the entry for a later explicit retry',async t=>{
 let finish;
 const fetch=t.mock.method(globalThis,'fetch',()=>new Promise(resolve=>{finish=resolve}));
 const a=api('resume'),b=api('resume');
 const settled=Promise.allSettled([a,b]);finish(json({error:'Busy'},{status:503}));
 assert.ok((await settled).every(x=>x.status==='rejected'&&x.reason instanceof ApiError&&x.reason.status===503));
 const next=api('resume');assert.equal(fetch.mock.callCount(),2);finish(json({roomId:null}));
 assert.deepEqual(await next,{roomId:null});
});
