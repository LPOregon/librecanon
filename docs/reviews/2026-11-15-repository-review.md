# LibreCanon Whole-Repository Review — 2026-11-15

- **Baseline:** `ecd21c2679f300f9f78cae0c0d67a9932a8635f4` (tracked product source untouched)
- **Authorities:** `SPEC.md` (behavior & §20 threat model), `docs/design/DESIGN.md` (presentation), `HANDOFF.md` (built vs. planned M2–M5 status & Slice 10a–10c UI backlog)
- **Security audit bundle:** `~/security-audit-skill/bylaws/run-1` (`REPORT.md`, `NEEDS-VALIDATION.md`, `findings.json`, `coverage-ledger.json` — schema-validated across 19 deterministic units; `0` confirmed vulnerabilities, `3` `needs_validation`, `1` `rejected`).

---

## 1. Bottom Line & Offline Verification Baseline

**What is rock-solid right now (keep as-is):**
- **Merge, diff, blank-line & rebase core (`app/src/core/merge/*` vs. `tools/check_seed.py`):** Verified line-by-line and executed offline under `sandbox-exec` (`(deny network*)`). Both `lpo-2027` and `lp-national-2026` outputs are **byte-identical** to `fixtures/`, `tools/test_merge.py` passes (`12/12`), `npm --prefix app run typecheck` passes, `npm --prefix app test` passes (**31 files, 467 tests in 703 ms**), and `npm --prefix app run build` compiles all 260 modules cleanly.
- **Auth, crypto & rendering core:** RS256 Cloudflare Access JWT verification (`accessJwt.ts`), HMAC-SHA-256 `members.yml` role checks (`members.ts`), exact same-origin JSON POST checks (`broker.ts`), escaped AST Markdown rendering (`Markdown.svelte`, zero `{@html}`), design-token CSS discipline (`tokens.css`/`ui.css`), `main`-only CI checkout (`deploy.yml`), and fail-closed `redacted` deploy refusal (`deploy-config.mjs`) are all clean.

**The big strategic takeaway:**
Roughly **two-thirds of the defects found across the repo live in the GitHub-PR-as-database plumbing** (slugged branch ID parsing, non-atomic 4-step REST writes, HTML-comment/blockquote markers in issue comments, 44-subrequest live readbacks, mutable-`main` multi-fetch races, and client receipt/overlay reconciliation). **Do not fix those piecemeal.** Decide the storage/coordination architecture first (§2): either recommended architectural path **deletes 6 to 9 of the findings below outright** so you never spend a minute patching doomed code.

---

## 2. Architectural Decision First (Determines Which Findings Disappear)

### Why the current plumbing fights you
In M1 (`personal-token` mode), "no server, no database" required packing proposals, amendments, attribution, quotes, and statuses into GitHub branch names, PR bodies, labels, and issue comments. In M2, LibreCanon added a Cloudflare Worker + Cloudflare Access and removed GitHub accounts for committee members (`SPEC.md` §20: *"A server, after all"*). Keeping GitHub PRs/comments as the live CRUD backend behind that Worker now forces:
1. **Non-atomic 4-call writes** (`POST /git/refs` → `PUT /contents` → `POST /pulls` → `POST /labels`), creating orphan branches, partial-failure states, and non-atomic ID allocation.
2. **Structured fields smuggled inside strings:** `<prefix><id>-<slug>` branch names, `<!-- by: -->` markers, and raw `> ` quote lines inside Markdown bodies, plus batched GraphQL `lastEditedBy` tamper checks on every read.
3. **Cloudflare Free-plan 50-subrequest cliff:** `readProposal` budgets **44 GitHub subrequests** for one single-proposal read (`read.ts:35`), leaving ~6 subrequests for Access JWKS, `members.yml`, App token minting, and `proposal()` lookup.
4. **Async CI snapshot lag:** Requires client-side receipt/readback/shared-snapshot overlay state (`core/state.ts`) and exposes multi-file `main` reads to mid-flight commit skew.
5. **Upcoming M2/M3 features get much harder on GitHub REST:** C2/C3 revision-bound decision locks, multi-document coordinated proposals, fold/withdraw cascades, and save-freshness locks all want atomic transactions.

### Three `$0.00` Architectural Paths (All Run at Zero Cost on GitHub Free + Cloudflare Workers Free)

#### Path A (`$0/mo` — Maximum Simplification): Cloudflare Workers Free SQLite (D1 or SQLite Durable Object) + Git for canon & archives
- **Zero-dollar cost check:** Both **Cloudflare D1** and **SQLite-backed Durable Objects** are included at **`$0.00` on the Cloudflare Workers Free plan** ([Cloudflare pricing docs](https://developers.cloudflare.com/durable-objects/platform/pricing/)): **5,000,000 rows read/day**, **100,000 rows written/day**, and **5 GB total SQLite storage**, resetting daily at 00:00 UTC and **hard-capped at `$0`** (exceeding the free cap fails closed with an error rather than billing). A bylaws committee uses `<0.01%` of those limits.
- **Design:** Keep `texts/<set>/*.md` and `config.yml` in Git as canonical adopted text, plus tagged frozen published editions (`SPEC.md` §18) and periodic/on-publish JSON/Markdown archive commits to GitHub (`SPEC.md` §11 `git clone` succession). Move live proposals, edits, blank defs, comments, status/decision history, C2/C3 locks, and `members` into D1 or one SQLite Durable Object per instance.
- **Payoff:** Real ACID transactions for ID allocation, multi-document proposals, and C2/C3 decision locks; `<10 ms` strongly consistent reads with **zero** GitHub subrequests; **deletes ~1,500+ LOC** (`read.ts` GitHub REST/GraphQL reader, `harness.ts`/`marker.ts` comment markers, `state.ts` Slice 4 overlay reconciliation, `workers/dispatch` cron, `Admin.svelte` REST seeder, `create_github_app.py` if live CRUD App is retired, and `tools/build_snapshot_local.py`).
- **Tradeoff:** Adds a `d1 export` / Git-archive step to Cloudflare account succession (`SPEC.md` §11/§20), and live draft proposals are viewed in LibreCanon rather than GitHub's PR UI (matching broker mode, where members already have no GitHub accounts).

#### Path B (`$0/mo` — Zero Cloudflare Storage, Pure Git): Structural Git Cleanup
If you want **100% of live state inside `git clone` with zero Cloudflare storage bindings**, you have two `$0` choices:
- **Path B1 (Git state branch via atomic Git Trees/Commits CAS, no PR/Issue-Comment scraping):** Store proposals, comments, and statuses as typed JSON/YAML files on a `state` branch updated via Git's Data API (`POST /git/trees` → `POST /git/commits` → `PATCH /git/refs/heads/state` with expected `sha`). `PATCH /git/refs` is a native `$0` **atomic CAS transaction** (`422` on concurrent write), eliminating PR/comment/label multi-step races, `> ` quote regexes, `.split('-')` bugs, and GraphQL `lastEditedBy` checks while keeping zero databases.
- **Path B2 (Keep GitHub PRs, make 4 structural cuts before building C2/C3 or the Worker editor):**
1. **Slugless canonical branch refs (`refs/heads/<prefix><id>`, e.g. `proposal/2027/A`, `proposal/2027/5-alt.a1`):** PR title already holds the human title. Dropping `-<slug>` makes `POST /git/refs` an **atomic Git CAS lock** on the ID (`422` → retry next ID; zero `matching-refs` scan, zero race window, zero `.split('-')` truncation).
2. **Single JSON/YAML comment header (`<!-- librecanon-comment {"by":"...","quote":"..."} -->`):** Reader parses structured metadata solely from the header and never regex-strips `> ` lines from user Markdown bodies.
3. **Pin `mainSha` once per read + fetch via `GET /git/trees/<mainSha>?recursive=1`** and share one ancestry/base classifier across `readSnapshot` and `readProposal`.
4. **Single write/seed implementation & single TS snapshot builder:** Delete hand-rolled GitHub REST seeding in `Admin.svelte` (route through Worker/shared core) and consolidate local seed snapshot generation into TypeScript so `check_seed.py` remains only the compact merge-reference oracle.

### Triage Matrix: What to Fix vs. What Architecture Deletes

| Finding | Under **Path A** (D1 / SQLite DO + Git canon) | Under **Path B** (Tightened Git-PRs) |
|---|---|---|
| **§3.1** Blank namespace collision + `Object.hasOwn` / `__proto__` (`Combine.svelte`, `redline.ts`, `route.ts`) | **FIX** (client/core) | **FIX** (client/core) |
| **§3.2** Disable clean exports while `nConflicts > 0` (`Combine.svelte`) | **FIX** (client UI) | **FIX** (client UI) |
| **§3.3** `articlesTouched` spanning `[i1, i2)` for `ProcBadge` (`compute.ts`) | **FIX** (domain core) | **FIX** (domain core) |
| **§3.4** Small UI/importer nits (`Proposal.svelte` status sheet reset & `<time>`, `bylaws2md.py` YAML quoting) | **FIX** (client/CLI) | **FIX** (client/CLI) |
| **§3.5** Domain policy calls: withdrawn-parent closure (`select.ts`) & `Notice` blank picks (`Combine.svelte`) | **DECIDE & FIX** | **DECIDE & FIX** |
| **§4.1** Percent-encoded `/data/*` guard (`app/worker/index.ts`) | **OBSOLETE** if `/api/snapshot` replaces static `/data/*` (else 5-line fix) | **FIX** (5 lines in `index.ts`) |
| **§4.2** Worker `proposeNew` `5-alt.a1` truncation & concurrent duplicate IDs (`proposals.ts`) | **OBSOLETE — DO NOT FIX** (SQL unique ID replaces branch refs) | **REPLACED** by slugless `refs/heads/<prefix><id>` |
| **§4.3** Mutable `"main"` skew + full/targeted ancestry mismatch (`read.ts`) | **OBSOLETE — DO NOT FIX** (`read.ts` PR reader deleted) | **REPLACED** by pinned `mainSha` tree read + shared classifier |
| **§4.4** Comment multiline quote loss, body `> ` deletion & `isSafeName` U+2028/U+2029 (`harness.ts`, `marker.ts`) | **OBSOLETE — DO NOT FIX** (typed `quote`/`body` columns) | **REPLACED** by JSON comment header + 6-char `isSafeName` update |
| **§4.5** Retained `Admin.svelte` missing blob `sha`, unchecked `POST`s & multi-doc bug | **OBSOLETE — DO NOT FIX** (atomic `/api/admin/seed` replaces GitHub REST) | **REPLACED** by deleting inline `Admin.svelte` REST for shared helper |
| **§4.6** Sticky `awaiting-shared` when proposal leaves snapshot (`state.ts:101`) & `/401/` regex (`Proposal.svelte:142`) | **OBSOLETE — DO NOT FIX** (overlay layer & PAT token discard deleted) | **FIX** (2-line cleanup in `state.ts`; status code check) |
| **§4.7** `create_github_app.py` loopback state/owner check & `SPEC.md` 404 skip ambiguity | **OBSOLETE** if Worker drops GitHub App CRUD | **FIX** (~10 lines in `create_github_app.py`; clarify `SPEC.md`) |
| **§4.8** Python snapshot/test nits (`test_config.py` PEP 723, `compare_snapshots.py`, `build_snapshot_local.py`) | **OBSOLETE** if Python snapshot builder retired (keep `check_seed.py` + `test_merge.py` only) | **FIX** (4-line PEP 723 header + `with open` + `__main__` guard) |

---

## 3. Architecture-Independent Findings (Fix Regardless of Path)

These items live in framework-neutral merge/redline/selection logic, `Combine.svelte`, `Proposal.svelte`, or `bylaws2md.py` — **none** are wasted work under any backend redesign.

### 3.1 Blank choices collide across proposals sharing `[[X]]`, and `fillBlanks` / `parseQuery` traverse `Object.prototype`
- **Where:** `app/src/screens/Combine.svelte:92-106,155,293`, `app/src/core/redline.ts:17-20`, `app/src/core/route.ts:38-43`
- **Violates:** `SPEC.md` §4/§6 (`:156-159`, `:687`, `:939` — proposal-scoped blank declarations and `blank.<proposal>.<name>` URL picks).
- **Bug:**
  1. Two independent proposals can both validly declare `[[X]]`. `Combine.svelte:92-106` flattens definitions and picks with `Object.assign` by bare `name`, overwriting labels/candidates and substituting one value across all selected proposals and documents.
  2. `redline.ts:19` tests `name in picks` on a plain `{}`: any proposal text containing `[[toString]]` or `[[constructor]]` matches `Object.prototype` for all viewers (`picks["constructor"]` is a `Function`, which `String.prototype.replace` invokes). `route.ts:43` similarly writes `blanks[prop][name]` onto plain `{}` objects (`blank.__proto__.x=1`).
- **Fix:** Carry `(proposalId, blankName)` through segment provenance and blank pickers; replace `name in picks` with `Object.hasOwn(picks, name)`; use `Object.create(null)` (or reject `__proto__`/`constructor`/`prototype`) in `route.ts:43`.

### 3.2 Clean text exports remain enabled during unresolved conflicts
- **Where:** `app/src/screens/Combine.svelte:293,299-316,446-447,627-645`
- **Violates:** `SPEC.md` §6 (`:581-587` — clean Markdown download and plain-text copy disabled while conflicts remain).
- **Bug:** Export buttons (`:446-447`, `:642-645`) and `downloadMd`/`copyText` (`:299-316`) never check `nConflicts > 0`; exporting downloads/copies `"(conflict — resolve first)"` in place of each entire conflicted document.
- **Fix:** Add `disabled={nConflicts > 0}` on both buttons (desktop + mobile) and `if (nConflicts > 0) return;` in `downloadMd`/`copyText` (keep `Print` enabled for conflict redlines).

### 3.3 `articlesTouched` ignores edit end index `i2`, understating exceptional-procedure badges on spanning edits
- **Where:** `app/src/core/compute.ts:21-53` (compare `app/src/core/outline.ts:55-77`)
- **Violates:** `SPEC.md` §6 / `amendment_rules` strictest-rule matching (`ProcBadge`).
- **Bug:** `articlesTouched` inspects only `i1` (`for (const [i1] of edits)`). A replacement or deletion `[i1, i2)` spanning from an ordinary article into an article governed by heightened/exceptional amendment rules credits only the first article and understates the required adoption threshold.
- **Fix:** Scan `## ` / `### ` headings inside `[i1, i2)` in addition to the heading preceding `i1` (matching `outline.ts` `touchedHeadings`).

### 3.4 Small UI & `bylaws2md.py` cleanups (survive any backend)
1. **Set-status sheet stale state on reopen (`app/src/screens/Proposal.svelte:45-51,151-172,483-518`):** `stId/stNote/stDate/stBallot/stYes/stNo/stAbs` live on `Proposal.svelte` and are never reset on sheet open or submit; reopening shows the previous submission's values.
2. **Comment timestamp missing relative text & `title` (`app/src/screens/Proposal.svelte:353`, `app/src/core/format.ts:2-7`):** Renders absolute `fmtDate` only, without relative display or full timestamp in `title` (`DESIGN.md` §7).
3. **Adopted-text importer YAML front-matter quoting (`tools/bylaws2md.py:119-123`):** `--title`/`--source`/`--adopted` are interpolated unquoted into front matter (`: ` or quotes break YAML parsing); line `:41` has redundant `and line.strip()`.
4. **Dead parameter:** `app/src/core/redline.ts:29` `groupHunks(_base, segments)` — drop unused `_base`.

### 3.5 Two Domain Policy Clarifications (Decide Once, Applies to Any Architecture)
1. **Withdrawn ancestor reinsertion (`app/src/core/select.ts:27-47`, `Combine.svelte:84-89` vs. `SPEC.md:451-457`):** `dropWithdrawn` runs on explicit IDs before `closeSelection` re-inserts ancestors, so selecting an open amendment whose parent was withdrawn pulls the withdrawn parent back into `mergeIds`. Decide whether withdrawing a parent blocks/withdraws its un-rebased descendants or how inherited parent edits should behave.
2. **Published `Notice` view consuming interactive URL blank picks (`Combine.svelte:560,580` vs. `SPEC.md:980-983`):** Confirm whether committed `Notice` output should ignore illustrative URL picks (`cur.blanks`) and always display raw `[[blank]]` placeholders + candidate lists.

---

## 4. Git-PR / Current-Plumbing Findings (**Skip Completely Under Path A; Structural Replace Under Path B**)

> **Time-saver rule:** If you adopt **Path A** (D1 / SQLite DO for live proposals/comments/statuses), **skip §§4.2–4.8 completely** (and §4.1 if `/api/snapshot` replaces static `/data/*`). If you adopt **Path B** (keep GitHub PRs), address §§4.2–4.5 via the structural replacements in §2 rather than point-patching the current code.

### 4.1 Encoded `/data/*` path handoff to `ASSETS` _(Security `needs_validation` lead)_
- **Where:** `app/worker/index.ts:70-91`, `app/wrangler.toml:12-14`, `app/scripts/deploy-config.mjs:35`
- **Issue:** `new URL(request.url).pathname` resolves dot-segments but **preserves percent-encoding** (`/%64ata/snapshot.json`, `/data%2Fsnapshot.json`), so `path.startsWith("/data/")` misses and passes `request` to `env.ASSETS.fetch`.
- **If keeping static `/data/*`:** Decode `pathname` once (`decodeURIComponent`, returning `400` on malformed `%`), and gate/reject any decoded `/data/` spelling before `env.ASSETS.fetch`.

### 4.2 Worker `proposeNew` hyphenated-ID truncation (`#5-alt.a1`) & concurrent duplicate working letters
- **Where:** `app/worker/proposals.ts:398-436`, `app/src/core/proposalRecord.ts:94`, `app/src/screens/Proposal.svelte:27`
- **Issue:** `.split("-")[0]` truncates `<prefix>5-alt.a1-zzz` to `"5"`, letting a subsequent amendment with an earlier-sorting slug (`5-alt.a1-aaa`) reuse `5-alt.a1`. Separately, two simultaneous creators (`Zzz` then `Aaa`) can both pass `:434` (`names.length <= 1 || names[0] === branch`) and mint duplicate working letters (`#A`), breaking `Proposal.svelte:27` ID lookup. Also note `:439-476` cleans up branch refs on HTTP non-OK responses but not on rejected `fetch`/`.json()` exceptions.
- **Under Path B:** Switch branch names to slugless `refs/heads/<prefix><id>` (atomic `POST /git/refs` lock, zero `-` splitting, zero `matching-refs` race) and wrap post-ref steps in `try/catch` cleanup.

### 4.3 Mutable `"main"` skew and full-vs-targeted ancestry divergence in `read.ts`
- **Where:** `app/src/core/read.ts:215,226-230,374-377,388,462-474,532-539,597,610-625`
- **Issue:** Config/adopted-doc fetches and root `/compare/main...` calls resolve mutable `"main"` separately (allowing mixed-commit document sets or empty diffs when `main` advances mid-read), and `readSnapshot` emits broken-parent/off-base PRs as depth-0 proposals where `readProposal` rejects them.
- **Under Path B:** Resolve `main` SHA once per reader invocation (`GET /git/trees/<mainSha>?recursive=1`) and share one chain validator.

### 4.4 Comment multiline quote truncation, body blockquote deletion & `isSafeName` U+2028/U+2029
- **Where:** `app/src/core/harness.ts:178-187`, `app/src/core/marker.ts:4-9`
- **Issue:** `toComment` captures only the first `> ` line as `quote` and strips every `^> .+$` line from the entire comment body; `isSafeName` allows `\u2028`/`\u2029` line terminators that break single-line `<!-- by: (.*?) -->` matching.
- **Under Path B:** Move `{by, quote}` into a single JSON/YAML marker comment and add `\u2028\u2029` to `isSafeName`.

### 4.5 Retained `Admin.svelte` seeder bugs
- **Where:** `app/src/screens/Admin.svelte:107-118,128-133,148-174` (`tools/seed_repo.py:145-148` shares the branch-exists skip)
- **Issue:** `PUT /contents` omits the existing file's blob `sha` (guaranteed `422` on inherited docs, stranding the newly created branch which retry then skips as `"branch exists"`), ignores non-OK `POST /git/refs` and `POST /pulls` statuses, and silently applies multi-doc edits to `p.edits[0].doc`.
- **Under Path B:** Delete inline GitHub REST mutation in `Admin.svelte` and route through one shared, tested seed/create helper.

### 4.6 Overlay & PAT-transition leftovers (`state.ts:101`, `Proposal.svelte:142`)
- `app/src/core/state.ts:101`: `refreshSharedSnapshot` leaves `confirmedUrls`/`readbackProposals` stuck in `awaiting-shared` if a proposal disappears from the snapshot.
- `app/src/screens/Proposal.svelte:142`: `/401/.test(msg)` discards personal-token credentials on any error string containing `"401"`.

### 4.7 `tools/create_github_app.py` loopback setup binding & `SPEC.md` 404 wording _(Path B only)_
- `tools/create_github_app.py:56,72-76,116-126,134` (`needs_validation` lead): Add a random launch capability query param + `Host` check on `GET /` and verify converted App `owner.login` before `run_secret`.
- `SPEC.md` §7:804-805 vs. §20:2482: Reconcile whether a proposal branch deleting a configured document (`404` on compare/contents) skips that proposal or fails the snapshot build.

### 4.8 Python snapshot/config test & script hygiene _(Path B only, if keeping Python snapshot tools)_
- `tools/test_config.py:1-9`: Missing `# /// script` PEP 723 `dependencies = ["pyyaml"]` header — **bare `uv run tools/test_config.py` currently crashes** (`ModuleNotFoundError: No module named 'yaml'`; `6/6` pass with `--with pyyaml`).
- `tools/build_snapshot_local.py:77`: Unclosed `open(...)` (`ResourceWarning`).
- `tools/compare_snapshots.py:52`: Top-level `main()` lacks `if __name__ == "__main__":` guard and checks `documents` one-way.
- Stale `HANDOFF.md` notes (left unedited): `:11` ("uncommitted Recovery Slice 4"), `:7` (`427` vs. `467` unit tests), `:26` ("no screen calls it yet").

---

## 5. High-Value Test Additions (Architecture-Aware)

- **Write now (survive any backend):**
  1. `Combine` multi-proposal shared-`[[X]]` blank isolation + `fillBlanks(["[[toString]]", "[[constructor]]"], {})` + `route.test.ts` `__proto__` rejection.
  2. `Combine` conflicted-selection clean-export disabled state (`combine.spec.ts`).
  3. `compute.test.ts` multi-article `[i1, i2)` replacement triggering heightened `procedureFor` rule + `rebaseProposal` trailing-newline preservation.
  4. `Proposal` status-sheet reopen reset (`proposal.spec.ts`) and `App.svelte` `version.json` migration banner (`components.spec.ts`).
- **Write only after choosing Path A vs. Path B:**
  - *If Path A (D1/DO):* transactional tests for atomic ID allocation, concurrent edit `baseSha`/version conflict (`409`), C2/C3 locks, and removed-member `403`.
  - *If Path B (Git-PRs):* `5-alt` amendment ID allocation, pinned-`mainSha` concurrent-advance schedule in `read.test.ts`, multiline quote + body blockquote round-trip, and encoded `/%64ata/snapshot.json` guard in `private-data.test.ts`.

---

## 6. Guardrail When Deleting Member-PAT Mode (`Editor.svelte` / `save.ts`)

Do not fix `Editor.svelte` or `core/edit/save.ts`, **and do not copy their four traps into the new Worker editor**:
1. Never resolve a fresh upstream blob `sha` at save time for text edited against an older base (`save.ts:171-182,218-230` silently overwrites intervening edits; always pass the base revision/SHA the user actually edited).
2. Never rebuild metadata from hidden UI fields that drop `parent`, `alternatives`, or `blanks` (`save.ts:245-279`).
3. Key passage drafts by `(set, target, mode, passage)` and honor `Remember this device` + `Leave` (`Editor.svelte:37-90`).
4. Avoid first-substring passage matching (`Editor.svelte` / `split.ts`); anchor edits by exact line coordinates + base version.
