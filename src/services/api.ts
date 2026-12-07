import type { Attempt, AnswerOption, PlayerProfile } from '../domain/models';
export type PublicQuestion={id:string;categoryId:string;difficulty:number;prompt:{el:string;en:string};options:AnswerOption[];kind?:'multiple'|'sequence'};
export type ProfileData={profile:PlayerProfile;attempts:Attempt[];counts:{category:string;n:number}[];mastered:{id:string;category:string}[];totals:{attempts:number;correct:number;xp:number}};
export type PracticeRound={id:string;question:PublicQuestion};
export type Result={attempt:Attempt;correctOptionId?:string;correctOptionIds?:string[];explanation:{el:string;en:string};source:string};
export type Room={id:string;revision:number;realtime?:true;status:'lobby'|'active'|'finished';round:number;deadline:number;serverNow?:number;expiresAt?:number;host:boolean;players:{id:string;name:string;points:number;answered:number}[];question:PublicQuestion|null};
export class ApiError extends Error {constructor(public status:number,message:string,public retryAfterMs?:number){super(message)}}
function retryAfter(value:string|null):number|undefined{
 if(!value)return undefined;
 const raw=value.trim();
 const delay=/^\d+$/.test(raw)?Number(raw)*1000:Date.parse(raw)-Date.now();
 return Number.isFinite(delay)?Math.max(0,delay):undefined;
}
export async function api<T>(path:string,body?:object):Promise<T>{const r=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000),headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json().catch(()=>({error:'Invalid server response'}));if(!r.ok)throw new ApiError(r.status,data.error??'Request failed',retryAfter(r.headers.get('Retry-After')));return data as T;}
export type Exam={id:string;status:'active'|'finished';total:number;answered:number;position?:number;question:PublicQuestion|null;correct?:number;points?:number;expires?:number};

export type ResumeState={examId:string|null;roomId:string|null};
