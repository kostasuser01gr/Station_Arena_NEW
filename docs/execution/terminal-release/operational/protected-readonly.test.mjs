import assert from 'node:assert/strict';
import test from 'node:test';
import {qualifyProtectedReadOnly} from './protected-readonly.mjs';

const repository = 'kostasuser01gr/Station_Arena_NEW';
const branch = 'candidate/bounded-operations-20261208';
const path = '.github/workflows/arena-protected-readonly.yml';
const sha = 'a'.repeat(40);
const env = {
  GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_ID: '1483780054',
  GITHUB_ACTOR_ID: '75499796', GITHUB_REF: 'refs/heads/' + branch, GITHUB_EVENT_NAME: 'push',
  GITHUB_WORKFLOW_REF: repository + '/' + path + '@refs/heads/' + branch, GITHUB_SHA: sha,
  GITHUB_WORKFLOW_SHA: sha, ARENA_READONLY_APPROVED_SHA: sha, GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '12345',
  GITHUB_TOKEN: 'github-test', ARENA_CF_METADATA_TOKEN: 'cloudflare-test', ARENA_GOOGLE_READONLY_TOKEN: 'google-test',
  ARENA_CF_ACCOUNT_ID: 'b'.repeat(32), ARENA_GOOGLE_DOCUMENT_ID: 'fixture-doc',
};
const run = {id: 12345, head_sha: sha, path, actor: {id: 75499796}, triggering_actor: {id: 75499796},
  repository: {id: 1483780054}, head_repository: {id: 1483780054}, event: 'push', head_branch: branch, run_attempt: 1};

test('single admitted run observes exact providers through GET and emits a sanitized receipt', async () => {
  const calls = new Map();
  const receipt = await qualifyProtectedReadOnly(env, async (value, request) => {
    assert.equal(request.method, 'GET');
    assert.equal(request.redirect, 'error');
    const url = new URL(value);
    calls.set(url.hostname, request.headers.Authorization);
    if (url.hostname === 'api.github.com') {
      assert.equal(url.pathname, '/repos/' + repository + '/actions/runs/12345');
      return Response.json(run);
    }
    if (url.hostname === 'api.cloudflare.com') {
      assert.match(url.pathname, /\/workers\/scripts\/station-arena-new\/deployments$/);
      return Response.json({success: true, result: {deployments: [{id: 'opaque', versions: [{percentage: 100}]}]}});
    }
    assert.equal(url.hostname, 'docs.googleapis.com');
    assert.equal(url.pathname, '/v1/documents/fixture-doc');
    assert.equal(url.searchParams.get('fields'), 'documentId,tabs(tabProperties(tabId))');
    return Response.json({documentId: 'fixture-doc', tabs: [{tabProperties: {tabId: 't.0'}}]});
  });
  assert.deepEqual(calls, new Map([
    ['api.github.com', 'Bearer github-test'],
    ['api.cloudflare.com', 'Bearer cloudflare-test'],
    ['docs.googleapis.com', 'Bearer google-test'],
  ]));
  assert.deepEqual(receipt, {scope: 'PROTECTED_READONLY_CONNECTIVITY', sha, runId: 12345,
    github: true, cloudflare: true, googleDocs: true, providerAdmission: false});
});

test('denies mismatched SHA and reruns before network, and a mismatched native run before private reads', async () => {
  const forbidNetwork = () => assert.fail('Unexpected provider request');
  for (const mismatch of [{ARENA_READONLY_APPROVED_SHA: 'b'.repeat(40)}, {GITHUB_RUN_ATTEMPT: '2'}]) {
    await assert.rejects(qualifyProtectedReadOnly({...env, ...mismatch}, forbidNetwork), /identity/);
  }
  await assert.rejects(qualifyProtectedReadOnly(env, async url => {
    assert.match(url, /^https:\/\/api\.github\.com\//);
    return Response.json({...run, triggering_actor: {id: 42}});
  }), /authenticated run identity/);
});
