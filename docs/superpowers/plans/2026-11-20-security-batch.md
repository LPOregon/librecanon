# Security batch (#27, #21, #24, #10, #30) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the trust-boundary parts of five open tickets on one branch (`security-batch`) so a single `/code-review ultra` covers them. UI beyond what a security requirement needs stays in each ticket.

**Architecture:** Worker handlers in `app/worker/` follow the existing write pattern (`write.ts` route table → handler → one `commit()` batch, guards first, `bump` + `readVersion` last; `lost()` / `roleStill()` turn a failed guard into 403 vs 409). Browser session logic stays in `app/src/core/session.ts` (framework-neutral, nanostores).

**Tech Stack:** TypeScript, Cloudflare Workers + D1, Vitest (local SQLite/D1 via `worker/testdb.ts` / `testkit.ts`), Svelte 5, Playwright (`e2e:backend`).

**Spec:** `SPEC.md` §5 (minority reports, report order), §8 Sign-in (line ~1022), §10 Members and roles (line ~1355), §15 Instance configuration (line ~1868), §20 (Spoofing ~2581, Accepted risks ~2726). Issues #27, #21, #24, #10, #30 are the requirements; read each issue body before its task.

## Global Constraints

- Red-first tests for every task here (auth / redaction scope, `feedback_tdd_scope`).
- Never return, log or render an email address or a fingerprint. Refusals are short codes only (`refuse(status, code)`).
- Every write is one `commit(db, [...guards, ...changes, bump(db, now), readVersion(db)])`; authority is re-asserted inside the batch.
- CSP stays `connect-src 'self'`; sign-out is a top-level navigation, never a fetch.
- Browser storage keys stay under `librecanon/*`.
- No LPO-specific values. Pre-release: edit in place, no migrations or compat shims.
- The assistant never runs `git add/commit/push`; "checkpoint" steps mean: stop, report the diff summary, the operator commits.
- Verify before claiming done: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run build` (run directly, no `| tail`).

## Review Focus

1. A chair calling #27's check for a set they do not chair, or with no `set` → 403, never another set's names.
2. Committee-settings save racing an import of the same set → 409, nothing half-written (guard on the exact `config_json` read).
3. Config-only import whose document list differs from the stored one (added, dropped, or a renamed `file`) → 400 listing the problem, stored texts untouched.
4. Sign-out with storage blocked (Safari private mode throws) → still navigates to logout.
5. `not-on-list` followed by a successful sign-in as another address → banner clears, session loads.

---

### Task 1 (#27): report roster rows with no sign-in address

**Files:**
- Modify: `app/worker/members.ts` (`FIELDS`, `parse`, `members`)
- Modify: `app/worker/write.ts:90` (no change to keys needed unless `set` is missing; it is present)
- Test: `app/worker/members.test.ts`

**Interfaces:**
- Produces: `POST /api/members {action: "unmatched", set?: string}` → `201 {ok: true, unmatched: Array<{id: number; name: string}>, dataVersion: null}`; `403 forbidden`; `409 tables-invalid`; `503 access-not-configured`; `502 sign-in-list-failed`.

- [ ] **Step 1: Write failing tests** in `members.test.ts`, using the existing stub `AccessClient` and roster helpers in that file:
  - `unmatched lists a roster row whose address is not on the policy, by id and name only`: roster {A, B}, policy {A's address}; admin calls `{action:"unmatched"}` → `unmatched` equals `[{id: B.id, name: B.name}]`; `JSON.stringify(response)` contains neither B's email nor B's fingerprint nor A's email.
  - `a chair sees only rows that hold a role in their set`: chair of `s1` with `{set:"s1"}` gets only `s1` rows; with `{set:"s2"}` → 403; with no `set` → 403.
  - `an alternate or member is refused` → 403.
  - `unconfigured access` (`deps.access` undefined) → 503 `access-not-configured`.
  - `doubtful tables` (no admin row) → 409 `tables-invalid`.
  - `nothing is written`: `data_version` and the policy's `write` call count are unchanged.
- [ ] **Step 2:** `npm --prefix app test -- members` → the new tests fail (400 bad-request).
- [ ] **Step 3: Implement.** Add `unmatched: ["set"]` to `FIELDS`; in `parse` exempt `unmatched` from the email/id rule as `tidy` is. In `members`: admin, or `chairOf(set)` with `set` given, else 403 (before any read). Reuse the `tidy` precondition by extracting its first two lines into `async function assertTables(db): Promise<void>` (throws `TablesInvalid`) and calling it from both. Read the policy once, fingerprint each address into a `Set`, select `id, name, fingerprint FROM members` (joined to `member_roles WHERE set_id = ?` when `set` is given), return rows whose fingerprint is not in the set, mapped to `{id, name}`. Same `AccessError` → 502 handling as `tidy`.
- [ ] **Step 4:** tests pass.
- [ ] **Step 5: SPEC.** §10 line ~1362: replace "(the check that lists those names is not built yet; tracked in #27)" with one sentence describing `action: "unmatched"` and its authority. §20: add the endpoint to the "addresses held in memory for the request only" statement.
- [ ] **Checkpoint.**

### Task 2 (#21): not-on-list state and sign-out

**Files:**
- Modify: `app/src/core/session.ts`
- Modify: `app/src/App.svelte` (banner + Sign out only; the person menu's name/role line stays in #21)
- Test: `app/src/core/session.test.ts`; `app/e2e/backend/` spec (new file `signout.spec.ts`, following the existing backend specs and `tokenFor`)

**Interfaces:**
- Produces: `export const notOnList = atom<boolean>(false)`; `loadSession` sets it true on `403` whose JSON `error === "not-on-list"`, false otherwise (set false at the start of each load).
- Produces: `export function signOut(local?: Pick<Storage,"length"|"key"|"removeItem">, session?: Pick<Storage,"removeItem">, go?: (url: string) => void): void` — removes every `librecanon/draft/*` key from `local` and `librecanon/return` from `session`, each in its own try/catch, sets `session` atom null and `notOnList` false, then `go("/cdn-cgi/access/logout")`.
- Changes: `ensureWorkerSession` returns without navigating when, after `loadSession`, `notOnList.get()` is true (no dead loop; the banner is the answer).

- [ ] **Step 1: Failing unit tests** (`session.test.ts`):
  - `loadSession marks not-on-list on 403 not-on-list` → `notOnList.get() === true`, `session.get() === null`.
  - `a later successful load clears not-on-list`.
  - `a 403 with another code does not set not-on-list`.
  - `ensureWorkerSession does not navigate when not on the list` (whoami 200, session 403 not-on-list; `go` never called).
  - `signOut clears only drafts and the return key`: local holds `librecanon/draft/x`, `librecanon/draft/y`, `librecanon/theme`, `other`; after → only `librecanon/theme`, `other` remain; session's `librecanon/return` removed; `go` called once with `"/cdn-cgi/access/logout"`.
  - `signOut still navigates when storage throws` (stub `key`/`removeItem` throw).
- [ ] **Step 2:** run → fail.
- [ ] **Step 3: Implement** per Interfaces. Export `RETURN_KEY` use, do not duplicate the string.
- [ ] **Step 4:** run → pass.
- [ ] **Step 5: App.svelte.** When `$notOnList`: a persistent banner with the exact copy *"Signed in, but that email address isn't on this committee's list. Ask the chair to add it, or sign out to try another address."* and a **Sign out** button calling `signOut()`; hide the Sign in button meanwhile. Add a **Sign out** entry to the existing `person-menu` for signed-in members. If any `librecanon/draft/*` key exists, `confirm()` once: "Signing out discards your unsaved wording." Token-only styling; reuse `ui.css` classes (read `docs/design/DESIGN.md` first).
- [ ] **Step 6: e2e:backend** `signout.spec.ts`: unlisted address sees the banner and Sign out reaches `/cdn-cgi/access/logout` (assert the request URL via `page.waitForRequest`); a listed member with a stored draft key signs out and the key is gone.
- [ ] **Step 7:** `npm --prefix app test`, `build`, then `npm --prefix app run e2e:backend -- signout` (kill stale preview/workerd first, CLAUDE.md trap 4).
- [ ] **Step 8: SPEC** §8 line ~1022 and §20: mark the client behaviour built; keep the "not yet verified on a live instance" sentence (sandbox check stays in #21).
- [ ] **Checkpoint.**

### Task 3 (#24): committee settings endpoint and config-only import

**Files:**
- Create: `app/worker/committee.ts`
- Modify: `app/worker/write.ts` (route), `app/worker/admin.ts` (`importSet`)
- Test: `app/worker/committee.test.ts`, `app/worker/admin.test.ts`

**Interfaces:**
- Produces: `POST /api/admin/committee-settings {set, expected, cycle?, convention?, committee_rules?}`, route `admin: true`, `maxBytes: 20_000`, handler `export async function committeeSettings(ctx: Ctx): Promise<Response>`. `expected` is `{cycle, convention, committee_rules}` exactly as the client read them (absent keys = absent). Response `201 {ok, config: {cycle, convention, committee_rules}, dataVersion}`.
- Errors: `400 bad-request` (unknown key, no field to change); `400 invalid-config` with `problems` from `validateSetConfig`; `404 not-found` (no set); `409 conflict` (stored fields differ from `expected`, or the row changed between read and write); `403 forbidden` (not admin, or demoted mid-request via `lost()`).

- [ ] **Step 1: Failing tests** (`committee.test.ts`):
  - `admin saves cycle, convention and committee_rules`: stored `config_json` has the new values and every other key byte-identical; `data_version` +1.
  - `a chair is refused` → 403 before the body is read (route flag).
  - `stale expected` → 409, `config_json` unchanged.
  - `config changed between read and commit` → 409 (simulate by updating `sets.config_json` from a `db.batch` hook, the way `admin.test.ts` simulates races; if none exists, assert the guard SQL by changing the row after `expected` is built).
  - `committee_rules without a basis` → 400 `invalid-config` (the shared validator's message).
  - `statuses, documents, report_order or minority_report in the body` → 400 `bad-request`.
- [ ] **Step 2:** run → fail.
- [ ] **Step 3: Implement.** Read `config_json`; parse; compare the three fields to `expected` with a canonical `JSON.stringify` of each (→ 409). Merge the sent fields, run `validateSetConfig(merged)` (→ 400 `invalid-config`). Commit: `adminGuard`, `guard("EXISTS (SELECT 1 FROM sets WHERE id = ? AND config_json = ?)", set, read)`, `UPDATE sets SET config_json = ?, updated_at = ?`, `bump`, `readVersion`; conflict → `lost(db, member.fingerprint)`.
- [ ] **Step 4:** pass.
- [ ] **Step 5: Failing import tests** (`admin.test.ts`):
  - `config-only import with the same documents keeps the stored texts and updates titles, kinds and rules` (`files: {}`): `documents.text`/`sha` unchanged, `title` changed.
  - `config-only import that adds or drops a document, or changes a file name` → 400 `invalid-set` naming it; nothing written.
  - `import keeps the stored report_order unless the upload sets one`; and with one set, it replaces it.
- [ ] **Step 6:** run → fail.
- [ ] **Step 7: Implement** in `importSet`: when `files` is empty and the set exists, require the config's `(id, file)` pairs to equal the stored documents' (add `file` to the stored-docs read if not in `documents`; else compare against the held `config_json`'s documents), take each text from the stored `documents` row instead of `files`, and skip the `base_texts` insert. When the upload has no `report_order` and the held config has one, carry it into `config` before writing.
- [ ] **Step 8:** pass; `npm --prefix app test` whole.
- [ ] **Step 9: SPEC** §15 line ~1876: mark the endpoint built (name it). Admin UI form and visibility radios stay in #24.
- [ ] **Checkpoint.**

### Task 4 (#10): report order and minority-report authority

D1–D3 below were **accepted by the operator 2026-11-20** as recommended (recorded in SPEC §5 and on #10). Write the plan detail for this task's steps in the style of Tasks 1–3 before implementing.

- **D1 Report order storage.** `report_order` lives in `sets.config_json`; `report_number` lives on `proposal_revisions`, which are append-only. Recommended: the endpoint writes `report_order` only (through `validateSetConfig` and the same `config_json` guard as Task 3), and report numbers stay an import/seed field for now.
- **D2 Who files a minority report, and how signers are named.** Recommended: any `member`/`chair` of the set files or signs **for themselves only** (signer = the caller, from the verified session), so no one can add another person's name; the chair may remove a signer.
- **D3 Where signatures are stored.** `minority_report_json` is on the revision row and edits must work after the text is locked. Recommended: a new `minority_signers (set_id, proposal_id, fingerprint, name, created_at)` table (pre-release: edit `schema.sql` in place, add to backup/restore and snapshot), not a rewrite of a revision.

**Detail (written by the executor 2026-11-20 from D1–D3):**

- **Files:** Create `app/worker/reports.ts` (both handlers); Modify `app/worker/committee.ts` (extract `patchConfig`, shared by committee settings and report order), `app/worker/write.ts` (two routes), `app/worker/schema.sql` (`minority_signers`), `app/worker/backup.ts` (table, checks, restore insert), `app/worker/snapshot.ts` (merge signers into `minorityReport.signers`), `SPEC.md` §5, §7, §10, §20. Tests: `reports.test.ts` (new), `schema.test.ts`, `backup.test.ts`, `snapshot.test.ts`.
- **Produces:** `POST /api/report-order {set, expected: string[] | null, order: string[]}` → `201 {ok, config: {report_order}, dataVersion}`; `403` (not admin and not chair of `set`, or removed mid-request), `404` set, `409 conflict` (stale `expected` or config changed), `400 bad-request` (duplicate ids, wrong shape) / `400 invalid-config`. `POST /api/proposal/<n>/minority-report {set, action: "sign" | "unsign" | "remove", id?}` → `201 {ok, dataVersion}` (`dataVersion: null` when already so); `403`, `404` (no such proposal), `409 not-minority-report`, `409 not-permitted` (sign while the effective `allowed` is false), `409 not-open` (sign on a withdrawn / closed proposal), `400` (`remove` needs a member `id`; `sign` / `unsign` take none).
- **Steps (each red first):** (1) extract `patchConfig`, committee tests stay green; (2) report-order tests: chair of the set and admin save; chair of another set, alternate, member 403; stale `expected` 409; race 409; demoted mid-request 403; duplicate or oversize ids 400; keeps every other key; (3) schema + backup + snapshot tests for `minority_signers` (columns, export, restore round trip, refusal of a row on no proposal, signers merged into the snapshot and anonymised on `redacted`); (4) minority-report tests: member and chair sign for themselves; second sign idempotent (one row, no bump); sign after lock; unsign own; chair removes by member id; member cannot remove; alternate and chair-of-another-set 403; `allowed:false` (set over instance) 409; instance `allowed:false` with a set override `true` allowed; proposal with no minority report 409; (5) SPEC.

Once decided, the task is: `POST /api/report-order {set, expected, order}` (chair of the set or admin; `roleGuard` for chair), and `POST /api/proposal/<n>/minority-report {set, action: "sign"|"unsign"|"remove", id?}` with `allowed: false` (set config over instance setting) → 409 `not-permitted`. Red-first tests: chair-of-another-set 403, alternate 403, stale `expected` 409, signing twice idempotent, signing after lock allowed, `allowed:false` refused.

### Task 5 (#30): passkeys in SPEC and setup docs

**Files:** `SPEC.md` §20 Spoofing (~2581) and Accepted risks (~2726), Access setup steps (~2058); deployment docs if present (`SETUP.md` / `docs/`).

- [ ] **Step 1:** Spoofing: "the emailed code is the only factor" → "an emailed code, or an optional passkey; whoever controls the mailbox can still sign in by code, so a passkey speeds sign-in and does not raise its floor." Accepted risks line changes to match.
- [ ] **Step 2:** Setup steps: add the Passkeys identity provider as optional (Integrations → Identity providers → Add → Passkeys, auto-prompt off), enabled on the Access app next to One-time PIN; passkey sign-in carries no IdP groups, so policies stay email rules. Recovery: lost passkey → sign in by code; stolen device → admin removes it in Zero Trust → Users.
- [ ] **Step 3:** Record in #30 that no Worker change was needed (verified 2026-11-20, comment on #30). Step 6 of #30 (sign-out ends a passkey session) stays open with #21's sandbox check.
- [ ] **Checkpoint.**

### Task 6: whole-branch verification and handoff

- [ ] `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run build`, `npm --prefix app run e2e`, `npm --prefix app run e2e:backend` (stale servers killed first).
- [ ] Opus read-only review of the branch diff (project ticket workflow step 2); fix every finding including nits.
- [ ] Comment on #27, #21, #24, #10, #30 with what landed and what stays (UI). Do not close #21, #24, #10, #30.
- [ ] Operator commits and runs `/code-review ultra` on `security-batch`.
