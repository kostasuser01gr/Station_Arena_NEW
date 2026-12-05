// Offline provisioner: a random bearer code is written only to a private, new file.
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const [name,dest,...aliases]=process.argv.slice(2);if(!name||name.trim().length<2||name.length>48||!dest||aliases.length>12||aliases.some(a=>!a.trim()||a.length>96))throw Error('Usage: node scripts/prepare-participant.mjs DISPLAY_NAME PRIVATE_JSON [APPROVED_NAME_VARIANT ...]');
const normalizeParticipantName = value => value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/ς/g,'σ').trim().replace(/\s+/gu,' ');
const aliasKeys=[...new Set(aliases.map(normalizeParticipantName))].filter(a=>a&&a!==normalizeParticipantName(name));
const id=randomUUID(),code=randomBytes(32).toString('hex'),hash=createHash('sha256').update(code).digest('hex');const lit=x=>"'"+x.replaceAll("'","''")+"'";
writeFileSync(dest,JSON.stringify({id,displayName:name.trim(),accessCode:code,inviteFragment:'#invite='+code,sql:[`INSERT INTO players(id,name,token_hash) VALUES(${lit(id)},${lit(name.trim())},${lit(hash)});`,...aliasKeys.map(a=>`INSERT INTO participant_aliases(player_id,alias_key) VALUES(${lit(id)},${lit(a)});`)].join('\n')},null,2),{mode:0o600,flag:'wx'});console.log('Participant prepared offline. Keep output private. No account provisioned remotely.');
