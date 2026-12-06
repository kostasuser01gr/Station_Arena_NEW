// Transaction for one allowlisted participant during the participant's own first login.
// Not an operator endpoint, a roster importer, or production authorization.
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const select=" FROM players p JOIN v8_participant_registry r ON r.player_id=p.id JOIN participant_provenance v ON v.player_id=p.id ";
const matches="p.id=? AND p.name=? AND p.active=1 AND r.state='active' AND r.role='member' AND r.evidence_ref=? AND v.classification=? AND v.evidence_ref=? AND NOT EXISTS(SELECT 1 FROM v8_legacy_links WHERE registry_player_id=p.id) AND NOT EXISTS(SELECT 1 FROM v8_activation_invitations WHERE player_id=p.id)";
const sameCohort="NOT EXISTS(SELECT 1 FROM v8_participant_registry WHERE evidence_ref GLOB 'sa-v81:*' AND evidence_ref<>?)";
const args=(member,marker)=>[member.id,member.label,marker,member.classification,marker,marker];
const eligible=matches+' AND '+sameCohort;
export async function currentCandidateProfile(db,member,marker){
 return q(db,'SELECT p.id,p.name,r.created_at'+select+'WHERE '+eligible,...args(member,marker)).first();
}
export async function initializeOnEntry(db,member,marker,{newPlayerVerifier,sessionId,now,expires}){
 // Only the request that inserts the player knows its fresh internal verifier.
 // Later statements cannot claim a legacy, suspended or partially-initialized row.
 // A competing legitimate request can create its own session for the committed winner.
 const r=await db.batch([
  q(db,'INSERT INTO players(id,name,token_hash) SELECT ?,?,? WHERE '+sameCohort+' ON CONFLICT(id) DO NOTHING',member.id,member.label,newPlayerVerifier,marker),
  q(db,'INSERT INTO participant_provenance(player_id,classification,evidence_ref,recorded_at) SELECT id,?,?,? FROM players WHERE id=? AND token_hash=?',member.classification,marker,now,member.id,newPlayerVerifier),
  q(db,"INSERT INTO v8_participant_registry(player_id,state,role,created_at,activated_at,evidence_ref) SELECT id,'active','member',?,?,? FROM players WHERE id=? AND token_hash=?",now,now,marker,member.id,newPlayerVerifier),
  q(db,'INSERT INTO sessions(id,player_id,expires) SELECT ?,p.id,?'+select+'WHERE '+eligible,sessionId,expires,...args(member,marker)),
 ]);
 if(r.some(x=>x.success===false))throw Error('Entry batch rejected');
 if(!r[3]?.meta?.changes)return null;
 return q(db,'SELECT p.id,p.name,r.created_at'+select+'JOIN sessions s ON s.player_id=p.id WHERE s.id=? AND s.expires>? AND '+eligible,sessionId,now,...args(member,marker)).first();
}
