// Inputs come from a revision-checked private record. Provider observations
// must independently enumerate every active binding, including pagination.
const HEX=/^[a-f0-9]{32}$/;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SLUG=/^https:\/\/(station-arena-isolated-([a-f0-9]{6,16}))\.kostasfoskolakis19\.workers\.dev$/;
const CLASS='StationArenaRoomEvents';
const fail=(ok,msg)=>{if(!ok)throw Error(msg);};
const equal=(a,b,fields)=>fields.every(k=>a?.[k]===b?.[k]);
const ids=['workerId','d1Id','doId'];
const identity=[...ids,'versionId','deploymentId'];
const valid=p=>HEX.test(p?.workerId??'')&&UUID.test(p?.d1Id??'')&&HEX.test(p?.doId??'')&&
 UUID.test(p?.versionId??'')&&UUID.test(p?.deploymentId??'');
const scope={worker:['id','name','tag'],d1:['id','name'],do:['id','workerId','className']};

export async function cleanupExact({context,provider,now=Date.now}){
 const {transaction,accountId,cleanupDeadlineMs,production,staging}=context??{};
 fail(/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/.test(transaction??'')&&HEX.test(accountId??'')&&
  Number.isSafeInteger(cleanupDeadlineMs)&&valid(production)&&staging&&
  Object.keys(scope).every(k=>Object.hasOwn(staging,k)),'invalid cleanup journal');
 const {hostname,worker,d1,do:roomEvents}=staging,host=SLUG.exec(hostname??'');
 fail(host,'invalid cleanup hostname');
 fail(worker===null||(HEX.test(worker?.id??'')&&worker.id!==production.workerId&&
  worker.name===host[1]&&worker.tag===transaction.toLowerCase()),'unowned Worker journal entry');
 fail(d1===null||(UUID.test(d1?.id??'')&&d1.id!==production.d1Id&&
  d1.name==='station-arena-synthetic-'+host[2]),'unowned D1 journal entry');
 fail(roomEvents===null||(HEX.test(roomEvents?.id??'')&&roomEvents.id!==production.doId&&
  worker!==null&&roomEvents.workerId===worker.id&&roomEvents.className===CLASS),'unowned Durable Object journal entry');
 fail(['inspect','probeIngress','disableIngress','deleteWorker','deleteD1'].every(k=>typeof provider?.[k]==='function'),'cleanup provider is incomplete');
 const inTime=()=>fail(Number.isSafeInteger(now())&&now()<cleanupDeadlineMs,'cleanup deadline exceeded');
 const inspect=async()=>{
  inTime();const r=await provider.inspect(context);
  fail(r?.complete===true&&r.accountId===accountId&&valid(r.production)&&
   Array.isArray(r.foreignReferences)&&Array.isArray(r.unboundResources)&&
   Object.keys(scope).every(k=>Object.hasOwn(r,k)&&(r[k]===null||(staging[k]!==null&&equal(r[k],staging[k],scope[k])))),'unverified cleanup inventory or ownership');
  fail(![r.worker?.id,r.d1?.id,r.do?.id].some(id=>id&&ids.some(k=>r.production[k]===id)),'cleanup inventory overlaps active production');
  return r;
 };
 const unchanged=r=>equal(r.production,production,identity)&&r.production.trafficPct===100;
 const noBindings=r=>r.foreignReferences.length===0&&r.unboundResources.length===0;
 const closed=r=>r.worker===null||
  (r.worker.ingressEnabled===false&&r.worker.aliasesEnabled===false&&r.worker.routesCount===0);
 const proofOfDenial=async()=>{
  inTime();const p=await provider.probeIngress(hostname);
  fail(p?.hostname===hostname&&p.providerDenial===true&&[403,404].includes(p.status),'independent ingress denial not established');
 };
 const mutate=async(action,target,proved,msg)=>{
  inTime();let uncertain=false;
  try {await provider[action]({accountId,...target});} catch {uncertain=true;}
  const r=await inspect();fail(proved(r),uncertain?msg+' (mutation outcome uncertain)':msg);return r;
 };
 let r=await inspect();
 if(!closed(r)){
  fail(r.worker!==null&&typeof r.worker.ingressEnabled==='boolean'&&
   typeof r.worker.aliasesEnabled==='boolean'&&r.worker.routesCount===0,'unrecognized public routes or missing ingress readback');
  r=await mutate('disableIngress',worker,closed,'staging ingress still enabled');
 }
 await proofOfDenial();r=await inspect();
 fail(closed(r)&&unchanged(r)&&noBindings(r),'unverified production baseline, ingress or dependency inventory');
 if(r.worker!==null)r=await mutate('deleteWorker',worker,x=>x.worker===null&&x.do===null,'Worker or Durable Object remains');
 fail(r.worker===null&&r.do===null&&unchanged(r)&&noBindings(r),'D1 deletion preconditions not established');
 if(r.d1!==null)r=await mutate('deleteD1',d1,x=>x.d1===null,'isolated D1 still present');
 await proofOfDenial();r=await inspect();
 fail(r.worker===null&&r.do===null&&r.d1===null&&unchanged(r)&&noBindings(r),'terminal cleanup not verified');
 return {transaction,complete:true,publicDenied:true,workerAbsent:true,d1Absent:true,doAbsent:true,verifiedAt:now()};
}
