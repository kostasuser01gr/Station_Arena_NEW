import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {installBrowserBudgetRoutes,makeBrowserBudget} from './browser-budget.mjs';

const executablePath=process.env.SA_CHROME_PATH;
assert(executablePath&&process.env.SA_PLAYWRIGHT_MODULE,'hosted Chromium preflight required');
await access(executablePath,constants.X_OK);
const pw=await import(pathToFileURL(process.env.SA_PLAYWRIGHT_MODULE).href);
const chromium=pw.chromium??pw.default?.chromium;
assert(chromium, 'Playwright Chromium module unavailable');
const setup=async(budget)=>{
 const receipts=[],sockets=new Set(),cdpStatuses=[];
 const srv=createServer((q,s)=>{
  if(q.url==='/fixture'||q.url.startsWith('/meter/')){receipts.push({kind:'http',path:q.url});s.setHeader('content-type','text/html');s.end('<html><body>loopback</body></html>');}
  else {s.statusCode=404;s.end();}
 });
 srv.on('upgrade',(req,s)=>{
  receipts.push({kind:'ws',path:req.url});sockets.add(s);s.on('close',()=>sockets.delete(s));s.on('error',()=>s.destroy());
  const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
 });
 await new Promise((ok,fail)=>{srv.once('error',fail);srv.listen(0,'127.0.0.1',ok)});
 const port=srv.address().port, origin='http://127.0.0.1:'+port, wsOrigin='ws://127.0.0.1:'+port;
 let browser;
 async function close(){
  try {await browser?.close();assert(!browser?.isConnected(),'browser remained connected after close');}
  finally {for(const s of sockets)s.destroy();srv.closeAllConnections();await new Promise(r=>srv.close(r));}
 }
 try {
  browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  const pages=await Promise.all([0,1].map(async()=>{
   const c=await browser.newContext({serviceWorkers:'block'});
   await installBrowserBudgetRoutes(c,{budget,
    allowHttp:r=>{const u=new URL(r.url());return u.origin===origin&&(u.pathname==='/fixture'||u.pathname.startsWith('/meter/'))},
    allowWs:url=>{const u=new URL(url);return u.origin===wsOrigin&&u.pathname.startsWith('/wire/')}
   });
   const p=await c.newPage(), cdp=await c.newCDPSession(p);
   await cdp.send('Network.enable');
   cdp.on('Network.webSocketHandshakeResponseReceived',e=>cdpStatuses.push(e.response.status));
   await p.goto(origin+'/fixture');return p;
  }));
  const fetchPage=(p,slug)=>p.evaluate(path=>fetch('/meter/'+path).then(r=>r.ok,()=>false),slug);
  const connect=(p,slug)=>p.evaluate(url=>new Promise(resolve=>{
   const socket=new WebSocket(url), timer=setTimeout(()=>resolve('timeout'),4000);
   socket.addEventListener('open',()=>{clearTimeout(timer);resolve('opened');},{once:true});
   socket.addEventListener('close',()=>{clearTimeout(timer);resolve('closed');},{once:true});
   globalThis.fixtureSockets=[...(globalThis.fixtureSockets??[]),socket];
  }),wsOrigin+'/wire/'+slug);
  return {pages,fetchPage,connect,receipts,cdpStatuses,close,version:browser.version()};
 }catch(e){await close();throw e;}
}
const plan={aggregate:2800,setup:2,sustain:4,verification:2,nonBrowser:700,reserve:2000};
test('real Chromium: phase-specific HTTP and physical WebSockets share one budget across contexts', {timeout:30000},async()=>{
 const budget=makeBrowserBudget(plan,Date.now()+60000),x=await setup(budget);
 try{
  budget.advance('sustain');
  const [a,b]=x.pages;
  const outcomes=await Promise.all([x.fetchPage(a,'a'),x.connect(b,'b'),x.fetchPage(b,'c'),x.connect(a,'d')]);
  assert.deepEqual(outcomes,[true,'opened',true,'opened']);
  // Browser-open callbacks and CDP events arrive on independent channels.
  const deadline=performance.now()+4000;
  while(x.cdpStatuses.length<2&&performance.now()<deadline)await delay(20);
  assert.deepEqual([...x.cdpStatuses].sort(),[101,101]);
  assert.equal(x.receipts.filter(r=>r.kind==='ws').length,2);
  budget.advance('verification');
  assert.deepEqual(await Promise.all([x.fetchPage(a,'tail-a'),x.fetchPage(b,'tail-b')]),[true,true]);
  assert.deepEqual(budget.evidence().admitted,{setup:2,sustain:4,verification:2});
  assert.equal(x.receipts.length,8);
  assert.equal(budget.healthy(),true);
  console.log(JSON.stringify({scope:'LOOPBACK_ONLY',chromium:x.version,http:6,physicalWebSockets:2,verified:true}));
 }finally{await x.close();}
});
test('real Chromium: concurrent excess stops at the phase limit without spending the recovery reserve', {timeout:30000},async()=>{
 const budget=makeBrowserBudget({...plan,sustain:2},Date.now()+60000),x=await setup(budget);
 try{
  budget.advance('sustain');
  const [a,b]=x.pages;
  const outcomes=await Promise.all([x.fetchPage(a,'one'),x.connect(b,'two'),x.fetchPage(b,'three'),x.connect(a,'four')]);
  assert.equal(x.receipts.filter(r=>r.path!=='/fixture').length,2);
  assert.equal(outcomes.filter(v=>v===true||v==='opened').length,2);
  assert.equal(budget.healthy(),false);
  assert.throws(()=>budget.advance('verification'));
  const e=budget.evidence();
  assert.equal(e.reserve,2000);assert.equal(e.admitted.verification,0);
  assert.deepEqual(e.admitted,{setup:2,sustain:2,verification:0});
  console.log(JSON.stringify({scope:'LOOPBACK_ONLY',chromium:x.version,reachedNetwork:2,attempted:4,verificationReserveConsumed:0,verified:true}));
 }finally{await x.close();}
});

test('real Chromium: 25 contexts, two-way message admission and aggregate exhaustion', {timeout:60000},async()=>{
 const sockets=new Set(),received=[];const server=createServer((q,s)=>{s.setHeader('content-type','text/html');s.end('<html><body>loopback</body></html>')});
 server.on('upgrade',(req,s)=>{
  sockets.add(s);s.on('close',()=>sockets.delete(s));s.on('error',()=>s.destroy());
  const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  let buf=Buffer.alloc(0);s.on('data',chunk=>{
   buf=Buffer.concat([buf,chunk]);while(buf.length>=2){
    const len=buf[1]&127,opcode=buf[0]&15,masked=(buf[1]&128)!==0;if(len>=126||!masked){s.destroy();return}
    if(buf.length<6+len)return;const mask=buf.subarray(2,6),payload=Buffer.from(buf.subarray(6,6+len));buf=buf.subarray(6+len);
    for(let i=0;i<payload.length;i++)payload[i]^=mask[i%4];if(opcode===8){s.end();return}
    if(opcode===1){received.push(payload.toString());s.write(Buffer.concat([Buffer.from([0x81,payload.length]),payload]))}
   }
  });
 });
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)});
 const origin='http://127.0.0.1:'+server.address().port,wsOrigin=origin.replace('http:','ws:');
 const budget=makeBrowserBudget({aggregate:2800,setup:100,sustain:100,verification:100,nonBrowser:700,reserve:1000,websocket:{connections:30,inbound:25,outbound:25,perClientConnections:2,perClientInbound:2,perClientOutbound:2}},Date.now()+55000);
 let browser;
 try{
  browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  const pages=await Promise.all(Array.from({length:25},async(_,i)=>{
   const c=await browser.newContext({serviceWorkers:'block'});await installBrowserBudgetRoutes(c,{budget,clientId:'client'+i,allowHttp:r=>new URL(r.url()).origin===origin,allowWs:u=>new URL(u).origin===wsOrigin});
   const page=await c.newPage();await page.goto(origin+'/fixture');return page;
  }));
  const result=await Promise.all(pages.map((page,i)=>page.evaluate(({url,i})=>new Promise(resolve=>{
   const ws=new WebSocket(url);globalThis.fixtureWS=ws;const timer=setTimeout(()=>resolve('timeout'),8000);
   ws.onopen=()=>ws.send('msg'+i);ws.onmessage=e=>{clearTimeout(timer);resolve(e.data)};ws.onerror=()=>{clearTimeout(timer);resolve('error')};
  }),{url:wsOrigin+'/wire',i})));
  assert.deepEqual(result,Array.from({length:25},(_,i)=>'msg'+i));assert.equal(received.length,25);
  assert.deepEqual(budget.evidence().websocket.admitted,{connections:25,inbound:25,outbound:25});
  await pages[0].evaluate(()=>globalThis.fixtureWS.send('excess'));
  const deadline=performance.now()+5000;while(budget.healthy()&&performance.now()<deadline)await delay(20);
  assert.equal(budget.healthy(),false);assert.equal(received.length,25);assert.equal(budget.evidence().websocket.admitted.outbound,25);
  console.log(JSON.stringify({scope:'LOOPBACK_ONLY',clients:25,received:25,excessDenied:true}));
 }finally{budget.stop();await browser?.close();for(const s of sockets)s.destroy();server.closeAllConnections();await new Promise(r=>server.close(r))}
});
