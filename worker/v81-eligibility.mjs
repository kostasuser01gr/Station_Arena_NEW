// Server-only eligibility authority. No endpoint, plaintext aliases or public hashes.
import {normalizeAlias} from './v8-registry.mjs';
import {hash} from './index.mjs';
const utf8=new TextEncoder();
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
export const configBinding='SA_V81_ELIGIBILITY';
const domain='station-arena/v8.1/recognition/v1\0';
const maxBytes=5000;
export async function makeRecognizer(secret){
 if(typeof secret!=='string'||!hex.test(secret))throw Error('Invalid recognition key');
 const bytes=Uint8Array.from(secret.match(/../g),bit=>parseInt(bit,16));
 const key=await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return async name=>Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,utf8.encode(domain+name))),b=>b.toString(16).padStart(2,'0')).join('');
}
let cached=null;
export async function readEligibility(raw,scope='production'){
 const classification=scope==='production'?'real':scope==='synthetic'?'test':null;
 if(!classification||typeof raw!=='string'||raw.length>maxBytes||utf8.encode(raw).length>maxBytes)throw Error('Eligibility missing or oversized');
 if(cached?.raw===raw&&cached.scope===scope)return cached.parsed;
 const parsed=(async()=>{
  const x=JSON.parse(raw);
  if(!exact(x,['schema','scope','key','members'])||x.schema!==1||x.scope!==scope||!Array.isArray(x.members)||x.members.length!==19)throw Error('Invalid eligibility configuration');
  const ids=new Set(),index=new Map(),canonical=[];
  const hmac=await makeRecognizer(x.key);
  for(const item of x.members){
   if(!exact(item,['id','label','keys'])||typeof item.id!=='string'||!uuid.test(item.id)||ids.has(item.id)||typeof item.label!=='string'||item.label!==item.label.trim().normalize('NFC')||!normalizeAlias(item.label)||!Array.isArray(item.keys)||!item.keys.length||item.keys.length>12)throw Error('Invalid eligibility member');
   ids.add(item.id);
   if(!item.keys.includes(await hmac(normalizeAlias(item.label))))throw Error('Canonical name missing');
   const member=Object.freeze({id:item.id,label:item.label,classification});
   for(const k of item.keys){
    if(typeof k!=='string'||!hex.test(k)||index.has(k))throw Error('Ambiguous eligibility key');
    index.set(k,member);
   }
   canonical.push([item.id,item.label,[...item.keys].sort()]);
  }
  if(index.size!==37)throw Error('Expected exactly 37 keys');
  canonical.sort(([a],[b])=>a<b?-1:a>b?1:0);
  const marker='sa-v81:v1:'+scope+':'+await hash(JSON.stringify(canonical));
  return Object.freeze({classification,marker,size:ids.size,keyCount:index.size,
    recognize:async input=>{const normalized=normalizeAlias(input);return normalized?index.get(await hmac(normalized))??null:null;}});
 })();
 cached={raw,scope,parsed};
 try{return await parsed;}catch(e){if(cached?.parsed===parsed)cached=null;throw e;}
}
