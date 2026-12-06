import {resourceReport} from './v7-resource-report.mjs';
// Sanitize only allowlisted aggregate fields. Never include provider response identifiers,
// tokens, query strings, participant records, or raw event payloads in the public report.
export function providerObservation({observedAt,scope,windowStart,data,plan,release,unitsVerified=false}){
 if(!['account','project'].includes(scope)||typeof observedAt!=='string'||windowStart!==observedAt.slice(0,10)+'T00:00:00Z')throw Error('Explicit UTC-day scope required');
 const metrics={};
 const add=(name,value,basis)=>{if(Number.isFinite(value)&&value>=0)metrics[name]={value,scope,observedAt,period:'utc-day',...(basis?{basis}:{})}};
 const one=(key)=>Array.isArray(data?.[key])&&data[key].length===1?data[key][0]:null;
 const w=one('workersInvocationsAdaptive'),d=one('d1AnalyticsAdaptiveGroups'),p=one('durableObjectsPeriodicGroups');
 add('workersRequests',w?.sum?.requests);add('workersErrors',w?.sum?.errors);
 if(unitsVerified&&Number.isFinite(w?.quantiles?.cpuTimeP95))add('workersCpuP95Ms',w.quantiles.cpuTimeP95/1000);
 add('d1RowsRead',d?.sum?.rowsRead);add('d1RowsWritten',d?.sum?.rowsWritten);
 if(unitsVerified)add('doDurationGbSeconds',p?.sum?.duration);
 add('doRowsRead',p?.sum?.rowsRead);add('doRowsWritten',p?.sum?.rowsWritten);add('peakActiveWebSockets',p?.max?.activeWebsocketConnections);
 const inv=data?.durableObjectsInvocationsAdaptiveGroups;
 // A bounded grouped response is complete only when fewer than the requested 100 groups exist.
 if(Array.isArray(inv)&&inv.length>0&&inv.length<100&&inv.every(x=>Number.isFinite(x?.sum?.requests)&&Number.isFinite(x?.sum?.errors)&&x.sum.requests>=0&&x.sum.errors>=0)){
  add('doRequests',inv.reduce((n,x)=>n+x.sum.requests,0),'raw-provider-invocations');add('doErrors',inv.reduce((n,x)=>n+x.sum.errors,0));
  if(inv.every(x=>typeof x.dimensions?.status==='string')){
   add('clientDisconnected',inv.filter(x=>x.dimensions.status==='clientDisconnected').reduce((n,x)=>n+x.sum.errors,0));
   add('responseStreamDisconnected',inv.filter(x=>x.dimensions.status==='responseStreamDisconnected').reduce((n,x)=>n+x.sum.errors,0));
   add('doOtherErrors',inv.filter(x=>!['clientDisconnected','responseStreamDisconnected'].includes(x.dimensions.status)).reduce((n,x)=>n+x.sum.errors,0));
  }
 }
 return {windowStart,scope,...resourceReport({plan,release,metrics},{now:observedAt}),qualification:'Delayed UTC-day aggregate. Peak sockets is not current connections. Disconnect labels are provider classifications, not proven benign. Unknown storage, plan and unavailable metrics remain unknown.'};
}
