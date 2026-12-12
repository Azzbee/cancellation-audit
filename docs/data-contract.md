# How the cancellation check works

Use this check for one explicit cancellation commitment per subscription in a defined review period. The engine compares a human-verified support commitment to the independently observed billing outcome. It performs no requests, changes no subscription and reads no wall clock. It cannot determine consent, authenticate an export, read a conversation, infer causation or prove that money was lost. Keep the original records and the key linking them inside the customer's controlled environment.

The [export guide](export-guide.md) describes the optional local adapter. The engine also accepts the two normalized files directly. The stricter adapter limits apply when using the adapter.

## Establish the cohort before looking at outcomes

1. Choose one account, billing environment, workflow and review period. Have the support owner count explicit promises independently of the billing team. Interpret each confirmation in context, including its locale and any explicit date. A request to cancel, a pause, a refund, instructions on how to cancel, or an offer to contact support does not establish a cancellation commitment.
2. Keep the original count. List exclusions, ambiguous messages and complex cases separately, with reasons and owner review. Resolve multiple promises for one subscription before selecting one per subscription. The engine will detect a repeated case token but cannot detect two different tokens assigned to the same subscription.
3. Link the confirmed promise to the exact subscription in the source system. If identity cannot be verified, keep the promise in the file and omit its billing row. Never guess by amount, date or customer name.
4. Use consistent case tokens on both sides. Generate unpredictable values such as 32 random bytes written as lowercase hexadecimal, or use the adapter. Keep the lookup and any secret private. Never pass a source ID, email, transcript, card details, payment credential or free text to the engine. A valid-looking token alone does not guarantee pseudonymisation. Treat files and row numbers as sensitive.
5. Freeze the exports. The independent count is the number of eligible promises, including those without a billing match. The audit cutoff should reflect acquisition of the latest billing evidence. Do not move the cutoff backwards to make old evidence appear current.

## Two normalized files

Use comma-delimited UTF-8 with exact headers in the order shown. Use LF or CRLF and an optional final newline. The allowed values are ASCII. One leading UTF-8 BOM and simple double-quoted cells are accepted. Omit whitespace padding, embedded line breaks, blank rows, extra columns and literal quotes. Each file has a 5 MiB limit, up to 25,000 data rows and a 512-character line limit. The billing file may be header-only. An empty promise cohort cannot pass.

The examples below are fictional. Use an expected count of **3** and a cutoff of **2026-12-12T10:00:00Z**.

### Promises

```csv
case_token,promised_at,mode,effective_at
a000000000000001,2026-12-01T10:00:00Z,immediate,2026-12-01T10:00:00Z
a000000000000002,2026-12-01T10:00:00Z,period_end,2026-12-31T23:00:00Z
a000000000000003,2026-12-01T10:00:00Z,period_end,2026-12-10T10:00:00Z
```

| Field | Meaning |
|---|---|
| `case_token` | 16–64 lowercase hexadecimal characters. Exactly one distinct token per case. |
| `promised_at` | Actual support confirmation time, up to and including the audit cutoff. |
| `mode` | `immediate` or `period_end`. |
| `effective_at` | The promised end. For immediate cancellation use the confirmation timestamp. Otherwise use the promised paid-through boundary, strictly later than confirmation. Obtain this from evidence available when the promise was made. Do not derive it from a later billing state. |

### Billing

```csv
case_token,observed_at,status,scheduled_at,ended_at,renewal_at,coverage,reversed
a000000000000001,2026-12-12T10:00:00Z,canceled,,2026-12-01T10:00:05Z,,complete,no
a000000000000002,2026-12-12T10:00:00Z,active,2026-12-31T23:00:00Z,,,complete,no
a000000000000003,2026-12-12T10:00:00Z,active,,,2026-12-10T10:00:00Z,complete,no
```

| Field | Meaning |
|---|---|
| `case_token` | The same case token as on the independently labelled promise. |
| `observed_at` | Time of the billing snapshot. The event review must also extend through this instant. Use a time no later than the audit cutoff. |
| `status` | `active`, `trialing`, `canceled`, `paused`, `past_due`, `unpaid`, `incomplete`, `incomplete_expired` or `unknown`. Stripe spells canceled with one L. |
| `scheduled_at` | Current scheduled end for an open subscription, otherwise empty. Resolve the relevant period boundary when cancellation at period end is enabled. Clear historical schedules after cancellation. If schedule coverage is uncertain set `coverage=incomplete`. |
| `ended_at` | Actual subscription end if canceled, otherwise empty. Do not substitute the time a cancellation was requested. |
| `renewal_at` | First qualifying **paid renewal service period start** at or after the promised end, otherwise empty. Require a verified same-subscription recurring cycle, correct line item and evidence of payment by observation. Exclude one-off items, retries of earlier periods, usage, prorations, ordinary final invoices and zero-value entries. Do not use the payment settlement time as a proxy for the service period. Review credits and refunds separately. |
| `coverage` | `complete` only if identity, snapshot, current schedule, period boundary, later changes and relevant billing history have been checked through observation. Otherwise use `incomplete`, including for ambiguous schedules, missing invoices, an unverified export window or incomplete pagination. A blank renewal field cannot independently establish coverage. |
| `reversed` | `yes` for evidence of a superseding instruction or reactivation, `no` after checking and finding none, `unknown` when unverified. A person must check who authorised a change. |

All CSV timestamps use UTC whole seconds, exactly `YYYY-MM-DDTHH:mm:ssZ`. Convert local times with the historical time-zone offset and resolve daylight-saving ambiguity before export. Year 0000, impossible dates, leap seconds, offsets, fractions and 24:00 are invalid. An actual end or renewal after its observation invalidates the input. A scheduled end may be in the future.

## Run the example

Save the two blocks as `promises.csv` and `billing.csv`. From the folder containing `engine.js`, run this snippet with Node.js. The browser build exposes the same `globalThis.AuditEngine` object.

```js
const fs = require('node:fs')
const {audit} = require('./engine.js')
const {summary, rows} = audit(
  fs.readFileSync('promises.csv', 'utf8'),
  fs.readFileSync('billing.csv', 'utf8'),
  {asOf: '2026-12-12T10:00:00Z', expected: 3}
)
console.log(summary)
console.table(rows)
```

The expected results are row 1 **matched** (`ENDED_ON_TIME`), row 2 **pending** (`SCHEDULED`), and row 3 **flagged** (`RENEWAL_AFTER_END`). No rows are unlinked. The API accepts three fractional digits in the cutoff as well as whole seconds, so a canonical JavaScript ISO instant can be supplied directly. The expected count must be an integer from 1 to 25,000.

## Interpret the results

The policies below are defaults of this audit. They are independent of any service-level commitment by Stripe. A short settlement window prevents flagging normal propagation delays. The policy treats a recorded end within 15 minutes either side of the commitment's effective time as timely. A future schedule has to agree to the exact second. Review whether these tolerances suit the customer before using the report to guide a decision.

Each promise gets one primary finding in source order. The first applicable rule wins. Review the underlying records for secondary issues even when an earlier rule takes precedence.

| Priority | Finding | Rule |
|---|---|---|
| 1 | Review · `NO_SNAPSHOT`, `DUPLICATE_SNAPSHOT` | Zero or multiple billing rows link to this token. Even identical repeats require reconciliation. |
| 2 | Review · `BEFORE_PROMISE`, `STALE_SNAPSHOT` | Observation predates the confirmation or is more than 24 hours behind the cutoff. |
| 3 | Review · `REVERSAL`, `REVERSAL_UNKNOWN`, `PARTIAL_COVERAGE` | A later instruction is possible, its presence is unknown, or coverage is incomplete. |
| 4 | Review · `RENEWAL_WINDOW` | Supplied renewal predates the promised end. Recheck the selected invoice period. |
| 5 | Flagged · `RENEWAL_AFTER_END` | A paid renewal period starts at or after the promised end, including when a later cancellation exists. Verify any contradictory records, changes and credits. |
| 6 | Review · `CONFLICTING_STATE` | End and canceled status disagree, or a completed end also carries a current schedule. |
| 7 | Review · `PRIOR_END` | Recorded end predates the confirmation by more than 15 minutes. |
| 8 | Flagged · `ENDED_EARLY`, `ENDED_LATE` | Actual end lies outside the 15-minute tolerance. |
| 9 | Matched · `ENDED_ON_TIME` | Actual end is within tolerance and no earlier rule applied. This verifies the supplied snapshot through observation only. |
| 10 | Review · `AMBIGUOUS_STATUS` | Remaining status is neither active nor trialing. |
| 11 | Review · `REFRESH_DUE` | End plus 15 minutes is at or before cutoff, but the observation stopped earlier. |
| 12 | Flagged · `STILL_ACTIVE` | Active or trialing at least 15 minutes after the promised end. |
| 13 | Pending · `SETTLING` | Less than 15 minutes have passed since confirmation, or the end has arrived but its 15-minute observation window remains open. |
| 14 | Flagged · `MISSING_SCHEDULE`, `WRONG_SCHEDULE` | After the initial settling window, an upcoming cancellation lacks the expected precise schedule. |
| 15 | Pending · `SCHEDULED` | The future schedule agrees. Check again at least 15 minutes after the due time. |

Every row contains its one-based promise data row number, status, code, reason and next action. The index excludes the header. Returned text never includes input identifiers, timestamps or raw cells. Resolve an exception locally against the exact frozen input file. Reordering it changes the row numbers.

The summary counts matched, flagged, review and pending rows. Their sum equals the independently declared total. **Unlinked** counts billing rows whose token has no promise. It is separate from the promise denominator. Investigate these extras, including potential join errors, before relying on an aggregate. Neither pending nor review is a pass. A discrepancy warrants human verification before contacting anyone or making a change.

Invalid file structure, invalid values, repeat promise tokens or an inconsistent expected count stop the whole report. Repair the input at its source. Retain the original evidence, exceptions and recheck separately. Old snapshots and repeated runs do not establish ongoing performance.

## Reference and tests

- [Stripe cancellation mechanics](https://docs.stripe.com/billing/subscriptions/cancel) covers immediate and scheduled cancellation, reversal, usage and final invoices.
- [Stripe subscription object](https://docs.stripe.com/api/subscriptions/object) defines subscription fields and statuses.
- [Stripe invoice object](https://docs.stripe.com/api/invoices/object) and [line items](https://docs.stripe.com/api/invoice-line-item/object) describe billing reason and service periods. Check the API version used by the source team.

Run `node --test tests/engine.test.js` from the directory containing the engine. The tests include an isolated JavaScript global, the maximum cohort size, invalid files, privacy checks, clock boundaries and 432 combinations of billing state, coverage, reversal, schedule, end and renewal evidence.
