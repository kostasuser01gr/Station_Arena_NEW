// Owner-side analytics collector: fixed project scope, account aggregate only.
import {providerObservation} from './v7-provider-observation.mjs';
export const ARENA_WORKER='station-arena-new';
export const ARENA_DB='6955c847-d8c4-4255-a73a-ba12682e4985';
export const QUERY=`query ArenaResource($account: string,$start: string,$end: string,$day: Date){
 viewer{accounts(filter:{accountTag:$account}){
  arena:workersInvocationsAdaptive(limit:1,filter:{scriptName:"${ARENA_WORKER}",datetime_geq:$start,datetime_leq:$end}){sum{requests errors subrequests}}
  accountWorkers:workersInvocationsAdaptive(limit:1,filter:{datetime_geq:$start,datetime_leq:$end}){sum{requests errors subrequests}}
  arenaD1:d1AnalyticsAdaptiveGroups(limit:1,filter:{databaseId:"${ARENA_DB}",date_geq:$day,date_leq:$day}){sum{rowsRead rowsWritten readQueries writeQueries}}
  accountD1:d1AnalyticsAdaptiveGroups(limit:1,filter:{date_geq:$day,date_leq:$day}){sum{rowsRead rowsWritten readQueries writeQueries}}
 }}
}`;
export async function collectArenaUsage({request,accountId,observedAt,plan,release}){
 if(typeof request!=='function'||! /^[a-f0-9]{32}$/.test(accountId??'')||typeof observedAt!=='string'||!Number.isFinite(Date.parse(observedAt))||new Date(observedAt).toISOString()!==observedAt)throw Error('Explicit authenticated scope and UTC clock required');
 const day=observedAt.slice(0,10),windowStart=day+'T00:00:00Z';
 const raw=await request({method:'POST',path:'/graphql',body:{query:QUERY,variables:{account:accountId,start:windowStart,end:observedAt,day}}});
 const accounts=raw?.data?.viewer?.accounts;
 if(raw?.errors?.length||!Array.isArray(accounts)||accounts.length!==1)throw Error('Provider aggregate unavailable');
 const a=accounts[0];
 const report=(scope,w,d)=>providerObservation({observedAt,scope,windowStart,plan,release,data:{workersInvocationsAdaptive:a[w],d1AnalyticsAdaptiveGroups:a[d]}});
 return {observedAt,windowStart,project:report('project','arena','arenaD1'),account:report('account','accountWorkers','accountD1'),qualification:'Adaptive UTC-day aggregates only. Missing metrics are unavailable; shared quota comparisons require independently verified plan. No other project names, billing or raw events.'};
}
