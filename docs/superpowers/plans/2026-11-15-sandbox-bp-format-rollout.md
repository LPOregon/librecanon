# Sandbox B/P Format Rollout Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for this bounded rollout after review. Steps use checkbox syntax. Record evidence without credentials or member records.

**Status:** Reader fix `5e1b89e` deployed through sandbox PR #28; both test branches deleted. Post-deletion rebuild and authenticated snapshot verification passed; see final evidence below.

**Goal:** Deploy reviewed engine `b7e6149bb4d557d8d453c8ff8755dab7cb71b986` containing `78bcca5` and the private-data guard to the sandbox and verify real B/P member workflows and format bridge.

**Architecture:** Change only the sandbox workflow engine pin, deploy its existing API-built snapshot and Worker, then exercise role-specific operations through authenticated Access sessions. Compare GitHub records and the subsequently deployed reader snapshot; use isolated local fixtures for destructive compatibility cases.

**Tech Stack:** GitHub Actions, GitHub App, Cloudflare Access/Worker, TypeScript/Vitest.

**Spec:** `SPEC.md` §§5, 7, 9–10, 13, 15, 20; `HANDOFF.md` slices B/P and Sandbox; `docs/superpowers/plans/2026-11-14-broker-format-compatibility-bootstrap.md`.

## Global Constraints

- Target private `LPOregon/librecanon-sandbox` only. Keep `librecanon.yml`, both set configs and snapshot at v1. No roster or Access policy writes under this plan.
- Authenticated GitHub operator is not a broker identity. Separate real Access sessions must map to current `lpo` member, chair and alternate roles; never log emails, cookies, JWTs, fingerprints, roster or secrets. `/api/whoami` returns email: use only privately and do not record its response.
- As observed 2026-11-15, `lpo` has a chair only. Member and alternate sessions cannot be supplied by the current roster. Obtain independently authorized role sessions or separately resolve role provisioning before role probes; do not fabricate headers, modify roster, or substitute chair/operator for those probes.
- Record every created PR number, branch, comment ID and original complete labels before mutation. Clean up only recorded probe artifacts; never reuse retired working letters. Stop on unexpected partial writes and inventory them before deciding cleanup.
- Guard prerequisite completed in target: build derives private `/data/*` routing and `VISIBILITY` from instance config; Worker validates Access and current membership before assets, setting `private, no-store`. `preview_urls = false`. Current deployed pin includes that guard. Authenticated live verification remains outstanding; edge redirect alone proves neither Worker enforcement nor coverage of all hostnames.
- Deploy workflow has `cancel-in-progress: true` and PR/comment/label events trigger runs. Avoid concurrent edits/probes, wait for each run to settle, and verify final successful run and deployed snapshot after the last event. `pull_request_target` always checks out `main`; its deploy step excludes fork PRs. Do not use fork PRs or execute PR code.

## Review Focus

- Member, chair, alternate must be real, correctly assigned sessions (Task 1).
- Closed PR and reserved statuses must not add comments or change labels (Task 3).
- Stale base and alternate must not create refs, commits or PRs (Task 4).
- App last-editor attribution and reader output must match GitHub records (Tasks 3–4).
- Future config and stale manifest fail closed without changing shared sandbox files (Task 5).

## Task 1: Preconditions and pin

**Files:** Sandbox `.github/workflows/deploy.yml` only. Use `/private/tmp/librecanon-sandbox-rollout-b7e6149/engine-pin.patch` and its `precondition.txt`; observed workflow and preparation report are in the same directory. Old `/private/tmp/librecanon-sandbox-rollout-20261115/engine-pin.patch` is superseded and must not be applied.

- [ ] Before live role probes, confirm authorized Access sessions for `lpo` chair, member and alternate via private sign-in and current role verification; do not expose identities. Confirm browser session mechanism available. No browser automation tool or `cloudflared`/Access-token environment found during preparation; installed Chrome session is unverified. Stop role probes if missing; those sessions are not prerequisites for the pin-only rollout.
- [x] Re-read sandbox `main` SHA, workflow, configs, active/queued runs, and engine ancestry. Abort on drift from `d0a3800cc1d49b13a171682b5a86507068ce80db` or reviewed patch; refresh evidence and obtain review before proceeding. Verify target `b7e6149bb4d557d8d453c8ff8755dab7cb71b986` contains bridge `78bcca5`, B `fb61b33e629a270de3f87a4a6d70d592793883de` and P `0aaaef0fa92d4f4b3767fe9bfe0487be92d54f5b`.
- [ ] Verify GitHub Actions secret names `ENGINE_TOKEN`, `CLOUDFLARE_API_TOKEN` and variable names `CLOUDFLARE_ACCOUNT_ID`, `POLICY_AUD` exist; presence does not establish validity or permissions. Latest observed run `43511099280` succeeded at the precondition SHA; recheck credentials indirectly through deploy outcome without exposing values.
- [ ] Before deployment, anonymously GET `/data/version.json` and `/data/snapshot.json` without following redirects or recording bodies; record status and presence of `Location` and `Cache-Control` only. Require no anonymous 200 at the tested hostname. Preparation observed 302 with both headers present for both paths, which establishes only edge redirect at that hostname. Verify all reachable hostnames and privacy risk separately; stop if exposure occurs; guard is now deployed; authenticated enforcement remains unverified.
- [ ] The operator applies, reviews, commits and pushes the reviewed pin-only patch to sandbox `main` per HANDOFF; inspect diff and ensure no other changes. Observe resulting deploy run to successful completion, and verify deployed `/data/version.json` reports the build engine identifier `0.0.0-local` and `formats: {snapshot: 1, config: 1}` (the manifest identifier is not the Git SHA; establish target from the workflow run and pin), `/data/snapshot.json` reports `v: 1` and both sets. Stop on failure; preserve logs safely, assess rollback separately. Repeat both anonymous checks after deployment with the same no-body rule; require no anonymous 200 and record status and header presence. Edge redirects do not prove Worker membership checks or alternate-hostname coverage. With an authorized member session, verify both data responses have `Cache-Control: private, no-store` and contain the expected artifacts without recording sensitive bodies. Verify nonmember/missing/invalid authentication is refused where safely observable; if Access intercepts first, record Worker membership enforcement as unproven live rather than bypassing Access or modifying roster. Check alternate reachable hostnames separately.

## Task 2: Capture baseline

**Interfaces:** Worker origin `https://librecanon-sandbox.morey.workers.dev`; all writes are same-origin POST with `Content-Type: application/json` and `Origin` equal to origin, using the role's verified Access session.

- [ ] Choose an open `lpo` proposal, open `lpo` amendment (existing #22 only if still open and correct kind), and closed `lpo` PR. Record numbers, head/base refs and SHAs, all labels, comment IDs/counts and snapshot status/history. Record current PR/ref inventory for refusal comparisons. Avoid unrelated activity during probes. Probe statuses have real side effects; preserve records and restore exactly.
- [ ] Fetch `texts/lpo/bylaws.md` from `main` using GitHub Contents API; retain its blob SHA and text privately. The configured document ID is `bylaws`, prefix `lpo/`, cycle `2027`. Prepare a small unique synthetic body-text edit preserving front matter and existing blanks, no `<!--` or CR; keep full request under 1 MB and do not expose source text.

## Task 3: B status probes

**Interfaces:** `POST /api/status` accepts `{set, number, status, date?, note?, tally?, ballot?}`; omitted date defaults to today UTC. `lpo` proposal ordinary `discussing`, reserved chair `recommended`; amendment ordinary `pending`, reserved chair `adopted`. `member` and `chair` may call; reserved statuses require chair.

- [ ] As member, send `{ "set":"lpo", "number":<open proposal>, "status":"discussing", "note":"sandbox rollout probe" }` and same shape for amendment with `pending`. Each must return 201 `{ok:true}`. Save created comment IDs and check status labels. `labelSynced:false` means partial success: stop, record and investigate, never retry blindly.
- [ ] As chair send equivalent proposal `recommended` and amendment `adopted`; require 201 and capture each ID and label result. Verify GitHub comment author is configured `librecanon-sandbox[bot]`, marker records assigned member name and status, GraphQL last editor is empty or App, and API-reader snapshot reports trusted corresponding status/history. Do not edit marker manually.
- [ ] As member send `recommended` to open proposal and `adopted` to open amendment; each must return 403 `reserved`. As chair send a kind-valid status to closed PR; require 409 `closed`. Compare complete labels and comment IDs/count before/after each refusal; no mutation allowed. Wait for final successful deploy after the status events and verify snapshot contents before cleanup.

## Task 4: P proposal probes

**Interfaces:** `POST /api/propose` accepts `{set, doc, baseSha, text, title, sections, parent?, blanks?}`. `baseSha` is the document blob SHA, not commit SHA. Member/chair may propose; alternate is forbidden. `parent` is an open same-set PR number, amendment uses parent head's document blob.

- [ ] As member submit `{ "set":"lpo", "doc":"bylaws", "baseSha":<main blob SHA>, "text":<full edited text>, "title":"Sandbox rollout probe", "sections":[{"heading":"Justification","text":"Temporary sandbox rollout probe."}] }`. Require 201 `{ok:true,number,id}`; record number, assigned letter, branch, head SHA and labels immediately. If `labelSynced:false`, treat as partial success and stop. Never choose or reuse a retired letter.
- [ ] Fetch the new PR's head document and blob SHA. As member submit same shape with `parent:<new PR number>`, a further small text edit and that blob SHA. Require 201 and record amendment number, id, branch, head and labels. Confirm both branches are under `lpo/`, base refs are `main` and parent head respectively; `main` text unchanged.
- [ ] With otherwise valid body and current main blob, alternate must get 403 `forbidden`. With member session, supply a syntactically valid but different 40-hex blob SHA and otherwise valid body: require 409 `base-moved`. Compare PR/ref inventory and relevant branch heads before/after each refusal; no new PR, ref or commit.
- [ ] Verify GitHub PR author is listed App, last editor empty or App, marker has `v:1`, assigned id, set, cycle, expected assigned name and `proposer_id` equal to that signed-in member's roster fingerprint via a private comparison only; never output either fingerprint or roster. Verify proposal and amendment in API-reader-built deployed snapshot, correct parent and trusted proposer, and no displayed `proposer_id`. Wait for final successful deploy, then record only sanitized evidence.

## Task 5: Bridge evidence and scoped cleanup

- [ ] Do not set shared sandbox config to v2 or alter deployed manifest. Use the reviewed bootstrap report and run local `cd app && npx vitest run src/core/read.test.ts worker/proposals.test.ts src/core/snapshot.test.ts src/core/edit/save.test.ts` plus `uv run --with pyyaml python tools/test_config.py`. Record results: future/malformed config refused before reads/writes and sanitized; unchanged engine with differing/missing config format blocks `ensureFresh` before mutations while preserving draft, older snapshot read compatibility retained. This is isolated evidence, not a claim of live sandbox refusal. Optionally exercise an isolated browser request interceptor for `version.json` with same engine and `config:2`, verify reload state and zero write requests; do not intercept shared deployment for other users. The guard is browser save path, not a server-side direct POST guard.
- [ ] Before cleanup retain sanitized evidence, original labels and created IDs. Delete only recorded probe status comments, restore exactly recorded labels on existing PRs, close only probe-created amendment then proposal and delete only their recorded branches. Do not delete other comments/branches or alter unrelated labels; leave retired letters retired. Verify cleanup by GitHub readback and wait for final successful deploy/snapshot reflecting cleanup. Any unexpected state: stop and report residual artifacts, never broaden cleanup.
- [ ] Report run IDs, target SHA, response codes, sanitized attribution/reader checks, snapshot versions, refusals and no-mutation comparisons, cleanup outcome and unresolved limitations. Never include credentials, roster, emails, raw fingerprint, private PR text or auth headers.

## Pin application evidence (2026-11-15)

PR #25 changed only ENGINE_SHA. Root independently reviewed the one-line diff and verified the final remote pin. Pre-merge run `43720406578` succeeded on the old pin. Merge `234e50f` triggered push run `43720568991`, cancelled by normal workflow concurrency when PR-close run `43720569129` started; the latter succeeded. Sanitized log inspection confirmed target engine and merged-main checkout. Branch commit `067072e` and PR author map to `SatanicMechanic`; merge author is the same account (GitHub web-flow committer).

Independent post-deploy read-only checks: both `/data/version.json` and `/data/snapshot.json` returned 403, no Location header, Cache-Control present. Redirects were not followed and bodies were not read. No claim that these responses exercise the Worker rather than the edge. Artifact/version contents, private/no-store on authenticated success, membership removal and B/P role probes remain unverified live. No roster, role or Access policy changes made. Application report: `/private/tmp/librecanon-sandbox-rollout-b7e6149/applied-report.md`.

## Live probe results and reader follow-up (2026-11-15)

Used a real email-code Access session. Temporarily changed only the existing account's `lpo` role chair → member → alternate → chair, preserving identity/admin/other roles. Role commits: `efa276d`, `914fa8f`, restoration `76e46d8`. Current members blob exactly matches original `fa62ae3f310f5ed72e73a749a3d70eda331b56fd`; independent readback confirmed this. No new users, aliases, Access-policy changes, keys or tokens provisioned.

Authenticated GETs of version and snapshot returned 200, JSON and `Cache-Control: private, no-store`; format map snapshot1/config1, snapshot v1, both sets. Twelve broker POSTs passed expected outcomes: chair reserved statuses on #15/#22 (201); member ordinary statuses (201), both reserved refusals (403), stale-base refusal (409), proposal #26 `A` and amendment #27 `A.a1` (201); alternate status/proposal refusals (403); closed probe PR status refusal (409). Refusal comparisons found no comment/label or ref mutations. Working letters remain retired.

Both PRs and four status comments were authored by `librecanon-sandbox[bot]`. Direct GraphQL checks found last editor absent/App; proposer name and fingerprint matched the signed-in member privately, parent/base links and main document blob matched. Authenticated deployed snapshot showed both proposals, correct parent, trusted status history and proposer, with no exposed proposer fingerprint. These checks do not establish future edited-App-record enforcement: current reader code lacks that required gate. Member UI wiring, other endpoints, concurrency and partial-failure scenarios remain separate work.

Cleanup removed comments `6895648564`, `6895650789`, `6895681706`, `6895684113`; restored original labels on #15/#22; closed #26/#27 and deleted recorded branches. Chair restoration deployment `43722977823` succeeded. Because comment deletions do not trigger the configured workflow, explicit refresh `43746800516` exposed a reader bug: compare against deleted parent branch returned 404. Restored only `lpo/p/A-sandbox-rollout-probe` at its recorded head `feaf880c81ca0668a64111d28ed88e6c1ce11179`; recovery refresh `43747052541` succeeded. Final authenticated snapshot check passed with probe statuses absent, both test PRs closed and parent/proposer relationships intact. Parent branch is the sole retained test artifact requiring deletion; closed PRs remain audit records.

Reader fix: `app/src/core/read.ts` now compares against the already resolved parent's immutable head SHA, retaining base ref for main/unresolved-parent paths and preserving real error propagation. Regression reproduces missing branch with closed parent/amendment and an advanced parent requiring rebase. Observed expected 404 before fix; 39 targeted reader tests and 403 total app tests passed after fix, along with typecheck, production build and API snapshot bundler. Independent review found no blockers or minors. Existing Svelte warnings remain. No engine commit/push/deployment of this fix yet.

Follow-up completed; see final evidence below. Reader report/review and private restoration/probe journals remain under `/private/tmp/librecanon-sandbox-rollout-b7e6149/`.


## Reader fix deployment and final cleanup (2026-11-15)

Sandbox PR #28 changed only `ENGINE_SHA` to `5e1b89ea2bab3a32e1cd041905288ef8b8e0820d`; merge `2b071692e7ae52e948aa3a8174269433bb93acd9` deployed successfully in run `43748561920`. Verified PRs #26/#27 closed and retained parent branch at `feaf880c81ca0668a64111d28ed88e6c1ce11179`, then deleted that branch. Explicit snapshot rebuild and deployment `43748665944` succeeded after deletion. Authenticated version and snapshot reads returned 200 with `private, no-store`, formats 1/1, snapshot v1 and two sets. Readback confirmed both test PRs closed, parent and proposer relationships intact, no probe status history and no exposed proposer fingerprint. Prior live coverage limitations remain.
