import assert from 'node:assert/strict';
import test from 'node:test';
import {makeGoogleDriveRest} from './native-drive-rest.mjs';
import {makeNativeDocsTransport} from './native-docs-transport.mjs';

const target = {documentId: 'private-doc', tabId: 't.0'};
const settings = {...target, accessToken: 'test-token', archiveIds: {managed: 'archive-m', rollback: 'archive-r'}};

test('Google REST replaces the exact owner-only range across long Docs text runs', async () => {
  let text = 'fixture 😀' + 'x'.repeat(30_000);
  let revision = 'rev-one';
  let writes = 0;
  const {docs} = makeGoogleDriveRest({...settings, fetcher: async (url, init) => {
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer test-token');
    if (url.hostname === 'www.googleapis.com') {
      assert.equal(url.pathname, '/drive/v3/files/private-doc');
      assert.equal(init.method, 'GET');
      return Response.json({id: 'private-doc', mimeType: 'application/vnd.google-apps.document',
        shared: false, permissions: [{role: 'owner'}]});
    }
    assert.equal(url.hostname, 'docs.googleapis.com');
    if (init.method === 'POST') {
      assert.equal(url.pathname, '/v1/documents/private-doc:batchUpdate');
      const body = JSON.parse(init.body);
      assert.equal(body.writeControl.requiredRevisionId, revision);
      assert.deepEqual(body.requests[0], {deleteContentRange: {range: {tabId: 't.0', startIndex: 1, endIndex: 1 + text.length}}});
      assert.deepEqual(body.requests[1].insertText.location, {tabId: 't.0', index: 1});
      text = body.requests[1].insertText.text;
      revision = 'rev-two';
      writes++;
      return Response.json({replies: [{}, {}]});
    }
    assert.equal(init.method, 'GET');
    assert.equal(url.pathname, '/v1/documents/private-doc');
    assert.equal(url.searchParams.get('includeTabsContent'), 'true');
    return Response.json({documentId: 'private-doc', revisionId: revision,
      tabs: [{tabProperties: {tabId: 't.0'}, documentTab: {body: {content: [
        {startIndex: 1, endIndex: text.length + 2, paragraph: {elements: [
          {textRun: {content: text.slice(0, 100)}}, {textRun: {content: text.slice(100) + '\n'}},
        ]}},
      ]}}}]});
  }});
  const transport = makeNativeDocsTransport(docs);
  assert.deepEqual((await transport.readDocument(target)).paragraphs, [text]);
  const patch = {...target, requiredRevisionId: 'rev-one', oldLine: text, newLine: 'fixture new line'};
  assert.deepEqual(await transport.conditionalReplace(patch), {replacements: 1, revisionId: 'rev-two'});
  assert.deepEqual(await transport.conditionalReplace(patch), {conflict: true});
  await assert.rejects(docs.getDocument({document_id: 'other-doc'}), /Foreign/);
  await assert.rejects(docs.batchUpdateDocument({document_id: target.documentId, requests: [{deleteContentRange: {}}]}),
    /outside/);
  assert.equal(writes, 1);
});

test('native archive adapter downloads only the pinned file and enforces exact size', async () => {
  let calls = 0;
  const {readArchive} = makeGoogleDriveRest({...settings, fetcher: async (url, init) => {
    calls++;
    assert.equal(url.pathname, '/drive/v3/files/archive-r');
    assert.equal(url.searchParams.get('alt'), 'media');
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
  }});
  assert.deepEqual(await readArchive({role: 'rollback', bytes: 4}), Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  await assert.rejects(readArchive({role: 'rollback', bytes: 2}), /exceeds/);
  await assert.rejects(readArchive({role: 'rollback', bytes: 8}), /truncated/);
  await assert.rejects(readArchive({role: 'unknown', bytes: 4}), /Exact/);
  assert.equal(calls, 3);
});
