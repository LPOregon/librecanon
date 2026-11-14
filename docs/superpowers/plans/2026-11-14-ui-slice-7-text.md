# UI Slice 7: Text Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline in one session (HANDOFF "UI overhaul": no subagent per task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert `app/src/screens/Bylaws.svelte` (the Text screen, `#/<set>/text[/<doc>]`) from the old unstyled markup to the DESIGN.md §8 Text screen: a table-of-contents rail that marks where you are, the adopted text in `.doc`, and the ids of the proposals touching each section in the margin, keeping highlight-to-edit and the document switch exactly as they work today.

**Architecture:** Markup-and-styles slice with one new pure core module. `core/outline.ts` turns the document's lines into the blocks the screen draws, the table of contents, and a map from heading line to the ids of the open proposals touching it (today this logic sits in the screen, keyed by a heading slug that collides for two "Sec. 2. Eligibility" headings in the LPO bylaws). The screen reuses the Combined layout: `.workspace` with a `.rail` on wide screens, the same rail body inside a `Sheet` opened from a `.sel-btn` on phones. "Which section am I in" uses the same landing-line method as Combined's change jumper. `Editor.svelte` and `EditPopover.svelte` (slice 8) are used exactly as today.

**Tech Stack:** Svelte 5 (`$state`, `$derived`, snippets, function bindings), plain CSS, vitest, Playwright e2e with snapshot interception.

**Spec:** `docs/design/DESIGN.md` §2 (hard rules), §4 (type), §7 (Document `.doc`, Panel/rail, Sheet, Segmented control, Field), §8 intro (context labels) and §8 Text, §10 (writing), §11 (never), §12 (builder method and review checklist); SPEC §8 item 4; `app/design.html` section `#combined` (the rail and `.doc` this screen copies; there is no Text specimen until Task 3 adds one); `HANDOFF.md` "UI overhaul".

**Status:** Approved 2026-11-14; **ready to begin, not implemented**. Terra originally stopped at the Combined prerequisite gate; those fixes have since passed build, 35 covering e2e tests and independent review under `2026-11-14-combined-regressions.md`. No slice 7 implementation files changed and no slice 7 app tests, build or screenshots ran. The twelve embedded unit examples and three snapshot attribution assertions were checked during plan revision, not as app verification. None of this plan's e2e code was run, so the builder may correct a selector or test data that does not match the fixture, but must list each correction and may not change what an assertion means.

**Review correction (2026-11-14):** Task 2 now attributes replaced/deleted headings to themselves and includes every section intersected by a replacement/deletion. Insertions at a heading boundary still belong to the preceding section. Task 1 replaces the test that preserved the omission, adds five boundary cases, and checks the national fixture's deleted sections in the existing margin e2e test. This changes only the planned `outline.ts`; `compute.articlesTouched` and procedure rules remain untouched.

## Global Constraints

- Markup and styles only, plus exactly one new core module: `app/src/core/outline.ts` and `app/src/core/outline.test.ts` (Task 2 gives the code). No other core file changes. If a step seems to need more, stop and put it in the report.
- Tokens only: every colour, size, space, radius, duration is a `var(--*)`. Allowed literals: layout keywords and structural values (`display`, `position`, `flex`, `grid-template-*`, `z-index`, `0`, `none`, `100%`, `auto`, `content: ""`), `ch`/`rem` grid tracks (`15rem`, as the hunk margin uses), the breakpoint `52rem` (already in `ui.css`), and `3px` for the gold marker (DESIGN §5, as `.row::before`).
- No raw HTML from any source. No new dependency. Hash routing preserved. Core never imports Svelte. No component library.
- No gold button on this screen. The only gold is the 3 px current-section marker in the contents.
- e2e selectors are role/label/text based. Class selectors allowed in tests: `.doc`, `.sec-head`, `.note`, `.line`, `ins`, and the existing `section[aria-label='Proposal editor']`.
- **A failing test means a cause to find.** Never add a timer, sleep, lock, retry or `force` to make a test pass, and never loosen an assertion. If the code in this plan does not pass the test in this plan, stop and report the assertion with expected and received values.
- Screenshots and test output go to `$SCRATCH` (the session scratchpad; export it once), never the repo. Open and look at every screenshot.
- NEVER `git add` or `git commit`. NEVER log a token or secret.
- Run checks with exit codes visible (`; echo "exit $?"`). Before every Playwright run: `pkill -f "vite preview"`, then `npm --prefix app run build` (e2e tests the built app).
- This slice does not modify `DESIGN.md`, `SPEC.md`, `HANDOFF.md` or `docs/publishing.md` (the operator has uncommitted edits in the first three and the fourth is new), and leaves any uncommitted edits it did not make alone.

## Settled before this plan (do not build, do not raise)

- HANDOFF "Specified, not built" stays unbuilt: New proposal and the document/section chooser, Add another change, editor disclosures, save freshness, decided wording, consideration locks, report order, minority reports, origin and condition lines, in-app help.
- Role gating is slice 9. This screen shows the same things to everyone, as today.
- `Editor.svelte` and `EditPopover.svelte` are slice 8: untouched, opened exactly as today. The Editor still appears inline at the top of the page, above the layout; slice 8 makes it a sheet.
- `Redline.svelte`, `Seg.svelte`, `Sheet.svelte`, `Popover.svelte`, `App.svelte` and `core/route.ts` are untouched.
- Not built here (see the settled decisions): the find-in-text field, a per-section anchor link, hanging section numbers, flowing paragraphs, and HANDOFF's two Combined/Redline defects (a `## ` inside a conflicting side; the stale redline after changing `sel=`).

## Judgement calls (decided here; the implementer does not revisit)

1. **Page head.** Above the title, when the set has several documents, the document switch (judgement 2). Then `div.head` (the existing `ui.css` class): `<p class="label">Adopted text</p>` (DESIGN §8 context label), `<h1>` with the current document's title from config (`titleOf(cur.id)`, as today's `h2`), and one `p.meta` status line (judgement 3). The set's name is no longer printed on this page (the app bar carries it); today's `h1` with the set name goes.
2. **Document switch.** One document: nothing. Two to four: `Seg label="Document" name="doc"` with one option per document (`value` the id, `label` the title), wrapped in `div.scroll-x.doc-switch` so long titles scroll inside the strip, never the page. Five or more: today's `<select>` inside `label.field` "Document". Both write `window.location.hash = hashFor({ kind: "text", set: set.id, doc: id })`, as today. The Seg is bound with a function binding: `bind:value={() => cur.id, showDoc}`. If `npm run build` rejects the function binding, stop and report; do not add a prop to `Seg`.
3. **Status line** replaces today's per-document `StatusChip` list (which printed the raw words "clean", "clean-ordered", "conflict"). It counts **open** proposals (`p.state === "open"`) with edits in the current document, and merges them as today (`statusOf(mergeEdits(base, edits))`, edits copied as today). Exact text:
   - 0: `No open proposals change this document.`
   - 1: `1 open proposal changes this document.`
   - n ≥ 2: `` `${n} open proposals change this document.` `` then a space and one of `Some of them change the same text.` (conflict), `They combine in automatic order.` (clean-ordered, Combined's wording), `They combine cleanly.` (clean).
   Other documents' status shows when you switch to them.
4. **Body.** `core/outline.ts` `textBlocks(base)`: front matter and the `# ` title line are skipped (today the title line printed as a plain line under the title), `## ` lines are `h2`, `### ` lines are `h3`, and each run of other non-blank lines is one `<p>` holding **one `<span class="line">` per source line**, displayed as a block. This keeps one sentence per line on screen and, more importantly, keeps the line breaks in a text selection: the Editor matches a quote to the document line by line (`core/edit/split.ts` `editedDocLines`), and a flowing paragraph would turn a two-sentence selection into one line that matches nothing. Checked in Chromium while planning: block spans give `"a\nb"`, inline text gives `"a b"`, separate `<p>`s give `"a\n\nb"` (which ends the match after the first line).
5. **Headings** are `<h2 id="h-<line>" tabindex="-1">` / `<h3 …>` where `<line>` is the heading's 0-based line in the document. Ids by line are unique (slugs are not: LPO has "Sec. 2. Eligibility" in Articles VI and IX). Nothing links to the old slug ids (the hash is the route). `tabindex="-1"` lets the contents move focus to the heading. No `scroll-margin-top` on headings: `html`'s `scroll-padding-top` already clears the top bar and this screen has no sticky toolbar. Today's `scroll-margin-top: var(--space-2)` rule is deleted.
6. **Margin notes.** Every heading sits in `div.sec-head`. When open proposals touch it (`touchedHeadings`, Task 2), the heading is followed by `<p class="note"><span class="label">Proposals</span>` and one `<a class="id" href="#/<set>/p/<id>" title="<proposal title>">#<id></a>` per id. A replacement/deletion touches every heading-delimited section intersecting its half-open base range `[i1, i2)`, including a heading at `i1`, but not one at `i2`. An insertion (`i1 === i2`) belongs to the nearest heading strictly before it; edits entirely above the first heading have no note. These are display-only locations, not changes to procedure classification. At ≥ 52rem of document width the note sits in a 15rem margin column beside the heading, on its baseline (the hunk notes' rule); narrower, it is a line under the heading. No note when nothing touches the section. Today's "touched by" sentence and its `IdChip` links go.
7. **Proposals that count** for judgements 3 and 6: open ones only. Today every proposal in the snapshot counted, so a withdrawn or a closed one still showed as touching the text (settled decision 2).
8. **Layout.** `div.workspace`: `nav.rail.no-print aria-label="Contents"` then a `div` holding the switch, the head and `article.doc`. Below 48rem the rail is hidden by the existing `.workspace > .rail` rule and a fixed `button.btn.sel-btn.no-print` "Contents" opens `Sheet title="Contents"` with the same contents body. The Editor and `EditPopover` stay first inside `<main>`, before the workspace, exactly as today.
9. **Contents body** (one snippet, drawn in the rail and in the sheet): `div.rail-body > div.rail-list`; in the rail only, first a `div.label` with `<span>Contents</span>`. Then `ol.toc`: one `li` per article (`tocOf`) holding a `button type="button"` with the article's heading text; under the **open** article (the one containing the current heading) an `ol` of its sections as buttons. Other articles show no sections. With no headings at all: `<p class="meta">This document has no headings.</p>` in place of the list. Buttons wrap long text; nothing truncates.
10. **Current section.** `current` is the line of the heading the reader is in, or −1 above the first. A heading is current once its top reaches the landing line: `html`'s scroll padding plus that heading's own scroll margin, plus 1 px (Combined's `track`, the same line `scrollIntoView` lands on; slice 5's review found a double-counted bar when this was guessed). At the bottom of the page `current` does not change, because a short last section can never reach the landing line; this keeps the entry the reader clicked. The marked entry has `aria-current="location"` and the gold bar; only that one entry is marked (an article's button is not marked while one of its sections is current). Scroll and resize listeners, as in Combined; no `IntersectionObserver` (open question 3).
11. **Choosing an entry** (`go(line)`): if the sheet is open, close it and `await tick()`; then `scrollIntoView({ block: "start" })` on the heading, `focus({ preventScroll: true })`, and set `current = line`. When `current` changes, the rail's list scrolls by the minimum needed to keep the marked entry in view (it sets the list's `scrollTop`; it never calls `scrollIntoView`, which would also move the page).
12. **URL behaviour unchanged:** `#/<set>/text` shows the first document; `#/<set>/text/<doc>` that document; an unknown `<doc>` the first document.

## Behaviour inventory: everything in today's `Bylaws.svelte` and where it goes

| Today | New home |
|---|---|
| Props `set`, `doc` (from `App.svelte`) | Unchanged |
| `<EditPopover onPropose={(quote) => (edit = { quote })} onComment={(quote) => (edit = { quote, commentOnly: true })} />` | Unchanged, first in `<main>`. Props `onPropose`, `onComment`: all props kept as listed |
| `{#if edit}<Editor {set} docId={cur.id} baseText={cur.base.text} baseSha={cur.base.sha} open={edit} onClose={() => (edit = null)} />` | Unchanged, second in `<main>`. Props `set`, `docId`, `baseText`, `baseSha`, `open`, `onClose`: all props kept as listed (no `parent`, `proposal`, `prNumber`, `onSaved`, as today) |
| `<h1>` set name | Dropped; the app bar shows the set (judgement 1) |
| `ul` of every document with a raw merge-status chip | Status line for the current document (judgement 3) |
| "Document" `<select>` when the set has more than one document, writing the hash | `Seg` for 2–4 documents, the same `<select>` for 5+, same hash write (judgement 2) |
| `<h2>` document title + chip | `<h1>` document title + status line, under the "Adopted text" label |
| Front matter skipped (`bodyStart`) | `textBlocks` (core) |
| `# ` title line drawn as a plain line | Skipped (the `h1` prints the title) |
| `## ` / `### ` lines as `h2`/`h3` with slug ids | `h2`/`h3` with `h-<line>` ids, `tabindex="-1"`, in `.sec-head` (judgement 5) |
| "touched by" + `IdChip` links under each heading, every proposal counted | `.note` with `a.id` links in the margin, open proposals only (judgements 6, 7) |
| Every other line as a `<div>` (blank lines as empty divs) | `<p>` per paragraph, `span.line` per source line (judgement 4) |
| `slug`, `linesByDoc`, `statuses`, `touched` derivations | `core/outline.ts`; one `base` for the current document |
| Scoped CSS (`main > label`, heading `scroll-margin-top`) | Deleted (old tokens; judgement 5) |
| Imports `IdChip`, `StatusChip` | Dropped |
| URL: no doc, a doc, an unknown doc | Unchanged (judgement 12) |
| — (new) | Contents rail and phone sheet, current-section marker (judgements 8–11) |

## Files

- Create: `app/src/core/outline.ts`, `app/src/core/outline.test.ts`
- Modify: `app/src/screens/Bylaws.svelte` (rewrite of markup and script), `app/src/ui.css`, `app/design.html`
- Modify (tests): `app/e2e/bylaws.spec.ts` (rewritten), `app/e2e/design.spec.ts` (one route added)
- Not modified: any other core file, `App.svelte`, `Editor.svelte`, `EditPopover.svelte`, `Redline.svelte`, `Seg.svelte`, `Sheet.svelte`, `Popover.svelte`, `Icon.svelte`, `tokens.css`, `e2e/helpers.ts`, `e2e/proposals.spec.ts`, `DESIGN.md`, `SPEC.md`, `HANDOFF.md`.

Other specs that visit the Text route, checked against the new markup (no change needed): `proposals.spec.ts` "switching sets in place…" uses `getByText(/Executive Committee/).first()` and `/Article 15|ARTICLE 15/`, both still present (rail and headings), and `toHaveCount(0)` for Executive Committee on the national set, still true (the closed sheet renders nothing); `design.spec.ts` "no horizontal scroll at 360px: /#/lpo/text" uses `locator("h1, h2").first()`, which is now the `h1`; `shell.spec.ts` checks the nav link "Text", unchanged. No other spec touches this screen.

## Review Focus

- A selection of two lines on the Text screen reaches the Editor as two lines (Task 1 "a selection across lines…").
- The Editor opens on the document being read, with that document's saved draft (Task 1 "the editor opens on the document shown…"): this is what catches a dropped `docId` or `baseSha`.
- Clicking a contents entry lands its heading on the landing line and marks that same entry, including near the end of the page (Task 1 "contents:" tests). No timer anywhere.
- One document, several, five or more: each has its switch (Task 1 "document switch" tests).
- 360 px: no sideways scroll with two long document titles (design.spec route added).
- Replacing/deleting a heading marks that heading, not the preceding section; a range crossing section boundaries marks each section it intersects. National #10 appears under Section 3, and #8 under Section 4 (Task 1 unit boundary cases and the margin e2e test).

---

### Task 1: Tests first

**Files:** `app/src/core/outline.test.ts` (create), `app/e2e/bylaws.spec.ts`, `app/e2e/design.spec.ts`

- [ ] **Step 1: unit tests for `core/outline.ts`.** Create `app/src/core/outline.test.ts`. These twelve cases cover rendering, contents nesting, and attribution, including replacement/deletion ranges and insertion boundaries.

```ts
import { describe, expect, it } from "vitest";
import { textBlocks, tocOf, touchedHeadings } from "./outline";

const DOC = [
  "---",
  "title: T",
  "---",
  "",
  "# Bylaws",
  "",
  "## Article I – Name",
  "",
  "The name is X.",
  "",
  "## Article II – Members",
  "",
  "### Sec. 1. Classes",
  "",
  "There are two classes.",
  "Each has dues.",
  "",
  "Second paragraph.",
  "",
  "### Sec. 2. Eligibility",
  "",
  "#### Not a heading",
];

describe("textBlocks", () => {
  it("skips front matter and the title, groups lines into paragraphs, keeps each source line", () => {
    expect(textBlocks(DOC)).toEqual([
      { kind: "heading", level: 2, text: "Article I – Name", line: 6 },
      { kind: "para", lines: ["The name is X."] },
      { kind: "heading", level: 2, text: "Article II – Members", line: 10 },
      { kind: "heading", level: 3, text: "Sec. 1. Classes", line: 12 },
      { kind: "para", lines: ["There are two classes.", "Each has dues."] },
      { kind: "para", lines: ["Second paragraph."] },
      { kind: "heading", level: 3, text: "Sec. 2. Eligibility", line: 19 },
      { kind: "para", lines: ["#### Not a heading"] },
    ]);
  });
  it("a heading ends a paragraph even without a blank line", () => {
    expect(textBlocks(["One.", "## A", "Two."])).toEqual([
      { kind: "para", lines: ["One."] },
      { kind: "heading", level: 2, text: "A", line: 1 },
      { kind: "para", lines: ["Two."] },
    ]);
  });
});

describe("tocOf", () => {
  it("nests sections under their article", () => {
    expect(tocOf(textBlocks(DOC))).toEqual([
      { line: 6, text: "Article I – Name", sections: [] },
      {
        line: 10,
        text: "Article II – Members",
        sections: [
          { line: 12, text: "Sec. 1. Classes" },
          { line: 19, text: "Sec. 2. Eligibility" },
        ],
      },
    ]);
  });
  it("a section before any article is an entry of its own", () => {
    expect(tocOf(textBlocks(["### Preamble", "Text.", "## Article I"]))).toEqual([
      { line: 0, text: "Preamble", sections: [] },
      { line: 2, text: "Article I", sections: [] },
    ]);
  });
});

describe("touchedHeadings", () => {
  it("files each proposal under the nearest heading above its edit, once, in the order given", () => {
    const m = touchedHeadings(DOC, [
      ["7", [[14, 15, ["x"]], [15, 16, ["y"]]]],
      ["2", [[8, 9, ["z"]], [17, 18, ["w"]]]],
    ]);
    expect([...m.entries()].sort((a, b) => a[0] - b[0])).toEqual([
      [6, ["2"]],
      [12, ["7", "2"]],
    ]);
  });
  it("two headings with the same words stay apart", () => {
    const lines = ["## A", "### Sec. 2. Eligibility", "one", "## B", "### Sec. 2. Eligibility", "two"];
    const m = touchedHeadings(lines, [["9", [[5, 6, ["x"]]]]]);
    expect([...m.entries()]).toEqual([[4, ["9"]]]);
  });
  it("an edit entirely above the first heading is not filed under it", () => {
    expect(touchedHeadings(["Intro.", "## A", "Text."], [["1", [[0, 1, ["x"]]]]]).size).toBe(0);
  });
  it("replacing the first heading is filed under that heading", () => {
    expect([...touchedHeadings(["## A", "Text."], [["3", [[0, 1, ["## B"]]]]])]).toEqual([[0, ["3"]]]);
  });
  it("deleting a section including its heading is not filed under the preceding section", () => {
    const lines = ["## A", "### Section 1", "one", "### Section 2", "two"];
    expect([...touchedHeadings(lines, [["10", [[3, 5, []]]]])]).toEqual([[3, ["10"]]]);
  });
  it("a replacement crossing sections marks each one, but excludes a heading at its end", () => {
    const lines = ["## A", "### Section 1", "one", "### Section 2", "two", "### Section 3", "three"];
    expect([...touchedHeadings(lines, [["5", [[2, 5, ["new"]]]]])]).toEqual([[1, ["5"]], [3, ["5"]]]);
  });
  it("insertions use the heading strictly before the boundary, including at EOF", () => {
    const lines = ["## A", "one", "## B", "two"];
    expect([...touchedHeadings(lines, [
      ["1", [[2, 2, ["added"]]]],
      ["2", [[4, 4, ["last"]]]],
      ["3", [[0, 0, ["intro"]]]],
    ])]).toEqual([[0, ["1"]], [2, ["2"]]]);
  });
  it("a range starting above the first heading still marks headings it replaces", () => {
    const lines = ["Intro.", "## A", "Text.", "## B"];
    expect([...touchedHeadings(lines, [["6", [[0, 3, []]]]])]).toEqual([[1, ["6"]]]);
  });
});
```

- [ ] **Step 2: replace `app/e2e/bylaws.spec.ts`** with the following. Fixture facts it relies on, each checked while planning against `app/public/data/snapshot.json` and `texts/`: LPO has one document (`bylaws`, title "Libertarian Party of Oregon Bylaws", front matter with `adopted: 2025-10-15`), 15 open proposals all editing it, merging to a conflict; open proposals touch "Sec. 5. Meetings" (Article VII) as #2, #7, #9 in that order and "Article XI – Nominating Conventions" as #3, #4.0, #4.1, #4.2, #6; "Article I – Name" is untouched; "Notice of the time…" and "One-fifth…" are the third and fourth lines of the Sec. 5 paragraph and unique in the text. `lp-national` has two documents ("Libertarian Party Bylaws": 2 open proposals, clean; "Convention Special Rules of Order": 6, conflict); "Nominations for Party officers shall be from the floor." is unique to the second.

```ts
import { expect, test, type Page } from "@playwright/test";
import { patch, proposal } from "./helpers";

const toc = (page: Page) => page.getByRole("navigation", { name: "Contents" });
const editor = (page: Page) => page.locator("section[aria-label='Proposal editor']");
const secHead = (page: Page, name: string) =>
  page.locator(".sec-head", { has: page.getByRole("heading", { name, exact: true }) });

test("view the bylaws text", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await expect(page.getByRole("heading", { level: 1, name: "Libertarian Party of Oregon Bylaws" })).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toBeVisible();
});

test("head: context label, one title, the status line, no switch for one document", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByText("15 open proposals change this document. Some of them change the same text.")).toBeVisible();
  await expect(page.getByRole("group", { name: "Document" })).toHaveCount(0);
  await expect(page.getByLabel("Document")).toHaveCount(0);
});

test("the body skips the front matter and the title line", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await expect(page.locator(".doc")).toContainText("Article I – Name");
  await expect(page.locator(".doc")).not.toContainText("adopted: 2025-10-15");
  await expect(page.getByText("Libertarian Party of Oregon Bylaws", { exact: true })).toHaveCount(1);
});

test("the margin lists the open proposals touching each section", async ({ page }) => {
  await page.goto("/#/lpo/text");
  const links = secHead(page, "Sec. 5. Meetings").locator(".note").getByRole("link");
  await expect(links).toHaveText(["#2", "#7", "#9"]);
  await expect(links.nth(1)).toHaveAttribute("href", "#/lpo/p/7");
  await expect(links.nth(1)).toHaveAttribute("title", /notice of all board meetings/i);
  await expect(secHead(page, "Article XI – Nominating Conventions").locator(".note").getByRole("link")).toHaveText(["#3", "#4.0", "#4.1", "#4.2", "#6"]);
  await expect(secHead(page, "Article I – Name").locator(".note")).toHaveCount(0);
  await page.goto("/#/lp-national/text/special-rules");
  await expect(secHead(page, "Section 2").locator(".note").getByRole("link")).toHaveText(["#4", "#8"]);
  await expect(secHead(page, "Section 3").locator(".note").getByRole("link")).toHaveText(["#10", "#11"]);
  await expect(secHead(page, "Section 4").locator(".note").getByRole("link")).toHaveText(["#8", "#9"]);
});

test("closed proposals leave the margin and the count", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "7"), { state: "closed", merged: false });
  });
  await page.goto("/#/lpo/text");
  await expect(secHead(page, "Sec. 5. Meetings").locator(".note").getByRole("link")).toHaveText(["#2", "#9"]);
  await expect(page.getByText(/^14 open proposals change this document\./)).toBeVisible();
});

test("highlight to edit: Propose a change opens the editor on the selected line", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await page
    .getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true })
    .click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Propose a change" }).click();
  await expect(editor(page).getByRole("heading", { name: "Propose a change" })).toBeVisible();
  const para = editor(page).getByLabel("Paragraph");
  await expect(para).toHaveValue(/^One-fifth of the members of the Executive Committee/);
  await para.fill("One-fifth of the members of the Executive Committee shall constitute a quorum. Two members may call a meeting.");
  await expect(editor(page).locator("ins").first()).toContainText("Two members may call a meeting.");
  await editor(page).getByRole("button", { name: "Cancel" }).click();
  await expect(editor(page)).toHaveCount(0);
});

test("a selection across lines keeps its line breaks", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await page.evaluate(() => {
    const lines = [...document.querySelectorAll(".doc .line")];
    const a = lines.find((l) => l.textContent!.startsWith("Notice of the time"))!;
    const b = lines.find((l) => l.textContent!.startsWith("One-fifth of the members"))!;
    const r = document.createRange();
    r.setStart(a.firstChild!, 0);
    r.setEnd(b.firstChild!, b.textContent!.length);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    b.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
  });
  await page.getByRole("button", { name: "Propose a change" }).click();
  await expect(editor(page).getByLabel("Paragraph")).toHaveValue(/day of the meeting\.\nOne-fifth of the members/);
});

test("highlight to edit: Comment opens the editor in comment-only mode", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await page
    .getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true })
    .click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(editor(page)).toContainText("Nothing to comment on here — open a proposal to comment.");
});

test("the editor opens on the document shown, with its saved draft", async ({ page }) => {
  await page.goto("/#/lp-national/text/special-rules");
  await expect(page.getByRole("heading", { level: 1, name: "Convention Special Rules of Order" })).toBeVisible();
  const sha = await page.evaluate(async () => {
    const snap = await (await fetch("/data/snapshot.json")).json();
    const set = snap.sets.find((s: { id: string }) => s.id === "lp-national");
    return set.documents.find((d: { id: string }) => d.id === "special-rules").base.sha as string;
  });
  await page.evaluate((key) => localStorage.setItem(key, "A saved draft of Rule 8."), `librecanon/draft/lp-national/special-rules/${sha}`);
  await page.reload();
  await page
    .getByText("Nominations for Party officers shall be from the floor.", { exact: true })
    .click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Propose a change" }).click();
  await expect(editor(page).getByLabel("Paragraph")).toHaveValue("A saved draft of Rule 8.");
});

test("document switch: a segmented control for two documents", async ({ page }) => {
  await page.goto("/#/lp-national/text");
  const sw = page.getByRole("group", { name: "Document" });
  await expect(page.getByRole("heading", { level: 1, name: "Libertarian Party Bylaws" })).toBeVisible();
  await expect(sw.getByRole("radio", { name: "Libertarian Party Bylaws" })).toBeChecked();
  await expect(page.getByText("2 open proposals change this document. They combine cleanly.")).toBeVisible();
  await sw.getByText("Convention Special Rules of Order", { exact: true }).click();
  await expect(page).toHaveURL(/#\/lp-national\/text\/special-rules$/);
  await expect(page.getByRole("heading", { level: 1, name: "Convention Special Rules of Order" })).toBeVisible();
  await expect(sw.getByRole("radio", { name: "Convention Special Rules of Order" })).toBeChecked();
  await expect(page.getByText("6 open proposals change this document. Some of them change the same text.")).toBeVisible();
  await expect(toc(page).getByRole("button", { name: "Rule 8 – Election of Officers and National Committee" })).toBeVisible();
});

test("document switch: an unknown document shows the first", async ({ page }) => {
  await page.goto("/#/lp-national/text/nope");
  await expect(page.getByRole("heading", { level: 1, name: "Libertarian Party Bylaws" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Libertarian Party Bylaws" })).toBeChecked();
});

test("document switch: a select for five documents", async ({ page }) => {
  await patch(page, (json) => {
    const s = json.sets.find((x: { id: string }) => x.id === "lp-national");
    for (const k of ["a", "b", "c"]) {
      s.config.documents.push({ ...s.config.documents[0], id: `extra-${k}`, title: `Extra ${k}` });
      s.documents.push({ ...s.documents[0], id: `extra-${k}` });
    }
  });
  await page.goto("/#/lp-national/text");
  await expect(page.getByRole("group", { name: "Document" })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Document" }).selectOption("extra-b");
  await expect(page).toHaveURL(/#\/lp-national\/text\/extra-b$/);
  await expect(page.getByRole("heading", { level: 1, name: "Extra b" })).toBeVisible();
});

test("contents: choosing an article lands its heading under the bar and marks it", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await expect(toc(page).getByRole("button", { name: "Sec. 5. Meetings", exact: true })).toHaveCount(0);
  const entry = toc(page).getByRole("button", { name: "Article VII – Executive Committee", exact: true });
  await entry.click();
  const h = page.getByRole("heading", { level: 2, name: "Article VII – Executive Committee", exact: true });
  await expect(h).toBeFocused();
  await expect
    .poll(() =>
      h.evaluate((el) =>
        Math.abs(el.getBoundingClientRect().top - parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)),
      ),
    )
    .toBeLessThanOrEqual(1);
  await expect(entry).toHaveAttribute("aria-current", "location");
  await expect(toc(page).getByRole("button", { name: "Sec. 5. Meetings", exact: true })).toBeVisible();
});

test("contents: scrolling marks the section you are reading", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await page.getByRole("heading", { level: 3, name: "Sec. 5. Meetings", exact: true }).evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(toc(page).getByRole("button", { name: "Sec. 5. Meetings", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(toc(page).getByRole("button", { name: "Article VII – Executive Committee", exact: true })).not.toHaveAttribute("aria-current", "location");
  await expect(toc(page).getByRole("button", { name: "Sec. 9. Assistant Treasurer", exact: true })).toHaveCount(0);
});

test.describe("short window", () => {
  test.use({ viewport: { width: 1440, height: 600 } });
  test("contents: the rail keeps the marked entry in view", async ({ page }) => {
    await page.goto("/#/lpo/text");
    await page.getByRole("heading", { level: 2, name: "Article XV – National Convention Delegates", exact: true }).evaluate((el) => el.scrollIntoView({ block: "start" }));
    const entry = toc(page).getByRole("button", { name: "Article XV – National Convention Delegates", exact: true });
    await expect(entry).toHaveAttribute("aria-current", "location");
    await expect(entry).toBeInViewport({ ratio: 1 });
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("contents: an entry near the end stays marked after the jump", async ({ page }) => {
    await page.goto("/#/lpo/text");
    const entry = toc(page).getByRole("button", { name: "Article XIX – Parliamentary Authority", exact: true });
    await entry.click();
    await expect(page.getByRole("heading", { level: 2, name: "Article XIX – Parliamentary Authority", exact: true })).toBeInViewport();
    await expect(entry).toHaveAttribute("aria-current", "location");
    await expect(toc(page).getByRole("button", { name: "Provisos", exact: true })).not.toHaveAttribute("aria-current", "location");
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("contents is a sheet opened from a button", async ({ page }) => {
    await page.goto("/#/lpo/text");
    await expect(toc(page)).toBeHidden();
    await page.getByRole("button", { name: "Contents", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: "Contents" });
    await dlg.getByRole("button", { name: "Article XI – Nominating Conventions", exact: true }).click();
    await expect(dlg).toBeHidden();
    const h = page.getByRole("heading", { level: 2, name: "Article XI – Nominating Conventions", exact: true });
    await expect(h).toBeInViewport();
    await expect(h).toBeFocused();
  });
});
```

What each kept behaviour's test is: `EditPopover onPropose` and Editor `open`, `onClose`, `baseText` (the preview's `ins` needs it), `set` → "Propose a change opens the editor…"; `onComment` → "Comment opens…"; `docId` and `baseSha` → "the editor opens on the document shown…" (the draft key holds both); the line structure → "a selection across lines…"; the hash write, the `<select>` and the unknown-document fallback → the three "document switch" tests; front matter → "the body skips…"; the margin links → "the margin lists…" and the first test.

- [ ] **Step 3: `design.spec.ts`.** In the route list of "no horizontal scroll at 360px", add `"/#/lp-national/text",` after `"/#/lpo/text",`. Nothing else changes.

- [ ] **Step 4: run and see them fail.** `npm --prefix app test; echo "exit $?"` fails on the missing `./outline`. After a build, `npm --prefix app run e2e; echo "exit $?"`: the new `bylaws.spec.ts` tests fail; every other spec passes (95 − 1 old bylaws test = 94 of the old tests pass; the new 360 px route may pass or fail).

Notes for the builder, each a place where this plan could not run the code; if one does not hold, fix the test data (never the assertion's meaning) and list it in the report:
- The two "highlight to edit" tests triple-click 5 px into a line: the line is a full-width block, and a click in the empty part right of the text selects nothing.
- "Two members may call a meeting." is assumed to show as an `ins` in the Editor's live preview (`editedDocLines` splits it into a new line). If the preview draws it differently, assert on the text the preview does draw for that sentence and say so.
- The five-document patch assumes nothing validates the snapshot's documents beyond `isSupported` (true in `core/snapshot.ts` today).
- The short-window test only proves something if the contents overflow the rail at 600 px tall; if it passes before Task 4's scroll code exists, say so in the report.

### Task 2: `core/outline.ts`

**Files:** `app/src/core/outline.ts`

**Produces:** `type TextBlock`, `type TocEntry`, `textBlocks(lines: string[]): TextBlock[]`, `tocOf(blocks: TextBlock[]): TocEntry[]`, `touchedHeadings(lines: string[], edits: Array<[id: string, edits: Edit[]]>): Map<number, string[]>`.

- [ ] **Step 1: create the file** with exactly this code. The attribution contract is the corrected display-only rule in judgement 6, not `compute.articlesTouched`'s preceding-line scan:

```ts
// The Text screen's reading of a document: the blocks it draws, its table of contents, and
// which proposals touch which heading. Pure; no Svelte.
import type { Edit } from "./merge/merge";
import { bodyStart } from "./redline";

export type TextBlock =
  | { kind: "heading"; level: 2 | 3; text: string; line: number }
  | { kind: "para"; lines: string[] };

export type TocEntry = { line: number; text: string; sections: { line: number; text: string }[] };

const HEADING = /^(#{2,3}) (.*)$/;

/** Front matter and the `# ` title are skipped; `## `/`### ` lines become headings; each run of
 *  other non-blank lines is one paragraph that keeps its source lines (one sentence per line). */
export function textBlocks(lines: string[]): TextBlock[] {
  const out: TextBlock[] = [];
  let para: string[] | null = null;
  for (let i = bodyStart(lines); i < lines.length; i++) {
    const l = lines[i]!;
    const m = HEADING.exec(l);
    if (m) {
      out.push({ kind: "heading", level: m[1]!.length === 2 ? 2 : 3, text: m[2]!, line: i });
      para = null;
    } else if (l.trim() === "" || l.startsWith("# ")) {
      para = null;
    } else {
      if (!para) {
        para = [];
        out.push({ kind: "para", lines: para });
      }
      para.push(l);
    }
  }
  return out;
}

/** Articles (`## `) with their sections (`### `). A section before any article is an entry of its own. */
export function tocOf(blocks: TextBlock[]): TocEntry[] {
  const out: TocEntry[] = [];
  let article: TocEntry | null = null;
  for (const b of blocks) {
    if (b.kind !== "heading") continue;
    const entry: TocEntry = { line: b.line, text: b.text, sections: [] };
    if (b.level === 3 && article) article.sections.push({ line: b.line, text: b.text });
    else out.push(entry);
    if (b.level === 2) article = entry;
  }
  return out;
}

/** Proposal ids by heading line. Replacements/deletions touch every section intersected by
 *  [i1, i2), including a heading at i1; insertions use the heading strictly before i1.
 *  Edits entirely above the first heading are not listed. Ids keep the order given, once per heading. */
export function touchedHeadings(lines: string[], edits: Array<[id: string, edits: Edit[]]>): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const [id, list] of edits) {
    for (const [i1, i2] of list) {
      let head = -1;
      for (let n = i1 - 1; n >= 0; n--) {
        if (lines[n]!.startsWith("## ") || lines[n]!.startsWith("### ")) {
          head = n;
          break;
        }
      }
      for (let n = i1; n < Math.max(i1 + 1, i2); n++) {
        if (n < i2 && HEADING.test(lines[n]!)) head = n;
        else if (n !== i1) continue;
        if (head < 0) continue;
        const ids = out.get(head) ?? [];
        if (!ids.includes(id)) ids.push(id);
        out.set(head, ids);
      }
    }
  }
  return out;
}
```

- [ ] **Step 2:** `npm --prefix app test; echo "exit $?"`: 363 passing (351 + 12). `npm --prefix app run typecheck; echo "exit $?"`: 0.

### Task 3: `ui.css` and `design.html`

**Files:** `app/src/ui.css`, `app/design.html`

- [ ] **Step 1:** add to `ui.css` a new block `/* ---- Text screen ---- */`, placed after the Proposal page block (after its `@media (width < 64rem)` rule) and before `/* ---- Print ---- */`. Each base rule comes before the `@container` rule that overrides it, as written:

```css
/* ---- Text screen ---- */

/* A reading surface's context label, above its title (DESIGN §8). */
.head > .label {
  display: block;
  margin: 0 0 var(--s-2);
}

/* One source line (one sentence) per line: a selection keeps its line breaks for the editor's quote. */
.doc .line {
  display: block;
}

/* The first article follows the page head; .head already spaces it. */
.doc > .sec-head:first-child > h2 {
  margin-top: 0;
}

/* Table of contents: articles, and the current article's sections. */
.toc,
.toc ol {
  list-style: none;
  margin: 0;
  padding: 0;
}
.toc ol {
  padding-left: var(--s-4);
}
.toc button {
  position: relative;
  display: block;
  width: 100%;
  min-height: var(--control-h);
  padding: var(--s-1) var(--s-2) var(--s-1) var(--s-3);
  border: 0;
  border-radius: var(--r-1);
  background: none;
  color: var(--ink-2);
  font: 500 var(--t-small) / 1.4 var(--sans);
  text-align: left;
  cursor: pointer;
}
.toc button:hover {
  color: var(--ink);
  text-decoration: underline;
  text-decoration-color: var(--gold);
}
.toc button[aria-current="location"] {
  color: var(--ink);
}
.toc button[aria-current="location"]::before {
  content: "";
  position: absolute;
  inset: var(--s-1) auto var(--s-1) 0;
  width: 3px;
  background: var(--gold);
}

/* A heading and the proposals that touch its section: under it when narrow, in the margin when wide. */
.sec-head > .note {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--s-1) var(--s-2);
  margin: 0 0 var(--s-2);
  font: 400 var(--t-small) / 1.4 var(--sans);
  color: var(--ink-2);
}
@container (width >= 52rem) {
  .doc .sec-head {
    display: grid;
    grid-template-columns: minmax(0, var(--measure)) 15rem;
    column-gap: var(--s-6);
    align-items: baseline;
  }
  .sec-head > .note {
    margin: 0;
  }
}
```

In the print block, after `.doc .hunk { display: block; }`, add `.doc .sec-head { display: block; }` (margin notes move inline on paper, DESIGN §8 Print). `.rail` and `.sel-btn` are already hidden there.

The `.toc button` rule sits after the old `button:not([class])` rule at the top of the file with the same specificity, so it wins; do not add a class to the buttons to get around it.

- [ ] **Step 2: `design.html`.** Add a Text specimen directly after the `#proposal` specimen's closing `</section>`, with this markup (static; the classes are the ones the app uses):

```html
      <!-- TEXT SCREEN -->
      <section id="text" class="specimen">
        <span class="label">Screen · Text</span>
        <div class="workspace">
          <nav class="rail" aria-label="Contents">
            <div class="rail-body">
              <div class="rail-list">
                <div class="label"><span>Contents</span></div>
                <ol class="toc">
                  <li><button type="button">Article IV – Membership</button></li>
                  <li>
                    <button type="button">Article V – Conventions</button>
                    <ol>
                      <li><button type="button">Sec. 1. Annual convention</button></li>
                      <li><button type="button" aria-current="location">Sec. 2. Special conventions</button></li>
                    </ol>
                  </li>
                  <li><button type="button">Article VI – Officers and their duties, terms, and the filling of vacancies between conventions</button></li>
                </ol>
              </div>
            </div>
          </nav>
          <div>
            <div class="scroll-x" style="margin-bottom: var(--s-5)">
              <fieldset class="seg">
                <legend class="visually-hidden">Document</legend>
                <label><input type="radio" name="text-doc" checked />Bylaws</label>
                <label><input type="radio" name="text-doc" />Convention Special Rules of Order</label>
              </fieldset>
            </div>
            <div class="head">
              <p class="label">Adopted text</p>
              <h1>Libertarian Party of Oregon Bylaws</h1>
              <p class="meta">15 open proposals change this document. Some of them change the same text.</p>
            </div>
            <article class="doc">
              <div class="sec-head"><h2>Article V – Conventions</h2></div>
              <div class="sec-head">
                <h3>Sec. 1. Annual convention</h3>
                <p class="note"><span class="label">Proposals</span><a class="id" href="#proposal" title="Allow remote attendance at the annual convention">#2</a></p>
              </div>
              <p><span class="line">The Party shall hold a convention in each calendar year.</span><span class="line">The time and place shall be set by the State Committee.</span></p>
              <div class="sec-head">
                <h3>Sec. 2. Special conventions</h3>
                <p class="note"><span class="label">Proposals</span><a class="id" href="#proposal">#4</a><a class="id" href="#proposal">#4.2</a><a class="id" href="#proposal">#7</a></p>
              </div>
              <p><span class="line">A special convention may be called by the State Committee.</span><span class="line">A quorum is twenty members.</span></p>
            </article>
          </div>
        </div>
        <!-- In the app this is fixed to the viewport below 48rem; static here so the reference can be read. -->
        <button class="btn sel-btn" style="position: static; margin-top: var(--s-4)">Contents</button>
      </section>
```

- [ ] **Step 3:** `npm --prefix app run build; echo "exit $?"`: 0. Open `/design.html#text` in the dev server at 1440 and 390 and look at the specimen.

### Task 4: `Bylaws.svelte`

**Files:** `app/src/screens/Bylaws.svelte`

**Consumes:** `textBlocks`, `tocOf`, `touchedHeadings` (`core/outline`); `mergeEdits`, `splitlines`, `statusOf`, `type Edit` (`core/merge/merge`); `hashFor` (`core/route`); `type SetSnap` (`core/snapshot`); `tick` (`svelte`); `Seg`, `Sheet`; `Editor` with `type EditOpen`, `EditPopover`.

- [ ] **Step 1: script.** Keep the props, `edit` and `titleOf` as they are. Delete `slug`, `linesByDoc`, `statuses`, `touched`, `bodyFrom` and the `bodyStart`, `IdChip`, `StatusChip` imports. Add, in this order:
  - `cur` (unchanged expression), `base = $derived(splitlines(cur.base.text))`, `blocks = $derived(textBlocks(base))`, `toc = $derived(tocOf(blocks))`, `headLines` (the heading blocks' `line`s).
  - `openEdits`: open proposals with edits in `cur.id`, as `[p.id, [...p.edits[cur.id]!]]` (copied, as today).
  - `touched = $derived(touchedHeadings(base, openEdits))`, `titles = $derived(new Map(set.proposals.map((p) => [p.id, p.title])))`, `statusLine` per judgement 3.
  - `showDoc(id: string)`: today's hash write.
  - `sheetOpen = $state(false)`, `current = $state(-1)`, `openArticle = $derived(toc.find((a) => a.line === current || a.sections.some((s) => s.line === current))?.line ?? -1)`.
  - `track` and its effect, exactly:

```ts
  // A heading is current once it reaches the landing line: html's scroll padding plus its own scroll
  // margin (where scrollIntoView puts it). At the bottom of the page the marker stays: a short last
  // section can never reach the line, and this keeps the entry the reader chose.
  // shortcut: reads layout on every scroll event; fine for a hundred headings, throttle if a document has many more.
  const track = () => {
    if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) return;
    const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    let at = -1;
    for (const line of headLines) {
      const el = document.getElementById(`h-${line}`);
      if (el && el.getBoundingClientRect().top <= pad + parseFloat(getComputedStyle(el).scrollMarginTop) + 1) at = line;
    }
    current = at;
  };
  $effect(() => {
    void headLines; // re-run when the document changes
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
```

  - `go(line: number)` per judgement 11: `if (sheetOpen) { sheetOpen = false; await tick(); }`, then the heading's `scrollIntoView({ block: "start" })`, `focus({ preventScroll: true })`, `current = line`.
  - The rail-follow effect per judgement 11: runs when `current` changes and is ≥ 0; after `tick()`, finds `document.querySelector<HTMLElement>('.rail .toc [aria-current="location"]')` and its `closest(".rail-list")`; if the entry's rect is above the list's, `list.scrollTop -= listTop - entryTop`; if below, `list.scrollTop += entryBottom - listBottom`.

- [ ] **Step 2: markup.** Skeleton (the builder fills the `…`; every name here is decided):

```svelte
{#snippet contents(inRail: boolean)}
  <div class="rail-body">
    <div class="rail-list">
      {#if inRail}<div class="label"><span>Contents</span></div>{/if}
      {#if toc.length === 0}
        <p class="meta">This document has no headings.</p>
      {:else}
        <ol class="toc">
          {#each toc as a (a.line)}
            <li>
              <button type="button" aria-current={current === a.line ? "location" : undefined} onclick={() => go(a.line)}>{a.text}</button>
              {#if a.line === openArticle && a.sections.length > 0}
                <ol>…one li + button per section, same aria-current rule…</ol>
              {/if}
            </li>
          {/each}
        </ol>
      {/if}
    </div>
  </div>
{/snippet}

<main>
  <EditPopover onPropose={(quote) => (edit = { quote })} onComment={(quote) => (edit = { quote, commentOnly: true })} />
  {#if edit}
    <Editor {set} docId={cur.id} baseText={cur.base.text} baseSha={cur.base.sha} open={edit} onClose={() => (edit = null)} />
  {/if}
  <div class="workspace">
    <nav class="rail no-print" aria-label="Contents">{@render contents(true)}</nav>
    <div>
      {#if set.documents.length >= 2 && set.documents.length <= 4}
        <div class="scroll-x doc-switch">
          <Seg label="Document" name="doc" options={…id/title pairs…} bind:value={() => cur.id, showDoc} />
        </div>
      {:else if set.documents.length > 4}
        <label class="field doc-switch">Document <select value={cur.id} oninput={(e) => showDoc(e.currentTarget.value)}>…</select></label>
      {/if}
      <div class="head">
        <p class="label">Adopted text</p>
        <h1>{titleOf(cur.id)}</h1>
        <p class="meta">{statusLine}</p>
      </div>
      <article class="doc">
        {#each blocks as b, i (i)}
          {#if b.kind === "heading"}
            <div class="sec-head">
              …h2 or h3 with id={`h-${b.line}`} tabindex="-1"…
              …p.note per judgement 6 when touched.get(b.line) is non-empty…
            </div>
          {:else}
            <p>{#each b.lines as l, k (k)}<span class="line">{l}</span>{/each}</p>
          {/if}
        {/each}
      </article>
    </div>
  </div>
  <button type="button" class="btn sel-btn no-print" onclick={() => (sheetOpen = true)}>Contents</button>
  <Sheet bind:open={sheetOpen} title="Contents">{@render contents(false)}</Sheet>
</main>
```

  Write the `span.line`s with no whitespace between them (as above), so the selection text is exactly the lines joined by `\n`.

- [ ] **Step 3: scoped `<style>`:** delete the two old rules. Add only `.doc-switch { margin-bottom: var(--s-5); }`. Nothing else.
- [ ] **Step 4:** `npm --prefix app test; echo "exit $?"`, `npm --prefix app run typecheck; echo "exit $?"`, `npm --prefix app run build; echo "exit $?"`, `pkill -f "vite preview"; npm --prefix app run e2e; echo "exit $?"`. Expected: 363 unit; e2e 95 − 1 (old bylaws test, replaced) + 17 (bylaws.spec) + 1 (360 px route) = 112; all exit 0.

### Task 5: Screenshots, comparison, report

- [ ] **Step 1: screenshots** with the method of the slice 5 plan, Task 5 (a throwaway script in `$SCRATCH`, run with cwd `app/`, Playwright resolved from `app/package.json`, against `vite preview`; the reference from `vite dev` at `/design.html`). Shots, each at 390×844, 820×1180 and 1440×900, light and dark unless noted:
  - `top`: `/#/lpo/text` at the top of the page, paired with the `#text` specimen of `/design.html` at the same size and theme.
  - `reading`: `/#/lpo/text` with "Sec. 5. Meetings" scrolled to the landing line (rail marked, Article VII open, notes beside or under the heading).
  - `docs`: `/#/lp-national/text/special-rules` (the switch with two long titles).
  - `sheet` (390, light and dark): the Contents sheet open, then after choosing "Article XI – Nominating Conventions".
  - `select` (1440, light): the five-document patch of Task 1.
  - `end` (1440, light): after choosing "Article XIX – Parliamentary Authority".
  - `long` (390 and 1440, light): LPO with the line `## Article VII – Executive Committee` in `documents[0].base.text` patched to a 140-character heading (same line count, so edits still line up).
  - `many` (390 and 1440, light): twenty copies of proposal 4.2 added to the snapshot with ids `x1`…`x20` (all open), so the Article XI note has 25 ids.
  - `empty` (390 and 1440, light): `lp-national` `bylaws` with every `## `/`### ` prefix removed from `base.text` (same line count): "This document has no headings."
  - `editor` (1440, light): after "Propose a change" (today's inline Editor; recorded, not redesigned).
- [ ] **Step 2: look at every image** and check: no gold button, only the marker; the context label, title and status line read as one head; rule text serif at reading size within the measure, the contents and notes sans; one sentence per line with space between paragraphs; article headings with their hairline; the notes on the heading's baseline in the margin at 1440 and under the heading at 820 and 390; the rail scrolls inside itself and its marked entry is visible; long contents entries wrap; the switch scrolls inside its strip at 390, never the page; the Contents button clears the phone nav and does not cover text you cannot scroll past; dark theme contrast and the marker's visibility on `--surface`. Then DESIGN §12's review checklist, line by line. Fix what is wrong before reporting, within this plan's files.
- [ ] **Step 3: keyboard:** tab order is rail, then the switch, then the document's links; Enter on an entry moves focus to its heading; Esc closes the sheet and focus returns to the Contents button; the focus ring shows on entries and headings.
- [ ] **Step 4: report,** in the slice 5 report's eight sections: files changed; tests (changed, added, counts); gzip sizes of JS and CSS before and after (budget: JS 100 KB); screenshot paths; mockup comparison; deviations and questions; suggested DESIGN/HANDOFF wording (not applied); verification with exit codes. For every deviation give the cause you found, not only the change you made.

## Settled by the operator (2026-11-14)

All six decisions are accepted; no further approval is pending. These are current constraints,
not open questions or instructions to restore superseded DESIGN wording.

1. **One sentence per visible line.** Text preserves source-line breaks so a multi-sentence selection matches the Editor's quote line by line. Flowing paragraphs require the selection/edit path to support them first; revisit that in slice 8, not this slice.
2. **Only open proposals count.** The margin and document status line exclude withdrawn and closed proposals.
3. **Current section by scroll position.** Use Combined's landing-line method, not `IntersectionObserver`, and preserve the chosen entry at the bottom of the page.
4. **No find-in-text field.** The whole document is present, so use the browser's native Find rather than adding an app control.
5. **Section links and numbering.** Shareable section links remain a later route-backed slice, outside slice 7. Hanging numbers are dropped: retain each organization's numbering in its heading text rather than guessing a numbering pattern. Combined's headings remain inline too.
6. **Combined defects are prerequisites.** Fix the stale redline after an in-place selection change and raw `## ` inside a conflicting side in their own plan **before slice 7**, not before slice 8. This slice still does not modify `Redline.svelte` or `core/redline.ts`; report the prerequisite gate if either fix lacks the required regression evidence.

