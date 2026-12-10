import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {LIVE_WORKFLOW,prepareLiveRunner} from './two-phase.mjs';
import {collectAuthorizedBrowserEvidence} from '../transport/driver.mjs';

const REPO='kostasuser01gr/Station_Arena_NEW', REF='refs/heads/candidate/simplified-25-client-20261210';
const PINNED_ACTOR=75499796,PINNED_REPO=1483780054;
const folder=process.argv[2];assert(folder&&process.env.GITHUB_ACTIONS==='true','no standalone live CLI');
assert.equal(process.env.GITHUB_REPOSITORY,REPO);
assert.equal(process.env.GITHUB_REF,REF);
assert.equal(process.env.GITHUB_WORKFLOW_REF,REPO+'/'+LIVE_WORKFLOW+'@'+REF);
assert.equal(process.env.GITHUB_WORKFLOW_SHA,process.env.GITHUB_SHA);
assert.equal(Number(process.env.GITHUB_ACTOR_ID),PINNED_ACTOR);
assert.equal(Number(process.env.GITHUB_REPOSITORY_ID),PINNED_REPO);
assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');
assert.equal(process.env.GITHUB_EVENT_NAME,'push');
const pin=JSON.parse(readFileSync('.arena-live/start.json','utf8'));
assert.deepEqual(Object.keys(pin).sort(),['controllerKey','transaction','workflowId']);
const run={repositoryId:PINNED_REPO,actorId:PINNED_ACTOR,event:'push',attempt:1,runId:Number(process.env.GITHUB_RUN_ID),workflowId:pin.workflowId,ref:REF,head:process.env.GITHUB_SHA,workflowPath:LIVE_WORKFLOW};
const x=prepareLiveRunner({run,transaction:pin.transaction,controllerKey:pin.controllerKey,nowMs:Date.now()});
writeFileSync(resolve(folder,'ready.json'),JSON.stringify(x.ready),{flag:'wx',mode:0o600,flush:true});
const start=performance.now();let handle;
while(performance.now()-start<270000){
 try{
  // Start and receipt are separate: only start.json is a workflow trigger.
  // This public endpoint carries only ciphertext. No provider traffic
  // is possible until the exact job successfully decodes its live handle.
  const path='https://raw.githubusercontent.com/'+REPO+'/'+REF.slice(11)+'/.arena-live/receipt.json?run='+run.runId+'&i='+Date.now();
  const r=await fetch(path,{redirect:'error',signal:AbortSignal.timeout(6000)});
  if(r.ok){const txt=await r.text();assert(txt.length<15000);const z=JSON.parse(txt);try{handle=x.accept(z,Date.now());break;}catch{ /* no live grant */ }}
 }catch{}
 await delay(3500);
}
assert(handle,'bounded live handoff unavailable');
const privateDir=resolve(folder,'private');
const shareDir=resolve(folder,'evidence');
mkdirSync(shareDir,{mode:0o700});
let success=false;
try{
 const pwPath=process.env.SA_PLAYWRIGHT_MODULE;assert(pwPath&&process.env.SA_CHROME_PATH);
 const {chromium,default:pw}=await import(pathToFileURL(pwPath).href);
 const result=await collectAuthorizedBrowserEvidence({liveHandle:handle,chromium:chromium??pw.chromium,executablePath:process.env.SA_CHROME_PATH,directory:privateDir});
 success=result.browserScenario==='PASS';
}finally{
 for(const name of ['timeline.ndjson','transport.ndjson','physical-samples.ndjson','summary.json']){
  if(existsSync(resolve(privateDir,name)))copyFileSync(resolve(privateDir,name),resolve(shareDir,name));
 }
 const path=resolve(privateDir,'browser.json');
 if(existsSync(path)){
  const {binding,...publicEvidence}=JSON.parse(readFileSync(path,'utf8'));
  const bindingDigest=createHash('sha256').update(JSON.stringify(binding)).digest('hex');
  writeFileSync(resolve(shareDir,'browser.json'),JSON.stringify({...publicEvidence,bindingDigest},null,2),{flag:'wx',mode:0o600,flush:true});
 }
 writeFileSync(resolve(folder,'outcome.json'),JSON.stringify({success,runId:run.runId,attempt:run.attempt,scope:'BROWSER_ONLY',releaseAdmission:'NOT_EVALUATED'}),{flag:'wx',mode:0o600,flush:true});
}
