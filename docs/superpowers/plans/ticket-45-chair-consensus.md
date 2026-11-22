# Chair consensus and agreed wording (#45) Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for implementation. Check off each step after verification. Work on main unless directed otherwise. Commit only when authorized.

**Goal:** Committees mostly work informally, and the chair records what they agreed. The chair previews spoken, pasted or saved wording against a proposal. Then, in one action each, the chair records **agreed wording** (a new revision of the same item) or a final **outcome by consensus**. Each write verifies the expected revision, persists exact wording, recorder, date and prior history atomically, and shows the actual manner in history and reports. The existing formal paths stay as they are, secondary and unchanged: Mark under consideration, Return to drafting, count, roll call, without objection and Amend.

**Architecture:** No new table and no new formal machinery. Agreed wording appends a `proposal_revisions` row with reason `agree`. The same D1 batch appends a `status_events` row of kind `agree` and advances `current_rev`. The event's `bound_rev` names the agreed revision and its new `from_rev` names the replaced one. `agree` changes neither status nor lock (`deriveState`): the item keeps its number, parent, status and stage, and an item under consideration now has the agreed revision as its wording under consideration. A consensus outcome is the existing `/api/status` decision with a new `consensus` manner flag beside `without_objection`. The preview reuses the #43/#49 passage editor in a new `agree` open mode.

**Tech stack:** Cloudflare Worker and D1, TypeScript, Svelte 5, Vitest and Playwright.

**Spec:** [Issue 45 and its #48 handoff comment][45], [SPEC][spec] §§1, 5, 7–10, 13, 20, the shipped [#48 suggestions][48] and [#49 live comparison][49]. The operator's scope change of 2026-11-22 governs: RONR compliance is not a requirement, and the issue's RONR cites (12:12, 12:91, 33:12–19) are background only, not acceptance criteria. So the issue's "record change without objection" (maker request plus consent) is **not** built; its formal equivalent remains Return to drafting, then the author's edit. #37's all-zero-tally refusal still applies to counted votes.

## Global constraints

- **No invented formality.** Nothing asks for or records a motion, maker request, second, tally or consent ceremony. UI text says what the record means, in plain words, without citations.
- **Pre-release.** Edit `schema.sql` and the archive column map in place. Add no migration and no snapshot or backup format version bump. Seeds stay unchanged. With no merge-rule change, the Python oracle and the fixtures stay untouched, and `npm test` confirms parity.
- **Write path.** Every new write passes through `handleWrite`: origin, sign-in, roster, limiter and key allowlist. The role is re-asserted inside the batch (`roleGuard`). A lost race is a whole-batch rollback, explained by a fresh check (the `edit()` pattern in `propose.ts`).
- **Test order.** Red-first for authorization, concurrency and redaction tests. Other tests can be written alongside the code.
- **UI.** Read `docs/design/DESIGN.md` first. Use tokens and `ui.css` classes only, plus the existing `Sheet`, `Seg`, `Redline` and `.timeline` components. Keep one gold button per layer. Actions a role cannot take are absent.
- **Privacy.** Committee-only suggestion provenance (#48) never reaches `status_events`, the snapshot, editions or the interim report.

## Operator decisions (plan default in brackets; change the named task if ruled otherwise)

1. **Where agreed wording can be recorded.** [Any open, undecided item, whether a draft or under consideration. On someone else's draft this appends a revision attributed to the chair, and the author can keep editing afterwards. The alternative is under consideration only. Task 3.]
2. **Child amendment under consideration.** [Refuse with `409 amendment-pending`. That child is locked on the old wording and could not be updated. This is a data reason, not RONR. Task 3.]
3. **What agreed wording may change.** [Wording (`changes`) and blank definitions only. Title, explanation, alternatives and condition carry over from the prior revision. Tasks 3 and 5.]
4. **A suggestion the chair used.** [The private record marks it used: "Used in the wording <chair> recorded as revision N". The public history never names the suggestion or its author. Task 3.]
5. **Decision sheet default.** [By consensus comes first and is preselected. Count, Roll call and Without objection follow. The alternative is nothing preselected, with Record decision off until a manner is chosen. Task 4.]
6. **One click for both.** Should the preview also offer "agree the wording and record the outcome"? [No: two distinct records, as SPEC §1 states. Tasks 4 and 5.]
7. **Project-wide RONR.** SPEC still states RONR-derived rules as requirements, for example third-degree refusal, stack rules, `note-required` and the Reconsider and decision help text. [Out of #45 scope. File a separate issue to restate them as optional background.]

## Review focus

- A decision, release, author edit or second agreement lands between the check and the commit. The lock, `current_rev` and last-event-id guards must reject it, and the re-check must name the reason (Task 3).
- An amendment is written on its parent's current text. A parent folded or edited meanwhile gives `stale-base`, never a silent rebase (Task 3).
- Package proposals ticked in the preview are comparison context only and never enter the recorded `changes` (Task 5).
- The suggestion ID and author must stay out of every anonymous, member, redacted and edition projection (Tasks 3 and 6).
- After an agreement, Return to drafting, passage suggestions and "wording under consideration" all follow the agreed revision (Task 3).

## Task 1: Store the manner and the agreed wording

**Files:** `app/worker/schema.sql`, `schema.test.ts`, `app/src/core/deriveState.ts` (+ test), `app/src/core/snapshot.ts`, `app/worker/snapshot.ts` (+ test), `app/src/core/redact.ts` (+ test), `app/worker/backup.ts` (+ test).

**Schema** (edit in place):

```sql
-- proposal_revisions.reason
CHECK (reason IN ('create', 'edit', 'file', 'rebase', 'fold', 'seed', 'agree'))
-- status_events
event_kind ... CHECK (event_kind IN ('status', 'consider', 'return_to_drafting', 'agree', 'withdraw', 'restore', 'fold', 'cycle-closed')),
consensus INTEGER NOT NULL DEFAULT 0 CHECK (consensus IN (0, 1)),   -- after without_objection
from_rev INTEGER,                                                  -- after bound_rev
FOREIGN KEY (set_id, proposal_id, from_rev) REFERENCES proposal_revisions (set_id, proposal_id, rev),
-- A reported consensus is its own manner (SPEC §5): never with a count, a roll or without objection.
CHECK (consensus = 0 OR (event_kind = 'status' AND without_objection = 0 AND tally_json IS NULL AND roll_json IS NULL)),
-- Agreed wording names the revision it replaced and the one agreed; it carries no vote.
CHECK ((from_rev IS NULL) = (event_kind <> 'agree')),
CHECK (event_kind <> 'agree' OR (bound_rev > from_rev AND without_objection = 0 AND tally_json IS NULL AND roll_json IS NULL))
```

**Snapshot types** (`core/snapshot.ts`):

- `Recorded` gains `consensus?: boolean`.
- `ConsiderationEntry` (the wording record) gains `action: "begin" | "release" | "agree"` and `fromRev?: number; fromWording?: Wording` (on `agree`, the replaced revision).
- `authorization` stays: the release's permission, or the agreement's optional note.

- [ ] Red-first in `redact.test.ts`. A consensus decision and an `agree` entry keep `consensus`, `fromRev`, `boundRev`, both wordings and the note prose. `by` becomes `ANONYMOUS`.
- [ ] Add these tests alongside:
  - `deriveState.test.ts`: `agree` leaves status and lock unchanged on a draft and on an item under consideration.
  - `schema.test.ts`: each new CHECK refuses its bad row. Cases: consensus with a tally, consensus with without objection, consensus on a non-status event, `agree` without `from_rev`, `from_rev >= bound_rev`, and `agree` with a tally.
  - `snapshot.test.ts`: a seeded begin, then agree, then a consensus decision produces `considerationHistory` `[begin r1, agree r1→r2]` with `wording` and `fromWording`. Both wordings still resolve after a later fold. `stateHistory` excludes `agree`. `revisedAt` moves on `agree`.
  - `backup.test.ts`: an `agree` event and a consensus decision round-trip. These archives get `400 invalid-archive` before anything is written:
    - a `from_rev` from another proposal
    - a `from_rev` below `filed_rev`
    - consensus with a tally
    - an `agree` row with no `from_rev`
- [ ] Run `(cd app && ./node_modules/.bin/vitest run src/core/deriveState.test.ts src/core/redact.test.ts worker/schema.test.ts worker/snapshot.test.ts worker/backup.test.ts)`. Expect the new cases to fail.
- [ ] Implement:
  - **`deriveState`:** add `"agree"` to `EventKind`, with a one-line comment that it changes wording, not status or lock.
  - **`worker/snapshot.ts` queries:**
    - Select `consensus, from_rev` in the events query.
    - The bound-rows query matches `e.bound_rev = r.rev OR e.from_rev = r.rev`.
    - `revised_at` reasons are `('edit', 'fold', 'agree')`.
  - **`worker/snapshot.ts` entries:**
    - `statusEntry` adds `consensus: true` when set.
    - `considerationEntry` maps `agree`: add `fromRev`, add `fromWording` via `wordingOf(p, from_rev, behind)`, and set `authorization` from `note` when present.
    - Add `agree` to the `considerationHistory` filter and to the `stateHistory` exclusion list.
  - **`redact.ts`:** rebuild the new fields field by field. The `wording()` helper handles `fromWording`.
  - **`backup.ts`:**
    - Add `consensus: "i", from_rev: "i?"` to the `statusEvents` cols.
    - Check `from_rev` exactly as `bound_rev` is checked at line 386, and mirror the new CHECKs in memory.
    - The `passageSuggestions` `applied` check (line 316) also accepts an applied revision whose reason is `agree` (the Task 3 link).

## Task 2: Consensus as a decision manner

**Files:** `app/worker/status.ts`, `status.test.ts`, `app/worker/write.ts` (add `"consensus"` to the `/api/status` keys), `app/src/core/client.ts` (the `manner-required` text leads with "by consensus").

- [ ] Write tests in `status.test.ts`:
  - **Accepted:** a decided status with `consensus: true` returns 201. It stores `consensus = 1`, `without_objection = 0`, no tally or roll, and a `bound_rev`.
  - **Bad request (`400 bad-request`):** `consensus` sent together with `withoutObjection`, with a tally (including all zeros) or with a roll. Also `consensus` sent on `consider`, on `return_to_drafting` or on a reconsideration.
  - **Manner required:** a decided status with no manner at all still returns `400 manner-required`, after the role check.
  - **Ordinary status:** it may carry `consensus`, as it may carry `withoutObjection`.
- [ ] Implement:
  - **`Req`:** add `consensus: boolean`.
  - **`parse()`:** a present non-boolean is `bad`. `consensus: true` together with `has("tally", "roll")` or `withoutObjection: true` is `bad`. Add `"consensus"` to the forbidden `has(...)` lists of consider, release and reconsider.
  - **Manner check:** it becomes `!cast && !req.withoutObjection && !req.consensus`.
  - **INSERT:** it writes `consensus`.
- [ ] Run `(cd app && ./node_modules/.bin/vitest run worker/status.test.ts)`.

## Task 3: `POST /api/proposal/<n>/agree`

**Files:**
- `app/worker/agree.ts` and `agree.test.ts` (new)
- `write.ts`: add the route
- `status.ts`: export helpers and fix the release lookup
- `passageIdeas.ts`: `PENDING_EVENT` and the suggestion view
- `app/src/core/passageIdeas.ts`: add `"recorded"` to `disposition`
- `passageIdeas.test.ts`

**Contract.** The route is `{ path: /^\/api\/proposal\/([1-9]\d{0,9})\/agree$/, keys: ["set", "expectedRev", "note", "date", "changes", "blanks", "suggestionId"], maxBytes: 1_300_000, run: agree }`.

Request: `{set, expectedRev, note?, date?, changes, blanks?, suggestionId?}`. Success: `201 {ok, id, number, revision, event, dataVersion}`.

1. **Parse (`400 bad-request`).**
   - `set` and `expectedRev` are parsed as in `edit()`.
   - An optional `note` uses `oneLine(…, 500)`.
   - `date` uses the same rule as `/api/status`. Export a `decisionDate(value, now)` helper from `status.ts`, built on `isDate` and `EARLIEST`.
   - `suggestionId` uses the UUID check.
   - Once the row is read, run `changes` and `blanks` through `parseDraft({ ...current revision's title, sections, alternatives and condition, blanks: body.blanks, changes: body.changes })`. A malformed draft is `400`.
2. **Who (`403 forbidden`).** The caller must be the set's chair (`member.roles[set] === "chair"`), checked before any read. The author cannot record the committee's agreement.
3. **Check**, which is re-run after a conflict. Refuse in this order:
   - `404 not-found`: no numbered proposal in the set.
   - `409 closed`: not open.
   - `409 decided`: a decision stands.
   - `409 stale-revision`: `expectedRev !== current_rev`.
   - `409 amendment-pending`: `CHILD_CONSIDERING`, exported from `status.ts` (Operator decision 2).
   - Base refusals from `baseRefusal(draft.changes, chainBases(db, set, parent_id))`: `400 unknown-document`, `409 stale-base` or `409 parent-closed`.
   - `409 text-unchanged`: the docId→text map of `changes` and the blanks equal the current revision's.
   - With a `suggestionId`: `404 not-found` if it is missing or belongs to another proposal, and `409 suggestion-reviewed` if it is already reviewed or offered.

   Also read the current lock and `lastEvent = MAX(status_events.id)` for the proposal.
4. **One batch**, in this order:
   1. `roleGuard(chair)`.
   2. A guard on the proposal: `state = 'open' AND lock_state = <lock read> AND current_rev = ?`.
   3. A guard that the last event id is unchanged.
   4. A guard: `NOT EXISTS CHILD_CONSIDERING`.
   5. `baseGuards(db, set, draft.changes, bases)`.
   6. With a suggestion, a guard that it is still open.
   7. `revisionRow(next, "agree")`, with the chair as editor and origin and report carried over.
   8. `UPDATE proposals SET current_rev, updated_at`.
   9. `INSERT status_events` with `event_kind 'agree'`, the current `status_id`, `bound_rev = next`, `from_rev = current`, recorder, `recorded_date`, note and `created_at`.
   10. With a suggestion, `UPDATE passage_suggestions SET reviewed_by = chair name, reviewed_at, applied_rev = next`.
   11. `bump`, then `readVersion`.
5. **Lost race.**
   - If the caller is no longer chair, answer `403`. Otherwise re-run the check and return its refusal, or `409 conflict`.
   - A duplicate submission, a retry after a lost response, and an author's edit racing the chair all fail on `expectedRev` (`409 stale-revision`). Nothing is written twice.
   - An exception rolls the whole batch back, and `handleWrite` answers `503`.
6. **The wording under consideration follows the agreement.**
   - In `status.ts`, Return to drafting releases the latest `consider`, `agree` or reconsideration.
   - In `passageIdeas.ts`, `PENDING_EVENT` adds `OR event_kind = 'agree'`.
   - The `SUGGESTIONS` select adds the applied revision's `reason`. The view maps `reason = 'agree'` to `disposition: "recorded"`.

- [ ] Write these red-first in `agree.test.ts`. Reuse the `status.test.ts` seed, `afterRead`, and the broken-batch pattern from `passageIdeas.test.ts`.
  - **Authorization:** each of these callers is refused and nothing is written:
    - the item's author (a member)
    - an alternate
    - another set's chair
    - an admin with no role in the set
    - a signed-out caller

    A chair demoted between check and commit gets `403`.
  - **Concurrency:** each case below writes no revision or event.
    - A stale `expectedRev` gets `409 stale-revision`.
    - After the check:
      - another session's decision gets `409 decided`
      - an author's edit on a draft gets `409 stale-revision`
      - another chair's agreement gets `409 stale-revision`
      - an adopted-text import gets `stale-base`
    - The same request sent twice gets one 201, then `409`. There is one revision and one event.
  - **Failure partway:** append a failing statement to the batch. The answer is `503`, and the revision, event, `current_rev`, `data_version` and suggestion are unchanged.
- [ ] Add these tests alongside:
  - **On an item under consideration:**
    - revision 2 has reason `agree`, the chair as editor, and the title and explanation carried over
    - status, lock, number and parent are unchanged, and no proposal row is added
    - the event has `from_rev 1`, `bound_rev 2`, and no note required
    - a later decision with `expectedRev: 2` binds revision 2
  - **On a draft (Operator decision 1):** the lock stays `draft`, and the author's next edit with `expectedRev: 2` succeeds.
  - **A secondary under consideration:** P, then A1 on P, then A2 on A1, each considered. Agreeing A2 writes on A1's current text and leaves P and A1 untouched. A primary folded meanwhile gives `stale-base`.
  - **Eligibility:**
    - a decided item gets `decided`
    - a withdrawn item gets `closed`
    - a child under consideration gets `amendment-pending`
    - unchanged text gets `text-unchanged`
    - a `tally` or `manner` key gets `400`, because neither is in the route keys
  - **Return to drafting after agreement:** its `bound_rev` is 2, and both wordings stay in the snapshot.
- [ ] Add these tests to `passageIdeas.test.ts`:
  - After an agreement, the considering target resolves revision 2. A review in flight against the old pending event gets `stale`.
  - With a `suggestionId`, the private read shows `applied_rev 2` and `disposition "recorded"`. A second suggestion against revision 1 stays open.
  - The suggestion's UUID and author name are absent from the anonymous, member and redacted `/api/snapshot`.
- [ ] Run `(cd app && ./node_modules/.bin/vitest run worker/agree.test.ts worker/status.test.ts worker/passageIdeas.test.ts worker/backup.test.ts worker/snapshot.test.ts)`.

## Task 4: Show the manner and the wording record

**Files:** `app/src/core/decision.ts` (+ test), `app/src/StatusChip.svelte`, `app/src/core/interim.ts` (+ test), `app/src/screens/Proposal.svelte`, `app/e2e/proposal.spec.ts`, `app/e2e/reports.spec.ts`, `app/e2e/backend/backend.spec.ts` (existing decision cases), `docs/design/DESIGN.md`, `app/design.html`.

- [ ] Core rendering:
  - **`mannerText`:** returns `by consensus` (test in `decision.test.ts`).
  - **`StatusChip`:** shows `" · by consensus"`.
  - **`interim.ts`:** prints `Manner: by consensus`. For each `agree` entry it prints `Wording agreed by consensus: revision N to M, recorded by X on <date>.`, then a `Note:` block when there is one (test in `interim.test.ts`).
- [ ] `Proposal.svelte` decision sheet (Operator decision 5):
  - The `Seg` options become `[By consensus, Count, Roll call (chair), Without objection]`, with `manner` defaulting to `"consensus"` in `openSheet`.
  - Help text for consensus: "The committee agreed. No count or roll call is recorded."
  - `submitDecision` sends `{ consensus: true }`.
  - Existing specs that rely on Count being preselected choose Count first. These are `proposal.spec.ts` "record the committee's decision from the sheet", "a refused status keeps what was typed", the count-field cases, and the `backend.spec.ts` cases "the chair records a decision" and "a roll call is checked". List each change in the handoff.
- [ ] `Proposal.svelte` history and wording record:
  - The history line adds ` · by consensus`.
  - Add a **Wording** `.timeline` built from `considerationHistory`:
    - "Under consideration · revision N"
    - "Wording agreed by consensus · revision N → M"
    - "Returned to drafting"
  - Each entry shows by, date and note as `.meta`, with a **View wording** button. On `agree` it also has **View earlier wording**, which calls `viewWording` with `{ boundRev: fromRev, wording: fromWording }`.
  - `considered` becomes `findLast` of `begin` or `agree`, only while the item is under consideration.
- [ ] Playwright:
  - In `proposal.spec.ts`:
    - The default decision sends `consensus: true`, with no count and no `withoutObjection`.
    - The patched history and the chip read "by consensus".
    - A patched `agree` entry renders, and both wording buttons open their redlines.
  - In `reports.spec.ts`, a package proposal decided by consensus shows its chip in the Report.
- [ ] Design docs:
  - `DESIGN.md` §3 chip forms: remove the stale "not built" line.
  - `DESIGN.md` §8: the decision `.seg` order and default, the Wording timeline, and the preview (Task 5).
  - `app/design.html`: add a `Recommended · by consensus` chip beside the existing one.

## Task 5: Preview wording and record the agreement

**Files:**
- `app/src/screens/Editor.svelte`, `Proposal.svelte`, `PassageSuggestions.svelte`
- `app/src/core/edit/draft.ts`: add `"agree"` to the `draftKey` modes
- `app/src/core/client.ts`
- `app/e2e/agree.spec.ts` (new)

**Interfaces:**
- `EditOpen.agree?: { suggestion?: { suggestionId; expectedRev; range; replacement; suggestedBy } }`.
- In `Proposal.svelte`, `edit.mode` and `choosing` gain `"agree"`. `startEdit("agree")` reuses `changedSeeds`. The `Editor` receives `proposal` for every mode except `amend`.

- [ ] Write `agree.spec.ts` first, using `mockWrites` and the `patch` and `proposal` helpers:
  1. **Chair on a pending item.**
     - **Preview wording** opens `Preview wording · #<id>`, showing the current revision and the struck old and inserted new wording.
     - **Record agreed wording** sends one POST to `/api/proposal/<n>/agree` with `expectedRev` = revision, `date`, and the edited document's full changes. There is no manner field and nothing goes to `/api/status`.
  2. **Chair on a draft.** The same flow is available (Operator decision 1).
  3. **Package context stays out.** Tick a proposal offered under Selected changes for the same passage (find one with `offersFor`, for example the #4.1 and #4.2 pair from `combine.spec.ts`), then type. The sent `changes` hold only the typed wording on the item's own text.
  4. **Member.** A member gets the preview only: no agreement fieldset, no record button, and Cancel (after the discard question) sends nothing.
  5. **Refused.** A `409 decided` answer keeps the dialog and the wording and shows the plain reason.
  6. **Decided item.** The preview is labelled "preview only" and offers no record.
  7. **Narrow screen.** At 360 px, the keyboard reaches the fieldset and the footer.

  Build, then run `npm --prefix app run e2e -- e2e/agree.spec.ts`. Expect failures at the missing action.
- [ ] `Proposal.svelte`:
  - Offer **Preview wording** when `proposing && proposal.state === "open"`. It goes in zone 1 for the chair while undecided and in zone 2 otherwise.
  - `previewSuggestion(suggestion, range, expectedRev)` carries the `offerWording` guards and opens `{ mode: "agree", passages: [seed], agree: { suggestion } }`.
  - Pass `onPreview` to `PassageSuggestions` only for the chair on an undecided item.
- [ ] `Editor.svelte`, preview behavior with `open.agree`:
  - **Typed start.** Passages start typed from the item's current wording: `text` is the suggestion's replacement or `initial`, and `span = [start, end]`. Ticked sources therefore feed only `comparePassage`, never `motionOf`.
  - **Draft storage.** Persist under mode `"agree"`, except when opened from a suggestion.
  - **Fields.** Hide title and explanation, and keep blanks.
  - **Wording.**
    - Title: `Preview wording · #id`.
    - Context line: "Revision N · draft | under consideration | decided: preview only".
    - Target sentence: "Recording replaces the wording of #id with what the committee agreed; it does not decide #id."
    - Show "Suggested by X" when opened from a suggestion.
  - **Stale.** The preview is also stale when the live item has been decided or closed.
- [ ] `Editor.svelte`, the chair's record controls on an undecided item:
  - Add a fieldset "Committee agreement" with "Note (optional)" and "Date agreed" (default today, max today).
  - The footer holds Cancel and **Record agreed wording**, the only gold button. It is absent for everyone else.
  - The `agree` save branch sends the contract above, with `changes: await editChanges(…)` and the `suggestionId` when opened from a suggestion.
  - On success the editor closes as edit mode does. Recovery also follows edit mode, with no replay.
- [ ] `PassageSuggestions.svelte`:
  - For `onPreview` on a draft or pending target, add **Open in preview** beside the author's Accept and the member's **Offer as amendment**.
  - Reuse the review sheet with the title "Review suggested wording" and the submit label "Open preview". When the source moved, the existing fresh comparison shows first.
  - For `disposition === "recorded"`, show "Used in the wording {reviewedBy} recorded as revision {appliedRev}".
- [ ] `client.ts`: change the `decided` wording if needed and keep the existing codes. No new refusal code is needed.
- [ ] Rebuild, then run `npm --prefix app run e2e -- e2e/agree.spec.ts e2e/editor.spec.ts e2e/proposal.spec.ts`.
- [ ] Take the DESIGN §12 screenshots of the Proposal page and the preview: 390×844, 820×1180 and 1440×900, each in light and dark, paired with `design.html`.

## Task 6: A pending secondary on the real Worker, SPEC, and verification

**Files:** `app/e2e/backend/backend.spec.ts`, `SPEC.md`.

- [ ] Append `test("the chair records agreed wording on a pending secondary from a suggestion, then an outcome by consensus")` at the end.
  - **Setup.**
    - Import `lp-national` as the #48 case does.
    - Add a member author, a peer and a chair with `sql`.
    - Read `/api/snapshot`.
    - Through `post`, create P on the adopted text with the document's sha as `baseSha`, then A1 on P and A2 on A1. Each child's `baseSha` is the sha256 of its parent's full text, computed with `node:crypto`.
    - The chair puts P, A1 and A2 under consideration (`consider`).
    - The peer posts a wording suggestion on A2.
  - **Chair in the browser.**
    - Open A2's suggestions, choose **Open in preview** and pick the passage.
    - Check "Suggested by" and the prefilled wording.
    - Press **Record agreed wording**.
  - **Assertions.**
    - The history reads "Wording agreed by consensus · revision 1 → 2", and still does after a reload.
    - **View earlier wording** shows revision 1.
    - A2 keeps its number, parent and Pending status, and the snapshot shows P and A1 unchanged.
    - The author's own `POST …/agree` gets `403`.
    - The suggestion reads "Used in the wording … recorded as revision 2".
    - The chair records A2 Adopted with the default **By consensus**; the history and the chip read "by consensus".
  - Run `npm --prefix app run e2e:backend -- -g "pending secondary"` after a fresh build.
- [ ] Update `SPEC.md`. Replace the "Under #45" forward references with the behavior as built, with no RONR cite as a requirement.
  - **§5:**
    - Add `'agree'` to the revision reasons and event kinds.
    - Add a bullet **Record agreed wording** with the contract, the refusals and the defaults from the operator decisions.
    - Add consensus to the manner bullet and to `manner-required`.
    - Note that formal consent, vote and release remain available.
  - **§7:**
    - D1 schema items 8 and 10: `consensus`, `from_rev` and the CHECKs.
    - Snapshot types: `Recorded.consensus` and the new `ConsiderationEntry` fields.
    - The write-route list: add `agree`.
  - **§8 item 3:** Preview wording and the Wording timeline.
  - **§9:** the chair's preview handoff and the "used" disposition under Suggestions; by consensus under Status; agreed wording on an item under consideration under Formal consideration.
  - **§10:** "Not a proxy" gains "record agreed wording".
  - **§13:** bullets for agreement, consensus and the pending secondary.
  - **§20, Trust boundaries and Elevation of privilege:** only the set's chair may append a revision to another member's item. The write is bound to `expectedRev`, keeps the prior wording, never decides and never creates an amendment.
  - **§20, Information disclosure:** suggestion provenance stays committee-only.
- [ ] Run the final verification in CLAUDE.md order and inspect each result:

  ```sh
  npm --prefix app test
  npm --prefix app run typecheck
  npm --prefix app run build
  pkill -f "vite preview" || true; pkill -f workerd || true; pkill -f "wrangler dev" || true
  npm --prefix app run e2e -- e2e/agree.spec.ts e2e/proposal.spec.ts e2e/editor.spec.ts e2e/reports.spec.ts
  npm --prefix app run e2e:backend -- -g "pending secondary"
  npm --prefix app run e2e
  npm --prefix app run e2e:backend
  git diff --check
  ```

- [ ] Hand off per the CLAUDE.md ticket workflow:
  - Send the diff to Opus for a read-only review, and fix every finding.
  - Re-verify.
  - File issues for anything deferred, including Operator decision 7.
  - Give the operator a one-line commit summary.
  - When closing, note on #45 that its formal "without objection" modification was dropped by the 2026-11-22 scope change.

[45]: https://github.com/LPOregon/librecanon/issues/45
[spec]: ../../../SPEC.md
[48]: ./2026-11-22-ticket-48-passage-ideas.md
[49]: ./2026-11-21-ticket-49-live-passage-comparison.md
