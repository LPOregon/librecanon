# Working-Docs Cutover & GitHub Issues Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Align all repository authority documents (`SPEC.md`, `CLAUDE.md`, `docs/design/DESIGN.md`, `docs/publishing.md`) with the approved Cloudflare D1 datastore architecture, migrate every surviving backlog item out of `HANDOFF.md` into structured GitHub Issues on `LPOregon/librecanon`, and delete `HANDOFF.md`.

**Architecture:** Documentation and project-tracking cutover only (Sub-project 1 of 3 from the D1 design spec; zero runtime code changes). Governing specs are rewritten first so no coding task ever faces conflicting "No database / proposals are GitHub PRs" instructions, then GitHub Milestones, Labels, and self-contained Issues capture all remaining implementation slices before `HANDOFF.md` and superseded pre-D1 plans are deleted.

**Tech Stack:** Markdown (`SPEC.md`, `CLAUDE.md`, `docs/design/DESIGN.md`, `docs/publishing.md`), GitHub CLI (`gh`), Python/Vitest offline verification checks.

**Spec:** `docs/superpowers/specs/2026-11-15-d1-datastore-design.md` (paired with findings in `docs/reviews/2026-11-15-repository-review.md`).

## Global Constraints

- Zero runtime source changes in `app/`, `tools/`, `workers/`, `texts/`, `seed/`, or `fixtures/` during this plan; existing `npm --prefix app test` and `npm --prefix app run build` must remain green throughout.
- Cloudflare D1 (`env.DB`) on the `$0/month` Workers Free plan is the sole runtime datastore; GitHub hosts only the open-source LibreCanon software repository (`LPOregon/librecanon`).
- Zero GitHub tokens, GitHub Apps, per-organization GitHub data repos, `pull_request_target` snapshot workflows, or `personal-token` / `Join` browser modes remain in the target specification.
- Never store raw email addresses in D1, git, logs, or exported `.json` backups; `members` stores 64-char HMAC-SHA-256 `fingerprint` values under `FINGERPRINT_KEY` only.
- Preserve all parliamentary / RONR domain rules in `SPEC.md` (`§1`, `§4`, `§5`, `§6`, `§8`, `§17`, `§18`, `§19`): one sentence per line, overlap-only 3-way merge matching `tools/check_seed.py`, working letters (`A`..`Z`, `AA`), `<parent>.a<N>`, preserved seeded IDs (`5-alt`), explicit `decided` flags, exact-wording revision bindings (`bound_rev`), formal consideration locks, minority reports, `report_order`, and Editions (`Report`, `Notice`, optional `Composite`).
- `CLAUDE.md` is git-ignored (`.gitignore` line 15): update it in place on disk without `git add -f`.
- Do not `git push`; leave git commits to operator approval or selective `commit.draft()` if requested.

---

## File Structure

- **Modify:** `SPEC.md` — Rewrite storage, data-flow, write-broker, identity, seeding, instance-setup, testing, and threat-model sections for Cloudflare D1 + 1-click JSON export/restore while keeping parliamentary, merge, screen, and publishing rules intact.
- **Modify:** `CLAUDE.md` (git-ignored local authority) — Update architecture overview, constraints, commands, workflow orientation (`gh issue list` / `issue://<N>`), and carry over the 6 enduring technical traps from `HANDOFF.md`.
- **Modify:** `docs/design/DESIGN.md` — Remove deferred `Join` PAT screen, remove `https://api.github.com` CSP exception, expand `Admin` screen description for D1 import/seed/backup/restore, and replace `HANDOFF.md` pointers with GitHub Issues.
- **Modify:** `docs/publishing.md` — Confirm storage-neutral wording for D1 editions.
- **Delete:** `HANDOFF.md`, `docs/superpowers/plans/2026-11-15-session-recovery.md`, `docs/superpowers/plans/2026-11-15-slice-4-observable-comments.md`.
- **External (GitHub Issues on `LPOregon/librecanon`):** 6 labels, 5 milestones, and 16 self-contained issues covering Sub-projects 2 and 3.

---

### Task 1: Rewrite `SPEC.md` for the Cloudflare D1 Architecture

**Files:**
- Modify: `SPEC.md`

**Interfaces:**
- Consumes: `docs/superpowers/specs/2026-11-15-d1-datastore-design.md` (§§1–8)
- Produces: Updated `SPEC.md` (§§1–20) referenced by `CLAUDE.md`, `DESIGN.md`, and all GitHub Issues in Task 4.

- [ ] **Step 1: Audit current GitHub-datastore references in `SPEC.md`**

Run:
```bash
rg -n "pull_request_target|personal-token|GITHUB_APP|librecanon-lpo|workers/dispatch|<!-- by:|<!-- proposal|<!-- status|HANDOFF\.md|api\.github\.com" SPEC.md
```
Expected: Matches across Intro, `§2`, `§3`, `§5`, `§7`, `§9`, `§10`, `§11`, `§12`, `§13`, `§15`, `§16`, `§18`, `§19`, `§20`.

- [ ] **Step 2: Update `SPEC.md` Intro, `§2` (Decisions), `§3` (Repo layout), and `§4` (Text conventions)**

Edit `SPEC.md` so:
- Intro & `§2`: State that Cloudflare D1 (SQLite on Workers Free) holds an instance's adopted texts, set configuration, member fingerprints/roles, proposals, immutable numbered revisions, comments, status/decision events, and published editions; GitHub hosts only the open-source LibreCanon software repo (`LPOregon/librecanon`); committee members, chairs, and admins sign in exclusively via Cloudflare Access emailed codes; portable `.json` archive export/restore in `Admin` provides off-Cloudflare backups.
- `§3 Repo layout`: Remove `librecanon.yml` instance-repo notes, `members.yml` instance-repo notes, `reports/` branch notes, `app/src/core/read.ts`, `app/scripts/build-snapshot.ts`, `tools/seed_repo.py`, `tools/compare_snapshots.py`, `tools/exercise_sandbox.py`, `workers/dispatch/`, `HANDOFF.md`, and `.github/workflows/editions.yml`; add `app/worker/schema.sql` (D1 schema) and note GitHub Issues as the active work tracker.
- `§4 Text conventions`: Preserve 100% of one-sentence-per-line, heading, blank-line, multi-document, and `[[blank]]` rules; note blanks are scoped per `(proposalId, blankName)`.

- [ ] **Step 3: Update `SPEC.md` `§5` (Proposals & amendments), `§6` (Merge & redline), and `§7` (Data flow)**

Edit `SPEC.md` so:
- `§5`: Replace `### Branch and PR` and HTML-comment YAML markers (`<!-- proposal ... -->`, `<!-- status ... -->`, `refs/librecanon/bound/...`) with `### Proposal and revision records` in D1 (`proposals`, `proposal_revisions` with immutable `rev = 1, 2, ...`, and `status_events` with `bound_rev`). Keep working-letter allocation (`A`..`Z`, `AA`), `<parent>.a<N>`, preserved seeded IDs (`5-alt`), explicit `decided` booleans, formal consideration (`considering` / `decided` lock states), `Return to drafting` with recorded committee authorization, `reconsiders`, `roll` calls, `condition`, `origin`, `minority_report`, `report_order`, and `committee_rules`. Specify explicitly that withdrawing a parent proposal cascades withdrawal to its open un-adopted amendments.
- `§6`: Specify that blank definitions and URL choices stay keyed by `(proposalId, blankName)` (never flattened globally across proposals), `articlesTouched` scans the full `[i1, i2)` edit span for `amendment_rules` / `ProcBadge`, clean Markdown/plain-text exports are disabled while any conflict remains, and committed `Notice` output renders raw `[[blank]]` placeholders + candidate lists without applying interactive Combined URL picks.
- `§7`: Replace GitHub Actions snapshot triggers, `read.ts`, Slice 4 receipt/overlay reconciliation, and GitHub App rate-limit tracking with `GET /api/snapshot` backed by D1 (`private` requires Access JWT + current D1 membership with `Cache-Control: private, no-store`; `public`/`redacted` open and cached in `caches.default` keyed by `(visibility, data_version)` so public readers consume zero D1 row reads between writes; `redacted` strips structured names on proposal authors, comments, status events, minority signers, and roll calls; static `data/snapshot.json` retained for offline/demo/archive builds). Update the TypeScript `Snapshot` type (replace Git `repo`/`access`/`baseRef`/`headRef`/`headSha`/`labels`/`skipped` with D1 `revision: number`, `locked: boolean`, and `boundRev?: number` on `Recorded`/`ConsiderationEntry`).

- [ ] **Step 4: Update `SPEC.md` `§9` (Editing & commenting) and `§10` (Access & security)**

Edit `SPEC.md` so:
- `§9`: Replace Git branch/PR/marker write steps with atomic `/api/*` D1 transactions (`POST /api/propose`, `/api/proposal/<n>/edit`, `/rebase`, `/fold`, `/withdraw`, `/api/comment`, `/api/status`, `/api/editions`). Preserve discoverable **New proposal**, coordinated multi-document changes (`changes_json` array saved atomically in one `proposal_revisions` row), `data-line` `[startLine, endLine]` range addressing, flowing `<p>` paragraphs, progressive `<details>` disclosure, and `409` stale `expectedRev`/`baseSha` refusal preserving drafts.
- `§10`: Make Cloudflare Access JWT validation + D1 `members` / `member_roles` lookup the sole auth model. Delete `personal-token` mode, `Join`, GitHub App credentials, GraphQL `lastEditedBy` checks, and `<!--` comment-marker bans. Tighten `isSafeName` to reject `<`, `>`, control chars (`\p{C}`), and Unicode line/paragraph separators (`\u2028`, `\u2029`). Preserve guarded Access-policy tidy against D1 `members` (add = Access then D1; remove = D1 then Access; caller must be verified in D1; never remove caller; hold >50% removals for admin confirmation). Tighten CSP to `default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'`.

- [ ] **Step 5: Update `SPEC.md` `§11`–`§16` and `§18`–`§20` (Lifecycle, Seeding, Testing, Instances, Editions, New Term, Threat Model)**

Edit `SPEC.md` so:
- `§11`, `§12`, `§15`, `§16`, `§19`: Replace per-org GitHub repos, `librecanon.yml` engine pins, `workers/dispatch`, and `seed_repo.py` with single-Worker + single-D1 instance setup (3 steps: `wrangler d1 create` + schema, Worker secrets + initial admin fingerprint, `wrangler deploy`, then `Admin` web UI for importing adopted texts/config, seeding YAML with multi-document + `parent` support, starting a new term, and 1-click `GET /api/admin/export` / `POST /api/admin/restore` portable `.json` archives).
- `§18`: Editions freeze into D1 `editions` (`Draft N`, `Final`, `Supplement N`), rendered in-app with browser print-to-PDF and included in portable `.json` / `.zip` cycle archives (no `editions.yml` GitHub Actions tag workflow needed).
- `§13` & `§20`: Update acceptance criteria and the durable security/privacy threat model for the D1 architecture — updating the trust-boundary table (Browser → Access → Worker → D1; Admin export/restore boundary refusing admin self-lockout and validating schema/hashes; `expectedRev` concurrency lock; `redacted` server-side name stripping) and removing obsolete GitHub-token/App/Action accepted-risk bullets.

- [ ] **Step 6: Verify `SPEC.md` cleanliness**

Run:
```bash
rg -n "pull_request_target|personal-token|GITHUB_APP|workers/dispatch|<!-- by:|<!-- proposal|<!-- status|HANDOFF\.md|api\.github\.com" SPEC.md || echo "CLEAN"
```
Expected: `CLEAN` (zero leftover obsolete architecture references).

---

### Task 2: Update `CLAUDE.md`, `docs/design/DESIGN.md`, and `docs/publishing.md`

**Files:**
- Modify: `CLAUDE.md` (git-ignored)
- Modify: `docs/design/DESIGN.md`
- Modify: `docs/publishing.md`
- Delete: `docs/superpowers/plans/2026-11-15-session-recovery.md`
- Delete: `docs/superpowers/plans/2026-11-15-slice-4-observable-comments.md`

**Interfaces:**
- Consumes: Updated `SPEC.md` from Task 1 and `docs/superpowers/specs/2026-11-15-d1-datastore-design.md`
- Produces: Synchronized developer, design, and publishing docs with zero `HANDOFF.md` or PAT references.

- [ ] **Step 1: Rewrite `CLAUDE.md` for D1 architecture, GitHub Issues workflow, and technical traps**

Update `CLAUDE.md` to state:
- Proposals, revisions, comments, statuses, members, adopted texts, and editions live in **Cloudflare D1** (`env.DB`) behind the single Cloudflare Worker (`app/worker`); static demo/test builds can still load `data/snapshot.json`.
- Active backlog and slices live in **GitHub Issues** (`gh issue list` / `issue://<N>`), not `HANDOFF.md`.
- Updated constraints: no raw emails in D1/backups/logs; no tokens/secrets logged or rendered; no raw HTML (`Markdown.svelte` only); `app/src/core/` stays framework-neutral TypeScript with zero Svelte imports; token-only CSS (`tokens.css` / `ui.css`).
- Preserve a concise `## Traps` section carrying forward the 6 enduring traps from `HANDOFF.md`: (1) `ui.css` shared classes affect every screen; (2) Svelte `{@const x = $store}` does not subscribe — use `$derived($store)`; (3) `npm run typecheck | tail` masks exit codes without `pipefail`; (4) kill `vite preview` before Playwright and always `npm --prefix app run build` before `e2e`; (5) keep CSP synchronized across `app/index.html`, `SPEC.md` §10, and `SPEC.md` §20; (6) browser storage keys use `librecanon/*`.

- [ ] **Step 2: Update `docs/design/DESIGN.md` and `docs/publishing.md`**

Edit `docs/design/DESIGN.md`:
- Line 5: Replace `HANDOFF.md records what is built and verified` with `GitHub Issues track active work`.
- Lines 53–56: Say `Never render raw HTML from proposal bodies or comments` and remove the `personal-token` `https://api.github.com` CSP exception.
- Line 142 & line 493: Replace `broker Slice C (HANDOFF.md)` / `current branch` with `SPEC.md §5` / `current revision`.
- Lines 560–573: Delete the `Join transition` and `Join #/<set>/join` paragraphs completely; expand `Admin #/<set>/admin` to describe Members & sign-in list check, Adopted document & config import, Seed YAML import, New term, and Backup export / restore (`.json`).
- Lines 646–666: Replace `HANDOFF.md` slice-tracking references with GitHub Issues and remove `Join` from slice 9 (`9. Admin and sign-in`).

Check `docs/publishing.md` for any Git branch/PR wording and keep storage-neutral.

- [ ] **Step 3: Delete superseded pre-D1 plan files**

Run:
```bash
rm -f docs/superpowers/plans/2026-11-15-session-recovery.md docs/superpowers/plans/2026-11-15-slice-4-observable-comments.md
```

- [ ] **Step 4: Verify zero obsolete references across `CLAUDE.md`, `DESIGN.md`, and `publishing.md`**

Run:
```bash
rg -n "HANDOFF\.md|personal-token|api\.github\.com" CLAUDE.md docs/design/DESIGN.md docs/publishing.md || echo "CLEAN"
```
Expected: `CLEAN`.

---

### Task 3: Create GitHub Labels & Milestones on `LPOregon/librecanon`

**Files:**
- External: GitHub repository `LPOregon/librecanon` metadata (labels & milestones via `gh`)

**Interfaces:**
- Consumes: Clean empty issue/milestone tracker on `LPOregon/librecanon`
- Produces: 6 domain labels and 5 ordered milestones (`M2a`, `M2b`, `M3`, `M4`, `M5`) consumed by Task 4.

- [ ] **Step 1: Create domain labels idempotently**

Run:
```bash
gh label create "arch:d1" --color "1d76db" --description "Cloudflare D1 datastore & Worker API cutover" --force
gh label create "core" --color "0e8a16" --description "Framework-neutral core merge/compute/redline logic" --force
gh label create "ui" --color "fbca04" --description "Svelte screens, components, CSS tokens, and DESIGN.md compliance" --force
gh label create "security" --color "b60205" --description "Auth, privacy, locking, or rendering boundary (SPEC §20)" --force
gh label create "cleanup" --color "5319e7" --description "Dead-code deletion and tooling hygiene" --force
gh label create "testing" --color "006b75" --description "Vitest, Python parity, or Playwright E2E coverage" --force
```
Expected: All 6 labels created/updated with exit code 0.

- [ ] **Step 2: Create the 5 ordered milestones**

Run:
```bash
gh api repos/LPOregon/librecanon/milestones -f title="M2a: D1 Datastore & GitHub Deletion" -f description="Replace GitHub PR/branch/PAT plumbing with Cloudflare D1, Admin export/restore, and surviving review bug fixes"
gh api repos/LPOregon/librecanon/milestones -f title="M2b: Authoring, Locks & UI Polish" -f description="C2/C3 decision & consideration UI/locks, coordinated multi-doc authoring, minority reports, and UI slices 10a-10c/Finish"
gh api repos/LPOregon/librecanon/milestones -f title="M3: Editions & In-App Help" -f description="Published Draft/Final/Supplement editions (Report, Notice, optional Composite), Interim Record zip, and '?' in-app help"
gh api repos/LPOregon/librecanon/milestones -f title="M4: New Term & Cycle Archive" -f description="Post-convention official text adoption, carry-forward/close workflow, role reset, and cycle archive"
gh api repos/LPOregon/librecanon/milestones -f title="M5: 1.0 Release & Docs Videos" -f description="Scripted Cloudflare setup, LPO fixture separation, Playwright captioned task videos, and 1.0 release"
```

- [ ] **Step 3: Verify labels and milestones**

Run:
```bash
gh label list && gh api repos/LPOregon/librecanon/milestones --jq '.[] | "\(.number): \(.title)"'
```
Expected: All 6 custom labels and 5 milestones listed.

---

### Task 4: Populate Self-Contained GitHub Issues for All Surviving Work

**Files:**
- External: GitHub Issues on `LPOregon/librecanon` via `gh issue create`

**Interfaces:**
- Consumes: Milestones & labels from Task 3, `docs/superpowers/specs/2026-11-15-d1-datastore-design.md`, `docs/reviews/2026-11-15-repository-review.md`, and surviving non-PAT items from `HANDOFF.md`.
- Produces: 16 complete, self-contained GitHub Issues covering 100% of remaining work so `HANDOFF.md` can be deleted without losing a single requirement.

- [ ] **Step 1: Create `M2a` issues (D1 backend, code deletion, Admin export/restore, and surviving review fixes)**

Create the following 6 issues under milestone `"M2a: D1 Datastore & GitHub Deletion"` (each body citing the exact files, invariants, and test cases from `docs/superpowers/specs/2026-11-15-d1-datastore-design.md` and `docs/reviews/2026-11-15-repository-review.md`):
1. **`D1 schema, migrations, and snapshot assembler`** (`arch:d1,core,testing`) — `app/worker/schema.sql`, D1 query/assembly layer producing `Snapshot` (with `redacted` name-stripping and `caches.default` public/redacted caching keyed by `data_version`), updated `Snapshot` TS types in `core/snapshot.ts`.
2. **`D1 member & chair write endpoints + revision/lock enforcement`** (`arch:d1,security,testing`) — `/api/propose` (atomic working letters + `<parent>.a<N>`, multi-doc `changes_json`, `baseSha` check), `/api/proposal/<n>/{edit,rebase,fold,withdraw}` (`expectedRev` `409` guard, `draft`/`considering`/`decided` lock enforcement, withdrawn-parent cascade to open children), `/api/comment` (separate `quote` & `body`), `/api/status` (`bound_rev` binding, `consider` / `return_to_drafting`, `reconsiders`, `roll`), and hardened `isSafeName` (`\u2028`/`\u2029`).
3. **`D1 Admin endpoints: set/bylaws import, YAML seed, Access sync, and 1-click JSON export/restore`** (`arch:d1,security,testing`) — `/api/members` (D1 + Cloudflare Access policy add/remove/guarded-tidy), `/api/admin/import-set`, `/api/admin/seed` (atomic batch supporting multi-document proposals and `parent`), `/api/admin/export` & `/api/admin/restore` (`librecanon-backup-v1` with schema/hash check and admin self-lockout refusal).
4. **`Delete legacy GitHub PR/App/PAT/dispatch code & wire Svelte screens to D1 API`** (`arch:d1,cleanup,ui,testing`) — Delete `Join.svelte`, `core/access.ts`, `core/api.ts`, `core/edit/save.ts`, `core/read.ts`, `core/harness.ts`, `core/marker.ts`, `core/statusRecord.ts`, `worker/githubApp.ts`, `workers/dispatch`, `tools/{create_github_app,seed_repo,exercise_sandbox,compare_snapshots}.py`, `scripts/build-snapshot.ts`, and `state.ts` Slice 4 overlays; tighten `app/index.html` CSP to `connect-src 'self'`; wire `Editor.svelte`, `Proposal.svelte`, and `Admin.svelte` (including Export/Restore buttons) to `/api/*`; run Playwright E2E against local Worker+D1.
5. **`Fix surviving core/Combine bugs: proposal-scoped blanks, conflict exports, and spanning ProcBadge`** (`core,ui,testing`) — Review §§3.1–3.3 & §3.5: `(proposalId, blankName)` scoping in `Combine.svelte` + `Object.hasOwn` in `core/redline.ts:19` + `Object.create(null)` in `core/route.ts:43`; disable clean Markdown/plain-text exports when `nConflicts > 0`; scan `[i1, i2)` in `core/compute.ts:24` `articlesTouched`; keep committed `Notice` output free of interactive URL blank picks; drop unused `_base` in `groupHunks` and harden `isExternalHref` (`//`, `/\`, `\\`).
6. **`Fix surviving UI & Python tool nits`** (`ui,cleanup,testing`) — Review §3.4 & §4.8: reset `Proposal.svelte` status-sheet fields on open; relative `<time title=...>` on comments (`DESIGN.md` §7); quote `--title`/`--source`/`--adopted` scalars in `tools/bylaws2md.py`; add PEP 723 `pyyaml` header to `tools/test_config.py` and `with open` in `tools/build_snapshot_local.py`.

- [ ] **Step 2: Create `M2b` issues (UI polish slices `10a`–`10c`/`Finish` & parliamentary authoring/decision UI)**

Create the following 5 issues under milestone `"M2b: Authoring, Locks & UI Polish"` (preserving every surviving detail from `HANDOFF.md:301-453`):
7. **`UI Slice 10a: chrome, citations, TOC disclosures, theme switch, and mobile viewport fixes`** (`ui,core,testing`) — All surviving items from former Slice `10a` (desktop `.set-name`/`a.meta` underlines, `kind: Bylaws` on LPO config, reactive `document.title`, `Theme` switch via `dataset.theme` + `localStorage["librecanon/theme"]`, `#id` links & `"Read in context"` tray CTA on `Proposals`, layer-scoped `.is-primary`, `Text` `<details>` TOC, `(p)`/`(n)` jumper hints, `articleToken()` preserving `"Rule 8"` + `"Art. VII §4"` short citations, disabled `Select package` when `0` apply, plain soft-conflict wording & reversible `Swap order`, single-doc `ProcBadge` dedupe, `<48rem` floating-button clearance, touch `selectionchange` on `EditPopover`, clear `Proposals.svelte` warnings).
8. **`UI Slice 10b: inline conflict diffs, Proposal heading context, and blank picker legibility`** (`ui,core,testing`) — Inline `<del>`/`<ins>` diffs per `.conflict` side against base, no double gutter bar on conflict-only hunks, `##`/`###` heading context above `Proposal` `changes-only` hunks, omit self-attribution & duplicate `Blanks` list on `Proposal`, human placeholder on margin blank `<select>` (`DESIGN.md` §7), and persistent `.meta` what-if disclaimer on `Combined`.
9. **`UI Slice 10c: data-line range addressing, flowing paragraphs, discoverable & multi-doc Editor`** (`ui,core,testing`) — 0-based `data-line` sentence spans + `[startLine, endLine]` selection ranges across `Text`/`Combined`/`Proposal`, flowing `<p>` paragraphs across consecutive sentences, **New proposal** toolbar button with document/section chooser (including adding a new section/plank), **Add another change** coordinated multi-document editor & grouped preview, progressive `<details>` disclosure on optional sections/blanks, and scoped draft storage.
10. **`Decision & consideration UI: C2 exact-wording views, C3 locks, quorum guidance, minority reports, and report order`** (`ui,core,security,testing`) — UI controls and displays for `Mark under consideration` / `Return to drafting`, `"Record the committee's decision"` (`without_objection`, `as_amended`, `reconsiders`, `roll` call roster, `"View decided wording"` from `bound_rev`), configured `committee_rules` recommendation/quorum guidance, `minority_report` filing/signing, `condition` & `origin` display, chair `Set report order`, and `Proposals` conflict counts/indicators.
11. **`UI Slice 10 Finish: print stylesheet audit, legacy token cleanup, and bundle-size verification`** (`ui,cleanup,testing`) — Paper-size `@media print` verification, delete legacy token aliases and `button:not([class])`, full screen sweep against `DESIGN.md` §11 (`390`/`820`/`1440` light & dark), and record gzipped JS/CSS sizes in `SPEC.md` §2.

- [ ] **Step 3: Create `M3`, `M4`, and `M5` issues**

Create the remaining 5 milestone issues:
12. **`Interim record browser zip download`** (`M3`, `core,ui,testing`) — Browser-built `.zip` (`report.md`, `snapshot.json`, `manifest.json` with SHA-256 hashes and bound revision IDs) from `Reports` and `Export`.
13. **`Published Editions (Draft, Final, Supplement), Report/Notice/Composite views, and edition diff`** (`M3`, `arch:d1,ui,testing`) — `POST /api/editions` & `#/<set>/reports` screen: front-matter editor, `Draft N` / `Final` / `Supplement N` publication (including optional Composite or recorded omission reason per `docs/publishing.md`), print-to-PDF headers/footers, Interactions appendix & cross-reference warnings, automatic edition changelog, and side-by-side edition compare.
14. **`In-app '?' contextual task help`** (`M3`, `ui,cleanup`) — Bundle task help Markdown (`docs/publishing.md` + member/chair/admin task guides stating in-app vs. out-of-band meeting actions) and render inside the app via `Markdown.svelte` from a shell `?` control.
15. **`New term workflow & cycle archive`** (`M4`, `arch:d1,ui,testing`) — `Admin › New term` guided flow (`SPEC.md` §11, §19): adopt new official document text, carry forward (rebasing onto new base, flagging `empty` items) or close proposals, build downloadable cycle archive `.zip`, clear set roles, update cycle/convention/rules, and assign new chair.
16. **`1.0 release: scripted Cloudflare setup, public fixture split, scale check, and Playwright docs videos`** (`M5`, `arch:d1,cleanup,testing`) — Scripted 3-step `tools/setup_instance.py` + `SETUP.md` handover guide, 60-page / 200-proposal `<2s` performance benchmark, move LPO seed data out of public engine repo, captioned `docs/videos/*.spec.ts` clips, and `1.0.0` release check on a fresh test instance.

- [ ] **Step 4: Verify all 16 issues and milestone assignments**

Run:
```bash
gh issue list --limit 30 --json number,title,milestone,labels --jq '.[] | "#\(.number) [\(.milestone.title)] \(.title)"'
```
Expected: All 16 issues listed in order with milestones and labels populated.

---

### Task 5: Delete `HANDOFF.md` & Verify Repository Integrity

**Files:**
- Delete: `HANDOFF.md`

**Interfaces:**
- Consumes: Updated docs from Tasks 1–2 and verified GitHub Issues #1–#16 from Task 4
- Produces: Clean repository with zero `HANDOFF.md` file or dangling references, green offline tests and build.

- [ ] **Step 1: Remove `HANDOFF.md`**

Run:
```bash
rm HANDOFF.md
```

- [ ] **Step 2: Verify zero remaining `HANDOFF.md` references in active docs**

Run:
```bash
rg -n "HANDOFF\.md" SPEC.md CLAUDE.md docs/design/DESIGN.md docs/publishing.md || echo "NO_DANGLING_HANDOFF_REFS"
```
Expected: `NO_DANGLING_HANDOFF_REFS` (historical review notes in `docs/reviews/` may still mention it as historical context).

- [ ] **Step 3: Run offline Python, TypeScript, Vitest, and Svelte production build checks**

Run:
```bash
uv run tools/test_merge.py
npm --prefix app run typecheck
npm --prefix app test
npm --prefix app run build
```
Expected: `test_merge.py` 12/12 PASS; `typecheck` exit 0; `npm --prefix app test` 31/31 files (467/467 tests) PASS; `npm --prefix app run build` exit 0.

- [ ] **Step 4: Inspect `git status` and present diff summary to operator**

Run:
```bash
git status --short
```
Expected: Only documentation additions/updates (`SPEC.md`, `docs/design/DESIGN.md`, `docs/publishing.md`, `docs/reviews/*`, `docs/superpowers/specs/2026-11-15-d1-datastore-design.md`, `docs/superpowers/plans/*`) and `D HANDOFF.md` — zero runtime code changes.
