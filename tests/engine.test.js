'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const engine = require('../engine.js');
const {PROMISE_HEADER: P, BILLING_HEADER: B, audit} = engine;

const promiseTime = '2026-12-01T10:00:00Z';
const cutoff = '2026-12-12T10:00:00Z';
const due = '2026-12-13T10:00:00Z';
const past = '2026-12-10T10:00:00Z';
const token = 'a000000000000001';
const token2 = 'a000000000000002';
const settings = {asOf: cutoff, expected: 1};
const instant = [token, promiseTime, 'immediate', promiseTime];
const future = [token, promiseTime, 'period_end', due];
const previous = [token, promiseTime, 'period_end', past];
const canceled = [token, cutoff, 'canceled', '', promiseTime, '', 'complete', 'no'];
const active = [token, cutoff, 'active', '', '', '', 'complete', 'no'];
const withChanges = (row, changes) => Object.assign(row.slice(), changes);
const csv = (header, ...records) => [header, ...records.map(row => row.join(','))].join('\n');
const check = (p, b, opts = settings) => audit(csv(P, p), csv(B, b), opts);
const shift = (iso, seconds) => new Date(Date.parse(iso) + seconds * 1000).toISOString().replace('.000Z', 'Z');

test('strict headers and the standalone API agree', () => {
  assert.equal(P, 'case_token,promised_at,mode,effective_at');
  assert.equal(B, 'case_token,observed_at,status,scheduled_at,ended_at,renewal_at,coverage,reversed');
  assert.equal(globalThis.AuditEngine, engine);
  const scope = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('../engine.js'), 'utf8'), scope, {timeout: 1000});
  assert.equal(typeof scope.AuditEngine.audit, 'function');
  assert.deepEqual(JSON.parse(JSON.stringify(scope.AuditEngine.audit(csv(P, instant), csv(B, canceled), settings))),
    check(instant, canceled));
});

const cases = [
  ['immediate', instant, canceled, {}, 'matched', 'ENDED_ON_TIME'],
  ['within tolerance before confirmation', instant, canceled, {4: shift(promiseTime, -900)}, 'matched', 'ENDED_ON_TIME'],
  ['prior cancellation outside the window', instant, canceled, {4: shift(promiseTime, -901)}, 'review', 'PRIOR_END'],
  ['end exactly at upper tolerance', instant, canceled, {4: shift(promiseTime, 900)}, 'matched', 'ENDED_ON_TIME'],
  ['late cancellation', instant, canceled, {4: shift(promiseTime, 901)}, 'flagged', 'ENDED_LATE'],
  ['earlier than promised', previous, canceled, {4: shift(past, -901)}, 'flagged', 'ENDED_EARLY'],
  ['period end lower tolerance', previous, canceled, {4: shift(past, -900)}, 'matched', 'ENDED_ON_TIME'],
  ['period end completed on time', previous, canceled, {4: past}, 'matched', 'ENDED_ON_TIME'],
  ['correct schedule is never a completed cancellation', future, active, {3: due}, 'pending', 'SCHEDULED'],
  ['trial schedule', future, active, {2: 'trialing', 3: due}, 'pending', 'SCHEDULED'],
  ['unscheduled', future, active, {}, 'flagged', 'MISSING_SCHEDULE'],
  ['even a small period boundary mismatch matters', future, active, {3: shift(due, 1)}, 'flagged', 'WRONG_SCHEDULE'],
  ['active old subscription', instant, active, {}, 'flagged', 'STILL_ACTIVE'],
  ['overdue trial', previous, active, {2: 'trialing', 3: past}, 'flagged', 'STILL_ACTIVE'],
  ['renewal on boundary', previous, active, {5: past}, 'flagged', 'RENEWAL_AFTER_END'],
  ['subsequent paid renewal outweighs end', instant, canceled, {5: past}, 'flagged', 'RENEWAL_AFTER_END'],
  ['earlier renewal cannot prove compliance', previous, canceled, {4: past, 5: shift(past, -1)}, 'review', 'RENEWAL_WINDOW'],
  ['just inside freshness limit', instant, canceled, {1: shift(cutoff, -86400)}, 'matched', 'ENDED_ON_TIME'],
  ['stale observation', instant, canceled, {1: shift(cutoff, -86401)}, 'review', 'STALE_SNAPSHOT'],
  ['observation before promise', instant, active, {1: shift(promiseTime, -1)}, 'review', 'BEFORE_PROMISE'],
  ['reversal outweighs renewal', previous, active, {5: past, 7: 'yes'}, 'review', 'REVERSAL'],
  ['unknown later consent', instant, canceled, {7: 'unknown'}, 'review', 'REVERSAL_UNKNOWN'],
  ['incomplete event history', instant, canceled, {6: 'incomplete'}, 'review', 'PARTIAL_COVERAGE'],
  ['incomplete renewals do not establish fault', previous, active, {5: past, 6: 'incomplete'}, 'review', 'PARTIAL_COVERAGE'],
  ['actual end missing', instant, canceled, {4: ''}, 'review', 'CONFLICTING_STATE'],
  ['end with live schedule', instant, canceled, {3: due}, 'review', 'CONFLICTING_STATE'],
  ['active with actual end', instant, active, {4: promiseTime}, 'review', 'CONFLICTING_STATE'],
  ['snapshot misses settlement boundary', withChanges(previous, {3: shift(cutoff, -1500)}),
    active, {1: shift(cutoff, -1000)}, 'review', 'REFRESH_DUE'],
  ['exactly 15 minutes after end', withChanges(previous, {3: shift(cutoff, -900)}),
    active, {}, 'flagged', 'STILL_ACTIVE'],
  ['14 minutes and 59 seconds after end', withChanges(previous, {3: shift(cutoff, -899)}),
    active, {}, 'pending', 'SETTLING'],
  ['schedule not yet settled', withChanges(future, {1: shift(cutoff, -50)}),
    active, {}, 'pending', 'SETTLING']
];
for (const state of ['paused', 'past_due', 'unpaid', 'incomplete', 'incomplete_expired', 'unknown']) {
  cases.push([state, instant, active, {2: state}, 'review', 'AMBIGUOUS_STATUS']);
}
for (const [label, p, b, changes, status, code] of cases) {
  test(label, () => {
    const {rows, summary} = check(p, withChanges(b, changes));
    assert.deepEqual(summary, {total: 1, matched: 0, flagged: 0, review: 0, pending: 0, unlinked: 0, [status]: 1});
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.deepEqual(Object.keys(row).sort(), ['code', 'next', 'reason', 'row', 'status']);
    assert.equal(row.row, 1);
    assert.equal(row.status, status);
    assert.equal(row.code, code);
    for (const field of [row.code, row.reason, row.next]) assert.match(field, /^[A-Z]/);
    for (const value of [token, '2026-12-', '10:00:00']) assert.equal(JSON.stringify(rows).includes(value), false);
  });
}

test('no billing rows yields one review per promise', () => {
  const result = audit(csv(P, instant), B, settings);
  assert.equal(result.summary.review, 1);
  assert.equal(result.rows[0].code, 'NO_SNAPSHOT');
});

test('one-to-many joins stay ambiguous, including exact repeats', () => {
  for (const records of [[active, canceled], [canceled, active], [canceled, canceled, canceled]]) {
    const result = audit(csv(P, instant), csv(B, ...records), settings);
    assert.equal(result.rows[0].code, 'DUPLICATE_SNAPSHOT');
    assert.equal(result.summary.review, 1);
    assert.equal(result.summary.unlinked, 0);
  }
});

test('promises counted once, unmatched billing rows counted independently, order invariant', () => {
  const ids = Array.from({length: 6}, (_, i) => (i + 1).toString(16).padStart(16, '0'));
  const ps = [instant, future, previous, instant, instant].map((r, i) => withChanges(r, {0: ids[i]}));
  const bs = [canceled, withChanges(active, {3: due}), active, withChanges(canceled, {7: 'unknown'})]
    .map((r, i) => withChanges(r, {0: ids[i]}));
  bs.push(withChanges(active, {0: ids[5]}), withChanges(canceled, {0: ids[5]}));
  const a = audit(csv(P, ...ps), csv(B, ...bs), {...settings, expected: 5});
  const b = audit(csv(P, ...ps), csv(B, ...bs.reverse()), {...settings, expected: 5});
  assert.deepEqual(a, b);
  assert.deepEqual(a.summary, {total: 5, matched: 1, flagged: 1, review: 2, pending: 1, unlinked: 2});
  assert.deepEqual(a.rows.map(x => x.row), [1, 2, 3, 4, 5]);
  assert.deepEqual(a.rows.map(x => x.status), ['matched', 'pending', 'flagged', 'review', 'review']);
});

test('duplicate promises, missing promise and count mismatch reject the entire report', () => {
  assert.throws(() => audit(csv(P, instant, future), B, {...settings, expected: 2}), /repeats/);
  assert.throws(() => audit(P, B, settings), /count differs/);
  assert.throws(() => audit(csv(P, instant), B, {...settings, expected: 2}), /count differs/);
  assert.throws(() => audit(csv(P, instant, withChanges(instant, {0: token2})), B, settings), /count differs/);
});

test('strict UTC and date round trip, including leap day and cutoff fractions', () => {
  assert.equal(check(instant, canceled, {...settings, asOf: '2026-12-12T10:00:00.001Z'}).summary.matched, 1);
  const leap = '2024-02-29T10:00:00Z';
  assert.equal(check([token, leap, 'immediate', leap], withChanges(canceled, {4: leap})).summary.matched, 1);
  for (const value of ['2026-02-29T10:00:00Z', '2026-11-31T10:00:00Z', '2026-12-01T24:00:00Z',
    '2026-12-01T10:00:60Z', '2026-12-01T10:00:00+00:00', '2026-12-01', '0000-01-01T00:00:00Z',
    '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00z', '2026-12-01T10:00:00Z ', '']) {
    assert.throws(() => check(withChanges(instant, {1: value}), canceled), /UTC/);
    if (value) assert.throws(() => check(instant, withChanges(canceled, {4: value})), /UTC/);
  }
});

test('invalid temporal, mode and enum inputs reject even on unrelated billing rows', () => {
  for (const changes of [{1: due, 3: due}, {2: 'now'}, {3: due}, {2: 'period_end'}, {2: 'period_end', 3: shift(promiseTime, -1)}]) {
    assert.throws(() => check(withChanges(instant, changes), canceled));
  }
  for (const changes of [{1: due}, {2: 'cancelled'}, {4: due}, {5: due}, {6: 'maybe'}, {7: ''}, {2: 'constructor'}]) {
    assert.throws(() => check(instant, withChanges(canceled, {0: token2, ...changes})));
  }
});

test('missing cutoff, non-integer expected and bad options reject', () => {
  for (const opts of [null, [], {}, 0, '', {expected: 1}, {asOf: cutoff}, {asOf: 'invalid', expected: 1},
    ...[undefined, NaN, 0, -1, 25001, 1.5, '1', false, true].map(expected => ({asOf: cutoff, expected}))]) {
    assert.throws(() => audit(csv(P, instant), B, opts));
  }
  assert.throws(() => audit(csv(P, instant), B));
});

test('BOM, CRLF, quoted cells and final line endings are supported', () => {
  function quote(text) {
    return '\ufeff' + text.split('\n').map(line => line.split(',').map(s => '"' + s + '"').join(',')).join('\r\n') + '\r\n';
  }
  assert.deepEqual(audit(quote(csv(P, instant)), quote(csv(B, canceled)), settings), check(instant, canceled));
});

test('malformed CSV and invalid tokens fail without returning source text', () => {
  const secret = 'private-secret-value@example.invalid';
  for (const invalid of ['', null, 2, {}, P + '\n\n', P + '\r' + instant.join(','), csv(P, instant) + '\r',
    csv(P, instant) + '\n\n', csv(P, instant) + ',', csv(P, instant) + ',=' + secret,
    csv(P, instant).replace('case_token', 'Case_Token'), csv(P, instant).replace('mode', 'case_token'),
    '\ufeff\ufeff' + csv(P, instant), csv(P, instant).replace(',', ';'),
    ...['', secret, '"', '"abc', token + '""', '"a"b"', '"a,b"', '=1+2', ' foo', '\t', '\x00', '☀', 'x'.repeat(600),
      token.toUpperCase(), 'a'.repeat(15), 'a'.repeat(65), 'sub_AB123456789123', 'cus_0000000000000000']
      .map(value => csv(P, withChanges(instant, {0: value})))]) {
    assert.throws(() => audit(invalid, B, settings), e => e instanceof Error && !e.message.includes(secret) && !e.message.includes(token));
  }
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7]) {
    assert.throws(() => check(instant, withChanges(canceled, {[index]: secret})), e => !e.message.includes(secret));
  }
});

test('bounded input, including a complete 25,000-row cohort', () => {
  const limit = 5 * 1024 * 1024;
  assert.throws(() => audit('X'.repeat(limit + 1), B, settings), /5 MiB/);
  assert.throws(() => audit(csv(P, instant), '\ufeff' + 'X'.repeat(limit - 2), settings), /5 MiB/);
  const data = (header, row, count) => header + '\n' + Array.from({length: count}, (_, i) =>
    withChanges(row, {0: i.toString(16).padStart(16, '0')}).join(',')).join('\n');
  const ps = data(P, instant, 25000);
  const bs = data(B, canceled, 25000);
  const opts = {...settings, expected: 25000};
  const result = audit(ps, bs, opts);
  assert.equal(result.summary.matched, 25000);
  assert.equal(result.rows.at(-1).row, 25000);
  assert.throws(() => audit(ps + '\n' + instant.join(','), B, opts), /25,000/);
  assert.throws(() => audit(csv(P, instant), bs + '\n' + active.join(','), settings), /25,000/);
});

test('non-complete evidence never produces an all-clear across the state space', () => {
  let n = 0;
  for (const state of ['active', 'trialing', 'canceled', 'paused', 'past_due', 'unpaid', 'incomplete', 'incomplete_expired', 'unknown']) {
    for (const coverage of ['complete', 'incomplete']) for (const reversed of ['yes', 'no', 'unknown']) {
      for (const scheduled of [due, '']) for (const ended of [promiseTime, '']) for (const cycle of [past, '']) {
        const {rows, summary} = check(instant, [token, cutoff, state, scheduled, ended, cycle, coverage, reversed]);
        assert.equal(summary.matched + summary.flagged + summary.review + summary.pending, 1);
        assert.equal(rows.length, 1);
        if (coverage !== 'complete' || reversed !== 'no') assert.equal(rows[0].status, 'review');
        if (rows[0].status === 'matched') {
          assert.deepEqual([state, scheduled, ended, cycle, coverage, reversed], ['canceled', '', promiseTime, '', 'complete', 'no']);
        }
        n++;
      }
    }
  }
  assert.equal(n, 432);
});
