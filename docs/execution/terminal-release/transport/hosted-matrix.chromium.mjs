import assert from 'node:assert/strict';
import {createServer} from 'node:https';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {attachChromiumPage,createBrowserDiagnostics} from './browser-diagnostics.mjs';
assert(process.env.SA_CHROME_PATH&&process.env.SA_PLAYWRIGHT_MODULE);
const {chromium,default:pw}=await import(pathToFileURL(process.env.SA_PLAYWRIGHT_MODULE).href);
const tmp=mkdtempSync(join(tmpdir(),'arena-matrix-')), sockets=new Set();
let browser,server;
try{
 const key=join(tmp,'key'),cert=join(tmp,'cert');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 server=createServer({key:readFileSync(key),cert:readFileSync(cert)},(_,res)=>res.end('synthetic localhost browser fixture'));
 server.on('upgrade',(req,socket)=>{
  if(!req.url.endsWith('/events'))return socket.destroy();
  sockets.add(socket);socket.once('close',()=>sockets.delete(socket));socket.on('error',()=>{});
  const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 browser=await (chromium??pw.chromium).launch({executablePath:process.env.SA_CHROME_PATH,headless:true,args:['--no-proxy-server']});
 const origin='https://127.0.0.1:'+server.address().port, sink=createBrowserDiagnostics(),contexts=[];
 for(let i=0;i<25;i+=5)await Promise.all(sink.ids.slice(i,i+5).map(async client=>{
  const c=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});contexts.push(c);
  const p=await c.newPage();await attachChromiumPage({context:c,page:p,origin,client,sink});await p.goto(origin);
  await p.evaluate(()=>new Promise((yes,no)=>{const s=new WebSocket(location.origin.replace('https:','wss:')+'/api/v8/arena-lobbies/'+'a'.repeat(24)+'/events');s.onopen=yes;s.onerror=no;}).then(()=>true));
 }));
 const handshakeDeadline=performance.now()+5000;
 while(performance.now()<handshakeDeadline&&sink.summarize().logical.clients.some(x=>x.verifiedHandshakes!==1))await delay(20);
 assert(sink.summarize().logical.clients.every(x=>x.verifiedHandshakes===1),'all 25 CDP handshakes must be observed before arming');
 assert.equal(new Set(contexts).size,25);assert.equal(sockets.size,25);assert.equal(sink.beginWindow(),25);
 const [first,second]=sockets;first.destroy();second.destroy();
 const deadline=performance.now()+5000;
 while(performance.now()<deadline&&!sink.summarize().events.some(x=>x.event==='close'&&x.code===1006))await delay(20);
 const observed=sink.summarize();assert(observed.events.some(x=>x.source==='native'&&x.event==='close'&&x.code===1006&&x.wasClean===false));assert(observed.physical.minimumSimultaneous<25);
 // Deliberately end Chromium while a fixture window is open. No provider activity.
 await browser.close();browser=null;const r=sink.finishWindow();assert.equal(r.strictPass,false);
 console.log(JSON.stringify({loopback:true,providerContact:false,distinctContexts:25,startingPhysicalConnections:25,lossObserved:true,abnormalCode:1006,shortOrInterruptedRejected:true,minimumAfterLoss:r.minimumSimultaneous}));
}finally{
 await browser?.close();
 for(const x of sockets)x.destroy();
 if(server?.listening)await new Promise(r=>server.close(r));
 rmSync(tmp,{recursive:true,force:true});
}
