# Verification · version 1.0

The HTML download is built from the same deterministic engine that runs in the CLI. The three public sample CSVs, style sheet, UI code and template are the only other inputs. Rebuilds do not depend on the clock.

## Reproduce

From the repository root, with Node.js 20+ and Python 3.10+ installed, run each line separately.

```sh
node --test tests/engine.test.js tests/cli.test.js
python3 -B -m unittest discover -s tests -p test_adapter.py
python3 -B -c "from build import bundle; from pathlib import Path; assert bundle().encode() == Path('Adam-Labs-Audit.html').read_bytes()"
```

To rebuild after editing, run `python3 build.py`. To check the files in the release, use `shasum -a 256 -c SHA256SUMS` on macOS or `sha256sum -c SHA256SUMS` on Linux. Line-ending conversion can change hashes. Use a fresh download if they differ. A checksum supports comparison, not publisher authentication.

For the optional DOM suite use Node 24.15+ or a later supported release and a separate test directory. This is the only test dependency. The two commands below download the development package from npm and then run the test in a POSIX shell. The checker itself requires no installation.

```sh
npm install --prefix .test-deps --ignore-scripts --no-audit --no-fund jsdom@30.1.3
NODE_PATH="$PWD/.test-deps/node_modules" node --test tests/ui.test.js
```

## Acceptance checks

- The [eight-case recheck](recheck.md) preserves the denominator. The hypothetical alternative changes three rows and leaves four open. A disappearing renewal finding must remain visible as a warning.
- The [six-case converter](export-guide.md) has two matches, one flag, one pending and two reviews. It rejects a broken page chain, wrong counts, mixed modes, ambiguous identifiers and altered demo inputs.
- The engine suite covers the maximum supported cohort, duplicate and unlinked observations, timing boundaries, impossible dates, incomplete evidence, superseding instructions, inconsistent billing states, CSV validation and safe errors.
- The DOM suite tests filtering, local file reads, printable reports, downloads, invalidating a stale report, a read interrupted by changing views, pagination and the absence of third-party resources. The print view covers the first 250 rows. JSON includes every finding. Counts-only files omit the case identifiers and row-level findings.
- Manual check for each client environment. Open the file offline, choose each status, download both templates, reload the templates at the documented cutoff, change the declared count to 7, and confirm the earlier report disappears. A real deployment must verify export completeness and review permissions separately.

These checks use invented fixtures. They do not measure error frequency, savings, customer willingness to pay or performance on any live implementation.
