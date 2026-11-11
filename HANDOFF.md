# Handoff — LibreCanon

State at 2026-11-11, after the spec repair pass. Tree is uncommitted (the operator commits).
Checks at close: `tsc` 0, unit tests green, fixtures regenerate with no diff.

## Where things stand
- M1 (read-only) and M2 (committee work) are built and tested **locally only**. Nothing has run against
  real GitHub or Cloudflare yet.
- The deploy workflow (`.github/workflows/deploy.yml`) builds the snapshot from the **seeds**
  (`tools/build_snapshot_local.py`). The CI snapshot builder that reads real PRs through the GitHub API
  (SPEC §7) does not exist yet; it is the first thing the sandbox needs.
- Spec repaired for: Cloudflare hosting, private-by-default visibility, Svelte, the LibreCanon rename and
  the Unlicense, platform documents, `librecanon.yml` (was `broker.yml`), `redacted` as a third
  visibility value, "Remember this device" defaulting off.

## Order of work (agreed 2026-11-11)
1. Spec repair (done; the operator should read the diff).
2. Redo the threat model against the repaired spec with STRIDE + LINDDUN, M3–M5 and instance config in
   scope. The 2026-11-11 run in `threat-model/` ran no methods and is input only.
3. Sandbox live: Cloudflare (site Worker) + Access, bot account, secrets, `TARGETS` in
   `workers/dispatch/wrangler.toml` (still a placeholder), CI snapshot builder, first Actions run.
4. Aggressive UI redesign, before M3/M4 add screens.
5. Code review (security, quality, style); then M3 editions, M4 reconciliation (needs real minutes), M5.

## Waiting on the human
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
