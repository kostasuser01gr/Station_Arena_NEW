import {createCipheriv,createDecipheriv,createPublicKey,createHash,diffieHellman,generateKeyPairSync,hkdfSync,randomBytes,sign,verify} from 'node:crypto';
import {permitBytes} from '../transport/admission.mjs';
import {canonicalBrowserBudget} from './observations.mjs';
import {inspectWebSocketBudget} from '../transport/browser-budget.mjs';

const REPO=1483780054, ACTOR=75499796, CAP_MS=20*60_000, HOLD_MS=600_000;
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
  check(receipt?.schema===1&&receipt.readyHash===hash(ready)&&isTime(receipt.notBefore)&&isTime(receipt.expires)&&clock>=receipt.notBefore&&clock<receipt.expires&&receipt.expires-receipt.notBefore<=CAP_MS,'wrong-run or expired receipt');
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
 check(isTime(nowMs)&&isTime(ready.readyAt)&&nowMs>=ready.readyAt&&nowMs-ready.readyAt<=readyMaxAge&&isTime(control.deadlineMs)&&control.deadlineMs-nowMs>=(live?840000:HOLD_MS)&&control.deadlineMs-nowMs<=CAP_MS,'readiness or deadline stale');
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
