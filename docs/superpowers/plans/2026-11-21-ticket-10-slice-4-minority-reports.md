# #10 slice 4: minority reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A member or chair declares an existing proposal as the minority report for a decided proposal, others sign it, and the Proposal page shows it on both ends; the declaration lives in its own D1 table, not in a revision.

**Architecture:** New table `minority_reports` replaces `proposal_revisions.minority_report_json`; `minority_signers` hangs off it by foreign key. The existing `POST /api/proposal/<n>/minority-report` gains `declare` / `undeclare`. The snapshot's `minorityReport` changes shape (declarer, date, app signatures only); redaction, backup/restore, seed import and the Python oracle follow. A core helper (`core/minority.ts`) derives everything the Proposal page shows.

**Tech Stack:** Cloudflare Worker + D1 (SQLite), TypeScript, Svelte 5, Vitest (local D1 via `getPlatformProxy`), Playwright, Python oracle under `uv run`.

**Spec:** `docs/superpowers/specs/2026-11-21-ticket-10-decision-ui-design.md` (Slice 4), SPEC §5 (Minority reports), §7, §10, §17, §20. Issue #10 comments.

## Global Constraints

- Pre-release: edit `schema.sql`, formats and the backup archive in place; no migration, no compat read, no format bump (CLAUDE.md).
- Never select or serve a fingerprint; the snapshot carries names only (SPEC §20).
- `redact.ts` is an explicit allowlist: every new identity field is `ANONYMOUS` under `redacted`; a sentinel test proves it.
- Every write is one `db.batch` starting with guard SELECTs that re-assert role and what was read (`guard`, `roleGuard`, `commit`, `roleStill` in `worker/writeKit.ts`).
- Red-first (TDD) for the declare/undeclare authorization and the redaction allowlist only; tests alongside elsewhere (memory: TDD scope).
- Effective rule, per field: the set's `minority_report.{allowed,min_signers,basis}` over the instance's `minorityReport.{allowed,minSigners,basis}`; default `allowed: true, minSigners: 1, basis: RONR` when neither sets it.
- UI copy, exactly: section heading "Minority report for #N"; "Needs N more signers" (N = minSigners − signers, "signer" when 1); target list heading "Minority reports"; note "The decision it answered was reconsidered"; disallowed note "Minority reports are not permitted (basis)" (omit "(basis)" when none); flag "Recorded as <vote> on #N" beside a flagged name; action labels "Declare as minority report", "Sign", "Withdraw my signature", "Withdraw the declaration".
- A signature may carry one optional note, "what I do not agree with" (RONR 51:71): one line, at most 500 characters (`oneLine`), free prose kept under redaction like a comment body, shown under the signer's name. Signing again replaces the note; an empty note clears it.
- Never call the committee's decision "the majority report" or "majority" anywhere in copy: it is "the committee report" (RONR 51:64; SPEC §5 after the audit).
- Reconsider now returns the target to Under consideration, not Draft (audit R1, `deriveState.ts`); `reconsidered` and the declare guard (`lock_state = 'decided'`) rely only on "no standing decision now", which holds either way.
- Token-only CSS, no new shared classes in `ui.css`; read `docs/design/DESIGN.md` before Task 6.
- `core/` stays framework-neutral.
- Operator commits; "Commit" steps below mean: stop, hand the operator a one-line message.

## RONR basis (12th ed., checked against the book itself, 2026-11-21)

- **Confirmed.** 51:64 a minority report is views "in the name of a group of committee members not concurring with the committee report"; 51:65 presenting one is a privilege the assembly may accord, not a right; 51:66 it is written by "the undersigned" (each signer signs for themselves); 51:67 the minority may recommend rejecting, amending or "some other suitable motion" (so declaring an existing proposal fits); 51:70 it is for information and is acted on only by a motion to substitute it; 51:71 "the assembly can allow more than one minority report" (a target may have several) and a member who agrees with most of one may sign "with an added note indicating what he does not agree with". The app records that note on the signature (below). No minimum number of signers appears anywhere, so the default stays 1.
- **`min_signers` default 1** (operator, 2026-11-21): the book names no number, so 1 unless the organization's bylaws set one (`min_signers`).
- **Not in the book (stays Provisional in SPEC §5).** Withdrawing a name, a signer who leaves the committee, and what a reconsidered committee decision does to a prepared minority report. 37:35 only says a committee may reconsider a vote at any time, with no limit, on a motion from anyone not on the losing side (including an absentee), so a decision can change before it is reported.
- **Out of scope.** Receiving a minority report (51:69, a majority vote of the assembly) and substituting it (51:70) happen on the assembly floor; the app is the committee's workbench and records no floor action.

## Review Focus

1. **Duplicate names.** Two people named "Pat Smith", one signed: the other sees Sign (Worker records them) and the roll-call flag may land on both. Expected: a flag is acceptable, a refused or doubled signature is not. Test in Task 3 (two same-name members both sign; two rows).
2. **Target reconsidered, then decided again.** Declaration and signatures stay; the "reconsidered" note shows only while no later decision stands. Test in Task 5 (`minorityView` with history decide → reconsider → decide).
3. **Substitute folded or withdrawn while others are mid-sign.** A `sign` racing a withdraw is refused by the in-batch guard, never written. Test in Task 3 (`afterRead` withdraws, sign → 409 `conflict`).
4. **Undeclare with signers present.** The declarer cannot pull a report others signed; neither can the chair (operator, 2026-11-21: RONR 51:64-71 gives the chair no say over the minority's report, so `remove` is gone too). Test in Task 3.
5. **Restore with a signature whose report is missing.** Refused by name before any write. Test in Task 4.

---

### Task 1: The table, and the snapshot reading it

**Files:**
- Modify: `app/worker/schema.sql` (drop `minority_report_json` from `proposal_revisions`; add `minority_reports`; `minority_signers` FK → `minority_reports`)
- Modify: `app/worker/propose.ts:159-162` (`revisionRow` loses `carried.minority`), `propose.ts:232-263`, `app/worker/fold.ts`, `app/worker/rebase.ts`, `app/worker/admin.ts:189`, `app/worker/seed.ts` (Planned.minority stays, written by Task 2)
- Modify: `app/worker/snapshot.ts` (statement 28-29 area, `withSigners`, line 216)
- Modify: `app/src/core/snapshot.ts:112` and `FrozenProposal` (shape below)
- Modify: `app/worker/seedD1.ts` (`addProposal` writes a `minority_reports` row for `minorityReport`)
- Test: `app/worker/schema.test.ts`, `app/worker/snapshot.test.ts`, `app/worker/propose.test.ts:257-264`, `app/worker/read.test.ts:183`

**Interfaces:**
- Produces (schema):
  ```sql
  CREATE TABLE minority_reports (
    set_id TEXT NOT NULL,
    proposal_id TEXT NOT NULL,
    for_id TEXT NOT NULL,
    declarer_fingerprint TEXT CHECK (declarer_fingerprint IS NULL OR (length(declarer_fingerprint) = 64 AND declarer_fingerprint NOT GLOB '*[^0-9a-f]*')),
    declarer_name TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (set_id, proposal_id),
    FOREIGN KEY (set_id, proposal_id) REFERENCES proposals (set_id, id),
    FOREIGN KEY (set_id, for_id) REFERENCES proposals (set_id, id),
    CHECK (for_id <> proposal_id),
    CHECK ((declarer_fingerprint IS NULL) = (declarer_name IS NULL))
  ) STRICT;
  ```
  `minority_signers` gains `note TEXT` (null = a plain signature; `CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500)`) and its FK becomes `REFERENCES minority_reports (set_id, proposal_id)`. Null declarer = declared by an import.
- Produces (type, `core/snapshot.ts`): `minorityReport?: { for: string; declaredBy?: string; declaredAt: string; signers: Array<{ name: string; note?: string }> }` on `SnapProposal` (and so `FrozenProposal`). `signers` = `minority_signers` (`name`, `note` when set) by `created_at, rowid`; `declaredBy` absent when the declarer is null.
- Produces (test helper): `addProposal(db, { ..., minorityReport: { for, declaredBy?, declaredAt?, signers?: Array<{ name: string; note?: string }> } })` inserts the report row (fingerprint `"d".repeat(64)` when `declaredBy` is set) and one signer row per entry (fingerprints distinct).

- [ ] **Step 1:** In `schema.test.ts`, extend the table-name list with `minority_reports` and add `it("keeps one declaration per proposal, never for itself, a declarer named or not, and a signature only on a declared report")`: inserting a second row for the same proposal fails; `for_id = proposal_id` fails; fingerprint without name fails; a `minority_signers` row with no report fails (FK).
- [ ] **Step 2:** Rewrite `snapshot.test.ts:86-105` as `it("carries the declaration with its declarer, date and the people who signed in the app, in order, and nothing on an undeclared proposal")`: report on A for B declared by "Dee Declarer" at `2026-11-20T00:00:00Z`, signers Dee Declarer, and Sam Signer with the note "Except the second paragraph" → `{ for: "B", declaredBy: "Dee Declarer", declaredAt: "2026-11-20T00:00:00Z", signers: [{ name: "Dee Declarer" }, { name: "Sam Signer", note: "Except the second paragraph" }] }`; B has no `minorityReport`; an import declaration (no declarer) has no `declaredBy` key. Keep the same-name test (two "Pat Smith" → two entries); the schema test also refuses an empty note and one over 500 characters.
- [ ] **Step 3:** Run `npm --prefix app test -- worker/schema.test.ts worker/snapshot.test.ts`; expect FAIL.
- [ ] **Step 4:** Implement: schema; snapshot statement `SELECT set_id, proposal_id, for_id, declarer_name, created_at FROM minority_reports` added to the batch (the signer statement stays); drop `withSigners`; remove `minority_report_json` from every SELECT/INSERT and from `revisionRow` (`carried` becomes `{ origin, report }`). Fix `propose.test.ts:257-264` and `read.test.ts:183` to the new shapes.
- [ ] **Step 5:** `npm --prefix app test` and `npm --prefix app run typecheck`; expect PASS (Tasks 2-4 files may fail typecheck until done: if so, finish Task 2's `seed.ts` and Task 4's `backup.ts` column lists here and leave their tests to those tasks).
- [ ] **Step 6:** Commit point: "Minority reports get their own table; the snapshot carries declarer, date and app signatures (#10 slice 4)".

### Task 2: Seed import and the Python oracle

**Files:**
- Modify: `app/worker/seed.ts:139-150` (`minority_report: { for }`), `app/worker/admin.ts:180-195` (insert the declaration after the proposals)
- Modify: `tools/build_snapshot_local.py:126-130`
- Test: `app/worker/admin.test.ts`

**Interfaces:**
- Consumes: Task 1 table.
- Produces: seed key `minority_report: { for: "<proposal id in this seed>" }` (exactly one key). Writes `minority_reports` with null declarer, `created_at` = the import's `now`. No signer rows. No "decided" check (an import records history the app did not see).

- [ ] **Step 1:** Tests in `admin.test.ts`: `it("a seed declares a minority report for another proposal of the seed, with no declarer and no signers")` (snapshot shows `{ for: "B", declaredAt: <now>, signers: [] }`); `it("refuses a minority_report that names itself, a proposal not in the seed, or carries signers")` → 400 naming `minority_report`.
- [ ] **Step 2:** Run, expect FAIL; implement (validate `for` against the seed's ids after the loop; reject `for === id`); run, expect PASS.
- [ ] **Step 3:** Python: emit `minorityReport = {"for": mr["for"], "signers": []}` and drop the signer redaction branch; `uv run tools/test_merge.py` and `npm --prefix app test` (the oracle comparison) PASS. Check `tools/test_redact.py:49` still reads (it iterates `signers`; empty is fine).
- [ ] **Step 4:** Commit point.

### Task 3: Declare and undeclare (red-first)

**Files:**
- Modify: `app/worker/reports.ts` (`minorityReport`), `app/worker/write.ts:94` (keys gain `"for"`)
- Modify: `app/src/core/client.ts` `WORDS` (new codes)
- Test: `app/worker/reports.test.ts`

**Interfaces:**
- Request: `POST /api/proposal/<n>/minority-report { set, action: "declare", for: "<proposal id>", note? }`, `{ set, action: "sign", note? }` and `{ set, action: "undeclare" }`. `for` only with `declare` (400 otherwise); `note` only with `declare` and `sign`, one line of at most 500 characters or 400; `id` only with `remove` (unchanged). `write.ts` keys gain `"for"` and `"note"`.
- Who: `declare` and `undeclare` = `MAY.propose` (member, chair). `undeclare` only by the declarer (fingerprint match), once no one else's name is on it. No one removes another's signature: the `remove` action and the route's `id` key are deleted (operator, 2026-11-21).
- Refusals (in this order, after the 403 role check): `404 not-found` (no proposal `n`); `409 already-declared`; `409 not-open` (substitute not `open`); `409 bad-target` (`for` missing from the set, or `for` is an amendment, i.e. `parent_id IS NOT NULL`); `409 not-decided` (target `lock_state <> 'decided'`); `409 not-permitted` (effective rule). Undeclare: `409 not-minority-report`; `403 forbidden` (not chair, not declarer); `409 has-signers` (declarer, others signed).
- Batch for `declare`: `roleGuard`; guard substitute still `open` with no declaration; guard target still `lock_state = 'decided'` and `parent_id IS NULL`; guard rules unchanged (the existing `sign` guard); `INSERT INTO minority_reports` (declarer fingerprint and attested `member.name`, `now`); `INSERT INTO minority_signers` for the declarer (with `note`); `bump`; `readVersion`.
- Batch for `undeclare`: `roleGuard`; guard the declaration as read (same `for_id`, same declarer) and, on the declarer path, `(SELECT count(*) FROM minority_signers ...) = 1`; `DELETE FROM minority_signers` then `DELETE FROM minority_reports` for the proposal; `bump`; `readVersion`. Allowed when the rule bars minority reports (cleanup).
- `sign` with a note on an existing signature replaces it (`INSERT ... ON CONFLICT (set_id, proposal_id, fingerprint) DO UPDATE SET note = excluded.note`), and the "already so: nothing to write" shortcut applies only when the stored note equals the sent one. `sign`'s `carries` now reads `EXISTS (SELECT 1 FROM minority_reports ...)`, in the read and in the guard. `sign` stays open after the target is reconsidered (no check on the target).
- New `WORDS`: `already-declared`: "This proposal is already a minority report."; `bad-target`: "That proposal cannot be answered by a minority report."; `not-decided`: "The committee has not decided that proposal."; `has-signers`: "Others have signed; only the chair can withdraw the declaration now."; `not-minority-report` (if missing): "This proposal is not a minority report.".

- [ ] **Step 1: Write the failing tests** in `describe("declaring a minority report")`, each asserting status, `error`, and the table rows after:
  - `"a member declares a proposal for a decided one, and is its first signer"` (rows: report with Pat's fingerprint and name; one signer, Pat; `data_version` +1)
  - `"an alternate, a stranger, another set's chair and an admin who is not a member of the set are refused 403 before anything is read"`
  - `"refuses itself, a proposal of another set, an amendment, and one the committee has not decided"` (`bad-target` ×3, `not-decided`)
  - `"refuses a second declaration, a withdrawn or folded substitute, and a set or instance that bars minority reports"`
  - `"declares on someone else's proposal"`
  - `"a signature carries a one-line note; signing again replaces it, signing with no note clears it, and a note with a line break, a NUL or over 500 characters is refused 400"` (RONR 51:71)
  - `"a declaration may carry the declarer's note"`
  - `"a declaration racing a reconsideration of the target is refused and writes nothing"` (`afterRead` reconsiders → 409 `conflict`)
  - `"two members with the same name both sign, as two signatures"` (Review Focus 1)
  - `"a signature racing a withdrawal of the substitute is refused"` (Review Focus 3)
  - `"sign stays open after the target is reconsidered"`
  - `describe("undeclaring")`: `"the declarer withdraws it while the only signer"`; `"the declarer is refused once another has signed (has-signers), the chair is not, and the signatures go with it"` (Review Focus 4); `"a member who did not declare is refused 403"`; `"undeclare works where the rule bars minority reports"`; `"undeclare racing a new signature is refused (conflict)"`.
- [ ] **Step 2:** Run `npm --prefix app test -- worker/reports.test.ts`; expect FAIL on every new case. Rewrite the existing sign/unsign/remove fixtures to declare through `addProposal({ minorityReport })` (Task 1 helper).
- [ ] **Step 3:** Implement in `reports.ts`; mutation-check each new guard (disable it, a test must fail).
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Commit point.

### Task 4: Backup and restore

**Files:**
- Modify: `app/worker/backup.ts` (`TABLES` gains `minorityReports` before `minoritySigners`; remove `minority_report_json` from `proposalRevisions` and `signedOk`; restore checks; insert order); `app/worker/write.ts` restore keys gain `"minorityReports"`
- Test: `app/worker/backup.test.ts`

**Interfaces:**
- Archive key `minorityReports`: rows `{ set_id, proposal_id, for_id, declarer_fingerprint, declarer_name, created_at }`; `minoritySigners` rows gain `note` (`t?`), refused when empty, over 500 characters or holding a line break or NUL (`t, t, t, t?, t?, t`), pk `["set_id", "proposal_id"]`.
- Restore refuses (message names the row): report on no proposal; `for_id` not a proposal of the same set; `for_id = proposal_id`; fingerprint not 64 hex; fingerprint without name or name without fingerprint; name the roster refuses (`named`); a `minoritySigners` row whose `(set_id, proposal_id)` has no report (Review Focus 5); the same report twice; a signer note the signing endpoint would refuse.

- [ ] **Step 1:** Extend the round-trip test (keys list gains `minorityReports`; rows equal after restore) and the tamper table at `backup.test.ts:359-384` with one case per refusal above; drop the `minority_report_json` tamper case.
- [ ] **Step 2:** Run, expect FAIL; implement; run, expect PASS.
- [ ] **Step 3:** Commit point.

### Task 5: Redaction and the core helper (redaction red-first)

**Files:**
- Modify: `app/src/core/redact.ts:46` (`minority`)
- Create: `app/src/core/minority.ts`
- Test: `app/src/core/redact.test.ts`, `app/src/core/minority.test.ts`, `app/worker/read.test.ts` (sentinel through the served snapshot)

**Interfaces:**
- `redact.ts` `minority(m)` → `{ for, declaredAt, signers: signers.map((x) => ({ name: ANONYMOUS, ...(x.note !== undefined && { note: x.note }) })), ...(declaredBy !== undefined && { declaredBy: ANONYMOUS }) }` (a note is free prose, kept, as comment bodies are).
- `core/minority.ts`:
  ```ts
  export type Rule = { allowed: boolean; minSigners: number; basis: string };
  export function ruleFor(snap: Snapshot, set: SetSnapshot): Rule; // per field, set over instance; basis default "RONR"
  export type MinorityView = {
    for: SnapProposal | undefined;           // the target, if still in the set
    signers: Array<{ name: string; note?: string }>;
    declaredBy?: string;
    needs: number;                           // max(0, minSigners - signers.length)
    reconsidered: boolean;                   // target has a reconsideration after declaredAt and no standing decision now
    flags: Array<{ name: string; vote: string }>; // signers on the target's standing (else latest) decision's roll recorded as other than "no" (SPEC §5)
  };
  export function minorityView(snap: Snapshot, set: SetSnapshot, p: SnapProposal): MinorityView | null;
  export function reportsAgainst(set: SetSnapshot, p: SnapProposal): SnapProposal[];  // proposals whose minorityReport.for === p.id, by number
  export function declarable(set: SetSnapshot, p: SnapProposal): SnapProposal[];      // open top-level proposals other than p with standingDecision(set, x) !== null, by number
  ```
  Uses `standingDecision` from `core/decision.ts`.

- [ ] **Step 1 (red-first):** `redact.test.ts`: replace the prose sentinel with `{ for: "B", declaredBy: "S-declarer", declaredAt: "2026-11-20T00:00:00Z", signers: [{ name: "S-signer-1", note: "Prose stays" }, { name: "S-signer-2" }] }` on the live and frozen proposals; assert no `S-` string survives anywhere in the redacted JSON, `declaredBy` is `ANONYMOUS`, `for` and `declaredAt` kept. Same sentinel in `read.test.ts:183` via `addProposal`. Run; expect FAIL on `declaredBy`.
- [ ] **Step 2:** Implement `minority`; run; expect PASS.
- [ ] **Step 3:** `minority.test.ts`: `ruleFor` (instance only; set overrides `allowed` only; default basis "RONR"); `minorityView` `needs` below/at/above `minSigners`; `reconsidered` true after decide→reconsider, false again after decide→reconsider→decide (Review Focus 2); `flags` names a signer recorded `yes`, `abstain` or `absent`, not one recorded `no`, and none when the roll is missing (redacted); `reportsAgainst` order; `declarable` excludes self, amendments, undecided and withdrawn.
- [ ] **Step 4:** Implement; run `npm --prefix app test -- src/core/minority.test.ts`; expect PASS.
- [ ] **Step 5:** Commit point.

Decision on `flags`: SPEC §5 (as kept by the 2026-11-21 RONR audit) flags "a signer not recorded as voting against it". RONR 51:64's test is concurrence with the report, not the vote, so the flag only informs the reader and is never a refusal.

### Task 6: Proposal page

**Files:**
- Modify: `app/src/screens/Proposal.svelte` (actions list ~line 227-244; aside after the zones ~line 620; a Declare sheet beside the Reconsider sheet ~line 782)
- Test: `app/e2e/proposal.spec.ts` (patched snapshot via `patch`, writes via `mockWrites`), `app/e2e/backend/backend.spec.ts`

**Interfaces:**
- Consumes: `minorityView`, `reportsAgainst`, `declarable`, `ruleFor` (Task 5); `act`/`send` as the other actions use them.
- Zone 2 actions: "Declare as minority report" (member/chair, rule allowed, proposal open, not already declared, `declarable` non-empty) opens a sheet with one `<select>` of `declarable` proposals ("#N title"), the same optional note line as Sign, and Declare; "Sign" opens a small sheet with one optional line, "What you do not agree with (optional)", and Sign (member/chair, allowed, open, declared, caller's name not among signers, or redacted); a signer sees "Change my note" there too, which re-posts `sign` with the new note; "Withdraw my signature" (any role in the set, declared, caller's name among signers, or redacted).
- Section "Minority report for #N" (on a declared substitute, below the zones): link to #N; signer list, each with the signer's note beneath the name and any flag beside it; "Needs N more signers" when `needs > 0`; "The decision it answered was reconsidered" when `reconsidered`; "Withdraw the declaration" for the caller when they are `declaredBy` and the only signer. No chair controls.
- Section "Minority reports" on a target with `reportsAgainst` non-empty: one link per report with signer count.
- When `ruleFor(...).allowed` is false and the proposal is declared: the note "Minority reports are not permitted (basis)", the list stays read-only, no controls.
- Name matching is a shortcut: `// shortcut: matches the signed-in name, so a namesake sees the wrong button; upgrade by serving the caller's own signatures from /api/session.`

- [ ] **Step 1:** Specs in `proposal.spec.ts`: `"a member declares a proposal as the minority report for a decided one"` (sheet lists only decided top-level proposals; POST body `{ set: "lpo", action: "declare", for: "<id>" }`); `"a declared report shows its signers, how many more it needs, and Sign"`; `"a signature can carry a note, shown under the name, and the signer can change it"` (POST body `{ action: "sign", note }`); `"a signer sees Withdraw my signature, not Sign"`; `"the chair sees no control over another's report"`; `"the target lists its minority reports"`; `"a reconsidered target shows the note and signing stays open"`; `"where minority reports are barred, the note and no controls"`; `"a signer recorded yes, abstain or absent on the roll is flagged, one recorded no is not"`; `"a redacted instance shows Committee member signers and no flag"`.
- [ ] **Step 2:** Backend spec in `backend.spec.ts`: `"declare, sign as another member with a note, withdraw it, and the declarer withdraws the declaration, against the real Worker"` (switch identity, `page.reload()` after each switch).
- [ ] **Step 3:** Implement; check DESIGN.md review checklist and `app/design.html`.
- [ ] **Step 4:** `npm --prefix app test && npm --prefix app run typecheck && npm --prefix app run build`, kill stale `vite preview`/`workerd`, then `npm --prefix app run e2e && npm --prefix app run e2e:backend`; expect all PASS.
- [ ] **Step 5:** Commit point.

### Task 7: SPEC

**Files:** `SPEC.md` §5 keeps its Provisional note, narrowed to the three points the book is silent on (above); the other minority-report statements cite 51:64-71. Also `SPEC.md` §1 table (thirteen tables), §5 Minority reports (declare/undeclare, who, refusals, reconsideration and withdrawal behaviour, flags), §7 (`minorityReport` shape, backup `minorityReports`), §10 table list (new item; `proposal_revisions` loses `minority_report_json`; `minority_signers` FK), §10 role table (`member`: declare, sign, withdraw own; the chair has no minority-report power beyond a member's), §5 drops "the chair may remove a signer" (D2 reversed, RONR 51:64-71), §17 (`minority_report: {for}`), §20 (declarer is the verified caller; declarer name redacted; fingerprint never served). §5 also states the signature note (RONR 51:71): optional, one line, replaced by signing again.

- [ ] **Step 1:** Edit; `grep -n "minority_report_json" SPEC.md` returns only the `instance_settings` column.
- [ ] **Step 2:** Final full verification (Task 6 Step 4), then the CLAUDE.md ticket workflow: Opus read-only review, fix every finding, re-verify; comment "Landed in <sha>: slice 4 ..." on #10 and close it after the operator pushes.
