const fileIdPattern = /^[A-Za-z0-9_-]+$/;
const roles = ['managed', 'rollback'];

function requireExactId(value) {
  if (typeof value !== 'string' || !fileIdPattern.test(value)) {
    throw new Error('Invalid pinned Google file identifier');
  }
  return value;
}

async function request(fetcher, url, accessToken, {method = 'GET', body, signal} = {}) {
  const timeout = AbortSignal.timeout(10_000);
  let response;
  try {
    response = await fetcher(url, {
      method,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        Authorization: 'Bearer ' + accessToken,
        ...(body ? {'Content-Type': 'application/json'} : {}),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    // Network errors may include the URL or credentials. Keep diagnostics safe for a CI log.
    throw new Error('Google REST transport failed');
  }
  if (!response.ok) throw new Error('Google REST returned HTTP ' + response.status);
  return response;
}

function googleDocumentUrl(id) {
  return new URL('https://docs.googleapis.com/v1/documents/' + id);
}

const googleFileUrl = id => new URL('https://www.googleapis.com/drive/v3/files/' + id);

// The journal adapter is owner-only. Qualification of a Viewer uses a separate
// projection and never attempts a write or requires access to revision data.
export function makeGoogleDriveRest({accessToken, documentId, tabId, archiveIds, fetcher = fetch}) {
  const id = requireExactId(documentId);
  if (typeof accessToken !== 'string' || !accessToken.trim() || /\s/.test(accessToken)) {
    throw new Error('Google access token unavailable');
  }
  if (typeof tabId !== 'string' || !tabId) throw new Error('Pinned Google Docs tab required');
  const archives = archiveIds && Object.fromEntries(roles.map(role => [role, requireExactId(archiveIds[role])]));
  if (archives && new Set([id, ...Object.values(archives)]).size !== 3) {
    throw new Error('Google document and archive pins must be distinct');
  }
  let latestDocument;

  function pinned(value) {
    if (value !== id) throw new Error('Foreign Google Docs target');
  }

  async function getDocument({document_id, identityOnly = false}, signal) {
    pinned(document_id);
    const url = googleDocumentUrl(id);
    url.searchParams.set('includeTabsContent', 'true');
    url.searchParams.set('fields', identityOnly
      ? 'documentId,tabs(tabProperties(tabId))'
      : 'documentId,revisionId,tabs(tabProperties(tabId),documentTab(body))');
    const result = await (await request(fetcher, url, accessToken, {signal})).json();
    if (result.documentId !== id) throw new Error('Google Docs identity differs');
    if (!identityOnly) latestDocument = result;
    return {result};
  }

  async function getFileMetadata({fileId}, signal) {
    pinned(fileId);
    const url = googleFileUrl(id);
    url.searchParams.set('fields', 'id,mimeType,shared,permissions(role)');
    const {mimeType, ...result} = await (await request(fetcher, url, accessToken, {signal})).json();
    return {result: {...result, mime_type: mimeType}};
  }

  async function batchUpdateDocument({document_id, write_control, requests}, signal) {
    pinned(document_id);
    const replacement = requests?.[0]?.replaceAllText;
    if (!write_control?.requiredRevisionId || requests?.length !== 1 ||
        Object.keys(requests[0]).length !== 1 ||
        replacement?.tabsCriteria?.tabIds?.length !== 1 || replacement.tabsCriteria.tabIds[0] !== tabId ||
        replacement.containsText?.matchCase !== true || typeof replacement.containsText.text !== 'string' ||
        typeof replacement.replaceText !== 'string' || /[\r\n]/.test(replacement.replaceText) ||
        latestDocument?.revisionId !== write_control.requiredRevisionId) {
      throw new Error('Google Docs update is outside the revision-guarded journal contract');
    }
    // Replace the exact UTF-16 range. Docs replaceAllText can leave stale
    // text runs after replacing a long private lifecycle paragraph.
    const body = latestDocument.tabs?.find(t => t.tabProperties?.tabId === tabId)?.documentTab?.body;
    const oldLine = replacement.containsText.text;
    const matches = body?.content?.filter(p => p.paragraph &&
      p.paragraph.elements.every(e => typeof e.textRun?.content === 'string') &&
      p.paragraph.elements.map(e => e.textRun.content).join('') === oldLine + '\n');
    const startIndex = matches?.[0]?.startIndex;
    const endIndex = matches?.[0]?.endIndex - 1;
    if (matches?.length !== 1 || !Number.isSafeInteger(startIndex) || startIndex < 1 ||
        endIndex !== startIndex + oldLine.length) {
      throw new Error('Google Docs journal paragraph range is unverified');
    }
    const url = new URL(googleDocumentUrl(id).href + ':batchUpdate');
    const response = await request(fetcher, url, accessToken, {
      method: 'POST',
      body: {writeControl: {requiredRevisionId: write_control.requiredRevisionId}, requests: [
        {deleteContentRange: {range: {tabId, startIndex, endIndex}}},
        {insertText: {location: {tabId, index: startIndex}, text: replacement.replaceText}},
      ]},
      signal,
    });
    const result = await response.json();
    if (result.replies?.length !== 2) throw new Error('Google Docs journal batch response is incomplete');
    return {result: {replies: [{replaceAllText: {occurrencesChanged: 1}}]}};
  }

  async function readArchive({role, bytes}, operationContext) {
    if (!roles.includes(role) || !archives || !Number.isSafeInteger(bytes) || bytes < 1) {
      throw new Error('Exact Google Drive archive request required');
    }
    const url = googleFileUrl(archives[role]);
    url.searchParams.set('alt', 'media');
    const response = await request(fetcher, url, accessToken, {signal: operationContext?.signal});
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Google Drive archive body unavailable');
    const archive = Buffer.alloc(bytes);
    let offset = 0;
    try {
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        if (offset + value.byteLength > bytes) throw new Error('Google Drive archive exceeds pinned size');
        archive.set(value, offset);
        offset += value.byteLength;
      }
    } finally {
      await reader.cancel();
    }
    if (offset !== bytes) throw new Error('Google Drive archive is truncated');
    return archive;
  }

  async function verifyDocumentIdentity() {
    const {result} = await getDocument({document_id: id, identityOnly: true});
    if (result.tabs?.filter(tab => tab.tabProperties?.tabId === tabId).length !== 1) {
      throw new Error('Pinned Google Docs tab unavailable');
    }
    return true;
  }

  return Object.freeze({docs: Object.freeze({documentId: id, tabId, getDocument, getFileMetadata, batchUpdateDocument}),
    readArchive, verifyDocumentIdentity});
}
