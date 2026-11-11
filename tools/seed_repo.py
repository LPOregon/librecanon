#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
"""Seed a dev/test instance repo with one pull request per proposal of a seed file (SPEC.md §12, §15).

    GH_TOKEN=... uv run tools/seed_repo.py seed/lpo-2027.yml texts/lpo --repo LPOregon/librecanon-sandbox [--apply]

Without --apply it only reads and reports what it would create. It refuses unless the repo is
private, its librecanon.yml on main says `dev: true` and lists the set, and its main texts are
identical to the local set folder, so it cannot write into a real committee's repo. For each
proposal it creates the branch `<branch_prefix>p/<id>-<slug>` from main, commits every document
the proposal changes, opens the PR (§5 body) and adds the default status label. A proposal whose
branch already exists is skipped, so a rerun resumes. Proposals with `parent:` are not supported.

The token comes from the environment and is never printed; errors name the status and the path.
"""

import argparse
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import yaml

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_snapshot_local as local  # noqa: E402
import check_seed as ref  # noqa: E402

API = "https://api.github.com"
PACE = 1.5  # seconds between writes, under GitHub's 80 content-creating requests a minute
RETRY_STATUSES = {502, 503, 504}
MAX_RETRIES = 3


class Gh:
    def __init__(self, token, repo):
        self.token = token
        self.repo = repo

    def call(self, method, path, body=None, raw=False, missing_ok=False):
        url = f"{API}/repos/{self.repo}{path}"
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": f"Bearer {self.token}",
            "Accept": "application/vnd.github.raw+json" if raw else "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "librecanon-seed",
        })
        for attempt in range(MAX_RETRIES + 1):
            try:
                with urllib.request.urlopen(req, timeout=30) as res:
                    text = res.read().decode("utf-8")
                return text if raw else (json.loads(text) if text else None)
            except urllib.error.HTTPError as e:
                if e.code == 404 and missing_ok:
                    return None
                if e.code in RETRY_STATUSES and attempt < MAX_RETRIES:
                    time.sleep(2 ** attempt)  # 1 s, 2 s, 4 s: GitHub answering "try again"
                    continue
                sys.exit(f"GitHub answered {e.code} for {method} {path.split('?')[0]}")


def slugify(title):
    s = "".join(c if c.isalnum() and c.isascii() else "-" for c in title.lower())
    s = "-".join(part for part in s.split("-") if part)
    return s[:60].strip("-") or "proposal"


def build_body(meta, sections):
    """SPEC.md §5 PR body: the versioned `<!-- proposal` marker, then one `##` section per heading."""
    head = "<!-- proposal\n" + yaml.safe_dump(meta, sort_keys=False, allow_unicode=True).rstrip() + "\n-->"
    body = "\n\n".join(f"## {s['heading']}\n{s['text']}" for s in sections)
    return f"{head}\n\n{body}\n"


def meta_for(p, set_id, cycle):
    meta = {"v": 1, "id": str(p["id"]), "set": set_id, "cycle": cycle}
    if p.get("proposer"):
        meta["proposer"] = p["proposer"]
    if p.get("alternatives"):
        meta["alternatives"] = [str(a) for a in p["alternatives"]]
    if p.get("blanks"):
        meta["blanks"] = p["blanks"]
    for key in ("report_number", "origin"):
        if p.get(key):
            meta[key] = str(p[key])
    if p.get("minority_report"):
        meta["minority_report"] = p["minority_report"]
    return meta


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("seed")
    ap.add_argument("set_dir")
    ap.add_argument("--repo", required=True, help="owner/name of the dev instance repo")
    ap.add_argument("--apply", action="store_true", help="write; without it, only report")
    a = ap.parse_args()
    token = os.environ.get("GH_TOKEN")
    if not token:
        sys.exit("GH_TOKEN is not set")
    gh = Gh(token, a.repo)

    info = gh.call("GET", "")
    if not info.get("private"):
        sys.exit(f"{a.repo} is not private: refusing (seed data is unpublished committee work)")
    inst = yaml.safe_load(gh.call("GET", "/contents/librecanon.yml?ref=main", raw=True, missing_ok=True) or "") or {}
    if inst.get("dev") is not True:
        sys.exit(f"{a.repo}: librecanon.yml on main does not say `dev: true`: refusing")

    seed = yaml.safe_load(open(a.seed, encoding="utf-8"))
    config = yaml.safe_load(open(os.path.join(a.set_dir, "config.yml"), encoding="utf-8"))
    set_id = seed["set"]
    if set_id not in (inst.get("sets") or []):
        sys.exit(f"{a.repo}: librecanon.yml does not list the set {set_id!r}")
    docs = ref.load_set(a.set_dir)
    base = {d["id"]: d["text"] for d in docs}
    for d in docs:
        remote = gh.call("GET", f"/contents/texts/{set_id}/{d['file']}?ref=main", raw=True, missing_ok=True)
        if remote != d["text"]:
            sys.exit(f"{a.repo}: texts/{set_id}/{d['file']} on main differs from {a.set_dir}: refusing")

    prefix = config.get("branch_prefix", f"{set_id}/")
    cycle = str(config.get("cycle", ""))
    status = local.default_status(config)
    main_sha = gh.call("GET", "/git/ref/heads/main")["object"]["sha"]
    made = skipped = 0
    for p in seed["proposals"]:
        if "parent" in p:
            sys.exit(f"#{p['id']}: proposals with a parent are not supported")
        full = ref.apply_proposal(base, p["edits"])
        problems = [m for d in full for m in ref.input_problems(full[d].splitlines())]
        if problems:
            sys.exit(f"#{p['id']}: {problems}")
        changed = [d for d in docs if full[d["id"]] != base[d["id"]]]
        branch = f"{prefix}p/{p['id']}-{slugify(p['title'])}"
        quoted = urllib.parse.quote(branch, safe="/")
        if gh.call("GET", f"/git/ref/heads/{quoted}", missing_ok=True) is not None:
            print(f"skip #{p['id']}: {branch} exists")
            skipped += 1
            continue
        if not a.apply:
            print(f"would create #{p['id']}: {branch} ({', '.join(d['id'] for d in changed) or 'no changes'})")
            continue
        gh.call("POST", "/git/refs", {"ref": f"refs/heads/{branch}", "sha": main_sha})
        for d in changed:
            time.sleep(PACE)
            path = f"texts/{set_id}/{d['file']}"
            cur = gh.call("GET", f"/contents/{path}?ref={quoted}")
            gh.call("PUT", f"/contents/{path}", {
                "message": f"#{p['id']} {p['title']} — proposed by Seed import via LibreCanon",
                "content": base64.b64encode(full[d["id"]].encode("utf-8")).decode("ascii"),
                "branch": branch, "sha": cur["sha"],
            })
        time.sleep(PACE)
        pr = gh.call("POST", "/pulls", {
            "title": f"#{p['id']} {p['title']}", "head": branch, "base": "main",
            "body": build_body(meta_for(p, set_id, cycle), local.body_of(p, config.get("template", []))),
        })
        gh.call("POST", f"/issues/{pr['number']}/labels", {"labels": [f"status:{status}"]})
        print(f"created #{p['id']}: PR {pr['number']} {branch}")
        made += 1
        time.sleep(PACE)
    print(f"{'created' if a.apply else 'would create'} {made if a.apply else len(seed['proposals']) - skipped}, skipped {skipped}")


if __name__ == "__main__":
    main()
