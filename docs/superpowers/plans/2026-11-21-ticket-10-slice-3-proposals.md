# Ticket #10 Slice 3: Proposals (Set report order, conflict counts) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline, per CLAUDE.md ticket workflow). Steps use checkbox syntax.

**Goal:** The chair (or an admin) sets the package's report order from Proposals, and Proposals shows how many open proposals conflict, per row and in the summary line, and which unselected rows conflict with the current selection.

**Architecture:** Two pure helpers in `app/src/core/report.ts` (order list, conflict map) feed `Proposals.svelte`; a new `ReportOrder.svelte` sheet posts the existing `POST /api/report-order`. No Worker, schema or snapshot change: `report_order` already rides in `set.config` (an untyped key) and the endpoint exists (8360420).

**Tech Stack:** Svelte 5, TypeScript, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-21-ticket-10-decision-ui-design.md` (Slice 3); SPEC §5 Report order, §6; DESIGN §7 (Proposals, Indicators).

## Global Constraints

- Token-only styling, shared classes only (`.btn`, `.chip`, `.rows`, `.is-conflict` in `ui.css`); no literal colours or sizes; no component libraries.
- `core/` stays framework-neutral TypeScript; app state outside components.
- Report order is never inferred from kind, size or id: listed ids first in listed order, unlisted open proposals after, by `number`; unknown listed ids ignored (SPEC §5).
- Every write goes through `saveWrite`; a refusal keeps the person's order and says why; `409` conflict reads "Another change landed first. Reload and try again." (existing `WORDS.conflict`).
- Controls follow the Worker: report order is chair of the set or an admin.
- DESIGN §7: indicators say "N conflicts" / "conflicts with your selection" with the conflict icon in `--danger`; copy never says "merge conflict" or "soft conflict" (a soft conflict is not counted: only a hard `conflict` segment is).

## Review Focus

- Amendment vs its own ancestor never counts as a conflict (they are not combined): test in Task 1.
- Withdrawn, closed and non-open proposals are neither counted nor listed: test in Task 1.
- `report_order` naming a proposal that no longer exists or is withdrawn: ignored, not shown, not resent: test in Task 1.
- A chair saves with `report_order` absent: `expected` is `null`; present: the list as read: test in Task 3.
- Largest fixture timing: the conflict map is computed once per snapshot (`$derived`), not per filter keystroke: noted in Task 2.

---

### Task 1: Core helpers

**Files:**
- Create: `app/src/core/report.ts`, `app/src/core/report.test.ts`

**Interfaces:**
- Produces:
  - `reportList(set: SetSnapshot): SnapProposal[]`: open, non-withdrawn, top-level (`!parentId`) proposals; those named in `set.config.report_order` first in that order, the rest after by `number`.
  - `moveId(order: string[], id: string, by: -1 | 1): string[]`: a copy with `id` swapped with its neighbour; unchanged at either end or when absent.
  - `conflictMap(set: SetSnapshot): Map<string, string[]>`: for each open non-withdrawn proposal id, the ids of the other open non-withdrawn proposals whose `combineSet(set, [a, b]).status === "conflict"`, skipping ancestor/descendant pairs (`isAncestor` from `select.ts`; export it if it is not already exported). Symmetric; every considered id has a key (possibly `[]`).
  - `conflictPairs(map): number`: count of unordered pairs.
  - `conflictsWith(map, id, selected: string[]): boolean`: true when `id` is not selected and some selected id is in its list.

- [ ] **Step 1: Write failing tests in `report.test.ts`** (load the LPO fixture as `compute.test.ts` does; build small hand-made sets by spreading fixture proposals for the order tests). Names and assertions:
  - `reportList puts listed ids first in listed order, then the rest by number` (config `report_order: ["8","2"]` ⇒ first two ids `8`, `2`; remaining ascending by `number`).
  - `reportList ignores unknown, withdrawn and non-open ids and omits amendments`.
  - `reportList with no report_order is all open top-level by number`.
  - `moveId swaps with a neighbour and stops at the ends` (`["a","b","c"]`, `b`,-1 ⇒ `["b","a","c"]`; `a`,-1 unchanged; `c`,1 unchanged; `z` unchanged).
  - `conflictMap is symmetric and excludes ancestor pairs and withdrawn proposals`: two fixture proposals known to overlap (find a pair in the LPO fixture whose `combineSet([a,b]).status === "conflict"` and use it; assert each lists the other); a withdrawn copy of one is absent; a child of `a` (set `parentId: a`) never lists `a`.
  - `conflictPairs counts each pair once`.
  - `conflictsWith is false for selected ids and true for an unselected id that conflicts with a selected one`.
- [ ] **Step 2:** `npm --prefix app test -- report` ⇒ FAIL (module missing).
- [ ] **Step 3: Implement** in `report.ts` per the signatures. `conflictMap` runs `combineSet` once per unordered pair; comment: `shortcut: O(n²) pairwise merges, fine to ~50 open proposals; if the scale check in #16 shows more, memoize per document or prefilter by touched line ranges`.
- [ ] **Step 4:** `npm --prefix app test -- report` ⇒ PASS.

### Task 2: Conflict counts on Proposals

**Files:**
- Modify: `app/src/screens/Proposals.svelte`
- Test: `app/e2e/proposals.spec.ts`

**Interfaces:**
- Consumes: `conflictMap`, `conflictPairs`, `conflictsWith` (Task 1).

- [ ] **Step 1: Write failing e2e tests** in `proposals.spec.ts`, using the conflicting pair found in Task 1 (call them `A` and `B`):
  - `Proposals says how many conflicts a row has`: row for `A` shows "1 conflict" (accessible text, icon `conflict`); summary line contains "1 conflict" for the pair (not 2).
  - `a row that conflicts with the selection says so`: select `A`; row `B` shows "conflicts with your selection"; row `A` (selected) does not.
- [ ] **Step 2:** `npm --prefix app run build && npm --prefix app run e2e -- proposals` ⇒ the two new tests FAIL.
- [ ] **Step 3: Implement.** `const conflicts = $derived(conflictMap(set))` (once per snapshot, never inside a filter or search derivation). In the `row` snippet add to `.marks` (class `is-conflict`, `<Icon name="conflict" />`): `"{n} conflict(s)"` when the row's list is non-empty, and `"conflicts with your selection"` when `conflictsWith(conflicts, p.id, ids)`; extend `words` so the narrow `.item.narrow` line repeats them. In `summary` append `"{n} conflict(s)"` from `conflictPairs` when > 0, after the status parts (DESIGN §7 example "15 proposals · 6 recommended · 2 conflicts").
- [ ] **Step 2b: Re-run** `npm --prefix app run e2e -- proposals` ⇒ PASS (all specs in the file).

### Task 3: Set report order

**Files:**
- Create: `app/src/screens/ReportOrder.svelte`
- Modify: `app/src/screens/Proposals.svelte` (toolbar button + sheet), `app/src/core/client.ts` (no change expected; use `send`)
- Test: `app/e2e/proposals.spec.ts`

**Interfaces:**
- Consumes: `reportList`, `moveId` (Task 1); `send`, `saveWrite`, `refusalText` from `core/client`; `session` from `core/session`.
- Produces: `<ReportOrder {set} bind:open />`.

- [ ] **Step 1: Write failing e2e tests** (`signIn` as chair of `lpo`, `mockWrites`):
  - `the chair sets the report order`: open "Set report order"; the sheet lists open top-level proposals, `Move #X down` on the first row, Save; `sent` has one `POST /api/report-order` with body `{ set: "lpo", expected: null, order: [<ids with first two swapped>] }` (fixture has no `report_order`); the sheet closes and a "Report order saved." toast shows.
  - `a member does not see Set report order`: `signIn` with role `member` ⇒ no such button; an admin who is not chair does see it.
  - `a refused save keeps the order and says why`: `mockWrites` answers `/api/report-order` 409 `{error:"conflict"}`; the sheet stays open, shows "Another change landed first. Reload and try again.", order unchanged.
- [ ] **Step 2:** build and run `npm --prefix app run e2e -- proposals` ⇒ new tests FAIL.
- [ ] **Step 3: Implement `ReportOrder.svelte`**: `Sheet` titled "Set report order" with one line of help ("The order the committee considers and presents the package. Nothing is ordered for you."); an ordered list (`ul.rows`) of `<IdChip>` + title with two `.btn.is-plain.is-icon` buttons, labelled `Move #{id} up` / `Move #{id} down`, disabled at the ends (use `moveId`); footer Save and Cancel. Local `order = $state(ids)` re-seeded each time the sheet opens, not on every snapshot refresh (key on `open`). Save: `saveWrite(() => send("/api/report-order", { set: set.id, expected: Array.isArray(set.config.report_order) ? (set.config.report_order as string[]) : null, order }))`; same `error`/`busy` handling as `act` in `Proposal.svelte` (refusal text shown in a `role="alert"`, `uncertain` and `saved-refresh-failed` notes as there). Send the whole displayed order.
- [ ] **Step 3b: In `Proposals.svelte`** add the toolbar button "Set report order" (class `btn`, quiet) shown when `$session?.admin || $session?.roles[set.id] === "chair"` and `reportList(set).length > 1`; opens the sheet. It must not become a second gold button (DESIGN §7).
- [ ] **Step 4: Re-run** `npm --prefix app run e2e -- proposals` ⇒ PASS.

### Task 4: Spec, design and full verification

**Files:**
- Modify: `SPEC.md` (§8 Proposals line: conflict counts and Set report order built), `docs/design/DESIGN.md` §7 only if wording drifted; `app/design.html` only if a new shared class was added (none planned).

- [ ] **Step 1:** Edit SPEC §8 to say Proposals shows per-row "N conflicts", "conflicts with your selection" and the chair's "Set report order" (move up/down). No new decisions are recorded.
- [ ] **Step 2: Verify** (set -o pipefail; kill stale `vite preview`): `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run build`, `npm --prefix app run e2e`, `npm --prefix app run e2e:backend`. All green, or report failures.
- [ ] **Step 3:** Hand the uncommitted diff to an Opus read-only reviewer (CLAUDE.md ticket workflow); fix all findings including nits; re-verify.
- [ ] **Step 4:** Give the operator a one-line commit summary. After the operator pushes: comment on #10 ("Landed in <sha>: slice 3 ... Still open: slice 4 minority reports") and keep it open.
