const limits={minimumClients:25,durationMs:600000,p95Ms:2000,maximumGapMs:1000,minimumLatencySamples:25};
const finite=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const percentile=(xs,p)=>xs[Math.ceil(xs.length*p)-1];
export function latencyStats(values){
 if(!Array.isArray(values)||!values.length||values.some(x=>!finite(x)))return null;
 const x=values.slice().sort((x,y)=>x-y);
 return {n:x.length,p50Ms:percentile(x,.5),p95Ms:percentile(x,.95),p99Ms:percentile(x,.99),maxMs:x.at(-1)};
}
// Times are recorded on one monotonic runner clock. Every observation of a
// socket loss is sticky even if monitoring subsequently sees all 25 online.
export function evaluate(e,{fixture=false}={}){
 const fail=new Set(),mark=(ok,key)=>{if(!ok)fail.add(key)};
 const {minimumClients,durationMs,p95Ms,maximumGapMs,minimumLatencySamples}=limits;
 const xs=e?.clients??[], samples=e?.samples??[], disruptions=e?.disruptions??[];
 const ids=xs.map(c=>c.clientId), contexts=xs.map(c=>c.contextId);
 mark(xs.length===minimumClients&&new Set(ids).size===minimumClients&&new Set(contexts).size===minimumClients&&ids.every(x=>typeof x==='string'&&/^c[0-9]{2}$/.test(x))&&contexts.every(x=>typeof x==='string'&&x.length>0),'CLIENT_IDENTITY');
 const start=e?.window?.startMs,end=e?.window?.endMs;
 mark(finite(start)&&finite(end)&&end-start>=durationMs,'DURATION');
 mark(e?.executionComplete===true&&e?.captureComplete===true,'INCOMPLETE');
 const keys=new Set(ids), sockets=new Map(), baseline=new Map();
 let previous=start, min=Infinity, sampleTimes=0;
 for(const [i,s] of samples.entries()){
  const time=s.atMs;
  mark(finite(time)&&finite(start)&&time>=start&&time<=end&&time>=previous&&time-previous<=maximumGapMs,'SAMPLING_GAP');
  previous=time;sampleTimes++;
  const pairs=s.connected??[], clients=new Set(), physical=new Set();
  for(const z of pairs){
   mark(keys.has(z.clientId)&&typeof z.connectionId==='string'&&z.connectionId.length>0&&!physical.has(z.connectionId)&&!clients.has(z.clientId),'SOCKET_IDENTITY');
   if(sockets.has(z.connectionId))mark(sockets.get(z.connectionId)===z.clientId,'SOCKET_IDENTITY');
   sockets.set(z.connectionId,z.clientId);
   if(i===0)baseline.set(z.clientId,z.connectionId);
   else mark(baseline.get(z.clientId)===z.connectionId,'SOCKET_REPLACED');
   physical.add(z.connectionId);clients.add(z.clientId);
  }
  min=Math.min(min,clients.size);mark(clients.size===minimumClients,'CONCURRENCY');
 }
 mark(sampleTimes>=2&&samples[0]?.atMs===start&&samples.at(-1)?.atMs===end,'SAMPLING_GAP');
 for(const d of disruptions)if((!finite(d.atMs)||d.atMs>=start&&d.atMs<=end)&&['socket_close','socket_error','browser_terminated','network_interruption','handshake_failed','capture_lost'].includes(d.kind))fail.add(d.kind.toUpperCase());
 const records=e?.latency??[];
 const seen=new Set(records.map(x=>x.clientId));
 const latency=latencyStats(records.map(x=>x.ms));
 mark(latency!==null&&records.length>=minimumLatencySamples&&seen.size===minimumClients&&[...seen].every(x=>keys.has(x)),'LATENCY_MISSING');
 if(latency)mark(latency.p95Ms<=p95Ms,'LATENCY_THRESHOLD');
 const provider=e?.provider;
 mark((fixture&&provider?.kind==='synthetic_fixture')||(!fixture&&provider?.kind==='cloudflare_observed'&&provider?.isolated===true&&provider?.artifactMatched===true),'PROVIDER_SCOPE');
 mark(provider?.telemetry?.status==='VERIFIED'&&['workerRequests','d1Reads','d1Writes','doRequests','doGbSeconds'].every(x=>finite(provider.telemetry[x])),'TELEMETRY_NOT_AVAILABLE');
 mark(Array.isArray(e?.logicalRecovery)&&e.logicalRecovery.length>0&&e.logicalRecovery.every(v=>keys.has(v.clientId)&&v.exactState===true&&finite(v.durationMs)&&v.durationMs<=10000),'RECOVERY');
 return {pass:fail.size===0,admission:fixture?'FIXTURE_ONLY':'PROVIDER_CANDIDATE',failures:[...fail],minimumConcurrent:Number.isFinite(min)?min:null,durationMs:finite(start)&&finite(end)&&end>=start?end-start:null,latency};
}
