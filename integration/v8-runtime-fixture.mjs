// Test-only adapter for the actual production gateway and DO class.
// Never part of the production entrypoint or deployable configuration.
import gateway,{StationArenaRoomEvents as ProductionRoomEvents} from '../worker/v8-realtime.mjs';
function metered(db,simulateRemote=false){
 const stats={statements:0,read:0,written:0,complete:true,answerBatches:0,answerBatchesInFlight:0,peakAnswerBatches:0,publicationFlushes:0,joinBatches:0,joinBatchesInFlight:0,peakJoinBatches:0,upgradeSnapshotReads:0,upgradeSnapshotInFlight:0,peakSnapshotReads:0};
 function capture(result){stats.statements++;const r=result?.meta?.rows_read,w=result?.meta?.rows_written;if(!Number.isFinite(r)||!Number.isFinite(w))stats.complete=false;else{stats.read+=r;stats.written+=w}return result}
 function wrap(raw,sql){return {raw,sql,bind(...args){return wrap(raw.bind(...args),sql)},async all(){const snapshot=simulateRemote&&sql.includes('JOIN members viewer ON');if(snapshot){stats.upgradeSnapshotReads++;stats.upgradeSnapshotInFlight++;stats.peakSnapshotReads=Math.max(stats.peakSnapshotReads,stats.upgradeSnapshotInFlight)}try{if(snapshot)await new Promise(r=>setTimeout(r,35));return capture(await raw.all())}finally{if(snapshot)stats.upgradeSnapshotInFlight--}},async run(){return capture(await raw.run())},async first(){return (capture(await raw.all()).results??[])[0]??null}}}
 return {stats,db:{prepare(sql){return wrap(db.prepare(sql),sql)},async batch(statements){
 const answer=simulateRemote&&statements.some(s=>/INSERT OR IGNORE INTO attempts/i.test(s.sql));
 const join=simulateRemote&&statements.some(s=>/INSERT OR IGNORE INTO members/i.test(s.sql));
 if(join){stats.joinBatches++;stats.joinBatchesInFlight++;stats.peakJoinBatches=Math.max(stats.peakJoinBatches,stats.joinBatchesInFlight)}
 if(answer){stats.answerBatches++;stats.answerBatchesInFlight++;stats.peakAnswerBatches=Math.max(stats.peakAnswerBatches,stats.answerBatchesInFlight)}
 try{
  // Test-only latency injection at the real D1 answer batch boundary.
  if(answer||join)await new Promise(resolve=>setTimeout(resolve,35));
  return (await db.batch(statements.map(s=>s.raw))).map(capture);
 }finally{if(answer)stats.answerBatchesInFlight--;if(join)stats.joinBatchesInFlight--}
}}};
}
export class StationArenaRoomEvents extends ProductionRoomEvents{
 constructor(ctx,env){const m=metered(env.DB,true);super(ctx,{DB:m.db,ROOM_EVENTS:env.ROOM_EVENTS});this.measure=m.stats;this.generation=crypto.randomUUID();this.failPublish=false;this.pauseNext=false;this.releasePublish=null}
 async flush(id){this.measure.publicationFlushes++;if(this.pauseNext){this.pauseNext=false;await new Promise(resolve=>{this.releasePublish=resolve});this.releasePublish=null}if(this.failPublish){this.failPublish=false;throw Error('Synthetic publication failure')}return super.flush(id)}
 async testPause(){this.pauseNext=true;return true}
 async testRelease(){this.pauseNext=false;this.releasePublish?.();return true}
 async testFailure(){this.failPublish=true;return true}
 async testMetrics(){return {generation:this.generation,...this.measure}}
}
export default {async fetch(request,env){
 const u=new URL(request.url);
 // Test harness only; the production gateway has no such endpoints.
 const control=u.pathname.match(/^\/__synthetic\/([a-f0-9]{24})\/(metrics|fail|pause|release)$/);
 if(control){const stub=env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(control[1]));return Response.json(control[2]==='metrics'?await stub.testMetrics():control[2]==='pause'?await stub.testPause():control[2]==='release'?await stub.testRelease():await stub.testFailure())}
 const m=metered(env.DB);
 const r=await gateway.fetch(request,{DB:m.db,ROOM_EVENTS:env.ROOM_EVENTS,ASSETS:env.ASSETS});
 const headers=new Headers(r.headers);headers.set('x-test-d1-statements',String(m.stats.statements));
 if(m.stats.complete){headers.set('x-test-d1-read',String(m.stats.read));headers.set('x-test-d1-written',String(m.stats.written))}
 return new Response(r.body,{status:r.status,headers,...(r.webSocket?{webSocket:r.webSocket}:{})});
}};
