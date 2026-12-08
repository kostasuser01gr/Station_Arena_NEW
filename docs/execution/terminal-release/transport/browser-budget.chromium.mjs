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
