# Production history baseline procedure

## Owner-approved alternative — direct aggregate-only D1 read

The 2026-12-09 owner scope correction removes the exact-original-hash and
dedicated execution-identity dependency. `buildProductionAggregateQueries()`
builds the fixed read-only SQL batch for the same three tables and historical
cutoff. `verifyProductionAggregateBatch()` accepts only aggregate receipts
and verifies the expected counts and reported read-only metadata.

Use the existing authenticated D1 query API, bracket it with production
deployment and binding readbacks, and preserve the private pre-release
receipt. Repeat the identical query and compare the identical scope after
release, including schema/foreign-key checks and the authorized additive
migration expectations. No individual row values or row JSON are returned.
Rowid summaries, null counts, byte lengths and rowid-weighted byte lengths
are reproducible but **not cryptographic content fingerprints**: equal-length
edits or compensating changes can evade them. Retain the original digest as
historical evidence, and never describe the new receipt as reproducing it.
Use the content-digest method below only where a safe existing binding
invocation is independently available; it is no longer a prerequisite.

## Original and optional content-digest method

The original production receipt uses `sha256-v1-provider-side-d1-cutoff-and-rowid-order`. Preserve its digest, cutoff and counts in the canonical record. The original projection and serialization remain unrecovered. The independent method implemented by `production-history-baseline.mjs` requires separate owner approval for its first production read and for adoption of the resulting digest.

## Scope and serialization

- Read `attempts` and `exam_answers` through the inclusive `created <= 1796724907450` cutoff, and all `questions`. The current comparison uses the recorded counts of 638 attempts, 186 exam answers and 202 questions. A count difference requires review before issuing a new scope.
- Use the exact column projections declared in the module, preceded by each row's SQLite `rowid`. Process tables in the declared order and each table in ascending `rowid` order. Include all existing columns of those three tables from migration `0001.sql`. Row reassignment, question edits and historical row edits affect this digest.
- Encode a method and cutoff header, a table name, projection and count header for each table, and each row as a compact JSON array. Use UTF-8 bytes with one LF after every array. SQLite serializes the rows before returning them to the bound execution process, preserving integer text precision without converting SQLite integers through JavaScript numbers. SHA-256 covers the complete byte sequence.
- Use three SELECT statements in one D1 binding batch. Commit a private receipt containing the database UUID, method, cutoff, counts, aggregate rows read and SHA-256 only. The module checks primary serving and zero rows written per statement. [Cloudflare D1 batch contract](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) · [D1 result metadata](https://developers.cloudflare.com/d1/worker-api/return-object/)

## Authorized invocation

1. Approve an exact reviewed source SHA, a single private Cloudflare execution with the verified D1 binding for UUID `6955c847-d8c4-4255-a73a-ba12682e4985` and the aggregate receipt as its sole output. Identify the existing protected invocation and inspect its resource binding before execution. The database UUID passed to the function labels the receipt. Cloudflare's binding configuration supplies the independent identity check.
2. Admit the read/byte limits and the invocation deadline before calling `collectProductionHistoryBaseline(env.DB, { databaseId, expectedCounts, maxRowsRead, maxBytes })` from that invocation. The SQL result limit detects excess matching rows. The metadata check measures database rows scanned after the read. The byte limit bounds serialization, with the D1 result already held in the invocation. Account for the scan in the existing plan and keep the result and all row content in the Cloudflare process.
3. Bracket the receipt with the existing production deployment and binding observations. Record the reviewed execution identity and the independent method and digest in the private canonical evidence. A subsequent matching receipt shows stability for this method between the two observations. Owner adoption of this method is separate from the initial read approval.
4. Remove any temporary grant used by that invocation. The residual exposure during the grant is that execution code with the D1 binding can read data in scope. Restrict its lifetime to this invocation and keep only the aggregate receipt. This module has no public entrypoint and issues three SELECTs with zero planned writes.

The provider-side invocation that can host the module still requires qualification. The existing `bindProductionBaseline` continues to compare the original digest. Updating its expected method and digest requires an approved adoption that retains the original receipt.
