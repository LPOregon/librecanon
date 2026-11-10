#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
"""Self-check for --redact-authors: a redacted snapshot carries no structured
names, while the default build is unchanged.

  uv run tools/test_redact.py
"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_snapshot_local as gen

REPO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SETS = [
    ("seed/lpo-2027.yml", "texts/lpo"),
    ("seed/lp-national-2026-test.yml", "texts/lp-national"),
]
KNOWN_NAMES = ["Morey Straus", "seed import"]


def build(redact):
    sets = [
        gen.build_set(os.path.join(REPO, seed), os.path.join(REPO, d), redact)
        for seed, d in SETS
    ]
    return {"v": 1, "sets": sets}


def test_default_keeps_names():
    snap = json.dumps(build(False))
    assert '"proposer": "Morey Straus"' in snap, "default build must keep the seed proposer"
    assert '"name": "seed import"' in snap, "default build must keep the seed author"


def test_redacted_has_no_structured_names():
    snap = json.dumps(build(True))
    for name in KNOWN_NAMES:
        assert name not in snap, f"redacted snapshot leaks {name!r}"
    for s in build(True)["sets"]:
        for p in s["proposals"]:
            assert "proposer" not in p, f"#{p['id']} keeps proposer"
            assert p["author"] == {"name": "Committee member", "verified": False}, p["author"]
            for signer in (p.get("minorityReport") or {}).get("signers", []):
                assert signer == "Committee member", signer


if __name__ == "__main__":
    test_default_keeps_names()
    print("ok default build keeps names")
    test_redacted_has_no_structured_names()
    print("ok redacted build carries no structured names")
