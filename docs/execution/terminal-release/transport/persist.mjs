import {appendFileSync,openSync,writeFileSync,renameSync,mkdirSync,fsyncSync,closeSync} from 'node:fs';
import {resolve} from 'node:path';
import {latencyStats} from './gate.mjs';
const types=new Set(['latency','sustain-start','assertion-failed','observation','process-stop','summary']);
// This writer accepts only runner-controlled structural values and approved
// scalar categories. Never pass whole errors, URLs, credentials or frames.
export function openEvidence(directory,{maxEvents=8000}={}){
 mkdirSync(directory,{recursive:true,mode:0o700});
 const journal=resolve(directory,'timeline.ndjson'), summary=resolve(directory,'summary.json'), fd=openSync(journal,'wx',0o600);
 let n=0,overflow=false,done=false;const latency=[];
 function append(type,details={}){
  if(done||!types.has(type))throw Error('evidence type');
  if(n>=maxEvents){overflow=true;return false;}
  const record={sequence:++n,type};
  if(typeof details.clientId==='string'&&/^c[0-9]{2}$/.test(details.clientId))record.clientId=details.clientId;
  if(Number.isFinite(details.atMs)&&details.atMs>=0)record.atMs=details.atMs;
  if(Number.isFinite(details.ms)&&details.ms>=0&&details.ms<=120000){record.ms=details.ms;if(type==='latency')latency.push(details.ms);}
  if(typeof details.category==='string'&&/^[A-Z_]{1,48}$/.test(details.category))record.category=details.category;
  appendFileSync(fd,JSON.stringify(record)+'\n');fsyncSync(fd);return true;
 }
 function finish(status){
  if(done||!['PASS','FAIL','INCOMPLETE','FIXTURE_EXPECTED_FAILURE'].includes(status))throw Error('evidence completion classification');
  try{const packed={status,eventCount:n,truncated:overflow,latency:latencyStats(latency),latencySource:'runner monotonic milliseconds',complete:!overflow&&status!=='INCOMPLETE'};const tmp=summary+'.partial';writeFileSync(tmp,JSON.stringify(packed,null,2)+'\n',{mode:0o600,flag:'wx',flush:true});renameSync(tmp,summary);return packed;}
  finally{done=true;closeSync(fd);}
 }
 return {append,finish};
}
