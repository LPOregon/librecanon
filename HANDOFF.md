# Handoff — LibreCanon

State at 2026-11-13. Broker steps 1-3 and step 4 Slice A are built, merged and proved on the sandbox; Slices B and P are merged
(engine `fb61b33`, `0aaaef0`), not yet probed on the sandbox. UI overhaul slices 0-6 are done (slice 6 built and reviewed 2026-11-14); slice 7 (Text) is next and needs a
plan. A `## ` inside a conflicting side is a known
deviation, for slice 7. Next broker design: edit and withdraw. The operator commits; agents never do.
Checks at close: `tsc` 0, unit tests green, e2e green on a fresh build, fixtures regenerate with no diff.

## Where things stand
- M1 (read-only) and M2 (committee work) are built and tested. The reader, the sandbox deploy and broker steps
  1-3 have run against real GitHub and Cloudflare (sandbox only); write endpoints other than comment have not.
- The engine's deploy workflow (`.github/workflows/deploy.yml`) still builds the snapshot from the **seeds**
  (`tools/build_snapshot_local.py`). The reader (`app/src/core/read.ts`, SPEC §7; CI entry `npm run snapshot:api`)
  builds it from real PRs. Only the sandbox workflow runs it, and no screen calls it yet (live mode).
  2026-11-11: seeding the sandbox (`tools/seed_repo.py`) and comparing (`tools/compare_snapshots.py`) came back
  IDENTICAL for LPO (15 proposals) and national (6; #4 and #8 edit two documents). It retries GitHub 502/503/504
  three times. Not yet exercised on real GitHub: a behind proposal (rebased/conflict/empty), amendments,
  comments and status records.
- The spec is ahead of the code (SPEC §10, §11, §19, §20 rewritten 2026-11-11). The code cleanup is done:
  passphrase mode, `core/cloudflare.ts` and the floor statuses are gone. **Before bumping the sandbox's
  `ENGINE_SHA`,** still to change in that repo: drop the workflow's `access/` copy step, and set
  `access:` in its `librecanon.yml` (`access: passphrase` now fails the reader).
- After the reader: split LPO's data into private `LPOregon/librecanon-lpo`, replace the LPO fixtures with
  public ones, rewrite the engine's history, make the engine public (free rulesets).

## Order of work
1. DONE: code cleanup to match the spec. DONE: threat-model redo (decisions below).
2. IN PROGRESS: the write broker on the sandbox (steps 1-3 done; step 4 in slices). Measure the free-plan
   limits (SPEC §16). A cheaper model builds; Sonnet or Fable reviews; design questions go to Fable.
3. IN PROGRESS, alongside 2: UI overhaul (slices 0-2 done, 3-10 to build).
4. Interim record, then M3 editions, M4 new term, M5 split and 1.0 (SPEC §15, Order of work).

## Waiting on the human
1. Read SPEC §10, §20 and §15 "Several sets in one instance" (added 2026-11-11, never read back). A read, not a
   decision: the three undiscussed points were ACCEPTED 2026-11-13 (statuses reserved by `roles:`; a marker on
   the App's record is a verified name; no write without a same-origin `Origin`).
2. DROPPED 2026-11-14: the live fork-PR test (needs a second account). Covered by the reader's replayed-response unit tests (SPEC §17). Recheck once the engine is public (after the LPO data split).
3. Phone look at the sandbox site after UI slice 5. No projector look (no projector effort, decided 2026-11-12).
4. Cloudflare account: passkey or hardware key.
5. Check by eye that sandbox #2 shows "Recommended". This proves the workflow token can read collaborator
   permissions.

## Settled (do not raise again)
- Statuses: LPO's seven stay, with their names. `ratify` is reserved to the chair (`roles: [chair]`) in
  `texts/lpo/config.yml` and SPEC §5. The sandbox's two status lists are synced to the engine's and take effect
  on that repo's next push.
- **Blocker for prod:** a marker on the App's record is trusted as a verified name only once the reader's "App
  was the last editor" check is built and `editor` is confirmed on the sandbox (threat-model note 5).
- Cloudflare stays on the operator's personal account (SPEC §20); the engine is owned by `LPOregon/librecanon`.
- Declined: cosponsors, and a cutoff for new business (SPEC §17). Do not build.

## The write broker (SPEC §10, decided 2026-11-11)
Members sign in through Cloudflare Access. The site Worker validates the login, holds the GitHub credential and
writes for them. Design: SPEC §10, §7 Live mode, §20. Build on the sandbox (`LPOregon/librecanon-sandbox`: bump
its `ENGINE_SHA`, pass its audience tag as `POLICY_AUD`), never on LPO's real data. Each step is tested and
reported before the next.
1. DONE 2026-11-11: Worker skeleton (`app/worker/broker.ts`): JSON body and same-origin `Origin` checks, role
   lookup, comment endpoint, a unit test for every refusal in SPEC §13.
2. DONE 2026-11-11: `core/members.ts` (`fingerprint` HMAC under the secret `FINGERPRINT_KEY`, `parseMembers`,
   `memberLookup`); a bad `members.yml` fails closed.
3. DONE 2026-11-12: GitHub App `librecanon-sandbox` installed on the sandbox only; `worker/githubApp.ts` mints the
   installation token and reads `members.yml`. Secrets `GITHUB_APP_ID`, `GITHUB_APP_KEY`, `FINGERPRINT_KEY`;
   the sandbox deploy passes `POLICY_AUD` (repo variable) and `GITHUB_REPO`. Never paste keys into the chat:
   clipboard + `wrangler secret put`.
4. Endpoints, one slice at a time (below): propose, edit, status (incl. reserved), fold, withdraw, update branch.
5. Single-proposal read (`GET /api/proposal/<n>`) and the app's live-mode patch. Measure CPU time and outgoing
   calls against the free-plan limits (SPEC §16) and report the numbers.
6. Members screen and the Access-policy sync (a Cloudflare token the user creates; chair/admin actions).
7. The app switches to the Worker for writes in `worker` mode; `personal-token` stays.

### Broker slices for a cheaper model: read this first if you are that model
Rules: work one slice at a time and stop after it. Run `npm --prefix app test` and `npm --prefix app run typecheck`
(both must pass) and `npx wrangler deploy --dry-run` from `app/`. Never `git add` or `git commit`. Never log or
return a token, key or GitHub response body (errors carry a status code only). Every new refusal gets a unit
test. Copy the structure of `app/worker/broker.ts` and `app/worker/githubApp.ts` rather than inventing a new
one. Do not change SPEC.md or decide design questions: put the question at the end of your report. Before
coding, read SPEC §5, §7 (the reader), §10 and the code named in the slice, reply with a short plan and wait for
the reviewer. Report: files changed, tests added, anything you were unsure of.

**Slice A: DONE 2026-11-12** (engine `9aabc1d`; on the sandbox a chair comment 201 as the App, wrong set 404,
non-PR 404). `worker/proposals.ts`: `proposalSet` and `postComment` on `repoFetch`, wired into `deps`.

**Slice B: DONE 2026-11-13** (engine `fb61b33`; sandbox probe below still to run). **`POST /api/status`** (set a status, or record the committee's decision). The rules are SPEC §9 Status
(last paragraph) and §5 Status and committee decisions. Read `app/src/core/api.ts` `setStatus` (the
personal-token version), `core/harness.ts` around `statusHistory` (how the reader honors a marker) and Slice A.

1. **Lookup returns more than the set.** Replace `proposalSet(cfg, number): string | null` with
   `proposal(cfg, number)` returning `{ set, kind, open, labels, statuses } | null`, same calls as now:
   - `kind`: base ref `main` is `"proposal"`; a base ref that starts with the same set's prefix is `"amendment"`;
     any other base is `null` (not a proposal of this instance).
   - `open`: `state === "open"` and not merged. `labels`: the PR's label names.
   - `statuses`: the matched set's `statuses:` from the `config.yml` already fetched. Each entry needs an `id`
     matching `/^[a-z0-9-]+$/`, an `applies_to` array of `"proposal"`/`"amendment"`, and optional `roles` (array
     of strings); any malformed entry or a missing list throws (fail closed, 502). Do not import `core/admin.ts`.
   - `Deps.github.proposalSet` becomes `proposal`; the comment endpoint compares `p?.set` and still allows closed
     PRs.
2. **Marker builder moves to a Worker-safe module.** New `core/statusRecord.ts` (imports only `js-yaml`) holding
   `buildStatusComment` and `labelSyncOps`, moved from `api.ts`; `api.ts` re-exports both so its callers do not
   change. In the builder: `dump(data, { lineWidth: -1 })` (no folded lines), and throw when `by` fails
   `isSafeName` or when `note`/`ballot` contains a line break, `<!--` or `-->` (a `-->` would close the marker).
3. **Endpoint** `POST /api/status {set, number, status, date?, note?, tally?, ballot?}`, same order and helpers as
   `comment`. Extra rules, each a refusal with its own test:
   - role for the set must be `member` or `chair` (`MAY.status`), else 403 `forbidden`;
   - lookup null or another set → 404; not `open` → 409 `closed`;
   - `status` not in `statuses` or not applying to `kind` → 400 `bad-status`; the status has `roles` and the
     caller's role is not in it → 403 `reserved`;
   - `date`: `YYYY-MM-DD`, a real calendar date (round-trips through `Date.UTC`), not after today UTC + 1 day;
     absent → today UTC. Inject the clock (`handle(request, deps, now = new Date())`) so tests fix it;
   - `note` ≤ 500 chars, `ballot` ≤ 100: non-empty, one line, no `<!--` or `-->`;
   - `tally`: an object with exactly `yes`, `no`, `abstain`, each an integer 0–1000;
   - `by` is `member.name`; the request cannot send it (unknown key → 400).
   Then post `buildStatusComment(status, {date, by, note, tally, ballot})` with `postComment`, then the labels.
   Comment fails → 502. Label step fails → 201 `{ ok: true, labelSynced: false }` (the comment already stands);
   success → 201 `{ ok: true }`.
4. **Labels.** `syncLabels(cfg, number, add, remove)` in `proposals.ts`: `POST /issues/{n}/labels {labels: add}`,
   then `DELETE /issues/{n}/labels/{encodeURIComponent(name)}` for each, a 404 on delete counted as done. The
   names come from `labelSyncOps(p.labels, status)`: the PR's own labels and a config status id, never request
   text. Wire into `deps` in `index.ts`.
5. **Not in B** (Slice C): `without_objection`, `as_amended`, `reconsiders`, `roll`. Refuse them as unknown keys.

Tests: every refusal above; an `alternate` refused; a `member` setting an unreserved status 201; a `member` on a
reserved one 403; a `chair` on it 201; an amendment status on a proposal 400; a closed and a merged PR 409; a base
ref of another set or a random branch → not a proposal; a malformed `statuses` list → 502; bad dates
(`2026-02-30`, two days ahead, `2026-1-5`); `-->` and a line break in `note`; the marker parses back with
`parseStatusComment` and the reader's `toStatusEntry` (in `core/harness.ts`, export it) honors it as the App;
label failure → `labelSynced: false`; label names encoded in the path.

Reviewer checklist: the kind and statuses come from the repo, never the request; no request text reaches a URL
path; a member cannot record a reserved status by any field combination; the marker cannot be closed or extended
from `note`/`ballot`; comment endpoint behavior unchanged (Slice A tests still pass); bundle builds; no new
dependency. Sandbox probe after review: member and chair statuses on #22 (an amendment) and a proposal, a
reserved status as a member, a status on a closed PR, then delete the probe comments and reset the labels.

**Slice P: DONE 2026-11-14** (engine `0aaaef0`; sandbox probe below still to run). **`POST /api/propose`** (designed 2026-11-14; a new proposal or amendment, written by the App). Rules: SPEC
§5 Branch and PR (working letters, amendment ids, PR body), §9 Highlight to edit (the write sequence and commit
message), §10 The write broker and Identity (Authorship: `proposer_id`), §13. Read Slice B's code first and copy its
shape; read `core/edit/save.ts` `saveNew` (the personal-token version of the same writes). Endpoint only: the
Editor keeps its personal-token path until broker step 7.

1. **Request** `{set, doc, baseSha, text, title, sections, parent?, blanks?}`; any other key → 400.
   - `doc`: a document id from the set's `config.yml` `documents:`. The Worker builds the path
     `texts/<set>/<file>` from config; `file` must match `/^[a-z0-9][a-z0-9._-]*\.md$/` (no slash) or 502.
     No path ever comes from the request.
   - `baseSha`: the blob sha of the document the client edited from (`/^[0-9a-f]{40}$/`). The Worker reads the
     current blob at the base ref (main, or the parent's head); a different sha → 409 `base-moved` (the
     client reloads and shows the difference, SPEC §9).
   - `text`: the whole new document. ≤ 1,000,000 chars, no `\r`, no `<!--`; differs from the base text
     (else 400 `no-change`); the front matter (`bodyStart` in `core/redline.ts`) is byte-identical to the
     base's (else 400 `front-matter`).
   - `title`: 1–120 chars, one line, no `<!--`.
   - `sections`: 1–10 of `{heading, text}`; heading 1–80 chars, one line, not starting with `#`; text 1–10,000
     chars, no `<!--`. Headings outside the template are allowed (SPEC §5).
   - `blanks`: optional `{name: {label, candidates}}`, ≤ 10; name `/^[A-Za-z][A-Za-z0-9]{0,15}$/`; label 1–200,
     one line; candidates 1–20 strings of 1–100 chars, one line; no `<!--` anywhere. Every declared name
     appears as `[[name]]` in `text`, and every `[[name]]` in `text` that is not in the base text is declared
     (else 400 `bad-blanks`).
   - `parent`: an open PR number of the same set (via Slice B's `proposal()`): absent → a proposal on `main`;
     present → an amendment on the parent's head ref. Parent not found, other set → 404; closed → 409 `closed`.
     No depth limit (SPEC §5: a third-degree amendment is warned in the app, not refused). The parent being
     behind is not checked here (the update-branch endpoint comes later).
2. **Role**: `MAY.propose = ["member", "chair"]`; else 403 `forbidden`. Same check order as Slice B.
3. **Lookup additions.** `proposal()` also returns `id` and `cycle` (from the PR body's `<!-- proposal` marker,
   parsed with js-yaml; unreadable → null fields) and `head: {ref, sha}`. An amendment whose parent has no
   readable `id` → 409 `parent-unreadable`. Validate `branch_prefix` in `setBranchPrefix`'s callers in the
   Worker: `/^[a-z0-9][a-z0-9-]*\/$/`, else 502 (it reaches API paths).
4. **Id.** Pure functions in a new `core/proposalRecord.ts` (imports only js-yaml and `core/marker.ts`), each
   with vitest cases:
   - `nextLetter(used: string[]): string`: bijective base 26 (`A`…`Z`, `AA`, `AB`…), one past the highest
     used letter, never a gap (letters are never reused, SPEC §5). Non-letter ids (`4.2`, `5-alt`) are ignored.
   - `nextAmendment(parentId, used: string[]): string`: `<parentId>.a<n>`, n one past the highest `.a<n>`
     directly under that parent.
   The Worker collects `used` by listing `GET /pulls?state=all&per_page=100` (pages until short, at most 20
   pages, else 502) and reading ids from head refs under the set's prefix: `^<prefix>(<id>)-` where the id is
   `[A-Z]+` for letters, and `<escaped parentId>\.a(\d+)` for amendments. For letters, count only PRs whose body
   marker's `cycle` equals the set's `cycle`, or is unreadable (counted, so a letter is never reused by mistake).
   **Claim race**: after creating its branch, the Worker lists `GET /git/matching-refs/heads/<prefix><id>-`.
   If more than one branch claims the id, the branch whose name sorts first keeps it; a loser deletes its own
   branch and retries with a fresh `used` list, at most 3 tries, then 503 `busy`.
5. **Writes**, in order: create the branch `<prefix><id>-<slug>` at the base head (`POST /git/refs`); write the
   file (`PUT /contents/<path>` with `baseSha`, `branch`, message `#<id> <title> — proposed by <name> via
   LibreCanon`); open the PR (`POST /pulls`, title `#<id> <title>`, base `main` or the parent's head ref, body
   from `buildProposalBody`); then `syncLabels` with `status:<default>` (the status with `default: true` that
   applies to the kind; none → 502). A failure after the branch exists deletes the branch (best effort), then
   502. Label failure → 201 `{ok, number, id, labelSynced: false}`; success → 201 `{ok, number, id}`.
   - `buildProposalBody(meta, sections)` and `slugify`, `commitMessage` move from `core/edit/save.ts` to
     `core/proposalRecord.ts` (save.ts re-exports, callers unchanged). Body: `dump(…, { lineWidth: -1 })`;
     meta `v: 1, id, set, cycle, proposer: member.name, proposer_id: member.id, parent?, blanks?`.
   - Branch and PR names use only config values, the assigned id and `slugify(title)` (`[a-z0-9-]`).

Tests (fake fetch, as in Slice B): every 400/403/404/409 above, each its own case; an `alternate` → 403; a
member proposes → 201 with `id: "A"` on an empty repo and the next letter after `A`,`B`,`Z` → `AA`; a closed
`C` still counts; a letter from another cycle does not; an unreadable body counts; amendment ids `C.a1` then
`C.a2`, and `C.a1.a1` under `C.a1`; the claim race (two branches for `D`: the later-sorting one deletes and
retries; three losses → 503); `base-moved`; front matter changed → 400; a `[[X]]` undeclared → 400; the body
round-trips through the reader's `parsePrBody` with `proposer_id` present and not displayed; the commit
message and PR title; no request string reaches a URL except through `slugify` or validated config; a failed
PR create deletes the branch; label failure → `labelSynced: false`. `nextLetter`/`nextAmendment` unit cases
in `proposalRecord.test.ts`, including `Z`→`AA`, `AZ`→`BA`, `ZZ`→`AAA`.

Reviewer checklist: the path, branch and base come from config and the lookup, never the request; nothing is
written to `main`; a member cannot reuse or pick an id; `proposer_id` is the caller's fingerprint; the body
marker cannot be closed or extended from any field; Slice A and B tests pass unchanged; bundle builds; no new
dependency. Sandbox probe after review: a member proposes on `lpo` (gets the next letter), an amendment to it,
an `alternate` refused, a stale `baseSha` → 409; then close the probe PRs and delete their branches.

**Later slices, not designed yet:**
- C: decision fields (`without_objection`, `as_amended`, `reconsiders`, `roll`) + reader + lock rule (§5
  "Editing and withdrawing follow the vote", §13). With them, the `StatusChip` suffixes "· without objection"
  and "as amended" (DESIGN §3). The chip has no field to read until then, so UI slices leave them out.
- Edit and withdraw compare the caller's fingerprint to the PR's `proposer_id` (written by Slice P); the chair
  may withdraw and restore on the author's behalf (SPEC §10 Authorship).
- Fold must refuse any PR whose base is `main` (threat-model note 1).

## UI overhaul (decided 2026-11-12): read this first if you are building a UI slice
The UI is rebuilt screen by screen. **`docs/design/DESIGN.md` is the authority**; read all of it, then open
`app/design.html` in the dev server (the rendered reference; copy its markup and class names). `app/src/tokens.css`
holds the tokens, `app/src/ui.css` the shared classes, `app/src/fonts.css` the two self-hosted fonts. Decisions:
design quality outranks the slow-device concessions (SPEC §2, §8); LP colours in one `--brand-*` block; serif for
rule text, sans for the interface; desktop, tablet and phone, no projector effort; layout and interaction are in
scope, core logic is not.

Rules for the builder are DESIGN.md §12: plan first and wait; one slice then stop; screenshots at 390, 820 and
1440 in both themes, **opened and looked at**, saved to the session scratchpad; tests, build and e2e; never
commit. Execute a slice's plan inline in one session (no subagent per task: the slices are sequential and mostly
one file). Plans live in `docs/superpowers/plans/`.

Done:
0. Foundations. Fonts Latin-only, 149 KB woff2; contrast and 360px tests in `e2e/design.spec.ts`. Margin notes
   appear when the document container is >= 52rem.
1. Shell. Route changes go through `setRoute` in `core/state.ts` (view transition). Left open on purpose:
   Reports has no nav entry until M3; the rate-limit block is untested against a live 429 until live mode
   (broker step 5); the Admin link and person menu gate on joined state until slice 9.
2. Shared components (2026-11-13, engine `0c4edb7`). `Icon`, `Popover` (rect-pinned under its button on
   desktop, bottom centre below 48rem), `StatusChip` (DESIGN §3 mapping, vote hidden below 40rem), `IdChip`,
   `ProcBadge` (`warn` from `procedureFor(...).exceptional`), `statusChipOf` in `core/compute.ts`. Not found
   is the Nolan Chart; `easterEggs` is in the snapshot (absent means on). 274 vitest, 34 e2e, JS 83 KB gz.
   Deferred to first use: `Seg`, `Toast`, `Sheet`.
3. Proposals (2026-11-13). Status filter chips, search, article `<select>` (capped at 11rem so the toolbar is
   one row at 1440; it wraps narrower), groups keyed `<docId>|<token>` and headed by the document's own `## `
   line ("Article VII · Executive Committee"), `.rows`/`.row`, tray, empty states. `BehindBadge short` is the
   row indicator. Ticking rows updates the `selection` atom, so the nav's Combined count shows from this
   screen (it was a slice 1 gap). An amendment whose parent is hidden is promoted to a top-level row. One
   core touch: `articleToken` exported. 274 vitest, 48 e2e, JS 85 KB gz.
   Open: the location label still reads "VII Sec. 4" where DESIGN §7 and the mockup say "Art. V §1"
   (operator to decide; the short form means updating tests). Conflict counts wait for core (see
   "Specified, not built").
4. Redline (2026-11-13). One inline paragraph per changed passage (struck before added), margin notes with id
   links (`linkFor`), blank slots drawn from `[[name]]` markers via `diffWithBlanks` in `core/redline.ts`
   (never by searching for picked values), `.conflict` blocks with per-version Drop, gaps in changes-only
   keyed by base line, `##`/`###` base lines as headings, front matter and the `# ` title skipped
   (`bodyStart`, shared with Bylaws.svelte). 310 vitest, 55 e2e, JS 86 KB gz. Known: an edited heading line
   prints its `## ` inside the hunk (slice 5, below); gap buttons show in Present mode (accepted).

5. Combined (2026-11-14). Rail (Selected first, filter above 12, foot pinned: procedure, "Combining", warnings),
   `Seg`/`Sheet`/`Toast` components, sticky toolbar (Share, Export popover, Present; one More menu on phones),
   summary line, change jumper (`n`/`p`), phone `Selection · N` sheet. A changed passage with a `## `/`### `
   line draws as headings (`passageBlocks` in `core/redline.ts`). Done in build, beyond the plan: the TANSTAAFL
   buffer is `.slice(-9)` (the word has 9 letters); on coarse pointers the rail check cell spans
   both rows (44×46). Done in review: the jumper's landing line counts
   `html`'s `scroll-padding-top` plus the hunk's `scroll-margin-top` (the builder's 800 ms `navLock` timer hid a
   double-counted top bar and is removed); Clean view draws headings and blank slots through the same line
   renderer as the other views (it printed raw `## `). 348 vitest, 77 e2e, JS 90 KB gz (budget 100).
   Known, left for later: the Notice view is today's markup (an empty package reads "below ()"); print is
   slice 10. The unpicked picker's placeholder reads `[[label]]` (accepted: DESIGN §7's "blank's name" rule
   is about the slot in the text, which complies).

6. Proposal (2026-11-14). Header with one meta line, two columns at 64rem (aside: actions, history timeline),
   a bottom action bar with one gold button and a More menu below that, status form and withdraw
   confirmation in `Sheet`s (`Sheet` has an optional footer), toasts for finished writes, amendments and
   alternatives as `.row.no-check`, comments as `.comment`, `fmtDate` in `core/format.ts`. `Popover` opens
   upward when there is no room below. The page's actions are one derived list (`actions` in
   `Proposal.svelte`): slice 9's role gating goes there. Decided: no "vs parent" control (core work), one
   Amend action, empty sections absent, "Set status" keeps its name until the decision dialog. Found in
   review: the rewrite had dropped the Editor's `prNumber` (now restored, with a test); Changes shows changed
   passages only. 351 vitest, 95 e2e, JS 92 KB gz (budget 100).

To build, in order:
7. **Text.** 8. **Editor and `EditPopover`.** 9. **Join and Admin** (with role gating).
10. **Finish:** print styles checked on paper size, delete the old-token aliases and the `button:not([class])`
    rule, sweep every screen against DESIGN §11, record sizes in SPEC §2's measurement.

Slices 6-9 draw only what the code already does. Designs under "Specified, not built" (decision dialog, locking,
report order, minority reports, condition and origin lines) need core and Worker work first; do not build their
screens ahead of that.

Review: the operator looks at each slice in the browser. A design question the guide does not answer goes to the
user; the answer is written into DESIGN.md, and `ui.css`/`design.html` are updated with it.

## Specified, not built
Spec and guide are written; **no code reads any of it yet**, and the fixtures and both snapshot builders are
unchanged.
- In-app help (SPEC §18; decided 2026-11-14): each screen's "?" opens its task page inside the app, never on
  GitHub, and every page says what is done in the app and what happens out of band, in meetings. Needs a
  design before any build: where the pages live and how they reach the app (bundled from the engine's `docs/`
  at build is the likely answer), the route, how the "?" is drawn (DESIGN has no help control yet), and whether
  an instance can add its own pages. No `docs/` task pages exist yet.
- Recorded decisions (SPEC §5, DESIGN §3, §8; decided 2026-11-12, from RONR and the national Platform Committee's
  practice): "Record the committee's decision", outcome line with tally / `without_objection` / `as_amended`;
  counts without names; decided chips carry the vote. Tallies read yes–no–abstain and each report's key says so.
- Roll call on a status record (`roll`), tally computed from it; `members:` roster in config.
- Locking: the author edits and withdraws freely until a decision is recorded, then not at all; `reconsiders`
  unlocks; withdrawn proposals can be restored. The Worker's edit and withdraw endpoints must refuse.
- Alternatives: a `condition:` line, displayed only; recommending several alternatives is allowed.
- `report_order` in the set's `config.yml`, set by the chair by hand; no automatic ordering.
- Minority reports: on by default, `allowed: false` bars them, per-set override, own section in the report;
  `min_signers` per organization in `librecanon.yml` (LPO's bylaws are silent, so 1 by RONR); entry in the
  editor, display on the proposal page.
- The report shows current / proposed / will-read texts per proposal. `origin:` printed under the title of a
  carried-over proposal (page, row, report); struck text before added text everywhere.
- Proposal ids: new proposals get an automatic, permanent working letter (A, B, … AA); the editor no longer asks
  for one. Seeded ids are kept. Also the location label beside every id and the section/plank filter.
- Conflicts on the Proposals list (DESIGN §7, §8): the "N conflicts" count and the row's "conflicts with your
  selection" indicator. Needs a core helper first (every pair for the count; one merge per unselected row for
  the indicator), with its cost measured. UI slice 3 leaves both out.
- Interim record (SPEC §18): any member downloads a zip of everything approved so far (report, snapshot,
  manifest with commit ids and hashes), built in the browser from the snapshot. Can come before M3's editions.

## Sandbox (`LPOregon/librecanon-sandbox`, private)
Its `.github/workflows/deploy.yml` builds from real PRs: pinned engine commit `ENGINE_SHA` (read with the secret
`ENGINE_TOKEN`; deploy keys are disabled on the engine repo), the reader (`snapshot:api`) with the workflow's own
token, then `wrangler deploy --name librecanon-sandbox` to `librecanon-sandbox.morey.workers.dev`, behind
Cloudflare Access (policy `committee`, one-time PIN). To bump the engine, change `ENGINE_SHA`. Secrets/variables:
`CLOUDFLARE_API_TOKEN` (Editor on that one Worker, expires 2027-11-11), `ENGINE_TOKEN` (personal, read-only
Contents on the engine, expires ~2027-11-11), `CLOUDFLARE_ACCOUNT_ID`, `POLICY_AUD`, `GITHUB_REPO`.

Status markers (SPEC §5): the reader honors one only from a listed bot or an account with write/admin permission
(the permission endpoint), not `author_association`. Open: whether the workflow's `GITHUB_TOKEN` (contents: read)
may call that endpoint. A 403 fails the build with a message naming it.

## Repos and domains (decided 2026-11-12)
Three repos: engine `LPOregon/librecanon`; sandbox data `LPOregon/librecanon-sandbox` (stays on workers.dev); LPO
prod data `LPOregon/librecanon-lpo` (pending). Prod will be served at `lpo.deathbutt.org` (decided 2026-11-13: the
host names the instance, not the engine; not live yet). Each data repo gets its own GitHub App, created with
`tools/create_github_app.py`. No custom-domain route in the engine's `app/wrangler.toml` (the sandbox deploys from
it too); it goes in prod's own deploy. Order: Access application for the hostname first, then the route with that
application's `POLICY_AUD`.

## Threat model (report in `threat-model/2026-11-11-deep-web-2/report.md`, local only)
Notes and where each lands:
1. Fold merges a PR into its base: the fold endpoint must refuse any PR whose base is `main`.
2. Name injection into the trusted marker: DONE in the comment endpoint (`isSafeName`, `core/marker.ts`) and in
   the `members.yml` read. Every later endpoint that writes a marker uses `buildIssueComment`.
3. Deploy token exposure ACCEPTED 2026-11-12 (SPEC §20); token scoped to the instance's Workers, expiring within
   a year.
4. Static files on private instances (SPEC §10, §15, §20; public sites must not spend the 100k/day Worker cap on
   reads). Build: the deploy sets `run_worker_first` from `librecanon.yml` `visibility`: `["/api/*"]` for
   public/redacted, `["/api/*", "/data/*"]` for private and for a missing or unknown value, and passes the same
   value as the Worker variable `VISIBILITY`. The Worker serves `/data/*` via `env.ASSETS` only after the Access
   check unless `VISIBILITY` is public/redacted (unset or unknown counts as private), with
   `cache-control: private, no-store`. The caller's fingerprint must also be in `members.yml` (5-minute cache);
   Access session 24 h. Unit tests: private + no token refused, private + valid token served, public served
   unchecked, unset treated as private; a deploy-config test that a missing `visibility` yields the private list.
5. Edited App records (SPEC §10 Identity, §7 step 4, §13): not `updated_at`. The reader reads GraphQL `editor` by
   node id, 100 per query, for App-authored PRs and comments; last editor not the App → unverified, markers
   ignored. The Worker refuses to rewrite a PR body another account edited last. Confirm `editor` on the sandbox.
6. Access-policy sync (SPEC §10 Members and roles, §13), broker step 6. Add = policy then file; remove = file then
   policy; every change tidies (fingerprint each policy address, remove those not in the file); "Check sign-in
   list" on demand; a failed step is reported, never retried silently. Tidy only on a valid file with an admin,
   only when the caller was found in that file by fingerprint, never removes the caller, and holds a removal of
   more than half the addresses for an admin's confirmation. Bootstrap: SPEC §15 step 5.
7. `redacted` is not in the real reader, and roll-call names are not on its redaction list: reader work.

Also decided:
- Per-person write limit ~20/min via Cloudflare's rate-limiting binding keyed on fingerprint; confirm free-plan
  availability first (SPEC §10, §16).
- Before 1.0: a workflow flagging commits to `main`, members-file changes and status markers not made by the App
  (SPEC §20).
- Ready now (Sonnet): link policy treats any link that resolves off-origin as external (`//`, `/\`, `\\`); deploy
  workflow queues instead of cancelling; editor drafts follow "Remember this device" and clear on Leave.
- After the broker is feature-complete: Grim Prompter change review against this model.

## Traps
- `ui.css` is global, so its class names (`.row`, `.conflict`, `.chip`, `.label`, `.meta`, `.id`, `.note`, `.gap`,
  `.title`, `.status` ...) hit any unconverted screen that uses the same name. `Redline.svelte`'s old conflict
  class is renamed `old-conflict` until slice 4 (Proposals' `old-row` is gone since slice 3). Before adding a class to `ui.css`,
  grep the unconverted screens for it.
- Svelte `{@const x = $store}` does NOT subscribe; use `$derived($store)`.
- `npm run typecheck | tail` masks failures; check the real exit code (`set -o pipefail`).
- vite preview holds its port; kill it before Playwright runs. e2e runs the built app: rebuild first.
- `pull_request_target` workflows must pin `ref: main`; never check out PR code.
- The CSP allowlist lives in three places: `app/index.html`, SPEC §10, SPEC §20.
- Browser storage keys are `librecanon/…` (renamed from `bylaws-broker/…`; nothing was deployed).
