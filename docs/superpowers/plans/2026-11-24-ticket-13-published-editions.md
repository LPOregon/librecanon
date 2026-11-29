# Published editions implementation plan

> **For agentic workers:** Use superpowers:executing-plans for inline execution or superpowers:subagent-driven-development if delegated execution is requested. Track each step with its checkbox.

**Goal** — A chair can publish a dated packet, a reader can distribute and compare it, and an administrator can recover the exact packet on another instance.

**Architecture** — Extend the existing Reports screen and edition reader. Build publication inputs on the Worker from the same set revision the chair previewed. Render official views and downloads from the audience-visible frozen record. Keep the existing live preview and interim record available.

**Stack and sources** — Svelte, TypeScript, D1, Vitest and Playwright. Implement against [#13](https://github.com/LPOregon/librecanon/issues/13), [SPEC §§7, 18](../../../SPEC.md) and [the publishing guide](../../publishing.md). Use the executing-plans workflow for implementation. Leave changes uncommitted.

## Implementation status

The publication path includes Draft, Final and Supplement, SHA-addressed historical text (#33),
immutable Worker publication, audience-specific reads, history, comparison and portable archive
restore. The browser tests publish all three designations on local D1. The four-page Draft PDF
and grayscale one-page Supplement were inspected with their repeating margins and redline.

Committee placement, corrected tallies, priority tiers and held/cut appendix entries still
depend on #63. Accepted rationales bound to the published revision still depend on #65.
Keep the publication integration and release acceptance open for those real records.

## Global constraints

SPEC §18 requires chair confirmation, one Final per cycle, immutable permanent links and audience rules at read time. Report, Notice and optional Composite share one frozen package. Current visibility governs every derivative. Keep #26’s live Reports and #12’s interim download working. Reuse the existing D1 table, read route, cache gate and test harness.

## Review focus

1. A previous vote references a base absent from the current document (task 1).
2. A placement correction or late rationale applies to a different question or revision (task 2).
3. Chair demotion, two tabs or a lost response races publication (task 3).
4. A late supplement, a reordered list or a backdated packet selects the wrong predecessor (task 4).
5. A cached or restored artifact exposes a private sentinel or loses historical text (task 5).

## Test workflow

Run focused commands below from `app/`. For each task add the named failing tests first, run the focused command and confirm failure at the specified assertion, implement the steps, then repeat the same command to green. Full-suite commands in task 5 run from the repository root.

## Sequence and dependencies

Bring #33 into the first slice. #63 owns placement decisions and corrected tallies. #65 owns acceptance of a rationale for an exact revision. Start the frozen contract and ordinary Draft path now. Integrate those producers before declaring publication complete. Keep tier and order explicit so #66 can supply the agreed order through its worksheet workflow. An unsupported historical record must yield a specific publication problem when required evidence is missing.

## 1. Freeze one reproducible packet

**Contract.** Add an edition-format branch in `app/worker/read.ts::editionDoc`; retain the existing v1 decoder. New editions carry a SHA-keyed `baseTexts: Record<string,string>`, including the current document and every base referenced by a published decision. Deduplicate by SHA. Build this allowlist from published references, never by copying all of `SetSnapshot.baseTexts`. Freeze display metadata needed by the formatter (including structural numbering and organization), package order, tier and minimal appendix records. Project nested identities in `redactEdition`. Keep the current SQL primary key and columns. Update the advertised edition format and cache version with the decoder.

- [ ] **Red test** in `worker/read.test.ts`, using its `openTestDb`, `addEdition` and `handleRead` harness. Seed Draft 1 with distinct old, current and unrelated base texts. Store an earlier decision with the old SHA. GET the edition after changing the live text. Assert the following against the parsed response, then repeat against a v1 fixture using its existing assertions.

```ts
expect(doc.baseTexts[oldSha]).toBe("Thirty days.")
expect(doc.baseTexts[currentSha]).toBe("Twenty days.")
expect(doc.baseTexts).not.toHaveProperty(unrelatedSha)
expect(doc.package).toEqual(["2"])
```

**Run:** `npx vitest run worker/read.test.ts src/core/redact.test.ts`. New-format fields should first be missing or rejected. Both format branches must pass afterward.

- [ ] In app/src/core/snapshot.ts extend EditionDoc and FrozenProposal. Freeze organization, body, cycle, document labels and text indexed by SHA, including bases referenced only by earlier bound decisions. Capture report labels, working IDs, tiers, order, revision-bound wording and blanks. Freeze only the cleared fields of held/cut appendix entries.
- [x] Extend app/worker/read.ts editionDoc, app/src/core/redact.ts and archive validation in app/worker/backup.ts together. Preserve existing readable edition records with their original field meanings. Use the established format-version conventions for new records. Resolve legacy document references only by their recorded hash. Surface unavailable historical text explicitly.
- [x] Add reader and redaction tests before implementation. Give an earlier decision a unique historical phrase, edit the live document and rename the organization. Assert the old decision and packet masthead reproduce exactly. Seed distinct private sentinels in drafting, after-action material, identities and prose. Verify the first two never enter the record, structured identities follow visibility and published prose survives.

## 2. Build and validate the publication package

**Contract.** Add a pure `freezeEdition(snapshot: Snapshot, request: PublishEditionInput)` in `app/src/core/edition.ts`. Return a discriminated success containing the stored edition payload, or publication problems with code, proposal ID and headings where applicable. Task 3 owns row metadata. Reuse `packageEntries`, `proposalEntry`, `behindInPackage`, `publicationFieldProblems`, `formalStatement` and the merge logic behind `illustratedReport`. Build edition output from its frozen fields without constructing a pretend live snapshot. Use the existing report/notice helpers for shared passage formatting. Define `PublishEditionInput` using the request fields in task 3.

- [ ] **Red tests** in `src/core/report.test.ts`: recommend #2 and #4 as alternatives with #4 marked “if time permits”. Give #2 a blank with two candidates. Assert report order equals the supplied order, both IDs and both candidates occur in Notice, and the literal blank survives choosing a Composite candidate. Assert an explicit illustrative choice appears in Composite. Feed an incompatible edit pair and assert Report and Notice remain printable with the omission reason. Force an unexpected rendering error and assert publication fails.
- [ ] Seed distinct recommendation and removal questions. Correct only the removal tally. Assert both original wording and recommendation count survive. Bind accepted rationale to revision 2, publish revision 3 lacking its required heading, and assert the refusal includes that ID and heading. Cover a behind-but-previewable rebased proposal too. The chair must commit its update before publishing.

**Run:** `npx vitest run src/core/report.test.ts src/core/notice.test.ts`. During implementation of #63/#65 use their production records for these integration assertions. Keep this task open until both pass through real producers.

- [ ] Extend app/src/core/report.ts and report.test.ts around packageEntries, publicationFieldProblems, the existing Notice formatter and combination logic. Exercise a primary recommendation, a reserve recommendation available to the floor, a held item, alternatives, an amendment and a signed minority statement. Use synthetic text modeled on the town-hall packet and late supplement linked in #13.
- [ ] Generate the report in agreed order with current, proposed and will-read wording, deletions before insertions, origin, condition, explanation and recorded decision including tally key, consent and as-amended outcome. Add the separate minority section with the introduction, attribution and convention-leave language specified in #13. Build the Interactions appendix from overlaps, alternatives and cross-reference warnings.
- [ ] Render Notice with raw blanks, candidates and alternatives for both floor-eligible tiers regardless of URL selections. Render the optional Composite from explicit illustrative choices and identify them in its header. Hard conflicts omit only the Composite with a recorded reason. Treat renderer failures as errors.
- [ ] Integrate #63 and #65 records. Test a failed removal, a successful hold, a corrected placement tally and a rationale accepted for an earlier revision. The recorded question owns its tally. Only a rationale accepted for the included wording satisfies its heading. Run publicationFieldProblems against the exact included revisions and template, including minority reports and the amendment exemption. Refuse stale required wording or missing headings with actionable item IDs even when Composite is omitted.

## 3. Publish atomically

**Contract.** Add `publishEdition(ctx: Ctx): Promise<Response>` in `app/worker/editions.ts`; register it in `write.ts`. Input fields are `set, expectedRevision, slug, title, designation, date, notes, composite`. Notes can carry the feedback route. Validate calendar date, type, length and set-local proposal IDs. Verify the requested canonical slug against current sequence; store the edition date for display and the server publication instant for chronology. Never use a chair-entered date to select latest. Return `created({set, slug, dataVersion})`. Use the existing router’s origin, authentication, field and body checks.

- [ ] **Red tests** in new `worker/editions.test.ts` using `writeKit`, `afterBatch`, `openTestDb` and `handleWrite`. Publish a valid Draft twice from one preview. Assert sorted response statuses equal `[201, 409]`, row count equals 1 and version increases by exactly 1. Simulate a dropped success response: GET the canonical link and verify the original record. Reject member, other-set chair and admin without chair role. Demote a chair between assembly and commit and expect 403 with zero new rows. Pin invalid designation transitions, duplicate Final and stale wording.
- [x] Use `assembleSnapshot` on the Worker, compare preview revision, then `commit` one batch with `roleGuard`, version guard, INSERT, `bump` and `readVersion`. After a failed guard use `roleStill` to distinguish demotion. Preflight UTF-8 payload size using `byteLength` against the D1 row budget and test multibyte content at the boundary. Return an actionable size refusal with zero writes.

**Run:** `npx vitest run worker/editions.test.ts worker/write.test.ts`. Before implementation the route cannot return 201. Afterward all authorization, refusal and atomicity cases pass.

- [x] Add the chair-only POST /api/editions handler in app/worker/editions.ts through app/worker/write.ts. Accept set, preview revision, front matter, designation and composite decision. Derive publisher identity, package and frozen content on the server. Keep the attested publication timestamp distinct from user-entered packet dating where necessary.
- [x] Use the existing guarded D1 batch for current role, revision, designation sequence, insert and single data_version increment. Permit numbered Drafts before Final, one Final, and numbered Supplements after Final. Reject duplicate slugs with 409. On stale preview or concurrent publication, preserve the chair’s inputs and require review of the fresh package.
- [ ] Exercise the real Worker and D1 with two competing chairs, a cross-set chair, a member, invalid fields and a renderer failure. Assert one winning row for competing writes, no partial records, unchanged version on rejection and an immediately readable permanent URL on success.

## 4. Read, distribute and compare

**Interfaces.** Extend `parseHash` and `hashFor` in `app/src/core/route.ts` for `#/<set>/reports/<slug>` and `#/<set>/reports/compare/<older>/<newer>`. Preserve the existing illustration query on the live route. Pass edition navigation from `app/src/App.svelte` to `screens/Reports.svelte`. Resolve `latest` by publication sequence, then fetch the concrete slug. Keep date, slug and title distinct. Use `diffEditions(older: EditionDoc, newer: EditionDoc)` in `core/report.ts` for the history summary, side-by-side comparison and supplement changed-item selection.

- [ ] **Red tests** in `src/core/route.test.ts`, `src/core/report.test.ts` and `e2e/reports.spec.ts`. Round-trip each new URL and the existing live URL. For two records with unchanged working IDs, reverse order, change a report number and revise one passage. Expect one revision and one renumber, zero additions or removals, and both old and new wording in compare. Backdate Supplement 2; latest must still resolve to it. Follow a missing slug and show a recoverable error. Navigate rapidly between two slugs and ensure a slow first response cannot replace the selected packet.
- [ ] In `e2e/reports.spec.ts` use the existing `signIn` and package fixtures. Open Publish as chair, cancel confirmation and assert zero POSTs. Confirm once and assert the permanent link. Sign in as a member and assert no Publish control. Exercise keyboard focus after cancellation, errors and success. Assert omitted Composite has no download control.

**Run:** `npx vitest run src/core/route.test.ts src/core/report.test.ts` and `npm run e2e -- e2e/reports.spec.ts`. New links initially fail to round-trip. Existing live-preview and interim-download tests must continue passing.

- [x] Extend app/src/screens/Reports.svelte, app/src/core/route.ts and the existing app route wiring. Expose Publish edition only to the set chair. Preview title, date, designation, committee notes/feedback route, selected outputs and omission reason. Keep front matter editable after recoverable errors. Link publication diagnostics to affected items.
- [ ] Add newest-first history, permanent edition links and latest resolution. Render from the existing GET endpoint under current visibility. Provide print/PDF, Markdown and plain-text outputs from the same projected content. Omitted Composite shows its reason with no download action.
- [ ] In report.ts compare by stable working ID. Test addition, removal, reorder, renumber, status, corrected decision, rationale, wording and front-matter changes. Show a plain-English changelog against the predecessor and side-by-side redlines per item and across the packet for any two editions.
- [ ] For each Supplement freeze its relationship to Final and the changed items relative to the preceding distributed packet. Provide the stand-alone supplement, link to Final and complete current package. Test two successive supplements so an unchanged item from the first does not reappear in the second.
- [x] In app/src/ui.css implement SPEC §18 print furniture including page x of y and the Draft warning. Inspect an actual multipage PDF for repeated headers, complete footers, unclipped redlines and legible grayscale changes. Verify keyboard navigation and narrow-screen comparison.

## 5. Release acceptance

- [x] **Real publication test** in `app/e2e/backend/backend.spec.ts`, using the suite’s deployed-local Worker and sign-in fixture. Publish Draft 1 with Composite; change the live wording; publish Final with an overlap and reason; publish Supplement 1 with one changed item. Open Draft 1 by permanent link in a new browser context. Compare its wording to the original. Compare Final to Supplement and verify both the single-item print and complete current package.
- [ ] **Archive test** in `worker/backup.test.ts`: extend the existing export/restore round trip using editions created by the real publisher. Use a second `openTestDb` as destination. Compare parsed GET responses before and after for every slug with `expect(restored).toEqual(original)`. Then compare Report, Notice and included Composite downloads. Corrupt a required historical base in the archive; assert restore refuses atomically and the destination’s previous edition remains readable. Validate frozen SHA/text pairs during restore. The existing validator already calls `editionDoc`.
- [ ] **Print evidence** in `e2e/print-responsive.spec.ts`: produce a multipage Draft and a grayscale one-item Supplement from the real print view. Check the PDF itself for “DRAFT — not for adoption”, organization/body/cycle, designation, date and “page x of y” on each applicable page. Inspect the supplement for working ID, legible deletion/insertion, rationale and decision. Use print media and the browser PDF facility with browser-generated URL/date furniture disabled. Verify reader-visible Markdown and plain text against the printed content.

**Focused commands:** `npx vitest run worker/read.test.ts worker/backup.test.ts`, `npm run e2e -- e2e/print-responsive.spec.ts`, `npm run e2e:backend`. Acceptance requires a real published/restored packet and inspected PDF as well as passing assertions.

- [ ] Add Playwright coverage through Reports for Draft 1 with Composite, later edits, Final with incompatible recommendations, and a one-item Supplement. Reload each permanent link in a fresh session. Check latest, compare, clipboard/distribution links and printable front matter against the chosen edition.
- [ ] In app/worker/read.test.ts exercise actual published packets under public, redacted and private visibility, including a previously cached public response after visibility changes. Inspect all derived outputs for the same audience boundaries.
- [ ] In app/worker/backup.test.ts export through the admin endpoint, restore to fresh D1 and compare edition JSON and rendered content, historical bases, links, supplement relationships and order. Run this with the archive validator used by production.
- [ ] Run npm --prefix app test, npm --prefix app run build, npm --prefix app run e2e and npm --prefix app run e2e:backend. After checks pass, obtain the requested read-only code review one model tier above implementation, fix findings and rerun affected checks. Record any unresolved print or archive discrepancy before release.
