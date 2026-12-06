// V8 private administrative domain candidate. No HTTP, CLI, MCP, provider or
// authentication adapter is exposed. These functions are NOT authorization.
// Only a future independently authenticated, explicitly permitted owner adapter
// may supply the attribution and scope. Participant IDs are FK attribution only.
// Never invoke against production while the canonical authorization gates are locked.
import {recognitionKeys} from '../worker/v8-registry.mjs';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const itemId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const validScope=x=>x==='real'||x==='test';
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>q(db,sql,...args).first();
const all=async(db,sql,...args)=>(await q(db,sql,...args).all()).results;
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const fail=(code)=>{throw Object.assign(new Error(code),{code})};
const exact=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).sort().join(',')===fields;
const time=n=>{if(!Number.isSafeInteger(n)||n<=0)fail('INVALID_TIME');return n};
const text=(v,max,required=false)=>{if(typeof v!=='string'||v.length>max||/[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f]/u.test(v))fail('INVALID_CONTENT');const s=v.trim().normalize('NFC');if(required&&!s)fail('INVALID_CONTENT');return s};
// Never infer the administrative principal from these fields. The existing
// schema requires a participant FK for attribution; all quiz profiles stay members.
const registryScope="SELECT r.player_id FROM v8_participant_registry r JOIN participant_provenance v ON v.player_id=r.player_id JOIN players p ON p.id=r.player_id WHERE r.player_id=? AND v.classification=? AND r.role='member' AND r.activated_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM v8_legacy_links l WHERE l.registry_player_id=r.player_id)";
const activeScope=registryScope+" AND r.state='active' AND p.active=1";
async function checkAttribution(db,ctx){
 if(!exact(ctx,'attributionId,scope')||!uuid(ctx.attributionId)||!validScope(ctx.scope))fail('INVALID_ATTRIBUTION');
 if(!await first(db,registryScope,ctx.attributionId,ctx.scope))fail('ATTRIBUTION_UNAVAILABLE');
}
async function checkTarget(db,ctx,id){
 await checkAttribution(db,ctx);if(!uuid(id)||!await first(db,registryScope,id,ctx.scope))fail('PROFILE_UNAVAILABLE');
}
export function normalizeTeamCreate(b){
 if(!exact(b,'description,kind,operationId,target,title')||!uuid(b.operationId)||!['goal','challenge','activity','announcement'].includes(b.kind)||!Number.isInteger(b.target)||b.target<0||b.target>250||(b.kind==='announcement'?b.target!==0:b.target<1))fail('INVALID_TEAM_ITEM');
 return {operationId:b.operationId,kind:b.kind,title:text(b.title,120,true),description:text(b.description,800),target:b.target};
}
export async function createTeamItem(db,ctx,input,{now=Date.now()}={}){
 await checkAttribution(db,ctx);const b=normalizeTeamCreate(input);time(now);
 const id=(await hash('v8-admin-item:'+ctx.attributionId+':'+ctx.scope+':'+b.operationId)).slice(0,32);
 const fingerprint=await hash(JSON.stringify([b.kind,b.title,b.description,b.target]));
 const read=()=>first(db,'SELECT create_hash FROM v8_team_items WHERE id=? AND creator_id=? AND audience=?',id,ctx.attributionId,ctx.scope);
 let old=await read();if(old){if(old.create_hash!==fingerprint)fail('OPERATION_CONFLICT');return {id,replayed:true}}
 const result=await q(db,"INSERT OR IGNORE INTO v8_team_items(id,audience,kind,title,description,target,creator_id,create_hash,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS("+registryScope+")",id,ctx.scope,b.kind,b.title,b.description,b.target,ctx.attributionId,fingerprint,now,ctx.attributionId,ctx.scope).run();
 old=await read();if(!old||old.create_hash!==fingerprint)fail('OPERATION_CONFLICT');
 return {id,replayed:result.meta.changes===0};
}
export async function closeTeamItem(db,ctx,id,b,{now=Date.now()}={}){
 await checkAttribution(db,ctx);time(now);
 if(!itemId(id)||!exact(b,'expectedRevision,operationId')||!uuid(b.operationId)||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0)fail('INVALID_CLOSURE');
 const op='admin:'+b.operationId; // disjoint from participant UUID-only operations
 const fingerprint=await hash(JSON.stringify(['admin-close',ctx.scope,id,b.expectedRevision]));
 const receipt=()=>first(db,'SELECT request_hash,applied_revision FROM v8_team_operations WHERE player_id=? AND operation_id=?',ctx.attributionId,op);
 let prior=await receipt();if(prior){if(prior.request_hash!==fingerprint)fail('OPERATION_CONFLICT');return {id,revision:prior.applied_revision,replayed:true}}
 const result=await db.batch([
 q(db,"INSERT OR IGNORE INTO v8_team_operations(player_id,operation_id,item_id,request_hash,applied_revision,created_at) SELECT ?,?,i.id,?,i.revision+1,? FROM v8_team_items i WHERE i.id=? AND i.audience=? AND i.state='open' AND i.revision=? AND EXISTS("+registryScope+")",ctx.attributionId,op,fingerprint,now,id,ctx.scope,b.expectedRevision,ctx.attributionId,ctx.scope),
 q(db,"UPDATE v8_team_items SET state='closed',closed_at=?,revision=revision+1 WHERE id=? AND audience=? AND state='open' AND revision=? AND EXISTS(SELECT 1 FROM v8_team_operations o WHERE o.player_id=? AND o.operation_id=? AND o.request_hash=? AND o.item_id=v8_team_items.id AND o.applied_revision=v8_team_items.revision+1)",now,id,ctx.scope,b.expectedRevision,ctx.attributionId,op,fingerprint)
 ]);
 prior=await receipt();if(!prior||prior.request_hash!==fingerprint)fail('OPERATION_CONFLICT');
 return {id,revision:prior.applied_revision,replayed:result[0].meta.changes===0};
}
// Only existing self-declared IDs. No registry creation, role elevation,
// invitation generation, identity merge or changes to recognition keys.
export async function suspendProfile(db,ctx,id){
 await checkTarget(db,ctx,id);
 const suspended=registryScope+" AND r.state='suspended'";
 await db.batch([
 q(db,"UPDATE v8_participant_registry SET state='suspended' WHERE player_id=? AND EXISTS("+activeScope+")",id,id,ctx.scope),
 q(db,"UPDATE players SET active=0 WHERE id=? AND EXISTS("+suspended+")",id,id,ctx.scope),
 ...['sessions','recovery_credentials','v8_activation_invitations'].map(table=>q(db,"DELETE FROM "+table+" WHERE player_id=? AND EXISTS("+suspended+")",id,id,ctx.scope))
 ]);
 if(!await first(db,suspended+" AND p.active=0",id,ctx.scope))fail('PROFILE_STATE_CONFLICT');
 return {state:'suspended'};
}
export async function restoreProfile(db,ctx,id){
 await checkTarget(db,ctx,id);
 // Suspended identities retain their permanent ID and recognition keys. Fail
 // closed when keys are absent, shared with any record, or legacy-linked.
 const unique="EXISTS(SELECT 1 FROM v8_participant_aliases a WHERE a.player_id=?) AND NOT EXISTS(SELECT 1 FROM v8_participant_aliases a JOIN v8_participant_aliases b ON b.alias_key=a.alias_key AND b.player_id<>a.player_id WHERE a.player_id=?)";
 const eligible=registryScope+" AND r.state='suspended' AND "+unique+" AND NOT EXISTS(SELECT 1 FROM v8_activation_invitations i WHERE i.player_id=r.player_id)";
 const result=await db.batch([
 q(db,"UPDATE v8_participant_registry SET state='active' WHERE player_id=? AND EXISTS("+eligible+")",id,id,ctx.scope,id,id),
 q(db,"UPDATE players SET active=1 WHERE id=? AND EXISTS("+registryScope+" AND r.state='active' AND "+unique+" AND NOT EXISTS(SELECT 1 FROM v8_activation_invitations i WHERE i.player_id=r.player_id))",id,id,ctx.scope,id,id)
 ]);
 if(!await first(db,activeScope+" AND "+unique,id,ctx.scope,id,id))fail('PROFILE_STATE_CONFLICT');
 return {state:'active',replayed:result[0].meta.changes===0};
}
export async function revokeProfileSessions(db,ctx,id){
 await checkTarget(db,ctx,id);
 const r=await q(db,"DELETE FROM sessions WHERE player_id=? AND EXISTS("+registryScope+")",id,id,ctx.scope).run();
 return {revoked:r.meta.changes};
}
// Validate only; fixed approved recognition paths are not mutated.
export async function validateAliasProposal(db,ctx,id,name,aliases){
 await checkTarget(db,ctx,id);if(!Array.isArray(aliases)||aliases.length>12)fail('INVALID_ALIAS_PROPOSAL');
 const keys=recognitionKeys(name,aliases);const others=await all(db,'SELECT DISTINCT alias_key FROM v8_participant_aliases WHERE player_id<>?',id);
 const occupied=new Set(others.map(r=>r.alias_key));return {keys,collisionCount:keys.filter(k=>occupied.has(k)).length};
}
export async function registrySummary(db,ctx){
 await checkAttribution(db,ctx);
 const r=await first(db,"SELECT COUNT(*) profiles,COALESCE(SUM(r.state='active' AND p.active=1),0) active,COALESCE(SUM(r.state='suspended'),0) suspended,COALESCE(SUM(t.attempts),0) attempts,COALESCE(SUM(t.correct),0) correct,COALESCE(SUM(t.xp),0) xp,COUNT(t.player_id) totalsPresent FROM v8_participant_registry r JOIN players p ON p.id=r.player_id JOIN participant_provenance v ON v.player_id=r.player_id LEFT JOIN player_lifetime_totals t ON t.player_id=r.player_id WHERE v.classification=? AND r.role='member' AND r.activated_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM v8_legacy_links l WHERE l.registry_player_id=r.player_id)",ctx.scope);
 return {...r,totalsComplete:r.profiles===r.totalsPresent};
}
export async function profileStats(db,ctx,id){
 await checkTarget(db,ctx,id);
 const r=await first(db,"SELECT t.attempts,t.correct,t.xp FROM player_lifetime_totals t WHERE t.player_id=? AND EXISTS("+registryScope+")",id,id,ctx.scope);
 return r?{...r,totalsComplete:true}:{attempts:null,correct:null,xp:null,totalsComplete:false};
}
