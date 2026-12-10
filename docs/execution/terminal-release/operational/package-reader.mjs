import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {resolve} from 'node:path';

const digest=/^[a-f0-9]{64}$/;
const check=(condition,message)=>{if(!condition)throw Error(message);};
const sha=b=>createHash('sha256').update(b).digest('hex');
const roles=new Set(['managed','rollback']);
const migrations=['0000_isolation.sql','0001.sql','0002.sql','0003_daily_budget_day.sql','0004_room_event_journal.sql','0005_participant_provenance.sql','0006_recovery.sql','0007_incremental_totals.sql','0008_v8_registry.sql','0009_v8_personal.sql','0010_v8_team.sql','0011_v8_legacy_links.sql','0012_v8_individual_challenges.sql','0013_authenticated_activity_burst.sql'].map(p=>'migrations/'+p);
const companions=['deployment/arena-managed-write-fence.candidate.sql','deployment/arena-match-model.candidate.sql'];
const packageNames={managed:'Station-Arena-managed-56d82966.zip',rollback:'Station-Arena-rollback-56d82966.zip'};
const packageSizes={managed:628073,rollback:629133};
const mime={html:'text/html',js:'application/javascript',css:'text/css',png:'image/png',webmanifest:'application/manifest+json'};
const table=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;});
function crc32(bytes){let n=0xffffffff;for(const b of bytes)n=(n>>>8)^table[(n^b)&255];return (n^0xffffffff)>>>0;}
function equalKeys(a,b){return a.length===b.length&&[...a].sort().every((v,i)=>v===[...b].sort()[i]);}

// Only the exact deterministic, uncompressed archive format from the reviewed
// materialization is accepted. No extraction, path traversal, network or retries.
function decodeStoredZip(b,expected){
 const end=b.length-22;
 check(end>=0&&b.readUInt32LE(end)===0x06054b50&&b.readUInt16LE(end+4)===0&&b.readUInt16LE(end+6)===0&&b.readUInt16LE(end+20)===0,'unsupported ZIP footer');
 const count=b.readUInt16LE(end+10),size=b.readUInt32LE(end+12),start=b.readUInt32LE(end+16);
 check(count===expected.size&&b.readUInt16LE(end+8)===count&&start+size===end,'wrong ZIP directory boundary');
 let cursor=start,localEnd=0;const files=new Map();
 for(let i=0;i<count;i++){
  check(cursor+46<=end&&b.readUInt32LE(cursor)===0x02014b50,'invalid ZIP directory record');
  const flags=b.readUInt16LE(cursor+8),method=b.readUInt16LE(cursor+10),crc=b.readUInt32LE(cursor+16),packed=b.readUInt32LE(cursor+20),length=b.readUInt32LE(cursor+24),n=b.readUInt16LE(cursor+28),extra=b.readUInt16LE(cursor+30),comment=b.readUInt16LE(cursor+32),disk=b.readUInt16LE(cursor+34),offset=b.readUInt32LE(cursor+42);
  check(flags===0&&method===0&&packed===length&&extra===0&&comment===0&&disk===0&&n>0&&cursor+46+n<=end,'unsupported ZIP entry');
  const name=b.subarray(cursor+46,cursor+46+n).toString('utf8');
  check(expected.has(name)&&!files.has(name)&&offset===localEnd&&offset+30+n+length<=start,'unknown, duplicate or overlapping ZIP entry');
  check(b.readUInt32LE(offset)===0x04034b50&&b.readUInt16LE(offset+6)===flags&&b.readUInt16LE(offset+8)===method&&b.readUInt32LE(offset+14)===crc&&b.readUInt32LE(offset+18)===length&&b.readUInt32LE(offset+22)===length&&b.readUInt16LE(offset+26)===n&&b.readUInt16LE(offset+28)===0&&b.subarray(offset+30,offset+30+n).equals(b.subarray(cursor+46,cursor+46+n)),'ZIP local metadata mismatch');
  const data=Buffer.from(b.subarray(offset+30+n,offset+30+n+length));
  check(crc32(data)===crc,'ZIP CRC mismatch');files.set(name,data);localEnd=offset+30+n+length;cursor+=46+n;
 }
 check(cursor===end&&localEnd===start&&equalKeys([...files.keys()],[...expected]),'ZIP inventory mismatch');return files;
}

// Pins are supplied only by the reviewed controller, never derived from an
// untrusted package. The outer lifecycle still verifies the returned ZIP hash.
export function createPrivatePackageReader({readArchive,release,workerPins,servedAssets}){
 check(typeof readArchive==='function'&&release?.appSource==='56d829661fa538cbbf15848d24667910ee3de735'&&workerPins?.source===release.appSource&&[release.behaviorDigest,release.managedZip,release.rollbackZip,release.assetDigest,workerPins.managed,workerPins.rollback,workerPins.headers].every(v=>digest.test(v??''))&&release.managedZip!==release.rollbackZip&&workerPins.managed!==workerPins.rollback,'unrecognized reviewed package identity');
 const pins=Object.freeze({...release}),worker=Object.freeze({...workerPins}),assets=Object.freeze({...servedAssets});
 check(Object.keys(assets).length===9&&Object.hasOwn(assets,'/')&&Object.entries(assets).every(([p,h])=>/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]*$/.test(p)&&!p.split('/').includes('..')&&digest.test(h))&&Object.entries(assets).some(([p,h])=>p.endsWith('.js')&&h===pins.assetDigest),'unrecognized served asset pins');
 const archiveAssets=Object.fromEntries(Object.entries(assets).map(([p,h])=>[p==='/'?'assets/index.html':'assets'+p,h]));
 const expected=new Set(['README.txt','verification/MANIFEST.json','bundle/index.js','assets/_headers',...Object.keys(archiveAssets),...migrations,...companions]);
 check(expected.size===29,'unexpected package contract');
 return Object.freeze({async read(role,operationContext){
  check(roles.has(role),'invalid package role');
  const raw=await readArchive({role,name:packageNames[role],bytes:packageSizes[role]},operationContext);
  check(raw instanceof Uint8Array&&raw.byteLength===packageSizes[role],'wrong private archive size');
  const archive=Buffer.from(raw),packageSha256=sha(archive);
  check(packageSha256===pins[role==='managed'?'managedZip':'rollbackZip'],'private package SHA not verified');
  const files=decodeStoredZip(archive,expected),manifest=JSON.parse(files.get('verification/MANIFEST.json').toString('utf8'));
  check(manifest.source===pins.appSource&&manifest.role===role&&manifest.source_manifest_entries===211&&manifest.artifact_assets_count===10&&manifest.hosted_preflight_run===48549546376&&manifest.materialization_path==='cloud dry-run; bundled module and asset bytes matched independent hosted preflight'&&manifest.configs_explicitly_excluded===true&&manifest.scope==='credential-free byte materialization from exact source; no provider binding, upload or release','package manifest provenance mismatch');
  check(equalKeys(Object.keys(manifest.files??{}),[...expected].filter(p=>!['README.txt','verification/MANIFEST.json'].includes(p))),'package manifest inventory mismatch');
  for(const [p,entry] of Object.entries(manifest.files))check(entry.bytes===files.get(p).length&&entry.sha256===sha(files.get(p)),'package entry SHA mismatch: '+p);
  const moduleBytes=files.get('bundle/index.js'),headersBytes=files.get('assets/_headers');
  check(sha(moduleBytes)===worker[role]&&sha(headersBytes)===worker.headers,'worker module or headers pin mismatch');
  const uploadFiles=Object.entries(archiveAssets).map(([p,h])=>{const b=files.get(p);check(sha(b)===h,'served asset pin mismatch: '+p);const path=p.slice(6);const type=mime[path.split('.').at(-1)];check(type,'unexpected asset type');return {path,mime:type,base64:b.toString('base64')};});
  const sql=p=>({path:p,bytes:Buffer.from(files.get(p)),sha256:manifest.files[p].sha256});
  return {role,packageSha256,source:pins.appSource,moduleBytes,headersBytes,files:uploadFiles,expectedDigests:{...assets},migrations:migrations.map(sql),schemaCompanions:companions.map(sql)};
 }});
}

// Actual filesystem byte adapter for the private controller; fixed filenames,
// no extraction or provider credentials, symlink rejection and bounded reads.
export function localArchiveReader(directory){
 check(typeof directory==='string'&&directory.length>0,'private package directory required');const root=resolve(directory);
 return async ({role,name,bytes})=>{
  check(roles.has(role)&&name===packageNames[role]&&bytes===packageSizes[role],'wrong private file request');
  const handle=await open(resolve(root,name),constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const info=await handle.stat();check(info.isFile()&&info.size===bytes,'private archive file size mismatch');
   const b=Buffer.alloc(bytes);let offset=0;while(offset<bytes){const r=await handle.read(b,offset,bytes-offset,offset);check(r.bytesRead>0,'private archive truncated');offset+=r.bytesRead;}
   check((await handle.stat()).size===bytes,'private archive changed during read');return b;
  }finally{await handle.close();}
 };
}
