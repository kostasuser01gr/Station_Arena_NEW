import assert from 'node:assert/strict';

const phases=Object.freeze(['setup','sustain','verification']);
const isCap=x=>Number.isSafeInteger(x)&&x>0&&x<2800;
const wsKeys=['connections','inbound','outbound','perClientConnections','perClientInbound','perClientOutbound'];
const pos=x=>Number.isSafeInteger(x)&&x>0;
export function inspectWebSocketBudget(w){
 assert(w&&Object.keys(w).sort().join(',')===wsKeys.join(',')&&wsKeys.every(k=>pos(w[k])),'signed WebSocket message budget required');
 for(const k of ['Connections','Inbound','Outbound'])assert(w['perClient'+k]<=w[k.toLowerCase()],'per-client WebSocket budget exceeds aggregate');
 assert(w.connections>=25&&w.perClientConnections>=1,'25-client connection budget required');
 return true;
}

// Lives only in the staging browser. No entitlement to provider quota is inferred.
export function makeBrowserBudget(p,expires,clock=Date.now){
 assert(p?.aggregate===2800&&Number.isSafeInteger(expires)&&typeof clock==='function','signed browser budget required');
 assert([p.nonBrowser,p.reserve,...phases.map(k=>p[k])].every(isCap)&&p.nonBrowser>=39,'signed phase allowances incomplete');
 const allocation=Object.fromEntries(phases.map(k=>[k,p[k]]));
 const browser=Object.values(allocation).reduce((a,b)=>a+b,0);
 assert(browser+p.nonBrowser+p.reserve<=p.aggregate,'browser budget consumes reserved transaction capacity');
 const counts=Object.fromEntries(phases.map(k=>[k,0]));
 let index=0,failed=false;
 const w=p.websocket?structuredClone(p.websocket):null;if(w)inspectWebSocketBudget(w);
 const total={connections:0,inbound:0,outbound:0},clients=new Map(),closers=new Set();let timer=null;
 const closeAll=()=>{clearTimeout(timer);timer=null;for(const close of closers){try{Promise.resolve(close()).catch(()=>{})}catch{}}closers.clear()};
 const fail=()=>{failed=true;closeAll();throw Error('staging WebSocket admission denied')};
 const checkTime=()=>{if(failed||clock()>=expires-5000)fail()};
 const charge=(clientId,kind)=>{checkTime();if(!w||typeof clientId!=='string'||!clientId||clientId.length>64)fail();
  if(!clients.has(clientId)){if(clients.size>=25)fail();clients.set(clientId,{connections:0,inbound:0,outbound:0});}
  const c=clients.get(clientId),key='perClient'+kind[0].toUpperCase()+kind.slice(1);
  if(total[kind]>=w[kind]||c[kind]>=w[key])fail();total[kind]++;c[kind]++;
 };
 return {
  advance(phase){assert(!failed&&phase===phases[index+1],'invalid staging phase change');index++;},
  take(){
   const key=phases[index];
   if(failed||clock()>=expires-5000||counts[key]>=allocation[key]){failed=true;closeAll();throw Error('staging browser request admission denied');}
   counts[key]++;
  },
  websocketRequired(){return w!==null},
  takeConnection(clientId){this.take();if(w)charge(clientId,'connections')},
  takeMessage(clientId,kind){if(kind!=='inbound'&&kind!=='outbound')fail();charge(clientId,kind)},
  track(close){if(!w)return;checkTime();closers.add(close);if(timer===null){timer=setTimeout(()=>{failed=true;closeAll()},Math.min(2147483647,Math.max(1,expires-5000-clock())));timer.unref?.()}},
  stop(){closeAll()},
  fail(){fail()},
  healthy(){return !failed;},
  evidence(){return {aggregate:p.aggregate,nonBrowser:p.nonBrowser,reserve:p.reserve,browser,allocation:{...allocation},admitted:{...counts},failed,...(w?{websocket:{allocation:structuredClone(w),admitted:{...total},clients:Object.fromEntries([...clients].map(([k,v])=>[k,{...v}]))}}:{})};}
 };
}

// Same interception path used by the live staging runner and the loopback CI.
// A socket is admitted before connecting it to the network. All browser
// contexts in the same execution share the same synchronous budget.
export async function installBrowserBudgetRoutes(context,{budget,allowHttp,allowWs,clientId}){
 assert(typeof context.routeWebSocket==='function','Chromium WebSocket interception unavailable');
 await context.route('**/*',route=>{
  if(!allowHttp(route.request()))return route.abort();
  try{budget.take();}catch{return route.abort();}
  return route.continue();
 });
 await context.routeWebSocket('**/*',route=>{
  if(!allowWs(route.url()))return route.close({code:1008});
  try{budget.takeConnection(clientId);}catch{return route.close({code:1008});}
  const upstream=route.connectToServer();
  if(!budget.websocketRequired())return;
  let closed=false;
  const close=()=>{if(closed)return;closed=true;return Promise.allSettled([route.close({code:1008}),upstream.close({code:1008})])};
  try{budget.track(close)}catch{return close()}
  const forward=(kind,target,msg)=>{if(closed)return;try{budget.takeMessage(clientId,kind);target.send(msg)}catch{try{budget.fail()}catch{}void close()}};
  route.onMessage(msg=>forward('outbound',upstream,msg));
  upstream.onMessage(msg=>forward('inbound',route,msg));
 });
}
