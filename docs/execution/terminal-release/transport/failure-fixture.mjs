import assert from 'node:assert/strict';
import {openEvidence} from './persist.mjs';
const directory=process.argv[2];if(!directory)throw Error('explicit evidence output directory required');
const e=openEvidence(directory);
try{
 e.append('latency',{clientId:'c00',ms:223,atMs:434});
 e.append('latency',{clientId:'c01',ms:245,atMs:442});
 e.append('sustain-start',{atMs:490});
 assert.fail('planned localhost control: one simulated WebSocket closed before completed duration');
}catch(error){
 e.append('assertion-failed',{atMs:520,category:'EXPECTED_CONTROL'});
 const result=e.finish('FIXTURE_EXPECTED_FAILURE');
 assert.equal(result.latency.p95Ms,245);
 throw error;
}
