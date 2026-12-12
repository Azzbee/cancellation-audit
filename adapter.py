#!/usr/bin/env python3
"""Offline, buyer-run normalization of cancellation evidence. See docs/export-guide.md."""
import argparse
import csv
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import re
import secrets
import stat
import sys
from datetime import datetime, timezone

PROMISE = "case_token,promised_at,mode,effective_at"
BILLING = "case_token,observed_at,status,scheduled_at,ended_at,renewal_at,coverage,reversed"
LABEL = "case_ref,subscription_id,promised_at,mode,effective_at"
LEDGER = "subscription_id,checked_through,renewal_at,coverage,reversed"
PAGES = "page,starting_after,status_filter,observed_at"
STATUSES = ("active", "trialing", "canceled", "paused", "past_due", "unpaid", "incomplete", "incomplete_expired")
DEMO_DIGEST = "05f937e3574c37cc05393e5f51f4db80073bdf26e5a79ac59563b03fa103df5a"
MAX_CASES = 10000
MAX_FILE = 16 * 1024 * 1024
MAX_BATCH = 128 * 1024 * 1024


class Invalid(Exception):
    """Only predefined text and record numbers may appear here."""


def check(ok, error):
    if not ok:
        raise Invalid(error)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Invalid("Invalid arguments. See adapter.py --help.")


def read(path, limit, private=False):
    check(not path.is_symlink() and path.is_file(), "Expected an existing regular file, not a link.")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as f:
        info = os.fstat(f.fileno())
        check(stat.S_ISREG(info.st_mode), "Expected a regular file.")
        if private and os.name == "posix":
            check(info.st_uid == os.getuid() and info.st_mode & 0o077 == 0, "Key must be private to owner (chmod 600).")
        data = f.read(limit + 1)
    check(len(data) <= limit, "File size exceeds the allowed limit.")
    return data


def write_new(path, data):
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags, 0o600), "wb") as stream:
        stream.write(data)


def utc(value):
    check(isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", value),
          "Expected UTC timestamps with whole seconds and Z.")
    try:
        datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        raise Invalid("Invalid UTC calendar date.") from None
    return value


def iso(seconds):
    if seconds is None:
        return ""
    check(type(seconds) is int and 0 <= seconds < 253402300800, "Invalid Stripe epoch seconds.")
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat().replace("+00:00", "Z")


def records(data, header, label):
    reader = csv.reader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
    names = header.split(",")
    check(next(reader, None) == names, f"{label} header differs from the template.")
    for index, row in enumerate(reader, 1):
        check(len(row) == len(names), f"{label} record {index} has the wrong width.")
        yield row


def csv_file(header, rows):
    buf = io.StringIO(newline="")
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(header.split(","))
    writer.writerows(rows)
    return buf.getvalue().encode("ascii")


def unique_keys(pairs):
    out = {}
    for key, value in pairs:
        check(key not in out, "Repeated JSON key in Stripe export.")
        out[key] = value
    return out


def invalid_number(_):
    raise Invalid("Non-finite JSON number in Stripe export.")


def subscription_id(value):
    return isinstance(value, str) and re.fullmatch(r"sub_[A-Za-z0-9]{1,120}", value)


def prepare_annotations(data, expected, as_of):
    annotations, refs, ids = [], set(), set()
    for i, row in enumerate(records(data, LABEL, "Annotations"), 1):
        case, sid, promised, mode, effective = row
        check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,99}", case) and case not in refs,
              f"Invalid or duplicate case reference in annotation {i}.")
        refs.add(case)
        if sid:
            check(subscription_id(sid) and sid not in ids, f"Invalid or duplicate subscription in annotation {i}.")
            ids.add(sid)
        check(utc(promised) <= as_of and utc(effective) >= promised and
              mode == ("immediate" if effective == promised else "period_end"),
              f"Invalid promise mode or dates in annotation {i}.")
        annotations.append(row)
        check(i <= expected, "More annotations than independently counted promises.")
    check(len(annotations) == expected, "Promise count does not match the independent total.")
    return annotations, ids


def prepare_ledger(data, ids, as_of):
    ledger = {}
    for i, (sid, through, renewal, coverage, reversed_) in enumerate(records(data, LEDGER, "Ledger"), 1):
        check(sid in ids and sid not in ledger, f"Unknown or duplicate subscription in ledger row {i}.")
        check(utc(through) <= as_of and (not renewal or utc(renewal) <= through), f"Invalid ledger dates in row {i}.")
        check(coverage in ("complete", "incomplete") and reversed_ in ("yes", "no", "unknown"),
              f"Invalid coverage or reversal in ledger row {i}.")
        ledger[sid] = (through, renewal, coverage, reversed_)
    return ledger


def snapshots(raw_pages, log, mode, as_of, count, ids):
    check(len(log) == len(raw_pages), "One page-log entry per Stripe response is required.")
    cursor, last_time, seen, found = "", "", set(), {}
    for i, (raw, fields) in enumerate(zip(raw_pages, log), 1):
        page, start, status_filter, observed = fields
        check(page == str(i) and start == cursor and status_filter == "all", f"Check page {i} cursor, order or filter.")
        check(last_time <= utc(observed) <= as_of, f"Check observation time in page-log row {i}.")
        last_time = observed
        body = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=unique_keys, parse_constant=invalid_number)
        check(isinstance(body, dict) and body.get("object") == "list" and body.get("url") == "/v1/subscriptions"
              and isinstance(body.get("data"), list), f"Expected a Stripe subscriptions list on page {i}.")
        check(body.get("has_more") is (i < len(log)), f"Page {i} continuation does not match supplied files.")
        check(body["data"] or len(log) == 1, "An empty page cannot join a multi-page chain.")
        for obj in body["data"]:
            check(isinstance(obj, dict) and obj.get("object") == "subscription" and subscription_id(obj.get("id")),
                  f"Malformed subscription on page {i}.")
            cursor = obj["id"]
            check(cursor not in seen, f"Duplicate subscription on page {i}.")
            check(obj.get("livemode") is (mode == "live"), f"Wrong or missing Stripe mode on page {i}.")
            seen.add(cursor)
            check(len(seen) <= count, "More subscriptions than independently counted.")
            if cursor in ids:
                found[cursor] = (obj, observed)
    check(len(seen) == count, "Subscription count does not match the independent total.")
    return found


def period_end(obj):
    """Use one unambiguous end, guarding against mixed intervals and truncated items."""
    dates = set()
    if obj.get("current_period_end") is not None:
        dates.add(iso(obj["current_period_end"]))
    if "items" in obj:
        items = obj["items"]
        if not (isinstance(items, dict) and items.get("has_more") is False
                and isinstance(items.get("data"), list) and items["data"]):
            return ""
        if "total_count" in items and (type(items["total_count"]) is not int or items["total_count"] != len(items["data"])):
            return ""
        has_boundary = []
        for item in items["data"]:
            if not isinstance(item, dict) or item.get("object") != "subscription_item":
                return ""
            has_boundary.append("current_period_end" in item)
            dates.add(iso(item.get("current_period_end", obj.get("current_period_end"))))
        if any(has_boundary) and not all(has_boundary):
            return ""
    return dates.pop() if len(dates) == 1 else ""


def billing_fields(obj, observed, ledger, promised, effective):
    through, renewal, coverage, reversed_ = ledger or ("", "", "incomplete", "unknown")
    if through != observed or (renewal and renewal < effective) or reversed_ == "unknown":
        coverage = "incomplete"
    if renewal > observed:
        # Never pass an event from beyond an individual snapshot to the engine.
        renewal = ""
    status = obj.get("status")
    if status not in STATUSES:
        status, coverage = "unknown", "incomplete"
    end, date = iso(obj.get("ended_at")), iso(obj.get("cancel_at"))
    flag = obj.get("cancel_at_period_end")
    created = iso(obj.get("created"))
    if (not created or created > promised or (end and end < created)
            or not {"cancel_at", "ended_at", "schedule", "pending_update", "pause_collection", "test_clock"} <= obj.keys()
            or type(flag) is not bool or any(obj.get(k) is not None for k in
                                              ("schedule", "pending_update", "pause_collection", "test_clock"))
            or (status == "canceled") != bool(end) or end > observed):
        coverage = "incomplete"
    if end > observed:
        end = ""
    if status == "canceled":
        # A previous scheduling instruction may be retained after cancellation.
        date = ""
    elif flag is True:
        boundary = period_end(obj)
        if not boundary or (date and boundary != date):
            coverage, date = "incomplete", ""
        else:
            date = boundary
    elif not date and obj.get("canceled_at") is not None:
        # A recorded cancellation request with no schedule or end needs review.
        coverage = "incomplete"
    if date and date < created:
        coverage = "incomplete"
    return observed, status, date, end, renewal, coverage, reversed_


def normalize(args):
    check(1 <= args.expected <= MAX_CASES and 0 <= args.subscriptions <= 1000000, "Counts outside supported limits.")
    as_of = utc(args.as_of)
    if args.demo:
        check(not (args.mode or args.key_file or args.page_log), "The pinned demo takes no key, page log or mode.")
        log_path = Path(__file__).resolve().parent / "demo" / "source" / "pages.csv"
        key, mode = b"public synthetic demonstration only", "demo"
    else:
        check(args.mode and args.key_file and args.page_log, "Supply --mode, --key-file and --page-log.")
        key = read(args.key_file, 32, private=True)
        check(len(key) == 32, "Key must contain exactly 32 random bytes. Use --init-key.")
        log_path, mode = args.page_log, args.mode
    sources, size = [], 0
    for path in (args.annotations, args.ledger, log_path, *args.pages):
        raw = read(path, MAX_FILE)
        size += len(raw)
        check(size <= MAX_BATCH, "Combined source data is too large.")
        sources.append(raw)
    if args.demo:
        digest = hashlib.sha256(b"\0".join(s.replace(b"\r\n", b"\n") for s in sources)).hexdigest()
        check(digest == DEMO_DIGEST and as_of == "2026-12-12T10:00:00Z", "Demo accepts only the bundled example and cutoff.")
    annotations, ids = prepare_annotations(sources[0], args.expected, as_of)
    reviewed = prepare_ledger(sources[1], ids, as_of)
    log = list(records(sources[2], PAGES, "Page log"))
    found = snapshots(sources[3:], log, mode, as_of, args.subscriptions, ids)
    promises, billing = [], []
    for case, sid, promised, action, effective in annotations:
        message = f"AdamLabs:v1:{mode}:{case}".encode("ascii")
        token = hmac.new(key, message, hashlib.sha256).hexdigest()
        promises.append((token, promised, action, effective))
        if sid in found:
            obj, observed = found[sid]
            billing.append((token, *billing_fields(obj, observed, reviewed.get(sid), promised, effective)))
    outputs = {"promises.csv": csv_file(PROMISE, promises), "billing.csv": csv_file(BILLING, billing)}
    report = {
        "format": 1, "mode": mode, "asOf": as_of, "expected": args.expected,
        "stripePages": len(log), "stripeSubscriptions": args.subscriptions,
        "billingRows": len(billing), "missingSnapshots": len(promises) - len(billing),
        "subscriptionsOutsideScope": args.subscriptions - len(found),
        "incompleteBillingRows": sum(row[-2] == "incomplete" for row in billing),
        "sha256": {name: hashlib.sha256(data).hexdigest() for name, data in outputs.items()},
    }
    outputs["receipt.json"] = (json.dumps(report, indent=2, sort_keys=True) + "\n").encode("ascii")
    return outputs, report


def main():
    parser = Parser(description=__doc__, allow_abbrev=False)
    for name in ("init-key", "key-file", "annotations", "ledger", "page-log", "out"):
        parser.add_argument("--" + name, type=Path)
    parser.add_argument("--pages", nargs="+", type=Path)
    parser.add_argument("--mode", choices=("live", "test"))
    parser.add_argument("--expected", type=int, help="Independent count of cancellation promises")
    parser.add_argument("--subscriptions", type=int, help="Independent subscription count for every Stripe page combined")
    parser.add_argument("--as-of", help="YYYY-MM-DDTHH:mm:ssZ")
    parser.add_argument("--demo", action="store_true", help="Pinned synthetic example only")
    args = parser.parse_args()
    if args.init_key:
        check(all(value is None or value is False for k, value in vars(args).items() if k != "init_key"),
              "Use --init-key by itself.")
        write_new(args.init_key, secrets.token_bytes(32))
        print("Created a private local key. Keep it separate from source and output files.")
        return
    check(all(v is not None for v in (args.pages, args.annotations, args.ledger, args.expected,
                                      args.subscriptions, args.as_of, args.out)), "Missing arguments. See docs/export-guide.md.")
    outputs, report = normalize(args)
    args.out.mkdir(mode=0o700, exist_ok=False)
    try:
        for name, data in outputs.items():  # Last file is a completion receipt.
            write_new(args.out / name, data)
    except BaseException:
        for name in outputs:
            (args.out / name).unlink(missing_ok=True)
        args.out.rmdir()
        raise
    print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except Invalid as exc:
        print("Invalid input.", exc, file=sys.stderr)
        sys.exit(2)
    except (OSError, ValueError, OverflowError, csv.Error, RecursionError):
        print("Conversion stopped. Check UTF-8, CSV, JSON, access rights and a new output directory.", file=sys.stderr)
        sys.exit(2)
