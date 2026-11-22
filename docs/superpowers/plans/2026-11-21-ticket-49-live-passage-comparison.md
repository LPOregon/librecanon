# Ticket 49 implementation plan — Live passage comparison

**Deliverable.** In the existing Editor, a member sees the result of their unsaved motion plus their selected proposals on every edit. A second member can share new wording while the first continues drafting. The first member can inspect that revision before using it. The alternatives warning and its regression test from #47 ship with this work. [Issue 49](https://github.com/LPOregon/librecanon/issues/49) · [Issue 47](https://github.com/LPOregon/librecanon/issues/47)

**Implementation order.** Land the local comparison in Tasks 1–2. Pin accepted source revisions in Task 3 **before** turning on polling in Task 4. Otherwise each snapshot can silently change the text the member is working against. Task 5 joins the two paths against real D1. Task 6 verifies the release.

**Starting point.** Read SPEC §§1, 6, 7, 9, 15 and 20 and the [shipped #43 design](../specs/2026-11-21-ticket-43-working-passage-design.md). Work from the repo root. For focused Vitest commands below, use the installed binary from the app workspace. Before browser checks, run `npm --prefix app test` then `npm --prefix app run build`. Playwright serves `app/dist`. Rebuild after each UI change and run against the current checkout’s preview server.

## Task 1 — Combine the motion and its selected sources over one passage

**Files.** Extend `app/src/core/edit/workbench.ts` and `app/src/core/edit/workbench.test.ts`. Reuse `mergeEdits`, `editsOf`, `passageView`, `adoptedRange`, `targetRange` and `linesOfWording`. The existing Python/TypeScript merge and its fixtures remain the oracle.

- [ ] Load the `lp-national` set with the snapshot loader pattern in `workbench.test.ts`. Add a `describe("passage comparison")` block. Start with the following two fixtures from `fixtures/lp-national-2026/combos.json`. Ranges are zero-based and end-exclusive.

  | Selection and adopted range | Expected result before typing |
  | --- | --- |
  | #4 + #8, `bylaws [6,7)` | One edit. “The convention special rules of order may authorize specified forms of preferential voting or cumulative voting.” Both #4 and #8 receive credit. |
  | #4 + #8, `special-rules [19,30)` | One unresolved Rule 8 §2 conflict. #4’s side has one line, “The election shall be conducted by cumulative voting.” #8’s side retains the detailed voting procedure. Each proposal alone produces its own clean wording. |

- [ ] Add a test for filing versus preview. Use two base sentences, “Give notice by mail.” and “Allow 30 days.” A selected source changes mail to email. The member changes 30 to 50 and excludes the mail/email change under **In this motion**. Assert all three strings separately.

  | Observation | Expected wording |
  | --- | --- |
  | File this motion | Give notice by mail. Allow 50 days. |
  | Preview with the source selected | Give notice by email. Allow 50 days. |
  | Preview after deselecting it | Give notice by mail. Allow 50 days. |

- [ ] Add the borrowed-wording regression. Open on the selected source’s wording and type the timing change. With email also included in the motion, expect one email substitution, the source’s ID still visible, and the timing change attributed to the draft. Deselecting the source retains any email wording included in the motion.
- [ ] Run the focused tests and confirm the new assertions fail before implementing the comparison.

  ```sh
  (cd app && ./node_modules/.bin/vitest run src/core/edit/workbench.test.ts -t 'passage comparison')
  ```

- [ ] Add pure `comparePassage` beside `passageView`. Give it the adopted lines, captured target and its edits, the selected inputs in merge order, the existing passage view, and the included motion text with its target span. Return ordered passage segments, their contributors, and clean wording when every conflict in the passage is resolved. Represent the local contributor distinctly in the view so it never becomes a proposal link or save ID.
- [ ] Construct the local side by replacing only its captured target span with the included motion wording. Diff the affected adopted slice with `editsOf`. Map its offsets and selected edits to the same coordinates before calling `mergeEdits`. In Edit, substitute the working side for the opened target. In Amend, keep inherited edits once with their attribution. Carry selected duplicates through the existing identical-edit rule.
- [ ] Track which conflict sides the member saw when choosing or rewording. Apply the resolution only to that mapped conflict and only when included in the motion. A newly selected incompatible source keeps its own inspectable side. Repeated text elsewhere and editing outside the conflict cannot reconcile it. Preserve empty replacement text as a deletion.
- [ ] Add cases for two equal sentences at different offsets, two conflicts with only one reworded, a new selection whose edit expands the span past the captured textarea span, a parent/child selection with inherited text, and Edit replacing its own prior wording. Assert both resulting segments and contributors. For an open conflict, assert that the clean result is unavailable.
- [ ] Run the following checks. Existing fixture parity and working-passage behavior must pass alongside the new tests.

  ```sh
  (cd app && ./node_modules/.bin/vitest run src/core/edit/workbench.test.ts src/core/edit/changes.test.ts src/core/merge/merge.test.ts src/core/compute.test.ts)
  ```

## Task 2 — Show the comparison and complete #47

**Files.** `app/src/screens/Editor.svelte`, `app/src/screens/EditorSources.svelte`, `app/src/core/compute.ts`, `app/e2e/passage.spec.ts`. Read `docs/design/DESIGN.md` and open `app/design.html` before editing the UI.

- [ ] Write a browser test named “compares the draft with selected proposals while typing.” Open the #43 passage fixture, type in **Your wording**, then toggle a source. Assert that the displayed result changes after each action and that toggling preserves the typed field. Capture outbound requests and the route. The gestures cause zero requests and leave the hash unchanged. Advance the poll clock separately when testing scheduled reads.
- [ ] Add “compares with adopted wording from Amend.” Open on a parent whose wording differs from adopted text. Reach **Compare with adopted wording** by keyboard, press Enter, and assert the excerpt equals the mapped adopted document lines. Verify the parent’s wording still appears as the target. Repeat the keyboard check at 360 px.
- [ ] Add “declared alternatives warn once in the passage editor.” Use the existing `openPropose(page, L245)` and `tick` helpers. Select LPO #4.0 and #4.1. Within **Proposed changes to this passage**, assert exactly one Combined warning naming both IDs, zero hard conflicts, and removal of the warning when either is unticked.
- [ ] Build and run the three new tests. Confirm they fail at the missing comparison or warning. Use this loop after the implementation too.

  ```sh
  npm --prefix app run build
  npm --prefix app run e2e -- e2e/passage.spec.ts -g 'compares the draft|compares with adopted|declared alternatives'
  ```

- [ ] Wire `comparePassage` to each wording passage using `motionOf(p)`, `fspan(p)`, and the already derived source merge. Cache that source merge across keystrokes. A change to one textarea should recompute only its local result. Preserve the existing save path through `motionOf`, including omitted or previously filed changes.
- [ ] Put **With selected proposals** next to the field. Label draft changes and proposal IDs in text. Reuse Redline and the existing conflict controls. Give adopted wording a native disclosure. Keep the textarea DOM node stable while typing or receiving updates. Announce a changed conflict count once and keep per-keystroke text outside live regions.
- [ ] Extract `alternativeWarnings(set, ids)` from `combineSet`. Call it from Combined and the Editor with their effective selected IDs. Preserve one-sided declarations and deduplication of reciprocal declarations. Render the messages inside the sources fieldset.
- [ ] Run the full `e2e/passage.spec.ts` after rebuilding. Verify the existing “50 days’ notice” test still files timing alone, then email alone. Extend that test to assert the combined preview at the filing boundary. Also check the restored-draft case retains the exact wording originally typed.

## Task 3 — Pin each source revision and review its replacement

**Files.** Keep snapshot comparison and source acceptance pure in `app/src/core/edit/passageSources.ts`, with `passageSources.test.ts` alongside. Wire it through `Editor.svelte` and `EditorSources.svelte`. Test UI transitions in `app/e2e/passage.spec.ts`.

- [ ] Write tests using one selected source B at revision 2. Supply successive snapshots directly, so the tests exercise the review behavior independently of transport.

  | Snapshot or user action | Accepted inputs and visible result |
  | --- | --- |
  | New touching C; unrelated D also changes | Offer C unchecked. B remains at r2. D produces no passage notice. |
  | B r3 changes wording | Show “Using revision 2” and offer review of r3. The preview still uses r2. |
  | Inspect r3, then keep r2 | Old and new wording were both inspectable. Text, selections and preview remain as before. The newer revision can be reviewed again. |
  | B r4 arrives while reviewing r3 | Mark the open review superseded. A click intended for r3 cannot accept r4. |
  | Review and accept r4 | Only B advances. Recompute the preview. Keep typing and all still-valid selections, blank picks and inclusion choices. |
  | B moves outside the passage | Keep the review reachable by selected ID. Show that the new version contributes no wording here. |
  | B or an ancestor is withdrawn | Remove the ineligible contribution, explain why, and retain the member’s own wording. |

- [ ] Run the focused suite before implementation and confirm failure on the new behavior. Reuse the same command after wiring it up.

  ```sh
  (cd app && ./node_modules/.bin/vitest run src/core/edit/passageSources.test.ts)
  ```

- [ ] At editor open, capture the target/base and the effective source revisions for any inherited selection. When a source is ticked, pin the authorized proposal data used by the merge, including edits, lineage, blanks and attribution. Keep pins in editor memory. Keep `sources`, draft storage and Combined’s remembered selection on their existing lifetimes.
- [ ] On a newer authorized snapshot, use `offersFor` for current offers and inspect already selected IDs independently. Compare proposal revisions and their effective inputs, even when an upstream change alters effective edits without advancing that proposal’s number. Use pinned inputs for preview until acceptance. Use current eligibility for withdrawal and access decisions.
- [ ] Give each stale row a keyboard-operable review with both revision numbers, old/new passage wording, **Keep using revision N** and **Use revision M**. Bind acceptance to the actual revision and effective inputs displayed in that review. Restore focus to the initiating control after a review action. A passive arrival leaves a focused textarea and its caret alone.
- [ ] Invalidate only conflict choices tied to changed side wording and blank picks no longer valid for that source. The current conflict key in `workbench.ts` contains IDs and line ranges only. Test a revision changing wording at the same range under the same ID. An earlier resolution must be reviewed before it can apply to the new sides.
- [ ] Test changed target and changed adopted base separately from changed contributor. Compare the captured target against the latest set entry by ID, including amendments opened from Combined with a captured parent object. A stale target/base preserves the draft, shows the reselect path and prevents a POST. Keeping or accepting a source cannot advance the edit’s captured `expectedRev`.
- [ ] Exercise the review with an already dirty textarea and a restored draft. Assert field value, local selections, title, motion inclusion and eventual save payload. An unrelated source revision must leave the editor mounted.

## Task 4 — Discover updates through the authorized snapshot read

**Files.** `app/src/core/snapshot.ts`, `state.ts`, their existing tests, and new `app/src/core/passageUpdates.ts` with `passageUpdates.test.ts`. Mount the watcher in the Editor. Use `app/src/App.svelte` for the access-refused state. The Worker contract is exercised by `app/worker/read.test.ts`.

- [ ] Write the scheduler cases with fake timers and a deferred loader. At 9,999 ms expect zero scheduled reads. At 10,000 ms expect one. Hold it open across another tick and a reconnect event and assert at most one in flight. Hide the page or go offline and assert scheduled reads stop. Returning visible/online catches up immediately. Close the editor mid-read and assert zero accepted updates from its late response.
- [ ] In `state.test.ts`, start a passive read at revision 5, accept a foreground read at 7, then resolve the passive read at 6. Assert the store still holds 7. Within the same access scope, equal revisions cause no rerender. For `pending`, `uncertain` and `refresh`, assert passive reads preserve the write and comment recovery state. Keep the existing foreground recovery tests green.
- [ ] Write access tests before wiring the timer. After a private 401/403, the app must remove pinned and displayed restricted data and offer sign-in/access feedback. A previously started success cannot restore it. For a visibility downgrade at the same revision, assert that the redacted representation replaces the old full view. For a transient network failure, retain the local draft and resume on reconnect. A confirmed refusal must never fall back to fixture JSON.
- [ ] Run the new tests and confirm they fail for the expected missing scheduler or state transition.

  ```sh
  (cd app && ./node_modules/.bin/vitest run src/core/passageUpdates.test.ts src/core/state.test.ts src/core/snapshot.test.ts worker/read.test.ts)
  ```

- [ ] Implement a watcher returning a cleanup function. Use the proposed 10-second interval while visible and online. Coalesce return-to-tab and reconnect events. On teardown, remove listeners, cancel timers and invalidate the outstanding callback. Requests contain no passage text, selection or draft metadata.
- [ ] Poll the existing `GET /api/snapshot` and reuse the supported-format check and timeout. Preserve typed access failures so the caller can distinguish refusal from temporary unavailability. Honor the Worker’s existing private/public/redacted representation and cache rules. Keep the static test/demo fallback restricted to the existing missing-API case.
- [ ] Factor snapshot acceptance from the recovery side effects in `refreshSnapshot`. Foreground reads keep today’s recovery behavior. Passive reads check access scope, lifecycle and revision before publishing. Invalidate earlier read generations when a confirmed refusal or scope change arrives. Distinguish a focus-triggered pending session lookup from confirmed revocation so switching tabs does not discard the draft.
- [ ] Mount one watcher per open passage editor, keyed by editor lifetime and set. Verify closing and reopening leaves one timer, and that a transient failure retries without a page reload. Re-run the scheduler, state, snapshot and Worker read suites.

## Task 5 — Rehearse Rule 8 with two members on real D1

**File.** Add a self-contained case named “Rule 8 live passage comparison” in `app/e2e/backend/backend.spec.ts`. Reuse its import/seed, roster and signed-token helpers. Provision both roles in this test so the focused command works on a clean database.

- [ ] Import the national config and both adopted documents from `texts/lp-national/`. Seed `seed/lp-national-2026-test.yml`. Create two independent browser contexts with distinct authorized members. Both must be able to propose in `lp-national`. Use B’s own newly created proposal for revision testing.
- [ ] In A, open Article 15. Select #4/#8 and assert one “or cumulative voting” change with both contributor IDs. Open Rule 8 §2 by selecting from the nominations sentence through “Tie votes affecting the outcome shall be decided by lot.” This puts both B’s later edit and the disputed procedure inside the active passage. Toggle #4, #8, then both. Assert each individual version and the combined unresolved deletion/rewrite against the fixture.
- [ ] In A, reconcile the disputed voting procedure with a unique test sentence. Leave the §2 nominations sentence untouched for B’s edit. Capture A’s exact textarea value, selected IDs and caret. In B, open the same passage. Assert B starts with its own selection and that A’s unique sentence is absent from B’s view and the Worker snapshot.
- [ ] In B, file a change to the nominations sentence. In A, wait for discovery without reloading and check that the new source starts unchecked. Select it and assert the preview contains A’s compromise and B’s first wording exactly once. Return focus to A’s textarea and set a known caret offset.
- [ ] Take A offline. In B, edit the same proposal to a distinct second wording and save. Bring A online. Before interacting, assert that A still shows the first wording in its preview, the new revision notice, and the original textarea value, focus and caret.
- [ ] In A, inspect both versions by keyboard and keep the old one. Reopen review, accept the new version and assert the exact second wording in the preview. A’s compromise, typed field and selections survive both actions. B still has its own selection. Synchronize on UI assertions or observed responses so the test works across timer boundaries.
- [ ] Run the focused real-Worker test on the current build.

  ```sh
  npm --prefix app run e2e:backend -- e2e/backend/backend.spec.ts -g 'Rule 8 live passage comparison'
  ```

## Task 6 — Verify and hand off

- [ ] Update SPEC §9’s Working passage section to record continuous comparison, what is pinned, and when shared changes appear. Check the wording against §§1, 7 and 20.
- [ ] Run the repository checks in order. Require each command to exit successfully.

  ```sh
  npm --prefix app test
  npm --prefix app run build
  npm --prefix app run e2e
  npm --prefix app run e2e:backend
  ```

- [ ] Obtain a read-only code review one model tier above the implementer after checks pass. Fix all findings, re-run affected checks and the full suite, and give the operator a one-line commit message. Leave the implementation uncommitted unless instructed otherwise.
- [ ] After the verified implementation merges, close #47 and #49 together. Include the Rule 8 two-session test and the #4.0/#4.1 alternatives regression in the closure note.
