import {createHash} from 'node:crypto';
import {makeBrowserBudget} from '../transport/browser-budget.mjs';

// Controller-side accounting only. Provider usage, external ingress and
// billing ceilings remain independently admitted by the existing lifecycle.
const check=(x,m)=>{if(!x)throw Error(m)};
const integer=x=>Number.isSafeInteger(x)&&x>0;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const digest=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const readPorts=['verifyPreflight','observe','readStaging','getBrowserArtifact','graphql','readDeploymentIntervals','readCleanupInventory','probeIngress','readProductionBaseline'];
const mutationPorts=['stageWorker','stageDatabase','uploadAssets','uploadWorker','initializeSynthetic','prepareRunner','activateOnce','runSuccessorScenarios','disableIngress','fence','rollbackProbe','forwardProbe','releaseFence','disableExactIngress','deleteExactWorker','deleteExactD1'];
export const boundedPortNames=Object.freeze([...readPorts,...mutationPorts]);
export const isMutationPort=name=>mutationPorts.includes(name);
const reads=new Set(readPorts),cleanup=new Set(['readCleanupInventory','probeIngress','disableExactIngress','deleteExactWorker','deleteExactD1','readProductionBaseline']);
const phases=['normal','recovery','collection','cleanup'];
const resources=['cloudflareApi','githubApi','driveApi','workerHttp','websocketConnections','websocketMessages','d1Operations','doOperations'];
const maxTimer=2147483647;
const exactKeys=(o,keys)=>o&&typeof o==='object'&&Object.keys(o).sort().join(',')===[...keys].sort().join(',');
function lane(t,name){
 if(cleanup.has(name)||t.phase==='CLEANUP_PENDING')return 'cleanup';
 if(name==='graphql'||name==='readDeploymentIntervals')return 'collection';
 if(['INGRESS_DISABLED','ROLLBACK_VERIFIED','FORWARD_VERIFIED'].includes(t.phase)||name==='disableIngress')return 'recovery';
 return 'normal';
}
export function inspectOperationalPlan(t,plan,now,{recoveryOnly=false}={}){
 check(t?.mode==='PROVIDER'&&t?.id&&plan&&t.budget?.operationalPlan&&digest(plan)===digest(t.budget.operationalPlan),'immutable operational plan required');
 check(integer(now)&&integer(t.authorizedUntil)&&integer(t.cleanupDeadline)&&t.cleanupDeadline<=t.authorizedUntil,'invalid authorization deadlines');
 const c=t.quota?.collectionPlan;
 check(c&&integer(c.runtimeDeadlineMs)&&integer(c.collectionDeadlineMs)&&integer(c.cleanupReserveMs)&&integer(plan.recoveryReserveMs)&&integer(plan.journalTimeoutMs)&&plan.journalTimeoutMs<=maxTimer,'invalid operation reserve');
 check((recoveryOnly?t.phase==='CLEANUP_PENDING'&&now<t.cleanupDeadline:now<c.runtimeDeadlineMs-plan.recoveryReserveMs)&&c.runtimeDeadlineMs<c.collectionDeadlineMs&&c.collectionDeadlineMs+c.cleanupReserveMs<=t.cleanupDeadline,'insufficient reserved lifecycle time');
 check(exactKeys(plan.lanes,phases)&&exactKeys(plan.ports,boundedPortNames)&&exactKeys(plan.units,resources),'incomplete operation budget');
 for(const k of phases)check(integer(plan.lanes[k]),'invalid lane budget '+k);
 for(const k of boundedPortNames)check(integer(plan.ports[k]?.maxCalls)&&integer(plan.ports[k]?.timeoutMs)&&plan.ports[k].timeoutMs<=maxTimer,'invalid port budget '+k);
 for(const k of resources)check(exactKeys(plan.units[k],phases)&&phases.every(p=>integer(plan.units[k][p])),'invalid unit budget '+k);
 const browser=t.budget.browserBudget,http=plan.units.workerHttp;
 makeBrowserBudget(browser,1,()=>0);
 check(browser.aggregate===t.budget.workerRequests&&http.normal<=browser.nonBrowser&&
  http.recovery+http.collection+http.cleanup<=browser.reserve,'controller and browser allowances overlap');
 return true;
}
export function makeBoundedOperations({transaction,plan,port,journal,verifyMutation,reconcilePending,clock=Date.now,recoveryOnly=false}){
 inspectOperationalPlan(transaction,plan,clock(),{recoveryOnly});
 check(boundedPortNames.every(k=>typeof port?.[k]==='function')&&['reserve','finish','pending'].every(k=>typeof journal?.[k]==='function')&&typeof verifyMutation==='function'&&typeof reconcilePending==='function','bounded executor adapters missing');
 plan=structuredClone(plan);transaction=structuredClone(transaction);
 const pin=digest(plan),id=transaction.id;
 const scopePin=t=>digest({id:t.id,owner:t.owner,mode:t.mode,release:t.release,production:t.production,intent:t.intent,plannedWorkflow:t.plannedWorkflow,quota:t.quota,budget:t.budget,exposureTargetMs:t.exposureTargetMs,authorizedUntil:t.authorizedUntil,cleanupDeadline:t.cleanupDeadline});
 const immutableScope=scopePin(transaction);
 const counts=Object.fromEntries(phases.map(k=>[k,0])),calls=Object.fromEntries(boundedPortNames.map(k=>[k,0]));
 const units=Object.fromEntries(resources.map(k=>[k,Object.fromEntries(phases.map(p=>[p,0]))]));
 const seen=new Set(),activeMutations=new Set();
 let poisoned=false,mutationBusy=false,journalCalls=0,unknown=0;
 const ends={normal:transaction.quota.collectionPlan.runtimeDeadlineMs-plan.recoveryReserveMs,recovery:transaction.quota.collectionPlan.runtimeDeadlineMs,collection:transaction.quota.collectionPlan.collectionDeadlineMs,cleanup:transaction.cleanupDeadline};
 const timeLeft=p=>Math.min(ends[p],transaction.authorizedUntil)-clock();
 function account(p,kind,n=1){
  check(resources.includes(kind)&&integer(n)&&timeLeft(p)>0,'invalid or expired operation unit');
  check(units[kind][p]+n<=plan.units[kind][p],'operation unit budget exhausted: '+kind+'/'+p);
  units[kind][p]+=n;
 }
 async function bounded(p,ms,fn){
  check(integer(ms)&&ms<=maxTimer&&timeLeft(p)>ms,'operation would consume protected reserve');
  const controller=new AbortController();let timer;
  try{
   const result=await Promise.race([Promise.resolve().then(()=>fn(controller.signal)),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('operation timeout; cancellation not proven'));},ms)})]);
   check(timeLeft(p)>0,'operation exceeded lane deadline');
   return result;
  }finally{clearTimeout(timer);controller.abort()}
 }
 const durable=(p,fn)=>{journalCalls++;return bounded(p,plan.journalTimeoutMs,fn)};
 const receipt=(op,state,r)=>r?.operationId===op.operationId&&r.transaction===id&&r.state===state&&r.persisted===true;
 async function reconcile(p,tForReconciliation){
  const pending=await durable(p,signal=>journal.pending({transaction:id,signal}));
  check(Array.isArray(pending)&&pending.length<=mutationPorts.length,'invalid pending operation inventory');
  for(const entry of pending){
   check(entry?.transaction===id&&typeof entry.operationId==='string'&&mutationPorts.includes(entry.port),'foreign pending operation');
   const name='observe',spec=plan.ports[name];
   check(counts[p]<plan.lanes[p]&&calls[name]<spec.maxCalls,'reconciliation observation budget exhausted');
   counts[p]++;calls[name]++;
   const op={transaction:id,operationId:digest({transaction:id,phase:tForReconciliation.phase,port:name,reconcile:entry.operationId}),phase:tForReconciliation.phase,port:name,lane:p};
   const ticket=typeof journal.reserveCall==='function'?await durable(p,signal=>journal.reserveCall({...op,signal})):null;
   if(ticket)check(ticket.transaction===id&&ticket.operationId===op.operationId&&ticket.persisted===true&&resources.every(k=>Number.isSafeInteger(ticket.unitCaps?.[k])&&ticket.unitCaps[k]>=0),'reconciliation reservation not verified');
   const spent=Object.create(null);
   const proof=await bounded(p,spec.timeoutMs,signal=>reconcilePending(entry,{signal,deadlineMs:ends[p],transaction:tForReconciliation,account:(kind,n=1)=>{
    check(!signal.aborted,'reconciliation context closed');
    if(ticket){check(resources.includes(kind)&&integer(n)&&(spent[kind]??0)+n<=ticket.unitCaps[kind],'reconciliation unit budget exhausted');spent[kind]=(spent[kind]??0)+n;}
    return account(p,kind,n);
   }}));
   check(proof?.operationId===entry.operationId&&proof.transaction===id&&proof.independent===true&&proof.settled===true&&['APPLIED','NOT_APPLIED'].includes(proof.outcome),'unresolved provider mutation; no repeat or destructive cleanup');
   const done=await durable(p,signal=>journal.finish({...entry,state:'RECONCILED',outcome:proof.outcome,...(proof.allocationReceipt?{allocationReceipt:proof.allocationReceipt}:{}),signal}));
   check(receipt(entry,'RECONCILED',done),'reconciliation not durable');
  }
  check(activeMutations.size===0,'mutation still running in controller');
 }
 async function invoke(name,t,...args){
  check(!recoveryOnly||cleanup.has(name),'recovery executor is cleanup-only');
  check(boundedPortNames.includes(name)&&t.id===id&&t.budget?.operationalPlan&&digest(t.budget.operationalPlan)===pin&&scopePin(t)===immutableScope,'operation scope changed');
  const p=lane(t,name),spec=plan.ports[name],mutation=!reads.has(name);
  check(!poisoned||p==='recovery'||p==='cleanup','normal execution blocked by uncertain mutation');
  check(counts[p]<plan.lanes[p]&&calls[name]<spec.maxCalls,'operation count exhausted: '+name);
  check(timeLeft(p)>spec.timeoutMs+(mutation?4*plan.journalTimeoutMs:0),'operation would consume protected reserve');
  counts[p]++;calls[name]++;
  const op={transaction:id,operationId:digest({transaction:id,phase:t.phase,port:name}),phase:t.phase,port:name,lane:p};
  let ticket=null;const spent=Object.create(null);
 const reserveCall=async()=>{if(typeof journal.reserveCall!=='function')return;
  ticket=await durable(p,signal=>journal.reserveCall({...op,signal}));
  check(ticket?.transaction===id&&ticket.operationId===op.operationId&&ticket.persisted===true&&resources.every(k=>Number.isSafeInteger(ticket.unitCaps?.[k])&&ticket.unitCaps[k]>=0),'durable call reservation not verified');
 };
 const context=(signal,timeoutMs)=>Object.freeze({
  signal,deadlineMs:Math.min(ends[p],clock()+timeoutMs),operationId:op.operationId,
  remaining(kind){
   check(ticket&&resources.includes(kind)&&!signal.aborted,'operation reservation unavailable');
   return Math.min(ticket.unitCaps[kind]-(spent[kind]??0),plan.units[kind][p]-units[kind][p]);
  },
  account(kind,n=1){
   check(!signal.aborted,'operation context closed');
   if(ticket){
    check(resources.includes(kind)&&integer(n)&&(spent[kind]??0)+n<=ticket.unitCaps[kind],'reserved per-call unit budget exhausted: '+kind);
    spent[kind]=(spent[kind]??0)+n;
   }
   return account(p,kind,n);
  }
 });
  if(!mutation){await reserveCall();return bounded(p,spec.timeoutMs,signal=>port[name](t,...args,context(signal,spec.timeoutMs)));}
  check(!seen.has(op.operationId)&&!mutationBusy&&activeMutations.size===0,'duplicate or concurrent mutation denied');
  mutationBusy=true;seen.add(op.operationId);
  let reserved=false,invoked=false;
  try{
   // A previous ambiguous mutation must be proved settled before any further mutation.
   await reconcile(p,t);
   check(timeLeft(p)>spec.timeoutMs+3*plan.journalTimeoutMs,'reconciliation consumed protected reserve');
   let started;
   if(typeof journal.reserveMutation==='function'){
    started=await durable(p,signal=>journal.reserveMutation({...op,state:'INTENT',signal}));
    ticket=started;
    check(resources.every(k=>Number.isSafeInteger(ticket?.unitCaps?.[k])&&ticket.unitCaps[k]>=0),'atomic mutation reservation has no unit ceiling');
   }else{
    await reserveCall();started=await durable(p,signal=>journal.reserve({...op,state:'INTENT',signal}));
   }
   check(receipt(op,'INTENT',started)&&started.accepted===true,'duplicate or unpersisted mutation intent');
   reserved=true;activeMutations.add(op.operationId);
   // Provider execution and independent settlement share the existing
   // operation reservation and actual deadline. A Docs journal timeout is
   // not an appropriate separate limit for multi-request provider readback.
   let allocationReceipt,managedObservation,managedObservationFailure;
   const result=await bounded(p,spec.timeoutMs,signal=>{
    invoked=true;const c=context(signal,spec.timeoutMs);
    return Promise.resolve().then(async()=>{
     const r=await port[name](t,...args,c);
     const proof=await verifyMutation(op,r,{...c,transaction:t});
     check(proof?.operationId===op.operationId&&proof.transaction===id&&proof.independent===true&&proof.settled===true&&proof.outcome==='APPLIED','mutation independently unverified');
     allocationReceipt=proof.allocationReceipt;
     if(name==='uploadWorker'&&t.phase==='D1_BOUND'){
      managedObservation=proof.managedObservation;
      managedObservationFailure=proof.managedObservationFailure;
     }
     return r;
    }).finally(()=>activeMutations.delete(op.operationId));
   });
   const finished=await durable(p,signal=>journal.finish({...op,state:'VERIFIED',outcome:'APPLIED',...(allocationReceipt?{allocationReceipt}:{}),signal}));
   check(receipt(op,'VERIFIED',finished),'mutation verification not durable');
   if(name==='uploadWorker'&&t.phase==='D1_BOUND'&&result&&(
    managedObservation||Object.hasOwn(result,'managedObservation')||Object.hasOwn(result,'managedObservationFailure'))){
    const {managedObservation:_unverified,managedObservationFailure:_unverifiedError,...upload}=result;
    return {...upload,...(managedObservation?{managedObservation}:{}),...(managedObservationFailure?{managedObservationFailure}:{})};
   }
   return result;
  }catch(error){
   poisoned=true;unknown++;
   if(reserved&&!invoked)activeMutations.delete(op.operationId);
   // Never overwrite an uncertain VERIFIED finish with a second write.
   // The existing durable INTENT is the recovery record; pending() must
   // include it until an independent settlement is durably reconciled.
   throw error;
  }finally{mutationBusy=false}
 }
 const wrapped=Object.freeze(Object.fromEntries(boundedPortNames.map(name=>[name,(t,...args)=>invoke(name,t,...args)])));
 return Object.freeze({port:wrapped,evidence:()=>({scope:'controller operations and explicitly accounted units; not provider usage',counts:{...counts},calls:{...calls},units:structuredClone(units),journalCalls,unknown,poisoned,activeMutations:activeMutations.size})});
}
