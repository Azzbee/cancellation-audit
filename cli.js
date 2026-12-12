#!/usr/bin/env node
'use strict';

// Local-only, deterministic JSON. No third-party modules, wall clock or network.
const fs = require('node:fs');
const {audit} = require('./engine.js');

const HELP = `Adam Labs · cancellation audit
  node cli.js audit PROMISES.csv BILLING.csv --expected N --as-of UTC [--counts-only]
  node cli.js recheck PROMISES.csv BEFORE.csv AFTER.csv --expected N --as-of UTC [--recheck-as-of UTC] [--counts-only]

UTC format    YYYY-MM-DDTHH:mm:ssZ
Expected      Independently counted commitments, 1 to 25,000
Recheck       Same promises and cutoff unless a later cutoff is supplied
Output        JSON on stdout, no source tokens, paths or dates
Exit codes    0 all latest rows matched, no unlinked billing
              1 investigation or follow-up needed
              2 invalid input or run error
See docs/recheck.md for the report fields and interpretation.
`;
const MAX = 5 * 1024 * 1024;
const STATUSES = ['matched', 'flagged', 'review', 'pending'];
const BASE = Object.freeze({format: 'adam-labs/cancellation-audit', version: 1});

class Invalid extends Error {}
function requireInput(condition, message) {
  if (!condition) throw new Invalid(message);
}

function parse(args) {
  const [command] = args;
  requireInput(['audit', 'recheck'].includes(command), 'Use audit or recheck. See --help.');
  const count = command === 'recheck' ? 3 : 2;
  const paths = args.slice(1, count + 1);
  requireInput(paths.length === count && paths.every(p => p && !p.startsWith('-')),
    'Supply the required CSV file paths before all options. See --help.');
  const flags = new Map();
  for (let i = count + 1; i < args.length; i++) {
    const key = args[i];
    requireInput(!flags.has(key), 'Repeated option. See --help.');
    if (key === '--counts-only') {
      flags.set(key, true);
      continue;
    }
    requireInput(['--expected', '--as-of'].includes(key) ||
      (command === 'recheck' && key === '--recheck-as-of'), 'Unsupported option. See --help.');
    const value = args[++i];
    requireInput(value && !value.startsWith('--'), 'Option requires a value. See --help.');
    flags.set(key, value);
  }
  const n = flags.get('--expected');
  requireInput(typeof n === 'string' && /^[1-9][0-9]{0,4}$/.test(n) && Number(n) <= 25000,
    'Use --expected with an independent count from 1 to 25,000.');
  const asOf = flags.get('--as-of');
  requireInput(asOf, 'Supply --as-of in UTC.');
  return {command, paths, expected: Number(n), asOf,
    newAsOf: flags.get('--recheck-as-of') || asOf, countsOnly: flags.has('--counts-only')};
}

function read(path, label) {
  try {
    requireInput(fs.lstatSync(path).isFile(), label + ' must be a regular file.');
    const fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) |
      (fs.constants.O_NONBLOCK || 0));
    try {
      const first = fs.fstatSync(fd);
      requireInput(first.isFile() && first.size <= MAX, label + ' must be a regular file of at most 5 MiB.');
      const buf = Buffer.alloc(first.size + 1);
      let offset = 0;
      while (offset < buf.length) {
        const bytes = fs.readSync(fd, buf, offset, buf.length - offset, null);
        if (!bytes) break;
        offset += bytes;
      }
      const last = fs.fstatSync(fd);
      requireInput(offset === first.size && first.size === last.size && first.mtimeMs === last.mtimeMs,
        label + ' changed during the read. Freeze the exports before running.');
      return buf.toString('utf8', 0, offset);
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    if (error instanceof Invalid) throw error;
    throw new Invalid('Cannot read ' + label + '. Check local permissions and the file location.');
  }
}

// Only run on CSV already validated by the engine: no embedded commas or newlines.
// Collapse each token to the latest observation so duplicate rows cannot conceal
// a backwards comparison. No token or observation is copied to the report.
function observations(validated) {
  const latest = new Map();
  const lines = validated.split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const [key, time] = lines[i].replaceAll('"', '').split(',', 2);
    if (!latest.has(key) || time > latest.get(key)) latest.set(key, time);
  }
  return latest;
}

function status(summary) {
  return summary.matched === summary.total && !summary.unlinked ? 'all_matched' : 'attention_required';
}

function compare(before, after, countsOnly) {
  const matrix = STATUSES.map(() => STATUSES.map(() => 0));
  const counts = {sameFinding: 0, changedCodeOnly: 0, changedStatus: 0,
    newlyMatched: 0, leftMatched: 0, newFlags: 0, persistingFlags: 0, priorRenewalFindingAbsent: 0};
  for (let i = 0; i < after.rows.length; i++) {
    const previous = before.rows[i];
    const current = after.rows[i];
    const from = previous.status;
    const to = current.status;
    matrix[STATUSES.indexOf(from)][STATUSES.indexOf(to)]++;
    if (from !== to) counts.changedStatus++;
    else if (previous.code !== current.code) counts.changedCodeOnly++;
    else counts.sameFinding++;
    if (from !== 'matched' && to === 'matched') counts.newlyMatched++;
    if (from === 'matched' && to !== 'matched') counts.leftMatched++;
    if (to === 'flagged') {
      if (from === 'flagged') counts.persistingFlags++;
      else counts.newFlags++;
    }
    if (previous.code === 'RENEWAL_AFTER_END' && current.code !== previous.code) {
      counts.priorRenewalFindingAbsent++;
    }
    if (!countsOnly) current.previous = {status: from, code: previous.code};
  }
  const transitions = [];
  for (const [i, from] of STATUSES.entries()) {
    for (const [j, to] of STATUSES.entries()) {
      if (matrix[i][j]) transitions.push({from, to, count: matrix[i][j]});
    }
  }
  return {...counts, transitions};
}

function run(args) {
  const {command, paths, expected, asOf, newAsOf, countsOnly} = parse(args);
  const promises = read(paths[0], 'promises');
  const billing = read(paths[1], 'billing');
  function evaluate(csv, cutoff, label) {
    try {
      return audit(promises, csv, {expected, asOf: cutoff});
    } catch (error) {
      // The audited engine constructs errors only from fixed text and row numbers.
      throw new Invalid(label + ' validation failed. ' + error.message);
    }
  }
  const before = evaluate(billing, asOf, 'Initial');
  let current = before;
  const report = {...BASE, command, countsOnly};
  if (command === 'recheck') {
    const next = read(paths[2], 'recheck billing');
    current = evaluate(next, newAsOf, 'Recheck');
    requireInput(Date.parse(newAsOf) >= Date.parse(asOf), 'Recheck cutoff cannot precede the initial cutoff.');
    const previousTimes = observations(billing);
    for (const [key, time] of observations(next)) {
      requireInput(!previousTimes.has(key) || previousTimes.get(key) <= time,
        'A recheck observation predates the previous observation for the same token.');
    }
    report.previous = {status: status(before.summary), summary: before.summary};
    report.comparison = compare(before, current, countsOnly);
    report.comparison.cutoff = Date.parse(newAsOf) === Date.parse(asOf) ? 'same' : 'later';
    report.cautions = ['A change in evidence does not establish a correction or a financial outcome.'];
    if (report.comparison.priorRenewalFindingAbsent) {
      report.cautions.push('A prior renewal finding is absent from the latest findings. Reconcile the original invoice evidence.');
    }
  }
  report.status = status(current.summary);
  report.summary = current.summary;
  if (!countsOnly) report.rows = current.rows;
  return report;
}

function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    process.stdout.write(HELP);
    return;
  }
  try {
    const report = run(args);
    process.exitCode = report.status === 'all_matched' ? 0 : 1;
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } catch (error) {
    process.exitCode = 2;
    const message = error instanceof Invalid ? error.message : 'Run failed. Check the local installation and inputs.';
    process.stderr.write(JSON.stringify({...BASE, status: 'invalid', message}) + '\n');
  }
}
if (require.main === module) {
  process.stdout.on('error', () => { process.exitCode = 2; });
  process.stderr.on('error', () => { process.exitCode = 2; });
  main(process.argv.slice(2));
}
