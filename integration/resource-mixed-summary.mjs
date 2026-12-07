// Summarize five alternating local A/B runs of arena-model-workerd.mjs.
// See DEVICE_RESOURCE_BOUNDARY.md for the two pinned source trees and protocol.
// This file does not run load, contact Cloudflare, or change any resource.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const directory=process.argv[2];
assert.ok(directory, 'Pass the directory of five completed before/after pairs');
const stats=(xs)=>{
 assert.equal(xs.length,5);
 assert.ok(xs.every(Number.isFinite));
 const a=[...xs].sort((a,b)=>a-b);
 return {median:a[2],p95:a[Math.ceil(a.length*.95)-1],worst:a.at(-1)};
};
const entries=['before','after'].map(side=>{
 const runs=Array.from({length:5},(_,i)=>{
  const prefix=join(directory,(i+1)+'-'+side);
  const x=JSON.parse(readFileSync(prefix+'.json','utf8'));
  const [user,sys]=readFileSync(prefix+'.cpu','utf8').trim().match(/^([\d.]+)\s+([\d.]+)$/)?.slice(1).map(Number)??[];
  assert.ok(Number.isFinite(user)&&Number.isFinite(sys),'Invalid host CPU sample');
  assert.equal(x.result,'PASS');assert.equal(x.production,false);
  assert.equal(x.managedSimultaneousSockets,25);assert.equal(x.managedLobbyClients,25);
  assert.equal(x.replayInvalidations,0);
  const d=[x.meter.d1,x.lobbyDo.d1,x.matchDo.d1],t=(k)=>d.reduce((a,b)=>a+b[k],0);
  assert.equal(t('incomplete'),0);
  const doEntry=[x.lobbyDo,x.matchDo].reduce((a,b)=>a+b.fetch+b.invalidate+b.sync,0);
  return {
   d1RowsRead:t('read'),d1RowsWritten:t('written'),statements:t('statements'),
   gatewayRequests:x.meter.get+x.meter.post+x.meter.upgrade,
   doFetchOrSelectedRpc:doEntry,doInternalPublish:x.matchDo.publish,
   doLobbyFlush:x.lobbyDo.flushLobby,
   d1TotalSqlMs:t('sqlSamples')===t('statements')?t('sqlMs'):null,
   storageGrowthBytes:[x.storageBytes.start,x.storageBytes.end].every(Number.isFinite)?x.storageBytes.end-x.storageBytes.start:null,
   hostUserAndSystemCpuSeconds:Number((user+sys).toFixed(3)),
   lobbyNotificationP95Ms:x.lobbyPushP95Ms,lobbySnapshotP95Ms:x.lobbyReadP95Ms,
  };
 });
 const summary=Object.fromEntries(Object.keys(runs[0]).map(k=>[k,runs.every(r=>Number.isFinite(r[k]))?stats(runs.map(r=>r[k])):null]));
 return [side,{summary,runs}];
});
console.log(JSON.stringify({pairs:5,production:false,workerCpuMs:null,billedDoDuration:null,indexesAdded:0,...Object.fromEntries(entries)},null,2));
