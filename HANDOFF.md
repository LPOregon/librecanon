# Handoff — LibreCanon

State at 2026-11-11, after the spec repair pass. Tree is uncommitted (the operator commits).
Checks at close: `tsc` 0, unit tests green, fixtures regenerate with no diff.

## Where things stand
- M1 (read-only) and M2 (committee work) are built and tested **locally only**. Nothing has run against
  real GitHub or Cloudflare yet.
- The deploy workflow (`.github/workflows/deploy.yml`) builds the snapshot from the **seeds**
  (`tools/build_snapshot_local.py`). The reader that builds one from real PRs now exists
  (`app/src/core/read.ts`, SPEC §7, "The reader"; CI entry `npm run snapshot:api`) and passes its
  unit tests, but no screen calls it yet (live mode) and no workflow runs it. It is verified on the
  private sandbox `LPOregon/librecanon-sandbox` by seeding it (`tools/seed_repo.py`) and comparing
  (`tools/compare_snapshots.py`). 2026-11-11: the LPO set (15 proposals, one document each) came back
  IDENTICAL, and so did the national set (6 proposals; #4 and #8 edit two documents). The reader retries
  a GitHub 502/503/504 three times (it met two 503s the first day). Not yet exercised on real GitHub: a
  behind proposal (rebased/conflict/empty), amendments, comments and status records.
- After the reader: split LPO's data into a private `LPOregon/lpo-bylaws`, replace the LPO fixtures in
  the engine with public ones, rewrite the engine's history, then make the engine public (free rulesets).
- Spec repaired for: Cloudflare hosting, private-by-default visibility, Svelte, the LibreCanon rename and
  the Unlicense, platform documents, `librecanon.yml` (was `broker.yml`), `redacted` as a third
  visibility value, "Remember this device" defaulting off.

## Decided 2026-11-11: a write-brokering Worker (SPEC §10 Write broker)
Members will sign in through Cloudflare Access; the site Worker validates the login, holds the GitHub
credential and writes for them. Replaces the founding "no server" rule. Design pending; nothing built.
The live proof passed 2026-11-11: `/api/whoami` on the deployed site returns the verified email (SPEC §10).
Next is the Worker design (the open questions in SPEC §16), then the threat-model redo.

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

## Decided 2026-11-11: passphrase mode is removed (SPEC §10)
Spec says so; the code is still there. Removal (a Sonnet job, mostly deletion, do it with the broker build or
just before): `core/access.ts` passphrase parts (decrypt, access file, generation check, expiry), `Join.svelte`
passphrase flow, `core/admin.ts` `encryptAccessToken` and Admin › Committee access, `tools/make_access.py`,
`access/` handling in the workflows, name markers written "only when joined with the passphrase", the
`bots:` passphrase wording, their unit and e2e tests (`join.spec`, `admin.spec`, the golden vector), the
snapshot `access: "passphrase"` value in both builders and both test instances' `librecanon.yml`, and
CLAUDE.md's passphrase lines. Then rewrite SPEC §10 around the broker and sweep §5/§7/§9/§11/§13/§15/§20 for
passphrase references. `personal-token` stays and is how writes are tested until the broker exists.

## Decided 2026-11-11: no reconciliation, no certification (SPEC §19)
A new term = admin imports the published text, carry-forward shows what was adopted. Cleanup pass (with the
passphrase removal and the §10 rewrite): delete §19's "Dropped design", the certifying officers (setup step
5, §10, §11), `results.yml`/minutes/`changes` in the §7 types and the snapshot, the Results screen, Floor
results and the "Bylaws as amended" edition in §18, `adopted-on-floor`/`failed-on-floor` statuses, and
acceptance 11-14. Roles, members file, GitHub App and the Worker's Cloudflare token are in §10 Write broker.

## Order of work (agreed 2026-11-11)
1. Spec repair (done; the operator should read the diff).
2. Redo the threat model against the repaired spec with STRIDE + LINDDUN, M3–M5 and instance config in
   scope. The 2026-11-11 run in `threat-model/` ran no methods and is input only.
3. Sandbox live: Cloudflare (site Worker) + Access, bot account, secrets, `TARGETS` in
   `workers/dispatch/wrangler.toml` (still a placeholder), CI snapshot builder, first Actions run.
4. Aggressive UI redesign, before M3/M4 add screens.
5. Code review (security, quality, style); then M3 editions, M4 reconciliation (needs real minutes), M5.

## Waiting on the human
-1. **Decide how `main` gets protected.** `LPOregon/librecanon` is private on a free org plan, so GitHub
   refuses rulesets (SPEC §15 setup step 2). A paid plan is ruled out (operator, 2026-11-11). Options left: make instance repos public,
   or, for the dev repo only, make it public after removing LPO's seed proposals, or run a private
   instance with no enforced protection on `main`. Until then do not create
   the bot token.
0. **Review SPEC §15 "Several sets in one instance" and the matching §20 bullet** (added 2026-11-11 at the
   operator's request; the wording and the "separate instances" advice are unreviewed).
1. Cloudflare and bot-account setup (step 3).
   Known gap, accepted (SPEC §20): Cloudflare runs on the operator's personal account with no backup
   admin. Migrate to an organization account when someone reliable exists (no one is added to the personal account).
2. Phone + projector review, dark-mode glance.
3. The Access API field names are doc-verified and mocked only; re-check on first real use.

## Traps
- Svelte `{@const x = $store}` does NOT subscribe; use `$derived($store)`.
- `npm run typecheck | tail` masks failures; check the real exit code (`set -o pipefail`).
- vite preview holds its port; kill it before Playwright runs.
- `pull_request_target` workflows must pin `ref: main`; never check out PR code.
- The CSP allowlist lives in three places: `app/index.html`, SPEC §10, SPEC §20.
- Test commands: `npm test` (snapshot + vitest), `npx playwright test`.
- Browser storage keys are `librecanon/…` (renamed from `bylaws-broker/…`; nothing was deployed).
