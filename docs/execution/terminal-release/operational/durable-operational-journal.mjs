import {createHash,createPublicKey,verify} from 'node:crypto';
import {boundedPortNames,isMutationPort} from './bounded-operations.mjs';

const check=(x,m)=>{if(!x)throw Error(m)};
const copy=x=>structuredClone(x);
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canon(x))).digest('hex');
const validId=/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/;
const hex=/^[a-f0-9]{64}$/;
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const lanes=['normal','recovery','collection','cleanup'];
const resources=['cloudflareApi','githubApi','driveApi','workerHttp','websocketConnections','websocketMessages','d1Operations','doOperations'];
const keys=(o,ks)=>o&&Object.keys(o).sort().join(',')===[...ks].sort().join(',');
const equal=(a,b)=>hash(a)===hash(b);
const marker=id=>'SA-V2-OPERATION-JOURNAL '+id+' ';
// In the protected executor the reviewed browser workflow head is separate
// from the controller head. Legacy offline fixtures have no recovery plan.
function controllerPin(t){
 const p=t?.budget?.operationalPlan?.recovery;
 const head=p?p.primary?.head:t?.plannedWorkflow?.reviewedHead;
 check(/^[a-f0-9]{40}$/.test(head??'')&&(!p||p.recovery?.head===head),'invalid immutable controller pin');
 return head;
}

// All reservations are charged at their complete declared maxima, not after
// usage. No release/refund or automatic crashed-executor lease takeover.
export function makeInitialOperationalRecord({transaction,plan}){
 check(validId.test(transaction?.id??'')&&transaction.mode==='PROVIDER'&&transaction.owner==='CHATGPT'&&transaction.budget?.operationalPlan&&equal(plan,transaction.budget.operationalPlan),'invalid immutable journal plan');
 check(plan.cleanupMode===undefined||(plan.cleanupMode==='single-controller'&&!plan.recovery),'conflicting cleanup plan');
 check(keys(plan.ports,boundedPortNames)&&keys(plan.lanes,lanes)&&keys(plan.units,resources),'incomplete durable limits');
 for(const p of boundedPortNames){
  const c=plan.ports[p];
  check(integer(c.maxCalls)&&c.maxCalls>0&&keys(c.unitCaps,resources)&&resources.every(k=>integer(c.unitCaps[k])),'missing per-call unit ceiling '+p);
 }
 for(const lane of lanes)check(integer(plan.lanes[lane])&&plan.lanes[lane]>0,'invalid lane ceiling');
 for(const k of resources)check(keys(plan.units[k],lanes)&&lanes.every(l=>integer(plan.units[k][l])),'invalid resource ceiling');
 return {schema:1,transaction:transaction.id,controller:controllerPin(transaction),planHash:hash(plan),executor:null,sequence:0,counts:Object.fromEntries(lanes.map(k=>[k,0])),calls:Object.fromEntries(boundedPortNames.map(k=>[k,0])),units:Object.fromEntries(resources.map(k=>[k,Object.fromEntries(lanes.map(l=>[l,0]))])),mutations:{},mutationReservations:{},lastReservation:null};
}
export function makePrivateOperationalStore({documentId,tabId,readDocument,conditionalReplace}){
 check(documentId&&tabId&&typeof readDocument==='function'&&typeof conditionalReplace==='function','private journal store unavailable');
 async function observe(id,signal){
  check(validId.test(id??''),'invalid transaction');
  const d=await readDocument({documentId,tabId},signal);
  check(d?.documentId===documentId&&d.tabId===tabId&&d.ownerOnly===true&&typeof d.revisionId==='string'&&Array.isArray(d.paragraphs),'private journal visibility unverified');
  const lifecycle=d.paragraphs.filter(p=>p.startsWith('SA-V2-LIFECYCLE '+id+' ')),rows=d.paragraphs.filter(p=>p.startsWith(marker(id)));
  check(lifecycle.length===1&&rows.length===1,'journal or lifecycle cardinality differs');
  const tx=JSON.parse(lifecycle[0].slice(('SA-V2-LIFECYCLE '+id+' ').length)),record=JSON.parse(rows[0].slice(marker(id).length));
  check(tx.id===id&&tx.owner==='CHATGPT'&&tx.mode==='PROVIDER'&&record.transaction===id&&record.controller===controllerPin(tx)&&tx.budget?.operationalPlan&&record.planHash===hash(tx.budget.operationalPlan),'journal owner or immutable binding differs');
  const recovery=tx.budget.operationalPlan.recovery;
  if(recovery?.kind==='local-primary')check(recovery.transaction===id&&recovery.releaseHash===hash(tx.release),'private journal release differs');
  return {record,revision:d.revisionId,line:rows[0]};
 }
 return Object.freeze({read:observe,async compareAndSet(id,revision,next,signal){
  const old=await observe(id,signal);if(old.revision!==revision)return false;
  check(next.transaction===id&&next.controller===old.record.controller&&next.planHash===old.record.planHash,'journal scope changed');
  const line=marker(id)+JSON.stringify(next);
  check(line.length<=32768&&!line.includes('\n'),'journal record too large');
  signal?.throwIfAborted();
  const r=await conditionalReplace({documentId,tabId,requiredRevisionId:revision,oldLine:old.line,newLine:line},signal);
  if(r?.conflict===true)return false;
  check(r?.replacements===1,'journal CAS not verified');
  const after=await observe(id,signal);
  check(after.revision!==revision&&after.line===line&&equal(after.record,next),'journal independent readback differs');
  return true;
 }});
}
export function makeDurableOperationalJournal({store,transaction,plan,executorId,executorKey,observeRun,observeTermination,clock=Date.now}){
 const initial=makeInitialOperationalRecord({transaction,plan});
 transaction=copy(transaction);plan=copy(plan);
 check(typeof store?.read==='function'&&typeof store?.compareAndSet==='function'&&hex.test(executorId??''),'durable journal or executor identity missing');
 const id=transaction.id;
 const local=plan.recovery?.kind==='local-primary'?plan.recovery:null;
 const single=plan.cleanupMode==='single-controller'&&!plan.recovery;
 if(local){
  const identities=[local.primary,local.recovery];
  const selected=identities.find(pin=>localExecutorIdentity(pin)===executorId);
  check(selected&&executorKey?.type==='private'&&publicKeyId(createPublicKey(executorKey))===selected.publicKey,
   'local executor key does not match immutable identity');
  check(local.primary.instance!==local.recovery.instance&&new Set([local.primary.publicKey,local.recovery.publicKey,local.witnessKey]).size===3&&
   local.primary.role==='primary'&&local.recovery.role==='recovery'&&local.transaction===id&&local.releaseHash===hash(transaction.release)&&
   /^[a-f0-9]{32}$/.test(local.cloudflareActorId??''),'local recovery plan scope differs');
  decodePublicKey(local.witnessKey);
 }
 const read=async signal=>{signal?.throwIfAborted();const s=await store.read(id,signal),r=s?.record;
  signal?.throwIfAborted();
  check(typeof s?.revision==='string'&&r?.schema===1&&r.transaction===id&&r.controller===initial.controller&&r.planHash===initial.planHash&&integer(r.sequence)&&keys(r.counts,lanes)&&keys(r.calls,boundedPortNames)&&keys(r.units,resources)&&r.mutations&&typeof r.mutations==='object'&&r.mutationReservations&&typeof r.mutationReservations==='object','durable journal drift');
  check(lanes.every(l=>integer(r.counts[l])&&r.counts[l]<=plan.lanes[l])&&boundedPortNames.every(p=>integer(r.calls[p])&&r.calls[p]<=plan.ports[p].maxCalls)&&resources.every(k=>keys(r.units[k],lanes)&&lanes.every(l=>integer(r.units[k][l])&&r.units[k][l]<=plan.units[k][l])),'invalid persisted budget');
  return s;};
 const mutate=async(fn,signal)=>{const s=await read(signal),r=copy(s.record),out=fn(r,s.revision);
  signal?.throwIfAborted();
  check(await store.compareAndSet(id,s.revision,r,signal)===true,'durable journal conflict; no automatic retry');
  const after=await read(signal);check(equal(after.record,r),'durable journal readback mismatch');return out;};
 const own=r=>check(r.executor===executorId&&(!(local||single)||clock()<Math.min(transaction.cleanupDeadline,transaction.authorizedUntil)),
  'executor lease differs or authorization expired');
 const exactOp=e=>check(e?.transaction===id&&hex.test(e.operationId??'')&&boundedPortNames.includes(e.port)&&lanes.includes(e.lane)&&typeof e.phase==='string','foreign or invalid operation');
 const pending=r=>Object.values(r.mutations).filter(e=>e.state==='INTENT');
 const recoveryPorts=new Set(['readCleanupInventory','probeIngress','disableExactIngress','deleteExactWorker','deleteExactD1','readProductionBaseline']);
 const charge=(r,e)=>{
  if(r.recovery)check(e.lane==='cleanup'&&recoveryPorts.has(e.port),'recovery executor is cleanup-only');
  const p=e.port,l=e.lane,c=plan.ports[p].unitCaps;
  if(isMutationPort(p))check(!r.mutations[e.operationId]&&!r.mutationReservations[e.operationId],'duplicate or previously reserved durable mutation');
  check(r.counts[l]<plan.lanes[l]&&r.calls[p]<plan.ports[p].maxCalls,'durable operation budget exhausted');
  for(const k of resources)check(r.units[k][l]+c[k]<=plan.units[k][l],'durable unit budget exhausted: '+k);
  r.counts[l]++;r.calls[p]++;for(const k of resources)r.units[k][l]+=c[k];
  r.sequence++;r.lastReservation={sequence:r.sequence,operationId:e.operationId,port:p,lane:l,phase:e.phase};
  if(isMutationPort(p))r.mutationReservations[e.operationId]=copy(r.lastReservation);
  return {transaction:id,operationId:e.operationId,sequence:r.sequence,persisted:true,unitCaps:copy(c)};
 };
 const intent=(r,e)=>{
  if(r.recovery)check(e.lane==='cleanup'&&recoveryPorts.has(e.port),'recovery executor is cleanup-only');
  check(isMutationPort(e.port)&&!r.mutations[e.operationId]&&pending(r).length===0,'duplicate or unresolved durable mutation');
  const reserved=r.mutationReservations[e.operationId];
  check(reserved?.operationId===e.operationId&&reserved.port===e.port&&reserved.phase===e.phase&&reserved.lane===e.lane,'operation lacks durable call reservation');
  const entry={transaction:id,operationId:e.operationId,port:e.port,phase:e.phase,lane:e.lane,state:'INTENT',sequence:reserved.sequence};
  r.mutations[e.operationId]=entry;return {...entry,accepted:true,persisted:true};
 };
 return Object.freeze({
  async claimExecutor(){return mutate(r=>{check(r.executor===null&&!r.recovery,'executor already held or retired');
   if(local||single)check(clock()<Math.min(transaction.cleanupDeadline,transaction.authorizedUntil),'primary authorization expired');
   if(plan.recovery)check(executorId===recoveryExecutorIdentity(plan.recovery, 'primary'),'executor does not match pinned primary');r.executor=executorId;return true})},
  async claimRecoveryExecutor(){
   // An owner-approved single-controller plan does not require separate
   // cryptographic identities. A CAS transfers only a fully settled journal:
   // the previous executor loses its lease before another mutation can begin.
   // An unresolved reservation or provider outcome is never auto-adopted.
   if(single){
    const limit=Math.min(transaction.cleanupDeadline,transaction.authorizedUntil);
    check(transaction.attempts===1&&clock()<limit,'single-controller cleanup unavailable or expired');
    return mutate(r=>{
     check(r.executor!==null&&r.executor!==executorId&&!r.recovery&&clock()<limit,'cleanup lease or deadline differs');
     const projected=inspectRecoveryAllocation({transaction,record:r});
     check(projected.cleanupEligible,'unresolved mutation or allocation; exact settlement required');
     const primary=r.executor;r.executor=executorId;
     r.recovery={kind:'single-controller',primary,recovery:executorId,claimedAt:clock()};
     return projected;
    });
   }
   if(local){
    const limit=Math.min(transaction.cleanupDeadline,transaction.authorizedUntil);
    const primary=localExecutorIdentity(local.primary),recovery=localExecutorIdentity(local.recovery);
    check(executorId===recovery&&typeof observeTermination==='function'&&clock()<limit&&transaction.attempts===1,
     'immutable local recovery admission missing or expired');
    const before=await read();
    check(before.record.executor===primary&&!before.record.recovery,'recovery lease differs');
    const scope={transaction:id,controller:initial.controller,planHash:initial.planHash,
     releaseHash:local.releaseHash,primary,recovery,revision:before.revision,cleanupDeadline:transaction.cleanupDeadline};
    const evidence=await observeTermination(copy(scope));
    const stoppedAt=evidence?.stoppedAt;
    check(integer(stoppedAt)&&integer(transaction.startedAt)&&stoppedAt>=transaction.startedAt&&stoppedAt<=clock()&&
     typeof evidence.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(evidence.signature)&&
     verify(null,localTerminationPayload(scope,stoppedAt),decodePublicKey(local.witnessKey),Buffer.from(evidence.signature,'base64url')),
     'independent local primary termination unverified');
    return mutate((r,revision)=>{
     check(revision===before.revision&&r.executor===primary&&!r.recovery&&clock()<limit,
      'recovery revision, lease or deadline differs');
     const projected=inspectRecoveryAllocation({transaction,record:r});
     const unresolved=projected.unresolved;
     check(unresolved.length===0||unresolved.length===1&&['stageWorker','stageDatabase'].includes(r.mutations[unresolved[0]]?.port),
      'unresolved provider outcome is outside allocation recovery');
     r.executor=recovery;
     r.recovery={primary,recovery,claimedAt:clock(),stoppedAt,terminationRevision:revision,terminationSignature:evidence.signature,
      ...(unresolved.length?{allocationOperationId:unresolved[0]}:{})};
     return projected;
    });
   }
   const p=plan.recovery;
   check(p&&typeof observeRun==='function'&&typeof clock==='function'&&clock()<transaction.cleanupDeadline&&clock()<transaction.authorizedUntil&&
    p.primary?.head===p.recovery?.head&&p.primary?.repositoryId===p.recovery?.repositoryId&&p.primary?.runId!==p.recovery?.runId&&
    githubExecutorIdentity(p.recovery)===executorId,'immutable recovery runner admission missing');
   const [primary,recovery]=await Promise.all([observeRun(p.primary.runId),observeRun(p.recovery.runId)]);
   check(matchesExecutorRun(primary,p.primary)&&primary.status==='completed'&&
    ['cancelled','failure','timed_out','success'].includes(primary.conclusion)&&matchesExecutorRun(recovery,p.recovery)&&recovery.status==='in_progress',
    'independent primary termination or recovery run identity unverified');
   return mutate(r=>{
    check(clock()<Math.min(transaction.cleanupDeadline,transaction.authorizedUntil)&&r.executor===githubExecutorIdentity(p.primary)&&!r.recovery,'recovery lease or deadline differs');
    const exact=inspectRecoveryAllocation({transaction,record:r});
    check(exact.cleanupEligible,'unresolved mutation or allocation; no automatic recovery takeover');
    r.executor=executorId;r.recovery={primaryRunId:p.primary.runId,recoveryRunId:p.recovery.runId,claimedAt:clock()};
    return exact;
   });
  },
  async releaseExecutor(){return mutate(r=>{own(r);check(pending(r).length===0&&Object.keys(r.mutationReservations).every(k=>Object.hasOwn(r.mutations,k)),'unresolved mutation or orphan reservation');r.executor=null;return true})},
  async reserveCall(e){exactOp(e);return mutate(r=>{own(r);return charge(r,e)},e.signal)},
  async reserve(e){exactOp(e);check(e.state==='INTENT','invalid intent state');return mutate(r=>{own(r);return intent(r,e)},e.signal)},
  async reserveMutation(e){exactOp(e);check(e.state==='INTENT'&&isMutationPort(e.port),'invalid atomic mutation intent');
   return mutate(r=>{own(r);check(!r.mutations[e.operationId]&&pending(r).length===0,'duplicate or unresolved durable mutation');
    // A legacy reservation without INTENT never reached the provider. Resume only its exact identity and already charged allocation.
    const existing=r.mutationReservations[e.operationId];
    const ticket=existing?{transaction:id,operationId:e.operationId,sequence:existing.sequence,persisted:true,unitCaps:copy(plan.ports[e.port].unitCaps)}:charge(r,e);
    return {...ticket,...intent(r,e)};
   },e.signal)},
  async pending({transaction:tx,signal}){check(tx===id,'foreign pending request');const s=await read(signal);own(s.record);return copy(pending(s.record))},
  async finish(e){exactOp(e);check((e.state==='VERIFIED'&&e.outcome==='APPLIED')||(e.state==='RECONCILED'&&['APPLIED','NOT_APPLIED'].includes(e.outcome)),'invalid settlement');
   return mutate(r=>{own(r);const p=r.mutations[e.operationId];
    check(p?.state==='INTENT'&&p.port===e.port&&p.phase===e.phase&&p.lane===e.lane,'unknown or already settled intent');
    const field=p.port==='stageWorker'?'workerId':p.port==='stageDatabase'?'d1Id':p.port==='uploadWorker'&&p.phase==='D1_BOUND'?'doId':null;
    const receipt=e.allocationReceipt;
    const recoveredAllocation=local&&r.recovery&&p.lane!=='cleanup';
    if(recoveredAllocation){
     check(clock()<Math.min(transaction.cleanupDeadline,transaction.authorizedUntil)&&
      e.operationId===r.recovery.allocationOperationId&&e.state==='RECONCILED'&&e.outcome==='APPLIED'&&field&&
      typeof e.auditEventId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(e.auditEventId),'local recovery settlement scope differs');
    }
    else check(e.auditEventId===undefined,'allocation audit receipt outside local recovery');
    if(field&&e.outcome==='APPLIED'&&(transaction.production||receipt)){
     const id=receipt?.[field],pattern=field!=='d1Id'?/^[a-f0-9]{32}$/:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
     check(keys(receipt,[field])&&pattern.test(id??'')&&id!==transaction.production?.[field],'exact independently verified allocation receipt required');
    }else check(receipt===undefined,'unexpected allocation receipt');
    const next={...p,state:e.state,outcome:e.outcome,...(receipt?{allocationReceipt:copy(receipt)}:{}),...(e.auditEventId?{auditEventId:e.auditEventId}:{})};r.mutations[e.operationId]=next;return {...next,persisted:true};
   },e.signal)},
  async evidence(){const s=await read();own(s.record);return copy(s.record)}
 });
}

// Recovery can use only exact IDs already independently settled in the
// existing journal. No name lookup, no provider mutation, no lease takeover.
export function inspectRecoveryAllocation({transaction:t,record:r}){
 check(t?.id===r?.transaction&&t.owner==='CHATGPT'&&t.mode==='PROVIDER'&&t.attempts===1&&r.controller===controllerPin(t)&&
  t.budget?.operationalPlan&&r.planHash===hash(t.budget.operationalPlan)&&r.mutations&&r.mutationReservations,'recovery journal scope differs');
 const ids={},unresolved=[];
 const fields={stageWorker:'workerId',stageDatabase:'d1Id',uploadWorker:'doId'};
 for(const [key,e] of Object.entries(r.mutations)){
  check(key===e.operationId&&e.transaction===t.id&&r.mutationReservations[key]?.operationId===key,'recovery mutation reservation differs');
  if(e.state==='INTENT'){unresolved.push(key);continue;}
  check(['VERIFIED','RECONCILED'].includes(e.state)&&['APPLIED','NOT_APPLIED'].includes(e.outcome),'invalid recovery settlement');
  const field=fields[e.port];
  if(!field||e.port==='uploadWorker'&&e.phase!=='D1_BOUND'||e.outcome!=='APPLIED')continue;
  const v=e.allocationReceipt?.[field],pattern=field==='d1Id'?/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/:/^[a-f0-9]{32}$/;
  check(pattern.test(v??'')&&v!==t.production?.[field]&&(!ids[field]||ids[field]===v)&&(!t[field]||t[field]===v),'recovery allocation identity differs');
  ids[field]=v;
 }
 for(const key of Object.keys(r.mutationReservations))if(!Object.hasOwn(r.mutations,key))unresolved.push(key);
 for(const field of Object.values(fields))check(!t[field]||ids[field]===t[field],'lifecycle identity lacks durable settlement');
 return {transaction:t.id,identities:ids,unresolved,cleanupEligible:unresolved.length===0,leaseHeld:r.executor!==null,scope:'EXACT_SETTLED_IDENTITIES_ONLY'};
}

function publicKeyId(key){
 return key.export({type:'spki',format:'der'}).toString('base64url');
}
function decodePublicKey(pin){
 check(typeof pin==='string'&&/^[A-Za-z0-9_-]{59}$/.test(pin),'invalid executor public key');
 const key=createPublicKey({type:'spki',format:'der',key:Buffer.from(pin,'base64url')});
 check(key.asymmetricKeyType==='ed25519'&&publicKeyId(key)===pin,'invalid executor public key');
 return key;
}
export function localExecutorIdentity(pin){
 check(keys(pin,['head','role','instance','publicKey'])&&/^[a-f0-9]{40}$/.test(pin.head)&&
  ['primary','recovery'].includes(pin.role)&&hex.test(pin.instance),'invalid pinned local executor identity');
 decodePublicKey(pin.publicKey);
 return hash({kind:'local-executor',...pin});
}
export function recoveryExecutorIdentity(plan,role){
 return plan?.kind==='local-primary'?localExecutorIdentity(plan[role]):githubExecutorIdentity(plan?.[role]);
}
export function localTerminationPayload(scope,stoppedAt){
 return Buffer.from(JSON.stringify(canon({kind:'station-arena-primary-termination-v1',scope,stoppedAt})));
}

export function githubExecutorIdentity(p){
 check(Number.isSafeInteger(p?.repositoryId)&&p.repositoryId>0&&Number.isSafeInteger(p.runId)&&p.runId>0&&
  Number.isSafeInteger(p.workflowId)&&p.workflowId>0&&p.attempt===1&&/^[a-f0-9]{40}$/.test(p.head??'')&&
  Number.isSafeInteger(p.actorId)&&p.actorId>0&&Number.isSafeInteger(p.triggeringActorId)&&p.triggeringActorId>0&&
  typeof p.path==='string'&&/^\.github\/workflows\/[a-z0-9-]+\.yml$/.test(p.path)&&['push','workflow_dispatch'].includes(p.event)&&
  typeof p.branch==='string'&&/^candidate\/[a-z0-9-]+$/.test(p.branch),'invalid pinned executor identity');
 return hash(p);
}
function matchesExecutorRun(r,p){
 return r?.id===p.runId&&r.repository?.id===p.repositoryId&&r.head_repository?.id===p.repositoryId&&r.workflow_id===p.workflowId&&
  r.run_attempt===p.attempt&&r.head_sha===p.head&&r.actor?.id===p.actorId&&r.triggering_actor?.id===p.triggeringActorId&&
  r.path===p.path&&r.event===p.event&&r.head_branch===p.branch;
}
