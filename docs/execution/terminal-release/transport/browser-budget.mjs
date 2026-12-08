import assert from 'node:assert/strict';

const phases=Object.freeze(['setup','sustain','verification']);
const isCap=x=>Number.isSafeInteger(x)&&x>0&&x<2800;

// Lives only in the staging browser. No entitlement to provider quota is inferred.
export function makeBrowserBudget(p,expires,clock=Date.now){
 assert(p?.aggregate===2800&&Number.isSafeInteger(expires)&&typeof clock==='function','signed browser budget required');
 assert([p.nonBrowser,p.reserve,...phases.map(k=>p[k])].every(isCap)&&p.nonBrowser>=39,'signed phase allowances incomplete');
 const allocation=Object.fromEntries(phases.map(k=>[k,p[k]]));
 const browser=Object.values(allocation).reduce((a,b)=>a+b,0);
 assert(browser+p.nonBrowser+p.reserve<=p.aggregate,'browser budget consumes reserved transaction capacity');
 const counts=Object.fromEntries(phases.map(k=>[k,0]));
 let index=0,failed=false;
 return {
  advance(phase){assert(!failed&&phase===phases[index+1],'invalid staging phase change');index++;},
  take(){
   const key=phases[index];
   if(failed||clock()>=expires-5000||counts[key]>=allocation[key]){failed=true;throw Error('staging browser request admission denied');}
   counts[key]++;
  },
  healthy(){return !failed;},
  evidence(){return {aggregate:p.aggregate,nonBrowser:p.nonBrowser,reserve:p.reserve,browser,allocation:{...allocation},admitted:{...counts},failed};}
 };
}

// Same interception path used by the live staging runner and the loopback CI.
// A socket is admitted before connecting it to the network. All browser
// contexts in the same execution share the same synchronous budget.
export async function installBrowserBudgetRoutes(context,{budget,allowHttp,allowWs}){
 assert(typeof context.routeWebSocket==='function','Chromium WebSocket interception unavailable');
 await context.route('**/*',route=>{
  if(!allowHttp(route.request()))return route.abort();
  try{budget.take();}catch{return route.abort();}
  return route.continue();
 });
 await context.routeWebSocket('**/*',route=>{
  if(!allowWs(route.url()))return route.close({code:1008});
  try{budget.take();}catch{return route.close({code:1008});}
  // Do not install onMessage handlers: Playwright forwards both directions.
  route.connectToServer();
 });
}
