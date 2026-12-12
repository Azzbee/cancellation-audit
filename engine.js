/*
 * Adam Labs · offline cancellation reconciliation
 * Deterministic, clock-free and deliberately limited to the paired exports.
 * Public findings contain only a promise row number and fixed-vocabulary text.
 */
(function install(root) {
  'use strict';
  const PROMISE_HEADER = 'case_token,promised_at,mode,effective_at';
  const BILLING_HEADER = 'case_token,observed_at,status,scheduled_at,ended_at,renewal_at,coverage,reversed';
  const MAX_ROWS = 25000;
  const MAX_BYTES = 5 * 1024 * 1024;
  const GRACE = 15 * 60 * 1000;
  const MAX_AGE = 24 * 60 * 60 * 1000;
  const STATES = new Set(['active', 'trialing', 'canceled', 'paused', 'past_due',
    'unpaid', 'incomplete', 'incomplete_expired', 'unknown']);
  const SECOND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  const MILLISECOND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  const TOKEN = /^[a-f0-9]{16,64}$/;

  // Never interpolate user-controlled values in an exception or a finding.
  function requireValid(condition, message) {
    if (!condition) throw new Error(message);
  }

  function instant(value, location, cutoff = false) {
    const message = location + ' requires a real UTC timestamp in YYYY-MM-DDTHH:mm:ssZ format.';
    requireValid(typeof value === 'string' && value.length <= 24, message);
    const seconds = SECOND.test(value);
    requireValid((seconds || (cutoff && MILLISECOND.test(value))) && !value.startsWith('0000-'), message);
    const ms = Date.parse(value);
    // Round-trip to exclude normalized dates, 24:00 and impossible calendar days.
    requireValid(Number.isFinite(ms) && new Date(ms).toISOString() ===
      (seconds ? value.slice(0, -1) + '.000Z' : value), message);
    return ms;
  }

  // This is a narrow transfer format. All valid cells have an ASCII alphabet
  // with no embedded commas, quotes or line breaks. Validate before splitting
  // large fields and before attempting to interpret any cell.
  function readCSV(source, label, header, accept) {
    requireValid(typeof source === 'string', label + ' must be CSV text.');
    const bom = source.charCodeAt(0) === 0xfeff;
    requireValid(source.length + (bom ? 2 : 0) <= MAX_BYTES, label + ' exceeds 5 MiB.');
    const text = bom ? source.slice(1) : source;
    requireValid(!/[^\x20-\x7e\n\r]/.test(text), label + ' contains unsupported characters.');
    const width = header.split(',').length;
    let start = 0;
    let row = 0;
    while (start < text.length) {
      const newline = text.indexOf('\n', start);
      let end = newline === -1 ? text.length : newline;
      if (newline !== -1 && text.charAt(end - 1) === '\r') end--;
      const location = label + (row === 0 ? ' header' : ' row ' + row);
      requireValid(row <= MAX_ROWS, label + ' exceeds 25,000 data rows.');
      requireValid(end > start && end - start <= 512, location + ' is blank or too long.');
      const line = text.slice(start, end);
      requireValid(!line.includes('\r'), location + ' has an invalid line break.');
      const fields = line.split(',');
      requireValid(fields.length === width, location + ' has the wrong number of columns.');
      for (let i = 0; i < fields.length; i++) {
        const cell = fields[i];
        if (cell.includes('"')) {
          requireValid(/^"[^"]*"$/.test(cell), location + ' has invalid quoting.');
          fields[i] = cell.slice(1, -1);
        }
      }
      if (!row) {
        requireValid(fields.join(',') === header, label + ' requires this exact header: ' + header);
      } else {
        requireValid(TOKEN.test(fields[0]), location + ' requires a 16–64 character lowercase hexadecimal case token.');
        accept(fields, row, location);
      }
      row++;
      start = newline === -1 ? text.length : newline + 1;
    }
    requireValid(row > 0, label + ' requires a header.');
  }

  function evaluate(p, b, cutoff) {
    const result = (status, code, reason, next) => ({row: p.row, status, code, reason, next});
    const review = (code, reason, next) => result('review', code, reason, next);
    const flag = (code, reason, next) => result('flagged', code, reason, next);
    const pending = (code, reason, next) => result('pending', code, reason, next);
    if (!b) return review('NO_SNAPSHOT',
      'No billing snapshot links to this promise.',
      'Check the mapping and export scope before drawing a conclusion.');
    if (b.duplicate) return review('DUPLICATE_SNAPSHOT',
      'More than one billing row links to this promise.',
      'Resolve the conflicting or repeated snapshots in the source system.');
    if (b.observed < p.promised) return review('BEFORE_PROMISE',
      'The snapshot predates the promise.',
      'Export a snapshot that covers the promise.');
    if (cutoff - b.observed > MAX_AGE) return review('STALE_SNAPSHOT',
      'The snapshot is over 24 hours older than the audit cutoff.',
      'Refresh the snapshot and the associated event history.');
    if (b.reversed === 'yes') return review('REVERSAL',
      'A later instruction may have superseded the cancellation.',
      'Confirm its timing and authorisation against the customer history.');
    if (b.reversed === 'unknown') return review('REVERSAL_UNKNOWN',
      'Later customer instructions have not been checked.',
      'Check for an authorised change or reactivation.');
    if (b.coverage !== 'complete') return review('PARTIAL_COVERAGE',
      'The billing history or subscription evidence is incomplete.',
      'Reconcile the export window, subscription mapping and renewal evidence.');
    if (b.renewal !== null && b.renewal < p.effective) return review('RENEWAL_WINDOW',
      'The supplied renewal falls before the promised end.',
      'Check the service period start and exclude earlier renewals.');
    if (b.renewal !== null) return flag('RENEWAL_AFTER_END',
      'A paid renewal period starts at or after the promised end.',
      'Check the subscription, invoice lines, later instructions and any credits.');
    if ((b.status === 'canceled') !== (b.ended !== null) ||
        (b.ended !== null && b.scheduled !== null)) return review('CONFLICTING_STATE',
      'Status, actual end and current schedule do not agree.',
      'Verify the latest subscription object and distinguish a request from an actual end.');
    if (b.ended !== null) {
      if (b.ended < p.promised - GRACE) return review('PRIOR_END',
        'The subscription ended before the promise window.',
        'Verify the linked subscription and the timing of the support confirmation.');
      if (b.ended < p.effective - GRACE) return flag('ENDED_EARLY',
        'The subscription ended more than 15 minutes before the promised end.',
        'Check the promised term, local time conversion and entitlement history.');
      if (b.ended > p.effective + GRACE) return flag('ENDED_LATE',
        'The subscription ended more than 15 minutes after the promised end.',
        'Check execution timing and any intervening renewal.');
      return result('matched', 'ENDED_ON_TIME',
        'The recorded end is within 15 minutes of the promise, with no qualifying renewal observed.',
        'Retain the evidence and recheck when later invoices become available.');
    }
    if (b.status !== 'active' && b.status !== 'trialing') return review('AMBIGUOUS_STATUS',
      'The billing state cannot establish a scheduled or completed cancellation.',
      'Check the subscription state and the actual end event.');
    if (b.observed < p.effective + GRACE && cutoff >= p.effective + GRACE) {
      return review('REFRESH_DUE',
        'The snapshot stops before the end check is due, but the audit cutoff has passed it.',
        'Refresh the evidence through the end of the observation window.');
    }
    if (b.observed >= p.effective + GRACE) return flag('STILL_ACTIVE',
      'The subscription remains active or trialing after the promised end and grace period.',
      'Check the live subscription, event ordering and outstanding changes.');
    if (b.observed < p.promised + GRACE || b.observed >= p.effective) {
      return pending('SETTLING',
        'The request or end is still within the 15-minute observation window.',
        'Take another snapshot after the observation window.');
    }
    if (b.scheduled === null) return flag('MISSING_SCHEDULE',
      'The subscription has no recorded cancellation schedule.',
      'Check the cancellation request, schedule and relevant subscription items.');
    if (b.scheduled !== p.effective) return flag('WRONG_SCHEDULE',
      'The scheduled end differs from the promised end.',
      'Compare the period boundary, time zone and customer agreement.');
    return pending('SCHEDULED',
      'The schedule agrees with the promise. The actual end is still unverified.',
      'Recheck the subscription and renewal history 15 minutes after the promised end.');
  }

  function audit(promisesCSV, billingCSV, options) {
    requireValid(options && typeof options === 'object' && !Array.isArray(options),
      'Supply the audit cutoff and an independent promise count.');
    const cutoff = instant(options.asOf, 'Audit cutoff', true);
    const expected = options.expected;
    requireValid(Number.isSafeInteger(expected) && expected >= 1 && expected <= MAX_ROWS,
      'Expected promise count must be an integer from 1 to 25,000.');
    const promises = new Map();
    readCSV(promisesCSV, 'Promises', PROMISE_HEADER, ([token, at, mode, due], row, location) => {
      requireValid(!promises.has(token), location + ' repeats a promise token. Resolve the duplicate before counting.');
      const promised = instant(at, location + ' promised_at');
      const effective = instant(due, location + ' effective_at');
      requireValid(promised <= cutoff, location + ' postdates the audit cutoff.');
      requireValid(mode === 'immediate' || mode === 'period_end', location + ' requires immediate or period_end.');
      requireValid(mode === 'immediate' ? effective === promised : effective > promised,
        location + ' has an effective time inconsistent with the cancellation mode.');
      promises.set(token, {row, promised, effective});
    });
    requireValid(promises.size === expected,
      'Promise count differs from the independent expected count. Reconcile the export before auditing.');

    const billing = new Map();
    const summary = {total: promises.size, matched: 0, flagged: 0, review: 0, pending: 0, unlinked: 0};
    readCSV(billingCSV, 'Billing', BILLING_HEADER, (fields, row, location) => {
      const [token, at, status, plan, end, cycle, coverage, reversed] = fields;
      const observed = instant(at, location + ' observed_at');
      const scheduled = plan === '' ? null : instant(plan, location + ' scheduled_at');
      const ended = end === '' ? null : instant(end, location + ' ended_at');
      const renewal = cycle === '' ? null : instant(cycle, location + ' renewal_at');
      requireValid(observed <= cutoff, location + ' postdates the audit cutoff.');
      requireValid(ended === null || ended <= observed, location + ' has an end later than its observation.');
      requireValid(renewal === null || renewal <= observed, location + ' has a renewal later than its observation.');
      requireValid(STATES.has(status), location + ' has an unsupported subscription status.');
      requireValid(coverage === 'complete' || coverage === 'incomplete', location + ' requires complete or incomplete coverage.');
      requireValid(['yes', 'no', 'unknown'].includes(reversed), location + ' requires yes, no or unknown for reversal.');
      if (!promises.has(token)) {
        summary.unlinked++;
      } else if (billing.has(token)) {
        billing.set(token, {duplicate: true});
      } else {
        billing.set(token, {observed, status, scheduled, ended, renewal, coverage, reversed});
      }
    });
    const rows = [];
    for (const [token, promise] of promises) {
      const finding = evaluate(promise, billing.get(token), cutoff);
      summary[finding.status]++;
      rows.push(finding);
    }
    return {summary, rows};
  }

  const api = Object.freeze({audit, PROMISE_HEADER, BILLING_HEADER});
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  root.AuditEngine = api;
})(globalThis);
