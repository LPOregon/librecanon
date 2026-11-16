# Cloudflare D1 Datastore, Docs Overhaul & Issue-Driven Workflow — Design Spec

- **Date:** 2026-11-15
- **Status:** Draft for operator review
- **Supersedes:** GitHub-PR / branch / issue-comment / label datastore, `personal-token` & Admin-PAT browser modes, per-organization GitHub data repositories, `workers/dispatch` cron Worker, and planning inside `HANDOFF.md`.

---

## 1. Purpose & Goals

LibreCanon originally stored proposals, amendments, comments, statuses, and member rosters inside GitHub branches, Pull Requests, labels, and HTML-comment markers so it could run without a server. Once committee sign-in moved to Cloudflare Access and a Cloudflare Worker (`SPEC.md` §10, §20), keeping GitHub PRs as the live database created non-atomic multi-step saves, fragile string/marker parsing, 30–60 second snapshot rebuild delays, per-organization GitHub repo/App setup overhead, and browser token management.

This design makes **Cloudflare D1** (SQLite on the `$0/month` Workers Free plan: 5M rows read/day, 100K rows written/day, 5 GB storage, hard-capped at `$0`) the **sole runtime datastore** for a LibreCanon instance:

1. **Zero GitHub dependency for organizations:** GitHub hosts only the open-source LibreCanon software repository (`LPOregon/librecanon`). Organizations running LibreCanon need only a free Cloudflare account (one Worker + one D1 database + Cloudflare Access).
2. **Zero GitHub tokens in the browser or Worker:** Every signed-in action — commenter, member, chair, and instance admin — authenticates exclusively via Cloudflare Access email login (`Cf-Access-Jwt-Assertion`).
3. **Instant, all-or-nothing saves:** Proposals (single- or multi-document), revisions, comments, status changes, C2/C3 wording locks, member/Access sync, and published editions execute as atomic D1 SQL transactions with immediate read-after-write consistency.
4. **Portable 1-click backups:** An `Admin` export downloads the entire instance database as a single versioned `.json` archive file (and `Admin` restore/import loads one), providing off-Cloudflare durability and operator handover without background cron jobs or GitHub Apps.
5. **Preserve the core workbench & static archive compatibility:** The sentence-per-line merge, diff, blank-line, and rebase engine (`app/src/core/merge/*` + `tools/check_seed.py` reference fixtures), Svelte 5 screens, `Redline`, AST `Markdown`, and CSS design tokens stay intact. `/api/snapshot` serves the existing `Snapshot` JSON contract, and static demo/published-archive builds continue to work from a static `snapshot.json` file.
6. **Docs & workflow cleanup first:** Before changing application code, update `SPEC.md`, `CLAUDE.md`, `docs/design/DESIGN.md`, and `docs/publishing.md` to reflect this architecture, migrate all remaining live work out of `HANDOFF.md` into **GitHub Issues** on `LPOregon/librecanon`, and retire `HANDOFF.md` as a planning backlog.

---

## 2. Decomposition & Execution Order

Because this change touches documentation authorities, storage plumbing, and UI workflows, work is split into **three sequential sub-projects** (each with its own implementation plan):

1. **Sub-project 1 — Working-Docs Cutover & GitHub Issues Migration (no runtime code changes):**
   - Rewrite the storage, auth, setup, lifecycle, security, and testing sections of `SPEC.md`, `CLAUDE.md`, `docs/design/DESIGN.md`, and `docs/publishing.md` for the D1-only model.
   - Create structured, labeled GitHub Issues (grouped by milestone) on `LPOregon/librecanon` for all surviving work: D1 backend & code deletion, Worker authoring/Admin/locks, the 5 architecture-independent bug fixes from `docs/reviews/2026-11-15-repository-review.md`, surviving non-PAT UI polish (`10a`–`10c` & `10` Finish), Editions (`M3`), New Term (`M4`), and `1.0`.
   - Replace the 525-line `HANDOFF.md` with `CLAUDE.md` traps + GitHub Issues (deleting `HANDOFF.md` once migrated).
2. **Sub-project 2 — D1 Backend, Code Deletion & Admin/Authoring Cutover:**
   - Add D1 schema + migrations, rewrite `app/worker` routes against D1, add edge-cached `GET /api/snapshot`, wire `Editor`, `Proposal`, and `Admin` (including 1-click JSON export/restore, bylaws/config import, and member/Access sync) to `/api/*`, and delete all GitHub REST/GraphQL/App/PAT/dispatch code (~2,500+ LOC removed).
   - Fold in the 5 surviving architecture-independent bug fixes from the repository review (§7).
3. **Sub-project 3 — Remaining Feature & Polish Issues:**
   - Work through the GitHub Issues created in Sub-project 1: C2/C3 decision & formal-consideration UI controls, surviving UI slices `10a`–`10c`, published Editions (`M3`), New Term (`M4`), and in-app help.

---

## 3. Data Model (Cloudflare D1 SQLite)

One D1 database (`env.DB`) per deployed LibreCanon instance holds ten tables (`STRICT`, `FOREIGN KEY` enforcement enabled):

### 3.1 `instance_settings` (singleton row `id = 1`)
| Column | Type | Purpose |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY CHECK (id = 1)` | Singleton guard |
| `visibility` | `TEXT NOT NULL DEFAULT 'private'` | `'private'`, `'public'`, or `'redacted'` |
| `easter_eggs` | `INTEGER NOT NULL DEFAULT 1` | `1` or `0` |
| `organization_json` | `TEXT` | Optional `{ name, short, url }` |
| `branding_json` | `TEXT` | Optional `{ title, accent, logo }` |
| `minority_report_json` | `TEXT NOT NULL DEFAULT '{"allowed":true,"minSigners":1,"basis":"RONR"}'` | Instance minority-report rule (`allowed`, `minSigners`, `basis`) |
| `data_version` | `INTEGER NOT NULL DEFAULT 1` | Incremented on every write; keys `/api/snapshot` cache & `ETag` |
| `updated_at` | `TEXT NOT NULL` | ISO-8601 UTC timestamp |

### 3.2 `sets` & `documents`
- **`sets`:** `id TEXT PRIMARY KEY` (e.g. `'lpo'`), `sort_order INTEGER NOT NULL`, `config_json TEXT NOT NULL` (validated v2 set config: `name`, `cycle`, `statuses` with `decided` booleans, `template` sections, `quorum`/voting guidance, `report_order`, `minority_reports`), `updated_at TEXT NOT NULL`.
- **`documents`:** `(set_id TEXT, id TEXT, PRIMARY KEY (set_id, id))`, `sort_order INTEGER NOT NULL`, `title TEXT NOT NULL`, `kind TEXT`, `source TEXT`, `adopted TEXT`, `amendment_rules_json TEXT NOT NULL`, `default_rule_json TEXT`, `text TEXT NOT NULL` (adopted canonical Markdown, one sentence per line), `sha TEXT NOT NULL` (SHA-256 hex of `text`, replacing Git blob SHA for edit/rebase base checks).

### 3.3 `members` & `member_roles`
- **`members`:** `fingerprint TEXT PRIMARY KEY` (64-char hex HMAC-SHA-256 of normalized email under `env.FINGERPRINT_KEY` — **raw email is never stored in D1**), `name TEXT NOT NULL` (validated by hardened `isSafeName` rejecting `<`, `>`, control chars, and `\u2028`/`\u2029`), `admin INTEGER NOT NULL DEFAULT 0`, `created_at TEXT NOT NULL`.
- **`member_roles`:** `(fingerprint TEXT, set_id TEXT, PRIMARY KEY (fingerprint, set_id))`, `role TEXT NOT NULL CHECK (role IN ('chair', 'member', 'alternate', 'nonvoting'))` (matching `app/src/core/members.ts` and `session.ts`).

### 3.4 `proposals` & `proposal_revisions`
- **`proposals`:**
  - `(set_id TEXT, id TEXT, PRIMARY KEY (set_id, id))` — `id` is permanent per `(set_id, cycle)` (`A`..`Z`, `AA`.. allocated atomically inside SQL for new proposals; `1a` / `<parent>.a<N>` for amendments; free-form preserved IDs such as `5-alt` on seed import).
  - `number INTEGER NOT NULL UNIQUE` — monotonic integer per instance for stable compact API routes.
  - `cycle TEXT NOT NULL`, `parent_id TEXT` (`FOREIGN KEY (set_id, parent_id)`), `proposer_fingerprint TEXT`, `proposer_name TEXT NOT NULL` (`'Seed import'` or attested member name).
  - `status_id TEXT NOT NULL`, `state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'withdrawn', 'cycle-closed', 'folded'))`, `lock_state TEXT NOT NULL DEFAULT 'draft' CHECK (lock_state IN ('draft', 'considering', 'decided'))`, `current_rev INTEGER NOT NULL`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`.
- **`proposal_revisions`:**
  - `(set_id TEXT, proposal_id TEXT, rev INTEGER, PRIMARY KEY (set_id, proposal_id, rev))` — append-only immutable revision log (`rev = 1, 2, ...`).
  - `editor_fingerprint TEXT`, `editor_name TEXT NOT NULL`, `reason TEXT NOT NULL` (`'create'`, `'edit'`, `'rebase'`, `'fold'`, `'seed'`), `title TEXT NOT NULL`, `sections_json TEXT NOT NULL`, `blanks_json TEXT NOT NULL`, `alternatives_json TEXT NOT NULL`, `report_number TEXT`, `minority_report_json TEXT`, `condition_text TEXT`, `origin_text TEXT`.
  - `changes_json TEXT NOT NULL` — array of `{ docId, baseSha, text }` across **one or more documents** (natively supporting coordinated multi-document proposals).
  - `created_at TEXT NOT NULL`.

### 3.5 `comments`, `status_events`, & `editions`
- **`comments`:** `id INTEGER PRIMARY KEY AUTOINCREMENT`, `set_id TEXT NOT NULL`, `proposal_id TEXT NOT NULL`, `author_fingerprint TEXT`, `author_name TEXT NOT NULL`, `quote TEXT` (nullable; stored verbatim with newlines intact), `body TEXT NOT NULL` (stored verbatim), `created_at TEXT NOT NULL`.
- **`status_events`:** `id INTEGER PRIMARY KEY AUTOINCREMENT`, `set_id TEXT NOT NULL`, `proposal_id TEXT NOT NULL`, `status_id TEXT NOT NULL`, `event_kind TEXT NOT NULL DEFAULT 'status'` (`'status'`, `'consider'`, `'return_to_drafting'`, `'withdraw'`, `'restore'`, `'fold'`, `'cycle-closed'`), `bound_rev INTEGER` (populated whenever `decided = true` or `event_kind = 'consider'`, permanently binding the exact `proposal_revisions.rev` across all affected documents and blanks), `recorder_fingerprint TEXT`, `recorder_name TEXT NOT NULL`, `recorded_date TEXT`, `note TEXT`, `ballot TEXT`, `tally_json TEXT`, `roll_json TEXT`, `without_objection INTEGER NOT NULL DEFAULT 0`, `as_amended INTEGER NOT NULL DEFAULT 0`, `reconsiders_event_id INTEGER`, `created_at TEXT NOT NULL`.
- **`editions`:** `(set_id TEXT, slug TEXT, PRIMARY KEY (set_id, slug))`, `title TEXT NOT NULL`, `designation TEXT NOT NULL CHECK (designation IN ('draft', 'final', 'supplement'))`, `published_by_name TEXT NOT NULL`, `published_at TEXT NOT NULL`, `snapshot_json TEXT NOT NULL` (frozen `SetSnap` + Report/Notice/optional Composite metadata and omission reason).

---

## 4. Architecture, API & Caching

### 4.1 Single Worker (`app/worker`)
One Cloudflare Worker serves static frontend assets (`env.ASSETS`) and `/api/*` against `env.DB` (D1):
- **Secrets (2–3 total):**
  - `FINGERPRINT_KEY`: HMAC-SHA-256 secret for member email hashing.
  - `CF_ACCESS_TOKEN` (plus `CF_ACCOUNT_ID`, `CF_ACCESS_APP_ID`, `POLICY_AUD`, `TEAM_DOMAIN`): for Access JWT verification and chair/admin Access sign-in list sync.
  - Zero GitHub secrets, zero PEM keys, zero installation tokens.

### 4.2 Endpoints
- **Reads:**
  - `GET /api/snapshot`: Builds the `Snapshot` JSON from D1 (deriving sentence edits and rebase status from `documents.text` vs. `proposal_revisions.changes_json` using the shared pure `core/merge` functions).
    - On `private` (or unset/unknown) visibility: requires valid Access JWT + current `members` lookup; returns `Cache-Control: private, no-store`.
    - On `public` or `redacted` visibility: open to anonymous viewers (Cloudflare Access policy bypasses `/api/snapshot`, `/api/editions/*`, and `/api/version` or scopes Access only to `/api/whoami`, `/api/session`, `/api/admin/*`, and write routes so anonymous viewers are never redirected to login); `redacted` strips structured identity fields (`proposer`, `comments[].by`, `statusHistory[].by`, `minorityReport.signers`, `roll` voter names) before serialization; cached in Cloudflare's edge `caches.default` keyed by `(visibility, data_version)` so public readers consume **zero D1 row reads** between edits.
  - `GET /api/editions/<set>/<slug>`: Serves frozen published editions under the same visibility and edge-cache rules.
  - `GET /api/version`: Returns `{ engine, formats }` with `Cache-Control: no-store` for stale-tab reload/migration detection (`data/version.json` fallback on static demo builds).
  - `GET /api/whoami` & `GET /api/session`: Unchanged caller identity & role projection for in-place sign-in (`push`-to-`main` GitHub Actions `wrangler deploy` using `CLOUDFLARE_API_TOKEN` remains supported for deploying the Worker).
- **Member / Chair Writes (POST/PUT/DELETE JSON with exact same-origin `Origin` check):**
  - `POST /api/propose`: Creates single- or multi-document proposal or amendment in one `db.batch(...)` transaction; verifies each `baseSha` matches current base (`409` on mismatch); allocates next working letter (`A`, `B`, ...) or `<parent>.a<N>` atomically in SQL.
  - `POST /api/proposal/<number>/edit`: Appends `rev + 1` if `expectedRev === current_rev` (`409` on stale tab) and `lock_state === 'draft'` (`409` if `considering` or `decided`). Only author fingerprint (or chair where specified) may edit.
  - `POST /api/proposal/<number>/rebase`: Updates proposal to current adopted/parent `sha` as a new `proposal_revisions` entry when `lock_state === 'draft'`.
  - `POST /api/proposal/<number>/fold`: Folds an eligible amendment into its parent proposal (`parent_id IS NOT NULL`, never adopted text!) as a new parent revision while preserving prior bound revisions.
  - `POST /api/proposal/<number>/withdraw`: Author or chair marks withdrawn (and cascades or blocks open children per §7.5 policy), refused when `lock_state !== 'draft'`.
  - `POST /api/comment`: Appends comment with verbatim `quote` and `body`.
  - `POST /api/status`: Validates role + status rules; binds `bound_rev = current_rev` on `consider` or `decided: true`; enforces `Return to drafting` / reconsideration rules (`C2`/`C3`).
  - `POST /api/editions`: Chair freezes and stores a named Interim / Convention Report edition.
- **Chair / Admin Endpoints:**
  - `POST /api/members` (add/remove/role update + Cloudflare Access policy sync using existing guarded-tidy ordering: add = Access then D1; remove = D1 then Access; refuses self-removal and >50% mass removal without explicit confirmation).
  - `POST /api/admin/import-set`: Admin uploads/updates `config.yml` and adopted `texts/*.md` (validating v2 schema and sentence/blank-line invariants).
  - `POST /api/admin/seed`: Admin imports a YAML seed batch in one atomic D1 transaction (rejecting any validation error before writing).
  - `POST /api/admin/new-term`: Admin adopts selected convention outcomes as the new canonical `documents` for the next cycle after archiving the finished term's edition.
  - `GET /api/admin/export`: Streams a complete, self-contained versioned JSON backup (`{ format: "librecanon-backup-v1", exportedAt, instanceSettings, sets, documents, members, memberRoles, proposals, proposalRevisions, comments, statusEvents, editions }`) as a downloadable `.json` file (`Cache-Control: private, no-store`).
  - `POST /api/admin/restore`: Admin uploads a backup `.json` file; validates schema, hashes, and foreign keys completely in memory, ensures the calling admin's fingerprint remains an admin (preventing accidental lockout), and replaces instance state atomically in one `db.batch(...)`.

---

## 5. Error Handling, Security & Privacy Invariants

1. **No raw emails stored:** `members` stores only the 64-char HMAC-SHA-256 `fingerprint` under `FINGERPRINT_KEY`. Backup `.json` files likewise contain fingerprints, never email addresses (a backup restores cleanly to any instance carrying the same `FINGERPRINT_KEY`, or prompts re-entry of emails if re-keyed).
2. **Stale-tab & concurrency protection (`409`):** Every proposal edit, rebase, fold, status lock, and config update checks `expectedRev` / `expectedSha` inside the SQL `UPDATE ... WHERE current_rev = ?` guard. If `changes === 0`, the transaction aborts with `409` and the client retains the user's unsaved wording in full.
3. **Wording locks (`C2`/`C3`):** Once `lock_state` is `'considering'` or `'decided'`, `edit`, `rebase`, and `withdraw` fail closed at the Worker (`409`). Historical voted wording is always reconstructable from `proposal_revisions` at `status_events.bound_rev`.
4. **No raw HTML & token-only CSS:** `Markdown.svelte` remains the sole Markdown renderer (escaped AST, `isSafeHref` with off-origin `//` / `/\` / `\\` hardening); CSP in `app/index.html` removes `https://api.github.com` from `connect-src` (`connect-src 'self'` only!).
5. **Private asset removal:** Because live snapshots come from `/api/snapshot` (authenticated in Worker code), no private committee records are written into static `dist/data/*` files on deployed instances — eliminating the encoded `/data/%64ata` static-asset handoff surface completely.

---

## 6. Code Retained vs. Deleted

### Retained intact
- `app/src/core/merge/{merge,difflib,blank-lines,merge.test}.ts` & `tools/{check_seed,test_merge,build_snapshot_local,test_config,test_redact,bylaws2md,make_member,test_make_member}.py`, `fixtures/*`, `seed/*`, `texts/*` (engine test & static-demo fixtures).
- `app/src/core/{compute,outline,redline,select,route,format,markdown,accessJwt,members,session}.ts`.
- All Svelte screens (`App`, `Bylaws`, `Proposals`, `Combine`, `Proposal`, `Editor`, `EditPopover`, `Admin`, `NotFound`) and shared UI components/CSS (`Redline`, `Markdown`, `tokens.css`, `ui.css`, `fonts.css`, `design.html`).

### Deleted (~2,500+ LOC)
- Browser PAT & direct GitHub clients: `app/src/screens/Join.svelte`, `app/src/core/access.ts`, `app/src/core/access.test.ts`, `app/src/core/api.ts`, `app/src/core/api.test.ts`, `app/src/core/edit/save.ts`, `app/src/core/edit/save.test.ts`, `app/e2e/join.spec.ts`.
- GitHub PR/comment reader & App plumbing: `app/src/core/read.ts`, `app/src/core/read.test.ts`, `app/src/core/harness.ts`, `app/src/core/harness.test.ts`, `app/src/core/marker.ts`, `app/src/core/proposalRecord.ts` (keep only pure `nextLetter`/`nextAmendment`/`slugify` helpers moved to `core/ids.ts`), `app/src/core/statusRecord.ts`, `app/worker/githubApp.ts`, `app/worker/githubApp.test.ts`, `app/worker/private-data.test.ts`, `app/scripts/build-snapshot.ts`, `app/vite.script.config.ts`.
- Separate cron & GitHub repo scripts: `workers/dispatch/*`, `tools/create_github_app.py`, `tools/test_create_github_app.py`, `tools/seed_repo.py`, `tools/exercise_sandbox.py`, `tools/compare_snapshots.py`.
- `core/state.ts` Slice 4 receipt/readback/shared-refresh overlay reconciliation (replaced by direct state update from `/api/*` response).
- `HANDOFF.md` (retired once surviving items are opened as GitHub Issues in Sub-project 1).

---

## 7. Surviving Repository-Review Fixes Folded In

1. **Proposal-scoped blanks & safe lookups (`Combine.svelte`, `core/redline.ts`, `core/route.ts`):** Key blank definitions and picks by `(proposalId, blankName)` through provenance and rendering; use `Object.hasOwn(picks, name)` in `fillBlanks`; allocate `Object.create(null)` maps (rejecting `__proto__`/`constructor`/`prototype`) in `route.ts`.
2. **Disable clean exports during conflicts (`Combine.svelte`):** Disable Markdown download and plain-text copy buttons and guard handlers whenever `nConflicts > 0`.
3. **Spanning-edit article detection (`core/compute.ts`):** Inspect headings inside `[i1, i2)` in `articlesTouched` so multi-article edits trigger heightened `amendment_rules` (`ProcBadge`).
4. **UI & tooling cleanups:** Reset `Proposal.svelte` status-sheet fields on open; render relative comment `<time>` with full timestamp in `title`; quote `--title`/`--source`/`--adopted` YAML front-matter scalars in `tools/bylaws2md.py`; add missing PEP 723 `pyyaml` header to `tools/test_config.py` and `with open(...)` in `tools/build_snapshot_local.py`; drop unused `_base` parameter in `groupHunks`; harden `isExternalHref` in `core/markdown.ts` for `//` and backslash links.
5. **Explicit domain rules resolved for D1 implementation:**
   - **Withdrawn parents:** Withdrawing a parent proposal also marks its open un-adopted amendments withdrawn (reported clearly in the confirmation sheet: *"and its amendments go with it"*, matching `Proposal.svelte:520`'s existing copy!), and `closeSelection` excludes withdrawn ancestors as defense-in-depth.
   - **Committed `Notice` view:** `Notice` renders committed proposal text with raw `[[blank]]` placeholders and candidate lists only, ignoring interactive Combined URL picks (`cur.blanks`).

---

## 8. Testing & Verification Strategy

1. **Merge ground-truth parity:** `uv run tools/check_seed.py` and `tools/test_merge.py` remain unchanged and must stay 100% identical against `fixtures/`.
2. **Real SQLite D1 integration tests (offline, zero mocks for SQL):** Run Worker API tests against an actual local SQLite/Miniflare D1 instance in `vitest`, covering:
   - Role & visibility matrix (`private` unauthenticated `401` / non-member `403`, `public` open + cached, `redacted` zero structured names across proposals, comments, statuses, and roll calls).
   - Atomic working-letter (`A`, `B`, ...) and hyphenated amendment (`5-alt.a1` → `5-alt.a2`) allocation under concurrent requests.
   - Multi-document proposal create/edit, `409` stale `expectedRev` refusal preserving client draft, and `C2`/`C3` `considering`/`decided` lock enforcement + bound-revision historical view.
   - Full `GET /api/admin/export` → `POST /api/admin/restore` round-trip into a fresh empty D1 database producing an identical `/api/snapshot` output, plus admin self-lockout refusal.
3. **Playwright browser E2E:** Run the built Svelte app + local Worker/D1 together in Playwright (replacing `helpers.ts` fake GitHub REST mocks with the real local Worker/D1 backend!), exercising sign-in, proposing, multi-line quoted commenting, status/decision locks, conflict export disabling, and Admin seed/backup/restore.
