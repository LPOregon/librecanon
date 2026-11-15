# Previous-session recovery plan

> **For agentic workers:** Use `superpowers:executing-plans` for each approved implementation slice. Checkboxes track work remaining; this document does not authorize deployment. Execute inline and report each slice before starting the next.

**Goal:** Finish the interrupted C1/Worker transition, prove usable member workflows on the sandbox, then delete member PAT support.

**Architecture:** Keep the existing Svelte app, framework-neutral TypeScript core, GitHub records and Cloudflare Worker. Finish existing work before adding more controls. Reuse reader logic for targeted reads; keep newer confirmed changes in memory until the shared snapshot catches up.

**Tech stack:** Svelte 5, TypeScript, nanostores, Vitest/Playwright, Python/PyYAML, GitHub App, Cloudflare Access/Workers. No new dependency, database or generic migration framework.

**Authority:** Current working `SPEC.md` §§5, 7, 9–10, 13, 15–16, 20; `docs/design/DESIGN.md`; `HANDOFF.md`. User clarification, 2026-11-15: PAT will be deleted after this phase; do not invest in it. Existing product/design decisions need no reopening.

## Findings and current evidence

- C1, session projection and initial Worker comments already have uncommitted implementation. Preserve those changes; review their diff rather than restarting. `HANDOFF.md:5` accurately limits them to local work.
- The old C1 plan rejects v1 snapshots. Working SPEC now expressly accepts them for reading and requires v2 configs for new builds/writes (`SPEC.md:296`, `SPEC.md:1831`). The compatible-upgrade note still describes that reconciliation as future work. Those instructions are stale; design conflict is no longer an unresolved implementation prerequisite.
- Engine identity needs deployment-layout verification. TypeScript runs `git rev-parse HEAD` in the caller's directory (`app/scripts/engine-version.mts:3`); Python anchors Git to its source directory (`tools/build_snapshot_local.py:44`). They agree locally but could disagree when instance and engine are separate checkouts. This is a source-observed risk, not a reproduced sandbox failure.
- Worker identity projection exists, but signed-out shell navigation and proposal entry still route to Join (`app/src/App.svelte:62`, `app/src/App.svelte:165`). Loading `/api/session` alone does not complete Access sign-in or member authoring.
- Worker comment success returns only `{ok:true}` (`app/worker/broker.ts:102`). The browser sets `commentAwaiting` but shared refresh only replaces the snapshot (`app/src/screens/Proposal.svelte:162`, `app/src/screens/Proposal.svelte:185`). No saved-record identity is reconciled, and there is no targeted proposal endpoint. A confirmed comment can remain blocked indefinitely; an older refresh can also replace newer local information.
- The current reader starts by listing every PR and every issue comment (`app/src/core/read.ts:301`). Calling that from a Worker endpoint would violate the intended one-proposal request scope. App last-editor enforcement is also still open (`HANDOFF.md:504`).
- B/P probes, compatibility bootstrap and private-data rollout already have historical evidence. Do not repeat their entire investigation. Their old pin/config observations are historical; recheck only what the next deployment depends on.

Fresh checks during this review: seven focused Vitest files, **154 tests passed**; `npm --prefix app run typecheck` passed. Command, run from `app/`:

```sh
./node_modules/.bin/vitest run src/core/snapshot.test.ts src/core/api.test.ts src/core/edit/save.test.ts src/core/session.test.ts src/core/worker.test.ts worker/broker.test.ts worker/proposals.test.ts
```

These checks do not establish a fresh full build, visual review, live Access flow, rollout safety or sandbox deployment. Handoff counts such as 403/162 remain historical.

## Global constraints

- No PAT features, migration framework, new PAT test expansion or deferred Join polish. Preserve existing temporary paths until replacement workflows are verified; deletion is the planned deliverable.
- PAT deletion covers member credentials only. Preserve Admin's separate memory-only credential path and historical attribution.
- v1 snapshot reads preserve unknown decision meaning. No inference from roles, package, carry or fold flags. New builds and Worker writes require migrated v2 set configs.
- Keep substantive decisions refused until exact-wording bindings exist. Keep edit/withdraw/restore/fold/update controls gated by their backend authority and lock support.
- Worker checks current membership, set, role and record state independently. Browser projection supplies presentation, never authorization.
- Preserve drafts, unknown metadata, adopted text and existing status reservations. No silent retries of uncertain writes; no duplicate submissions while reconciling.
- Local patches stay in memory, preserve shared `generatedAt`, and never mix adopted-text bases. No polling.
- Operator stages, commits and pushes engine changes. Prepare concrete reviewed artifacts before any external mutation approval; this planning task performs none.
- Implement one bounded slice at a time. Use existing local checks and sandbox independently; committee participation and real-phone review are not development prerequisites.

## Review focus

1. Separate engine/instance checkouts produce the same pinned engine identifier in app, API-builder and Python-builder manifests.
2. Legacy/malformed/mixed data cannot become writable or silently acquire decision meaning.
3. Expired login, nonmembership, wrong-set roles and removal fail at the Worker while preserving an unfinished browser draft.
4. Confirmed, refused and unknown write results remain distinct; stale shared refresh cannot erase a newer confirmed record or enable duplicate submission.
5. A non-App edit invalidates App-name trust consistently in shared and targeted reads, and blocks rewriting that body.

## Slice 1: Close C1 locally

**Files:** `app/scripts/engine-version.mts`, `app/vite.config.ts`, `app/vite.script.config.ts`, `tools/build_snapshot_local.py`; `app/src/core/snapshot.ts`, `app/src/core/read.ts`, `app/worker/proposals.ts`, `app/worker/broker.ts` and adjacent tests; `tools/test_config.py`, `texts/lpo/config.yml`, `texts/lp-national/config.yml`. Create `app/src/core/engine-version.test.ts` for the provenance regression (Vitest only discovers `src` and `worker` tests). Documentation: the two existing C1 plans and `HANDOFF.md`.

**Interfaces:** Preserve `engineVersion(): string`, `ENGINE_VERSION`, `isSupported`, `checkVersion`, and current format-2 constants. Both snapshot builders emit `{engine:<pinned engine SHA>,formats:{snapshot:2,config:2}}`; snapshot `v` is 2. Do not introduce a PAT-specific interface.

- [x] Reconcile the C1 plans with working SPEC §§5/15. Mark obsolete v1 refusal, pre-bootstrap rollout requirements and completed B/P prerequisites as superseded/historical. Retain source evidence and outstanding rollout gates.
- [x] Add a failing engine-provenance regression in `app/src/core/engine-version.test.ts` using a temporary instance Git checkout and a different caller directory. Confirmed it returned the instance SHA before the fix and the engine SHA afterwards. Both built Vite artifacts contain the Python manifest's engine SHA. `cd app && npx vitest run src/core/engine-version.test.ts` passes.
- [x] Anchor TypeScript Git lookup to the helper's source location, matching Python's existing approach. Sandbox checkout layout remains to be verified before rollout.
- [x] Review existing C1 coverage, add mixed-format builder cases, and check the LPO/national mappings and preserved reservations. Existing tests cover legacy and malformed snapshots, legacy Worker refusal, and pre-C2 decision refusal.
- [x] Run focused regressions red then green, Python config/merge suites, app tests, typecheck/build, component e2e and private/public Worker dry runs. Record actual results below. Config test requires `--with pyyaml` because its entry point lacks dependency metadata.
- [x] Review the local diff and record remaining gaps. No Worker/PAT completion claim follows from C1 passing.

**Exit:** Reviewed C1 implementation with reproducible engine provenance, readable legacy snapshots, v2-only new builds/writes, and fresh local evidence.

**Local execution evidence, 2026-11-15:** The cwd regression failed with the instance SHA and passed after anchoring the helper. App unit suite: 425 passed; config: 6 passed (`uv run --with pyyaml python tools/test_config.py`); merge: 12 passed; build/typecheck and 8 component e2e passed; private/public Worker dry runs passed. Both Vite artifacts contain the same engine SHA as the local 2/2 manifest and two-set v2 snapshot. Mixed-format builders refuse output. Python ResourceWarnings and existing Svelte warnings remain. Operator confirmed v1 reads and config migration before 1.0; sandbox checkout-layout verification remains open. This is not rollout evidence.

## Slice 2: Migrate the sandbox without a stale-client window

**Files/artifacts:** Sandbox engine pin, both instance set configs and deploy workflow; a dated rollout report alongside this plan. Engine sources only if Slice 1 exposes a deployment defect.

- [x] Read the actual current sandbox workflow/pin/config formats and record their SHAs. Confirm its pinned engine has the already-proved v1 compatibility bridge. Check the instance/engine checkout layout against Slice 1's provenance regression.
- [x] Prepare the exact pin/config diff, migration/refusal probes and recovery procedure. Preserve data and unknown config keys. Do not repeat B/P artifact creation or roster changes merely to reproduce old evidence.
- [x] Establish an operator-controlled no-write window before changing formats: close active development tabs and stop independent writers; suppress competing deployments until the v2 artifact is verified. With no members yet, use this operational window instead of building PAT transition machinery. If writers cannot be quiesced, defer the migration.
- [x] Ensure deployment runs cannot supersede the intended migration with an older engine/config pairing. Inspect both workflow copies; queue deployment execution rather than cancelling active deployment, and verify the chosen run's artifact provenance. Do not weaken private `/data/*` routing or PR-checkout restrictions.
- [x] After the concrete rollout is authorized, migrate both sets and pin the reviewed engine coherently. A failed build must leave the old deployed artifact available. Recover with the saved compatible engine/config pair; never run an unguarded old engine against v2 data.
- [x] Verify authenticated `/data/version.json` and `/data/snapshot.json`: expected engine SHA, formats 2/2, snapshot v2, both sets, `private, no-store`. Check Worker legacy-config refusal and pre-C2 decision refusal without recording private response bodies. Recheck anonymous/private-data behavior for any routing touched.
- [x] Record deploy/run IDs, refusal outcomes, recovery state and when the no-write window ended. Release the window only after a fresh tab reads the verified v2 deployment. Honor SPEC §15's 14-day policy for unattended format-changing releases; a deliberate sandbox test is separately recorded.

**Exit:** Proven sandbox migration (`bfd8b92`, PR #29, runs `43756566912` / `43756567078`) with explicit old-client quiescence and consistent deployed artifacts. No claim that legacy PAT clients gained server-side enforcement.

## Slice 3: Complete Worker sign-in and session presentation

**Files:** `app/src/App.svelte`, `app/src/core/session.ts`, existing `app/worker/broker.ts` session route; adjacent unit/browser tests and rendered design reference where markup changes.

**Interfaces:** Keep `/api/whoami` as the existing Access identity check and `/api/session` as caller-only `{name,admin,roles}`. Do not expose email, roster, fingerprint or credentials through the session projection.

- [x] Add failing browser cases for Worker Sign in returning to the current route/selection without `#/<set>/join`; expired Access, nonmember, failed session fetch and changed roles clear visible rights and retain unfinished work. Use full browser navigation through Access where needed; a redirected fetch returning login HTML is not sign-in success.
- [x] Implement the in-place Worker flow using the existing endpoints. Keep verified session loading on boot/focus and safe handling of superseded responses. Add the SPEC §10 permanent-record notice to Worker first-write surfaces. Do not redesign PAT Join.
- [x] Verify member/chair/alternate/nonvoting/admin-only presentation against current server roles, including set switching. Test direct API refusals independently of hidden controls. Do not expose authoring/status controls whose Worker support remains incomplete.
- [x] Run affected unit/browser tests and required UI verification (`755262a`: 427 unit + 173 e2e local; live sandbox Access sign-in check paired with Slice 4 deployment).

**Exit:** A member reaches the correct verified Worker session without a PAT detour; failure/revocation removes browser rights without losing a draft.

## Slice 4: Make comment completion observable

**Detailed implementation plan:** `docs/superpowers/plans/2026-11-15-slice-4-observable-comments.md`

**Files:** `app/src/core/read.ts`, `app/src/core/harness.ts`, `app/src/core/snapshot.ts`, `app/worker/proposals.ts`, `app/worker/githubApp.ts`, `app/worker/broker.ts`, `app/worker/index.ts`, `app/src/core/worker.ts`, `app/src/core/state.ts`, `app/src/screens/Proposal.svelte`; adjacent reader, broker and browser tests. Extract only logic needed by shared and targeted readers.

**Proposed interfaces for this bounded slice:** `GET /api/proposal/<number>` returns a validated projection for that proposal with its set and document-base identifiers; all reads require the existing Access/membership checks. Extend comment success additively to `{ok:true,url:<GitHub comment URL>}` using the existing `ProposalComment.url` as identity. Keep `postWorkerComment(set,number,body,fetchImpl)` arguments; return the confirmed URL instead of `void`. Preserve legacy `{ok:true}` status-write callers of the shared comment helper.

- [ ] Write refusal/success tests before code: incorrect proposal/set mapping, nonproposal/nonmember, unavailable GitHub, edited App markers, parent/amendment bases and pagination. Any instance member may read every set; per-set write roles must not become read restrictions. A targeted read must fetch only the requested proposal and necessary parent/config/base/account context, never repository-wide PR/comment lists. Bound calls and fail explicitly if the response cannot fit the request budget.
- [ ] Implement the existing SPEC §7 last-editor rule once for both readers: trust an App member-name marker only when the App authored and last edited it. Refuse rewriting an App PR body after a non-App edit. Preserve ordinary account attribution and safe rendering.
- [ ] Capture the comment URL from GitHub without exposing upstream bodies. Treat a successful upstream write with an unreadable receipt as unknown; never resend it automatically. Targeted read failure after a confirmed receipt remains a saved write.
- [ ] Add browser regressions for confirmed save/read-back, confirmed save/read-back failure, network/5xx/redirect/malformed receipt, older shared refresh, eventual matching comment and navigation to another proposal. Match the URL, never body text or `generatedAt`; repeated identical comments are distinct records.
- [ ] Implement memory-only reconciliation in existing app state: retain confirmed records over stale compatible snapshots; keep shared timestamp unchanged; reject mismatched document bases. Clear awaiting state only when targeted/shared evidence identifies the record. For an unknown outcome without a receipt, show refresh/check guidance and retain the draft without inferring success from matching prose or blindly enabling retry.
- [ ] Run reader/broker/core/browser checks, inspect changed UI per DESIGN §12, then exercise one real member/alternate comment and read-back on the sandbox. Record sanitized receipt/read-back evidence and measured Worker CPU/outgoing calls against SPEC §§7/16. If it exceeds the budget, narrow the reader before adding more write wiring.

**Exit:** One complete Worker comment workflow, including truthful failure states, safe refresh and actual sandbox read-back. This does not establish the remaining member workflows.

## Remaining phase: finish replacements, then delete PAT

These are subsequent bounded slices, not permission to bundle them into the recovery implementation. Each gets a concrete file/interface/test plan from the existing spec before code.

- [ ] **C2 then C3:** implement durable exact-wording bindings and decision fields, then formal-consideration/decision locks. Prove retained wording after branch deletion and stale/concurrent/ordinary-status lock bypass refusals before enabling decision UI.
- [ ] **Remaining broker operations:** author edit/withdraw/restore, fold and branch update. Enforce verified proposer ownership, last-editor trust, expected revision/base, current roles and locks. Fold never targets `main`. Migrate coordinated multi-document create/edit coherently; prove stale edits and partial/unknown outcomes before wiring member authoring controls.
- [ ] **Members/sign-in list:** implement broker step 6's file/policy ordering and guarded tidy, with explicit partial failure and no silent retry. Add/remove and role changes must take effect through real Access/Worker workflows, not fabricated browser identity.
- [ ] **Member acceptance:** sign in, create proposal, create amendment, comment, record permitted ordinary/decision outcomes, edit/withdraw/restore, fold/update when eligible, and manage sign-in access within each role. Include cross-set refusals, concurrency, interrupted writes, freshness and sandbox read-back. No committee pilot is required to run these checks.
- [ ] **Delete member PAT support as the phase-ending cleanup:** remove member Join/token persistence, transport branches, mode-specific UI/tests and supported config choice. Clear remembered member credentials without deleting drafts; handle legacy configs explicitly. Preserve Admin's separate memory-only path and historical attribution. Delete obsolete tests rather than expanding them; add only Worker/legacy-config/credential-cleanup regression coverage needed to prove removal.

**PAT boundary:** No investment in PAT while the replacements are built. Retention exists only to avoid removing working development paths before replacement proof; it is not a product commitment or a separate hardening project.

## UI sequencing and completion report

UI 10a can proceed separately after C1 closure; it need not wait for the entire broker. Omit its superseded PAT Join redesign. Keep 10b and 10c separate, preserve their named core exceptions, and prioritize 10c's draft/metadata-loss defects before claiming authoring ready. Finish slice 10 only after those prerequisites. Do not hide these defects behind a claim that the Worker transition is complete.

For each slice, report implementation, local verification and live verification separately, with files, commands/results, artifact/run IDs, screenshot paths when applicable and remaining blockers. Update the handoff with that evidence rather than replacing acceptance gates with green test counts.

**Next executable scope:** Slice 4 (`docs/superpowers/plans/2026-11-15-slice-4-observable-comments.md`).
