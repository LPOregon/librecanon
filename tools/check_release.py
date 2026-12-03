#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# ///
"""Checks a release archive (app/scripts/release.mjs): what an organization deploys must hold the site, the Worker and the setup tool,
and no committee data or anyone's instance ids (SPEC.md §15, §20). Usage: check_release.py <archive.tar.gz>"""
import json
import re
import sys
import tarfile
import tempfile
from pathlib import Path

REQUIRED = ["package.json", "package-lock.json", "dist/index.html", "dist/_headers", "worker/index.js", "schema.sql", "add-member.js", "setup_instance.py", "SETUP.md"]
FORBIDDEN_DIRS = ("texts", "seed", "fixtures", "data", "dist/data")
# Operator ids and the unpublished committee's name must not travel in a release.
FORBIDDEN_TEXT = re.compile(r"ed2b40978e|cea11d64|a19e4d99|a206e06d|librecanon\.cloudflareaccess|\blpo\b|lporegon", re.I)

def main(archive: str) -> int:
    with tempfile.TemporaryDirectory() as d, tarfile.open(archive) as tar:
        tar.extractall(d, filter="data")
        (root,) = [p for p in Path(d).iterdir() if p.is_dir()]
        problems = [f"missing {r}" for r in REQUIRED if not (root / r).exists()]
        problems += [f"{x} must not ship" for x in FORBIDDEN_DIRS if (root / x).exists()]
        for f in root.rglob("*"):
            if f.is_file():
                text = f.read_text("utf-8", "replace")
                if f.name == "package-lock.json":  # base64 hashes can spell anything between a "+" and a "/"
                    text = re.sub(r'"integrity": "[^"]*"', "", text)
                m = FORBIDDEN_TEXT.search(text)
                if m:
                    problems.append(f"{f.relative_to(root)} contains {m.group(0)!r}")
        # The Worker's placeholder "0.0.0-local" is in the code by design; what must be there is the version baked in at build.
        version = json.loads((root / "package.json").read_text()).get("engine", {}).get("version")
        if not version or f'"{version}"' not in (root / "worker/index.js").read_text():
            problems.append("worker/index.js carries no engine version")
        # The page refuses every write unless it was built as the version the Worker reports (SPEC §15, stale tabs).
        elif not any(re.search(f"[\"'`]{re.escape(version)}[\"'`]", f.read_text("utf-8", "replace")) for f in (root / "dist/assets").glob("*.js")):
            problems.append(f"the site in dist/ was not built as engine {version}")
    for p in problems:
        print("release:", p, file=sys.stderr)
    print("release: ok" if not problems else f"release: {len(problems)} problem(s)")
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
