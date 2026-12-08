// Direct binding for the existing Cloudflare connector's authenticated manifest
// request plus the provider-issued, upload-only bearer. The callback never logs
// requests, asset bytes, upload authorization or the completion bearer.
export async function uploadExactAssetBuckets({transaction:t,target,files,expectedDigests,request,fetchAsset,readOwner,clock=Date.now,operationContext}){
 const check=(v,m)=>{if(!v)throw Error(m)};
 const hex=/^[a-f0-9]{32}$/;
 const jwt=/^[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,8192}\.[A-Za-z0-9_-]{1,2048}$/;
 const aud=/^station-arena-isolated-[a-f0-9]{6,16}$/;
 const phase=new Set(['D1_BOUND','INGRESS_DISABLED','ROLLBACK_VERIFIED']);
 check(t?.owner==='CHATGPT'&&t?.mode==='PROVIDER'&&t.attempts===1&&phase.has(t.phase)&&
  typeof t.id==='string'&&/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/.test(t.id)&&t.workerId===target?.workerId&&
  aud.test(target?.name??'')&&target.name===t.intent?.workerName&&hex.test(target.workerId??'')&&
  hex.test(target.accountId??'')&&target.accountId===t.production?.accountId&&t.workerId!==t.production?.workerId&&
  Array.isArray(files)&&files.length===9&&Object.keys(expectedDigests??{}).length===9&&
  [request,fetchAsset,readOwner].every(x=>typeof x==='function'),'not the claimed isolated upload');
 check(typeof operationContext?.account==='function'&&!operationContext.signal?.aborted,'asset transport accounting required');
 const charge=()=>{check(!operationContext.signal?.aborted,'asset transport context closed');operationContext.account('cloudflareApi');};
 const now=()=>check(clock()+10000<Math.min(t.cleanupDeadline,t.authorizedUntil,t.exposureEndsAt??Infinity),'insufficient isolated upload time');
 const proof=async()=>{
  now();
  const o=await readOwner(operationContext);
  check(o?.id===target.workerId&&o.accountId===target.accountId&&o.name===target.name&&
   o.tag===t.intent.transactionTag&&t.intent.transactionTag===t.id.toLowerCase()&&
   o.hostEnabled===false&&o.previewsEnabled===false&&o.otherIngressCount===0&&o.claimRevision===t.revision,'staging still private ownership could not be verified');
 };
 const sha=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
 check(await sha(new TextEncoder().encode(JSON.stringify(Object.entries(expectedDigests).sort())))===
  'e88a89642d7a35a96f09b295683ba61a49880fa4d4f3c52d38243c0cf7bcdd40','unrecognized frozen assets manifest');
 const entries=new Map(),filePaths=new Set(),manifest={};
 for(const f of files){
  check(/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+$/.test(f?.path??'')&&!f.path.split('/').includes('..')&&f.path!=='/_headers'&&
   typeof f.base64==='string'&&/^[A-Za-z0-9+/]*={0,2}$/.test(f.base64)&&f.base64.length<=600000&&
   /^(text\/(?:html|css|javascript)|application\/(?:javascript|manifest\+json)|image\/png)$/.test(f.mime??''),'unapproved assets input');
  const digestKey=f.path==='/index.html'?'/':f.path;
  check(!filePaths.has(digestKey)&&Object.hasOwn(expectedDigests,digestKey),'unexpected or duplicate asset path');
  filePaths.add(digestKey);
  const bytes=Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0));
  const contentDigest=await sha(bytes);
  check(contentDigest===expectedDigests[digestKey],'serving asset differs from the frozen pair');
  const extension=f.path.split('.').at(-1);
  const cloudHash=(await sha(new TextEncoder().encode(f.base64+extension))).slice(0,32);
  check(!entries.has(cloudHash),'unverified duplicate Cloudflare asset hash');
  manifest[f.path]={hash:cloudHash,size:bytes.length};
  entries.set(cloudHash,f);
 }
 await proof();
 const base='/accounts/'+target.accountId+'/workers';
 charge();
 const session=await request({method:'POST',path:base+'/scripts/'+target.name+'/assets-upload-session',body:{manifest}},operationContext);
 const b=session?.result;
 check(session?.success===true&&jwt.test(b?.jwt??'')&&Array.isArray(b.buckets)&&b.buckets.length<=files.length&&
  b.buckets.every(x=>Array.isArray(x)&&x.length>0&&x.every(k=>entries.has(k)))&&
  new Set(b.buckets.flat()).size===b.buckets.flat().length,'provider upload session returned an unknown asset or bearer');
 // The provider may already have every hash; in that documented case the
 // session's JWT is the completion bearer and nothing is uploaded twice.
 let completionJwt=b.buckets.length===0?b.jwt:null;
 for(let i=0;i<b.buckets.length;i++){
  await proof();
  const body=new FormData();
  for(const key of b.buckets[i]){
   const f=entries.get(key);
   body.append(key,new Blob([f.base64],{type:f.mime}),key);
  }
  const url='https://api.cloudflare.com/client/v4'+base+'/assets/upload?base64=true';
  charge();
  const r=await fetchAsset(url,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+b.jwt},body},operationContext);
  const final=i===b.buckets.length-1;
  check(r?.redirected===false&&r.url===url&&r.status===(final?201:202),'provider asset batch transport failed; do not retry an uncertain upload');
  const data=await r.json();
  check(data?.success===true,'provider asset batch rejected');
  if(final)completionJwt=data?.result?.jwt;
 }
 check(jwt.test(completionJwt??''),'asset completion receipt unavailable');
 return {workerId:target.workerId,completionJwt};
}
