import type { Attempt, AnswerOption, PlayerProfile } from '../domain/models';
export type PublicQuestion={id:string;categoryId:string;difficulty:number;prompt:{el:string;en:string};options:AnswerOption[];kind?:'multiple'|'sequence'};
export type ProfileData={profile:PlayerProfile;attempts:Attempt[];counts:{category:string;n:number}[];mastered:{id:string;category:string}[];totals:{attempts:number;correct:number;xp:number}};
export type PracticeRound={id:string;question:PublicQuestion};
export type Result={attempt:Attempt;correctOptionId?:string;correctOptionIds?:string[];explanation:{el:string;en:string};source:string};
export type Room={id:string;revision:number;realtime?:true;status:'lobby'|'active'|'finished';round:number;deadline:number;serverNow?:number;expiresAt?:number;host:boolean;players:{id:string;name:string;points:number;answered:number}[];question:PublicQuestion|null};
export class ApiError extends Error {
 readonly status:number;
 readonly retryAfterMs?:number;
 readonly kind:'http'|'invalid-response';
 readonly code?:string;
 constructor(status:number,message:string,retryAfterMs?:number,kind:'http'|'invalid-response'='http',code?:string){
  super(message);
  this.name='ApiError';
  this.status=status;
  this.retryAfterMs=retryAfterMs;
  this.kind=kind;
  this.code=code;
 }
}
function objectEnvelope(data:unknown):data is Record<string,unknown>{
 return typeof data==='object'&&data!==null&&!Array.isArray(data);
}
function nonemptyString(value:unknown):value is string{
 return typeof value==='string'&&value.trim().length>0;
}
function retryAfter(value:string|null):number|undefined{
 if(!value)return undefined;
 const raw=value.trim();
 const delay=/^\d+$/.test(raw)?Number(raw)*1000:Date.parse(raw)-Date.now();
 return Number.isFinite(delay)?Math.max(0,delay):undefined;
}
async function request<T>(path:string,body?:object):Promise<T>{
 const r=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000),headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const retry=retryAfter(r.headers.get('Retry-After'));
 let data:unknown;
 try{data=await r.json()}
 catch{
  if(r.ok)throw new ApiError(r.status,'Invalid server response',retry,'invalid-response');
  // Gateways can return HTML or empty bodies; retain the authoritative HTTP status.
  throw new ApiError(r.status,'Request failed',retry);
 }
 if(!r.ok){
  const payload=objectEnvelope(data)?data:undefined;
  const message=nonemptyString(payload?.error)?payload.error:'Request failed';
  const code=nonemptyString(payload?.code)?payload.code:undefined;
  throw new ApiError(r.status,message,retry,'http',code);
 }
 // All browser API routes return a JSON object at the root on success.
 // Nested nulls are legitimate; an error envelope is never an acknowledgement.
 if(!objectEnvelope(data)||Object.prototype.hasOwnProperty.call(data,'error'))
  throw new ApiError(r.status,'Invalid server response',retry,'invalid-response');
 return data as T;
}
// Share only concurrent, identical dashboard reads on this tab. Never retain
// authenticated responses after settlement or coalesce writes / realtime reads.
const coalescibleReads=new Set(['me','resume','v8/preferences']);
const pendingReads=new Map<string,Promise<unknown>>();
let activeMutations=0;
if(typeof window!=='undefined'){
 window.addEventListener('storage',()=>pendingReads.clear());
 window.addEventListener('pagehide',()=>pendingReads.clear());
}
export async function api<T>(path:string,body?:object):Promise<T>{
 if(body!==undefined){
  activeMutations++;pendingReads.clear();
  try{return await request<T>(path,body)}
  finally{activeMutations--;pendingReads.clear()}
 }
 if(activeMutations||!coalescibleReads.has(path))return request<T>(path);
 let pending=pendingReads.get(path);
 if(!pending){
  const read=request<unknown>(path);
  pendingReads.set(path,read);pending=read;
  const clear=()=>{if(pendingReads.get(path)===read)pendingReads.delete(path)};
  void read.then(clear,clear);
 }
 // Independent callers must not mutate each other's snapshots.
 return structuredClone(await pending) as T;
}
export type Exam={id:string;status:'active'|'finished';total:number;answered:number;position?:number;question:PublicQuestion|null;correct?:number;points?:number;expires?:number};

export type ResumeState={examId:string|null;roomId:string|null};
