# Handoff — LibreCanon

State at 2026-11-15. Broker steps 1-3 and step 4 Slice A are built, merged and proved on the sandbox; Slices B and P are merged
(engine `fb61b33`, `0aaaef0`), not yet probed on the sandbox. UI overhaul slices 0-8 and a partial slice 9 are built
(slice 8 engine `20d2b4e`, contextual preview follow-up `8393574`; slice 9 operator review pending). The separate Combined prerequisite fixes are implemented
and independently reviewed: build passed, 35 covering e2e tests passed, and browser captures at
390/820/1440 in both themes recorded no page errors or horizontal overflow.
Slice 7 passed 363 unit tests, 116 browser tests and build/typecheck; 37 screenshots and keyboard checks verified.
Latest slice 9 verification: 370 unit tests, 162 browser tests and build/typecheck passed;
JS 96.28 KB gz, CSS 7.50 KB gz. Root workspace unit/typecheck and transferred file hashes also verified.
Operator reviewed the initial slice 8 modal and accepted the contextual preview follow-up as functional.
The follow-up also has automated/browser capture verification.
Next UI work: operator review of partial slice 9; Worker role gating awaits verified membership/role support.
Broker format compatibility bootstrap committed and pushed at `78bcca5`, independently reviewed; malformed-YAML disclosure finding fixed and scoped re-review cleared. Post-fix checks: 388 app tests, 3 config tests, 12 merge tests, typecheck, build and Worker dry run passed. Config/snapshot remain v1; no deployment or live probes. Evidence: `docs/superpowers/plans/2026-11-15-broker-format-compatibility-bootstrap-report.md`. Next broker action: authorized sandbox engine pin/deployment and B/P/bridge probes; revise C1's compatible upgrade path before migration implementation.
Private-data guard implemented locally (2026-11-15), independently reviewed with no blocking findings; pending operator commit/push: private/missing/unknown visibility verifies Access JWT and fresh roster membership before all `/data/*`, with private/no-store responses. Build generates matched visibility/routing for the existing plain sandbox deploy command; public remains static, redacted builds fail closed until API projection exists. Checks: 402 app tests, build/typecheck, Python merge and private/public Worker dry runs passed; local alias requests denied or redirected to guarded canonical path. Plan/evidence: `docs/superpowers/plans/2026-11-15-private-data-guard.md`. Sandbox remains on Slice A; no deployment or role probes. Refresh the rollout target after committing this guard; old patch to `78bcca5` is superseded. Roster still lacks member/alternate roles and usable Access sessions. Rollout plan: `docs/superpowers/plans/2026-11-15-sandbox-bp-format-rollout.md`.
The C1 migration draft remains unapproved: its legacy-snapshot refusal conflicts with SPEC §15 and needs an explicit compatible upgrade path.
Slice 9 committed at `438ae29`; earlier selection-cancellation, stale Worker identity and access-invalidation findings are resolved and covered by regressions. Bootstrap source/test changes committed and pushed at `78bcca5`. Independent review cleared Important I1; minor M1 (read predicate regression coverage) deferred in the evidence report. Existing Python ResourceWarnings and Svelte warnings remain.
The operator stages, commits and pushes; agents never do.
Delegation preference (2026-11-15): use Terra for routine bounded implementation without another reminder; primary agent handles coordination, difficult decisions and independent review.
Design/reconciliation updates are documentation only, not implementation or verification evidence.
Historical checks reported at the earlier close: `tsc` 0, unit/e2e green on a fresh build, fixtures
regenerated with no diff. These do not establish that the known defects or untested workflows are fixed.

Working-doc authority: SPEC defines product behavior/security; DESIGN defines appearance; this file
records implementation and verification status. Approved plans define a bounded execution scope.
Completed plans and their proposed test counts are historical, not current requirements or fresh proof.
When requirements intentionally exceed the code, keep the gap explicit rather than weakening the spec.

## Where things stand
- M1's initial read-only implementation and the existing M2 personal-token features are built;
  M2 as currently specified is not complete. Broker coverage and end-to-end member workflows remain
  partial. The reader, sandbox deploy and broker steps 1-3 have run against real GitHub and
  Cloudflare (sandbox only); write endpoints other than comment have not been sandbox-probed.
- The engine's deploy workflow (`.github/workflows/deploy.yml`) still builds the snapshot from the **seeds**
  (`tools/build_snapshot_local.py`). The reader (`app/src/core/read.ts`, SPEC §7; CI entry `npm run snapshot:api`)
  builds it from real PRs. Only the sandbox workflow runs it, and no screen calls it yet (live mode).
  2026-11-11: seeding the sandbox (`tools/seed_repo.py`) and comparing (`tools/compare_snapshots.py`) came back
  IDENTICAL for LPO (15 proposals) and national (6; #4 and #8 edit two documents). It retries GitHub 502/503/504
  three times. Not yet exercised on real GitHub: a behind proposal (rebased/conflict/empty), amendments,
  comments and status records.
- The spec is ahead of the code (SPEC §10, §11, §19, §20 rewritten 2026-11-11). The code cleanup is done:
  passphrase mode, `core/cloudflare.ts` and the floor statuses are gone. **Before bumping the sandbox's
  `ENGINE_SHA`,** still to change in that repo: drop the workflow's `access/` copy step, and set
  `access:` in its `librecanon.yml` (`access: passphrase` now fails the reader).
- The engine/instance data split and public release belong to M5/1.0 after the intervening milestones
  (SPEC §15), not immediately after the reader: move LPO's data into private `LPOregon/librecanon-lpo`,
  replace LPO fixtures with public ones, rewrite the engine's history, then make it public.

## Order of work
1. DONE: code cleanup to match the spec. DONE: threat-model redo (decisions below).
2. IN PROGRESS: the write broker on the sandbox (steps 1-3 done; step 4 in slices). Measure the free-plan
   limits (SPEC §16). Use a suitable implementation model and an independent capable reviewer;
   unresolved design decisions go to the operator.
3. IN PROGRESS, alongside 2: UI overhaul (slices 0-8 built; slice 9 partial and awaiting operator review; Worker role gating and slice 10 remain). Incorporate the
   approved design changes as their core/Worker support is built. DONE before slice 7:
   `docs/superpowers/plans/2026-11-14-combined-regressions.md`. Variant-bearing keys prevent reused
   renderer items crossing edit/conflict or base/hunk shapes; conflict versions share the heading
   renderer. The 35 passing covering e2e tests include genuine in-place selection changes and reverse
   transitions. DONE: slice 7 (Text), under
   `docs/superpowers/plans/2026-11-14-ui-slice-7-text.md`; verification below.
   DONE: slice 8 and contextual preview follow-up, under
   `docs/superpowers/plans/2026-11-14-ui-slice-8-editor.md` and
   `docs/superpowers/plans/2026-11-14-editor-preview-context.md`; evidence and limits below.
   NEXT: operator review of partial slice 9; contextual preview accepted as functional.
4. Interim record, then M3 editions, M4 new term, M5 split and 1.0 (SPEC §15, Order of work).

Development/adoption policy (decided 2026-11-14): take the work as far as practical independently,
using local/browser checks, realistic bylaws/platform scenarios and the real sandbox integration.
Do not require an early LPO committee pilot or pause later milestones waiting for participants.
Before actual use, resolve the known Combined stale-redline failure and required access/identity
protections, and demonstrate functional member workflows rather than rely on mocked write tests.
Then onboard the LPO Bylaws Committee at its current stage, importing existing work and decisions
without a forced restart/new cycle. Preserve known ids/provenance and label unknown historical
wording as unbound. First use supplies user-value/usability evidence; no planned scope is removed.

Review follow-through (2026-11-14; retained here so the separate review packet is disposable):
- Observed Combined defect: changing `sel=4.0,4.1` to `sel=4.0,4.2` within the same page updated
  the selection/summary but left the old redline; `passageBlocks` threw on undefined `newLines`.
  Reloading rendered the conflict correctly; root cause was not established at that observation.
  Resolution and verification are recorded below; reload was not used as a fix.
- Historical slice 7 prerequisite gate (Terra report, 2026-11-14; subsequently cleared): stopped before implementation. Conflict-side
  lines still render directly as paragraphs (`app/src/Redline.svelte:167–168` at report time);
  stale in-place selection is not established fixed, and the existing `page.goto` test does not
  cover it. No files changed; no slice 7 tests, build or screenshots ran. This is a reported
  prerequisite finding, not a fresh reproduction by this documentation reconciliation.
- Combined prerequisite resolution (2026-11-14): `Redline.svelte` now includes each union variant
  in piece/segment keys, preventing an existing variant-specific snippet receiving a different
  shape through its reactive item getter. Conflict lines reuse `baseLine`, preserving headings,
  blanks and paragraph styling. Build passed; 35 covering e2e tests passed, including same-page
  edit→conflict→edit in Redline and Changes only, gap preservation, conflict headings, blanks,
  Present and Clean. Independent production/test reviews found no blockers. Visual captures at
  390/820/1440 in both themes reported no errors/overflow; images inspected. Evidence:
  `/tmp/librecanon-combined-E6dH4s/`. No full-suite or sandbox claim; existing Proposals build
  warnings remain. Both local slice-7 gates were cleared before slice 7 implementation.
- Slice 7 resolution (2026-11-14, engine `5046458`): Text built and independently reviewed;
  363 unit tests, 116 browser tests and build/typecheck passed. The short-window rail test initially
  found 0.15625 px clipping from rounded `scrollTop`; outward rounding of the required scroll movement
  fixed it without weakening the assertion. All 37 responsive/theme/stress screenshots were inspected;
  captured app states had no page errors or horizontal overflow. Keyboard checks verified tab order,
  Enter focusing the chosen heading, visible focus outlines, and Escape returning focus to Contents.
  Evidence (temporary local files): `/tmp/librecanon-slice7-20261114/report.md`, `visual-report.md`,
  test logs and `screenshots/` in that directory. Local UI evidence only; no sandbox integration claim.
- Source-observed Update discrepancy: `core/edit/save.ts` `rebaseThenUpdate` obtains authorization
  headers but does not pass them to `core/api.ts` `updateBranch`; its writes have no authorization.
  No live failure was induced. Resolve and verify the actual request path.
- Before committee use, prove real broker writes/read-back, concurrent/stale edits and partial
  write failures; mocked acceptance tests and historical green counts are not that proof.
  Private-data routing and App last-editor attestation remain the existing production prerequisites.
- Independent validation also needs a complete platform scenario, realistic scale and actual
  Worker/API-budget measurements. Before broad rollout, exercise setup, upgrades, recovery and
  operator succession. Reconcile contradictory historical verification claims when reporting readiness.
- Review suggestion not separately approved as a new feature: make existing email-list use easy
  with stable proposal/revision links; do not require all discussion to migrate into the app.
  Evaluate that detail before implementation rather than assume mutable proposal links pin wording.
- Preserve the current architecture; no database/framework rewrite was recommended. All approved
  behavioral changes are in SPEC and DESIGN above, with publishing examples in `docs/publishing.md`.
- The dropped second-account fork-PR test is not a human action; recheck after the engine is public.
  Verify sandbox #2's Recommended status through the API-reader workflow and resulting snapshot,
  including the collaborator-permission lookup; a displayed label alone is not sufficient proof.
  These are engineering verification tasks, not requests for the operator to inspect by eye.

## Waiting on the human
All current spec decisions accepted by the operator (2026-11-14); no further spec read-back or
approval is pending. This acceptance is not implementation or verification evidence.

Cloudflare account security action closed: the operator confirms MFA is enabled (2026-11-14).
No particular MFA method or recovery check is asserted.

Remaining operator action:
1. When the member workflow is functional, do a short real-phone usability check: sign in, find a
   proposal, read its changes and try the authoring/selection controls on the sandbox. This is
   deferred until that workflow is ready, not a blocker to independent development. No projector
   review is requested. This does not require committee participation.

## Settled (do not raise again)
- Statuses: LPO's seven stay, with their names. `ratify` is reserved to the chair (`roles: [chair]`) in
  `texts/lpo/config.yml` and SPEC §5. The sandbox's two status lists are synced to the engine's and take effect
  on that repo's next push.
- **Blocker for prod:** a marker on the App's record is trusted as a verified name only once the reader's "App
  was the last editor" check is built and `editor` is confirmed on the sandbox (threat-model note 5).
- Cloudflare stays on the operator's personal account (SPEC §20); the engine is owned by `LPOregon/librecanon`.
- Declined: cosponsors, and a cutoff for new business (SPEC §17). Do not build.

## The write broker (SPEC §10, decided 2026-11-11)
Members sign in through Cloudflare Access. The site Worker validates the login, holds the GitHub credential and
writes for them. Design: SPEC §10, §7 Live mode, §20. Build on the sandbox (`LPOregon/librecanon-sandbox`: bump
its `ENGINE_SHA`, pass its audience tag as `POLICY_AUD`), never on LPO's real data. Each step is tested and
reported before the next.
1. DONE 2026-11-11: Worker skeleton (`app/worker/broker.ts`): JSON body and same-origin `Origin` checks, role
   lookup, comment endpoint, a unit test for every refusal in SPEC §13.
2. DONE 2026-11-11: `core/members.ts` (`fingerprint` HMAC under the secret `FINGERPRINT_KEY`, `parseMembers`,
   `memberLookup`); a bad `members.yml` fails closed.
3. DONE 2026-11-12: GitHub App `librecanon-sandbox` installed on the sandbox only; `worker/githubApp.ts` mints the
   installation token and reads `members.yml`. Secrets `GITHUB_APP_ID`, `GITHUB_APP_KEY`, `FINGERPRINT_KEY`;
   the sandbox deploy passes `POLICY_AUD` (repo variable) and `GITHUB_REPO`. Never paste keys into the chat:
   clipboard + `wrangler secret put`.
4. Endpoints, one slice at a time (below): propose, edit, status (incl. reserved), fold, withdraw, update branch.
5. Single-proposal read (`GET /api/proposal/<n>`) and the app's live-mode patch. Measure CPU time and outgoing
   calls against the free-plan limits (SPEC §16) and report the numbers.
6. Members screen and the Access-policy sync (a Cloudflare token the user creates; chair/admin actions).
7. The app switches to the Worker for writes in `worker` mode; `personal-token` stays.

### Broker slices for a cheaper model: read this first if you are that model
Rules: work one slice at a time and stop after it. Run `npm --prefix app test` and `npm --prefix app run typecheck`
(both must pass) and `npx wrangler deploy --dry-run` from `app/`. Never `git add` or `git commit`. Never log or
return a token, key or GitHub response body (errors carry a status code only). Every new refusal gets a unit
test. Copy the structure of `app/worker/broker.ts` and `app/worker/githubApp.ts` rather than inventing a new
one. Do not change SPEC.md or decide design questions: put the question at the end of your report. Before
coding, read SPEC §5, §7 (the reader), §10 and the code named in the slice, reply with a short plan and wait for
the reviewer. Report: files changed, tests added, anything you were unsure of.

**Slice A: DONE 2026-11-12** (engine `9aabc1d`; on the sandbox a chair comment 201 as the App, wrong set 404,
non-PR 404). `worker/proposals.ts`: `proposalSet` and `postComment` on `repoFetch`, wired into `deps`.

**Slice B: DONE 2026-11-13** (engine `fb61b33`; sandbox probe below still to run). **`POST /api/status`** (set a status, or record the committee's decision). The rules are SPEC §9 Status
(last paragraph) and §5 Status and committee decisions. Read `app/src/core/api.ts` `setStatus` (the
personal-token version), `core/harness.ts` around `statusHistory` (how the reader honors a marker) and Slice A.

1. **Lookup returns more than the set.** Replace `proposalSet(cfg, number): string | null` with
   `proposal(cfg, number)` returning `{ set, kind, open, labels, statuses } | null`, same calls as now:
   - `kind`: base ref `main` is `"proposal"`; a base ref that starts with the same set's prefix is `"amendment"`;
     any other base is `null` (not a proposal of this instance).
   - `open`: `state === "open"` and not merged. `labels`: the PR's label names.
   - `statuses`: the matched set's `statuses:` from the `config.yml` already fetched. Each entry needs an `id`
     matching `/^[a-z0-9-]+$/`, an `applies_to` array of `"proposal"`/`"amendment"`, and optional `roles` (array
     of strings); any malformed entry or a missing list throws (fail closed, 502). Do not import `core/admin.ts`.
   - `Deps.github.proposalSet` becomes `proposal`; the comment endpoint compares `p?.set` and still allows closed
     PRs.
2. **Marker builder moves to a Worker-safe module.** New `core/statusRecord.ts` (imports only `js-yaml`) holding
   `buildStatusComment` and `labelSyncOps`, moved from `api.ts`; `api.ts` re-exports both so its callers do not
   change. In the builder: `dump(data, { lineWidth: -1 })` (no folded lines), and throw when `by` fails
   `isSafeName` or when `note`/`ballot` contains a line break, `<!--` or `-->` (a `-->` would close the marker).
3. **Endpoint** `POST /api/status {set, number, status, date?, note?, tally?, ballot?}`, same order and helpers as
   `comment`. Extra rules, each a refusal with its own test:
   - role for the set must be `member` or `chair` (`MAY.status`), else 403 `forbidden`;
   - lookup null or another set → 404; not `open` → 409 `closed`;
   - `status` not in `statuses` or not applying to `kind` → 400 `bad-status`; the status has `roles` and the
     caller's role is not in it → 403 `reserved`;
   - `date`: `YYYY-MM-DD`, a real calendar date (round-trips through `Date.UTC`), not after today UTC + 1 day;
     absent → today UTC. Inject the clock (`handle(request, deps, now = new Date())`) so tests fix it;
   - `note` ≤ 500 chars, `ballot` ≤ 100: non-empty, one line, no `<!--` or `-->`;
   - `tally`: an object with exactly `yes`, `no`, `abstain`, each an integer 0–1000;
   - `by` is `member.name`; the request cannot send it (unknown key → 400).
   Then post `buildStatusComment(status, {date, by, note, tally, ballot})` with `postComment`, then the labels.
   Comment fails → 502. Label step fails → 201 `{ ok: true, labelSynced: false }` (the comment already stands);
   success → 201 `{ ok: true }`.
4. **Labels.** `syncLabels(cfg, number, add, remove)` in `proposals.ts`: `POST /issues/{n}/labels {labels: add}`,
   then `DELETE /issues/{n}/labels/{encodeURIComponent(name)}` for each, a 404 on delete counted as done. The
   names come from `labelSyncOps(p.labels, status)`: the PR's own labels and a config status id, never request
   text. Wire into `deps` in `index.ts`.
5. **Not in B** (Slice C): `without_objection`, `as_amended`, `reconsiders`, `roll`. Refuse them as unknown keys.

Tests: every refusal above; an `alternate` refused; a `member` setting an unreserved status 201; a `member` on a
reserved one 403; a `chair` on it 201; an amendment status on a proposal 400; a closed and a merged PR 409; a base
ref of another set or a random branch → not a proposal; a malformed `statuses` list → 502; bad dates
(`2026-02-30`, two days ahead, `2026-1-5`); `-->` and a line break in `note`; the marker parses back with
`parseStatusComment` and the reader's `toStatusEntry` (in `core/harness.ts`, export it) honors it as the App;
label failure → `labelSynced: false`; label names encoded in the path.

Reviewer checklist: the kind and statuses come from the repo, never the request; no request text reaches a URL
path; a member cannot record a reserved status by any field combination; the marker cannot be closed or extended
from `note`/`ballot`; comment endpoint behavior unchanged (Slice A tests still pass); bundle builds; no new
dependency. Sandbox probe after review: member and chair statuses on #22 (an amendment) and a proposal, a
reserved status as a member, a status on a closed PR, then delete the probe comments and reset the labels.

**Slice P: DONE 2026-11-14** (engine `0aaaef0`; sandbox probe below still to run). **`POST /api/propose`** (designed 2026-11-14; a new proposal or amendment, written by the App). Rules: SPEC
§5 Branch and PR (working letters, amendment ids, PR body), §9 Highlight to edit (the write sequence and commit
message), §10 The write broker and Identity (Authorship: `proposer_id`), §13. Read Slice B's code first and copy its
shape; read `core/edit/save.ts` `saveNew` (the personal-token version of the same writes). Endpoint only: the
Editor keeps its personal-token path until broker step 7.
The later coordinated-changes design (SPEC §9, decided 2026-11-14) supersedes this built
single-document request/write contract when implemented; the Slice P description below records
what exists today, not the final multi-document interface.

1. **Request** `{set, doc, baseSha, text, title, sections, parent?, blanks?}`; any other key → 400.
   - `doc`: a document id from the set's `config.yml` `documents:`. The Worker builds the path
     `texts/<set>/<file>` from config; `file` must match `/^[a-z0-9][a-z0-9._-]*\.md$/` (no slash) or 502.
     No path ever comes from the request.
   - `baseSha`: the blob sha of the document the client edited from (`/^[0-9a-f]{40}$/`). The Worker reads the
     current blob at the base ref (main, or the parent's head); a different sha → 409 `base-moved` (the
     client reloads and shows the difference, SPEC §9).
   - `text`: the whole new document. ≤ 1,000,000 chars, no `\r`, no `<!--`; differs from the base text
     (else 400 `no-change`); the front matter (`bodyStart` in `core/redline.ts`) is byte-identical to the
     base's (else 400 `front-matter`).
   - `title`: 1–120 chars, one line, no `<!--`.
   - `sections`: 1–10 of `{heading, text}`; heading 1–80 chars, one line, not starting with `#`; text 1–10,000
     chars, no `<!--`. Headings outside the template are allowed (SPEC §5).
   - `blanks`: optional `{name: {label, candidates}}`, ≤ 10; name `/^[A-Za-z][A-Za-z0-9]{0,15}$/`; label 1–200,
     one line; candidates 1–20 strings of 1–100 chars, one line; no `<!--` anywhere. Every declared name
     appears as `[[name]]` in `text`, and every `[[name]]` in `text` that is not in the base text is declared
     (else 400 `bad-blanks`).
   - `parent`: an open PR number of the same set (via Slice B's `proposal()`): absent → a proposal on `main`;
     present → an amendment on the parent's head ref. Parent not found, other set → 404; closed → 409 `closed`.
     No depth limit (SPEC §5: a third-degree amendment is warned in the app, not refused). The parent being
     behind is not checked here (the update-branch endpoint comes later).
2. **Role**: `MAY.propose = ["member", "chair"]`; else 403 `forbidden`. Same check order as Slice B.
3. **Lookup additions.** `proposal()` also returns `id` and `cycle` (from the PR body's `<!-- proposal` marker,
   parsed with js-yaml; unreadable → null fields) and `head: {ref, sha}`. An amendment whose parent has no
   readable `id` → 409 `parent-unreadable`. Validate `branch_prefix` in `setBranchPrefix`'s callers in the
   Worker: `/^[a-z0-9][a-z0-9-]*\/$/`, else 502 (it reaches API paths).
4. **Id.** Pure functions in a new `core/proposalRecord.ts` (imports only js-yaml and `core/marker.ts`), each
   with vitest cases:
   - `nextLetter(used: string[]): string`: bijective base 26 (`A`…`Z`, `AA`, `AB`…), one past the highest
     used letter, never a gap (letters are never reused, SPEC §5). Non-letter ids (`4.2`, `5-alt`) are ignored.
   - `nextAmendment(parentId, used: string[]): string`: `<parentId>.a<n>`, n one past the highest `.a<n>`
     directly under that parent.
   The Worker collects `used` by listing `GET /pulls?state=all&per_page=100` (pages until short, at most 20
   pages, else 502) and reading ids from head refs under the set's prefix: `^<prefix>(<id>)-` where the id is
   `[A-Z]+` for letters, and `<escaped parentId>\.a(\d+)` for amendments. For letters, count only PRs whose body
   marker's `cycle` equals the set's `cycle`, or is unreadable (counted, so a letter is never reused by mistake).
   **Claim race**: after creating its branch, the Worker lists `GET /git/matching-refs/heads/<prefix><id>-`.
   If more than one branch claims the id, the branch whose name sorts first keeps it; a loser deletes its own
   branch and retries with a fresh `used` list, at most 3 tries, then 503 `busy`.
5. **Writes**, in order: create the branch `<prefix><id>-<slug>` at the base head (`POST /git/refs`); write the
   file (`PUT /contents/<path>` with `baseSha`, `branch`, message `#<id> <title> — proposed by <name> via
   LibreCanon`); open the PR (`POST /pulls`, title `#<id> <title>`, base `main` or the parent's head ref, body
   from `buildProposalBody`); then `syncLabels` with `status:<default>` (the status with `default: true` that
   applies to the kind; none → 502). A failure after the branch exists deletes the branch (best effort), then
   502. Label failure → 201 `{ok, number, id, labelSynced: false}`; success → 201 `{ok, number, id}`.
   - `buildProposalBody(meta, sections)` and `slugify`, `commitMessage` move from `core/edit/save.ts` to
     `core/proposalRecord.ts` (save.ts re-exports, callers unchanged). Body: `dump(…, { lineWidth: -1 })`;
     meta `v: 1, id, set, cycle, proposer: member.name, proposer_id: member.id, parent?, blanks?`.
   - Branch and PR names use only config values, the assigned id and `slugify(title)` (`[a-z0-9-]`).

Tests (fake fetch, as in Slice B): every 400/403/404/409 above, each its own case; an `alternate` → 403; a
member proposes → 201 with `id: "A"` on an empty repo and the next letter after `A`,`B`,`Z` → `AA`; a closed
`C` still counts; a letter from another cycle does not; an unreadable body counts; amendment ids `C.a1` then
`C.a2`, and `C.a1.a1` under `C.a1`; the claim race (two branches for `D`: the later-sorting one deletes and
retries; three losses → 503); `base-moved`; front matter changed → 400; a `[[X]]` undeclared → 400; the body
round-trips through the reader's `parsePrBody` with `proposer_id` present and not displayed; the commit
message and PR title; no request string reaches a URL except through `slugify` or validated config; a failed
PR create deletes the branch; label failure → `labelSynced: false`. `nextLetter`/`nextAmendment` unit cases
in `proposalRecord.test.ts`, including `Z`→`AA`, `AZ`→`BA`, `ZZ`→`AAA`.

Reviewer checklist: the path, branch and base come from config and the lookup, never the request; nothing is
written to `main`; a member cannot reuse or pick an id; `proposer_id` is the caller's fingerprint; the body
marker cannot be closed or extended from any field; Slice A and B tests pass unchanged; bundle builds; no new
dependency. Sandbox probe after review: a member proposes on `lpo` (gets the next letter), an amendment to it,
an `alternate` refused, a stale `baseSha` → 409; then close the probe PRs and delete their branches.

**Later slices, not designed yet:**
- C is three slices, built in this order (split 2026-11-14; C2 and C3 depend on C1):
  - C1: the `decided` flag and its migration: every set config, the Python reference and the TypeScript
    reader, both fixtures, the chip mapping (DESIGN §3), and the format-version bump of `config.yml` and
    the snapshot (SPEC §5, §15). No roles-based fallback.
  - C2: decision fields (`without_objection`, `as_amended`, `reconsiders`, `roll`) and the exact-wording
    binding: a durable ref per binding (`refs/librecanon/bound/<id>/<n>`), bound edits embedded in the
    snapshot, "View decided wording" (SPEC §5, §7). With the decision fields, `StatusChip` gains
    "· without objection" and "as amended" (DESIGN §3).
  - C3: formal consideration and the locks: Mark under consideration, committee-authorized Return to
    drafting, the Worker's refusals of Edit, Withdraw and Update on locked wording; no generic reset
    after a decision (SPEC §5, §9, §13).
  UI slices must not draw these controls or suffixes before their core/Worker support exists.
- Edit and withdraw compare the caller's fingerprint to the PR's `proposer_id` (written by Slice P); the chair
  may withdraw and restore on the author's behalf (SPEC §10 Authorship).
- Fold must refuse any PR whose base is `main` (threat-model note 1).

## UI overhaul (decided 2026-11-12): read this first if you are building a UI slice
The UI is rebuilt screen by screen. **`docs/design/DESIGN.md` is the authority**; read all of it, then open
`app/design.html` in the dev server (the rendered reference; copy its markup and class names). `app/src/tokens.css`
holds the tokens, `app/src/ui.css` the shared classes, `app/src/fonts.css` the two self-hosted fonts. Decisions:
design quality outranks the slow-device concessions (SPEC §2, §8); LP colours in one `--brand-*` block; serif for
rule text, sans for the interface; desktop, tablet and phone, no projector effort; layout and interaction are in
scope; core logic changes require the named, explicitly reviewed exceptions in an approved plan.

Rules for the builder are DESIGN.md §12: obtain approval for a new plan; an instruction to execute
an already-approved plan does not need another approval pause. Honor prerequisites; one slice then
stop; screenshots at 390, 820 and 1440 in both themes, **opened and looked at**, saved to the scratchpad;
tests, build and e2e; never stage, commit or push. Execute a slice inline in one session (no subagent per task:
the slices are sequential and mostly one file). Plans live in `docs/superpowers/plans/`.

Done:
0. Foundations. Fonts Latin-only, 149 KB woff2; contrast and 360px tests in `e2e/design.spec.ts`. Margin notes
   appear when the document container is >= 52rem.
1. Shell. Route changes go through `setRoute` in `core/state.ts` (view transition). Left open on purpose:
   Reports has no nav entry until M3; the rate-limit block is untested against a live 429 until live mode
   (broker step 5); the Admin link and person menu gate on joined state until slice 9.
2. Shared components (2026-11-13, engine `0c4edb7`). `Icon`, `Popover` (rect-pinned under its button on
   desktop, bottom centre below 48rem), `StatusChip` (DESIGN §3 mapping, vote hidden below 40rem), `IdChip`,
   `ProcBadge` (`warn` from `procedureFor(...).exceptional`), `statusChipOf` in `core/compute.ts`. Not found
   is the Nolan Chart; `easterEggs` is in the snapshot (absent means on). 274 vitest, 34 e2e, JS 83 KB gz.
   Deferred to first use: `Seg`, `Toast`, `Sheet`.
3. Proposals (2026-11-13). Status filter chips, search, article `<select>` (capped at 11rem so the toolbar is
   one row at 1440; it wraps narrower), groups keyed `<docId>|<token>` and headed by the document's own `## `
   line ("Article VII · Executive Committee"), `.rows`/`.row`, tray, empty states. `BehindBadge short` is the
   row indicator. Ticking rows updates the `selection` atom, so the nav's Combined count shows from this
   screen (it was a slice 1 gap). An amendment whose parent is hidden is promoted to a top-level row. One
   core touch: `articleToken` exported. 274 vitest, 48 e2e, JS 85 KB gz.
   Remaining implementation gap: the reported location label still reads "VII Sec. 4"; DESIGN §7
   requires the short "Art. V §1" form. Convert it with the corresponding behavior-based tests;
   this is not a pending naming decision. Conflict counts wait for core (see "Specified, not built").
4. Redline (2026-11-13). One inline paragraph per changed passage (struck before added), margin notes with id
   links (`linkFor`), blank slots drawn from `[[name]]` markers via `diffWithBlanks` in `core/redline.ts`
   (never by searching for picked values), `.conflict` blocks with per-version Drop, gaps in changes-only
   keyed by base line, `##`/`###` base lines as headings, front matter and the `# ` title skipped
   (`bodyStart`, shared with Bylaws.svelte). 310 vitest, 55 e2e, JS 86 KB gz. Known: an edited heading line
   prints its `## ` inside the hunk (slice 5, below); gap buttons show in Present mode (accepted).

5. Combined (2026-11-14). Rail (Selected first, filter above 12, foot pinned: procedure, "Combining", warnings),
   `Seg`/`Sheet`/`Toast` components, sticky toolbar (Share, Export popover, Present; one More menu on phones),
   summary line, change jumper (`n`/`p`), phone `Selection · N` sheet. A changed passage with a `## `/`### `
   line draws as headings (`passageBlocks` in `core/redline.ts`). Done in build, beyond the plan: the TANSTAAFL
   buffer is `.slice(-9)` (the word has 9 letters); on coarse pointers the rail check cell spans
   both rows (44×46). Done in review: the jumper's landing line counts
   `html`'s `scroll-padding-top` plus the hunk's `scroll-margin-top` (the builder's 800 ms `navLock` timer hid a
   double-counted top bar and is removed); Clean view draws headings and blank slots through the same line
   renderer as the other views (it printed raw `## `). 348 vitest, 77 e2e, JS 90 KB gz (budget 100).
   Known, left for later: the Notice view is today's markup (an empty package reads "below ()"); print is
   slice 10. The unpicked picker's placeholder reads `[[label]]` (accepted: DESIGN §7's "blank's name" rule
   is about the slot in the text, which complies).

6. Proposal (2026-11-14). Header with one meta line, two columns at 64rem (aside: actions, history timeline),
   a bottom action bar with one gold button and a More menu below that, status form and withdraw
   confirmation in `Sheet`s (`Sheet` has an optional footer), toasts for finished writes, amendments and
   alternatives as `.row.no-check`, comments as `.comment`, `fmtDate` in `core/format.ts`. `Popover` opens
   upward when there is no room below. The page's actions are one derived list (`actions` in
   `Proposal.svelte`): slice 9's role gating goes there. Decided: no "vs parent" control (core work), one
   Amend action (LPO has one document; revisit for a set with two, such as national's Bylaws and Convention Rules), empty sections absent, "Set status" keeps its name until the decision dialog. Found in
   review: the rewrite had dropped the Editor's `prNumber` (now restored, with a test); Changes shows changed
   passages only. 351 vitest, 95 e2e, JS 92 KB gz (budget 100).


7. Text (2026-11-14, engine `5046458`). Adopted-text context, contents rail and phone sheet,
   current-heading marker, open-proposal links beside headings, segmented document switch for 2-4
   documents and native select for 5+. Pure `core/outline.ts` preserves heading identity by source line
   and attributes replacement/deletion ranges to every intersected section. Source-line spans preserve
   multiline highlight-to-edit; Editor props and routing retained. Rail scrolling rounds outward to
   prevent fractional clipping. 12 new outline unit cases; Text browser coverage and national 360px
   check added. Fresh totals: 363 unit, 116 e2e; build/typecheck passed. JS 93.40 KB gz, CSS 7.15 KB gz.
   Independent source review found no issues; 37 screenshots inspected across both themes and
   phone/tablet/desktop, including long headings, crowded notes, empty contents and inline Editor.
   Keyboard verified. Existing Proposals build warnings remain. No sandbox/live integration tested.
   Existing Editor behavior when switching documents while it stays open, and selections crossing
   paragraphs/headings, remain outside this slice; no new support claimed. Plan's historical 112-test
   estimate differed from the actual 116; initial baseline e2e was not run. Detailed evidence above.

8. Editor and `EditPopover` (2026-11-14, engine `20d2b4e`), plus contextual preview (`8393574`).
   Responsive wide sheet retains proposal/amend/edit/comment operations, field advisories and
   permanent-record footer. Native selection popover supports keyboard access, viewport placement,
   dismissal and cleanup; excludes margin-note/interface selections. Initial slice: 363 unit,
   138 e2e, build passed; 24 app/reference screenshots plus long 360px reduced-motion states inspected.
   Operator pushed and accepted initial browser appearance; could not submit while unauthenticated.
   Follow-up: “Your wording” textarea grows from four lines to a 45dvh cap; “Preview of change”
   displays unchanged context immediately, defaults to affected section, and expands to article/document.
   Pure `core/edit/context.ts` derives display ranges; optional Redline range/focus props preserve other
   callers. Initial preview anchors the edit; typing preserves scroll, with “Back to change” when away.
   Ambiguous/unmatched quote falls back to full document with notice; missing heading hierarchy also
   falls back without falsely claiming ambiguous text. Scope changes never change save target/payload.
   Independent review prompted hunk-intersection filtering, focus-visibility refresh and navigation tests;
   scroll-drift regression reproduced a 40px movement and passed after disabling preview scroll anchoring.
   Final totals: 369 unit, 146 e2e, build/typecheck and diff check passed; JS 95.66 KB gz, CSS 7.43 KB gz.
   18 app/reference images at 390/820/1440 in both themes captured; refreshed after desktop alignment fix.
   Existing 360px/reduced-motion checks pass. Evidence: `/tmp/editor-context-{unit-final,e2e-final,build}.log`,
   `/tmp/editor-context-shots`, `/tmp/editor-context-ledger.md`; initial slice evidence `/tmp/slice8-report-final.txt`.
   Limits: existing quote matcher can stop at blank lines and replace only the initial matched span;
   no new cross-section selection/save support claimed. Duplicate matches still use existing first-match
   save behavior. Empty-quote Edit/Amend, draft persistence and metadata hydration semantics unchanged.
   Autosizing tested in Chromium only; existing Proposals build warnings remain. No live backend tested.
   Quoted PR-comment mode lacks a production entry point; unquoted PR comments are covered.
   At slice 8 close, anonymous viewers could open disabled-save editors; partial slice 9 below gates
   proposal entry and restores selected wording after personal-token sign-in. Discoverable creation
   and remaining editor disclosures below remain pending.

To build, in order:
9. **Join and Admin, partial** (2026-11-14): Join and existing Admin forms restyled; personal-token sign-in and 401/Leave update visible actions immediately. Selected wording returns after personal-token sign-in, including second documents; pending selection stays in memory and clears on cancellation, set change or reload. Text/Combined no longer offer quoted Comment without a proposal target. Direct Admin remains reachable with its separate memory-only token. Worker `/api/whoami` returns email, not roles: Worker role gating, member table and verified sign-in return remain pending broker work. No live backend verified. Visual evidence `/tmp/slice9-shots/ledger.md` and `urls.txt`; 30 captures opened at 390/820/1440 in both themes. Automated evidence: 370 unit tests, 162 e2e; build JS 96.28 KB gz, CSS 7.50 KB gz. Join and Admin fit at 360px under reduced motion; keyboard skip focuses content without changing routes. Existing Proposals build warnings remain. Operator browser review pending.
10. **Finish:** print styles checked on paper size, delete the old-token aliases and the `button:not([class])`
    rule, sweep every screen against DESIGN §11, record sizes in SPEC §2's measurement.

Slices 6-9 draw only what the code already does. Designs under "Specified, not built" (decision dialog, locking,
report order, minority reports, condition and origin lines) need core and Worker work first; do not build their
screens ahead of that.

Review: the operator looks at each slice in the browser. A design question the guide does not answer goes to the
user; the answer is written into DESIGN.md, and `ui.css`/`design.html` are updated with it.

## Specified, not built
The following approved capabilities or extensions remain pending unless a bullet explicitly identifies
a built subset. Existing features in the historical slice notes remain built; that is not proof that
their later extensions, format migrations, app wiring or sandbox validation are complete.
- Unattended engine updates (SPEC §15, §20; decided 2026-11-14): the instance's scheduled job takes the
  engine's latest stable release after a wait (7 days; 14 with a data-format step; security fixes at
  once), and commits the new pin only after the new engine builds and deploys. No admin approval and no
  button; the Admin page only reports version, last update and a failed-update notice. The admin
  config endpoint must refuse the `engine:` block. Not built: the update job, the engine's "security fix",
  "format step" and "withdrawn" release markers, and the Admin page's report.
- In-app help (SPEC §18; decided 2026-11-14): each screen's "?" opens its task page inside the app, never on
  GitHub, and every page says what is done in the app and what happens out of band, in meetings. Needs a
  design before any build: where the pages live and how they reach the app (bundled from the engine's `docs/`
  at build is the likely answer), the route, how the "?" is drawn (DESIGN has no help control yet), and whether
  an instance can add its own pages. `docs/publishing.md` is the first task page; the in-app help
  route and delivery are not implemented.
- Recorded decisions (SPEC §5, DESIGN §3, §8; decided 2026-11-12, from RONR and the national Platform Committee's
  practice): "Record the committee's decision", outcome line with tally / `without_objection` / `as_amended`;
  counts without names; decided chips carry the vote. Tallies read yes–no–abstain and each report's key says so.
- Exact-wording decisions (SPEC §5, §7, §9, §13, §18; decided 2026-11-14): each new substantive
  decision binds the proposal head and comparison-base commits across all affected documents,
  plus frozen blank definitions and confirmed choices. Historical wording stays accessible after
  later edits/folds/rebases and branch deletion; later amendment decisions never rewrite earlier
  votes. Existing unbound records say "Exact wording not recorded". No application code changed.
- Explicit decision semantics (SPEC §5, §7, §9, §13; DESIGN §3, §8; decided 2026-11-14):
  `decided: true` marks a substantive decision; `roles` controls only who may record it.
  Decision wording, outcome presentation and locks follow `decided`, not restricted access.
  Ordinary statuses cannot clear a decision lock. Preserve LPO's seven names and chair-only
  decisions; migrate every set config and reader together when implementing, with no roles-based
  fallback. Application code and configurations have not yet been migrated.
- Voting/quorum guidance (SPEC §5, §7, §9, §13, §15; DESIGN §8; decided 2026-11-14):
  separately label committee recommendation, committee quorum and convention adoption requirements,
  with denominator and governing-rule basis. Quorum varies by organization and body/set; configure
  it, never assume one LP-wide rule or infer it from tallies. The recorder confirms the applicable
  rule and records the external outcome; no automatic passage judgment. Action-dependent adoption
  requirements (such as platform deletion versus amendment) cannot rely on article matching alone.
  Missing guidance is explicit. Configuration and UI/core support are not yet built.
- Independent publication (SPEC §18; decided 2026-11-14): an edition freezes Report + Notice
  and an optional Composite. Alternatives or overlaps do not alone block the two formal outputs.
  Inclusion, illustrative choices or the omission reason are frozen; show no missing-file download.
  All other validation remains, and renderer failures are reported rather than silently omitted.
  `docs/publishing.md` explains clean packages, alternatives and hard-overlap use cases for members;
  edition publishing and delivery of this help inside the app are not yet implemented.
- Roll call on a status record (`roll`), tally computed from it; `members:` roster in config.
- Drafting and formal consideration (SPEC §5, §7, §9, §10, §13; DESIGN §8; decided 2026-11-14):
  drafts are author-editable until the chair records the exact wording formally before the
  committee. The chair may Return to drafting before a substantive decision only by recording
  committee permission (including unanimous consent), preserving wording and release history.
  Members can propose amendments without unlocking the parent; authorized folds retain earlier
  wording and record the result. After a decision, use committee-authorized amendment or
  reconsideration, never a generic reset. Enforce in the Worker and personal-token UI.
  This replaces the earlier rule permitting free author edits until the first outcome.
- Alternatives: a `condition:` line, displayed only; recommending several alternatives is allowed.
- `report_order` in the set's `config.yml`, set manually by the chair through Proposals › Set report
  order (drag or move up/down, then Save); no inferred order by proposal kind, size or report number.
- Minority reports: on by default, `allowed: false` bars them, per-set override, own section in the report;
  `min_signers` per organization in `librecanon.yml` (LPO's bylaws are silent, so 1 by RONR); entry in the
  editor, display on the proposal page.
- The report shows current / proposed / will-read texts per proposal. `origin:` printed under the title of a
  carried-over proposal (page, row, report); struck text before added text everywhere.
- Proposal ids: new proposals get an automatic, permanent working letter (A, B, … AA); the editor no longer asks
  for one. Seeded ids are kept. Also the location label beside every id and the section/plank filter.
- Discoverable creation (SPEC §8, §9, §13; DESIGN §8; decided 2026-11-14): a quiet New proposal
  action opens a document/section chooser (including adding a section/plank) and the existing
  editor, without text selection. Keep highlight-to-edit as a shortcut and the creation entry
  on empty sets. Signed-out viewers see Sign in to propose; signed-in people without proposing
  rights do not get a creation action. Same role checks, preview and save path; no second editor.
- Coordinated changes (SPEC §5, §9, §13; DESIGN §8; decided 2026-11-14): Add another change
  supports multiple passages/documents under one proposal id, title and explanation, with a
  grouped preview and shared draft per document. Create/edit validate every base and the expected
  head, then publish one coherent text commit, never a partially updated proposal. Stale saves
  preserve the complete draft. Migrate broker and personal-token paths together; the built
  single-document Slice P endpoint is not yet this contract. Cross-document proposals are real:
  the national 2026 report's Proposals 4 and 8 each amend the Bylaws and the Convention Rules
  (checked 2026-11-14; both are in the national test seed). LPO has one document.
- Editor disclosure (SPEC §9, §13; DESIGN §8; decided 2026-11-14): wording, preview, title and
  required template fields are initially visible; optional sections/blank controls use native
  disclosures. Existing optional content and used blanks start open; errors reveal their fields.
  Preserve all content and configured sections; automatic ids, no wizard or second editor.
- Text context (SPEC §8, §13; DESIGN §8; decided 2026-11-14): quietly label adopted, proposed,
  what-if and published-edition wording. Combined explains that selection/blank choices do not
  record decisions or alter adopted text, and a clean merge is no procedural ruling.
  Keep current navigation and workflows; no new warning panel.
- Save freshness (SPEC §7, §13; DESIGN §6; decided 2026-11-14): distinguish confirmed save,
  targeted read-back and shared availability. Preserve confirmed newer changes over an older
  snapshot; show awaiting-shared context until the saved revision/record or verified successor
  is present. A saved-but-unrefreshed write offers Refresh, not resubmission. Keep shared
  `generatedAt` unchanged on local patches; never splice different document bases. No polling.
  Confirmed local changes live in memory only, never browser storage; a full reload shows the shared snapshot.
- Conflicts on the Proposals list (DESIGN §7, §8): the "N conflicts" count and the row's "conflicts with your
  selection" indicator. Needs a core helper first (every pair for the count; one merge per unselected row for
  the indicator), with its cost measured. UI slice 3 leaves both out.
- Interim record (SPEC §18): any member downloads a zip of everything approved so far (report, snapshot,
  manifest with commit ids and hashes), built in the browser from the snapshot. Can come before M3's editions.

## Sandbox (`LPOregon/librecanon-sandbox`, private)
Its `.github/workflows/deploy.yml` builds from real PRs: pinned engine commit `ENGINE_SHA` (read with the secret
`ENGINE_TOKEN`; deploy keys are disabled on the engine repo), the reader (`snapshot:api`) with the workflow's own
token, then `wrangler deploy --name librecanon-sandbox` to `librecanon-sandbox.morey.workers.dev`, behind
Cloudflare Access (policy `committee`, one-time PIN). To bump the engine, change `ENGINE_SHA`. Secrets/variables:
`CLOUDFLARE_API_TOKEN` (Editor on that one Worker, expires 2027-11-11), `ENGINE_TOKEN` (personal, read-only
Contents on the engine, expires ~2027-11-11), `CLOUDFLARE_ACCOUNT_ID`, `POLICY_AUD`, `GITHUB_REPO`.

Status markers (SPEC §5): the reader honors one only from a listed bot or an account with write/admin permission
(the permission endpoint), not `author_association`. Open: whether the workflow's `GITHUB_TOKEN` (contents: read)
may call that endpoint. A 403 fails the build with a message naming it.

## Repos and domains (decided 2026-11-12)
Three repos: engine `LPOregon/librecanon`; sandbox data `LPOregon/librecanon-sandbox` (stays on workers.dev); LPO
prod data `LPOregon/librecanon-lpo` (pending). Prod will be served at `lpo.deathbutt.org` (decided 2026-11-13: the
host names the instance, not the engine; not live yet). Each data repo gets its own GitHub App, created with
`tools/create_github_app.py`. No custom-domain route in the engine's `app/wrangler.toml` (the sandbox deploys from
it too); it goes in prod's own deploy. Order: Access application for the hostname first, then the route with that
application's `POLICY_AUD`.

## Threat model (report in `threat-model/2026-11-11-deep-web-2/report.md`, local only)
**Durable contract: SPEC.md §20** (reviewed against the design 2026-11-14). Read it before
security-relevant development and future audits; it covers boundaries, invariants, privacy,
accepted-risk conditions and audit expectations. This design-only review did not validate
implementation or refresh findings. The dated report and notes below retain their historical
scope/status; do not treat them as current assurance or copy them over the durable contract.

Notes and where each lands:
1. Fold merges a PR into its base: the fold endpoint must refuse any PR whose base is `main`.
2. Name injection into the trusted marker: DONE in the comment endpoint (`isSafeName`, `core/marker.ts`) and in
   the `members.yml` read. Every later endpoint that writes a marker uses `buildIssueComment`.
3. Deploy token exposure ACCEPTED 2026-11-12 (SPEC §20); token scoped to the instance's Workers, expiring within
   a year.
4. Static files on private instances (SPEC §10, §15, §20; public sites must not spend the 100k/day Worker cap on
   reads). Guard below is absent from deployed engine and `78bcca5`; implemented locally on 2026-11-15, with tests recorded above. Refresh engine pin before rollout; live protection remains unverified. Build: the deploy sets `run_worker_first` from `librecanon.yml` `visibility`: `["/api/*"]` for
   public/redacted, `["/api/*", "/data/*"]` for private and for a missing or unknown value, and passes the same
   value as the Worker variable `VISIBILITY`. The Worker serves `/data/*` via `env.ASSETS` only after the Access
   check unless `VISIBILITY` is public/redacted (unset or unknown counts as private), with
   `cache-control: private, no-store`. The caller's fingerprint must also be in `members.yml` (5-minute cache);
   Access session 24 h. Unit tests: private + no token refused, private + valid token served, public served
   unchecked, unset treated as private; a deploy-config test that a missing `visibility` yields the private list.
5. Edited App records (SPEC §10 Identity, §7 step 4, §13): not `updated_at`. The reader reads GraphQL `editor` by
   node id, 100 per query, for App-authored PRs and comments; last editor not the App → unverified, markers
   ignored. The Worker refuses to rewrite a PR body another account edited last. Confirm `editor` on the sandbox.
6. Access-policy sync (SPEC §10 Members and roles, §13), broker step 6. Add = policy then file; remove = file then
   policy; every change tidies (fingerprint each policy address, remove those not in the file); "Check sign-in
   list" on demand; a failed step is reported, never retried silently. Tidy only on a valid file with an admin,
   only when the caller was found in that file by fingerprint, never removes the caller, and holds a removal of
   more than half the addresses for an admin's confirmation. Bootstrap: SPEC §15 step 5.
7. `redacted` is not in the real reader, and roll-call names are not on its redaction list: reader work.

Also decided:
- Per-person write limit ~20/min via Cloudflare's rate-limiting binding keyed on fingerprint; confirm free-plan
  availability first (SPEC §10, §16).
- Before 1.0: a workflow flagging commits to `main`, members-file changes and status markers not made by the App
  (SPEC §20).
- Queued hardening; completion is not established here: treat links resolving off-origin as external
  (`//`, `/\`, `\\`); queue deploy workflows instead of cancelling; make editor drafts follow
  "Remember this device" and clear on Leave.
- After the broker is feature-complete: Grim Prompter change review against this model.

## Traps
- `ui.css` is global, so shared classes (`.row`, `.conflict`, `.chip`, `.label`, `.meta`, `.id`,
  `.note`, `.gap`, `.title`, `.status` ...) can hit unconverted screens. Check those screens before
  adding a rule. Temporary `old-*` names in completed slice notes are historical migration details,
  not instructions to reintroduce obsolete classes.
- Svelte `{@const x = $store}` does NOT subscribe; use `$derived($store)`.
- `npm run typecheck | tail` masks failures; check the real exit code (`set -o pipefail`).
- vite preview holds its port; kill it before Playwright runs. e2e runs the built app: rebuild first.
- `pull_request_target` workflows must pin `ref: main`; never check out PR code.
- The CSP allowlist lives in three places: `app/index.html`, SPEC §10, SPEC §20.
- Browser storage keys are `librecanon/…` (renamed from `bylaws-broker/…`).
