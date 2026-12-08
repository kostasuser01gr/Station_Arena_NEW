// Credential-free browser diagnostics for explicitly isolated synthetic acceptance.
const PHYSICAL='physical', NATIVE='native';
const EVENTS=new Set(['created','handshake_sent','handshake','open','close','error','navigation','offline','online','snapshot','revision','recovering','recovered','visibility']);
const CHANNELS=new Set(['lobby','match']);
const KINDS=new Set(['snapshot','delta','deltas','events','room-events','room-delta','lobby-dirty','room-dirty','hello','ready']);
const READY_STATES=new Set(['loading','live','recovering','fallback','offline','online','visible','hidden']);
const boundedInt=(value,lo,hi)=>Number.isSafeInteger(value)&&value>=lo&&value<=hi?value:null;
export function reasonCategory(value){
 const known={ 'Session ended':'session_ended', 'Session expired':'session_expired', 'Room expired':'room_expired',
  'Session or room expired':'session_or_room_expired', 'Match finished':'match_finished','Going away':'going_away',
  'Room not found':'room_not_found', 'Invalid message':'invalid_message','Message too large':'message_too_large' };
 return typeof value==='string'?(value===''?'empty':Object.hasOwn(known,value)?known[value]:'other_redacted'):'not_provided';
}
const REASONS=new Set(['empty','session_ended','session_expired','room_expired','session_or_room_expired','match_finished','going_away','room_not_found','invalid_message','message_too_large','other_redacted','not_provided']);
export function routeChannel(url,origin){
 try{
  const actual=new URL(url),expected=new URL(origin);
  if(actual.protocol!=='wss:'||expected.protocol!=='https:'||actual.hostname!==expected.hostname||actual.port!==expected.port||
     actual.username||actual.password||actual.search||actual.hash)return null;
  if(/^\/api\/v8\/arena-lobbies\/[a-f0-9]{24}\/events$/.test(actual.pathname))return 'lobby';
  if(/^\/api\/rooms\/[a-f0-9]{24}\/events$/.test(actual.pathname))return 'match';
 }catch{}
 return null;
}
function frameSummary(payload){
 if(typeof payload!=='string'||payload.length>4096)return null;
 try{const x=JSON.parse(payload);return x&&KINDS.has(x.kind)?{kind:x.kind,revision:boundedInt(x.revision,0,Number.MAX_SAFE_INTEGER)}:null;}
 catch{return null;}
}
export const eventRevision=payload=>frameSummary(payload)?.revision??null;
export function providerRay(v){return typeof v==='string'&&/^[a-f0-9]{16}-[A-Z]{3}$/.test(v)?v:null;}
function percentile(values,ratio){
 const a=values.slice().sort((x,y)=>x-y);
 return a.length?a[Math.ceil(a.length*ratio)-1]:null;
}
export function createBrowserDiagnostics({
 clients=25,maxEvents=1800,knownSocketLimit=64,clock=()=>performance.now(),channel='lobby',onEvent
}={}){
 if(!boundedInt(clients,1,25)||!boundedInt(maxEvents,8,5000)||!boundedInt(knownSocketLimit,4,128)||!CHANNELS.has(channel)||(onEvent!==undefined&&typeof onEvent!=='function'))throw new Error('Invalid diagnostic limits');
 const start=clock(),ids=Array.from({length:clients},(_,i)=>'c'+String(i+1).padStart(2,'0')),clientSet=new Set(ids);
 const state=new Map(ids.map(id=>[id,{physical:new Set(),native:new Set(),lastRevision:null,logicalMismatches:0,
  handshakes:0,nativeCloses:0,coverageLost:false,lastEvent:null,recoveryAttempts:0,gapAt:null,recoveryAt:null,maxRecoveryMs:null,recoveryCount:0,
  sockets:new Map(),counter:0}]));
 const ring=Array(maxEvents);let cursor=0,total=0,last=0,window=null;
 const elapsed=()=>{last=Math.max(last,Math.round(clock()-start),0);return last;};
 function retain(item){ring[cursor]=item;cursor=(cursor+1)%maxEvents;total++;}
 function record(client,event,fields={}){
  if(!clientSet.has(client)||!EVENTS.has(event))return false;
  const s=state.get(client),t=elapsed(),row={client,event,tMs:t};
  if(fields.diagnosticCoverageLost===true){s.coverageLost=true;if(window&&!window.ended)window.saturated=true;}
  const source=fields.source===PHYSICAL||fields.source===NATIVE?fields.source:fields.source==='runner'?'runner':null;
  if(source)row.source=source;
  if(CHANNELS.has(fields.channel))row.channel=fields.channel;
  const sock=typeof fields.key==='string'&&fields.key.length<=128?fields.key:null;
  if(sock&&row.channel&&(source===PHYSICAL||source===NATIVE)){
   const compound=source+':'+sock;
   let metadata=s.sockets.get(compound);
   if(!metadata&&(event==='created'||event==='handshake'||event==='open')){
    if(s.sockets.size>=knownSocketLimit){
     const removable=[...s.sockets].find(([,candidate])=>!candidate.connected);
     if(removable)s.sockets.delete(removable[0]);
     else {if(window&&!window.ended)window.saturated=true;return false;}
    }
    metadata={serial:++s.counter,connected:false,seen:t,handshakeSent:null};
    s.sockets.set(compound,metadata);
   }
   if(!metadata)return false;
   row.socket=source[0]+metadata.serial;
   const status=boundedInt(fields.status,100,599);
   if(status!==null)row.status=status;
   if(event==='handshake_sent')metadata.handshakeSent=t;
   if(event==='handshake'){row.handshakeMs=t-(metadata.handshakeSent??metadata.seen);const ray=providerRay(fields.ray);if(ray)row.ray=ray;}
   if(event==='close'){
    const code=boundedInt(fields.code,0,4999);if(code!==null)row.code=code;
    if(typeof fields.wasClean==='boolean')row.wasClean=fields.wasClean;
    if(source===NATIVE){row.reason=REASONS.has(fields.reason)?fields.reason:reasonCategory(fields.reason);s.nativeCloses++;}
   }
   const target=source===PHYSICAL?s.physical:s.native;
   if(row.channel===channel){
    if(source===PHYSICAL&&event==='handshake'&&status===101&&!metadata.connected)s.handshakes++;
    if((source===PHYSICAL&&event==='handshake'&&status===101)||(source===NATIVE&&event==='open')){
     if(!metadata.connected){metadata.connected=true;target.add(compound);
      if(source===PHYSICAL&&s.gapAt!==null&&window&&!window.ended){
       window.closedGapCount++;window.maxGapMs=Math.max(window.maxGapMs,t-s.gapAt);s.gapAt=null;
      }
     }
    }else if(event==='close'&&metadata.connected){
     metadata.connected=false;target.delete(compound);
     if(source===PHYSICAL&&!target.size&&window&&!window.ended){window.gaps++;s.gapAt=t;}
    }
   }
  }
  const revision=boundedInt(fields.revision,0,Number.MAX_SAFE_INTEGER);
  if(revision!==null&&(event==='snapshot'||event==='revision')){
   row.revision=revision;
   if(source!=='physical'){
    if(s.lastRevision!==null&&revision<s.lastRevision)s.logicalMismatches++;
    s.lastRevision=Math.max(s.lastRevision??0,revision);
   }
  }
  if(source===PHYSICAL&&event==='revision'&&KINDS.has(fields.kind)){row.kind=fields.kind;s.lastEvent={kind:row.kind,atMs:t};}
  if(READY_STATES.has(fields.state))row.state=fields.state;
  if(event==='recovering'){s.recoveryAttempts++;if(s.recoveryAt===null)s.recoveryAt=t;}
  if(event==='recovered'&&s.recoveryAt!==null){
   s.recoveryCount++;s.maxRecoveryMs=Math.max(s.maxRecoveryMs??0,t-s.recoveryAt);s.recoveryAt=null;
  }
  retain(Object.freeze(row));
  try{onEvent?.(row);}catch{s.coverageLost=true;if(window&&!window.ended)window.saturated=true;}
  if(window&&!window.ended){
   const count=ids.filter(id=>state.get(id).physical.size>0).length;
   window.min=Math.min(window.min,count);
  }
  return true;
 }
 function beginWindow(){
  if(window)throw new Error('A diagnostic window can only be opened once');
  const t=elapsed(),min=ids.filter(id=>state.get(id).physical.size>0).length;
  window={begin:t,min,gaps:0,closedGapCount:0,maxGapMs:0,ended:false,saturated:[...state.values()].some(s=>s.coverageLost)};
  for(const id of ids){const s=state.get(id);if(!s.physical.size){s.gapAt=t;window.gaps++;}}
  return min;
 }
 function finishWindow(){
  if(!window||window.ended)throw new Error('No active diagnostic window');
  const t=elapsed();window.ended=true;window.end=t;window.durationMs=t-window.begin;
  for(const s of state.values())if(s.gapAt!==null){window.maxGapMs=Math.max(window.maxGapMs,t-s.gapAt);s.gapAt=null;}
  return summarize().physical;
 }
 function summarize(){
  const retained=Math.min(total,maxEvents);
  const individual=ids.map(client=>{const s=state.get(client);return {client,verifiedHandshakes:s.handshakes,
   nativeCloseEvents:s.nativeCloses,diagnosticCoverageLost:s.coverageLost,logicalRevisionHighWatermark:s.lastRevision,logicalRevisionRegressions:s.logicalMismatches,
   lastReceivedEvent:s.lastEvent,logicalReconnectAttempts:s.recoveryAttempts,logicalRecoveries:s.recoveryCount,logicalMaxRecoveryMs:s.maxRecoveryMs,logicalRecoveryOpen:s.recoveryAt!==null};});
  const strict=window?{channel,startMs:window.begin,endMs:window.end??null,elapsedMs:window.durationMs??Math.max(0,last-window.begin),minimumSimultaneous:window.min,expectedSimultaneous:clients,
   interruptedClientsOrEpisodes:window.gaps,maxGapMs:window.maxGapMs,saturated:window.saturated,
   windowClosed:window.ended,strictPass:window.ended&&window.durationMs>=600000&&window.min===clients&&window.gaps===0&&!window.saturated}:null;
  return {version:1,physical:strict,logical:{clients:individual,recoveryP95OfClientMaxMs:percentile(individual.map(x=>x.logicalMaxRecoveryMs).filter(Number.isSafeInteger),.95)},
   events:Array.from({length:retained},(_,i)=>ring[(cursor-retained+i+maxEvents)%maxEvents]),droppedEvents:total-retained};
 }
 function samplePhysical(edge='now'){
  if(!window||!['start','now','end'].includes(edge)||(edge==='end'&&!window.ended)||(edge!=='end'&&window.ended))throw Error('invalid physical sample phase');
  const atMs=edge==='start'?window.begin:edge==='end'?window.end:elapsed();
  const connected=[];
  for(const clientId of ids){const s=state.get(clientId);for(const socket of s.physical){const meta=s.sockets.get(socket);if(meta)connected.push({clientId,connectionId:clientId+'-p'+meta.serial});}}
  return {atMs,connected};
 }
 return {ids,record,beginWindow,finishWindow,samplePhysical,summarize};
}

// Attach before navigation so HTTP upgrade failures do not disappear into app reconnect logic.
export async function attachChromiumPage({context,page,origin,client,sink,maxTrackedSockets=64}){
 if(!sink.ids.includes(client)||!boundedInt(maxTrackedSockets,4,128))throw new Error('Unrecognized synthetic client or diagnostic limit');
 const expected=new URL(origin);
 if(expected.protocol!=='https:'||expected.origin!==origin)throw new Error('Exact isolated HTTPS origin required');
 const cdp=await context.newCDPSession(page), requests=new Map(), listeners=[], pageListeners=[];
 const bind=(event,listener)=>{listeners.push([event,listener]);cdp.on(event,listener);};
 let detached=false;
 const capture=(event,key,channel,more={})=>!detached&&sink.record(client,event,{source:PHYSICAL,channel,key,...more});
 bind('Network.webSocketCreated',x=>{
  const channel=routeChannel(x.url,origin),key=x.requestId;
  if(!channel||typeof key!=='string'||key.length>128)return;
  if(!requests.has(key)&&requests.size>=maxTrackedSockets){
   sink.record(client,'error',{source:PHYSICAL,channel,diagnosticCoverageLost:true});return;
  }
  requests.set(key,channel);capture('created',key,channel);
 });
 bind('Network.webSocketWillSendHandshakeRequest',x=>{
  const channel=requests.get(x.requestId);if(channel)capture('handshake_sent',x.requestId,channel);
 });
 bind('Network.webSocketHandshakeResponseReceived',x=>{
  const channel=requests.get(x.requestId);if(!channel)return;
  const headers=x.response?.headers??{};const ray=Object.entries(headers).find(([name])=>name.toLowerCase()==='cf-ray')?.[1];
  capture('handshake',x.requestId,channel,{status:x.response?.status,ray});
 });
 bind('Network.webSocketClosed',x=>{
  const channel=requests.get(x.requestId);if(!channel)return;
  capture('close',x.requestId,channel);requests.delete(x.requestId);
 });
 bind('Network.webSocketFrameError',x=>{
  const channel=requests.get(x.requestId);if(channel)capture('error',x.requestId,channel);
 });
 bind('Network.webSocketFrameReceived',x=>{
  const channel=requests.get(x.requestId);
  if(!channel||x.response?.opcode!==1)return;
  const f=frameSummary(x.response?.payloadData);
  // Network frames are observations, not the application rendering/acknowledgement.
  if(f)capture('revision',x.requestId,channel,{revision:f.revision,kind:f.kind});
 });
 const listen=(event,dispatch)=>{pageListeners.push([event,dispatch]);page.on(event,dispatch);};
 let alive=true;
 function endTransport(){
  if(!alive)return;
  alive=false;
  for(const [key,channel] of requests)capture('close',key,channel);
  requests.clear();
 }
 listen('crash',endTransport);listen('close',endTransport);
 bind('Inspector.detached',()=>{sink.record(client,'error',{source:PHYSICAL,diagnosticCoverageLost:true});endTransport();});
 // Document replacement can tear down the old renderer before CDP sends its WS tombstones.
 bind('Page.frameNavigated',x=>{
  if(x.frame?.parentId)return;
  for(const [key,channel] of requests){capture('close',key,channel);requests.delete(key);}
 });
 await page.exposeBinding('__stationArenaSafeDiagnostic',({frame},data)=>{
  if(detached||frame!==page.mainFrame()||!data||typeof data!=='object')return;
  // Never accept arbitrary fields from browser code or export them.
  const source=NATIVE,allowed=new Set(['created','open','close','error','offline','online','visibility','navigation']);
  if(!allowed.has(data.event))return;
  sink.record(client,data.event,{source,key:data.key,channel:data.channel,code:data.code,
   reason:REASONS.has(data.reason)?data.reason:'other_redacted',wasClean:data.wasClean,state:data.state});
 });
 await page.addInitScript(({hostname,port})=>{
  if(location.protocol!=='https:'||location.hostname!==hostname||location.port!==port||window.top!==window)return;
  const report=payload=>{try{window.__stationArenaSafeDiagnostic?.(payload)?.catch(()=>{});}catch{}};
  const reason=raw=>{
   const known={'Session ended':'session_ended','Session expired':'session_expired','Room expired':'room_expired',
    'Session or room expired':'session_or_room_expired','Match finished':'match_finished','Going away':'going_away',
    'Room not found':'room_not_found','Invalid message':'invalid_message','Message too large':'message_too_large'};
   return raw===''?'empty':Object.hasOwn(known,raw)?known[raw]:'other_redacted';
  };
  const pageSerial=crypto.randomUUID();let serial=0;
  report({event:'navigation'});
  addEventListener('offline',()=>report({event:'offline',state:'offline'}));
  addEventListener('online',()=>report({event:'online',state:'online'}));
  document.addEventListener('visibilitychange',()=>report({event:'visibility',state:document.hidden?'hidden':'visible'}));
  const Native=window.WebSocket;
  if(typeof Native!=='function')return;
  window.WebSocket=new Proxy(Native,{construct(target,args,newTarget){
   const socket=Reflect.construct(target,args,newTarget);
   try{
    const url=new URL(socket.url),key=pageSerial+':'+(++serial);
    if(url.protocol!=='wss:'||url.hostname!==hostname||url.port!==port||url.search||url.hash||url.username||url.password)return socket;
    const channel=/^\/api\/v8\/arena-lobbies\/[a-f0-9]{24}\/events$/.test(url.pathname)?'lobby':/^\/api\/rooms\/[a-f0-9]{24}\/events$/.test(url.pathname)?'match':null;
    if(!channel)return socket;
    report({event:'created',key,channel});
    socket.addEventListener('open',()=>report({event:'open',key,channel}));
    socket.addEventListener('error',()=>report({event:'error',key,channel}));
    socket.addEventListener('close',e=>report({event:'close',key,channel,code:e.code,reason:reason(e.reason),wasClean:e.wasClean}));
   }catch{}
   return socket;
  }});
 },{hostname:expected.hostname,port:expected.port});
 await cdp.send('Page.enable');
 await cdp.send('Network.enable');
 return async()=>{
  endTransport();
  detached=true;
  for(const [event,listener] of listeners)cdp.off(event,listener);
  for(const [event,listener] of pageListeners)page.off(event,listener);
  await cdp.detach().catch(()=>{});
 };
}

