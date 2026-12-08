// The same read-only implementation can execute behind Cloudflare's existing
// authenticated executor. No API credentials, account IDs or resource IDs live here.
export async function readCloudflareInventory({accountId,request,pageSize=30,readActive=true,operationContext}){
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
 const basics=async()=>{
  const [workers,d1,objects,domains]=await Promise.all([
   all('/workers/workers','id',{order_by:'name',order:'asc'}),
   all('/d1/database','uuid'),all('/workers/durable_objects/namespaces','id'),all('/workers/domains','id')]);
  return {workers,d1,objects,domains};
 };
 const s=await basics();
 if(!readActive)return {...s,completeInventory:true,completeBindings:false};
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
  const inventory=await readCloudflareInventory({accountId:p.accountId,request,readActive:false,operationContext:context});
  const w=inventory.workers.filter(x=>x.name===n.workerName),d=inventory.d1.filter(x=>x.name===n.d1Name);
  check(inventory.completeInventory===true&&w.length<=1&&d.length<=1&&inventory.workers.some(x=>x.id===p.workerId)&&inventory.d1.some(x=>x.uuid===p.d1Id)&&inventory.objects.some(x=>x.id===p.doId),'independent inventory or production identity differs');
  const wid=t.workerId??result?.workerId,did=t.d1Id??result?.d1Id;
  const ownedWorker=hex.test(wid??'')&&wid!==p.workerId&&w.length===1&&w[0].id===wid&&Array.isArray(w[0].tags)&&w[0].tags.includes(n.transactionTag);
  const closed=ownedWorker&&w[0].subdomain?.enabled===false&&w[0].subdomain?.previews_enabled===false&&inventory.domains.every(x=>x.service!==n.workerName);
  let applied=false;
  switch(op.port){
   case 'stageWorker': applied=closed&&result?.workerId===wid&&Number.isSafeInteger(t.startedAt)&&Date.parse(w[0].created_on)>=t.startedAt;break;
   case 'stageDatabase': applied=ownedWorker&&uuid.test(did??'')&&did!==p.d1Id&&d.length===1&&d[0].uuid===did&&result?.d1Id===did&&Number.isSafeInteger(t.startedAt)&&Date.parse(d[0].created_at)>=t.startedAt;break;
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
  return {transaction:t.id,operationId:op.operationId,independent:true,settled:true,outcome:'APPLIED'};
 }
 return Object.freeze({supports:port=>names.has(port),verifyMutation:observe,
  reconcilePending:(op,context)=>observe(op,{workerId:context.transaction.workerId,d1Id:context.transaction.d1Id},context)});
}
