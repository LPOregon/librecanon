#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Parity check (SPEC.md §7, "The reader"): compare two snapshots proposal by proposal.

    uv run tools/compare_snapshots.py seed-built.json api-built.json

Both files are snapshot.json (one from tools/build_snapshot_local.py, one from the reader). For
every set present in both, every proposal id must be present in both with equal `edits`, title,
alternatives, blanks, body, cycle, report number, origin and minority report. Fields that
legitimately differ (number, url, author, headRef, headSha, timestamps, statusHistory) are not
compared. Exits 1 and lists every difference otherwise.
"""
import json
import sys

KEYS = ["title", "edits", "alternatives", "blanks", "body", "cycle", "reportNumber", "origin", "minorityReport", "status"]


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    a, b = (json.load(open(p, encoding="utf-8")) for p in sys.argv[1:])
    sets_a = {s["id"]: s for s in a["sets"]}
    sets_b = {s["id"]: s for s in b["sets"]}
    shared = sorted(set(sets_a) & set(sets_b))
    if not shared:
        sys.exit("no set appears in both snapshots")
    diffs, checked = [], 0
    for sid in shared:
        pa = {p["id"]: p for p in sets_a[sid]["proposals"]}
        pb = {p["id"]: p for p in sets_b[sid]["proposals"]}
        for pid in sorted(set(pa) | set(pb)):
            if pid not in pa or pid not in pb:
                diffs.append(f"{sid} #{pid}: only in {'second' if pid not in pa else 'first'}")
                continue
            checked += 1
            for k in KEYS:
                if pa[pid].get(k) != pb[pid].get(k):
                    diffs.append(f"{sid} #{pid}: {k} differs\n    first:  {json.dumps(pa[pid].get(k))[:300]}\n    second: {json.dumps(pb[pid].get(k))[:300]}")
        for d in sets_a[sid]["documents"]:
            other = next((x for x in sets_b[sid]["documents"] if x["id"] == d["id"]), None)
            if other is None or other["base"]["text"] != d["base"]["text"]:
                diffs.append(f"{sid} document {d['id']}: base text differs or is missing")
    for d in diffs:
        print(d)
    print(f"compared {checked} proposals in {len(shared)} set(s): {'IDENTICAL' if not diffs else str(len(diffs)) + ' difference(s)'}")
    sys.exit(1 if diffs else 0)


main()
