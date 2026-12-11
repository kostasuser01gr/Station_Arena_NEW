import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const origin='https://station-arena-new.kostasfoskolakis19.workers.dev';
const names=['ArenaQaKappaNova','ArenaQaLambdaNova','ArenaQaSigmaNova'];
const emit=(stage,d={})=>console.log(JSON.stringify({scope:'LIVE_INVITATION_AGENTS',stage,...d}));
const button=(p,n)=>p.getByRole('button',{name:n,exact:true});
const heading=(p,n)=>p.getByRole('heading',{name:n,exact:true});
const browser=await chromium.launch({executablePath:process.env.SA_CHROMIUM_PATH,headless:true});
const agents=[],faults=[];let requests=0;
const api=(p,path,body)=>p.evaluate(async({path,body})=>{const r=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()}},{path,body});
const root='v8/arena-invitations';
const wait=async(fn,label,ms=20000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await delay(400)}throw Error('Timeout: '+label)};
let code;
try{
 for(let i=0;i<names.length;i++){
  const c=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}});
  await c.route('**/*',async r=>{const q=r.request();if(new URL(q.url()).origin!==origin||++requests>650)return r.abort();return r.continue()});
  const p=await c.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>faults.push(e.message.slice(0,200)));
  const a={c,p,name:names[i],frames:0};p.on('websocket',ws=>{if(new URL(ws.url()).pathname==='/api/v8/arena-invitations/events')ws.on('framereceived',f=>{try{const d=JSON.parse(String(f.payload));if(d.kind==='arena-invitations-dirty'&&d.version===1)a.frames++}catch{}})});
  agents.push(a);
 }
 await Promise.all(agents.map(async a=>{
  await a.p.goto(origin);await a.p.locator('#entry-language').selectOption('el');
  await a.p.locator('#player-name').fill(a.name);
  const response=a.p.waitForResponse(r=>new URL(r.url()).pathname==='/api/login'&&r.request().method()==='POST');
  await button(a.p,'Δημιουργία νέου προφίλ').click();const r=await response;assert.equal(r.status(),200);
  const d=await r.json();a.id=d.profile.id;assert.equal(d.profile.displayName,a.name);
  assert.match(a.id,/^[a-f0-9-]{36}$/);
  await a.p.locator('.app-shell').waitFor();
  emit('REGISTERED',{name:a.name,id:a.id});
 }));
 assert.equal(new Set(agents.map(a=>a.id)).size,3);
 emit('WAITING_FOR_PRIVATE_TEST_COHORT',{agents:3});
 // No test room, invitation or sharing operation until the private operator
 // atomically assigns these exact newly created identities to test provenance.
 await wait(async()=>{
  const results=await Promise.all(agents.map(a=>api(a.p,'v8/team')));
  return results.every(r=>r.status===200&&r.data.scope==='test');
 },'isolated test classification',180000);
 emit('COHORT_VERIFIED',{scope:'test',agents:3});
 const [host,b,c]=agents;
 for(const a of [b,c]){
  const r=await api(a.p,'v8/preferences');assert.equal(r.status,200);
  const q=r.data;const x=await api(a.p,'v8/preferences',{operationId:randomUUID(),expectedRevision:q.revision,locale:q.locale,theme:q.theme,dailyGoal:q.dailyGoal,avatar:q.avatar,shareContributions:true});
  assert.equal(x.status,200);assert.equal(x.data.preferences.shareContributions,true);
 }
 // Reconnect all inbox sockets after test classification, without creating identities.
 for(const a of agents){await a.p.reload();await a.p.locator('.app-shell').waitFor()}
 await wait(()=>agents.every(a=>a.frames>0),'real inbox websocket frames');
 await host.p.getByRole('navigation',{name:'Κύρια πλοήγηση',exact:true}).getByRole('button',{name:/^Αρένα/}).click();
 await button(host.p,'Νέο δωμάτιο').click();await host.p.locator('.room-code').waitFor();code=(await host.p.locator('.room-code').innerText()).trim();assert.match(code,/^[a-f0-9]{24}$/);
 emit('ROOM',{code,host:host.id});
 await button(host.p,'Προσκάλεσε συμμετέχοντες').click();await heading(host.p,'Δωμάτιο '+code).waitFor();
 const path=root+'/room/'+code;
 const view=await api(host.p,path);assert.equal(view.status,200);
 assert.deepEqual(view.data.directory.map(x=>x.id).sort(),[b.id,c.id].sort(),'Unexpected visible test cohort');
 // Only exact selected IDs are eligible. Broadcast is enabled only after a
 // private preflight establishes that there are no other open test identities.
 await host.p.getByRole('radio',{name:'Επιλογή συμμετεχόντων'}).check();
 await host.p.getByRole('checkbox',{name:b.name,exact:true}).check();
 const prior=b.frames;
 await button(host.p,'Αποστολή προσκλήσεων').click();
 await host.p.getByText('Νέες προσκλήσεις: 1',{exact:true}).waitFor();
 await wait(()=>b.frames>prior,'targeted WebSocket delivery',15000);
 await b.p.getByRole('heading',{name:'Σε προσκαλεί σε αγώνα'}).waitFor();
 const inbox=await api(b.p,root);assert.equal(inbox.data.items.length,1);
 assert.equal(inbox.data.items[0].code,code);
 assert.equal((await api(c.p,root)).data.items.length,0);
 assert.equal((await api(c.p,root+'/'+inbox.data.items[0].id+'/accept',{})).status,404);
 await button(b.p,'Συμμετοχή').click();await heading(b.p,'Δωμάτιο '+code).waitFor();
 emit('TARGETED',{webSocket:true,oneClickJoin:true,otherExcluded:true,unauthorizedDenied:true});
 await c.c.setOffline(true);
 await host.p.getByRole('checkbox',{name:c.name,exact:true}).check();
 await button(host.p,'Αποστολή προσκλήσεων').click();await host.p.getByText('Νέες προσκλήσεις: 1',{exact:true}).waitFor();
 await button(host.p,'Αποστολή προσκλήσεων').click();await host.p.getByText('Νέες προσκλήσεις: 0',{exact:true}).waitFor();
 await c.c.setOffline(false);
 await c.p.getByRole('heading',{name:'Σε προσκαλεί σε αγώνα'}).waitFor({timeout:30000});
 await button(c.p,'Συμμετοχή').click();await heading(c.p,'Δωμάτιο '+code).waitFor();
 await host.p.getByText(/^Εγγεγραμμένα μέλη: 3 · Έτοιμοι τώρα: 0$/).waitFor();
 await Promise.all(agents.map(a=>button(a.p,'Είμαι έτοιμος/η').click()));
 await host.p.getByText(/^Εγγεγραμμένα μέλη: 3 · Έτοιμοι τώρα: 3$/).waitFor();
 const final=await api(host.p,path);assert.equal(final.data.stats.sent,2);assert.equal(final.data.stats.joined,2);assert.equal(final.data.stats.pending,0);
 assert.deepEqual(faults,[]);
 emit('PASS',{agents:3,oneClickJoins:2,offlineRecovered:true,dedup:true,ready:3,webSocketDelivery:true,requests,code,production:true});
}finally{
 for(const a of agents){try{if(a.id){await a.c.setOffline(false);await api(a.p,'logout',{})}}catch{}}
 await browser.close();emit('BROWSERS_CLOSED',{registered:agents.filter(a=>a.id).map(a=>a.id),code:code??null});
}
