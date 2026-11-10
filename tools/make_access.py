#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["cryptography", "pyyaml"]
# ///
"""Encrypt a bot token under the committee passphrase (SPEC.md §10).

  uv run tools/make_access.py --token <pat> --passphrase <words> \\
      --cycle 2027 --expires 2027-04-30 --out access/lpo.json

PBKDF2-SHA256, 600,000 iterations, random 16-byte salt -> AES-256-GCM key;
random 12-byte IV. `--salt-hex` / `--iv-hex` fix those bytes for tests only.
"""

import argparse
import base64
import datetime
import json
import os
import secrets
import sys

from cryptography.exceptions import InvalidTag  # noqa: F401 (re-exported for callers)
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ITERATIONS = 600_000


def encrypt_token(token: str, passphrase: str, salt: bytes, iv: bytes) -> bytes:
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERATIONS
    )
    key = kdf.derive(passphrase.encode("utf-8"))
    return AESGCM(key).encrypt(iv, token.encode("utf-8"), None)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--token", required=True, help="bot fine-grained PAT to encrypt")
    ap.add_argument("--passphrase", required=True, help="committee passphrase (5+ words)")
    ap.add_argument("--cycle", required=True, help='committee cycle, e.g. "2027"')
    ap.add_argument("--expires", required=True, help="token expiry date YYYY-MM-DD")
    ap.add_argument("--out", required=True, help="where to write access/<set>.json")
    ap.add_argument("--salt-hex", default=None, help="test only: fixed 16-byte salt")
    ap.add_argument("--iv-hex", default=None, help="test only: fixed 12-byte IV")
    args = ap.parse_args(argv)

    datetime.date.fromisoformat(args.expires)  # fail fast on a bad date
    if len(args.passphrase.split()) < 5:
        print("make_access: passphrase needs at least five words", file=sys.stderr)
        return 1
    salt = bytes.fromhex(args.salt_hex) if args.salt_hex else secrets.token_bytes(16)
    iv = bytes.fromhex(args.iv_hex) if args.iv_hex else secrets.token_bytes(12)
    if len(salt) != 16 or len(iv) != 12:
        print("make_access: salt must be 16 B, iv 12 B", file=sys.stderr)
        return 1

    ct = encrypt_token(args.token, args.passphrase, salt, iv)
    doc = {
        "v": 1,
        "kdf": "PBKDF2-SHA256",
        "iter": ITERATIONS,
        "salt": base64.b64encode(salt).decode(),
        "iv": base64.b64encode(iv).decode(),
        "ct": base64.b64encode(ct).decode(),
        "cycle": args.cycle,
        "expires": args.expires,
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=2)
        f.write("\n")
    print(f"wrote {args.out} (cycle {args.cycle}, expires {args.expires})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
