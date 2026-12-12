"""Adapter conformance. All test inputs are local, synthetic copies."""
import csv
import hashlib
import json
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
AS_OF = "2026-12-12T10:00:00Z"


class Adapter(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.src = self.base / "source"
        shutil.copytree(ROOT / "demo" / "source", self.src)
        self.key = self.base / "key"
        self.key.write_bytes(bytes(range(32)))
        self.key.chmod(0o600)
        self.out = self.base / "result"

    def invoke(self, *args, valid=True):
        result = subprocess.run([sys.executable, "-B", "adapter.py", *map(str, args)], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0 if valid else 2, result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        for marker in (str(self.base), "sub_Example", "do-not-share", "case01"):
            self.assertNotIn(marker, result.stdout + result.stderr)
        return result.stdout

    def convert(self, valid=True, demo=False, n=6, total=6, mode="test", pages=2):
        args = ["--demo"] if demo else ["--key-file", self.key, "--page-log", self.src / "pages.csv", "--mode", mode]
        text = self.invoke("--annotations", self.src / "annotations.csv", "--ledger", self.src / "ledger.csv",
                           "--pages", *[self.src / f"page{i+1}.json" for i in range(pages)],
                           "--as-of", AS_OF, "--expected", n, "--subscriptions", total,
                           "--out", self.out, *args, valid=valid)
        if valid:
            for file in self.out.iterdir():
                data = file.read_text()
                for marker in ("case01", "sub_Example", "do-not-share", self.key.read_bytes().hex()):
                    self.assertNotIn(marker, data)
            return json.loads(text)
        self.assertFalse(self.out.exists())

    def page(self, n=1):
        return json.loads((self.src / f"page{n}.json").read_text())

    def write_page(self, body, n=1):
        (self.src / f"page{n}.json").write_text(json.dumps(body))

    def replace(self, name, old, new):
        path = self.src / name
        before = path.read_text()
        self.assertIn(old, before)
        path.write_text(before.replace(old, new, 1))

    def rows(self, name="billing"):
        with (self.out / (name + ".csv")).open(newline="") as stream:
            return list(csv.DictReader(stream))

    def test_digest_and_minimal_output(self):
        report = self.convert(demo=True)
        self.assertEqual(report["mode"], "demo")
        self.assertEqual(report["expected"], 6)
        self.assertEqual(report["incompleteBillingRows"], 1)
        self.assertEqual(report, json.loads((self.out / "receipt.json").read_text()))
        for name, digest in report["sha256"].items():
            self.assertEqual(hashlib.sha256((self.out / name).read_bytes()).hexdigest(), digest)
        self.assertEqual(self.rows()[2]["scheduled_at"], "2026-12-31T12:00:00Z")
        self.assertEqual(self.rows()[3]["ended_at"], "2026-12-03T11:00:00Z")
        self.assertEqual(self.rows()[3]["scheduled_at"], "")

    def test_changed_demo_rejected(self):
        self.replace("ledger.csv", "complete", "incomplete")
        self.convert(valid=False, demo=True)

    def test_private_key_exclusive_and_validated(self):
        path = self.base / "new"
        self.invoke("--init-key", path)
        self.assertEqual(len(path.read_bytes()), 32)
        if sys.platform != "win32":
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        old = path.read_bytes()
        self.invoke("--init-key", path, valid=False)
        self.assertEqual(path.read_bytes(), old)
        self.key.write_bytes(b"short")
        self.convert(valid=False)
        if sys.platform != "win32":
            self.key.write_bytes(old)
            self.key.chmod(0o640)
            self.convert(valid=False)

    def test_stable_tokens_private_to_project(self):
        self.convert()
        tokens = [r["case_token"] for r in self.rows("promises")]
        self.assertEqual(tokens, [r["case_token"] for r in self.rows()])
        self.assertEqual(len(set(tokens)), 6)
        self.assertRegex(tokens[0], r"^[0-9a-f]{64}$")
        self.out = self.base / "next"
        self.convert()
        self.assertEqual(self.rows()[0]["case_token"], tokens[0])
        self.out = self.base / "rotated"
        self.key.write_bytes(bytes(range(32, 64)))
        self.convert()
        self.assertNotEqual(self.rows()[0]["case_token"], tokens[0])

    def test_missing_attachment_and_ledger_stay_visible(self):
        self.replace("annotations.csv", "sub_Example1", "")
        p = self.src / "ledger.csv"
        p.write_text(p.read_text().splitlines()[0] + "\n")
        receipt = self.convert()
        self.assertEqual(receipt["missingSnapshots"], 1)
        self.assertEqual(receipt["subscriptionsOutsideScope"], 1)
        self.assertEqual(receipt["incompleteBillingRows"], 5)
        self.assertEqual(len(self.rows("promises")), 6)
        self.assertEqual(self.rows()[0]["reversed"], "unknown")

    def test_key_and_field_minimization(self):
        data = self.page()
        data["data"][0]["metadata"] = {"customer": "do-not-share"}
        data["data"][1]["status"] = "do-not-share"
        self.write_page(data)
        self.convert()
        self.assertEqual(self.rows()[1]["status"], "unknown")
        self.assertEqual(self.rows()[1]["coverage"], "incomplete")

    def test_mixed_or_truncated_items_force_review(self):
        body = self.page()
        items = body["data"][2]["items"]
        items["data"].append({"object": "subscription_item", "current_period_end": 1800000000})
        self.write_page(body)
        self.convert()
        self.assertEqual(self.rows()[2]["coverage"], "incomplete")
        self.assertEqual(self.rows()[2]["scheduled_at"], "")
        items["data"].pop()
        items["has_more"] = True
        self.write_page(body)
        self.out = self.base / "next"
        self.convert()
        self.assertEqual(self.rows()[2]["coverage"], "incomplete")

    def test_no_request_as_end_or_guessing_schedule(self):
        body = self.page()
        body["data"][0]["ended_at"] = None
        body["data"][1]["schedule"] = "sched_example"
        body["data"][2]["cancel_at"] = 1800000000
        self.write_page(body)
        self.convert()
        self.assertEqual(self.rows()[0]["ended_at"], "")
        self.assertTrue(all(r["coverage"] == "incomplete" for r in self.rows()[:3]))

    def test_epoch_boolean_or_future_end(self):
        body = self.page()
        body["data"][0]["ended_at"] = True
        self.write_page(body)
        self.convert(valid=False)
        body["data"][0]["ended_at"] = 1800000000
        self.write_page(body)
        self.convert()
        self.assertEqual(self.rows()[0]["coverage"], "incomplete")
        self.assertEqual(self.rows()[0]["ended_at"], "")

    def test_mismatched_review_window(self):
        self.replace("ledger.csv", AS_OF, "2026-12-12T09:00:00Z")
        self.convert()
        self.assertEqual(self.rows()[0]["coverage"], "incomplete")

    def test_partial_migration_and_request_without_schedule(self):
        body = self.page()
        body["data"][1]["canceled_at"] = 1796000000
        sub = body["data"][2]
        sub["current_period_end"] = sub["items"]["data"][0]["current_period_end"]
        sub["items"]["data"].append({"object": "subscription_item"})
        self.write_page(body)
        self.convert()
        self.assertEqual(self.rows()[1]["coverage"], "incomplete")
        self.assertEqual(self.rows()[2]["coverage"], "incomplete")

    def test_consistent_legacy_period(self):
        body = self.page()
        sub = body["data"][2]
        sub["current_period_end"] = sub["items"]["data"][0].pop("current_period_end")
        self.write_page(body)
        self.convert()
        self.assertEqual(self.rows()[2]["coverage"], "complete")
        self.assertEqual(self.rows()[2]["scheduled_at"], "2026-12-31T12:00:00Z")

    def test_counts_mode_and_truncated_chain(self):
        self.convert(valid=False, n=7)
        self.convert(valid=False, total=5)
        self.convert(valid=False, total=7)
        self.convert(valid=False, mode="live")
        self.convert(valid=False, pages=1)
        self.replace("pages.csv", "sub_Example3", "sub_Example1")
        self.convert(valid=False)

    def test_final_page_continuation_and_default_filter(self):
        body = self.page(2)
        body["has_more"] = True
        self.write_page(body, 2)
        self.convert(valid=False)
        body["has_more"] = False
        self.write_page(body, 2)
        self.replace("pages.csv", "all", "active")
        self.convert(valid=False)

    def test_one_page(self):
        body = self.page()
        body["data"].extend(self.page(2)["data"])
        body["has_more"] = False
        self.write_page(body)
        path = self.src / "pages.csv"
        path.write_text("\n".join(path.read_text().splitlines()[:2]) + "\n")
        self.assertEqual(self.convert(pages=1)["stripePages"], 1)

    def test_duplicate_keys_and_ids(self):
        self.replace("page1.json", '"url":', '"url":"do-not-share","url":')
        self.convert(valid=False)
        self.replace("page1.json", '"url":"do-not-share",', "")
        self.replace("page2.json", "sub_Example4", "sub_Example1")
        self.convert(valid=False)

    def test_invalid_calendar_and_duplicate_annotation(self):
        self.replace("annotations.csv", "2026-12-01", "2026-02-29")
        self.convert(valid=False)
        self.replace("annotations.csv", "2026-02-29", "2026-12-01")
        self.replace("annotations.csv", "case01", "case02")
        self.convert(valid=False)

    def test_no_cross_link_when_duplicate_subscription(self):
        self.replace("annotations.csv", "sub_Example1", "sub_Example2")
        self.convert(valid=False)

    def test_sanitized_errors_and_existing_output(self):
        self.invoke("--bad-parameter=do-not-share", valid=False)
        self.invoke("--init-key", self.key, "--demo", valid=False)
        self.out.mkdir()
        (self.out / "promises.csv").write_text("unchanged")
        self.invoke("--annotations", self.src / "annotations.csv", "--ledger", self.src / "ledger.csv",
                    "--pages", self.src / "page1.json", self.src / "page2.json", "--as-of", AS_OF,
                    "--expected", 6, "--subscriptions", 6, "--out", self.out, "--demo", valid=False)
        self.assertEqual((self.out / "promises.csv").read_text(), "unchanged")

    @unittest.skipUnless(shutil.which("node"), "JavaScript runtime not installed")
    def test_engine_roundtrip(self):
        self.convert(demo=True)
        script = """
        const helper = require('./engine.js'), fs = require('node:fs'), path = require('node:path');
        const read = n => fs.readFileSync(path.join(process.argv[1], n), 'utf8');
        console.log(JSON.stringify(helper.audit(read('promises.csv'), read('billing.csv'), JSON.parse(read('receipt.json')))));
        """
        result = subprocess.run(["node", "-e", script, str(self.out)], cwd=ROOT, text=True, capture_output=True, check=True)
        audit = json.loads(result.stdout)
        self.assertEqual(audit["summary"], dict(total=6, matched=2, flagged=1, review=2, pending=1, unlinked=0))
        self.assertEqual(audit["rows"][1]["code"], "RENEWAL_AFTER_END")
        self.assertEqual(audit["rows"][2]["code"], "SCHEDULED")


if __name__ == "__main__":
    unittest.main()
