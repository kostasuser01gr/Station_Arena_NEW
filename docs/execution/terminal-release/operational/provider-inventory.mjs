// The same read-only implementation can execute behind Cloudflare's existing
// authenticated executor. No API credentials, account IDs or resource IDs live here.
export function readCloudflareInventory(options){
 return readInventory(options);
}

async function readInventory({accountId,request,pageSize=30,readActive=true,operationContext},databaseIds){
 const check=(v,m)=>{if(!v)throw Error(m)};
 check(/^[a-f0-9]{32}$/.test(accountId??'')&&typeof request==='function'&&
  Number.isSafeInteger(pageSize)&&pageSize>0&&pageSize<=100,'provider account or pagination options invalid');
 const prefix='/accounts/'+accountId;
 const read=(path,query)=>{if(operationContext){check(typeof operationContext.account==='function'&&!operationContext.signal?.aborted,'inventory accounting unavailable or expired');operationContext.account('cloudflareApi');}return request({method:'GET',path:prefix+path,query},operationContext);};
 const all=async(path,key,extra={})=>{
  const result=[], seen=new Set();let total;
  for(let page=1;page<=150;page++){
   const x=await read(path,{...extra,page,per_page:pageSize}),p=x?.result_info,rs=x?.result;
   check(x?.success===true&&Array.isArray(rs)&&p?.page===page&&p.per_page===pageSize&&p.count===rs.length&&
    Number.isSafeInteger(p.total_count)&&p.total_count>=0&&(total===undefined||p.total_count===total)&&
    rs.length===Math.min(pageSize,p.total_count-result.length),'incomplete or changing inventory: '+path);
   total=p.total_count;
   for(const r of rs){check(typeof r[key]==='string'&&r[key].length>0&&!seen.has(r[key]),'duplicate or missing inventory identifier: '+path);seen.add(r[key]);result.push(r);}
   if(result.length===total)return result;
  }
  throw Error('bounded provider pagination exceeded');
 };
 const readD1=async id=>{
  const x=await read('/d1/database/'+id);
  check(x?.success===true&&x.result?.uuid===id,'exact D1 metadata differs from requested UUID');
  return x.result;
 };
 const basics=async()=>{
  const [workers,d1,objects,domains]=await Promise.all([
   all('/workers/workers','id',{order_by:'name',order:'asc'}),
   databaseIds?Promise.all(databaseIds.map(readD1)):all('/d1/database','uuid'),
   all('/workers/durable_objects/namespaces','id'),all('/workers/domains','id')]);
  return {workers,d1,objects,domains};
 };
 const s=await basics();
 if(!readActive)return {...s,completeInventory:databaseIds===undefined,completeBindings:false};
 const segment=x=>{check(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(x),'unrecognized Worker script name');return encodeURIComponent(x)};
 const ids=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
 const loadActive=async(w)=>{
  const path='/workers/scripts/'+segment(w.name);
  const x=await read(path+'/deployments',{page:1,per_page:1});
  check(x?.success===true&&Array.isArray(x.result?.deployments)&&x.result.deployments.length<=1,'unknown active deployment shape');
  if(!x.result.deployments.length){
   check(w.deployed_on===null,'Worker deployment missing despite provider timestamp');
   return {id:w.id,name:w.name,deploymentId:null,versions:[]};
  }
  const d=x.result.deployments[0];
  check(ids.test(d.id??'')&&Array.isArray(d.versions)&&d.versions.length>=1&&d.versions.length<=5&&
   d.versions.every(v=>Number.isFinite(v.percentage)&&v.percentage>0&&v.percentage<=100&&ids.test(v.version_id??''))&&
   d.versions.reduce((n,v)=>n+v.percentage,0)===100,'unverified Worker traffic assignments');
  const versions=await Promise.all(d.versions.map(async t=>{
   const v=await read(path+'/versions/'+t.version_id);
   check(v?.success===true&&v.result?.id===t.version_id&&Array.isArray(v.result.resources?.bindings),'active version bindings unavailable');
   return {versionId:t.version_id,trafficPercent:t.percentage,bindings:v.result.resources.bindings
    .map(b=>({name:b.name,type:b.type,id:b.id??null,databaseId:b.database_id??null,namespaceId:b.namespace_id??null,
      scriptName:b.script_name??null,service:b.service??null,dispatchNamespace:b.dispatch_namespace??null}))};
  }));
  return {id:w.id,name:w.name,deploymentId:d.id,versions};
 };
 const active=[];
 for(let i=0;i<s.workers.length;i+=5)active.push(...await Promise.all(s.workers.slice(i,i+5).map(loadActive)));
 const fingerprint=x=>JSON.stringify(Object.entries(x).map(([k,rs])=>[k,rs.map(r=>[r.id??r.uuid,r.name??r.hostname,
    r.updated_on??null,r.deployed_on??null,r.script??null]).map(a=>JSON.stringify(a)).sort()]));
 check(fingerprint(await basics())===fingerprint(s),'inventory changed while reading active bindings');
 return {...s,active,completeInventory:true,completeBindings:true};
}

// Independent provider GET settlement for the operations whose effects are
// observable by exact resource identity. An unknown create is not adopted
// by name, and a missing resource is never interpreted as an unapplied create.
export function bindCloudflareSettlement({request}){
 const check=(v,m)=>{if(!v)throw Error(m)};
 const names=new Set(['stageWorker','stageDatabase','disableIngress','disableExactIngress','deleteExactWorker','deleteExactD1']);
 const hex=/^[a-f0-9]{32}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
 check(typeof request==='function','authenticated Cloudflare transport missing');
 async function observe(op,result,context){
  const t=context?.transaction,p=t?.production,n=t?.intent;
  check(names.has(op?.port)&&op.transaction===t?.id&&t.owner==='CHATGPT'&&t.mode==='PROVIDER'&&t.attempts===1&&hex.test(p?.accountId??'')&&
   /^station-arena-isolated-[a-f0-9]{6,16}$/.test(n?.workerName??'')&&n.d1Name==='station-arena-synthetic-'+n.workerName.split('-').at(-1)&&n.transactionTag===t.id.toLowerCase()&&
   typeof context.account==='function'&&!context.signal?.aborted,'settlement scope or accounting unavailable');
  const wid=t.workerId??result?.workerId,did=t.d1Id??result?.d1Id;
  const settlingD1=op.port==='stageDatabase';
  // Verify a successful create by UUID. The account D1 list can fail during
  // its first read after creation. Its complete inventory remains mandatory for cleanup.
  if(settlingD1)check(uuid.test(did??'')&&uuid.test(p.d1Id??'')&&did!==p.d1Id&&result?.d1Id===did,
   'exact provider mutation effect not independently observed');
  const inventory=await readInventory({accountId:p.accountId,request,readActive:false,operationContext:context},
   settlingD1?[p.d1Id,did]:undefined);
  const w=inventory.workers.filter(x=>x.name===n.workerName),d=inventory.d1.filter(x=>x.name===n.d1Name);
  check((settlingD1||inventory.completeInventory===true)&&w.length<=1&&d.length<=1&&inventory.workers.some(x=>x.id===p.workerId)&&inventory.d1.some(x=>x.uuid===p.d1Id)&&inventory.objects.some(x=>x.id===p.doId),'independent inventory or production identity differs');
  const ownedWorker=hex.test(wid??'')&&wid!==p.workerId&&w.length===1&&w[0].id===wid&&Array.isArray(w[0].tags)&&w[0].tags.includes(n.transactionTag);
  const closed=ownedWorker&&w[0].subdomain?.enabled===false&&w[0].subdomain?.previews_enabled===false&&inventory.domains.every(x=>x.service!==n.workerName);
  let applied=false;
  switch(op.port){
   case 'stageWorker': applied=closed&&result?.workerId===wid&&Number.isSafeInteger(t.startedAt)&&Date.parse(w[0].created_on)>=t.startedAt;break;
   case 'stageDatabase': applied=closed&&d.length===1&&d[0].uuid===did&&Number.isSafeInteger(t.startedAt)&&Date.parse(d[0].created_at)>=t.startedAt;break;
   case 'disableIngress':case 'disableExactIngress':{
    if(!closed)break;
    context.account('cloudflareApi');
    const x=await request({method:'GET',path:'/accounts/'+p.accountId+'/workers/scripts/'+n.workerName+'/subdomain'},context);
    applied=x?.success===true&&x.result?.enabled===false&&x.result?.previews_enabled===false;break;
   }
   case 'deleteExactWorker':applied=hex.test(t.workerId??'')&&t.workerId!==p.workerId&&w.length===0&&inventory.workers.every(x=>x.id!==t.workerId)&&inventory.objects.every(x=>x.script!==n.workerName&&x.id!==t.doId);break;
   case 'deleteExactD1':applied=uuid.test(t.d1Id??'')&&t.d1Id!==p.d1Id&&d.length===0&&inventory.d1.every(x=>x.uuid!==t.d1Id)&&w.length===0;break;
  }
  check(applied,'exact provider mutation effect not independently observed');
  return {transaction:t.id,operationId:op.operationId,independent:true,settled:true,outcome:'APPLIED',
   ...(op.port==='stageWorker'?{allocationReceipt:{workerId:wid}}:op.port==='stageDatabase'?{allocationReceipt:{d1Id:did}}:{})};
 }
 return Object.freeze({supports:port=>names.has(port),verifyMutation:observe,
  reconcilePending:(op,context)=>observe(op,{workerId:context.transaction.workerId,d1Id:context.transaction.d1Id},context)});
}

// Audit logs identify a candidate ID only. The existing provider settlement
// and direct reads independently establish its current identity and isolation.
export function bindAllocationRecovery({request,auditRequest=request,clock=Date.now}){
 const settlement=bindCloudflareSettlement({request});
 const hex=/^[a-f0-9]{32}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
 const check=(v,m)=>{if(!v)throw Error(m)};
 return async function recoverAllocation(t,op,context){
  const recovery=t.budget?.operationalPlan?.recovery,worker=op.port==='stageWorker';
  const limit=Math.min(context.deadlineMs,t.authorizedUntil,t.cleanupDeadline);
  const scope=()=>check(clock()<limit&&!context.signal?.aborted,'allocation recovery deadline exceeded');
  check(recovery?.kind==='local-primary'&&recovery.transaction===t.id&&hex.test(recovery.cloudflareActorId??'')&&
   op.transaction===t.id&&op.state==='INTENT'&&op.lane==='normal'&&
   (worker&&op.phase==='CLAIMED'||op.port==='stageDatabase'&&op.phase==='WORKER_BOUND'&&hex.test(t.workerId??''))&&
   Number.isSafeInteger(t.startedAt)&&Number.isSafeInteger(context.stoppedAt)&&
   context.stoppedAt>=t.startedAt&&context.stoppedAt<=clock()&&typeof context.account==='function','invalid allocation audit scope');
  scope();
  const account=t.production.accountId,prefix='/accounts/'+account;
  const path=worker?'/workers/workers':'/d1/database';
  const name=worker?t.intent.workerName:t.intent.d1Name;
  context.account('cloudflareApi');
  const audit=await auditRequest({method:'GET',path:prefix+'/logs/audit',query:{
   since:new Date(t.startedAt).toISOString(),before:new Date(context.stoppedAt+1).toISOString(),raw_method:'POST',
   raw_uri:prefix+path,limit:100,
  }},context);
  scope();
  check(audit?.success===true&&Array.isArray(audit.result)&&audit.result.length<100&&!audit.result_info?.cursor,
   'allocation audit inventory incomplete');
  const candidates=audit.result.filter(entry=>entry.account?.id===account&&entry.raw?.uri===prefix+path&&
   entry.raw.method==='POST'&&entry.resource?.request?.name===name&&entry.action?.type==='create'&&entry.action.result==='success');
  check(candidates.length===1,'allocation audit result missing or ambiguous');
  const event=candidates[0],when=Date.parse(event.action.time);
  check(event.actor?.id===recovery.cloudflareActorId&&when>=t.startedAt&&when<=context.stoppedAt&&uuid.test(event.id??'')&&
   [200,201].includes(event.raw.status_code),'allocation audit actor, time or receipt differs');
  const response=event.resource.response;
  const id=worker?response?.id:response?.uuid,key=worker?'workerId':'d1Id';
  check((worker?hex:uuid).test(id??'')&&id!==t.production[key]&&response.name===name&&
   (event.resource.id==null||event.resource.id===id),'allocation audit exact resource identity differs');
  const stageWorkerId=worker?id:t.workerId;
  check(stageWorkerId!==t.production.workerId,'allocation audit overlaps production Worker');
  const read=async path=>{
   scope();context.account('cloudflareApi');
   const result=await request({method:'GET',path:prefix+path},context);
   scope();check(result?.success===true&&result.result,'allocation exact provider readback unavailable');
   return result.result;
  };
  const [metadata,ingress,routes]=await Promise.all([
   read('/workers/workers/'+stageWorkerId),read('/workers/scripts/'+t.intent.workerName+'/subdomain'),
   readWorkerRoutes({accountId:account,request,operationContext:context}),
  ]);
  check(metadata.id===stageWorkerId&&metadata.name===t.intent.workerName&&
   metadata.tags?.includes(t.intent.transactionTag)&&metadata.deployed_on===null&&
   metadata.subdomain?.enabled===false&&metadata.subdomain?.previews_enabled===false&&
   ingress.enabled===false&&ingress.previews_enabled===false&&routes.every(r=>r.script!==t.intent.workerName),
   'allocation owner, tag, or ingress differs');
  const proof=await settlement.verifyMutation(op,{[key]:id},{...context,transaction:t});
  scope();
  return {...proof,auditEventId:event.id};
 };
}

// Existing allocation operations. All sends use the reserved operation
// context. Allocation is never retried, adopted by name or opened publicly.
export function bindCloudflareAllocation({request,clock=Date.now}){
 const check=(v,m)=>{if(!v)throw Error(m)};
 const hex=/^[a-f0-9]{32}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
 check(typeof request==='function'&&typeof clock==='function','allocation transport unavailable');
 function scope(t,c){
  const n=t?.intent,p=t?.production;
  check(/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/.test(t?.id??'')&&t.owner==='CHATGPT'&&t.mode==='PROVIDER'&&t.attempts===1&&
   hex.test(p?.accountId??'')&&hex.test(p?.workerId??'')&&uuid.test(p?.d1Id??'')&&hex.test(p?.doId??'')&&
   /^station-arena-isolated-[a-f0-9]{6,16}$/.test(n?.workerName??'')&&n.d1Name==='station-arena-synthetic-'+n.workerName.split('-').at(-1)&&
   n.origin==='https://'+n.workerName+'.kostasfoskolakis19.workers.dev'&&n.transactionTag===t.id.toLowerCase()&&
   Number.isSafeInteger(t.startedAt)&&t.startedAt<=clock()&&Number.isSafeInteger(c?.deadlineMs)&&
   clock()<Math.min(c.deadlineMs,t.authorizedUntil,t.cleanupDeadline)&&typeof c.account==='function'&&
   /^[a-f0-9]{64}$/.test(c.operationId??'')&&c.signal instanceof AbortSignal&&!c.signal.aborted,'unclaimed or unreserved allocation');
  return '/accounts/'+p.accountId;
 }
 async function inventory(t,c){
  scope(t,c);const x=await readCloudflareInventory({accountId:t.production.accountId,request,readActive:false,operationContext:c});
  check(x.completeInventory&&x.workers.some(w=>w.id===t.production.workerId)&&x.d1.some(d=>d.uuid===t.production.d1Id)&&
   x.objects.some(o=>o.id===t.production.doId)&&x.domains.every(d=>d.service!==t.intent.workerName),'allocation baseline or ingress inventory differs');
  const routes=await readWorkerRoutes({accountId:t.production.accountId,request,operationContext:c});
  check(routes.every(r=>r.script!==t.intent.workerName),'unexpected allocation zone route');
  return x;
 }
 const matches=(t,x)=>({w:x.workers.filter(w=>w.name===t.intent.workerName),d:x.d1.filter(d=>d.name===t.intent.d1Name),o:x.objects.filter(o=>o.script===t.intent.workerName)});
 function owned(t,w,id){
  return hex.test(id??'')&&id!==t.production.workerId&&w?.id===id&&w.name===t.intent.workerName&&
   w.tags?.includes(t.intent.transactionTag)&&Date.parse(w.created_on)>=t.startedAt&&w.deployed_on===null&&
   w.subdomain?.enabled===false&&w.subdomain?.previews_enabled===false;
 }
 async function send(t,c,path,body){
  const prefix=scope(t,c);c.account('cloudflareApi');
  const r=await request({method:'POST',path:prefix+path,body},c);
  check(r?.success===true&&r.result&&!c.signal.aborted&&clock()<c.deadlineMs,'allocation response unverified');
  return r.result;
 }
 async function stageWorker(t,c){
  check(t?.phase==='CLAIMED'&&t.workerId==null&&t.d1Id==null&&t.doId==null,'unexpected Worker allocation phase');
  const {w,d,o}=matches(t,await inventory(t,c));check(w.length===0&&d.length===0&&o.length===0,'allocation name already exists');
  const r=await send(t,c,'/workers/workers',{name:t.intent.workerName,tags:[t.intent.transactionTag],subdomain:{enabled:false,previews_enabled:false},logpush:false,observability:{enabled:false}});
  check(owned(t,r,r.id),'Worker create response differs from allocation intent');
  return {workerId:r.id};
 }
 async function stageDatabase(t,c){
  check(t?.phase==='WORKER_BOUND'&&hex.test(t.workerId??'')&&t.d1Id==null&&t.doId==null,'unexpected D1 allocation phase');
  const {w,d,o}=matches(t,await inventory(t,c));check(w.length===1&&owned(t,w[0],t.workerId)&&d.length===0&&o.length===0,'D1 allocation baseline differs');
  const r=await send(t,c,'/d1/database',{name:t.intent.d1Name});
  check(uuid.test(r.uuid??'')&&r.uuid!==t.production.d1Id&&r.name===t.intent.d1Name&&Date.parse(r.created_at)>=t.startedAt,'D1 create response differs from allocation intent');
  return {d1Id:r.uuid};
 }
 async function observeAllocated(t,c,receipt){
  check(['CLAIMED','WORKER_BOUND'].includes(t?.phase)&&receipt&&hex.test(receipt.workerId??''),'verified durable allocation receipt required');
  const {w,d,o}=matches(t,await inventory(t,c));
  check(w.length===1&&owned(t,w[0],receipt.workerId)&&(!t.workerId||t.workerId===receipt.workerId)&&o.length===0,'allocated Worker identity differs');
  const needsD1=t.phase==='WORKER_BOUND';
  check(needsD1?d.length===1&&uuid.test(receipt.d1Id??'')&&receipt.d1Id!==t.production.d1Id&&d[0].uuid===receipt.d1Id&&Date.parse(d[0].created_at)>=t.startedAt:d.length===0,'allocated D1 identity differs');
  return {transaction:t.id,accountId:t.production.accountId,workerName:t.intent.workerName,workerTag:t.intent.transactionTag,workerId:receipt.workerId,
   ...(needsD1?{d1Id:receipt.d1Id,d1Name:t.intent.d1Name,syntheticOnly:true}:{}),hostnameEnabled:false,previewsEnabled:false,noOtherIngress:true};
 }
 return Object.freeze({stageWorker,stageDatabase,observeAllocated});
}

// Account-filtered zone inventory is necessary to distinguish a workers.dev
// closure from a Worker that remains reachable through a zone route.
export async function readWorkerRoutes({accountId,request,operationContext}){
 const check=(v,m)=>{if(!v)throw Error(m)};
 check(/^[a-f0-9]{32}$/.test(accountId??'')&&typeof request==='function'&&typeof operationContext?.account==='function','route inventory unavailable');
 const read=(path,query)=>{check(!operationContext.signal?.aborted,'route inventory cancelled');operationContext.account('cloudflareApi');return request({method:'GET',path,...(query?{query}:{})},operationContext)};
 const zones=[],ids=new Set();let total;
 for(let page=1;page<=150;page++){
  const x=await read('/zones',{'account.id':accountId,page,per_page:50}),r=x?.result,p=x?.result_info;
  check(x?.success===true&&Array.isArray(r)&&p?.page===page&&p.per_page===50&&p.count===r.length&&Number.isSafeInteger(p.total_count)&&p.total_count>=0&&
   (total===undefined||p.total_count===total)&&r.length===Math.min(50,p.total_count-zones.length),'incomplete account zone inventory');
  total=p.total_count;
  for(const z of r){check(/^[a-f0-9]{32}$/.test(z.id??'')&&z.account?.id===accountId&&!ids.has(z.id),'foreign or repeated zone');ids.add(z.id);zones.push(z.id);}
  if(zones.length===total)break;
 }
 check(zones.length===total,'bounded zone inventory exceeded');
 const routes=[];
 for(const id of zones){
  const x=await read('/zones/'+id+'/workers/routes'),r=x?.result;
  check(x?.success===true&&Array.isArray(r)&&(!x.result_info||x.result_info.total_count===r.length)&&new Set(r.map(v=>v.id)).size===r.length&&
   r.every(v=>/^[a-f0-9]{32}$/.test(v.id??'')&&typeof v.pattern==='string'&&(v.script==null||typeof v.script==='string')),'incomplete Worker route inventory');
  routes.push(...r.map(v=>({id:v.id,script:v.script??null})));
 }
 return routes;
}

// Raw ports consumed only through the existing exact-cleanup coordinator and
// bounded mutation journal. A name match alone never authorizes a deletion.
export function bindCloudflareCleanup({request,fetcher,clock=Date.now}){
 const check=(v,m)=>{if(!v)throw Error(m)};
 const hex=/^[a-f0-9]{32}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
 check(typeof request==='function'&&typeof fetcher==='function','cleanup transports unavailable');
 function scope(t,c){
  const n=t?.intent,p=t?.production;
  check(t?.phase==='CLEANUP_PENDING'&&t.owner==='CHATGPT'&&t.mode==='PROVIDER'&&t.attempts===1&&/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/.test(t.id??'')&&
   hex.test(p?.accountId??'')&&hex.test(p?.workerId??'')&&uuid.test(p?.d1Id??'')&&hex.test(p?.doId??'')&&
   /^station-arena-isolated-[a-f0-9]{6,16}$/.test(n?.workerName??'')&&n.d1Name==='station-arena-synthetic-'+n.workerName.split('-').at(-1)&&
   n.origin==='https://'+n.workerName+'.kostasfoskolakis19.workers.dev'&&n.transactionTag===t.id.toLowerCase()&&
   (t.workerId==null||hex.test(t.workerId)&&t.workerId!==p.workerId)&&(t.d1Id==null||uuid.test(t.d1Id)&&t.d1Id!==p.d1Id)&&
   (t.doId==null||hex.test(t.doId)&&t.doId!==p.doId)&&Number.isSafeInteger(t.startedAt)&&
   Number.isSafeInteger(c?.deadlineMs)&&clock()<Math.min(c.deadlineMs,t.cleanupDeadline,t.authorizedUntil)&&
   typeof c.account==='function'&&/^[a-f0-9]{64}$/.test(c.operationId??'')&&c.signal instanceof AbortSignal&&!c.signal.aborted,'foreign, unreserved or expired cleanup operation');
  return '/accounts/'+p.accountId;
 }
 async function send(t,c,method,path,body){
  const prefix=scope(t,c);c.account('cloudflareApi');
  const r=await request({method,path:prefix+path,...(body===undefined?{}:{body})},c);
  check(r?.success===true&&!c.signal.aborted&&clock()<c.deadlineMs,'provider cleanup response unavailable');
  return r.result;
 }
 async function inventory(t,c){
  scope(t,c);
  const x=await readCloudflareInventory({accountId:t.production.accountId,request,readActive:true,operationContext:c});
  const routes=await readWorkerRoutes({accountId:t.production.accountId,request,operationContext:c});
  const p=t.production,n=t.intent,klass='StationArenaRoomEvents';
  check(x.completeInventory&&x.completeBindings,'complete active reference inventory unavailable');
  const pa=x.active.filter(w=>w.id===p.workerId);
  check(pa.length===1&&pa[0].versions.length===1&&pa[0].versions[0].trafficPercent===100&&x.d1.some(d=>d.uuid===p.d1Id)&&x.objects.some(o=>o.id===p.doId),'production identity unavailable');
  const pv=pa[0].versions[0],db=pv.bindings.filter(b=>b.name==='DB'&&b.type==='d1'),obj=pv.bindings.filter(b=>b.name==='ROOM_EVENTS'&&b.type==='durable_object_namespace');
  check(db.length===1&&(db[0].databaseId??db[0].id)===p.d1Id&&obj.length===1&&(obj[0].namespaceId??obj[0].id)===p.doId,'production active bindings differ');
  const production={workerId:pa[0].id,d1Id:p.d1Id,doId:p.doId,versionId:pv.versionId,deploymentId:pa[0].deploymentId,trafficPct:pv.trafficPercent};
  const ws=x.workers.filter(w=>w.name===n.workerName||w.id===t.workerId),ds=x.d1.filter(d=>d.name===n.d1Name||d.uuid===t.d1Id),os=x.objects.filter(o=>o.script===n.workerName||o.id===t.doId);
  const unboundResources=[],foreignReferences=[];
  const w=ws.length===1&&ws[0].id===t.workerId&&ws[0].name===n.workerName&&ws[0].tags?.includes(n.transactionTag)&&Date.parse(ws[0].created_on)>=t.startedAt?ws[0]:null;
  const d=ds.length===1&&ds[0].uuid===t.d1Id&&ds[0].name===n.d1Name&&Date.parse(ds[0].created_at)>=t.startedAt?ds[0]:null;
  const o=os.length===1&&os[0].id===t.doId&&os[0].script===n.workerName&&os[0].class===klass&&os[0].use_sqlite===true&&w?os[0]:null;
  if(ws.length&&!w)unboundResources.push('WORKER');
  if(ds.length&&!d)unboundResources.push('D1');
  if(os.length&&!o)unboundResources.push('DO');
  for(const a of x.active.filter(v=>v.id!==t.workerId))for(const v of a.versions)for(const b of v.bindings){
   if((t.d1Id&&[b.databaseId,b.id].includes(t.d1Id))||(t.doId&&[b.namespaceId,b.id].includes(t.doId))||
    [b.scriptName,b.service].includes(n.workerName)||(t.workerId&&b.id===t.workerId))foreignReferences.push('ACTIVE_BINDING');
  }
  const routeCount=routes.filter(r=>r.script===n.workerName).length,domainCount=x.domains.filter(r=>r.service===n.workerName).length;
  if(routeCount||domainCount)foreignReferences.push('EXTERNAL_INGRESS');
  let worker=null;
  if(w){
   const meta=await send(t,c,'GET','/workers/workers/'+w.id),ref=meta?.references;
   check(meta?.id===w.id&&meta.name===n.workerName&&meta.tags?.includes(n.transactionTag)&&
    ['workers','domains','dispatch_namespace_outbounds','durable_objects','queues'].every(k=>Array.isArray(ref?.[k])),'exact Worker dependency metadata unavailable');
   if(ref.workers.some(v=>v.id!==w.id)||ref.domains.length||ref.dispatch_namespace_outbounds.length||ref.queues.length||
    ref.durable_objects.some(v=>v.worker_id!==w.id||v.namespace_id!==t.doId))foreignReferences.push('PROVIDER_DEPENDENCY');
   const ingress=await send(t,c,'GET','/workers/scripts/'+n.workerName+'/subdomain');
   check(typeof ingress?.enabled==='boolean'&&typeof ingress.previews_enabled==='boolean'&&meta.subdomain?.enabled===ingress.enabled&&meta.subdomain?.previews_enabled===ingress.previews_enabled,'cleanup ingress observations differ');
   worker={id:w.id,name:w.name,tag:n.transactionTag,ingressEnabled:ingress.enabled,aliasesEnabled:ingress.previews_enabled,routesCount:routeCount+domainCount};
  }
  return {complete:true,accountId:p.accountId,production,worker,d1:d?{id:d.uuid,name:d.name}:null,
   do:o?{id:o.id,workerId:w.id,className:klass}:null,foreignReferences,unboundResources};
 }
 function exactTarget(t,x,kind){
  const n=t.intent;
  check(x?.accountId===t.production.accountId&&(kind==='worker'?x.id===t.workerId&&hex.test(x.id??'')&&x.name===n.workerName&&x.tag===n.transactionTag:
   x.id===t.d1Id&&uuid.test(x.id??'')&&x.name===n.d1Name),'cleanup target is not the exact recorded resource');
 }
 const unchanged=(t,r)=>['workerId','d1Id','doId','versionId','deploymentId'].every(k=>r.production[k]===t.production[k])&&r.production.trafficPct===100;
 const noRefs=r=>r.foreignReferences.length===0&&r.unboundResources.length===0;
 const closed=r=>r.worker===null||r.worker.ingressEnabled===false&&r.worker.aliasesEnabled===false&&r.worker.routesCount===0;
 async function readCleanupInventory(t,x,c){
  check(x?.transaction===t.id&&x.accountId===t.production.accountId&&x.cleanupDeadlineMs===t.cleanupDeadline&&x.staging?.hostname===t.intent.origin&&
   (x.staging.worker?.id??null)===(t.workerId??null)&&(x.staging.d1?.id??null)===(t.d1Id??null)&&(x.staging.do?.id??null)===(t.doId??null),'cleanup journal context differs');
  return inventory(t,c);
 }
 async function probeIngress(t,hostname,c){
  check(hostname===t.intent.origin,'foreign ingress probe target');
  const r=await inventory(t,c);check(closed(r)&&noRefs(r)&&unchanged(t,r),'ingress denial prerequisites unavailable');
  c.account('workerHttp');const q=await fetcher(hostname+'/',{method:'GET',redirect:'error',cache:'no-store',signal:c.signal},c);
  check([403,404].includes(q?.status)&&q.url===hostname+'/'&&q.redirected===false&&typeof q.headers?.get('cf-ray')==='string'&&q.headers.get('cf-ray').length>0&&!c.signal.aborted&&clock()<c.deadlineMs,'independent edge denial unavailable');
  return {hostname,status:q.status,providerDenial:true};
 }
 async function disableExactIngress(t,x,c){
  exactTarget(t,x,'worker');const r=await inventory(t,c);
  check(r.worker?.id===x.id&&r.worker.routesCount===0&&unchanged(t,r)&&noRefs(r),'exact ingress closure preconditions differ');
  await send(t,c,'POST','/workers/scripts/'+x.name+'/subdomain',{enabled:false,previews_enabled:false});
  return {workerId:x.id};
 }
 async function deleteExactWorker(t,x,c){
  exactTarget(t,x,'worker');const r=await inventory(t,c);
  check(r.worker?.id===x.id&&closed(r)&&noRefs(r)&&unchanged(t,r),'exact Worker deletion preconditions differ');
  await send(t,c,'DELETE','/workers/workers/'+x.id);
  return {workerId:x.id};
 }
 async function deleteExactD1(t,x,c){
  exactTarget(t,x,'d1');const r=await inventory(t,c);
  check(r.worker===null&&r.do===null&&r.d1?.id===x.id&&closed(r)&&noRefs(r)&&unchanged(t,r),'exact D1 deletion preconditions differ');
  await send(t,c,'DELETE','/d1/database/'+x.id);
  return {d1Id:x.id};
 }
 return Object.freeze({readCleanupInventory,probeIngress,disableExactIngress,deleteExactWorker,deleteExactD1});
}


// A probe series already has a freshly observed complete isolated baseline.
// Re-read mutable exact identities, ingress and current deployment for each
// operation; reuse only the version's immutable binding evidence. Full
// inventories still bracket each series and remain mandatory for cleanup.
export async function readPinnedProbeTarget({transaction:t,baseline:b,request,operationContext:c,clock=Date.now}){
 const check=(v,m)=>{if(!v)throw Error(m)};
 const hex=/^[a-f0-9]{32}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
 const p=t?.production,n=t?.intent;
 check(t?.mode==='PROVIDER'&&t.owner==='CHATGPT'&&t.attempts===1&&/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/.test(t.id??'')&&
  hex.test(p?.accountId??'')&&hex.test(t.workerId??'')&&uuid.test(t.d1Id??'')&&hex.test(t.doId??'')&&
  t.workerId!==p.workerId&&t.d1Id!==p.d1Id&&t.doId!==p.doId&&
  /^station-arena-isolated-[a-f0-9]{6,16}$/.test(n?.workerName??'')&&n.d1Name==='station-arena-synthetic-'+n.workerName.split('-').at(-1)&&
  n.origin==='https://'+n.workerName+'.kostasfoskolakis19.workers.dev'&&n.transactionTag===t.id.toLowerCase()&&
  b?.transaction===t.id&&b.phase===t.phase&&b.workerId===t.workerId&&b.d1Id===t.d1Id&&b.doId===t.doId&&
  b.accountId===p.accountId&&uuid.test(b.versionId??'')&&uuid.test(b.deploymentId??'')&&Number.isSafeInteger(t.startedAt)&&
  Number.isSafeInteger(c?.deadlineMs)&&clock()<Math.min(c.deadlineMs,t.authorizedUntil,t.cleanupDeadline,t.exposureEndsAt)&&
  typeof c.account==='function'&&!c.signal?.aborted&&typeof request==='function','pinned probe identity or deadline differs');
 const get=async path=>{
  check(!c.signal?.aborted&&clock()<Math.min(c.deadlineMs,t.authorizedUntil,t.cleanupDeadline,t.exposureEndsAt),'pinned probe expired');
  c.account('cloudflareApi');
  const r=await request({method:'GET',path:'/accounts/'+p.accountId+path},c);
  check(r?.success===true&&r.result,'targeted provider read unavailable');return r.result;
 };
 // Do not cache these mutable observations or use a name as the D1 target.
 const w=await get('/workers/workers/'+t.workerId);
 check(w.id===t.workerId&&w.name===n.workerName&&w.tags?.includes(n.transactionTag)&&Date.parse(w.created_on)>=t.startedAt&&
  w.subdomain?.enabled===true&&w.subdomain?.previews_enabled===false&&Array.isArray(w.references?.domains)&&w.references.domains.length===0,
  'targeted Worker ownership or ingress changed');
 const d=await get('/d1/database/'+t.d1Id);
 check(d.uuid===t.d1Id&&d.name===n.d1Name&&Date.parse(d.created_at)>=t.startedAt,'targeted D1 identity changed');
 const script='/workers/scripts/'+n.workerName;
 const ingress=await get(script+'/subdomain');
 check(ingress.enabled===true&&ingress.previews_enabled===false,'targeted ingress changed');
 const active=await get(script+'/deployments'),z=active.deployments?.[0];
 check(z?.id===b.deploymentId&&z.versions?.length===1&&z.versions[0].version_id===b.versionId&&z.versions[0].percentage===100,
  'targeted active deployment changed');
 check(!c.signal?.aborted&&clock()<Math.min(c.deadlineMs,t.authorizedUntil,t.cleanupDeadline,t.exposureEndsAt),'pinned probe expired');
 return {versionId:b.versionId,deploymentId:b.deploymentId,doId:b.doId};
}
