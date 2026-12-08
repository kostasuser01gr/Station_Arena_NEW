import {createPublicKey, verify} from 'node:crypto';
const hex=(n)=>new RegExp('^[a-f0-9]{'+n+'}$');
const id=hex(32), sha=hex(40), dig=hex(64), uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const check=(x,error)=>{if(!x)throw Error(error)};
function sort(x){return Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x}
export const permitBytes=x=>Buffer.from(JSON.stringify(sort(x)));
const exact=(xs,ys)=>permitBytes(xs).equals(permitBytes(ys));
const limits={sessions:25,durationMs:600000,p95Ms:2000,maximumAdditionalEur:0,maximumRequests:2800};
// A permit is only a data contract. The trust anchor, actual run scope, provider
// inventory, and atomic one-shot claim must come from an independent operator.
// No deployed signing key, default trust anchor, or live-capable workflow exists.
export async function admit({permit,signature,trust,run,nowMs,observe,claim}){
 check(trust?.verifiedIndependent===true&&typeof trust.publicKey==='string'&&typeof observe==='function'&&typeof claim==='function','live admission unconfigured');
 check(permit?.schema===1&&typeof signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(signature),'malformed permit');
 const key=createPublicKey(trust.publicKey);check(key.asymmetricKeyType==='ed25519'&&verify(null,permitBytes(permit),key,Buffer.from(signature,'base64url')),'invalid permit signature');
 check(Number.isSafeInteger(nowMs)&&Number.isSafeInteger(permit.notBeforeMs)&&Number.isSafeInteger(permit.expiresMs)&&permit.notBeforeMs<=nowMs&&nowMs+650000<=permit.expiresMs&&permit.expiresMs-permit.notBeforeMs<=1200000,'permit lifetime invalid');
 check(/^[A-Z0-9-]{12,64}$/.test(permit.transaction??'')&&exact(permit.run,run)&&exact(run.trustContext,trust.context),'wrong runner or transaction');
 const ctx=run.trustContext;
 check(ctx?.repository==='kostasuser01gr/Station_Arena_NEW'&&ctx.repositoryId===1483780054&&ctx.actorId===75499796&&ctx.workflowEvent==='workflow_dispatch'&&/^refs\/heads\/[a-zA-Z0-9/_-]+$/.test(ctx.controlRef??'')&&sha.test(run.driverSha??'')&&run.attempt===1&&Number.isSafeInteger(run.id)&&run.id>0,'untrusted GitHub context');
 check(exact(permit.limits,limits)&&sha.test(permit.source??'')&&[permit.behaviorDigest,permit.managedZip,permit.rollbackZip,permit.assetDigest].every(x=>dig.test(x??''))&&permit.managedZip!==permit.rollbackZip,'wrong frozen release or thresholds');
 const w=permit.staging?.slug;
 check(/^station-arena-isolated-[a-f0-9]{6,16}$/.test(w??'')&&permit.staging.origin==='https://'+w+'.kostasfoskolakis19.workers.dev','arbitrary or incorrect target');
 const s=permit.staging,p=permit.production;
 check(id.test(s.accountId??'')&&s.accountId===p?.accountId&&id.test(s.workerId??'')&&id.test(s.doId??'')&&uuid.test(s.d1Id??'')&&uuid.test(s.versionId??'')&&id.test(p.workerId??'')&&id.test(p.doId??'')&&uuid.test(p.d1Id??'')&&s.workerId!==p.workerId&&s.d1Id!==p.d1Id&&s.doId!==p.doId,'production or uncertain bindings');
 const readback=await observe(permit.transaction);
 check(exact(readback,{staging:s,production:p,stagingOwned:true,syntheticOnly:true,zeroIncrementalCost:true,quotaHeadroom:true,cleanupReady:true,noAliases:true,stagingIngressIsUnarmed:true}),'independent provider preflight rejected');
 check(await claim(permit.transaction,run.id)===true,'transaction already consumed or claim unavailable');
 return {origin:s.origin,transaction:permit.transaction,expiresMs:permit.expiresMs,oneShot:true};
}
