# Station Arena staging deployment lifecycle correction

**Status:** documented API and offline multipart verification only. No Cloudflare
mutation was made for this correction. The single previous staging transaction
was consumed and cleaned up. One corrected transaction is now conditionally owner-authorized; no other run is permitted.

## Forensic conclusion

| Check | Evidence |
| --- | --- |
| Initial Worker state | A private Worker resource and an empty disjoint D1 existed, but there were zero deployments, versions and owned Durable Object namespaces at cleanup readback. |
| Lifecycle sent | Both failed version-upload requests supplied a local `ROOM_EVENTS` binding to `StationArenaRoomEvents` and declared that class under SQLite `exports`. Neither request supplied `migrations`; mutual exclusion was not the failure. |
| Operation | Both used `POST …/versions` rather than a full upload/deploy. The binding attempted to resolve the namespace before reconciliation on deployment. |
| API response | Both returned HTTP 403; the standard version endpoint explicitly returned `100406`. The filtered receipts do not contain the complete error body. The read-only audit lookup for the two Ray IDs found no matching records; do not claim the exact provider wording. |
| Asset phase | The asset session and token-bearing upload advanced to the version endpoint with a completion JWT present. Correct token handling and package digests are established; end-to-end provider acceptance of the final asset/version association is not. |
| Diagnosis | **High confidence:** Cloudflare's own [Workers SDK changelog change #14382](https://github.com/cloudflare/workers-sdk/pull/14382) explicitly identifies `100406` for attaching a DO binding to a class declared only in exports during version upload, before its namespace exists. The failed request matches that documented case. A corrected live deploy has not yet been attempted. |

The full managed and rollback packages remain reusable. Their verified ZIP
digests are recorded in the existing validation report; both exact modules
export `StationArenaRoomEvents`. No application change or rebuild is required.
The standard multipart endpoint expects the exact `_headers` text under
`metadata.assets.config._headers`; do not copy the beta API's module convention
into the full script upload.

## Authorized sequence using the stable lifecycle

1. Claim a fresh run in the existing guarded execution journal with one isolated
   Worker, one empty synthetic D1, one Worker-owned SQLite namespace and one
   temporary hostname. Do not reuse the retired IDs or the previous browser
   runner's run-specific hostname. Refresh operational quota, capture production
   fingerprints, arm the approved one-shot fallback, and confirm intent before
   any allocation. Create the private Worker and the isolated D1; record actual
   identities immediately. Provider readback must confirm no public hostname,
   no preview/version aliases, no routes or custom domains, no real records,
   no external dependencies and no production binding. Do not issue deploys on
   name alone; map the exact Worker ID to the verified slug immediately before
   mutation.
2. Upload the nine serving assets from the frozen package using the [Static
   Assets direct upload flow](https://developers.cloudflare.com/workers/static-assets/direct-upload/).
   Attach a fresh completion JWT for that exact Worker in
   `metadata.assets.jwt`; keep tokens out of logs and canonical records.
3. The [experimental exports implementation](https://github.com/cloudflare/workers-sdk/pull/14382) requires account entitlement. No entitlement was established or is needed here. Call the [full multipart Worker upload](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/)
   `PUT /accounts/{account_id}/workers/scripts/{script_name}`, not
   version-only POST. The verified managed module is the `index.js` part.
   The JSON metadata declares only `migrations: { new_tag: "sa-arena-staging-sqlite-v1", new_sqlite_classes: ["StationArenaRoomEvents"] }` on this initial full deployment; never send `exports`. The local `ROOM_EVENTS`
   binding has `class_name: StationArenaRoomEvents` and no external Worker.
   This [full deploy reconciles and binds the namespace on first deployment](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/).
   It changes active deployment on the **isolated** Worker, so ingress must
   remain disabled independently of artifact upload. The pure renderer
   `deployment/arena-staging-metadata.mjs` enforces these inputs and hashes;
   it does not send requests.
4. Read back the managed deployment at 100%, actual namespace UUID, owning
   Worker, exported class, SQLite backend, D1 identity and runtime bindings.
   Confirm distinct production IDs, no external references and no namespace
   expansion. With public ingress still off, initialize only the verified
   empty synthetic D1 and check schema, fixture and fence integrity. No
   provider rehearsal claim until these observations genuinely exist.
5. Update only the run-specific browser inputs for the fresh transaction.
   Verify the exact artifacts and genuine WSS, then 25 independent browser
   sessions sustained for at least ten minutes. Use the approved temporary
   hostname only; the maximum intended public window is measured from the
   first enablement and is not guaranteed by the backup job.
6. Close ingress before a switch. Capture state, verify the managed D1 write
   fence, and use the exact paired rollback artifact via full PUT against the
   same Worker and D1, with the **identical** local class, without retransmitting `migrations` or `exports`. Require the original migration tag.
   Verify the same DO namespace and D1 UUID, zero lifecycle changes, read-only
   runtime, and write denial. For forward recovery, use the same full PUT with
   the managed artifact with both lifecycle fields omitted; check identities and new active
   version before releasing the fence. This is a rollback to the paired
   managed-aware application, not a rollback across the initial namespace
   lifecycle change. If a browser check needs the same temporary hostname again,
   reopen only within the original cumulative window; otherwise abort and clean.
7. Immediately disable the exact hostname and aliases. Verify public denial
   independently and verify provider settings. Delete the staging Worker by
   immutable ID without force only after checking ownership, namespace isolation
   and outside references. Verify removal of the Worker and its owned DO
   namespace. Then delete only the synthetic D1 by UUID after fresh dependency
   and ownership readback; verify absence and unchanged production. Treat unknown
   outcomes as unresolved, not as success. Record cleanup in the canonical
   private journal and retire the unused one-shot fallback.
8. Production remains a separate release gate. Verify its existing Worker
   namespace identity and lifecycle mode; never replay first-provisioning,
   staging resources, fixture SQL or namespace migrations on production.
   Complete production acceptance and main synchronization only after live
   staging, rollback, forward recovery and exact cleanup are verified.

## Local verification performed

Three multipart paths (first deploy, rollback and forward) serialized the exact
frozen module bytes, produced one initial SQLite migration and none on rollback or forward, and placed
preserved headers in the proper standard API field. Ten fail-closed checks
covered authorization, production Worker and D1 IDs, ingress, initial state,
asset token ownership, both hashes, namespace identity and the write fence.
No deployment, rebuild, network action by the renderer or simulated live
acceptance is implied.
