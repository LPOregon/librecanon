# Passage Ideas (#48) Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development for implementation. Check off each step after verification. Work on main unless directed otherwise. Commit only when authorized.

**Goal** — A committee member can capture an adopted-text question, develop wording with attributed peer suggestions, and explicitly file the same item.

**Architecture** — Keep one proposal row and one immutable revision sequence. A preparatory proposal has a stable private idea ID and no formal number or working letter. Filing updates that row in one D1 batch, assigns its formal identifiers, and marks the first revision eligible for the ordinary snapshot. A separate authenticated read serves the idea, its internal thread, and suggestions.

**Tech stack** — Cloudflare Worker and D1, TypeScript, Svelte 5 and nanostores, Vitest and Playwright.

**Spec** — [Issue 48 and acceptance comment][48], [SPEC §§1, 5, 7–10, 18, 20][spec], and the shipped [#43 passage editor][43] and [#49 live comparison][49]. [#25][25] can change the editor surface independently. [#45][45] owns recording agreed pending wording and consensus. [#13][13] owns edition publication, which will consume the validation in Task 5.

## Global constraints

- D1 is the sole runtime datastore. Use prepared statements, one guarded batch per write, and a `data_version` bump. Reuse the write router, version preflight, origin and size checks, and attested role/name lookup.
- Current set roles define the committee audience. Member and chair may start and file an idea. Its author controls wording and suggestion disposition while the item is open and unlocked. Comment-capable set roles may reply and suggest. The author or set chair may resolve the root thread. An instance admin's flag grants archive access through the existing admin routes.
- Preserve adopted text, the merge oracle and fixture parity, existing formal proposal IDs and roles, and revision-bound decisions. Keep preparatory material and suggestion attribution in the committee view and full admin backup. Filed content follows instance visibility and structured-name redaction. The editor uses its existing unsaved-wording recovery. Persist confirmed records on the server and keep unsaved question, reply, and suggestion forms in memory.
- Before changing screens, read [the design guide][design] and open `app/design.html`. Reuse Markdown, Redline, labelled form controls, focus return and design tokens. Check 360 px, keyboard navigation, and strict CSP. Core changes in this plan cover only the listed passage, routing, recovery, and validation interfaces.
- Apply the repository's pre-release schema and archive policy. Update `schema.sql` and the format in place, advancing `BACKUP_FORMAT_V` from 1 to 2 inside the existing archive family. Keep snapshot and edition shapes stable.

## Review focus

- Duplicate adopted sentences and a document import between selection and save. Compare by span and SHA, preserve the historic anchor, and require reselection on changed text (Tasks 1–2).
- A role revoked during a read or write, or an old private response arriving after refusal or sign-out. Deny access and discard the late result (Tasks 1, 3–4).
- Two suggestions against one revision, followed by another edit during stale review. Keep both submissions and refuse approval of a reviewed target that changed again (Task 3).
- An uncertain filing response and a later amendment that needs to find its base. Recover the formal alias by idea ID, confirm one filing, and keep pre-filing wording out of the ordinary snapshot (Tasks 2, 4, 6).
- Required headings with incorrect case or blank content, and an archive that tries to bind a formal decision to a preparatory revision. Block publication and invalid restore respectively (Tasks 5–6).

## Task 1 — Capture and retrieve an anchored committee question

**Files** — `app/worker/schema.sql`, `schema.test.ts`, `read.ts`, `write.ts`, new `app/worker/passageIdeas.ts` and `passageIdeas.test.ts`, and new shared types in `app/src/core/passageIdeas.ts`.

**Interfaces** — `PassageRange = { docId: string; sha: string; start: number; end: number }` uses zero-based, end-exclusive canonical line indices. `IdeaSelector = { ideaId: string } | { number: number }`. The private read is `GET /api/passage-ideas?set=…` with exactly one selector `doc` (summaries), `idea` (detail) or `number` (filed proposal's internal discussion and suggestions). Return the read's `dataVersion`, safe attested names, and identifiers for the permitted actions. The detail includes the stored anchor and its excerpt, the question, author, resolution, current draft, revision history, replies, suggestions, and a formal `{id, number}` when filed.

- [x] Start Worker tests `captures a question without wording`, `anchors the second occurrence`, and `requires a current same-set role on a private read`. Post a question on the second of two “Allow 30 days.” lines. Require r1 with empty changes, the exact second range, and one row after repeating the same capture request. Test 409 for a stale adopted SHA and 400 for a malformed or out-of-bounds range. On public, redacted and private instances, test anonymous, signed-in nonmember, another set's chair, admin-only, and alternate. Revoke a role after sign-in resolution and before the data batch. Refuse before disclosing whether the item exists. A member read carrying `If-None-Match` still gets a private 200, with no ETag or cache insertion.
- [x] Run `(cd app && ./node_modules/.bin/vitest run worker/passageIdeas.test.ts worker/schema.test.ts)`. Expect the new capture/read assertions to fail before implementation.
- [x] Make `proposals.number` nullable and add `filed_rev` (default 1 for ordinary proposals, null for preparatory rows). Constrain numberless rows to the reserved `~<uuid>` namespace, open/draft state, and no parent. Add `passage_ideas` with stable `idea_id` (client-generated UUID), unique `(set_id, proposal_id)`, the adopted anchor, question, and nullable attested resolver and timestamp. Bind the anchor to `base_texts` so import preserves its original excerpt. Use `ON UPDATE CASCADE` on the idea and revision foreign keys to proposals. Preserve the deferred current-revision constraint.
- [x] Register `POST /api/passage-ideas {set, ideaId, anchor, title, question}`. Create the author-attested row, r1 and its metadata together. Use the set's present cycle and default status. Validate title and question using the existing title/comment limits, a nonempty canonical passage and its current adopted SHA. Identical capture retries return the original result, with a conflicting reuse refused. Assign the `~` storage alias only on the server.
- [x] Implement the read in the Worker with the same verified sign-in as `/api/session` and a fresh set-role predicate in the D1 read batch. Scope every result to the authorized set and selector. Return `private, no-store` on success and refusal. Select known fields and exclude fingerprints and the private storage alias from browser responses. Use bounded summaries for Text and fetch full detail on demand.
- [x] At the shared source boundary in `app/worker/snapshot.ts`, select only numbered proposals. Explicitly exclude committee-only comments and pre-filing revision inputs when reading comments and ancestor bases as Tasks 2–3 add those fields and records. Add a snapshot regression with sentinel question and wording. A private idea supplies no proposal, selectable ID, report entry, decision target, or shared notification on any instance visibility. Run the focused suites plus `worker/snapshot.test.ts` and `worker/read.test.ts`.

## Task 2 — Save rough wording and file the same record

**Files** — `app/worker/passageIdeas.ts`, `passageIdeas.test.ts`, `propose.ts`, `rebase.ts`, `write.ts`, `snapshot.ts`, and `snapshot.test.ts`. Check formal ID enumeration in `app/worker/admin.ts` and the existing seed path in `seedD1.ts`.

**Interfaces** — `POST /api/passage-ideas/<ideaId>/edit {set, expectedRev, ...draft}` uses the existing proposal draft payload. `POST /api/passage-ideas/<ideaId>/file {set, expectedRev, expectedVisibility}` files the exact saved revision and returns `{ideaId, id, number, revision, dataVersion}`. Reuse the canonical parser and `chainBases`, `baseGuards`, and `revisionRow` in `propose.ts`. The private edit allows empty sections and changes. Filing requires a real wording delta.

- [x] Test `files the same item with its exact saved wording`. From an r1 question, save r2 with “Allow 45 days.” and `sections: []`. Assert filing r1 is refused, r2 is private until File, and filing appends r3 with the exact saved payload. Check the same SQLite row, private idea ID, author, r1–r3 history, one assigned working letter/number, and one filed proposal visible in the formal snapshot. Test concurrent filing plus ordinary proposal creation, retry after a lost response, a new adopted SHA, author demotion, a switch from private to public during confirmation, and rollback after a late batch failure.
- [x] Run `(cd app && ./node_modules/.bin/vitest run worker/passageIdeas.test.ts worker/snapshot.test.ts)`. Expect the new lifecycle assertions to fail.
- [x] Reuse proposal payload validation for private edits. Validate every changed document against the current adopted SHA and sentence/blank-line rules. Compare canonical text to its base when testing for a real change. Preserve the root historical anchor when the adopted text moves. A member resuming an old idea opens the original excerpt and explicitly selects a current range to save against rather than applying old offsets automatically.
- [x] Implement File with a batch that rechecks authorship and set role, draft state, expected revision and visibility, current cycle/config and current bases. Allocate the next formal ID/number by the existing allocation rules for numbered rows. Update the row and append a `file` revision atomically, setting `filed_rev` to that revision. Cascades retain the idea and prior revision links. Resolve alias collisions with the existing retry pattern. An exact replay for the same original filing revision returns the existing formal result. Other stale requests receive a conflict. Keep numbered edits/status/rebase/fold/report operations on their existing paths.
- [x] Restrict ancestor base resolution in the formal snapshot and formal rebase path to revisions at or after each item's `filed_rev`. Test that a child amendment resolves the filed revision's base while a pre-filing wording sentinel remains absent from the snapshot and report. Cover direct status, amendment, and report-order requests targeting a preparatory item. Run the focused suites plus `worker/propose.test.ts`, `worker/status.test.ts`, `worker/rebase.test.ts` and `worker/admin.test.ts`.

## Task 3 — Preserve replies and suggestions through revision changes

**Files** — `app/worker/schema.sql`, `write.ts`, `propose.ts`, `passageIdeas.ts`, new `app/worker/wordingSuggestions.ts`, plus `passageIdeas.test.ts`, `snapshot.ts` and `snapshot.test.ts`.

**Interfaces** — `POST /api/passage-ideas/<ideaId>/reply {set, replyId, body}` and `/resolve {set, resolved}`. `POST /api/wording-suggestions {set, target: IdeaSelector, suggestionId, sourceRev, range, replacement}`. `POST /api/wording-suggestions/<suggestionId>/review {set, expectedRev, action: "accept" | "dismiss", reviewedRange?}`. `reviewedRange` binds a stale acceptance to a freshly selected span in the same document and its exact current target SHA. A suggestion view contains its source revision, range and exact source/replacement wording. Resolution contains the acting name, timestamp and applied revision if accepted.

- [x] Test `keeps two suggestions made against the same revision`: against r2 “Allow 45 days.”, save “Allow 50 days.” and “Allow 60 days.” with different attested authors. Accept the former as r3. Require the latter to remain open with its r2 source, refuse direct acceptance at r3, and accept only after a fresh comparison tied to r3. If r4 arrives during review, the r3 request must fail and leave both the new revision and suggestion intact. Test duplicate submissions, author-only disposition, alternate replies/suggestions, root resolution and rediscovery, stale D1 role and lock changes, and exact replacement for duplicate sentences, multiline text and deletion.
- [x] Run `(cd app && ./node_modules/.bin/vitest run worker/passageIdeas.test.ts worker/snapshot.test.ts)`. Expect the new reply/suggestion assertions to fail.
- [x] Reuse `comments` for replies with a `committee_only` flag defaulting to 0, a unique private reply UUID, and cascading proposal key. Keep ordinary proposal comments on their existing path. Resolve/reopen updates thread metadata and preserves the question, reply IDs, suggestion history, and names. Filter internal replies from the shared snapshot at query time.
- [x] Add `passage_suggestions` with unique submission UUID, set and proposal keys, source revision, range, original excerpt, normalized exact replacement, attested author and disposition. Reference source and optional applied revisions with cascading composite foreign keys. A private reply or suggestion with an identical UUID retry returns its existing result. A reuse with changed content is refused.
- [x] For a suggestion, validate the displayed revision, range, and SHA against server-resolved canonical target text and store the source excerpt from that text. For a regular filed proposal use its current revision while drafting and its bound revision while considering. Use the revision's own text where present, otherwise its applicable ancestor or adopted base. Require an up-to-date target when the exact displayed text cannot be resolved. Use the existing split/splice and proposal validation for the applied change. On acceptance, construct the complete new revision on the server by changing only the validated span. Keep unrelated document edits and metadata intact. In the same batch, append the revision and mark the suggestion accepted, with the original proposer retained and the accepting editor and suggesting author attested separately. Dismissal leaves wording unchanged. A decided/closed target is read-only. A considering target accepts new suggestions for the pending handoff and refuses direct accept/dismiss. Test that no suggestion mutates a bound revision.
- [x] For an eligible pending amendment offer, extend `POST /api/propose` with an optional `suggestionOffer: {suggestionId, expectedRev, range}`. Validate the open suggestion's target and the parent's bound revision. Require a freshly reviewed span if the source moved and verify the submitted changes equal the reviewed single replacement. Record the new amendment's formal ID privately on the source suggestion in the same guarded batch, and return that amendment after an exact replay. The link provides the original author and source revision through the private read. Test a pending proposal and primary amendment, a newly ineligible third-degree offer, a parent that changes or is decided during review, and an unchanged motion after preview cancellation. The chair's separate #45 action owns any provenance it records with committee agreement.
- [x] Run the focused suites. Verify SQLite and the real local Worker preserve source/applied revision foreign keys when an accepted suggestion's idea is filed.

## Task 4 — Connect Text, the passage editor and the proposal

**Files** — `app/src/screens/Bylaws.svelte`, `Editor.svelte`, `Proposal.svelte`, new `PassageIdea.svelte` and `PassageSuggestions.svelte`, `app/src/popoverActions.ts`, `App.svelte`, `RecoveryBar.svelte`, `core/{client,route,session,state,passageIdeas}.ts`, and `app/e2e/backend/backend.spec.ts`.

**Interfaces** — Add `Route {kind: "idea"; set: string; ideaId: string}` at `#/<set>/idea/<uuid>`. Extend `EditOpen` for an idea with `{ideaId, expectedRev, draft}` plus its existing passage seeds. The editor's wording surface consumes canonical seeds and emits the existing draft payload. The suggestion panel hands off `{targetNumber, expectedRev, suggestionId, sourceRev, range, replacement, suggestedBy}` in memory. The #45 consumer uses this input to prefill a chair preview.

- [x] Add a real backend Playwright case `carries one passage idea from question to filing` using separate author and peer browser contexts. Reuse the #49 test's per-case import and roster setup so a focused run has its own fixture. Start a question in Text, check the committee audience before saving, and reopen its stable link in a fresh signed-in context with no browser storage shared. Reply and resolve, find it under **Show resolved**, then save rough wording and submit two peer suggestions. Require both to persist, show the second against its old and current wording after accepting the first, and file the same item with its earlier discussion still visible to the committee. Check the ordinary proposal link and a signed-out public/redacted view. Include a route parser round-trip and a browser case for revocation, late reads and uncertain filing.
- [x] Build and run `npm --prefix app run e2e:backend -- -g 'passage idea'`. Expect the new flow to fail at the first missing entry point.
- [x] In Text, use the existing selected-paragraph range and add **Ask a question** plus a keyboard-accessible section action. Place active and resolved threads alongside their adopted passage. When the SHA differs, show the earlier excerpt in the document's list and provide explicit current-passage selection. Show **Visible to members of [committee]** before saving. For filing, show the exact draft and say which filed fields become readable under the current visibility, including redacted names where applicable. Keep the confirmation tied to the reviewed revision and visibility. Use plain-text wording inputs and render discussion with Markdown and differences with Redline.
- [x] Seed the shipped #43/#49 editor from the idea's saved wording. Share its target, comparison, conflict and changed-wording controls. Offer **Save wording** and **File proposal** as separate actions. After File, link the formal proposal and retain the older private URL and discussion. Add private **Suggest wording** on the idea and on a filed proposal's exact passage, with explicit stale review and author-only disposition. On a pending proposal, open an eligible **Offer as amendment** preview with the selected wording already present, retaining target/revision and author provenance in the handoff. Gate the pending chair preview consumer on #45's availability. Opening either preview records no committee action. Preserve the existing amendment-degree and lock checks.
- [x] Use `watchPassage` for private reads while the authorized passage is open. Accept monotonic responses scoped to set, selector and session generation. Clear private data and forms on confirmed loss of access or sign-out, and ignore in-flight responses from a prior route or session. Keep public snapshot state and private detail independent. Extend the existing recovery read so a private write remains uncertain until the matching private record has been checked. Recover capture/reply/suggestion by request ID, edits by revision, and filing by the saved alias. A confirmed save with a failed refresh retries reads only. Preserve unsaved wording on revision conflicts and transient failures.
- [x] Run the backend case after a fresh build and run `npm --prefix app run e2e -- e2e/editor.spec.ts e2e/passage.spec.ts e2e/proposal.spec.ts`. Check focus, resolution status, and the 360 px layout.

## Task 5 — Warn during drafting and validate publication inputs

**Files** — `app/worker/propose.ts`, `propose.test.ts`, `app/src/core/report.ts`, `report.test.ts`, `app/src/screens/Editor.svelte`, `Reports.svelte`, `app/e2e/reports.spec.ts`, and `docs/publishing.md`.

**Interfaces** — `missingRequiredHeadings(template: SetConfig["template"], sections: SnapProposal["body"]): string[]` in template order. `publicationFieldProblems(set: SetSnapshot): Array<{id: string; headings: string[]}>` checks the exact proposals destined for the edition's Report, including included top-level minority reports. #13 calls it during preview and again on the authoritative inputs it freezes during publication.

- [x] Update the Worker tests that expect `400 missing-section` on propose/edit to expect successful drafts, including `sections: []`. Add report cases for a missing `Justification`, blank text, lowercase `justification`, an exact nonempty match, extra headings, amendments, and an unselected proposal. A duplicate heading with an earlier blank occurrence must give the same answer in Editor and Reports. Add a Playwright case `shows required fields before publication` with links to the affected package proposals and a usable live Report/Notice preview.
- [x] Run `(cd app && ./node_modules/.bin/vitest run worker/propose.test.ts src/core/report.test.ts)`. Expect the new save and publication-field cases to fail.
- [x] Remove the required-heading save gate and the Editor's at-least-one-section check. Retain section shape/length validation and the other filing rules. Use exact heading and nonblank text, accept any matching nonblank occurrence, and retain extra headings. Show required-field gaps as nonblocking draft warnings. Show package-specific gaps in Reports with linked proposals in report order. Keep the amendment exemption.
- [x] Document #13's server contract in `docs/publishing.md`: refuse incomplete publication with proposal IDs and missing headings before inserting an edition. Validate and freeze the same authoritative input revision and set configuration. Composite omission does not bypass the gate. Existing frozen editions keep their stored sections. This ticket delivers the shared validator and warning because `POST /api/editions` is still pending.
- [x] Run the focused unit suites, rebuild, and run `npm --prefix app run e2e -- e2e/reports.spec.ts e2e/editor.spec.ts`.

## Task 6 — Round-trip the private record and prove publication isolation

**Files** — `app/worker/backup.ts`, `backup.test.ts`, `read.test.ts`, `app/src/core/snapshot.ts`, `app/e2e/backend/backend.spec.ts`, and `SPEC.md`.

- [x] Add a round-trip test with an unfiled question and a filed idea with an accepted and an open stale suggestion. Assert the stable private links, exact source/apply revisions, historical anchor, author/editor/resolver and reply text survive. Assert a removed author's historic name survives. Try archives with a wrong-set anchor, missing source revision, invalid range/hash, a public preparatory reply, and a status event pointing to a pre-filing revision. Require `400 invalid-archive` with the live revision and data unchanged.
- [x] Add a frozen-edition regression using the existing seeded edition reader and a draft-only sentinel. Compare edition content before and after private writes, filing and restore for public and redacted modes. Assert the question, private UUID, old draft wording, reply, suggestion and internal names are absent from anonymous/member ordinary snapshots, interim ZIP entries, and edition payloads. Include a warm-cache read. Reject restored edition proposal entries bearing preparatory IDs or internal thread/suggestion fields. Standard redaction still applies to the filed proposal author in the ordinary redacted view.
- [x] Run `(cd app && ./node_modules/.bin/vitest run worker/backup.test.ts worker/read.test.ts)`. Expect the archive round-trip and malformed archive assertions to fail until the format is implemented.
- [x] Extend the archive table map, schema parity tests, and replacement order alongside the schema changes in Tasks 1–3. Validate the namespace, null numbers and filing boundary, exact shapes, historical text and range references, safe attested names, and source/applied revision relationships. An offered amendment must be a numbered child in the same set. Reject formal ancestor, status and minority-report links to an unfiled item or pre-filing revision. Permit private history with former members. Insert proposals and revisions before their idea, reply, and suggestion rows. Keep admin archive authorization, caller retention, atomic replace, and monotonic version checks.
- [x] Update SPEC §§5, 7–10, 18 and 20 for the private lifecycle, read/write/restore contracts and publication gate. Specify that edition freezing consumes only the existing filed projection. Repeat the first-use flow across two authenticated browser contexts, including export/restore and finding the same private link and formal proposal afterwards. Exercise private/public/redacted audiences against the real backend.
- [x] Run all gates and inspect results before handoff.

  ```sh
  npm --prefix app test
  npm --prefix app run build
  npm --prefix app run e2e
  npm --prefix app run e2e:backend
  git diff --check
  ```

## Verification and follow-ups

Build and typecheck passed. The unit and Worker suite passed 1,404 tests, the browser suite
passed 390, and the real local Worker browser suite passed 24. The Astra medium review covered
the working tree. Regression checks cover its pending-revision, archive privacy, recovery,
and repeated-heading findings.

- [ ] Exercise the same input and revision handoff in the [#25][25] prototype when available.
- [ ] Call the publication validator from the edition writer in [#13][13].
- [ ] Connect the pending chair preview to the agreement action in [#45][45].

[48]: https://github.com/LPOregon/librecanon/issues/48#issuecomment-7073555235
[spec]: ../../../SPEC.md
[43]: ../specs/2026-11-21-ticket-43-working-passage-design.md
[49]: ./2026-11-21-ticket-49-live-passage-comparison.md
[25]: https://github.com/LPOregon/librecanon/issues/25
[45]: https://github.com/LPOregon/librecanon/issues/45
[13]: https://github.com/LPOregon/librecanon/issues/13
[design]: ../../design/DESIGN.md
