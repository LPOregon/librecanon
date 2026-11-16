# Repository Review Plan

> Resume here, then read `review-progress.md` in the external run directory below. This is a review plan, not authorization to implement fixes. Review product source read-only; do not stage, commit, push, deploy, install dependencies, or contact live services.

**Goal:** Review the current integrated repository against SPEC, DESIGN and HANDOFF, prioritizing correctness, data integrity, security and test gaps; accessibility receives a limited source pass. Member PAT-only defects are retirement notes; prioritize Worker/shared code. Admin's separate token path remains in scope.

**Baseline:** `ecd21c2679f300f9f78cae0c0d67a9932a8635f4`; worktree clean before this plan. Deployed revisions are separate, unverified facts. Documentation-only review artifacts do not change the product baseline.

**Architecture:** Trace complete workflows through Svelte UI, framework-neutral TypeScript core, Cloudflare Worker, GitHub records, snapshot generation and deployment. Independent source reviewers inspect separate boundaries; candidate verifiers challenge findings before reporting.

**Tech stack:** Svelte 5, TypeScript, nanostores, Vite, Vitest, Playwright, Python tooling, GitHub Actions, Cloudflare Workers.

**Spec:** `SPEC.md` (behavior/security), `docs/design/DESIGN.md` (presentation), `HANDOFF.md` (implementation/verification status). SPEC §13 and §20 guide acceptance and boundary review. Planned M2/M3+ work remains explicit; its absence alone is not a regression.

**Run directory:** `/private/var/folders/hn/t3k7mm4n4sg7qlhtvj950rch0000gn/T/librecanon-review-20261115-ecd21c2/run-1`

## Constraints and evidence

- Review fixed baseline; consult history only to clarify relevant changes and intent.
- No product changes, real credentials, provider traffic, or live testing. No secret values in artifacts.
- Security workflow uses standard profile and source/local-only execution policy. No explicit agent/token budget was requested.
- Target-controlled execution requires the security skill's complete OS sandbox; if unavailable, source review continues and runtime verification stays explicitly pending.
- Record source-observed defects separately from independently validated security verdicts, known backlog, planned features, documentation errors and deployment unknowns.
- Every material finding names affected workflow, source evidence, violated requirement, practical impact, smallest fix and regression case.
- Security artifacts remain outside the target. Parent owns shared metadata/ledger/reports; agents return results and write only assigned scratch if needed.

## Review focus

- Stale/concurrent and partial writes preserve exact text, metadata, draft and truthful completion state.
- Snapshot, targeted reader and rendering agree about base revisions, provenance and canonical state.
- Direct Worker requests enforce identity, current membership, set, role, target path and operation independently of UI.
- Private/redacted artifacts, browser storage and CI inputs preserve visibility and credential boundaries.
- Tests exercise actual user workflows and failure branches; historical green counts and replay fixtures are not current integration proof.

## Tasks

- [x] 1. Baseline and reconnaissance: map product, controls, surfaces, tests and local execution limits; inspect prior review evidence.
- [x] 2. Build architecture summary, deterministic security coverage ledger and broader requirement/evidence map; validate ledger.
- [x] 3. Independent review lanes: Worker/auth/write integrity; reader/snapshot/provenance; CI/deployment/privacy. Parent reviews editor/state/merge correctness and test coverage. Maintain progress after each result.
- [x] 4. Run post-wave coverage critic, resolve justified coverage gaps or disclose explicit deferrals, then obtain final coverage critic.
- [x] 5. Independently challenge candidates, deduplicate known issues, distinguish source defects from unresolved runtime/deployment claims. Verify final security records and validate structured artifacts.
- [x] 6. Write final report, detailed findings, validation queue and resumable progress with exact coverage and remaining limits; verify source unchanged.

## Completion

Deliver a prioritized report plus evidence/coverage records. A completed source review does not certify deployed behavior or committee readiness. If interrupted, progress must list finished lanes, outstanding agent work, candidate fingerprints, next commands and artifact locations.

## Completed

Review completed 2026-11-15 against unchanged baseline `ecd21c2679f300f9f78cae0c0d67a9932a8635f4`. Final whole-repo review: `docs/reviews/2026-11-15-repository-review.md`. Durable validated security-audit bundle: `~/security-audit-skill/bylaws/run-1` (mirrored from `$TMPDIR` `run-1`). Main `HANDOFF.md` and tracked product files unchanged.
