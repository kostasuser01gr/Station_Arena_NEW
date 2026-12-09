import {pathToFileURL} from 'node:url';
import {makeGoogleDriveRest} from './native-drive-rest.mjs';

const repository = 'kostasuser01gr/Station_Arena_NEW';
const repositoryId = 1483780054;
const ownerId = 75499796;
const branch = 'candidate/bounded-operations-20261208';
const workflow = '.github/workflows/arena-protected-readonly.yml';
const shaPattern = /^[a-f0-9]{40}$/;

function requireValid(value, message) {
  if (!value) throw new Error(message);
}

async function getJson(fetcher, url, token, provider) {
  let response;
  try {
    response = await fetcher(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: {Accept: 'application/json', Authorization: 'Bearer ' + token},
    });
  } catch {
    throw new Error(provider + ' transport failed');
  }
  requireValid(response.ok, provider + ' returned HTTP ' + response.status);
  return response.json();
}

export async function qualifyProtectedReadOnly(env, fetcher = fetch) {
  const sha = env.GITHUB_SHA;
  const runId = Number(env.GITHUB_RUN_ID);
  const ref = 'refs/heads/' + branch;
  requireValid(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === repository &&
    Number(env.GITHUB_REPOSITORY_ID) === repositoryId && Number(env.GITHUB_ACTOR_ID) === ownerId &&
    env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF === ref &&
    env.GITHUB_WORKFLOW_REF === repository + '/' + workflow + '@' + ref &&
    shaPattern.test(sha ?? '') && sha === env.GITHUB_WORKFLOW_SHA && sha === env.ARENA_READONLY_APPROVED_SHA &&
    env.GITHUB_RUN_ATTEMPT === '1' && Number.isSafeInteger(runId) && runId > 0,
  'Protected read-only workflow identity differs');

  const required = ['GITHUB_TOKEN', 'ARENA_CF_METADATA_TOKEN', 'ARENA_GOOGLE_READONLY_TOKEN'];
  requireValid(required.every(key => typeof env[key] === 'string' && /^\S+$/.test(env[key])),
    'Protected read-only credentials unavailable');
  const account = env.ARENA_CF_ACCOUNT_ID;
  requireValid(/^[a-f0-9]{32}$/.test(account ?? ''), 'Pinned Cloudflare account unavailable');
  const google = makeGoogleDriveRest({
    accessToken: env.ARENA_GOOGLE_READONLY_TOKEN, documentId: env.ARENA_GOOGLE_DOCUMENT_ID,
    tabId: 't.0', fetcher,
  });

  const run = await getJson(fetcher, 'https://api.github.com/repos/' + repository + '/actions/runs/' + runId,
    env.GITHUB_TOKEN, 'GitHub');
  requireValid(run.id === runId && run.head_sha === sha && run.path === workflow &&
    run.actor?.id === ownerId && run.triggering_actor?.id === ownerId &&
    run.repository?.id === repositoryId && run.head_repository?.id === repositoryId &&
    run.event === 'push' && run.head_branch === branch && run.run_attempt === 1,
  'GitHub authenticated run identity differs');

  const [cloudflare] = await Promise.all([
    getJson(fetcher, 'https://api.cloudflare.com/client/v4/accounts/' + account +
      '/workers/scripts/station-arena-new/deployments', env.ARENA_CF_METADATA_TOKEN, 'Cloudflare'),
    google.verifyDocumentIdentity(),
  ]);
  const active = cloudflare.result?.deployments?.[0];
  requireValid(cloudflare.success === true && typeof active?.id === 'string' && active.versions?.length > 0,
    'Cloudflare Worker deployment metadata unavailable');

  return {scope: 'PROTECTED_READONLY_CONNECTIVITY', sha, runId,
    github: true, cloudflare: true, googleDocs: true, providerAdmission: false};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await qualifyProtectedReadOnly(process.env)));
  } catch {
    console.error('Protected read-only qualification failed. No receipt issued.');
    process.exitCode = 1;
  }
}
