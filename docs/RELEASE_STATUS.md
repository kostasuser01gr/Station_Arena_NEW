# Station Arena — current canonical release

**V7: PRODUCTION_GO.** Logical application V7; Cloudflare provider version 8, version `967e6c2e-dd1d-42d0-b23c-e44dc7f30b29`, deployment `4fc67e82-9995-4104-8474-c8251e278b22` at 100%.

Production: https://station-arena-new.kostasfoskolakis19.workers.dev

Frozen source `36000dddac98b5a05701074148f84f1abfc05bc7`, with only authorized `htmlHandling: 'none'` configuration correction. All application bytes unchanged. Live 25-client assertions passed in run 47659764448; browser-only run 47660930831 passed Chromium and WebKit. Historical 14-table fingerprint unchanged. V6 25/25 evidence and rollback retained. Controlled zero-additional-expenditure admission applies; account invoice/current subscription not independently confirmed.

Current records: [STATE](evolution/v7/STATE.json), [EVIDENCE](evolution/v7/EVIDENCE.json), [OPERATIONS](evolution/v7/OPERATIONS.md), [BLOCKERS](evolution/v7/BLOCKERS.json). Historical evidence under docs/execution/ is immutable and not the current release pointer.

---

Historical RC3 record follows unchanged:

# Station Arena RC3 — acceptance record

**PRODUCTION_NO_GO.** Local isolation implementation, not a deployment.

- RC2 baseline hashes: 36/36 (verified earlier in this turn).
- Backend regression: 15/15 PASS, including new isolation tests and 25-client HTTP benchmark.
- New Worker name: station-arena-new; new D1 name: station-arena-new-db. Both names absent on provider readback. 5 existing D1 databases and 8 existing Workers were listed; account workers.dev subdomain is configured.
- New identity migration and per-request D1 identity check; new host-only session cookie and browser storage namespace.
- Existing resources, GitHub, Figma and billing not modified. No cloud resource creation, URL, or D1 UUID claimed.
- Billing verification remains blocked by missing read scope (HTTP 403 on earlier audit). Owner attested Free. Account usage remains unverified.
- Frontend build blocked by DNS/package installation, semantic typecheck and browser tests not verified.
- Private bank RC2 remains 50 candidate questions, not approved for production. Visual image inventory expanded; full OCR and full coverage remain incomplete.
- No migration of old records or old resource configuration.

See `docs/ISOLATION_CONTRACT.md` and `docs/sa-rc3-isolation-tests.txt` for constraints and evidence.
