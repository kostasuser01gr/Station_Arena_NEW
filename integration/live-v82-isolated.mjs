// Fixed, non-scoring acceptance client. No access to ordinary login, scoring,
// operator APIs, or private credentials beyond the short-lived test grant.
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const N = 25;
const PROD = 'https://station-arena-new.kostasfoskolakis19.workers.dev';
const PREFIX = '/api/v82-accept/';
const synthetic = process.env.SA_ISOLATED_SYNTHETIC === '1';
const origin = process.env.SA_DEPLOYMENT_ORIGIN;
const bearer = process.env.SA_TEST_BEARER;
const holdMs = Number(process.env.SA_TEST_HOLD_MS ?? 10000);
const start = Date.now();
const hardEnd = start + 735000;
const ordinaryEnd = hardEnd - 15000;
const routes = Object.freeze({ login:'POST', me:'GET', lobby:'POST', join:'POST', room:'GET', logout:'POST', finish:'POST' });
const open = [];
const clients = Array.from({ length:N }, (_, slot) => ({ slot, auth:null, socket:null, view:null, allowClose:false }));
const stats = { httpRequests:0, socketUpgrades:0, receivedFrames:0, journalMembershipEvents:0, simultaneousSockets:0, maxOverlapMs:0 };
let WebSocket, room, fault, admitted = false, finish = false, stage = 'configuration';
let websocketAgent=null;

class GateError extends Error {
  constructor(code) { super(code); this.safe = true; }
}
const expect = (condition, code) => { if (!condition) throw new GateError(code); };
const safeExpiry = value => typeof value === 'string' ? Date.parse(value) : value;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const slotHeaders = (client, cookie = client.auth) => ({
  Origin:origin, Authorization:'Bearer ' + bearer, 'X-SA-Test-Client':String(client.slot),
  ...(cookie ? { Cookie:cookie } : {}),
});
const transferCookie = (headers, existing = null) => {
  const values = headers.getSetCookie?.() ?? [headers.get('set-cookie')].filter(Boolean);
  for (const raw of values) {
    const value = /^(__Host-sa_accept_session=[A-Za-z0-9._~-]+)(?:;|$)/.exec(raw)?.[1];
    if (value) {
      expect(/(?:^|;\s*)Secure(?:;|$)/i.test(raw) && /(?:^|;\s*)HttpOnly(?:;|$)/i.test(raw), 'COOKIE_ATTRIBUTES');
      return value;
    }
  }
  return existing;
};
function guard(cleanup = false) {
  expect(Date.now() < (cleanup ? hardEnd : ordinaryEnd), 'DEADLINE');
  expect(stats.httpRequests + stats.socketUpgrades < (cleanup ? 238 : 210), 'REQUEST_CAP');
  if (fault && !cleanup) throw fault;
}
async function call(client, route, { cookie = client.auth, cleanup = false } = {}) {
  guard(cleanup);
  const method = routes[route];
  expect(Boolean(method), 'ROUTE_ALLOWLIST');
  stats.httpRequests++;
  let res;
  try {
    res = await fetch(origin+PREFIX+route, {
      method, redirect:'error', cache:'no-store',
      signal:AbortSignal.timeout(Math.max(1, Math.min(8000, (cleanup ? hardEnd : ordinaryEnd) - Date.now()))),
      headers:{ ...slotHeaders(client,cookie), ...(method === 'POST' ? { 'Content-Type':'application/json' } : {}) },
      ...(method === 'POST' ? { body:'{}' } : {}),
    });
  } catch { throw new GateError('HTTP_TRANSPORT_'+route); }
  expect(res.status === 200, 'HTTP_'+route+'_'+res.status);
  let data;
  try { data = await res.json(); } catch { throw new GateError('JSON_'+route); }
  expect(object(data), 'RESPONSE_'+route);
  if (route === 'finish') expect(data.closed === true, 'FINISH_NOT_CONFIRMED');
  if (route === 'logout') expect(data.ok === true, 'LOGOUT_NOT_CONFIRMED');
  return { data, credential:transferCookie(res.headers,cookie) };
}
async function until(predicate, label, timeout = 25000) {
  const t = Math.min(ordinaryEnd, Date.now()+timeout);
  while (Date.now() < t) {
    guard();
    if (predicate()) return;
    await sleep(20);
  }
  throw new GateError(label);
}
function decodeProfile(data) {
  const value = data.profile?.id;
  const exp = safeExpiry(data.expiresAt);
  expect(data.provenance === 'test' && typeof value === 'string' && value.length > 0 && value.length <= 100 && Number.isSafeInteger(exp), 'PROFILE_SHAPE_OR_PROVENANCE');
  return [value,exp];
}
function inspectView(value) {
  const v = value?.snapshot ?? value;
  expect(object(v) && v.id === room && v.status === 'lobby' && v.round === 0 && Number.isSafeInteger(v.revision) && v.revision >= 0, 'LOBBY_SHAPE');
  expect(v.question === null || v.question === undefined, 'QUESTION_EXPOSED');
  expect(Array.isArray(v.players) && v.players.length >= 1 && v.players.length <= N, 'MEMBERS_SHAPE');
  const seen = new Set();
  for (const p of v.players) {
    expect(typeof p?.id === 'string' && !seen.has(p.id) && p.points === 0 && !p.answered, 'DUPLICATE_MEMBER_OR_SCORE');
    seen.add(p.id);
  }
  return { rev:v.revision, ids:seen };
}
function setView(c, next) {
  if (!c.view || next.rev >= c.view.rev) c.view = next;
}
function readEvent(c, raw) {
  expect(raw.length <= 262144, 'FRAME_TOO_LARGE');
  let frame;
  try { frame = JSON.parse(raw.toString()); } catch { throw new GateError('FRAME_JSON'); }
  expect(frame?.version === 1 && frame.room === room, 'FRAME_SCOPE');
  stats.receivedFrames++;
  if (frame.kind === 'snapshot') {
    const next = inspectView(frame.snapshot);
    expect(next.rev === frame.revision, 'SNAPSHOT_REVISION');
    setView(c, next);
    return;
  }
  expect(frame.kind === 'events' && c.view && Array.isArray(frame.events) && frame.events.length <= 256, 'JOURNAL_SHAPE');
  for (const event of frame.events) {
    expect(event?.kind === 'membership' && event.status === 'lobby' && event.round === 0 && typeof event.playerId === 'string', 'NON_LOBBY_EVENT');
    expect(!('answer' in event) && !('points' in event) && Number.isSafeInteger(event.revision), 'JOURNAL_PRIVACY');
    if (event.revision <= c.view.rev) continue;
    expect(event.revision === c.view.rev + 1 && !c.view.ids.has(event.playerId), 'JOURNAL_DIVERGENCE');
    c.view.ids.add(event.playerId);
    c.view.rev = event.revision;
    stats.journalMembershipEvents++;
  }
}
async function connect(c) {
  guard();
  stats.socketUpgrades++;
  c.view = null;
  c.allowClose = false;
  const ws = new WebSocket(origin.replace(/^http/, 'ws') + PREFIX + 'events', {
    headers:slotHeaders(c), followRedirects:false, handshakeTimeout:8000, maxPayload:262144,...(websocketAgent?{agent:websocketAgent}:{}),
  });
  open.push(ws);
  c.socket = ws;
  ws.on('message', raw => {
    if (c.socket !== ws || c.allowClose) return;
    try { readEvent(c,raw); }
    catch (e) { fault ??= e?.safe ? e : new GateError('FRAME_CHECK'); }
  });
  ws.on('pong',()=>{if(c.socket===ws)c.lastPong=Date.now();});
  ws.on('error', e => { if (c.socket === ws && !c.allowClose) fault ??= new GateError('WEBSOCKET_ERROR_'+(typeof e?.code==='string'&&/^[A-Z_0-9]{2,30}$/.test(e.code)?e.code:'UNCLASSIFIED')); });
  ws.on('close', () => { if (c.socket === ws && !c.allowClose) fault ??= new GateError('UNEXPECTED_SOCKET_CLOSE'); });
  await until(() => ws.readyState === WebSocket.OPEN && c.view, 'SOCKET_SNAPSHOT_TIMEOUT');
}
async function interrupt(c) {
  c.allowClose = true;
  c.socket.close(1000, 'Planned acceptance reconnect');
  await until(() => c.socket.readyState === WebSocket.CLOSED, 'PLANNED_CLOSE_TIMEOUT', 4000);
}
function exact(c, ids, revision) {
  return c.socket?.readyState === WebSocket.OPEN && c.view?.rev === revision && c.view.ids.size === N && [...ids].every(id => c.view.ids.has(id));
}
async function batch(values, size, fn) {
  for (let i=0; i<values.length; i+=size) await Promise.all(values.slice(i,i+size).map(fn));
}
async function cleanup() {
  // Close listening sockets first. The server-side run finalizer revokes all
  // marked sessions and finalizes only its single test lobby.
  for (const c of clients) c.allowClose = true;
  for (const ws of open) {
    try { ws.terminate(); } catch {}
  }
  if (!admitted) return;
  const host = clients[0];
  const result = await call(host, 'finish', { cleanup:true });
  finish = true;
  expect(result.data.attempts === 0, 'CLEANUP_TEST_ATTEMPTS');
  expect(result.data.profiles === N && result.data.memberships === N, 'FINAL_PROFILE_OR_MEMBERSHIP_COUNT');
  if (result.data.remainingSessions !== undefined) expect(result.data.remainingSessions === 0, 'CLEANUP_ACTIVE_SESSIONS');
}
async function run() {
  expect(typeof origin === 'string' && (synthetic ? /^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(origin) : origin === PROD && process.env.SA_LIVE_APPROVED === '1'), 'TARGET_NOT_ADMITTED');
  expect(typeof bearer === 'string' && /^[A-Za-z0-9_-]{32,160}$/.test(bearer), 'TEST_GRANT_REQUIRED');
  expect(typeof process.env.SA_WS_MODULE === 'string', 'WS_MODULE_REQUIRED');
  expect(Number.isInteger(holdMs) && holdMs >= 1000 && holdMs <= 600000, 'HOLD_OUTSIDE_BOUND');
  try {
    ({ default:WebSocket } = await import(pathToFileURL(process.env.SA_WS_MODULE).href));
    if(process.env.SA_WS_PROXY_MODULE){
      expect(!synthetic,'UNEXPECTED_LOOPBACK_PROXY');
      const proxy=process.env.WSS_PROXY ?? process.env.HTTPS_PROXY;
      expect(typeof proxy==='string' && /^https?:\/\//.test(proxy),'APPROVED_PROXY_REQUIRED');
      const {HttpsProxyAgent}=await import(pathToFileURL(process.env.SA_WS_PROXY_MODULE).href);
      websocketAgent=new HttpsProxyAgent(proxy);
    }
  }
  catch { throw new GateError('WS_MODULE_UNAVAILABLE'); }
  expect(typeof WebSocket === 'function', 'WS_MODULE_INVALID');

  stage = 'registration';
  const registration = async c => {
    const result = await call(c, 'login', { cookie:null });
    c.auth = result.credential;
    [c.id,c.firstExpiry] = decodeProfile(result.data);
    expect(Boolean(c.auth), 'TEST_COOKIE_REQUIRED');
    expect(c.firstExpiry > Date.now() && c.firstExpiry <= Date.now()+600000, 'INITIAL_EXPIRY_NOT_BOUNDED');
  };
  // Establish host first so the finalizer can clean up if any later login fails.
  await registration(clients[0]); admitted = true;
  await batch(clients.slice(1), 8, registration);
  const ids = new Set(clients.map(c=>c.id));
  expect(ids.size === N && new Set(clients.map(c=>c.auth)).size === N, 'CLIENT_OR_PROFILE_DUPLICATION');

  stage = 'idempotency';
  await batch(clients, 8, async c => {
    const result = await call(c, 'login', { cookie:null });
    expect(decodeProfile(result.data)[0] === c.id && result.credential === c.auth, 'REGISTRATION_REPLAY_DIVERGENCE');
  });
  // Two overlapping repeat attempts must converge onto the same committed row.
  const concurrent = await Promise.all([call(clients[0],'login',{cookie:null}),call(clients[0],'login',{cookie:null})]);
  expect(concurrent.every(x=>decodeProfile(x.data)[0] === clients[0].id), 'CONCURRENT_REPLAY_DIVERGENCE');

  stage = 'renewal';
  await batch(clients, 8, async c => {
    const me = await call(c, 'me');
    const [persisted, renewed] = decodeProfile(me.data);
    expect(persisted === c.id && renewed > c.firstExpiry && me.data.attemptCount === 0, 'PERSISTENCE_RENEWAL_OR_NO_SCORE');
    c.auth = me.credential;
  });
  expect(new Set(clients.map(c=>c.auth)).size === N, 'RENEWED_SESSION_DUPLICATION');

  stage = 'lobby';
  const created = (await call(clients[0], 'lobby')).data;
  room = (created.snapshot ?? created).id;
  expect(/^[a-f0-9]{24}$/.test(room), 'ROOM_ID_SHAPE');
  expect(inspectView(created).ids.size === 1, 'INITIAL_LOBBY_NOT_ISOLATED');
  await connect(clients[0]);  // Receive committed membership changes over the existing DO path.
  await batch(clients.slice(1), 8, async c => { inspectView((await call(c,'join')).data); });
  await until(() => clients[0].view?.ids.size === N, 'HOST_DID_NOT_RECEIVE_ALL_JOINS');
  expect(stats.journalMembershipEvents >= N-1, 'NO_LIVE_JOURNAL_CONVERGENCE');

  stage = 'concurrency';
  const truth = inspectView((await call(clients[0],'room')).data);
  expect(truth.ids.size === N && [...ids].every(id=>truth.ids.has(id)), 'PERSISTED_LOBBY_DIVERGENCE');
  await Promise.all(clients.slice(1).map(connect));
  await until(() => clients.every(c=>exact(c,ids,truth.rev)), 'CONCURRENT_LOBBY_DIVERGENCE');
  stats.simultaneousSockets = N;

  stage = 'reconnection';
  await interrupt(clients[1]);
  await connect(clients[1]);
  await until(() => clients.every(c=>exact(c,ids,truth.rev)), 'RECONNECT_DIVERGENCE');

  stage = 'sustained_overlap';
  const at = Date.now();let nextPing=at;
  await until(() => {
    const now=Date.now();
    if(now>=nextPing){
      for(const c of clients){if(nextPing!==at)expect(c.lastPong>=nextPing-30000,'SOCKET_HEARTBEAT_MISSING');c.socket.ping();}
      nextPing=now+30000;
    }
    expect(clients.every(c=>exact(c,ids,truth.rev)), 'SOCKET_DROPPED_DURING_HOLD');
    return Date.now()-at >= holdMs;
  }, 'OVERLAP_TIMEOUT', holdMs + 2000);
  stats.maxOverlapMs = Date.now()-at;

  stage = 'final_non_scoring_snapshot';
  const last = inspectView((await call(clients[0],'room')).data);
  expect(last.rev === truth.rev && last.ids.size === N && [...ids].every(id=>last.ids.has(id)), 'FINAL_STATE_CHANGED');
}
let failure = null;
try { await run(); }
catch (e) { failure = { stage, reason:e?.safe ? e.message : 'UNSPECIFIED_ERROR' }; }
try { await cleanup(); }
catch (e) {
  const reason=e?.safe ? e.message : 'UNSPECIFIED_ERROR';
  failure = failure ? { ...failure, cleanupFailure:reason } : { stage:'cleanup', reason };
}
if (!finish && !failure) failure = { stage:'cleanup', reason:'CLEANUP_UNVERIFIED' };
const report = { scenario:'v82-isolated-non-scoring', result:failure ? 'FAIL' : 'PASS', production:!synthetic, syntheticParticipants:true, ...stats, elapsedMs:Date.now()-start, cleanupConfirmed:finish };
if (failure) {
  console.error(JSON.stringify({...report, ...failure})); process.exitCode = 1;
} else {
  console.log(JSON.stringify({...report, independentSessions:N, distinctProfiles:N, duplicateProfiles:0, scoresInLobby:0, renewalVerified:N, reconnectVerified:true, oneLobby:true}));
}
