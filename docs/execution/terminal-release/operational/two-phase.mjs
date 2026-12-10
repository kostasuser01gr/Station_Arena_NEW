import {createCipheriv,createDecipheriv,createPublicKey,createHash,diffieHellman,generateKeyPairSync,hkdfSync,randomBytes,sign,verify} from 'node:crypto';
import {permitBytes} from '../transport/admission.mjs';
import {canonicalBrowserBudget} from './observations.mjs';
import {inspectWebSocketBudget} from '../transport/browser-budget.mjs';
import {inflateRawSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';

const REPO=1483780054, ACTOR=75499796, HOLD_MS=600_000;
export const LIVE_MAX_EXPOSURE_MS=1_800_000;
const maxReceiptLifetime=live=>live?LIVE_MAX_EXPOSURE_MS:1_200_000;
const readyMaxAge=5*60_000, label='station-arena/v2/two-phase/v1';
export const LIVE_WORKFLOW='.github/workflows/arena-live-isolated.yml';
const livePurpose='LIVE_ISOLATED_V2';
const liveGrants=new WeakMap();
const digest=/^[a-f0-9]{64}$/, sha=/^[a-f0-9]{40}$/, resource=/^[a-f0-9]{32}$/, uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const check=(x,error)=>{if(!x)throw Error(error)};
const hex=(x)=>createHash('sha256').update(x).digest('hex');
const hash=(x)=>hex(permitBytes(x)), equal=(a,b)=>a!=null&&b!=null&&permitBytes(a).equals(permitBytes(b));
const isTime=Number.isSafeInteger;
const publicDer=key=>key.export({type:'spki',format:'der'}).toString('base64url');
function keyOf(text,kind){
 check(typeof text==='string'&&/^[A-Za-z0-9_-]{59}$/.test(text),'invalid ephemeral key Encoding');
 const key=createPublicKey({key:Buffer.from(text,'base64url'),type:'spki',format:'der'});
 check(key.asymmetricKeyType===kind&&publicDer(key)===text,'wrong ephemeral key type');
 return key;
}
function identity(run){
 check(run?.repositoryId===REPO&&run.actorId===ACTOR&&run.event==='push'&&run.attempt===1&&isTime(run.runId)&&run.runId>0&&isTime(run.workflowId)&&run.workflowId>0&&sha.test(run.head??'')&&/^refs\/heads\/candidate\/[a-z0-9-]+$/.test(run.ref??'')&&/^\.github\/workflows\/[a-z0-9-]+\.yml$/.test(run.workflowPath??''),'untrusted run identity');
 return run;
}
function resourceScope(s,p){
 check(s&&p&&[s.workerId,s.doId,p.workerId,p.doId].every(x=>resource.test(x??''))&&[s.d1Id,s.versionId,p.d1Id].every(x=>uuid.test(x??''))&&s.workerId!==p.workerId&&s.d1Id!==p.d1Id&&s.doId!==p.doId,'production or uncertain resource scope');
 check(/^https:\/\/station-arena-isolated-[a-f0-9]{6,16}\.kostasfoskolakis19\.workers\.dev$/.test(s.origin??''),'target is not approved isolated staging');
}
function release(r){
 check(r&&sha.test(r.appSource??'')&&[r.behaviorDigest,r.managedZip,r.rollbackZip,r.assetDigest].every(x=>digest.test(x??''))&&r.managedZip!==r.rollbackZip,'invalid immutable release');
}
function keyMaterial(privateKey,other,readyHash){return Buffer.from(hkdfSync('sha256',diffieHellman({privateKey,publicKey:other}),Buffer.from(readyHash,'hex'),Buffer.from(label),32));}
const wire=x=>Buffer.from(x).toString('base64url');
function decoded(x,n){
 check(typeof x==='string'&&x.length<=12000&&/^[A-Za-z0-9_-]+$/.test(x),'invalid receipt encoding');
 const b=Buffer.from(x,'base64url');check(wire(b)===x&&(n===undefined||b.length===n),'invalid receipt length');return b;
}
// Independent DOT keeps the signing key in memory for one attempt only. The
// runner verification key is pinned in the exact preparation commit, not taken
// from the public mailbox. No token, service, or permanent secret is created.
export function makeControllerKey(){
 const k=generateKeyPairSync('ed25519');return {privateKey:k.privateKey,publicKey:publicDer(k.publicKey)};
}
function prepare({run,transaction,controllerKey,nowMs},live){
 if(live)check(run?.workflowPath===LIVE_WORKFLOW&&/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/.test(transaction??''),'live preparation identity invalid');
 else check(run?.workflowPath!==LIVE_WORKFLOW,'fixture cannot arm the live workflow');
 identity(run);keyOf(controllerKey,'ed25519');
 check(typeof transaction==='string'&&/^[A-Z0-9-]{12,64}$/.test(transaction)&&isTime(nowMs),'invalid start');
 const k=generateKeyPairSync('x25519');
 const ready=Object.freeze({schema:1,...(live?{purpose:livePurpose}:{}),transaction,run:Object.freeze({...run}),receiverKey:publicDer(k.publicKey),controllerKey,nonce:randomBytes(32).toString('hex'),readyAt:nowMs});
 let used=false;
 return {ready,accept(receipt,clock){
  check(!used,'receipt already used');
  check(receipt?.schema===1&&receipt.readyHash===hash(ready)&&isTime(receipt.notBefore)&&isTime(receipt.expires)&&clock>=receipt.notBefore&&clock<receipt.expires&&receipt.expires-receipt.notBefore<=maxReceiptLifetime(live),'wrong-run or expired receipt');
  const {signature,...publicReceipt}=receipt;
  check(verify(null,permitBytes(publicReceipt),keyOf(controllerKey,'ed25519'),decoded(signature,64)),'invalid independent controller signature');
  const k2=keyMaterial(k.privateKey,keyOf(publicReceipt.senderKey,'x25519'),receipt.readyHash);
  const dec=createDecipheriv('aes-256-gcm',k2,decoded(receipt.iv,12));dec.setAAD(Buffer.from(label));dec.setAuthTag(decoded(receipt.tag,16));
  const body=JSON.parse(Buffer.concat([dec.update(decoded(receipt.ciphertext)),dec.final()]));
  check(equal(body.run,run)&&body.transaction===transaction&&body.nonce===ready.nonce,'sealed execution binding mismatch');
  resourceScope(body.staging,body.production);release(body.release);
  if(live){
   check(body.purpose===livePurpose&&resourceAccountMatch(body.staging,body.production)&&receipt.expires-clock>=800000,'live purpose, account or duration mismatch');
   inspectWebSocketBudget(body.staging.browserBudget?.websocket);
   const handle=Object.freeze(Object.create(null));
   liveGrants.set(handle,{...body,expiresMs:receipt.expires});
   used=true;return handle;
  }
  check(body.purpose===undefined,'invalid fixture purpose');
  used=true;return body;
 }};
}
export function prepareRunner(options){return prepare(options,false);}
export function prepareLiveRunner(options){return prepare(options,true);}
function resourceAccountMatch(stage,prod){
 return resource.test(stage?.accountId??'')&&stage.accountId===prod?.accountId;
}
export function redeemLiveGrant(handle,clock=Date.now()){
 const grant=handle&&liveGrants.get(handle);
 check(grant,'live authority unconfigured or already redeemed');
 liveGrants.delete(handle);
 check(isTime(clock)&&grant.expiresMs-clock>=780000,'live grant stale at driver entry');
 return grant;
}
export async function makeAdmission({ready,control,key,observeRun,observeStage,registry,nowMs}){
 identity(ready?.run);
 const live=ready?.purpose===livePurpose;
 check(live?ready.run.workflowPath===LIVE_WORKFLOW&&control?.purpose===livePurpose&&/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/.test(ready.transaction):ready?.purpose===undefined&&ready.run.workflowPath!==LIVE_WORKFLOW&&control?.purpose===undefined,'fixture and live controller purposes differ');
 check(ready.schema===1&&control&&control.transaction===ready.transaction&&control.controllerKey===ready.controllerKey&&equal(control.run,ready.run)&&digest.test(ready.nonce??''),'controller plan and exact run mismatch');
 check(isTime(nowMs)&&isTime(ready.readyAt)&&nowMs>=ready.readyAt&&nowMs-ready.readyAt<=readyMaxAge&&isTime(control.deadlineMs)&&control.deadlineMs-nowMs>=(live?840000:HOLD_MS)&&control.deadlineMs-nowMs<=maxReceiptLifetime(live),'readiness or deadline stale');
 check(key.asymmetricKeyType==='ed25519'&&publicDer(createPublicKey(key))===control.controllerKey,'wrong private controller key');
 // Adapters must independently read hosted artifact ownership and provider
 // bindings. A ready payload alone is not authoritative. No registry network or
 // provider traffic is built in; the source tree cannot manufacture authority.
 const observed=await observeRun(control.run,control.artifactId);
 check(isTime(control.artifactId)&&control.artifactId>0&&equal(observed?.run,control.run)&&observed?.artifactId===control.artifactId&&observed?.readyHash===hash(ready)&&observed?.preparationReady===true,'unverified GitHub preparation receipt');
 const plan=await registry.read(control.transaction);
 check(plan?.state==='AUTHORIZED'&&plan.revision!=null&&equal(plan.release,control.release)&&plan.controllerKey===control.controllerKey&&(!live||plan.scope===livePurpose)&&(!live||plan.boundRunId===control.run.runId&&plan.boundAttempt===control.run.attempt&&plan.boundHead===control.run.head),'claim missing, used, or unauthorized');
 const stage=await observeStage(control.transaction);
 check(stage?.isolationVerified===true&&stage?.ingressDisabled===true&&stage?.noAliases===true&&stage?.cleanupReady===true&&stage?.quotaAdmitted===true,'independent staging preflight incomplete');
 resourceScope(stage.staging,stage.production);release(control.release);
 if(live)check(resourceAccountMatch(stage.staging,stage.production)&&stage.exactArtifactReadbackVerified===true&&stage.productionUnchanged===true&&stage.transaction===control.transaction&&stage.activationWindowEndsMs===control.deadlineMs&&stage.actualDeploymentId===stage.staging.deploymentId&&uuid.test(stage.actualDeploymentId??''),'live provider readback not proven');
 let browserBudgetDigest;
 if(live){
  browserBudgetDigest=canonicalBrowserBudget(plan.browserBudget);
  check(canonicalBrowserBudget(stage.staging.browserBudget)===browserBudgetDigest,'signed browser budget differs from canonical allocation');
  inspectWebSocketBudget(plan.browserBudget?.websocket);
 }
 const readyHash=hash(ready), claim={state:'CLAIMED',run:control.run,readyHash,revision:plan.revision,
  expires:control.deadlineMs,scopeHash:hash({staging:stage.staging,production:stage.production}),ownerApproval:plan.ownerApproval,...(live?{browserBudgetDigest}:{})};
 check(typeof claim.ownerApproval==='string'&&claim.ownerApproval.length>0&&await registry.compareAndClaim(control.transaction,plan.revision,claim)===true,'already claimed or private registry conflict');
 // Once claimed the grant is consumed even if publication fails. Do not retry
 // issuance under a different key/run and never open ingress on uncertain output.
 const sender=generateKeyPairSync('x25519'),iv=randomBytes(12);
 const aes=createCipheriv('aes-256-gcm',keyMaterial(sender.privateKey,keyOf(ready.receiverKey,'x25519'),readyHash),iv);
 aes.setAAD(Buffer.from(label));
 const ciphertext=Buffer.concat([aes.update(permitBytes({...(live?{purpose:livePurpose}:{}),transaction:control.transaction,nonce:ready.nonce,run:control.run,staging:stage.staging,production:stage.production,release:control.release})),aes.final()]);
 const receipt={schema:1,readyHash,notBefore:nowMs,expires:control.deadlineMs,senderKey:publicDer(sender.publicKey),iv:wire(iv),ciphertext:wire(ciphertext),tag:wire(aes.getAuthTag())};
 return {...receipt,signature:wire(sign(null,permitBytes(receipt),key))};
}

// Existing GitHub artifact transport: inspect only an allowlisted JSON
// member from a digest-verified ZIP. No filesystem extraction, symlinks,
// network access or executable archive content.
export function readHandoffJson(bytes,member,allowed){
 check(bytes instanceof Uint8Array&&bytes.length>=22&&bytes.length<=15_000_000&&allowed.includes(member),'invalid handoff archive');
 const b=Buffer.from(bytes),end=b.length-22;
 check(b.readUInt32LE(end)===0x06054b50&&b.readUInt16LE(end+4)===0&&b.readUInt16LE(end+6)===0&&b.readUInt16LE(end+20)===0,'unsupported handoff ZIP envelope');
 const count=b.readUInt16LE(end+10),size=b.readUInt32LE(end+12),start=b.readUInt32LE(end+16);
 check(count>0&&count<=allowed.length&&count===b.readUInt16LE(end+8)&&start+size===end,'unexpected handoff ZIP inventory');
 let pos=start,selected;const seen=new Set();
 for(let i=0;i<count;i++){
  check(pos+46<=end&&b.readUInt32LE(pos)===0x02014b50,'invalid central ZIP record');
  const flags=b.readUInt16LE(pos+8),method=b.readUInt16LE(pos+10),packed=b.readUInt32LE(pos+20),length=b.readUInt32LE(pos+24),n=b.readUInt16LE(pos+28),extra=b.readUInt16LE(pos+30),comment=b.readUInt16LE(pos+32),offset=b.readUInt32LE(pos+42);
  check((flags&~0x0808)===0&&[0,8].includes(method)&&length<=15_000_000&&pos+46+n+extra+comment<=end&&offset+30<=start,'unsupported handoff ZIP member');
  const name=b.subarray(pos+46,pos+46+n).toString('utf8');
  check(allowed.includes(name)&&!seen.has(name),'foreign or repeated handoff member');seen.add(name);
  if(name===member){
   check(length>0&&length<=1_000_000&&b.readUInt32LE(offset)===0x04034b50&&b.readUInt16LE(offset+6)===flags&&b.readUInt16LE(offset+8)===method,'invalid handoff local header');
   const ln=b.readUInt16LE(offset+26),le=b.readUInt16LE(offset+28),from=offset+30+ln+le;
   check(b.subarray(offset+30,offset+30+ln).toString('utf8')===name&&from+packed<=start,'invalid handoff local scope');
   const raw=b.subarray(from,from+packed),out=method===0?raw:inflateRawSync(raw,{maxOutputLength:1_000_000});
   check(out.length===length,'handoff JSON length differs');selected=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(out));
  }
  pos+=46+n+extra+comment;
 }
 check(pos===end&&selected&&typeof selected==='object'&&!Array.isArray(selected),'required handoff JSON member missing');return selected;
}

// Direct adapter for the already installed GitHub connector. Every call is
// charged to the current bounded port. readConnectorFile is the host's
// private file-reference-to-bytes bridge, not a credential or public URL.
export function bindLiveHandoff({github,readConnectorFile,observeStage,openIngress,closeIngress,verifyIngress,clock=Date.now,wait=(ms,signal)=>delay(ms,undefined,{signal})}){
 const names=['fetch','fetch_file','create_tree','create_commit','update_ref','fetch_commit_workflow_runs','fetch_workflow_run_artifacts','download_workflow_artifact'];
 check(github&&names.every(k=>typeof github[k]==='function')&&[readConnectorFile,observeStage,openIngress,closeIngress,verifyIngress,clock,wait].every(f=>typeof f==='function'),'authenticated private GitHub handoff transports unavailable');
 const repo='kostasuser01gr/Station_Arena_NEW',api='https://api.github.com/repos/'+repo;
 const ref='refs/heads/candidate/simplified-25-client-20261210',branch=ref.slice(11);
 const records=new Map(),startPath='.arena-live/start.json',receiptPath='.arena-live/receipt.json';
 const ports=new Set(['prepareRunner','activateOnce']);
 function guard(t,c,phase){
  const w=t?.plannedWorkflow;
  check(t?.mode==='PROVIDER'&&t.owner==='CHATGPT'&&t.attempts===1&&/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/.test(t.id)&&
   (!phase||t.phase===phase)&&w?.repositoryId===REPO&&w.actorId===ACTOR&&w.ref===ref&&w.workflowPath===LIVE_WORKFLOW&&sha.test(w.reviewedHead??'')&&
   isTime(c?.deadlineMs)&&clock()<Math.min(c.deadlineMs,t.authorizedUntil,t.cleanupDeadline)&&typeof c.account==='function'&&!c.signal?.aborted,'unclaimed, foreign or expired GitHub handoff');
 }
 async function call(t,c,name,args){
  guard(t,c);c.account('githubApi');return github[name](args);
 }
 const get=async(t,c,path)=>JSON.parse((await call(t,c,'fetch',{url:api+path})).result.content);
 const head=async(t,c)=>{const x=await get(t,c,'/git/ref/heads/'+branch);check(x.ref===ref&&sha.test(x.object?.sha??''),'unverified live branch head');return x.object.sha;};
 async function exactCommit(t,c,commit,parent,path,content){
  const x=await get(t,c,'/commits/'+commit);
  check(x.sha===commit&&x.parents?.length===1&&x.parents[0].sha===parent&&x.files?.length===1&&x.files[0].filename===path&&x.files[0].status==='added','handoff commit is not the sole authorized file addition');
  const f=await call(t,c,'fetch_file',{repository_full_name:repo,ref:commit,path});
  check(f.result.content===content,'handoff file independent readback differs');
 }
 async function addFile(t,c,parent,path,content){
  check(await head(t,c)===parent,'live branch moved before handoff commit');
  const before=await get(t,c,'/git/commits/'+parent);
  check(before.sha===parent&&sha.test(before.tree?.sha??''),'unverified handoff parent tree');
  const inventory=await get(t,c,'/git/trees/'+before.tree.sha+'?recursive=1');
  check(inventory.truncated===false&&Array.isArray(inventory.tree)&&!inventory.tree.some(x=>x.path===path),'handoff file already exists or tree incomplete');
  const tree=(await call(t,c,'create_tree',{repository_full_name:repo,base_tree_sha:before.tree.sha,tree_elements:[{path,mode:'100644',type:'blob',content}]})).result.sha;
  check(sha.test(tree??''),'handoff tree unavailable');
  const commit=(await call(t,c,'create_commit',{repository_full_name:repo,tree_sha:tree,parent_sha:parent,message:path===startPath?'Prepare exact isolated browser attempt':'Publish sealed browser receipt'})).result.sha;
  check(sha.test(commit??'')&&commit!==parent,'handoff commit unavailable');
  const pushed=await call(t,c,'update_ref',{repository_full_name:repo,branch_name:branch,sha:commit,expected_sha:parent,force:false});
  check(pushed.result.success===true,'handoff branch CAS failed');
  check(await head(t,c)===commit,'handoff branch readback differs');await exactCommit(t,c,commit,parent,path,content);return commit;
 }
 function observedRun(t,x,commit){
  const w=t.plannedWorkflow;
  check(x?.repository?.id===REPO&&x.head_repository?.id===REPO&&x.actor?.id===ACTOR&&x.triggering_actor?.id===ACTOR&&x.event==='push'&&x.run_attempt===1&&
   x.workflow_id===w.workflowId&&x.path===LIVE_WORKFLOW&&x.head_branch===branch&&x.head_sha===commit&&isTime(x.id)&&x.id>0,'untrusted hosted live run');
  return {repositoryId:REPO,actorId:ACTOR,event:'push',attempt:1,runId:x.id,workflowId:w.workflowId,ref,head:commit,workflowPath:LIVE_WORKFLOW};
 }
 async function poll(t,c,fn,max){
  for(let i=0;i<max;i++){
   guard(t,c);const value=await fn();if(value)return value;
   check(clock()+3500<c.deadlineMs,'hosted handoff poll reserve exhausted');await wait(3000,c.signal);
  }
  throw Error('bounded hosted handoff poll exhausted');
 }
 async function artifact(t,c,run,name,expectedId){
  const rows=(await call(t,c,'fetch_workflow_run_artifacts',{repo_full_name:repo,run_id:run.runId,name})).result.artifacts;
  check(Array.isArray(rows)&&rows.length<=1,'ambiguous hosted artifact');
  if(!rows.length)return null;
  const a=rows[0];check(a.name===name&&isTime(a.id)&&a.id>0&&(!expectedId||a.id===expectedId)&&a.expired===false&&
   a.workflow_run?.id===run.runId&&a.workflow_run?.head_sha===run.head&&a.workflow_run?.repository_id===REPO&&a.workflow_run?.head_repository_id===REPO&&
   /^sha256:[a-f0-9]{64}$/.test(a.digest??''),'wrong hosted artifact identity or digest');
  return a;
 }
 async function download(t,c,a){
  const r=await call(t,c,'download_workflow_artifact',{repo_full_name:repo,artifact_id:a.id,file_name:a.name+'.zip'});
  check(r.result?.artifact_id===a.id&&r.result.file_uri,'hosted artifact file reference unavailable');
  const b=await readConnectorFile(r.result.file_uri,c);
  check(!c.signal?.aborted&&b instanceof Uint8Array&&b.length>0&&b.length<=15_000_000&&a.digest==='sha256:'+hex(b),'hosted artifact bytes differ');
  return b;
 }
 const readyName=r=>'arena-live-ready-'+r.runId+'-attempt-1';
 async function observeReady(t,c,r){
  const x=await get(t,c,'/actions/runs/'+r.run.runId);
  check(equal(observedRun(t,x,r.run.head),r.run)&&x.status==='in_progress','hosted runner no longer awaiting grant');
  const a=await artifact(t,c,r.run,readyName(r.run),r.artifactId);check(a,'ready artifact absent');
  const ready=readHandoffJson(await download(t,c,a),'ready.json',['ready.json']);
  check(ready.purpose===livePurpose&&ready.transaction===t.id&&ready.controllerKey===r.key.publicKey&&equal(ready.run,r.run)&&hash(ready)===r.readyHash,'independent readiness differs');
  return {run:r.run,artifactId:a.id,readyHash:r.readyHash,preparationReady:true};
 }
 async function prepareRunner(t,c){
  guard(t,c,'MANAGED_BOUND');check(!records.has(t.id),'runner preparation already attempted');
  const w=t.plannedWorkflow,repository=await get(t,c,''),workflow=await get(t,c,'/actions/workflows/'+w.workflowId);
  check(repository.id===REPO&&repository.private===false&&workflow.id===w.workflowId&&workflow.path===LIVE_WORKFLOW&&workflow.state==='active','reviewed public workflow unavailable');
  const key=makeControllerKey(),pin=JSON.stringify({controllerKey:key.publicKey,transaction:t.id,workflowId:w.workflowId});
  const r={key,pin,parent:w.reviewedHead};records.set(t.id,r);
  r.commit=await addFile(t,c,r.parent,startPath,pin);
  const x=await poll(t,c,async()=>{
   const runs=(await call(t,c,'fetch_commit_workflow_runs',{repo_full_name:repo,commit_sha:r.commit,event:'push'})).result.workflow_runs;
   check(Array.isArray(runs),'workflow run inventory unavailable');const found=runs.filter(x=>x.workflow_id===w.workflowId);
   check(found.length<=1,'ambiguous live workflow run');return found[0]??null;
  },50);
  r.run=observedRun(t,x,r.commit);
  const a=await poll(t,c,()=>artifact(t,c,r.run,readyName(r.run)),50);
  r.artifactId=a.id;r.ready=readHandoffJson(await download(t,c,a),'ready.json',['ready.json']);
  check(r.ready.purpose===livePurpose&&r.ready.transaction===t.id&&r.ready.controllerKey===key.publicKey&&equal(r.ready.run,r.run)&&digest.test(r.ready.nonce??'')&&isTime(r.ready.readyAt)&&r.ready.readyAt<=clock()&&clock()-r.ready.readyAt<=readyMaxAge,'wrong ready artifact content');
  r.readyHash=hash(r.ready);
  r.prepared={...r.run,source:'github_actions',triggeringActorId:ACTOR,readyArtifactId:a.id,readyArtifactHash:r.readyHash,parent:r.parent,soleAddedPath:startPath,transaction:t.id,controllerKey:key.publicKey};
  return structuredClone(r.prepared);
 }
 async function activateOnce(t,registry,c){
  guard(t,c,'EXPOSURE_DECLARED');const r=records.get(t.id);
  check(r?.prepared&&equal(t.runner,r.prepared)&&!r.receipt&&isTime(t.exposureEndsAt)&&clock()+840000<=t.exposureEndsAt,'wrong or expired runner activation');
  const control={purpose:livePurpose,transaction:t.id,run:r.run,deadlineMs:t.exposureEndsAt,controllerKey:r.key.publicKey,artifactId:r.artifactId,release:t.release};
  // Existing native registry projection: one owner-only read (two provider
  // calls), then one lifecycle step (13 provider calls including readback).
  const metered={read:async id=>{c.account('driveApi',2);return registry.read(id)},compareAndClaim:async(...a)=>{c.account('driveApi',13);return registry.compareAndClaim(...a)}};
  const receipt=await makeAdmission({ready:r.ready,control,key:r.key.privateKey,registry:metered,observeRun:()=>observeReady(t,c,r),observeStage:()=>observeStage(t,c),nowMs:clock()});
  r.receipt=receipt;let opened=false;
  try{
   opened=true;await openIngress(t,c);
   check(clock()+800000<t.exposureEndsAt,'insufficient remaining browser grant lifetime');
   r.receiptText=JSON.stringify(receipt);
   r.receiptCommit=await addFile(t,c,r.commit,receiptPath,r.receiptText);
   r.activated={transaction:t.id,runId:r.run.runId,receiptCommit:r.receiptCommit,readyHash:r.readyHash,receiptDigest:hash(receipt)};
   return structuredClone(r.activated);
  }catch(e){if(opened)try{await closeIngress(t,c);}catch(close){throw new AggregateError([e,close],'activation and ingress closure failed');}throw e;}
 }
 async function settle(op,result,c){
  const t=c.transaction;guard(t,c);const r=records.get(t.id);
  check(op.transaction===t.id&&ports.has(op.port)&&r?.prepared,'private handoff settlement missing');
  if(op.port==='prepareRunner'){
   check(!result||equal(result,r.prepared),'preparation receipt differs');
   check(await head(t,c)===r.commit,'prepared branch moved');await exactCommit(t,c,r.commit,r.parent,startPath,r.pin);await observeReady(t,c,r);
  }else{
   check(r.activated&&(!result||equal(result,r.activated)),'activation receipt differs or incomplete');
   check(await head(t,c)===r.receiptCommit,'sealed handoff branch moved');
   await exactCommit(t,c,r.receiptCommit,r.commit,receiptPath,r.receiptText);
   await verifyIngress(t,c);
  }
  return {transaction:t.id,operationId:op.operationId,independent:true,settled:true,outcome:'APPLIED'};
 }
 async function getBrowserArtifact(t,c){
  guard(t,c,'EXPOSURE_DECLARED');const r=records.get(t.id);check(r?.activated&&equal(t.runner,r.prepared),'wrong browser artifact transaction');
  const run=await poll(t,c,async()=>{
   const x=await get(t,c,'/actions/runs/'+r.run.runId);check(equal(observedRun(t,x,r.run.head),r.run),'browser run changed');
   if(x.status==='completed'){check(['success','failure'].includes(x.conclusion),'browser runner did not complete');return x;}
   return null;
  },300);
  const name='arena-live-sanitized-'+r.run.runId+'-attempt-1',a=await artifact(t,c,r.run,name);check(a,'sanitized browser artifact missing');
  const bytes=await download(t,c,a);
  return {run,artifact:a,artifactBytes:bytes,contents:b=>readHandoffJson(b,'browser.json',['timeline.ndjson','transport.ndjson','physical-samples.ndjson','summary.json','browser.json'])};
 }
 return Object.freeze({prepareRunner,activateOnce,getBrowserArtifact,supports:name=>ports.has(name),verifyMutation:settle,reconcilePending:(op,c)=>settle(op,null,c)});
}
