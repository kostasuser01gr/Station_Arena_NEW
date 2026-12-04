// Offline provisioner: a random bearer code is written only to a private, new file.
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const [name,dest]=process.argv.slice(2);if(!name||name.trim().length<2||name.length>48||!dest)throw Error('Usage: node scripts/prepare-participant.mjs DISPLAY_NAME PRIVATE_JSON');
const id=randomUUID(),code=randomBytes(32).toString('hex'),hash=createHash('sha256').update(code).digest('hex');const lit=x=>"'"+x.replaceAll("'","''")+"'";
writeFileSync(dest,JSON.stringify({id,displayName:name.trim(),accessCode:code,sql:`INSERT INTO players(id,name,token_hash) VALUES(${lit(id)},${lit(name.trim())},${lit(hash)});`},null,2),{mode:0o600,flag:'wx'});console.log('Participant prepared offline. Keep output private. No account provisioned remotely.');
