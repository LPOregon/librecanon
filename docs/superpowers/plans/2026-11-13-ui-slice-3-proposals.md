# UI Slice 3: Proposals Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert `app/src/screens/Proposals.svelte` from the old `.old-row` markup to the DESIGN.md §7/§8 Proposals screen (counts line, chip filter, search, article filter, `.rows`/`.row` list with sticky group heads, selection tray, empty state), keeping every existing behaviour.

**Architecture:** Markup-and-styles slice (the one core touch: `export` on `articleToken`, judgement 10). Every class the screen needs already exists in `ui.css` (`.toolbar`, `.scroll-x`, `.chip`, `.input`, `.btn`, `.group-head`, `.rows`, `.row`, `.check`, `.check-cell`, `.tray`, `.empty`, the 40rem `@container` rule on `.rows`). The slice rewrites one screen file in full, restyles `BehindBadge`, adds one icon path, adds one container-query rule to `ui.css`, and updates/adds e2e tests. No `core/` change: search, article filter and grouping are component-level `$derived` over existing core helpers.

**Tech Stack:** Svelte 5 (`$state`, `$derived`, snippets, `bind:value`), plain CSS with container queries, Playwright e2e with snapshot interception.

**Spec:** `docs/design/DESIGN.md` §3 (chip mapping, vote at >= 40rem), §5, §7 (Row, Tray, Chip, Id, Checkbox, Field, Empty), §8 (Proposals), §9 (motion: tray, row wash), §10 (writing), §11 (never list), §12 (builder method and checklist); `SPEC.md` §8 item 1 (Proposals content); brief in `HANDOFF.md` "UI overhaul" slice 3.

**Status:** Draft for review. Execution deferred: do not execute until the operator approves.

## Global Constraints

- Tokens only: every colour, size, space, radius, duration is a `var(--*)`. Scoped `<style>` covers layout only. No literal colours, sizes or durations. The only literal CSS values allowed are `content: "·"`, `0`, `none`, `100%`, `auto`, and the container-query length `40rem` (it is DESIGN §3's number).
- `app/src/core/` is not touched. If a step seems to need a core change, stop and put it in the report.
- No raw HTML from any source; no new dependency; CSP unchanged. Hash routing preserved exactly.
- One gold button on the screen: "Combine N proposals" in the tray. Everything else is a quiet button.
- e2e selectors are role/label-based. The only class selectors allowed in tests are the ones listed in Task 1 (`.chip.is-warn`, `li.is-child`, `ul.rows`, `.vote`).
- Test results and screenshots go to `$SCRATCH` = the session scratchpad directory (export it once: `export SCRATCH=<scratchpad dir from the system prompt>`). Never into the repo. Open and review every screenshot before the session ends.
- NEVER `git add` or `git commit` (the operator commits). NEVER log a token or secret.
- Run checks with exit codes visible (`npm ... ; echo "exit $?"`); `| tail` masks failures.
- Kill any running `vite preview` before every Playwright run (`pkill -f "vite preview"`), and rebuild first (`npm --prefix app run build`): e2e runs against the built app, and Playwright reuses a server already on port 4173 (a stale `dist`).
- The working tree already holds uncommitted slice-2 follow-up edits (`Popover.svelte`, `ui.css`, `DESIGN.md`, `HANDOFF.md`). Leave them as they are.

## Settled before this plan (do nothing, do not raise)

- Phone popover switches at 48rem (`ui.css` and `Popover.svelte` already say so; DESIGN §7). This slice does not touch popovers.
- The chip's vote hides below 40rem on purpose (DESIGN §3).
- "Recommended · without objection" and "as amended" are not built: they need the `without_objection` and `as_amended` fields from broker Slice C (HANDOFF.md). Do not stub them, do not add placeholder fields. `StatusChip` stays as it is.

## Slice 2 carry-overs: what this slice builds and what it does not

| Carry-over | Needed here? | Decision |
|---|---|---|
| Checkbox (`.check`) | Yes (row selection) | `.check` is CSS-only and already in `ui.css`; use the class on a native input. No Svelte component. |
| Segmented control (`.seg`) | No | The status filter is toggle chips (DESIGN §8), not a view switch. Not built. |
| Toast, Sheet | No | Nothing on this screen copies or opens a dialog. Not built (slice 5 builds them). |
| `BehindBadge` restyle | Yes (rows show it) | Restyled in Task 2: `.chip.is-warn` only when it needs attention (DESIGN §3). It is also used by `Proposal.svelte` and `Combine.svelte`, which pick up the new look with no code change. |
| Tray (`.tray`) | Yes | Class exists; markup in Task 3. |
| Vote on rows at >= 40rem only | Yes | Container query, Task 2 step 3 (decision below). |

## Judgement calls (decided here; implementer does not revisit)

1. **Vote rule becomes a container query for rows, additively.** One rule `.row .chip > .vote { display: none }` is added inside the existing `@container (width < 40rem)` block in `ui.css`. The viewport rule `@media (width < 40rem) { .chip > .vote }` stays untouched. Why: DESIGN §3 says "list rows at >= 40rem" and a row's room depends on its container (at 660 px the viewport rule would show a vote in a 607 px list); the viewport rule still governs chips outside `.rows` (Proposal page) until slice 6 decides.
2. **Row id is the existing `IdChip` (a `<span class="id">`), not a link.** Why: design.html draws a link, but the title link already goes to the same place, a second link is a redundant tab stop, and existing e2e selectors (`a[href="#/lpo/p/4.2"]` with `toBeVisible`) would hit a strict-mode violation with two links.
3. **Procedure shows only when exceptional.** `ProcBadge` renders (as `.chip.is-warn`) only when `procedureFor(...).exceptional` is true ("Exceptional procedure", "Delayed effect"). The ordinary label is no longer drawn. Why: DESIGN §7 Row ("procedure only when not ordinary") and §3 (warn only when it needs attention). The `ProcBadge` component is unchanged.
4. **Behind is an indicator, like comments and blanks.** At >= 40rem it is a chip in `.marks` (right); below 40rem `.marks` is hidden, so it is repeated as a word at the end of the meta line (`.narrow`). No sentence on a row: the sentence stays on the Proposal page and Combined. Why: this is DESIGN §7 as written ("Indicators (right) ... behind") and the pattern `ui.css` already has; decided by the reviewer 2026-11-13.
5. **`BehindBadge` content:** a new optional `short` prop. `short` (rows): one chip, no sentence, the sentence as its `title`: `rebased` is `.chip.is-warn` "Behind", `conflict` is `.chip.is-warn` "Behind: conflict", `empty` is plain `.chip` "Already in main". Without `short` (Proposal page, Combined): the chip followed by the sentence; `empty` is the plain chip alone. The row's phone words are "behind", "behind: conflict", "already in main".
6. **Comments and blanks indicators:** at >= 40rem they sit in `.marks` (right): comment icon + count, "N blank(s)". Below 40rem `.marks` is hidden by `ui.css`, so the same facts are repeated as words at the end of the meta line (`.narrow`, shown only by a container query). Why: `ui.css` already says "repeated as words in the meta line at this width". The `[[X]]` names move into the blanks indicator's `title`.
7. **Nesting rule:** an amendment nests directly under its parent only when the parent is also shown; otherwise it is promoted to a top-level row in its own article group. Why: today an amendment whose parent is filtered out disappears, which would get worse with search; promotion keeps every match findable. Deeper levels do not indent further (DESIGN §7), so every nested row is `is-child`.
8. **Status chips:** "All N", then one per proposal-applicable status (including zero counts, so the bar does not jump), then "Withdrawn N". Clicking a status chip selects it; clicking the selected non-All chip returns to All. Why: the old select had the same options; zero chips keep the layout stable.
9. **Counts line:** "N proposals" counts top-level, non-withdrawn proposals only (an amendment is not a proposal); then, for each proposal-applicable status with `in_package`, " · N <label lower-cased>" when N > 0. No conflicts count (needs core work, see Settled).
10. **Group key and heading:** the key is `<docId>|<article token>` of the first touched article (`—` when no text changes), so two documents' "8" never merge. The heading is that document's own `## ` line without the `## ` ("Article VII – Officers", "Rule 8 – Election of Officers…"), found in its base text by `articleToken`; in a set with more than one document it is prefixed with the document's `title` and " · ". The `—` group reads "No text changes". The article filter lists the same keys and labels, in first-appearance order, over all proposals. Why: "Article <token>" mislabels Rules documents and collides across documents (lp-national has bylaws and special rules). The one core change: add `export` to `articleToken` in `core/compute.ts` (no logic change).
11. **Location text** keeps today's format (`<article token> <section heading>`, joined with "; ", no "Art." prefix) and today's rule: when there is none and the proposal is not behind, "No changes". Why: tokens can be Article or Rule numbers, and existing tests match "VII Sec. 5".
12. **Search** matches title, id (a leading `#` is ignored) and proposer, case-insensitive substring, after the status filter. **Selection survives filters:** a selected proposal hidden by a filter stays selected and stays in the tray.
13. **Tray replaces the always-on "Combine (n)" link.** It appears once anything is selected and holds "N selected · #ids", Clear, and the gold "Combine N proposals" link (singular "Combine 1 proposal"). Clear is new (DESIGN §7) and resets the URL to `#/<set>` with no `sel`.
14. **Empty states:** no proposals at all: lead "Nothing has been proposed yet." and nothing else. Filters hide everything: lead "No proposals match these filters.", a line "Try another status, article or search.", and a quiet "Clear filters" button.

## Behaviour inventory: every control and behaviour in today's `Proposals.svelte` and where it goes

| Today | New home |
|---|---|
| `<h1>` set name | `.head > h1` (same text) |
| Status `<select>` (All, each proposal status, Withdrawn) | Toggle chips in `.scroll-x[role=group][aria-label="Filter by status"]` (judgement 8). Same `filter` state and `visibleProposals(set.proposals, filter)` |
| "Select package" button (in_package statuses, not withdrawn, all of `set.proposals`, `replaceState` to `#/<set>?sel=...`) | Same button, `.btn`, same logic (`selectPackage`) |
| Row checkbox: ignores withdrawn, set order, `replaceState` `?sel=` | `.check` inside `label.check-cell`, same `toggle`; disabled when withdrawn |
| Selection read from the `sel` URL param at mount (`selFromUrl`) | Unchanged |
| Group by first touched article; heading "Article X" | `section > h2.group-head` (judgement 10), same keys and order |
| Amendment nested under parent via `parentId` | Flat `is-child` rows (judgement 7) |
| `IdChip` | Same component, grid column "id" |
| Title link `#/<set>/p/<id>` | `a.title` |
| `StatusChip` (def, id, entry/vote, withdrawn) | Same component inside `.status` |
| " by {proposer}" | Meta item (proposer name) |
| "amends #parent" link | Meta item "amends #x" (link kept) |
| "alt #x" links | Meta item "alternative to #x, #y" (links kept) |
| `ProcBadge` (warn = exceptional) | Meta item, only when exceptional (judgement 3) |
| Blank names `[[X]]` | Blanks indicator "N blanks", names in its `title` (judgement 6) |
| "— <touched text>" / "— no changes" (not shown when behind and empty) | First meta item (judgement 11) |
| `BehindBadge` | `.marks` chip at >= 40rem, word in the meta line below it (judgements 4, 5) |
| "Combine (n)" sticky link to `combineHref` | Tray gold link (judgement 13) |
| Withdrawn rows: appear only under the Withdrawn filter; checkbox disabled | Same; `is-withdrawn` row (struck title, `--ink-3`), `StatusChip` withdrawn |
| Screen remounts per set (`{#key set.id}` in App) | Unchanged; all state is component-local |

New (from DESIGN §8, not in today's screen): counts line, search, article filter, Clear, comment-count indicator, empty states.

## Files

- Modify: `app/src/screens/Proposals.svelte` (full rewrite, Task 3)
- Modify: `app/src/BehindBadge.svelte` (Task 2)
- Modify: `app/src/Icon.svelte` (one path, Task 2)
- Modify: `app/src/ui.css` (one rule inside the existing `@container (width < 40rem)` block, Task 2)
- Modify: `app/e2e/proposals.spec.ts`, `app/e2e/components.spec.ts` (Task 1)
- Modify: `app/src/core/compute.ts` (add `export` to `articleToken`, nothing else; Task 2)
- Not modified: other `core/` files, `design.html`, `DESIGN.md`, `SPEC.md`, `HANDOFF.md`, `StatusChip`, `IdChip`, `ProcBadge`, `Popover`, other screens.

## Review Focus

Failure modes the spec implies; each has a test in the task named.

- A set with no proposals: an `.empty` block, not a blank screen (Task 1 test "an empty set shows its empty state"; screenshot in Task 4).
- Filters that match nothing: `.empty` with a working "Clear filters" (Task 1 "chips filter, count and clear").
- A selected proposal hidden by a filter stays selected, in the tray and in the URL (Task 1 "selection survives a filter").
- An amendment whose parent is filtered out is still findable (Task 1 "an amendment shows nested, and promoted when its parent is filtered out").
- A 140-character title and 60 proposals do not break the row or the sticky heads (Task 4 state screenshots).
- A withdrawn proposal can't be selected, even by keyboard (Task 1 "withdrawn rows are listed only under Withdrawn and cannot be selected").
- Behind states: warn only when attention is needed (Task 1, extension of the existing behind test).

---

### Task 1: E2E red-first

**Files:**
- Modify: `app/e2e/proposals.spec.ts` (two existing tests changed, one extended, new tests added)
- Modify: `app/e2e/components.spec.ts` (one new test)

**Interfaces:**
- Consumes: local snapshot (`app/public/data/snapshot.json`). Set `lpo`: 15 proposals, all `discussing`, none withdrawn, no `parentId`, no comments. Statuses applicable to proposals: Discussing, Recommended (in_package, chair role), Not recommended, To ratify (in_package). Group order by first touched article: VII, X, XV, XI, XII, II. Proposal `8` proposer "Morey Straus". `5`, `5-alt`, `8` are Exceptional procedure; `1c` is Delayed effect; `4.0` is ordinary and has `alternatives: ["4.1"]`; `4.1` has blank `X`. Set `lp-national`: 6 proposals.
- Produces: failing tests that Tasks 2-3 turn green. No production code.

- [ ] **Step 1: Record the baseline before touching anything**

```
export SCRATCH=<the session scratchpad dir>
pkill -f "vite preview"; npm --prefix app run build; echo "build exit $?"
npm --prefix app run e2e -- --output=$SCRATCH/e2e-slice-3-baseline; echo "e2e exit $?"
gzip -c app/dist/assets/*.js | wc -c; gzip -c app/dist/assets/*.css | wc -c
```

Write down: the number of passing e2e tests, and the two gzipped sizes (JS, CSS). If any e2e test fails here, stop and report it: the baseline is broken.

- [ ] **Step 2: Update the two existing tests in `proposals.spec.ts`**

(a) `"filter and select"`: replace the whole test with:

```ts
test("filter and select", async ({ page }) => {
  await page.goto("/#/lpo");
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon" })).toBeVisible();
  const discussing = page.getByRole("button", { name: /^Discussing \d+$/ });
  await discussing.click();
  await expect(discussing).toHaveAttribute("aria-pressed", "true");
  const row = page.locator("li", { has: page.locator('a[href="#/lpo/p/4.2"]') });
  await expect(row).toBeVisible();
  await row.getByRole("checkbox", { name: "Select #4.2" }).check();
  await expect(page.getByRole("link", { name: "Combine 1 proposal" })).toBeVisible();
});
```

Why changed: the Status `<select>` (`getByLabel("Status")`) is now toggle chips, and the always-on "Combine (n)" link is now the tray's "Combine N proposals".

(b) In `"switching sets in place shows the other set's data"`, replace the last line with:

```ts
  await expect(page.getByRole("link", { name: "Combine 1 proposal" })).toHaveAttribute("href", /lp-national\/combine/);
```

Why changed: same tray rename.

- [ ] **Step 3: Extend the existing behind test**

In `"list rows show behind results and never call a conflict 'no changes'"`, change two assertions (rows carry a short chip now, not the sentence; judgement 4):

```ts
  await expect(row("4.2")).toContainText("Behind: conflict");   // was "Conflicts with newer current main"
  await expect(row("7")).toContainText("Behind");               // was "Shown rebased onto current main"
```

Then after its last assertion append:

```ts
  await expect(row("4.2").locator(".chip.is-warn", { hasText: "Behind" })).toHaveCount(1);
  await expect(row("7").locator(".chip.is-warn", { hasText: "Behind" })).toHaveCount(1);
  await expect(row("6").locator(".chip.is-warn")).toHaveCount(0); // already in main needs no attention
  await expect(row("6").locator(".chip", { hasText: "Already in main" })).toHaveCount(1);
```

Why extended: BehindBadge is `.chip.is-warn` only when it needs attention (DESIGN §3). The other assertions stay unchanged and must still pass.

- [ ] **Step 4: Add the new tests to `proposals.spec.ts`**

Add `Page` to the import line: `import { expect, test, type Page } from "@playwright/test";`. Then append:

```ts
/** Rewrite the lpo set of the snapshot before the app reads it. */
async function patchLpo(page: Page, patch: (set: { proposals: Record<string, any>[] }) => void) {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    patch(json.sets.find((s: { id: string }) => s.id === "lpo"));
    await route.fulfill({ response: res, json });
  });
}
// Found by its own checkbox, not by a link: another row can link to this id (alternatives, amends).
const rowOf = (page: Page, id: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: `Select #${id}`, exact: true }) });
```

```ts
test("chips filter, count and clear", async ({ page }) => {
  await page.goto("/#/lpo");
  const all = page.getByRole("button", { name: "All 15", exact: true });
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("15 proposals", { exact: true })).toBeVisible();
  const recommended = page.getByRole("button", { name: "Recommended 0", exact: true });
  await expect(recommended).toHaveAttribute("aria-pressed", "false");
  await recommended.click();
  await expect(recommended).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("No proposals match these filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toBeVisible();
  // Clicking the active status chip again returns to All.
  const discussing = page.getByRole("button", { name: "Discussing 15", exact: true });
  await discussing.click();
  await discussing.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
});

test("withdrawn rows are listed only under Withdrawn and cannot be selected", async ({ page }) => {
  await patchLpo(page, (set) => {
    Object.assign(set.proposals.find((p) => p.id === "9")!, { state: "closed", merged: false, labels: [] });
  });
  await page.goto("/#/lpo");
  await expect(page.locator('a[href="#/lpo/p/9"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "All 14", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Withdrawn 1", exact: true }).click();
  await expect(page.locator('a[href="#/lpo/p/9"]')).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toHaveCount(0);
  const box = page.getByRole("checkbox", { name: "Select #9" });
  await expect(box).toBeDisabled();
  await expect(rowOf(page, "9").locator(".chip", { hasText: "Withdrawn" })).toHaveCount(1);
});

test("search finds by title, id and proposer", async ({ page }) => {
  await page.goto("/#/lpo");
  const search = page.getByRole("searchbox", { name: "Find a proposal" });
  await search.fill("Morey");
  await expect(page.locator('a[href="#/lpo/p/8"]')).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toHaveCount(0);
  await search.fill("#4.2");
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/4.0"]')).toHaveCount(0);
  await search.fill("  SEASONING ");
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/1b"]')).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/2"]')).toHaveCount(0);
  await search.fill("zzzz");
  await expect(page.getByRole("button", { name: "Clear filters" })).toBeVisible();
});

test("article filter shows one group; group heads are headings with counts", async ({ page }) => {
  await page.goto("/#/lpo");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2, name: /^Article VII – Executive Committee/ })).toBeVisible();
  await page.getByRole("combobox", { name: "Filter by article" }).selectOption({ label: "Article XII – Elections" });
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2, name: /^Article XII – Elections\s*2$/ })).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/5"]')).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/5-alt"]')).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toHaveCount(0);
});

test("tray: appears on selection, syncs the URL, survives reload, clears", async ({ page }) => {
  await page.goto("/#/lpo");
  const tray = page.getByRole("region", { name: "Selection" });
  await expect(tray).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Select #4.2" }).check();
  await expect(tray).toContainText("1 selected");
  await expect(tray.getByRole("link", { name: "Combine 1 proposal" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select #2", exact: true }).check();
  await expect(tray).toContainText("2 selected · #2 #4.2"); // set order, not click order
  await expect(tray.getByRole("link", { name: "Combine 2 proposals" })).toHaveAttribute("href", /combine\?sel=2,4\.2/);
  expect(page.url()).toContain("?sel=2,4.2");
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Select #4.2" })).toBeChecked();
  await expect(tray).toContainText("2 selected");
  await tray.getByRole("button", { name: "Clear" }).click();
  await expect(tray).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Select #4.2" })).not.toBeChecked();
  expect(page.url()).not.toContain("sel=");
});

test("selection survives a filter", async ({ page }) => {
  await page.goto("/#/lpo");
  await page.getByRole("checkbox", { name: "Select #4.2" }).check();
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("Morey");
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Selection" })).toContainText("1 selected · #4.2");
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("");
  await expect(page.getByRole("checkbox", { name: "Select #4.2" })).toBeChecked();
});

test("Select package selects the in-package proposals", async ({ page }) => {
  await patchLpo(page, (set) => {
    set.proposals.find((p) => p.id === "1")!.status = "recommended";
  });
  await page.goto("/#/lpo");
  await page.getByRole("button", { name: "Select package" }).click();
  await expect(page.getByRole("region", { name: "Selection" })).toContainText("1 selected · #1");
  await expect(page.getByRole("checkbox", { name: "Select #1", exact: true })).toBeChecked();
});

test("a row checkbox works from the keyboard", async ({ page }) => {
  await page.goto("/#/lpo");
  const box = page.getByRole("checkbox", { name: "Select #2", exact: true });
  await box.focus();
  await page.keyboard.press("Space");
  await expect(box).toBeChecked();
});

test("row meta: location, proposer, relations, exceptional procedure only", async ({ page }) => {
  await page.goto("/#/lpo");
  await expect(rowOf(page, "8")).toContainText("Morey Straus");
  await expect(rowOf(page, "8").locator(".chip.is-warn", { hasText: "Exceptional procedure" })).toHaveCount(1);
  await expect(rowOf(page, "1c").locator(".chip.is-warn", { hasText: "Delayed effect" })).toHaveCount(1);
  await expect(rowOf(page, "4.0")).not.toContainText("procedure"); // ordinary is not drawn
  await expect(rowOf(page, "4.0")).toContainText("alternative to #4.1");
  await expect(rowOf(page, "4.0").getByRole("link", { name: "#4.1" })).toHaveAttribute("href", "#/lpo/p/4.1");
  await expect(rowOf(page, "7")).toContainText("VII Sec. 5");
});

test("blanks and comments are indicators, as words on phones", async ({ page }) => {
  await patchLpo(page, (set) => {
    const p = set.proposals.find((x) => x.id === "4.1")!;
    p.comments = [1, 2].map(() => ({ by: p.author, createdAt: p.updatedAt, body: "x" }));
  });
  await page.goto("/#/lpo");
  const row = rowOf(page, "4.1");
  await expect(row.getByText("1 blank", { exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(row).toContainText("2 comments");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row.getByText("2 comments, 1 blank", { exact: true }).filter({ visible: true })).toHaveCount(1);
});

test("an amendment shows nested, and promoted when its parent is filtered out", async ({ page }) => {
  await patchLpo(page, (set) => {
    set.proposals.find((p) => p.id === "4.2")!.parentId = "4.0";
  });
  await page.goto("/#/lpo");
  await expect(page.locator("li.is-child")).toHaveCount(1);
  await expect(rowOf(page, "4.2")).toHaveClass(/is-child/);
  await expect(rowOf(page, "4.2")).toContainText("amends #4.0");
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("seasoning");
  await expect(rowOf(page, "4.2")).toBeVisible(); // 4.0 does not match "seasoning"
  await expect(page.locator("li.is-child")).toHaveCount(0);
});

test("an empty set shows its empty state", async ({ page }) => {
  await patchLpo(page, (set) => {
    set.proposals = [];
  });
  await page.goto("/#/lpo");
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon" })).toBeVisible();
  await expect(page.getByText("Nothing has been proposed yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
});
```

- [ ] **Step 5: Add the row-width vote test to `components.spec.ts`**

Append:

```ts
test("row vote follows the list's width, not the viewport", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const p = json.sets.find((s: { id: string }) => s.id === "lpo").proposals[0];
    p.status = "recommended";
    p.statusHistory = [{ status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } }];
    await route.fulfill({ response: res, json });
  });
  // 660px viewport: wider than 40rem, but the list inside it is narrower than 40rem.
  await page.setViewportSize({ width: 660, height: 900 });
  await page.goto("/#/lpo");
  const chip = page.locator("main .chip.is-gold").first();
  await expect(chip).toContainText("Recommended");
  const listWidth = await page.locator("ul.rows").first().evaluate((e) => e.getBoundingClientRect().width);
  expect(listWidth).toBeLessThan(640);
  await expect(chip.locator(".vote")).toBeHidden();
  // 720px viewport: the list is at least 40rem wide, so the vote shows.
  await page.setViewportSize({ width: 720, height: 900 });
  await expect(chip.locator(".vote")).toBeVisible();
  await expect(chip).toContainText("9–3–1");
});
```

- [ ] **Step 6: Run the changed specs, confirm red**

```
pkill -f "vite preview"; npm --prefix app run e2e -- e2e/proposals.spec.ts e2e/components.spec.ts --output=$SCRATCH/e2e-slice-3; echo "exit $?"
```

Expected: FAIL (non-zero) on every changed or new test (no chips, no tray, no search, no `.row`), PASS on the untouched ones (`"switching sets in place on a proposal page..."`, `"...combine and text screens..."`, the two existing components tests). If a test that should be untouched fails, stop and report.

---

### Task 2: Small shared pieces: `Icon` comment path, `BehindBadge` restyle, row vote rule

**Files:**
- Modify: `app/src/Icon.svelte`
- Modify: `app/src/BehindBadge.svelte`
- Modify: `app/src/ui.css`
- Modify: `app/src/core/compute.ts`: change `const articleToken =` to `export const articleToken =`. No other change (judgement 10).

**Interfaces:**
- Consumes: `.chip`, `.chip.is-warn` (exist).
- Produces: `<Icon name="comment" />`; `<BehindBadge onto result />` (same props, new markup); the `.row .chip > .vote` container rule.

- [ ] **Step 1: `Icon.svelte`: add one path**

In `PATHS`, after the `text:` line, add:

```ts
    comment: "M4 4h12v9H9l-4 3v-3H4z",
```

(The path is the comment icon in `design.html` row 1, copied verbatim.) The `name` prop type is `keyof typeof PATHS | "admin"`, so it already accepts `"comment"`.

- [ ] **Step 2: Rewrite `BehindBadge.svelte`**

Replace the whole file with:

```svelte
<script lang="ts">
  let { onto, result, short = false }: { onto: string; result: "rebased" | "conflict" | "empty"; short?: boolean } = $props();
  const where = $derived(onto === "main" ? "current main" : `#${onto}`);
  const text = $derived(
    result === "rebased"
      ? `Shown rebased onto ${where}. Update to make this permanent.`
      : `Conflicts with newer ${where}: update needed.`,
  );
</script>

<!-- Rows pass `short`: one chip, the sentence as its title. Warn only when attention is needed (DESIGN §3). -->
{#if result === "empty"}
  <span class="chip" title={short ? text : undefined}>Already in main</span>
{:else if short}
  <span class="chip is-warn" title={text}>{result === "conflict" ? "Behind: conflict" : "Behind"}</span>
{:else}
  <span class="behind">
    <span class="chip is-warn">Behind</span>
    <span>{text}</span>
  </span>
{/if}

<style>
  .behind {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
  }
</style>
```

- [ ] **Step 3: `ui.css`: add the row vote rule**

Inside the existing `@container (width < 40rem) {` block (the one that starts with `.row:not(.is-compact) {`), after the `.row > .marks { display: none; ... }` rule and before `.row.is-child`, add:

```css
  .row .chip > .vote {
    display: none; /* DESIGN §3: the vote shows on list rows at >= 40rem of list width */
  }
```

Do not touch the `@media (width < 40rem)` `.chip > .vote` rule.

- [ ] **Step 4: Typecheck and unit tests**

```
npm --prefix app run typecheck; echo "exit $?"; npm --prefix app test; echo "exit $?"
```

Expected: both exit 0, unit count unchanged from before (no core change).

---

### Task 3: Rewrite `Proposals.svelte`

**Files:**
- Modify: `app/src/screens/Proposals.svelte` (replace the whole file)

**Interfaces:**
- Consumes: `articlesTouched`, `procedureFor`, `statusChipOf`, `Touched` (core/compute); `hashFor`, `parseHash` (core/route); `isWithdrawn`, `visibleProposals` (core/select); `splitlines`; components `BehindBadge`, `Icon`, `IdChip`, `ProcBadge`, `StatusChip`; `ui.css` classes listed in the architecture note.
- Produces: the same default export (`<Proposals {set} />`, prop `set: SetSnap`); no new exports.

- [ ] **Step 1: Replace the file with exactly this**

```svelte
<script lang="ts">
  import { untrack } from "svelte";
  import { splitlines } from "../core/merge/merge";
  import { articlesTouched, articleToken, procedureFor, statusChipOf, type Touched } from "../core/compute";
  import { hashFor, parseHash } from "../core/route";
  import { isWithdrawn, visibleProposals } from "../core/select";
  import type { Proposal, SetSnap } from "../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import Icon from "../Icon.svelte";
  import IdChip from "../IdChip.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import StatusChip from "../StatusChip.svelte";

  type TouchedDoc = { docId: string; touched: Touched[] };
  type RowItem = { p: Proposal; child: boolean };

  function touchedOf(set: SetSnap, linesByDoc: Map<string, string[]>, p: Proposal): TouchedDoc[] {
    const out: TouchedDoc[] = [];
    for (const doc of set.documents) {
      const edits = p.edits[doc.id] ?? [];
      const touched = articlesTouched(linesByDoc.get(doc.id) ?? [], edits);
      if (touched.length > 0) out.push({ docId: doc.id, touched });
    }
    return out;
  }

  /** Selection survives in the `sel` URL param (same format Task 6 reads). */
  function selFromUrl(setId: string): string[] {
    const h = window.location.hash;
    const qi = h.indexOf("?");
    if (qi < 0) return [];
    const route = parseHash(`#/${setId}/combine${h.slice(qi)}`);
    return route.kind === "combine" ? route.sel.ids : [];
  }

  let { set }: { set: SetSnap } = $props();

  const linesByDoc = $derived.by(() => {
    const m = new Map<string, string[]>();
    for (const doc of set.documents) m.set(doc.id, splitlines(doc.base.text));
    return m;
  });
  let filter = $state("all");
  let query = $state("");
  let section = $state("");
  let ids = $state<string[]>(untrack(() => selFromUrl(set.id)));

  const packageStatuses = $derived.by(
    () => new Set(set.config.statuses.filter((s) => s.in_package).map((s) => s.id)),
  );
  const proposalStatuses = $derived(set.config.statuses.filter((s) => s.applies_to.includes("proposal")));

  const toggle = (id: string) => {
    if (set.proposals.some((p) => p.id === id && isWithdrawn(p))) return;
    const next = new Set(ids);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    const ordered = set.proposals.map((p) => p.id).filter((pid) => next.has(pid));
    ids = ordered;
    const qs = ordered.length > 0 ? `?sel=${ordered.join(",")}` : "";
    window.history.replaceState(null, "", `#/${set.id}${qs}`);
  };
  const selectPackage = () => {
    const ordered = set.proposals.filter((p) => packageStatuses.has(p.status) && !isWithdrawn(p)).map((p) => p.id);
    ids = ordered;
    window.history.replaceState(null, "", `#/${set.id}?sel=${ordered.join(",")}`);
  };
  const clearSelection = () => {
    ids = [];
    window.history.replaceState(null, "", `#/${set.id}`);
  };
  const clearFilters = () => {
    filter = "all";
    query = "";
    section = "";
  };

  // Touched articles for every proposal, once per set: filters never recompute them.
  const docsById = $derived.by(() => {
    const m = new Map<string, TouchedDoc[]>();
    for (const p of set.proposals) m.set(p.id, touchedOf(set, linesByDoc, p));
    return m;
  });
  const keyOf = (p: Proposal): string => {
    const d = docsById.get(p.id)?.[0];
    return d?.touched[0]?.article ? `${d.docId}|${d.touched[0].article}` : "—";
  };
  const sectionLabel = (key: string): string => {
    if (key === "—") return "No text changes";
    const [docId, token] = key.split("|") as [string, string];
    const head = (linesByDoc.get(docId) ?? []).find((l) => l.startsWith("## ") && articleToken(l) === token)?.slice(3) ?? token;
    const title = set.config.documents.find((d) => d.id === docId)?.title;
    return set.config.documents.length > 1 && title ? `${title} · ${head}` : head;
  };
  const sections = $derived([...new Set(set.proposals.map(keyOf))]);

  const countOf = (f: string): number => visibleProposals(set.proposals, f).length;
  const summary = $derived.by(() => {
    const total = set.proposals.filter((p) => !p.parentId && !isWithdrawn(p)).length;
    const parts = [`${total} ${total === 1 ? "proposal" : "proposals"}`];
    for (const s of set.config.statuses) {
      if (!s.in_package || !s.applies_to.includes("proposal")) continue;
      const n = countOf(s.id);
      if (n > 0) parts.push(`${n} ${s.label.toLowerCase()}`);
    }
    return parts.join(" · ");
  });

  const needle = $derived(query.trim().replace(/^#/, "").toLowerCase());
  const matches = (p: Proposal): boolean =>
    needle === "" ||
    p.id.toLowerCase().includes(needle) ||
    p.title.toLowerCase().includes(needle) ||
    (p.proposer ?? "").toLowerCase().includes(needle);
  const shown = $derived(
    visibleProposals(set.proposals, filter).filter((p) => matches(p) && (section === "" || keyOf(p) === section)),
  );
  const shownIds = $derived(new Set(shown.map((p) => p.id)));

  // An amendment nests under its parent only when the parent is shown; otherwise it is a top-level row.
  const childrenOf = $derived.by(() => {
    const m = new Map<string, Proposal[]>();
    for (const p of shown) {
      if (!p.parentId || !shownIds.has(p.parentId)) continue;
      const list = m.get(p.parentId) ?? [];
      list.push(p);
      m.set(p.parentId, list);
    }
    return m;
  });
  // Group top-level rows by first touched article, in first-appearance order.
  const groups = $derived.by(() => {
    const order: string[] = [];
    const members = new Map<string, RowItem[]>();
    const walk = (p: Proposal, child: boolean, into: RowItem[]) => {
      into.push({ p, child });
      for (const c of childrenOf.get(p.id) ?? []) walk(c, true, into);
    };
    for (const p of shown) {
      if (p.parentId && shownIds.has(p.parentId)) continue;
      const key = keyOf(p);
      if (!members.has(key)) {
        members.set(key, []);
        order.push(key);
      }
      walk(p, false, members.get(key)!);
    }
    return order.map((key) => ({ key, rows: members.get(key)! }));
  });

  const checked = $derived(new Set(ids));
  const combineHref = $derived(hashFor({ kind: "combine", set: set.id, sel: { ids, blanks: {} } }));
</script>

{#snippet row(p: Proposal, child: boolean)}
  {@const docs = docsById.get(p.id) ?? []}
  {@const first = docs[0]}
  {@const proc = first ? procedureFor(set, first.docId, first.touched) : { label: "" }}
  {@const { def, entry } = statusChipOf(set, p)}
  {@const withdrawn = isWithdrawn(p)}
  {@const touchedText = docs.flatMap((d) => d.touched.map((t) => (t.section ? `${t.article} ${t.section}` : t.article))).join("; ")}
  {@const location = touchedText || (p.behind ? "" : "No changes")}
  {@const blanks = Object.keys(p.blanks)}
  {@const nComments = p.comments.length}
  {@const commentWord = `${nComments} ${nComments === 1 ? "comment" : "comments"}`}
  {@const blankWord = `${blanks.length} ${blanks.length === 1 ? "blank" : "blanks"}`}
  {@const behindWord = !p.behind ? "" : p.behind.result === "empty" ? "already in main" : p.behind.result === "conflict" ? "behind: conflict" : "behind"}
  {@const words = [nComments > 0 ? commentWord : "", blanks.length > 0 ? blankWord : "", behindWord].filter(Boolean).join(", ")}
  <li class="row" class:is-child={child} class:is-withdrawn={withdrawn}>
    <label class="check-cell">
      <input class="check" type="checkbox" checked={checked.has(p.id)} disabled={withdrawn} onchange={() => toggle(p.id)} />
      <span class="visually-hidden">Select #{p.id}</span>
    </label>
    <IdChip id={p.id} />
    <a class="title" href={`#/${set.id}/p/${p.id}`}>{p.title}</a>
    <span class="status"><StatusChip {def} id={p.status} {entry} {withdrawn} /></span>
    {#if words}
      <span class="marks">
        {#if nComments > 0}
          <span><Icon name="comment" />{nComments}<span class="visually-hidden"> {nComments === 1 ? "comment" : "comments"}</span></span>
        {/if}
        {#if blanks.length > 0}
          <span title={blanks.map((b) => `[[${b}]]`).join(", ")}>{blankWord}</span>
        {/if}
        {#if p.behind}<BehindBadge short onto={p.behind.onto} result={p.behind.result} />{/if}
      </span>
    {/if}
    <span class="meta">
      {#if location}<span class="item">{location}</span>{/if}
      {#if p.proposer}<span class="item">{p.proposer}</span>{/if}
      {#if p.parentId}
        <span class="item">amends <a href={`#/${set.id}/p/${p.parentId}`}>#{p.parentId}</a></span>
      {/if}
      {#if p.alternatives.length > 0}
        <span class="item">alternative to {#each p.alternatives as a, i (a)}{i > 0 ? ", " : ""}<a href={`#/${set.id}/p/${a}`}>#{a}</a>{/each}</span>
      {/if}
      {#if proc.exceptional}
        <span class="item"><ProcBadge label={proc.label} detail={proc.detail} warn /></span>
      {/if}
      {#if words}<span class="item narrow">{words}</span>{/if}
    </span>
  </li>
{/snippet}

<main>
  <div class="head">
    <h1>{set.config.name}</h1>
    <p class="meta">{summary}</p>
  </div>

  <div class="toolbar">
    <div class="scroll-x" role="group" aria-label="Filter by status">
      <button type="button" class="chip" aria-pressed={filter === "all"} onclick={() => (filter = "all")}>
        All {countOf("all")}
      </button>
      {#each proposalStatuses as s (s.id)}
        <button type="button" class="chip" aria-pressed={filter === s.id} onclick={() => (filter = filter === s.id ? "all" : s.id)}>
          {s.label} {countOf(s.id)}
        </button>
      {/each}
      <button type="button" class="chip" aria-pressed={filter === "withdrawn"} onclick={() => (filter = filter === "withdrawn" ? "all" : "withdrawn")}>
        Withdrawn {countOf("withdrawn")}
      </button>
    </div>
    <span class="spacer"></span>
    <input class="input" type="search" placeholder="Find by title, number or person" aria-label="Find a proposal" bind:value={query} />
    <select class="input" aria-label="Filter by article" bind:value={section}>
      <option value="">All articles</option>
      {#each sections as key (key)}
        <option value={key}>{sectionLabel(key)}</option>
      {/each}
    </select>
    <button type="button" class="btn" onclick={selectPackage}>Select package</button>
  </div>

  {#if shown.length === 0}
    <div class="empty">
      {#if set.proposals.length === 0}
        <p class="lead">Nothing has been proposed yet.</p>
      {:else}
        <p class="lead">No proposals match these filters.</p>
        <p>Try another status, article or search.</p>
        <button type="button" class="btn" onclick={clearFilters}>Clear filters</button>
      {/if}
    </div>
  {/if}

  {#each groups as g (g.key)}
    <section>
      <h2 class="group-head"><span class="label">{sectionLabel(g.key)}</span><span class="label">{g.rows.length}</span></h2>
      <ul class="rows">
        {#each g.rows as r (r.p.id)}
          {@render row(r.p, r.child)}
        {/each}
      </ul>
    </section>
  {/each}

  {#if ids.length > 0}
    <div class="tray" role="region" aria-label="Selection">
      <span class="summary"><strong>{ids.length} selected</strong> · {ids.map((id) => `#${id}`).join(" ")}</span>
      <button type="button" class="btn is-plain" onclick={clearSelection}>Clear</button>
      <a class="btn is-primary" href={combineHref}>Combine {ids.length} {ids.length === 1 ? "proposal" : "proposals"}</a>
    </div>
  {/if}
</main>

<style>
  .head {
    margin-bottom: var(--s-6);
  }
  .head > .meta {
    margin: var(--s-2) 0 0;
  }
  /* The search field takes the toolbar's free width; the article filter stays its natural size. */
  .toolbar select.input {
    flex: 0 1 auto;
  }
  .row > .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: var(--s-1);
  }
  .item + .item::before {
    content: "·";
    margin-inline-end: var(--s-1);
  }
  /* Below 40rem of list width `.marks` is hidden by ui.css, so its facts are repeated here as words. */
  .narrow {
    display: none;
  }
  @container (width < 40rem) {
    .narrow {
      display: block;
    }
  }
</style>
```

Notes: `toggle`'s local is named `qs` (the old name `query` would shadow the new search state). `{@const}` tags must stay the first children of the snippet.

- [ ] **Step 2: Typecheck and Svelte compile**

```
npm --prefix app run build; echo "exit $?"
```

Expected: exit 0 (this runs `tsc` and the Svelte compiler; `tsc` alone does not compile `.svelte`). Fix any Svelte warning about unused CSS selectors by checking the selector against the markup, not by deleting markup; if `.narrow`'s `@container` is reported as unused, leave it and say so in the report.

- [ ] **Step 3: Run the changed specs, confirm green**

```
pkill -f "vite preview"; npm --prefix app run e2e -- e2e/proposals.spec.ts e2e/components.spec.ts --output=$SCRATCH/e2e-slice-3; echo "exit $?"
```

Expected: exit 0. If the test "row vote follows the list's width" fails on `listWidth`, print the width and adjust only the two viewport sizes (660 hidden / 720 visible) so one is below and one above 640 px of list width; do not change the CSS.

- [ ] **Step 4: No leftovers**

```
grep -rn "old-row\|filter-bar\|combine-bar\|--space-\|--text-\|--muted\|--border\|--accent\|--bg\b" app/src/screens/Proposals.svelte; echo "grep exit $? (1 = none found = good)"
grep -n "old-row" app/src -r; echo "grep exit $?"
```

Expected: both print nothing and exit 1.

---

### Task 4: Screenshots, full verification, size report

**Files:** none (read-only). Screenshots and test output go to `$SCRATCH`.

**Interfaces:**
- Consumes: Tasks 1-3 complete.
- Produces: the DESIGN §12 report.

- [ ] **Step 1: Write the screenshot script `$SCRATCH/shots-slice-3.mjs`**

Throwaway, outside the repo (it resolves the already-installed Playwright from `app/package.json`). It takes the 12 required shots (390x844, 820x1180, 1440x900, light and dark, `/#/lpo`) plus 6 state shots, each by rewriting the snapshot in flight.

```js
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
// The script lives outside the repo, so resolve Playwright from the app package.
const { chromium } = createRequire("/Users/mls/src/bylaws/app/package.json")("@playwright/test");

const OUT = `${process.env.SCRATCH}/slice-3`;
mkdirSync(OUT, { recursive: true });
const BASE = "http://127.0.0.1:4173/";
const browser = await chromium.launch();

async function shot(name, { w, h, theme = "light", hash = "#/lpo", patch, act }) {
  const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  if (patch) {
    await page.route("**/data/snapshot.json", async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      patch(json.sets.find((s) => s.id === "lpo"));
      await route.fulfill({ response: res, json });
    });
  }
  await page.goto(`${BASE}${hash}`);
  await page.getByRole("heading", { level: 1, name: "Libertarian Party of Oregon" }).waitFor();
  if (act) await act(page);
  await page.waitForTimeout(500); // route + row-wash transitions settle
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await ctx.close();
}

// 12 required: 3 widths x 2 themes
for (const theme of ["light", "dark"])
  for (const [w, h] of [[390, 844], [820, 1180], [1440, 900]])
    await shot(`proposals-${w}-${theme}`, { w, h, theme });

// With rows selected and the tray up (the one gold button)
const pick = async (page) => {
  for (const id of ["2", "4.2", "7"]) await page.getByRole("checkbox", { name: `Select #${id}`, exact: true }).check();
};
await shot("tray-390-light", { w: 390, h: 844, act: pick });
await shot("tray-1440-dark", { w: 1440, h: 900, theme: "dark", act: pick });

// A filter that matches nothing
await shot("empty-filter-1440-light", { w: 1440, h: 900, act: (p) => p.getByRole("searchbox", { name: "Find a proposal" }).fill("zzzz") });

// No proposals at all
await shot("empty-set-1440-light", { w: 1440, h: 900, patch: (s) => { s.proposals = []; } });

// A 140-character title, a withdrawn row, behind rows, an amendment, comments, a vote
await shot("states-390-light", {
  w: 390, h: 844,
  patch: (s) => {
    const by = (id) => s.proposals.find((p) => p.id === id);
    by("2").title = "Allow electronic meetings of the Executive Committee, its subcommittees and county affiliates, with notice and quorum rules kept as they are now";
    Object.assign(by("9"), { state: "closed", merged: false, labels: [] });
    Object.assign(by("4.2"), { parentId: "4.0", edits: {}, behind: { onto: "main", result: "conflict" } });
    Object.assign(by("7"), { behind: { onto: "main", result: "rebased" } });
    Object.assign(by("6"), { edits: {}, behind: { onto: "main", result: "empty" } });
    by("1").status = "recommended";
    by("1").statusHistory = [{ status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } }];
    by("4.1").comments = [1, 2, 3].map(() => ({ by: by("4.1").author, createdAt: by("4.1").updatedAt, body: "x" }));
  },
});

// 60 proposals: sticky group heads and row rhythm over a long scroll
await shot("sixty-1440-light", {
  w: 1440, h: 900,
  patch: (s) => {
    const base = s.proposals.slice();
    while (s.proposals.length < 60) {
      const p = structuredClone(base[s.proposals.length % base.length]);
      p.id = `x${s.proposals.length}`;
      p.title = `${p.title} (copy ${s.proposals.length})`;
      s.proposals.push(p);
    }
  },
  act: (p) => p.mouse.wheel(0, 1400),
});

await browser.close();
```

(18 shots in total: the 12 required, then 6 state shots covering DESIGN §12's long-title, empty and 60-proposal checks plus the tray.)

- [ ] **Step 2: Build, serve, shoot**

```
pkill -f "vite preview"
npm --prefix app run build; echo "build exit $?"
(cd app && npx vite preview --port 4173 --strictPort --host 127.0.0.1 & sleep 3; node $SCRATCH/shots-slice-3.mjs; echo "shots exit $?"; pkill -f "vite preview")
```

- [ ] **Step 3: Open every PNG in `$SCRATCH/slice-3/` and check it against DESIGN §12's list**

Look at each image (do not skip any). Specific things to confirm, fix before reporting, and say what you saw:

- Squint test: one text column; the only gold things are the tray's "Combine" button, selected rows (3 px bar + wash) and the pressed/gold chips; everything else quiet.
- Toolbar: chips on one line scrolling inside their own strip at 390 (never the page); search full width on phones; "Select package" quiet.
- Rows: ids in one 3.5rem column and aligned; titles on one left edge; title clamps to two lines; status chip at the right at >= 40rem and under the title below it; a decided chip shows `9–3–1` at 1440 and not at 390; a withdrawn row has a struck `--ink-3` title and a disabled checkbox; behind rows show the amber "Behind" chip plus the sentence, the "Already in main" row shows a plain chip; the exceptional-procedure chip is amber and the ordinary procedure is absent; the amendment row is indented one level.
- Indicators: comment icon and count at the right at 1440; the same words ("3 comments, 1 blank") at the end of the meta line at 390; never both.
- Group heads sticky under the app bar at 1440 and 820, at the top of the screen at 390 (scrolled shot "sixty").
- Tray: sits above the phone nav at 390 and clears the last row; one gold button; summary truncates rather than wraps oddly.
- Dark theme: pressed chip, selected-row wash, amber chips, gold bar all legible and not garish.
- 390: no horizontal scroll, targets >= 44 px (checkbox column, buttons), bottom nav clear of content.
- Empty filter and empty set are `.empty` blocks, left-aligned at the top, not centred.
- Nothing from DESIGN §11.

Also check keyboard by hand in the dev build once: Tab order is skip link, nav, chips, search, article select, Select package, then each row's checkbox then its title link (and meta links), then the tray; focus ring visible on each; Space toggles a checkbox.

- [ ] **Step 4: Full suite and sizes**

```
pkill -f "vite preview"
npm --prefix app test; echo "unit exit $?"
npm --prefix app run build; echo "build exit $?"
npm --prefix app run e2e -- --output=$SCRATCH/e2e-slice-3; echo "e2e exit $?"
gzip -c app/dist/assets/*.js | wc -c
gzip -c app/dist/assets/*.css | wc -c
find app/dist -name "*.woff2" -exec cat {} + | wc -c
```

Expected: all exit 0; the e2e count equals the Step 1 baseline plus the new tests (12 added in `proposals.spec.ts`, 1 in `components.spec.ts`; no test removed). Compare JS and CSS gzipped bytes to the Task 1 step 1 baseline.

- [ ] **Step 5: Report (no commit)**

Report, in this order:
1. Files changed (the five source/test files plus anything else touched).
2. Every test changed or added, and why: changed `"filter and select"` (select became chips, Combine link became the tray), changed the last line of `"switching sets in place shows the other set's data"` (tray link name), extended the behind test (warn only when attention is needed), 12 new tests, 1 new components test.
3. Gzipped JS and CSS bytes, before and after; woff2 total.
4. Screenshot paths under `$SCRATCH/slice-3/` and, for each of the 18, one line of what you saw.
5. Deviations and questions (below), plus anything the screenshots showed that you were unsure of.

## Settled by the reviewer 2026-11-13 (do not raise again; report only new questions)

1. Behind is a `.marks` chip, a word on phones, no sentence on rows (judgements 4, 5).
2. The ordinary procedure label is not drawn on rows (judgement 3, DESIGN §7).
3. The "conflicts with your selection" indicator and the "N conflicts" count are not built: they need a core helper first (HANDOFF "Specified, not built"). Do not call `combineSet` from this screen.
4. "Set report order", the condition line and the origin line are not built: no data yet.
5. The row id is plain text, not a link (judgement 2); `design.html` is already changed to match.
6. An amendment whose parent is not shown is promoted to a top-level row (judgement 7).
7. Zero-count status chips stay (judgement 8).
