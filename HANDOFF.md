# Handoff — LibreCanon

State at 2026-11-12. Broker steps 1-3 are built, merged and proved on the sandbox (comment endpoint,
members file, GitHub App token); next is Slice A below (step 4). The operator commits; agents never do.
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

Slice A (real GitHub behind the two stubs in `worker/index.ts`): new `worker/proposals.ts` with
`proposalSet(cfg, number)` and `postComment(cfg, number, text)` built on `repoFetch`. `proposalSet` returns the set
id a PR belongs to, or null when it is not a proposal of this instance (a fork, a closed or merged PR, an unknown
branch prefix, or a PR number that is not a PR). Reuse how `core/read.ts` decides a PR belongs to a set (branch
prefix from the set's `config.yml`); if that logic is not exported, export it, do not copy it. `postComment` POSTs
`/issues/{n}/comments`. Wire both into `deps` in `index.ts`. Tests use a fake `fetch`, like `githubApp.test.ts`.

Reviewer checklist (the expensive model checks each): a PR from another set returns null; no GitHub text reaches an
error; the set comes from the repo's config, not from the request; no arbitrary path reaches `repoFetch`; bundle
still builds; no new dependency.

## UI overhaul (decided 2026-11-12): read this first if you are building a UI slice
The current UI is unstyled structure and is being rebuilt. **`docs/design/DESIGN.md` is the authority**; read
all of it, then open `app/design.html` in the dev server. Done by Fable 2026-11-12: DESIGN.md, a new
`app/src/tokens.css` (old token names kept as aliases), `app/src/ui.css` (shared classes, imported in `main.ts`),
`app/design.html`, SPEC §2/§8 and CLAUDE.md. **Not yet done: nothing in `app/src/**/*.svelte` has been converted,
the fonts are not installed (text falls back to Georgia/system-ui), and none of it has been viewed in a browser or
run through the tests.** Decisions: design quality outranks the slow-device concessions; LP colours (gold
`#fed000`, gray `#56565a`, black `#231f20`) in one `--brand-*` block; serif for rule text, sans for the interface;
desktop + tablet + phone, no projector effort; layout and interaction are in scope, core logic is not.

Rules for the builder are DESIGN.md §12 (plan first, one slice then stop, screenshots at three widths in both
themes and look at them, tests + build + e2e, never commit). Slices, in order:

0. **DONE 2026-11-12 (Sonnet, reviewed by Fable from screenshots): fonts self-hosted via `app/src/fonts.css`
   (Latin only, 149 KB woff2), reference page rendered and corrected at 390/820/1280/1440 in both themes,
   contrast and 360px tests added (26 e2e pass), JS 80.8 KB gz, CSS 6.6 KB gz. Margin notes appear when the
   document container is >= 52rem. Original brief follows.** Foundations. `npm view` then install `@fontsource-variable/source-serif-4` and
   `@fontsource-variable/schibsted-grotesk` (dev deps); import the Latin weight-axis CSS in `main.ts`; confirm the
   family names match `--serif`/`--sans` in `tokens.css`; tune the fallback `size-adjust` values until the swap
   does not move text; replace the Google Fonts link and the family override in `design.html` with the same
   imports; check `design.html` at 390/820/1440 in both themes and fix anything in `ui.css` that looks wrong
   there before any screen is built on it (it was written without being rendered). Add to `e2e/design.spec.ts`:
   a contrast check (≥ 4.5) for ink, ink-2, ins and del pairs in both themes, and the no-horizontal-scroll check
   at 360 on every route. Report woff2 bytes and gzipped JS/CSS.
1. **Shell** (DESIGN §6): `App.svelte` gets the app bar, nav (bottom on phones), skip link, skeletons, failure
   and offline blocks, set picker, `NotFound`; SVG favicon; view transitions around the route store update.
2. **Shared components** (DESIGN §5, §7): `Icon.svelte`; `StatusChip` takes the status definition and applies the
   §3 mapping; `IdChip`, `ProcBadge`, `BehindBadge`; segmented control, toast, dialog/sheet and popover helpers.
3. **Proposals** (§7 Row, Tray; §8), including the location label, the section/plank filter and search (SPEC §5, §8).
4. **`Redline.svelte`** (§7 Document, Redline): hunks, margin notes, blanks, conflicts, collapsed gaps. This
   slice changes rendering, not only styling: `wordDiff` today emits two stacked blocks (`.diff-old` then
   `.diff-new`); it becomes one inline paragraph, deletion before insertion (decided 2026-11-12). Update the
   e2e tests that look for the two blocks. Fable builds or closely reviews this slice.
5. **Combined** (§8): rail, sticky toolbar, summary line, jumper, the phone sheet. Easter eggs keep working.
6. **Proposal.** 7. **Text.** 8. **Editor and `EditPopover`.** 9. **Join and Admin.**
10. **Finish:** print styles checked on paper size, delete the old-token aliases and the `button:not([class])`
    rule, sweep every screen against DESIGN §11, record sizes in SPEC §2's measurement.

Reviewer (Fable or Sonnet) checks each slice against DESIGN §12's checklist **by looking at the screenshots**,
not by reading the diff alone. A design question the guide does not answer goes to the user; the answer is then
written into DESIGN.md, and `ui.css`/`design.html` are updated with it.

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

## Order of work (as of 2026-11-11, end of day)
1. DONE: code cleanup to match the spec.
2. DONE: threat-model redo (decisions at the bottom of this file).
3. IN PROGRESS: build the write broker on the sandbox (steps 1-3 done; step 4 in slices, see above); measure the
   free-plan limits (SPEC §16). Cheaper model builds, Sonnet or Fable reviews; design questions to Fable.
4. IN PROGRESS (moved ahead of the rest of step 3 on 2026-11-12): UI overhaul, see "UI overhaul" above; guide
   written, slices 0-10 to build.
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

## Traps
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
