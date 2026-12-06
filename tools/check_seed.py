#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
"""Validate a seed file against its base text and emit merge-test fixtures.

  uv run tools/check_seed.py seed/birthday-party-2027.yml texts/birthday-party [--fixtures DIR]

The second argument is the set folder; its config.yml lists the `documents:` a proposal may
amend (SPEC.md §4). A seed edit names its document with `doc:` (optional with one document).

1. Applies each proposal's edits (each `find` must occur exactly once in its document).
2. Fails on any base or proposal text that breaks the blank-line rules (SPEC.md §4), then runs
   the reference three-way merge with same-sentence composition (same rules as SPEC.md §6) on the
   combinations listed in COMBOS, once per document, and prints clean / clean-ordered /
   conflict (the worst across documents). Merged text must obey the same rules and lose no
   paragraph break.
3. Runs the seed's `rebases:` scenarios (a proposal re-expressed after its base changed, SPEC.md
   §6) and fails if one does not give its `expect`ed result.
4. With --fixtures, writes <doc>/<id>.md (each proposal's full text of each document),
   combos.json (the documents, and per combo the expected result of each) and, for rebase
   scenarios, rebase.json + rebase/<id>/<doc>/{old,new,proposal}.md, for the app's tests.

This is the reference implementation the TypeScript merge must agree with.
"""
import argparse
import difflib
import json
import os
import re
import sys

import yaml

COMBOS = [
    ["2", "7"],            # same section, different sentences -> clean
    ["2", "7", "9"],       # 2 and 9 both insert at end of Art. VII -> soft (auto-ordered)
    ["9", "7", "2"],       # swapped order, same result: 9 opens with a heading, which sorts after plain text
    ["3", "4.0"],          # adjacent sentences -> clean (git would conflict)
    ["3", "4.2"],
    ["3", "3a"],           # different words of one sentence -> composed
    ["4.0", "4.1"],        # textually clean, but declared alternatives
    ["4.0", "4.2"],        # different words of one sentence -> composed
    ["4.2", "4.3"],        # same words -> conflict
    ["4.2", "4.4"],        # different words of one sentence -> composed
    ["4.1", "6"],          # replace a sentence + insert right after it -> clean (adjacent)
    ["4.2", "6"],
    ["5", "5-alt"],        # alternatives and textual conflict
    ["1", "1a"],
    ["1a", "1b", "1c"],
    ["2", "3", "3a", "4.2", "6", "7", "8", "9"],
]


def apply(base, edits):
    s = base
    for e in edits:
        n = s.count(e["find"])
        if n != 1:
            raise ValueError(f"find occurs {n} times: {e['find'][:80]!r}")
        s = s.replace(e["find"], e["replace"])
    return s


def edits_of(base_lines, side_lines):
    sm = difflib.SequenceMatcher(None, base_lines, side_lines, autojunk=False)
    return [(i1, i2, side_lines[j1:j2]) for op, i1, i2, j1, j2 in sm.get_opcodes() if op != "equal"]


def trim_blank_inserts(i1, i2, rep, base_lines):
    """Normalize a pure insertion so it sits immediately after the preceding non-blank base
    line: difflib may place a block that starts/ends with a blank line on either side of an
    existing blank. Shifting left over matching blank lines gives one canonical position."""
    rep = list(rep)
    while i1 == i2 and i1 > 0 and rep and rep[-1] == "" and base_lines[i1 - 1] == "":
        rep = [""] + rep[:-1]
        i1 = i2 = i1 - 1
    return i1, i2, rep


def is_heading(rep):
    first = next((l for l in rep if l.strip()), "")
    return first.startswith("#")


def overlaps(u, v):
    """Hard overlap of two edits (i1, i2, ...): their replaced base ranges overlap, or a pure
    insertion falls strictly inside the other's replaced range. Adjacent edits do not."""
    for a, b in ((u, v), (v, u)):
        if a[0] < a[1] and b[0] < b[1] and b[0] < a[1] and a[0] < b[1]:
            return True
        if a[0] < a[1] and b[0] == b[1] and a[0] < b[0] < a[1]:
            return True
    return False


def slide_class(pos, rep, base_lines):
    """A pure insertion's equivalence class: (pos, rep) and every pair reached by sliding it
    right over blank base lines, leftmost first. Sliding rotates the lines, the inverse of
    trim_blank_inserts: ["", "N"] at p is ["N", ""] at p + 1 when base[p] is blank."""
    yield pos, tuple(rep)
    rep = list(rep)
    while rep and rep[0] == "" and pos < len(base_lines) and base_lines[pos] == "":
        rep, pos = rep[1:] + [""], pos + 1
        yield pos, tuple(rep)


def _seams(base_lines, segs):
    """Drop an inserted block's own leading or trailing blank line when the line emitted next to
    it is already blank (or the document edge): a deletion leaves its separator behind, and the
    block brings another. Conflicts are left alone."""
    def first_after(k):
        for s in segs[k:]:
            if s["kind"] == "conflict":
                return "?"
            lines = base_lines[s["base"][0]:s["base"][1]] if s["kind"] == "base" else s["lines"]
            if lines:
                return lines[0]
        return None

    last = None
    for k, s in enumerate(segs):
        if s["kind"] == "conflict":
            last = "?"
            continue
        if s["kind"] == "edit" and s["base"][0] == s["base"][1] and s["lines"]:
            if s["lines"][0] == "" and last in ("", None):
                s["lines"] = s["lines"][1:]
            if s["lines"] and s["lines"][-1] == "" and first_after(k + 1) in ("", None):
                s["lines"] = s["lines"][:-1]
        lines = base_lines[s["base"][0]:s["base"][1]] if s["kind"] == "base" else s["lines"]
        if lines:
            last = lines[-1]
    return segs


def tokens(line):
    return [t for t in re.split(r"( +)", line) if t]


def word_positions(ts):
    return [i for i, t in enumerate(ts) if not t.startswith(" ")]


def word_anchors(a, b):
    """Return word anchors shared by every optimal alignment, plus ambiguous word ordinals."""
    ai, bi = word_positions(a), word_positions(b)
    n, m = len(ai), len(bi)
    suffix = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            suffix[i][j] = (1 + suffix[i + 1][j + 1] if a[ai[i]] == b[bi[j]]
                            else max(suffix[i + 1][j], suffix[i][j + 1]))
    ranks = [[] for _ in range(suffix[0][0])]
    prefix = [0] * (m + 1)
    for i in range(n):
        row = [0] * (m + 1)
        for j in range(m):
            if a[ai[i]] == b[bi[j]]:
                rank = prefix[j]
                row[j + 1] = rank + 1
                if rank + 1 + suffix[i + 1][j + 1] == len(ranks):
                    ranks[rank].append((i, j))
            else:
                row[j + 1] = max(prefix[j + 1], row[j])
        prefix = row
    ambiguous = sorted({i for pairs in ranks if len(pairs) > 1 for i, _ in pairs})
    return [(ai[pairs[0][0]], bi[pairs[0][1]]) for pairs in ranks if len(pairs) == 1], ambiguous


def anchored_edits(a, b, anchors):
    i, j = 0, 0
    for end, stop in anchors + [(len(a), len(b))]:
        # Match exact spaces around a changed run without using spaces as word anchors.
        while i < end and j < stop and a[i].startswith(" ") and a[i] == b[j]:
            i, j = i + 1, j + 1
        hi, hj = end, stop
        while i < hi and j < hj and a[hi - 1].startswith(" ") and a[hi - 1] == b[hj - 1]:
            hi, hj = hi - 1, hj - 1
        if i < hi or j < hj:
            yield i, hi, tuple(b[j:hj])
        i, j = end + 1, stop + 1


def compose(base, members, sides, hs, he, words):
    if any(i == j or j - i != len(rep) for i, j, rep, *_ in members):
        return {"reason": "lines"}
    if not words:
        return {"reason": "same-sentence"}
    lines, blank_owners = [], []
    # Bound the total alignment work for a cluster, including pasted text without sentence breaks.
    budget = 250_000
    for offset, line in enumerate(base[hs:he]):
        original = tokens(line)
        positions = word_positions(original)
        edits = {}
        for side in sides:
            updated = tokens(side["lines"][offset])
            if updated == original:
                continue
            budget -= (len(positions) + 1) * (len(word_positions(updated)) + 1)
            if budget < 0:
                return {"reason": "same-sentence"}
            anchors, candidates = word_anchors(original, updated)
            for edit in anchored_edits(original, updated, anchors):
                owners, uncertain = edits.setdefault(edit, ([], set()))
                owners.append(side["id"])
                uncertain.update(k for k in candidates if edit[0] <= positions[k] < edit[1])
        ordered = sorted(edits, key=lambda e: e[:2])
        for k, e in enumerate(ordered):
            for f in ordered[k + 1:]:
                e_owners, e_uncertain = edits[e]
                f_owners, f_uncertain = edits[f]
                if e_owners == f_owners:
                    continue
                if f[0] <= e[1] and (e_uncertain or f_uncertain):
                    return {"reason": "ambiguous", "ambiguous": [
                        {"line": hs + offset, "words": sorted(e_uncertain | f_uncertain)}
                    ]}
                if f[0] < e[1]:
                    return {"reason": "overlap"}
                if not word_positions(original[e[1]:f[0]]):
                    return {"reason": "adjacent"}
                break  # more distant edits are separated by the same unchanged word
        pieces, ranges, size, pos = [], [], 0, 0
        for i, j, rep in ordered:
            unchanged, replacement = "".join(original[pos:i]), "".join(rep)
            pieces.extend((unchanged, replacement))
            start = size + len(unchanged)
            size = start + len(replacement)
            ranges.append((start, size, edits[i, j, rep][0]))
            pos = j
        result = "".join(pieces) + "".join(original[pos:])
        lines.append(result)
        blank_owners.append([
            [side["id"] for side in sides if any(
                start < match.end() and match.start() < end and side["id"] in owners
                for start, end, owners in ranges)]
            for match in re.finditer(r"\[\[([^\[\]]+)\]\]", result)
        ])
    segment = {"kind": "edit", "lines": lines, "from": [side["id"] for side in sides], "composed": True}
    if any(blank_owners):
        segment["blankOwners"] = blank_owners
    return segment


def merge_edits(base_lines, edits_by_id, words=True):
    """Three-way merge with same-sentence composition (SPEC.md §6).

    edits_by_id: {proposal_id: [(i1, i2, lines)]}, raw edits against base (as edits_of
    returns), in selection order. The order is the tie-break for soft conflicts.

    Hard conflict: edits from different proposals whose replaced base ranges overlap (or a
      pure insertion strictly inside another's replaced range). Overlap is transitive: a
      cluster of such edits is one conflict over the union of their ranges, and every side
      is that proposal's version of the whole range. A cluster whose word edits are
      independently anchored and separated can compose. Adjacent line edits do not conflict.
    Soft conflict: two proposals insert at the same point. Auto-ordered (plain text before
      text that starts with a heading, otherwise selection order) and reported, not blocking.
    Identical edits from several proposals are applied once.
    A pure insertion is identified, sorted and compared by its canonical (leftmost) form, but
      applied at the leftmost member of its slide_class that is not strictly inside another
      proposal's replaced range (so adding a paragraph after a deleted one is not a conflict).
    An inserted block never doubles a blank line next to it (_seams).

    Returns (segments, soft). Segments tile the base in order:
      {"kind": "base", "base": [i1, i2]}                      unchanged base lines
      {"kind": "edit", "base": [i1, i2], "lines", "from"}     an applied edit; `from` = proposal ids
      {"kind": "conflict", "base": [i1, i2], "reason", "sides": [{"id", "lines"}]}
    """
    order = {n: k for k, n in enumerate(edits_by_id)}
    es = []
    for name, edits in edits_by_id.items():
        for i1, i2, rep in edits:
            i1, i2, rep = trim_blank_inserts(i1, i2, rep, base_lines)
            es.append((i1, i2, tuple(rep), name))
    # An insertion at S sits before line S, so insertions sort before replacements starting
    # there; among insertions: plain text before heading, then selection order.
    es.sort(key=lambda e: (e[0], e[1] != e[0], is_heading(e[2]), order[e[3]]))
    uniq = []  # [i1, i2, rep, [proposal ids]]; identical edits are one entry
    for i1, i2, rep, name in es:
        dup = next((u for u in uniq if u[:3] == [i1, i2, rep]), None)
        if dup:
            dup[3].append(name)
        else:
            uniq.append([i1, i2, rep, [name], i1])  # [4] = canonical position, the key for soft conflicts

    for u in uniq:  # place each insertion at the leftmost member of its class that is outside other proposals' ranges
        if u[0] != u[1]:
            continue
        others = [v for v in uniq if v[0] < v[1] and any(p != q for p in u[3] for q in v[3])]
        for pos, rep in slide_class(u[0], u[2], base_lines):
            if not any(v[0] < pos < v[1] for v in others):
                u[0] = u[1] = pos
                u[2] = rep
                break

    parent = list(range(len(uniq)))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for x, u in enumerate(uniq):
        for y in range(x):
            if overlaps(u, uniq[y]) and any(p != q for p in u[3] for q in uniq[y][3]):
                parent[find(x)] = find(y)
    # Absorb any edit that touches a cluster's hull, so each side's version is complete.
    changed = True
    while changed:
        changed = False
        for root in {find(x) for x in range(len(uniq))}:
            root = find(root)
            members = [u for x, u in enumerate(uniq) if find(x) == root]
            if len(members) < 2:
                continue
            hs, he = min(u[0] for u in members), max(u[1] for u in members)
            for x, u in enumerate(uniq):
                inside = (hs < u[1] and u[0] < he) if u[0] < u[1] else (hs < u[0] < he)
                if find(x) != root and inside:
                    parent[find(x)] = root
                    changed = True
    groups = {}
    for x in range(len(uniq)):
        groups.setdefault(find(x), []).append(x)

    segs, soft, kept_inserts, pos = [], [], [], 0
    def order_key(xs):
        pure = len(xs) == 1 and uniq[xs[0]][0] == uniq[xs[0]][1]
        return min(uniq[x][0] for x in xs), not pure, min(xs)

    for xs in sorted(groups.values(), key=order_key):
        if len(xs) == 1:
            i1, i2, rep, names, canon = uniq[xs[0]]
            if i1 == i2:
                k = next((k for k in kept_inserts if k[4] == canon), None)
                if k:
                    soft.append({"a": k[3][0], "b": names[0], "base_line": i1 + 1,
                                 "base_text": base_lines[i1] if i1 < len(base_lines) else "",
                                 "a_range": [k[0], k[1]], "a_lines": list(k[2]),
                                 "b_range": [i1, i2], "b_lines": list(rep)})
                kept_inserts.append(uniq[xs[0]])
            seg = {"kind": "edit", "base": [i1, i2], "lines": list(rep), "from": list(names)}
        else:
            members = [uniq[x] for x in sorted(xs)]
            hs, he = min(u[0] for u in members), max(u[1] for u in members)
            sides = []
            for name in sorted({n for u in members for n in u[3]}, key=order.get):
                lines, cur = [], hs
                for u in members:
                    if name in u[3]:
                        lines += base_lines[cur:u[0]] + list(u[2])
                        cur = max(cur, u[1])
                sides.append({"id": name, "lines": lines + base_lines[cur:he]})
            result = compose(base_lines, members, sides, hs, he, words)
            seg = {"base": [hs, he], **result}
            if "reason" in result:
                seg.update(kind="conflict", sides=sides)
        start, end = seg["base"]
        if start > pos:
            segs.append({"kind": "base", "base": [pos, start]})
        segs.append(seg)
        pos = max(pos, end)
    if pos < len(base_lines):
        segs.append({"kind": "base", "base": [pos, len(base_lines)]})
    return _seams(base_lines, segs), soft


def merge(base_lines, sides, words=True):
    """merge_edits on whole texts: sides is {proposal_id: lines}, in selection order."""
    return merge_edits(base_lines, {n: edits_of(base_lines, l) for n, l in sides.items()}, words=words)


def merged_lines(base_lines, segments):
    """The merged text, or None while any conflict segment remains."""
    out = []
    for s in segments:
        if s["kind"] == "conflict":
            return None
        out += base_lines[s["base"][0]:s["base"][1]] if s["kind"] == "base" else s["lines"]
    return out


def input_problems(lines):
    """Blank-line rules every document text obeys (SPEC.md §4): it does not start with a blank
    line and has no two blank lines in a row. [] when sound."""
    bad = ["starts with a blank line"] if lines and not lines[0].strip() else []
    return bad + [f"two blank lines at line {i + 1}" for i in range(1, len(lines))
                  if not lines[i].strip() and not lines[i - 1].strip()]


def merged_problems(lines, inputs):
    """The same rules for merged text, plus: no paragraph break any input had is lost (a pair
    of lines that some input separated by one blank line are never adjacent). `inputs` are the
    line lists that were merged. shortcut: a proposal that deliberately joins two paragraphs
    would trip the last rule; none does, upgrade when one must."""
    had = {(a, c) for t in inputs for a, b, c in zip(t, t[1:], t[2:]) if a.strip() and not b.strip() and c.strip()}
    return input_problems(lines) + [
        f"lost paragraph break after line {i + 1}" for i in range(len(lines) - 1)
        if lines[i].strip() and lines[i + 1].strip() and (lines[i], lines[i + 1]) in had]


# Reference for app/src/core/structuralNumbering.ts. This projects a merge without
# altering the merge's segments or the proposal's edits.
_ROMANS = [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"),
           (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")]


def _roman(n):
    if not 1 <= n <= 3999:
        return ""
    parts = []
    for value, token in _ROMANS:
        count, n = divmod(n, value)
        parts.append(token * count)
    return "".join(parts)


def _heading_number(text, names):
    pattern = r"^((?:(?:" + "|".join(map(re.escape, names)) + r") +)?)([0-9]+(?:\.[0-9]+)*|[IVXLCDM]+)([.:]?)(?=$|[ \t])"
    found = re.match(pattern, text, re.I)
    if not found:
        return None
    prefix, token, suffix = found.groups()
    if re.fullmatch(r"[1-9][0-9]{0,8}(?:\.[1-9][0-9]{0,8})*", token):
        path = tuple(map(int, token.split(".")))
        style = "decimal" if len(path) > 1 else "arabic"
    elif re.fullmatch(r"[IVXLCDM]+", token) and (prefix or suffix):
        n, rest = 0, token
        for value, part in _ROMANS:
            while rest.startswith(part):
                n += value
                rest = rest[len(part):]
        if rest or _roman(n) != token:
            return None
        path, style = (n,), "roman"
    else:
        return None
    return (prefix, suffix, style), path, found[0]


def _numbering_headings(lines, config):
    parent = None
    nodes = []
    start = lines.index("---", 1) + 1 if lines[:1] == ["---"] and "---" in lines[1:] else 0
    for i in range(start, len(lines)):
        found = re.match(r"^(#{2,3}) (.*)$", lines[i])
        if not found:
            continue
        depth = len(found[1])
        names = ["Article", "Rule", "Plank", "Part"] if depth == 2 else ["Sec.", "Sec", "Section", "Plank"]
        extra = config.get("level1" if depth == 2 else "level2")
        if isinstance(extra, str) and extra:
            names.append(extra)
        number = _heading_number(found[2], names)
        title = re.sub(r"^\s*[-–—:]?\s*", "", found[2][len(number[2]) if number else 0:])
        prefix = "|".join(map(re.escape, names))
        unsupported = not number and re.match(
            rf"^(?:(?:(?:{prefix}) +)?[0-9]|(?:{prefix}) +(?:[IVXLCDM]+|[A-Z])(?=[ .:\t–—-]|$))", found[2], re.I)
        nodes.append(dict(line=i, depth=depth, parent=None if depth == 2 else parent, number=number,
                          unsupported=unsupported, title=title, owners=[], old=None, result=None))
        if depth == 2:
            parent = i
    return nodes


def _same_number_format(a, b):
    return a[0].lower() == b[0].lower() and a[1:] == b[1:]


def _numbering_convention(scope, peers, config, depth):
    formats = [h["number"][0] for h in scope or peers if h["number"]]
    if formats:
        return formats[0] if all(_same_number_format(f, formats[0]) for f in formats) else None
    if depth == 2 and isinstance(config.get("level1"), str):
        return config["level1"] + " ", "", "roman" if config.get("numbering") == "roman" else "arabic"
    marker = config.get("level2_marker")
    if depth == 3 and isinstance(marker, str) and marker.count("N") == 1:
        return (*marker.split("N"), "decimal" if config.get("numbering") == "decimal" else "arabic")
    return None


def project_numbering(base, structure, segments):
    """Compute provision identities, labels and clean text for one ordered selection."""
    config = structure if isinstance(structure, dict) else {}
    raw = merged_lines(base, segments)
    diagnostics = []
    if raw is None:
        return dict(provisions=[], cleanLines=None, diagnostics=diagnostics)

    def fail(line, owners, message):
        diagnostics.append(dict(line=line, owners=owners, message=message))

    old = _numbering_headings(base, config)
    new = _numbering_headings(raw, config)
    adopted = {h["line"]: h for h in old}
    surviving, consumed = {}, {}
    result_start = 0
    for s in segments:
        start, end = s["base"]
        old_heads = [h for h in old if start <= h["line"] < end]
        count = end - start if s["kind"] == "base" else len(s["lines"])
        new_heads = [h for h in new if result_start <= h["line"] < result_start + count]
        if s["kind"] == "base":
            for h in new_heads:
                h["old"] = adopted.get(h["line"] - result_start + start)
        else:
            for h in old_heads:
                consumed[h["line"]] = s["from"]
            for h in new_heads:
                h["owners"] = s["from"]
                matches = [x for x in old_heads if x["depth"] == h["depth"] and x["title"] == h["title"] and x["title"]]
                if len(matches) == 1 and sum(x["depth"] == h["depth"] and x["title"] == h["title"] for x in new_heads) == 1:
                    h["old"] = matches[0]
            unmatched = [x for x in old_heads if not any(h["old"] is x for h in new_heads)]
            inserts = [h for h in new_heads if h["old"] is None]
            if (len(unmatched) == len(inserts) == 1 and unmatched[0]["depth"] == inserts[0]["depth"]
                    and _number_label(unmatched[0]) == _number_label(inserts[0])):
                inserts[0]["old"] = unmatched[0]
            elif any(x["depth"] == h["depth"] for x in unmatched for h in inserts):
                fail(result_start, s["from"], "Review which adopted headings this change replaces.")
        for h in new_heads:
            if h["old"] is not None:
                surviving[h["old"]["line"]] = h
        result_start += count

    groups = {}
    for h in new:
        groups.setdefault((h["parent"], h["depth"]), []).append(h)
    new_by_line = {h["line"]: h for h in new}
    projected = list(raw)
    for (parent_line, depth), after in sorted(groups.items(), key=lambda item: item[0][1]):
        parent = new_by_line.get(parent_line)
        old_parent = parent and parent["old"]
        before = [h for h in old if h["depth"] == depth and h["parent"] == (old_parent and old_parent["line"])] if not parent or old_parent else []
        # Trailing unnumbered headings (Provisos) are outside the sequence: neither counted nor renumbered.
        while before and not before[-1]["number"] and not before[-1]["unsupported"]:
            before = before[:-1]
        while after and _bare(after[-1]):
            after = after[:-1]
        if not after:
            continue
        changed = len(after) != len(before) or any(h["old"] is not o for h, o in zip(after, before))
        authored = any(h["old"] and _number_label(h) != _number_label(h["old"]) for h in after)
        parent_shift = old_parent and old_parent["number"] and parent["result"] and old_parent["number"][1] != parent["result"][1]
        if not changed and not authored and not parent_shift:
            continue
        if any(_bare(h) for h in after):
            fail(after[0]["line"], list(dict.fromkeys(owner for h in after for owner in h["owners"])),
                 "Review the numbering convention for these headings.")
            continue
        if any(h["old"] and h["old"]["parent"] != (old_parent and old_parent["line"]) for h in after):
            fail(after[0]["line"], list(dict.fromkeys([owner for h in after + ([parent] if parent else []) for owner in h["owners"]])),
                 "Review which article or plank contains these sections.")
            continue
        removed = [o for o in before if not any(h["old"] is o for h in after)]
        owners = list(dict.fromkeys([owner for o in removed for owner in consumed.get(o["line"], [])]
                                    + [owner for h in after for owner in h["owners"]]
                                    + (parent["owners"] if parent and (parent_shift or not old_parent) else [])))
        peers = [h for h in old if h["depth"] == depth]
        fmt = _numbering_convention(before or after, peers, config, depth)
        if fmt is None and not before:
            fmt = _numbering_convention([], peers, config, depth)
        start_number = (before or after)[0]["number"]
        first = start_number[1][-1] if start_number else 1
        adopted_parent_number = old_parent and old_parent["number"]
        expected_prefix = adopted_parent_number[1] if adopted_parent_number else start_number[1][:-1] if start_number else None
        invalid = any(not h["number"] or h["number"][1][-1] != first + i
                      or fmt and fmt[2] == "decimal" and h["number"][1][:-1] != expected_prefix
                      for i, h in enumerate(before))
        if fmt is None or invalid:
            fail(after[0]["line"], owners, "Review the numbering convention for these headings.")
            continue
        prefix, suffix, style = fmt
        if not changed and not authored and style != "decimal":
            continue
        for i, h in enumerate(after):
            n = first + i
            num = h["number"]
            parent_path = (parent["result"][1] if parent["result"] else parent["number"][1] if parent["number"] else None) if parent else None
            inherited = parent_path if parent_path is not None else start_number[1][:-1] if start_number else ()
            path = (*inherited, n) if style == "decimal" else (n,)
            token = _roman(n) if style == "roman" else ".".join(map(str, path))
            if not token or style == "decimal" and len(path) < 2:
                fail(h["line"], owners, "Review the numbering convention for this heading.")
                continue
            if h["unsupported"] or (num and (not h["old"] or num[2] != _number_label(h["old"]))
                                     and (not _same_number_format(num[0], fmt) or num[1] != path)):
                fail(h["line"], h["owners"], f'Review the explicit number in {raw[h["line"]][depth + 1:]}.')
                continue
            label = (num[0][0] if num else prefix) + token + (num[0][1] if num else suffix)
            h["result"] = label, path
            if h["old"] and (label != _number_label(h) or label != _number_label(h["old"])):
                h["owners"] = list(dict.fromkeys(h["owners"] + owners))
            if label != _number_label(h):
                line = raw[h["line"]]
                tail = line[depth + 1 + len(num[2]):] if num else " " + line[depth + 1:]
                projected[h["line"]] = line[:depth + 1] + label + tail

    def provision(o, h):
        return dict(adoptedLine=o and o["line"], resultLine=h and h["line"], adoptedLabel=_number_label(o),
                    resultLabel=h["result"][0] if h and h["result"] else _number_label(h),
                    owners=h["owners"] if h else consumed.get(o["line"], []))

    return dict(provisions=[provision(o, surviving.get(o["line"])) for o in old]
                + [provision(None, h) for h in new if not h["old"]],
                cleanLines=None if diagnostics else projected, diagnostics=diagnostics)


def _bare(h):
    return bool(h["old"] and not h["owners"] and not h["old"]["number"] and not h["number"] and not h["unsupported"])


def _number_label(heading):
    return heading["number"][2] if heading and heading["number"] else None


def rebase(old_base, new_base, proposal):
    """Re-express a proposal built on old_base as edits against new_base (SPEC.md §6, Inputs).

    Three-way: merge_edits over old_base with the base's own change (old -> new) as one side
    and the proposal as the other. The merged text is the proposal rebased onto new_base; its
    edits against new_base are what the app shows. All arguments are line lists.

    Returns {"result", "text", "edits"}:
      "conflict"  the base's change overlaps the proposal's; text and edits are None
      "empty"     every edit of the proposal is already in new_base
      "rebased"   edits (against new_base) remain; text is the rebased text
    """
    segs, _ = merge_edits(old_base, {"<base>": edits_of(old_base, new_base),
                                     "<proposal>": edits_of(old_base, proposal)}, words=False)
    text = merged_lines(old_base, segs)
    if text is None:
        return {"result": "conflict", "text": None, "edits": None}
    edits = edits_of(new_base, text)
    return {"result": "rebased" if edits else "empty", "text": text, "edits": edits}


RANK = {"clean": 0, "clean-ordered": 1, "conflict": 2}


CONFIG_FORMAT_V = 2


def validate_set_config_version(config, path):
    if not isinstance(config, dict):
        raise ValueError(f"{path}: invalid config mapping")
    v = config.get("v")
    if type(v) is not int or v < 1:
        raise ValueError(f"{path}: invalid version")
    if v > CONFIG_FORMAT_V:
        raise ValueError(f"{path} v{v} is newer than this engine reads (v{CONFIG_FORMAT_V}): upgrade the engine")
    if v != CONFIG_FORMAT_V:
        raise ValueError(f"{path}: v must be {CONFIG_FORMAT_V}")
    for status in config.get("statuses", []):
        if isinstance(status, dict) and "decided" in status and type(status["decided"]) is not bool:
            raise ValueError(f"{path}: decided must be true or false")


def load_set(set_dir):
    """The set's documents, from config.yml: [{"id", "file", "text"}]."""
    path = os.path.join(set_dir, "config.yml")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    try:
        cfg = yaml.safe_load(text)
    except yaml.YAMLError:
        raise ValueError(f"{path}: unreadable") from None
    validate_set_config_version(cfg, path)
    return [{"id": d["id"], "file": d["file"],
             "text": open(os.path.join(set_dir, d["file"]), encoding="utf-8").read()}
            for d in cfg["documents"]]


def apply_proposal(base_texts, edits):
    """Apply a proposal's edits to {doc id: text}. An edit names its `doc` (optional when the
    set has one document); documents it does not touch come back unchanged."""
    ids = list(base_texts)
    by_doc = {d: [] for d in ids}
    for e in edits:
        d = e.get("doc") or (ids[0] if len(ids) == 1 else None)
        if d not in by_doc:
            raise ValueError(f"edit needs `doc:` to be one of {ids}, got {e.get('doc')!r}")
        by_doc[d].append(e)
    return {d: apply(base_texts[d], by_doc[d]) for d in ids}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("seed")
    ap.add_argument("set_dir")
    ap.add_argument("--fixtures")
    a = ap.parse_args()
    seed = yaml.safe_load(open(a.seed, encoding="utf-8"))
    docs = load_set(a.set_dir)
    ids = [d["id"] for d in docs]
    base = {d["id"]: d["text"] for d in docs}
    texts, ok = {}, True
    for d, t in base.items():
        for m in input_problems(t.splitlines()):
            ok = False
            print(f"FAIL  base {d}: {m}")
    by_id = {p["id"]: p for p in seed["proposals"]}
    for p in seed["proposals"]:
        parent = p.get("parent")
        b = texts[parent] if parent else base
        try:
            texts[p["id"]] = apply_proposal(b, p["edits"])
            bad = [f"{d}: {m}" for d, t in texts[p["id"]].items() for m in input_problems(t.splitlines())]
            ok = ok and not bad
            print(f"FAIL  #{p['id']:6} " + "; ".join(bad) if bad else f"ok    #{p['id']:6} {p['title']}")
        except ValueError as ex:
            ok = False
            print(f"FAIL  #{p['id']:6} {ex}")
    for p in seed["proposals"]:
        for alt in p.get("alternatives", []):
            if alt not in by_id or p["id"] not in by_id[alt].get("alternatives", []):
                ok = False
                print(f"FAIL  alternatives not symmetric: {p['id']} -> {alt}")
    if not ok:
        sys.exit(1)
    bl = {d: t.splitlines() for d, t in base.items()}
    results = []
    print()
    for combo in seed.get("combos", COMBOS):
        per_doc = {}
        for d in ids:
            segments, soft = merge(bl[d], {i: texts[i][d].splitlines() for i in combo})
            conflicts = [s for s in segments if s["kind"] == "conflict"]
            merged = merged_lines(bl[d], segments)
            bad = merged is not None and merged_problems(merged, [bl[d]] + [texts[i][d].splitlines() for i in combo])
            if bad:
                print(f"FAIL  {' + '.join(combo)} ({d}): " + "; ".join(bad))
                sys.exit(1)
            per_doc[d] = {"status": "conflict" if conflicts else ("clean-ordered" if soft else "clean"),
                          "soft": soft, "segments": segments,
                          "merged": "\n".join(merged) + "\n" if merged else None}
        status = max((r["status"] for r in per_doc.values()), key=RANK.get)
        alts = sorted({tuple(sorted((x, y))) for x in combo for y in by_id[x].get("alternatives", []) if y in combo})
        where = (lambda d: f"{d}, ") if len(ids) > 1 else (lambda d: "")
        conflicts = [(d, s) for d, r in per_doc.items() for s in r["segments"] if s["kind"] == "conflict"]
        composed = [(d, s) for d, r in per_doc.items() for s in r["segments"] if s.get("composed")]
        soft = [(d, s) for d, r in per_doc.items() for s in r["soft"]]
        print(f"{' + '.join(combo):32} {status}"
              + "".join(f"  ({' vs '.join(x['id'] for x in c['sides'])} at {where(d)}base line {c['base'][0] + 1}: {c['reason']})" for d, c in conflicts)
              + "".join(f"  (combined: {'+'.join(c['from'])} at {where(d)}base line {c['base'][0] + 1})" for d, c in composed)
              + (f"  (order: {soft[0][1]['a']} before {soft[0][1]['b']} at {where(soft[0][0])}base line {soft[0][1]['base_line']})" if soft else "")
              + (f"  [declared alternatives: {', '.join('/'.join(t) for t in alts)}]" if alts else ""))
        results.append({"combo": combo, "status": status, "alternatives": [list(t) for t in alts], "documents": per_doc})
    rebases = []
    for sc in seed.get("rebases", []):
        pid = sc.get("proposal")
        parent = sc.get("parent") or (by_id[pid].get("parent") if pid else None)
        old = texts[parent] if parent else base
        try:
            prop = texts[pid] if pid else apply_proposal(old, sc["edits"])
            new = texts[sc["main_is"]] if "main_is" in sc else apply_proposal(old, sc["main"])
        except ValueError as ex:
            print(f"FAIL  rebase {sc['id']}: {ex}")
            sys.exit(1)
        per = {d: rebase(old[d].splitlines(), new[d].splitlines(), prop[d].splitlines()) for d in ids}
        got = [r["result"] for r in per.values()]
        overall = "conflict" if "conflict" in got else ("rebased" if "rebased" in got else "empty")
        exp, problems = sc.get("expect", {}), []
        if exp.get("result") != overall:
            problems.append(f"expected {exp.get('result')}, got {overall}")
        if exp.get("edits_unchanged") and any(
                per[d]["edits"] != edits_of(old[d].splitlines(), prop[d].splitlines()) for d in ids):
            problems.append("edits changed")
        lines = lambda t, d: t[d].splitlines()
        problems += [f"{n} {d}: {m}" for n, t in (("old", old), ("new", new), ("proposal", prop))
                     for d in ids for m in input_problems(lines(t, d))]
        problems += [f"rebased {d}: {m}" for d, r in per.items() if r["text"] is not None
                     for m in merged_problems(r["text"], [lines(old, d), lines(new, d), lines(prop, d)])]
        joined = "\n".join("\n".join(r["text"] or []) for r in per.values())
        problems += [f"text lacks {n!r}" for n in exp.get("contains", []) if n not in joined]
        print(f"rebase {sc['id']:34} {overall}" + ("" if not problems else "  FAIL: " + "; ".join(problems)))
        if problems:
            sys.exit(1)
        rebases.append({"id": sc["id"], "result": overall, "old": old, "new": new, "proposal": prop,
                        "documents": {d: {"result": r["result"], "edits": r["edits"]} for d, r in per.items()}})
    if a.fixtures:
        for d in ids:
            os.makedirs(os.path.join(a.fixtures, d), exist_ok=True)
            for i, t in texts.items():
                open(os.path.join(a.fixtures, d, f"{i}.md"), "w", encoding="utf-8").write(t[d])
        manifest = {"documents": [{"id": d["id"], "file": d["file"]} for d in docs], "combos": results}
        json.dump(manifest, open(os.path.join(a.fixtures, "combos.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        if rebases:
            for r in rebases:
                for d in ids:
                    out = os.path.join(a.fixtures, "rebase", r["id"], d)
                    os.makedirs(out, exist_ok=True)
                    for name, t in (("old", r["old"]), ("new", r["new"]), ("proposal", r["proposal"])):
                        open(os.path.join(out, f"{name}.md"), "w", encoding="utf-8").write(t[d])
            listing = [{"id": r["id"], "result": r["result"], "documents": r["documents"]} for r in rebases]
            json.dump(listing, open(os.path.join(a.fixtures, "rebase.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        print(f"\nfixtures written to {a.fixtures}")


if __name__ == "__main__":
    main()
