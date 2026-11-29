# Placement votes and count corrections implementation plan (#63)

> **For agentic workers:** Use superpowers:executing-plans for inline execution or superpowers:subagent-driven-development if delegated execution is requested. Track each step with its checkbox.

**Goal.** A chair can record a later vote about where a recommendation sits in the report, such as moving it to the reserve ("if time permits") list or cutting it to the after-action record. The chair can also append a sourced correction to a miscopied count or roll. The original recommendation, its count and its bound wording stay intact. Every consumer uses the effective placement and the corrected count: Select package, Report, Notice, interim record, chips and frozen editions. Earlier editions still reproduce what they published.

**Architecture.** Two new `status_events` kinds, `placement` and `correction`, each pointing at the event it concerns (`target_event_id`). `deriveState` ignores both, so status and lock never move. Two chair-only write routes in a new `app/worker/placement.ts` follow the `agree.ts` pattern: a check, then one guarded `commit` batch. The snapshot attaches placement votes to the proposal (`placementHistory`) and corrections to the entry they correct (`corrections`). Two pure helpers in `app/src/core/decision.ts`, `placementOf` and `countOf`, are the only interpretation of those records. `packageList`, `packageIds`, `mannerText` and `StatusChip` call them, so the existing consumers follow without their own logic.

**Stack and sources.** Svelte 5, TypeScript, D1 (SQLite under Miniflare in tests), Vitest and Playwright. Implement against [#63](https://github.com/LPOregon/librecanon/issues/63), [SPEC §5](../../../SPEC.md) (the tally is the vote on the question as put, clerical corrections, three kinds of status), §7 (schema, Snapshot, backups), §18 (frozen record), §20 (visibility and authority), and [DESIGN §3](../../design/DESIGN.md) (status chips). Context: #13 (consumer), #52 (rehearsal), #57 (help text), #64 (delegated recorder), #65 and #66. Leave changes uncommitted.

## Operator decisions (approved 2026-11-28)

The operator approved every recommended answer below on 2026-11-28. The tasks implement them.

1. **Which placements exist?** Should the engine fix three values, `primary` ("Main report"), `reserve` ("If time permits") and `cut` ("Removed from the report")? Or should "held" also be its own out-of-package value, separate from "cut"? Or should the set's config name the placements? **(Recommended)** Three fixed values. The committee's own words go in the required question text. The issue names only the two moves plus the way back, and a config vocabulary would add a validator and an Admin editor that nothing else needs yet. *Otherwise:* tasks 1, 3 and 5 gain one enum value and label (held). A configured vocabulary adds a `setConfig.ts` validator and an Admin field to task 3.
2. **Who may record placement votes and corrections?** **(Recommended)** The set's chair only, as for consider, reconsider and agree. #64 then extends both routes to a designated recorder. *Otherwise:* change task 2's role checks and authorization tests.
3. **What happens to a placement when its recommendation is reconsidered?** **(Recommended)** Each placement applies to the decision event it names. After that decision is reconsidered, its placements no longer apply. They stay in history, labelled "applied to a reconsidered decision", and a new recommendation starts again from its status's `in_package` flag. This is what SPEC §5 means by "placement decisions for that recommendation". *Otherwise:* `placementOf` in task 3 would ignore the target, and task 2 would allow a target other than the standing decision.
4. **Can a placement vote bring in an item whose standing decision is outside the package (for example, adding a not-recommended item to the report)?** **(Recommended)** No: `409 not-in-package`. Changing whether the committee recommends an item is a decision, and it goes through Reconsider and a new decision. *Otherwise:* task 2 accepts the event and task 3 lets `primary`/`reserve` override a status that is not `in_package`.
5. **What can a correction change?** **(Recommended)** Only the count: a tally or a roll on an event that already has one (a recommendation decision or a placement vote). It requires a one-line `reason` and a one-line `source`. It may give a roll or a tally, and as in `status.ts`, a roll's own count wins. The outcome, manner, date and reference cannot be corrected: a consent or consensus record has no count to correct. It is allowed whatever the proposal's state (open, withdrawn or cycle-closed), because it changes no state. This matches "a miscopied tally or roll" and keeps substantive change on the decision path. *Otherwise:* task 2 gains fields and refusals, and task 1 gains CHECKs.
6. **How do chips show reserve, cut and corrected counts?** **(Recommended)** Keep the status label and count, then add a text suffix inside the same chip: "Recommended 9–3–1 · if time permits" (gold), "Recommended 9–3–1 · removed from report" (quiet `.is-decided`, no gold), and "· corrected" after a corrected count. Below 40rem the count and "corrected" hide together. The placement word stays, so the meaning never rests on colour. *Otherwise:* only task 5's `StatusChip` text and DESIGN §3 rows change.
7. **Does a reserve item move in the report order?** **(Recommended)** No. It keeps its place in `report_order` and is labelled "If time permits" in the Report and Notice. SPEC §5 says nothing is ordered automatically, and #66 owns the agreed order. *Otherwise:* task 3's `packageList` would sort reserve items after primary ones.
8. **Who builds the frozen appendix of cut items in an edition?** **(Recommended)** #13, whose plan already lists "Freeze only the cleared fields of held/cut appendix entries". #63 supplies the record (`placementOf`, the frozen `placement` and `placementHistory`) and keeps cut items out of the package. Handover availability is checked through the Proposals list, the proposal page, the interim record's "Other proposals" and the backup. *Otherwise:* task 4 gains an `appendix` array in `StoredEdition`, plus its `editionDoc`, `redactEdition` and restore checks.

## Global constraints

- Pre-release: edit `app/worker/schema.sql`, the backup columns, the Snapshot and the edition record in place. No migrations, no reads that tolerate older rows, no format-version bumps (CLAUDE.md, SPEC §20).
- No unlock, Reconsider, vote inversion or inferred passage. The recorder states `carried` explicitly, and the Worker never derives it from the counts. A favorable count may mean a cut.
- The original event row is never updated. Corrections and placements are appended rows.
- Never render raw HTML. Question, reason and source are plain text that goes through the existing text nodes. Token-only styling, no new colours (DESIGN §2–3). Keep `ui.css` `.chip` untouched: the suffix is text.
- `redacted` strips every new structured name: placement and correction recorders, and their rolls (SPEC §7, §20). `redact.ts` rebuilds field by field, so a field that is not listed stays hidden.
- Red-first TDD only for authorization, concurrency and redaction (tasks 1, 2 and 4's marked tests, and task 3's redaction tests). Write the other tests alongside the code.

## Review focus

1. A correction or placement attaches to an event of another proposal or set, a later event, or a reconsidered decision (tasks 1–2).
2. Two tabs, a double click or a lost response record the same correction or placement twice (task 2).
3. A cut item, or an amendment under one, still reaches Select package, the Notice, `freezeEdition` or Combine's "Load recommended package" (task 3).
4. A redacted snapshot, edition or interim record leaks a correction recorder or a placement roll (tasks 3–4).
5. An edition published before a correction shows the corrected count, or a later edition shows the old one (task 4).
6. Colour alone tells reserve from cut, or a chip suffix truncates without a readable title (task 5).

## Test workflow

Run focused commands from `app/`. For red-first tests: write them, run the focused command, confirm the failure is at the stated assertion, implement, then rerun to green. Other tests are written alongside the code. Follow CLAUDE.md traps 3, 4 and 4a: `npm test` before `build`, `build` before `e2e`, and no piping that masks exit codes.

## Sequence and dependencies

Tasks 1 → 2 → 3 → 4 → 5 → 6 → 7. Task 3 needs task 1's columns. Task 4 needs task 3's helpers. Task 5 needs tasks 2–4. #13 consumes task 4's frozen fields. #64 widens task 2's role checks. #57 rewrites the help text that task 5 adds.

## 1. Store placement votes and corrections

**Contract.** In `app/worker/schema.sql` `status_events`:

- Add `'placement'` and `'correction'` to the `event_kind` CHECK.
- Add these columns:
  - `target_event_id INTEGER REFERENCES status_events (id)`
  - `placement TEXT CHECK (placement IS NULL OR placement IN ('primary', 'reserve', 'cut'))`
  - `carried INTEGER CHECK (carried IS NULL OR carried IN (0, 1))`
  - `question TEXT`
- Add these CHECKs, each with a one-line comment:
  - `(event_kind IN ('placement', 'correction')) = (target_event_id IS NOT NULL)`
  - `(event_kind = 'placement') = (placement IS NOT NULL AND carried IS NOT NULL AND length(trim(coalesce(question, ''))) > 0)`
  - A placement has `bound_rev IS NOT NULL`, `reconsiders_event_id IS NULL` and `as_amended = 0`.
  - A correction has nonblank `note` (the reason) and `ballot` (the source), `tally_json IS NOT NULL OR roll_json IS NOT NULL`, `without_objection = 0`, `consensus = 0`, `as_amended = 0`, `reconsiders_event_id IS NULL` and `bound_rev IS NULL`.
- Widen the consensus CHECK from `event_kind = 'status'` to `event_kind IN ('status', 'placement')`.

Other changes:

- In `app/src/core/deriveState.ts`, extend `EventKind` and the closing comment. The loop already leaves unknown kinds alone; a test pins it.
- In `app/worker/backup.ts` `TABLES.statusEvents.cols`, add `target_event_id: "i?", placement: "t?", carried: "i?", question: "t?"`.
- In the restore validator, next to the `reconsiders_event_id` check, require that `target_event_id` names an earlier event of the same proposal. For a placement, the target must be a `status` event with no `reconsiders_event_id`. For a correction, the target must be a `status` or `placement` event that has `tally_json` or `roll_json`. Run `tallyOk`/`rollOk` on the correction's counts, as for every row.
- In `app/worker/seedD1.ts` `addStatusEvent`, accept `target`, `placement`, `carried` and `question`.

- [ ] **Red tests (restore integrity, a backup boundary)** in `worker/backup.test.ts` under `describe("restore")` → `describe("an archive that is not what the engine writes")`, using its existing archive builder:

```ts
// a correction that names a later event, another proposal's event, or a consent-only decision
expect(res.status).toBe(400)
expect((await json(res)).problems).toEqual(expect.arrayContaining([expect.stringMatching(/target_event_id .* is no earlier event of the proposal/)]))
expect(await count("status_events")).toBe(before) // nothing written
// a placement whose target is a reconsideration row
expect((await json(res)).problems).toEqual(expect.arrayContaining([expect.stringMatching(/placement targets a decision/)]))
```

- [ ] **Round trip** in the same file's export tests: seed a recommendation (tally 9–2–1), a carried `cut` placement (tally 7–2–0), and a correction of the recommendation to 8–3–1. Export, restore into a second `openTestDb`, and `expect(restoredEvents).toEqual(originalEvents)`. The existing columns test (`describe("the archive's columns")`) must pass unchanged, because it compares the archive's columns with the schema's.
- [ ] `src/core/deriveState.test.ts`: extend "is not changed by withdraw, restore, fold or cycle-closed" with `placement` and `correction`, expecting `{ status: "recommended", lock: "decided" }`.
- [ ] `worker/schema.test.ts`: a direct INSERT of a placement without `question`, and of a correction without `ballot`, each throws a CHECK error.

**Run:** `npx vitest run worker/backup.test.ts worker/schema.test.ts src/core/deriveState.test.ts`

## 2. Record them through the Worker

**Contract.** New `app/worker/placement.ts` exporting `placement(ctx, [n])` and `correction(ctx, [n])`. Register both in `app/worker/write.ts` `ROUTES` next to `agree`:

- `{ path: /^\/api\/proposal\/([1-9]\d{0,9})\/placement$/, keys: ["set", "expectedRev", "expected", "question", "placement", "carried", "date", "ballot", "note", "tally", "roll", "withoutObjection", "consensus"], maxBytes: 50_000 }`
- `{ path: /^\/api\/proposal\/([1-9]\d{0,9})\/correction$/, keys: ["set", "corrects", "expected", "tally", "roll", "reason", "source", "date"], maxBytes: 50_000 }`

Reuse from `app/worker/status.ts`: export `tallyOf` and `rollOf`, and move the roster query from `check()` into an exported `rosterNames(db, set)`, which `status()` then calls. Also reuse the existing `decisionDate`. From `writeKit` reuse `oneLine`, `roleGuard`, `guard`, `commit`, `bump`, `readVersion` and `roleStill`. Refuse with `403 forbidden` unless `member.roles[set] === "chair"`, before any read.

**Placement.** The input is `{set, expectedRev, expected, question (oneLine 500), placement ∈ primary|reserve|cut, carried: boolean, date?, ballot? (oneLine 200, the reference), note?}` plus exactly one manner, as for a decision. `expected` is the id of the latest placement event for the standing decision that the chair saw, or 0 when there is none.

The check, in order:

1. `404 not-found` when the proposal is missing.
2. `409 closed` when it is not `open`.
3. `400 bad-request` for an amendment.
4. `409 not-decided` when no standing decision exists. Use `deriveState` plus the standing event id, computed from the same events `status.ts` reads.
5. `409 not-in-package` when the standing decision's status is not `in_package`.
6. `409 stale-revision` when `expectedRev !== current_rev`.
7. `409 stale-placement` when `expected` is not the latest placement id for that decision.
8. `400 manner-required` as `status.ts` judges it.
9. `400 unknown-member` for a roll name that is not on the roster.

Insert `event_kind 'placement'`, `status_id` = the current status, `target_event_id` = the standing decision's id, `bound_rev = current_rev`, and the stated `carried` and `placement`. A roll's own count wins. `proposals` is not updated. Guards: `roleGuard(chair)`, the proposal still open at `current_rev` with `lock_state = 'decided'`, and no event of any kind since the read (the `status.ts` `lastEvent` guard, which also blocks a racing Reconsider). On a conflict, `roleStill` returns 403; otherwise re-run the check once to give its reason, else `409 conflict`.

**Correction.** The input is `{set, corrects (event id), expected (latest correction id of that event, or 0), tally? | roll?, reason (oneLine 500), source (oneLine 200), date?}`. The check, in order:

1. `404 not-found` when the event does not belong to this proposal in this set.
2. `409 nothing-to-correct` when the target is not a decision, a reconsideration or a placement, or has no tally and no roll.
3. `409 stale-correction` when `expected` is not the latest correction.
4. `409 count-unchanged` when the new count equals the current effective count (tally compared after roll counting).
5. `400 manner-required` when no votes are cast.
6. `400 unknown-member` for a roll name that is not on the roster.

Insert `event_kind 'correction'` with `note` = the reason, `ballot` = the source, `recorded_date` = the date, and `created_at` = now (the correction time). Guards: `roleGuard(chair)`, plus `(SELECT COALESCE(MAX(id), 0) FROM status_events WHERE target_event_id = ? AND event_kind = 'correction') = ?` set to `expected`. Both writes `bump` and return `created({ id, number, event, dataVersion })`.

- [ ] **Red tests (authorization)** in new `worker/placement.test.ts`, copying `status.test.ts`'s `seed`, `prop`, `one`, `count` and `version` helpers. Use `STATUSES` with `recommended` marked `in_package: true`.

```ts
for (const who of [PAT /* member */, ALT /* alternate */]) expect((await place(1, {}, who)).status).toBe(403)
expect((await place(1, {}, OTHER_SET_CHAIR)).status).toBe(403)
expect((await correct(1, {}, PAT)).status).toBe(403)
// chair demoted between the check and the commit
const res = await place(1, {}, CHAIR, deps({ db: afterRead(EVENTS_READ, demote(CHAIR)) }))
expect(res.status).toBe(403)
expect(await count("status_events")).toBe(eventsBefore)
expect(await version()).toBe(versionBefore)
```

- [ ] **Red tests (concurrency)** in the same file:

```ts
// two tabs, one view: the same correction twice
const [a, b] = await Promise.all([correct(1, { corrects: rec, expected: 0, tally: T831 }), correct(1, { corrects: rec, expected: 0, tally: T831 })])
expect([a.status, b.status].sort()).toEqual([201, 409])
expect(await count("status_events WHERE event_kind = 'correction'")).toBe(1)
// a correction lands between another's check and commit: rejected whole
const res = await correct(1, { corrects: rec, expected: 0, tally: T741 }, CHAIR, deps({ db: afterRead("event_kind = 'correction'", () => correct(1, { corrects: rec, expected: 0, tally: T831 })) }))
expect(await json(res)).toMatchObject({ error: "stale-correction" })
// a placement and a reconsideration race: one wins; the placement never lands on a reconsidered decision
expect(placementsTargetingReconsidered).toBe(0)
// the same placement resubmitted after a lost response
expect((await place(1, { expected: 0 })).status).toBe(409) // stale-placement: the first is now latest
```

- [ ] Tests alongside, in the same file:
  - A lost motion (`placement: "cut"`, `carried: false`, tally 3–6–0) stores the counts and `carried = 0`. `state()` still returns `{ status_id: "recommended", lock_state: "decided" }`.
  - A carried cut with yes 7 stores yes 7 and `carried = 1`; nothing is inverted.
  - The refusals listed in the contract, each with zero rows written.
  - A correction keeps the original row byte for byte: `SELECT * FROM status_events WHERE id = rec` is unchanged.
  - `status.test.ts` stays green after the `rosterNames` extraction.

**Run:** `npx vitest run worker/placement.test.ts worker/status.test.ts worker/write.test.ts`

## 3. Interpret them once, in core and the snapshot

**Snapshot types** in `app/src/core/snapshot.ts`:

```ts
export type Correction = { id: string; tally: { yes: number; no: number; abstain: number }; roll?: Recorded["roll"]; reason: string; source: string; by: string; date: string; recordedAt: string };
export type Placement = "primary" | "reserve" | "cut";
export type PlacementEntry = { id: string; decision: string; question: string; placement: Placement; carried: boolean; boundRev: number;
  date?: string; by: string; note?: string; ballot?: string; tally?: Recorded["tally"]; roll?: Recorded["roll"]; withoutObjection?: boolean; consensus?: boolean; corrections?: Correction[] };
```

Add `corrections?: Correction[]` to `Recorded` and `placementHistory?: PlacementEntry[]` to `SnapProposal`. Both appear only when non-empty, so existing fixtures keep type-checking.

**Assembly** in `app/worker/snapshot.ts`:

- Add `target_event_id, placement, carried, question` to the `status_events` query.
- Group corrections by target (computing `tally` from a roll when present) and attach them to their `statusEntry` or placement entry.
- Build `placementHistory` from `placement` rows.
- Exclude `placement` and `correction` from the `stateHistory` filter. Today it would let them through.

**Helpers** in `app/src/core/decision.ts`:

- `countOf(e)` returns `{ tally?, roll?, corrected: boolean }`, taken from the latest correction or else from the entry. `mannerText` uses it and appends ` · corrected`.
- `placementOf(set, p)` returns `null` for an amendment, or when `standingDecision` is null or its status is not `in_package`. Otherwise it returns `{ placement, vote }`, where `vote` is the last *carried* entry whose `decision === standing.id` (or `null`, with `placement: "primary"`).
- `inPackage(set, p)` is true when the status is `in_package`, the item's own `placementOf` is not `cut`, and no ancestor is placed `cut`.

**Consumers:**

- `app/src/core/report.ts` `packageList`: its `inPkg` uses `inPackage`.
- `app/src/core/select.ts` `packageIds`: filters with `inPackage`, keeping `dropWithdrawn`.
- `PackageEntry` gains `placement: ReturnType<typeof placementOf>`, set in `proposalEntry`.
- `freezeEdition` and `publicationFieldProblems` follow through `packageList` with no edits.
- `app/worker/rebase.ts` stays as it is: a cut item is decided, so it is locked and already refused `409 locked`.

**Redaction** in `app/src/core/redact.ts`: `status()` copies `corrections`. Each one is rebuilt with `by: ANONYMOUS`, the tally, `reason`, `source`, `date` and `recordedAt`, with **no roll**. A new `placementEntry()` is rebuilt the same way. `proposal()` and `frozen()` copy `placementHistory`.

- [ ] **Red tests (redaction)** in `src/core/redact.test.ts`, as a new `describe("redactSnapshot, placement votes and corrections")`. Seed a placement entry and a correction, each with `by: "S-recorder"` and `roll: [{ member: "S-voter", vote: "yes" }]`.

```ts
const text = JSON.stringify(redactSnapshot(s))
expect(text).not.toContain("S-recorder")
expect(text).not.toContain("S-voter")
expect(out.placementHistory![0]).toMatchObject({ question: "Remove #C from the report", carried: true, placement: "cut", tally: { yes: 7, no: 2, abstain: 0 }, by: ANONYMOUS })
expect(out.statusHistory[0]!.corrections![0]).toMatchObject({ tally: { yes: 8, no: 3, abstain: 1 }, reason: "Michigan miscopied", source: "Ballot 11 minutes", by: ANONYMOUS })
expect(out.statusHistory[0]!.corrections![0]).not.toHaveProperty("roll")
```

- [ ] Tests alongside:
  - `src/core/decision.test.ts`:
    - A carried cut gives `cut`.
    - A failed cut gives `primary` with `vote: null`.
    - A carried reserve, then a carried primary, gives `primary`.
    - A placement whose decision was reconsidered is ignored.
    - `countOf` returns the latest of two corrections.
    - `mannerText` reads `"8–3–1 · corrected"`.
  - `src/core/report.test.ts`: `packageList` drops a carried cut and its in-package amendment, keeps a failed cut and a reserve in report order, and `packageEntries(set).find(e => e.p.id === "C")?.placement?.placement` is `"reserve"`.
  - `src/core/select.test.ts`: `packageIds` likewise.
  - `worker/snapshot.test.ts`:
    - The served `placementHistory` and `corrections` match the rows.
    - `stateHistory` stays empty for a proposal that has only these events.
    - A redacted instance strips them, as the redaction test above does (it reuses `redactSnapshot`).

**Run:** `npx vitest run src/core/redact.test.ts src/core/decision.test.ts src/core/report.test.ts src/core/select.test.ts worker/snapshot.test.ts`

## 4. Freeze them into editions

**Contract.**

- `FrozenProposal` in `snapshot.ts` adds `"placementHistory"` to its `Pick` and `placement?: "reserve"`. Absent means primary; a cut item is never in an edition's package.
- `freezeEdition` in `app/src/core/edition.ts` copies `placementHistory` when present and sets `placement` from `entry.placement`.
- `FROZEN_PROPOSAL_FIELDS` in `app/worker/read.ts` adds both. `editionDoc` refuses a non-array `placementHistory` and a `placement` other than `"reserve"`.
- `redactEdition`'s `frozen()` copies them through task 3's mappers.
- `diffEditions` in `report.ts` adds `"placement changed"` when `placement` differs, and includes `placementHistory` in "decision record changed". Corrections are nested in `statusHistory`, which the diff already compares, so a supplement after a correction lists the item.
- `app/src/core/editionOutput.ts`:
  - `editionDecisionText` uses `mannerText`, so the corrected count and "corrected" appear.
  - A new `editionPlacementText(p, e)` renders "Placement vote · <question> · carried|did not carry · <manner> · <date> · <by> · <ballot>".
  - `addItem` prints it after the decisions, and prints "If time permits" under the title when `placement === "reserve"`.

- [ ] **Red tests (visibility in editions)** in `worker/read.test.ts` under `describe("GET /api/editions/<set>/<slug>")`, using `addEdition` with a frozen proposal that carries a placement entry and a correction, both with `S-recorder` and `S-voter` in names and rolls:

```ts
// redacted
expect(text).not.toContain("S-recorder"); expect(text).not.toContain("S-voter")
expect(doc.proposals[0].placementHistory[0].question).toBe("Move #C to the reserve list")
// public: names kept
expect(doc.proposals[0].statusHistory[0].corrections[0].by).toBe("S-recorder")
```

- [ ] **Red test (earlier editions reproduce)** in `worker/editions.test.ts`. Publish Draft 1 through `publishEdition` with C recommended 9–2–1. Record a correction to 8–3–1 through `/api/proposal/<n>/correction`. Publish Draft 2. Then:

```ts
expect(editionDecisionText(d1.proposals[0], d1.proposals[0].statusHistory[0])).toContain("9–2–1")
expect(editionDecisionText(d1.proposals[0], d1.proposals[0].statusHistory[0])).not.toContain("corrected")
expect(editionDecisionText(d2.proposals[0], d2.proposals[0].statusHistory[0])).toContain("8–3–1 · corrected")
expect(diffEditions(d1, d2).changed).toEqual([{ id: "C", reasons: ["decision record changed"] }])
```

- [ ] Tests alongside:
  - In `worker/editions.test.ts`:
    - A carried cut before Draft 2 removes C from `d2.package`, and `d1.package` still holds it.
    - A failed cut leaves C in.
    - A reserve gives `d2.proposals.find(p => p.id === "C")!.placement === "reserve"`.
    - C stays in the Notice (`editionOutput(d2, "notice", true)` contains `#C`).
  - In `worker/backup.test.ts`: restore an archive containing these editions, and `editionDoc` accepts them.
  - In `src/core/redact.test.ts` `describe("redactEdition")`: the frozen placement and correction are rebuilt, and an unlisted sneaky field on them is dropped.

**Run:** `npx vitest run worker/read.test.ts worker/editions.test.ts worker/backup.test.ts src/core/redact.test.ts src/core/report.test.ts`

## 5. Show and record them in the app

Read `docs/design/DESIGN.md` §3, §7 and §12 first, and open `app/design.html`.

- [ ] **`app/src/StatusChip.svelte`** takes an optional `placement` prop. `cls` uses gold only when the status is decided and (`enables_fold`, or `in_package` with `placement !== "cut"`). A cut gets `chip is-decided`. The text appends ` · if time permits` or ` · removed from report`. The vote comes from `countOf(entry)`. ` · corrected` goes inside the `.vote` span, so both hide below 40rem; the `title` always holds the full text.
- [ ] **Chip callers** pass `placementOf(set, p)?.placement`: `Proposals.svelte` (the row), `Proposal.svelte` (the header, children and alternatives), and `Reports.svelte` (the live report entry). `Proposals.svelte` `summary` adds "N removed from report" when it is nonzero.
- [ ] **`Proposal.svelte` history.** Under each `statusHistory` item with `corrections`, list "Count corrected to 8 yes, 3 no, 1 abstaining · <reason> · source <source> · <by> · <recordedAt>". Keep the original count line as it was. Add a **Placement votes** `.timeline` (label "Placement") before **Wording**. Each item reads "<question> · carried|did not carry · <manner>", followed by the meta line, any corrections, and "Applied to a reconsidered decision" when the target is not the standing decision.
- [ ] **`Proposal.svelte` actions** (chair, open item, `placementOf` not null): "Record a placement vote" in zone 1. It opens a `Sheet` with these fields:
  - **Question as put** (required)
  - **If it carried, the item goes to** (`Seg`: Main report / If time permits / Removed from the report)
  - **Result** (`Seg`: Carried / Did not carry, with no default)
  - The existing `recordFields("Date of the vote")`, the manner `Seg`, `countFields()` and the roll block, reusing their state, as the decision and status sheets share theirs.

  Help text, one line: "Record the motion as put and its count as cast. Yes is for the motion, which may be to remove the item. State the result; it is not worked out from the count." Submit goes to `/api/proposal/<n>/placement` with `expected` = the latest placement id for the standing decision. Each history entry with a count, for the chair, has "Correct the count", which opens a sheet with count or roll, **Reason** and **Source** (both required). It submits with `expected` = that entry's latest correction id. A `409 stale-correction` or `stale-placement` keeps the draft and says "Someone recorded a change first. Review the history, then try again." Each sheet has one gold primary button.
- [ ] **`Reports.svelte` and `PublishedEdition.svelte`.** Under a reserve entry's title, show `.meta` "If time permits". After its decision line, show the placement vote line (`editionPlacementText` for editions, the same words live).
- [ ] **`app/src/core/interim.ts`.** `proposalStatus` appends " — removed from report by vote of <date>" for a cut, and "(if time permits)" for a reserve. `proposalDetails` prints placement votes and corrections. A cut item appears under "Other proposals and amendments", which keeps it available at handover. Test in `src/core/interim.test.ts`.
- [ ] **Static e2e** in new `e2e/placement.spec.ts`, using `patch`, `lpo` and `proposal` from `e2e/helpers.ts`. Patch proposal C to `recommended` (trap 6a) with a decision entry, then cover three cases:
  - **Carried cut:** the row chip has no `is-gold` class and its text contains "removed from report". "Select package" excludes C. The Notice omits `#C`.
  - **Failed cut:** the chip is gold, there is no suffix, and C is in the Notice.
  - **Carried reserve:** the chip is gold, the text contains "if time permits", and C is in the Notice under "If time permits".

  Also: a corrected entry shows "8–3–1 · corrected" in the chip at 1440 width, and the history keeps "9 yes, 2 no, 1 abstaining". Use `locator(".chip", { hasText })` (trap 6b).
- [ ] **Backend e2e** in `e2e/backend/backend.spec.ts`. As the chair, record a carried cut with a 7–2–0 count, then correct the recommendation's count. As a member, confirm no "Record a placement vote" or "Correct the count" control appears. Reload and see both history entries.
- [ ] **Visual check.** Screenshots per DESIGN §12 step 4 of Proposals, Proposal and Reports, at 390×844, 820×1180 and 1440×900, in light and dark, alongside `design.html`. Add reserve and cut sample chips to `app/design.html`'s chip section.

**Run:** `npx vitest run src/core/interim.test.ts`, then `npm test`, `npm run build`, `npm run e2e -- e2e/placement.spec.ts e2e/proposals.spec.ts e2e/proposal.spec.ts e2e/reports.spec.ts`, and `npm run e2e:backend`.

## 6. Contract documents

- [ ] **SPEC §5:** replace the #63 "implementation targets" wording in "The tally is the vote on the question as put" and "Clerical corrections" with the built behaviour. That means the two routes, their fields and refusals, the chair-only rule, placement applying to its decision (question 3), the `in_package` limit (question 4), and the correction scope (question 5). Name #64 as the extension.
- [ ] **SPEC §7:**
  - In the `status_events` schema entry, add the new kinds, columns and CHECKs.
  - In the Snapshot block, add the `Correction` and `PlacementEntry` types and `placementHistory?`.
  - Add both routes to the write-endpoint list in "Immediate read-after-write consistency".
  - Add the new restore checks to the restore paragraph.
- [ ] **SPEC §18:** the frozen record includes `placementHistory` and `placement`, and earlier editions keep the count they published. **§8:** the Proposals row and Proposal page describe the chip suffix and the Placement timeline. **§20:** recording a placement or correction is chair-only, and `redacted` strips their recorders and rolls.
- [ ] **DESIGN §3:** add chip rows for reserve (gold, "· if time permits") and cut (`.is-decided`, "· removed from report"), plus the "· corrected" rule. Add the placement and correction sheets to the Proposal screen notes in §8.
- [ ] **`docs/publishing.md`** lines 48–49: name the "Record a placement vote" and "Correct the count" actions.

## 7. Verify and review

- [ ] From the repository root, run `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run build`, `npm --prefix app run e2e` and `npm --prefix app run e2e:backend` (kill stale `vite preview`/`workerd` first). `check_seed.py` and `test_merge.py` are unaffected and need not run.
- [ ] Follow the CLAUDE.md ticket workflow: an Opus read-only review of the uncommitted diff, fixes for every finding including nits, a second review if the fixes add shared state, and then a one-line commit summary for the operator.
- [ ] After the push, comment on #63 and close it. Comment on #13 that its placement and corrected-tally dependency is met (the #13 plan task 2 integration bullets). #13 stays open for #65 and its own appendix work (question 8).

## Deliberately left out

- **A designated secretary records placements and corrections, plus seated-alternate rolls.** Owned by #64, which widens task 2's `member.roles[set] === "chair"` checks.
- **Decision prompts and procedure help** (removing "yes always favors inclusion" and the RONR language in the decision sheet). Owned by #57. Task 5 adds one neutral help line, which #57 rewrites.
- **Accepted rationales bound to published wording.** Owned by #65.
- **Importing the agreed order from a worksheet, and any tier ordering.** Owned by #66 (question 7).
- **The frozen cut/held appendix, tier labels in the edition masthead, and the one-item supplement layout.** Owned by #13 (question 8).
- **Seed or YAML import of placement votes and corrections.** No issue needs it. #52 transcribes existing decisions through the app. Open a new issue only if the operator wants it.
- **Editing a correction or a placement after it is recorded.** Not provided. A later correction supersedes an earlier one, and a later placement vote supersedes the placement.
