/**
 * Serialize an Arena staging full Worker upload. No network, secret storage,
 * resource creation, URL enablement, or production deploy is performed here.
 * The caller must independently verify provider and private journal readback.
 */
export const DO_CLASS = 'StationArenaRoomEvents';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const WORKER_ID = /^[a-f0-9]{32}$/;
const STAGING_NAME = /^station-arena-isolated-[a-f0-9]{6,16}$/;
const versionDigest = {
  managed: '13b50e07a69be6a51ae75c09cffb6f868dd74320ef5ce2b2b647f42366595172',
  rollback: 'b7c4414cdfd756a4e7b6a1ad3249d1f5cbdea34557860a8dc7aa598d35dbfea2'
};
const is = (condition, label) => { if (!condition) throw new Error(label); };
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');

export async function makeStagingUpload({
  phase, role, ownerApproved, target, production, versionTag, assetReceipt, moduleBytes, headersBytes
}) {
  is(ownerApproved === true, 'New staging transaction not approved');
  is(['first-deploy', 'rollback', 'forward'].includes(phase), 'Unknown staging phase');
  is(role === (phase === 'rollback' ? 'rollback' : 'managed'), 'Unexpected artifact role');
  is(WORKER_ID.test(target?.id ?? '') && WORKER_ID.test(production?.workerId ?? ''), 'Missing exact Worker identity');
  is(STAGING_NAME.test(target.name) && target.id !== production.workerId &&
     target.name !== production.workerName, 'Refuse production or unknown Worker');
  is(UUID.test(target.d1Id ?? '') && UUID.test(production.d1Id ?? '') &&
     target.d1Id !== production.d1Id, 'Missing disjoint D1 identity');
  is(target.hostnameEnabled === false && target.aliasesEnabled === false &&
     target.otherIngressCount === 0, 'Close and verify all staging ingress before uploads');
  is(target.identityAndOwnershipVerified === true, 'Staging ownership not verified');
  is(WORKER_ID.test(production.doNamespaceId ?? ''), 'Missing production namespace guard');
  if (phase === 'first-deploy') {
    is(target.deploymentCount === 0 && target.verifiedDoNamespaceId === null && target.migrationTag === null, 'First deploy requires a verified empty Worker');
  } else {
    is(target.deploymentCount > 0 && WORKER_ID.test(target.verifiedDoNamespaceId ?? '') &&
       target.verifiedDoNamespaceId !== production.doNamespaceId &&
       target.verifiedDoNamespaceId === target.journalDoNamespaceId &&
       target.migrationTag === target.journalMigrationTag &&
       target.migrationTag === 'sa-arena-staging-sqlite-v1', 'Owned namespace or migration tag changed');
    is(target.writeFenceVerified === true, 'Rollback and forward uploads require a verified write fence');
  }
  is(assetReceipt?.workerId === target.id && typeof assetReceipt.completionJwt === 'string' &&
    assetReceipt.completionJwt.length > 0, 'Fresh Worker-scoped asset completion token required');
  is(/^sa-[a-z0-9-]{1,60}$/.test(versionTag ?? ''), 'Use a safe staging version tag');
  is(moduleBytes instanceof Uint8Array &&
     hex(await crypto.subtle.digest('SHA-256', moduleBytes)) === versionDigest[role], 'Frozen module hash mismatch');
  is(headersBytes instanceof Uint8Array &&
     hex(await crypto.subtle.digest('SHA-256', headersBytes)) === 'aba82ce21d7d2dcc08529b9ca93efe18a6e475e43dc29218e582cd956e1d8954', 'Frozen headers hash mismatch');

  // The stable full deploy initializes the SQLite DO once; no exports entitlement.
  // Later uploads have neither lifecycle field and preserve the same namespace.
  const metadata = {
    annotations: { 'workers/tag': versionTag },
    main_module: 'index.js',
    compatibility_date: '2026-07-30',
    bindings: [
      { name: 'DB', type: 'd1', database_id: target.d1Id },
      { name: 'ROOM_EVENTS', type: 'durable_object_namespace', class_name: DO_CLASS },
      { name: 'ASSETS', type: 'assets' },
      { name: 'SA_ARENA_MODEL', type: 'plain_text', text: '1' }
    ],
    ...(phase === 'first-deploy' ? { migrations: { new_tag: 'sa-arena-staging-sqlite-v1', new_sqlite_classes: [DO_CLASS] } } : {}),
    assets: {
      jwt: assetReceipt.completionJwt,
      config: {
        _headers: new TextDecoder('utf-8', { fatal: true }).decode(headersBytes),
        html_handling: 'none', not_found_handling: 'single-page-application', run_worker_first: true
      }
    }
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
  form.append('index.js', new Blob([moduleBytes], { type: 'application/javascript+module' }), 'index.js');
  return { method: 'PUT', pathSuffix: '/workers/scripts/' + encodeURIComponent(target.name), body: form };
}
