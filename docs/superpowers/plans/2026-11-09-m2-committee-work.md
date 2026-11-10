# M2 Committee Work Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Members join with a passphrase and do committee work in the app: highlight-to-edit proposals/amendments, comment, set statuses with tallies, fold adopted amendments, rebase/Update behind branches, plus Admin import/seed/access — all verified locally against a recorded-fixture harness, with the sandbox run as one gated task at the end.

**Architecture:** One minimal `fetch` client (`app/src/api.ts`) with rate-limit tracking and version-staleness guard; an `AccessProvider` interface with two modes (passphrase-decrypt, personal-token-paste); writes go straight to the GitHub REST API per SPEC §§5/9/10. No Octokit, no new runtime deps. M1 read paths stay default; live reads only for just-written proposals + explicit Refresh.

**Tech Stack:** Vite, React 19, TypeScript, Vitest (existing); WebCrypto (decrypt, no new dep); Python `cryptography` for `tools/make_access.py` only. Hash routing, `base: "./"` unchanged.

**Spec:** `SPEC.md` §§4–11, 13 (acceptance 3–6), 15 (dev instance, format versions). M1 plan: `docs/superpowers/plans/2026-11-08-m1-readonly.md`.

## Global Constraints

- One sentence per line in bylaws text; never two blank lines, never a leading blank line (SPEC §4). Save re-splits paragraphs with the `split_sentences` rule ported from `tools/bylaws2md.py`; `tools/check_seed.py` blank-line rule stays green.
- Merge: overlap-only three-way on canonical ranges; `tools/check_seed.py` is the reference, TS matches fixtures exactly (SPEC §6). `rebase()` port in Task 6 must match `rebase.json` + `rebase/<id>/<doc>/{old,new,proposal}.md` exactly.
- No raw HTML from proposal data: `react-markdown`, no `rehype-raw`, links `rel="noopener noreferrer"` (SPEC §10).
- Viewers make zero GitHub API calls; snapshot stays default read path even when unlocked (SPEC §7). Live reads only: just-written proposals + explicit "Refresh now" (`pulls?state=all&sort=updated`, `If-None-Match`, `per_page=100`). Track `x-ratelimit-remaining`/`x-ratelimit-reset`; below 10% stop live reads. On 403/429: honor `retry-after`, else `x-ratelimit-reset`, else 60 s, exponential backoff with cap (5); fall back to snapshot + banner. Unsaved edits persist in `localStorage`.
- Stale tabs do not write: fetch `version.json` (no cache) on focus + before every write; mismatch → reload banner, block saves (SPEC §15).
- PR blocks: keep unknown keys on rewrite; refuse to edit a block whose `v` is higher than known ("Reload to edit this proposal"). Absent `v` = 1. Snapshot `v > 1` → "reload/upgrade" (already in `snapshot.ts`).
- Nothing LPO-specific in app code; set config drives labels (SPEC §15).
- Token sent only to `https://api.github.com`; never log or render the decrypted token. CSP unchanged (SPEC §10).
- Typecheck + all existing tests stay green; no test re-pinning.

---

## File Structure

- Extend `tools/build_snapshot_local.py` — emit full §7 proposal fields (local defaults documented in header).
- Extend `app/src/snapshot.ts` — full `Snapshot`/`Proposal`/`Person`/`StatusEntry`/`Recorded` types + `version.json` check helper.
- Create `app/src/api.ts` — minimal GitHub REST client: authed fetch, rate-budget state, stale-version guard, localStorage drafts. Pure URL/body builders exported for tests.
- Create `app/src/api.test.ts` — builders + rate/backoff transitions vs recorded fixtures (no network).
- Create `app/src/access.ts` — `AccessProvider` interface, passphrase decrypt (WebCrypto), personal-token mode, Join/Leave, expiry state. Create `app/src/screens/Join.tsx`; wire `#/join` in `main.tsx`.
- Create `tools/make_access.py` — scripted encryptor matching the browser decryptor; golden-vector test bridges them.
- Create `app/src/edit/split.ts` (+ `split.test.ts`) — TS port of `split_sentences` + blank-line normalize.
- Create `app/src/edit/save.ts` — branch/commit/PR bodies, edit-existing flow, behind-first ordering, 409 handling. Tested via payload builders + harness.
- Create `app/src/screens/Editor.tsx` — highlight popover (Propose / Amend #x / Comment), in-place paragraph edit, live redline, blank insert, third-degree warning.
- Modify `app/src/screens/Proposal.tsx`, `Combine.tsx`, `Bylaws.tsx` — action buttons + popover hooks (no stubs; M1 screens gain exactly the M2 actions).
- Modify `app/src/compute.ts` — add TS `rebase()` port (+ `rebase.test.ts` vs `rebase.json` fixtures).
- Create `app/src/screens/Admin.tsx` — Committee access, Import, Seed, config check; wire `#/<set>/admin`.
- Modify `app/package.json` — no new runtime deps expected (`cryptography` is Python-side only).
- Modify `HANDOFF.md` — state at the end.

No `data/`, no workflows, no editions/results in M2 (M3/M4).

---

### Task 1: Full snapshot shape (types + local generator)

**Files:**
- Modify: `tools/build_snapshot_local.py`
- Modify: `app/src/snapshot.ts`
- Test: `app/src/snapshot.test.ts` (new; shape assertions only)

**Interfaces:**
- Consumes: `check_seed.load_set/apply_proposal/edits_of` (existing), `texts/<set>/config.yml`.
- Produces: extended `Proposal`/`SetSnap`/`Snapshot` types; generator emits them; `checkVersion(deployed): boolean` helper.

Types to add (exact, SPEC §7):

```ts
export type Person = { name: string; login?: string; id?: number; verified: boolean };
export type Recorded = { date?: string; by?: Person; note?: string;
  tally?: { yes: number; no: number; abstain: number }; ballot?: string };
export type StatusEntry = { status: string } & Recorded;
export type ProposalComment = { by: Person; createdAt: string; quote?: string; body: string; url: string };
// Proposal itself is extended in place (no ProposalFull wrapper: `never[] & StatusEntry[]`
// collapses to `never`). Migrate consumers (select.ts, screens) to the widened arrays.
export type Proposal = {
  id: string; title: string; number: number; url: string;
  state: "open" | "closed"; author: Person; proposer?: string;
  cycle: string; labels: string[]; status: string; statusHistory: StatusEntry[];
  merged: boolean; reportNumber?: string; origin?: string;
  minorityReport?: { for: string; signers: string[] };
  baseRef: string; headRef: string; headSha: string;
  parentId?: string; depth: number; alternatives: string[];
  blanks: Record<string, { label: string; candidates: string[] }>;
  body: Array<{ heading: string; text: string }>;
  edits: Record<string, EditTuple[]>;
  behind?: { onto: "main" | string; result: "rebased" | "conflict" | "empty" };
  comments: ProposalComment[];
  updatedAt: string;
};
```

Generator local defaults (header comment): `number` = seed order; `url` = `""`; `state` = `"open"`; `author` = `{name:"seed import",verified:false}`; `status` = kind default; `merged=false`; `baseRef="main"`, `headRef`/branch per `branch_prefix`, `headSha` = sha1; `statusHistory=[]`, `comments=[]`, no `behind`.

- [ ] **Step 1: Write the failing test** (`app/src/snapshot.test.ts`)

```ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isSupported } from "./snapshot";
describe("snapshot shape", () => {
  it("local snapshot carries M2 fields", () => {
    const snap = JSON.parse(readFileSync("public/data/snapshot.json", "utf8"));
    const p = snap.sets[0].proposals[0];
    for (const k of ["headSha","headRef","baseRef","statusHistory","comments","updatedAt"]) expect(p).toHaveProperty(k);
    expect(isSupported(snap)).toBe(true);
  });
});
```

- [ ] **Step 2: Run it, see it fail** — `npm --prefix app run test`. Expected FAIL: fields missing.
- [ ] **Step 3: Implement** types + generator fields + `isSupported`/`checkVersion` (fetch `./data/version.json`, `{no-store}`, compare `engine` + format `v`s to build-time constants).
- [ ] **Step 4: Rerun** — `npm --prefix app run test` green; `npm --prefix app run typecheck` clean.

---

### Task 2: Minimal GitHub client + rate budget + harness

- Create: `app/src/api.ts`
- Create: `app/src/api.test.ts`
- Create: `app/src/harness.ts` + `app/src/harness.test.ts`
- Modify: `app/package.json` (add `js-yaml`; `npm i -D @types/js-yaml`)
- Fixtures: `app/src/fixtures/*.json` (recorded method/path/status/headers/body pairs)

**Interfaces:**
- Consumes: `BROKER_REPO` owner/name (runtime arg, never hardcoded) + token from Task 3.
- Produces: `apiFetch(path, init, fetchImpl?)`, `trackLimits(res)`, `backoff` state, `buildIssueComment(name, quote, body)`, `buildStatusComment(status, r)` (js-yaml `dump`; round-trips notes like `#7 adopted`), `parseStatusComment(text)`, `prBody(p)` (js-yaml parse/format, preserves unknown keys), `harnessFetch(fixtures)` replay router, `assembleSnapshot(setId, config, reads)` (recorded reads → Snapshot-shape proposals for Task 7), `refreshFromLive(set, reads)`.

```ts
import { dump, load } from "js-yaml";
export type Limits = { remaining: number; resetAt: number; blockedUntil: number };
export function shouldStopLive(l: Limits, now: number): boolean {
  return now < l.blockedUntil || l.remaining / 5000 < 0.1;
}
export function buildIssueComment(by: string, quote: string | undefined, body: string): string {
  const q = quote ? `> ${quote.split("\n").join("\n> ")}\n\n` : "";
  return `<!-- by: ${by} -->\n${q}${body}\n`;
}
export function buildStatusComment(status: string, r: { date?: string; by?: string; note?: string; tally?: { yes: number; no: number; abstain: number }; ballot?: string }): string {
  const data = { v: 1, status, ...(r.date ? { date: r.date } : {}), ...(r.by ? { by: r.by } : {}), ...(r.note ? { note: r.note } : {}), ...(r.tally ? { tally: r.tally } : {}), ...(r.ballot ? { ballot: r.ballot } : {}) };
  return `<!-- status\n${dump(data).trimEnd()}\n-->\nCommittee status${r.date ? ` (${r.date})` : ""}: ${status}${r.note ? ` — ${r.note}` : ""}${r.by ? ` — recorded by ${r.by}` : ""}\n`;
}
export function parseStatusComment(text: string): Record<string, unknown> {
  const m = text.match(/<!-- status\n([\s\S]*?)\n-->/); if (!m) throw new Error("no status marker");
  return load(m[1]) as Record<string, unknown>;
}
```

`apiFetch`: base `https://api.github.com/repos/{owner}/{repo}`, `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`. On 403/429 read `retry-after` else `x-ratelimit-reset` else +60 s, set `blockedUntil`, throw `RateLimited(retryAt)`. Update `remaining/reset` from every response. Replay harness: `harnessFetch` serves recorded `{method, path, status, headers, body}` pairs and fails loudly on unexpected requests; `assembleSnapshot` folds recorded pulls/comments/labels into Snapshot-shape proposals. Task 7 drives the real client and real state functions through this harness — no stubbed UI/client.

- [ ] **Step 1: Failing tests** — `parseStatusComment(buildStatusComment("adopted", { note: "#7 adopted" }))` keeps `note` intact (regression: unquoted interpolation parsed it as null); `buildIssueComment("Jane Doe","old text","agree")` marker+quote+body fixture; `shouldStopLive({remaining:400,...}) === true`; backoff prefers `retry-after`; harness: drive `apiFetch` with `fetchImpl=harnessFetch` through create-branch→commit→comment→status→merge, asserting request URLs/bodies and the assembled proposal.
- [ ] **Step 2: Run, fail** — module missing.
- [ ] **Step 3: Implement** `api.ts` + `harness.ts` (YAML via `js-yaml`; no other new dep).
- [ ] **Step 4: Rerun** green + typecheck. Manual: `BROKER_REPO` unset → client throws "no repo configured", never a relative-URL call.

---

### Task 3: Join (both modes), expiry, Leave

**Files:**
- Create: `app/src/access.ts`
- Create: `app/src/screens/Join.tsx`
- Modify: `app/src/main.tsx` (`#/join` route; Join intercept on first write attempt)
- Create: `tools/make_access.py`

**Interfaces:**
- Consumes: `apiFetch` (validate via `GET /repos/{o}/{r}`, check `permissions.push`), `access/<set>.json`.
- Produces: `AccessProvider = { mode: "passphrase"|"personal-token"; token(): string; name(): string; forget(): void }`, `decryptAccess(passphrase, file): Promise<string>`, `expiryState(expires): "ok"|"warn"|"expired"`.

Crypto (exact, SPEC §10): PBKDF2-SHA256, 600 000 iterations, salt 16 B → AES-256-GCM key, IV 12 B; file `{v:1,kdf:"PBKDF2-SHA256",iter:600000,salt:b64,iv:b64,ct:b64,cycle,expires}`. `expires` from `convention.date + 60d` else `access_expires`; file's `expires` authoritative at runtime. Warn from 14 days before; after: Join + saves disabled with date message (never raw GitHub error). Join requires ticking the public-and-permanent box (SPEC §10 text). Storage: `localStorage` when "Remember this device" (default on), else memory. "Leave" clears both. `personal-token` mode: paste token, no markers written, no decrypt.

`tools/make_access.py`: `uv run tools/make_access.py --token ... --passphrase ... --cycle 2027 --expires 2027-04-30 --out access/lpo.json`; uses `cryptography` (`pip` via PEP 723 `dependencies=["cryptography","pyyaml"]`).

- [ ] **Step 1: Failing tests** (`app/src/access.test.ts`): golden vector — a fixed `{salt,iv,ct}` fixture decrypts to `"ghp_test"` with passphrase `"correct horse battery staple extra"`; wrong passphrase rejects; `expiryState` warns at 10 days, expired after.
- [ ] **Step 2: Run, fail.**
- [ ] **Step 3: Implement** `access.ts` (WebCrypto `subtle.importKey`/`deriveKey`/`decrypt`), `Join.tsx` (name + passphrase/token + public-permanent checkbox + remember toggle), `make_access.py` producing the golden vector.
- [ ] **Step 4: Rerun** green; `uv run tools/make_access.py --help` exits 0; Join copy matches SPEC §10 sentence verbatim.

---

### Task 4: Highlight-to-edit editor + save

**Files:**
- Create: `app/src/edit/split.ts` + `split.test.ts`
- Create: `app/src/edit/save.ts`
- Create: `app/src/screens/Editor.tsx`
- Modify: `Proposal.tsx`, `Combine.tsx`, `Bylaws.tsx` (popover hooks + action buttons)

**Interfaces:**
- Consumes: `mergeEdits` (live redline), `apiFetch`, `AccessProvider`, Task 6 `rebaseProposal` for behind-first ordering.
- Produces: `splitSentences(paragraph): string[]`, `normalizeBody(lines): string[]`, `newBranchFor(setId, prefix, id, slug)`, `prBodyFor(...)`, save/edit functions.

Save flow (exact, SPEC §9): selection in Bylaws/unchanged text → "Propose a change" (base `main`) or "Comment"; on changed text/Proposal page → "Amend #x" (base = that branch) or "Comment". Third-degree warning when depth would exceed `max_amendment_depth` (default 2) — warn, allow. Whole paragraph editable; live redline while typing; "Add a new section after this one" at section ends; "Insert blank" wraps word as `[[X]]` + label/candidates prompt. Save: re-split + normalize, reject no-op; new: `POST /git/refs` (branch from base head) → `PUT /contents/{path}` (current blob `sha`) per changed doc → `POST /pulls` (title `#<id> <title>`, §5 body incl. `blanks:`, default `status:` label). Message: `#<id> <title> — proposed by <name> via Bylaws Broker`. Edit: commit to branch with known `sha`; 409 → reload, show diff, keep draft. Title/body edits: `PATCH /pulls/{n}`. Behind: start from rebased text; Save writes the §5 merge commit first (Task 6), never the edit onto the old branch. Amending a behind proposal updates it first.

- [ ] **Step 1: Failing tests** — `splitSentences("See Sec. 5. Meetings convene. U.S. members vote.")` keeps `Sec.`/`U.S.` together (mirror `bylaws2md.py` cases); `normalizeBody` collapses double blanks, drops leading blank; `newBranchFor("lpo","lpo/","4.2","x") === "lpo/p/4.2-x"`; no-op save throws.
- [ ] **Step 2: Run, fail.**
- [ ] **Step 3: Implement** port + `save.ts` builders + `Editor.tsx` (popover on `mouseup` outside inputs; draft in `localStorage` keyed by base sha).
- [ ] **Step 4: Rerun** green; smoke in dev: highlight → Amend → live redline → save payload matches `prBodyFor` golden in test.

---

### Task 5: Comments, status/tally, fold-in

**Files:**
- Modify: `app/src/screens/Proposal.tsx` (Comment, Set status, Fold in, Withdraw filter)
- Modify: `app/src/api.ts` (add `postComment`, `setStatus`, `foldIn` using builders from Task 2)

**Interfaces:**
- Consumes: set `statuses` config (kind/applies_to/default/in_package/enables_fold), `statusHistory`.
- Produces: status picker limited to `applies_to` kind; tally + ballot + note optional; Fold button only when current status has `enables_fold`.

Calls: comment `POST /repos/{o}/{r}/issues/{pr}/comments` (`buildIssueComment`; marker only in passphrase mode; otherwise no marker — account is evidence). Status: post `buildStatusComment` then set label `status:<id>` (`POST .../issues/{pr}/labels`, delete old `status:*`). Fold: `PUT /pulls/{n}/merge` (amendment into parent branch); history line "includes #x, adopted <date>". Closed-without-merge = withdrawn, shown only under filter.

- [ ] **Step 1: Failing tests** — `buildIssueComment("Jane Doe","old text","agree")` equals marker+quote+body fixture; status label sync removes `status:pending` when setting `adopted`; `canFold(statuses,"adopted") === true`, `"pending" === false`.
- [ ] **Step 2: Run, fail.**
- [ ] **Step 3: Implement** actions (all behind Join gate + stale-version guard; claims shown as claims: "Jane Doe", verified accounts as "Name (@login)").
- [ ] **Step 4: Rerun** green; smoke: comment renders via `react-markdown` (no raw HTML), status history order oldest-first with latest authoritative.

---

### Task 6: Behind / rebase / Update (+ guards)

**Files:**
- Modify: `app/src/compute.ts` (add `rebaseProposal`), create `app/src/rebase.test.ts`
- Modify: `Combine.tsx`, `Proposal.tsx` (badges), `api.ts` (add `updateBranch`)

**Interfaces:**
- Consumes: compare `GET /repos/{o}/{r}/compare/{proposal}...{base}` (`ahead_by`, merge base), doc blobs at merge-base sha vs current base/parent text.
- Produces: `rebaseProposal(old, base, proposal): {result:"rebased"|"conflict"|"empty"; edits}` — TS port of `check_seed.rebase`; badges `rebased` / `empty` ("Already in main") / `conflict` (excluded from Combine); committed-text-only refusal for Notice/Report with "Update all in package".

Update commit (exact, SPEC §5): per changed doc `POST /git/blobs` → `POST /git/trees` (`base_tree` = new base tree) → `POST /git/commits` (parents = branch head + new base head) → `PATCH /git/refs/heads/{branch}`. Stacks parents-first; child rebases onto parent's effective text. Update-all throttled 1 branch / 5 s, obeys Task 2 budget (~48 content writes/min under the 80/min limit; pause + resume on low budget). Saving to a behind proposal updates first.

- [ ] **Step 1: Failing tests** — all `rebase.json` scenarios + `rebase/<id>/<doc>/{old,new,proposal}.md` assert same result+edits as Python (typo-far = rebased; fix-inside-rewritten-sentence = conflict; identical = empty; adjacent-sentence = rebased; stacked-child same-sentence = conflict). Seed blank-line rules hold on rebased text.
- [ ] **Step 2: Run, fail** (no `rebaseProposal`).
- [ ] **Step 3: Implement** port (same `merge()` core, two sides: base-change + proposal; diff merged vs new for edits).
- [ ] **Step 4: Rerun** green; `uv run tools/test_merge.py` + both `check_seed` regens still byte-identical.

---

### Task 7: Admin (access, import, seed) + M2 acceptance

**Files:**
- Create: `app/src/screens/Admin.tsx`; wire `#/<set>/admin` in `main.tsx`
- Reuse: `make_access.py` (Task 3), `bylaws2md.py` rules, seed `check_seed` exactly-once rule

Actions (each states what it needs): Committee access create/replace-token/rotate-passphrase (admin personal token; commits `access/<set>.json` via PR since `main` protected); Import one document (pasted text/`.md`/`.txt`; browser heading+sentence rules; word-count check vs pasted source before commit; PDF = v2, refuse with message); Seed (paste seed YAML; same exactly-once `find` check as `check_seed.py`; create branch from `main`/parent + commit + PR + default label per proposal in order; skip existing branches); config check (status ids charset/unique/one default per kind; `cycle_slug` unique; unknown keys listed as warnings). Publish/minutes/reconciliation = M3/M4 — no stubs.

- [ ] **Step 1: Failing tests** — import validator rejects double-blank/pasted-mismatch counts; seed checker fails a `find` occurring 0 or 2×; `cycle_slug("2027") === "2027"`, `"2026-27!" → "2026-27-"` uniqueness check flags dupes.
- [ ] **Step 2: Run, fail.**
- [ ] **Step 3: Implement** Admin screens (all writes behind admin-token + stale guard; bot never a bypass actor).
- [ ] **Step 4: Acceptance + docs** — local, through the replay harness driving the real `apiFetch`, `assembleSnapshot`, and the real selection/status state (no stubbed client/UI): Join → Amend #4.0 to reconciled wording → status `adopted` → Fold → #4.0 Amendments show rebased → Update, asserting each step's requests and the refreshed snapshot (mirrors acceptance 3–5). Update `HANDOFF.md` (M2 done locally; sandbox deploy pending). `npm --prefix app test` all green, typecheck clean, both `check_seed` regens byte-identical.
- [ ] **Step 5: Gated sandbox run (operator remote required)** — create org-owned sandbox repo from template with the bot as organization member (per §15), `broker.yml dev:true`, `nightly` engine, seed both sets, run acceptance 1–8 incl. test 6 (bot PR cannot reach `main` without human review) and the §10 attribution check; record results in HANDOFF/spec.

---

## Self-Review

- Spec coverage: §§5 (branch/PR/amend/fold/behind/Update/stacks/throttle; status markers honored only from bots/Write accounts), 9 (highlight/save/edit/comments/status), 10 (passphrase/encryption/expiry/rotation/generation-check/identity/attribution/CSP), 7 (snapshot shape/live-mode budget), 8 (Join/Admin routes, committed-text-only), 15 (interface + both modes, format versions, org-member sandbox/bot), 18 (edition records freeze body+status inputs), 11–12 (cycle/seed) ✓. Acceptance 3–6 ✓ (1,2,7,8 already M1; 9–17 explicitly M3+). No M3/M4 stubs.
- Placeholders: none — every step names files, exact API calls, exact crypto params, expected command outputs.
- Type consistency: `Proposal` extended in place (no `ProposalFull` wrapper: `never[] & StatusEntry[]` collapses to `never`); `EditTuple [i1,i2,rep]` ↔ `Edit` boundary converted once in `compute.ts`; `AccessProvider.token()` is the single token source for `api.ts`; status/comment YAML via `js-yaml` `dump`/`load`, never string interpolation.
- Gaps honestly marked: contents-API `author` attribution + `repository_dispatch`→Pages rule stay sandbox-unverified until Task 7 step 5 (HANDOFF-listed).

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-11-09-m2-committee-work.md`. Two execution options:**

**1. Subagent-Driven (recommended)** - I dispatch a fresh subagent per task, review between tasks, fast iteration

**2. Inline Execution** - Execute tasks in this session using executing-plans, batch execution with checkpoints

**Which approach?**
