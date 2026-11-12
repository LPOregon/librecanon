#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Self-check for the App manifest and the setup page.

  uv run tools/test_create_github_app.py
"""
import html
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import create_github_app as g

R = "http://127.0.0.1:8765/callback"


def test_manifest_is_least_privilege():
    m = g.manifest("LibreCanon X", "https://librecanon.example.org", R)
    assert m["default_permissions"] == {"contents": "write", "pull_requests": "write", "issues": "write", "metadata": "read"}
    assert m["default_events"] == [] and m["public"] is False
    assert "hook_attributes" not in m, "no webhook"
    assert m["url"] == "https://librecanon.example.org" and m["redirect_url"] == R


def test_manifest_refuses_bad_input():
    for name, url in [("", "https://x.org"), ("n" * 35, "https://x.org"), ("ok", "http://x.org")]:
        try:
            g.manifest(name, url, R)
        except SystemExit:
            continue
        raise AssertionError((name, url))


def test_form_page_carries_the_manifest_intact():
    m = g.manifest('Quote " & <x>', "https://x.org", R)
    page = g.form_page("LPOregon", True, m, "st4te")
    assert 'action="https://github.com/organizations/LPOregon/settings/apps/new?state=st4te"' in page
    value = html.unescape(re.search(r'name="manifest" value="([^"]*)"', page).group(1))
    assert json.loads(value) == m
    assert "https://github.com/settings/apps/new?state=" in g.form_page("me", False, m, "s")


if __name__ == "__main__":
    for t in (test_manifest_is_least_privilege, test_manifest_refuses_bad_input, test_form_page_carries_the_manifest_intact):
        t()
        print("ok", t.__name__)
