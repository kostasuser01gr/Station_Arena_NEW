// Operator-only library; never import into the Worker or publish input mappings.
export function prepareProvenance(db,manifest,recordedAt){
 if(!manifest||manifest.schema!==1||! /^[a-f0-9]{64}$/.test(manifest.evidenceSha256??'')||!Array.isArray(manifest.entries)||manifest.entries.length<1||manifest.entries.length>25||!Number.isSafeInteger(recordedAt)||recordedAt<=0)throw Error('Verified bounded provenance manifest required');
 const seen=new Set(),statements=[];
 for(const item of manifest.entries){
  if(!item||Object.keys(item).sort().join(',')!=='classification,playerId'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(item.playerId??'')||!['real','test'].includes(item.classification)||seen.has(item.playerId))throw Error('Invalid stable-ID provenance mapping');
  seen.add(item.playerId);
  // A conflict fails the whole D1 transaction through the NOT NULL constraint. Same classification is idempotent.
  statements.push(db.prepare(`INSERT INTO participant_provenance(player_id,classification,evidence_ref,recorded_at) VALUES(?,?,?,?)
 ON CONFLICT(player_id) DO UPDATE SET classification=CASE WHEN classification=excluded.classification THEN classification ELSE NULL END`).bind(item.playerId,item.classification,'sha256:'+manifest.evidenceSha256,recordedAt));
 }
 return statements;
}
