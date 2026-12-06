// Explicit public-only offline fallback; never cache app HTML, API, credentials, or mutations.
const CACHE='station-arena-new:offline-v7-1', PREFIX='station-arena-new:offline-', OFFLINE='/offline.html';
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const url=new URL(OFFLINE,self.location.origin);
 const res=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error'});
 if(!res.ok||!res.headers.get('content-type')?.includes('text/html'))throw Error('Offline shell unavailable');
 const text=await res.clone().text();
 if(text.length>16384||!text.includes('name="sa-public-offline" content="v7"'))throw Error('Offline shell rejected');
 const cache=await caches.open(CACHE);await cache.put(url,res);
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key);
 // No clients.claim or skipWaiting: never force update/reload during an active quiz.
})()));
self.addEventListener('fetch',event=>{
 const r=event.request,u=new URL(r.url);
 if(r.method!=='GET'||r.mode!=='navigate'||u.origin!==self.location.origin||u.pathname!=='/'||u.search)return;
 event.respondWith(fetch(r).catch(async()=>{
  const cache=await caches.open(CACHE),shell=await cache.match(new URL(OFFLINE,self.location.origin));
  return shell??new Response('Offline. Reconnect to continue.',{status:503,headers:{'Content-Type':'text/plain','Cache-Control':'no-store'}});
 }));
});
