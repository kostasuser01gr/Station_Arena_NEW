// Validation-only identity verifier. Not imported by a provider or production
// entrypoint until pre-invocation protection and the replay store are admitted.
export const ISSUER = 'https://token.actions.githubusercontent.com';
const JWKS = ISSUER + '/.well-known/jwks';
const DECIMAL = /^[1-9][0-9]{0,19}$/;
const SHA = /^[a-f0-9]{40}$/;
const B64 = /^[A-Za-z0-9_-]+$/;
const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();
const deny = () => { throw new Error('OIDC authorization denied'); };

function segment(s) {
  if (!B64.test(s) || s.length % 4 === 1) deny();
  const raw = atob(s.replaceAll('-', '+').replaceAll('_', '/'));
  if (btoa(raw).replace(/=+$/, '').replaceAll('+', '-').replaceAll('/', '_') !== s) deny();
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
function object(s) {
  const x = JSON.parse(decoder.decode(segment(s)));
  if (!x || Object.getPrototypeOf(x) !== Object.prototype) deny();
  return x;
}

export function previewRunVerifier(policy, {
  fetchKeys = globalThis.fetch, now = () => Math.floor(Date.now() / 1000),
  takeOnce,
} = {}) {
  // All admission values must be independently pinned by the Preview operator,
  // never received from the request or inferred from the presented token.
  const p = Object.freeze({ ...policy });
  if (!/^[\w.-]+\/[\w.-]+$/.test(p.repository ?? '') ||
      !['repositoryId', 'ownerId', 'runId', 'runAttempt'].every(k => typeof p[k] === 'string' && DECIMAL.test(p[k])) ||
      ![p.sha, p.workflowSha].every(v => typeof v === 'string' && SHA.test(v)) ||
      typeof p.ref !== 'string' || !/^refs\/heads\/[\w./-]+$/.test(p.ref) ||
      p.subject !== ('repo:' + p.repository + ':ref:' + p.ref) ||
      typeof p.workflowRef !== 'string' ||
      !p.workflowRef.startsWith(p.repository + '/.github/workflows/') ||
      !p.workflowRef.endsWith('@' + p.ref) ||
      typeof p.audience !== 'string' || !p.audience.startsWith('station-arena-preview:') ||
      p.audience.length <= 'station-arena-preview:'.length ||
      !Number.isSafeInteger(p.endsAt) || typeof takeOnce !== 'function') deny();

  let cache, refresh;
  async function getKey(kid, t) {
    if (!cache || t >= cache.until) {
      // One bounded fetch per cache period, not per unknown kid. Fail closed on
      // unavailable/invalid keys; never resolve JWT-supplied key locations.
      refresh ??= (async () => {
        const response = await fetchKeys(JWKS, {
          redirect: 'error', signal: AbortSignal.timeout(2500),
        });
        if (!response.ok) deny();
        const reader = response.body?.getReader();
        if (!reader) deny();
        const chunks = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 65536) { await reader.cancel(); deny(); }
          chunks.push(value);
        }
        const body = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
        const { keys } = JSON.parse(decoder.decode(body));
        if (!Array.isArray(keys) || keys.length > 32) deny();
        const byId = new Map();
        for (const k of keys) {
          if (k?.kty !== 'RSA' || (k.alg && k.alg !== 'RS256') || (k.use && k.use !== 'sig')) continue;
          if (typeof k.kid !== 'string' || k.kid.length > 128 || byId.has(k.kid)) deny();
          byId.set(k.kid, k);
        }
        cache = { byId, until: t + 60 };
      })().finally(() => { refresh = undefined; });
      await refresh;
    }
    const jwk = cache.byId.get(kid);
    if (!jwk) deny();
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (key.algorithm.modulusLength < 2048) deny();
    return key;
  }

  return async (token) => {
    try {
      const t = now();
      if (!Number.isSafeInteger(t) || typeof token !== 'string' || token.length > 8192 || t >= p.endsAt) deny();
      const parts = token.split('.');
      if (parts.length !== 3) deny();
      const [a, b, signature] = parts;
      const h = object(a);
      if (h.alg !== 'RS256' || (h.typ !== undefined && h.typ !== 'JWT') ||
          typeof h.kid !== 'string' || h.kid.length < 1 || h.kid.length > 128 ||
          ['jku', 'jwk', 'x5u', 'x5c', 'crit', 'b64'].some(k => Object.hasOwn(h, k))) deny();
      const c = object(b);
      const expected = {
        iss: ISSUER, aud: p.audience, sub: p.subject, repository: p.repository,
        repository_id: p.repositoryId, repository_owner_id: p.ownerId,
        ref: p.ref, sha: p.sha, workflow_ref: p.workflowRef, workflow_sha: p.workflowSha,
        run_id: p.runId, run_attempt: p.runAttempt, event_name: 'workflow_dispatch',
        runner_environment: 'github-hosted',
      };
      if (!Object.entries(expected).every(([k, v]) => c[k] === v) ||
          c.head_ref || c.base_ref || c.job_workflow_ref || c.job_workflow_sha ||
          ![c.iat, c.nbf, c.exp].every(Number.isSafeInteger) ||
          c.exp <= t || c.exp <= c.nbf || c.nbf > t || c.iat > t ||
          c.exp <= c.iat || c.exp - c.iat > 600 ||
          typeof c.jti !== 'string' || !/^[\w-]{16,128}$/.test(c.jti)) deny();
      const key = await getKey(h.kid, t);
      if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, segment(signature), encoder.encode(a + '.' + b))) deny();
      const expiresAt = Math.min(c.exp, p.endsAt);
      if (now() >= expiresAt || await takeOnce([c.iss,c.aud,c.run_id,c.run_attempt,c.jti], expiresAt) !== true ||
          now() >= expiresAt) deny();
      return { runId: p.runId, runAttempt: p.runAttempt, expiresAt };
    } catch { deny(); }
  };
}
