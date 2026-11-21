# Ticket #26: Reports shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A **Reports** screen (`#/<set>/reports`), always in the navigation, that shows a live draft preview of the committee's package as a minimal Committee Report and the Notice. Each Notice proposal opens with the amendment stated formally (RONR 57:14). The Notice leaves `Combined › Export`.

**Architecture:** Pure helpers in `app/src/core/` turn a `SetSnapshot` into package entries and formal statements (`report.ts`, a new `notice.ts`, plus `formalCite` and `ruleRank` in `compute.ts`). `Reports.svelte` renders those entries and holds the Notice markup moved from `Combine.svelte`. A new `reports` route kind and nav link wire the screen in. Nothing new is fetched: the screen reads the `set` prop from the snapshot the reader already holds.

**Tech Stack:** Svelte 5, TypeScript, Vitest, Playwright. No new dependency (`diff` is already used by `core/redline.ts`).

**Spec:** Issue #26 (body and the 2026-11-21 RONR comment); `SPEC.md` §8 items 2 and 6, the Export, Notice and "Committed text only" paragraphs, §5 "Keeping proposals current", §13 (the #26 line), §18 "What the committee publishes"; `docs/design/DESIGN.md` (read before any screen or CSS change).

## Global Constraints

- Token-only styling (`app/src/tokens.css`, `app/src/ui.css`); no component libraries; no `{@html}`.
- Core modules never import Svelte or CSS.
- No LPO-specific values in engine code or copy.
- CSP stays `connect-src 'self'`; Reports makes **no request of its own** (§20: it shows what the snapshot holds and nothing more, which is the `redacted` rule).
- No "Publish edition…" control, no edition list, no `reports/<slug>` route (all #13). No interim-record control until #12 exists.
- Quotes in generated statements are curly: `“` and `”`.
- Raw `[[name]]` blank markers stay raw in the Notice and in statements (§8: never substitute what a reader picked in Combined).
- **Tests alongside the code, not test-first.** This ticket has no authorization, concurrency or redaction logic, so write each task's tests with its code and run them once. The expected strings in Task 1 are the wording spec either way.
- Run order (CLAUDE.md traps 3, 4, 4a): `npm --prefix app test`, then `typecheck`, then `build`, then e2e. Kill any stale `vite preview` first. Don't pipe these commands through `tail` without `pipefail`.

## Decisions taken in this plan (operator, 2026-11-21)

- The Notice's old **Update all** button only rewrote the Combined selection and updated nothing. It is **not** carried over. The behind refusal instead links each behind package proposal to its page, where **Update to the current text** already works. A real chair **Update all** (§5) is filed as its own issue in Task 5.

## Review Focus

1. **An ambiguous struck word.** A struck or replaced phrase that occurs more than once in the section must carry `after the words “…”`, or the statement points at the wrong place. Pinned in Task 1 (the `“March”` test).
2. **Words changed in more than one place in a sentence.** The statement must strike out the whole sentence and insert the new one (RONR 12:47), not list fragments. Pinned in Task 1.
3. **A heading inside the edit.** A rename or move of a heading must quote the heading text without its `## `/`### ` marker. Pinned in Task 1 and, across both fixtures, in Task 2.
4. **A set whose statuses put nothing in the package** (no status has `in_package`). The screen must still say why it is empty, never show a blank page. Pinned in Task 4.
5. **Phone width with five nav entries** (Proposals, Combined, Text, Reports, Admin) at 390 px: there must be no horizontal page scroll, and Reports must be reachable. Pinned in Task 4.

---

### Task 1: Formal statement of an amendment (`notice.ts`, `formalCite`)

**Files:**
- Create: `app/src/core/notice.ts`, `app/src/core/notice.test.ts`
- Modify: `app/src/core/compute.ts` (add `formalCite` beside `shortCite`, sharing its section-number regex as a small private helper)
- Test: `app/src/core/compute.test.ts` (formalCite cases)

**Interfaces:**
- Consumes: `articlesTouched(baseLines, edits): Touched[]` and `Touched` (`compute.ts`); `diffWithBlanks(oldLines, newLines): DiffPart[]` (`redline.ts`; map `{ blank }` tokens back to `[[name]]`); `Edit` (`merge/merge.ts`).
- Produces:
  - `formalCite(t: Touched): string`: `"Article VII, Section 5"`. A non-roman article token stays as it is (`"Rule 8, Section 1"`). The article alone when there is no section. A section heading with no number is quoted: `"Article VII, “Secretary”"`.
  - `formalStatement(base: string[], edit: Edit, docTitle: string | null): string`: one sentence. `docTitle` is prefixed (`"To amend Platform, Article II, …"`) only when the caller passes it, which it does when the set has more than one document.

**Rules the tests pin.** Checked against RONR 12th ed. on 2026-11-21: the notice form is 57:14, the forms of Amend are 12:8–9, inserting is 12:26 and 12:32, striking out words is 12:46–47, and striking out and inserting is 12:56 and 12:67. Definitions: `old` = the non-blank lines of `base.slice(i1, i2)`; `new` = the non-blank lines of `edit[2]`; "section" = the base lines from the nearest heading above `i1` to the next heading at or after `i2`, joined with spaces. Heading markers are stripped from quoted text.
- **Cite.** `formalCite` of each `articlesTouched(base, [edit])` entry, joined with `" and "`, or `docTitle`/`"the text"` when there is none. First drop any article-only entry whose article also has a section entry. `articlesTouched` emits both when the edit consumes a `###` heading, and the section is the one being changed. Write `"To amend <cite>, by …"` when the cite has a section, otherwise `"To amend <cite> by …"`.
- **Word forms** (12:26, 12:46, 12:56) apply only when `old` and `new` both have lines, neither holds a heading, and `diffWithBlanks(old, new)` gives **exactly one** clause (a run of consecutive non-`same` parts, text trimmed). RONR strikes out only consecutive words, and changes in separate places in one sentence are best moved as striking out the sentence and inserting a new one (12:47). So two or more clauses use the whole-line form.
  - del + ins: `striking out “D” and inserting “I”`. Append `after the words “C”` when `D` occurs more than once in the section (12:46: give the location when it is not otherwise clear).
  - del only: `striking out “D”`, with the same `after the words` rule.
  - ins only: `inserting “I” after the words “C”`. If nothing but punctuation follows the insertion on its line, the verb is `adding` (12:8 1(a): words placed at the end of the sentence are added). If no same text precedes the insertion on its line, use `before the words “C”` with the following text (12:26: the word before or after which).
  - `C` = the shortest run of at least 3 whole words (or the whole run, if it is shorter) taken from the end of the same text before the clause, on that line, that occurs exactly once in the section. If no run is unique, take the whole preceding same text on the line.
- **Whole-line forms** (every other case). Use the noun `the sentence`/`the sentences` by line count, and no noun when the lines hold a heading.
  - old empty: `inserting the sentence(s) “<new joined by a space>” after the sentence “<previous non-blank base line>”`. If that line is a heading, or there is none: `inserting at its beginning the sentence(s) “…”`.
  - new empty: `striking out the sentence(s) “<old>”`.
  - both: `striking out the sentence(s) “<old>” and inserting the sentence(s) “<new>”`.
- **Final period.** End with `.`, unless the statement already ends with a closing quote whose quoted text ends in `.`, `?` or `!`. Quoted text is never changed, so a period is not moved inside a quote. This is logical rather than RONR's typographic punctuation, because the quoted wording must stay exact.
- **Limit.** Write this one-line comment in `notice.ts`: `shortcut: no paragraph forms (12:8 1(b), 2(b), 3(b) substitute); a whole paragraph or section is quoted as sentences, which is exact but not RONR's terminology. Upgrade if a committee wants "substitute" in its Notice.` Never use the word "substitute" for words (12:57).

- [ ] **Step 1: Tests.** Fixture for all `notice.test.ts` cases:

```ts
const base = ["# Bylaws", "## Article IV – Meetings", "### Section 2. Annual meeting",
  "The annual meeting is held on the second Tuesday in March.", "Members are notified in March."];
const st = (e: Edit, title: string | null = null) => formalStatement(base, e, title);
```

```ts
it("is RONR 57:14's own form for a repeated word", () =>
  expect(st([3, 4, ["The annual meeting is held on the second Tuesday in April."]])).toBe(
    "To amend Article IV, Section 2, by striking out “March” and inserting “April” after the words “second Tuesday in”."));
it("inserts words after a unique run", () =>
  expect(st([4, 5, ["Members are notified by mail in March."]])).toBe(
    "To amend Article IV, Section 2, by inserting “by mail” after the words “Members are notified”."));
it("adds words at the end of a sentence", () =>
  expect(st([4, 5, ["Members are notified in March by mail."]])).toBe(
    "To amend Article IV, Section 2, by adding “by mail” after the words “notified in March”."));
it("keeps a blank marker raw", () =>
  expect(st([4, 5, ["Members are notified by [[method]] in March."]])).toContain("inserting “by [[method]]”"));
it("inserts a whole sentence after the previous one", () =>
  expect(st([5, 5, ["Notice is sent by mail."]])).toBe(
    "To amend Article IV, Section 2, by inserting the sentence “Notice is sent by mail.” after the sentence “Members are notified in March.”"));
it("inserts at the beginning when a heading precedes", () =>
  expect(st([3, 3, ["Meetings are open."]])).toBe(
    "To amend Article IV, Section 2, by inserting at its beginning the sentence “Meetings are open.”"));
it("strikes a whole sentence", () =>
  expect(st([4, 5, []])).toBe("To amend Article IV, Section 2, by striking out the sentence “Members are notified in March.”"));
it("quotes a heading without its marker", () =>
  expect(st([2, 3, ["### Section 2. Yearly meeting"]])).toBe(
    "To amend Article IV, Section 2, by striking out “Section 2. Annual meeting” and inserting “Section 2. Yearly meeting”."));
it("cites the article alone, without a comma, for article-level text", () =>
  expect(formalStatement(["## Article IV – Meetings", "Meetings are public."], [1, 2, []], null)).toBe(
    "To amend Article IV by striking out the sentence “Meetings are public.”"));
it("strikes out and inserts the whole sentence when words change in two places (12:47)", () =>
  expect(st([3, 4, ["The yearly meeting is held on the second Tuesday in April."]])).toBe(
    "To amend Article IV, Section 2, by striking out the sentence “The annual meeting is held on the second Tuesday in March.” and inserting the sentence “The yearly meeting is held on the second Tuesday in April.”"));
it("names the document when asked", () =>
  expect(st([4, 5, []], "Bylaws")).toMatch(/^To amend Bylaws, Article IV, Section 2, by /));
it("never says substitute", () =>
  expect(st([3, 5, ["One.", "Two.", "Three."]])).not.toMatch(/substitut/i));
```

`compute.test.ts`: `formalCite({ article: "VII", section: "Sec. 5. Meetings" })` is `"Article VII, Section 5"`; `{ article: "Rule 8", section: "1: Name" }` is `"Rule 8, Section 1"`; `{ article: "VII", section: "" }` is `"Article VII"`; `{ article: "VII", section: "Secretary" }` is `"Article VII, “Secretary”"`.

If a word-diff case above tokenizes differently from what the rule predicts (`diffWordsWithSpace` whitespace), fix the trimming, not the expected string. The expected strings are the spec.

- [ ] **Step 2:** Implement `formalCite` in `compute.ts` and `formalStatement` in `notice.ts`, following the rules above.
- [ ] **Step 3:** `npm --prefix app exec vitest run src/core/notice.test.ts src/core/compute.test.ts`. Expected: PASS.

### Task 2: Package entries (`report.ts`)

**Files:**
- Modify: `app/src/core/report.ts` (update the header comment: it now also serves Reports), `app/src/core/compute.ts` (add `ruleRank`)
- Modify: `app/src/screens/Combine.svelte` (its local `ruleIndex` becomes `ruleRank(set, label)`)
- Test: `app/src/core/report.test.ts`

**Interfaces:**
- Consumes: `reportList`, `isWithdrawn`, `standingDecision` (`decision.ts`), `articlesTouched`, `procedureFor`, `formalStatement` (Task 1).
- Produces:
  - `ruleRank(set: SetSnapshot, label: string): number`: Combine's `ruleIndex` moved as is (unknown labels sort last).
  - `packageList(set: SetSnapshot): SnapProposal[]`: open, non-withdrawn proposals whose status has `in_package`. Top-level proposals follow `reportList` order; an in-package amendment follows its top-level ancestor, by number. An amendment whose top-level ancestor is not in the package goes after all top-level items, by number.
  - `behindInPackage(set: SetSnapshot): SnapProposal[]`: the `packageList` members with `behind` set.
  - `type Passage = { doc: string; current: string[]; proposed: string[]; statement: string }`
  - `type PackageEntry = { p: SnapProposal; decision: StatusEntry | null; procedure: { label: string; detail?: string } | null; passages: Passage[] }`
  - `packageEntries(set: SetSnapshot): PackageEntry[]`: one entry per `packageList` member. `decision` is `standingDecision`. `procedure` is the lowest-`ruleRank` result of `procedureFor` across the proposal's documents (the old Notice's `top`). Passages come in document order, then edit order, with `current` = `base.slice(i1, i2)` and `proposed` = `edit[2]`. `formalStatement` receives the document title only when `set.documents.length > 1`. Documents that are not in `set.documents` are skipped.

- [ ] **Step 1: Tests** in `report.test.ts`, using the existing `mk`/`withProposals` helpers and a `lpNational()` loader alongside `lpo()`:
  - `packageList` keeps report order, puts an in-package amendment right after its ancestor, and drops withdrawn, closed and not-in-package proposals.
  - With no status marked `in_package`, `packageList` is `[]` and `packageEntries` is `[]`.
  - `behindInPackage` returns only behind package members.
  - `packageEntries` takes `decision` from `standingDecision`: a reconsidered entry is not used.
  - **Both fixtures** (`it.each([["lpo", lpo], ["lp-national", lpNational]])`): mark every open top-level proposal with the set's first `in_package` status. Then every passage's `statement` matches `/^To amend .+\.$/` and contains neither `"## "` nor `"### "`, and every passage's `current` equals the base slice for its edit.
- [ ] **Step 2:** Implement the functions above. Point Combine's `worst` at `ruleRank`.
- [ ] **Step 3:** `npm --prefix app exec vitest run src/core/report.test.ts && npm --prefix app run typecheck`. Expected: PASS.

### Task 3: Reports route, nav entry and screen

**Files:**
- Modify: `app/src/core/route.ts` and `route.test.ts`. Add `{ kind: "reports"; set: string }`: `parseHash("#/lpo/reports")` gives it, and `hashFor` gives `#/lpo/reports`. Leave `reports/<slug>` alone (#13).
- Modify: `app/src/App.svelte`. Add `reports` to the set-scoped kinds in `set` and to `tab`, the title `Reports · <set name> — LibreCanon`, a nav link after Text and before Admin (always shown), and the screen dispatch.
- Modify: `app/src/Icon.svelte`. Add a `reports` path in the same 20×20 stroke style (for example a page with a ribbon or a check). The design guide decides.
- Create: `app/src/screens/Reports.svelte`
- Create: `app/src/print.ts`, which exports the `PRINT_CSS` string moved out of `Combine.svelte`. Both screens render it the way Combine does now.

**Interfaces:**
- Consumes: `packageEntries`, `behindInPackage` (Task 2); `StatusChip`, `ProcBadge`, `Redline` (with `literalBlanks`), `Seg`, `fmtDate`.
- Produces: `Reports.svelte` with props `{ set: SetSnapshot }`.

**Screen contents (exact copy):**
- `h1` "Reports". Under it, always and also in print: `<p class="meta">Live draft from the current record — not a published edition.</p>`
- `Seg` labelled "Document", with options `Report` | `Notice` (local state; Report first). Add a `Print` button (`window.print()`).
- **Empty package:** an `.empty` block with the lead "Nothing is in the committee’s package yet." Then either "A proposal joins it when its status is <labels of `in_package` statuses, joined “ or ”>." or, when no status has `in_package`: "No status in this set’s configuration puts a proposal in the package." Then `<a class="btn" href="#/<set>">Go to proposals</a>`. The Seg and Print are hidden.
- **Behind refusal** (replaces both documents while `behindInPackage` is non-empty): `h2` "Behind the current text". Then "<n> package proposal is behind the current text (or "<n> package proposals are…"). The Report and Notice show committed text only, so update it (them) first:" Then a list of links `#id title` to `#/<set>/p/<id>`. No button.
- **Report:** `h2` "Committee Report", then "Each proposal is shown against the current text alone; it does not account for other proposals." Per entry, an `article` holding: `h3` `#id — title`; a `StatusChip` with `entry={decision}`, followed by ` · <fmtDate(decision.date)>` when there is a date; then per passage, "Current:" with the lines (or "(insertion point)") and "Proposed:" with the lines (or "(deletion)").
- **Notice:** the old `noticeView` markup, moved: keep `id="notice"` and the `h2` "Notice of proposed amendments". The scope paragraph becomes: "Scope of notice: the committee’s package below (#a, #b). An amendment offered on the floor to a noticed bylaw amendment cannot go beyond the scope of this notice, so any range or alternative the committee wants available on the floor must appear here." Per entry, keep the procedure badge and the alternatives line. **Directly under the `h3`**, show each passage's `statement` as a `<p>`, before the current/proposed text, the redline and the blanks list. That order is what RONR 57:14 requires. Name each document by its title, not its id. Build passages from `packageEntries`, not from inline computation.

- [ ] **Step 1:** Implement the route and add the `route.test.ts` cases (parse and round-trip). `npm --prefix app exec vitest run src/core/route.test.ts`. Expected: PASS.
- [ ] **Step 2:** Build `Reports.svelte`, the nav, the title, the icon and `print.ts` as above. Read `docs/design/DESIGN.md` §§6 and 8 first.
- [ ] **Step 3:** `npm --prefix app run typecheck && npm --prefix app run build`. Expected: both exit 0.

### Task 4: Notice out of Combined; Playwright

**Files:**
- Modify: `app/src/screens/Combine.svelte`. Remove `notice` state, `toggleNotice`, the `noticeView` snippet and both `{@render noticeView()}` sites (around lines 593 and 626), `pkgStatuses`/`pkg`/`behind`/`singleOf`, the Export menu's Notice item, and any import left unused.
- Modify: `app/e2e/combine.spec.ts`. Delete "Export > Notice shows the notice…" (line 285). Drop `"Notice"` from the menu list (line 315). In "proposal picks remain independent across documents and Notice" (line 406), replace the Notice half with `page.goto("/#/lpo/reports")`, select Notice, and keep its four `#notice` assertions.
- Create: `app/e2e/reports.spec.ts`. Use `patch`/`proposal` from `helpers.ts`. A package fixture: proposal `2` set to `status: "recommended", locked: true, statusHistory: [{ id: "1", status: "recommended", date: "2026-03-03", by: "Chair", tally: { yes: 9, no: 3, abstain: 1 } }]`.

- [ ] **Step 1: Write the specs:**
  - `Reports is in the nav with no editions and an empty package`: from `/#/lpo`, click the nav link "Reports". The URL ends `#/lpo/reports`. The live-draft line is visible, along with "Nothing is in the committee’s package yet." and a "Go to proposals" link. `document.title` starts `Reports · `.
  - `no in_package status says so`: patch every status's `in_package` to false. Expect "No status in this set’s configuration puts a proposal in the package."
  - `the live Report and Notice show the package`: with the package fixture, the Report shows `#2`, "Recommended" and `9–3–1`. After choosing Notice, `#notice` shows the "Notice of proposed amendments" heading and text matching `/To amend .+ by /`. The statement's `p` comes before the first "Current:" in DOM order.
  - `a behind package member blocks both documents`: the package fixture plus `behind: { onto: "adopted", result: "rebased" }`. Expect "Behind the current text" with a link to `#/lpo/p/2`, and no "Committee Report" or "Notice of proposed amendments" heading, under either Seg option.
  - `Combined's Export has no Notice`: open Export on `/#/lpo/combine?sel=2`. There is no menu item named "Notice", and Markdown, Copy as plain text and Print are present.
  - `Reports makes no request of its own`: record `/api/*` requests made after the app has loaded, then navigate to Reports. Expect none.
  - `phone`: at 390×844, Reports is reachable from the Main nav with `signIn(page, { roles: { lpo: "chair" } })`, so that all five entries show, and `document.documentElement.scrollWidth <= 390`.
- [ ] **Step 2:** Remove the Notice from Combine as listed.
- [ ] **Step 3:** Kill any stale `vite preview`. Then run `npm --prefix app test && npm --prefix app run typecheck && npm --prefix app run build && npm --prefix app run e2e -- reports.spec.ts combine.spec.ts mobile.spec.ts shell.spec.ts`. Expected: everything passes. Finish with a full `npm --prefix app run e2e`.

### Task 5: SPEC, design guide, design reference, follow-up issue

**Files:**
- Modify: `SPEC.md`
  - §8 item 6: Reports is **built** (#26). Describe the empty state, the behind refusal with its links, and the Report/Notice switch.
  - The "Committed text only" paragraph: replace "offer "Update all in package"" with "link each behind proposal to its page (Update); the chair's Update all is #<new>".
  - §5 "Update all" bullet: note that it is not built yet (#<new>).
  - §18 Notice row: replace "Built with the Reports shell (#26); the Notice in Combined does not yet carry it." with a sentence saying each statement is generated from the edit. Insert, add, strike out, and strike out and insert are used for a single run of words (12:8, 12:26, 12:46, 12:56). Anything else is struck out and inserted as whole sentences (12:47). Paragraph forms and "substitute" are not generated (Provisional).
  - §13: leave the #26 line as it is (it is the acceptance criterion).
- Modify: `docs/design/DESIGN.md`. Turn the line 454 note "Notice moves to Reports in #26" into the current state. Turn the "Reports and exports (planned)" paragraph into a short Reports screen entry: header, live-draft line, Seg, empty state, refusal.
- Modify: `app/design.html`. Remove `Notice` from both Export menus (lines 181 and 184). Add a Reports specimen: header, live-draft line, Seg, one Report article and one Notice article with its formal statement. `design.spec.ts` must still pass.

- [ ] **Step 1:** Make the edits. Run `grep -n "Notice" app/src/screens/Combine.svelte app/design.html`. Expected: no Export-menu Notice remains.
- [ ] **Step 2:** File the deferred work. `gh issue create --repo LPOregon/librecanon --title "Update all in package: the chair's parent-first bulk Update (SPEC §5)"`. Its body: the §5 rules (unlocked only, parents first, locked items skipped with the reason, `expectedRev` for each item, partial failure reported per item), where the control goes (the Reports behind refusal and the Proposals list), and that its stale-read and partial-failure paths are where writing the test first earns its cost. Put the new number into the SPEC edits above.
- [ ] **Step 3:** Run `npm --prefix app run build && npm --prefix app run e2e -- design.spec.ts`. Expected: PASS. Then follow the CLAUDE.md ticket workflow from step 2: Opus read-only review, fix every finding, re-verify.
