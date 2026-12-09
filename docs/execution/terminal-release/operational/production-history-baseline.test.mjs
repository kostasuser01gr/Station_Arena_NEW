import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { collectProductionHistoryBaseline, historyCutoff, buildProductionAggregateQueries, verifyProductionAggregateBatch } from './production-history-baseline.mjs';

const databaseId = '00000000-0000-0000-0000-000000000001';
const limits = {
  databaseId, expectedCounts: { attempts: 2, exam_answers: 1, questions: 1 }, maxBytes: 1500, maxRowsRead: 4,
};

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync(new URL('../../../../migrations/0001.sql', import.meta.url), 'utf8'));
  sqlite.exec(`
    INSERT INTO players (id, name, token_hash) VALUES ('participant-fixture', 'Synthetic', 'synthetic-hash');
    INSERT INTO questions VALUES ('q', 'training', 1, 'Ποια;', '[]', 'a', 'because', 'synthetic', 1);
    INSERT INTO exams VALUES ('exam', 'participant-fixture', 0, 1, 'finished');
    INSERT INTO exam_items VALUES ('exam', 1, 'q');
  `);
  const insertAttempt = sqlite.prepare(
    "INSERT INTO attempts VALUES (?, 'participant-fixture', 'q', NULL, NULL, ?, 1, 50, ?)",
  );
  insertAttempt.run('z-first', "a\n\"\\🐟", historyCutoff - 1);
  insertAttempt.run('a-second', 'a', historyCutoff);
  insertAttempt.run('post-cutoff', 'a', historyCutoff + 1);
  sqlite.exec(`
    INSERT INTO exam_answers VALUES ('exam', 1, 'a', 1, 100, ${historyCutoff});
    PRAGMA query_only = ON;
  `);
  const db = {
    prepare(sql) {
      return { bind: (...params) => () => sqlite.prepare(sql).all(...params) };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        return statements.map(run => {
          const results = run();
          return {
            success: true,
            results,
            meta: { served_by_primary: true, rows_read: results.length, rows_written: 0 },
          };
        });
      } finally {
        sqlite.exec('ROLLBACK');
      }
    },
  };
  function update(sql) {
    sqlite.exec('PRAGMA query_only = OFF');
    try {
      sqlite.exec(sql);
    } finally {
      sqlite.exec('PRAGMA query_only = ON');
    }
  }
  return { db, update };
}

test('hashes an independent byte fixture with inclusive cutoff and rowid order, returning no rows', async t => {
  const { db } = fixture(t);
  const serialized = [
    ['sha256-v2-d1-json-rowid', historyCutoff],
    ['attempts', ['rowid', 'id', 'player_id', 'question_id', 'room_id', 'round', 'answer', 'correct', 'points', 'created'], 2],
    [1, 'z-first', 'participant-fixture', 'q', null, null, "a\n\"\\🐟", 1, 50, historyCutoff - 1],
    [2, 'a-second', 'participant-fixture', 'q', null, null, 'a', 1, 50, historyCutoff],
    ['exam_answers', ['rowid', 'exam_id', 'position', 'option_id', 'correct', 'points', 'created'], 1],
    [1, 'exam', 1, 'a', 1, 100, historyCutoff],
    ['questions', ['rowid', 'id', 'category', 'difficulty', 'prompt', 'options', 'answer', 'explanation', 'source', 'enabled'], 1],
    [1, 'q', 'training', 1, 'Ποια;', '[]', 'a', 'because', 'synthetic', 1],
  ].map(row => JSON.stringify(row) + '\n').join('');
  const digest = createHash('sha256').update(serialized).digest('hex');
  assert.deepEqual(await collectProductionHistoryBaseline(db, limits), {
    method: 'sha256-v2-d1-json-rowid',
    cutoff: historyCutoff,
    databaseId,
    counts: limits.expectedCounts,
    rowsRead: 4,
    readOnly: true,
    digest,
  });
});

test('ignores a newer attempt and detects changes that preserve historical counts', async t => {
  const { db, update } = fixture(t);
  const initial = await collectProductionHistoryBaseline(db, limits);
  update("UPDATE attempts SET points = 70 WHERE id = 'post-cutoff'");
  assert.deepEqual(await collectProductionHistoryBaseline(db, limits), initial);
  update("UPDATE attempts SET points = 70 WHERE id = 'z-first'");
  assert.notEqual((await collectProductionHistoryBaseline(db, limits)).digest, initial.digest);
  update("UPDATE attempts SET points = 50 WHERE id = 'z-first'");
  update("UPDATE questions SET enabled = 0 WHERE id = 'q'");
  assert.notEqual((await collectProductionHistoryBaseline(db, limits)).digest, initial.digest);
});

test('fails closed on excess rows, primary/write metadata, accounting and provider errors', async t => {
  const { db } = fixture(t);
  await assert.rejects(collectProductionHistoryBaseline(db, {
    ...limits, expectedCounts: { ...limits.expectedCounts, attempts: 1 },
  }), /counts or primary read-only receipt differ/);
  await assert.rejects(collectProductionHistoryBaseline(db, { ...limits, maxRowsRead: 3 }), /exceeded admitted rows read/);
  await assert.rejects(collectProductionHistoryBaseline(db, { ...limits, maxBytes: 10 }), /exceeds admitted bytes/);
  for (const meta of [{ served_by_primary: false }, { rows_written: 1 }]) {
    const unsafe = { ...db, async batch(statements) {
      const results = await db.batch(statements);
      Object.assign(results[0].meta, meta);
      return results;
    } };
    await assert.rejects(collectProductionHistoryBaseline(unsafe, limits), /counts or primary read-only receipt differ/);
  }
  const failed = { ...db, async batch() { throw new Error('participant-fixture'); } };
  await assert.rejects(collectProductionHistoryBaseline(failed, limits), { message: 'D1 historical batch failed' });
});

test('direct aggregate alternative preserves fixed cutoff and exposes no individual rows', async t => {
  const {db, update} = fixture(t);
  const read = async () => verifyProductionAggregateBatch(await db.batch(
    buildProductionAggregateQueries().map(q => db.prepare(q.sql).bind(...(q.params ?? [])))),
    {expectedCounts: limits.expectedCounts, maxRowsRead: 100});
  const first = await read();
  assert.equal(first.rowsWritten, 0);
  assert.deepEqual(first.scopes.map(s => s.aggregate.n), [2, 1, 1]);
  assert.ok(!JSON.stringify(first).includes('participant-fixture'));
  assert.ok(!JSON.stringify(first).includes('z-first'));
  update("UPDATE attempts SET points = 70 WHERE id = 'post-cutoff'");
  assert.deepEqual(await read(), first);
  update("UPDATE attempts SET answer = 'different length' WHERE id = 'z-first'");
  assert.notDeepEqual(await read(), first);
  assert.equal(first.limitation, 'AGGREGATE_NOT_CONTENT_EQUIVALENT');
});

test('direct aggregate alternative rejects raw row fields, wrong counts and writes', async t => {
  const {db} = fixture(t);
  const batch = await db.batch(buildProductionAggregateQueries().map(q => db.prepare(q.sql).bind(...(q.params ?? []))));
  const opt = {expectedCounts: limits.expectedCounts, maxRowsRead: 100};
  assert.throws(() => verifyProductionAggregateBatch(batch, {...opt, expectedCounts: {...opt.expectedCounts, attempts: 99}}), /count differs/);
  const raw = structuredClone(batch);
  raw[0].results[0].player_id = 'synthetic';
  assert.throws(() => verifyProductionAggregateBatch(raw, opt), /receipt or count differs/);
  const write = structuredClone(batch);
  write[0].meta.rows_written = 1;
  assert.throws(() => verifyProductionAggregateBatch(write, opt), /receipt or count differs/);
});
