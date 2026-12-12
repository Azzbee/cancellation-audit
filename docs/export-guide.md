# From support promises to a billing check

A support reviewer labels the promise *before* looking at Stripe. A billing reviewer checks the subscription, invoice lines and any later instructions. The buyer runs the converter on their own machine. It reads files only, has no API client, and cannot cancel subscriptions or issue refunds.

## Try six synthetic cases

Run from the extracted project root with Python 3.10+ and a new directory name. No package installation is needed.

```sh
python3 adapter.py --annotations demo/source/annotations.csv --ledger demo/source/ledger.csv --pages demo/source/page1.json demo/source/page2.json --as-of 2026-12-12T10:00:00Z --expected 6 --subscriptions 6 --out trial-output --demo
```

Open the offline checker and select `trial-output/promises.csv` and `trial-output/billing.csv`. Use **6** promises and **2026-12-12T10:00:00Z** as the cutoff. The demo mode checks a digest of the five supplied example files, including its [page log](../demo/source/pages.csv). It rejects edited data. The example uses abridged, invented Stripe-shaped responses. It is separate from the checker's built-in sample.

| Promise row | Expected disposition | Why |
|---|---|---|
| 1 | Matched | The recorded end was five seconds after an immediate promise. |
| 2 | Flagged | A paid renewal service period started after the promised end. |
| 3 | Pending | The schedule agrees but the period has yet to end. |
| 4 | Matched | Stripe received the request earlier. The actual end aligns with the promised date. |
| 5 | Review | The history is incomplete and subsequent instructions remain uncertain. |
| 6 | Review | A later instruction may have changed the request. |

A successful import means the input files passed checks. The audit engine makes the comparison. Run its integration test with `python3 -B -m unittest discover -s tests -p test_adapter.py -v`. The round-trip test needs Node.js.

## Source preparation

Use a single authorised tenant, account, mode, currency-independent cancellation workflow and observation window. Never send credentials, transcripts, unredacted exports, mapping keys or original identifiers to Adam Labs. Keep source files and conversion output out of source control. Assign a reviewer and use a local approved storage location, retention period and disposal process. Pseudonyms and timestamps can still identify people when combined with other data.

**Count the source population before preparing the input.** Record the number of unambiguous in-scope promises and, separately, the total number of subscription records in the complete Stripe export. Reconcile excluded or ambiguous conversations separately, with reasons and totals. A conversion cannot detect a promise omitted from both the labels and the declared count.

### 1. Support labels

Start with [annotations.csv](../demo/source/annotations.csv). Preserve the exact header and case-sensitive values. Use UTF-8 comma CSV with one case per row. Times use UTC with seconds, such as `2026-12-12T10:00:00Z`. Preserve the source's local timezone and the basis for any conversion in a separate private record.

| Field | Reviewer supplies |
|---|---|
| `case_ref` | Stable, opaque local reference. Use 1–100 ASCII letters, numbers, underscores or hyphens, beginning with a letter or digit. Keep it unchanged across rechecks. |
| `subscription_id` | The single Stripe subscription ID linked by an authorised internal reference. Leave blank for an uncertain link so that the promise goes to review. Never match on name or email. |
| `promised_at` | When the customer received the final cancellation confirmation. |
| `mode` | `immediate` or `period_end`. |
| `effective_at` | Same as promise time for immediate. For period end, use the promised later UTC instant based on the agreement visible at the time. |

Read the actual customer-facing message. A tool response, agent resolution flag or cancellation request alone cannot establish what was promised. Check [Intercom's conversation retrieval guide](https://developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations/retrieveconversation) for part limits. The default may return only the 500 latest parts. Check the version, capture all relevant pages or use a complete authorised transcript. The converter never needs the text.

Resolve repeated interactions for one subscription before the run. This version supports one final promise per subscription per batch. If the time or identity is genuinely ambiguous, do not invent it. Keep indeterminate dates in the separate exclusions register, and retain known dates with missing links as blank-ID labels.

### 2. Stripe subscription snapshots

Use [Stripe subscription list](https://docs.stripe.com/api/subscriptions/list) JSON response files from your existing authorised export process. The default filter omits canceled subscriptions. Request `status=all` and keep an independent [page log](../demo/source/pages.csv) as each response arrives.

- One raw response per file, in order. Retain the list envelope with `object=list`, `url=/v1/subscriptions`, `has_more` and `data`. See [first page](../demo/source/page1.json) and [last page](../demo/source/page2.json). A single page still requires one log row.
- The log's `page` starts at 1. Leave `starting_after` blank on page one. Each subsequent cursor must equal the last subscription ID of the preceding response. Use `status_filter=all` and the actual UTC capture time in `observed_at`. Only the last page may set `has_more` to false.
- Reconcile against a separately known subscription count across **all** pages, including records outside the promise cohort. Record the account and other filters privately. The converter checks cursors, counts, duplicates, live/test mode and continuation flags. These checks cannot authenticate the exporter, prevent a fabricated log or make multi-page reads atomic. Re-export if the population changed during capture.
- Keep subscription `id`, `object`, `livemode`, `created`, `status`, `ended_at`, `cancel_at`, `cancel_at_period_end`, `schedule`, `pending_update`, `pause_collection`, `test_clock`, and the complete item periods. Keep explicit nulls. Avoid collecting unrelated personal fields.
- Stripe's [subscription object](https://docs.stripe.com/api/subscriptions/object) distinguishes `ended_at` from `canceled_at`. The latter can mark a request made before the actual end. Only `ended_at` supplies the actual end. An ended subscription's historical schedule is ignored.
- For a still-open subscription, an explicit `cancel_at` supplies a scheduled date. When `cancel_at_period_end` is true the converter requires a single consistent period end from complete item data or the legacy subscription field. It defers truncated, mixed or conflicting periods for review. Non-null subscription schedules, pending updates, collection pauses and test clocks also require review. See Stripe's [cancellation guidance](https://docs.stripe.com/billing/subscriptions/cancel).
- A missing link never removes the promise. Stripe rows outside the scoped labels are counted in the receipt and omitted from the normalized billing CSV. The audit engine therefore cannot independently count out-of-scope source records. Preserve the receipt.

### 3. Reviewed history

Fill in [ledger.csv](../demo/source/ledger.csv) from source evidence independent of the support labels. Keep supporting receipts locally.

| Field | Rule |
|---|---|
| `subscription_id` | One row per linked subscription. Unknown, extra or duplicate IDs stop the import. |
| `checked_through` | Exact observation instant of the corresponding Stripe page. If the review did not cover that instant, mark the row incomplete. |
| `renewal_at` | First verified paid same-subscription recurring service period start at or beyond the promised end and no later than observation. Leave blank if none was established. |
| `coverage` | `complete` only after reviewing the relevant history through observation, including invoices, credits, cancellations and any applicable payment lag. Use `incomplete` for gaps. |
| `reversed` | `yes` for a later superseding instruction or reactivation, `no` for a reviewed absence, `unknown` when uncertain. |

Review the [invoice line service period](https://docs.stripe.com/api/invoice-line-item/object) and payment evidence. Exclude one-off fees, prior usage, proration and failed attempts. A charge timestamp alone cannot establish a renewal. If evidence is disputed or the relevant line is still settling, keep coverage incomplete. Missing ledger rows force review. A possible reversal also needs manual confirmation.

## Convert an authorised batch

Use a fresh 32-byte random key for each client and project. Store it separately. The following example assumes a pre-existing, private `private` directory, two test-mode pages, 40 promises and 120 subscriptions. Replace the paths, mode, counts and cutoff with independently checked values.

```sh
python3 adapter.py --init-key private/audit.key
python3 adapter.py --annotations private/annotations.csv --ledger private/ledger.csv --pages private/page1.json private/page2.json --page-log private/pages.csv --as-of 2026-12-12T10:00:00Z --expected 40 --subscriptions 120 --mode test --key-file private/audit.key --out private/run-01
```

For an approved live export use `--mode live`. Keep the same key and stable case references for rechecks. The key is unrelated to any provider API key. POSIX files must be private to the owner. On Windows, use an access-controlled folder. The output directory must be new.

The converter writes only the two [normalized files](data-contract.md) and a final `receipt.json` containing counts, cutoff, mode and SHA-256 digests of the normalized files. It prints the same aggregate receipt. Case tokens are HMAC-SHA256 of a versioned prefix, mode and case reference. Keep an authorised private link to the original annotation row for follow-up. If a link changes during a recheck, document the correction separately. The receipt is for reproducibility and does not sign or authenticate source data.

Exit 0 means conversion succeeded. Exit 2 means invalid input or a file error. Treat a directory without a complete receipt as unusable. Limits are 10,000 promises, 1,000,000 source subscriptions, 16 MiB per file and 128 MiB combined. If necessary, separate the population into disjoint reconciled cohorts with independently counted exports. Never trim a page chain to fit.

Refresh stale evidence and investigate every conflicting row before deciding on remediation. A flagged row cannot prove causality, wrongful billing, lost revenue or an entitlement error. Even a match only covers the available observation window.
