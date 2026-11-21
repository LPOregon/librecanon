# Ticket #10 Slice 2: Exact wording — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every decision or consideration that bound a revision carries that revision's exact wording in the
snapshot, and any reader (signed in or not, redacted instances included) can open it with "View decided wording".

**Architecture:** `assembleSnapshot` reads the bound `proposal_revisions` rows in its one batch and resolves each
binding to `wording` (`"current"`, per-document edits against the bound base, or `null`), adding the earlier base
texts it needs to the set's `baseTexts`. `redact.ts` carries both. A pure core helper turns an entry into what the
reader shows; `Proposal.svelte` opens it in a sheet with the existing `Redline`.

**Tech Stack:** Svelte 5, TypeScript, Cloudflare Worker + D1 (vitest with local SQLite), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-21-ticket-10-decision-ui-design.md` (Slice 2), with `SPEC.md` §5
("A decision binds exact wording", "Viewers read bound wording from the snapshot") and §7 (`Recorded.wording`,
`ConsiderationEntry.wording`, `baseTexts`).

## Global Constraints

- Read `docs/design/DESIGN.md` (§8 Proposal, the "View decided wording" paragraph) and open `app/design.html` before touching the screen; token-only styling; shared `ui.css` classes affect every screen (Trap 1).
- `core/` imports no Svelte or CSS.
- Never fall back to current wording: an entry with no `boundRev` reads exactly `Exact wording not recorded`; a binding that cannot be resolved reads exactly `Exact wording unavailable` and shows no text (SPEC §5).
- The sheet shows the bound revision's blanks unfilled; it never applies the reader's picks from the page.
- `redact.ts` rebuilds from an explicit allowlist: `wording` and `baseTexts` are added field by field, with sentinel tests.
- Wording shape exactly as SPEC §7: `{ boundRev, baseShas: Record<docId, sha>, blanks, edits: "current" | Record<docId, { baseSha, edits }> | null }`; `baseTexts` holds only shas that are not a current document's sha.
- Pre-release: edit types in place; no compatibility shims.
- Verify order: `npm --prefix app test`, `typecheck`, `build`, then Playwright (`e2e`, `e2e:backend`); kill stale `vite preview`/`workerd` first (Traps 4, 4a).

## Review Focus

1. An amendment decided against its parent's revision 1, after which the parent is edited: bound edits are against the parent-revision text, that text is in `baseTexts`, and the sheet redlines against it, not the adopted text. Test in Task 1.
2. A decided entry whose bound base text is gone (restored archive missing a base): `edits: null`, sheet says `Exact wording unavailable`, no text. Test in Task 1 (Worker) and Task 3 (helper).
3. A binding equal to the current revision but the proposal is `behind`: not `"current"` (the current edits are rebased); explicit edits are served. Test in Task 1.
4. Redacted instance: `wording` and `baseTexts` survive redaction intact; roll names still dropped. Test in Task 2.
5. A decided-status entry with no `boundRev` (seeded/imported record): `Exact wording not recorded`, no button. Test in Task 4.

---

### Task 1: Worker resolves bound wording

**Files:**
- Modify: `app/src/core/snapshot.ts` (types), `app/worker/snapshot.ts` (one new query, `statusEntry`/`considerationEntry` gain `wording`, set gains `baseTexts`)
- Test: `app/worker/snapshot.test.ts`

**Interfaces:**
- Produces in `core/snapshot.ts`:
  - `export type EditTuple = [number, number, string[]]` if not already exported there (reuse the existing tuple type `SnapProposal["edits"]` uses).
  - `export type Wording = { boundRev: number; baseShas: Record<string, string>; blanks: SnapProposal["blanks"]; edits: "current" | Record<string, { baseSha: string; edits: Array<[number, number, string[]]> }> | null }`
  - `Recorded.wording?: Wording`; `ConsiderationEntry.wording?: Wording` (optional only because an unresolvable revision row yields none; the Worker always sets it when `boundRev` is set); `SetSnapshot.baseTexts?: Record<string, string>`.

- [ ] **Step 1: Failing tests** in `snapshot.test.ts` (`describe("bound wording")`), using `addProposal` with `rev` and `baseShas`, and `addStatusEvent` with `boundRev`:
  - `binding to the current revision is "current"`: proposal A rev 1, decided event `boundRev: 1` → `statusHistory[0].wording` equals `{ boundRev: 1, baseShas: { bylaws: <doc sha> }, blanks: {}, edits: "current" }`; `sets[0].baseTexts` is undefined.
  - `binding to an earlier revision carries its own edits`: A rev 1 (`edited`), event `boundRev: 1`, then rev 2 (`BASE.replace("one year","two years")`) → `wording.edits.bylaws` is `{ baseSha: <doc sha>, edits: editsOf(splitlines(BASE), splitlines(edited)) }`; `baseTexts` undefined (the base is the current document).
  - `an earlier adopted base goes into baseTexts`: write A rev 1 on BASE, bind it, then `setDocument` to a new text (old sha stays in `base_texts`) → `wording.edits.bylaws.baseSha` is the old sha and `baseTexts[oldSha] === BASE`; the new document's sha is not a key.
  - `an amendment's binding is against the parent revision` (Review Focus 1): parent P rev 1, amendment B on P (default baseShas), B decided `boundRev: 1`, then P rev 2 → B's `wording.edits.bylaws.baseSha` is sha256 of P rev 1's text, and `baseTexts` holds that text.
  - `a binding equal to current but behind is not "current"` (Review Focus 3): A rev 1 bound, then `setDocument` changes the adopted text so A is behind → `wording.edits` is an object, not `"current"`.
  - `an unresolvable base gives null` (Review Focus 2): A rev 1 with `baseShas: { bylaws: "0".repeat(64) }`, bound → `wording.edits === null`, `baseShas` and `blanks` still present.
  - `consideration entries carry wording`: extend the existing consideration case: both entries have `wording.boundRev === 1` and `edits === "current"`.
  - `blanks are the bound revision's`: rev 1 with `blanks: { amt: { label: "Amount", candidates: ["$5"] } }` bound, rev 2 with different blanks → `wording.blanks` is rev 1's.
- [ ] **Step 2:** `npm --prefix app test -- snapshot` → new cases FAIL.
- [ ] **Step 3: Implement.**
  - Add to `QUERIES` (last, so existing destructuring indices stay): `SELECT r.set_id, r.proposal_id, r.rev, r.blanks_json, r.changes_json FROM proposal_revisions r WHERE EXISTS (SELECT 1 FROM status_events e WHERE e.set_id = r.set_id AND e.proposal_id = r.proposal_id AND e.bound_rev = r.rev)`; group by `set/proposal/rev`.
  - Inside the per-set closure: `const baseTexts: Record<string, string> = {}` (create with `Object.create(null)` or fill via `fromEntries` at the end: a sha is hex so `__proto__` cannot occur, but keep `fromEntries` for consistency), and `async function wordingOf(p: Row, boundRev: number, behind: boolean): Promise<Wording | undefined>`: no row → `undefined`; else `baseShas`/`blanks` from the row; `edits = "current"` when `boundRev === Number(p.current_rev) && !behind`; otherwise for each change: base text is the adopted text when `baseSha` equals that document's current sha, else `await textAt(setId, p.parent_id, docId, baseSha)` (recorded into `baseTexts`); any miss → `edits: null`; else `editsOf(splitlines(base), splitlines(c.text))`.
  - `statusEntry` and `considerationEntry` become per-proposal (take the resolved wording as a second argument, spread `...(w && { wording: w })`); call `wordingOf` only for rows with `bound_rev`.
  - Set object: `...(Object.keys(baseTexts).length > 0 && { baseTexts })`, built after all proposals resolve.
- [ ] **Step 4:** Tests PASS; `npm --prefix app run typecheck` clean; existing `snapshot.test.ts` `toEqual` cases updated only where an entry now has `wording` (the consideration case).
- [ ] **Step 5:** Operator commits.

### Task 2: Redaction carries wording and baseTexts

**Files:**
- Modify: `app/src/core/redact.ts` (`wording()` rebuilder used by `status()` and `consideration()`; `set()` adds `baseTexts`; `frozen()` inherits via `status`/`consideration`)
- Test: `app/src/core/redact.test.ts`

**Interfaces:**
- Consumes: `Wording` (Task 1).

- [ ] **Step 1: Failing sentinel tests:** a status entry with `wording: { boundRev: 2, baseShas: { d: "s1" }, blanks: { amt: { label: "Amount", candidates: ["$5"] } }, edits: { d: { baseSha: "s1", edits: [[0, 1, ["X"]]] } } }` and a `roll` → after `redactSnapshot` the wording `toEqual`s the input, is not the same object (`not.toBe`), and `roll` is absent; the same entry with `edits: "current"` and with `edits: null` round-trips; a consideration entry with wording keeps it; a set with `baseTexts: { s1: "old text" }` keeps it; a set without it has no `baseTexts` key; `redactEdition` keeps a frozen proposal's status wording (Review Focus 4).
- [ ] **Step 2:** `npm --prefix app test -- redact` → FAIL.
- [ ] **Step 3:** Implement `const wording = (w: Wording): Wording` rebuilding every field (reuse `blanks()` and the tuple copy in `edits()`; `"current"` and `null` pass through), spread with `...(e.wording !== undefined && { wording: wording(e.wording) })`; `set()` copies `baseTexts` with a spread (hex-sha keys, so `__proto__` cannot occur).
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Operator commits.

### Task 3: Core helper `boundWording`

**Files:**
- Modify: `app/src/core/decision.ts`
- Test: `app/src/core/decision.test.ts`

**Interfaces:**
- Consumes: `Wording`, `SetSnapshot`, `SnapProposal` (Task 1).
- Produces:
  - `type BoundWording = { kind: "unrecorded" } | { kind: "unavailable" } | { kind: "shown"; blanks: SnapProposal["blanks"]; docs: Array<{ docId: string; base: string[]; edits: Array<[number, number, string[]]> }> }`
  - `boundWording(set: SetSnapshot, p: SnapProposal, e: { boundRev?: number; wording?: Wording }): BoundWording`

- [ ] **Step 1: Failing tests:**
  - no `boundRev` → `{ kind: "unrecorded" }`.
  - `boundRev` but no `wording`, or `wording.edits === null` → `{ kind: "unavailable" }` (Review Focus 2).
  - `"current"` → `shown` with, for each document the proposal's `edits` touch (non-empty list), `base = splitlines(document text)` and `edits = p.edits[docId]`; `blanks` is `wording.blanks`, not `p.blanks`.
  - explicit edits on a sha that is the current document → base is that document's lines; on a sha in `set.baseTexts` → base is those lines; on a sha in neither → `unavailable`.
  - a doc whose bound `edits` list is empty is omitted from `docs`.
- [ ] **Step 2:** `npm --prefix app test -- decision` → FAIL.
- [ ] **Step 3:** Implement with `splitlines` from `core/merge/merge`; documents in `set.documents` order.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Operator commits.

### Task 4: View decided wording on the Proposal page

**Files:**
- Modify: `app/src/screens/Proposal.svelte` (history entries, stage card, one new sheet), `docs/design/DESIGN.md` §8 (as built), `app/design.html` only if a new shared class is added
- Test: `app/e2e/proposal.spec.ts`

**Interfaces:**
- Consumes: `boundWording` (Task 3); `standingDecision` (slice 1); existing `Redline`, `Sheet`, `mergeEdits`.
- Produces: `let viewing = $state<{ title: string; view: BoundWording } | null>(null)`; it joins `dialogOpen`.

- [ ] **Step 1: Failing Playwright tests** (static fixture via `patch`):
  - `a decided entry opens its bound wording`: proposal 1 decided, `statusHistory[0]` with `boundRev: 1` and `wording` whose `edits` replace a line with `Bound wording sentence.` while the proposal's current `edits` say something else → clicking `View decided wording` in History opens a dialog named `Wording decided <fmtDate>` containing `Bound wording sentence.` and not the current replacement.
  - `the stage card links the standing decision's wording`: same fixture; `View decided wording` inside the "Stage and decision" region opens the same dialog.
  - `an unbound decision says so` (Review Focus 5): a decided entry without `boundRev` shows `Exact wording not recorded` and no `View decided wording` button for that entry.
  - `an unresolvable binding shows no text`: `wording.edits: null` → dialog shows `Exact wording unavailable` and no redline.
  - `bound blanks stay unfilled`: wording `blanks: { amt: {label:"Amount", candidates:["$5","$10"]} }` with the reader having picked `$5` on the page → the dialog lists `Amount: $5, $10`.
  - `under consideration links the frozen wording`: a locked, undecided proposal whose latest consideration entry is `begin` with wording → `View wording under consideration` in the stage card opens a dialog with that wording.
  - `signed out and redacted`: with `visibility: "redacted"` and no session, the History button still opens the wording.
- [ ] **Step 2:** `npm --prefix app test && npm --prefix app run build && npm --prefix app run e2e -- proposal` → FAIL.
- [ ] **Step 3: Implement.**
  - History: for an entry whose status def is `decided` or that has `boundRev`: `boundRev` → a `.btn is-plain` "View decided wording"; none → `<span class="meta">Exact wording not recorded</span>`. Ordinary unbound statuses show neither.
  - Stage card: decided → "View decided wording" for `standingDecision(...)`; considering → "View wording under consideration" for the last `considerationHistory` entry when its `action` is `begin`. Rendered for every reader, outside the `inCommittee` block.
  - Sheet: title `Wording decided <fmtDate(entry.date)>` (or `Wording under consideration` / `Wording decided` with no date); `unrecorded`/`unavailable` show the exact sentence; `shown` renders one `Redline` per doc (`mode="changes-only"`, `base`, `segments` from `mergeEdits(base, [[p.id, edits]])`, `blanks` from the view, no `picks`/`onPick`), document headings as the page does, then a "Blanks" list `label: candidates`.
- [ ] **Step 4:** PASS, plus all of `proposal.spec.ts` and `mobile.spec.ts`; DESIGN.md review checklist on the sheet.
- [ ] **Step 5:** Operator commits.

### Task 5: Real-Worker check, docs, review

**Files:** `app/e2e/backend/backend.spec.ts`; `SPEC.md` §7 (drop "built with the decision UI, issue #10" in the `wording` comment; `ConsiderationEntry.wording` stays as typed), §5 if anything diverged; issue #10 comment.

- [ ] **Step 1: Backend test** `earlier decided wording survives a later edit`: chair records a decision on a member's proposal; chair reconsiders (slice 1); author edits the wording; the History entry for the first decision opens a dialog showing the original wording, and the page shows the new wording.
- [ ] **Step 2:** Full verify: `npm --prefix app test`, `typecheck`, `build`, `e2e`, `e2e:backend` all green.
- [ ] **Step 3:** Opus read-only review of the diff (ticket workflow step 2); fix every finding, nits included; re-verify; second review if structure changed.
- [ ] **Step 4:** Deferred, filed with `gh issue create` before closing the slice: published editions (`EditionDoc`) carry no `baseTexts`, so an edition's non-current bound wording cannot be rendered from the edition alone; belongs with edition publishing.
- [ ] **Step 5:** One-line commit summary to the operator; after push, comment on #10 "Landed in <sha>: slice 2 … Still open: slices 3–4." (#10 stays open).

## Review fixes (Opus, 2026-11-21)

Applied: an amendment's wording is always explicit edits (its "current" edits are effective text including its parent's changes); `boundWording` reads the bound documents, not `set.documents`; `wordingOf` memoised per proposal and revision; the open sheet derives its view from the stored entry; sheet headings are h3; history buttons carry a dated aria-label; empty-edits state; `<p class="meta">` for the unrecorded note.
