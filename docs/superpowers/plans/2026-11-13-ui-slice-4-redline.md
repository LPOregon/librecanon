# UI Slice 4: Redline Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert `app/src/Redline.svelte` from stacked old/new blocks to the DESIGN.md §7 Redline system (one inline paragraph per hunk, margin notes, blank slots, conflict blocks, collapsible gaps, base headings as headings), with small caller updates so links, anchors and gap data reach it.

**Architecture:** Rendering slice, component-local, plus one pure function. Every class the screen needs already exists in `ui.css` (`.doc`, `.hunk`, `.note`, `.gap`, `.blank`, `.conflict`, `.doc ins/del`, `.doc h2/h3`); this slice rewires `Redline.svelte` to those classes, adds one icon path, and passes full segments plus link builders from `Combine`/`Proposal`. The one core addition is `diffWithBlanks` in `core/redline.ts` (marker-preserving word diff, unit-tested): blanks are rendered from `[[name]]` markers, never found by searching for picked values. Grouping reuses tested `groupHunks`; gap expansion is component state.

**Tech Stack:** Svelte 5 (`$state`, `$derived`, snippets), `diff` (`diffWordsWithSpace`, already a dependency, now imported by `core/redline.ts` instead of the component), vitest, Playwright e2e with snapshot interception.

**Spec:** `docs/design/DESIGN.md` §7 (Row indicators reference; Redline; Document) and §12 (step 4: side-by-side `design.html` comparison); `SPEC.md` §8; brief in `HANDOFF.md` "UI overhaul" slice 4.

**Status:** Draft for review. Execution deferred: do not execute until the operator approves.

## Global Constraints

- Tokens only: every colour/size/space/radius/duration is a `var(--*)`; scoped `<style>` covers layout only. No literal colours, sizes or durations. The only literal CSS values allowed are `content: "·"`, `0`, `none`, `100%`, `auto`.
- Core changes are exactly these two: `app/src/core/redline.ts` gains the `diff` import, the `DiffPart` type and the exported function `diffWithBlanks` (Task 2 Step 1, code given verbatim); `app/src/core/redline.test.ts` gains its tests (Task 1 Step 5, code given verbatim). No other core file, and no change to any existing core function. If another step seems to need a core change, stop and put it in the report.
- No raw HTML from any source; no new dependency; CSP unchanged. Hash routing preserved exactly.
- e2e selectors are role/label-based. The only class selectors allowed in tests are `.doc`, `.hunk`, `.note`, `.gap`, `.blank`, `.is-empty`, `.conflict`, `.version`, `.text`, `li.is-child`, `ul.rows`, `.vote`, `.chip.is-warn`.
- Test results and screenshots go to `$SCRATCH` (the session scratchpad dir; export it once). Never into the repo. Open and review every screenshot before the session ends.
- NEVER `git add` or `git commit` (the operator commits). NEVER log a token or secret.
- Run checks with exit codes visible (`; echo "exit $?"`); `| tail` masks failures.
- Kill any running `vite preview` before every Playwright run (`pkill -f "vite preview"`), and rebuild first (`npm --prefix app run build`): e2e runs against the built app, and Playwright reuses a server already on port 4173 (a stale `dist`).

## Settled before this plan (do not do, do not raise)

- "Recommended · without objection" and "as amended" are not built (broker Slice C). `StatusChip` stays as it is.
- The vote boundary (DESIGN §3) is slice 2/3 done; this slice does not touch chips.
- Clean mode is untouched: it keeps rendering filled lines as plain blocks. Blank slots, notes and gaps are redline/changes-only features.
- `Editor.svelte` is unchanged: it passes no `linkFor`/`idPrefix`, so its preview hunks render without id links or anchors, exactly as today.
- `design.html` already draws the target markup (`#combined` lines 184–210, `#proposal` lines 243–248); it does not change.
- Jumper anchors beyond today's are slice 5. This slice keeps the present-mode `hunk-{doc}-{i}` ids working and adds no others.

## Judgement calls (decided here; implementer does not revisit)

1. **One inline `<p>` per changed passage.** The `editPara` snippet renders a single paragraph from `diffWithBlanks(oldLines, newLines)`: parts in order, `del` before `ins` where they meet (the `diff` package emits removals before additions at each change; verified in the browser, Task 1 Step 4 test). The `.diff-old`/`.diff-new` blocks and their scoped CSS are deleted. Base lines in redline mode are one element per line (judgement 10); a blank source line renders no element.
2. **Note content is id link + short title + blank pickers, no proposer.** Redline receives `titles` but no proposer, and DESIGN §7's text lists only "id (link), short title, and for a blank the candidate picker". A hunk with no ids and no blanks renders no note. Blank pickers are collected from edit lines and from conflict sides' lines (both through `namesIn`).
3. **Id links need a builder.** New optional prop `linkFor?: (id: string) => string`. Present renders `<a class="id" href={linkFor(id)}>#{id}</a>`; absent renders `<span class="id">#{id}</span>`. `Proposal` and `Combine` pass `(id) => hashFor({ kind: "proposal", set: set.id, id })`.
4. **Document chrome stays out.** Section anchor links on hover/focus and hanging `.num` section numbers are Text-screen work (slice 7), not this slice: this slice renders the redline passages only.
5. **Conflict per the reference.** `.conflict` with `.heading` (a `div`, not a heading element: conflict Icon + "These proposals change the same text"), one `.version` per side (id link via `linkFor`, each line in `<p class="text">` with blank slots), and a quiet `btn` per version reading `Drop #${id} from the selection`. Side titles are dropped (DESIGN lists none). The `.old-conflict` sentence and its scoped CSS are deleted.
6. **Gaps only between hunks, in changes-only mode.** A base run between two hunks becomes `<button class="gap btn is-plain">· LABEL ·</button>`; click expands it in place to the base lines (headings as headings, blank slots). Leading/trailing base is dropped, as today. `LABEL` = `N unchanged section(s)` where `N` is the number of `## `/`### ` lines in the run; when the run spans no such line, `unchanged text`. A run of only blank lines renders nothing (no button). Expansion state is a `Set<number>` of the gap's base start line (`piece.start`), so a gap stays expanded after a selection or mode change; the set is reassigned on toggle (never mutated in place).
7. **Combine present keeps its anchors.** The present branch passes full segments plus `idPrefix={`hunk-${d.def.id}`}`; Redline stamps `id={idPrefix}-{index}` on each hunk div, where `index` counts that mode's `groupHunks` output — the same call `hunkIds` uses, so n/p navigation is undisturbed. Non-present branches pass no `idPrefix` (no anchors, as today).
8. **Redline roots itself in `.doc`.** No caller wraps it today, and the 52rem note rule keys off the `.doc` container. The component root is `<div class="doc">` in all modes.
9. **New Icon path.** `conflict: "M10 3l8 14H2zM10 8v4M10 14.5v.5"` (the triangle from `design.html` line 198, copied verbatim).
10. **Base headings.** In redline mode and in expanded gaps, a base line starting `## ` renders as `<h2>` and `### ` as `<h3>`, with the marker stripped; every other base line renders as `<p>`. `ui.css` already styles `.doc h2`/`.doc h3`. (A changed passage is always one `<p>`, so an edited heading line shows inside its hunk paragraph with its `## ` text: see Deviations.)
11. **Blanks render from markers.** The diff runs on text with `[[name]]` markers still in it. Inside `diffWithBlanks` each distinct marker is swapped for an ASCII placeholder `QQBLANK<i>QQBLANK` (extended with more `Q`s if the text already contains `QQBLANK`), which `diffWordsWithSpace` treats as one word token; after the diff the placeholder is mapped back to a `{ blank: name }` token. The component then shows `picks[name]` in the slot, or the name when unpicked. A literal equal to a picked value (the "10" in "10 days") is never wrapped, because nothing searches for values.

## Behaviour inventory: every piece of today's `Redline.svelte` and where it goes

| Today | New home |
|---|---|
| `wordDiff` two blocks (`.diff-old`, `.diff-new`) | One `<p>` per edit segment from `diffWithBlanks`, parts in order (judgements 1, 11) |
| `hunkBadges` (`sup.hunk-id`) | Deleted; ids live in the hunk note |
| Inline `blankChip` select in `blankLine` | Select moves to the note (edit lines and conflict sides); text shows `.blank` slots (judgements 2, 11) |
| `old-conflict` sentence + per-side titles | `.conflict` block (judgement 5) |
| Changes-only drops base runs silently | Gap buttons (judgement 6) |
| Base lines as `<div>` | `<p>` / `<h2>` / `<h3>` (judgement 10) |
| `clean` mode plain divs | Unchanged (Settled) |
| `.diff-old/.diff-new/.old-conflict/.hunk-id/.drop` scoped CSS | Deleted (all styling now in `ui.css`); `.blank-pick` stays |
| `Combine` present branch splits hunks itself | Passes full segments + `idPrefix`; `hunkIds` derived unchanged (judgement 7) |
| `fillBlanks`-then-diff in the component | Gone; the component keeps `fillBlanks` only for clean mode |

## Files

- Modify: `app/src/core/redline.ts` (adds `diffWithBlanks` + `DiffPart` + the `diff` import, Task 2 Step 1), `app/src/Redline.svelte` (full rewrite, Task 2), `app/src/Icon.svelte` (one path, Task 2), `app/src/screens/Combine.svelte` (present branch + `linkFor`, Task 3), `app/src/screens/Proposal.svelte` (one `linkFor` line, Task 3)
- Modify: `app/src/core/redline.test.ts` (import line + six tests, Task 1), `app/e2e/combine.spec.ts` (one update, four new tests, Task 1), `app/e2e/proposal.spec.ts` (three new tests, Task 1), `app/e2e/design.spec.ts` (one assertion updated, Task 1)
- Not modified: any other `core/` file, `ui.css`, `design.html`, `DESIGN.md`, `SPEC.md`, `HANDOFF.md`, `Editor.svelte`, other screens/specs.

## Review Focus

Failure modes the spec implies; each has a test in the task named.

- A change renders once, struck before added, in a single paragraph (Task 1 Step 4 "changed passage is one paragraph").
- A picked value equal to other passage text is not wrapped as a blank; an unpicked blank shows its name; a change next to a marker or an inserted marker keeps the marker whole (Task 1 Step 5, `diffWithBlanks` unit tests).
- Every hunk carries its attribution; a hunk with no ids and no blanks carries none (Task 1 "hunk note"; code path, no extra test for the empty case — Editor preview covers it by compiling).
- Blanks: unpicked shows the name slot, the picker lives in the note, picking fills the slot (Task 1 "blank is a slot"). Blanks inside conflict sides use the same `namesIn` path as edits; no snapshot data has one, so no test (typecheck and build cover it).
- Conflicts: heading, both versions, per-version Drop that narrows the selection (Task 1 "conflict block").
- Gaps: collapsed hairline with a label, expands on click, stays expanded when the selection changes (Task 1 "gap button", "gap stays expanded").
- Headings: `##`/`###` base lines are heading elements and no `## ` text is visible (Task 1 "base headings").
- Present-mode n/p navigation still lands on hunks (existing behaviour; Task 3 keeps `hunkIds` and ids in lockstep; no new test — the keys are unchanged code).
- A 140-character title in a note and a 60-proposal combined doc do not break the layout (Task 4 state screenshots).

---

### Task 1: Tests red-first (e2e and unit)

**Files:**
- Modify: `app/e2e/combine.spec.ts` (one existing test changed, four tests added)
- Modify: `app/e2e/design.spec.ts` (one assertion changed)
- Modify: `app/e2e/proposal.spec.ts` (three tests added)
- Modify: `app/src/core/redline.test.ts` (import line changed, one `describe` added)

**Interfaces:**
- Consumes: local snapshot (`app/public/data/snapshot.json`). `4.2` has two hunks; the first replaces a base sentence with a forty-five-day version (del "attendance", ins "forty-five", words diffed individually); `4.1` carries blank `X` (label "Minimum registered members to nominate a non-Libertarian candidate", candidates `["10"]`); `sel=4.0,4.2` conflicts (4.0 has no ins/del markup in its version, 4.2's second version contains "forty-five days"); `sel=2,3` has three hunks and exactly one gap that is more than blank lines (base line indexes 156–241, 0-based, which spans `## Article VIII` and later headings; the one-line gap between #3's two hunks is a blank line and renders nothing); `sel=2` is one inserted passage with no heading lines in any hunk.
- Produces: failing tests that Tasks 2–3 turn green. No production code.

- [ ] **Step 1: Record the baseline before touching anything**

```
export SCRATCH=<the session scratchpad dir>
npm --prefix app test; echo "unit exit $?"
pkill -f "vite preview"; npm --prefix app run build; echo "build exit $?"
npm --prefix app run e2e -- --output=$SCRATCH/e2e-slice-4-baseline; echo "e2e exit $?"
gzip -c app/dist/assets/*.js | wc -c; gzip -c app/dist/assets/*.css | wc -c
```

Write down: the number of passing unit tests, the number of passing e2e tests (expect 48), and the two gzipped sizes (JS, CSS). If any test fails here, stop and report it: the baseline is broken.

- [ ] **Step 2: Update the two tests that assert the old conflict sentence**

In `app/e2e/combine.spec.ts` replace line 5 (`await expect(page.getByText(/Conflict over base lines/)).toBeVisible();`) with:

```ts
  await expect(page.getByText("These proposals change the same text")).toBeVisible();
```

In `app/e2e/design.spec.ts` replace line 18 (the same `getByText(/Conflict over base lines/)` line, in "360px wide has no horizontal scroll") with:

```ts
  await expect(page.getByText("These proposals change the same text")).toBeVisible();
```

Why changed: the `old-conflict` sentence is replaced by the `.conflict` block (judgement 5). The heading is a `div`, so these use `getByText`, not `getByRole("heading")`.

- [ ] **Step 3: Add the conflict, gap and heading tests to `combine.spec.ts`**

Append exactly:

```ts
test("conflict block versions and drop", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=4.0,4.2");
  const block = page.locator(".doc .conflict");
  await expect(block.getByText("These proposals change the same text")).toBeVisible();
  await expect(block.locator(".version")).toHaveCount(2);
  await expect(block.locator(".version .text").first()).toContainText("registered in attendance");
  await expect(block.locator(".version .text").nth(1)).toContainText("forty-five days");
  await page.getByRole("button", { name: /^Drop #/ }).first().click();
  await expect(page).toHaveURL(/sel=(4\.0|4\.2)$/);
});

test("gap button collapses and expands unchanged sections", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2,3");
  await page.getByLabel("View").selectOption("changes-only");
  const gap = page.locator(".doc button.gap");
  await expect(gap).toHaveCount(1);
  await expect(gap).toContainText(/\d+ unchanged sections?|unchanged text/);
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toHaveCount(0);
  await gap.click();
  await expect(page.locator(".doc button.gap")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toBeVisible();
});

test("gap stays expanded when the selection changes", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2,3");
  await page.getByLabel("View").selectOption("changes-only");
  await page.locator(".doc button.gap").click();
  await page.goto("/#/lpo/combine?sel=2,3,4.1");
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toBeVisible();
});

test("base headings render as headings in redline view", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  const doc = page.locator(".doc").first();
  await expect(doc.getByRole("heading", { level: 2, name: /^Article/ }).first()).toBeVisible();
  await expect(doc.getByText(/^#{2,3} /)).toHaveCount(0);
});
```

- [ ] **Step 4: Add the redline tests to `proposal.spec.ts`**

Append exactly:

```ts
test("changed passage is one paragraph, struck before added", async ({ page }) => {
  await page.goto("/#/lpo/p/4.2");
  const para = page.locator(".doc .hunk p", { has: page.locator("del") }).first();
  await expect(para.locator("del", { hasText: "attendance" })).toHaveCount(1);
  await expect(para.locator("ins", { hasText: "forty-five" })).toHaveCount(1);
  // Where struck and added text meet, the struck text comes first.
  const meet = await para.evaluate((p) => {
    const next = (el: Element) => {
      let n = el.nextSibling;
      while (n && (n.nodeType === Node.COMMENT_NODE || (n.nodeType === Node.TEXT_NODE && !n.textContent))) n = n.nextSibling;
      return n instanceof HTMLElement ? n.tagName : "";
    };
    return {
      delThenIns: [...p.querySelectorAll("del")].filter((d) => next(d) === "INS").length,
      insThenDel: [...p.querySelectorAll("ins")].filter((i) => next(i) === "DEL").length,
    };
  });
  expect(meet.delThenIns).toBeGreaterThan(0);
  expect(meet.insThenDel).toBe(0);
});

test("hunk note carries id link and title", async ({ page }) => {
  await page.goto("/#/lpo/p/4.2");
  const note = page.locator(".doc .hunk > .note").first();
  await expect(note.getByRole("link", { name: "#4.2" })).toHaveAttribute("href", "#/lpo/p/4.2");
  await expect(note).toContainText("Voting members seasoning requirement");
});

test("blank is a slot; the picker lives in the note", async ({ page }) => {
  await page.goto("/#/lpo/p/4.1");
  const hunk = page.locator(".doc .hunk", { has: page.locator(".blank") }).first();
  await expect(hunk.locator(".blank.is-empty")).toContainText("X");
  await hunk.locator(".note select").selectOption("10");
  await expect(hunk.locator(".blank:not(.is-empty)")).toContainText("10");
});
```

Why the order check is written this way: the word diff interleaves several `ins` and `del` runs in one paragraph, and the built app leaves empty text nodes and `<!---->` comments between them, so the test skips both and asserts that no `ins` is immediately followed by a `del` (and that at least one `del` is immediately followed by an `ins`).

- [ ] **Step 5: Add the `diffWithBlanks` unit tests to `redline.test.ts`**

Replace line 2 (`import { fillBlanks, groupHunks } from "./redline";`) with:

```ts
import { diffWithBlanks, fillBlanks, groupHunks, type DiffPart } from "./redline";
```

Append exactly (after the last `});` of the file):

```ts

describe("diffWithBlanks", () => {
  /** Rebuild one side of the diff, markers restored; `skip` is the side to leave out. */
  const side = (parts: DiffPart[], skip: "del" | "ins"): string =>
    parts
      .filter((p) => p.change !== skip)
      .flatMap((p) => p.tokens)
      .map((t) => ("blank" in t ? `[[${t.blank}]]` : t.text))
      .join("");
  const blanksIn = (parts: DiffPart[]) =>
    parts.flatMap((p) => p.tokens.filter((t) => "blank" in t).map((t) => (t as { blank: string }).blank));

  it("wraps only markers; a literal equal to a picked value stays text", () => {
    const parts = diffWithBlanks(["Notice in 10 days."], ["Notice in 10 days, quorum [[X]] members."]);
    expect(blanksIn(parts)).toEqual(["X"]);
    expect(side(parts, "ins")).toBe("Notice in 10 days.");
    expect(side(parts, "del")).toBe("Notice in 10 days, quorum [[X]] members.");
  });

  it("an unpicked blank is a token carrying its name", () => {
    expect(diffWithBlanks(["dues are [[AMOUNT]] per year"], ["dues are [[AMOUNT]] per year"])).toEqual([
      { change: "same", tokens: [{ text: "dues are " }, { blank: "AMOUNT" }, { text: " per year" }] },
    ]);
  });

  it("keeps a marker whole when the change is right next to it", () => {
    const cases: [string, string][] = [
      ["pay [[X]].", "pay [[X]] yearly."],
      ["pay [[X]], now", "pay [[X]]x now"],
      ["pay [[X]]", "pay ([[X]])"],
      ["a [[X]]-b", "a [[X]]-c"],
      ["a [[X]][[Y]] b", "a [[X]][[Y]] c"],
      ["no fewer than [[A]] members", "no fewer than [[B]] members"],
    ];
    for (const [a, b] of cases) {
      const parts = diffWithBlanks([a], [b]);
      expect(side(parts, "ins")).toBe(a);
      expect(side(parts, "del")).toBe(b);
      for (const p of parts)
        for (const t of p.tokens) if ("text" in t) expect(t.text).not.toMatch(/\[\[|\]\]|QQBLANK/);
    }
  });

  it("a marker inside an inserted run stays inside the ins", () => {
    const parts = diffWithBlanks(["A quorum is twenty."], ["A quorum is at least [[X]] members."]);
    expect(parts.filter((p) => p.change === "ins").flatMap((p) => p.tokens)).toContainEqual({ blank: "X" });
    expect(parts.filter((p) => p.change !== "ins").flatMap((p) => p.tokens)).not.toContainEqual({ blank: "X" });
    expect(side(parts, "del")).toBe("A quorum is at least [[X]] members.");
  });

  it("swapping one blank for another is a del then an ins of one token each", () => {
    expect(diffWithBlanks(["[[A]] days"], ["[[B]] days"])).toEqual([
      { change: "del", tokens: [{ blank: "A" }] },
      { change: "ins", tokens: [{ blank: "B" }] },
      { change: "same", tokens: [{ text: " days" }] },
    ]);
  });

  it("rule text containing the placeholder prefix still round-trips", () => {
    const parts = diffWithBlanks(["see QQBLANK0QQBLANK"], ["see QQBLANK0QQBLANK and [[X]]"]);
    expect(side(parts, "ins")).toBe("see QQBLANK0QQBLANK");
    expect(side(parts, "del")).toBe("see QQBLANK0QQBLANK and [[X]]");
    expect(blanksIn(parts)).toEqual(["X"]);
  });
});
```

Six tests: (1) a literal equal to a picked value stays text and only the marker becomes a blank token; (2) an unpicked blank is a token carrying its name; (3) a change right next to a marker keeps it whole, six cases, each also round-tripped (old side rebuilt equals the old lines, new side equals the new lines); (4) a marker inside an inserted run stays inside the `ins`; (5) swapping one blank for another is a del and an ins of one token each; (6) rule text that already contains the placeholder prefix still round-trips.

- [ ] **Step 6: Run the changed specs, confirm red**

```
npm --prefix app exec -- vitest run src/core/redline.test.ts; echo "unit exit $?"
pkill -f "vite preview"; npm --prefix app run e2e -- e2e/combine.spec.ts e2e/proposal.spec.ts e2e/design.spec.ts --output=$SCRATCH/e2e-slice-4; echo "e2e exit $?"
```

Expected: unit FAIL (non-zero): the six new tests fail with "diffWithBlanks is not a function"; the four old ones pass. e2e FAIL (non-zero) on nine tests: the two updated conflict assertions (`combine.spec.ts` "hard conflict names the conflict", `design.spec.ts` "360px wide has no horizontal scroll"), the four new combine tests and the three new proposal tests (`old-conflict` sentence still rendered; no `.doc`/`.hunk`/`.note`/`.blank`/`.conflict`/`.gap`; base headings are `div`s). PASS on the untouched ones (`"blank pick fills the clean view"` — the picker keeps its aria-label — plus the soft-conflict, redline-heading and design contrast/overflow tests). If an untouched test fails, stop and report.

---

### Task 2: Core function, Icon path, `Redline.svelte` rewrite

**Files:**
- Modify: `app/src/core/redline.ts` (one import, one type, one function)
- Modify: `app/src/Icon.svelte` (one path)
- Modify: `app/src/Redline.svelte` (replace the whole file)

**Interfaces:**
- Consumes: `diffWordsWithSpace` (`diff`, already a dependency, imported by core now); in the component `diffWithBlanks`, `fillBlanks`, `groupHunks`, `lineParts`, `BlankDef`, `BlankPart`, `Changed`, `Hunk`, `RedlineMode` (`core/redline`; `BLANK_SRC` is no longer imported by the component); `Segment` (`core/merge/merge`); `Icon`; ui.css classes `.doc .hunk .note .gap .blank .conflict` (all exist).
- Produces: `diffWithBlanks(oldLines, newLines): DiffPart[]`; `<Redline base segments mode blanks picks onPick onDrop? titles linkFor? idPrefix? />`; old callers compile unchanged (new props optional); present-branch per-hunk callers still work until Task 3.

- [ ] **Step 1: `core/redline.ts`: add `diffWithBlanks`**

Line 3 is `import type { Segment } from "./merge/merge";`. Insert above it:

```ts
import { diffWordsWithSpace } from "diff";
```

Append exactly to the end of the file:

```ts

export type DiffPart = { change: "same" | "del" | "ins"; tokens: BlankPart[] };

/**
 * Word diff of two line lists in which every `[[name]]` marker stays one whole
 * `{ blank: name }` token. Each marker is swapped for an ASCII word-character
 * placeholder (one token to `diffWordsWithSpace`), then mapped back after the diff.
 */
export function diffWithBlanks(oldLines: string[], newLines: string[]): DiffPart[] {
  const oldText = oldLines.join("\n");
  const newText = newLines.join("\n");
  let tag = "QQBLANK";
  while (oldText.includes(tag) || newText.includes(tag)) tag += "Q"; // never collides with rule text
  const names: string[] = [];
  const marker = new RegExp(BLANK_SRC, "g");
  const swap = (text: string) =>
    text.replace(marker, (_m, name: string) => {
      let i = names.indexOf(name);
      if (i < 0) i = names.push(name) - 1;
      return `${tag}${i}${tag}`;
    });
  const back = new RegExp(`${tag}(\\d+)${tag}`, "g");
  return diffWordsWithSpace(swap(oldText), swap(newText)).map((p) => {
    const tokens: BlankPart[] = [];
    let last = 0;
    for (const m of p.value.matchAll(back)) {
      if (m.index! > last) tokens.push({ text: p.value.slice(last, m.index) });
      tokens.push({ blank: names[Number(m[1])]! });
      last = m.index! + m[0].length;
    }
    if (last < p.value.length) tokens.push({ text: p.value.slice(last) });
    return { change: p.added ? "ins" : p.removed ? "del" : "same", tokens };
  });
}
```

Tokenisation check that chose the placeholder (run before writing this plan; rerun if you doubt it):

```
node -e '
import("/Users/mls/src/bylaws/app/node_modules/diff/libesm/index.js").then(({ diffWordsWithSpace: d }) => {
  const t = (a, b) => console.log(JSON.stringify(d(a, b).map((p) => [p.added ? "+" : p.removed ? "-" : "=", p.value])));
  t("[[A]] days", "[[B]] days");
  t("pay [[X]].", "pay [[X]] yearly.");
  t("a QQBLANK0QQBLANK b", "a QQBLANK1QQBLANK b");
  t("pay QQBLANK0QQBLANK.", "pay QQBLANK0QQBLANK yearly.");
  t("pay QQBLANK0QQBLANK", "pay (QQBLANK0QQBLANK)");
  t("twenty", "at least QQBLANK0QQBLANK members");
});'
```

Saw (diff 9.0.0): raw markers are split by the diff (`[["=","[["],["-","A"],["+","B"],["=","]] days"]]`: the brackets are separate tokens, so a swap of blank names tears the marker apart). The placeholder is always one word token: `[["=","a "],["-","QQBLANK0QQBLANK"],["+","QQBLANK1QQBLANK"],["="," b"]]`; `[["=","pay QQBLANK0QQBLANK"],["+"," yearly"],["=","."]]`; `[["=","pay "],["+","("],["=","QQBLANK0QQBLANK"],["+",")"]]`; `[["-","twenty"],["+","at least QQBLANK0QQBLANK members"]]` (the marker lands wholly inside the `+` run). Plain-ASCII word characters were chosen over private-use or bracket characters because those are not word characters, so the diff can split them (a private-use-delimited marker was split in the same way as `[[`). One known artefact: punctuation or a letter glued directly to a marker joins its token (`QQBLANK0QQBLANK,`), so a change there shows the marker in both the `del` and the `ins`; the marker is still whole.

- [ ] **Step 2: `Icon.svelte`: add one path**

In `PATHS`, after the `comment:` line (line 6), add:

```ts
    conflict: "M10 3l8 14H2zM10 8v4M10 14.5v.5",
```

(The triangle from `design.html` line 198, copied verbatim.)

- [ ] **Step 3: Replace `Redline.svelte` with exactly this**

```svelte
<script lang="ts">
  import {
    diffWithBlanks,
    fillBlanks,
    groupHunks,
    lineParts,
    type BlankDef,
    type BlankPart,
    type Changed,
    type Hunk,
    type RedlineMode,
  } from "./core/redline";
  import type { Segment } from "./core/merge/merge";
  import Icon from "./Icon.svelte";

  let {
    base,
    segments,
    mode,
    blanks,
    picks,
    onPick,
    onDrop,
    titles,
    linkFor = undefined,
    idPrefix = undefined,
  }: {
    base: string[];
    segments: Segment[];
    mode: RedlineMode;
    blanks: Record<string, BlankDef>;
    picks: Record<string, string>;
    onPick: (name: string, candidate: string) => void;
    onDrop?: (id: string) => void;
    titles: Record<string, string>;
    linkFor?: (id: string) => string;
    idPrefix?: string;
  } = $props();

  /** Expanded gaps (changes-only), keyed by the gap's first base line: reassigned, never mutated in place. */
  let expanded = $state<Set<number>>(new Set());

  /** `## ` / `### ` base lines render as headings, marker stripped. */
  const headingOf = (l: string): { level: 2 | 3; text: string } | null => {
    const m = /^(#{2,3}) (.*)$/.exec(l);
    return m ? { level: m[1]!.length === 2 ? 2 : 3, text: m[2]! } : null;
  };

  const namesIn = (lines: string[]): string[] =>
    lines.flatMap((l) => lineParts(l).flatMap((p) => ("blank" in p ? [p.blank] : [])));

  const isBlankRun = (start: number, end: number): boolean => base.slice(start, end).every((l) => l.trim() === "");

  const gapLabel = (start: number, end: number): string => {
    const n = base.slice(start, end).filter((l) => headingOf(l)).length;
    return n === 0 ? "unchanged text" : `${n} unchanged section${n === 1 ? "" : "s"}`;
  };

  type Piece = { kind: "base"; start: number; end: number } | { kind: "hunk"; hunk: Hunk; index: number };

  /** Changed runs (via tested `groupHunks`) with the base runs between them. */
  const pieces = $derived.by(() => {
    const hunks = groupHunks(base, segments);
    const out: Piece[] = [];
    let pos = 0;
    hunks.forEach((hunk, index) => {
      if (hunk.baseStart > pos) out.push({ kind: "base", start: pos, end: hunk.baseStart });
      out.push({ kind: "hunk", hunk, index });
      pos = hunk.baseEnd;
    });
    if (pos < base.length) out.push({ kind: "base", start: pos, end: base.length });
    return out;
  });

  const hunkIds = (h: Hunk): string[] => [
    ...new Set(h.segments.flatMap((s) => (s.kind === "conflict" ? s.sides.map((side) => side.id) : s.from))),
  ];
  const hunkBlanks = (h: Hunk): string[] => [
    ...new Set(h.segments.flatMap((s) => namesIn(s.kind === "conflict" ? s.sides.flatMap((side) => side.lines) : s.lines))),
  ];
</script>

{#snippet marks(parts: BlankPart[])}
  {#each parts as t, i (i)}
    {#if "blank" in t}
      {#if picks[t.blank]}<span class="blank">{picks[t.blank]}</span>{:else}<span class="blank is-empty">{t.blank}</span>{/if}
    {:else}{t.text}{/if}
  {/each}
{/snippet}

{#snippet baseLine(l: string)}
  {@const h = headingOf(l)}
  {#if h?.level === 2}
    <h2>{@render marks(lineParts(h.text))}</h2>
  {:else if h?.level === 3}
    <h3>{@render marks(lineParts(h.text))}</h3>
  {:else if l.trim() !== ""}
    <p>{@render marks(lineParts(l))}</p>
  {/if}
{/snippet}

{#snippet blankChip(name: string)}
  {@const b = blanks[name]}
  {@const value = picks[name] ?? ""}
  {@const options = (() => {
    const o = [...(b?.candidates ?? [])];
    if (value && !o.includes(value)) o.unshift(value);
    return o;
  })()}
  <select class="blank-pick" aria-label={b?.label ?? name} title={b?.label ?? name} {value} onchange={(e) => onPick(name, e.currentTarget.value)}>
    <option value="" disabled>{`[[${b?.label ?? name}]]`}</option>
    {#each options as c (c)}
      <option value={c}>{c}</option>
    {/each}
  </select>
{/snippet}

{#snippet note(ids: string[], names: string[])}
  {#if ids.length > 0 || names.length > 0}
    <div class="note">
      {#each ids as id (id)}
        {#if linkFor}<a class="id" href={linkFor(id)}>#{id}</a>{:else}<span class="id">#{id}</span>{/if}
        <span>{titles[id] ?? id}</span>
      {/each}
      {#each names as name (name)}
        {@render blankChip(name)}
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet editPara(s: Extract<Changed, { kind: "edit" }>)}
  <p>
    {#each diffWithBlanks(base.slice(s.base[0], s.base[1]), s.lines) as p, i (i)}
      {#if p.change === "ins"}<ins>{@render marks(p.tokens)}</ins>
      {:else if p.change === "del"}<del>{@render marks(p.tokens)}</del>
      {:else}{@render marks(p.tokens)}{/if}
    {/each}
  </p>
{/snippet}

{#snippet conflictBlock(s: Extract<Changed, { kind: "conflict" }>)}
  <div class="conflict">
    <div class="heading"><Icon name="conflict" />These proposals change the same text</div>
    {#each s.sides as side (side.id)}
      <div class="version">
        {#if linkFor}<a class="id" href={linkFor(side.id)}>#{side.id}</a>{:else}<span class="id">#{side.id}</span>{/if}
        {#each side.lines as l, k (k)}
          <p class="text">{@render marks(lineParts(l))}</p>
        {/each}
        {#if onDrop}<button type="button" class="btn" onclick={() => onDrop(side.id)}>Drop #{side.id} from the selection</button>{/if}
      </div>
    {/each}
  </div>
{/snippet}

{#snippet hunkBlock(h: Hunk, index: number)}
  <div class="hunk" id={idPrefix ? `${idPrefix}-${index}` : undefined}>
    {@render note(hunkIds(h), hunkBlanks(h))}
    {#each h.segments as s, j (j)}
      {#if s.kind === "conflict"}{@render conflictBlock(s)}{:else}{@render editPara(s)}{/if}
    {/each}
  </div>
{/snippet}

<div class="doc">
  {#if mode === "clean"}
    {@const lines = (() => {
      const out: string[] = [];
      for (const s of segments) {
        if (s.kind === "base") out.push(...base.slice(s.base[0], s.base[1]));
        else if (s.kind === "edit") out.push(...s.lines);
        else out.push(...base.slice(s.base[0], s.base[1]));
      }
      return out;
    })()}
    <div>
      {#each fillBlanks(lines, picks) as l, i (i)}
        <div>{l}</div>
      {/each}
    </div>
  {:else if mode === "changes-only"}
    {#each pieces as piece, i (i)}
      {#if piece.kind === "hunk"}
        {@render hunkBlock(piece.hunk, piece.index)}
      {:else if i > 0 && i < pieces.length - 1 && !isBlankRun(piece.start, piece.end)}
        {#if expanded.has(piece.start)}
          {#each base.slice(piece.start, piece.end) as l, k (k)}
            {@render baseLine(l)}
          {/each}
        {:else}
          <button type="button" class="gap btn is-plain" onclick={() => (expanded = new Set(expanded).add(piece.start))}>
            · {gapLabel(piece.start, piece.end)} ·
          </button>
        {/if}
      {/if}
    {/each}
  {:else}
    {#each pieces as piece, i (i)}
      {#if piece.kind === "hunk"}
        {@render hunkBlock(piece.hunk, piece.index)}
      {:else}
        {#each base.slice(piece.start, piece.end) as l, k (k)}
          {@render baseLine(l)}
        {/each}
      {/if}
    {/each}
  {/if}
</div>

<style>
  .blank-pick {
    max-width: 12em;
  }
</style>
```

Notes: `{@const}` tags stay the first children of the snippet/block. `baseLine` renders nothing for a blank source line (the `{#if h?.level === 2}…{:else if l.trim() !== ""}` chain falls through), and `isBlankRun` stops an all-blank base run from becoming a gap button. Leading/trailing base in changes-only mode (`i === 0` / last) renders nothing, as today. Do not re-add `slotInfo`, `slotTokens` or `escapeRegExp`: blanks come only from `lineParts` and `diffWithBlanks`.

- [ ] **Step 4: Typecheck and unit tests**

```
npm --prefix app run typecheck; echo "exit $?"
npm --prefix app exec -- vitest run src/core/redline.test.ts; echo "exit $?"
npm --prefix app test; echo "exit $?"
```

Expected: all exit 0; `redline.test.ts` shows 10 passing (4 old + 6 new); the full unit count equals the Task 1 baseline plus 6. Old callers compile: new props are optional, and Combine's per-hunk callers still typecheck.

---

### Task 3: Caller updates (links, full segments, anchors)

**Files:**
- Modify: `app/src/screens/Proposal.svelte` (one `linkFor` line)
- Modify: `app/src/screens/Combine.svelte` (present branch + two `linkFor` lines)

**Interfaces:**
- Consumes: `hashFor` + `set.id` (both files already import/have them); Redline's `linkFor`/`idPrefix` (Task 2).
- Produces: id links point at `#/<set>/p/<id>`; present-mode hunk divs keep their `hunk-{doc}-{i}` ids in the same order `hunkIds` computes.

- [ ] **Step 1: `Proposal.svelte`: pass `linkFor`**

Edit: replace this line (it is unique):

```svelte
          titles={{ [proposal.id]: proposal.title }}
```

with:

```svelte
          titles={{ [proposal.id]: proposal.title }}
          linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
```

Nothing else in the file changes.

- [ ] **Step 2: `Combine.svelte`: present branch passes full segments + `idPrefix`**

Edit: replace exactly this block (inside `{#if present}` … `{:else}` of the hunks check; lines 335–348):

```svelte
          {#each hunks as h, i (`hunk-${d.def.id}-${i}`)}
            <div id={`hunk-${d.def.id}-${i}`}>
              <Redline
                base={d.base}
                segments={h.segments}
                mode="changes-only"
                blanks={blanks}
                picks={picks}
                onPick={pick}
                onDrop={drop}
                titles={titles}
              />
            </div>
          {/each}
```

with:

```svelte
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
```

`{@const hunks = groupHunks(...)}` and the `(no changes)` check above it stay (`groupHunks` stays imported; `hunkIds` still uses it). The per-hunk `div#hunk-…` wrappers are gone; Redline stamps the same ids in the same order (judgement 7), so n/p navigation is undisturbed.

- [ ] **Step 3: `Combine.svelte`: `linkFor` on the other two `Redline` calls**

Edit 1: replace this (unique, the non-present branch):

```svelte
          onDrop={drop}
          titles={titles}
        />
      {/if}
```

with:

```svelte
          onDrop={drop}
          titles={titles}
          linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
        />
      {/if}
```

Edit 2: replace this (unique, the Notice branch):

```svelte
                      titles={titles}
                    />
```

with:

```svelte
                      titles={titles}
                      linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
                    />
```

- [ ] **Step 4: Build (runs the Svelte compiler) and run the changed specs green**

```
npm --prefix app run build; echo "build exit $?"
pkill -f "vite preview"; npm --prefix app run e2e -- e2e/combine.spec.ts e2e/proposal.spec.ts e2e/design.spec.ts --output=$SCRATCH/e2e-slice-4; echo "exit $?"
```

Expected: exit 0 throughout. Fix any Svelte warning about unused CSS selectors by checking the selector against the markup, not by deleting markup.

---

### Task 4: Screenshots, mockup comparison, full verification, report

**Files:** none (read-only). Screenshots + e2e `--output` go to `$SCRATCH`.

**Interfaces:**
- Consumes: Tasks 1–3 complete.
- Produces: the DESIGN §12 report (steps 4 and 5).

- [ ] **Step 1: Write the screenshot script `$SCRATCH/shots-slice-4.mjs`**

Throwaway, outside the repo (it resolves the already-installed Playwright from `app/package.json`). 35 images: 12 build shots (Proposal and Combined redline at 390/820/1440, light and dark), 5 states (conflict, picked blank, gaps collapsed and expanded, clean), and 18 for the DESIGN §12 comparison (for each of Combined, Conflict, Proposal at 390/820/1440, light: one build shot and one shot of the matching `design.html` section, both scrolled so the section starts at the top of the same viewport, named `cmp-build-*` / `cmp-mock-*`). The script was run against a copy of this plan's code and produced all 35.

```js
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
// The script lives outside the repo, so resolve Playwright from the app package.
const { chromium } = createRequire("/Users/mls/src/bylaws/app/package.json")("@playwright/test");

const OUT = `${process.env.SCRATCH}/slice-4`;
mkdirSync(OUT, { recursive: true });
const BASE = "http://127.0.0.1:4173/"; // vite preview (the built app)
const MOCK = "http://127.0.0.1:5173/design.html"; // vite dev (the reference)
const browser = await chromium.launch();

const toTop = (sel) => (p) => p.locator(sel).first().evaluate((el) => el.scrollIntoView({ block: "start" }));

async function shot(name, { w, h, theme = "light", hash, act, scrollTo }) {
  const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}${hash}`);
  await page.locator("h1, h2").first().waitFor();
  if (act) await act(page);
  if (scrollTo) await toTop(scrollTo)(page);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await ctx.close();
}

// The same viewport of the matching design.html section, light only.
async function mock(name, { w, h, scrollTo }) {
  const ctx = await browser.newContext({ colorScheme: "light", viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  await page.goto(MOCK);
  await page.evaluate(() => document.fonts.ready);
  await toTop(scrollTo)(page);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await ctx.close();
}

const SIZES = [[390, 844], [820, 1180], [1440, 900]];

// 12: Proposal and Combined redline, three widths, both themes
for (const theme of ["light", "dark"])
  for (const [w, h] of SIZES) {
    await shot(`proposal-${w}-${theme}`, { w, h, theme, hash: "#/lpo/p/4.2" });
    await shot(`combined-${w}-${theme}`, { w, h, theme, hash: "#/lpo/combine?sel=2,4.1" });
  }

// 5 states: conflict, picked blank, gaps collapsed and expanded, clean
await shot("conflict-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=4.0,4.2" });
await shot("blank-390-light", {
  w: 390, h: 844, hash: "#/lpo/combine?sel=4.1",
  act: (p) => p.getByRole("combobox", { name: /Minimum registered members/ }).selectOption("10"),
});
const gaps = async (p) => {
  await p.getByLabel("View").selectOption("changes-only");
  await p.locator(".doc button.gap").first().waitFor();
};
await shot("gaps-1440-light", { w: 1440, h: 900, hash: "#/lpo/combine?sel=2,3", act: gaps });
await shot("gaps-open-1440-light", {
  w: 1440, h: 900, hash: "#/lpo/combine?sel=2,3",
  act: async (p) => { await gaps(p); await p.locator(".doc button.gap").first().click(); },
});
await shot("clean-1440-light", {
  w: 1440, h: 900, hash: "#/lpo/combine?sel=4.1",
  act: (p) => p.getByLabel("View").selectOption("clean"),
});

// 9 + 9: build and design.html pairs, light, same viewport, section scrolled to the top
for (const [w, h] of SIZES) {
  await shot(`cmp-build-combined-${w}-light`, { w, h, hash: "#/lpo/combine?sel=2,4.1", scrollTo: ".doc .hunk" });
  await mock(`cmp-mock-combined-${w}-light`, { w, h, scrollTo: "#combined article.doc" });
  await shot(`cmp-build-conflict-${w}-light`, { w, h, hash: "#/lpo/combine?sel=4.0,4.2", scrollTo: ".doc .conflict" });
  await mock(`cmp-mock-conflict-${w}-light`, { w, h, scrollTo: "#combined .conflict" });
  await shot(`cmp-build-proposal-${w}-light`, { w, h, hash: "#/lpo/p/4.2", scrollTo: ".doc .hunk" });
  await mock(`cmp-mock-proposal-${w}-light`, { w, h, scrollTo: "#proposal article.doc" });
}

await browser.close();
```

- [ ] **Step 2: Build, serve both servers, shoot**

The built app (preview, port 4173) and `design.html` (dev server, port 5173) run at the same time on different ports.

```
pkill -f "vite preview"; pkill -f "vite --port"
npm --prefix app run build; echo "build exit $?"
(cd app && npx vite preview --port 4173 --strictPort --host 127.0.0.1 & npx vite --port 5173 --strictPort --host 127.0.0.1 & sleep 4; node $SCRATCH/shots-slice-4.mjs; echo "shots exit $?"; pkill -f "vite preview"; pkill -f "vite --port")
ls $SCRATCH/slice-4 | wc -l
```

Expected: shots exit 0 and 35 files.

- [ ] **Step 3: Compare each build shot with its design.html shot (DESIGN §12 step 4)**

For each of the nine pairs (`cmp-build-{combined,conflict,proposal}-{390,820,1440}-light.png` against the matching `cmp-mock-…` file), open both images, one after the other, in the same message, and compare them. Comparing against memory of the reference is not comparing. Write down every difference and mark each one **fixed** (the build now matches) or **deliberate** (with the reason). Fix before reporting. Differences already decided, to be listed anyway with this reason:

- Mock notes show a proposer line; the build's notes do not (judgement 2).
- Mock shows hanging `§` section numbers, article/section heading chrome and the page chrome around the document (rail, toolbar, chips); the build does not (judgement 4, slice 7 and other slices).
- Mock gap reads "14 unchanged sections" without dots; DESIGN §7 and this plan use "· N unchanged sections ·" (DESIGN text wins).
- Mock gap and notes use mock numbers; the build uses real ones (data, not a defect).

Anything else that differs is yours to fix or justify: spacing, type, colours, bar height, note position at each width, conflict hazard edge, blank slot style.

- [ ] **Step 4: Open every other PNG in `$SCRATCH/slice-4/` and check it against DESIGN §12's list**

Look at each image (do not skip any). Confirm, fix before reporting, and say what you saw:

- Squint test: one text column; gold only where slice 3 left it (no new gold).
- Each changed passage is one flowing paragraph with struck text before added text; the hunk bar runs its full height.
- Notes: id link + short title (+ picker where blanks) in the margin at 1440 (≥ 52rem container), a single line above the hunk at 390/820.
- Conflict: `--surface` ground, hazard edge, heading with icon, versions stacked with quiet Drop buttons.
- Gap: centred hairline button with its label ("N unchanged sections", or "unchanged text" when the run has no heading); expanded shows the base lines, headings as headings.
- Base headings: `Article …` is a heading with the hairline, `Sec. …` a smaller heading, no `## ` text anywhere.
- Blank slot dotted underline; picked value sans 600, unpicked name `--ink-3`.
- Dark theme legible, nothing garish; 390 no h-scroll; bottom nav clear; nothing from §11.

Also check keyboard once: Tab reaches the gap button and each note picker, Space/Enter expands, Esc does nothing harmful (no dialog involved).

- [ ] **Step 5: Full suite and sizes**

```
pkill -f "vite preview"
npm --prefix app test; echo "unit exit $?"
npm --prefix app run build; echo "build exit $?"
npm --prefix app run e2e -- --output=$SCRATCH/e2e-slice-4; echo "e2e exit $?"
gzip -c app/dist/assets/*.js | wc -c
gzip -c app/dist/assets/*.css | wc -c
find app/dist -name "*.woff2" -exec cat {} + | wc -c
```

Expected: all exit 0; e2e count is the Task 1 baseline (48) plus seven new tests (55; two tests changed, none removed); unit count is the Task 1 baseline plus six. Record JS/CSS gzipped bytes against the Task 1 baseline.

- [ ] **Step 6: Report (no commit)**

Report, in this order:
1. Files changed (the source/test files in "Files" plus anything else touched).
2. Every test changed or added, and why.
3. Gzipped JS and CSS bytes, before and after; woff2 total.
4. Screenshot paths under `$SCRATCH/slice-4/` and, for each of the 35 images, one line of what you saw.
5. The mockup comparison: every difference found for each of the nine pairs, each marked fixed or deliberate with a reason.
6. Deviations and questions (below), plus anything the screenshots showed that you were unsure of.
7. End the report with this line: "Do not end the session until the operator says the screenshots have been reviewed." The reviewer reads the screenshots from `$SCRATCH`, and the scratchpad is purged when the session closes. Do not end the session until the operator says so.

## Deviations to expect and report (do not fix, do not treat as bugs)

- Editing a `##`/`###` line (for example #3 retitling "Article XI") renders that line inside its hunk `<p>` with its `## ` prefix visible: a changed passage is one paragraph (judgement 10). The headings e2e test uses `sel=2` for this reason. Report it with the screenshot if you see it.
- A `# ` title line in the base (the document title) renders as a plain `<p>` with its `# `, as in the instruction "all other lines stay `<p>`".
- A marker directly followed by changed punctuation or a letter shows the marker in both the `del` and the `ins`.
- Present mode now shows gap buttons between hunks (it is changes-only).

## Settled in this plan (do not raise again; report only new questions)

1. One inline paragraph per changed passage; struck before added (DESIGN §7, decided 2026-11-12).
2. Ordinary procedure labels stay hidden (slice 3); this slice does not touch `ProcBadge`.
3. Clean mode and the Editor preview keep today's behaviour (new props optional).
4. Blanks are rendered from markers, never by searching for picked values (judgement 11).
5. Document chrome (section anchors, hanging numbers) waits for slice 7.
