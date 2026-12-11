// Operator-only. Never import into a public HTTP handler or expose plan IDs.
import {prepareProvenance} from './v7-provenance.mjs';
export const RETENTION_MS=30*86400000;
export const MAX_RETENTION=100;
const identity='station-arena-new:ed77168a-1734-4671-9bb5-88efb5c18205';
const q=(db,sql,...params)=>db.prepare(sql).bind(...params);
const clock=now=>{if(!Number.isSafeInteger(now)||now<RETENTION_MS)throw Error('Explicit UTC epoch required');return now};
async function assertDatabase(db){const row=await q(db,'SELECT deployment_id FROM sa_new_identity WHERE singleton=1').first();if(row?.deployment_id!==identity)throw Error('Station Arena database identity mismatch');}
const predicates={
 practice:"expires<? AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.id=practice.id) AND NOT EXISTS(SELECT 1 FROM v8_practice_operations o WHERE o.practice_id=practice.id)",
 sessions:"expires<? AND NOT EXISTS(SELECT 1 FROM arena_lobby_presence l WHERE l.session_id=sessions.id)"
};
const unknown="FROM players p LEFT JOIN participant_provenance v ON v.player_id=p.id WHERE v.player_id IS NULL";
const count=(sql,params=[])=>({sql,params});
export async function inspectMaintenance(db,now){
 clock(now);await assertDatabase(db);const cutoff=now-RETENTION_MS;
 const checks={
  unclassified:count("SELECT count(*) n "+unknown),
  unclassifiedWithAttempts:count("SELECT count(*) n "+unknown+" AND EXISTS(SELECT 1 FROM attempts a WHERE a.player_id=p.id)"),
  unclassifiedWithRegistry:count("SELECT count(*) n "+unknown+" AND EXISTS(SELECT 1 FROM v8_participant_registry r WHERE r.player_id=p.id)"),
  unclassifiedWithLiveSession:count("SELECT count(*) n "+unknown+" AND EXISTS(SELECT 1 FROM sessions s WHERE s.player_id=p.id AND s.expires>?)",[now]),
  expiredPractice:count("SELECT count(*) n FROM practice WHERE expires<=?",[now]),
  expiredExams:count("SELECT count(*) n FROM exams WHERE status='active' AND expires<=?",[now]),
  expiredLegacyRooms:count("SELECT count(*) n FROM rooms WHERE status<>'finished' AND MAX(created,deadline)<=?",[now-86400000]),
  recoveryCredentials:count("SELECT count(*) n FROM recovery_credentials"),
  eligiblePractice:count("SELECT count(*) n FROM practice WHERE "+predicates.practice,[cutoff]),
  eligibleSessions:count("SELECT count(*) n FROM sessions WHERE "+predicates.sessions,[cutoff])
 };
 const stats={};for(const [key,c] of Object.entries(checks)){
  const r=await q(db,c.sql,...c.params).first();if(!Number.isSafeInteger(r?.n)||r.n<0)throw Error('Incomplete audit: '+key);stats[key]=r.n;
 }
 return {observedAt:now,cutoff,stats,policy:'PRESERVE_HISTORY_AND_UNKNOWN_IDENTITIES',automaticDeletion:false};
}
export async function planRetention(db,now,limit=MAX_RETENTION){
 clock(now);await assertDatabase(db);
 if(!Number.isInteger(limit)||limit<1||limit>MAX_RETENTION)throw Error('Invalid retention limit');
 const cutoff=now-RETENTION_MS,entries=[];
 for(const table of ['practice','sessions']){
  const available=limit-entries.length;if(!available)break;
  const r=await q(db,"SELECT id FROM "+table+" WHERE "+predicates[table]+" ORDER BY expires,id LIMIT ?",cutoff,available).all();
  for(const {id} of r.results??[])entries.push({table,id});
 }
 return {schema:1,cutoff,entries};
}
// A reviewed, exact plan is required. Each DELETE rechecks all references and
// the cutoff at execution; no inferred provenance, no attempts/rooms/exams.
export async function prepareRetention(db,plan,now){
 clock(now);await assertDatabase(db);
 if(!plan||plan.schema!==1||!Number.isSafeInteger(plan.cutoff)||plan.cutoff<0||plan.cutoff>now-RETENTION_MS||!Array.isArray(plan.entries)||plan.entries.length>MAX_RETENTION)throw Error('Invalid reviewed retention plan');
 const seen=new Set(),out=[];
 for(const e of plan.entries){
  if(!e||Object.keys(e).sort().join(',')!=='id,table'||!Object.hasOwn(predicates,e.table)||typeof e.id!=='string'||e.id.length<1||e.id.length>128||seen.has(e.table+':'+e.id))throw Error('Invalid retention entry');
  seen.add(e.table+':'+e.id);
  out.push(q(db,'DELETE FROM '+e.table+' WHERE id=? AND '+predicates[e.table]+' AND EXISTS(SELECT 1 FROM sa_new_identity WHERE singleton=1 AND deployment_id=?)',e.id,plan.cutoff,identity));
 }
 return out;
}
// Exact evidence mapping only; reuse the existing conflict-atomic provenance gate.
export async function prepareHistoricalReconciliation(db,manifest,now){
 clock(now);await assertDatabase(db);
 return prepareProvenance(db,manifest,now);
}
