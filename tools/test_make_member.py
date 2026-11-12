#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
"""Self-check: the Python fingerprint equals the Worker's (core/members.ts) and the entry parses.

  uv run tools/test_make_member.py
"""
import os
import subprocess
import sys

import yaml

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_member as m

# Computed by Node's createHmac, the oracle members.test.ts uses.
NODE = subprocess.run(
    ["node", "-e", "console.log(require('crypto').createHmac('sha256','k1').update('jane@example.org').digest('hex'))"],
    capture_output=True, text=True, check=True,
).stdout.strip()


def test_fingerprint_matches_the_worker():
    assert m.fingerprint("  Jane@Example.ORG ", "k1") == NODE
    assert m.fingerprint("jane@example.org", "k2") != NODE


def test_entry_parses_as_the_members_file_expects():
    text = "v: 1\nmembers:\n" + m.entry("Jane \"JD\" O'Doe", NODE, True, {"lpo": "chair", "lp-national": "member"})
    (got,) = yaml.safe_load(text)["members"]
    assert got == {"name": "Jane \"JD\" O'Doe", "id": NODE, "admin": True, "roles": {"lpo": "chair", "lp-national": "member"}}


def test_unsafe_names_are_refused():
    for bad in ["<b>x</b>", "a\nb", " pad", "", "x" * 101]:
        try:
            m.entry(bad, NODE, False, {})
        except SystemExit:
            continue
        raise AssertionError(bad)


if __name__ == "__main__":
    for t in (test_fingerprint_matches_the_worker, test_entry_parses_as_the_members_file_expects, test_unsafe_names_are_refused):
        t()
        print("ok", t.__name__)
