# Broker C1: Explicit Decision Meaning Implementation Plan

> **Historical draft:** Bootstrap and B/P sandbox probes are complete. Working SPEC §§5/15 now require readable, read-only v1 snapshots; the v1 refusal below is superseded. Use `2026-11-15-session-recovery.md` for current scope and rollout gates.

> **UNAPPROVED DRAFT — DO NOT EXECUTE.** Independent review found Task 2's exact-v2 snapshot refusal conflicts with SPEC §15: newer apps accept older snapshots. The migration also needs explicit legacy upgrade semantics and a compatibility guard unavailable in existing engines. Next executable work is `2026-11-14-broker-format-compatibility-bootstrap.md`. The tasks below are retained for design history, not approved requirements; revise and review them after the bootstrap. No C1 migration or decision mapping is authorized by this draft.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Independent plan review precedes product code.

**Goal:** Migrate decision meaning to explicit `decided` flags and versioned configuration/snapshots, establishing the prerequisite for safe broker locks and subsequent Edit/Withdraw endpoints.

**Architecture:** Extend existing reader, Worker config lookup and Python reference; preserve status vocabulary, reservations and marker formats. Shared TypeScript config validation belongs with existing reader configuration helpers. C1 changes metadata, compatibility checks and chip mapping; it does not implement locks, bound decisions or new write endpoints.

**Tech Stack:** TypeScript, Svelte 5, Vitest/Playwright, Python/PyYAML, Cloudflare Worker, existing GitHub App integration. No dependency additions.

**Spec:** `SPEC.md` §§5 (explicit decision meaning), 7, 9–10, 13, 15 (format versions), 20; `HANDOFF.md` broker C1→C2→C3 ordering; `docs/design/DESIGN.md` §3 status chips.

## Global Constraints

- `decided: true` means a substantive decision; absent/false means ordinary workflow. No roles-based fallback.
- `roles` controls only who may record a status. Preserve every existing reservation.
- `config.yml` and snapshot format become 2 together. PR/status marker, instance and members formats remain 1.
- No endpoint, browser membership claim, consideration control or new suffix before its support exists.
- No GitHub response bodies, email addresses or credentials in output. Errors carry status codes only at broker boundaries.
- No staging, commits, pushes, deployment, external mutation or cleanup under this preparation authorization.
- Preserve Terra's slice 9 changes; implement in an isolated broker worktree after review. Do not modify Join/Admin/App/editor files.

## Review Focus

- Chair-only ordinary workflow stays undecided; unrestricted decisions remain decisions (Tasks 1 and 3).
- Malformed `decided` or unsupported config version fails closed in TS reader, Worker and Python (Task 1).
- A stale tab cannot write across the migration, including an unchanged engine label with changed formats (Task 2).
- Package/fold flags alone cannot create a gold chip; withdrawn presentation takes precedence (Task 3).
- Old engine/new config deployment is blocked before config changes; a format bump alone cannot retrofit guards into historical engine builds (rollout gate below).

## Why this precedes Edit/Withdraw

`HANDOFF.md` names Edit/Withdraw next, but SPEC §§5 and 9 require current consideration/decision locks before changing wording or withdrawing. C1→C2→C3 supplies explicit meaning, exact-wording bindings, then consideration/lock enforcement. Building Edit/Withdraw now would bypass that contract. Neither current `ProposalInfo` nor snapshot `Proposal` carries the required lock state.

After C3, design author Edit/Withdraw/Restore as a separate bounded slice: compare verified caller fingerprint to `proposer_id`; missing/legacy identity fails closed; chair may withdraw/restore within its set, not edit another author's wording. Verify the App authored and last edited the body through GraphQL before trusting/rewriting it. Preserve unknown metadata, validate cycle/state, enforce locks, compare expected head/base blobs, and commit coordinated document changes coherently (§9), with explicit partial/unknown write outcomes. Do not copy the current single-file Slice P write contract as the final edit design.

## Preconditions and sandbox rollout gate

Read-only inspection on 2026-11-14 found sandbox `.github/workflows/deploy.yml` pinned to `9aabc1d38d0b48acc1c0c963e5905f0f05cfe96d` (Slice A). Latest successful deploy observed: run `43511099280`. B (`fb61b33`) and P (`0aaaef0`) are merged, unprobed, and absent from that pin.

- [ ] Before another broker deployment, separately authorize pin/deploy changes; select a reviewed merged engine containing B/P, verify deployed provenance, then probe B/P while sandbox configs remain v1. Do not bundle C1 migration into that evidence.
- [ ] B probe: member/chair ordinary and reserved statuses on a proposal and amendment; member reserved refusal; closed PR refusal; App attribution; marker→reader→snapshot result; label partial failure remains distinct from comment success. Record probe-created artifacts before any cleanup.
- [ ] P probe: member proposal and amendment; alternate refusal; stale base blob refusal; App attribution and `proposer_id` without printing it; read-back through GitHub and resulting snapshot. Account for closed PRs retiring working letters. Scoped probe-artifact cleanup belongs to the authorized sandbox probe operation.

**Compatibility bootstrap is mandatory.** Current `readSetBase`, Worker config readers and Python reference do not check config `v`; an old pinned engine will silently accept v2. Before migrating any external config, land/review/deploy a compatibility-only engine that validates config versions with maximum 1 (same helper/tests as Task 1, prior to raising maximum to 2). Verify that bridge refuses v2 with file/version/upgrade guidance. No legacy pin lacking that guard may deploy migrated data. This is an independently reviewed prerequisite, not a claim this plan can alter already-published engines. Keep the external rollout blocked until bridge evidence exists. The eventual format-changing release follows SPEC §15's 14-day unattended-update wait.

## Files and responsibilities

- `app/src/core/read.ts`: existing config parsing boundary and reusable `validateSetConfig(config: unknown, setId: string): void`.
- `app/src/core/snapshot.ts`: `StatusDef.decided?: boolean`, format constants and loader/write guards.
- `app/worker/proposals.ts`: config validation at both `readSetConfig` and matched `proposal` lookup; preserve `decided` in returned status definitions.
- `tools/check_seed.py`: `validate_set_config(config, path)` reused by `load_set` and local snapshot builder.
- `tools/build_snapshot_local.py`, `app/scripts/build-snapshot.ts`: matching snapshot/version-manifest output.
- `texts/lpo/config.yml`, `texts/lp-national/config.yml`: complete explicit migration of the two current set configurations.
- `app/src/StatusChip.svelte`: DESIGN §3 classification only; no layout/restyling expansion.
- Existing adjacent TS/browser tests and new `tools/test_config.py`: refusal/compatibility and semantic regressions. Existing fixture directories `fixtures/lpo-2027` and `fixtures/lp-national-2026` keep identical proposal text and merge expectations.

## Task 1: Validate config compatibility and explicit decision metadata

**Files:** Modify `app/src/core/read.ts`, `app/src/core/snapshot.ts`, `app/worker/proposals.ts`, `tools/check_seed.py`, `tools/build_snapshot_local.py`, both `texts/*/config.yml`; test `app/src/core/read.test.ts`, `app/worker/proposals.test.ts`; create `tools/test_config.py`.

**Interfaces:** Export `CONFIG_FORMAT_V = 2` beside snapshot constants and `validateSetConfig(config: unknown, setId: string): void` from `read.ts`. Validate integer config `v` exactly 2 after migration (absent means legacy 1 and is refused); validate each present `decided` as boolean. Errors identify `texts/<set>/config.yml`, supplied/required versions and upgrade/migration guidance; never dump the config. Python `validate_set_config(config, path)` enforces the same checks. Bridge prerequisite uses maximum 1 and accepts missing/1 before C1 changes acceptance to exactly 2.

- [ ] Add failing tests: v2 accepted; missing/v1 rejected after migration; v3/0/negative/fraction/string/null rejected; `decided: true`, false and absent preserved; string/number/null rejected. A status with `roles:[chair]` and no `decided` stays ordinary; a status with `decided:true` and no roles stays substantive. Worker refuses malformed matched config before writes and leaks no response body. Unrelated malformed status lists retain existing lookup behavior.
- [ ] From `app/`, run `npx vitest run src/core/read.test.ts worker/proposals.test.ts`; from repo root run `uv run tools/test_config.py`. Confirm intended failures.
- [ ] Implement validators using existing parsed config; reuse across reader/Worker/Python boundaries without importing Admin/browser state. Add `decided?: boolean` to both current status types; preserve false as false, never synthesize from roles or flags. Worker `statusesOf` must retain the validated field.
- [ ] Migrate LPO config v2: `recommended`, `not-recommended`, `adopted`, `rejected`, `ratify` get `decided:true`; `discussing`/`pending` remain ordinary. Preserve all names/default/package/fold/carry/roles values.
- [ ] Migrate national fixture config v2 with explicit fixture semantics: `keep`, `cut`, `adopted`, `rejected` get true; `hold`, `discussing`, `pending` remain ordinary. Fixture convention: keep/cut are final triage outcomes; hold is deferred workflow, not a substantive outcome. SPEC §17 leaves these exact meanings open, so this is a documented test-only assumption reviewed for this plan, not a production rule inferred from package/carry/role flags. Assert this mapping in the config tests; keep existing flags and reservations unchanged.
- [ ] Update inline config fixtures in `read.test.ts` and `worker/proposals.test.ts` to v2 and explicit intended decision metadata; keep dedicated legacy-version failures. Re-run targeted TS and Python tests; expect pass.

## Task 2: Migrate snapshots and stale-write guards together

**Files:** Modify `app/src/core/snapshot.ts`, `tools/build_snapshot_local.py`, `app/scripts/build-snapshot.ts`, `app/src/core/snapshot.test.ts`, `app/src/core/acceptance.test.ts`; update affected inline test manifests found by `rg -n 'formats.*snapshot|SNAPSHOT_FORMAT_V' app/src app/e2e`.

**Interfaces:** `SNAPSHOT_FORMAT_V = 2`; `VersionInfo.formats` contains `{snapshot:number; config:number}`. Both builders emit `{engine:ENGINE_VERSION,formats:{snapshot:2,config:2}}`. `checkVersion` requires the built engine identifier and both exact built format versions; missing config is stale. `isSupported` accepts snapshot 2 only for this breaking semantic migration, rather than presenting a v1 snapshot as undecided. Keep identity/PR/status record formats unchanged.

- [ ] Add failing tests for local/API snapshot v2 output and manifest parity; snapshot v1 refusal, future snapshot refusal, compatible v2 acceptance. Assert `checkVersion` rejects older/missing/newer config format and older/newer snapshot format even with unchanged engine label. Existing `ensureFresh` tests must prove stale writes make no mutation calls and retain the draft.
- [ ] Run targeted `snapshot`, `read`, `acceptance`, `edit/save` tests; confirm the new compatibility assertions fail for the intended reason.
- [ ] Implement constants/guards/manifest emission. Update existing valid test fixtures, including acceptance transcript manifests; retain explicit rejection cases. Rebuild local snapshot using existing generator; no hand edits to generated proposal text or merge JSON.
- [ ] Run `npm --prefix app test`; verify both seeded sets appear, explicit status metadata survives, fixture merge/rebase expectations remain unchanged, and all existing save/401 behavior still passes.

## Task 3: Classify status chips from explicit meaning

**Files:** Modify `app/src/StatusChip.svelte`; test `app/e2e/components.spec.ts`.

**Interfaces:** Existing component props remain unchanged. Withdrawn → `.chip.is-off`; unknown/ordinary (`decided !== true`) → `.chip`; decided with `in_package` or amendment `enables_fold` → `.chip.is-gold`; other decided → `.chip.is-decided`. `enables_fold` is amendment-only metadata under current configs; do not add a new component kind prop in C1. Preserve label/tally/accessibility markup.

- [ ] Add browser cases injecting status definitions: chair-only ordinary remains outline; unrestricted decided becomes decided; ordinary with package/fold flags stays ordinary; decided package/fold becomes gold; decided without package/fold stays quiet; withdrawn overrides all. Include unknown status. Existing desktop/phone tally cases remain passing.
- [ ] Build and run `npm --prefix app run e2e -- e2e/components.spec.ts`; confirm only new classification cases fail.
- [ ] Change the existing class expression to check `decided` first, then current package/fold flags; no roles inference, extra helper/module or UI restyling.
- [ ] Rebuild and rerun component tests; expect pass.

## Task 4: Verify complete C1 artifact without deployment

**Files:** No new product behavior. Record evidence in `/private/tmp` or a broker report beside this plan.

- [ ] Run `uv run tools/test_config.py`, `uv run tools/test_merge.py`, `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run build`, and from `app/`: `npx wrangler deploy --dry-run --outdir /private/tmp/librecanon-c1-worker`. Resolve actual failures; record counts and commands.
- [ ] After the fresh build, run `npm --prefix app run e2e -- e2e/components.spec.ts` with its normal server setup. Verify generated snapshot/version manifests agree and contain both fixture sets without changed document/proposal text.
- [ ] Independent review checks compatibility bootstrap, legacy refusal, no roles inference, no changed reservations, no lock-completion claim, and no C2/C3 controls. No staging/commit/push/deploy from this plan execution unless separately authorized.

## Browser identity dependency and remaining order

Existing `/api/whoami` verifies Access and returns email only. Backend identity and fresh membership enforcement already exist: `verifyAccessJwt` → `memberLookup` → current `members.yml` on every write. Missing piece for browser gating is a safe membership/role projection, not identity machinery.

Plan a separate small `GET /api/session` slice reusing `Deps.verify`, `Deps.member` and `reply`: caller-only `{name,admin:boolean,roles:Record<string,string>}`; no email, fingerprint, roster or credential. Missing sign-in follows current validator; absent membership returns 403 `not-on-list`; failed lookup returns 503 `members-unavailable`; GET-only and `no-store`; no cached rights trusted for writes. Keeping current whoami contract avoids an unrequested breaking change. Review exact route/shape before code. Future slice 9 gating consumes this verified response; Join acknowledgement, personal-token leftovers and whoami email never grant Worker permissions. This can proceed independently of C1 but is not bundled here.

Recommended sequence: prove B/P on correctly pinned sandbox; compatibility bootstrap then C1 migration; C2 decision fields/bindings; C3 consideration/locks; author Edit/Withdraw/Restore; remaining fold/update endpoints; targeted proposal read and free-plan measurements; membership/policy sync; Worker browser write wiring. Browser session projection may run as a separate parallel prerequisite for future UI gating. Coordinated multi-document creation/edit contract must migrate before final browser authoring integration. Each slice gets its own review and service evidence.

## Probe readiness and limits

Read-only GitHub sandbox access succeeded through existing `gh` authentication after network escalation. Sandbox is private, default branch main, and auth reports push/admin capabilities; no writes were exercised. Local Node, uv and Wrangler exist. No GitHub/Cloudflare/Access credential environment variables, `cloudflared` binary or `~/.cloudflared` cache were found; no browser automation tool is exposed to this agent. No email/member file was fetched or printed. Real member/chair/alternate Access sessions therefore remain unverified and are required for B/P broker probes; GitHub operator access cannot substitute for these role checks. External pin/deploy/probe writes and cleanup were not authorized or performed.

## Review decisions

Review compatibility bridge rollout before implementation. National test-fixture `keep/cut/hold` values are the explicit convention above, not a user-facing product choice. No new production committee rule or endpoint contract requires a user decision for C1. Lock, binding and multi-document requirements are already specified; implementation must not relax them to make Edit/Withdraw appear ready.
