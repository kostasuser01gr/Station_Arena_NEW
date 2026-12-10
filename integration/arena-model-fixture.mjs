import {createArenaGateway,StationArenaRoomEvents as RuntimeRoomEvents} from '../worker/arena-model-gateway.mjs';
const gateway=createArenaGateway('synthetic');
const newStats=()=>({statements:0,read:0,written:0,incomplete:0,sqlMs:0,sqlSamples:0,origin:Date.now(),roundCommit:[],elapsedMs:null});
function measured(db,s){
 function capture(r){
  s.statements++;
  const sqlMs=r?.meta?.timings?.sql_duration_ms;
  if(Number.isFinite(sqlMs)){s.sqlMs+=sqlMs;s.sqlSamples++;}
  if(Number.isFinite(r?.meta?.rows_read)&&Number.isFinite(r?.meta?.rows_written)){
   s.read+=r.meta.rows_read;s.written+=r.meta.rows_written;
  }else s.incomplete++;
  return r;
 }
 function wrap(raw,sql){return {raw,roundCommit:/UPDATE arena_match_round_operations SET applied=1/.test(sql),bind:(...args)=>wrap(raw.bind(...args),sql),
  all:async()=>capture(await raw.all()),run:async()=>capture(await raw.run()),
  first:async column=>{const row=(capture(await raw.all()).results??[])[0]??null;
   return column===undefined||row===null?row:row[column];}}}
 return {prepare:sql=>wrap(db.prepare(sql),sql),batch:async list=>{const start=Date.now()-s.origin;const r=await db.batch(list.map(x=>x.raw));if(list.some(x=>x.roundCommit))s.roundCommit.push({startOffsetMs:start,endOffsetMs:Date.now()-s.origin,statements:list.length});return r.map(capture);}};
}
export class StationArenaRoomEvents extends RuntimeRoomEvents {
 constructor(ctx,env){
  const d1=newStats();
  super(ctx,env.SA_MEASURE_MANAGED==='1'?{...env,DB:measured(env.DB,d1)}:env);
  this.counters={fetch:0,invalidate:0,sync:0,publish:0,flushLobby:0,d1,lobbyTiming:[]};this.lastLobbyInvalidate=null;
 }
 fetch(...args){this.counters.fetch++;return super.fetch(...args);}
 invalidateManagedLobby(...args){this.counters.invalidate++;if(!this.lobbyPublish)this.lastLobbyInvalidate=Date.now();return super.invalidateManagedLobby(...args);}
 syncManagedRoom(...args){this.counters.sync++;return super.syncManagedRoom(...args);}
 publish(...args){this.counters.publish++;return super.publish(...args);}
 async flushManagedLobby(...args){this.counters.flushLobby++;const start=Date.now();const mergeWaitMs=this.lastLobbyInvalidate===null?null:start-this.lastLobbyInvalidate;try{return await super.flushManagedLobby(...args);}finally{this.counters.lobbyTiming.push({mergeWaitMs,flushMs:Date.now()-start});if(this.counters.lobbyTiming.length>100)this.counters.lobbyTiming.shift();this.lastLobbyInvalidate=null;}}
 syntheticManagedMeasurements(){return this.counters;}
}
export default {async fetch(request,env,ctx){
 if(env.SA_MEASURE_MANAGED!=='1')return gateway.fetch(request,env,ctx);
 const probe=new URL(request.url).pathname.match(/^\/__synthetic-measure\/(lobby|match)\/([a-f0-9]{24})$/);
 if(probe){
  const id=env.ROOM_EVENTS.idFromName((probe[1]==='lobby'?'arena-lobby:':'')+probe[2]);
  return Response.json(await env.ROOM_EVENTS.get(id).syntheticManagedMeasurements());
 }
 const stats=newStats();
 const response=await gateway.fetch(request,{...env,DB:measured(env.DB,stats)},ctx);
 const headers=new Headers(response.headers);
 stats.elapsedMs=Date.now()-stats.origin;delete stats.origin;
 headers.set('x-test-gateway-db',JSON.stringify(stats));
 return new Response(response.body,{status:response.status,headers,...(response.webSocket?{webSocket:response.webSocket}:{})});
}};
