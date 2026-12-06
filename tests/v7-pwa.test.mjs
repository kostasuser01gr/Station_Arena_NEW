import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const script=readFileSync(new URL('../public/sa-offline-sw.js',import.meta.url),'utf8');
test('offline SW intercepts only root navigation, never private API or other requests',async()=>{
 const handlers={},cached=new Map(),offline=new Response('<meta name="sa-public-offline" content="v7">',{headers:{'content-type':'text/html'}});
 const caches={open:async()=>({put:async(u,r)=>cached.set(String(u),r),match:async u=>cached.get(String(u))}),keys:async()=>[],delete:async()=>true};
 const origin='https://station-arena.test';
 let disconnected=false;const fetch=async()=>{if(disconnected)throw Error('offline');return offline.clone()};
 vm.runInNewContext(script,{self:{location:{origin},addEventListener:(name,fn)=>handlers[name]=fn},URL,Response,caches,fetch,Error});
 let pending;handlers.install({waitUntil:p=>pending=p});await pending;
 assert.deepEqual([...cached.keys()],[origin+'/offline.html']);
 for(const [path,method,mode] of [['/api/me','GET','navigate'],['/api/login','POST','navigate'],['/api/recovery/exchange','POST','navigate'],['/api/rooms/abc/events','GET','websocket'],['/?secret=synthetic','GET','navigate'],['/assets/x.js','GET','cors']]){
  let invoked=false;handlers.fetch({request:{url:origin+path,method,mode},respondWith:()=>{invoked=true}});assert.equal(invoked,false);
 }
 disconnected=true;handlers.fetch({request:{url:origin+'/',method:'GET',mode:'navigate'},respondWith:p=>pending=p});
 assert.match(await (await pending).text(),/sa-public-offline/);
});
