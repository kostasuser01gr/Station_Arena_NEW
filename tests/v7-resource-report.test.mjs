import test from 'node:test';
import assert from 'node:assert/strict';
import { resourceReport } from '../scripts/v7-resource-report.mjs';
const now='2026-12-06T12:00:00Z';
const plan={kind:'free',verified:true,observedAt:now};
const metric=(value,scope='account',observedAt=now,period='utc-day')=>({value,scope,observedAt,period});
const row=(report,name)=>report.rows.find(r=>r.metric===name);
test('resource report distinguishes account quota, project diagnostics, stale and unavailable',()=>{
  const r=resourceReport({plan,release:{expectedVersion:'v6',observedVersion:'v6'},metrics:{workersRequests:metric(95000),d1RowsRead:metric(4000000),d1RowsWritten:metric(60000),doRequests:metric(90000,'project'),doRowsRead:metric(0),doRowsWritten:metric(4,'account','2026-12-05T23:59:59Z'),doDurationGbSeconds:metric(-1),d1StorageGB:metric(2,'account',now,'instant')}},{now});
  assert.equal(r.releaseMatchesExpected,true);
  assert.equal(row(r,'workersRequests').advisory,'CRITICAL');
  assert.equal(row(r,'d1RowsRead').advisory,'HIGH');
  assert.equal(row(r,'d1RowsWritten').advisory,'WATCH');
  assert.equal(row(r,'doRequests').percentage,null);
  assert.equal(row(r,'doRowsRead').percentage,0);
  assert.equal(row(r,'doRowsWritten').status,'STALE');
  assert.equal(row(r,'doDurationGbSeconds').status,'UNAVAILABLE');
  assert.equal(row(r,'d1StorageGB').percentage,40);
});
test('unverified or stale plan never yields quota percentages, and missing is not zero',()=>{
  for(const plan of [null,{kind:'free',verified:false,observedAt:now},{kind:'free',verified:true,observedAt:'2026-12-06T10:00:00Z'}]){
    const r=resourceReport({plan,metrics:{workersRequests:metric(1)}},{now});
    assert.equal(r.planVerified,false);
    assert.equal(row(r,'workersRequests').percentage,null);
    assert.equal(row(r,'d1RowsRead').value,null);
    assert.equal(r.releaseMatchesExpected,false);
  }
  assert.throws(()=>resourceReport({},{}));
});

test('raw DO analytics are not a billable quota measurement',()=>{
  const r=resourceReport({plan,metrics:{doRequests:metric(90000)}},{now});
  assert.equal(row(r,'doRequests').percentage,null);
  const verified=resourceReport({plan,metrics:{doRequests:{...metric(90000),basis:'verified-quota-equivalent'}}},{now});
  assert.equal(row(verified,'doRequests').percentage,90);
});
