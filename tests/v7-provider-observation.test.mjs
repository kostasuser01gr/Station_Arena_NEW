import test from 'node:test';
import assert from 'node:assert/strict';
import {providerObservation} from '../scripts/v7-provider-observation.mjs';
test('provider sanitizer retains units, scope, disconnect classifications and unknown plan',()=>{
 const observedAt='2026-12-06T12:00:00Z',windowStart='2026-12-06T00:00:00Z';
 const data={workersInvocationsAdaptive:[{sum:{requests:3,errors:0},quantiles:{cpuTimeP95:4303},secret:'synthetic-secret'}],d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:100,rowsWritten:2}}],durableObjectsPeriodicGroups:[{sum:{duration:2,rowsRead:0,rowsWritten:0},max:{activeWebsocketConnections:25}}],durableObjectsInvocationsAdaptiveGroups:[{dimensions:{status:'clientDisconnected'},sum:{requests:2,errors:2}},{dimensions:{status:'success'},sum:{requests:3,errors:0}}]};
 const r=providerObservation({observedAt,windowStart,scope:'project',data,unitsVerified:true});
 const row=n=>r.rows.find(x=>x.metric===n);assert.equal(row('workersCpuP95Ms').value,4.303);assert.equal(row('peakActiveWebSockets').value,25);assert.equal(row('activeWebSockets').status,'UNAVAILABLE');assert.equal(row('clientDisconnected').value,2);assert.equal(row('doOtherErrors').value,0);assert.equal(row('doRequests').percentage,null);assert.equal(row('d1StorageGB').value,null);assert.equal(r.planVerified,false);assert.equal(JSON.stringify(r).includes('synthetic-secret'),false);
});
