# Ticket #10 Slice 1: Proposal zones and the decision dialog — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Proposal aside into two zones (Stage and decision; Take part and read), add the
"Record the committee's decision" dialog (tally, roll call, without objection, as amended, guidance),
Reconsider, "Revised <date>", the `condition:` / `origin:` lines and the StatusChip suffixes.

**Architecture:** Two snapshot fields come from the Worker (`StatusEntry.id`, `SnapProposal.revisedAt`)
and pass the redaction allowlist. Pure helpers (stage text, roll tally, guidance projection, the
standing decision) live in `app/src/core/decision.ts`. `Proposal.svelte` splits its `actions` list
into two zone lists and gains two sheets; status writes to `POST /api/status` are unchanged.

**Tech Stack:** Svelte 5, TypeScript, Cloudflare Worker + D1 (vitest with local SQLite), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-21-ticket-10-decision-ui-design.md` (Slice 1), with issue #10
items 1–3, 7, 8 and `SPEC.md` §5, §7, §8 item 3.

## Global Constraints

- Read `docs/design/DESIGN.md` and open `app/design.html` before touching any screen or CSS; token-only styling; no literal colours, sizes, spaces, radii or durations; shared `ui.css` classes affect every screen (Trap 1).
- `core/` modules import no Svelte or CSS.
- No organization-specific text in engine code: status labels and rule text come from `set.config`.
- Never infer passage or quorum from counts; missing guidance reads exactly `Rule not configured`.
- Every write goes through `act(...)` / `saveWrite`; never repeat an uncertain write.
- `redact.ts` rebuilds from an explicit allowlist: every new field is added there with a sentinel test.
- Pre-release: edit types and formats in place; no compatibility shims.
- Verify order: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run build`, then Playwright (`e2e`, `e2e:backend`); kill stale `vite preview`/`workerd` first (Traps 4, 4a).

## Review Focus

1. A proposal whose standing decision was reconsidered (status history: decided → reconsider): stage shows draft and Reconsider is not offered again for the old entry. Test in Task 2 (`standingDecision`).
2. A decided status with no tally and no `withoutObjection` (imported record): stage reads "<label>" with no count, no crash. Test in Task 2 (`stageOf`).
3. `committee_rules` present with only `quorum`: recommendation reads `Rule not configured`, quorum shows label, detail, basis. Test in Task 2 (`guidanceOf`).
4. Roll call where everyone is `absent`: tally 0–0–0 is sent as the roll's own count; the Worker computes it anyway. Test in Task 2 (`rollTally`).
5. Redacted instance: `id` and `revisedAt` survive redaction, roll names do not. Test in Task 1.

---

### Task 1: Snapshot fields `StatusEntry.id` and `SnapProposal.revisedAt`

**Files:**
- Modify: `app/src/core/snapshot.ts` (types), `app/worker/snapshot.ts` (`statusEntry`, proposals query, proposal object), `app/src/core/redact.ts` (`status()`, `proposal()` and the second proposal rebuilder near line 81)
- Test: `app/worker/snapshot.test.ts`, `app/src/core/redact.test.ts`
- Docs: `SPEC.md` §7 type block (`Recorded`/`StatusEntry`, `SnapProposal`)

**Interfaces:**
- Produces: `StatusEntry.id: string` (stringified `status_events.id`); `SnapProposal.revisedAt?: string` (ISO `created_at` of the newest revision with `reason IN ('edit','fold')`; absent when none).

- [ ] **Step 1: Failing tests.** In `snapshot.test.ts`: `it("status entries carry their event id")` records a status and asserts `statusHistory[0].id === String(<inserted status_events.id>)`; `it("revisedAt is the newest edit or fold, never a rebase")` creates a proposal, edits it, rebases it, and asserts `revisedAt` equals the edit revision's `created_at`; a fresh proposal has `revisedAt === undefined`. In `redact.test.ts`: a sentinel entry with `id: "7"` and a proposal with `revisedAt: "2026-11-01T00:00:00Z"` keep both after `redact`.
- [ ] **Step 2:** `npm --prefix app test -- snapshot redact` → the new cases FAIL.
- [ ] **Step 3:** Implement. `statusEntry` adds `id: s(r["id"])` (already selected). Proposals query adds `(SELECT MAX(r2.created_at) FROM proposal_revisions r2 WHERE r2.set_id = p.set_id AND r2.proposal_id = p.id AND r2.reason IN ('edit', 'fold')) AS revised_at`; the object adds `...opt(p["revised_at"], (revisedAt) => ({ revisedAt }))`. Redaction carries both. Update SPEC §7 types.
- [ ] **Step 4:** Tests PASS; `npm --prefix app run typecheck` clean.
- [ ] **Step 5:** Operator commits (assistant never runs git writes).

### Task 2: Core decision helpers

**Files:**
- Create: `app/src/core/decision.ts`
- Test: `app/src/core/decision.test.ts`

**Interfaces:**
- Consumes: `SetSnapshot`, `SnapProposal`, `StatusEntry`, `StatusDef` from `core/snapshot.ts`; `Rule` shape `{ articles?: string[]; label: string; detail?: string; basis?: string }`.
- Produces:
  - `type Stage = { kind: "draft" | "considering" | "decided"; text: string; entry: StatusEntry | null }`
  - `stageOf(set: SetSnapshot, p: SnapProposal): Stage`
  - `standingDecision(set: SetSnapshot, p: SnapProposal): StatusEntry | null` — the latest `statusHistory` entry whose status def is `decided` and which no later entry `reconsiders` (by `id`); null when the proposal is not `decided`-locked.
  - `rollTally(roll: Array<{ member: string; vote: "yes" | "no" | "abstain" | "absent" }>): { yes: number; no: number; abstain: number }`
  - `type Guidance = { title: string; rule: { label: string; detail?: string; basis?: string } | null }`
  - `guidanceOf(set: SetSnapshot): Guidance[]` — exactly two entries in order: `"Committee recommendation"` (`committee_rules.recommendation`), `"Committee quorum"` (`committee_rules.quorum`); `rule: null` when absent.
  - `mannerText(e: StatusEntry): string` — `"7–2–0"` from a tally, `"without objection"`, or `""`; append `" · as amended"` when `asAmended`.

- [ ] **Step 1: Failing tests** (`decision.test.ts`), using a minimal set built in the test:
  - `stageOf` draft → `{ kind: "draft", text: "Draft: the author may still revise" }`.
  - locked, not decided → `{ kind: "considering", text: "Under consideration: the wording is frozen; propose an amendment to change it" }`.
  - decided with tally 7/2/0 and label "Recommended" → `text: "Recommended 7–2–0"`, `entry` is that entry.
  - decided, no tally, no `withoutObjection` → `text: "Recommended"` (Review Focus 2).
  - `withoutObjection: true, asAmended: true` → `mannerText` is `"without objection · as amended"`.
  - `standingDecision`: history `[decided id "1", status reconsiders "1" id "2"]` with proposal unlocked → `null` (Review Focus 1); `[decided "1"]` locked → entry `"1"`.
  - `rollTally([{yes},{no},{absent},{yes}])` → `{yes:2,no:1,abstain:0}`; all absent → `{0,0,0}` (Review Focus 4).
  - `guidanceOf` with only `quorum: {label:"Majority of members", basis:"Bylaws Art. IV"}` → `[{title:"Committee recommendation", rule:null}, {title:"Committee quorum", rule:{label:"Majority of members", basis:"Bylaws Art. IV"}}]` (Review Focus 3).
- [ ] **Step 2:** `npm --prefix app test -- decision` → FAIL (module missing).
- [ ] **Step 3:** Implement. Stage text for decided is `` `${label} ${mannerText(entry)}`.trim() `` with label from `set.config.statuses`. Locked-and-decided is `p.locked && statusDef(p.status)?.decided === true` (stored `status_id`/`lock_state` are authoritative).
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Operator commits.

### Task 3: StatusChip suffixes and history entries

**Files:**
- Modify: `app/src/StatusChip.svelte`, `app/src/screens/Proposal.svelte` (history list), `app/design.html` (chip examples)
- Test: `app/e2e/components.spec.ts`

**Interfaces:**
- Consumes: `mannerText` is not used by the chip (counts only, no names); the chip reads `entry.withoutObjection` / `entry.asAmended`.

- [ ] **Step 1: Failing Playwright test** `chip shows without objection and as amended` on `design.html`: a chip for an entry with `withoutObjection: true` reads `Recommended · without objection`; with `asAmended: true` and tally 5–1–0 reads `Recommended 5–1–0 as amended` (DESIGN §3).
- [ ] **Step 2:** Build, run the spec → FAIL.
- [ ] **Step 3:** Chip: append ` · without objection` when `withoutObjection`, ` as amended` when `asAmended`; `title` matches the text. History entries in Proposal: after the tally show `· without objection` / `· as amended`; when `s.roll` is present, a `<details>` "Roll call" listing `member: vote` (redacted snapshots have no roll, so nothing renders).
- [ ] **Step 4:** PASS; DESIGN.md review checklist run on the chip.
- [ ] **Step 5:** Operator commits.

### Task 4: Two-zone aside, metadata lines, Read in context

**Files:**
- Modify: `app/src/screens/Proposal.svelte`, `app/src/ui.css` only if a shared class is needed (then `app/design.html`), `docs/design/DESIGN.md` §8 Proposal entry
- Test: `app/e2e/proposal.spec.ts`

**Interfaces:**
- Consumes: `stageOf`, `standingDecision` (Task 2); `revisedAt` (Task 1); `remembered` from `core/state.ts`; `hashFor({ kind: "combine", set, sel })` from `core/route.ts`.
- Produces: in Proposal.svelte, `zone1: Action[]` and `zone2: Action[]` replacing `actions`; the mobile tray uses `[...zone1, ...zone2]` with the existing primary/More logic.

- [ ] **Step 1: Failing Playwright tests** in `proposal.spec.ts`:
  - `stage card reads the lock state`: a draft shows `Draft: the author may still revise`; a locked proposal shows the considering sentence; a decided fixture shows `<label> <tally>`.
  - `lifecycle controls live only in Stage and decision`: as chair, `Mark under consideration` is inside the region named "Stage and decision" and not inside "Take part and read"; as member, the zone holds no chair-only control.
  - `Read in context`: with no remembered selection the link goes to `#/<set>/combine?sel=<id>`; after selecting another proposal on Proposals, the button reads `Add to combination` and the URL's `sel` holds both ids.
  - `meta lines`: a proposal with `revisedAt` shows `Revised <fmtDate>`; an alternative with `condition` shows `condition: <text>`; one with `origin` shows it under the title.
- [ ] **Step 2:** `npm --prefix app test && npm --prefix app run build && npm --prefix app run e2e -- proposal` → new cases FAIL.
- [ ] **Step 3:** Implement. Zone 1 is a `<section aria-label="Stage and decision">` card with the stage text, then lifecycle buttons: Mark under consideration / Return to drafting (`isChair`), Record the committee's decision (Task 5) when any eligible status is `decided`, Set status when any eligible status is not `decided`, Reconsider (Task 5) when `isChair && standingDecision(...)`, Fold into #parent. Zone 2 is `<section aria-label="Take part and read">`: Read in context / Add to combination, Amend, Comment, Edit, Withdraw/Restore — same conditions as today's `actions`. Zone 1 renders for everyone (stage text); its buttons only for `inCommittee`. Set status's select lists only non-decided eligible statuses. Metadata: `Revised` in `.meta` when `revisedAt`; `condition:` as a `.meta` line; `origin:` as a `.meta` line under the `h1`.
- [ ] **Step 4:** PASS, plus the existing `proposal.spec.ts` and `mobile.spec.ts` cases (the tray).
- [ ] **Step 5:** Operator commits.

### Task 5: Record the committee's decision, and Reconsider

**Files:**
- Modify: `app/src/screens/Proposal.svelte` (two sheets), `app/src/core/client.ts` (reuse the roster read already there for `GET /api/members?set=`)
- Test: `app/e2e/backend/backend.spec.ts` (real Worker), `app/e2e/proposal.spec.ts` (static guidance text)

**Interfaces:**
- Consumes: `guidanceOf`, `rollTally`, `standingDecision` (Task 2); the existing roster read in `client.ts` returning `Roster`; `POST /api/status` body keys `status, expectedRev, date, note, ballot, tally | roll | withoutObjection, asAmended` and, for reconsider, `reconsidersEventId: number, note`.

- [ ] **Step 1: Failing tests.**
  - `proposal.spec.ts` `decision sheet shows guidance`: a set with no `committee_rules` shows `Committee recommendation` / `Rule not configured` and `Committee quorum` / `Rule not configured`; nothing in the sheet states a pass or fail.
  - `backend.spec.ts` `chair records a decision without objection`: sheet → manner `Without objection` → submit; the chip reads `… · without objection`; the tally fields are not sent (Worker would 400).
  - `backend.spec.ts` `chair records a roll call`: manner `Roll call` lists the set's member and chair names; choose votes; the shown tally updates via `rollTally`; after save the history's Roll call details list each name.
  - `backend.spec.ts` `as amended is pre-ticked after a fold`: fold an amendment, open the sheet, `As amended` is checked.
  - `backend.spec.ts` `chair reconsiders the standing decision`: Reconsider needs a note (submit disabled when blank); after save the stage reads draft and Reconsider is gone.
  - `backend.spec.ts` `member sees no roll call or reconsider`: as member, manner offers Count and Without objection only; no Reconsider.
- [ ] **Step 2:** Build, run → FAIL.
- [ ] **Step 3:** Implement the **Record the committee's decision** sheet: status select (eligible `decided` statuses), date, note, ballot, guidance block (each `guidanceOf` entry: title, then `label`, `detail`, `basis` or `Rule not configured`), manner as a `.seg` of Count / Roll call (only `isChair`) / Without objection, the matching fields, `As amended` checkbox defaulting to `children.some((c) => c.folded)`. Roll call loads the roster on first choice; a failed read shows the refusal text and keeps Count available. Send `expectedRev: proposal.revision` always (decided). Body carries exactly one of `tally`, `roll`, `withoutObjection: true`. Draft fields kept on refusal (`keepStatusDraft` pattern). **Reconsider** sheet: title `Reconsider #<id>?`, text `The decision stops standing and the wording can change again.`, required `Note` field, sends `{ set, number, event: "status", reconsidersEventId: Number(standing.id), note }`.
- [ ] **Step 4:** PASS; `npm --prefix app run e2e:backend` and `e2e` green.
- [ ] **Step 5:** Operator commits.

### Task 6: SPEC, DESIGN and issue sync

**Files:** `SPEC.md` §8 item 3 (zone contents as built, roll call chair-only and why), §7 types (if not done in Task 1); `docs/design/DESIGN.md` §8; issue #10 comment.

- [ ] **Step 1:** Update the docs to match what shipped; note roll-call entry is chair-only in the UI because the roster read is the chair's or an admin's (§10).
- [ ] **Step 2:** Full verify: `npm --prefix app test`, `typecheck`, `build`, `e2e`, `e2e:backend` all green.
- [ ] **Step 3:** Opus read-only review of the diff (ticket workflow step 2); fix every finding, nits included; re-verify.
- [ ] **Step 4:** Give the operator a one-line commit summary; after push, comment on #10 "Landed in <sha>: slice 1 … Still open: slices 2–4." (#10 stays open).
