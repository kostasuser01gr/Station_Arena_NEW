// Test-only adapter for the actual production gateway and DO class.
// Never part of the production entrypoint or deployable configuration.
import gateway,{StationArenaRoomEvents as ProductionRoomEvents} from '../worker/realtime.mjs';
function metered(db){
 const stats={statements:0,read:0,written:0,complete:true};
 function capture(result){stats.statements++;const r=result?.meta?.rows_read,w=result?.meta?.rows_written;if(!Number.isFinite(r)||!Number.isFinite(w))stats.complete=false;else{stats.read+=r;stats.written+=w}return result}
 function wrap(raw){return {raw,bind(...args){return wrap(raw.bind(...args))},async all(){return capture(await raw.all())},async run(){return capture(await raw.run())},async first(){return (capture(await raw.all()).results??[])[0]??null}}}
 return {stats,db:{prepare(sql){return wrap(db.prepare(sql))},async batch(statements){return (await db.batch(statements.map(s=>s.raw))).map(capture)}}};
}
export class StationArenaRoomEvents extends ProductionRoomEvents{
 constructor(ctx,env){const m=metered(env.DB);super(ctx,{DB:m.db,ROOM_EVENTS:env.ROOM_EVENTS});this.measure=m.stats;this.generation=crypto.randomUUID();this.failPublish=false}
 async flush(id){if(this.failPublish){this.failPublish=false;throw Error('Synthetic publication failure')}return super.flush(id)}
 async testFailure(){this.failPublish=true;return true}
 async testMetrics(){return {generation:this.generation,...this.measure}}
}
export default {async fetch(request,env){
 const u=new URL(request.url);
 // Test harness only; the production gateway has no such endpoints.
 const control=u.pathname.match(/^\/__synthetic\/([a-f0-9]{24})\/(metrics|fail)$/);
 if(control){const stub=env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(control[1]));return Response.json(control[2]==='metrics'?await stub.testMetrics():await stub.testFailure())}
 const m=metered(env.DB);
 const r=await gateway.fetch(request,{DB:m.db,ROOM_EVENTS:env.ROOM_EVENTS,ASSETS:env.ASSETS});
 const headers=new Headers(r.headers);headers.set('x-test-d1-statements',String(m.stats.statements));
 if(m.stats.complete){headers.set('x-test-d1-read',String(m.stats.read));headers.set('x-test-d1-written',String(m.stats.written))}
 return new Response(r.body,{status:r.status,headers,...(r.webSocket?{webSocket:r.webSocket}:{})});
}};
