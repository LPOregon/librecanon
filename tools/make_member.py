#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Print a members.yml entry for one person (SPEC.md §10, Members and roles; §15 Instance setup step 5).

    uv run tools/make_member.py --name "Jane Doe" --admin --role lpo=chair
    uv run tools/make_member.py --name "Sam Lee" --role lpo=member --role lp-national=alternate

Asks for the email (shown) and the fingerprint key (hidden), so neither is in the shell history.
Prints one entry for the `members:` list; the email is not printed. The key must be the one
stored as the Worker secret FINGERPRINT_KEY. Same fingerprint as core/members.ts: HMAC-SHA-256 of the
trimmed, lower-cased email, hex.
"""
import argparse
import getpass
import hashlib
import hmac
import json
import re


def fingerprint(email: str, key: str) -> str:
    if not key:
        raise SystemExit("the key is empty")
    return hmac.new(key.encode(), email.strip().lower().encode(), hashlib.sha256).hexdigest()


def safe_name(s: str) -> bool:  # mirrors isSafeName in core/marker.ts
    return s == s.strip() and 1 <= len(s) <= 100 and not re.search(r"[<>]|[\x00-\x1f\x7f-\x9f  ]", s)


def entry(name: str, fp: str, admin: bool, roles: dict) -> str:
    if not safe_name(name):
        raise SystemExit("unusable name: 1 to 100 characters, no < or >, no line breaks, no leading or trailing space")
    roles_s = ", ".join(f"{s}: {r}" for s, r in roles.items())
    return f"  - {{ name: {json.dumps(name, ensure_ascii=False)}, id: {fp}, {'admin: true, ' if admin else ''}roles: {{ {roles_s} }} }}"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--name", required=True)
    ap.add_argument("--admin", action="store_true")
    ap.add_argument("--role", action="append", default=[], metavar="SET=ROLE")
    a = ap.parse_args()
    roles = {}
    for r in a.role:
        s, _, v = r.partition("=")
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", s) or v not in ("alternate", "nonvoting", "member", "chair"):
            raise SystemExit(f"bad --role {r!r}: use SET=alternate|nonvoting|member|chair")
        roles[s] = v
    email = input("Email: ")  # shown, so a typo is visible; only the key is hidden
    print(entry(a.name, fingerprint(email, getpass.getpass("Fingerprint key: ")), a.admin, roles))


if __name__ == "__main__":
    main()
