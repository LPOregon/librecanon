# UI Slice 5: Combined Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert `app/src/screens/Combine.svelte` from the old unstyled markup to the DESIGN.md §8 Combined screen (selection rail, sticky toolbar, summary line, change jumper, phone sheet, empty state), keeping every existing control and behaviour, and build the three shared components DESIGN §7 left for first use (`Seg`, `Toast`, `Sheet`). Also draw a hunk whose changed line is a `## `/`### ` heading as a heading (slice 4 carry-over).

**Architecture:** Markup-and-styles slice with one pure core helper. Most classes already exist in `ui.css` (`.workspace`, `.rail`, `.sticky-tools`, `.toolbar`, `.seg`, `.row.is-compact`, `.jumper`, `.menu`, `.toast`, `dialog.sheet`, `.empty`, `.notice`, `.chip`); this slice rewrites `Combine.svelte`, adds `Seg.svelte`, `Toast.svelte`, `Sheet.svelte`, four icon paths, a handful of `ui.css` rules (rail pinned foot, responsive visibility, summary line, selection button, scroll margin, print), one token (`--tools-h`), and updates `design.html` to the final markup. The one core addition is `passageBlocks` in `core/redline.ts` (unit-tested), used by `Redline.svelte`. The rail's markup is one Svelte snippet rendered twice: in the desktop `aside.rail` and inside the phone `Sheet` (mounted only while open).

**Tech Stack:** Svelte 5 (`$state`, `$derived`, `$bindable`, snippets, `generics`), plain CSS, vitest, Playwright e2e with snapshot interception.

**Spec:** `docs/design/DESIGN.md` §6 (shell offsets), §7 (Panel/rail, Sheet, Popover, Toast, Segmented control, Row, Redline, Empty), §8 Combined, §9 (motion), §10 (writing), §11 (never), §12 (builder method incl. side-by-side comparison); `SPEC.md` §8 (Combined, Export, Present, Easter eggs); brief in `HANDOFF.md` "UI overhaul" slice 5.

**Status:** Draft for review. Execution deferred: do not execute until the operator approves.

## Global Constraints

- Markup and styles only. `app/src/core/` changes are exactly two: `core/redline.ts` gains `PassageBlock` and `passageBlocks` (Task 2 Step 3, code given), and `core/redline.test.ts` gains its tests (Task 1 Step 3, code given). No other core file, no change to any existing core function. If a step seems to need more, stop and put it in the report.
- Tokens only: every colour, size, space, radius, duration is a `var(--*)`. Scoped `<style>` covers layout only. Layout keywords and structural values are allowed (`display`, `position`, `flex`, `grid-template-*`, `z-index`, `0`, `none`, `100%`, `auto`, `content: ""`, `inherit`), plus the breakpoints `48rem` (viewport media queries, DESIGN §7) and `52rem` (container query, already in `ui.css`) and the existing Present-mode inline `style="font-size: 1.4em; line-height: 1.6"` on `main` (kept as is; slice 10 sweeps it). `PRINT_CSS` in `Combine.svelte` stays exactly as it is (print is slice 10).
- No raw HTML from any source (Markdown rendering untouched); no new dependency; CSP unchanged; hash routing preserved exactly. Core modules never import Svelte.
- One gold thing at most: this screen has no gold button (judgement 8). Gold appears only in selected-row wash and bar, and the nav count badge.
- e2e selectors are role/label-based. The only class selectors allowed in tests: `.doc`, `.hunk`, `.note`, `.gap`, `.conflict`, `.version`, `.text`, `ul.rows`, `.chip.is-warn`, `ins`, `del` (all already used by earlier specs), and ids `#hunk-bylaws-N`.
- Test results and screenshots go to `$SCRATCH` (the session scratchpad dir; export it once). Never into the repo. Open and review every screenshot before the session ends.
- NEVER `git add` or `git commit` (the operator commits). NEVER log a token or secret.
- Run checks with exit codes visible (`; echo "exit $?"`); `| tail` masks failures.
- Kill any running `vite preview` before every Playwright run (`pkill -f "vite preview"`), and rebuild first (`npm --prefix app run build`): e2e runs against the built app, and Playwright reuses a server already on port 4173 (a stale `dist`).
- The working tree may hold uncommitted edits from other work (`HANDOFF.md` is modified). Leave them as they are. This slice does not modify `DESIGN.md`, `SPEC.md` or `HANDOFF.md`.

## Settled before this plan (do not do, do not raise)

- (a) Heading hunks: strip the `## `/`### ` marker and draw the hunk's text as a heading, in `Redline.svelte`, via a pure helper in `core/redline.ts` (Task 2).
- (b) Gap buttons showing in Present mode are accepted.
- (c) "Without objection" and "as amended" chips belong to broker Slice C: not built, not stubbed. `StatusChip` is untouched.
- (d) "N conflicts with your selection" counts on the Proposals list wait for core work. This slice only links to conflicts already computed on this screen. `Proposals.svelte` is untouched.
- (e) The location format ("VII Sec. 4" versus "Art. V §1") is undecided; keep today's. The rail shows no location.
- Present keeps working as it does now, with no further design effort (DESIGN §8).
- Phone popover/sheet breakpoint is 48rem (`ui.css` and `Popover.svelte` agree). Not touched.

## Judgement calls (decided here; implementer does not revisit)

1. **One rail snippet, two homes.** `railBody` renders in `aside.rail` (hidden by `ui.css` below 48rem) and inside `<Sheet>`; the sheet mounts its children only while open. Why: one source of truth, and no duplicate labels in the DOM while the sheet is closed.
2. **Rail groups by the explicit selection (`cur.ids`)**, not `effIds`; a pulled-in ancestor stays in "Not selected" unchecked and is named in the rail foot's "Combining: …" line. Why: checkbox state and group must agree; today's checkbox already reads `cur.ids`.
3. **Rail filter** shows when the set has more than 12 proposals (DESIGN §8), matches id (a leading `#` ignored) and title, case-insensitive substring, and filters only "Not selected". Why: hiding a selected row would hide state. The "Not selected" count is the number shown.
4. **Focus survives a toggle.** A toggled row moves between groups (a DOM move drops focus), so `toggleKeep` re-focuses the same checkbox after `tick()`, found by `data-id` inside the same `.rail-body`. Why: keyboard users must not lose their place.
5. **Rail row markup is the `design.html` row:** `.row.is-compact`, check cell (name "Select #id"), the id as a link to the proposal, the title as plain one-line text with a `title` attribute, and a `.meta` line with the status word (or "Withdrawn") plus the short `BehindBadge` when behind. Why: DESIGN §8 rail row and `design.html`; the title is the shrinkable text, so it carries the full-title tooltip. This inverts DESIGN §7's list-row rule (id plain, title the link): a rail-compact exception, recorded in DESIGN §7 (already written, 2026-11-14; the builder does not touch DESIGN.md). Withdrawn rows are `is-withdrawn` with a disabled checkbox.
6. **Warnings live in the rail foot and in a phone-only copy.** The `warnings` snippet (withdrawn note, left-out proposals, declared alternatives) renders in `.rail-foot` (DESIGN: "pinned at the bottom") and again in a `.only-narrow` block above the document, because on a phone the rail is closed in a sheet and a silently dropped proposal must still be seen. Tests use `.filter({ visible: true })` because both copies are in the DOM and exactly one is displayed.
7. **Soft-conflict notes stay in the document column** (all widths), directly under the summary line: they carry an action ("Swap order") that belongs next to the document. Text and button name are unchanged.
8. **No gold on this screen.** Share, Export, Present and Exit present are quiet (`btn is-plain` / `btn`). Why: DESIGN allows at most one gold button and none of these is the screen's primary action.
9. **Toolbar actions are drawn twice, hidden by width.** At 48rem and wider: Share, Export (popover `export-menu`), Present. Below: one "More actions" icon button opening popover `more-menu` (Share, Markdown, Copy as plain text, Print, Notice, Present). Visibility classes `only-wide` / `only-narrow` live in `ui.css` so `design.html` uses the same ones. Menu items hide their popover with `popovertargetaction="hide"`. Why: DESIGN §8; native popover needs no JS to close.
10. **Menu wording follows DESIGN:** Share, Markdown, Copy as plain text, Print, Notice (toggles to "Hide notice"), Present (toggles to "Exit present" in Present). Old names ("Share link", "Copy text") are renamed.
11. **Toasts.** Share says "Link copied"; Copy as plain text says "Text copied"; a failed copy says "Couldn’t copy the link" / "Couldn’t copy the text". Markdown, Print and Notice show no toast (the browser or the page itself responds). Why: DESIGN §7 ("say what was copied").
12. **`Toast.svelte`** is an always-mounted `<div role="status" aria-live="polite">` holding a `.toast` while text is set, with `export function show(text)` that re-arms a 6000 ms timer on each call. Why: a live region must exist before its text changes; re-arming makes a second Share restart the clock.
13. **`Seg.svelte`** is a generic radio fieldset (`generics="T extends string"`, `bind:value`), legend visually hidden. e2e selects a view with `getByRole("radio", { name }).check({ force: true })`. Why: `.seg` hides the radios (`opacity: 0; pointer-events: none`), so Playwright's actionability check would otherwise refuse; force clicks the input's position, which the label covers.
14. **`Sheet.svelte`** is a native `<dialog class="sheet">` with `showModal()`/`close()` driven by `open` (`$bindable`), a header with title and Close button (the phone grab bar is `dialog.sheet::before` in `ui.css`, DESIGN §7; no markup), a `.body` that mounts children only while open, Esc closing natively, and focus returning to the opener natively. No backdrop-click close (DESIGN says only Esc and the close button). Opened by the fixed `Selection · N` button (`.sel-btn`).
15. **Summary line** = word-count chip, combined-state chip, and a conflicts control. Word chip text: `+33 words`, `−16 words` (real minus U+2212), `0 words`, singular `1 word`; omitted while any conflict remains (no merged text to count). State chip text: no proposals actually merged → `Nothing combined`; status `conflict` → `Combined with conflicts`; `clean-ordered` → `Combined in automatic order`; `clean` with five or more merged proposals and easter eggs on → `Combined cleanly: no coercion required` (SPEC §8 "voluntary exchange"); otherwise `Combined cleanly`. Chips are plain `.chip` (no new colours; DESIGN §3). The conflicts control appears only with conflicts and reads `1 conflict` / `N conflicts`.
16. **The conflicts control is a `<button class="btn is-plain">`, not an `<a href="#…">`.** Why: this app routes on the hash, so a fragment link would navigate. It scrolls the first `.workspace .conflict` into view.
17. **Voluntary exchange counts `mergeIds`** (proposals actually merged, not left-out ones), and needs status exactly `clean` (no hard and no soft conflicts). It did not exist in today's code; this slice builds it, gated by `snapshot.easterEggs`.
18. **Easter eggs obey `snapshot.easterEggs`:** `eggs = ($snapshot?.easterEggs ?? true) !== false` (absent means on, as `NotFound.svelte` does). It gates the porcupine, the voluntary-exchange wording and the TANSTAAFL listener. Present mode and print still hide them.
19. **Change jumper** (`.jumper`, fixed bottom right) shows in Redline and Changes only, not in Clean (no hunks are drawn) and not in Present. It counts hunks (`groupHunks`), reads `– / M` before the first hunk reaches the landing line, `N / M` after. The landing line is the hunk's own `scroll-margin-top` (`calc(var(--bar-h) + var(--tools-h))`), so a hunk counts as current exactly when a jump put it there. At the very bottom of a scrolled page the last hunk counts as current. `p`/`n` call the same `jump`, ignored while typing in a text field, a select or an editable region, and with Ctrl/Cmd/Alt held. Present keeps its own untouched `n`/`p` handler.
20. **`--tools-h: 10rem`** (new token) and a `scroll-margin-top` on `.hunk` and `.conflict`. Why: the sticky toolbar plus summary line covers about 7 rem (about 10 rem when the toolbar wraps at 820); jumps must land below it.
21. **Empty state.** With nothing effective to show, the column holds the `.empty` block ("Nothing selected yet." / "Choose proposals to read the rules as they would be with those changes made." / quiet link button "Go to proposals" to `#/<set>`), the phone-only warnings, and nothing else (no toolbar, summary, jumper); the rail stays so a proposal can be ticked. Copy is the `design.html` empty state.
22. **Heading hunks (carry-over a).** `passageBlocks(oldLines, newLines)` returns one block per non-blank line when either side holds a `## `/`### ` line, with the marker removed and the level kept; equal line counts diff line against line (level from the new line); unequal counts print the old lines struck, then the new lines added. `Redline.svelte` draws level 2/3 blocks as `h2`/`h3`, level 0 as `p`. Passages with no heading line are untouched (still one inline `<p>`). Why: real data has both shapes (#3 retitles `## Article XI`, #9 inserts `### Sec. 6` with paragraphs).
23. **A visually-hidden `<h1>Combined text</h1>`** gives the page its one h1. Each document keeps an `h2.doc-title` with its title (the redline prints no `# ` line), followed by its procedure chip, as today.
24. **Procedure.** Rail foot: label "Procedure", the strictest `ProcBadge` (`warn` when exceptional), and its detail as a `.meta` line. Per-document `ProcBadge` under each document title stays (`warn` when exceptional). Ordinary labels still print here (unlike list rows), because this is the one place the procedure is the answer.
25. **Notice view keeps today's markup** (no design exists; M3 replaces it). Only changes: both sections get `id="notice"`, the "Update all" button gets `class="btn"`, the block moves into a snippet used in both layouts, and choosing Notice scrolls it into view (`scroll-margin-top` from the same two tokens).
26. **Present** shows: an "Exit present" quiet button (replaces the toolbar), the summary line (the porcupine is hidden, the rest as in normal mode), warnings, soft-conflict notes, then the documents, as today. No rail, jumper, sheet or `Selection` button.
27. **Typing guard for `n`/`p`:** ignore when the target is a `TEXTAREA`, a `SELECT`, an editable region, or an `INPUT` whose type is not `checkbox`, `radio` or `button`. The TANSTAAFL listener keeps its existing guard (INPUT, TEXTAREA, editable).
28. **Touch targets.** Under `(pointer: coarse)` compact rows get 2.75rem columns and `--s-3` vertical padding (44 px). Checked by measurement in Task 5, not by an automated test (media emulation is unreliable).
29. **`design.html` is updated in this slice** to the final markup (rail with pinned foot, toolbar, popovers, summary line, jumper, `Selection · 3` button and sheet demo, a div toast). Why: DESIGN §12 says anything missing is added to `ui.css` and `design.html` first, in the same style.

## Behaviour inventory: every control and behaviour in today's `Combine.svelte` and where it goes

| Today | New home |
|---|---|
| Selection checkboxes per proposal, disabled when withdrawn, ordered by set order (`toggle`) | Rail rows (`Select #id`), same `toggle`, `toggleKeep` wrapper (judgements 2, 4, 5); phone: same rows in the sheet |
| "Effective: #a, #b" paragraph | Rail foot `.meta` "Combining: #a, #b" (only when non-empty; the empty case is the empty state) |
| Per-proposal status label | Rail row `.meta` (status word, "Withdrawn" when withdrawn) |
| `BehindBadge` per proposal | Rail row `.meta`, `short` chip |
| Order swaps: "Soft conflict in …" + "Swap order" (`write({ order })`) | `orderNotes` under the summary line; text and button name unchanged (judgement 7) |
| Blank picks written to the URL (`pick`, `blank.<id>.<name>`) | Unchanged: Redline margin-note pickers call `pick` |
| "Procedure: <badge>" paragraph | Rail foot Procedure block (judgement 24) |
| Per-document `<h2>` + `ProcBadge` | `h2.doc-title` + `ProcBadge` (warn when exceptional) |
| "+N words vs base" | Word-count chip in the summary line (judgement 15) |
| Porcupine svg (net reduction) | Beside the word chip, `eggs` and not Present (judgement 18); same svg, same accessible name |
| Voluntary-exchange wording | Not in today's code (SPEC §8 only). Built now as the state chip variant (judgements 15, 17) |
| TANSTAAFL key sequence + toast | Same listener, gated by `eggs`; the toast is `toaster.show(...)` |
| Present / Exit present button, `present=1` in the URL | Toolbar "Present" (≥48rem) or More menu (phone); "Exit present" in Present (judgement 26) |
| Present `n`/`p` handler and `hunk-{doc}-{i}` / `doc-{doc}` anchors | Handler untouched; ids now stamped in every mode (jumper), `hunkIds` kept for Present |
| Share link button (copies URL) | "Share" + toast "Link copied" |
| Markdown button (downloads `combine.md`) | Export → Markdown (same `downloadMd`) |
| Copy text button | Export → Copy as plain text + toast "Text copied" |
| Print button (`window.print()`) | Export → Print |
| Notice / Hide notice toggle and the notice body, "Update all" | Export → Notice / Hide notice; body in `noticeView` (judgement 25) |
| Withdrawn note (`#x was withdrawn`) from `dropWithdrawn` URL cleanup | `warnings` snippet: rail foot and phone-only copy (judgement 6) |
| Left-out (conflict-behind) note | `warnings` snippet as `.notice`; copy rewritten in plain words |
| "Declared alternatives selected together" warning | `warnings` snippet as `.notice`; text from core, unchanged |
| Per-version Drop buttons in a conflict | Unchanged: Redline `onDrop={drop}` |
| `EditPopover` + `Editor` (highlight to edit) | Unchanged, same position at the top of `main` |
| "Select proposals to combine." | Empty state (judgement 21) |
| View `<select>` (Redline / Clean / Changes only) | `Seg` (judgement 13) |
| URL back/forward sync `$effect` and `dropWithdrawn` cleanup | Unchanged |
| Inline `PRINT_CSS` | Unchanged |
| New: conflicts control, jumper and `n`/`p`, `Selection · N` sheet, More menu, Toast, empty state | Judgements 9, 14, 16, 19, 21 |

## Files

- Create: `app/src/Seg.svelte`, `app/src/Toast.svelte`, `app/src/Sheet.svelte` (Task 3)
- Modify: `app/src/core/redline.ts` (adds `PassageBlock`, `passageBlocks`; Task 2), `app/src/Redline.svelte` (heading hunks; Task 2), `app/src/Icon.svelte` (four paths; Task 3), `app/src/tokens.css` (one token; Task 3), `app/src/ui.css` (Task 3), `app/design.html` (Task 3), `app/src/screens/Combine.svelte` (full rewrite; Task 4)
- Modify (tests): `app/src/core/redline.test.ts` (import line + one `describe`, Task 1), `app/e2e/combine.spec.ts` (two tests changed, 22 added, Task 1)
- Not modified: any other `core/` file, `Proposals.svelte`, `Proposal.svelte`, `Bylaws.svelte`, `Editor.svelte`, `EditPopover.svelte`, `Popover.svelte`, `BehindBadge.svelte`, `StatusChip.svelte`, `ProcBadge.svelte`, `App.svelte`, other specs, `DESIGN.md`, `SPEC.md`, `HANDOFF.md`.

## Review Focus

Failure modes the spec implies; each has a test in the task named.

- Selected rows come first and a ticked row keeps keyboard focus after it moves (Task 1 "rail groups the selection first").
- The filter exists only above 12 proposals and never hides a selected row (Task 1 "rail filter").
- A shared link naming a withdrawn proposal drops it, says so, and disables its checkbox; a conflict-behind proposal is left out and flagged, in the layout that shows it (Task 1 "withdrawn", "left out").
- Every view the segmented control offers works; Clean has no jumper (Task 1 "view control").
- The word chip, its sign and plural, the state chip, the porcupine, and the voluntary-exchange wording at exactly five merged proposals (Task 1 "summary line", "voluntary exchange"). Eggs off turns off all three egg behaviours (Task 1 "easter_eggs false").
- TANSTAAFL still fires, outside inputs (Task 1 "tanstaafl").
- Conflict link scrolls to the first conflict from far away (Task 1 "conflicts link").
- The jumper counts hunks, starts at "–", steps with its buttons and with `n`/`p`, and the landing is visible (Task 1 "jumper").
- Nothing selected: empty state, rail still usable (Task 1 "empty state").
- Share, Markdown, Copy as plain text, Print, Notice each do their thing (Task 1, five tests).
- Phone: rail hidden, sheet opens, selection edits write to the URL, Esc closes and focus returns; actions collapse into More (Task 1, two tests).
- Present: chrome gone, `n` still jumps, Exit returns (Task 1 "Present").
- Heading hunks: an edited heading and an inserted section draw as headings without a `## ` (Task 1 two e2e tests; `passageBlocks` unit tests).
- 360 px has no horizontal scroll with the new chrome (existing `design.spec.ts` routes, unchanged; re-run in Task 4).
- A 140-character title in the rail, 60 proposals in the rail, and a wrapped toolbar at 820 do not break the layout (Task 5 state screenshots; no automated test).
- Touch targets in the sheet are at least 44 px (Task 5 measurement).

---

### Task 1: Baseline, then tests red-first (unit and e2e)

**Files:**
- Modify: `app/src/core/redline.test.ts` (import line changed, one `describe` added)
- Modify: `app/e2e/combine.spec.ts` (import line and two tests changed, helpers and 22 tests added)

**Interfaces:**
- Consumes: local snapshot (`app/public/data/snapshot.json`). Facts used by the tests, all computed with the real merge: `lpo` has 15 proposals; `sel=2` merges clean, +33 words, 1 hunk; `sel=1` −16 words; `sel=2,4.1` has 2 hunks (base lines 156 and 248 of 337); `sel=4.0,4.2` is a conflict (1 conflict at base line 245, no word delta); `sel=1,2,3,4.1` is clean (4 proposals); `sel=1,2,3,4.1,6` is clean (5 proposals, +69 words); `sel=3` edits `## Article XI – Nominating Conventions` to `… Methods` and one paragraph; `sel=9` inserts `### Sec. 6. Attendance and Vacancies` plus four lines of text; `sel=2,3,4.2,6,7,8,9` has one soft conflict; `4.1` carries blank `X`; no proposal is withdrawn or behind (tests patch the snapshot). `lp-national` has 6 proposals (no rail filter).
- Produces: failing tests that Tasks 2 to 4 turn green. No production code.

- [ ] **Step 1: Record the baseline before touching anything**

```
export SCRATCH=<the session scratchpad dir>
npm --prefix app test; echo "unit exit $?"
pkill -f "vite preview"; npm --prefix app run build; echo "build exit $?"
npm --prefix app run e2e -- --output=$SCRATCH/e2e-slice-5-baseline; echo "e2e exit $?"
gzip -c app/dist/assets/*.js | wc -c; gzip -c app/dist/assets/*.css | wc -c
find app/dist -name "*.woff2" -exec cat {} + | wc -c
```

Write down: passing unit tests (expect **310**), passing e2e tests (expect **55**), JS and CSS gzipped bytes, woff2 total. If any number differs or any test fails, stop and report: the baseline is broken.

- [ ] **Step 2: Update the two tests that select the view with the old `<select>`**

In `app/e2e/combine.spec.ts` change line 1 to:

```ts
import { expect, test, type Page } from "@playwright/test";
```

In the tests "gap button collapses and expands unchanged sections" and "gap stays expanded when the selection changes", replace each line

```ts
  await page.getByLabel("View").selectOption("changes-only");
```

with

```ts
  await page.getByRole("radio", { name: "Changes only" }).check({ force: true });
```

Why changed: the view control becomes a segmented control of radios (judgement 13); `force` because `.seg` hides the inputs under their labels.

- [ ] **Step 3: Add the `passageBlocks` unit tests**

In `app/src/core/redline.test.ts` change the import line to:

```ts
import { bodyStart, diffWithBlanks, fillBlanks, groupHunks, passageBlocks, type DiffPart } from "./redline";
```

and append exactly:

```ts
describe("passageBlocks", () => {
  /** One side of a block's diff, markers restored; `skip` leaves a side out. */
  const side = (parts: DiffPart[], skip: "del" | "ins"): string =>
    parts
      .filter((p) => p.change !== skip)
      .flatMap((p) => p.tokens)
      .map((t) => ("blank" in t ? `[[${t.blank}]]` : t.text))
      .join("");

  it("is null when no line is a ## or ### heading", () => {
    expect(passageBlocks(["a"], ["b"])).toBeNull();
    expect(passageBlocks(["# Title"], ["# Title two"])).toBeNull();
  });

  it("draws an edited heading as one heading block with the marker removed", () => {
    const blocks = passageBlocks(["## Article XI – Conventions"], ["## Article XI – Methods"])!;
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.level).toBe(2);
    expect(side(blocks[0]!.parts, "ins")).toBe("Article XI – Conventions");
    expect(side(blocks[0]!.parts, "del")).toBe("Article XI – Methods");
  });

  it("splits an inserted section into a heading block and one block per line, blanks dropped", () => {
    const blocks = passageBlocks([], ["", "### Sec. 6. Attendance", "", "Text one.", "Text two."])!;
    expect(blocks.map((b) => b.level)).toEqual([3, 0, 0]);
    expect(blocks.every((b) => b.parts.every((p) => p.change === "ins"))).toBe(true);
    expect(side(blocks[0]!.parts, "del")).toBe("Sec. 6. Attendance");
  });

  it("strikes a deleted section", () => {
    const blocks = passageBlocks(["### Section 4", "", "Old."], [])!;
    expect(blocks.map((b) => b.level)).toEqual([3, 0]);
    expect(blocks.every((b) => b.parts.every((p) => p.change === "del"))).toBe(true);
  });

  it("with unequal line counts prints the old lines struck, then the new lines added", () => {
    const blocks = passageBlocks(["## A"], ["## B", "Para."])!;
    expect(blocks.map((b) => b.level)).toEqual([2, 2, 0]);
    expect(blocks.map((b) => b.parts[0]!.change)).toEqual(["del", "ins", "ins"]);
  });

  it("with equal counts diffs line against line and keeps blank markers whole", () => {
    const blocks = passageBlocks(["### Quorum", "Needs [[X]] members."], ["### Quorum", "Needs [[X]] members now."])!;
    expect(blocks.map((b) => b.level)).toEqual([3, 0]);
    expect(blocks[0]!.parts.every((p) => p.change === "same")).toBe(true);
    expect(blocks[1]!.parts.flatMap((p) => p.tokens).some((t) => "blank" in t && t.blank === "X")).toBe(true);
    expect(side(blocks[1]!.parts, "del")).toBe("Needs [[X]] members now.");
  });
});
```

- [ ] **Step 4: Run the unit tests to see them fail**

Run: `npm --prefix app test; echo "exit $?"`
Expected: the six new tests fail (`passageBlocks is not a function`), everything else passes (310 passing).

- [ ] **Step 5: Add helpers to `app/e2e/combine.spec.ts`**

Directly under the import line add:

```ts
const rail = (page: Page) => page.getByRole("complementary", { name: "Selection" });

/** Rewrite the snapshot in flight; `fn` receives the whole parsed snapshot. */
async function patch(page: Page, fn: (json: any) => void) {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    fn(json);
    await route.fulfill({ response: res, json });
  });
}
const lpo = (json: any) => json.sets.find((s: { id: string }) => s.id === "lpo");
const proposal = (json: any, id: string) => lpo(json).proposals.find((p: { id: string }) => p.id === id);
```

- [ ] **Step 6: Append the e2e tests (rail, notes, summary, eggs)**

Append to the end of `app/e2e/combine.spec.ts` exactly:

```ts
test("rail groups the selection first and keeps focus when a row moves", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  const lists = rail(page).locator("ul.rows");
  await expect(lists).toHaveCount(2);
  await expect(lists.nth(0).getByRole("checkbox")).toHaveCount(1);
  await expect(lists.nth(0).getByRole("checkbox", { name: "Select #2", exact: true })).toBeChecked();
  await expect(lists.nth(1).getByRole("checkbox")).toHaveCount(14);
  await expect(rail(page).getByText("Not selected", { exact: true })).toBeVisible();
  const box = rail(page).getByRole("checkbox", { name: "Select #4.2", exact: true });
  await box.check();
  await expect(page).toHaveURL(/sel=2,4\.2/);
  await expect(lists.nth(0).getByRole("checkbox")).toHaveCount(2);
  await expect(box).toBeFocused();
  await box.uncheck();
  await expect(page).toHaveURL(/sel=2$/);
  await expect(box).toBeFocused();
});

test("rail filter shows above 12 proposals and filters only the unselected rows", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  await rail(page).getByRole("searchbox", { name: "Filter proposals" }).fill("#4.2");
  await expect(rail(page).getByRole("checkbox")).toHaveCount(2);
  await expect(rail(page).getByRole("checkbox", { name: "Select #2", exact: true })).toBeChecked();
  await expect(rail(page).getByRole("checkbox", { name: "Select #4.2", exact: true })).toBeVisible();
  await page.goto("/#/lp-national/combine?sel=4");
  await expect(rail(page).getByRole("searchbox")).toHaveCount(0);
});

test("a link naming a withdrawn proposal drops it and says so", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "9"), { state: "closed", merged: false, labels: [] }));
  await page.goto("/#/lpo/combine?sel=2,9");
  await expect(page.getByText("#9 was withdrawn.").filter({ visible: true })).toBeVisible();
  await expect(page).toHaveURL(/sel=2$/);
  await expect(rail(page).getByRole("checkbox", { name: "Select #9", exact: true })).toBeDisabled();
});

test("a proposal that conflicts with newer text is left out and flagged", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").behind = { onto: "main", result: "conflict" };
  });
  await page.goto("/#/lpo/combine?sel=2,7");
  await expect(page.getByText(/Left out of the combination/).filter({ visible: true })).toContainText("#7");
  const row = rail(page).getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: "Select #7", exact: true }) });
  await expect(row.locator(".chip.is-warn")).toHaveText("Behind: conflict");
});

test("the view control switches Redline, Clean and Changes only", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  await expect(page.getByRole("radio", { name: "Redline" })).toBeChecked();
  await expect(page.locator(".doc ins").first()).toBeVisible();
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(page.locator(".doc ins")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Changes", exact: true })).toHaveCount(0);
  await page.getByRole("radio", { name: "Changes only" }).check({ force: true });
  await expect(page.locator(".doc .hunk")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Changes", exact: true })).toBeVisible();
});

test("summary line shows the word change, the state and the porcupine only on a net cut", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  await expect(page.getByText("+33 words", { exact: true })).toBeVisible();
  await expect(page.getByText("Combined cleanly", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /porcupine approves/ })).toHaveCount(0);
  await page.goto("/#/lpo/combine?sel=1");
  await expect(page.getByText("−16 words", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /porcupine approves/ })).toBeVisible();
});

test("five or more proposals combining cleanly earn the voluntary-exchange wording", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=1,2,3,4.1");
  await expect(page.getByText("Combined cleanly", { exact: true })).toBeVisible();
  await page.goto("/#/lpo/combine?sel=1,2,3,4.1,6");
  await expect(page.getByText("Combined cleanly: no coercion required", { exact: true })).toBeVisible();
});

test("easter_eggs false turns off the porcupine, the exchange wording and tanstaafl", async ({ page }) => {
  await patch(page, (json) => {
    json.easterEggs = false;
  });
  await page.goto("/#/lpo/combine?sel=1");
  await expect(page.getByText("−16 words", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /porcupine approves/ })).toHaveCount(0);
  await page.keyboard.type("tanstaafl");
  await expect(page.getByRole("status")).not.toContainText("free lunch");
  await page.goto("/#/lpo/combine?sel=1,2,3,4.1,6");
  await expect(page.getByText("Combined cleanly", { exact: true })).toBeVisible();
});

test("typing tanstaafl shows the free-lunch toast", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  await page.keyboard.type("tanstaafl");
  await expect(page.getByRole("status")).toContainText("free lunch");
});

test("the conflicts link jumps to the first conflict", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=4.0,4.2");
  await expect(page.getByText("Combined with conflicts", { exact: true })).toBeVisible();
  const block = page.locator(".doc .conflict").first();
  await expect(block).not.toBeInViewport();
  await page.getByRole("button", { name: "1 conflict", exact: true }).click();
  await expect(block).toBeInViewport();
});

test("the jumper and the n and p keys walk the changes", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2,4.1");
  const jumper = page.getByRole("group", { name: "Changes", exact: true });
  await expect(jumper).toContainText("– / 2");
  await page.getByRole("button", { name: "Next change" }).click();
  await expect(jumper).toContainText("1 / 2");
  await expect(page.locator("#hunk-bylaws-0")).toBeInViewport();
  await page.keyboard.press("n");
  await expect(jumper).toContainText("2 / 2");
  await expect(page.locator("#hunk-bylaws-1")).toBeInViewport();
  await page.keyboard.press("p");
  await expect(jumper).toContainText("1 / 2");
  await expect(page.locator("#hunk-bylaws-0")).toBeInViewport();
});

test("nothing selected shows the empty state and keeps the rail usable", async ({ page }) => {
  await page.goto("/#/lpo/combine");
  await expect(page.getByText("Nothing selected yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to proposals" })).toHaveAttribute("href", "#/lpo");
  await expect(rail(page).getByRole("checkbox")).toHaveCount(15);
  await expect(page.getByRole("radio", { name: "Redline" })).toHaveCount(0);
  await rail(page).getByRole("checkbox", { name: "Select #2", exact: true }).check();
  await expect(page.getByRole("radio", { name: "Redline" })).toBeChecked();
});
```

- [ ] **Step 7: Append the e2e tests (toolbar actions, phone, Present, heading hunks)**

Append exactly:

```ts
test("Share copies the link and says so", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/lpo/combine?sel=2");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("/#/lpo/combine?sel=2");
});

test("Export > Markdown downloads combine.md", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Markdown", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("combine.md");
});

test("Export > Copy as plain text copies the combined text and says so", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/lpo/combine?sel=2");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Copy as plain text", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Text copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^# Libertarian Party of Oregon Bylaws/);
});

test("Export > Print opens the print dialog", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  await page.evaluate(() => {
    const w = window as unknown as { printed: number };
    w.printed = 0;
    window.print = () => {
      w.printed++;
    };
  });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
});

test("Export > Notice shows the notice and Hide notice removes it", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Notice", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Notice of proposed amendments" })).toBeVisible();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Hide notice", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Notice of proposed amendments" })).toHaveCount(0);
});

test("phone: the selection opens in a sheet, edits the URL, and focus returns on Esc", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/lpo/combine?sel=2,4.1");
  await expect(rail(page)).toBeHidden();
  await page.getByRole("button", { name: "Selection · 2" }).click();
  const sheet = page.getByRole("dialog", { name: "Selection" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("checkbox", { name: "Select #4.2", exact: true }).check();
  await expect(page).toHaveURL(/sel=2,4\.1,4\.2/);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: "Selection · 3" })).toBeFocused();
});

test("phone: the actions collapse into the More menu", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/lpo/combine?sel=2");
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "More actions" }).click();
  for (const name of ["Share", "Markdown", "Copy as plain text", "Print", "Notice", "Present"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Link copied");
});

test("Present hides the chrome, keeps n and p, and exits", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2,4.1");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page).toHaveURL(/present=1/);
  await expect(rail(page)).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Changes", exact: true })).toHaveCount(0);
  await page.keyboard.press("n");
  await expect(page.locator("#hunk-bylaws-0")).toBeInViewport();
  await page.getByRole("button", { name: "Exit present" }).click();
  await expect(rail(page)).toBeVisible();
});

test("an edited heading is drawn as a heading with the marker removed", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=3");
  const heading = page.locator(".doc .hunk").getByRole("heading", { level: 2, name: /Article XI – Nominating/ });
  await expect(heading).toBeVisible();
  await expect(heading.locator("del")).toContainText("Conventions");
  await expect(heading.locator("ins")).toContainText("Methods");
  await expect(page.locator(".doc .hunk").getByText(/^#{2,3} /)).toHaveCount(0);
});

test("an inserted section keeps its heading and its paragraphs", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=9");
  const hunk = page.locator(".doc .hunk");
  await expect(hunk.getByRole("heading", { level: 3, name: "Sec. 6. Attendance and Vacancies" })).toBeVisible();
  await expect(hunk.getByText("Attendance may be in person or by electronic means where permitted.")).toBeVisible();
  await expect(hunk.getByText(/^#{2,3} /)).toHaveCount(0);
  await expect(hunk.locator("p")).toHaveCount(4);
});
```

- [ ] **Step 8: Run the new e2e tests against the current build to see them fail**

```
pkill -f "vite preview"
npm --prefix app run e2e -- e2e/combine.spec.ts --output=$SCRATCH/e2e-slice-5-red; echo "e2e exit $?"
```

Expected: the build is still the old one, so the 22 new tests and the 2 changed gap tests fail; the other `combine.spec.ts` tests pass. (If a new test passes now, it does not test what it claims: stop and fix it.)

---

### Task 2: Core helper and heading hunks in `Redline.svelte`

**Files:**
- Modify: `app/src/core/redline.ts` (append)
- Modify: `app/src/Redline.svelte` (import line, one snippet changed, one snippet added)

**Interfaces:**
- Consumes: `diffWithBlanks`, `lineParts`, `DiffPart` already in `core/redline.ts`.
- Produces: `export type PassageBlock = { level: 0 | 2 | 3; parts: DiffPart[] }` and `export function passageBlocks(oldLines: string[], newLines: string[]): PassageBlock[] | null`.

- [ ] **Step 1: Implement `passageBlocks` in `app/src/core/redline.ts`**

Append to the end of the file:

```ts
export type PassageBlock = { level: 0 | 2 | 3; parts: DiffPart[] };

const HEADING = /^(#{2,3}) /;
const levelOf = (line: string): 0 | 2 | 3 => {
  const m = HEADING.exec(line);
  return m ? (m[1]!.length === 2 ? 2 : 3) : 0;
};

/**
 * A changed passage that has a `## ` or `### ` line on either side, as one block per non-blank line with the
 * marker removed (the level is kept for the caller to draw a heading). Equal line counts are diffed line against
 * line (level from the new line); otherwise the old lines come first, struck, then the new lines, added.
 * Null when the passage has no such line: the caller draws one paragraph from `diffWithBlanks`.
 */
export function passageBlocks(oldLines: string[], newLines: string[]): PassageBlock[] | null {
  const o = oldLines.filter((l) => l.trim() !== "");
  const n = newLines.filter((l) => l.trim() !== "");
  if (![...o, ...n].some((l) => levelOf(l) > 0)) return null;
  const strip = (l: string) => l.replace(HEADING, "");
  if (o.length === n.length) {
    return n.map((l, i) => ({ level: levelOf(l), parts: diffWithBlanks([strip(o[i]!)], [strip(l)]) }));
  }
  const whole = (l: string, change: "del" | "ins"): PassageBlock => ({
    level: levelOf(l),
    parts: [{ change, tokens: lineParts(strip(l)) }],
  });
  return [...o.map((l) => whole(l, "del")), ...n.map((l) => whole(l, "ins"))];
}
```

- [ ] **Step 2: Run the unit tests**

Run: `npm --prefix app test; echo "exit $?"`
Expected: exit 0, **316** passing (310 + 6).

- [ ] **Step 3: Draw heading blocks in `app/src/Redline.svelte`**

Change the `./core/redline` import to also import `passageBlocks`:

```ts
  import {
    diffWithBlanks,
    fillBlanks,
    bodyStart,
    groupHunks,
    lineParts,
    passageBlocks,
    type BlankDef,
    type BlankPart,
    type Changed,
    type DiffPart,
    type Hunk,
    type RedlineMode,
  } from "./core/redline";
```

Replace the whole `{#snippet editPara(...)}...{/snippet}` with these two snippets (same file position):

```svelte
{#snippet diffParts(parts: DiffPart[])}
  {#each parts as p, i (i)}
    {#if p.change === "ins"}<ins>{@render marks(p.tokens)}</ins>
    {:else if p.change === "del"}<del>{@render marks(p.tokens)}</del>
    {:else}{@render marks(p.tokens)}{/if}
  {/each}
{/snippet}

{#snippet editPara(s: Extract<Changed, { kind: "edit" }>)}
  {@const old = base.slice(s.base[0], s.base[1])}
  {@const blocks = passageBlocks(old, s.lines)}
  {#if blocks}
    {#each blocks as b, i (i)}
      {#if b.level === 2}<h2>{@render diffParts(b.parts)}</h2>
      {:else if b.level === 3}<h3>{@render diffParts(b.parts)}</h3>
      {:else}<p>{@render diffParts(b.parts)}</p>{/if}
    {/each}
  {:else}
    <p>{@render diffParts(diffWithBlanks(old, s.lines))}</p>
  {/if}
{/snippet}
```

Conflict blocks (`conflictBlock`) are not touched: a heading line inside a conflicting side still prints with its marker (rare; reported as a deviation).

- [ ] **Step 4: Typecheck, build, and run the two heading e2e tests**

```
npm --prefix app run typecheck; echo "typecheck exit $?"
pkill -f "vite preview"; npm --prefix app run build; echo "build exit $?"
npm --prefix app run e2e -- e2e/combine.spec.ts -g "heading" --output=$SCRATCH/e2e-slice-5-t2; echo "e2e exit $?"
npm --prefix app run e2e -- e2e/proposal.spec.ts e2e/editor.spec.ts --output=$SCRATCH/e2e-slice-5-t2b; echo "e2e exit $?"
```

Expected: all exit 0 (the two heading tests pass; Redline is shared by Proposal and the Editor preview, whose existing tests still pass).

---

### Task 3: Shared pieces (Icon, Seg, Toast, Sheet, tokens, `ui.css`, `design.html`)

**Files:**
- Create: `app/src/Seg.svelte`, `app/src/Toast.svelte`, `app/src/Sheet.svelte`
- Modify: `app/src/Icon.svelte`, `app/src/tokens.css`, `app/src/ui.css`, `app/design.html`

**Interfaces:**
- Consumes: `Icon` (`name`), classes `.seg`, `.toast`, `dialog.sheet`, `.btn` (already styled).
- Produces (Task 4 relies on exactly these):
  - `Icon` names `more`, `up`, `down`, `close`.
  - `Seg.svelte`: props `{ label: string; name: string; options: { value: T; label: string }[]; value: T }` (`value` is `$bindable`, `T extends string`).
  - `Toast.svelte`: no props; `export function show(text: string): void`.
  - `Sheet.svelte`: props `{ open?: boolean ($bindable); title: string; children: Snippet }`.
  - `ui.css` classes `.rail-body`, `.rail-list`, `.rail-foot`, `.only-wide`, `.only-narrow`, `.summary-line`, `.sel-btn`; token `--tools-h`.

- [ ] **Step 1: Icon paths**

In `app/src/Icon.svelte` add these four entries to `PATHS` (after `conflict`):

```ts
    more: "M5 10h.01M10 10h.01M15 10h.01",
    up: "M5 12l5-5 5 5",
    down: "M5 8l5 5 5-5",
    close: "M5 5l10 10M15 5L5 15",
```

- [ ] **Step 2: `app/src/Seg.svelte`**

```svelte
<script lang="ts" generics="T extends string">
  let {
    label,
    name,
    options,
    value = $bindable(),
  }: { label: string; name: string; options: { value: T; label: string }[]; value: T } = $props();
</script>

<!-- DESIGN §7: 2 to 4 mutually exclusive views. Radios sit in a sunken track; the checked one is the thumb. -->
<fieldset class="seg">
  <legend class="visually-hidden">{label}</legend>
  {#each options as o (o.value)}
    <label><input type="radio" {name} value={o.value} bind:group={value} />{o.label}</label>
  {/each}
</fieldset>
```

- [ ] **Step 3: `app/src/Toast.svelte`**

```svelte
<script lang="ts">
  import { onDestroy } from "svelte";

  const SHOW_MS = 6000; // DESIGN §7: one line, 6 s
  let text = $state("");
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Show `next`; a second call restarts the clock. */
  export function show(next: string): void {
    text = next;
    clearTimeout(timer);
    timer = setTimeout(() => (text = ""), SHOW_MS);
  }

  onDestroy(() => clearTimeout(timer));
</script>

<!-- The live region exists before its text does, so screen readers announce the change. -->
<div role="status" aria-live="polite">
  {#if text}<div class="toast">{text}</div>{/if}
</div>
```

- [ ] **Step 4: `app/src/Sheet.svelte`**

```svelte
<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let { open = $bindable(false), title, children }: { open?: boolean; title: string; children: Snippet } = $props();

  const uid = $props.id();
  let dlg: HTMLDialogElement | undefined = $state();

  // Native modal dialog: Esc closes it and focus returns to the opener without any code here.
  $effect(() => {
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  });
</script>

<dialog class="sheet" bind:this={dlg} aria-labelledby={`${uid}-title`} onclose={() => (open = false)}>
  <header>
    <h2 id={`${uid}-title`}>{title}</h2>
    <button type="button" class="btn is-plain is-icon" aria-label="Close" onclick={() => (open = false)}>
      <Icon name="close" />
    </button>
  </header>
  <div class="body">
    {#if open}{@render children()}{/if}
  </div>
</dialog>
```

- [ ] **Step 5: Token**

In `app/src/tokens.css`, directly after the line `--bar-h: 3.5rem;` add:

```css
  --tools-h: 10rem; /* sticky toolbar + summary line: where a jump lands a hunk below them */
```

- [ ] **Step 6: `ui.css` edits**

Before editing, grep the unconverted screens for each new class name (HANDOFF "Traps": `ui.css` is global): `grep -rn -E "rail-body|rail-list|rail-foot|only-wide|only-narrow|summary-line|sel-btn" app/src --include=*.svelte` must find nothing outside `Combine.svelte`. If it finds a collision, stop and report.

(a) Replace the existing `.rail`, `.rail .label` and `.rail .label:first-child` rules (the three consecutive rules under `/* ---- Workspace layout ... ---- */`) with:

```css
.rail {
  position: sticky;
  top: calc(var(--bar-h) + var(--s-4));
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--bar-h) - var(--s-6));
  overflow: hidden;
  padding: var(--s-4);
  background: var(--surface);
  border-radius: var(--r-2);
}
/* One body for the rail and the phone sheet: in the rail its list scrolls and its foot stays pinned. */
.rail-body {
  display: contents;
}
.rail-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.rail-foot {
  flex: none;
  margin-top: var(--s-3);
  padding-top: var(--s-3);
  border-top: 1px solid var(--line);
}
.rail-body .label {
  display: flex;
  justify-content: space-between;
  margin: var(--s-4) 0 var(--s-2);
}
.rail-body .label:first-child {
  margin-top: 0;
}
.rail-list > .input {
  width: 100%;
  margin-bottom: var(--s-3);
}
```

(b) After the existing `.row.is-compact > .title { ... }` rule add:

```css
@media (pointer: coarse) {
  .row.is-compact {
    grid-template-columns: 2.75rem 2.75rem minmax(0, 1fr);
    padding-block: var(--s-3);
  }
}
```

(c) After the existing `.hunk { ... }` rule add:

```css
.hunk,
.conflict {
  scroll-margin-top: calc(var(--bar-h) + var(--tools-h));
}
```

(d) After the existing `dialog.sheet > footer { ... }` rule add:

```css
dialog.sheet[open] {
  display: flex;
  flex-direction: column;
}
dialog.sheet > .body {
  min-height: 0;
}
```

(e) Immediately before the `/* ---- Print ---- */` comment add:

```css
/* ---- Combined extras ---- */

/* Drawn twice, one per layout (DESIGN §8): wide actions and the phone's More menu. */
@media (width < 48rem) {
  .only-wide {
    display: none;
  }
}
@media (width >= 48rem) {
  .only-narrow {
    display: none;
  }
}

.summary-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--s-2) var(--s-3);
  margin-top: var(--s-3);
}

/* Opens the rail's sheet on phones; sits above the bottom nav at the left, opposite the jumper. */
.sel-btn {
  position: fixed;
  left: var(--s-4);
  bottom: calc(var(--nav-h, 0px) + var(--s-4));
  z-index: 10;
  background: var(--paper);
  box-shadow: var(--shadow);
}
@media (width >= 48rem) {
  .sel-btn {
    display: none;
  }
}
```

(f) In the print rule's selector list (`.app-bar, .nav, .rail, .tray, .toolbar, .sticky-tools, .jumper, .toast, .no-print { display: none !important; }`) add `.menu,` and `.sel-btn,` before `.no-print`. After the existing `.doc .hunk { display: block; }` print rule add:

```css
  .workspace {
    display: block;
  }
```

- [ ] **Step 7: Update `app/design.html` to the final markup**

(a) Replace the whole `<section id="combined" class="specimen"> ... </section>` element (from `<!-- COMBINED SCREEN -->` to the line before `<!-- PROPOSAL SCREEN -->`) with:

```html
      <!-- COMBINED SCREEN -->
      <section id="combined" class="specimen">
        <span class="label">Screen · Combined</span>
        <div class="workspace">
          <aside class="rail" aria-label="Selection">
            <div class="rail-body">
              <div class="rail-list">
                <input class="input" type="search" placeholder="Filter by title or number" aria-label="Filter proposals" />
                <div class="label"><span>Selected</span><span>3</span></div>
                <ul class="rows">
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" checked /><span class="visually-hidden">Select #2</span></label><a class="id" href="#proposal">#2</a><span class="title" title="Allow remote attendance at the annual convention">Allow remote attendance at the annual convention</span><span class="meta">Discussing</span></li>
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" checked /><span class="visually-hidden">Select #4</span></label><a class="id" href="#proposal">#4</a><span class="title" title="Raise the quorum for special conventions">Raise the quorum for special conventions</span><span class="meta">Discussing</span></li>
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" checked /><span class="visually-hidden">Select #4.2</span></label><a class="id" href="#proposal">#4.2</a><span class="title" title="Count members present in person and remotely">Count members present in person and remotely</span><span class="meta">Discussing</span></li>
                </ul>
                <div class="label"><span>Not selected</span><span>6</span></div>
                <ul class="rows">
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" /><span class="visually-hidden">Select #7</span></label><a class="id" href="#proposal">#7</a><span class="title" title="Fix the quorum at one tenth of the membership">Fix the quorum at one tenth of the membership</span><span class="meta">Discussing <span class="chip is-warn" title="Conflicts with newer current main: update needed.">Behind: conflict</span></span></li>
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" /><span class="visually-hidden">Select #11</span></label><a class="id" href="#proposal">#11</a><span class="title" title="Rename the Judicial Committee">Rename the Judicial Committee</span><span class="meta">Recommended</span></li>
                  <li class="row is-compact is-withdrawn"><label class="check-cell"><input class="check" type="checkbox" disabled /><span class="visually-hidden">Select #12</span></label><a class="id" href="#proposal">#12</a><span class="title" title="Withdrawn example">Withdrawn example</span><span class="meta">Withdrawn</span></li>
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" /><span class="visually-hidden">Select #13</span></label><a class="id" href="#proposal">#13</a><span class="title" title="Allow electronic meetings of the Executive Committee, its subcommittees and county affiliates, with notice and quorum rules kept as they are now">Allow electronic meetings of the Executive Committee, its subcommittees and county affiliates, with notice and quorum rules kept as they are now</span><span class="meta">Discussing</span></li>
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" /><span class="visually-hidden">Select #14</span></label><a class="id" href="#proposal">#14</a><span class="title" title="Post meeting notices online">Post meeting notices online</span><span class="meta">Discussing</span></li>
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" /><span class="visually-hidden">Select #15</span></label><a class="id" href="#proposal">#15</a><span class="title" title="Define a quorum for committees">Define a quorum for committees</span><span class="meta">Discussing</span></li>
                </ul>
              </div>
              <div class="rail-foot">
                <div class="label"><span>Procedure</span></div>
                <p><span class="chip is-warn" title="Two-thirds vote, with notice.">Exceptional procedure</span></p>
                <p class="meta">Two-thirds vote, with notice.</p>
                <p class="meta">Combining: #2, #4, #4.2</p>
                <p class="notice">Left out of the combination (behind the current text and in conflict with it): #7. Update before combining.</p>
              </div>
            </div>
          </aside>

          <div>
            <div class="sticky-tools">
              <div class="toolbar">
                <fieldset class="seg">
                  <legend class="visually-hidden">View</legend>
                  <label><input type="radio" name="view" checked />Redline</label>
                  <label><input type="radio" name="view" />Clean</label>
                  <label><input type="radio" name="view" />Changes only</label>
                </fieldset>
                <span class="spacer"></span>
                <button class="btn is-plain only-wide">Share</button>
                <button class="btn is-plain only-wide" popovertarget="export-menu">Export</button>
                <button class="btn is-plain only-wide">Present</button>
                <button class="btn is-plain is-icon only-narrow" popovertarget="more-menu" aria-label="More actions" style="margin-left: auto"><svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10h.01M10 10h.01M15 10h.01" /></svg></button>
              </div>
              <div id="export-menu" class="menu" popover>
                <button popovertarget="export-menu" popovertargetaction="hide">Markdown</button><button popovertarget="export-menu" popovertargetaction="hide">Copy as plain text</button><button popovertarget="export-menu" popovertargetaction="hide">Print</button><button popovertarget="export-menu" popovertargetaction="hide">Notice</button>
              </div>
              <div id="more-menu" class="menu" popover>
                <button popovertarget="more-menu" popovertargetaction="hide">Share</button><button popovertarget="more-menu" popovertargetaction="hide">Markdown</button><button popovertarget="more-menu" popovertargetaction="hide">Copy as plain text</button><button popovertarget="more-menu" popovertargetaction="hide">Print</button><button popovertarget="more-menu" popovertargetaction="hide">Notice</button><button popovertarget="more-menu" popovertargetaction="hide">Present</button>
              </div>
              <div class="summary-line">
                <span class="chip" title="Change in word count against the current text">−12 words</span>
                <span class="chip">Combined with conflicts</span>
                <button class="btn is-plain">1 conflict</button>
              </div>
            </div>

            <article class="doc">
              <h2>Article V. Conventions</h2>
              <h3><span class="num">§1</span>Annual convention</h3>
              <p>The Party shall hold a convention in each calendar year. The time and place shall be set by the State Committee.</p>
              <div class="hunk">
                <div class="note"><a class="id" href="#proposal">#2</a><span>Allow remote attendance at the annual convention</span></div>
                <p>Members shall attend <del>in person</del><ins>in person or by any means that lets every member hear and be heard</ins>. Notice shall be sent at least <span class="blank">45</span> days before the convention.</p>
              </div>
              <h3><span class="num">§2</span>Special conventions</h3>
              <div class="hunk">
                <div class="note"><a class="id" href="#proposal">#4.2</a><span>Count members present in person and remotely</span></div>
                <p>A quorum is <del>twenty</del><ins>thirty</ins> members<ins> present in person or remotely</ins>.</p>
              </div>
              <div class="conflict" id="conflict-1">
                <div class="heading"><svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3l8 14H2zM10 8v4M10 14.5v.5" /></svg>These proposals change the same text</div>
                <div class="version">
                  <a class="id" href="#proposal">#4</a>
                  <p class="text">A special convention may be called by <ins>two thirds</ins> of the State Committee.</p>
                  <button class="btn">Drop #4 from the selection</button>
                </div>
                <div class="version">
                  <a class="id" href="#proposal">#7</a>
                  <p class="text">A special convention may be called by <ins>petition of one tenth of the members</ins>.</p>
                  <button class="btn">Drop #7 from the selection</button>
                </div>
              </div>
              <div class="hunk">
                <div class="note"><a class="id" href="#proposal">#9</a><span>Attendance requirement</span></div>
                <h3><ins>Sec. 6. Attendance and Vacancies</ins></h3>
                <p><ins>Members of the Executive Committee shall attend no fewer than seventy-five percent of regular meetings.</ins></p>
              </div>
              <button class="gap btn is-plain">· 14 unchanged sections ·</button>
              <h3><span class="num">§9</span>Rules of order</h3>
              <p>The current edition of Robert’s Rules of Order Newly Revised governs the Party where these bylaws are silent.</p>
            </article>
          </div>
        </div>

        <!-- In the app both are fixed to the viewport; static here so the reference can be read. -->
        <div class="stack" style="margin-top: var(--s-4)">
          <div class="jumper" style="position: static" role="group" aria-label="Changes">
            <button class="btn is-plain is-icon" aria-label="Previous change"><svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 12l5-5 5 5" /></svg></button>
            <span>3 / 12</span>
            <button class="btn is-plain is-icon" aria-label="Next change"><svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5" /></svg></button>
          </div>
          <button class="btn sel-btn" style="position: static" onclick="document.getElementById('demo-selection').showModal()">Selection · 3</button>
        </div>
        <dialog id="demo-selection" class="sheet">
          <header>
            <h2>Selection</h2>
            <button class="btn is-plain is-icon" aria-label="Close" onclick="this.closest('dialog').close()"><svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg></button>
          </header>
          <div class="body">
            <div class="rail-body">
              <div class="rail-list">
                <div class="label"><span>Selected</span><span>3</span></div>
                <ul class="rows">
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" checked /><span class="visually-hidden">Select #2</span></label><a class="id" href="#proposal">#2</a><span class="title">Allow remote attendance at the annual convention</span><span class="meta">Discussing</span></li>
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" checked /><span class="visually-hidden">Select #4</span></label><a class="id" href="#proposal">#4</a><span class="title">Raise the quorum for special conventions</span><span class="meta">Discussing</span></li>
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" checked /><span class="visually-hidden">Select #4.2</span></label><a class="id" href="#proposal">#4.2</a><span class="title">Count members present in person and remotely</span><span class="meta">Discussing</span></li>
                </ul>
                <div class="label"><span>Not selected</span><span>2</span></div>
                <ul class="rows">
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" /><span class="visually-hidden">Select #7</span></label><a class="id" href="#proposal">#7</a><span class="title">Fix the quorum at one tenth of the membership</span><span class="meta">Discussing</span></li>
                  <li class="row is-compact"><label class="check-cell"><input class="check" type="checkbox" /><span class="visually-hidden">Select #11</span></label><a class="id" href="#proposal">#11</a><span class="title">Rename the Judicial Committee</span><span class="meta">Recommended</span></li>
                </ul>
              </div>
              <div class="rail-foot">
                <div class="label"><span>Procedure</span></div>
                <p><span class="chip is-warn">Exceptional procedure</span></p>
                <p class="meta">Two-thirds vote, with notice.</p>
                <p class="meta">Combining: #2, #4, #4.2</p>
              </div>
            </div>
          </div>
        </dialog>
      </section>
```

(b) In the "States" specimen change the toast line to a div:

```html
        <div class="toast" style="position: static; translate: none; width: max-content; margin-top: var(--s-5)" role="status">Link copied</div>
```

(c) Immediately before `</body>` add (the reference's stand-in for `Popover.svelte`'s placement, so popovers sit under their buttons as in the app):

```html
    <script>
      // Reference only: pin a popover under its button on wide screens, like app/src/Popover.svelte.
      document.querySelectorAll("[popover].menu").forEach((m) =>
        m.addEventListener("toggle", () => {
          if (!m.matches(":popover-open") || matchMedia("(width < 48rem)").matches) return;
          const r = document.querySelector(`[popovertarget="${m.id}"]`).getBoundingClientRect();
          m.style.position = "fixed";
          m.style.inset = "auto";
          m.style.top = `${r.bottom + 8}px`;
          m.style.left = `${Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8))}px`;
        }),
      );
    </script>
```

- [ ] **Step 8: Typecheck, build, and look at `design.html`**

```
npm --prefix app run typecheck; echo "typecheck exit $?"
npm --prefix app run build; echo "build exit $?"
npm --prefix app run e2e -- e2e/design.spec.ts e2e/components.spec.ts e2e/proposals.spec.ts --output=$SCRATCH/e2e-slice-5-t3; echo "e2e exit $?"
```

Expected: all exit 0 (the new components are not used yet; the `ui.css` additions must not change other screens). Then start `npm --prefix app run dev` in the background, open `/design.html`, scroll to `#combined`, and confirm by eye that the rail has a pinned foot, the toolbar's Export opens a popover under its button, and "Selection · 3" opens the sheet at 390 wide. Stop the dev server.

---

### Task 4: Rewrite `Combine.svelte`

**Files:**
- Modify: `app/src/screens/Combine.svelte` (full rewrite; the unchanged helper code is kept verbatim as noted)

**Interfaces:**
- Consumes: Task 3 (`Seg`, `Toast`, `Sheet`, `Icon` names `more`/`up`/`down`, classes), `Popover` (`id`, children), `Redline` (props unchanged; `idPrefix` now passed in every mode), `snapshot` atom from `core/state`.
- Produces: the screen; e2e from Task 1 turn green.

- [ ] **Step 1: Replace the `<script>` block**

Replace everything from `<script lang="ts">` to its closing `</script>` with:

```svelte
<script lang="ts">
  import { tick } from "svelte";
  import { articlesTouched, combineSet, procedureFor, wordDelta } from "../core/compute";
  import { mergedLines, splitlines, type Edit } from "../core/merge/merge";
  import Redline from "../Redline.svelte";
  import { fillBlanks, groupHunks, type RedlineMode } from "../core/redline";
  import { closeSelection, dropWithdrawn, isWithdrawn, type Selection, withdrawnNoteFor } from "../core/select";
  import { selection, snapshot } from "../core/state";
  import { hashFor } from "../core/route";
  import type { Proposal, SetSnap } from "../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import Icon from "../Icon.svelte";
  import Popover from "../Popover.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import EditPopover from "./EditPopover.svelte";

  const quoteDoc = (set: SetSnap, quote: string) => {
    const first = quote.trim().split("\n")[0] ?? "";
    return set.documents.find((d) => first !== "" && d.base.text.includes(first));
  };

  const behindOf = (p: { behind?: { onto: string; result: "rebased" | "conflict" | "empty" } } | undefined) => p?.behind;
  const docTitle = (set: SetSnap, docId: string): string =>
    set.config.documents.find((d) => d.id === docId)?.title ?? docId;

  const PRINT_CSS = `@media print {
  .no-print, .easter-egg { display: none !important; }
  body, main, div, span, p, li, sup, del, ins { color: #000 !important; background: #fff !important; }
}`;

  const VIEWS: { value: RedlineMode; label: string }[] = [
    { value: "redline", label: "Redline" },
    { value: "clean", label: "Clean" },
    { value: "changes-only", label: "Changes only" },
  ];

  let { set, sel }: { set: SetSnap; sel: Selection } = $props();
  const cur = $derived($selection);
  let mode = $state<RedlineMode>("redline");
  let notice = $state(false);
  let withdrawnNote = $state<string[]>([]);
  let edit = $state<EditOpen | null>(null);
  let sheetOpen = $state(false);
  let railQuery = $state("");
  let current = $state(-1); // index of the change the reader is at; -1 before the first
  let toaster: { show: (text: string) => void } | undefined = $state();

  /** Easter eggs are on unless the instance says `easter_eggs: false` (absent means on). */
  const eggs = $derived(($snapshot?.easterEggs ?? true) !== false);

  // Back/forward navigation re-parses the URL (source of truth); pick it up.
  // Withdrawn PRs cannot be selected (SPEC.md §5): a shared link naming one
  // drops it with a "#x was withdrawn" notice.
  $effect(() => {
    const bySel = new Map(set.proposals.map((p) => [p.id, p]));
    const { ids: kept, dropped } = dropWithdrawn(bySel, sel.ids);
    withdrawnNote = withdrawnNoteFor(dropped);
    if (dropped.length > 0) {
      const cleaned = { ...sel, ids: kept };
      selection.set(cleaned);
      window.history.replaceState(null, "", hashFor({ kind: "combine", set: set.id, sel: cleaned }));
    } else {
      const c = selection.get();
      if (JSON.stringify(c) !== JSON.stringify(sel)) selection.set(sel);
    }
  });

  const write = (next: Selection) => {
    selection.set(next);
    window.history.replaceState(null, "", hashFor({ kind: "combine", set: set.id, sel: next }));
  };

  const byId = $derived(new Map(set.proposals.map((p) => [p.id, p])));
  const titles = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.title])));
  const statusLabel = $derived(new Map(set.config.statuses.map((s) => [s.id, s.label])));

  // Withdrawn PRs never merge and never surface conflicts: excluded before closeSelection.
  const effIds = $derived(closeSelection(byId, dropWithdrawn(byId, cur.ids).ids));
  // Conflict-behind proposals are excluded from Combine (SPEC.md §5); their stored edits are empty.
  const conflictedIds = $derived(effIds.filter((id) => behindOf(byId.get(id))?.result === "conflict"));
  const mergeIds = $derived(effIds.filter((id) => behindOf(byId.get(id))?.result !== "conflict"));

  const combined = $derived(combineSet(set, mergeIds, cur.order));
  const altWarnings = $derived(combined.warnings.filter((w) => w.startsWith("Declared alternatives")));

  const blanks = $derived.by(() => {
    const out: Record<string, { label: string; candidates: string[] }> = {};
    for (const id of mergeIds) Object.assign(out, byId.get(id)?.blanks ?? {});
    return out;
  });
  const picks = $derived.by(() => {
    const out: Record<string, string> = {};
    for (const id of mergeIds) Object.assign(out, cur.blanks[id] ?? {});
    return out;
  });

  const pick = (name: string, candidate: string) => {
    const owner = mergeIds.find((id) => byId.get(id)?.blanks[name]) ?? mergeIds[0];
    if (!owner) return;
    write({ ...cur, blanks: { ...cur.blanks, [owner]: { ...cur.blanks[owner], [name]: candidate } } });
  };
  const toggle = (id: string) => {
    const target = byId.get(id);
    if (target && isWithdrawn(target)) return;
    const next = cur.ids.includes(id) ? cur.ids.filter((x) => x !== id) : [...cur.ids, id];
    const ordered = set.proposals.map((p) => p.id).filter((pid) => next.includes(pid));
    write({ ...cur, ids: ordered });
  };
  /** A toggled row moves between groups (a DOM move drops focus): put focus back on the same checkbox. */
  const toggleKeep = async (el: HTMLInputElement, id: string) => {
    const root = el.closest(".rail-body");
    toggle(id);
    await tick();
    root?.querySelector<HTMLInputElement>(`input[data-id="${CSS.escape(id)}"]`)?.focus();
  };
  const drop = (id: string) => write({ ...cur, ids: cur.ids.filter((x) => x !== id) });

  // Rail: the explicit selection first, then the rest (filtered). The filter shows above 12 proposals.
  const showFilter = $derived(set.proposals.length > 12);
  const needle = $derived(railQuery.trim().replace(/^#/, "").toLowerCase());
  const selectedRows = $derived(set.proposals.filter((p) => cur.ids.includes(p.id)));
  const otherRows = $derived(
    set.proposals.filter(
      (p) =>
        !cur.ids.includes(p.id) &&
        (needle === "" || p.id.toLowerCase().includes(needle) || p.title.toLowerCase().includes(needle)),
    ),
  );

  // Per-doc derived data.
  const docs = $derived(
    set.documents.map((d) => {
      const base = splitlines(d.base.text);
      const r = combined.perDoc[d.id]!;
      const merged = mergedLines(base, r);
      const edits: Edit[] = mergeIds.flatMap((id) => (byId.get(id)?.edits[d.id] ?? []) as unknown as Edit[]);
      const touched = articlesTouched(base, edits);
      return { def: d, base, result: r, merged, touched, proc: procedureFor(set, d.id, touched) };
    }),
  );
  const ruleIndex = (label: string) => {
    const all = set.config.documents.flatMap((d) => (d.amendment_rules ?? []).map((r) => r.label));
    const i = all.indexOf(label);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const worst = $derived(docs.map((d) => d.proc).sort((a, b) => ruleIndex(a.label) - ruleIndex(b.label))[0]);
  const baseAll = $derived(docs.map((d) => d.def.base.text).join("\n"));
  const mergedAll = $derived(
    docs.every((d) => d.merged) ? docs.map((d) => fillBlanks(d.merged!, picks).join("\n")).join("\n") : null,
  );
  const delta = $derived(mergedAll === null ? null : wordDelta(baseAll, mergedAll));

  // Summary line.
  const nConflicts = $derived(
    docs.reduce((n, d) => n + d.result.segments.filter((s) => s.kind === "conflict").length, 0),
  );
  const deltaText = $derived(
    delta === null
      ? ""
      : `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${Math.abs(delta)} ${Math.abs(delta) === 1 ? "word" : "words"}`,
  );
  const stateText = $derived(
    mergeIds.length === 0
      ? "Nothing combined"
      : combined.status === "conflict"
        ? "Combined with conflicts"
        : combined.status === "clean-ordered"
          ? "Combined in automatic order"
          : eggs && mergeIds.length >= 5
            ? "Combined cleanly: no coercion required"
            : "Combined cleanly",
  );
  const toFirstConflict = () =>
    document.querySelector(".workspace .conflict, main .conflict")?.scrollIntoView({ block: "start" });

  // Present-mode hunk anchors: hunk-{docId}-{i}. The jumper uses the real hunks only.
  const hunkIds = $derived.by(() => {
    const out: string[] = [];
    for (const d of docs) {
      const hunks = groupHunks(d.base, d.result.segments);
      hunks.forEach((_, i) => out.push(`hunk-${d.def.id}-${i}`));
      if (hunks.length === 0) out.push(`doc-${d.def.id}`);
    }
    return out;
  });
  const changeIds = $derived(hunkIds.filter((id) => id.startsWith("hunk-")));

  const present = $derived(!!cur.present);
  const jumpable = $derived(!present && mode !== "clean" && changeIds.length > 0);

  // Change jumper. A hunk is "current" once it has reached the landing line, which is its own scroll margin.
  // shortcut: reads layout on every scroll event; fine for tens of hunks, throttle if a document gets hundreds.
  const track = () => {
    if (!jumpable) return;
    const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    let idx = -1;
    changeIds.forEach((id, i) => {
      const el = document.getElementById(id);
      if (el && el.getBoundingClientRect().top <= parseFloat(getComputedStyle(el).scrollMarginTop) + 1) idx = i;
    });
    current = atEnd ? changeIds.length - 1 : idx;
  };
  const jump = (dir: 1 | -1) => {
    if (!jumpable) return;
    const next = Math.min(Math.max(current + dir, 0), changeIds.length - 1);
    document.getElementById(changeIds[next]!)?.scrollIntoView({ block: "start" });
    current = next;
  };

  $effect(() => {
    if (!jumpable) {
      current = -1;
      return;
    }
    void changeIds.length; // re-run when the hunks change
    let alive = true;
    void tick().then(() => alive && track());
    const on = () => track();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      alive = false;
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
    };
  });

  const typing = (e: KeyboardEvent): boolean => {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    if (t.tagName === "INPUT") return !["checkbox", "radio", "button"].includes((t as HTMLInputElement).type);
    return t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
  };
  $effect(() => {
    if (present) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      if (e.key === "n") jump(1);
      else if (e.key === "p") jump(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  $effect(() => {
    if (!present) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "n" && e.key !== "p") return;
      const cur2 = hunkIds.findIndex((id) => {
        const el = document.getElementById(id);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.top >= -2 && r.top < window.innerHeight / 2;
      });
      const next = e.key === "n" ? (cur2 < 0 ? 0 : cur2 + 1) : cur2 - 1;
      const el = document.getElementById(hunkIds[Math.min(Math.max(next, 0), hunkIds.length - 1)]!);
      el?.scrollIntoView({ block: "start" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // TANSTAAFL easter egg: disabled in Present and when the instance turns eggs off.
  $effect(() => {
    if (present || !eggs) return;
    let buf = "";
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!/^[a-zA-Z]$/.test(e.key)) return;
      buf = (buf + e.key.toLowerCase()).slice(-9);
      if (buf.endsWith("tanstaafl")) {
        buf = "";
        toaster?.show("There ain't no such thing as a free lunch. (This software is, though: public domain.)");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const cleanText = () =>
    docs
      .map((d) => {
        const head = `# ${docTitle(set, d.def.id)}`;
        const body = d.merged ? fillBlanks(d.merged, picks).join("\n") : "(conflict — resolve first)";
        return `${head}\n\n${body}`;
      })
      .join("\n\n");
  const markdown = () =>
    `# Combined text — ${set.config.name}\n\nSelection: ${effIds.map((id) => `#${id}`).join(", ")}\n\n${cleanText()}\n`;
  const downloadMd = () => {
    const url = URL.createObjectURL(new Blob([markdown()], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "combine.md";
    a.click();
    URL.revokeObjectURL(url);
  };
  const copy = async (text: string, done: string, failed: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toaster?.show(done);
    } catch {
      toaster?.show(failed);
    }
  };
  const share = () => copy(window.location.href, "Link copied", "Couldn’t copy the link");
  const copyText = () => copy(cleanText(), "Text copied", "Couldn’t copy the text");
  const togglePresent = () => write({ ...cur, present: present ? undefined : true });
  const toggleNotice = async () => {
    notice = !notice;
    if (!notice) return;
    await tick();
    document.getElementById("notice")?.scrollIntoView({ block: "start" });
  };

  // Notice print view: committed text only (SPEC.md §8). A behind package member blocks it.
  const pkgStatuses = $derived(new Set(set.config.statuses.filter((s) => s.in_package).map((s) => s.id)));
  const pkg = $derived(set.proposals.filter((p) => pkgStatuses.has(p.status) && !isWithdrawn(p)));
  const behind = $derived(pkg.filter((p) => behindOf(p)));
  const singleOf = (id: string) => combineSet(set, [id]);
</script>
```

- [ ] **Step 2: Replace everything from `{#snippet porcupine()}` to the end of the file**

Keep the existing `{#snippet porcupine()}...{/snippet}` block exactly as it is. Directly after it, add these snippets:

```svelte
{#snippet railRow(p: Proposal)}
  {@const w = isWithdrawn(p)}
  {@const b = behindOf(p)}
  <li class="row is-compact" class:is-withdrawn={w}>
    <label class="check-cell">
      <input
        class="check"
        type="checkbox"
        data-id={p.id}
        checked={cur.ids.includes(p.id)}
        disabled={w}
        onchange={(e) => toggleKeep(e.currentTarget, p.id)}
      />
      <span class="visually-hidden">Select #{p.id}</span>
    </label>
    <a class="id" href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id}</a>
    <span class="title" title={p.title}>{p.title}</span>
    <span class="meta">{w ? "Withdrawn" : (statusLabel.get(p.status) ?? p.status)}{#if b} <BehindBadge short onto={b.onto} result={b.result} />{/if}</span>
  </li>
{/snippet}

{#snippet warnings()}
  {#if withdrawnNote.length > 0}
    <p class="meta">{withdrawnNote.map((id) => `#${id} was withdrawn`).join("; ")}.</p>
  {/if}
  {#if conflictedIds.length > 0}
    <p class="notice">{`Left out of the combination (behind the current text and in conflict with it): ${conflictedIds.map((id) => `#${id}`).join(", ")}. Update before combining.`}</p>
  {/if}
  {#each altWarnings as w, i (i)}
    <p class="notice">{w}</p>
  {/each}
{/snippet}

{#snippet railBody()}
  {@const hasFoot = !!worst?.label || effIds.length > 0 || withdrawnNote.length > 0 || conflictedIds.length > 0 || altWarnings.length > 0}
  <div class="rail-body">
    <div class="rail-list">
      {#if showFilter}
        <input class="input" type="search" placeholder="Filter by title or number" aria-label="Filter proposals" bind:value={railQuery} />
      {/if}
      {#if selectedRows.length > 0}
        <div class="label"><span>Selected</span><span>{selectedRows.length}</span></div>
        <ul class="rows">
          {#each selectedRows as p (p.id)}{@render railRow(p)}{/each}
        </ul>
      {/if}
      <div class="label"><span>Not selected</span><span>{otherRows.length}</span></div>
      <ul class="rows">
        {#each otherRows as p (p.id)}{@render railRow(p)}{/each}
      </ul>
    </div>
    {#if hasFoot}
      <div class="rail-foot">
        {#if worst?.label}
          <div class="label"><span>Procedure</span></div>
          <p><ProcBadge label={worst.label} detail={worst.detail} warn={!!worst.exceptional} /></p>
          {#if worst.detail}<p class="meta">{worst.detail}</p>{/if}
        {/if}
        {#if effIds.length > 0}<p class="meta">Combining: {effIds.map((id) => `#${id}`).join(", ")}</p>{/if}
        {@render warnings()}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet summaryLine()}
  <div class="summary-line">
    {#if delta !== null}
      <span class="chip" title="Change in word count against the current text">{deltaText}</span>
      {#if eggs && !present && delta < 0}{@render porcupine()}{/if}
    {/if}
    <span class="chip">{stateText}</span>
    {#if nConflicts > 0}
      <button type="button" class="btn is-plain" onclick={toFirstConflict}>{nConflicts} {nConflicts === 1 ? "conflict" : "conflicts"}</button>
    {/if}
  </div>
{/snippet}

{#snippet orderNotes()}
  {#each combined.orderSwaps as s, i (i)}
    <p class="meta">
      Soft conflict in {s.doc}: #{s.a} auto-ordered before #{s.b}.
      <button type="button" class="btn is-plain no-print" onclick={() => write({ ...cur, order: [s.a, s.b] })}>Swap order</button>
    </p>
  {/each}
{/snippet}

{#snippet emptyState()}
  <div class="empty">
    <p class="lead">Nothing selected yet.</p>
    <p>Choose proposals to read the rules as they would be with those changes made.</p>
    <a class="btn" href={`#/${set.id}`}>Go to proposals</a>
  </div>
{/snippet}

{#snippet exportItems(menu: string)}
  <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={downloadMd}>Markdown</button>
  <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={copyText}>Copy as plain text</button>
  <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={() => window.print()}>Print</button>
  <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={toggleNotice}>{notice ? "Hide notice" : "Notice"}</button>
{/snippet}

{#snippet documents()}
  {#each docs as d (d.def.id)}
    <section id={`doc-${d.def.id}`}>
      <h2 class="doc-title">{docTitle(set, d.def.id)}</h2>
      {#if d.proc.label}
        <p class="meta"><ProcBadge label={d.proc.label} detail={d.proc.detail} warn={!!d.proc.exceptional} /></p>
      {/if}
      {#if present}
        {@const hunks = groupHunks(d.base, d.result.segments)}
        {#if hunks.length === 0}
          <p>(no changes)</p>
        {:else}
          <Redline
            base={d.base}
            segments={d.result.segments}
            mode="changes-only"
            blanks={blanks}
            picks={picks}
            onPick={pick}
            onDrop={drop}
            titles={titles}
            linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
            idPrefix={`hunk-${d.def.id}`}
          />
        {/if}
      {:else}
        <Redline
          base={d.base}
          segments={d.result.segments}
          mode={mode}
          blanks={blanks}
          picks={picks}
          onPick={pick}
          onDrop={drop}
          titles={titles}
          linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
          idPrefix={`hunk-${d.def.id}`}
        />
      {/if}
    </section>
  {/each}
{/snippet}

{#snippet noticeView()}
  <!-- PASTE: today's `{#if notice} ... {/if}` block, verbatim, minus the outer `{#if notice}` / `{/if}` pair. See Step 3. -->
{/snippet}
```

Then, directly after those snippets, add the page markup:

```svelte
<main style={present ? "font-size: 1.4em; line-height: 1.6" : undefined}>
  <style>{PRINT_CSS}</style>
  <EditPopover onPropose={(quote) => (edit = { quote })} onComment={(quote) => (edit = { quote, commentOnly: true })} />
  {#if edit}
    {@const first = quoteDoc(set, edit.quote) ?? set.documents[0]!}
    <Editor
      {set}
      docId={first.id}
      baseText={first.base.text}
      baseSha={first.base.sha}
      open={edit}
      onClose={() => (edit = null)}
    />
  {/if}
  <h1 class="visually-hidden">Combined text</h1>

  {#if present}
    <div class="toolbar no-print">
      <button type="button" class="btn" onclick={togglePresent}>Exit present</button>
    </div>
    {#if effIds.length === 0}
      {@render emptyState()}
    {:else}
      {@render summaryLine()}
    {/if}
    {@render warnings()}
    {@render orderNotes()}
    {#if effIds.length > 0}{@render documents()}{/if}
    {#if notice}{@render noticeView()}{/if}
  {:else}
    <div class="workspace">
      <aside class="rail no-print" aria-label="Selection">
        {@render railBody()}
      </aside>
      <div>
        {#if effIds.length === 0}
          {@render emptyState()}
          <div class="only-narrow">{@render warnings()}</div>
        {:else}
          <div class="sticky-tools no-print">
            <div class="toolbar">
              <Seg label="View" name="view" options={VIEWS} bind:value={mode} />
              <span class="spacer"></span>
              <button type="button" class="btn is-plain only-wide" onclick={share}>Share</button>
              <button type="button" class="btn is-plain only-wide" popovertarget="export-menu">Export</button>
              <button type="button" class="btn is-plain only-wide" onclick={togglePresent}>Present</button>
              <button type="button" class="btn is-plain is-icon only-narrow" popovertarget="more-menu" aria-label="More actions">
                <Icon name="more" />
              </button>
            </div>
            <Popover id="export-menu">{@render exportItems("export-menu")}</Popover>
            <Popover id="more-menu">
              <button type="button" popovertarget="more-menu" popovertargetaction="hide" onclick={share}>Share</button>
              {@render exportItems("more-menu")}
              <button type="button" popovertarget="more-menu" popovertargetaction="hide" onclick={togglePresent}>Present</button>
            </Popover>
            {@render summaryLine()}
          </div>
          <div class="only-narrow">{@render warnings()}</div>
          {@render orderNotes()}
          {@render documents()}
          {#if notice}{@render noticeView()}{/if}
        {/if}
      </div>
    </div>

    <button type="button" class="btn sel-btn no-print" onclick={() => (sheetOpen = true)}>Selection · {cur.ids.length}</button>
    <Sheet bind:open={sheetOpen} title="Selection">
      {@render railBody()}
    </Sheet>

    {#if jumpable}
      <div class="jumper no-print" role="group" aria-label="Changes">
        <button type="button" class="btn is-plain is-icon" aria-label="Previous change" onclick={() => jump(-1)}>
          <Icon name="up" />
        </button>
        <span>{current < 0 ? "–" : current + 1} / {changeIds.length}</span>
        <button type="button" class="btn is-plain is-icon" aria-label="Next change" onclick={() => jump(1)}>
          <Icon name="down" />
        </button>
      </div>
    {/if}
  {/if}

  <Toast bind:this={toaster} />
</main>

<style>
  .doc-title {
    margin: var(--s-6) 0 var(--s-2);
  }
  .toolbar > .only-narrow {
    margin-left: auto;
  }
  #notice {
    scroll-margin-top: calc(var(--bar-h) + var(--tools-h));
  }
</style>
```

- [ ] **Step 3: Fill `noticeView` from today's file**

Open the original `Combine.svelte` from `git show HEAD:app/src/screens/Combine.svelte` (do not rely on memory). Copy the block that starts at `{#if notice}` and ends at the matching `{/if}` just before `{#if !present && toast}` (it contains the "Notice — behind package members" section and the "Notice of proposed amendments" section). Paste its inside (without the outer `{#if notice}` and its `{/if}`) into the `noticeView` snippet in place of the `<!-- PASTE ... -->` comment. Make exactly these edits to the pasted markup and no others:

1. Both `<section>` openers (the behind one and the "Notice of proposed amendments" one) become `<section id="notice">`.
2. The `<button type="button" onclick={() => write({ ...cur, ids: pkg.map((p) => p.id) })}>Update all</button>` gets `class="btn"`.
3. The pasted inner `<Redline ... />` call stays as it is (it passes no `idPrefix`, so it adds no jump anchors).

Delete the old `{#if !present && toast}` easter-egg `div` (the toast replaces it) and the old scoped `<style>` block (`aside ul`, `aside li`, `section[id^="doc-"]`): the new `<style>` block from Step 2 replaces it. The file must contain no `old-` classes and no bare `<button>` without a class (`button:not([class])` is slice 10's to delete, so every button here carries a class, or is a popover menu item, which `.menu > button` styles).

- [ ] **Step 4: Typecheck and build**

```
npm --prefix app run typecheck; echo "typecheck exit $?"
npm --prefix app run build; echo "build exit $?"
```

Expected: both exit 0. `npm run build` is the real Svelte check (tsc does not compile `.svelte`); fix any Svelte compile error or warning it reports (unused imports, unused CSS selectors for classes that exist only in `ui.css`, a11y warnings) before continuing. If `bind:this={toaster}` or the `generics` attribute fails to type, report the exact error rather than loosening types.

- [ ] **Step 5: Run the whole e2e suite**

```
pkill -f "vite preview"
npm --prefix app run e2e -- --output=$SCRATCH/e2e-slice-5; echo "e2e exit $?"
```

Expected: exit 0 with **77** passing (55 baseline + 22 new; two baseline tests changed in Task 1). If a baseline test other than the two changed ones fails, do not edit it: read the failure, fix the screen, and if the test cannot be satisfied say so in the report. Pay attention to: `design.spec.ts` "no horizontal scroll at 360px" for the combine routes (the first `h1, h2` is now the visually-hidden `h1`; a 1×1 clipped element still counts as visible to Playwright), `proposals.spec.ts` "switching sets in place" (matches `#4.2` text, now first found in the rail's hidden "Select #4.2" label), `shell.spec.ts` nav count.

- [ ] **Step 6: Run the unit tests**

Run: `npm --prefix app test; echo "exit $?"`
Expected: exit 0, 316 passing.

---

### Task 5: Screenshots, mockup comparison, full verification, report

**Files:** none (read-only). Screenshots and e2e `--output` go to `$SCRATCH`.

**Interfaces:**
- Consumes: Tasks 1 to 4 complete.
- Produces: the DESIGN §12 report (steps 4 and 5).

- [ ] **Step 1: Write the screenshot script `$SCRATCH/shots-slice-5.mjs`**

Throwaway, outside the repo (it resolves the already-installed Playwright from `app/package.json`). It takes, for each of 390, 820 and 1440 in light and dark, five build/design.html pairs (toolbar and summary, first hunk, conflict, jumper, Export popover open), a rail pair at 820 and 1440 (the rail's list scrolled to the bottom so the pinned foot shows), and at 390 the phone sheet closed and open; then build-only state shots.

```js
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
// The script lives outside the repo; it runs with cwd = app/ (see Step 3), so resolve Playwright from there.
const { chromium } = createRequire(`${process.cwd()}/package.json`)("@playwright/test");

const OUT = `${process.env.SCRATCH}/slice-5`;
mkdirSync(OUT, { recursive: true });
const BUILD = "http://127.0.0.1:4173/"; // vite preview (the built app)
const MOCK = "http://127.0.0.1:5173/design.html"; // vite dev (the reference)
const browser = await chromium.launch();

const SIZES = [[390, 844], [820, 1180], [1440, 900]];
const THEMES = ["light", "dark"];
const SEL = "#/lpo/combine?sel=2,3,4.1";
const CONFLICT = "#/lpo/combine?sel=4.0,4.2";

const toTop = (page, sel) => page.locator(sel).first().evaluate((el) => el.scrollIntoView({ block: "start" }));

async function build(name, { w, h, theme = "light", hash, patch, act, scrollTo, element, touch = false }) {
  const ctx = await browser.newContext({
    colorScheme: theme,
    viewport: { width: w, height: h },
    hasTouch: touch,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await ctx.newPage();
  if (patch) {
    await page.route("**/data/snapshot.json", async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      patch(json);
      await route.fulfill({ response: res, json });
    });
  }
  await page.goto(`${BUILD}${hash}`);
  await page.locator("h1, h2").first().waitFor({ state: "attached" });
  await page.evaluate(() => document.fonts.ready);
  if (act) await act(page);
  if (scrollTo) await toTop(page, scrollTo);
  await page.waitForTimeout(500);
  if (element) await page.locator(element).first().screenshot({ path: `${OUT}/${name}.png` });
  else await page.screenshot({ path: `${OUT}/${name}.png` });
  await ctx.close();
}

async function mock(name, { w, h, theme = "light", act, scrollTo, element }) {
  const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  await page.goto(MOCK);
  await page.evaluate(() => document.fonts.ready);
  if (act) await act(page);
  if (scrollTo) await toTop(page, scrollTo);
  await page.waitForTimeout(500);
  if (element) await page.locator(element).first().screenshot({ path: `${OUT}/${name}.png` });
  else await page.screenshot({ path: `${OUT}/${name}.png` });
  await ctx.close();
}

// Open the Export popover (wide) or the More popover (phone). `scope` keeps design.html's other buttons out.
const openMenu = (scope) => async (page) => {
  const phone = page.viewportSize().width < 768;
  await page.locator(scope).getByRole("button", { name: phone ? "More actions" : "Export", exact: true }).first().click();
  await page.waitForTimeout(400);
};
const scrollRail = (sel) => (page) => page.locator(`${sel} .rail-list`).first().evaluate((el) => (el.scrollTop = el.scrollHeight));

// 1: pairs. Names: pair-<view>-<width>-<theme>-<build|mock>.png
for (const theme of THEMES) {
  for (const [w, h] of SIZES) {
    const k = `${w}-${theme}`;
    await build(`pair-toolbar-${k}-build`, { w, h, theme, hash: SEL, scrollTo: ".workspace" });
    await mock(`pair-toolbar-${k}-mock`, { w, h, theme, scrollTo: "#combined .workspace" });
    await build(`pair-hunk-${k}-build`, { w, h, theme, hash: SEL, scrollTo: ".doc .hunk" });
    await mock(`pair-hunk-${k}-mock`, { w, h, theme, scrollTo: "#combined .doc .hunk" });
    await build(`pair-conflict-${k}-build`, { w, h, theme, hash: CONFLICT, scrollTo: ".doc .conflict" });
    await mock(`pair-conflict-${k}-mock`, { w, h, theme, scrollTo: "#conflict-1" });
    await build(`pair-jumper-${k}-build`, { w, h, theme, hash: SEL, element: ".jumper" });
    await mock(`pair-jumper-${k}-mock`, { w, h, theme, element: "#combined .jumper" });
    await build(`pair-export-${k}-build`, { w, h, theme, hash: SEL, scrollTo: ".workspace", act: openMenu("main") });
    await mock(`pair-export-${k}-mock`, { w, h, theme, scrollTo: "#combined .workspace", act: openMenu("#combined") });
    if (w >= 768) {
      await build(`pair-rail-${k}-build`, { w, h, theme, hash: "#/lpo/combine?sel=2,3,4.1,4.2", element: ".rail", act: scrollRail(".rail") });
      await mock(`pair-rail-${k}-mock`, { w, h, theme, element: "#combined .rail", act: scrollRail("#combined .rail") });
    } else {
      await build(`pair-sheetclosed-${k}-build`, { w, h, theme, hash: SEL, scrollTo: ".doc .hunk", touch: true });
      await mock(`pair-sheetclosed-${k}-mock`, { w, h, theme, scrollTo: "#combined .sel-btn" });
      const openSheet = (page) => page.getByRole("button", { name: /^Selection · / }).click();
      await build(`pair-sheetopen-${k}-build`, { w, h, theme, hash: SEL, act: openSheet, touch: true });
      await mock(`pair-sheetopen-${k}-mock`, {
        w, h, theme,
        act: (page) => page.locator("#combined .sel-btn").click(),
      });
    }
  }
}

// 2: build-only states, light unless named
await build("empty-390-light", { w: 390, h: 844, hash: "#/lpo/combine" });
await build("empty-820-light", { w: 820, h: 1180, hash: "#/lpo/combine" });
await build("empty-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine" });
await build("heading-edit-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=3", scrollTo: ".doc .hunk h2" });
await build("heading-insert-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=9", scrollTo: ".doc .hunk h3" });
await build("heading-insert-390-light", { w: 390, h: 844, hash: "#/lpo/combine?sel=9", scrollTo: ".doc .hunk h3" });
await build("changes-only-1440-light", {
  w: 1440, h: 900, hash: "#/lpo/combine?sel=2,3",
  act: (p) => p.getByRole("radio", { name: "Changes only" }).check({ force: true }),
  scrollTo: ".doc .gap",
});
await build("clean-1440-light", {
  w: 1440, h: 900, hash: "#/lpo/combine?sel=4.1",
  act: (p) => p.getByRole("radio", { name: "Clean" }).check({ force: true }),
});
await build("blank-picker-390-light", {
  w: 390, h: 844, hash: "#/lpo/combine?sel=4.1",
  act: (p) => p.getByRole("combobox", { name: /Minimum registered members/ }).selectOption("10"),
  scrollTo: ".doc .hunk",
});
await build("present-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=2,4.1&present=1" });
await build("present-390-light", { w: 390, h: 844, hash: "#/lpo/combine?sel=2,4.1&present=1" });
await build("porcupine-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=1", element: ".sticky-tools" });
await build("voluntary-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=1,2,3,4.1,6", element: ".sticky-tools" });
await build("softconflict-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=2,3,4.2,6,7,8,9" });
await build("toast-1440-light", {
  w: 1440, h: 900, hash: SEL,
  act: async (p) => { await p.getByRole("button", { name: "Share", exact: true }).click(); },
});
await build("toast-390-dark", {
  w: 390, h: 844, theme: "dark", hash: SEL,
  act: async (p) => {
    await p.getByRole("button", { name: "More actions" }).click();
    await p.getByRole("button", { name: "Share", exact: true }).click();
  },
});
await build("notice-1440-light", {
  w: 1440, h: 900, hash: "#/lpo/combine?sel=2",
  act: async (p) => {
    await p.getByRole("button", { name: "Export", exact: true }).click();
    await p.getByRole("button", { name: "Notice", exact: true }).click();
  },
});

const warn = (json) => {
  const by = (id) => json.sets.find((s) => s.id === "lpo").proposals.find((p) => p.id === id);
  Object.assign(by("9"), { state: "closed", merged: false, labels: [] });
  by("7").behind = { onto: "main", result: "conflict" };
};
await build("warnings-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=2,7,9", patch: warn, element: ".rail" });
await build("warnings-390-light", { w: 390, h: 844, hash: "#/lpo/combine?sel=2,7,9", patch: warn });

const longTitles = (json) => {
  const set = json.sets.find((s) => s.id === "lpo");
  set.proposals.find((p) => p.id === "2").title =
    "Allow electronic meetings of the Executive Committee, its subcommittees and county affiliates, with notice and quorum rules kept as they are now";
};
await build("longtitle-390-light", {
  w: 390, h: 844, hash: "#/lpo/combine?sel=2,4.1", patch: longTitles,
  act: (p) => p.getByRole("button", { name: /^Selection · / }).click(),
});
await build("longtitle-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=2,4.1", patch: longTitles, element: ".rail" });

const sixty = (json) => {
  const set = json.sets.find((s) => s.id === "lpo");
  const base = set.proposals.slice();
  while (set.proposals.length < 60) {
    const p = structuredClone(base[set.proposals.length % base.length]);
    p.id = `x${set.proposals.length}`;
    p.title = `${p.title} (copy ${set.proposals.length})`;
    set.proposals.push(p);
  }
};
await build("sixty-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=2,3", patch: sixty, act: scrollRail(".rail") });
await build("sixty-390-light", {
  w: 390, h: 844, hash: "#/lpo/combine?sel=2,3", patch: sixty,
  act: (p) => p.getByRole("button", { name: /^Selection · / }).click(),
});

// 3: touch target measurement (printed, not shot)
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(`${BUILD}${SEL}`);
  await page.getByRole("button", { name: /^Selection · / }).click();
  await page.waitForTimeout(500);
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const box = await page.locator("dialog .check-cell").first().boundingBox();
  console.log("touch measure", { coarse, width: box?.width, height: box?.height });
  await ctx.close();
}

await browser.close();
```

- [ ] **Step 2: Build, serve both servers, shoot**

The built app (preview, port 4173) and `design.html` (dev server, port 5173) run at the same time.

```
pkill -f "vite preview"; pkill -f "vite --port"
npm --prefix app run build; echo "build exit $?"
(cd app && npx vite preview --port 4173 --strictPort --host 127.0.0.1 & npx vite --port 5173 --strictPort --host 127.0.0.1 & sleep 4; node $SCRATCH/shots-slice-5.mjs; echo "shots exit $?"; pkill -f "vite preview"; pkill -f "vite --port")
ls $SCRATCH/slice-5 | wc -l
```

Expected: shots exit 0; the file count is 76 pair images (38 pairs: 6 theme/width combinations x 5 views = 30, 4 rail pairs, 4 sheet pairs) plus 23 state images = 99, and a `touch measure` line printed. If the script fails on a selector, fix the script (it is throwaway), not the app, unless the selector shows a real defect.

- [ ] **Step 3: Compare each build shot with its design.html shot (DESIGN §12 step 4)**

For each of the 38 pairs (`pair-<view>-<width>-<theme>-build.png` against `…-mock.png`), open both images, one after the other, in the same message, and compare them. Comparing against memory of the reference is not comparing. Write down every difference and mark each one **fixed** (the build, or `design.html`, now matches) or **deliberate** (with the reason). Fix before reporting. Differences to expect, list them anyway with these reasons:

- Real proposal titles, counts, ids and text versus the mockup's invented ones (data, not a defect).
- The mock's jumper and `Selection · 3` button are static and sit below the section; the build's are fixed to the viewport corners (the reference cannot fix them without covering itself).
- The mock's rail list may not overflow where the build's does (fewer rows); the pinned foot should look the same.
- The mock page has other sections above and below the one in view.

Anything else that differs is yours to fix or justify: toolbar wrap at 820, chip sizes and gaps in the summary line, rail row height and meta line, popover position under its button, jumper position, conflict block, hunk bar and margin note placement at each width, dark washes.

- [ ] **Step 4: Open every other PNG in `$SCRATCH/slice-5/` and check it against DESIGN §12's list**

Look at each image (do not skip any). Confirm, fix before reporting, and say what you saw:

- Squint test: one text column; no gold button on the screen; gold only in selected-row wash and bar (and the nav badge); quiet elsewhere.
- Rail: "Selected" first, "Not selected" after, counts at the right, filter field at the top at 15 proposals and absent at 6; rows on one aligned grid (checkbox, id, title) with a status word beneath; the 140-character title clamps to one line with an ellipsis (tooltip is not visible in a still); the pinned foot (procedure, "Combining: …", warnings) stays visible while the list scrolls (`sixty-1440-light`, `pair-rail-*`); withdrawn row struck and disabled.
- Toolbar: the segmented control with a visible thumb; Share, Export, Present quiet; at 820 it wraps without overlap; at 390 only the segmented control and the "⋯" button; the sticky bar does not cover the first hunk after a jump (`pair-hunk-*`).
- Summary line: word chip, state chip, conflicts button on one wrapping line; the porcupine beside the word chip only on a net cut (`porcupine-1440-light`); the voluntary-exchange wording (`voluntary-1440-light`); chips do not exceed the width at 390.
- Hunks: the edited heading and the inserted section draw as headings with no `## ` (`heading-*`); notes in the margin at 1440 and above the hunk at 390 and 820.
- Conflict block as in slice 4, reachable by the "N conflicts" button.
- Jumper bottom right above the phone nav, not overlapping the `Selection · N` button at 390; both clear of the last line when scrolled to the bottom.
- Phone sheet: bottom-anchored, grab bar (from `dialog.sheet::before`; confirm it is still centred above the header now that the dialog is a flex column), title and close button, rows scroll inside it, the foot at its end; closed state shows the `Selection · N` button.
- Popovers: Export under its button on wide screens, the More menu bottom centre on the phone, items 44 px tall on touch.
- Toast bottom centre above the phone nav, one line, readable in dark.
- Empty state left-aligned at the top of the column with the rail still present; present mode shows no chrome except Exit present.
- Dark theme: every washes, chips, notices and the popover legible and not garish; 390 no horizontal scroll; nothing from DESIGN §11.
- `touch measure`: `coarse` true and width and height at least 44. If `coarse` is false the emulation did not match; say so and verify the `(pointer: coarse)` rule by reading `ui.css` instead.

Also check the keyboard once in the dev build: Tab order in the column is Seg (arrow keys move within it), Share, Export, Present, summary button, then document links and note pickers; in the rail, filter then each row's checkbox and id link; focus ring visible on each; Esc closes the Export popover and the sheet and focus returns to the opener; `n`/`p` do not fire while the filter field has focus.

- [ ] **Step 5: Full suite and sizes**

```
pkill -f "vite preview"
npm --prefix app test; echo "unit exit $?"
npm --prefix app run typecheck; echo "typecheck exit $?"
npm --prefix app run build; echo "build exit $?"
npm --prefix app run e2e -- --output=$SCRATCH/e2e-slice-5-final; echo "e2e exit $?"
gzip -c app/dist/assets/*.js | wc -c
gzip -c app/dist/assets/*.css | wc -c
find app/dist -name "*.woff2" -exec cat {} + | wc -c
```

Expected: all exit 0; unit **316** (310 + 6); e2e **77** (55 + 22; two changed, none removed). Record JS and CSS gzipped bytes against the Task 1 baseline (JS was about 86 KB; the budget is 100 KB).

- [ ] **Step 6: Report (no commit)**

Report, in this order:
1. Files changed (every source, test and `design.html` file touched).
2. Every test changed or added, and why: changed the two gap tests (the view `<select>` became radios); 22 added (list them by name); 6 unit tests for `passageBlocks`.
3. Gzipped JS and CSS bytes, before and after; woff2 total.
4. Screenshot paths under `$SCRATCH/slice-5/` and, for each image or pair, one line of what you saw.
5. The mockup comparison: every difference found for each of the 38 pairs, each marked fixed or deliberate with a reason.
6. Deviations and questions (below), plus anything the screenshots showed that you were unsure of.
7. Suggested wording for DESIGN §8 and HANDOFF (do not apply): the rail foot and phone-only warnings; the state chip wording; the jumper's "–" and Clean/Present rules; heading hunks done.
8. End the report with this line: "Do not end the session until the operator says the screenshots have been reviewed." The reviewer reads the screenshots from `$SCRATCH`, and the scratchpad is purged when the session closes. Do not end the session until the operator says so.

## Deviations to expect and report (do not fix, do not treat as bugs)

- A multi-line changed passage with no heading line (for example a pure insertion of several paragraphs) still prints as one inline paragraph (slice 4's decision); only heading-bearing passages become per-line blocks.
- A heading line inside a conflicting side still prints its `## ` marker (the conflict block is untouched).
- The warnings (withdrawn note, left-out proposals, declared alternatives) appear twice in the DOM: pinned in the rail foot (wide) and in a phone-only block above the document; exactly one is displayed at any width.
- Present mode shows gap buttons between hunks (accepted), and its summary line shows the state chip as well as the word chip.
- Document `h2.doc-title` and Redline's article `h2`s are the same level (Redline's heading levels are not changed in this slice).
- The notice section keeps today's unstyled markup.
- `PRINT_CSS` still carries literal `#000`/`#fff`; slice 10 owns print.
- The inline `font-size: 1.4em` in Present is a literal, as before.

## Settled in this plan (do not raise again; report only new questions)

1. Heading hunks are drawn from `passageBlocks`, heading-bearing passages only (carry-over a, judgement 22).
2. No gold button on Combined; Present is quiet (judgement 8).
3. Warnings are pinned in the rail and mirrored for phones (judgement 6).
4. The conflicts control is a button, not a hash link (judgement 16).
5. State chip and menu wording are as in judgements 10, 11 and 15.
6. Voluntary exchange is built here, gated by `snapshot.easterEggs`, counting merged proposals (judgements 17, 18).
7. The jumper is absent in Clean and Present (judgement 19).
8. No conflict counts on Proposals, no location format change, no Slice C chips.
