# Private Data Guard Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans; track steps below. No commits or remote changes are authorized.

**Status:** Implemented locally; independent review cleared with no blocking findings. Committed and pushed at `b7e6149bb4d557d8d453c8ff8755dab7cb71b986`; deployed to sandbox via PR #25, successful run `43720569129`. Authenticated member reads of both data files passed 200 with private/no-store; live nonmember/removal and alternate-hostname checks remain unverified.

**Goal:** Enforce membership and independent Access JWT verification before serving private record-derived assets.

**Architecture:** Route private `/data/*` through the existing Worker; authenticate and read the current membership file before invoking ASSETS, applying private/no-store to every response. Build generates a Wrangler deployment config and redirect using the instance checkout's `librecanon.yml`, so the existing sandbox deploy command automatically receives matching routing and VISIBILITY. Checked-in config defaults private.

**Tech Stack:** TypeScript, Cloudflare Workers/Wrangler, Vite, Vitest, js-yaml.

**Spec:** `SPEC.md` §§10, 15, 20.

## Global Constraints

- Public/redacted data bypasses Worker routing; unknown/missing visibility is private.
- All record-derived files remain under `/data/*`; other assets remain static; preview URLs remain disabled.
- Verify JWT independently and use current membership; roles/admin confer no bypass. Do not change API behavior.
- Never expose email or credentials in private data responses. Every private response uses `private, no-store`.
- Preserve unrelated workspace changes; no stage, commit, deployment, remote mutation, roster modification, or cleanup.

## Review Focus

- Old sandbox deploy supplies only POLICY_AUD/GITHUB_REPO; dry-run its exact flags against generated config.
- Config absent, malformed, or unknown must not become public; tests cover these and YAML parsing.
- Invalid token or unavailable roster never calls ASSETS; boundary tests use real JWT and membership lookup.
- Removed member loses access on next request; test roster change without cache.
- Conditional and HEAD responses preserve status/body and safe asset headers while forbidding caching.

### Task 1: Request guard

**Files:** Modify `app/worker/index.ts`; create `app/worker/private-data.test.ts`.

**Interfaces:** `fetch(request, env)` continues using existing `member` verification and `memberLookup`. Env gains optional `VISIBILITY`.

- [ ] Add boundary tests for missing/forged/expired/wrong-audience JWT, member/nonmember, unavailable and changed roster, absent/unknown visibility, public/redacted, HEAD and conditional requests; assert ASSETS calls and response headers.
- [ ] Run focused Vitest; record expected failures before implementation.
- [ ] Guard `/data/*` unless visibility exactly public/redacted; verify JWT then fresh roster, fail closed; wrap all private responses with `cache-control: private, no-store`, preserving status and safe headers.
- [ ] Run focused tests; verify green and unchanged API tests.

### Task 2: Matched routing and visibility

**Files:** Modify `app/wrangler.toml`, `app/package.json`, `.gitignore`; create `app/scripts/deploy-config.mjs` and executable tests.

**Interfaces:** Build script reads `$GITHUB_WORKSPACE/librecanon.yml` when set, otherwise repository root `librecanon.yml`; parse via js-yaml, normalize public/redacted or private. Generate a deployment Wrangler config from checked-in config, updating both routing and VISIBILITY together, and `.wrangler/deploy/config.json` redirect for plain `wrangler deploy`.

- [ ] Add executable tests using isolated temporary instance/config copies: public, redacted, private, missing, unknown, malformed YAML; assert both generated values match and malformed cannot become public.
- [ ] Run tests and capture expected failures.
- [ ] Add checked-in private default and build-time generator. Assert expected source config markers before substitution and fail build on errors; never silently generate public on parse failure. Preserve existing config and paths in generated file; ignore generated artifacts.
- [ ] Run tests and Wrangler dry runs with sandbox command flags for visibility modes; confirm config redirect, routes, and bindings. Check engine workflow plain deploy too.

### Task 3: Verification and report

- [ ] Run full app tests, typecheck, build, Python merge tests and Worker dry run; save logs under `/private/tmp/private-data-guard-*.log`.
- [ ] Record commands, outcomes, deviations, and rollout prerequisites in `/private/tmp/private-data-guard-report.md`; provide for independent review.

## Verification and rollout record

Implemented against `78bcca5`. Baseline: 388 tests in 26 files. Final: 402 tests in 28 files, production build/typecheck, Python merge self-check and private/public Wrangler dry runs passed. Boundary and generated-config tests observed RED before implementation. Existing Svelte build warnings remain.

Generated deployment config uses Wrangler’s native redirect and was verified with the existing sandbox deploy flags. Final local generated config restored to private. Local Wrangler direct and dot-segment data requests returned 401; encoded/repeated-slash aliases redirected 307 to the guarded canonical path without asset bodies. This is local evidence, not a deployed-hostname assurance. Routing reference: [Cloudflare Worker-first assets](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/).

Rulings: reuse fresh membership on every read rather than adding a cache; redacted builds fail closed because complete API identity projection remains unimplemented; malformed/unsupported instance config aborts after resetting the deployment redirect to the checked-in private default. Redacted-mode availability is deferred, not asserted from the local seed-only projection. No status, role or write-authority changes. No staging, commits, remote mutations or deployment.

Detailed implementation report `/private/tmp/private-data-guard-report.md`; logs `/private/tmp/private-data-guard-*.log`; local routing `/private/tmp/private-data-guard-routing.log`. Operator committed/pushed at `b7e6149`; refresh reviewed engine pin to that commit and execute rollout prerequisites. The old pin-only patch to `78bcca5` lacks this guard and must not be used. Member/alternate assignments and real Access sessions remain missing for role probes.

Independent final review: `/private/tmp/private-data-guard-review.md`. No Critical/Important findings or source changes required. Optional additional cache-header/asset-error/strict-marker assertions remain recommendations. A scalar-date concern was withdrawn after checking the installed YAML parser schema. Live hostname/provider behavior, historical caches/copies, future output projections/formats and concurrent hostile-filesystem generation are not established by this local review. Existing operator trust and unrelated security systems remain outside this bounded change.
