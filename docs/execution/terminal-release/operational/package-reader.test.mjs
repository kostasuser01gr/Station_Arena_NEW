import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createPrivatePackageReader,localArchiveReader} from './package-reader.mjs';
const release={appSource:'56d829661fa538cbbf15848d24667910ee3de735',behaviorDigest:'6808fa13f128d506b80764208b190f0c1b93058e682064b891cc1cc7c5847a42',managedZip:'32497d27373b3791a0866bfdc62997a7fb58bb03bc214806fa0872840fb62a91',rollbackZip:'942972240c9911950531817f150ee747f26f663d5290cb39de269bed2dd78058',assetDigest:'553f1f197b932ea4f75277c58a648bd6a1ed61579a9313e45b5d456f2d3e0ef9'};
const workerPins={source:release.appSource,managed:'f35196abbced9ed01f26a448e1d81c4e37df80758e1a4ef2fedf8e5bf0b4ef04',rollback:'c7f79b26d1cd27e9d430128d342a0576573675f933e00b9c2cf4e95cf4696515',headers:'aba82ce21d7d2dcc08529b9ca93efe18a6e475e43dc29218e582cd956e1d8954'};
const servedAssets={'/':'26e22afe1418358c436bf3f8d601f9a7d894922d0da1b6b7dfdce92830f90304','/assets/index-6AvDKHQk.js':release.assetDigest,'/assets/index-B6rE59F6.css':'5afc8bbe461feb2f80e14af69e798a4a912667b111b83dd5eb33c9f72c10256b','/favicon.png':'e83dfb12d209c2da1390e424398f81e745992339073f7e6ef38ae8b5aea1b522','/manifest.webmanifest':'f24af715e622d66548ce19501b11a71274864837003063298f350abfa56ea675','/offline.html':'079364fa602505de9a049bfcacbb377f426ed1ea8e4484ca9debf1b511143ec9','/pwa-icon-192.png':'271ab3b2cc767e582f2fbd8cebf1c94883e83f525af5e8290f0a971cea19d742','/pwa-icon-512.png':'2fd0d55d2d10cb4413312de014619a39ae9dcbfb22ecb733d2739300dfbf81bf','/sa-offline-sw.js':'b012a5144c8f54092ef08f39bd1454613b5d644db0ef8509acf5ec97eb85120f'};
const options={release,workerPins,servedAssets};const hash=b=>createHash('sha256').update(b).digest('hex');
const dir=process.env.SA_RESOURCE_PACKAGE_DIR;
test('reject missing pins, invalid role, wrong size and wrong hash before decoding',async()=>{
 assert.throws(()=>createPrivatePackageReader({...options,release:{...release,appSource:'a'.repeat(40)},readArchive:assert.fail}),/identity/);
 const reader=createPrivatePackageReader({...options,readArchive:async()=>Buffer.alloc(628073)});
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
 const bytes=await readFile(dir+'/Station-Arena-managed-56d82966.zip');bytes[500]^=1;
 await assert.rejects(createPrivatePackageReader({...options,readArchive:async()=>bytes}).read('managed'),/SHA/);
 await assert.rejects(createPrivatePackageReader({...options,readArchive:async()=>readFile(dir+'/Station-Arena-rollback-56d82966.zip')}).read('managed'),/size/);
 assert.throws(()=>createPrivatePackageReader({...options,workerPins:{...workerPins,managed:workerPins.rollback},readArchive:raw}),/identity/);
 await assert.rejects(createPrivatePackageReader({...options,workerPins:{...workerPins,managed:'a'.repeat(64)},readArchive:raw}).read('managed'),/module/);
});
