# Did billing stop when the AI said it would?

**Adam Labs · Independent cancellation audit**

A customer hears “your subscription ends on 10 December”. A paid renewal for the next period starts that same day. The support conversation may be closed. The billing question is still open.

[**Download the offline checker**](https://github.com/Azzbee/cancellation-audit/raw/refs/heads/main/Adam-Labs-Audit.html) · [See the audit offer (PDF)](commercial/offer-en.pdf) · [Présentation en français](README.fr.md) · [Request a review](mailto:adamzeraiki+adamlabs@gmail.com?subject=Cancellation%20audit)

Save the HTML file and open it in a modern browser with JavaScript enabled. The checker works offline with no account, API key, installation or upload. GitHub's file viewer shows the source. Download it to run it.

## Try it in a minute

1. Open the eight fictional promises. Choose **Flagged** and inspect row 01. A recurring service period and an ordinary final invoice have different implications.
2. Select **Corrected example**. Row 03 now has the right scheduled date. Its actual end is still pending.
3. Select **Review**. A later instruction and a missing billing record still need an owner. Download **Counts only** for a summary, or **Report JSON** for your internal queue.

| Synthetic billing file | Matched | Flagged | Needs review | Pending |
|---|---:|---:|---:|---:|
| Original | 2 | 3 | 2 | 1 |
| Alternative | 4 | 0 | 2 | 2 |

The alternative replaces three fictional records. It cannot establish that a previous charge disappeared, that a workflow improved or that a customer saved money. Preserve the original evidence on real rechecks.

## Use it on your own machine

**Start with one workflow.** A support reviewer independently records each clear cancellation promise, when it was made and the promised end. A billing reviewer checks the corresponding subscription, payment history and any later instructions. Retain the original number of commitments, including ones with no billing record. Do not select only problem cases to estimate a rate.

- **Two CSVs.** Choose **Check local files**. Enter the independent count and the UTC observation cutoff. Follow the [data contract](docs/data-contract.md). The [example promises](demo/promises.csv) and [example billing](demo/billing.csv) use 8 and `2026-12-12T10:00:00Z`.
- **Stripe exports.** The optional [local converter](docs/export-guide.md) accepts saved subscription-list pages, a page log, independent labels and a reviewed billing ledger. It needs Python 3.10+ and creates pseudonymous case tokens. No Stripe login is necessary for the checker. A raw Intercom transcript or a standalone Stripe CSV is insufficient.
- **Before and after.** The [recheck command](docs/recheck.md) compares two billing snapshots against one frozen promise set. It reports new flags, changes and missing earlier renewal findings.

Keep all source records, identifiers, keys and detailed reports in the customer's approved environment. Review small groups for identification risk before sharing totals. Never put customer information into issues, pull requests, email or this repository.

### Run locally from source

Download [the source ZIP](https://github.com/Azzbee/cancellation-audit/archive/refs/heads/main.zip), extract it and open a terminal in the project folder. Use Node.js 20+ for the CLI. No production dependencies.

```sh
node cli.js audit demo/promises.csv demo/billing.csv --expected 8 --as-of 2026-12-12T10:00:00Z
```

```sh
node cli.js recheck demo/promises.csv demo/billing.csv demo/alternative.csv --expected 8 --as-of 2026-12-12T10:00:00Z --counts-only
```

Both demonstrations deliberately exit **1** because questions remain. Exit **0** means all latest cases matched with no unlinked billing rows. Exit **2** means invalid data or a run failure. [Build, tests and verification](docs/verification.md).

## Scope and limits

A discrepancy calls for investigation. It does not establish an error, intent, legal liability or financial loss. The checker uses a 15-minute observation tolerance and rejects unsupported evidence formats. It does not infer a promise from language, inspect live accounts, change billing, issue refunds or certify an AI agent.

Intercom [supports subscription actions](https://www.intercom.com/changes/en/162301-let-fin-manage-subscriptions-in-stripe-chargebee-paddle-and-recurly). Stripe [distinguishes scheduled and immediate cancellation](https://docs.stripe.com/billing/subscriptions/cancel). This independent tool is unaffiliated with either vendor. For defects, use synthetic examples only.

## Work with Adam Labs

**€1,000 one-off** for a Fin and Stripe cancellation workflow. Up to 100 independently labelled promises, a written investigation report and one recheck of the same cases after your team makes corrections. Initial report within five business days of written agreement and complete, approved inputs. You run the check locally and decide what to change.

A separately agreed **€2,000 monthly** review covers up to four cycles of 100 promises each for one workflow. Extended coverage from €4,000 per month by quotation. No automatic enrolment. Written terms confirm scope, timing, payment and applicable taxes.

[Email Adam Zeraiki at Adam Labs](mailto:adamzeraiki+adamlabs@gmail.com?subject=Cancellation%20audit) with your support platform, billing system and approximate volume only. **Do not send customer records.** [English offer](commercial/offer-en.pdf) · [Offre en français](commercial/offer-fr.pdf) · [Internal use terms](LICENSE)
