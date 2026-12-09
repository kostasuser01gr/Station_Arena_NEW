import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {hash} from '../../docs/execution/terminal-release/policy.mjs';
import {boundedPortNames} from '../../docs/execution/terminal-release/operational/bounded-operations.mjs';
import {makeInitialOperationalRecord,githubExecutorIdentity,makeDurableOperationalJournal} from '../../docs/execution/terminal-release/operational/durable-operational-journal.mjs';
import {recoverBoundStaging} from '../../docs/execution/terminal-release/operational/compose.mjs';
import {release} from '../../docs/execution/terminal-release/operational/lifecycle.mjs';

const repo='kostasuser01gr/Station_Arena_NEW', repositoryId=1483780054, actorId=75499796;
const branch='candidate/v2-hosted-synthetic-recovery';
const primaryFile='arena-hosted-synthetic-primary.yml', recoveryFile='arena-hosted-synthetic-recovery.yml';
const path=file=>'.github/workflows/'+file;
const apiRoot='https://api.github.com/repos/'+repo;
const maxBytes=64*1024;
const env=process.env, sha=env.GITHUB_SHA, runId=Number(env.GITHUB_RUN_ID);
const forbidden=/^(CLOUDFLARE_|CF_|GOOGLE_|SA_LIVE_|SA_PRODUCTION_)/;
const start=performance.now();
const bounded=milliseconds=>performance.now()-start < milliseconds;

function verifyEnvironment(expected) {
 assert.equal(env.GITHUB_ACTIONS,'true');
 assert.equal(env.GITHUB_REPOSITORY,repo);
 assert.equal(Number(env.GITHUB_REPOSITORY_ID),repositoryId);
 assert.equal(env.GITHUB_REF,'refs/heads/'+branch);
 assert.equal(env.GITHUB_EVENT_NAME,'push');
 assert.equal(env.GITHUB_RUN_ATTEMPT,'1');
 assert.equal(Number(env.GITHUB_ACTOR_ID),actorId);
 assert.equal(env.GITHUB_WORKFLOW_REF,repo+'/'+path(expected)+'@refs/heads/'+branch);
 assert.equal(env.GITHUB_WORKFLOW_SHA,sha);
 assert.match(sha??'',/^[a-f0-9]{40}$/);
 assert.ok(Number.isSafeInteger(runId)&&runId>0&&env.GH_TOKEN);
 assert.ok(!Object.keys(env).some(k=>forbidden.test(k)),'provider credentials/configuration prohibited');
 for(const name of ['start.json','receipt.json']) {
  assert.throws(()=>readFileSync('.arena-live/'+name),{code:'ENOENT'});
 }
}

function github(endpoint) {
 assert.match(endpoint,/^\/actions\/(?:workflows\/[a-z0-9.-]+\/runs\?[^#]*|runs\/\d+(?:\/attempts\/1\/jobs|\/artifacts)?|artifacts\/\d+\/zip)$/);
 return fetch(apiRoot+endpoint,{redirect:'manual',signal:AbortSignal.timeout(8000),headers:{
  Authorization:'Bearer '+env.GH_TOKEN,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'
 }});
}
async function json(endpoint) {
 const r=await github(endpoint);assert.equal(r.status,200,'GitHub readback unavailable');
 return r.json();
}
function exactRun(r,file) {
 assert.equal(r.repository?.id,repositoryId);
 assert.equal(r.head_repository?.id,repositoryId);
 assert.equal(r.actor?.id,actorId);
 assert.equal(r.triggering_actor?.id,actorId);
 assert.equal(r.head_sha,sha);
 assert.equal(r.head_branch,branch);
 assert.equal(r.run_attempt,1);
 assert.equal(r.event,'push');
 assert.equal(r.path,path(file));
 const pinned={repositoryId,runId:r.id,workflowId:r.workflow_id,attempt:1,head:sha,actorId,triggeringActorId:actorId,path:path(file),event:'push',branch};
 githubExecutorIdentity(pinned);
 return pinned;
}
async function findPeer(file,requireRunning) {
 const q=new URLSearchParams({head_sha:sha,branch,event:'push',per_page:'10'});
 while(bounded(120000)){
  const r=await github('/actions/workflows/'+file+'/runs?'+q);
  if(r.status===404){await delay(4000);continue;}
  assert.equal(r.status,200,'paired workflow identity unavailable');
  const data=await r.json();assert.ok(data.total_count<=1,'ambiguous or reused paired run');
  if(data.total_count===1){const candidate=data.workflow_runs[0];exactRun(candidate,file);if(!requireRunning||candidate.status==='in_progress')return candidate;}
  await delay(4000);
 }
 assert.fail('paired hosted workflow did not start in the bounded setup window');
}

function fixture(primary,recovery) {
const id='SA-V2-LIVE-FIXTURE-ABC123', now=2000000;
const hid=c=>c.repeat(32), uid=c=>[8,4,4,4,12].map(n=>c.repeat(n)).join('-');
const lanes=['normal','recovery','collection','cleanup'],resources=['cloudflareApi','githubApi','driveApi','workerHttp','websocketConnections','websocketMessages','d1Operations','doOperations'];
const plan={recoveryReserveMs:1000,journalTimeoutMs:2000,recovery:{primary,recovery},lanes:Object.fromEntries(lanes.map(k=>[k,30])),
 ports:Object.fromEntries(boundedPortNames.map(k=>[k,{maxCalls:20,timeoutMs:4000,unitCaps:Object.fromEntries(resources.map(x=>[x,x==='cloudflareApi'?200:x==='driveApi'?20:1]))}])),
 units:Object.fromEntries(resources.map(k=>[k,Object.fromEntries(lanes.map(l=>[l,k==='cloudflareApi'?10000:k==='workerHttp'?100:1000]))]))};
const history=hash([{fixture:'immutable synthetic history'}]);
const production={accountId:hid('1'),workerId:hid('2'),d1Id:uid('2'),doId:hid('3'),deploymentId:uid('4'),versionId:uid('5'),historyDigest:history};
const wn='station-arena-isolated-567abc',pn='station-arena-new',wid=hid('6'),did=uid('7');
const intent={workerName:wn,d1Name:'station-arena-synthetic-567abc',origin:'https://'+wn+'.kostasfoskolakis19.workers.dev',transactionTag:id.toLowerCase()};
const workflow={repositoryId:1483780054,actorId:75499796,workflowId:445267989,workflowPath:'.github/workflows/arena-live-isolated.yml',ref:'refs/heads/candidate/resource-efficient-use-20261208',reviewedHead:'b'.repeat(40)};
const quota={provider:'cloudflare_graphql',namespaceFilterVerified:true,authenticationVerified:true,requestDataset:'durableObjectsInvocationsAdaptiveGroups',durationDataset:'durableObjectsPeriodicGroups',durationUnit:'GB*s',samplingQualified:true,delayQualified:true,boundedCollectionPlan:true,quotaHeadroomVerified:true,collectionPlan:{runtimeDeadlineMs:now+1500000,collectionDeadlineMs:now+1650000,cleanupReserveMs:250000,minLagMs:1000,maxReadMs:10000}};
const budget={workerRequests:2800,d1RowsRead:100000,d1RowsWritten:2000,doRequests:1000,doGbSeconds:1000,browserBudget:{aggregate:2800,setup:450,sustain:1000,verification:200,nonBrowser:700,reserve:450,websocket:{connections:100,inbound:1000,outbound:1000,perClientConnections:4,perClientInbound:40,perClientOutbound:40}},operationalPlan:plan};
const auth={id,owner:'CHATGPT',ownerApproval:'fixture-only',revision:'0',phase:'AUTHORIZED',attempts:0,authorizedTransactions:1,maxAdditionalEur:0,residualCleanupRiskAccepted:true,exposureTargetMs:1200000,authorizedUntil:now+1900000,cleanupDeadline:now+1900000,mode:'PROVIDER',release,production,intent,plannedWorkflow:workflow,quota,budget};
const tx={...auth,phase:'WORKER_BOUND',attempts:1,startedAt:now-1000,workerId:wid};
delete tx.revision;
const op=(port,phase,c)=>({transaction:id,operationId:c.repeat(64),port,phase,lane:'normal',state:'INTENT'});
function fixtureProvider(){
 const worker={id:wid,name:wn,tags:[intent.transactionTag],created_on:new Date(now-900).toISOString(),deployed_on:null,subdomain:{enabled:false,previews_enabled:false},references:{workers:[],domains:[],dispatch_namespace_outbounds:[],durable_objects:[],queues:[]}};
 const data={workers:[{id:production.workerId,name:pn,deployed_on:'confirmed'},worker],d1:[{uuid:production.d1Id,name:'production'},{uuid:did,name:intent.d1Name,created_at:new Date(now-800).toISOString()}],objects:[{id:production.doId,script:pn,class:'StationArenaRoomEvents',use_sqlite:true}],domains:[]};
 const writes=[];let reads=0;
 const request=async q=>{
  if(q.method==='DELETE'){
   writes.push(q.path);
   if(q.path.endsWith('/workers/workers/'+wid))data.workers=data.workers.filter(w=>w.id!==wid);
   else if(q.path.endsWith('/d1/database/'+did))data.d1=data.d1.filter(d=>d.uuid!==did);
   else assert.fail('foreign mutation');
   return {success:true,result:{}};
  }
  assert.equal(q.method,'GET');reads++;
  if(q.path.endsWith('/workers/workers/'+wid))return {success:true,result:worker};
  if(q.path.endsWith('/subdomain'))return {success:true,result:worker.subdomain};
  if(q.path.endsWith('/deployments'))return {success:true,result:{deployments:q.path.includes('/scripts/'+pn+'/')?[{id:production.deploymentId,versions:[{version_id:production.versionId,percentage:100}]}]:[]}};
  if(q.path.endsWith('/versions/'+production.versionId))return {success:true,result:{id:production.versionId,resources:{bindings:[{name:'DB',type:'d1',database_id:production.d1Id},{name:'ROOM_EVENTS',type:'durable_object_namespace',namespace_id:production.doId},{name:'ASSETS',type:'assets'},{name:'SA_ARENA_MODEL',type:'plain_text'}]}}};
  const key=q.path.endsWith('/workers/workers')?'workers':q.path.endsWith('/d1/database')?'d1':q.path.endsWith('/namespaces')?'objects':'domains';
  const result=q.path==='/zones'?[]:data[key],per_page=q.query?.per_page??30;
  return {success:true,result,result_info:{page:1,per_page,count:result.length,total_count:result.length}};
 };
 const fetcher=async url=>({url,status:404,redirected:false,headers:new Map([['cf-ray','synthetic']])});
 const readHistoryDigest=async ({databaseId},c)=>{assert.equal(databaseId,production.d1Id);c.account('d1Operations');return {databaseId,readOnly:true,digest:hash([{fixture:'immutable synthetic history'}])}};
 return {request,fetcher,readHistoryDigest,writes,data,reads:()=>reads};
}
function fixtureDocs(t,record){
 let rows=['SA-V2-LIFECYCLE '+id+' '+JSON.stringify(t),'SA-V2-OPERATION-JOURNAL '+id+' '+JSON.stringify(record)],rev=1;
 const docs={documentId:'synthetic',tabId:'t.0',
  getDocument:async()=>({result:{documentId:'synthetic',revisionId:String(rev),tabs:[{tabId:'t.0',body:{content:rows.map(line=>({paragraph:{elements:[{textRun:{content:line+'\n'}}]}}))}}]}}),
  getFileMetadata:async()=>({result:{id:'synthetic',mime_type:'application/vnd.google-apps.document',shared:false,permissions:[{role:'owner'}]}}),
  batchUpdateDocument:async q=>{assert.equal(q.write_control.requiredRevisionId,String(rev));const x=q.requests[0].replaceAllText,i=rows.indexOf(x.containsText.text);assert.ok(i>=0);rows[i]=x.replaceText;rev++;return {result:{replies:[{replaceAllText:{occurrencesChanged:1}}]}}}};
 return {docs,read:()=>rows.map(x=>JSON.parse(x.slice(x.indexOf('{'))))};
}
 return {id,now,plan,tx,production,wid,did,op,fixtureProvider,fixtureDocs};
}

async function makeReceipt(f,primary,recovery) {
 let state={revision:'0',record:makeInitialOperationalRecord({transaction:f.tx,plan:f.plan})};
 const store={read:async()=>structuredClone(state),compareAndSet:async(id,r,record)=>{
  assert.equal(id,f.id);if(state.revision!==r)return false;state={revision:String(+r+1),record:structuredClone(record)};return true;
 }};
 const journal=makeDurableOperationalJournal({store,transaction:f.tx,plan:f.plan,executorId:githubExecutorIdentity(primary)});
 await journal.claimExecutor();
 for(const [op,allocationReceipt] of [[f.op('stageWorker','CLAIMED','c'),{workerId:f.wid}],[f.op('stageDatabase','WORKER_BOUND','d'),{d1Id:f.did}]]){
  await journal.reserveMutation(op);await journal.finish({...op,state:'VERIFIED',outcome:'APPLIED',allocationReceipt});
 }
 return {scope:'SYNTHETIC_ONLY',primary,recovery,record:state.record};
}

const artifactName=p=>'arena-hosted-synthetic-journal-'+p.runId+'-1';
async function waitForTermination(primary) {
 while(bounded(530000)){
  const r=await json('/actions/runs/'+primary.runId);
  assert.deepEqual(exactRun(r,primaryFile),primary);
  if(r.status==='completed'){
   assert.ok(['timed_out','cancelled','failure'].includes(r.conclusion),'normal or unrelated primary completion');
   const j=await json('/actions/runs/'+primary.runId+'/attempts/1/jobs');
   assert.equal(j.total_count,1);
   const job=j.jobs[0];
   assert.equal(job.run_id,primary.runId);assert.equal(job.head_sha,sha);
   assert.equal(job.name,'synthetic-primary-native-timeout');
   assert.ok(['timed_out','cancelled'].includes(job.conclusion),'primary job was not natively terminated');
   assert.equal(job.steps.find(x=>x.name==='Upload synthetic journal before interruption')?.conclusion,'success');
   const hold=job.steps.find(x=>x.name==='Hold primary until the job deadline');
   assert.ok(hold?.started_at&&['timed_out','cancelled'].includes(hold.conclusion),'primary hold was not interrupted');
   return {run:r,jobId:job.id,jobConclusion:job.conclusion,holdConclusion:hold.conclusion};
  }
  await delay(6000);
 }
 assert.fail('primary termination was not observed within deadline');
}

async function downloadReceipt(primary) {
 const list=await json('/actions/runs/'+primary.runId+'/artifacts');
 const candidates=list.artifacts.filter(a=>a.name===artifactName(primary));
 assert.equal(list.total_count,1);assert.equal(candidates.length,1);
 const a=candidates[0];
 assert.equal(a.expired,false);assert.equal(a.workflow_run?.id,primary.runId);
 assert.equal(a.workflow_run?.head_sha,sha);assert.equal(a.workflow_run?.repository_id,repositoryId);
 assert.ok(Number.isSafeInteger(a.id)&&a.id>0&&a.size_in_bytes>0&&a.size_in_bytes<=maxBytes);
 assert.match(a.digest??'',/^sha256:[a-f0-9]{64}$/);
 const redirect=await github('/actions/artifacts/'+a.id+'/zip');
 assert.equal(redirect.status,302);
 const destination=new URL(redirect.headers.get('location'));
 assert.equal(destination.protocol,'https:');assert.ok(!destination.username&&!destination.password);
 // GitHub signs the artifact redirect. Never forward the workflow token.
 const response=await fetch(destination,{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert.equal(response.status,200);
 const reader=response.body.getReader(), chunks=[];
 let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;assert.ok(size<=maxBytes);chunks.push(value);}}
 finally{await reader.cancel();}
 assert.equal(size,a.size_in_bytes);
 const zip=Buffer.concat(chunks);
 assert.equal('sha256:'+createHash('sha256').update(zip).digest('hex'),a.digest);
 const dir=mkdtempSync(join(tmpdir(),'arena-synthetic-archive-')), file=join(dir,'journal.zip');
 try {
  writeFileSync(file,zip,{mode:0o600,flag:'wx'});
  assert.equal(execFileSync('unzip',['-Z1',file],{encoding:'utf8',maxBuffer:4096,timeout:5000}).trim(),'synthetic-journal.json');
  const journal=JSON.parse(execFileSync('unzip',['-p',file,'synthetic-journal.json'],{encoding:'utf8',maxBuffer:maxBytes,timeout:5000}));
  return {journal,artifactId:a.id,digest:a.digest};
 } finally {rmSync(dir,{recursive:true,force:true});}
}

async function main(mode,filename) {
 assert.ok(['primary','recovery'].includes(mode));
 const selfFile=mode==='primary'?primaryFile:recoveryFile;
 verifyEnvironment(selfFile);
 const self=await json('/actions/runs/'+runId);
 const selfPin=exactRun(self,selfFile);assert.equal(selfPin.runId,runId);
 const peerFile=mode==='primary'?recoveryFile:primaryFile;
 const peer=await findPeer(peerFile,mode==='primary');
 const peerPin=exactRun(peer,peerFile);
 const [primary,recovery]=mode==='primary'?[selfPin,peerPin]:[peerPin,selfPin];
 assert.notEqual(primary.runId,recovery.runId);assert.notEqual(primary.workflowId,recovery.workflowId);
 const f=fixture(primary,recovery);
 if(mode==='primary'){
  assert.equal(peer.status,'in_progress','recovery is not independently running');
  const receipt=await makeReceipt(f,primary,recovery);
  assert.ok(filename&&filename.endsWith('/synthetic-journal.json'));
  writeFileSync(filename,JSON.stringify(receipt),{flag:'wx',mode:0o600});
  return;
 }

 const outcome=await waitForTermination(primary);
 const downloaded=await downloadReceipt(primary);
 const {journal}=downloaded;
 assert.deepEqual(journal,await makeReceipt(f,primary,recovery),'synthetic journal or pins differ');
 const provider=f.fixtureProvider(), docs=f.fixtureDocs(f.tx,journal.record);
 const observeRun=async id=>{
  const file=id===primary.runId?primaryFile:id===recovery.runId?recoveryFile:null;
  assert.ok(file,'unexpected run lookup');
  const r=await json('/actions/runs/'+id);
  assert.deepEqual(exactRun(r,file),id===primary.runId?primary:recovery);
  if(id===primary.runId){assert.equal(r.status,'completed');assert.equal(r.conclusion,outcome.run.conclusion);}
  else assert.equal(r.status,'in_progress');
  return r;
 };
 const result=await recoverBoundStaging({...provider,docs:docs.docs,id:f.id,observeRun,clock:()=>f.now});
 assert.equal(result.status,'CLEANED_AFTER_PRIMARY_TERMINATION');
 assert.equal(result.providerAdmission,false);
 assert.equal(docs.read()[0].phase,'CLEANED');assert.equal(docs.read()[0].attempts,1);
 assert.equal(docs.read()[1].executor,null);
 assert.equal(docs.read()[1].recovery.primaryRunId,primary.runId);
 assert.equal(docs.read()[1].recovery.recoveryRunId,recovery.runId);
 assert.deepEqual(provider.writes,['/accounts/'+f.production.accountId+'/workers/workers/'+f.wid,'/accounts/'+f.production.accountId+'/d1/database/'+f.did]);
 assert.deepEqual(provider.data.workers.map(x=>x.id),[f.production.workerId]);
 assert.deepEqual(provider.data.d1.map(x=>x.uuid),[f.production.d1Id]);
 console.log(JSON.stringify({scope:'GITHUB_HOSTED_SYNTHETIC_RECOVERY',providerAdmission:false,primaryRun:primary.runId,recoveryRun:recovery.runId,primaryJob:outcome.jobId,primaryJobConclusion:outcome.jobConclusion,artifact:downloaded.artifactId,digest:downloaded.digest,result:result.status}));
}

if(import.meta.main) await main(process.argv[2],process.argv[3]);
export {fixture,makeReceipt,main};
