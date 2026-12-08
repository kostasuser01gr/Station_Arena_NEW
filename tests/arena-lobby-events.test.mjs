import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {lobbySocketName,notifyManagedLobby} from '../worker/arena-lobby-events.mjs';

// Stand-in only for the base platform class; uses the exact candidate DO methods.
const hooks=registerHooks({resolve(specifier,context,next){
 if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export class DurableObject {}',shortCircuit:true};
 return next(specifier,context);
}});
const {StationArenaRoomEvents}=await import('../worker/realtime.mjs');
hooks.deregister();
const code='a'.repeat(24);

function socket(id,overrides={}){
 const messages=[],closes=[];
 const attachment={managedLobby:code,session:id,player:'player-'+id,...overrides.attachment};
 return {id,messages,closes,readyState:1,bufferedAmount:overrides.bufferedAmount??0,
  deserializeAttachment:()=>attachment,
  send(payload){messages.push(JSON.parse(payload));},
  close(status){closes.push(status);this.readyState=3;}
 };
}
function object(sockets,admitted,enabled='1'){
 let queries=0;
 const db={prepare(sql){assert.match(sql,/SELECT s.id session/);return {bind:(boundCode,at,...ids)=>({all:async()=>{
  assert.equal(boundCode,code);queries++;
  return {results:ids.filter(id=>admitted.includes(id)).map(id=>({session:id,player:'player-'+id,expires:at+60000}))};
 }})};}};
 const instance=new StationArenaRoomEvents({getWebSockets:()=>sockets},{DB:db,SA_ARENA_MODEL:enabled});
 return {instance,queries:()=>queries};
}

test('lobby observer invalidations coalesce; sessions and membership revalidate in one batch',async()=>{
 const sockets=Array.from({length:25},(_,i)=>socket(String(i)));
 const dropped=socket('inactive'),slow=socket('slow',{bufferedAmount:4097}),stale=socket('stale',{attachment:{player:'mismatched'}});
 const {instance,queries}=object([...sockets,dropped,slow,stale],[...sockets.map(s=>s.id),'slow','stale']);
 const publications=Array.from({length:30},()=>instance.invalidateManagedLobby(code));
 assert.ok(publications.every(p=>p===publications[0]));
 await Promise.all(publications);
 assert.equal(queries(),1);
 for(const s of sockets)assert.deepEqual(s.messages,[{version:1,kind:'lobby-dirty',code}]);
 for(const s of [dropped,slow,stale])assert.equal(s.messages.length,0);
 assert.deepEqual(dropped.closes,[1008]);assert.deepEqual(stale.closes,[1008]);assert.deepEqual(slow.closes,[1013]);
});
test('managed publication is disabled by default and has a distinct routing key',async()=>{
 const observer=socket('observer');
 const {instance,queries}=object([observer],[observer.id],'0');
 await instance.invalidateManagedLobby(code);
 assert.equal(queries(),0);
 assert.equal(observer.messages.length,0);
 assert.notEqual(lobbySocketName(code),code);
 let destination,notified=0;const work=[];
 const env={SA_ARENA_MODEL:'1',ROOM_EVENTS:{idFromName(name){destination=name;return name;},get(){return {invalidateManagedLobby(value){assert.equal(value,code);notified++;}}}}};
 await notifyManagedLobby(env,code,{waitUntil(p){work.push(p);}});
 await Promise.all(work);
 assert.deepEqual({destination,notified},{destination:'arena-lobby:'+code,notified:1});
});
