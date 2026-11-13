# Handoff — LibreCanon

State at 2026-11-12. Broker steps 1-3 are built, merged and proved on the sandbox (comment endpoint,
members file, GitHub App token) and Slice A of step 4 is merged; the broker's next slice is B. The UI overhaul
runs alongside: slices 0 and 1 done, slice 2 next (see "UI overhaul"). The operator commits; agents never do.
Checks at close: `tsc` 0, unit tests green, fixtures regenerate with no diff.

## Where things stand
- M1 (read-only) and M2 (committee work) are built and tested. The reader, the sandbox deploy and broker
  steps 1-3 have run against real GitHub and Cloudflare (sandbox only); the write endpoints beyond comment
  have not.
- The deploy workflow (`.github/workflows/deploy.yml`) builds the snapshot from the **seeds**
  (`tools/build_snapshot_local.py`). The reader that builds one from real PRs now exists
  (`app/src/core/read.ts`, SPEC §7, "The reader"; CI entry `npm run snapshot:api`) and passes its
  unit tests, but no screen calls it yet (live mode) and no workflow runs it. It is verified on the
  private sandbox `LPOregon/librecanon-sandbox` by seeding it (`tools/seed_repo.py`) and comparing
  (`tools/compare_snapshots.py`). 2026-11-11: the LPO set (15 proposals, one document each) came back
  IDENTICAL, and so did the national set (6 proposals; #4 and #8 edit two documents). The reader retries
  a GitHub 502/503/504 three times (it met two 503s the first day). Not yet exercised on real GitHub: a
  behind proposal (rebased/conflict/empty), amendments, comments and status records.
- After the reader: split LPO's data into a private `LPOregon/librecanon-lpo`, replace the LPO fixtures in
  the engine with public ones, rewrite the engine's history, then make the engine public (free rulesets).
- Spec repaired for: Cloudflare hosting, private-by-default visibility, Svelte, the LibreCanon rename and
  the Unlicense, platform documents, `librecanon.yml` (was `broker.yml`), `redacted` as a third
  visibility value, "Remember this device" defaulting off.

## Decided 2026-11-11: a write-brokering Worker (SPEC §10 Write broker)
Members will sign in through Cloudflare Access; the site Worker validates the login, holds the GitHub
credential and writes for them. Replaces the founding "no server" rule. Designed in SPEC §10; built in steps
(see "Starting the broker build"). The live proof passed 2026-11-11 (`/api/whoami` returns the verified email).

## Specified 2026-11-11, not built (SPEC §5)
- Roll call on a status record (`roll`), with the tally computed from it; `members:` roster in config.
- Minority reports: `min_signers` per organization in `librecanon.yml` (asked at setup, re-confirmed when a
  committee starts; LPO's bylaws are silent, so 1 by RONR), entry in the editor, display on the proposal page.

## Specified 2026-11-11, not built: interim record (SPEC §18)
Any member can download a zip of everything approved so far (report, snapshot, manifest with commit ids
and hashes) at any time, built in the browser from the snapshot. Needs only the snapshot, so it can come
before M3's editions.

## Sandbox deploys from real PRs: done 2026-11-11
`LPOregon/librecanon-sandbox` (private) has `.github/workflows/deploy.yml`: pinned engine commit
(`ENGINE_SHA`, read with the secret `ENGINE_TOKEN`; deploy keys are disabled on the engine repo), the reader
(`snapshot:api`) with the workflow's own token, build, `wrangler deploy --name librecanon-sandbox` to
`librecanon-sandbox.morey.workers.dev`, behind Cloudflare Access (policy `committee`, one-time PIN). First run:
24 proposals, 0 skipped, green. To bump the engine, change `ENGINE_SHA`. Secrets/variable in that repo:
`CLOUDFLARE_API_TOKEN` (Editor on that one Worker, expires 2027-11-11), `ENGINE_TOKEN` (personal, read-only
Contents on the engine, expires ~2027-11-11), `CLOUDFLARE_ACCOUNT_ID`. Still to check by eye: that #2 shows
"Recommended" on the site (proves the workflow token can read collaborator permissions).

## Status markers (SPEC §5): done 2026-11-11
The reader honors a status marker only from a listed bot or an account with write/admin permission (the
permission endpoint), not `author_association` (org MEMBER does not mean write). Checked on the sandbox. Open:
whether the workflow's `GITHUB_TOKEN` (contents: read) may call that endpoint; the first CI run will say, and a
403 fails the build with a message naming it.

## Specified 2026-11-11, not built: proposal ids (SPEC §5)
New proposals get an automatic, permanent working letter (A, B, … AA); the editor no longer asks for an id.
The location label beside every id and the section/plank filter are also to build. Seeded ids are kept.

## Spec rewritten around the decisions: 2026-11-11
SPEC.md §10, §11, §19 and §20 are rewritten and every other section is swept: write broker (GitHub App,
members file, roles, sign-in list), no passphrase mode, no reconciliation or certification, working letters,
reserved statuses (`roles:` on a status), interim record. **The spec is now ahead of the code.** Code still to
change, all Sonnet work. **Cleanup done 2026-11-11 (deletions, snapshot fields, config statuses); the sandbox
repo's workflow (`access/` copy step) and both instances' `librecanon.yml` (`access: passphrase` now fails the
reader) are still to change there before bumping `ENGINE_SHA`. Remaining "Build:" line is the broker work.**
- Delete the passphrase mode: `core/access.ts` passphrase parts (decrypt, access file, generation check,
  expiry), the passphrase flow in `Join.svelte`, `encryptAccessToken` and Admin › Committee access,
  `tools/make_access.py`, the `access/` copy step in the sandbox workflow, their tests (`join.spec`,
  `admin.spec`, the golden vector), and the passphrase lines in CLAUDE.md. `personal-token` stays.
- Delete `core/cloudflare.ts` and Admin › Visibility (the Worker will maintain the sign-in list), and drop
  `https://api.cloudflare.com` from the CSP in `app/index.html` and the rendering spec.
- Snapshot: `access: "worker" | "personal-token"` in both builders and both instances' `librecanon.yml`;
  drop `changes`; a marker on the listed App's record is `verified: true` without a login (today it is
  `verified: false`); `StatusDef.roles`.
- Remove `adopted-on-floor`/`failed-on-floor` from `texts/*/config.yml`; add `roles: [chair]` to LPO's
  decision statuses.
- Build: the broker (App, endpoints, members file, roles, Origin check), working letters, location labels,
  roll calls, minority reports, live reads, interim record, New term.

## Starting the broker build (read this first in a "cleanup is done, build the broker" session)
Precondition: the cleanup list above is done, committed, and tests/e2e/fixtures are green. Check with
`git status` and the commands in CLAUDE.md before starting; if the passphrase code is still present, stop.
Design is SPEC §10 (decided, with the free-plan limits unmeasured), §7 Live mode, §20. Build on the sandbox
(`LPOregon/librecanon-sandbox`, bump its `ENGINE_SHA` and pass its audience tag as `POLICY_AUD`), never on LPO's
real data. Suggested order, each step tested and reported before the next:
1. (DONE 2026-11-11, `app/worker/broker.ts` + `broker.test.ts`; wired in `index.ts` with an empty members list so every write is refused until step 2) Worker skeleton: JSON body and same-origin `Origin` checks, a role lookup over a stub members file, one
   write endpoint (comment) using a stubbed GitHub client; unit tests for every refusal in SPEC §13.
2. (DONE 2026-11-11, `core/members.ts`: `fingerprint`, `parseMembers`, `memberLookup`; wired in `worker/index.ts` with the secret `FINGERPRINT_KEY`; the file read arrives with step 3, so until then every write gets 503) Email fingerprint (HMAC under a Worker secret) and `members.yml` read/validate (a bad file fails closed).
3. (DONE 2026-11-12, proved on the sandbox: App `librecanon-sandbox` installed on that repo only, `worker/githubApp.ts` mints the token and reads `members.yml`, a chair's comment probe reached the step-4 stubs and returned 502; secrets `GITHUB_APP_ID`, `GITHUB_APP_KEY`, `FINGERPRINT_KEY`; the sandbox deploy passes `POLICY_AUD` (repo variable) and `GITHUB_REPO`) GitHub App: manifest, install on the sandbox, JWT -> installation token minting inside the Worker.
   Needs the user for App creation and secrets (never paste keys into the chat; use clipboard + `wrangler secret put`).
4. Remaining endpoints one at a time (propose, edit, status incl. reserved ones, fold, withdraw, update branch).
5. Single-proposal read (`GET /api/proposal/<n>`) and the app's live-mode patch; measure CPU time and outgoing
   calls against the free-plan limits (SPEC §16) and report the numbers.
6. Members screen, and the Access-policies token sync (a Cloudflare token the user creates; chair/admin actions).
7. The app switches to the Worker for writes in `worker` mode; `personal-token` stays.
Design questions that change SPEC go to the user (Fable); mechanical work is Sonnet.

## Broker slices for a cheaper model: read this first if you are that model
Rules: work one slice at a time and stop after it; run `npm --prefix app test` and `npm --prefix app run typecheck`
(both must pass) and `npx wrangler deploy --dry-run` from `app/`; never `git add` or `git commit`; never log or return a
token, key or GitHub response body (errors carry a status code only); every new refusal gets a unit test; copy the
structure of `app/worker/broker.ts` (the comment endpoint) and `app/worker/githubApp.ts` rather than inventing a new one;
do not change SPEC.md or decide design questions: write the question at the end of your report instead. Before
coding a slice, read SPEC §5, §7 (the reader), §10 and the code named in the slice, then reply with a short plan and
wait for the reviewer. When done, report: files changed, tests added, anything you were unsure of.

Slice A (DONE 2026-11-12, engine `9aabc1d`, proved on the sandbox: chair comment 201 as the App, wrong set 404,
non-PR 404) (real GitHub behind the two stubs in `worker/index.ts`): new `worker/proposals.ts` with
`proposalSet(cfg, number)` and `postComment(cfg, number, text)` built on `repoFetch`. `proposalSet` returns the set
id a PR belongs to, or null when it is not a proposal of this instance (a fork, a closed or merged PR, an unknown
branch prefix, or a PR number that is not a PR). Reuse how `core/read.ts` decides a PR belongs to a set (branch
prefix from the set's `config.yml`); if that logic is not exported, export it, do not copy it. `postComment` POSTs
`/issues/{n}/comments`. Wire both into `deps` in `index.ts`. Tests use a fake `fetch`, like `githubApp.test.ts`.

Reviewer checklist (the expensive model checks each): a PR from another set returns null; no GitHub text reaches an
error; the set comes from the repo's config, not from the request; no arbitrary path reaches `repoFetch`; bundle
still builds; no new dependency.

Slice B: `POST /api/status` (set a status, or record the committee's decision). Design decided 2026-11-12; SPEC §9
Status (last paragraph) and §5 Status and committee decisions are the rules. Read `app/src/core/api.ts` `setStatus`
(the personal-token version), `core/harness.ts` around `statusHistory` (how the reader honors a marker) and Slice A.

1. **Lookup returns more than the set.** Replace `proposalSet(cfg, number): string | null` with
   `proposal(cfg, number)` returning `{ set, kind, open, labels, statuses } | null`, same calls as now:
   - `kind`: base ref `main` is `"proposal"`; a base ref that starts with the same set's prefix is `"amendment"`;
     any other base is `null` (not a proposal of this instance).
   - `open`: `state === "open"` and not merged. `labels`: the PR's label names.
   - `statuses`: the matched set's `statuses:` from the `config.yml` already fetched. Each entry needs an `id`
     matching `/^[a-z0-9-]+$/`, an `applies_to` array of `"proposal"`/`"amendment"`, and optional `roles` (array of
     strings); any malformed entry or a missing list throws (fail closed, 502). Do not import `core/admin.ts`.
   - `Deps.github.proposalSet` becomes `proposal`; the comment endpoint compares `p?.set` and still allows closed PRs.
2. **Marker builder moves to a Worker-safe module.** New `core/statusRecord.ts` (imports only `js-yaml`) holding
   `buildStatusComment` and `labelSyncOps`, moved from `api.ts`; `api.ts` re-exports both so its callers do not change.
   In the builder: `dump(data, { lineWidth: -1 })` (no folded lines), and throw when `by` fails `isSafeName` or when
   `note`/`ballot` contains a line break, `<!--` or `-->` (a `-->` would close the marker early).
3. **Endpoint** `POST /api/status {set, number, status, date?, note?, tally?, ballot?}`, same order and helpers as
   `comment`. Extra rules, each a refusal with its own test:
   - role for the set must be `member` or `chair` (`MAY.status`), else 403 `forbidden`;
   - lookup null or another set → 404; not `open` → 409 `closed`;
   - `status` not in `statuses` or not applying to `kind` → 400 `bad-status`; the status has `roles` and the caller's
     role is not in it → 403 `reserved`;
   - `date`: `YYYY-MM-DD`, a real calendar date (round-trips through `Date.UTC`), not after today UTC + 1 day; absent →
     today UTC. Inject the clock (`handle(request, deps, now = new Date())`) so tests fix it;
   - `note` ≤ 500 chars, `ballot` ≤ 100: non-empty, one line, no `<!--` or `-->`;
   - `tally`: an object with exactly `yes`, `no`, `abstain`, each an integer 0–1000;
   - `by` is `member.name`; the request cannot send it (unknown key → 400).
   Then post `buildStatusComment(status, {date, by, note, tally, ballot})` with `postComment`, then the labels.
   Comment fails → 502. Label step fails → 201 `{ ok: true, labelSynced: false }` (the comment already stands);
   success → 201 `{ ok: true }`.
4. **Labels.** `syncLabels(cfg, number, add, remove)` in `proposals.ts`: `POST /issues/{n}/labels {labels: add}`, then
   `DELETE /issues/{n}/labels/{encodeURIComponent(name)}` for each, a 404 on delete counted as done. The names come
   from `labelSyncOps(p.labels, status)`: the PR's own labels and a config status id, never request text. Wire into
   `deps` in `index.ts`.
5. **Not in B** (Slice C, with the reader): `without_objection`, `as_amended`, `reconsiders`, `roll`. Refuse them as
   unknown keys for now.

Tests: every refusal above; an `alternate` refused; a `member` setting an unreserved status 201; a `member` on a
reserved one 403; a `chair` on it 201; an amendment status on a proposal 400; a closed and a merged PR 409; a base
ref of another set or a random branch → not a proposal; a malformed `statuses` list → 502; bad dates (`2026-02-30`,
two days ahead, `2026-1-5`); `-->` and a line break in `note`; the marker parses back with `parseStatusComment` and
the reader's `toStatusEntry` (in `core/harness.ts`, export it) honors it as the App; label failure → `labelSynced: false`; label names encoded in the
path.

Reviewer checklist: the kind and statuses come from the repo, never the request; no request text reaches a URL
path; a member cannot record a reserved status by any field combination; the marker cannot be closed or extended
from `note`/`ballot`; comment endpoint behavior unchanged (Slice A tests still pass); bundle builds; no new
dependency. Sandbox probe after review: member and chair statuses on #22 (an amendment) and a proposal, a reserved
status as a member, a status on a closed PR, then delete the probe comments and reset the labels.

Later slices, not designed yet: C = decision fields + reader + lock rule (§5 "Editing and withdrawing follow the
vote", §13); authorship DECIDED 2026-11-12 (SPEC §10 Authorship): propose writes `proposer_id` (the author's members.yml
fingerprint) in the PR block; edit and withdraw compare the caller's fingerprint to it; the chair may withdraw and
restore on the author's behalf. Propose is the slice that introduces the field.

## UI overhaul (decided 2026-11-12): read this first if you are building a UI slice
The UI is being rebuilt screen by screen. **`docs/design/DESIGN.md` is the authority**; read all of it, then
open `app/design.html` in the dev server (the rendered reference; copy its markup and class names).
`app/src/tokens.css` holds the tokens, `app/src/ui.css` the shared classes, `app/src/fonts.css` the two
self-hosted fonts. Decisions: design quality outranks the slow-device concessions (SPEC §2, §8); LP colours in one
`--brand-*` block; serif for rule text, sans for the interface; desktop, tablet and phone, no projector effort;
layout and interaction are in scope, core logic is not.

Rules for the builder are DESIGN.md §12: plan first and wait; one slice then stop; screenshots at 390, 820 and
1440 in both themes, **opened and looked at**, saved to the session scratchpad; tests, build and e2e; never commit.
Execute a slice's plan inline in one session (no subagent per task: the slices are sequential and mostly one file).

State at 2026-11-12: slices 0 and 1 done. Shell, set picker, Not found, loading and failure states are
converted; **every other screen still has its old markup** and looks plain until its slice.

Done:
0. Foundations (Sonnet; Fable reviewed screenshots). Fonts Latin-only, 149 KB woff2; reference page corrected at
   four widths in both themes; contrast and 360px tests in `e2e/design.spec.ts`. Margin notes appear when the
   document container is >= 52rem.
1. Shell (Sonnet; not reviewed by Fable beyond four sampled screenshots). 30 e2e pass, JS 82.5 KB gz. Route
   changes go through `setRoute` in `core/state.ts` (view transition, plain callback). Left open on purpose:
   Reports has no nav entry until M3 builds the screen; the rate-limit block is untested against a live 429 until
   live mode exists (broker step 5); the Admin link and person menu gate on joined state until slice 9.

To build, in order:
2. **Shared components** (DESIGN §5, §7): `Icon.svelte` (move the nav's inline SVGs into it); `StatusChip` takes
   the status definition and applies the §3 mapping, with the vote inside a decided chip; `IdChip`, `ProcBadge`,
   `BehindBadge`; the popover helper (person menu). The segmented control, toast and sheet components are built
   in the slice that first uses each (5, 6, 8), not here. Also: Not found becomes the Nolan
   Chart (DESIGN §8 "Not found"; replaces the photo, deletes `nolan.jpg`, obeys `easter_eggs: false`, update the
   tests in `rendering.spec.ts` and `shell.spec.ts`); and fix the phone app bar's set name (one line, ellipsis, no
   underline; it wraps to two lines today).
3. **Proposals** (§7 Row, Tray; §8), including the location label, the section/plank filter and search (SPEC §5,
   §8). Rename `old-row` back as part of the conversion (see Traps).
4. **`Redline.svelte`** (§7 Document, Redline): hunks, margin notes, blanks, conflicts, collapsed gaps. This
   slice changes rendering, not only styling: `wordDiff` today emits two stacked blocks (`.diff-old` then
   `.diff-new`); it becomes one inline paragraph, deletion before insertion. Update the e2e tests that look for
   the two blocks. Fable reviews this slice's screenshots.
5. **Combined** (§8): rail, sticky toolbar, summary line, jumper, the phone sheet. Easter eggs keep working and
   now obey `snapshot.easterEggs` (added in slice 2). Builds `Seg`, `Toast` and `Sheet` on first use.
   Fable reviews this slice's screenshots.
6. **Proposal.** 7. **Text.** 8. **Editor and `EditPopover`.** 9. **Join and Admin** (with role gating).
10. **Finish:** print styles checked on paper size, delete the old-token aliases and the `button:not([class])`
    rule, sweep every screen against DESIGN §11, record sizes in SPEC §2's measurement.

Slices 6-9 draw only what the code already does. The rules under "Decided 2026-11-12, specified, not built"
(decision dialog, locking, report order, minority reports, condition and origin lines) are designed in DESIGN §8
but need core and Worker work first; do not build their screens ahead of that.

Review: the operator looks at each slice in the browser. A design question the guide does not answer goes to the
user; the answer is written into DESIGN.md, and `ui.css`/`design.html` are updated with it.

## Threat-model notes from Fable (in progress, 2026-11-11): where each lands
1. Fold merges a PR into its base: the fold endpoint (step 4) must refuse any PR whose base is `main`.
2. Name injection into the trusted marker: DONE in the comment endpoint (`isSafeName`, `core/marker.ts`);
   step 2 must also validate `name` when it reads `members.yml` (a bad file fails closed), and every later
   endpoint that writes a marker uses `buildIssueComment`.
3. Deploy token: SPEC written (§20 Tampering, §16). Stated as a fact and an OPEN QUESTION for the user
   (accept, or move the deploy somewhere only the operator can write). No code change until decided.
4. Static files: SPEC written (§10 "On a private instance the Worker checks the committee's data too",
   §15, §20). Private instances only (decided 2026-11-11: public sites must not spend the 100k/day Worker
   cap on reads). Build: the deploy sets `run_worker_first` from `librecanon.yml` `visibility`:
   `["/api/*"]` for public/redacted, `["/api/*", "/data/*"]` for private and for a missing or unknown value.
   The deploy also passes the same value as the Worker variable `VISIBILITY`. The Worker serves `/data/*` via
   `env.ASSETS` only after the Access check unless `VISIBILITY` is public/redacted (unset or unknown counts
   as private), with `cache-control: private, no-store`. Unit tests: private + no token refused, private +
   valid token served, public served unchecked, unset treated as private; a deploy-config test that a missing
   `visibility` yields the private list.
5. Edited App records: SPEC written (§10 Identity "Only while the App was the last to edit it", §7 step 4,
   §13). Not `updated_at` (a PR's moves with any activity): the reader reads GraphQL `editor` by node id,
   100 per query, for App-authored PRs and comments; last editor not the App -> unverified, markers ignored.
   The Worker refuses to rewrite a PR body another account edited last. Confirm `editor` on the sandbox.
6. Access-policy sync: SPEC written (§10 Members and roles, §13). Add = policy then file; remove = file then
   policy; every change tidies (fingerprint each policy address, remove those not in the file); "Check
   sign-in list" on demand; a failed step is reported, never retried silently. Build at step 6.
   Tidy safeguards (from Sonnet's review, in SPEC §10): only on a valid file with an admin, only when the
   caller was found in that file by fingerprint (proves the key matches), never removes the caller, and
   holds a removal of more than half the addresses for an admin's confirmation. Bootstrap: SPEC §15 step 5.
7. `redacted` is not in the real reader, and roll-call names are not on its redaction list: reader work.

## Repos and domains (decided 2026-11-12)
Three repos: engine `LPOregon/librecanon`; sandbox data `LPOregon/librecanon-sandbox` (Worker `librecanon-sandbox`,
stays on workers.dev); LPO prod data `LPOregon/librecanon-lpo` (pending). Prod will be served at
`librecanon.deathbutt.org` or `lpo.deathbutt.org` (undecided, not urgent: not live). Each data repo gets its own
GitHub App, created with `tools/create_github_app.py`. Do not put a custom-domain route in the engine's
`app/wrangler.toml` (the sandbox deploys from it too); it goes in prod's own deploy. Order for the domain: Access
application for the hostname first, then the route with that application's `POLICY_AUD`.

## Order of work (as of 2026-11-12)
1. DONE: code cleanup to match the spec.
2. DONE: threat-model redo (decisions at the bottom of this file).
3. IN PROGRESS: build the write broker on the sandbox (steps 1-3 done; step 4 in slices, see above); measure the
   free-plan limits (SPEC §16). Cheaper model builds, Sonnet or Fable reviews; design questions to Fable.
4. IN PROGRESS (alongside step 3 since 2026-11-12): UI overhaul, see "UI overhaul" above; slices 0-1 done,
   2-10 to build.
5. Interim record, then M3 editions, M4 new term, M5 split and 1.0 (SPEC §15, Order of work).

## Waiting on the human
1. Read the SPEC.md diff of the rewrite: §10 and §20 in full. Three things in it were not discussed
   one by one: statuses reserved to the chair by `roles:` on the status (§5); a marker on the App's record
   counts as a verified name (§10); the Worker refuses writes without a same-origin `Origin` (§20).
2. Cloudflare stays on the operator's personal account until others share the burden (SPEC §20).
3. A second GitHub account, to exercise a fork pull request on the sandbox.
4. Phone and projector look at the sandbox site.
5. Statuses (raised 2026-11-12, for its own session): whether every status in LPO's `config.yml` is needed and
   what each is called. The kinds are now settled (SPEC §5 "Three kinds of status", DESIGN.md §3); the names
   and the list are not. Also for that session, from the Platform Committee review (SPEC §17): should a proposal
   need cosponsors, and should there be a cutoff after which only items already noticed are in order?

## Decided 2026-11-12, specified, not built (SPEC §5, §13, §17 "Practice this follows", §18; DESIGN.md §3, §8)
From RONR and a review of the national Platform Committee's public lists and reports. Spec and guide are
written; **no code reads any of it yet**, and the fixtures and both snapshot builders are unchanged.
- Recorded decisions: "Record the committee's decision", outcome line with tally / `without_objection` /
  `as_amended`; counts without names; decided chips carry the vote.
- Locking: author edits and withdraws freely until a decision is recorded, then not at all; `reconsiders`
  unlocks; withdrawn proposals can be restored. Worker must refuse (broker step 4 endpoints: edit, withdraw).
- Alternatives: `condition:` line, displayed only; recommending several alternatives is allowed.
- `report_order` in the set's `config.yml`, set by the chair by hand; no automatic ordering.
- Minority reports: on by default, `allowed: false` to bar them, per-set override, own section in the report.
- Report shows current / proposed / will-read texts per proposal.
- `origin:` printed under the title of a carried-over proposal (page, row, report); struck text before added
  text everywhere; tallies read yes–no–abstain and each report's key says so.
- Not decided, for the statuses session (Waiting on the human, 5): cosponsors, and a cutoff for new business.

## Traps
- `ui.css` is global, so its class names (`.row`, `.conflict`, `.chip`, `.label`, `.meta`, `.id`, `.note`, `.gap`,
  `.title`, `.status` ...) hit any unconverted screen that happens to use the same name. That garbled Proposals
  after slice 0; the old classes there and in `Redline.svelte` are renamed `old-row` and `old-conflict` until
  their slices. Before adding a class to `ui.css`, grep the unconverted screens for it.
- Svelte `{@const x = $store}` does NOT subscribe; use `$derived($store)`.
- `npm run typecheck | tail` masks failures; check the real exit code (`set -o pipefail`).
- vite preview holds its port; kill it before Playwright runs.
- `pull_request_target` workflows must pin `ref: main`; never check out PR code.
- The CSP allowlist lives in three places: `app/index.html`, SPEC §10, SPEC §20.
- Test commands: `npm test` (snapshot + vitest), `npx playwright test`.
- Browser storage keys are `librecanon/…` (renamed from `bylaws-broker/…`; nothing was deployed).

## Threat-model decisions (2026-11-12; report in `threat-model/2026-11-11-deep-web-2/report.md`, local only)
- Deploy token exposure ACCEPTED (SPEC §20); token scoped to the instance's Workers, expiring within a year.
- Private `/data` check also requires the caller's fingerprint in `members.yml` (5-minute cache); Access session 24 h (SPEC §10).
- Per-person write limit ~20/min via Cloudflare's rate-limiting binding keyed on fingerprint; confirm free-plan availability first (SPEC §10, §16).
- Before 1.0: a workflow flagging commits to `main`, members-file changes and status markers not made by the App (SPEC §20).
- Cloudflare account: passkey or hardware key (operator action).
- Ready now (Sonnet): link policy treats any link that resolves off-origin as external (`//`, `/\`, `\\`); deploy workflow queues instead of cancelling; editor drafts follow "Remember this device" and clear on Leave.
- After the broker is feature-complete: Grim Prompter change review against this model.
