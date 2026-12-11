#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# ///
"""Checks a release folder (app/scripts/release.mjs): npm/ (what `npx librecanon` is) and feed/ (what the updater reads) must hold the site,
the Worker and the setup command, and no committee data or anyone's instance ids (SPEC.md §15, §20). Usage: check_release.py <release folder>"""
import base64
import hashlib
import json
import re
import sys
from pathlib import Path

NPM_FILES = {"package.json", "setup.js", "schema.sql", "steps.json", "updater.js", "LICENSE", "README.md"}  # exactly these, nothing else
HEADERS = Path(__file__).resolve().parent.parent / "app/public/_headers"
# Operator ids and the fixture set's id must not travel in a release.
FORBIDDEN_TEXT = re.compile(r"ed2b40978e|cea11d64|a19e4d99|a206e06d|librecanon\.cloudflareaccess|\bbirthday-party\b", re.I)

def check_feed(feed: Path, version: str, headers: str) -> list[str]:
    """Problems with the update feed (<out>/feed, what the updater reads): release.json, every file it names, nothing else.
    `headers` is the source file app/public/_headers, not a built dist/_headers (a release no longer carries dist/), which release.json must carry verbatim."""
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
    for path in site:  # the snapshot fixture (app/public/data) must never ship: a deployed site reads /api/snapshot
        if path.startswith("/data/"):
            problems.append(f"feed site path {path!r} is under /data/")
    if release.get("v") != 1:
        problems.append(f"feed v is {release.get('v')!r}, not 1")
    if release.get("version") != version:
        problems.append(f"feed version {release.get('version')!r} differs from the package's {version!r}")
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
        problems.append("feed _headers differ from app/public/_headers")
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

def read_text(path: Path) -> str:
    return path.read_text("utf-8", "replace")


def main(folder: str) -> int:
    root = Path(folder)
    npm, feed = root / "npm", root / "feed"
    problems = []
    have = {p.name for p in npm.iterdir()} if npm.is_dir() else set()
    problems += [f"npm/{r} is missing" for r in sorted(NPM_FILES - have)]
    problems += [f"npm/{r} must not ship" for r in sorted(have - NPM_FILES)]
    for f in npm.glob("*") if npm.is_dir() else []:
        m = FORBIDDEN_TEXT.search(read_text(f)) if f.is_file() else None
        if m:
            problems.append(f"npm/{f.name} contains {m.group(0)!r}")
    # What `librecanon deploy` applies (steps.json) and marks (package.json) must be what the updater's feed lists, and the Worker must check for
    # the same ids, or an instance would be marked as having steps it never ran, or the health check would look for others.
    version = ""
    try:
        package = json.loads((npm / "package.json").read_text())
        engine = package.get("engine", {})
        version = engine.get("version") or ""
        steps = json.loads((npm / "steps.json").read_text())
        if [x["id"] for x in steps] != engine.get("steps"):
            problems.append("steps.json does not hold the steps package.json names")
        listed = json.loads((feed / "release.json").read_text())
        if steps != listed.get("steps") or engine.get("base") != listed.get("base"):
            problems.append("steps.json or the base in package.json differs from the feed's release.json")
        if package.get("bin") != {"librecanon": "setup.js"} or package.get("name") != "librecanon" or not package.get("engines", {}).get("node"):
            problems.append("package.json is not the librecanon package (name, bin, engines)")
        if (npm / "updater.js").read_bytes() != (feed / listed["updater"]["file"]).read_bytes():
            problems.append("npm/updater.js differs from the feed's updater")
        worker = read_text(feed / listed["app"]["file"])
        for id_ in (engine.get("base"), *(engine.get("steps") or [])):
            if f'"{id_}"' not in worker:
                problems.append(f"the feed's Worker does not check for {id_!r}")
        # The Worker's placeholder "0.0.0-local" is in the code by design; what must be there is the version baked in at build.
        if not version or f'"{version}"' not in worker:
            problems.append("the feed's Worker carries no engine version")
        else:
            # The page refuses every write unless it was built as the version the Worker reports (SPEC §15, stale tabs).
            pages = [p for path, e in listed["site"].items() if path.endswith(".js") for p in [feed / e["file"]]]
            if not any(re.search(f"[\"'`]{re.escape(version)}[\"'`]", base64.b64decode(p.read_bytes()).decode("utf-8", "replace")) for p in pages):
                problems.append(f"the site in the feed was not built as engine {version}")
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        problems.append("npm/package.json, npm/steps.json, the feed's release.json or its Worker is unreadable")
    headers = HEADERS.read_text("utf-8") if HEADERS.is_file() else ""
    problems += check_feed(feed, version, headers)
    for p in problems:
        print("release:", p, file=sys.stderr)
    print("release: ok" if not problems else f"release: {len(problems)} problem(s)")
    return 1 if problems else 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
