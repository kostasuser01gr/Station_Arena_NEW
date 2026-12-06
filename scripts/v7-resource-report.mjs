// Pure operator-side analysis. No credentials, network calls, scheduling or Worker integration.
const limits = Object.freeze({
  workersRequests: [100000, 'utc-day', 'requests'],
  d1RowsRead: [5000000, 'utc-day', 'rows'],
  d1RowsWritten: [100000, 'utc-day', 'rows'],
  d1StorageGB: [5, 'instant', 'GB'],
  d1Databases: [10, 'instant', 'databases'],
  workersCount: [100, 'instant', 'workers'],
  doRequests: [100000, 'utc-day', 'requests'],
  doDurationGbSeconds: [13000, 'utc-day', 'GB-s'],
  doRowsRead: [5000000, 'utc-day', 'rows'],
  doRowsWritten: [100000, 'utc-day', 'rows'],
  doStorageGB: [5, 'instant', 'GB'],
});
const diagnostics = Object.freeze({
  workersErrors: 'utc-day', doErrors: 'utc-day', workersCpuP95Ms: 'utc-day',
  activeWebSockets: 'instant', peakActiveWebSockets: 'utc-day',
  clientDisconnected: 'utc-day', responseStreamDisconnected: 'utc-day', doOtherErrors: 'utc-day'
});
function date(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value) ? Date.parse(value) : NaN;
}
export function resourceReport(input, { now, maxAgeMs = 900000 } = {}) {
  const clock = date(now);
  if (!Number.isFinite(clock) || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0) throw new TypeError('Explicit valid UTC clock and freshness bound required');
  const planAt = date(input?.plan?.observedAt);
  const planVerified = input?.plan?.kind === 'free' && input.plan.verified === true &&
    Number.isFinite(planAt) && planAt <= clock && clock-planAt <= maxAgeMs;
  const rows = [];
  for (const [metric, spec] of [...Object.entries(limits), ...Object.entries(diagnostics).map(([k,p])=>[k,[null,p,null]])]) {
    const [limit, period, unit] = spec;
    const m = input?.metrics?.[metric];
    const t = date(m?.observedAt);
    const valid = Number.isFinite(m?.value) && m.value >= 0 &&
      ['account','project'].includes(m.scope) && m.period === period &&
      Number.isFinite(t) && t <= clock;
    const stale = valid && (clock-t > maxAgeMs || (period === 'utc-day' && m.observedAt.slice(0,10) !== now.slice(0,10)));
    const status = !valid ? 'UNAVAILABLE' : stale ? 'STALE' : 'OBSERVED';
    // Raw Durable Object analytics differ from billable requests (WebSocket message weighting).
    // Never equate raw invocation counts to quota consumption without a verified matching basis.
    const matchingBasis = metric !== 'doRequests' || m?.basis === 'verified-quota-equivalent';
    const comparable = status === 'OBSERVED' && m.scope === 'account' && planVerified && limit !== null && matchingBasis;
    const percentage = comparable ? m.value / limit * 100 : null;
    const advisory = percentage === null ? null : percentage >= 95 ? 'CRITICAL' : percentage >= 80 ? 'HIGH' : percentage >= 60 ? 'WATCH' : 'NORMAL';
    rows.push({metric, value:valid ? m.value : null, scope:valid ? m.scope : null, observedAt:valid ? m.observedAt : null, period, unit, status, limit:comparable ? limit : null, percentage, advisory});
  }
  return {generatedAt:now, planVerified, releaseMatchesExpected:typeof input?.release?.expectedVersion === 'string' && input.release.expectedVersion.length > 0 && input.release.expectedVersion === input.release.observedVersion, rows, qualification:'Observed telemetry is not a bill or exact remaining quota. No release admission or automatic plan changes.'};
}
