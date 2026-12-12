# Reproduce an audit and compare two billing snapshots

Run these commands from the folder containing `cli.js` with Node.js 20 or later. No package installation, network access, API keys or production changes are involved. The command reads normalized local files and writes a JSON report to standard output. Review the [data contract](data-contract.md) before using customer evidence.

## Try the fictional example

Run the commands separately. Both return exit code **1** because outstanding cases remain.

```sh
node cli.js audit demo/promises.csv demo/billing.csv --expected 8 --as-of 2026-12-12T10:00:00Z
```

```sh
node cli.js recheck demo/promises.csv demo/billing.csv demo/alternative.csv --expected 8 --as-of 2026-12-12T10:00:00Z --counts-only
```

Omit `--counts-only` for the latest row-level findings and the earlier code and status of each promise.

| Evidence | Matched | Flagged | Review | Pending | Unlinked billing |
|---|---:|---:|---:|---:|---:|
| Initial | 2 | 3 | 2 | 1 | 0 |
| Alternative | 4 | 0 | 2 | 2 | 0 |

All eight commitments remain in the denominator. Rows 1 and 5 move from flagged to matched. Row 3 moves from flagged to pending because a corrected future schedule still needs an end check. Five findings stay the same.

**These are alternative fictional records at the same cutoff.** Row 1 originally showed a paid renewal. The alternative removes that evidence. The report calls this out. Check the original invoice and its supporting entries before reaching any conclusion. Replacing the evidence cannot establish that a historical charge was reversed, that a workflow was repaired or that any amount was saved.

## Perform a later check

1. Preserve the initial promise file byte-for-byte, the original billing snapshot, both cutoff times and the independent count in a restricted customer record. Keep the token mapping stable. Exclude new promises from this paired comparison and start a separate cohort for them.
2. Collect a new billing snapshot covering the same cases. Ask the owner to refresh invoice and reversal evidence through each observation. Retain the original renewal history, even after a later credit or refund. Never overwrite the original export.
3. Supply the original cutoff with `--as-of` and the later cutoff with `--recheck-as-of`. If omitted, the second cutoff defaults to the first. Both are UTC. The recheck cutoff cannot move backwards. For tokens present in both billing files, the latest observation per token cannot move backwards either. Multiple billing records for the same commitment still require review.
4. Save the command output only in the customer's approved environment. Review the exit code before using it. A later cutoff alone does not refresh the evidence. Recheck all pending, review, flagged and unlinked records against the underlying systems before taking action.

For example, with a second file collected on December 13 and the same eight promises, run the following command after replacing the file names and timestamps with the actual local values.

```sh
node cli.js recheck promises.csv billing-before.csv billing-after.csv --expected 8 --as-of 2026-12-12T10:00:00Z --recheck-as-of 2026-12-13T10:00:00Z
```

Use regular files up to 5 MiB. Directories, named pipes, final-component symlinks, repeated options, unknown options and inconsistent counts are rejected. Supply file paths before options. For paths beginning with a hyphen, prefix the path with `./`.

## Read the result

| Exit | Output | Meaning |
|---|---|---|
| 0 | JSON on stdout, `all_matched` | All latest commitments match and no billing rows are unlinked. Historical cautions may still apply. |
| 1 | JSON on stdout, `attention_required` | A valid result with at least one outstanding commitment or unlinked billing row. |
| 2 | Error on stderr, normally JSON with `invalid` | Validation or execution failed. Discard any partial output if an output stream failed. |

The separate `--help` command prints usage text and exits 0. For automation, distinguish 1 from 2 and preserve valid reports from exit 1.

Version 1 uses the format identifier `adam-labs/cancellation-audit`. Reports contain no source paths, raw tokens, source timestamps or quoted records. A report can still reveal commercially sensitive data or permit reidentification by row position. Share counts only after checking whether even small counts could identify customers.

- `command`, `countsOnly`, `status` and `summary` describe the latest evaluation. The four commitment statuses always sum to `summary.total`. Unlinked billing is counted separately.
- `rows` contains one-based promise row numbers, status, code, reason and next action. Recheck rows also include `previous.status` and `previous.code`. Counts-only mode omits the entire array.
- `previous` holds the earlier summary and its status. `comparison.cutoff` is `same` or `later`. No source timestamps are included, so retain the two cutoffs locally for replay.
- `comparison.transitions` lists each observed status pair with its count, including unchanged status pairs. Its counts sum to the cohort size. A change in the number of unlinked rows is outside this matrix.
- `sameFinding`, `changedCodeOnly` and `changedStatus` partition the cohort. The remaining fields overlap with those counts. `newlyMatched` and `leftMatched` count movements into and out of matched. `newFlags` counts newly flagged cases. `persistingFlags` counts rows flagged both times even when the code changed.
- `priorRenewalFindingAbsent` counts earlier `RENEWAL_AFTER_END` findings whose current primary code differs. Other rules can take precedence over renewal evidence. A changed code alone cannot establish that a payment disappeared. The `cautions` array records this limitation when applicable.

Run `node --test tests/cli.test.js tests/engine.test.js` for the CLI and engine tests.
