import assert from 'node:assert/strict';
import {createServer} from 'node:https';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {createBrowserDiagnostics,attachChromiumPage} from './browser-diagnostics.mjs';
assert(process.env.SA_CHROME_PATH&&process.env.SA_PLAYWRIGHT_MODULE,'pinned Chrome and Playwright required');
const pw=await import(pathToFileURL(process.env.SA_PLAYWRIGHT_MODULE).href);
const chromium=pw.chromium??pw.default?.chromium;
const tmp=mkdtempSync(join(tmpdir(),'arena-diag-https-')),clients=new Set();
let browser,server;
try{
 const key=join(tmp,'key.pem'),cert=join(tmp,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 server=createServer({key:readFileSync(key),cert:readFileSync(cert)},(_req,res)=>{
  res.setHeader('Set-Cookie','fixture=synthetic; Path=/; Secure; HttpOnly; SameSite=Strict');res.end('fixture');
 });
 let actualOrigin,actualCookie;
 const privateReason='DO-NOT-LOG-KNOWN-FIXTURE-ONLY';
 server.on('upgrade',(req,socket)=>{
  clients.add(socket);socket.once('close',()=>clients.delete(socket));
  actualOrigin=req.headers.origin;actualCookie=req.headers.cookie;
  const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  const content=Buffer.from(JSON.stringify({kind:'snapshot',revision:42,privateReason}));
  const reason=Buffer.from(privateReason),close=Buffer.alloc(4+reason.length);
  close[0]=136;close[1]=reason.length+2;close.writeUInt16BE(1012,2);reason.copy(close,4);
  setTimeout(()=>{if(!socket.destroyed){socket.write(Buffer.concat([Buffer.from([129,content.length]),content]));socket.write(close);}},120);
  socket.on('data',()=>{if(!socket.destroyed)socket.end();});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='https://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({executablePath:process.env.SA_CHROME_PATH,headless:true});
 const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});
 if(process.argv.includes('--routed'))await context.routeWebSocket('**/*',ws=>ws.connectToServer());
 const page=await context.newPage(),sink=createBrowserDiagnostics({clients:1});
 const dispose=await attachChromiumPage({context,page,origin,client:'c01',sink});
 await page.goto(origin);
 const result=await page.evaluate(()=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('loopback close timed out')),5000);
  const ws=new WebSocket(location.origin.replace('https:','wss:')+'/api/v8/arena-lobbies/'+'a'.repeat(24)+'/events');
  ws.onclose=e=>{clearTimeout(timer);resolve({code:e.code,wasClean:e.wasClean});};
  ws.onerror=()=>{clearTimeout(timer);reject(Error('loopback websocket error'));};
 }));
 assert.equal(actualOrigin,origin);assert.equal(actualCookie,'fixture=synthetic');
 assert.equal(result.code,1012);assert.equal(result.wasClean,true);
 await delay(100);
 const summary=sink.summarize(),events=summary.events;
 assert(events.some(e=>e.source==='physical'&&e.event==='handshake'&&e.status===101));
 assert(events.some(e=>e.source==='physical'&&e.event==='revision'&&e.revision===42));
 assert(events.some(e=>e.source==='physical'&&e.event==='close'));
 assert(events.some(e=>e.source==='native'&&e.event==='close'&&e.code===1012&&e.wasClean===true&&e.reason==='other_redacted'));
 assert(!JSON.stringify(summary).includes(privateReason));
 await dispose();
 console.log(JSON.stringify({result:'PASS',loopback:true,providerContact:false,routed:process.argv.includes('--routed'),handshakeStatus:101,nativeCloseCode:1012,wasClean:true,reasonRedacted:true,observedRevision:42}));
}finally{
 if(browser)await browser.close();
 for(const socket of clients)socket.destroy();
 if(server?.listening)await new Promise(r=>server.close(r));
 rmSync(tmp,{recursive:true,force:true});
}

