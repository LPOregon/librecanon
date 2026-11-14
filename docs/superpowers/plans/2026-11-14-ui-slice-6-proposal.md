# UI Slice 6: Proposal Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline in one session (HANDOFF "UI overhaul": no subagent per task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert `app/src/screens/Proposal.svelte` from the old unstyled markup to the DESIGN.md §8 Proposal screen (header, two columns with an actions-and-history aside, a bottom action bar below 64rem), keeping every write the screen can make today.

**Architecture:** Markup-and-styles slice. The page's actions are one derived list drawn twice: as buttons in the aside (64rem and wider) and as a primary button plus a "More actions" popover in a bottom bar (narrower). The status form and the withdraw confirmation move into `Sheet` dialogs; success messages go to `Toast`. Layout classes that today live only in `design.html`'s inline `<style>` move to `ui.css`. One pure helper is added to core (`fmtDate`).

**Tech Stack:** Svelte 5 (`$state`, `$derived`, snippets), plain CSS, vitest, Playwright e2e with snapshot interception.

**Spec:** `docs/design/DESIGN.md` §2 (hard rules), §7 (Row, Sheet, Popover, Toast, Comment, Empty), §8 Proposal, §10 (writing), §11 (never), §12 (builder method and review checklist); `app/design.html` section `#proposal` and the "Dialog" specimen; `HANDOFF.md` "UI overhaul".

**Status:** Approved 2026-11-14: the six questions at the end were all accepted as written. Its test code was never run, so the builder may correct a selector or test data that does not match the fixture, but must list each correction and may not change what an assertion means.

## Global Constraints

- Markup and styles only. `app/src/core/` changes are exactly: new `core/format.ts` (`fmtDate`) and `core/format.test.ts`. No other core file. If a step seems to need more, stop and put it in the report.
- Tokens only: every colour, size, space, radius, duration is a `var(--*)`. Allowed literals: layout keywords and structural values (`display`, `position`, `flex`, `grid-template-*`, `z-index`, `0`, `none`, `100%`, `auto`, `content: ""`), `ch`/`rem` grid tracks, the breakpoints `64rem` (this screen, DESIGN §8), `48rem` and `40rem` (already in `ui.css`), and the hairline values already in `design.html`'s timeline rule (`1px`, `-4px`, `7px`, `0.45em`), moved as they are.
- No raw HTML from any source: comment bodies, quotes and proposal body text go through `Markdown.svelte` only. No new dependency. Hash routing preserved. Core never imports Svelte.
- At most one gold (`.btn.is-primary`) button visible on the page at any width.
- Actions a person cannot take are absent, not disabled (DESIGN §8). `disabled={busy}` while a write is in flight is the only disabled state.
- e2e selectors are role/label/text based. Class selectors allowed in tests: `.doc`, `.hunk`, `.note`, `.blank`, `.comment`, `.timeline`, `ul.rows`, `.btn.is-primary`, `.chip.is-warn`, `ins`, `del`.
- **A failing test means a cause to find.** Never add a timer, sleep, lock, retry or `force` to make a test pass, and never loosen an assertion. If the code in this plan does not pass the test in this plan, stop and report the assertion with expected and received values.
- Screenshots and test output go to `$SCRATCH` (the session scratchpad; export it once), never the repo. Open and look at every screenshot.
- NEVER `git add` or `git commit`. NEVER log a token or secret.
- Run checks with exit codes visible (`; echo "exit $?"`). Before every Playwright run: `pkill -f "vite preview"`, then `npm --prefix app run build` (e2e tests the built app).
- This slice does not modify `DESIGN.md`, `SPEC.md` or `HANDOFF.md`, and leaves any uncommitted edits it did not make alone.

## Settled before this plan (do not build, do not raise)

- HANDOFF "Specified, not built" stays unbuilt: the decision dialog ("Record the committee's decision", how-decided control, roll call), the latest-decision block, locking after a decision, Reconsider, Restore, "Revised" in the meta line, origin line, condition line, minority reports, report order.
- Role gating is slice 9. This screen knows joined or not joined, as today.
- `Editor.svelte` is slice 8: untouched, opened exactly as today.
- `Redline.svelte` is untouched. The hunk note keeps id and title.

## Judgement calls (decided here; the implementer does not revisit)

1. **Header.** A back link `← Proposals` (`a.meta`, to the set). Then `.head`: `.proposal-title` holding `<span class="id">#id</span>` and an `<h1>` with the title only (the id is no longer inside the h1). Then one `p.meta` line: `StatusChip` first, then items joined by " · " in this order: who, location, procedure, relations, behind.
2. **Meta items.** Who: `proposal.proposer ?? displayName(proposal.author)` (one name; the separate "Proposer:" paragraph and the raw `open`/`closed` word are dropped). Location: the same text the Proposals row builds (`articlesTouched` per document, `"<article> <section>"` joined by "; "), omitted when empty. Procedure: `ProcBadge` for the first touched document (`procedureFor`), `warn` when exceptional; it prints for ordinary procedure too, as on Combined. Relations: `amends <a>#parent</a>` when `parentId`; `alternative: <a>#a</a>, <a>#b</a>` when `alternatives` is non-empty. Behind: the existing full `BehindBadge`.
3. **Two columns** at 64rem and wider: `.proposal` grid, main column then `aside` (18rem, `aria-label="Actions and history"`). Below 64rem one column; the aside's history flows after the main column and its `.actions` block is hidden (the bottom bar replaces it).
4. **Main column order:** the proposal's body sections, Changes, Blanks, Amendments, Alternatives, Discussion.
5. **Body sections** are the proposer's argument: each is `<section class="argument">` with an `<h2>` and `Markdown`. `.argument` is sans, `--t-body`, `max-width: 60ch` (DESIGN §8).
6. **Changes.** One section per changed document, heading `Changes` (or `Changes: <document title>` when the proposal changes more than one document), then the `Redline` exactly as today. No "vs parent / vs current" control: the code has one comparison.
7. **Blanks** section keeps today's rule (only blanks not picked on this page), as a plain list: `<label>: <candidates joined by ", ">`, no `[[ ]]`.
8. **Amendments and Alternatives are rows** (`ul.rows`, `.row.no-check`): the id as plain `.id` text, the title as the row's one link (`a.title`), and a `StatusChip` in `.status`. Each section is omitted when it has no rows ("No amendments" is not printed).
9. **Discussion.** Each comment is `article.comment`: a header with `.name` (`displayName(c.by)`) and `<time datetime={c.createdAt}>` showing `fmtDate`, an optional `<blockquote>` holding the quote through `Markdown`, then the body through `Markdown`. No role chip (no data). With no comments: `<p class="meta">No comments yet.</p>`. Joined: a `label.field` "Add a comment" with a `textarea.input` (`id="comment-field"`), help text "Comments are part of the permanent record.", and a quiet `.btn` **"Post comment"** (disabled while busy or empty). Not joined: `<p class="meta"><a href="#/<set>/join">Join</a> the committee to comment.</p>`.
10. **Actions are one derived list**, `actions: { label: string; run: () => void; primary?: boolean; danger?: boolean }[]`, in this order with today's gates:
    - `Comment` (primary): scrolls `#comment-field` into view and focuses it.
    - `Amend`: opens the Editor in `amend` mode on the first changed document (`docs[0]`, else the set's first document), as today's Comment and Edit buttons already choose.
    - `Edit`: opens the Editor in `edit` mode.
    - `Set status`: opens the status sheet.
    - `Fold into #<parent>`: only when `parentId && canFold(...) && state === "open"`; calls `foldIn` (toast "Folded into #<parent>.").
    - `Withdraw` (danger): only when `state === "open"`; opens the withdraw confirmation.
    The whole list is empty when not joined.
11. **Dropped: the "Comment" button that opened the Editor in comment-only mode.** It duplicated the comment field under Discussion with an empty quote. The Editor's comment-only mode itself is untouched (Combined's `EditPopover` still uses it).
12. **Aside.** Joined: `.actions` with one `button.btn` per action (`is-primary` / `is-danger` from the list). Not joined: `.actions` holds one `a.btn` "Join to take part" to `#/<set>/join`. A withdrawn proposal adds `<p class="meta">Withdrawn (closed without merge).</p>`. Then, when `statusHistory` is non-empty, a `.label` "History" and `ol.timeline`.
13. **Timeline item:** `<strong>` status label, then when there is a tally `" · <yes> yes, <no> no, <abstain> abstaining"`; a line break; a `span.meta` with the items that exist joined by " · ": `displayName(by)`, `fmtDate(date)`, `ballot <ballot>`; and the note, when present, as a second `span.meta` on its own line. Order as stored (oldest first). No "(current)" marker.
14. **Bottom bar below 64rem:** `div.tray.action-bar` (reuses `.tray`: sticky above the phone nav). Joined: the primary action as `button.btn.is-primary`, then an icon button "More actions" (`Icon name="more"`, `popovertarget="proposal-actions"`) opening `Popover id="proposal-actions"` with the remaining actions as menu buttons (`popovertargetaction="hide"`). Not joined: the same `a.btn` "Join to take part". Aside `.actions` and `.action-bar` are never both displayed, so one gold button shows at any width.
15. **`Popover.svelte` opens upward when there is no room below.** The bar sits at the bottom of the viewport, and between 48rem and 64rem the popover is pinned to its button. In `place`, replace the `top` assignment with: `const below = r.bottom + 8; node.style.top = `${below + node.offsetHeight > window.innerHeight ? r.top - 8 - node.offsetHeight : below}px`;`. Nothing else in the file changes.
16. **Status sheet:** `Sheet title="Set status"` holding today's seven controls unchanged in meaning (Status select, Date, Note, Ballot, Yes, No, Abstain) as `label.field` + `.input`, and a footer with `Cancel` (`btn is-plain`) and `Set status` (`btn`, quiet: the page's gold is Comment). On success the sheet closes and the toast says "Status recorded.". The name "Set status" stays until the decision dialog is built.
17. **Withdraw confirmation** (design.html "Dialog" specimen): `Sheet title="Withdraw #<id>?"`, body "It stays in the record, marked withdrawn, and its amendments go with it.", footer `Keep it` (`btn is-plain`) and `Withdraw #<id>` (`btn is-danger`). Confirming calls `withdrawPr`, closes the sheet, toast "Withdrawn.". This confirmation is new; today Withdraw acts at once.
18. **`Sheet.svelte` gains an optional `footer?: Snippet` prop**, rendered as `<footer>{@render footer()}</footer>` after `.body` only when given and only while open (`dialog.sheet > footer` is already styled).
19. **Feedback.** `write` returns `Promise<boolean>` (true on success). Success text goes to `Toast` (`toaster.show(label)`), not a paragraph. An error stays on the page as `<p class="notice" role="alert">` directly under `.head`, and is also what an open sheet's user sees after it closes: on failure the sheet closes too, so the alert is never hidden behind a dialog.
20. **Unknown proposal:** the `.empty` block: `<p class="lead">No such proposal.</p>`, `<p>It may have been renumbered or removed.</p>`, and `a.btn` "Go to proposals".
21. **Dates.** `fmtDate(iso: string): string` in `core/format.ts`: an ISO date or date-time prints as `9 Nov 2026` (`Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })`); anything `Date` cannot parse is returned unchanged (status dates are typed by hand).
22. **`design.html`** loses the inline rules that move to `ui.css` (`.head`, `.proposal`, `.proposal-title`, `.actions`, `.timeline`) and its `#proposal` specimen is brought to the final markup: the meta line of judgement 2, an Amendments block of two `.row.no-check` rows, the "Post comment" button, the `.action-bar` (static, with a comment saying it is sticky in the app), and the timeline under a "History" label.

## Behaviour inventory: every control in today's `Proposal.svelte` and where it goes

| Today | New home |
|---|---|
| "Back to proposals" link | `← Proposals` (judgement 1) |
| `<h1>#id title</h1>` | `.proposal-title`: id span + h1 title |
| `IdChip`, `StatusChip`, state word, "by author", `BehindBadge`, "Proposer:" line | Meta line (judgement 2); `IdChip` and the state word dropped |
| "Comment" button (Editor, comment-only) | Dropped (judgement 11); aside "Comment" focuses the comment field |
| "Edit proposal" button | Action "Edit" |
| Per-document "Amend #id" button | Action "Amend" (first changed document) |
| Body sections | `section.argument` |
| "Redline: <doc>" heading + `Redline`, page-local blank picks | "Changes" + `Redline`, unchanged props |
| Blanks list (unpicked) | Blanks section (judgement 7) |
| Alternatives list of `IdChip` links | Meta relation + Alternatives rows |
| "Withdrawn (closed without merge)." | Aside (judgement 12) |
| Comments list, "No comments" | `article.comment`s, "No comments yet." |
| Comment textarea + "Comment" post button, join prompt | "Add a comment" field + "Post comment", join prompt |
| Status history `<ol>`, "No recorded decisions" | `ol.timeline`; omitted when empty |
| Status form (7 controls) + "Set status", join prompt | Status sheet (judgement 16); join via "Join to take part" |
| "Fold into #parent" section and button | Action (judgement 10) |
| "Withdraw" button | Action + confirmation (judgement 17) |
| Error paragraph (`role="alert"`) | `.notice` under the head |
| Success paragraph | Toast |
| Amendments list, "No amendments" | Amendments rows; omitted when empty |
| "Unknown proposal." | Empty state (judgement 20) |
| `write` wrapper (`ensureFresh`, join gate, 401 discard) | Unchanged except its return value and the toast |

## Files

- Create: `app/src/core/format.ts`, `app/src/core/format.test.ts`
- Modify: `app/src/screens/Proposal.svelte` (rewrite of the markup; the script keeps its state and `write`), `app/src/Sheet.svelte` (footer), `app/src/Popover.svelte` (judgement 15), `app/src/ui.css`, `app/design.html`
- Modify (tests): `app/e2e/helpers.ts` (gains `patch`, `lpo`, `proposal`), `app/e2e/combine.spec.ts` (imports those three instead of defining them; nothing else), `app/e2e/proposal.spec.ts`, `app/e2e/editor.spec.ts` (one line)
- Not modified: any other core file, `Redline.svelte`, `Editor.svelte`, `EditPopover.svelte`, `Combine.svelte`, `Proposals.svelte`, `StatusChip.svelte`, `ProcBadge.svelte`, `BehindBadge.svelte`, `Toast.svelte`, `Seg.svelte`, `tokens.css`, `DESIGN.md`, `SPEC.md`, `HANDOFF.md`.

## Review Focus

- A person who has not joined sees no action they cannot take, and one way in (Task 1 "not joined").
- Exactly one gold button is visible, wide and narrow (Task 1 "joined actions", "phone").
- Withdraw cannot happen by one stray click (Task 1 "withdraw asks first").
- A failed write is visible after its dialog closes (Task 1 "a failed write shows an alert").
- Comment text with markup renders as text (already `rendering.spec.ts`; Task 1 "discussion" keeps bodies inside `Markdown`).
- A hand-typed status date that is not a date still prints (Task 1 unit "fmtDate").
- Between 48rem and 64rem the More menu opens on screen (Task 1 "the More menu opens inside the viewport at 820").

---

### Task 1: Tests first

**Files:** `app/src/core/format.test.ts` (create), `app/e2e/helpers.ts`, `app/e2e/combine.spec.ts`, `app/e2e/proposal.spec.ts`, `app/e2e/editor.spec.ts`

- [ ] **Step 1: unit test for `fmtDate`**

```ts
import { describe, expect, it } from "vitest";
import { fmtDate } from "./format";

describe("fmtDate", () => {
  it("prints a date-time as day, short month, year", () => {
    expect(fmtDate("2026-11-09T14:02:00Z")).toBe("9 Nov 2026");
  });
  it("prints a plain date without shifting the day", () => {
    expect(fmtDate("2026-11-08")).toBe("8 Nov 2026");
  });
  it("returns what it cannot parse", () => {
    expect(fmtDate("after the convention")).toBe("after the convention");
    expect(fmtDate("")).toBe("");
  });
});
```

- [ ] **Step 2: move the snapshot patch helpers.** Cut `patch`, `lpo` and `proposal` from the top of `combine.spec.ts` into `helpers.ts` as exports (bodies unchanged), and import them in `combine.spec.ts`. Run `npm --prefix app run e2e` after a build: still 77 passing.

- [ ] **Step 3: update the two existing references.** In `proposal.spec.ts` "open one, see the redline": the heading assertions become

```ts
  await expect(page.getByRole("heading", { level: 1, name: "Voting members seasoning requirement" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Changes" })).toBeVisible();
  await expect(page.locator(".doc .hunk").first()).toBeVisible();
```

(the "Amend #4.2" assertion is removed: not joined, the action is absent). In `editor.spec.ts`, the first click becomes `await page.getByRole("button", { name: "Amend", exact: true }).first().click();` (the two assertions inside the editor keep "Amend #4.2").

- [ ] **Step 4: add these tests to `proposal.spec.ts`.** New imports: `import { expect, test, type Page } from "@playwright/test"; import { join, lpo, mockApi, patch, proposal } from "./helpers";`

```ts
const aside = (page: Page) => page.getByRole("complementary", { name: "Actions and history" });

test("header: back link, id beside the title, meta line", async ({ page }) => {
  await page.goto("/#/lpo/p/8");
  await expect(page.getByRole("link", { name: "← Proposals" })).toHaveAttribute("href", "#/lpo");
  await expect(page.getByRole("heading", { level: 1 })).not.toContainText("#8");
  await expect(page.getByRole("main").getByText("#8", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("main").getByText("Morey Straus")).toBeVisible();
  await expect(page.getByText("Proposer:")).toHaveCount(0);
});

test("relations: alternatives in the meta line and as rows", async ({ page }) => {
  await page.goto("/#/lpo/p/4.0");
  await expect(page.getByText(/alternative:/)).toBeVisible();
  const rows = page.locator("section", { has: page.getByRole("heading", { name: "Alternatives" }) }).locator("ul.rows > li");
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("link", { name: /Heightened non-Libertarian/ })).toHaveAttribute("href", "#/lpo/p/4.1");
});

test("amendments are rows on the parent; the amendment names its parent", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, status: "pending" });
  });
  await page.goto("/#/lpo/p/1");
  const rows = page.locator("section", { has: page.getByRole("heading", { name: "Amendments" }) }).locator("ul.rows > li");
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("link")).toHaveAttribute("href", "#/lpo/p/1a");
  await expect(rows).toContainText("Pending");
  await page.goto("/#/lpo/p/1a");
  await expect(page.getByText(/amends/)).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "#1", exact: true })).toHaveAttribute("href", "#/lpo/p/1");
});

test("sections with nothing in them are absent", async ({ page }) => {
  await page.goto("/#/lpo/p/2");
  await expect(page.getByRole("heading", { name: "Amendments" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Alternatives" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Blanks" })).toHaveCount(0);
  await expect(page.getByText("No comments yet.")).toBeVisible();
  await expect(page.locator(".timeline")).toHaveCount(0);
});

test("not joined: no actions, one way in", async ({ page }) => {
  await page.goto("/#/lpo/p/4.2");
  for (const name of ["Comment", "Amend", "Edit", "Set status", "Withdraw", "Post comment"]) {
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(aside(page).getByRole("link", { name: "Join to take part" })).toHaveAttribute("href", "#/lpo/join");
  await expect(page.getByLabel("Add a comment")).toHaveCount(0);
});

test("joined actions: one gold button, Comment focuses the field", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  for (const name of ["Comment", "Amend", "Edit", "Set status", "Withdraw"]) {
    await expect(aside(page).getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(aside(page).getByRole("button", { name: /^Fold into/ })).toHaveCount(0);
  await expect(page.locator(".btn.is-primary").filter({ visible: true })).toHaveCount(1);
  await aside(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByLabel("Add a comment")).toBeFocused();
});

test("posting a comment clears the field and says so", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  const post = page.getByRole("button", { name: "Post comment" });
  await expect(post).toBeDisabled();
  await page.getByLabel("Add a comment").fill("Thirty is workable.");
  await post.click();
  await expect(page.getByRole("status")).toContainText("Comment posted.");
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
});

test("withdraw asks first", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Withdraw #4.2?" });
  await expect(dlg).toContainText("It stays in the record, marked withdrawn");
  await dlg.getByRole("button", { name: "Keep it" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status")).not.toContainText("Withdrawn.");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  await dlg.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status")).toContainText("Withdrawn.");
});

test("set status from the sheet", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await aside(page).getByRole("button", { name: "Set status", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Set status" });
  await dlg.getByLabel("Status").selectOption("recommended");
  await dlg.getByLabel("Note").fill("After discussion.");
  await dlg.getByRole("button", { name: "Set status" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status")).toContainText("Status recorded.");
});

test("a failed write shows an alert after its dialog closes", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.route("https://api.github.com/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.fulfill({ status: 500, json: { message: "boom" } }),
  );
  await page.goto("/#/lpo/p/4.2");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Withdraw #4.2?" });
  await dlg.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("alert")).toBeVisible();
});

test("fold appears for a foldable amendment", async ({ page }) => {
  await patch(page, (json) => {
    lpo(json).config.statuses.find((s: { id: string }) => s.id === "adopted").enables_fold = true;
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, status: "adopted" });
  });
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/1a");
  await expect(aside(page).getByRole("button", { name: "Fold into #1" })).toBeVisible();
});

test("history is a timeline", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").statusHistory = [
      { status: "discussing", date: "not a date" },
      { status: "recommended", date: "2026-11-09", by: { name: "Maya Chen", verified: true }, note: "After discussion.", tally: { yes: 5, no: 2, abstain: 1 }, ballot: "B-7" },
    ];
  });
  await page.goto("/#/lpo/p/4.2");
  const items = aside(page).locator(".timeline > li");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Discussing");
  await expect(items.nth(0)).toContainText("not a date");
  for (const text of ["Recommended", "5 yes, 2 no, 1 abstaining", "Maya Chen", "9 Nov 2026", "ballot B-7", "After discussion."]) {
    await expect(items.nth(1)).toContainText(text);
  }
});

test("discussion shows who, when, the quote and the body", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").comments = [
      { by: { name: "Maya Chen", verified: true }, createdAt: "2026-11-09T14:02:00Z", quote: "registered in attendance", body: "Thirty is workable for us.", url: "https://example.invalid/c1" },
    ];
  });
  await page.goto("/#/lpo/p/4.2");
  const c = page.locator(".comment");
  await expect(c).toHaveCount(1);
  await expect(c).toContainText("Maya Chen");
  await expect(c.locator("time")).toHaveText("9 Nov 2026");
  await expect(c.locator("blockquote")).toContainText("registered in attendance");
  await expect(c).toContainText("Thirty is workable for us.");
  await expect(page.getByText("No comments yet.")).toHaveCount(0);
});

test("withdrawn: says so and offers no Withdraw", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.2"), { state: "closed", merged: false });
  });
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await expect(aside(page).getByText("Withdrawn (closed without merge).")).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw", exact: true })).toHaveCount(0);
});

test("unknown proposal is an empty state", async ({ page }) => {
  await page.goto("/#/lpo/p/999");
  await expect(page.getByText("No such proposal.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to proposals" })).toHaveAttribute("href", "#/lpo");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("actions collapse into a bar with one gold button and a More menu", async ({ page }) => {
    await mockApi(page);
    await join(page);
    await page.goto("/#/lpo/p/4.2");
    await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeHidden();
    await expect(page.locator(".btn.is-primary").filter({ visible: true })).toHaveCount(1);
    await page.getByRole("button", { name: "More actions" }).click();
    for (const name of ["Amend", "Edit", "Set status", "Withdraw"]) {
      await expect(page.getByRole("button", { name, exact: true }).filter({ visible: true })).toHaveCount(1);
    }
    await page.getByRole("button", { name: "Comment", exact: true }).filter({ visible: true }).click();
    await expect(page.getByLabel("Add a comment")).toBeFocused();
  });
});

test.describe("tablet", () => {
  test.use({ viewport: { width: 820, height: 1180 } });
  test("the More menu opens inside the viewport at 820", async ({ page }) => {
    await mockApi(page);
    await join(page);
    await page.goto("/#/lpo/p/4.2");
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("button", { name: "Withdraw", exact: true }).filter({ visible: true })).toBeInViewport({ ratio: 1 });
  });
});
```

- [ ] **Step 5: run and see them fail.** `npm --prefix app test; echo "exit $?"` fails on the missing `./format`. After a build, `npm --prefix app run e2e; echo "exit $?"` fails in the new proposal tests only; the other specs pass.

Notes for the builder, each a place where the fixture may differ from what this plan assumed; if one does, fix the test data (not the assertion's meaning) and list it in the report:
- "withdrawn": `isWithdrawn` is in `core/select.ts`; patch whatever fields it reads.
- "fold": `canFold` is in `core/api.ts`.
- The phone test's last click closes nothing first: if the open popover covers the Comment button, press `Escape` before the click and say so in the report.

### Task 2: `fmtDate`, `Sheet` footer, `Popover` placement

**Files:** `app/src/core/format.ts`, `app/src/Sheet.svelte`, `app/src/Popover.svelte`

**Produces:** `fmtDate(iso: string): string`; `Sheet` prop `footer?: Snippet`.

- [ ] **Step 1:** write `fmtDate` per judgement 21. Parse with `new Date(iso)`; return `iso` when the time is `NaN`. Run `npm --prefix app test; echo "exit $?"`: 351 passing.
- [ ] **Step 2:** `Sheet.svelte`: add the `footer` prop and render it per judgement 18.
- [ ] **Step 3:** `Popover.svelte`: the one-line change of judgement 15.
- [ ] **Step 4:** `npm --prefix app run typecheck; echo "exit $?"` and `npm --prefix app run build; echo "exit $?"`: both 0.

### Task 3: `ui.css` and `design.html`

**Files:** `app/src/ui.css`, `app/design.html`

- [ ] **Step 1:** add to `ui.css`, as a new block `/* ---- Proposal page ---- */` placed before `/* ---- Print ---- */`. The first five rules are `design.html`'s inline rules moved; delete them from `design.html`'s `<style>` in the same step.

```css
.head {
  margin-bottom: var(--s-6);
}
.head .meta {
  margin-top: var(--s-2);
}
.proposal-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--s-4);
}
.proposal-title .id {
  font-size: var(--t-title);
  color: var(--ink-2);
}
.proposal {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 18rem;
  gap: var(--s-7);
  align-items: start;
}
.proposal > aside {
  position: sticky;
  top: calc(var(--bar-h) + var(--s-4));
}
.actions {
  display: grid;
  gap: var(--s-2);
}
.timeline {
  list-style: none;
  padding: 0;
  margin: var(--s-3) 0 0;
  font-size: var(--t-small);
}
/* .timeline li and li::before: move design.html's two rules here unchanged. */

/* The proposer's argument is not rule text: sans, at a reading measure (DESIGN §8). */
.argument {
  max-width: 60ch;
  margin-bottom: var(--s-6);
  font: 400 var(--t-body) / 1.55 var(--sans);
}

/* A row that is only a link (amendments, alternatives): no check column. */
.row.no-check {
  grid-template-columns: 0 3.5rem minmax(0, 1fr) auto auto;
}

.action-bar {
  display: none;
}
.action-bar > .btn.is-primary,
.action-bar > a.btn {
  flex: 1;
}
@media (width < 64rem) {
  .proposal {
    grid-template-columns: minmax(0, 1fr);
  }
  .proposal > aside {
    position: static;
  }
  .proposal > aside > .actions {
    display: none;
  }
  .action-bar {
    display: flex;
  }
}
```

The sticky position moves from `.actions` to the aside so the history stays in view with the buttons (DESIGN §8: the aside "stays in view"). Inside the existing `@container (width < 40rem)` block that redefines `.row:not(.is-compact)`, add after it `.row.no-check { grid-template-columns: 0 3rem minmax(0, 1fr); }`. Add `.action-bar` to the print block's hidden list. If `--sans`, `--t-title` or a line-height token has a different name in `tokens.css`, use the token that exists and say so in the report.

- [ ] **Step 2:** update the `#proposal` specimen in `design.html` per judgement 22.
- [ ] **Step 3:** `npm --prefix app run build; echo "exit $?"`: 0. Open `/design.html` in the dev server at 1440 and 390 and look at the specimen.

### Task 4: `Proposal.svelte`

**Files:** `app/src/screens/Proposal.svelte`

**Consumes:** `fmtDate`, `Sheet` (`open`, `title`, `footer`), `Toast` (`bind:this`, `show(text)`), `Popover` (`id`), `Icon` (`more`), `ProcBadge`, `articlesTouched` and `procedureFor` from `core/compute`.

- [ ] **Step 1: script.** Keep every existing `$state`, `$derived` and `write`. Changes: `write` returns `Promise<boolean>` and calls `toaster?.show(label)` in place of setting `notice` (delete `notice`); the `edit` mode type loses `"comment"`; add `statusOpen` and `withdrawOpen` (`$state(false)`), `toaster`, the location and procedure derivations of judgement 2 (same expressions as `Proposals.svelte` lines 18-26 and 169-172, for this one proposal), the `actions` list of judgement 10, and `primary`/`rest` split from it. Drop the `IdChip` import.
- [ ] **Step 2: markup,** in the order of judgements 1, 3, 4 and 12, then the action bar (14), the two sheets (16, 17), the `Editor` block exactly as today (minus the comment mode), and `<Toast bind:this={toaster} />`. The page skeleton:

```svelte
<main>
  <p><a class="meta" href={hashFor({ kind: "set", set: set.id })}>← Proposals</a></p>
  <div class="head">…</div>
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  <div class="proposal">
    <div>…sections…</div>
    <aside aria-label="Actions and history">…</aside>
  </div>
  <div class="tray action-bar">…</div>
  …sheets, editor, toast…
</main>
```

- [ ] **Step 3: scoped `<style>`:** delete the two old rules (they use old `--space-*` tokens). Add only what layout needs and `ui.css` lacks; expect none or a section margin.
- [ ] **Step 4:** `npm --prefix app test; echo "exit $?"`, `npm --prefix app run typecheck; echo "exit $?"`, `npm --prefix app run build; echo "exit $?"`, `pkill -f "vite preview"; npm --prefix app run e2e; echo "exit $?"`. Expected: 351 unit; e2e 77 + 17 new = 94; all exit 0.

### Task 5: Screenshots, comparison, report

- [ ] **Step 1: screenshots** with the method of the slice 5 plan, Task 5 (a throwaway script in `$SCRATCH`, run with cwd `app/`, Playwright resolved from `app/package.json`, against `vite preview`; join through the UI with the API mocked as `helpers.ts` does). Shots, each at 390, 820 and 1440, light and dark unless noted:
  - `page`: `/p/4.2` joined (pair it with the `#proposal` specimen of `/design.html`).
  - `notjoined`: `/p/4.2` not joined.
  - `full` (light only): `/p/4.1` joined with patched history (the two entries of the "history" test), three comments (one with a quote, one 600 characters long), one amendment, so every section shows.
  - `withdraw` and `status`: each dialog open (390 and 1440).
  - `more`: the More menu open (390 and 820).
  - `longtitle` (390 and 1440, light): title patched to 140 characters.
  - `unknown` (390 and 1440, light): `/p/999`.
  - `error` (1440 light): after the failed write of the "failed write" test.
- [ ] **Step 2: look at every image** and check: one gold button; id and title on one baseline, wrapping cleanly at 390; meta line wraps without orphaned " · "; the argument is sans and the redline serif; the aside stays in view while the main column scrolls at 1440; at 390 and 820 the bar clears the phone nav and the last line of the page is reachable above it; the More menu is fully on screen at 820; dialogs: title, close button, footer buttons right-aligned, 44 px targets on the phone; timeline dots aligned to the line; no horizontal scroll at 390; dark theme contrast. Then DESIGN §12's review checklist, line by line. Fix what is wrong before reporting, within this plan's files.
- [ ] **Step 3: keyboard:** tab order follows reading order (back link, main column, aside); Esc closes each sheet and the More menu, and focus returns to the button that opened it.
- [ ] **Step 4: report,** in the slice 5 report's eight sections: files changed; tests (changed, added, counts); gzip sizes of JS and CSS before and after (budget: JS 100 KB); screenshot paths; mockup comparison; deviations and questions; suggested DESIGN/HANDOFF wording (not applied); verification with exit codes. For every deviation give the cause you found, not only the change you made.

## Settled by the operator (2026-11-14): do not raise again

1. No "vs parent / vs current text" control in this slice: the code has one comparison, and the other is core work.
2. One "Amend" action, opening the first changed document. The operator sees no case where a committee has purview over more than one document.
3. This page's Editor comment-only entry is dropped (judgement 11).
4. Withdraw asks for confirmation (judgement 17).
5. "Set status" keeps its name until the decision dialog exists.
6. Empty sections (Amendments, Alternatives, History) are omitted.
