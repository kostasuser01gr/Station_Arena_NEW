import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const dir='.cloudflare/output/v1/workers/default';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const bundle=fs.readFileSync(dir+'/bundle/index.js','utf8');
if(!bundle.includes('sa-v82:open-name:v1')||bundle.includes('SA_V81_ELIGIBILITY')||bundle.includes('Unknown Synthetic Label')||bundle.includes('Historical fixture')||bundle.includes('Synthetic Nineteen'))throw Error('Incorrect candidate boundary');
const collect=p=>fs.readdirSync(p,{withFileTypes:true}).flatMap(x=>x.isDirectory()?collect(path.join(p,x.name)):x.isFile()?[path.join(p,x.name)]:(()=>{throw Error('Unexpected artifact type')})()).sort();
const files=[dir+'/bundle/index.js',...collect(dir+'/assets')].map(p=>{const b=fs.readFileSync(p);return {path:p.slice(dir.length+1),sha256:hash(b),bytes:b.length,gzip:zlib.gzipSync(b,{level:9}).toString('base64')};});
for(const f of ['index.html','manifest.webmanifest','sa-offline-sw.js','offline.html','pwa-icon-192.png','pwa-icon-512.png'])if(!files.some(x=>x.path==='assets/'+f))throw Error('Missing PWA asset');
const payload=Buffer.from(JSON.stringify({schema:1,source:process.env.GITHUB_SHA,files})).toString('base64');
if(payload.length>800000)throw Error('Transfer bound exceeded');
const decoded=JSON.parse(Buffer.from(payload,'base64'));
if(decoded.source!==process.env.GITHUB_SHA||decoded.files.length!==files.length)throw Error('Transfer mismatch');
for(const f of decoded.files){const b=zlib.gunzipSync(Buffer.from(f.gzip,'base64'));if(b.length!==f.bytes||hash(b)!==f.sha256||!b.equals(fs.readFileSync(dir+'/'+f.path)))throw Error('Roundtrip mismatch');}
const chunks=payload.match(/.{1,4096}/g);
console.log(JSON.stringify({result:'PASS',scenario:'v82-frozen-candidate-roundtrip',commit:decoded.source,files:files.length,bytes:files.reduce((n,f)=>n+f.bytes,0),chunks:chunks.length,sha256:hash(payload),synthetic:true,production:false}));
chunks.forEach((s,i)=>console.log('SA_V82_RELEASE_CHUNK '+i+' '+s));
