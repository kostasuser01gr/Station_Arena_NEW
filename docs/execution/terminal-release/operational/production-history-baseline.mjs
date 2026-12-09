export const historyBaselineMethod = 'sha256-v2-d1-json-rowid';
export const historyCutoff = 1796724907450;

const tables = [
  ['attempts', ['id', 'player_id', 'question_id', 'room_id', 'round', 'answer', 'correct', 'points', 'created'], true],
  ['exam_answers', ['exam_id', 'position', 'option_id', 'correct', 'points', 'created'], true],
  ['questions', ['id', 'category', 'difficulty', 'prompt', 'options', 'answer', 'explanation', 'source', 'enabled'], false],
];
const encoder = new TextEncoder();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const isPositiveBound = value => Number.isSafeInteger(value) && value > 0;

function check(valid, error) {
  if (!valid) throw new Error(error);
}

// The caller binds the exact database in the reviewed Cloudflare invocation.
// Execute only inside that invocation and persist only the returned receipt.
export async function collectProductionHistoryBaseline(db, {databaseId, expectedCounts, maxBytes, maxRowsRead} = {}) {
  check(uuid.test(databaseId ?? '') && isPositiveBound(maxBytes) && isPositiveBound(maxRowsRead),
    'exact history binding and bounds required');
  check(expectedCounts && Object.keys(expectedCounts).length === tables.length &&
    tables.every(([name]) => Object.hasOwn(expectedCounts, name) &&
      Number.isSafeInteger(expectedCounts[name]) && expectedCounts[name] >= 0 &&
      expectedCounts[name] < Number.MAX_SAFE_INTEGER),
  'exact admitted history counts required');
  const countLimits = tables.map(([name]) => expectedCounts[name]);

  const statements = tables.map(([name, columns, limited], index) => {
    const projection = ['rowid', ...columns].join(', ');
    const predicate = limited ? ' WHERE created <= ?' : '';
    const statement = db.prepare(`SELECT json_array(${projection}) AS row_json FROM ${name}${predicate} ORDER BY rowid LIMIT ?`);
    const limit = countLimits[index] + 1;
    return statement.bind(...(limited ? [historyCutoff, limit] : [limit]));
  });

  let batch;
  try {
    // D1 executes all three statements in one transaction on the primary.
    batch = await db.batch(statements);
  } catch {
    // Provider errors can contain SQL values. Keep them out of receipts and logs.
    throw new Error('D1 historical batch failed');
  }
  check(Array.isArray(batch) && batch.length === tables.length, 'incomplete D1 historical batch');

  const counts = {};
  const chunks = [];
  let byteLength = 0;
  let rowsRead = 0;
  function append(text) {
    const bytes = encoder.encode(text);
    byteLength += bytes.length;
    check(byteLength <= maxBytes, 'history serialization exceeds admitted bytes');
    chunks.push(bytes);
  }
  append(JSON.stringify([historyBaselineMethod, historyCutoff]) + '\n');

  for (const [index, [name, columns]] of tables.entries()) {
    const result = batch[index];
    check(result?.success === true && result.meta?.served_by_primary === true &&
      result.meta.rows_written === 0 && Number.isSafeInteger(result.meta.rows_read) && result.meta.rows_read >= 0 &&
      Array.isArray(result.results) && result.results.length === countLimits[index],
    'history counts or primary read-only receipt differ');
    rowsRead += result.meta.rows_read;
    check(rowsRead <= maxRowsRead, 'history batch exceeded admitted rows read');
    counts[name] = result.results.length;
    append(JSON.stringify([name, ['rowid', ...columns], counts[name]]) + '\n');

    for (const row of result.results) {
      check(Object.keys(row ?? {}).length === 1 && typeof row.row_json === 'string' &&
        row.row_json.startsWith('[') && row.row_json.endsWith(']') && !/[\r\n]/.test(row.row_json),
      'D1 historical row serialization invalid');
      append(row.row_json + '\n');
    }
  }

  const serialized = new Uint8Array(byteLength);
  let offset = 0;
  for (const bytes of chunks) {
    serialized.set(bytes, offset);
    offset += bytes.length;
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', serialized));
  return {
    method: historyBaselineMethod,
    cutoff: historyCutoff,
    databaseId,
    counts,
    rowsRead,
    readOnly: true,
    digest: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''),
  };
}


// Direct connector alternative: fixed SQL aggregate projection, no individual
// row content leaves D1. It is complementary to schema and migration checks,
// not a collision-resistant fingerprint or a reproduction of the old digest.
export const aggregateHistoryMethod = 'v2-scoped-aggregate-length-rowid-v1';
export function buildProductionAggregateQueries() {
  return tables.map(([name, cols, limited]) => ({
    sql: 'SELECT count(*) AS n, sum(rowid) AS rowid_sum, min(rowid) AS rowid_min, max(rowid) AS rowid_max, ' +
      cols.flatMap((c, i) => [
        'sum(CASE WHEN ' + c + ' IS NULL THEN 1 ELSE 0 END) AS null_' + i,
        'sum(length(CAST(' + c + ' AS BLOB))) AS len_' + i,
        'sum((rowid % 100003)*coalesce(length(CAST(' + c + ' AS BLOB)),0)) AS weighted_len_' + i,
      ]).join(', ') + ' FROM ' + name + (limited ? ' WHERE created <= ?' : ''),
    ...(limited ? {params: [String(historyCutoff)]} : {}),
  }));
}

export function verifyProductionAggregateBatch(batch, {expectedCounts, maxRowsRead} = {}) {
  check(expectedCounts && Object.keys(expectedCounts).length === tables.length &&
    tables.every(([n]) => Number.isSafeInteger(expectedCounts[n]) && expectedCounts[n] >= 0) &&
    isPositiveBound(maxRowsRead), 'exact aggregate scope and read budget required');
  check(Array.isArray(batch) && batch.length === tables.length, 'incomplete aggregate batch');
  let rowsRead = 0;
  const scopes = tables.map(([table, columns], i) => {
    const r = batch[i], a = r?.results?.[0];
    const fields = ['n', 'rowid_sum', 'rowid_min', 'rowid_max',
      ...columns.flatMap((_, n) => ['null_' + n, 'len_' + n, 'weighted_len_' + n])];
    check(r?.success === true && r.meta?.rows_written === 0 &&
      Number.isSafeInteger(r.meta.rows_read) && r.meta.rows_read >= 0 &&
      r.results.length === 1 && a && Object.keys(a).length === fields.length &&
      fields.every(k => Object.hasOwn(a, k) && (a[k] === null || Number.isSafeInteger(a[k]))) &&
      a.n === expectedCounts[table], 'aggregate receipt or count differs');
    rowsRead += r.meta.rows_read;
    check(rowsRead <= maxRowsRead, 'aggregate read budget exceeded');
    return {table, columns: [...columns], aggregate: Object.fromEntries(fields.map(k => [k, a[k]]))};
  });
  return {method: aggregateHistoryMethod, cutoff: historyCutoff, scopes, rowsRead, rowsWritten: 0,
    limitation: 'AGGREGATE_NOT_CONTENT_EQUIVALENT'};
}
