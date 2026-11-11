#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
"""Exercise the reader on a seeded dev instance (SPEC.md §7, §13): amendments, behind, comments.

    GH_TOKEN=... uv run tools/exercise_sandbox.py setup  --repo LPOregon/librecanon-sandbox [--apply]
    uv run tools/exercise_sandbox.py verify snapshot.json

`setup` needs the LPO set seeded (tools/seed_repo.py). On proposal #2's branch it creates three
amendments (#2.a1, #2.a2, #2.a3, each one sentence), then commits to #2's branch one change that
leaves a1 rebasable, collides with a2 and duplicates a3, so the amendments end up behind their
parent as rebased, conflict and empty. It also posts a comment and a status marker on #2's PR.
It has the same guards as seed_repo.py (private repo, `dev: true`) and only reports without
--apply; a rerun skips what exists.

`verify` takes a snapshot built by the reader and compares it with the Python reference
(`rebase()` in check_seed.py): the behind result, the parent, the depth and the edits.
"""

import argparse
import base64
import json
import os
import sys
import time
import urllib.parse

import yaml

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_seed as ref  # noqa: E402
import seed_repo as sr  # noqa: E402

SET, PARENT_ID = "lpo", "2"
PARENT_BRANCH = "lpo/p/2-allow-electronic-meetings"
DOC = "bylaws"
A1 = ("There shall be three classes of membership: Registered, Regular, and Honorary Lifetime.",
      "There shall be three classes of membership: Registered, Regular and Honorary Lifetime.")
A2 = ("for the previous fiscal year.", "for the prior fiscal year.")
SPECIAL = ("Special Meetings of the Executive Committee may be called by the Chairperson, and shall be called upon",
           "Special Meetings of the Executive Committee may be called by the Chairperson and shall be called upon")
A3 = SPECIAL
# One commit on the parent: elsewhere (a1 rebases), the same sentence as a2 differently (conflict),
# and exactly what a3 does (empty).
MOVE = [("hereinafter referred to as the LPO.", "hereinafter called the LPO."), ("for the previous fiscal year.", "for the last fiscal year."), SPECIAL]
AMENDMENTS = {"2.a1": ([A1], "rebased"), "2.a2": ([A2], "conflict"), "2.a3": ([A3], "empty")}


def replace_once(text, find, rep):
    if text.count(find) != 1:
        sys.exit(f"expected exactly one occurrence of {find[:60]!r}, found {text.count(find)}")
    return text.replace(find, rep)


def apply_pairs(text, pairs):
    for f, r in pairs:
        text = replace_once(text, f, r)
    return text


def local_texts(set_dir, seed_path):
    """The base text and the parent (#2) text as the seed defines it, from the local files."""
    docs = ref.load_set(set_dir)
    base = {d["id"]: d["text"] for d in docs}
    seed = yaml.safe_load(open(seed_path, encoding="utf-8"))
    p = next(p for p in seed["proposals"] if str(p["id"]) == PARENT_ID)
    return base[DOC], ref.apply_proposal(base, p["edits"])[DOC]


def setup(a):
    token = os.environ.get("GH_TOKEN")
    if not token:
        sys.exit("GH_TOKEN is not set")
    gh = sr.Gh(token, a.repo)
    if not gh.call("GET", "").get("private"):
        sys.exit(f"{a.repo} is not private: refusing")
    inst = yaml.safe_load(gh.call("GET", "/contents/librecanon.yml?ref=main", raw=True, missing_ok=True) or "") or {}
    if inst.get("dev") is not True or SET not in (inst.get("sets") or []):
        sys.exit(f"{a.repo}: librecanon.yml must say `dev: true` and list {SET!r}")
    cfg = yaml.safe_load(open(os.path.join(a.set_dir, "config.yml"), encoding="utf-8"))
    file = next(d["file"] for d in cfg["documents"] if d["id"] == DOC)
    path = f"texts/{SET}/{file}"
    q = lambda b: urllib.parse.quote(b, safe="/")  # noqa: E731
    parent_ref = gh.call("GET", f"/git/ref/heads/{q(PARENT_BRANCH)}", missing_ok=True)
    if parent_ref is None:
        sys.exit(f"{PARENT_BRANCH} does not exist: seed the LPO set first")
    head0 = parent_ref["object"]["sha"]
    text0 = gh.call("GET", f"/contents/{path}?ref={q(PARENT_BRANCH)}", raw=True)
    cycle = str(cfg.get("cycle", ""))
    moved = MOVE[0][1] in text0  # the parent has already moved on a previous run
    prefix = cfg.get("branch_prefix", f"{SET}/")
    plan = []
    for aid, (pairs, _) in AMENDMENTS.items():
        branch = f"{prefix}p/{aid}-test"
        exists = gh.call("GET", f"/git/ref/heads/{q(branch)}", missing_ok=True) is not None
        plan.append((aid, pairs, branch, exists))
        if not exists:
            if moved:
                sys.exit(f"#{aid} is missing but the parent has already moved: new amendments would start from the moved text")
            apply_pairs(text0, pairs)  # every sentence must occur exactly once, or stop before writing
    for aid, pairs, branch, exists in plan:
        print(f"{'skip' if exists else 'would create' if not a.apply else 'create'} #{aid}: {branch} on {PARENT_BRANCH}")
    print(f"{'skip' if moved else 'would commit' if not a.apply else 'commit'} to {PARENT_BRANCH}: the parent's move (a1 rebases, a2 conflicts, a3 empties)")
    if not a.apply:
        return
    for aid, pairs, branch, exists in plan:
        if exists:
            continue
        gh.call("POST", "/git/refs", {"ref": f"refs/heads/{branch}", "sha": head0})
        time.sleep(sr.PACE)
        cur = gh.call("GET", f"/contents/{path}?ref={q(branch)}")
        gh.call("PUT", f"/contents/{path}", {
            "message": f"#{aid} Test amendment — proposed by Seed import via LibreCanon",
            "content": base64.b64encode(apply_pairs(text0, pairs).encode()).decode("ascii"),
            "branch": branch, "sha": cur["sha"]})
        time.sleep(sr.PACE)
        meta = {"v": 1, "id": aid, "set": SET, "cycle": cycle, "parent": PARENT_ID}
        pr = gh.call("POST", "/pulls", {
            "title": f"#{aid} Test amendment {aid[-1]}", "head": branch, "base": PARENT_BRANCH,
            "body": sr.build_body(meta, [{"heading": "Justification", "text": "Exercise of the reader (SPEC §7)."}])})
        gh.call("POST", f"/issues/{pr['number']}/labels", {"labels": ["status:pending"]})
        print(f"created #{aid}: PR {pr['number']}")
        time.sleep(sr.PACE)
    if not moved:
        cur = gh.call("GET", f"/contents/{path}?ref={q(PARENT_BRANCH)}")
        gh.call("PUT", f"/contents/{path}", {
            "message": "#2 Move the parent so its amendments fall behind",
            "content": base64.b64encode(apply_pairs(text0, MOVE).encode()).decode("ascii"),
            "branch": PARENT_BRANCH, "sha": cur["sha"]})
        print("committed the parent's move")
        prs = gh.call("GET", f"/pulls?head={urllib.parse.quote(a.repo.split('/')[0] + ':' + PARENT_BRANCH, safe='')}&state=open")
        number = prs[0]["number"]
        comments = gh.call("GET", f"/issues/{number}/comments?per_page=100")
        if not any("Exercise comment" in c["body"] for c in comments):
            gh.call("POST", f"/issues/{number}/comments", {"body": "Exercise comment from the reader check."})
            time.sleep(sr.PACE)
            gh.call("POST", f"/issues/{number}/comments", {"body": "<!-- status\nv: 1\nstatus: recommended\ndate: 2026-11-11\nby: Seed import\n-->\nCommittee status (2026-11-11): recommended"})
            print(f"commented on PR {number}: a plain comment and a status marker")


def verify(a):
    snap = json.load(open(a.snapshot, encoding="utf-8"))
    s = next(x for x in snap["sets"] if x["id"] == SET)
    byid = {p["id"]: p for p in s["proposals"]}
    seed_dir = os.path.dirname(os.path.abspath(__file__)) + "/.."
    base_text, t0 = local_texts(f"{seed_dir}/texts/{SET}", f"{seed_dir}/seed/lpo-2027.yml")
    t1 = apply_pairs(t0, MOVE)
    base = base_text.splitlines()
    bad = []

    def check(label, got, want):
        if got != want:
            bad.append(f"{label}: got {json.dumps(got)[:200]}, want {json.dumps(want)[:200]}")

    def tup(edits):
        return [[i1, i2, list(r)] for i1, i2, r in edits]

    parent = byid.get(PARENT_ID)
    if parent is None:
        sys.exit("proposal #2 is missing from the snapshot")
    check("#2 behind", parent.get("behind"), None)
    check("#2 edits", parent["edits"].get(DOC), tup(ref.edits_of(base, t1.splitlines())))
    check("#2 status", parent["status"], "recommended")
    check("#2 status history", len(parent["statusHistory"]), 1)
    check("#2 comments are from a verified account", bool(parent["comments"]) and all(c["by"]["verified"] for c in parent["comments"]), True)
    for aid, (pairs, expected) in AMENDMENTS.items():
        p = byid.get(aid)
        if p is None:
            bad.append(f"#{aid}: missing from the snapshot")
            continue
        check(f"#{aid} parentId", p.get("parentId"), PARENT_ID)
        check(f"#{aid} depth", p["depth"], 1)
        check(f"#{aid} status", p["status"], "pending")
        want = ref.rebase(t0.splitlines(), t1.splitlines(), apply_pairs(t0, pairs).splitlines())
        check(f"#{aid} reference result", want["result"], expected)
        check(f"#{aid} behind", p.get("behind"), {"onto": PARENT_ID, "result": expected})
        if want["result"] == "conflict":
            check(f"#{aid} edits", p["edits"], {})
        else:
            check(f"#{aid} edits", p["edits"].get(DOC, []), tup(ref.edits_of(base, want["text"])))
    for line in bad:
        print("DIFFERENT:", line)
    print("reader matches the Python reference" if not bad else f"{len(bad)} difference(s)")
    sys.exit(1 if bad else 0)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("setup")
    s.add_argument("--repo", required=True)
    s.add_argument("--apply", action="store_true")
    s.add_argument("--set-dir", default=os.path.dirname(os.path.abspath(__file__)) + "/../texts/lpo")
    v = sub.add_parser("verify")
    v.add_argument("snapshot")
    a = ap.parse_args()
    setup(a) if a.cmd == "setup" else verify(a)


if __name__ == "__main__":
    main()
