#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# ///
"""Checks a release archive (app/scripts/release.mjs): what an organization deploys must hold the site, the Worker and the setup tool,
and no committee data or anyone's instance ids (SPEC.md §15, §20). Usage: check_release.py <archive.tar.gz>"""
import base64
import hashlib
import json
import re
import sys
import tarfile
import tempfile
from pathlib import Path

REQUIRED = ["package.json", "package-lock.json", "dist/index.html", "dist/_headers", "worker/index.js", "updater/index.js", "schema.sql", "steps.json", "add-member.js", "setup_instance.py", "SETUP.md"]
FORBIDDEN_DIRS = ("texts", "seed", "fixtures", "data", "dist/data")
# Operator ids and the fixture set's id must not travel in a release.
FORBIDDEN_TEXT = re.compile(r"ed2b40978e|cea11d64|a19e4d99|a206e06d|librecanon\.cloudflareaccess|\bbirthday-party\b", re.I)

def check_feed(feed: Path, version: str, headers: str) -> list[str]:
    """Problems with the update feed (<out>/feed, what the updater reads): release.json, every file it names, nothing else.
    `headers` is the archive's dist/_headers text, which release.json must carry verbatim."""
    listing = feed / "release.json"
    if not listing.is_file():
        return ["feed/release.json is missing"]
    try:
        release = json.loads(listing.read_text())
        site = release["site"]
        named = [release["app"], release["updater"], *site.values()]
        feed_headers = release["app"]["metadata"]["assets"]["config"]["_headers"]
        for entry in site.values():
            if entry["file"] != f"site-{entry['hash']}.b64":
                return [f"feed site file {entry['file']!r} is not named after its hash"]
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        return [f"feed/release.json is malformed ({type(e).__name__}: {e})"]
    problems = []
    if release.get("v") != 1:
        problems.append(f"feed v is {release.get('v')!r}, not 1")
    if release.get("version") != version:
        problems.append(f"feed version {release.get('version')!r} differs from the archive's {version!r}")
    for entry in named:
        f = feed / entry["file"]
        if not f.is_file():
            problems.append(f"feed/{entry['file']} is missing")
        elif hashlib.sha256(f.read_bytes()).hexdigest() != entry["sha256"]:
            problems.append(f"feed/{entry['file']} does not match its sha256")
    for f in sorted(feed.iterdir()):
        if f.name != "release.json" and f.name not in {e["file"] for e in named}:
            problems.append(f"feed/{f.name} is not named in release.json")
    if feed_headers != headers:
        problems.append("feed _headers differ from dist/_headers")
    for f in feed.iterdir():
        if f.is_file():
            data = f.read_bytes()
            try:
                text = base64.b64decode(data, validate=True).decode("utf-8", "replace") if f.name.startswith("site-") and f.suffix == ".b64" else data.decode("utf-8", "replace")
            except ValueError:  # binascii.Error
                problems.append(f"feed/{f.name} is not valid base64")
                continue
            m = FORBIDDEN_TEXT.search(text)
            if m:
                problems.append(f"feed/{f.name} contains {m.group(0)!r}")
    return problems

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
        # What `setup_instance.py deploy` applies (steps.json) and marks (package.json) must be what the updater's feed lists, and the Worker must
        # check for the same ids, or an instance would be marked as having steps it never ran, or the health check would look for others.
        try:
            engine = json.loads((root / "package.json").read_text()).get("engine", {})
            steps = json.loads((root / "steps.json").read_text())
            if [x["id"] for x in steps] != engine.get("steps"):
                problems.append("steps.json does not hold the steps package.json names")
            listed = json.loads((Path(archive).parent / "feed/release.json").read_text())
            if steps != listed.get("steps") or engine.get("base") != listed.get("base"):
                problems.append("steps.json or the base in package.json differs from the feed's release.json")
            worker = (root / "worker/index.js").read_text()
            for id_ in (engine.get("base"), *(engine.get("steps") or [])):
                if f'"{id_}"' not in worker:
                    problems.append(f"worker/index.js does not check for {id_!r}")
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            problems.append("steps.json, package.json, worker/index.js or the feed's release.json is unreadable")
        # The Worker's placeholder "0.0.0-local" is in the code by design; what must be there is the version baked in at build.
        version = json.loads((root / "package.json").read_text()).get("engine", {}).get("version")
        if not version or f'"{version}"' not in (root / "worker/index.js").read_text():
            problems.append("worker/index.js carries no engine version")
        # The page refuses every write unless it was built as the version the Worker reports (SPEC §15, stale tabs).
        elif not any(re.search(f"[\"'`]{re.escape(version)}[\"'`]", f.read_text("utf-8", "replace")) for f in (root / "dist/assets").glob("*.js")):
            problems.append(f"the site in dist/ was not built as engine {version}")
        headers = (root / "dist/_headers").read_text("utf-8") if (root / "dist/_headers").is_file() else ""  # a missing file is already a problem above
        problems += check_feed(Path(archive).parent / "feed", version or "", headers)
    for p in problems:
        print("release:", p, file=sys.stderr)
    print("release: ok" if not problems else f"release: {len(problems)} problem(s)")
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
