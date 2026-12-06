// Actual deployed browser acceptance; no simulator and no private data.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdirSync} from 'node:fs';
const origin='https://station-arena-new.kostasfoskolakis19.workers.dev';
if(process.env.SA_LIVE_APPROVED!=='1'||process.env.SA_DEPLOYMENT_ORIGIN!==origin)throw Error('Explicit isolated live admission required');
const {chromium,webkit}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
mkdirSync(process.env.RUNNER_TEMP+'/sa-live-visual',{recursive:true});
async function nav(page,name){if(name==='Αρένα'){const n=page.viewportSize().width<=760?'Mobile navigation':'Primary';await page.getByRole('navigation',{name:n,exact:true}).getByRole('button',{name,exact:false}).click()}else await page.getByRole('button',{name,exact:true}).click()}
 for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
  const browser=await engine.launch({headless:true});
  try{
   const pc=await browser.newContext({viewport:{width:1440,height:900}}),qc=await browser.newContext({viewport:{width:375,height:812}});
   const p=await pc.newPage(),q=await qc.newPage();const errors=[];const connections=[];let polling=0;
   for(const page of [p,q]){
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('websocket',ws=>{if(ws.url().includes('/events'))connections.push(ws.url())});
    await page.goto(origin);await page.locator('#player-name').fill(page===p?'SyntheticLiveBrowserHost':'SyntheticLiveBrowserGuest');
    await page.locator('#player-name').press('Enter');await page.locator('.app-shell').waitFor();
    await page.screenshot({path:process.env.RUNNER_TEMP+'/sa-live-visual/'+name+'-'+(page===p?'desktop':'mobile')+'.png',fullPage:true});
    await nav(page,'Αρένα');
   }
   await nav(p,'Νέο δωμάτιο');await p.locator('.room-code').waitFor();const id=(await p.locator('.room-code').innerText()).trim();
   await p.getByRole('status').filter({hasText:'Ζωντανός συγχρονισμός'}).waitFor();
   await q.locator('#room-code').fill(id);await nav(q,'Συμμετοχή / επανασύνδεση');
   await q.getByRole('status').filter({hasText:'Ζωντανός συγχρονισμός'}).waitFor();
   await p.locator('.player-list').getByText('SyntheticLiveBrowserGuest',{exact:true}).waitFor();
   for(const page of [p,q])page.on('request',r=>{if(r.method()==='GET'&&new URL(r.url()).pathname==='/api/rooms/'+id)polling++});
   await p.waitForTimeout(6000);assert.equal(polling,0,'Healthy websocket must not poll');
   await nav(p,'Έναρξη');await Promise.all([p.locator('.answers').waitFor(),q.locator('.answers').waitFor()]);
   for(const page of [p,q])await page.locator('.answers button').first().click();
   await Promise.all([nav(p,'Υποβολή'),nav(q,'Υποβολή')]);
   await Promise.all([p.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).waitFor(),q.getByRole('button',{name:'Καταχωρήθηκε',exact:true}).waitFor()]);
   await p.locator('.player-list').getByText('✓',{exact:false}).first().waitFor();
   await qc.setOffline(true);
   await q.getByRole('status').filter({hasText:'Ανάκτηση συγχρονισμού'}).waitFor();
   await nav(p,'Επόμενος γύρος');await p.locator('.question-card .eyebrow').filter({hasText:'ROUND 2/5'}).waitFor();
   await qc.setOffline(false);
   await q.locator('.question-card .eyebrow').filter({hasText:'ROUND 2/5'}).waitFor({timeout:30000});
   await q.getByRole('status').filter({hasText:'Ζωντανός συγχρονισμός'}).waitFor();
   assert.ok(connections.length>=3);assert.equal(errors.length,0,errors.join('\n'));
   assert.ok(await q.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
   console.log(JSON.stringify({result:'PASS',scenario:'live-realtime-browser',browser:name,healthyPollingGets:0,reconnect:'PASS',actualWebSockets:connections.length,mobileOverflow:false,pageErrors:errors.length,production:true}));
   await Promise.allSettled([p,q].map(page=>page.request.post(origin+'/api/logout',{headers:{Origin:origin},data:{},timeout:8000})));
   await pc.close();await qc.close();
  }finally{await browser.close()}
 }
