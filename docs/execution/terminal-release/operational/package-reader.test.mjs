import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createPrivatePackageReader,localArchiveReader} from './package-reader.mjs';
const release={appSource:'fef1d2f5e4ee86df7793c1bab6fe0ebc941bc2d9',behaviorDigest:'1550e0ad83c35d528f7da77af3a8f79eb8e68871376fa26855c7256b412f2915',managedZip:'012415b8efe323a0a7bd5878c5c3fc5bfd72addea4a457ece0f895e688307333',rollbackZip:'a7474c17eae07d5b2ca2f28488551e429be2d31a046bebb7af7db3d273bddfc5',assetDigest:'553f1f197b932ea4f75277c58a648bd6a1ed61579a9313e45b5d456f2d3e0ef9'};
const workerPins={source:release.appSource,managed:'afa8a3b64cc90a20b554fe59d01f84f02c76b9c8dc392e27dbb32c4dcc383abe',rollback:'9214dd26f4012fc92fe25ddcc7e26a4c04745711143e95eb020e529c424805b0',headers:'aba82ce21d7d2dcc08529b9ca93efe18a6e475e43dc29218e582cd956e1d8954'};
const servedAssets={'/':'26e22afe1418358c436bf3f8d601f9a7d894922d0da1b6b7dfdce92830f90304','/assets/index-6AvDKHQk.js':release.assetDigest,'/assets/index-B6rE59F6.css':'5afc8bbe461feb2f80e14af69e798a4a912667b111b83dd5eb33c9f72c10256b','/favicon.png':'e83dfb12d209c2da1390e424398f81e745992339073f7e6ef38ae8b5aea1b522','/manifest.webmanifest':'f24af715e622d66548ce19501b11a71274864837003063298f350abfa56ea675','/offline.html':'079364fa602505de9a049bfcacbb377f426ed1ea8e4484ca9debf1b511143ec9','/pwa-icon-192.png':'271ab3b2cc767e582f2fbd8cebf1c94883e83f525af5e8290f0a971cea19d742','/pwa-icon-512.png':'2fd0d55d2d10cb4413312de014619a39ae9dcbfb22ecb733d2739300dfbf81bf','/sa-offline-sw.js':'b012a5144c8f54092ef08f39bd1454613b5d644db0ef8509acf5ec97eb85120f'};
const options={release,workerPins,servedAssets};const hash=b=>createHash('sha256').update(b).digest('hex');
const dir=process.env.SA_RESOURCE_PACKAGE_DIR;
test('reject missing pins, invalid role, wrong size and wrong hash before decoding',async()=>{
 assert.throws(()=>createPrivatePackageReader({...options,release:{...release,appSource:'a'.repeat(40)},readArchive:assert.fail}),/identity/);
 const reader=createPrivatePackageReader({...options,readArchive:async()=>Buffer.alloc(627651)});
 await assert.rejects(reader.read('other'),/role/);await assert.rejects(reader.read('managed'),/SHA/);await assert.rejects(reader.read('rollback'),/size/);
});
test('read the exact owner archives and reject mutated, swapped and incorrectly pinned bytes',{skip:!dir},async()=>{
 const raw=localArchiveReader(dir),reader=createPrivatePackageReader({...options,readArchive:raw});
 const managed=await reader.read('managed'),rollback=await reader.read('rollback');
 assert.equal(managed.packageSha256,release.managedZip);assert.equal(rollback.packageSha256,release.rollbackZip);
 for(const a of [managed,rollback]){
  assert.equal(hash(a.moduleBytes),workerPins[a.role]);assert.equal(hash(a.headersBytes),workerPins.headers);
  assert.equal(a.files.length,9);assert.equal(a.migrations.length,14);assert.equal(a.schemaCompanions.length,2);
  for(const f of a.files)assert.equal(hash(Buffer.from(f.base64,'base64')),servedAssets[f.path==='/index.html'?'/':f.path]);
  for(const f of [...a.migrations,...a.schemaCompanions])assert.equal(hash(f.bytes),f.sha256);
 }
 assert.deepEqual(managed.files,rollback.files);assert.deepEqual(managed.migrations,rollback.migrations);
 assert.notEqual(hash(managed.moduleBytes),hash(rollback.moduleBytes));
 const bytes=await readFile(dir+'/Station-Arena-managed-fef1d2f5.zip');bytes[500]^=1;
 await assert.rejects(createPrivatePackageReader({...options,readArchive:async()=>bytes}).read('managed'),/SHA/);
 await assert.rejects(createPrivatePackageReader({...options,readArchive:async()=>readFile(dir+'/Station-Arena-rollback-fef1d2f5.zip')}).read('managed'),/size/);
 assert.throws(()=>createPrivatePackageReader({...options,workerPins:{...workerPins,managed:workerPins.rollback},readArchive:raw}),/identity/);
 await assert.rejects(createPrivatePackageReader({...options,workerPins:{...workerPins,managed:'a'.repeat(64)},readArchive:raw}).read('managed'),/module/);
});
