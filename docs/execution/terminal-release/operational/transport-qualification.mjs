import assert from 'node:assert/strict';
import {randomBytes,createPublicKey,verify} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const folder=process.argv[2], repo='kostasuser01gr/Station_Arena_NEW', branch='candidate/device-first-20261209';
const publicKey=createPublicKey({key:Buffer.from('MCowBQYDK2VwAyEAITXcf4otPoA6h4n94PzuygAz1AI0jomlpU5CTVV15kk','base64url'),type:'spki',format:'der'});
assert(folder&&process.env.GITHUB_ACTIONS==='true');
assert.equal(process.env.GITHUB_REPOSITORY,repo);
assert.equal(process.env.GITHUB_REPOSITORY_ID,'1483780054');
assert.equal(process.env.GITHUB_ACTOR_ID,'75499796');
assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');
assert.equal(process.env.GITHUB_EVENT_NAME,'push');
assert.equal(process.env.GITHUB_REF,'refs/heads/'+branch);
assert.equal(process.env.GITHUB_WORKFLOW_REF,repo+'/.github/workflows/arena-preparation-fixtures.yml@refs/heads/'+branch);
const identity={run:Number(process.env.GITHUB_RUN_ID),attempt:1,head:process.env.GITHUB_SHA,nonce:randomBytes(16).toString('hex')};
assert(Number.isSafeInteger(identity.run)&&/^[a-f0-9]{40}$/.test(identity.head));
const origin='https://station-arena-new.kostasfoskolakis19.workers.dev';
async function health(){
 const started=Date.now();
 const r=await fetch(origin+'/api/health',{redirect:'error',signal:AbortSignal.timeout(8000),cache:'no-store'});
 assert.equal(r.status,200);assert.equal(r.url,origin+'/api/health');assert(r.headers.get('cf-ray'),'provider edge provenance required');
 const body=await r.text();assert(body.length<16384);
 return {status:r.status,edge:true,elapsedMs:Date.now()-started};
}
const first=await health(), at=Date.now(), expires=at+240000;
const request={schema:1,purpose:'SYNTHETIC_LITERAL_D1_READ_ONLY',identity,at,expires,first};
writeFileSync(resolve(folder,'request.json'),JSON.stringify(request),{flag:'wx',mode:0o600,flush:true});
const mailbox='https://raw.githubusercontent.com/'+repo+'/'+branch+'/.arena-transport/qualification-response.json';
let received;
while(Date.now()<expires){
 try{
  const r=await fetch(mailbox+'?run='+identity.run+'&t='+Date.now(),{redirect:'error',signal:AbortSignal.timeout(5000),cache:'no-store'});
  if(r.ok){const txt=await r.text();assert(txt.length<4096);const {payload,signature}=JSON.parse(txt);
   assert(verify(null,Buffer.from(JSON.stringify(payload)),publicKey,Buffer.from(signature,'base64url')));
   assert.deepEqual(payload.identity,identity);
   assert.equal(payload.purpose,request.purpose);
   assert.equal(payload.value,identity.nonce);
   assert.equal(payload.rowsWritten,0);
   assert(payload.providerRead===true&&payload.observedAt>=at&&payload.observedAt<expires&&Date.now()<expires);
   received=payload;break;
  }
 }catch{}
 await delay(2500);
}
assert(received,'no exact signed provider literal receipt within the bounded window');
const second=await health();
writeFileSync(resolve(folder,'outcome.json'),JSON.stringify({result:'PASS',purpose:request.purpose,run:identity.run,head:identity.head,first,second,providerLiteralVerified:true,rowsWritten:0,roundTripMs:Date.now()-at,stagingContact:false,productionMutation:false}),{flag:'wx',mode:0o600,flush:true});
