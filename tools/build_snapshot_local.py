#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
"""Build a local snapshot.json for the M1 read-only app.

Reuses tools/check_seed.py (load_set, apply_proposal, edits_of, input_problems);
the TypeScript merge must still match fixtures/lpo-2027/combos.json exactly.

Local-only defaults (a later GitHub-API reader fills the rest behind the same
TS type): `number` = seed order (1-based, no PRs exist); `url` = ""; `state` =
"open"; `merged` = false; `author` = {name: "seed import", verified: false};
`status` = the proposal kind's `default` from config; `statusHistory` = [];
`comments` = []; no `behind`; `baseRef` = "main"; `headRef` =
`branch_prefix` + "p/<id>" (no slug exists locally); `headSha` = sha1 of the
proposal's full text (docs concatenated); `body` = seed
justification/problems/notes (or problem/solution/benefit/proviso) mapped
through the set template headings, only non-empty sections emitted;
`alternatives`/`blanks`/`proposer`/`report_number`/`origin`/`minority_report`
passed through when present; `updatedAt` = generatedAt.

`generatedAt` is the newest mtime of the input files (not wall-clock) so
reruns are byte-identical.
"""

import argparse
import hashlib
import json
import os
import sys
import subprocess

import yaml

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_seed as ref


def sha1(text):
    return hashlib.sha1(text.encode("utf-8")).hexdigest()


def engine_version():
    try:
        return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=os.path.dirname(__file__), text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.CalledProcessError):
        if os.environ.get("CI"):
            raise ValueError("Cannot determine engine revision for the build") from None
        return "0.0.0-local"


def body_of(proposal, template):
    """Seed body fields mapped through the set template headings."""
    out = []
    for entry in template:
        heading = entry["heading"]
        keys = [heading.lower()]
        if entry.get("role") == "rationale" and "justification" not in keys:
            keys.append("justification")
        for key in keys:
            text = proposal.get(key)
            if text:
                out.append({"heading": heading, "text": str(text).strip()})
                break
    return out


def default_status(config):
    for s in config.get("statuses", []):
        if "proposal" in s.get("applies_to", []) and s.get("default"):
            return s["id"]
    raise ValueError("no default proposal status in config")


def build_set(seed_path, set_dir, redact_authors=False):
    with open(seed_path, encoding="utf-8") as f:
        seed = yaml.safe_load(f)
    path = os.path.join(set_dir, "config.yml")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    try:
        config = yaml.safe_load(text)
    except yaml.YAMLError:
        raise ValueError(f"{path}: unreadable") from None
    ref.validate_set_config_version(config, path)
    if config.get("v", 1) != ref.CONFIG_FORMAT_V:
        raise ValueError(f"{path}: migrate config to v{ref.CONFIG_FORMAT_V} before building")
    docs = ref.load_set(set_dir)
    base = {d["id"]: d["text"] for d in docs}
    base_lines = {d["id"]: d["text"].splitlines() for d in docs}
    status = default_status(config)
    proposals = []
    for n, p in enumerate(seed["proposals"], 1):
        if "parent" in p:
            sys.exit(f"local gen: no proposal parents in seed #{p['id']}")
        full = ref.apply_proposal(base, p["edits"])
        full_lines = {d: full[d].splitlines() for d in full}
        bad = [m for d in full for m in ref.input_problems(full[d].splitlines())]
        if bad:
            sys.exit(f"FAIL #{p['id']}: {bad}")
        edits = {d["id"]: ref.edits_of(base_lines[d["id"]], full_lines[d["id"]])
                 for d in docs if full_lines[d["id"]] != base_lines[d["id"]]}
        head_sha = sha1("".join(full[d] for d in sorted(full)))
        prefix = config.get("branch_prefix", "")
        prop = {
            "id": str(p["id"]), "title": p["title"], "number": n, "url": "",
            "state": "open", "merged": False,
            "author": {"name": "Committee member" if redact_authors else "seed import", "verified": False},
            "cycle": str(config.get("cycle", "")),
            "labels": [],
            "status": status, "statusHistory": [],
            "baseRef": "main", "headRef": f"{prefix}p/{p['id']}", "headSha": head_sha,
            "depth": 0, "alternatives": [str(a) for a in p.get("alternatives", [])],
            "blanks": p.get("blanks", {}),
            "body": body_of(p, config.get("template", [])),
            "edits": edits,
            "comments": [],
        }
        if p.get("proposer") and not redact_authors:
            prop["proposer"] = p["proposer"]
        if p.get("report_number"):
            prop["reportNumber"] = str(p["report_number"])
        if p.get("origin"):
            prop["origin"] = p["origin"]
        if p.get("minority_report"):
            # A seed declares only (SPEC §5): no declarer, and every signature is made in the app. The Worker also serves
            # `declaredAt` (the import's time), which this oracle cannot know: a comparison of minority reports must drop it.
            prop["minorityReport"] = {"for": str(p["minority_report"]["for"]), "signers": []}
        proposals.append(prop)
        print(f"ok #{p['id']}")
    return {
        "id": seed["set"],
        "config": config,
        "documents": [{"id": d["id"], "base": {"sha": sha1(d["text"]), "text": d["text"]}}
                      for d in docs],
        "proposals": proposals,
        "skipped": [],
        "editions": [],
    }


def input_mtime(paths, set_dirs):
    mtimes = [os.path.getmtime(p) for p in paths]
    for d in set_dirs:
        for name in os.listdir(d):
            mtimes.append(os.path.getmtime(os.path.join(d, name)))
    return max(mtimes)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("inputs", nargs="+", help="seed/set_dir pairs")
    ap.add_argument("--out", required=True)
    ap.add_argument("--redact-authors", action="store_true",
                    help="replace structured names (author, proposer, signers) with 'Committee member'")
    a = ap.parse_args()
    if len(a.inputs) % 2:
        sys.exit("seed and set_dir arguments must pair up")
    pairs = list(zip(a.inputs[::2], a.inputs[1::2]))
    from datetime import datetime, timezone
    generated_at = datetime.fromtimestamp(
        input_mtime([s for s, _ in pairs], [d for _, d in pairs]),
        timezone.utc).isoformat().replace("+00:00", "Z")
    sets = [build_set(seed, set_dir, a.redact_authors) for seed, set_dir in pairs]
    for s in sets:
        for prop in s["proposals"]:
            prop["updatedAt"] = generated_at
    snap = {"v": 2, "generatedAt": generated_at,
            "repo": {"owner": "local", "name": "librecanon"},
            "access": "personal-token", "sets": sets}
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(snap, f, indent=1, ensure_ascii=False)
        f.write("\n")
    with open(os.path.join(os.path.dirname(a.out), "version.json"), "w", encoding="utf-8") as f:
        json.dump({"engine": engine_version(), "formats": {"snapshot": 2, "config": ref.CONFIG_FORMAT_V}}, f, indent=1)
        f.write("\n")
    print(f"snapshot written to {a.out}")


if __name__ == "__main__":
    main()
