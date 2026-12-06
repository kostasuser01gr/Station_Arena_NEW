// Private operator-side provisioning only. Never expose this module as an HTTP route.
import {hash} from './index.mjs';
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
export const inviteVerifier=code=>hash('station-arena-v8-activation:'+code);
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
// Deterministic normalization; names are recognition attributes, never credentials.
export function normalizeAlias(value){
 if(typeof value!=='string'||value.length>192||/[\p{Cc}\p{Cf}]/u.test(value))return null;
 const s=value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/ς/g,'σ').trim().replace(/ +/g,' ');
 if(!s||s.length>96||!/^[\p{Script=Greek}\p{Script=Latin}]+(?:[ '’-][\p{Script=Greek}\p{Script=Latin}]+)*$/u.test(s))return null;
 if(/\p{Script=Greek}/u.test(s)&&/\p{Script=Latin}/u.test(s))return null;
 return s.replace(/’/g,"'");
}
// Mechanical Greek-to-Latin rendering (not a claim of personal spelling preference).
// Latin canonical names remain Latin; uncertain inverse spellings require confirmed aliases.
const greekPairs={αι:'ai',ει:'ei',οι:'oi',ου:'ou',υι:'yi',γγ:'ng',γκ:'gk',γχ:'nch',γξ:'nx',μπ:'mp',ντ:'nt',τσ:'ts',τζ:'tz'};
const greekLetters={α:'a',β:'v',γ:'g',δ:'d',ε:'e',ζ:'z',η:'i',θ:'th',ι:'i',κ:'k',λ:'l',μ:'m',ν:'n',ξ:'x',ο:'o',π:'p',ρ:'r',σ:'s',τ:'t',υ:'y',φ:'f',χ:'ch',ψ:'ps',ω:'o'};
export function transliterateAlias(value){
 const key=normalizeAlias(value);if(!key)return null;
 if(!/\p{Script=Greek}/u.test(key))return key;
 let out='';for(let i=0;i<key.length;i++){const pair=key.slice(i,i+2);if(Object.hasOwn(greekPairs,pair)){out+=greekPairs[pair];i++}else out+=greekLetters[key[i]]??key[i]}
 return normalizeAlias(out);
}
export function recognitionKeys(displayName,confirmedAliases=[]){
 const canonical=normalizeAlias(displayName),explicit=confirmedAliases.map(normalizeAlias);
 if(!canonical||explicit.includes(null))throw Error('Invalid approved alias');
 const keys=[...new Set([canonical,...explicit,...[canonical,...explicit].map(transliterateAlias)])];
 if(keys.includes(null))throw Error('Invalid transliteration');
 return keys;
}
export function normalizeRoster(entries){
 if(!Array.isArray(entries)||!entries.length||entries.length>25)throw Error('Invalid bounded roster');
 const seen=new Set(),aliasIndex=new Map();
 const normalized=entries.map(e=>{
  if(!e||typeof e.registryId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(e.registryId)||seen.has(e.registryId)||!['member','operator'].includes(e.role)||!['real','test'].includes(e.classification)||typeof e.evidenceRef!=='string'||!e.evidenceRef.trim()||e.evidenceRef.length>160||!Array.isArray(e.aliases)||e.aliases.length>12)throw Error('Invalid approved roster entry');
  seen.add(e.registryId);
  const displayName=typeof e.displayName==='string'?e.displayName.trim().normalize('NFC'):'';
  const keys=recognitionKeys(displayName,e.aliases);
  for(const key of keys){const ids=aliasIndex.get(key)??[];ids.push(e.registryId);aliasIndex.set(key,ids)}
  return {id:e.registryId,displayName,keys,role:e.role,classification:e.classification,evidenceRef:e.evidenceRef};
 });
 return {entries:normalized,collisionCount:[...aliasIndex.values()].filter(x=>x.length>1).length};
}
// Requires independently authorized operator input. New IDs only. Existing IDs cause
// the whole transaction to fail; no historical name matching or implicit linking.
export async function provisionRegistry(db,entries,{now=Date.now(),ttlMs=86400000}={}){
 if(!Number.isSafeInteger(now)||now<=0||!Number.isSafeInteger(ttlMs)||ttlMs<60000||ttlMs>604800000)throw Error('Invalid invitation window');
 const roster=normalizeRoster(entries),issued=[],statements=[];
 for(const e of roster.entries){
  const code=token(),verifier=await inviteVerifier(code);
  statements.push(q(db,'INSERT INTO players(id,name,token_hash) VALUES(?,?,?)',e.id,e.displayName,await hash(token())));
  statements.push(q(db,"INSERT INTO v8_participant_registry(player_id,state,role,created_at,evidence_ref) VALUES(?,'pending',?,?,?)",e.id,e.role,now,e.evidenceRef));
  for(const key of e.keys)statements.push(q(db,'INSERT INTO v8_participant_aliases(alias_key,player_id) VALUES(?,?)',key,e.id));
  statements.push(q(db,'INSERT INTO v8_activation_invitations(player_id,verifier,issued_at,expires_at) VALUES(?,?,?,?)',e.id,verifier,now,now+ttlMs));
  statements.push(q(db,'INSERT INTO participant_provenance(player_id,classification,evidence_ref,recorded_at) VALUES(?,?,?,?)',e.id,e.classification,e.evidenceRef,now));
  issued.push({playerId:e.id,code,expiresAt:now+ttlMs});
 }
 // D1 batch is atomic. Keep roster batches small; never emit invite material to CI/public logs.
 if(statements.length>100)throw Error('Provision in smaller authorized batches');
 await db.batch(statements);
 // Count collisions across the complete private registry, including prior provision batches.
 const collisions=await db.prepare('SELECT COUNT(*) n FROM (SELECT alias_key FROM v8_participant_aliases GROUP BY alias_key HAVING COUNT(*)>1)').bind().first();
 return {issued,collisionCount:collisions.n};
}
export async function replacePendingInvitation(db,id,{now=Date.now(),ttlMs=86400000}={}){
 if(!Number.isSafeInteger(now)||now<=0||!Number.isSafeInteger(ttlMs)||ttlMs<60000||ttlMs>604800000)throw Error('Invalid invitation window');
 const code=token(),verifier=await inviteVerifier(code);
 const r=await q(db,"INSERT INTO v8_activation_invitations(player_id,verifier,issued_at,expires_at) SELECT r.player_id,?,?,? FROM v8_participant_registry r JOIN players p ON p.id=r.player_id WHERE r.player_id=? AND r.state='pending' AND p.active=1 ON CONFLICT(player_id) DO UPDATE SET verifier=excluded.verifier,issued_at=excluded.issued_at,expires_at=excluded.expires_at",verifier,now,now+ttlMs,id).run();
 if(r.meta.changes!==1)throw Error('Pending registry identity required');
 return {playerId:id,code,expiresAt:now+ttlMs};
}
export async function suspendRegistryIdentity(db,id){
 await db.batch([
 q(db,"UPDATE v8_participant_registry SET state='suspended' WHERE player_id=?",id),
 q(db,"UPDATE players SET active=0 WHERE id=? AND EXISTS(SELECT 1 FROM v8_participant_registry WHERE player_id=? AND state='suspended')",id,id),
 q(db,"DELETE FROM sessions WHERE player_id=? AND EXISTS(SELECT 1 FROM v8_participant_registry WHERE player_id=? AND state='suspended')",id,id),
 q(db,"DELETE FROM recovery_credentials WHERE player_id=? AND EXISTS(SELECT 1 FROM v8_participant_registry WHERE player_id=? AND state='suspended')",id,id),
 q(db,"DELETE FROM v8_activation_invitations WHERE player_id=? AND EXISTS(SELECT 1 FROM v8_participant_registry WHERE player_id=? AND state='suspended')",id,id)
 ]);
}

export async function replaceRegistryAliases(db,id,displayName,aliases){
 if(!Array.isArray(aliases)||aliases.length>12||typeof displayName!=='string')throw Error('Explicit approved aliases required');
 const name=displayName.trim().normalize('NFC'),keys=recognitionKeys(name,aliases);
 const existing=await q(db,'SELECT player_id FROM v8_participant_registry WHERE player_id=?',id).first();if(!existing)throw Error('Registry identity required');
 await db.batch([q(db,'UPDATE players SET name=? WHERE id=? AND EXISTS(SELECT 1 FROM v8_participant_registry WHERE player_id=?)',name,id,id),q(db,'DELETE FROM v8_participant_aliases WHERE player_id=?',id),...keys.map(key=>q(db,'INSERT INTO v8_participant_aliases(alias_key,player_id) VALUES(?,?)',key,id))]);
 return {collisionCount:(await q(db,'SELECT COUNT(*) n FROM (SELECT alias_key FROM v8_participant_aliases GROUP BY alias_key HAVING COUNT(*)>1)').first()).n};
}
export async function reactivateRegistryIdentity(db,id,{now=Date.now(),ttlMs=86400000}={}){
 if(!Number.isSafeInteger(now)||now<=0||!Number.isSafeInteger(ttlMs)||ttlMs<60000||ttlMs>604800000)throw Error('Invalid invitation window');
 const code=token(),verifier=await inviteVerifier(code);
 await db.batch([
 q(db,"INSERT INTO v8_activation_invitations(player_id,verifier,issued_at,expires_at) SELECT player_id,?,?,? FROM v8_participant_registry WHERE player_id=? AND state='suspended' ON CONFLICT(player_id) DO NOTHING",verifier,now,now+ttlMs,id),
 q(db,"UPDATE players SET active=1 WHERE id=? AND EXISTS(SELECT 1 FROM v8_activation_invitations i JOIN v8_participant_registry r ON r.player_id=i.player_id WHERE i.player_id=? AND i.verifier=? AND r.state='suspended')",id,id,verifier),
 q(db,"UPDATE v8_participant_registry SET state='pending',activated_at=NULL WHERE player_id=? AND state='suspended' AND EXISTS(SELECT 1 FROM v8_activation_invitations i WHERE i.player_id=? AND i.verifier=?)",id,id,verifier)
 ]);
 const row=await q(db,"SELECT 1 FROM v8_activation_invitations i JOIN v8_participant_registry r ON r.player_id=i.player_id WHERE i.player_id=? AND i.verifier=? AND r.state='pending'",id,verifier).first();if(!row)throw Error('Suspended registry identity required');
 return {playerId:id,code,expiresAt:now+ttlMs};
}

 // Private delivery only; never output this URL to public logs or Git history.
export function privateInvitationLink(origin,code){
 const url=new URL(origin);
 if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!/^[a-f0-9]{64}$/.test(code))throw Error('Invalid approved invitation origin or token');
 url.hash='invite='+code;return url.href;
}

// Private domain functions only; no HTTP route or provider execution authority.
// The production contract is strict. Synthetic fixture admission is a separate
// explicitly scoped entrypoint and cannot establish production authorization.
export function validateApprovedCoreRoster(entries){
 const roster=normalizeRoster(entries);
 if(roster.entries.length!==19)throw Error('Core requires exactly 19 permanent identities');
 if(roster.entries.some(e=>e.classification!=='real'||e.role!=='member'||e.evidenceRef==='synthetic-fixture-only'))throw Error('Core requires real member provenance');
 if(roster.collisionCount!==0)throw Error('Core requires zero shared recognition keys');
 const keys=roster.entries.flatMap(e=>e.keys);
 if(keys.length!==37||new Set(keys).size!==37)throw Error('Core requires exactly 37 distinct recognition keys');
 return roster;
}
function validateSyntheticRoster(entries){
 const roster=normalizeRoster(entries);
 if(roster.entries.some(e=>e.evidenceRef!=='synthetic-fixture-only'))throw Error('Explicit synthetic fixture provenance required');
 const keys=new Map();
 for(const e of roster.entries)for(const k of e.keys)keys.set(k,(keys.get(k)??0)+1);
 for(const e of roster.entries)if(!e.keys.some(k=>keys.get(k)===1))throw Error('Approved unique name variation required');
 return roster;
}
async function provisionInitialRoster(db,roster,now){
 if(!Number.isSafeInteger(now)||now<=0)throw Error('Invalid timestamp');
 // Fast rejection only. This read is not the exclusive admission mechanism.
 const existing=await db.prepare('SELECT COUNT(*) n FROM v8_participant_registry').bind().first();
 if(existing.n!==0)throw Error('Initial roster must be empty; reconciliation requires independent authorization');
 const statements=[];
 for(const [i,e] of roster.entries.entries()){
  statements.push(q(db,'INSERT INTO players(id,name,token_hash) VALUES(?,?,?)',e.id,e.displayName,await hash(token())));
  // The first registry write checks emptiness INSIDE the atomic D1 batch.
  // Existing CHECK(state IN (...)) rejects the invalid state, aborting the
  // entire transaction including the preceding players insert and triggers.
  // No separate lock row, migration, OR IGNORE, or partial-write fallback.
  const state=i===0?"CASE WHEN EXISTS(SELECT 1 FROM v8_participant_registry) OR EXISTS(SELECT 1 FROM v8_activation_invitations) OR EXISTS(SELECT 1 FROM v8_legacy_links) THEN 'initial-admission-rejected' ELSE 'active' END":"'active'";
  statements.push(q(db,"INSERT INTO v8_participant_registry(player_id,state,role,created_at,activated_at,evidence_ref) VALUES(?,"+state+",'member',?,?,?)",e.id,now,now,e.evidenceRef));
  for(const key of e.keys)statements.push(q(db,'INSERT INTO v8_participant_aliases(alias_key,player_id) VALUES(?,?)',key,e.id));
  statements.push(q(db,'INSERT INTO participant_provenance(player_id,classification,evidence_ref,recorded_at) VALUES(?,?,?,?)',e.id,e.classification,e.evidenceRef,now));
 }
 if(statements.length>100)throw Error('Atomic roster exceeds supported statement bound');
 // Failure or unknown result is propagated; never automatically retry.
 await db.batch(statements);
 return {count:roster.entries.length,collisionCount:roster.collisionCount,invitationCount:0};
}
// Authorization and comparison with the exact privately approved mapping are
// independent prerequisites; these functions cannot establish either.
export async function provisionSelfDeclaredRegistry(db,entries,{now=Date.now()}={}){
 return provisionInitialRoster(db,validateApprovedCoreRoster(entries),now);
}
// Only for ephemeral synthetic fixture databases. Not a production path.
export async function provisionSyntheticSelfDeclaredRegistry(db,entries,{now=Date.now()}={}){
 return provisionInitialRoster(db,validateSyntheticRoster(entries),now);
}
