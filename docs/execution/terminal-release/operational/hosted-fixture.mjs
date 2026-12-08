import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {prepareRunner} from './two-phase.mjs';
const folder=process.argv[2];assert(folder&&process.env.GITHUB_ACTIONS==='true');
const pin=JSON.parse(readFileSync(new URL('./fixture-pin.json',import.meta.url),'utf8'));
assert.equal(pin.mode,'FIXTURE_ONLY');
assert.equal(process.env.GITHUB_REPOSITORY,'kostasuser01gr/Station_Arena_NEW');
assert.equal(process.env.GITHUB_REF,'refs/heads/candidate/constitutional-v2-20261208');
const runId=Number(process.env.GITHUB_RUN_ID);assert.ok(Number.isSafeInteger(runId)&&runId>0);
// The runner claims this readiness identity, but the DOT controller must
// independently compare it with the official attempt/actor/workflow readback.
assert(Number.isSafeInteger(pin.workflowId)&&pin.workflowId>0);
const run={repositoryId:Number(process.env.GITHUB_REPOSITORY_ID),actorId:Number(process.env.GITHUB_ACTOR_ID),event:process.env.GITHUB_EVENT_NAME,attempt:Number(process.env.GITHUB_RUN_ATTEMPT),runId,workflowId:pin.workflowId,ref:process.env.GITHUB_REF,head:process.env.GITHUB_SHA,workflowPath:'.github/workflows/arena-preparation-fixtures.yml'};
const x=prepareRunner({run,transaction:pin.transaction,controllerKey:pin.controllerKey,nowMs:Date.now()});
writeFileSync(resolve(folder,'ready.json'),JSON.stringify(x.ready),{flag:'wx',mode:0o600,flush:true});
const start=Date.now();let got;
while(Date.now()-start<210000){
 try{
  // Exactly one public repository mailbox path. Its contents are untrusted and
  // cannot authorize execution. This fixture never contacts Cloudflare.
  const path='https://raw.githubusercontent.com/kostasuser01gr/Station_Arena_NEW/candidate/constitutional-v2-20261208/.arena-opaque/fixture-v2.json?run='+runId+'&i='+Date.now();
  const r=await fetch(path,{redirect:'error',signal:AbortSignal.timeout(8000)});
  if(r.ok){const txt=await r.text();assert(txt.length<15000);const z=JSON.parse(txt);try{got=x.accept(z,Date.now());break;}catch{ /* stale or invalid ciphertext is not a grant */ }}
 }catch{}
 await delay(4000);
}
assert(got,'no independently signed fixture receipt in the bounded window');
assert.equal(got.transaction,pin.transaction);assert.equal(got.staging.versionId,'50000000-0000-4000-8000-000000000001');
writeFileSync(resolve(folder,'outcome.json'),JSON.stringify({verified:true,fixtureOnly:true,providerContact:false,matchedRun:runId,attempt:run.attempt}),{flag:'wx',mode:0o600,flush:true});
