// Explicitly opt-in, no IDs, headers, IPs, raw URL, payloads or exception text.
export function routeClass(path){
 if(path==='/api/health')return 'health';
 if(path.startsWith('/api/v8/arena-invitations'))return 'invitations';
 if(path.startsWith('/api/v8/arena-lobbies')||path.startsWith('/api/rooms'))return 'arena';
 if(path.startsWith('/api/recovery')||path.startsWith('/api/register')||path==='/api/login'||path==='/api/logout')return 'identity';
 if(path.startsWith('/api/'))return 'api';
 return 'assets';
}
export function createTelemetry({now=Date.now,random=Math.random,write=record=>console.log(JSON.stringify(record))}={}){
 let minute=-1,count=0;
 return function observe(path,status,elapsed){
  const bucket=Math.floor(now()/60000);
  if(bucket!==minute){minute=bucket;count=0}
  const rate=status>=500?1:status===429?0.25:elapsed>=1000?0.0625:0;
  if(count>=12||!rate||random()>=rate)return;
  count++;
  // Per-isolate bound, not an account-wide quota guarantee.
  try{write({event:'sa.reliability',route:routeClass(path),status,latencyMs:Math.max(0,Math.min(60000,Math.round(elapsed)))})}catch{}
 };
}
const observe=createTelemetry();
export function observedGateway(gateway){
 return {async fetch(request,env,ctx){
  const started=Date.now();let status=500;
  try{const r=await gateway.fetch(request,env,ctx);status=r.status;return r;}
  finally{if(env?.SA_RELIABILITY_TELEMETRY==='1')observe(new URL(request.url).pathname,status,Date.now()-started);}
 }};
}
