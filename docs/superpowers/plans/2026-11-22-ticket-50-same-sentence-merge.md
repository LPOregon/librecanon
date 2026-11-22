# Ticket #50: Combine disjoint same-sentence edits, name genuine conflicts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **The operator stages, commits and pushes: no task runs `git add`, `git commit` or `git push`.** Each task ends with its verification instead.

**Goal:** When selected proposals change different words of the same sentence, Combined and the working passage show the combined sentence, credit every source, and flag it for review. Overlapping or too-close edits, and deletion versus rewrite, stay hard conflicts and say why.

**Architecture:** A word-level pass runs inside the existing line merge, on each hard-conflict cluster. If every member edit replaces lines one for one, and on each line the sides' word edits are separated by at least one unchanged word, the cluster becomes an ordinary `edit` segment marked `composed`. Otherwise it stays a `conflict` segment, now carrying a `reason`. Python (`tools/check_seed.py`) changes first and stays the reference. TypeScript mirrors it and must match the regenerated fixtures exactly. `rebase()` keeps sentence-level behaviour, so a rebased proposal is never silently recombined without review.

**Tech Stack:** Python 3 (`difflib`, `re`), TypeScript (`app/src/core/merge`), Svelte 5, Vitest, Playwright.

**Spec:** `SPEC.md` §1 ("Inspect the result"), §6 (merge and redline), §9 (working passage), §17 (fixtures). Issue `LPOregon/librecanon#50`. The citation half of the issue moved to #51 and is **out of scope**.

## Global Constraints

- `tools/check_seed.py` is the reference. Change Python first, regenerate both fixture sets, then port. TS must equal `fixtures/lpo-2027/combos.json` and `fixtures/lp-national-2026/combos.json` exactly.
- Tokenizer, both languages: split a line on runs of ASCII spaces, keeping them as tokens. Python `[t for t in re.split(r"( +)", line) if t]`, TS `line.split(/( +)/).filter(Boolean)`. No `\w` or `\s`, which differ between Python and JS.
- Line diff stays on SequenceMatcher. Word composition uses the alignment rule below in both languages.
- A "word" token is any token that is not all spaces.
- A `composed` key appears only when true, and is omitted otherwise. `reason` is present on every `conflict` segment.
- Conflicts still block clean Markdown and plain-text export (`nConflicts > 0`). Composed segments do not block it.
- Token-only styling. Read `docs/design/DESIGN.md` before touching Svelte or CSS. No new shared class in `ui.css` unless every screen is checked (Trap 1).
- One sentence per line in bylaws text. Never hand-edit `texts/`.
- Pre-release: edit formats in place, no compatibility shims.

## Decisions (made here; the implementer does not revisit them)

- **Compose rule (per cluster, `words=True`):**
  1. Every member edit has `i2 - i1 == len(rep)` and `i1 < i2`. Otherwise `reason = "lines"`: a side adds, removes or splits a line (this covers deletion versus rewrite).
  2. For each hull line, find the word matches common to all optimal longest-common-subsequence alignments against each side. Match ranks with multiple candidates define uncertain locations. Diff between the common anchors, retaining original ASCII space tokens and keeping the full uncertain range together. Collapse identical token edits and retain their owners. A cluster requiring more than 250,000 alignment cells stays a sentence-level conflict.
  3. Sort the unique edits by `(i1, i2)`. For every pair `e` before `f` with **different owner sets**: when their ranges meet at an uncertain alignment, use `ambiguous` and carry candidate base word ordinals. Otherwise if `f.i1 < e.i2`, use `overlap`. Otherwise, if `base_tokens[e.i2:f.i1]` has no word token, then `reason = "adjacent"`. This covers same-point insertions and an insertion touching a replacement.
  4. The first reason found wins, checking in this order: rule 1, then lines top to bottom, then pairs in sorted order. With no reason, apply every unique edit to each line and join the tokens.
- **Composed segment:** `{"kind": "edit", "base": [hs, he], "lines": composed, "from": ids in selection order, "composed": True}`.
- **Blank occurrences:** attach each marker's owner list by composed line and occurrence order, using all owners for an identical shared insertion. Use it for Redline, clean export and working-passage picks.
- **`words=False`** (rebase only): never compose. One-for-one replacements keep `reason = "same-sentence"`.
- **Status is unchanged.** `clean`, `clean-ordered` and `conflict` mean what they mean today. A composed segment is not soft and does not count as a conflict. The review indication comes from the segment.
- **Copy** (exact):
  - Conflict heading by reason:
    - `ambiguous`: "These changes could apply to more than one occurrence"
    - `overlap`: "These proposals change the same words"
    - `adjacent`: "These changes meet with no unchanged word between them"
    - `lines`: "One proposal adds, removes or splits a sentence another changes"
    - `same-sentence`: "These proposals change the same sentence"
  - Composed note: "Combined from #A and #B. Check the sentence reads as intended." Use "#A, #B and #C" for three.
- **New seed proposals** in `seed/lpo-2027.yml`, inserted after `4.2`. Each has `notes: "Synthetic test fixture for #50, not committee work; purged with texts/lpo at 1.0 (#16)."`
  - `4.3` "Sixty-day convention notice": `find: "not fewer than thirty days before the convention"` → `replace: "not fewer than sixty days before the convention"`. With 4.2 this is a genuine **overlap** conflict on "thirty".
  - `4.4` "Electronic convention notice": `find: "in writing to all regular members"` → `replace: "by email to all regular members"`. With 4.2 it **composes** (the issue's 30-to-45-day change plus a separate delivery change).
- **Update 4.2's `notes`:** it now composes with 4.0 into "All who have been registered members at least forty-five days prior to the convention shall be eligible to vote for all offices.", flagged for review.

## Review Focus

1. **Repeated words and near misses.** In "a vote of the members", A changes "the" and B changes "members". These must conflict as `adjacent`, not compose on an arbitrary alignment. Test in Task 1/2: `test_edits_one_space_apart_conflict_as_adjacent`.
2. **Whitespace round-trip.** Leading, trailing or doubled spaces and empty lines must survive composition byte for byte. Test: `test_tokens_round_trip` (both languages).
3. **Three-sided clusters.** If A and B compose but C overlaps A, the whole cluster is one conflict that shows all three sides. Test: `test_one_incompatible_side_keeps_the_whole_cluster_a_conflict`.
4. **Identical word edit plus a disjoint one.** If A and B make the same word change and A also changes another word, the result composes, the shared change applies once, and `from` lists both. Test: `test_identical_word_edit_applies_once`.
5. **Blank placeholders in a composed sentence.** If one side introduces `[[X]]`, an interactive pick for that side's blank still fills it, because `from` contains the owner. Test in Task 3: `renderMerged fills a blank inside a composed segment` in `app/src/core/redline.test.ts`.

---

### Task 1: Python reference: compose, reasons, seed cases, fixtures

**Files:**
- Modify: `tools/check_seed.py` (`merge_edits`, `merge`, `rebase`, `COMBOS`, combo print line)
- Modify: `tools/test_merge.py`
- Modify: `seed/lpo-2027.yml` (add 4.3 and 4.4, update 4.2 notes)
- Regenerate: `fixtures/lpo-2027/**`, `fixtures/lp-national-2026/**`

**Interfaces:**
- Produces:
  - `tokens(line: str) -> list[str]`
  - `compose(base, members, sides, hs, he, words)`, returning composed edit fields or conflict details
  - `merge_edits(base_lines, edits_by_id, words=True)`
  - `merge(base_lines, sides, words=True)`
  - The segment shapes above. `rebase` calls `merge_edits(..., words=False)`.

- [x] **Step 1: Write failing tests in `tools/test_merge.py`.** Use a one-sentence base `S = ["Notice not fewer than thirty days before the convention, in writing to all regular members."]`. Test names and assertions:
  - `test_disjoint_words_compose`: A `thirty→forty-five`, B `in writing→by email`. Expect one segment `{"kind": "edit", "base": [0, 1], "lines": ["Notice not fewer than forty-five days before the convention, by email to all regular members."], "from": ["A", "B"], "composed": True}`. Expect `soft == []`.
  - `test_same_word_conflicts_as_overlap`: A `thirty→forty-five`, B `thirty→sixty`. Expect a conflict with `reason == "overlap"`.
  - `test_edits_one_space_apart_conflict_as_adjacent`: base `["A vote of the members."]`, A `the→all`, B `members.→delegates.`. Expect `reason == "adjacent"`.
  - `test_deletion_versus_rewrite_is_lines`: A deletes line 0, B rewrites a word. Expect `reason == "lines"`.
  - `test_one_incompatible_side_keeps_the_whole_cluster_a_conflict`: A and B as in the compose test, plus C `thirty→sixty`. Expect one conflict whose side ids are `["A", "B", "C"]`.
  - `test_identical_word_edit_applies_once`: A `thirty→forty-five` and `in writing→by email`, B `thirty→forty-five`. Expect composed, with `from == ["A", "B"]`.
  - `test_tokens_round_trip`: for `["", " lead", "trail ", "a  b", "x"]`, assert `"".join(tokens(l)) == l`.
  - `test_rebase_never_composes`: `rebase(S, <A's text>, <B's text>)["result"] == "conflict"`.
  - Update every existing assertion on a `conflict` segment to include its `reason` (all are `"lines"` or `"overlap"`; run and read).
- [x] **Step 2: Run** `uv run tools/test_merge.py`. Expect failures on the new tests.
- [x] **Step 3: Implement** `tokens`, `compose` and the `words` flag. In `merge_edits`, the multi-member branch calls `compose` and emits a composed `edit` or a `conflict` with `reason`. `merge_edits` must not report soft conflicts from composed segments.
- [x] **Step 4: Run** `uv run tools/test_merge.py`. Expect all to pass.
- [x] **Step 5: Seed and combos.** Add 4.3 and 4.4 (Decisions). Append to `COMBOS`: `["4.2", "4.3"]  # same words -> conflict (overlap)` and `["4.2", "4.4"]  # different words of one sentence -> composed`. Change the `4.0 + 4.2` comment to `# disjoint words of one sentence -> composed, flagged`. The combo print line appends `  (combined: 4.0+4.2 at base line N)` per composed segment, and the conflict text includes the reason.
- [x] **Step 6: Regenerate and verify.**
  ```sh
  uv run tools/check_seed.py seed/lpo-2027.yml texts/lpo --fixtures fixtures/lpo-2027
  uv run tools/check_seed.py seed/lp-national-2026-test.yml texts/lp-national --fixtures fixtures/lp-national-2026
  ```
  Expected:
  - `4.0 + 4.2` is `clean`, and its merged text contains the reconciled 4.0/4.2 sentence.
  - `4.2 + 4.3` is `conflict` (overlap).
  - `4.2 + 4.4` is `clean`, containing "not fewer than forty-five days before the convention, by email to all regular members".
  - `5 + 5-alt` and national `4 + 8` stay `conflict` (lines).
  - All rebase scenarios give their expected result.

  `git diff --stat fixtures/` shows only these combos, the new proposal files and `reason` keys.

### Task 2: TypeScript port with exact fixture parity

**Files:**
- Modify: `app/src/core/merge/merge.ts`, `app/src/core/merge/merge.test.ts`
- Modify: any TS that builds a `conflict` segment literal. `npm --prefix app run typecheck` lists them.

**Interfaces:**
- Consumes: Task 1's shapes.
- Produces:
  - `export type ConflictReason = "overlap" | "adjacent" | "lines" | "same-sentence" | "ambiguous"`
  - `Segment` edit gains `composed?: true`, and conflict gains `reason: ConflictReason`
  - `export function tokens(line: string): string[]`
  - `mergeEdits(base, edits, words = true)` and `merge(base, sides, words = true)`
  - `rebase` passes `false`

- [x] **Step 1:** Mirror every new Python test in `merge.test.ts` with the same names and values. Check that the existing combos.json parity test uses `toStrictEqual`, or otherwise asserts that `composed` is absent when not true.
- [x] **Step 2:** Run `npm --prefix app test -- merge`. Expect the new tests and the fixture parity test to fail.
- [x] **Step 3:** Port `tokens`, `compose` and the flag into `merge.ts`, structured like the Python. Omit `composed` rather than set `false`.
- [x] **Step 4:** Run `npm --prefix app test` (this regenerates the snapshot and version fixture, Trap 4a) and `npm --prefix app run typecheck`. Expect both green.

### Task 3: Show it: review note, conflict reasons, Combined summary

**Files:**
- Modify: `app/src/Redline.svelte` (default `conflictLabel` from `s.reason`, and a composed note in the edit hunk's margin note)
- Modify: `app/src/core/compute.ts` (add `composedText(ids: string[]): string` beside `softText`, and `conflictText(reason: ConflictReason): string`)
- Modify: `app/src/screens/Combine.svelte` (summary lists one composed note per composed segment, in the same block and style as the soft-conflict notices at about line 475)
- Test: `app/src/core/compute.test.ts`, `app/src/core/redline.test.ts`

**Interfaces:**
- Consumes: `Segment` with `composed` and `reason` from Task 2.
- Produces: `composedText` and `conflictText` with the exact copy in Decisions. The composed hunk carries `data-composed` on its `.changed` element, for e2e selectors.

- [x] **Step 1: Write unit tests.**
  - `composedText(["4.0", "4.2"]) === "Combined from #4.0 and #4.2. Check the sentence reads as intended."`. Add a three-id case.
  - `conflictText` returns the right heading for each of the four reasons.
  - `renderMerged fills a blank inside a composed segment` (Review Focus 5).
- [x] **Step 2:** Run `npm --prefix app test`. Expect the new tests to fail.
- [x] **Step 3: Implement.**
  - The editor keeps its resolution heading and shows the conflict reason alongside it. Highlight the possible affected words for ambiguous alignments in both surfaces.
  - The working passage shares `mergeEdits` and resolves each blank with its occurrence owners. Check that the editor’s Redline shows the composed note and that ambiguous cases stay open for resolution.
  - Follow DESIGN.md margin-note placement (§7): wide layouts put the note in the margin, narrow ones inline.
- [x] **Step 4:** Run `npm --prefix app test`, `npm --prefix app run typecheck` and `npm --prefix app run build`. Expect all green. Then check `/design.html` and add a composed-hunk example if the design reference lists the hunk states.

### Task 4: Playwright: retarget conflict specs, cover the composed reading

**Files:**
- Modify:
  - `app/e2e/combine.spec.ts`
  - `app/e2e/rendering.spec.ts`
  - `app/e2e/design.spec.ts`
  - `app/e2e/passage.spec.ts`
  - `app/e2e/bylaws.spec.ts`
  - any spec whose proposal lists or counts now include 4.3 and 4.4

- [x] **Step 1: Retarget conflict specs.** Every spec that uses `sel=4.0,4.2` as **the conflict** moves to `sel=4.2,4.3`. Update the side names ("Drop #4.3 from the selection") and the article (the notice sentence, still Article XI). This covers `passage.spec.ts:289-295`, where `data-owners` becomes `"4.2 4.3"`.
- [x] **Step 2: Fix expectation lists.** Update lists that enumerate Article XI proposals. Example: `bylaws.spec.ts:37` becomes `["#3", "#4.0", "#4.1", "#4.2", "#4.3", "#4.4", "#6"]`. Find the rest by running the suite, and read each failure before changing it.
- [x] **Step 3: Add `combine.spec.ts` tests.**
  - `"disjoint edits to one sentence combine with both sources and a review note"`: `sel=4.0,4.2`. No conflict jump button. Markdown and plain-text export are enabled. The `[data-composed]` hunk shows links `#4.0` and `#4.2`. The summary shows `composedText`. Clean mode contains the reconciled sentence.
  - `"a delivery change combines with the notice-period change"`: `sel=4.2,4.4`. Clean mode contains "not fewer than forty-five days before the convention, by email to all regular members".
  - `"a genuine conflict names its reason and blocks export"`: `sel=4.2,4.3`. Heading "These proposals change the same words". Export is disabled.
  - `"deletion versus rewrite names its reason"`: `sel=5,5-alt`. Heading "One proposal adds, removes or splits a sentence another changes".
- [x] **Step 4: Verify.** Kill stale `vite preview`, `workerd` and `wrangler` processes (Trap 4). Then run `npm --prefix app test`, `npm --prefix app run build`, `npm --prefix app run e2e` and `npm --prefix app run e2e:backend`. Expect all green.

### Task 5: SPEC and issue text

**Files:**
- Modify: `SPEC.md`:
  - §6 intro (line ~671)
  - step 4, adding a "same-sentence composition" sub-bullet with the Decisions rule, the `reason` values and `words=False` for rebase
  - expected-results table: `4.0 + 4.2` becomes "clean, combined sentence flagged for review"; add `4.2 + 4.3` (hard conflict, same words) and `4.2 + 4.4` (clean, combined)
  - Conflict view example: reconcile `4.2 + 4.3`; keep the 4.0/4.2 sentence as the composed example
  - §9 working-passage paragraph (~1368): "same sentence conflict" becomes the composition rule
  - §17 seed notes (~1895) and fixture description (~1986): add 4.3 and 4.4 as synthetic
- Issue #50: edit the body to drop the citation paragraph and keep a pointer line to #51. Show the operator the diff before running `gh issue edit` (additive-edit rule).

- [x] **Step 1:** Make the SPEC edits. Check that there are no stale "4.0 + 4.2 … hard conflict" claims left: `grep -n "4.0 + 4.2\|4\.0 → 4\.2" SPEC.md`.
- [x] **Step 2:** Re-run both `check_seed.py` commands and `uv run tools/test_merge.py`, so the docs match the code. Expect all green.

### Ticket close-out (CLAUDE.md ticket workflow)

Astra (low) reviewed the uncommitted diff after all checks passed. The fixes limit ambiguity
highlights to the conflicting edits, test token round-trips and public rebase, and update
the Python merge descriptions. Python checks, both fixture sets, typecheck, build, 1,475
unit tests, 406 frontend Playwright tests and 25 backend Playwright tests passed again.
The issue body points to #51 for citation scanning. Close #50 after the operator confirms the push.
