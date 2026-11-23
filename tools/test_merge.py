#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
"""Self-check for merge_edits on cases the seed fixtures do not reach.

  uv run tools/test_merge.py

app/src/merge/merge.test.ts repeats these cases with the same expected values.
"""
import json
from pathlib import Path

from check_seed import edits_of, input_problems, merge, merge_edits, merged_lines, merged_problems, rebase, tokens

BASE = [f"l{i}" for i in range(10)]


def test_chain_of_overlaps_is_one_conflict():
    # A overlaps B, B overlaps C, A does not overlap C: still one conflict over [2, 8).
    segs, soft = merge_edits(BASE, {"A": [(2, 5, ["A"])], "B": [(4, 7, ["B"])], "C": [(6, 8, ["C"])]})
    assert segs == [
        {"kind": "base", "base": [0, 2]},
        {"kind": "conflict", "base": [2, 8], "reason": "lines", "sides": [
            {"id": "A", "lines": ["A", "l5", "l6", "l7"]},
            {"id": "B", "lines": ["l2", "l3", "B", "l7"]},
            {"id": "C", "lines": ["l2", "l3", "l4", "l5", "C"]},
        ]},
        {"kind": "base", "base": [8, 10]},
    ], segs
    assert soft == [] and merged_lines(BASE, segs) is None


def test_insertion_goes_before_a_replacement_at_the_same_line():
    segs, soft = merge_edits(BASE, {"P": [(3, 3, ["NEW"])], "Q": [(3, 4, ["S2"])]})
    assert merged_lines(BASE, segs) == ["l0", "l1", "l2", "NEW", "S2", "l4", "l5", "l6", "l7", "l8", "l9"]
    assert soft == []


def test_identical_edits_apply_once_and_list_both_proposals():
    segs, _ = merge_edits(BASE, {"P": [(3, 4, ["X"])], "Q": [(3, 4, ["X"])]})
    assert [s for s in segs if s["kind"] == "edit"] == [
        {"kind": "edit", "base": [3, 4], "lines": ["X"], "from": ["P", "Q"]}]


def test_selection_order_breaks_ties_between_insertions():
    p, q = {"P": [(5, 5, ["p"])]}, {"Q": [(5, 5, ["q"])]}
    for first, second, edits in (("p", "q", {**p, **q}), ("q", "p", {**q, **p})):
        segs, soft = merge_edits(BASE, edits)
        assert merged_lines(BASE, segs)[5:7] == [first, second]
        assert len(soft) == 1


# --- blank lines: sliding insertions and seams (SPEC.md §6 step 2) -------------------------
DOC = ["## Article I", "", "First paragraph.", "", "Second paragraph.", "", "Third paragraph.", "", "## Article II"]
DELETE_SECOND = DOC[:4] + DOC[6:]
ADD_AFTER_SECOND = DOC[:6] + ["New paragraph.", ""] + DOC[6:]
ADD_BEFORE_SECOND = DOC[:4] + ["New paragraph.", ""] + DOC[4:]
EXPECTED = DOC[:4] + ["New paragraph.", ""] + DOC[6:]


def check(base, sides, expect_text):
    segs, soft = merge(base, sides)
    text = merged_lines(base, segs)
    assert text == expect_text, text
    assert merged_problems(text, [base, *sides.values()]) == []
    return segs, soft


def test_validators_catch_blank_line_faults():
    assert input_problems(["a", "", "b"]) == []
    assert input_problems(["", "a"]) == ["starts with a blank line"]
    assert input_problems(["a", "", "", "b"]) == ["two blank lines at line 3"]
    assert merged_problems(["a", "b"], [["a", "", "b"]]) == ["lost paragraph break after line 1"]


def test_insertion_after_a_deleted_paragraph_is_not_a_conflict():
    check(DOC, {"Q": DELETE_SECOND, "P": ADD_AFTER_SECOND}, EXPECTED)
    check(DOC, {"P": ADD_AFTER_SECOND, "Q": DELETE_SECOND}, EXPECTED)


def test_insertion_before_a_deleted_paragraph_and_a_reword_stay_clean():
    check(DOC, {"Q": DELETE_SECOND, "P": ADD_BEFORE_SECOND}, EXPECTED)
    reworded = DOC[:4] + ["Second paragraph, reworded."] + DOC[5:]
    check(DOC, {"Q": reworded, "P": ADD_AFTER_SECOND}, DOC[:4] + ["Second paragraph, reworded.", "", "New paragraph.", ""] + DOC[6:])


def test_same_block_at_different_positions_of_its_class_is_one_edit():
    # Raw difflib positions 6 and 5 are the same insertion; both must dedupe after sliding.
    segs, soft = merge_edits(DOC, {"Q": [(4, 6, [])], "A": [(6, 6, ["New paragraph.", ""])],
                                   "B": [(5, 5, ["", "New paragraph."])]})
    assert [s for s in segs if s["kind"] == "edit" and s["lines"]] == [
        {"kind": "edit", "base": [6, 6], "lines": ["New paragraph.", ""], "from": ["A", "B"]}]
    assert soft == [] and merged_lines(DOC, segs) == EXPECTED


def test_different_blocks_at_one_point_stay_a_soft_conflict_after_sliding():
    segs, soft = merge_edits(DOC, {"Q": [(4, 6, [])], "A": [(6, 6, ["N1", ""])], "B": [(5, 5, ["", "N2"])]})
    assert merged_lines(DOC, segs) == DOC[:4] + ["N1", "", "N2", ""] + DOC[6:]
    assert len(soft) == 1


def test_an_insertion_into_the_deleted_paragraph_itself_is_still_a_conflict():
    segs, _ = merge_edits(DOC, {"Q": [(4, 6, [])], "P": [(5, 5, ["Extra sentence."])]})
    assert [s["kind"] for s in segs] == ["base", "conflict", "base"]


def test_a_block_does_not_double_the_separator_a_deletion_left_behind():
    base = ["### S3", "", "para3", "", "### S4", "", "para4a", "para4b"]
    check(base, {"Q": base[:4], "P": base + ["", "### S5", "", "para5"]},
          ["### S3", "", "para3", "", "### S5", "", "para5"])


def test_a_block_does_not_double_the_blank_that_follows_it():
    base = ["A", "X", "", "B"]
    check(base, {"Q": ["A", "", "B"], "P": ["A", "N", "", "X", "", "B"]}, ["A", "N", "", "B"])


NOTICE = ["Notice not fewer than thirty days before the convention, in writing to all regular members."]


def test_same_sentence_results():
    a = [NOTICE[0].replace("thirty", "forty-five")]
    delivery = [NOTICE[0].replace("in writing", "by email")]
    segs, soft = merge(NOTICE, {"A": a, "B": delivery})
    assert segs == [{
        "kind": "edit", "base": [0, 1], "from": ["A", "B"], "composed": True,
        "lines": [a[0].replace("in writing", "by email")],
    }]
    assert soft == []
    c = [NOTICE[0].replace("thirty", "sixty")]
    for sides, reason in [({"A": a, "B": delivery, "C": c}, "overlap"), ({"A": [], "B": a}, "lines")]:
        segs, _ = merge(NOTICE, sides)
        assert len(segs) == 1 and segs[0]["reason"] == reason
        assert [side["id"] for side in segs[0]["sides"]] == list(sides)
    deduped, _ = merge(NOTICE, {"A": a, "B": [a[0].replace("in writing", "by email")]})
    assert deduped[0]["lines"] == [a[0].replace("in writing", "by email")]
    assert deduped[0]["composed"] is True
    segs, _ = merge(NOTICE, {"A": a, "B": delivery}, words=False)
    assert segs[0]["reason"] == "same-sentence"
    assert rebase(NOTICE, a, delivery)["result"] == "conflict"


def test_edits_one_space_apart_conflict_as_adjacent():
    segs, _ = merge(["A vote of the members."], {"A": ["A vote of all members."], "B": ["A vote of the delegates."]})
    assert segs[0]["reason"] == "adjacent"


def test_alignment_must_be_unique():
    base = ["the board shall notify the board shall notify all members."]
    sides = {"A": ["the board shall notify all members."], "B": ["the board shall notify the board shall email all members."]}
    for order in (sides, dict(reversed(list(sides.items())))):
        segs, _ = merge(base, order)
        assert segs[0]["reason"] == "ambiguous"
        assert segs[0]["ambiguous"][0]["words"] == list(range(8))
    sides["B"] = [base[0].replace("notify", "email", 1)]
    segs, _ = merge(base, sides)
    assert segs[0]["reason"] == "ambiguous"
    segs, _ = merge(["the board meets and the board votes."], {"A": ["the chair meets and the board votes."], "B": ["the board meets and the board counts."]})
    assert segs[0]["composed"] is True


def test_ambiguous_highlights_are_local_to_the_conflict():
    base = ["red red bridge blue blue end"]
    sides = {"A": ["red bridge blue end"], "B": ["pink red bridge blue blue end"]}
    segs, _ = merge(base, sides)
    assert segs[0]["reason"] == "ambiguous"
    assert segs[0]["ambiguous"] == [{"line": 0, "words": [0, 1]}]


def test_tokens_round_trip():
    for line in ("", " lead", "trail ", "a  b", "x"):
        assert "".join(tokens(line)) == line


def test_composed_blanks_have_occurrence_owners_and_preserve_spaces():
    base = ["  Notice in writing  to all regular members within thirty days. "]
    a = [base[0].replace("writing", "[[X]]")]
    b = [base[0].replace("thirty", "[[X]]")]
    segs, _ = merge(base, {"A": a, "B": b})
    assert segs[0]["lines"] == [a[0].replace("thirty", "[[X]]")]
    assert segs[0]["blankOwners"] == [[["A"], ["B"]]]
    segs, _ = merge(base, {"A": a, "B": [a[0].replace("thirty", "[[X]]")]})
    assert segs[0]["blankOwners"] == [[["A", "B"], ["B"]]]


def test_structural_numbering():
    from check_seed import project_numbering

    fixture = json.loads((Path(__file__).resolve().parents[1] / "fixtures/structural-numbering.json").read_text())
    base, edits = fixture["base"], fixture["edits"]
    for row in fixture["cases"]:
        segments, _ = merge_edits(base, {key: edits[key] for key in row["ids"]})
        result = project_numbering(base, None, segments)
        provision = next(p for p in result["provisions"] if p["adoptedLine"] == 3)
        assert provision["resultLabel"] == row["label"], result
        assert provision["resultLine"] == row["resultLine"], result
        assert result["cleanLines"][row["resultLine"] + 1] == row["body"], result
        assert not result["diagnostics"], result

    for row in fixture["extraCases"]:
        segments, _ = merge_edits(row["base"], {"A": row["edits"]})
        result = project_numbering(row["base"], row["structure"], segments)
        assert result["cleanLines"] == row["cleanLines"], (row["name"], result)
        assert next((d["message"] for d in result["diagnostics"]), None) == row["message"], (row["name"], result)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
