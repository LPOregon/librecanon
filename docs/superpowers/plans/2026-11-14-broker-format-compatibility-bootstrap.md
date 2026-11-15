# Broker Format Compatibility Bootstrap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax. Independent plan review precedes product code.

**Status:** Implementation authorized on 2026-11-15, completed locally and independently reviewed. Important disclosure finding fixed and scoped re-review cleared; minor M1 deferred. Committed and pushed at `78bcca5`; no deployment or live sandbox probes. Evidence: [bootstrap report](2026-11-15-broker-format-compatibility-bootstrap-report.md).

**Goal:** Reject unsupported set-config formats before reading or writing records, and block stale browser writes when deployed format versions differ.

**Architecture:** Add version-only guards to existing TS reader/Worker/Python config boundaries; keep supported config and snapshot formats at 1. Keep older-data read compatibility distinct from exact format matching before writes. This compatibility bridge precedes C1's breaking decision migration.

**Tech Stack:** Existing TypeScript, Vitest, Python/PyYAML, Cloudflare Worker and GitHub App. No new dependencies.

**Spec:** `SPEC.md` §§5, 7, 9–10, 13, 15 Format versions, 20; `HANDOFF.md` broker slices B/P and C1→C2→C3.

## Global Constraints

- Supported `config.yml` and snapshot formats stay 1. No data-format migration or `decided` behavior in this slice.
- SPEC §15: absent hand-edited config `v` means 1; newer app accepts older snapshots; supported older formats require an upgrade step when one exists. Do not replace read compatibility with exact equality.
- Before writes, deployed engine and format values must match this build; mismatch shows existing reload state and makes no write.
- Fail closed on invalid/future config; errors name file and versions with upgrade guidance, never source contents or credentials.
- No product/UI changes beyond stale-write validation; do not edit Terra's slice 9 files.
- Local implementation authorized; no staging, commits, pushes, external writes, deployments or cleanup. Sandbox rollout remains a separate operator action.

## Review Focus

- Hand-edited config without `v` remains valid v1 (Task 1).
- Future or malformed config cannot reach document reads, proposal writes or reference processing (Task 1).
- Failure in one set does not silently produce a partial snapshot/deployment (Task 1).
- Browser read support remains backward compatible; stale write equality does not become a snapshot loader policy (Task 2).
- A changed format with unchanged engine identifier blocks saving before mutation and retains draft (Task 2).

## Task 1: Reject unsupported configuration at existing boundaries

**Files:** Modify `app/src/core/snapshot.ts`, `app/src/core/read.ts`, `app/worker/proposals.ts`, `tools/check_seed.py`, `tools/build_snapshot_local.py`; test `app/src/core/read.test.ts`, `app/worker/proposals.test.ts`; create `tools/test_config.py`.

**Interfaces:** Export `CONFIG_FORMAT_V = 1` from `snapshot.ts` beside existing version constants and `validateSetConfigVersion(config: unknown, setId: string): void` from `read.ts` beside existing configuration helpers. Config must be a mapping; absent `v` resolves to 1; explicit `v` must be an integer ≥1 and ≤`CONFIG_FORMAT_V`. Future-version error: `texts/<set>/config.yml v2 is newer than this engine reads (v1): upgrade the engine`. Invalid-version errors identify file and include a numeric value only when safe; otherwise report its type or `invalid version`. Never interpolate arbitrary string/object config contents. Python exports `CONFIG_FORMAT_V = 1` and `validate_set_config_version(config, path)` from existing `check_seed.py`, matching these rules.

- [ ] Add TS tests: missing/explicit v1 accepted; v2 rejected with file, both versions and upgrade guidance; 0/negative/fraction/string/null/bool rejected; nonmapping YAML rejected. Arbitrary string/object version payloads never appear in error messages; Python assertions cover the same disclosure refusal. In reader integration, future config rejects entire snapshot before its document reads; second set's future config cannot be omitted silently.
- [ ] Add Worker fake-fetch cases for both `readSetConfig` and `proposal`: future/malformed config throws before any write; tests assert no POST/PUT/PATCH/DELETE. Existing missing-v fixtures remain valid. For multi-set `proposal`, validate each fetched config before using its prefix; future config anywhere fails lookup rather than guessing a set from an unsupported schema. Keep unrelated malformed status-list behavior unchanged.
- [ ] Add `tools/test_config.py` using stdlib `unittest` and temporary directories: same accepted/refused versions, including Python `True` (not an integer version); `load_set` refuses future config before opening a missing document; `build_set` refuses it before constructing records. Supply minimal temporary seed/config fixtures; no repo data edits.
- [ ] From `app/`, run `npx vitest run src/core/read.test.ts worker/proposals.test.ts`; from repo root run `uv run --with pyyaml python tools/test_config.py`. Confirm intended new failures.
- [ ] Implement minimal guards. Call TS helper immediately after parsing config in `readSetBase`, `readSetConfig`, and `proposal`'s per-set lookup before `checkedPrefix`. Call Python helper in `load_set` after YAML parsing and in `build_set` after its existing config read. Reuse existing parsing and error boundaries; no new parser/module or changes to status definitions, branch paths or roles.
- [ ] Re-run targeted tests; expect all existing v1 behavior and new refusals pass. Broker callers continue mapping lookup exceptions to existing generic `502` errors without returning config bodies.

## Task 2: Match deployed formats exactly before browser writes

**Files:** Modify `app/src/core/snapshot.ts`, `app/scripts/build-snapshot.ts`, `tools/build_snapshot_local.py`; test `app/src/core/snapshot.test.ts`, `app/src/core/edit/save.test.ts`, `app/src/core/acceptance.test.ts`; update other valid manifest fixtures found by `rg -n 'formats.*snapshot|SNAPSHOT_FORMAT_V' app/src app/e2e`.

**Interfaces:** Extend `VersionInfo.formats` to `{snapshot:number; config:number}`. Both snapshot generators emit `{engine:ENGINE_VERSION,formats:{snapshot:1,config:1}}`; Python retains existing engine `0.0.0-local` and imports its config constant from `check_seed.py`. TS manifest uses the constants in `snapshot.ts`, avoiding a circular dependency from `snapshot.ts` back to `read.ts`. `checkVersion` requires exact engine, snapshot and config matches; missing config is stale and must reload. Loader/read compatibility remains `snap.v <= SNAPSHOT_FORMAT_V`; do not change `isSupported` into equality or reject legitimate older snapshots. Snapshot output and config files remain v1.

- [ ] Add failing `checkVersion` tests: identical values pass; different engine, older/newer snapshot, missing config, older/newer config fail. Test differing formats with unchanged engine string. Assert the read-support predicate retains its existing at-or-below rule, independently of write matching; no negative-version read is asserted valid.
- [ ] Extend existing `ensureFresh` tests: mismatched config with same engine/snapshot refuses before GitHub mutations; unchanged draft arguments remain available. Existing valid save fixtures include config1 and remain passing; legacy manifest lacking config requires reload before writing, not rejection of displayed data.
- [ ] Add generator evidence assertion that local snapshot remains v1, both seeded sets remain present, and version manifest has snapshot1/config1. API generator emits the same format map from shared constants. Update valid acceptance transcript manifests and preserve explicit mismatch cases.
- [ ] From `app/`, run `npx vitest run src/core/snapshot.test.ts src/core/edit/save.test.ts src/core/acceptance.test.ts`; confirm new mismatch assertions fail, then implement exact `checkVersion` comparisons and manifest emission. Re-run targeted tests after generating local snapshot; expect pass.

## Task 3: Verify bridge artifact and hand off rollout evidence

**Files:** No additional product behavior. Evidence goes in `/private/tmp` or a broker report beside this plan.

- [ ] From repo root run `uv run --with pyyaml python tools/test_config.py`, `uv run tools/test_merge.py`, `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run build`.
- [ ] From `app/`, run `npx wrangler deploy --dry-run --outdir /private/tmp/librecanon-broker-format-bootstrap`. Verify bundle succeeds without new dependencies or external deployment. Record actual outputs/counts and generated snapshot/version parity.
- [ ] Review diff for unchanged config/snapshot versions, unchanged proposal/status/identity semantics, no source body leakage, exact stale-write guard, and retained legacy read behavior. Request independent code review after implementation; no commit/deployment from this preparation task.

## B/P sandbox readiness and next dependencies

Read-only check on 2026-11-14: sandbox `LPOregon/librecanon-sandbox` is private; workflow still pins Slice A engine `9aabc1d38d0b48acc1c0c963e5905f0f05cfe96d`; latest successful deploy observed was run `43511099280`. Merged B (`fb61b33`) and P (`0aaaef0`) are not on that pin and remain unprobed.

GitHub read auth works after network escalation; Node, uv and local Wrangler exist. No Access-token environment variables, `cloudflared` executable/cache or browser automation tool were found. Signed-in member/chair/alternate probe sessions therefore remain unverified. GitHub operator credentials cannot replace broker role probes. No member records, emails or credentials were printed; no external mutation occurred.

After implementation review and sandbox-action authorization, pin a reviewed merged engine containing B/P and this bridge while leaving sandbox configs v1. Probe B: ordinary/reserved statuses on proposal/amendment, member reserved refusal, closed PR refusal, trusted App attribution and reader/snapshot result. Probe P: member proposal/amendment, alternate refusal, stale base refusal, App attribution and trusted `proposer_id`, GitHub/read-back/snapshot result. Record artifact IDs and original labels; scoped cleanup of probe-created comments/PRs/branches and restoring recorded labels belongs to that authorized probe operation, without a second generic approval gate. Retired working letters remain retired.

Then revise C1 migration with an explicit §15-compatible upgrade path for legacy config/snapshots; no inference from roles, package or carry flags. The prior C1 file is unapproved and retains a rejected exact-v2 snapshot proposal for review history. Subsequent order remains C1→C2 exact-wording decisions→C3 consideration/locks→author Edit/Withdraw/Restore. Those endpoints must enforce proposer fingerprint, trusted last editor, current locks, coherent multi-document commits and stale head/base checks. No lock bypass is authorized.

Browser role gating has a separate small dependency: existing `/api/whoami` verifies Access email; current write membership lookup already reads fresh `members.yml`. Future browser-safe session projection should reuse those dependencies and return caller name/admin/per-set roles without email/fingerprint/roster; it needs a separate reviewed contract. Join acknowledgement and verified email alone grant no Worker rights. No unresolved product choice blocks this bootstrap.
