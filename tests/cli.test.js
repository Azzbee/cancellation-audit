'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {PROMISE_HEADER, BILLING_HEADER} = require('../engine.js');

const directory = path.resolve(__dirname, '..');
const cutoff = '2026-12-12T10:00:00Z';
const after = '2026-12-13T10:00:00Z';
const first = '2026-12-01T10:00:00Z';
const demo = ['demo/promises.csv', 'demo/billing.csv'];
const flags = ['--expected', '8', '--as-of', cutoff];
const audit = ['audit', ...demo, ...flags];
const recheck = ['recheck', ...demo, 'demo/alternative.csv', ...flags];
const sample = {total: 8, matched: 2, flagged: 3, review: 2, pending: 1, unlinked: 0};
const alternative = {total: 8, matched: 4, flagged: 0, review: 2, pending: 2, unlinked: 0};
const sensitive = 'a413abbc0f55aaaa';

function invoke(args, expectedCode = 1) {
  const {status, stdout, stderr, error} = spawnSync(process.execPath, ['cli.js', ...args], {
    cwd: directory, timeout: 10000, encoding: 'utf8'
  });
  assert.ifError(error);
  assert.equal(status, expectedCode, stderr || stdout.slice(0, 1000));
  assert.equal(expectedCode === 2 ? stdout : stderr, '');
  return expectedCode === 2 ? stderr : stdout;
}
function json(args, code) {
  const result = invoke(args, code);
  const object = JSON.parse(result);
  assert.equal(object.format, 'adam-labs/cancellation-audit');
  assert.equal(object.version, 1);
  assert.doesNotMatch(result, /100000000000000[1-8]|2026-12-|\.csv|private-key|@invalid\.test|\bat cli\.js/);
  assert.equal(result.includes(sensitive), false);
  if (code === 2) {
    assert.equal(object.status, 'invalid');
    assert.equal(typeof object.message, 'string');
    assert.deepEqual(Object.keys(object).sort(), ['format','message','status','version']);
  }
  return object;
}
function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-cli-'));
  t.after(() => fs.rmSync(temp, {recursive: true, force: true}));
  const file = (name, content) => {
    const target = path.join(temp, 'private-key-' + name + '.csv');
    fs.writeFileSync(target, content);
    return target;
  };
  const make = row => [BILLING_HEADER, row].join('\n');
  const promise = file('p', [PROMISE_HEADER, [sensitive, first, 'immediate', first].join(',')].join('\n'));
  const paid = [sensitive, cutoff, 'canceled', '', first, '', 'complete', 'no'].join(',');
  const billing = file('b', make(paid));
  const options = ['--expected', '1', '--as-of', cutoff];
  return {file, make, promise, billing, paid, options};
}

test('help contains no input echo and the supported flags', () => {
  assert.match(invoke(['--help'], 0), /--recheck-as-of/);
  assert.match(invoke(['-h'], 0), /--counts-only/);
});
test('sample report is deterministic and reveals no source values', () => {
  assert.equal(invoke(audit), invoke(audit));
  const result = json(audit);
  assert.equal(result.status, 'attention_required');
  assert.deepEqual(result.summary, sample);
  assert.equal(result.command, 'audit');
  assert.equal(result.countsOnly, false);
  assert.equal(result.rows.length, 8);
  assert.deepEqual(result.rows.map(r => r.row), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(result.rows[0].code, 'RENEWAL_AFTER_END');
  assert.equal('comparison' in result, false);
});
test('full recheck pairs each row once and explicitly warns about missing renewal finding', () => {
  const result = json(recheck);
  assert.equal(result.command, 'recheck');
  assert.equal(result.status, 'attention_required');
  assert.deepEqual(result.summary, alternative);
  assert.deepEqual(result.previous.summary, sample);
  assert.equal(result.comparison.changedStatus, 3);
  assert.equal(result.comparison.changedCodeOnly, 0);
  assert.equal(result.comparison.sameFinding, 5);
  assert.equal(result.comparison.newlyMatched, 2);
  assert.equal(result.comparison.priorRenewalFindingAbsent, 1);
  assert.equal(result.comparison.cutoff, 'same');
  assert.equal(result.cautions.length, 2);
  assert.deepEqual(result.rows[0].previous, {status: 'flagged', code: 'RENEWAL_AFTER_END'});
  assert.equal(result.rows[0].status, 'matched');
  assert.equal(result.rows[2].status, 'pending');
  assert.deepEqual(result.comparison.transitions, [
    {from: 'matched', to: 'matched', count: 2}, {from: 'flagged', to: 'matched', count: 2},
    {from: 'flagged', to: 'pending', count: 1}, {from: 'review', to: 'review', count: 2},
    {from: 'pending', to: 'pending', count: 1}
  ]);
});
test('counts-only excludes all row-level details without changing aggregates', () => {
  for (const command of [audit, recheck]) {
    const result = json([...command, '--counts-only']);
    const full = json(command);
    delete full.rows;
    assert.deepEqual(result, {...full, countsOnly: true});
    assert.doesNotMatch(JSON.stringify(result), /"row"|"rows"|"code"|"reason"|"next"|RENEWAL_AFTER_END/);
  }
});
test('identical data generates no changes and preserves flags', () => {
  const report = json(['recheck', ...demo, demo[1], ...flags, '--counts-only']);
  assert.equal(report.comparison.sameFinding, 8);
  assert.equal(report.comparison.persistingFlags, 3);
  assert.equal(report.comparison.changedStatus, 0);
  assert.equal(report.comparison.newFlags, 0);
  assert.equal(report.comparison.priorRenewalFindingAbsent, 0);
  assert.equal(report.cautions.length, 1);
});
test('later cutoff and snapshot distinguish new flags from code-only changes', t => {
  const {file, make, promise, billing, options} = fixture(t);
  const next = file('active', make([sensitive, after, 'active', '', '', '', 'complete', 'no'].join(',')));
  const report = json(['recheck', promise, billing, next, ...options, '--recheck-as-of', after]);
  assert.equal(report.comparison.cutoff, 'later');
  assert.equal(report.comparison.newFlags, 1);
  assert.equal(report.comparison.leftMatched, 1);
  const renewed = file('renewal', make([sensitive, cutoff, 'active', '', '', first, 'complete', 'no'].join(',')));
  const change = json(['recheck', promise, renewed, next, ...options, '--recheck-as-of', after]);
  assert.equal(change.comparison.changedStatus, 0);
  assert.equal(change.comparison.changedCodeOnly, 1);
  assert.equal(change.comparison.persistingFlags, 1);
});
test('exit 0 requires all latest rows matched and no unlinked billing', t => {
  const {file, make, promise, billing, paid, options} = fixture(t);
  assert.equal(json(['audit', promise, billing, ...options], 0).status, 'all_matched');
  const extra = file('extra', make(paid) + '\n' + paid.replace(sensitive, 'b'.repeat(16)));
  const initial = json(['audit', promise, extra, ...options]);
  assert.equal(initial.summary.unlinked, 1);
  assert.equal(initial.summary.matched, 1);
  assert.equal(initial.status, 'attention_required');
  const checked = json(['recheck', promise, extra, billing, ...options], 0);
  assert.equal(checked.previous.status, 'attention_required');
  assert.equal(checked.status, 'all_matched');
});
test('reject earlier cutoff or earlier observations, even in quoted input', t => {
  const {file, make, promise, billing, paid, options} = fixture(t);
  const old = file('old', make(paid.replace(cutoff, '"2026-12-12T09:00:00Z"').replace(sensitive, '"' + sensitive + '"')));
  assert.match(json(['recheck', promise, billing, old, ...options], 2).message, /predates/);
  assert.match(json(['recheck', promise, old, old, ...options, '--recheck-as-of', '2026-12-12T09:30:00Z'], 2).message, /precede/);
});
test('invalid exports produce no partial report, paths, identifiers or raw cells', t => {
  const {file, make, promise, billing, paid, options} = fixture(t);
  const broken = file('secret', make(paid.replace('complete', 'nobody@invalid.test')));
  assert.match(json(['recheck', promise, billing, broken, ...options], 2).message, /Recheck validation/);
  assert.match(json(['audit', promise, billing + '-not-found', ...options], 2).message, /Cannot read/);
  assert.match(json(['audit', promise, __dirname, ...options], 2).message, /regular file/);
  const huge = file('huge', 'x'.repeat(5 * 1024 * 1024 + 1));
  assert.match(json(['audit', promise, huge, ...options], 2).message, /5 MiB/);
  if (process.platform !== 'win32') {
    fs.symlinkSync(billing, billing + '-link');
    assert.match(json(['audit', promise, billing + '-link', ...options], 2).message, /regular file/);
  }
});
test('missing, conflicting or unknown arguments fail closed', () => {
  for (const args of [[], ['check'], ['audit'], ['recheck', ...demo, ...flags],
    ['audit', ...demo, '--expected', '8'], ['audit', ...demo, '--as-of', cutoff],
    [...audit, '--recheck-as-of', after], [...audit, '--expected', '8'],
    [...audit, '--counts-only', '--counts-only'], [...audit, '--private-key=nobody@invalid.test'],
    [...recheck, '--recheck-as-of'], [...recheck, '--recheck-as-of', 'bad-date'],
    [...audit.slice(0, -3), '08', '--as-of', cutoff], [...audit.slice(0, -3), '7', '--as-of', cutoff]]) {
    json(args, 2);
  }
});
