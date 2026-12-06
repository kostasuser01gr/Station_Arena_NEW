// CI-only transport experiment. Not an entrypoint or binding in production.
import {DurableObject} from 'cloudflare:workers';
import app,{hash} from '../worker/index.mjs';
export class StationArenaRoomEvents extends DurableObject {
 constructor(ctx,env){
  super(ctx,env);
  this.ctx=ctx;
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS events(revision INTEGER PRIMARY KEY, operation TEXT NOT NULL UNIQUE)');
 }
 async fetch(request){
  if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response(null,{status:426});
  const snapshot=JSON.parse(decodeURIComponent(request.headers.get('x-benchmark-snapshot')??''));
  const [client,server]=Object.values(new WebSocketPair());
  this.ctx.acceptWebSocket(server);
  server.serializeAttachment({expires:Date.now()+180000});
  const revision=this.ctx.storage.sql.exec('SELECT COALESCE(MAX(revision),0) AS revision FROM events').one().revision;
  server.send(JSON.stringify({version:1,kind:'snapshot',revision,snapshot}));
  return new Response(null,{status:101,webSocket:client});
 }
 publish(operation,event){
  const sql=this.ctx.storage.sql;
  if(sql.exec('SELECT revision FROM events WHERE operation=?',operation).toArray().length)return {duplicate:true,sent:0};
  const {revision}=sql.exec('INSERT INTO events(operation) VALUES(?) RETURNING revision',operation).one();
  const message=JSON.stringify({version:1,revision,operation,...event,at:Date.now()});
  let sent=0;
  for(const socket of this.ctx.getWebSockets()){
   if(socket.deserializeAttachment()?.expires<=Date.now()){socket.close(1008,'Expired benchmark connection');continue}
   try{socket.send(message);sent++}catch{try{socket.close(1011,'Reconnect')}catch{}}
  }
  return {duplicate:false,sent};
 }
 webSocketMessage(socket){socket.close(1008,'Read-only event stream')}
 webSocketClose(socket,code){try{socket.close(code===1006?1011:code,'Closed')}catch{}}
 webSocketError(socket){try{socket.close(1011,'Reconnect')}catch{}}
}
function metered(db){
 const stats={read:0,written:0,statements:0,complete:true};
 function capture(result){
  stats.statements++;
  const r=result?.meta?.rows_read,w=result?.meta?.rows_written;
  if(!Number.isFinite(r)||!Number.isFinite(w))stats.complete=false;
  else{stats.read+=r;stats.written+=w}
  return result;
 }
 function wrap(raw){return {raw,bind(...values){return wrap(raw.bind(...values))},async all(){return capture(await raw.all())},async run(){return capture(await raw.run())},async first(){return (capture(await raw.all()).results??[])[0]??null}}}
 return {stats,db:{prepare(sql){return wrap(db.prepare(sql))},async batch(statements){return (await db.batch(statements.map(s=>s.raw))).map(capture)}}};
}
function headersWithMetrics(response,stats,extra={}){
 const headers=new Headers(response.headers);
 headers.set('x-benchmark-d1-statements',String(stats.statements));
 if(stats.complete){headers.set('x-benchmark-d1-read',String(stats.read));headers.set('x-benchmark-d1-written',String(stats.written))}
 for(const [key,value] of Object.entries(extra))headers.set(key,String(value));
 return headers;
}
export default {async fetch(request,env){
 const url=new URL(request.url),m=metered(env.DB),appEnv={DB:m.db};
 const stream=url.pathname.match(/^\/api\/rooms\/([a-f0-9]{24})\/events$/);
 if(stream){
  if(env.MODE!=='events')return new Response(null,{status:404});
  if(request.method!=='GET'||request.headers.get('Origin')!==url.origin||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response(null,{status:403});
  const auth=await app.fetch(new Request(url.origin+'/api/rooms/'+stream[1],{headers:{Cookie:request.headers.get('Cookie')??''}}),appEnv);
  if(!auth.ok)return new Response(auth.body,{status:auth.status,headers:headersWithMetrics(auth,m.stats)});
  const view=await auth.json();
  const stub=env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(stream[1]));
  const upgraded=await stub.fetch('https://room.internal/connect',{headers:{Upgrade:'websocket','x-benchmark-snapshot':encodeURIComponent(JSON.stringify(view))}});
  return new Response(null,{status:upgraded.status,headers:headersWithMetrics(upgraded,m.stats,{'x-benchmark-do-requests':1}),webSocket:upgraded.webSocket});
 }
 const mutation=url.pathname.match(/^\/api\/rooms\/([a-f0-9]{24})\/(advance|answer)$/);
 const input=mutation&&request.method==='POST'?await request.clone().json().catch(()=>null):null;
 const result=await app.fetch(request,appEnv);
 let extra={};
 if(env.MODE==='events'&&mutation&&input&&result.ok&&request.method==='POST'){
  const [_,room,action]=mutation;
  const dto=await result.clone().json();
  let event,operation;
  if(action==='advance'){event={kind:'round',round:dto.round,status:dto.status};operation='advance:'+input.round}
  else{
   const token=request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-sa_new_session=([a-f0-9]{64})(?:;|$)/)?.[1];
   const actor=token&&await m.db.prepare('SELECT player_id FROM sessions WHERE id=? AND expires>?').bind(await hash(token),Date.now()).first();
   if(dto.accepted!==true||!actor)throw Error('Missing authoritative accepted actor');
   operation='answer:'+input.round+':'+actor.player_id;
   event={kind:'answered',round:input.round,playerId:actor.player_id};
  }
  const p=await env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName(room)).publish(operation,event);
  extra={'x-benchmark-do-requests':1,'x-benchmark-ws-sent':p.sent,'x-benchmark-duplicate':Number(p.duplicate)};
 }
 return new Response(result.body,{status:result.status,headers:headersWithMetrics(result,m.stats,extra)});
}};
