# LibreCanon — spec v1

License: **The Unlicense** (engine code only; texts and seed data belong to their organizations). Repos: engine `LPOregon/librecanon`
(also the instance template); LPO instance `LPOregon/librecanon-lpo`.

A small web app for platform and bylaws committees to draft, compare and combine proposed amendments,
between meetings and during them. Desktop, tablet and phone are the design targets; existing Present
mode remains available without a separate projector redesign (§8). Proposals live as git branches and
pull requests in a GitHub repo; the app is a static Svelte site (§15). Committee
members never touch GitHub: they sign in with an emailed code and the instance's Worker writes
for them (§10). Only the admin, who sets the instance up and imports adopted text, needs a
GitHub account.

Name: **LibreCanon**. Visual design is governed by `docs/design/DESIGN.md` (§8); the working reference is
`app/design.html`. (An earlier design canvas on claude.ai is superseded.)
LibreCanon is built **once** as an engine and run by **many organizations**, each in a repo it
controls (state and local LP affiliates, the LP Radical Caucus, others). §15 defines that
split; read it before §3. The first instance is the Libertarian Party of Oregon (2025 bylaws,
2027 proposals), in a repo under the LPOregon org.

## 1. Problem

The committee works in a Google Doc. Each proposal restates whole sections with inline
strikeouts, so:

- it is unclear which proposal amends which, or which are alternatives to each other;
- nobody can see what the bylaws would say if a chosen set of proposals passed together;
- proposals that restate the same section silently undo each other when combined, while
  proposals that only *look* like they collide (copied context) actually combine fine.

LibreCanon fixes this by storing every proposal as a precise change to a single base text,
and computing any combination on demand.

The documents can be bylaws, rules or a party platform. A platform differs in shape, not in
kind: its amendments are whole-plank additions and deletions, or sentence-level edits within a
plank, and both are ordinary edits to the same line-based merge (a plank is a block of lines).
Nothing in the engine changes for it; the document's `kind` and `structure` (§15) only choose
the labels.

## 2. Decisions already made

| Decision | Choice |
|---|---|
| Storage | GitHub holds the application records; no database. Cloudflare runs the instance's site/write-broker Worker (§10) and a separate scheduling/dispatch Worker (§15), replacing the earlier "no server" rule. |
| Distribution | One engine repo publishes versioned releases; each organization has its own instance repo with its data, config, members file and GitHub App (§15). Nothing is LPO-specific in the engine. |
| Proposal = | One branch + one pull request. |
| Amendment to a proposal | PR whose base branch is the proposal's branch (primary amendment), then secondary amendments. Third-degree drafting is warned about but not refused (§5). |
| Hosting | Cloudflare (a Worker serving static assets) behind Cloudflare Access (private by default; a public committee can open it). |
| Viewers | No GitHub account or API calls needed; read the static snapshot (§7). A private instance still requires Access sign-in and membership (§10, §15). |
| Committee members | No GitHub account. They sign in through Cloudflare Access with an emailed code; the instance's Worker holds the GitHub credential and writes for them, so identity and roles are real (§10). Someone with a GitHub account can also act as themselves (`personal-token`, §15). |
| Admin | Flagged in the members file (§10). Imports adopted text and changes configuration through the Worker; uses a personal GitHub token only for first setup. |
| Discussion | In the app: comments are posted as PR comments, with the member's assigned name (§9, §10). |
| Committee lifetime | One committee per convention cycle, active ~6–10 months (§11). |
| Procedure model | Robert's Rules (LPO Art. XIX adopts the current RONR). §5. |
| Text format | Markdown, one sentence per line (§4). |
| Merge | Custom overlap-only three-way merge in the browser (§6), **not** git merge. |
| Reference implementation | `tools/check_seed.py` (Python). The TypeScript merge must reproduce its results on `fixtures/`. |
| Stack | Vite, Svelte 5, TypeScript, Vitest. Hash routing. No UI framework required. Ported from React 19 (plan: `docs/superpowers/plans/2026-11-09-react-to-svelte.md`). |
| Slow devices | Viewers may be on old devices with spotty connections. Target: ≤ 100 KB gzipped JS on first load — a target, not a veto. A modern UI that costs more is acceptable if the shell still paints immediately and the app stays usable on Slow 4G; judge each addition on that test. The snapshot is fetched once and shown before any API call. Measure with `vite build` on every release and record the number. Don't use the standard AI design playbook; think about the end user. Decided 2026-11-12: design quality comes first. The application must be of award-winning quality, and the slow-device concessions give way where they conflict with that: self-hosted webfonts and designed motion are allowed (§8). What does not give way: the shell paints before the snapshot or any font arrives, text is readable in a fallback font at once (`font-display: swap`, no layout shift), and no third-party UI asset request is made (permitted GitHub API access follows §10). Fonts and CSS do not count against the JS target; fonts have their own budget of 200 KB woff2. |

## 3. Repo layout

This section describes the **engine** repo as it stands during initial development (it also
temporarily holds LPO's data). §15 describes the instance repo that the LPO data moves into.

```
SPEC.md                    this file
CLAUDE.md                  working notes for coding sessions
texts/<set>/<file>.md      current adopted text (base) of each document in the set, one file
                           per `documents:` entry of config.yml
texts/<set>/config.yml     set metadata, current cycle, `documents:` with each one's rules
librecanon.yml            (instance repos only, §15) instance configuration; this engine repo has none
members.yml                (instance repos only) names, roles and email fingerprints (§10)
reports/<set>/<cycle-slug>/front.md          report front matter: cover letter, members, process (§18)
reports/<set>/<cycle-slug>/editions/<slug>.yml an edition's record, written when published (§18)
reports/<set>/<cycle-slug>/editions/<slug>/    its PDFs and edition.json, rendered by editions.yml (§18)
                           (these live on the branch `reports/<set>/<cycle-slug>`, not on main)
docs/                      (to build) end-user docs; docs/videos/*.spec.ts record the clips (§18);
                           docs/superpowers/ holds the working plans
seed/lpo-2027.yml          the committee's existing proposals as exact edits
fixtures/<set>/            <doc>/<id>.md (each proposal's full text of each document)
                           + combos.json (expected merges per document); generated
tools/bylaws2md.py         PDF text -> Markdown importer (pdftotext -layout input)
tools/check_seed.py        seed validator + reference merge; regenerates fixtures
tools/test_merge.py        self-check of the reference merge on cases the seed does not reach
tools/build_snapshot_local.py  builds data/snapshot.json from the seeds (dev, tests, current deploy)
tools/test_redact.py       self-check of --redact-authors (§15, Visibility)
tools/reset_sandbox        (to build) resets a dev/test instance (§15)
tools/verify_import.py     (to build) word-sequence check of an import against its PDF text
app/                       the Vite + Svelte app; `src/core/` is framework-free (CLAUDE.md)
                           (seeding: Admin › Seed in the app, and `tools/seed_repo.py` for a dev
                           instance; seed format and existing seeding limits in §12)
app/e2e/                   Playwright end-to-end tests
app/src/core/read.ts       the reader: real PRs to a Snapshot through the GitHub API (§7)
app/scripts/build-snapshot.ts runs the reader in CI (`npm run snapshot:api`) and writes data/snapshot.json
                           and data/version.json; the deploy workflow still builds from the seeds until
                           an instance repo runs it (§15)
tools/seed_repo.py         seeds a dev instance repo with one PR per proposal (§12)
tools/compare_snapshots.py the reader's parity check against the seed-built snapshot (§7, §13)
tools/exercise_sandbox.py  sets up and verifies amendment, behind and comment cases on a dev instance (§12)
.github/workflows/deploy.yml snapshot + build + deploy to Cloudflare (§15)
app/worker/                the site Worker's script: `/api/*`, the write broker (§10)
workers/dispatch/          Cloudflare Worker cron that fires `repository_dispatch` (§15)
HANDOFF.md                 notes for the next session
.github/workflows/editions.yml (to build) renders an edition's PDFs on its tag (§18)
```

`main` holds the **currently adopted** document text. Those document files change only when an admin
imports the organization's adopted text: at setup and after a convention (§19). Membership and
configuration changes also commit to `main` (§10); they do not change the adopted document text.

## 4. Text conventions

A document file (`texts/<set>/<file>.md`, as listed in `config.yml`):

```
---
title: Libertarian Party of Oregon Bylaws
source: <url of signed PDF>
adopted: 2025-10-15 (LPO Board of Directors)
---

# Libertarian Party of Oregon Bylaws

## Article VII – Executive Committee

### Sec. 5. Meetings

Regular meetings of the Executive Committee shall be convened ...
Special Meetings of the Executive Committee may be called ...
```

- `##` = article, `###` = section (`Sec. N.` plus title when the source has one).
- Body: **one sentence per line**; blank line between paragraphs and between list items.
  Markdown renders consecutive lines as one paragraph, so display is unaffected, but merges
  and diffs work per sentence.
- **Blank lines:** never two in a row, and none at the start of a document. Save normalizes
  them (§9); `tools/check_seed.py` rejects a base or proposal text that breaks the rule, so a
  merge is only ever given valid texts.
- List items like `(a) ...` are one per line.
- Abbreviation periods (`Sec.`, `Art.`, `v.`, `U.S.`, `Comm.`) do not end a sentence. The
  sentence splitter in `tools/bylaws2md.py` (`split_sentences`) is the rule; port it to TS.
- Location of a line = nearest preceding `##` and `###` headings. Used for "articles touched"
  and the amendment-procedure badges.
- **Documents.** A set always lists its documents in `texts/<set>/config.yml` under
  `documents:`; a set with one document lists one. Each entry has `id` (stable: used in
  fixture paths, URLs and the snapshot), `file` (relative to the set folder), `title`, and
  optionally `kind`, `structure`, `amendment_rules` and `default_rule` (§15). A body may amend
  several documents together (the LP national committee's report amends the Bylaws and the
  Convention Special Rules, and single proposals change both: in the 2026 Bylaws Committee Report,
  Proposal 4 and Proposal 8 each amend Article 15 and Rule 8, and the national test seed encodes
  both; checked 2026-11-14), so a proposal branch may change
  any of them. Line numbers, edits, merges, redlines, conflicts and citations ("Rule 8
  Section 2") are all **per document**; a selection's status is the worst across its
  documents. A seed edit names its document with `doc:` (optional when the set has one).
- **Blanks** (RONR "filling blanks"): `[[name]]` in proposal text, e.g. `no fewer than
  [[X]] registered members`. Candidate values live in the proposal metadata (§5). Rendered as
  a blank chip; the Combined view lets the viewer pick a candidate (part of the selection
  state). The merge treats `[[X]]` as ordinary text; substitution happens at render time.

**Members never have to know this.** On save, the app re-splits edited paragraphs into
sentence lines with the same splitter (§9).

**Importing another document set:** `pdftotext -layout file.pdf raw.txt`, then
`tools/bylaws2md.py raw.txt --title ... --source ... --adopted ...`, then
`tools/verify_import.py` (word-sequence comparison against the raw text; the LPO import was
3,646 words, 0 differences). Expect to tune the importer's regexes per organization; never
hand-edit without re-running the comparison.

## 5. Proposals and amendments

### Mapping to Robert's Rules

| In the app | RONR |
|---|---|
| Proposal (PR based on `main`) | Proposed bylaw amendment; a main motion at convention. |
| "Amend this proposal" (PR based on a proposal) | Primary amendment. |
| Amendment to an amendment | Secondary amendment. A third level is not in order under RONR: the app **warns** when someone starts one ("This would be a third-degree amendment; fold the amendment it builds on first, or amend the proposal directly"), but allows it, since committee drafting is informal. |
| Alternatives (#4.0 / #4.1, #5 / #5-alt) | Substitutes. |
| Blank with candidate values (#4.1's X) | Filling blanks: any number of values can be considered without hitting the two-level limit. |
| "Friendly amendment" | Not a RONR concept. An amendment takes effect only by **committee decision** (below); the proposer cannot fold one in alone. |
| No seconding anywhere | RONR committee / small-board rules: motions need no second; informal discussion allowed. |

### Branch and PR

- Branch: `<set>/p/<id>-<slug>`, e.g. `lpo/p/4.2-voting-seasoning`.
- The branch changes only the set's document files under `texts/<set>/` (one `bylaws.md`, or
  the files `config.yml` lists under `documents:`, §4).
  A single proposal may coordinate several passages within one document or across documents in the
  set (§9); it has one working id, title, explanation and committee decision, not one of each per passage.
- PR base: `main` for a proposal, or the parent's branch for an amendment.
- PR title: `#<id> <title>`, e.g. `#4.2 Voting members seasoning requirement`.
- **Proposal ids are working letters.** The app assigns a new proposal the next unused letter of
  its set and cycle (`A` … `Z`, `AA`, `AB`, …). The letter is permanent: never edited, never reused
  after a withdrawal, never renumbered, and it carries no meaning. Numbers are kept for the
  **report number** (`report_number`, §17), the order the committee wants proposals considered,
  which may change between drafts: "Proposal C is item 3". Relationships live in metadata
  (alternatives, parent), not in the id. Letters restart each cycle; a carried-forward proposal
  gets a new letter and its `origin` records the old one ("C, 2027").
- **Location is a label, not part of the id.** Wherever an id is shown, the sections or planks the
  proposal touches are shown beside it ("C · Art. VII §5", "C · Art. VII §2–3"), computed from its
  text, so the label stays true when the proposal changes (§8). A section-based id was considered
  and rejected (2026-11-11): about a third of the test proposals touch several sections or
  documents or add a new one, and an id that names a section goes stale when the text changes.
- **Imported ids are kept.** Ids are free-form strings, so proposals seeded from an existing
  document keep the ids the committee knows (LPO 2027: `1a`, `4.2`, `5-alt`).
- Amendment ids: `<parent id>.a<n>`, e.g. `C.a1`, `C.a1.a1`, assigned the same way (not editable).
- PR body:

```
<!-- proposal
v: 1
id: "4.1"
set: lpo
cycle: "2027"
proposer: Jane Doe          # written by the Worker from the member's sign-in (§10)
proposer_id: 9f2c…          # written by the Worker: the author's `id` in members.yml (§10, Authorship)
alternatives: ["4.0"]       # optional; must be symmetric
condition: "Only if #16 does not pass"   # optional; one line, displayed, never evaluated (Relationships)
report_number: "10"         # optional; position in a report, sorted naturally (§17)
origin: "Proposal 10, 2024 report"   # optional; a carried-over proposal (§17)
minority_report:            # optional; this proposal substitutes for `for` (§17). It counts as a
                            # minority report only with at least the organization's `min_signers` (below)
  for: "4"
  signers: [Jane Doe]
blanks:                     # optional
  X:
    label: Minimum registered members to nominate a non-Libertarian
    candidates: ["10"]
-->

## Justification
...

## Problems
...

## Notes
...
```

The HTML comment is invisible on GitHub. Parse it with js-yaml (marker name is fixed so
renaming the app never changes stored data); sections by `##` heading. Versioning and what a
writer must preserve: §15, Format versions.

The body after the marker is one section per `##` heading. `config.yml` lists the instance's
headings in `template: [{ heading, role?, required? }]`; `role` is `rationale`, `proviso` or
`notes`, so the report export can find the proviso (the effective date) whatever the instance
calls it. The editor offers the headings in order and warns about a missing required one; a
heading outside the template is kept as written. LPO's template is Justification (rationale,
required), Problems, Notes (notes); the national committee's is Problem, Solution, Benefit,
Proviso (proviso).

### Status and committee decisions

Proposals and amendments share one status mechanism. The set's `config.yml` lists the
vocabulary (LPO's):

```yaml
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], decided: true, in_package: true, roles: [chair] }
  - { id: not-recommended, label: Not recommended, applies_to: [proposal], decided: true, roles: [chair] }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: adopted, label: Adopted, applies_to: [amendment], decided: true, enables_fold: true, roles: [chair] }
  - { id: rejected, label: Rejected, applies_to: [amendment], decided: true, roles: [chair] }
  - { id: ratify, label: To ratify, applies_to: [proposal], decided: true, in_package: true, roles: [chair] }
```

- `applies_to`: a proposal is a PR based on `main`, an amendment one based on a proposal.
- Flags, each optional: `default` (the status a new PR starts in; one per kind), `in_package`
  (proposals in it form the committee's package: "Select package", the Notice, §8),
  `carry_forward` (New term offers to carry these into the next cycle, §19) and
  `enables_fold` (an amendment in it shows "Fold into #parent").
- An `id` is lowercase letters, digits and hyphens, unique in the list: it appears in GitHub
  label names. The PR carries the label `status:<id>`, which mirrors the current status derived under
  the decision and reconsideration rules below, not blindly the last raw comment.
- PR statuses record the committee's stage. What the convention adopted is the text the
  organization publishes (§19); a config may add outcome statuses ("adopted at convention",
  "failed", "not reached") for the record. Carry-forward sets `ratify` on a first-passage item
  (§19); it is not the kind's `default`, which is where a new PR starts.
- A status may be **reserved**: `roles: [chair]` on its definition means only that role may
  record it (§10). Without `roles`, any `member` or `chair` may. LPO reserves `recommended`,
  `not-recommended`, `adopted`, `rejected` and `ratify` for the chair: every status that decides
  something or puts a proposal in the package is reserved.
- **Decision meaning is explicit** (decided 2026-11-14): `decided: true` means the status records a
  substantive committee decision; absent or false means an ordinary workflow status. `roles`
  controls only who may record it, never whether it binds wording or locks an item. Package and
  fold flags keep their existing purposes, not permission or decision inference.
  A chair-only administrative status is not a decision unless explicitly marked. A decision's
  wording binding, outcome presentation and decision lock follow `decided`, regardless of whether
  `roles` restricts its recorder. LPO keeps all seven names and its existing chair reservations.
  An ordinary status change cannot clear a decision lock or replace its outcome; use the authorized
  reconsideration path. Implementing this change migrates all set configurations and readers
  together; there is no fallback that infers decision meaning from `roles`. It raises the format
  version of `config.yml` and of the snapshot (§15, Format versions; decided 2026-11-14). A newer
  app accepts a v1 snapshot for reading but its decision meaning is unknown, never inferred from
  roles or other flags, and it cannot authorize writes. New snapshot builds and writes require
  migrated v2 configuration; an older engine refuses v2 with the "upgrade the engine" message.
  Each existing status is classified explicitly when its configuration is migrated. This release
  takes the 14-day wait for a data-format step of the unattended update (§15).
- Setting a status posts a comment (by the instance's App, or the person's own account in `personal-token` mode, §10): a `<!-- status ... -->`
  marker, versioned like the PR block (§15), holding the `Recorded` fields (§7), then a
  readable line.

  ```
  <!-- status
  v: 1
  status: adopted
  date: 2026-11-08
  by: Jane Doe
  note: Reconciles 4.0 and 4.2
  tally: {yes: 5, no: 1, abstain: 0}   # optional; counts alone are enough, no names needed
  without_objection: true              # optional, instead of tally/roll: decided by unanimous consent
  as_amended: true                     # optional: the text decided on includes folded amendments
  reconsiders: 2026-11-01              # optional: this decision replaces the one recorded on that date
  roll:                                # optional roll call; when present the tally is computed from it
    - {member: Jane Doe, vote: yes}    # vote: yes | no | abstain | absent
    - {member: Sam Roe, vote: no}
  ballot: "2026-11 #7"                 # optional
  -->
  Committee status (2026-11-08): adopted — Reconciles 4.0 and 4.2 — recorded by Jane Doe
  ```

  The trusted status comments in order are `statusHistory`. The latest valid transition sets the
  current status and its mirrored label, subject to the decision and reconsideration rules above
  and below. A later ordinary entry cannot supersede an unreconsidered substantive outcome or its
  lock; retain that decision separately in history and outcome presentation. An authorized
  `reconsiders` record returns the item to its kind's default and releases the earlier lock.
  Routine status records may omit optional fields. New substantive decisions also require the
  exact-wording binding below.
- **A decision is the committee's, and is shown that way** (decided 2026-11-12, from RONR and from the
  national LP committees' practice, see "Practice this follows" below). The action on a `decided` status
  is labelled "Record the committee's decision", never "Set status": the chair or recorder writes down
  what the committee voted, they do not decide it. Wherever a decided status is shown with room for it
  (the proposal page, the reports, a list row at wide widths), it carries its outcome the way committee
  reports print it: "Recommended 9–3–1 · 3 Mar 2026" (yes–no–abstain; the national reports print three numbers without naming them, so this order is the
  app's own and the formatting key of every report states it), "Recommended without objection",
  "Recommended as amended 11–2–0". `without_objection` records unanimous consent and excludes `tally`
  and `roll` (a marker with both is treated as `without_objection` unset). `as_amended` is set by the
  app when the proposal has folded amendments at the time of the decision; the recorder can clear it.
- **Voting and quorum guidance** (decided 2026-11-14). Committee recommendation requirements,
  committee quorum and convention adoption requirements are separate, explicitly labelled rules.
  Each states its denominator and governing-rule basis, in plain language. Quorum is configured
  for the organization and the particular body/set; there is no universal LP or RONR quorum
  assumed by the engine, and a tally does not establish attendance, eligibility or quorum.
  The recorder confirms the applicable rule and records the outcome reached outside the app.
  LibreCanon does not infer passage, reject a recorded outcome or certify quorum from counts alone.
  Document `amendment_rules` / `default_rule` describe convention adoption, not committee passage.
  Where the requirement depends on the action (for example, deleting a whole platform plank versus
  adding or amending one), article matching alone cannot select it: show the applicable alternatives
  and have the recorder confirm the rule, without building a parliamentary decision engine.
  Missing or incomplete guidance says "Rule not configured"; it never silently supplies a majority
  or quorum default. Organization-specific values belong in configuration, not in engine code.
- **A decision binds exact wording** (decided 2026-11-14). Every new substantive decision on a
  proposal or amendment preserves the proposal head commit and the comparison-base commit it
  concerns, across all affected documents. For a proposal the base is the adopted-text commit;
  for an amendment it is the parent's revision against which that amendment was decided.
  These are immutable commit ids, never moving branch names or an in-memory rebase.
  The record also freezes the blank definitions (labels and candidate lists) and any values
  that formed part of the decision. A reader's exploratory blank choices are never copied into
  a decision implicitly; the recorder confirms what the committee decided. An unresolved blank
  remains visibly unresolved, not silently filled with a default.
  Git history and the existing archives must retain the referenced material, so the decision's
  wording remains readable after later edits, folds, rebases, branch deletion and term changes.
  **Retention is by a durable ref** (decided 2026-11-14): recording a decision or a formal
  consideration also creates a Git ref for the bound head commit, under
  `refs/librecanon/bound/<proposal id>/<n>` (`n` counts that proposal's bindings from 1), in the
  same operation. The ref is never moved or deleted by the app, is not a branch and is not shown
  as one. If the ref cannot be created, nothing is recorded. The comparison base needs no ref of
  its own when it is a commit on `main`; an amendment's base is its parent's bound or current
  head, which gets a ref the same way if it has none. Readers resolve wording through these
  refs, never through a branch name. `personal-token` mode creates the same refs with the user's
  token.
  **Viewers read bound wording from the snapshot** (decided 2026-11-14): the snapshot builder
  resolves each binding through its ref and stores that revision's edits beside the decision or
  consideration entry (§7), so "View decided wording" works for every viewer, signed in or not,
  with no Worker read. A binding whose edits equal the proposal's current edits stores a marker,
  not a copy. A binding whose ref cannot be resolved is shown as "Exact wording unavailable";
  the reader never falls back to the current head. If bound wording ever makes the snapshot too
  large, move it to a second static file fetched on demand; do not add a Worker read for it.
  A later revision never transfers an earlier vote to new wording. The page distinguishes the
  wording attached to a decision from the proposal's current wording and lets members open it;
  a later committee-approved amendment has its own revision-bound decision, without rewriting
  the original vote. Existing records without a binding remain in history, explicitly labelled
  "Exact wording not recorded"; the reader never guesses their wording from today's head.
  This binding does not change when an author may edit or withdraw (§5 below).
- **Three kinds of status, by what they do,** which is also how they are drawn (§8, DESIGN.md §3):
  undecided (`decided` absent or false); decided and in the report (`decided: true` with `in_package`,
  or `enables_fold` for an amendment); decided and not in the report (`decided: true`, neither flag). A proposal the committee
  does not recommend is settled, not condemned: it is drawn quietly, and it leaves the report's main
  body for the appendix (§18). Labels stay the organization's own ("Adopted", "Approved" and "Passed"
  are all in use for the same thing).
- **Drafting and formal consideration** (decided 2026-11-14; replaces the earlier
  "editing and withdrawing follow the vote" rule). The author may freely revise or withdraw a
  circulating draft; informal discussion alone does not freeze it. When a revision is formally put
  before the committee, in a meeting or an authorized email ballot, the chair records **Mark under
  consideration**, binding the exact wording as above. Author Edit and Withdraw are then absent,
  and the Worker refuses them. This applies to proposals and amendments independently.
  Members may still propose amendments to the fixed wording; doing so does not unlock the parent.
  An adopted amendment may be folded through the existing committee-authorized path, preserving the
  earlier wording and recording the resulting revision; ordinary author edits and automatic base
  updates cannot silently replace the wording under consideration.
- **Return to drafting** is a chair action before a substantive decision, not a unilateral
  procedural override. The chair records the committee's permission to release the pending wording
  for revision or withdrawal, including unanimous consent where appropriate. The record identifies
  the pending wording, who released it, when, and the authorization. Author editing is available
  again; placing revised wording before the committee freezes a new revision. The earlier pending
  wording and release stay in history, and the action never discards child amendments or decisions.
  These actions record business conducted outside the app; they do not run a meeting or a ballot.
- **After a decision**, the text remains locked against ordinary author Edit and Withdraw.
  There is no generic Return to drafting: a change requires the appropriate committee-authorized
  amendment or reconsideration process, retaining the earlier decision. The existing `reconsiders`
  record returns the item to its kind's default status and releases its earlier consideration lock;
  formally putting it before the committee again freezes a new revision. Who may move or authorize
  these procedural acts is the committee's business; the chair records what happened. The app
  enforces the same rules in `personal-token` mode, though GitHub itself would allow a push.
  Restoration never bypasses a remaining consideration or decision lock.
- **A withdrawn proposal can be restored** by its author or the chair while its cycle is open (the
  Worker reopens the PR); it returns with the status it had. Its history shows both events.
- **Roll call.** The recorder may enter how each member voted (`roll`). The names come from the
  set's roster in `members.yml` (§10) when the instance has one, else they are typed. When a roll is present
  the tally is computed from it (`absent` counts toward none of the three) and a stored `tally`
  that disagrees is ignored. The roll is what the recorder entered, not each member's own act;
  the app still runs no ballot. In-app ballots, one vote per signed-in member, are a later
  version and depend on the write broker (§10, §17).
- **Minority reports.** The minimum number of dissenting members needed to file a minority
  report is the organization's rule, so it is set once per organization, in `librecanon.yml`:
  `minority_report: { min_signers: 2, basis: "Bylaws Art. X Sec. Y" }` (§15). Where the bylaws
  are silent, the parliamentary authority governs: RONR sets no minimum, so the default is 1,
  with `basis: RONR`. (Under RONR, presenting a minority report is by the assembly's leave; that
  is the convention's business and the app does not model it.) The rule is asked at instance
  setup and confirmed when each committee starts, in case the bylaws changed (§11, §15). A
  proposal whose `minority_report` has
  fewer signers shows "Needs N more signers" and is not printed as a minority report (§18).
  A set may override the organization's rule in its own `config.yml` with the same `minority_report:`
  key, because one organization's committees can differ (the national LP requires four members of its
  Platform Committee and two of its Bylaws Committee). In the reports a minority report is printed in
  its own section after the package, not inline, and the majority proposal carries a line pointing to
  it (§18).
  Minority reports are **on by default** (RONR permits them; decided 2026-11-12). An organization whose
  rules bar them sets `minority_report: { allowed: false, basis: "Bylaws Art. X Sec. Y" }`: the app then
  offers no way to file or sign one, and a proposal carrying `minority_report` is shown as an ordinary
  proposal with the note "Minority reports are not permitted (basis)". `allowed` defaults to `true`.
  With a roster (`members.yml`, §10), each signer must be on it; when the `for` proposal has a roll call,
  a signer not recorded as voting against it is flagged, not refused.
- The build honors a status marker only on a comment authored by the instance's App (listed under `bots`, §10) or by an account whose permission on the repo is `write` or `admin` (`GET /collaborators/{login}/permission`, the highest grant across repo, teams and organization; `maintain` counts as write). `author_association` is not used: GitHub defines MEMBER by organization membership alone, so a read-only member would pass. A marker posted by anyone else renders as an ordinary comment and never enters `statusHistory`. The Worker posts as the App, which is listed; a `personal-token` user must have write permission.
- **Fold in:** only an amendment whose status has `enables_fold` shows "Fold into #parent",
  which merges its PR into the parent's branch (`PUT /pulls/{n}/merge`). Folded amendments
  show in the parent's history ("includes #4.0.a1, adopted 2026-11-08").
- A PR closed without merge = withdrawn, except `cycle-closed` (closed at cycle close: shown in
  the past cycle's view, not the Withdrawn filter) and merged PRs (folded amendments — never
  withdrawn). Withdrawn overrides the status label for display and selection:
  the PR appears only under the Withdrawn filter (not All, not its stale status), cannot be
  selected in Combine (drops out of a shared-link selection with a "#x was withdrawn" notice),
  and never shows conflicts with other proposals. Its page stays reachable by direct link with a
  Withdrawn banner; history and discussion remain part of the record.

### Relationships

- **Parent** = the PR's base branch, if it is another proposal's branch. **Depth** = number of
  ancestors (proposal 0, primary amendment 1, secondary 2).
- **Alternatives** = declared in metadata. Selecting two alternatives together triggers a
  warning even when their text combines cleanly (4.0 and 4.1 do). Alternatives are separate,
  independent proposals, each shown against the current text. The committee **may recommend more than
  one** of a set of alternatives; the app does not prevent it. A proposal may carry `condition:` in its
  PR block, one line of plain text printed under its title wherever it is listed and in the reports
  ("Only if #16 does not pass"); the app displays it and does not evaluate it.
- **Report order** (decided 2026-11-12). The order in which the package is presented and considered is
  the committee's to set, by hand: `report_order: ["4", "7", "2"]` in the set's `config.yml`, changed by
  the chair from the Proposals screen ("Set report order", drag or move up/down). Package proposals not
  listed follow the listed ones in document order (by the first place each changes), which is also the
  order when the list is absent. Nothing is ordered automatically by size or kind. Member ranking to
  inform the order is v1.1 (§17).
- **Children** = PRs whose base is this proposal's branch.

Selecting a child automatically includes its ancestors (shown as "included via #x").

### Keeping proposals current

A proposal is **behind** when the branch it was built on has moved on: its base `main`, or for
an amendment its parent's branch, has commits the proposal lacks
(`GET /repos/{o}/{r}/compare/{proposal}...{base}` → `ahead_by > 0`; the response names the
merge base). The diff against the moved base is never shown as is: the base's own change would
read as a reversion by the proposal. The app **rebases in memory** instead (§6, Inputs) and
badges the result:

- `rebased`: "Shown rebased onto current main / #parent. Update to make this permanent."
- `empty`: every edit is already in the base ("Already in main"). At carry-forward this marks a
  proposal adopted with nothing left, and the UI suggests closing it as "already adopted".
- `conflict`: "Conflicts with newer main / #parent: update needed." Excluded from Combine.

These rebased views are hypothetical. Formal-consideration and decision views instead resolve the
bound wording (§5); a newer base never silently replaces it. A locked item may show what would
change, but Update cannot write that change without the committee-authorized path.

**Update** (members) commits our own rebase as a real merge commit through the Git Data API,
not GitHub's `update-branch`, so a rebase shown as clean can never be refused by GitHub:

1. one blob per changed document (`POST /git/blobs`) holding the rebased text;
2. a tree (`POST /git/trees`) with `base_tree` = the new base's tree, replacing those files;
3. a commit (`POST /git/commits`) whose parents are the branch head and the new base head
   (`main`, or the parent's head);
4. move the branch ref to it (`PATCH /git/refs/heads/{branch}`).

Afterwards GitHub's merge base is the new base and PR diffs are correct. Git's own conflict
rule for adjacent lines never applies; the only conflicts are the ones our merge reports.

- **Stacks** are processed parents first: a child rebases onto its parent's effective text, and
  is committed only after its parent is current.
- **Update all** (a package, or everything behind) is throttled to one branch every 5 seconds
  and obeys the §7 rate tracking. A one-document branch is 4 writes, so 48 a minute, under the
  80-per-minute content limit; the 500-per-hour limit allows about 125 such branches an hour, so
  a longer run pauses when the tracked budget is low and can be resumed.
  Locked items are skipped with an explanation; Update all never releases a lock.
- **Saving to an unlocked proposal that is behind** updates it first (§9).
- **Carry-forward** (§17) is this rebase onto the new cycle's `main`.

## 6. Merge and redline

All computation runs in the browser on the texts from the snapshot or the API.

### Inputs

For a selection, take each selected proposal's **full text at its branch head** (a child's
text already includes its parent's changes). Base = each document's file under
`texts/<set>/` on `main`; the merge below runs once per document.
Remove any selected proposal that is an ancestor of another selected proposal: its edits
arrive through the child, and keeping both reports a false hard conflict wherever the child
changed lines its parent changed (same range, different text), which the identical-edit rule
does not cover.

A proposal that is **behind** (§5) is first replaced by its **rebased** form. With `old` = its
text at the merge base (`GET /contents/{path}?ref=<merge base sha>`, per document) and `new` =
the current base text (for an amendment, its parent's effective text), `rebase(old, new,
proposal)` runs the merge below over `old` with two sides, the base's own change (`old` to
`new`) and the proposal, and diffs the merged text against `new`. The result is `conflict` (the
base's change overlaps the proposal's), `empty` (every edit is already in `new`) or `rebased`:
the proposal's edits in the new base's coordinates. `rebase()` in `tools/check_seed.py` is the
reference; its scenarios are the seed's `rebases:`.
This exploratory combination does not rewrite a consideration or decision binding (§5). Its rebased
result must not be presented as the wording the committee is considering or has approved.

The merge consumes **raw edits** (step 1), which the snapshot stores (§7). The browser diffs
a full text only for a proposal a member has just edited; diffing every selected proposal on
each change would miss the §15 time budget on a 60-page document.

### Algorithm (port of `merge()` in `tools/check_seed.py`)

1. For each proposal, line-diff base → proposal with a port of Python's
   `difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes()` (`app/src/core/merge/difflib.ts`).
   Myers and patience are **not** substitutes: they can choose different, equally short edit
   ranges, and conflict detection runs on those ranges. Each edit = base range `[i1, i2)` +
   replacement lines + proposal id.
2. Normalize pure insertions. A pure insertion has an **equivalence class**: the same
   insertion written at different positions, because sliding it over a blank line rotates its
   lines (`["", "N"]` at p is `["N", ""]` at p + 1 when base line p is blank). A member is a
   pair (position, lines). The **canonical form** is the leftmost member
   (`trim_blank_inserts` shifts left while the block ends with a blank and the base line
   before it is blank). Identity (the identical-edit check), soft conflicts and sort order use
   the canonical form only, so the result does not depend on which member a diff produced. The
   edit is **applied** at the leftmost member that is not strictly inside another proposal's
   replaced range, so adding a paragraph right after a deleted one is not a conflict; when
   every member is inside one, the conflict is real. Output order follows the applied
   positions, with the canonical sort order breaking ties.
3. Sort: by `i1`; insertions before replacements at the same point (an insertion at line S
   sits before S); among insertions at the same point, plain text before text starting with a
   heading, then **selection order**. Selection order is the tie-break, so the Swap-order
   control and `order=2>9` (§8) simply reorder the proposals passed to the merge.
4. Collapse identical edits from several proposals (same range, same replacement) into one
   edit that lists every proposal (`from`); it applies once. Then relate edits from
   **different** proposals:
   - replaced ranges overlap, or an insertion falls strictly inside another's replaced range
     → **hard conflict**. Overlap is transitive: edits chained by overlap form one cluster
     (A overlaps B, B overlaps C: one conflict over the union of their ranges, even though A
     and C do not touch), and any edit touching the cluster's range joins it;
   - two insertions at the same point → **soft conflict** (keep both in sorted order; report);
   - adjacent edits (one ends where the next starts) → no conflict.
   Result status: `conflict` if any cluster; else `clean-ordered` if any soft conflict (merged
   text exists, plus a notice); else `clean`.
5. Return **segments** that tile the base in order: `base` (unchanged range), `edit` (applied
   edit: range, replacement lines, `from` proposal ids, the provenance used for badges and
   hover) and `conflict` (cluster range plus, per involved proposal in selection order, that
   proposal's version of the whole range). Non-conflicting edits always apply. Each conflict
   is rendered in place as a block showing every side (see mockup); clean text export is
   disabled until no conflict segments remain. Merged text is the join of the segments and
   exists only when there is no conflict. (`tools/check_seed.py` is the reference; fixtures
   hold its segments.)

**Blank lines (the seam rule).** An inserted block never doubles a blank line: when its first
line is blank and the line emitted before it is blank (or it starts the document), it drops its
own leading blank; likewise a trailing blank before a blank line (or the document end). This
matters because deleting a section leaves its separator behind and the added section brings
another. Given valid input texts (§4), merged text never has two blank lines in a row, never
starts with a blank line, and loses no paragraph break any input had.

Expected results from the current proposals (in `fixtures/lpo-2027/combos.json`):

| Selection | Result |
|---|---|
| 2 + 7 | clean (different sentences of Art. VII §5) |
| 2 + 7 + 9 | clean, with a soft-conflict notice (`clean-ordered`): 2's sentence, then 9's new §6 |
| 3 + 4.0, 3 + 4.2 | clean (adjacent sentences; git would call this a conflict) |
| 4.0 + 4.1 | clean, but declared alternatives → warning |
| 4.0 + 4.2 | **hard conflict** on Art. XI eligibility sentence |
| 4.1 + 6, 4.2 + 6 | clean |
| 5 + 5-alt | hard conflict + declared alternatives |
| 2 + 3 + 4.2 + 6 + 7 + 8 + 9 | clean, with the same soft-conflict notice (`clean-ordered`) |

### Redline rendering

- Group consecutive changed lines into hunks against base; inside a hunk, word-diff old vs
  new (`diffWordsWithSpace` from `diff`/jsdiff).
- Deleted words are struck through (`--del-fg` on `--del-bg`) and inserted words underlined
  (`--ins-fg` on `--ins-bg`), meeting WCAG AA in both themes (§8, DESIGN.md §3); struck text
  precedes added text where they meet, and strike/underline carry the meaning in print.
- Attribution (`#id` link and title) and blank candidate pickers sit in the hunk's margin note
  at wide container widths and inline above the hunk when narrower (DESIGN.md §7).
- Modes: **Redline**, **Clean** (merged text only), **Changes only** (unchanged runs collapsed
  to `"· N unchanged sections ·"`).

### Conflict view

Each hard conflict stacks the competing proposals' versions under their `#id`s as inline
`<del>`/`<ins>` redlines against the shared base passage (DESIGN.md §7), with actions:
- **Drop #x** from the selection;
- **Write a reconciling amendment** (members): creates an amendment to one side, opened in the
  editor with that hunk pre-filled from the other side. This is the 4.0 → 4.2 case: result
  would read "All who have been registered members at least forty-five days prior to the
  convention shall be eligible to vote for all offices."

Adjacent insertions at the same base line (`soft`) show a plain-language ordering notice using
the document's `title`, with **Swap order** offered only when selection order breaks the tie
(plain text before headings is fixed above) and toggling back when clicked again (§8).

## 7. Data flow

### Snapshot (everyone)

A GitHub Action builds `data/snapshot.json` and deploys it with the site, so viewers make
**zero** GitHub API calls. (Unauthenticated API access is 60 requests/hour per IP; a room of
committee members on one network would exhaust that.)

Triggers:
- `push` to `main`
- `pull_request_target`: opened, edited, synchronize, reopened, closed, labeled, unlabeled
- `issue_comment` (to refresh comments and decisions)
- `workflow_dispatch`
- `repository_dispatch` (type `snapshot`), sent by `editions.yml` when it finishes and by the Worker
  after it writes to a `reports/**` branch. A push to those branches
  does not run the workflow (`push` is limited to `main`); a dispatch always runs on `main`.

`pull_request_target` runs in the context of `main`. **The workflow must never check out PR
code** (it checks out `ref: main`); it reads everything through the API with `GITHUB_TOKEN`.
The deploy steps skip a PR from a fork, so a fork PR builds but never deploys, and no step
holding a Cloudflare secret runs for it.

Shape (per set):

```ts
type Snapshot = {
  v: number;                       // format version (§15)
  generatedAt: string;
  repo: { owner: string; name: string };
  access: "worker" | "personal-token";       // from librecanon.yml: how members write (§10, §15)
  minorityReport: { allowed: boolean; minSigners: number; basis?: string };   // from librecanon.yml; allowed true and 1 when unset (§5)
  sets: Array<{
    id: string; config: SetConfig;
    documents: Array<{ id: string; base: { sha: string; text: string } }>;  // one per config.documents entry
    proposals: Array<{
      id: string; title: string; number: number; url: string;
      state: "open" | "closed"; merged: boolean;
      author: Person;                  // who opened the PR (§10)
      proposer?: string;               // the name in the PR block: Worker-attested when the App wrote it (§10)
      cycle: string;
      labels: string[];
      status?: string;                 // derived from valid history under §5 decision/reconsideration rules, else the kind's default
      statusHistory: StatusEntry[];    // oldest first; proposals and amendments alike (§5)
      considerationHistory: ConsiderationEntry[];  // oldest first; formal wording and releases (§5)
      reportNumber?: string;           // sorted naturally (§17)
      origin?: string;                 // §17
      minorityReport?: { for: string; signers: string[] };  // substitutes for proposal `for` (§17)
      baseRef: string; headRef: string; headSha: string;
      parentId?: string; depth: number; alternatives: string[];
      condition?: string;   // displayed, never evaluated (§5 Relationships)
      locked: boolean;      // under formal consideration or decided: no ordinary author edit/withdraw (§5)
      blanks: Record<string, { label: string; candidates: string[] }>;
      body: Array<{ heading: string; text: string }>;   // as written; config.template gives roles
      edits: Record<string, Array<[number, number, string[]]>>;
                                       // document id → line edits vs that document's base:
                                       // [i1, i2, replacement]; documents the proposal leaves
                                       // alone are absent (snapshot size scales with changes, not
                                       // document length × proposal count; app rebuilds full text)
      behind?: { onto: "main" | string; result: "rebased" | "conflict" | "empty" };
                                       // §5; onto = the parent's id for an amendment. When present,
                                       // `edits` are the rebased edits (empty for a conflict)
      comments: Array<{ by: Person; createdAt: string; quote?: string; body: string; url: string }>;
      updatedAt: string;
    }>;
    skipped: Array<{ number: number; reason: string }>;  // PRs whose block could not be read (§15)
    editions: Array<{ slug: string; name: string; date: string; publishedBy: string;
                      notes?: string; url: string }>;       // §18; publishedBy is the member's assigned name (§10)
  }>;
};
```

`SetConfig` is `texts/<set>/config.yml` as data:

```ts
type SetConfig = {
  v: number;                       // absent in the file means 1
  id: string; name: string; short: string;
  cycle: string;                   // display text; cycle_slug is derived from it (§11)
  convention?: { name: string; date: string };   // shown to members; drives reminders (§11)
  source?: string; branch_prefix?: string;
  statuses: StatusDef[]; template: TemplateEntry[];       // §5
  committee_rules?: { recommendation?: Rule; quorum?: Rule };  // body-specific guidance, not calculations
  documents: Array<{
    id: string; file: string; title: string; kind?: string;
    structure?: { level1: string; level2: string; numbering: "roman" | "arabic" | "decimal";
                  level2_marker: string; item_markers: string[] };         // §15
    amendment_rules?: Rule[]; default_rule?: Rule;
  }>;
};
type Rule = { articles?: string[]; label: string; detail?: string; basis?: string };

type StatusDef = {
  id: string; label: string; applies_to: Array<"proposal" | "amendment">;
  default?: boolean; in_package?: boolean; carry_forward?: boolean; enables_fold?: boolean;  // §5
  decided?: boolean;  // substantive decision; absent/false is ordinary, independent of roles (§5)
  roles?: Array<"member" | "chair">;   // who may record it; absent means member or chair (§5, §10)
};
type TemplateEntry = { heading: string; role?: "rationale" | "proviso" | "notes"; required?: boolean };

// A person on a record (§10). `verified` with a `login`: a GitHub account acting as itself; `name`
// is its profile name (else the login). `verified` without a `login`: a member whose name the
// Worker attested from their sign-in. Unverified: anything else, shown as the account is. A deleted account is { name: "former account",
// login: "ghost", verified: false }.
type Person = { name: string; login?: string; id?: number; verified: boolean };

// A recorded change of status (§5). New substantive decisions require wording;
// it is optional here for routine statuses and existing records without a binding.
// The tally can gain fields later (an `absent` count, say) without a version bump.
// With a `roll`, the tally is computed from it (§5).
type Recorded = {
  date?: string; by?: Person; note?: string;
  tally?: { yes: number; no: number; abstain: number }; ballot?: string;
  roll?: Array<{ member: string; vote: "yes" | "no" | "abstain" | "absent" }>;
  withoutObjection?: boolean; asAmended?: boolean; reconsiders?: string;   // §5
  wording?: {
    headSha: string; baseSha: string;   // immutable commits; all affected documents (§5)
    blanks: Record<string, { label: string; candidates: string[]; chosen?: string }>;
    // Filled by the snapshot builder from the binding's ref (§5): "current" when the bound edits
    // equal the proposal's current edits, the edits themselves otherwise, null when unresolvable.
    edits?: "current" | Record<string, Array<[number, number, string[]]>> | null;
  };
};
type StatusEntry = { status: string } & Recorded;
type ConsiderationEntry = {
  action: "begin" | "release";
  wording: NonNullable<Recorded["wording"]>;
  by: Person; date: string;          // recorder and recording time
  authorization?: string;           // required on release: committee permission, including consent
};

```

The UI labels `generatedAt` as the shared snapshot's update time, not a local write/read-back time.
`data/version.json` is deployed beside the snapshot (§15, Format versions).

### The reader (one function, several callers)

`app/src/core/read.ts` turns a repo's real pull requests into a `Snapshot`. It takes a `fetch`
and a token and uses only the GitHub API, so the same code runs everywhere:

- **CI:** `app/scripts/build-snapshot.ts`, bundled with Vite into the release's
  `build-snapshot.js` (§15), runs it with the workflow's `GITHUB_TOKEN`.
- **The Worker:** live mode (below) runs it for one pull request, with the App's token (to
  build: the reader reads a whole repo today).
- **The app,** in `personal-token` mode, runs the same single read with the person's token.

Reading the branches with git in CI would cost fewer requests, but a Worker and a browser cannot use git,
and two readers would have to be kept identical.

Steps:

1. Read `librecanon.yml`, each set's `config.yml` and each document's text on `main`.
2. List every pull request (`state=all`, `per_page=100`, paginated). A proposal is a PR whose
   head branch starts with the set's `<branch_prefix>p/` **and lives in this repo**. A PR from
   a fork is never a proposal (§14): it goes into `skipped` with the reason "fork".
3. Per proposal, one compare call (`GET /compare/{base}...{head}`) gives the changed files,
   whether it is behind, and the merge base. Fetch only the changed documents at the head and
   compute `edits` with `editsOf` (§6). For a proposal that is behind, also fetch each changed
   document at the merge base and run `rebaseProposal` (§5, §6).
4. Read every comment with one paginated repo-wide call (`GET /issues/comments`), and look up
   each distinct account once (§10, Lookup). For each distinct account (other than the listed App)
   that posted a status marker, read its permission once (§5); a 404 means no access, and any other
   refusal, such as a token that cannot read permissions, fails the build with that explanation.
   For every PR and comment the listed App authored, read its last editor in batches of 100
   (§10, Identity: only while the App was the last to edit it).
5. Assemble the proposals (`assembleSnapshot`). **Parent** is the PR's base branch (§5), never
   a pattern in the id.

A 502, 503 or 504 answer is retried three times (1 s, 2 s, 4 s) before the build fails; any other
error status fails it at once, naming the status and the path, never the token.

Cost: about 3 requests per proposal plus a handful per build, so roughly 40 for a dozen
proposals. Every PR and comment event starts a build; the operator judged the workflow token's
hourly limit ample for a committee (2026-11-11). Measure the real figure on the sandbox.

**Parity check.** The reader is verified against the seed builder: seed a sandbox repo from a
seed file, then require the reader's `edits` for every proposal and document to equal those of
`tools/build_snapshot_local.py` for the same seed (§13).

### Live mode (members)

After a confirmed save, the app asks the Worker for **the one proposal just written**
(`GET /api/proposal/<number>`); the Worker reads it from GitHub with the reader above, limited
to that pull request, and the app patches it into the snapshot it holds. Other readers can obtain
the shared update after the Action finishes (typically ~1–2 min), by refreshing; this is not
real-time propagation. "Refresh now" re-fetches the deployed snapshot. The Worker never rebuilds the whole snapshot: a full read is
about three GitHub calls per proposal, and Cloudflare's free plan allows 50 outgoing calls per
request. To measure on the sandbox before relying on it: that validating the sign-in and reading
one proposal fit the free plan's 10 ms of compute per request. (To build: no screen calls it yet.
In `personal-token` mode the app runs the same single-proposal read itself.)

**Save, read-back and shared availability are distinct** (decided 2026-11-14). Only a confirmed
write is reported as saved. A successfully read-back change is shown with quiet "Saved; awaiting
shared update" context until a refreshed shared snapshot includes that revision/record or a
confirmed superseding one. Match the saved text revision or comment/decision identity, not
`generatedAt` alone; live patches never change the shared-snapshot timestamp.
If the write succeeds but read-back fails, say "Saved, but the display could not be refreshed";
retain the available draft and offer a read refresh, not instructions to submit the proposal again.
If the write outcome itself is unknown, say it could not be confirmed rather than declaring success
or certain failure. Refreshing an older snapshot must not silently erase a newer confirmed change.
Keep confirmed local changes until reconciled with shared or targeted reads; never splice edit
coordinates from different adopted-text bases. A shared update means the change is available to
other readers, not proof that their already-open pages have refreshed.
Use the existing targeted read and explicit Refresh now; this adds no polling or collaboration service.
**Confirmed local changes are held in memory only** (decided 2026-11-14), for the life of the page:
the app re-applies them over a snapshot fetched by Refresh now until that snapshot contains them.
They are never written to browser storage: a stored patch could outlive the base it was made
against, and committee text does not belong in storage on a shared device (§20). After a full
page reload the app shows the shared snapshot, labelled with its age, which may briefly lack the
person's latest save; a proposal's own page may re-read that one proposal through the Worker.

**Rate budget.** All members' writes and live reads go through the instance's App, which has one
rate limit (and GitHub's secondary limits: 900 points/minute; 80 content-creating requests/minute
and 500/hour). A meeting where ten members each poll freely would exhaust it. So:
- The snapshot stays the default read path even when unlocked. Live reads happen only (a) for
  the proposals the member just wrote, and (b) on an explicit "Refresh now" — not on a timer.
  If polling is ever added: one request per 60 s at most, visible tabs only, only `pulls?
  state=all&sort=updated` with `If-None-Match`.
- Batch reads: list endpoints with `per_page=100`; fetch a branch's text only when its head
  SHA changed since the snapshot.
- Track `x-ratelimit-remaining` / `x-ratelimit-reset` from every response in shared app state.
  Below 10% remaining: stop live reads and say so.
- On 403/429: stop all non-essential calls; honour `retry-after`, else `x-ratelimit-reset`,
  else wait 60 s, then exponential backoff with a retry cap (GitHub warns that continuing
  while limited can get the integration banned). Fall back to **read-only from the snapshot**
  with a banner ("GitHub is rate-limiting this committee's writes; viewing is unaffected;
  saving resumes at hh:mm"). Unsaved edits stay in the editor in memory (and in a passage-keyed
  `localStorage` draft only when "Remember this device" is enabled, cleared on Leave).
- The Worker tracks the budget and returns the same states to the app. `personal-token` users
  have one budget each and are less exposed, but use the same rules.

## 8. Screens

Hash routes, updating `document.title` per route and set (`"<Page or #id Title> · <Set> — LibreCanon"`;
no server-side title rewriting on private sets). Every screen works on desktop, tablet and phone.
Preserve existing Present mode; projector-specific redesign is not a current target.

### Visual design

**`docs/design/DESIGN.md` is the authority for appearance** (decided 2026-11-12): the idea, colour roles,
type, spacing, every shared building block, each screen's layout, motion, wording, a list of things never to
do, and the builder's working method and review checklist. Read it before changing any screen. `app/design.html`
renders every building block and the main layouts (dev only, not shipped). This section keeps the constraints
and each screen's content; where the two disagree on appearance, DESIGN.md wins.

Decisions of 2026-11-12:

- **Design quality comes first** (§2); the earlier "cost goes in CSS, never bytes" rule is relaxed accordingly.
- **Character:** the document is the hero and the interface is its margin. Rule text is set in a serif at
  reading size; everything the software says is set in a sans. Attribution of each change sits in the margin
  beside the text at wide widths.
- **Colour:** the Libertarian Party's brand colours (Gold `#fed000`, Gray `#56565a`, Black `#231f20`), held in
  one `--brand-*` block in `tokens.css` so another organization can change them there and nowhere else. Gold
  marks what a person has selected and the one primary action of the active layer; it is never text on a light ground.
  The LNC's Torch Eagle logo is not used; the wordmark is type only.
- **Targets:** desktop, tablet and phone. No projector is expected for now: Present mode keeps working but
  gets no design effort beyond the shared type and colour.
- **Scope:** layout and interaction are in scope, not only appearance: a persistent shell (app bar; a bottom
  navigation bar on phones), a selection tray on Proposals, a selection rail and margin notes on Combined,
  segmented controls for view switches, dialogs and sheets for editing. Behaviour and content stay as specified.

- **Plain CSS only.**
  - `tokens.css` holds custom properties for color, space, type scale, radius, shadow and duration; `ui.css` holds the shared building blocks (button, chip, field, row, document, shell). Svelte scoped styles cover only a screen's own layout, using tokens.
  - No CSS framework, no icon font and no animation library.
- **Two self-hosted webfonts.**
  - Source Serif 4 for rule text and titles, Schibsted Grotesk for the interface; variable, Latin subset, `font-display: swap`, metric-matched fallbacks. Served from the site's own origin (the CSP is unchanged, §10). No third-party font service.
  - Inline SVG for the few icons.
- **Color.**
  - Define the palette as roles (paper, ink, line, gold, insert, delete: DESIGN.md §3), with light and dark themes through `light-dark()` and `color-scheme`. Neutrals and redline colours are in `oklch()`; the three brand colours are the brand's exact hex values.
  - Redline colors pass WCAG AA contrast in both themes, and never rely on color alone. Insertions are underlined and deletions struck through, as §6 already specifies.
- **Layout.**
  - Mobile first, with fluid type and spacing through `clamp()`.
  - Container queries make components such as the proposal row and the redline adapt to their space, not the viewport.
  - Touch targets are at least 44 px.
  - The projector view gets large type, not a separate layout (not a design target for now).
- **Motion.**
  - Motion explains a change of state and uses the duration and easing tokens (DESIGN.md §9); nothing decorative.
  - Route changes get same-document view transitions where supported.
  - Respect `prefers-reduced-motion`.
- **Support floor.**
  - The core look uses only Baseline "widely available" features.
  - Newer features (view transitions, `@starting-style`, anchor positioning) are progressive enhancement. Without them the page is still complete, just plainer.
- **Perceived speed** matters more than looks on a bad connection.
  - Paint the app shell immediately, with a skeleton for snapshot loading.
  - Make no layout shift when data arrives.
  - Show clear offline and rate-limit states, never a blank screen.

**Text context** (decided 2026-11-14): reading surfaces explicitly identify **Adopted text**,
**Proposal**, **What-if combination**, or **Committee report — [edition]**, as applicable.
Combined carries a short, persistent explanation: selecting proposals and blank candidates explores
possible wording, not votes, recommendations or changes to adopted text. "Combined cleanly" means
no blocking text conflict, not substantive compatibility or procedural admissibility. Use quiet
context text, not another warning panel; existing navigation and workflows stay.

1. **Proposals** `#/<set>` — grouped by article (computed from the diff, not metadata), with a
   filter by section or plank.
   Row: checkbox, `#id`, title, status, proposer, parent / alternative chips,
   procedure badge, comment count, and an indicator when it conflicts with the current
   selection. Amendments nest under their proposal. Filter by status. "Select package" (statuses with `in_package`; disabled with an explanation when none apply).
   A visible, quiet **New proposal** action starts drafting without selecting text (§9), including
   when the set has no proposals. Signed-out viewers see **Sign in to propose**; signed-in people
   without proposing rights do not see a creation action. The selection tray's action ("Read in
   context" for 1 proposal, "Combine N proposals" for 2+) remains the screen's gold primary action.
2. **Combined** `#/<set>/combine?sel=2,3,4.2&order=2>9&blank.4.1.X=10` — the main
   workspace. Selection rail; document in Redline / Clean / Changes-only; conflict panel;
   procedure summary; Share link (the URL); Export; **Present** toggle (large type, chrome
   hidden, `n`/`p` jump between changes). Adjacent insertions at the same base line explain their order in plain words using the document's `title`, offer **Swap order** only when selection order breaks the tie (§6; plain text before headings is fixed), and toggle back to default order when clicked again. Text is selectable for highlight-to-edit (§9).
3. **Proposal** `#/<set>/p/<id>` — metadata, justification/problems/notes, its own redline
   (**vs parent / vs current text**), blanks and candidates, amendments with their
   decisions, alternatives, its `condition` line and minority report if any, comments, and actions:
   Amend, Comment, Record the committee's decision (for `decided` statuses; Set status otherwise), Fold in
   (statuses with `enables_fold`), Reconsider, the chair's Mark under consideration / Return to drafting,
   and for the author Edit and Withdraw only on an unlocked draft, Restore after a withdrawal (§5).
4. **Text** `#/<set>/text[/<doc>]` — current adopted text of a document (a picker when the
   set has several; the navigation uses the document's `kind`, e.g. Bylaws or Platform).
   Label the reading surface “Adopted text”; each section lists open proposals touching it.
   Highlight-to-edit starts new proposals here. Shareable section links remain wanted, but are
   deferred beyond UI slice 7 to a small route-backed slice (decided 2026-11-14; DESIGN §8).
5. **Join** `#/<set>/join` (`personal-token` mode only, inside the app shell) — the permanent-record
   notice (§10) and the fine-grained GitHub token form. In `worker` mode there is no Join screen:
   **Sign in** checks `/api/whoami` in place and write forms carry the §10 notice inline.
6. **Reports** `#/<set>/reports` — editions of the cycle's published documents, with
   history and comparison (§18). `#/<set>/reports/<slug>` shows one edition;
   `#/<set>/reports/latest` the newest.
7. **Admin** `#/<set>/admin` — the committee's list (add, remove, change roles: the chair for
   their set, an admin for any); and for an admin: import a document, seed, configuration
   check, and New term (§10, §11, §15, §19). An action a person's role does not allow is not
   shown, and the Worker refuses it regardless.

The Report and formal Notice, with an optional Composite, are published as **editions** (§18);
the Export menu links to the latest edition and to "Publish an edition".

**Export** offers: Markdown; print stylesheet (PDF via browser); "Copy as plain text" (for
the Google Doc); and **Notice** — a document of the committee's package (`in_package` statuses) for the convention
call: per proposal its id, title, procedure (ordinary / exceptional / delayed effect),
current text, proposed text, redline, and blanks with every candidate value. Its header
notes that under RONR, floor amendments to a noticed bylaw amendment cannot exceed the scope
of the notice, so ranges and alternatives the committee wants available on the floor must be
in it.

**Interim record** (any member, any time): Export also offers the record of everything the
committee has approved so far, as one downloaded zip that a member can keep (§18, Interim
record). Unlike an edition it is not published and not frozen in the repo.

**Committed text only.** Notice and Report are the published record, so they refuse a package
containing a proposal that is behind (rebased only in memory) and offer "Update all in
package" (§5). The Combined view, Present mode and the Markdown / plain-text copies may use
rebased text, with the badge.

Set picker at `#/` once there is more than one set.

### Easter eggs

Small, original, and never in the way. Off in Present mode, exports, prints and the Notice;
an instance can disable them with `easter_eggs: false` in `librecanon.yml`.

- **The porcupine.** The Combined view always shows a word-count change chip ("+48 words" /
  "−312 words" vs current text; useful on its own). When the selection makes the document
  *shorter*, a small original porcupine drawing (inline SVG, ≤ 24 px) appears beside it with
  the tooltip "Net reduction in rules. The porcupine approves." Accessible name on the icon;
  no animation under `prefers-reduced-motion`.
- **TANSTAAFL.** Typing `tanstaafl` (case-insensitive) anywhere outside an input or the
  editor shows a dismissible toast for 6 s: "There ain't no such thing as a free lunch.
  (This software is, though: public domain.)" Implemented as a key-sequence listener that ignores
  events from editable elements; no sound; announced via `aria-live="polite"`.
- **Voluntary exchange.** When a selection of five or more proposals combines with no hard
  or soft conflicts, the status chip reads "Combined cleanly: no coercion required" instead
  of "Combined cleanly".
- **Off the chart.** The not-found page reads "You're off the chart." over a small original drawing of
  the Nolan Chart with a point outside it, credited "after David Nolan (1943–2010), who founded the
  Libertarian Party in 1971" (decided 2026-11-12; replaces the photograph). With `easter_eggs: false` it
  is a plain "Page not found".

No partisan jabs at named people or parties; nothing that appears in anything a committee
publishes.

## 9. Editing and commenting (members)

### Start a proposal

The Proposals toolbar's **New proposal** action (decided 2026-11-14) opens a document/section
chooser, then the same editor used by highlight-to-edit. Omit the document chooser for a single
document. Members may choose existing wording or **Add a new section/plank**, choosing its
insertion location rather than having to highlight an existing sentence first.
New proposals start from adopted text (`main`); amendments to a proposal use its Amend action.
The member/chair role gate and normal validation apply in either entry path. **Sign in to propose**
returns to proposal creation for the same set after sign-in, subject to the person's permissions.
Highlight-to-edit remains a shortcut, not the only way to discover drafting. This adds no second
editor, editing format or permanent route.

### Coordinated changes

**Add another change** (decided 2026-11-14) chooses another passage in the same document or a
different document in the set, including a new section/plank. Both entry paths use one editor and
one draft per affected document: revisiting a passage edits that same draft, rather than keeping
independent replacements that could overwrite one another. Keep all changes under one title,
explanation and working id when they belong in one motion; unrelated recommendations remain separate.
Before saving, review all affected passages grouped by document. Every document uses the same
proposal base, and the decision binding (§5) covers the resulting complete revision.
The broker create/edit paths accept the changed documents together, verify each document's expected
base blob and the expected branch/base head, and derive every allowed path from configuration.
Existing front-matter, text, blank and permission checks apply across the whole change.
Commit all document text changes in one Git tree/commit and advance the proposal ref without force;
do not save files as a series of independently visible proposal revisions. A stale head or document
base refuses the save and preserves the complete draft for review; never overwrite another edit.
New proposals open their PR only after the complete text revision exists. A later failure to save
PR metadata or synchronize labels is reported as such, not as a reason to discard a saved revision.

### Highlight to edit

- Selecting text in any document view opens a small popover:
  - in the **Bylaws** view, or on unchanged text elsewhere: **Propose a change**, **Comment**;
  - on text a proposal changed (provenance from §6) or on a Proposal page: **Amend #x**,
    **Comment**.
  The action decides what is created: a new proposal (base `main`) or an amendment (base =
  that proposal's branch). Show the third-degree warning (§5) when it applies.
- Rendered rule sentences carry their 0-based source-line index (decided 2026-11-15), so
  highlight-to-edit passes an explicit `[startLine, endLine]` range in `docId` (expanded to the
  enclosing paragraph or intersected paragraphs, including multi-paragraph selections) rather
  than matching quoted text by first-occurrence substring or visible line breaks. Consecutive
  source sentences therefore render as flowing paragraphs (§4) across Text, Combined and Proposal.
  The selected sentence(s) become editable in place, with a live redline as they type. "Add a new
  section after this one" is available at section ends.
- **Progressive disclosure** (decided 2026-11-14): initially show current wording, editable wording,
  live redline, title and every explanation field required by the set's template. Optional
  explanation sections and blank-management controls use labelled native `details` / `summary`,
  not a wizard. All configured sections remain available and their content is preserved.
  Open optional sections containing existing content, and blank controls when the draft uses
  blanks; validation opens any section containing an error. Required fields are never hidden.
  Working ids stay automatic (§5). "Insert blank" turns the selected word into `[[X]]` and asks
  for a label and candidate values.
- **Save** re-splits each changed paragraph into sentence lines and normalizes blank lines (§4),
  rejects an unchanged proposal, then:
  the Worker (or the app itself in `personal-token` mode) creates the proposal branch, commits all
  affected document contents as one revision through the Git Data API (§9 Coordinated changes),
  opens the PR (`POST /pulls`) with title and §5 body, and adds the default label. The proposal's
  id is the next working letter (§5), assigned at this point.
  Commit message: `#<id> <title> — proposed by <name> via LibreCanon`.
- **Edit or amend from a proposal page:** both **Edit** and **Amend** seed the editor with the
  proposal's changed passage range(s) (or open the section chooser when a proposal has no text
  edits yet), never an empty selection that appends to the end of the document. Editing commits
  one coherent multi-document revision on the proposal's branch, checked against the expected head
  and each edited document's base blob. A stale save reloads and shows the difference while
  keeping all draft changes. Title/body use `PATCH /pulls/{n}`.
  An existing item's consideration/decision lock is checked before any direct wording change,
  including blank definitions and a base update. A member may prepare an amendment to locked wording,
  but cannot use Edit, Withdraw or Update to bypass the lock (§5).
- **Behind?** On an unlocked proposal (§5), the editor starts from the rebased text, and Save
  writes the merge commit before the member's edit; committing the edit onto the old branch
  would commit a reversion of the newer base. If the rebase conflicts, the editor opens with
  the conflict shown and the member resolves it before saving. Amending an unlocked proposal that
  is behind updates it first. Amending locked wording instead starts from its pinned revision:
  it must not update the parent implicitly. The pending/decided text stays fixed while the
  committee considers the proposed amendment.

### Comments

- **Comment** posts a PR comment (by the App through the Worker, or by the person's own account
  in `personal-token` mode):
  `<!-- by: Jane Doe -->` + `> quoted selection` (when there is one) + the comment.
  The Worker writes the marker from the member's sign-in; the build honors it only on a comment
  by the instance's App (§10). Any other comment shows its GitHub author. An `alternate` or
  `nonvoting` member may comment and do nothing else.
- Comments render through the single Markdown component, no raw HTML (§10, §20).

### Status

"Record the committee's decision" for a `decided` status, "Set status" otherwise (proposals
and amendments alike): pick a status that applies to the kind and that the
person's role may record (§5), then
optionally a note, how it was decided (without objection, a tally of yes / no / abstain counts, or a
roll call of each member's vote, §5) and a ballot reference; posts
the status comment and sets the label (§5). Shows who recorded it and when, and the roll when
there is one. The app records results; it does not run ballots.
The decision form shows committee recommendation and quorum guidance from the set's configuration,
separately from convention adoption guidance (§5). The recorder confirms the applicable rule;
the entered outcome is never computed from tally fields. This does not add attendance or quorum
tracking, and does not make the app's record a certification that the meeting was quorate.
For a substantive decision, the recorder confirms the exact revision, comparison base and blank
wording (§5). The write path verifies those references and stores that binding, rather than silently
substituting the newest head or the recorder's current exploratory selection. It creates the
durable ref for the bound commit (§5) before writing the record, and writes no record if that
fails. Unavailable wording cannot be recorded as an exact-wording decision. Later reads resolve the recorded references, not
the current proposal branch.
Through the Worker (decided 2026-11-12): only on an open PR (a withdrawn, cycle-closed or folded one is
refused; restore comes first); `by` is the member's assigned name, never sent by the app; `date` is the
decision date, which the app may send (a real `YYYY-MM-DD`, at most one day ahead for time zones) and
which defaults to the day of recording (UTC). Text copied into the marker (`note`, `ballot`) is one line
and contains neither `<!--` nor `-->`. The label follows the comment; if the label step fails the status
still stands (the reader takes it from the comments) and the member is told the label was not updated.

### Formal consideration

Only the chair for the set may record Mark under consideration or Return to drafting (§5).
Both append a trusted, versioned consideration record to the proposal's comments, using the same
identity and last-editor checks as status records; neither changes the set's outcome vocabulary.
Begin preserves the exact revision and base confirmed by the chair, with its durable ref (§5). Release names that pending
wording and requires a non-empty authorization describing the committee's permission.
The reader retains both events in `considerationHistory`; an untrusted or malformed release never
unlocks the item. The Worker checks current state, not a stale browser's controls, and refuses a
release after a substantive decision. Pending wording remains available from the history (§5).

## 10. Access and security

Members write through the instance's Worker, the **write broker** (`access: worker`, the
default). Someone with a GitHub account can instead act as themselves (`access: personal-token`,
§15). These are design requirements, not a statement of implemented coverage; current build
status and sandbox observations are in HANDOFF.md.

### The write broker

- **Where it runs.** The site is a Cloudflare Worker serving static assets (§15). Its script runs
  for `/api/*` (`run_worker_first`), and on a `private` instance also for `/data/*` (below); every
  other path is a static file and runs no code.
- **On a private instance the Worker checks the committee's data too.** Everything the build
  makes from the repo's records (the snapshot, `version.json`, and any later file built from
  records) is deployed under `data/`. On a `private` instance the deploy adds `/data/*` to
  `run_worker_first`, and the Worker serves those files only after the same sign-in check as
  `/api/*` (below), with `cache-control: private, no-store`, and only if the caller's fingerprint
  is still in the members file (read at most every 5 minutes per Worker instance), so a removed
  person stops reading within minutes, not at session expiry. So the data does not rest on the Access
  edge alone: a hostname Access does not cover serves the app's code, which is public, but not the
  committee's records. On `public` and `redacted` instances `/data/*` stays a plain static file
  that runs no code and costs no Worker request, since there is nothing to protect and a large
  audience would otherwise spend the free plan's daily request cap (100,000) on reads. The deploy
  takes both settings from `visibility` in `librecanon.yml`: the `run_worker_first` list and the
  Worker's `VISIBILITY` variable. A missing or unknown value is treated as `private` in both
  places, so a mistake fails closed. A private committee's reads (one request per page load and one
  per `version.json` check) stay far below the cap.
- **Sign-in.** A member signs in through Cloudflare Access with a code emailed to them; no
  password and no GitHub account. The Worker validates the Access token on every API request
  (signature against the team's published keys, a fixed algorithm, the application's audience
  tag, the issuer, the expiry, and a non-empty email) and takes the verified email as the
  member's identity (`app/src/core/accessJwt.ts`). It never trusts the header unvalidated, and
  every failure, including missing configuration, is a refusal.
- **Credential.** A **GitHub App** installed on the instance repo: it belongs to the account
  that owns the repo, not to a person's login; the Worker mints its short-lived tokens on demand
  from the App's private key; its permissions are fixed at install (Contents, Pull requests and
  Issues read/write, Metadata read; no Workflows, no Administration). An App can be owned by and
  installed on a personal account as well as an organization (Solo operator, §15). No member's
  browser ever holds a GitHub token.
- **Not a proxy.** The Worker exposes the app's own operations (create and edit a proposal,
  comment, set a status, record formal consideration or its release, fold, withdraw, update a branch,
  publish an edition, change the members file, an admin's import and configuration change, and the single-proposal read of §7), each
  checking the caller's role for the set it touches. It never forwards an arbitrary GitHub
  request. It writes only under `texts/<set>/` on that set's proposal branches and on the set's
  reports branch (§18), never to workflow files, and to `main` for exactly three things: the
  members file, an admin's configuration change (never the `engine:` block of `librecanon.yml`,
  §15), and an admin's import of a document (§19). It
  never writes proposal text to `main`. The only tags it creates are an edition's (§18) and an
  import's (§19). Since no member holds a credential, the adopted text is
  protected without a ruleset, which a private repo on a free GitHub plan cannot have.
- **Requests.** Every write is a `POST` with a JSON body, a same-origin `Origin` header and only the
  listed fields; anything else is refused. A write names its set, and the Worker checks that the
  proposal belongs to that set before it applies the role. Text a member sends (comments, quotes,
  and any field the Worker copies into a record) may not contain an HTML comment (`<!--`): the App's
  records are trusted, and a status or proposal marker typed into a comment must not become one.
- **Nothing stored.** The Worker keeps no data. GitHub remains the only storage.
- **Secrets** (Worker secrets, set at setup, never in git): the App's id and private key; the
  key that fingerprints emails (Members and roles); and a Cloudflare API token limited to
  **Access: Policies**. The Access team domain and audience tag (`TEAM_DOMAIN`, `POLICY_AUD`) are identifiers, not
  secrets: the deploy passes them from `librecanon.yml` (§15).

Costs accepted with this design (§20): the Worker is security-critical server code; whoever
controls the Cloudflare account controls every write; and an instance whose members write
without GitHub accounts needs a Cloudflare account; and, on a free private repo, anyone with
GitHub write access controls the Worker through the deploy token (§20, accepted 2026-11-12).

Proved on the deployed site (2026-11-11): the `Cf-Access-Jwt-Assertion` header reaches a
static-assets Worker's script on the `workers.dev` hostname, and `GET /api/whoami`
(`app/worker/index.ts`) returned the signed-in member's verified email. From outside, a request
with no sign-in, with a forged header or with a forged cookie is redirected to the Access login
before it reaches the Worker. Not proved: that no other hostname reaches the Worker (preview
URLs are off in `wrangler.toml`, and the validator refuses any token not issued for this
application's audience tag either way).

### Members and roles

`members.yml` on `main` lists each person: a display `name`, a fingerprint `id`, an optional
instance-wide `admin: true`, and a role per set.

```yaml
v: 1
members:
  - name: Jane Doe
    id: 9f2c…            # HMAC-SHA-256 of the lower-cased email under the Worker's secret key
    admin: true          # optional
    roles: { lpo-bylaws: chair, lpo-platform: alternate }
```

- **No email address is ever written to the repo**, in any visibility mode: the repo may be
  public, and git history is permanent. Cloudflare Access holds the emails (it must, as the
  sign-in list). The Worker hashes the verified email with its key and looks the entry up;
  without the key nobody can test a guessed address against the file. Losing the key costs
  re-entering the members' emails, nothing else.
- **Names are assigned, not typed.** The name on a member's records is the `name` the chair or
  admin entered for them, looked up from their verified sign-in. A name is 1 to 100 characters
  with no leading or trailing space, no `<` or `>`, and no control character or line break
  (`isSafeName`, `core/marker.ts`): it goes inside markers the reader trusts, so a name that could
  close one is refused when the file is written, makes the file invalid when it is read (a bad
  file fails closed, §20), and is refused again where a marker is built.
- **Roles, per set.**

  | Role | May |
  |---|---|
  | `alternate`, `nonvoting` | view and comment. Two names, one set of permissions: an alternate, or a non-voting member |
  | `member` | also propose, amend, edit an unlocked draft, set ordinary statuses and record decision statuses not reserved by `roles`, sign a minority report, and be listed in a roll call |
  | `chair` | also record formal consideration and its committee-authorized release, record the decision statuses the config reserves, publish an edition, and add, remove and change the role of people in this set (alternate, nonvoting, member) |
  | `admin` (instance-wide flag) | assign the chair and the admin flag, change any role in any set, import, change configuration, start a new term; no committee rights unless also given a role |

  There is no reader role. On a `public` instance anyone views without signing in; on a
  `private` one only the people in this file get in. The Worker checks the role for the set
  being written, so two committees in one instance are separated for writing (§15, Several sets).
- **The sign-in list follows the file.** Adding or removing a person must also change the
  Cloudflare Access policy, and a chair does that without touching Cloudflare: the Worker
  changes the instance's one committee policy (its id is a Worker setting) with its
  Access-policies token. The file holds fingerprints, not emails, so the policy cannot be rebuilt
  from it. Instead the file is authoritative, and the two writes are ordered so that a half-finished
  change can only leave the policy with an address too many, never one too few, which the next
  change removes:
  - **Add:** the chair or admin enters the email. The Worker adds it to the policy, then commits
    the entry and its fingerprint to `members.yml`.
  - **Remove:** the Worker commits `members.yml` without the entry (writes are refused from that
    moment), then removes the address from the policy.
  - **Tidy, on every change:** the Worker reads the policy's addresses, fingerprints each (lower-cased,
    as for the file) and removes every address whose fingerprint is not in the file. The Admin screen's
    "Check sign-in list" runs the same step on demand and reports how many addresses it removed,
    never the addresses. The addresses are held in the Worker's memory for the request only, never
    logged or returned.
  - A file entry with no matching address (the policy was changed in the dashboard) cannot be
    repaired without the email: the check lists those names, and the chair re-enters the address.
  - Everyone who signs in must be in the file, admins included: tidying removes any other address
    (the first admin is written to both at setup, §15 Instance setup).
  - **Tidying never runs on a doubtful file.** It runs only when `members.yml` reads and validates
    (an empty file, or one with no admin, is invalid), and only in a request whose caller was
    found in that same file by fingerprint. That proves the Worker's key matches the file, so a
    wrong or rotated key cannot pass this check and wipe the list. The caller's own address
    always stays. A tidy that would remove more than half the policy's addresses is not applied:
    the Worker reports the count, and an admin confirms it in the Admin screen before it runs.
  - A failed step is reported ("Saved, but the sign-in list was not updated: run Check sign-in
    list"), never retried silently. A leftover address can still pass Access sign-in, but the
    members-file check refuses writes immediately and private data reads within 5 minutes.

  Cloudflare offers no token scoped to a single policy, so this token
  could change any Access policy in its Cloudflare account (§20). An Access rule that asks the
  Worker at sign-in (External Evaluation) would need no token but was not chosen: the
  documentation does not say how it combines with emailed codes, and a person who signs in uses
  one of the plan's seats even when refused.
- **Changes during a term.** Membership and roles change whenever the committee does: a new
  chair, a resignation, an alternate promoted to member. Each change is one action by the chair
  (for their set) or an admin in the Admin screen; the Worker commits the new `members.yml` and
  updates the sign-in list in the ordered steps above, reporting partial failure rather than
  claiming an atomic change. Writes use the current file, never a role cached in the browser.
  Records are judged by the role held when they were made: a decision recorded by the chair
  stays valid after the chair changes, and the file's history shows who held which role on any
  date. Removing someone refuses their writes at once and, on a `private` instance, their reads
  within 5 minutes (the `/data` check). The Access session is set to 24 hours as a backstop; an
  admin can also revoke it in the Cloudflare dashboard.
- **Per-person write limit.** Each member may make at most about 20 writes a minute, counted by
  Cloudflare's rate-limiting binding keyed on the fingerprint (no storage of the Worker's own),
  so one person or a stuck client cannot spend the App's shared budget (§7). Over the limit is a
  plain refusal; the app never retries a write by itself. Confirm the binding is on the free plan;
  if not, accept the risk (only listed people reach the API, and an admin can remove one).
- **Roster.** The roster for roll calls and minority-report signers (§5) is the set's `member`
  and `chair` entries.

### Joining

**Transition decision (2026-11-15):** Worker is the sole target member access model. Retain `personal-token` temporarily while needed for development; delete member PAT support after the corresponding Worker member workflows are usable and verified. References to member `personal-token` behavior below describe transitional implementation, not a permanent product option. Removal includes member token storage, Join, transport branches and the access-mode configuration choice; clear remembered member credentials without deleting drafts and explicitly handle legacy configurations. Admin’s separate memory-only token operations and historical personal-account attribution are outside this retirement decision.

- **Worker mode** (updated 2026-11-15). There is no separate Join screen: a signed-in person
  listed in the members file acts within their role, and **Sign in** / write entry checks
  `/api/whoami` through Cloudflare Access and returns in place. Write surfaces display the
  permanent-record notice inline (acknowledged on the session's first write, or shown directly
  above the submit action): "Your name, proposals and comments are permanent and visible to
  everyone who can read this committee's proposals. Comments can be removed on request by an
  admin; names in the change history cannot." The wording holds for every `visibility` value.
  A person who is signed in but not in the file sees "You are not on this committee's list; ask
  the chair", never a GitHub or Cloudflare error.
- **`personal-token` mode.** The person pastes a fine-grained token for their own GitHub
  account (this repository only: Contents, Pull requests and Issues read/write). The app checks
  it with `GET /repos/{o}/{r}` (`permissions.push`), shows the same notice, and keeps the token
  in memory, and in `localStorage` only when "Remember this device" is ticked (off by default,
  so a shared or borrowed device forgets it when the tab closes). "Leave" clears both, and a 401
  from any call discards it. An admin acts the same way in either mode when working directly
  with their own account. **There are no roles in this mode:** whoever GitHub lets write to the
  repo can do everything the app offers, and a reserved status is honored from any account with
  write permission (§5).

### Identity and attribution

What a record's name rests on depends on who wrote it to GitHub.

- **Written by the Worker.** The instance's App authors the pull request, comment or status
  record, and the Worker adds a name marker (`proposer:`, `<!-- by: -->`, `by:`) holding the
  member's assigned name. Only the Worker holds the App's key, so a marker on an App-authored
  record is the Worker's attestation of a verified sign-in. `librecanon.yml` names the App's
  account under `bots:`; the build honors a name marker only on a record authored by an account
  in that list, and shows it as that member (`verified: true`, no GitHub login).
- **Only while the App was the last to edit it.** Anyone with write access on GitHub can edit an
  App-authored PR body or comment, and the author stays the App. So the attestation holds only
  while the App made the last edit: the reader asks GitHub for each App-authored record's last
  editor (GraphQL `editor`, empty when the record was never edited; fetched by node id, 100 per
  query) and treats a record whose last editor is another account as unverified. Its name and
  status markers are ignored, and it shows as "edited on GitHub by @login". REST `updated_at` is not
  used: a PR's changes with any activity. The Worker never rewrites a PR body whose last editor
  is another account, because its rewrite would make that account's text look attested again: it
  refuses, and tells the member that an owner edited the proposal on GitHub and an admin must
  sort it out. (To confirm on the sandbox: that `editor` reports an edit made through the web UI
  and through the API.)
- **Written with a person's own account** (`personal-token`, or an admin). No Worker name-attestation
  marker is written or trusted: the GitHub account is the identity evidence. This does not prohibit
  the proposal metadata or `<!-- status ... -->` records required by §5; their free-text names do
  not attest a verified member identity. Show the login first and the profile name second,
  "Jane Doe (@jdoe)", or "@jdoe" when the profile name is empty, because the profile name is typed
  by the account holder. Compare and key accounts by numeric `id`: logins can be renamed.
- **Anything else is unverified.** An account of type `Bot` that is not listed, or a listed
  account's record with no marker, shows the account as it is. A deleted account comes back as
  `ghost` and shows as "former account".
- **Status records** count only from a listed account or from an account with `write` or `admin`
  permission on the repo (§5). In Worker mode the Worker has already checked the recorder's role.
- **Commits are never evidence.** A commit's author and committer names and emails are typed by
  whoever makes the commit. The Worker writes the member's name into the commit message
  ("proposed by X via LibreCanon"); a proposal's commit history is shown as claims.
- **Authorship** (decided 2026-11-12). Edit and withdraw are the author's (and restore the author's or
  the chair's, §5), so the Worker must know who the author is. A display name cannot say: the chair
  may rename a member, and names are not unique. When the Worker creates a proposal or amendment it
  writes `proposer_id` in the PR block, the author's fingerprint `id` from `members.yml`, and treats
  as the author only a caller whose fingerprint equals it, on a body the App last edited (above). The
  fingerprint is already in the repo in `members.yml` and cannot be tested against an email without
  the Worker's key, so writing it exposes nothing new. A member whose email changes gets a new
  fingerprint and loses authorship; the chair may withdraw and restore any proposal of their set on
  the author's behalf. The reader does not display `proposer_id`. In `personal-token` mode the author
  is the PR's GitHub account, compared by numeric `id`.
- **Lookup.** The build resolves each distinct account once (`GET /users/{login}` returns
  `name`, `type` and `id`; `name` is empty when unset).
- **PR bodies are editable** on GitHub by anyone with write access to the repo (owners and
  admins, not members), including the `proposer` line. The body is shown as the proposal's text;
  `updatedAt` shows when anything last changed. An edit by anyone but the App removes the
  attestation (above).

### General

- The browser calls only its own origin (`/api/*`, the snapshot) and, in `personal-token` mode,
  `https://api.github.com`. It never calls Cloudflare's API: the Worker maintains the sign-in
  list.
- CSP meta tag: `default-src 'self'; connect-src 'self' https://api.github.com;
  img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'`. No third-party
  scripts, CDNs or third-party font services at runtime; the two webfonts are served from the site's own origin (§8).
- PR bodies and comments are untrusted: rendered by the single Markdown component, **no raw
  HTML** (no `{@html}`), links `rel="noopener noreferrer"` (§20).
- No secret or token value is ever logged or rendered, in the app, the Worker or a workflow.

## 11. Committee lifecycle

- `texts/<set>/config.yml` has `cycle: "2027"`. New proposals carry it; the Proposals list
  shows the current cycle by default. `cycle` is display text: `cycle_slug` is derived from it
  (lowercase, `[a-z0-9-]`, any run of other characters becomes `-`), validated as unique within a
  set, and used in branch, path and tag names. `convention: { name, date }` is shown to members
  and drives the reminders below; nothing expires on that date.
- **During a term** the chair manages the committee's list (§10) and the committee works.
- **New term** (Admin, after the convention; §19), in order, each step confirmed:
  1. import the officially published text as the new base, or confirm that nothing changed;
  2. optionally mark outcomes with ordinary statuses;
  3. carry forward the unfinished proposals, or close them (`cycle-closed`);
  4. delete the closed proposals' branches (GitHub keeps every PR's commits, so history and
     editions are unaffected);
  5. build the **cycle archive** (below) and attach it to a release, with a reminder to store it
     outside GitHub;
  6. clear the set's roles in `members.yml`, which also removes sign-in for anyone with no
     other role;
  7. confirm the engine is current (updates are unattended, §15; this step catches an instance
     whose updates have been failing. A pinned engine left for two years can stop
     deploying as GitHub retires old Actions runners; the deploy workflow stays minimal for the
     same reason);
  8. set the new cycle and convention date, and re-confirm the organization's rules that may
     have changed, each shown with its current value and basis: the minority-report minimum
     (§5), committee recommendation/quorum guidance (`committee_rules`) and convention adoption
     thresholds (`amendment_rules` / `default_rule`, §15);
  9. assign the new chair, who adds the members; seed if there is an outside document (§12).

  An admin can do step 6 alone at any time to stop writing, for example at adjournment.
- **Cycle archive:** one zip per cycle containing every edition's PDFs, each proposal's final
  text, metadata, history and discussion (as Markdown), the members file as it stood, and the
  text in force after the import (Markdown and PDF). The record must not depend on a single
  GitHub organization surviving.
- **Between committees:** the site stays up read-only: the text in force and past reports. With
  no roles in the set, nobody can write; on a `private` instance only admins and people with a
  role in another set can then sign in to read it.
- **Succession:** the instance's GitHub organization should have at least two owners; the App's
  key and the Worker's secrets are held where the organization, not one person, controls them;
  `SETUP.md` has a one-page handover (who holds what, how to rotate, where archives are). Where
  that is not true (Solo operator, §15; a personal Cloudflare account, §20), the cycle archive is
  the organization's safeguard.
- **Deleting the repo** is possible and the app cannot prevent it. `SETUP.md` says what is lost
  (amendment history, permanent edition links) and requires building the cycle archive first.
- For LPO specifically, Art. XVIII requires adoption at two successive odd-year conventions,
  so an amendment adopted in 2027 is only at first passage and is re-voted in 2029. The 2029
  cycle starts with those items carried forward as proposals to ratify (§19). Whether the 2029
  convention may amend them beyond what 2027 adopted (scope of notice) is a question for the LPO
  Judicial Committee or a parliamentarian, not the app.

## 12. Seeding

Seeding reads `seed/<set>-<year>.yml` and, for each proposal in order: creates
the branch from `main` (or the parent's branch when `parent:` is set), applies the edits,
commits, opens the PR with the §5 body and default label. Idempotent: skip proposals whose
branch exists. Each edit names its document with `doc:` (optional with one document). Run
`tools/check_seed.py` first; it fails on any `find` that does not occur exactly once in its
document, and on any base or resulting text that breaks the blank-line rule (§4).

There are two seeders. **Admin › Seed** (in the app, by an admin) writes one document
per proposal and supports `parent:`. **`tools/seed_repo.py`** (a script, with a token in
`GH_TOKEN`) writes every document a proposal changes but not `parent:`; it is for dev instances
only and refuses unless the repo is private, its `librecanon.yml` says `dev: true` and lists the
set, and its `main` texts equal the local set folder. Without `--apply` it only reports.
`tools/exercise_sandbox.py`, under the same guards, adds amendments on a seeded proposal and moves
its branch so they fall behind it in all three ways, then checks a reader-built snapshot against
the Python reference.

`seed/lpo-2027.yml` encodes the 2026-09-27 committee doc. Where the doc restated a whole
section, only the sentences it changed are encoded. Discrepancies found while encoding are in
each proposal's `notes` (e.g. #1b leaves "LPO" in Art. X §3 while §4 says "Secretary of
State"; #4.2 claims compatibility with #4.0 but rewrites the same sentence; #9's 75% rule and
two-absence rule diverge for terms of eight or more meetings). #4.1's "X" is encoded as the
blank `[[X]]` with candidate "10".

## 13. Testing and acceptance

- Redline order (§17): where a deletion and an insertion are adjacent, the deletion is rendered first, in
  the app and in each report format. A changed passage is rendered once, inline (decided 2026-11-12: not
  as an old block followed by a new block); a test asserts one block per changed passage.
- Decisions, locking and order (§5, decided 2026-11-12): a marker with `without_objection` and a tally
  reads as a tally; the outcome line for each form (tally, without objection, as amended); an author's edit
  and withdraw are accepted on an unlocked draft and refused under formal consideration or after a
  decision, in both app and Worker; a `reconsiders` record returns the item to its default and releases its earlier lock; a withdrawn
  proposal restores with its earlier status; `report_order` with listed, unlisted and unknown ids
  (unknown ids are ignored, unlisted follow in document order); two recommended alternatives are
  accepted; `condition` is displayed as text and never parsed; a set's `minority_report` overrides the
  organization's, and `allowed: false` hides filing and signing.
- Exact-wording decisions (§5): a multi-document decision resolves to its recorded head/base;
  an amendment uses its recorded parent revision; subsequent edits, folds and rebases do not
  change the earlier decision's text. Blank definitions and confirmed choices round-trip without
  taking another reader's exploratory choices. A missing reference is refused when recording;
  an existing unbound record is labelled as such, never attached to the current head. Referenced
  wording remains readable after branch deletion and a new term: each binding has its durable
  ref, and a record is refused when the ref cannot be created. A signed-out viewer can open the
  decided wording from the snapshot alone; an unresolvable binding says so and shows no text.
- Formal consideration (§5, §9): informal discussion leaves a draft editable; only the set's chair
  may freeze a confirmed revision or record its committee-authorized release. Release requires
  authorization, preserves the earlier wording, permits drafting again, and is refused after a
  substantive decision. A stale client cannot bypass the lock through Edit, Withdraw, blank changes
  or Update. Members may propose amendments without unlocking the parent; an authorized fold records
  the resulting revision and preserves the earlier pending wording. A renewed consideration freezes
  a new revision; returning a parent to drafting does not discard its children or their decisions.
- Voting guidance (§5): bodies with different recommendation denominators and quorum rules show
  their own configured guidance, not a national or engine default. Convention requirements are
  labelled separately; a whole-plank deletion and an amendment show the applicable alternatives
  when their requirements differ. Missing guidance is explicit. Entering a tally neither selects
  an outcome nor certifies quorum; the recorder's externally determined outcome is preserved.
- Decision semantics (§5): a chair-only ordinary status neither creates a decision binding nor
  locks an otherwise editable draft. A `decided` status binds wording, shows the outcome and locks
  author editing even without a `roles` restriction; permissions remain checked separately.
  An ordinary status cannot clear a recorded decision or its lock, and readers never infer
  `decided` from role restrictions.
- Proposal entry (§9): a permitted member can begin from New proposal without a text selection,
  choose an existing section or add a section/plank at a chosen location, and use the same preview
  and save path as highlight-to-edit. The entry remains visible on an empty set; sign-in returns
  to the same set, and signed-in people without proposing rights cannot use it.
- Coordinated changes (§9): one proposal changes multiple separated passages and multiple documents,
  previews them together by document, and saves a single complete text revision. Concurrent change
  to any edited document or the expected head refuses the save without partial visible text changes
  or lost drafts. A new PR is not opened with only some requested changes; metadata/label failures
  after a text save are reported accurately. Single-passage proposals use the same path.
- Editor disclosure (§9): required fields remain visible for each configured template; optional
  sections with existing content and blank controls for used blanks open automatically. Collapsing
  a section never drops its content on save, and validation reveals the field needing correction.
- Text context (§8): readers can distinguish adopted, proposed, hypothetical and published wording
  without relying on colour. Changing a what-if selection or blank choice does not record a
  decision, change committee recommendations or alter adopted text.
- Freshness (§7): a confirmed save followed by failed read-back is distinguished from a failed or
  unconfirmed save, with no instruction to resubmit a known-saved proposal. A successful read-back
  remains visible over an older shared snapshot; its pending-shared indicator clears only when the
  saved revision/record or a verified successor is present. Nothing about a saved change is written
  to browser storage; a full reload shows the shared snapshot with its age. Live patches do not alter `generatedAt`,
  and updates with different document bases never combine incompatible edit coordinates.

- `uv run tools/check_seed.py <seed> <set folder> --fixtures <dir>` regenerates fixtures; run it once
  per set (`seed/lpo-2027.yml` → `fixtures/lpo-2027`, `seed/lp-national-2026-test.yml` →
  `fixtures/lp-national-2026`; exact commands in CLAUDE.md). Vitest loads them and asserts,
  for every combo and each of its documents: same status (a combo's own status is the worst
  across its documents); the same segment list (base ranges, applied edits with their
  `from` ids, and each conflict's range with every side's lines, which is what the conflict
  block renders); the same soft-conflict records; and merged text equal to the reference's
  (none while a conflict remains). It also asserts that merging raw edits equals merging whole
  texts. `uv run tools/test_merge.py` and the synthetic cases in `merge.test.ts` cover what the
  seed does not reach: chained overlaps, insertion-before-replacement order, identical edits,
  and selection-order tie-breaks.
  The rebase scenarios (`rebase.json` and `rebase/<id>/<doc>/{old,new,proposal}.md`) are
  asserted for the same result and edits as the reference: a typo fix far from #4.2's sentences
  (rebased, edits unchanged); a fix inside a sentence #4.2 rewrote (conflict); a base change
  identical to #7's edit (empty); a fix in sentence 1 of Article XI against #4.0 on sentence 2
  (rebased: adjacent edits, which git would reject); a stacked child whose parent was revised in
  another sentence (rebased, with the revision in the new base) and in the same sentence
  (conflict: a sentence is one line, §4).
  The blank-line rules (§4) are asserted on every base and proposal text and on every merged
  and rebased text (no doubled or leading blank, no lost paragraph break), in Python and
  TypeScript. Two national test proposals cover the cases that matter: `10 + 11` (#10 deletes
  Section 3 with its trailing blank, #11 adds Section 3A right after it: a false hard conflict
  before the sliding rule) and `8 + 9` (#8 deletes Section 4, #9 adds Section 5 after it: a
  doubled blank before the seam rule). The synthetic cases cover rotation, identity of one
  block at two positions of its class, soft conflicts after sliding, and a real conflict that
  must remain.
- Unit tests: sentence splitter (abbreviations, quotes, `(a)` items), PR body parse/format
  round-trip (including blanks), selection closure (child pulls in ancestors; ancestor dropped
  as redundant), depth/third-degree warning, comment
  name-marker parsing, working-letter assignment (next unused, never reused, `Z` then `AA`), roll call (tally computed from the roll, a disagreeing stored tally ignored,
  `absent` uncounted), minority-report threshold (below, at and above `min_signers`, and the default of 1 when unset; a signer off the
  roster refused), format-version handling (absent `v` = 1, a newer `v` refused, unknown
  PR-block keys preserved on rewrite, an unreadable proposal skipped without failing the build), status-config validation (id
  charset, unique ids, one default per kind), attribution (the listed App, an unlisted account of type `Bot`, a
  `ghost` and an ordinary account classified; a name marker honored only on the listed App's records), `cycle_slug` derivation and uniqueness within a set.
- Write broker (§10): the sign-in validator (every refusal: no token, wrong algorithm including
  `none`, unknown key, bad signature, altered payload, wrong issuer, wrong audience, expired, no
  email, missing configuration); role checks per operation and per set (an `alternate` may only
  comment; a `member` cannot record a reserved status; a status that does not apply to the PR's kind, or
on a PR that is not open, is refused; edit and withdraw are refused to a caller whose fingerprint is not
the PR's `proposer_id` (a chair may withdraw and restore), and to anyone when the body's last editor is not
the App; a chair cannot change another set, assign
  a chair or grant admin); the email fingerprint (same email in any letter case matches, another
  key does not); a write to a path outside the set's branches is refused; a request without a
  same-origin `Origin`, without a JSON body, with an unknown field, with `<!--` in its text, or naming a
  proposal of another set than its role is for, is refused; a member name with `<`, `>`, a control
  character or a line break is refused, in the members file and where a marker is built; and the
  sign-in list (§10, Members and roles): an add writes the policy before the file, a remove the file
  before the policy, a failure at either step is reported, and the tidy step removes exactly the
  policy addresses whose fingerprints are not in the file; tidy is refused on an invalid or
  admin-less file and for a caller not found in it, never removes the caller, and holds a removal
  of more than half the addresses for an admin's confirmation.
- Reader, attestation (§10, Identity): an App-authored PR or comment whose last editor is another
  account shows as unverified and its name and status markers are ignored; one never edited, or
  last edited by the App, is attested; the Worker refuses to rewrite a PR body another account
  edited last.
- Interim record (§18): the zip's manifest hashes match its files and its commit ids match the repo;
  the approved package lists exactly the `in_package` proposals; a status marker the build ignored is
  listed in the header; and the same snapshot always yields the same zip bytes except the timestamp.
- Reader (§7): replayed API responses cover pagination, a fork PR skipped with its reason, a
  behind proposal (rebased, conflict, empty), a changed and an untouched document, and the parent
  taken from the base branch. On the sandbox, the parity check: the reader's `edits` equal the seed
  builder's for every proposal of the seeded set.
- **Independent readiness before committee use** (decided 2026-11-14): develop and exercise as
  much functionality as practical without requiring committee participation. Use local scenarios,
  realistic bylaws/platform fixtures, browser checks and the isolated sandbox's real sign-in,
  broker, GitHub and snapshot path; mocked/replayed writes alone do not prove that path.
  Before LPO starts using it, resolve known text-display consistency and required access/identity
  blockers, and demonstrate the workflows needed at the committee's current stage without
  retyping or losing its work. Further scope remains planned, not silently dropped or claimed built.
- Acceptance (manual, against a seeded test repo):
  1. A viewer opens the site on desktop and a phone; no API calls in the network log.
  2. Selecting 2 + 3 + 4.2 + 6 + 7 + 8 + 9 shows the merged text with one soft-conflict notice
     and an "exceptional procedure" badge (Art. II).
  3. A member with no GitHub account signs in with an emailed code, highlights a sentence in
     #4.0's change, chooses "Amend #4.0", edits it to the reconciled wording, saves, and sees it
     at once. After the snapshot rebuilds, selecting the amendment + #4.2 gives clean text for
     everyone. The pull request on GitHub is authored by the App and carries the member's name.
  4. The chair sets that amendment to "adopted" (a reserved status with `enables_fold`), which
     enables Fold in; folding updates #4.0's text. A member trying the same status is refused.
  5. Editing #4.0 marks its other amendments behind: they show as rebased onto the new #4.0
     (its revision in their text, no reversion), and Update commits that.
  6. No member action changes `main`: a request to the Worker to write proposal text there, or
     to a workflow file, is refused, and an `alternate` can comment but not propose.
  7. Selecting #4.1 shows the blank; choosing "10" fills it in the Clean view and Export.
  8. Print of the Redline view is legible in black and white; Notice export lists blanks and
     alternatives.
  9. Publish "Draft 1"; revise #4.2; publish "Draft 2". Report history lists both with the
     changelog line "#4.2 revised", the edition comparison shows only #4.2's change, and every
     PDF page footer names its edition and date. Draft 1's PDF and page are unchanged.
  10. With a hard conflict or unresolved alternative choices, publish Report and Notice without
      a Composite: both retain all separately recommended items, and the frozen edition explains
      the omission without offering a nonexistent download. A requested conflict-free Composite
      renders, watermarked "Unofficial composite", with any illustrative choices printed.
  11. New term: the admin imports an amended text in which one proposal was adopted as written,
      one was adopted with a changed word, and one was not reached. The first shows "already in"
      and is closed, the second shows a conflict, and the third is carried forward into the new
      cycle with `origin:` set. `main` holds exactly the imported text, tagged.
  12. The chair adds a member by email: the person can sign in and propose within a minute, the
      repo shows their name and role and no email address, and removing them refuses their next
      write.
  13. Two committees in one instance: a member of one cannot write in the other, and can read it.
  14. LPO's two-convention rule: an item passed in 2027 is absent from the imported text and
      appears as a proposal to ratify in the 2029 cycle.
  15. A person signed in but not on the list sees the "not on this committee's list" message and
      can change nothing.
  16. New term produces an archive whose contents match the list in §11.
  17. The docs clips re-record from a reset sandbox without manual steps.

## 14. Not in v1

Logins for viewers on a `public` instance; real-time co-editing; automatic renumbering of sections; floor-procedure
ordering (secondary before primary, perfecting before substituting) for the convention
itself; fork-based proposals; narrated (voice-over) videos — clips are captioned only.

## 15. Other organizations: engine and instances

### Split

| | Engine repo (one) | Instance repo (one per organization) |
|---|---|---|
| Owner | `LPOregon/librecanon` (decided 2026-11-12) | The organization |
| Holds | App source, Worker script, snapshot script, tools, instance template, docs | `librecanon.yml`, `members.yml`, `texts/`, the deploy and editions workflows |
| Publishes | GitHub Release per version: `librecanon-<ver>.tar.gz` (built static app + bundled `build-snapshot.js`) and its SHA-256 | The organization's site, on Cloudflare behind Cloudflare Access |
| Proposals | none | branches + PRs, as §5 |

The instance's deploy workflow downloads the release **pinned in `librecanon.yml`**, verifies
the SHA-256 before using it, runs the bundled snapshot script against the instance repo, adds
the snapshot, and deploys the site and its Worker script. `editions.yml` (§18) is pinned the same
way. An instance runs only the release its pin names.

**Engine updates are unattended** (decided 2026-11-14; replaces "a PR the instance's admin
reviews"): administration stays within reach of a non-technical admin, and nothing a person or
the App writes chooses the engine version.
- A scheduled update job in the instance (started by the cron Worker, below) asks the engine
  repository for its latest stable release. The repository's address is fixed in the workflow,
  never read from `librecanon.yml` or any other file the App can write.
- **Waiting period:** a release is taken 7 days after it was published; one that carries a
  data-format step (Format versions, below), 14 days; one the engine marks as a security fix,
  at once. The wait is the control that matters: it is the time in which a bad release can be
  withdrawn, and a withdrawn release is never taken.
- The job verifies the release's SHA-256, runs any format step, builds the snapshot and deploys
  with the new engine, and **only then commits the new `engine:` version and hash**. A failure at
  any step leaves the old engine, old pin and old data in place.
- No person approves an update, and there is no "upgrade" button: an admin has nothing to judge
  it by, and the build-and-deploy check protects the instance either way. The Admin page reports
  the running engine version, when it last updated, and a plain notice when an update failed and
  the instance is staying on the old version.
- The admin's configuration change (§10) never writes the `engine:` block, and the App needs no
  permission to start workflows.
- What this rests on: trust in whoever can publish a release in the engine repository. The hash
  shows only that the download was not altered on the way; it is published with the release, so
  it is no defence against a release that is itself bad. That is the waiting period's job.
- A dev instance's `nightly` or `ENGINE_SHA` pin (Dev mode, below) is outside this job.

### Hosting and scheduling

- The instance site deploys to **Cloudflare** as a Worker serving static assets (`app/wrangler.toml`),
  not Cloudflare Pages (whose dashboard now labels it "legacy") and not GitHub Pages, gated by
  **Cloudflare Access**, so a private committee stays private; GitHub Pages cannot
  gate viewers without a paid plan. On a `private` instance Access must cover every hostname
  that reaches the Worker: `workers.dev`, any custom domain, and preview URLs (which
  `wrangler.toml` turns off). The Worker also checks the sign-in itself before serving
  `/data/*` (§10), so a hostname Access misses exposes the app's code but not the committee's
  records. The deploy workflow is pinned like the engine
  release: same SHA-256 verification, same snapshot build, `wrangler deploy` as the last step.
- **Scheduling is a Worker cron; work stays on Actions.** Scheduled GitHub Actions
  runs are flaky, so a small Cloudflare Worker holds the schedules (a weekly snapshot
  rebuild, which doubles as a check that deploys still work) and fires `repository_dispatch` into the repo, where
  Actions does the heavy lifting (checkout, Python/Node build, Chromium PDFs). The
  Worker needs one fine-grained PAT (Contents read/write on the repo) stored as a
  Worker secret. Event-driven workflows (snapshot on push/PR/comment, editions on
  tag) stay on Actions directly.

Provisioning (all in the Cloudflare dashboard plus repo settings, none in git):
`CLOUDFLARE_API_TOKEN` (repo secret: Workers Scripts edit, for the site and the dispatch Worker),
`CLOUDFLARE_ACCOUNT_ID` (repo variable), `GH_TOKEN` (Worker secret: fine-grained
PAT with Contents read/write on every repo in the Worker's `TARGETS`), the site Worker's
secrets (§10), and one Cloudflare Access application and committee policy per instance, which the
Worker keeps in step with the members file.

The engine is also published as a GitHub **template repository** for instances: "Use this
template" gives an organization the workflow, an example `librecanon.yml`, and `SETUP.md`.

### `librecanon.yml` (instance root)

```yaml
v: 1
organization:
  name: Libertarian Party of Oregon
  short: LPO
  url: https://lporegon.org
branding:            # optional
  title: LPO Bylaws Committee
  accent: "#16191d"
  logo: assets/logo.svg      # in the instance repo
engine:
  version: 1.0.0
  sha256: <hash of librecanon-1.0.0.tar.gz>
sets: [lpo]          # folders under texts/
access: worker       # optional: worker | personal-token, how members write (§10); default worker
visibility: private  # who can read proposals and the site: public | private | redacted (see Visibility); default private
bots: ["librecanon-lpo[bot]"]   # the instance's GitHub App: its records carry Worker-attested names (§10)
cloudflare:          # worker mode: identifiers, not secrets; the deploy passes them to the Worker (§10)
  team_domain: https://lpo.cloudflareaccess.com
  audience: <the Access application's audience tag>
dev: false           # optional: true only for a dev/test instance (see Dev/test instance)
easter_eggs: true    # optional: false turns them off (§8)
minority_report:     # optional: the organization's rule for committee minority reports (§5)
  allowed: true      # default true (RONR permits them); false only where the organization's rules bar them
  min_signers: 1     # default 1: RONR sets no minimum
  basis: RONR        # where the number comes from: a bylaws citation, or the parliamentary authority
```

Repo owner/name are read from the Actions environment (`GITHUB_REPOSITORY`) at snapshot
time and written into the snapshot; the app never hardcodes them.

### Visibility

One question at setup, in plain language: **"Who can read the proposals?"**

- `public` — the repo is public and the site is open: anyone can read
  proposals, comments and history, on GitHub and on the site.
- `private` (default) — the repo is private and the site sits behind
  Cloudflare Access: only the people in the members file (§10) get in.
- `redacted` — the repo is private and the site is open, but its snapshot is
  authorship-stripped. The builder (`--redact-authors`; the API snapshot builder follows the
  same rules) replaces every structured name — proposal authors, proposers,
  commenters, status recorders, minority-report signers — with "Committee
  member" and drops claims that go empty. Free prose is left untouched, so a
  committee that wants this must keep names out of Justification and Notes
  bodies. The app needs no changes: it renders whatever the snapshot says,
  and GitHub-side names (commit messages, markers) never reach the public
  because the repo itself stays private. The deploy workflow passes the flag when
  `visibility` is `redacted` (to build; the builder flag exists).

Setup asks it once (`SETUP.md`) and writes the answer to `librecanon.yml`. The
two platforms enforce it independently: GitHub enforces repo visibility
(branches, PRs, comments, history), and Cloudflare Access gates the site. On a
`private` instance the Access application covers the whole site. On a `public`
or `redacted` one it covers only `/api/*`, so anyone reads and a member is asked
to sign in when they first act.

Direction matters, and setup says so verbatim: *"Start private — you can
open up later. The reverse is not true: once proposals are public, mirrors,
forks and search caches keep them public."*

- A `dev: true` instance holds seed and fixture data only, never a real
  committee's proposals.
- Changing `public` → `private` later is allowed like any config change, but
  it does not retract what was already public.

Member management lives in the app, not the dashboard: the chair or an admin
changes the committee's list in the Admin screen, and the Worker updates the
members file and the Access policy together (§10). The dashboard keeps the
one-time jobs of setup: the account, the Access application and the tokens.

### Making the engine generic

- **Document kind:** each `documents:` entry in `texts/<set>/config.yml` gains `kind: bylaws |
  constitution | platform | rules | resolutions` (its `title` is already there). UI strings say "the document"/its title, not "bylaws".
  Platforms (planks) use the same mechanism, and caucuses or parties may use it for those too.
  A platform's amendments are whole-plank additions and deletions or sentence-level edits; both
  are plain edits to the line-based merge. Convention guidance must distinguish their vote
  requirements when the organization's rules do (§5), rather than apply one threshold to all.
- **Structure labels:** each document's `structure: { level1: Article | Rule, level2: Section,
  numbering: roman | arabic | decimal, level2_marker: "Sec. N." | "N.", item_markers: ["(a)",
  "a.", "o"] }`. National documents write sections as bare `1.` items under `ARTICLE 15:` /
  `RULE 8:` headings, sub-items as `a.`, and bullets as `o`, yet are cited as "Article 15
  Section 1"; the importer and badges must handle that.
- **Procedure rules:** `amendment_rules` and `default_rule` remain per-document convention adoption
  guidance, with the denominator and `basis` (a governing-rule citation or link). They may target
  an article or section, but action-dependent requirements must also be explained (§5).
  The set's `committee_rules.recommendation` and `committee_rules.quorum` use the same `Rule`
  shape for the particular body's guidance. A quorum requirement may differ between organizations
  and between bodies in one organization; neither membership count nor a recorded tally supplies
  a default. Setup and each new term confirm these rules with their basis.
  Add `parliamentary_authority: RONR` (default) and `max_amendment_depth: 2` so an
  organization with different rules can change the warning.
- **Cycle:** config `cycle` is free text ("2027", "2026-27"); some bodies amend every year.
- **Import without local tools:** Admin › Import accepts pasted text or a `.md`/`.txt` file for one document of the set,
  runs the same heading and sentence rules in the browser, and shows a word-count check
  against the pasted source before committing. PDF import in the browser (pdf.js) is v2;
  `tools/bylaws2md.py` remains for anyone with `pdftotext`.
- **Seeding in the browser:** Admin › Seed accepts a seed YAML (§12) and creates the
  branches/PRs for an admin, after the same exactly-once check.
- **Versioned formats:** the snapshot, `config.yml`, `librecanon.yml`, `members.yml`, the PR
  block, the status-comment marker and the publication files each carry a `v` (see Format
  versions below).

### Format versions

These formats carry an integer `v`, starting at 1: the snapshot, `texts/<set>/config.yml`,
`librecanon.yml`, `members.yml`, the PR metadata block and the status-comment marker (§5), and the
publication files: an edition's record and `edition.json` (§18). `data/version.json` is deployed with the site and records the engine version and the `v` each format has in that release.

- **Reading.** A reader accepts any `v` up to the highest it knows (an older one goes through
  an upgrade step, once one exists) and refuses a higher one. An absent `v` means 1 in the
  places people edit by hand: `config.yml`, `librecanon.yml` and a PR block (a PR body can be
  edited on GitHub). The snapshot, `members.yml` and the publication files are always written with `v`.
- **Bump only for a breaking change:** a field's meaning changes, a field becomes required, or
  a field is removed. Adding an optional field is not a bump. Readers ignore unknown keys, and
  the Admin page lists them as warnings so typos get noticed. Otherwise every new option would
  force an engine upgrade.
- **A snapshot newer than the app** means a stale tab met a newly deployed snapshot (the same
  release builds the site and its snapshot), so the admin has nothing to fix. The message is
  "A newer version of this site is available — reload." A newer app reading an older snapshot
  just accepts it.
- **Legacy data and writes.** Accepting an older format for reading does not imply it is safe to
  write when meaning cannot be upgraded automatically. Such data remains read-only until explicitly
  migrated; explain that migration is required rather than asking the member to reload indefinitely.
  For the decision-meaning migration, new snapshot builds require every configured set to be v2 and
  fail with migration guidance for legacy or mixed configs; the prior deployment remains available.
- **Stale tabs do not write.** The app fetches `version.json` (no cache) when the tab regains
  focus and before every write. If the deployed engine version or any `v` differs from what
  the tab was built with, it shows the reload banner and blocks saving until the user reloads.
- **PR blocks.** A writer that rewrites a block keeps the keys it does not know, so an older
  tab cannot silently drop newer fields. A tab refuses to edit a block whose `v` is higher than
  it knows ("Reload to edit this proposal").
- **Data ahead of the engine.** If `version.json` is unchanged and a file's `v` is still higher
  than the app knows, the data was written for a newer engine than the one pinned in
  `librecanon.yml`. The message names the file, both versions and the fix: upgrade the engine.
- **One unreadable proposal must not break the site.** The snapshot build skips a proposal
  whose block it cannot parse, or whose `v` is too new, and lists it under the set's
  `skipped: [{number, reason}]`. The Proposals screen shows "1 proposal couldn't be read" with
  a link to the PR.
- **Config files are different.** `librecanon.yml`, `config.yml` or `members.yml` failing
  validation (including a `v` too new for the pinned engine) fails the workflow before
  deployment. Cloudflare then keeps serving the previous site, and the Actions log names the file,
  both versions and the fix.

### Several sets in one instance

An instance may list several sets (`sets: [lpo-bylaws, lpo-platform]`), for example a bylaws
committee and a platform committee. Each set has its own folder, `config.yml` (cycle, convention
date, statuses, template), branch prefix, roles in the members file and `reports/<set>/…` paths,
so the committees run on separate timelines and start new terms separately.

- **Separate: writing.** The Worker checks a person's role for the set being written (§10), so a
  member of one committee cannot change the other's proposals. One person may hold different
  roles in each.
- **Shared: reading.** `visibility` and the sign-in list cover the whole instance, so everyone
  listed for either committee can read both.
- **Shared: admins, the App and its rate limit** (§7), and the repo's GitHub owners.

Committees that need different readers run separate instances.

### Solo operator (an instance under one personal account)

An organization may run its instance from one person's GitHub account, with no GitHub
organization. The engine does not care who owns the repo, the App can be owned by and installed
on a personal account, and members and the chair never need GitHub access, so nothing else in
the design changes. What is weaker, and `SETUP.md` must say so before the choice is made:

- **Succession.** §11 asks for two owners; a personal account has one. If that person leaves or
  is lost, the repo, the App and its key go with the account unless transferred first. The cycle
  archive (§11) kept outside GitHub is then the organization's only copy, so a solo instance
  builds it at every edition, not only at a new term.
- **No second pair of eyes on GitHub.** The one owner can change anything directly.

An instance never needs its own fork of the engine: it pins an engine release (Split, above).

### Instance setup (`SETUP.md`, written for a non-developer admin)

The aim is a short setup: the GitHub App is created from a prepared manifest in a couple of
clicks, and the Cloudflare side is scripted (both to build). The steps:

1. Create the repo from the template: private, unless the instance is to be `public`.
2. Cloudflare: an account used for nothing else (§20); the Access application for the site with
   emailed codes as the sign-in method; a deploy token for the site Worker. Put the deploy token
   and account id in the repo's Actions secrets and variables.
3. GitHub App: create it from the manifest and install it on this repo only. Store its id and
   private key, a freshly generated fingerprint key, and an Access-policies token as the Worker's
   secrets (§10). Keep a copy of the fingerprint key where the organization controls it.
4. Fill in `librecanon.yml`: organization, `visibility`, the App's account under `bots:`, and
   under `cloudflare:` the Access team domain and audience tag.
5. Create the first admin: the setup tool writes `members.yml` with the admin's name and the
   fingerprint of their email, and adds that email to the sign-in policy. This comes before any
   change in the app: a members file with no admin is invalid, and tidying the sign-in list
   (§10) removes every address the file does not hold. Every later change to the list is made
   in the app.
6. The admin signs in on the site and, in Admin: imports the document(s); sets the cycle and
   convention date; sets the minority-report minimum (§5): the page searches the imported
   documents for "minority report" and shows each passage beside the field, so the admin reads
   the number off the bylaws; if nothing is found (or the instance holds no bylaws, as for a
   platform-only instance, where the admin enters it by hand), it proposes the parliamentary
   authority's rule, 1 for RONR. Either way the admin confirms it and its basis is recorded.
7. The admin assigns the chair; the chair adds the members and shares the site link.
8. Write the handover page (§11 Succession); give the GitHub organization a second owner.
9. Optional, where GitHub allows it (a public repo, or a paid plan): a ruleset on `main` that
   admits only the App and the owners. A private repo on a free plan cannot have one (the
   rulesets API answers 403), and the design does not depend on it (§20).
10. After each convention: Admin › New term (§11, §19). Before ever deleting the repo, build the
    cycle archive.

### Dev/test instance

**Repo.** A private repo (`LPOregon/librecanon-sandbox`): the seeds hold unpublished committee
work. Its site is behind Cloudflare Access. `librecanon.yml` gets `dev: true`, which turns on the
allowances below; a production instance with `dev: true` should fail validation in CI. Data: an
`lpo` set seeded from `seed/lpo-2027.yml` and an `lp-national` set from the national fixture.

**Dev-only allowances.**

- **Unpinned engine.** A dev instance pins an engine commit in its workflow (`ENGINE_SHA`) and
  may move it freely; once releases exist it may set `engine: { version: nightly }` without a
  SHA-256, and the site shows a DEV banner. Production instances require a pinned release and
  hash.
- **Local loop.** `npm run dev` with `LIBRECANON_REPO=<owner>/<repo>` and a token in `.env.local`
  builds the snapshot locally against the sandbox repo, with no deploy in the loop.
- **Seeding and scenarios.** `tools/seed_repo.py` and `tools/exercise_sandbox.py` (§12) refuse
  unless the repo is private and says `dev: true`.
- **Reset** (to build). `tools/reset_sandbox` closes every proposal PR, deletes every `*/p/*`
  branch, restores `main`'s texts and re-seeds, under the same guards, as the repo's owner.

**State (2026-11-11).** The sandbox deploys from its own workflow, reading its real pull requests
with the reader (§7): 24 proposals across the two sets, including amendments that are behind
their parent in all three ways. Writes there are made with the owner's own account until the
write broker exists. Not exercised live: a fork pull request (needs a second account and the
organization's permission to fork a private repo); covered by the reader's replayed-response tests, recheck once the engine is public.

**Attribution check.** Make a commit through the contents API with an explicit `author` field,
then compare the resulting `committer`, `author.login` and `verification`. Commits are claims
either way (§10); this only records what GitHub shows.

### Licensing

The Unlicense covers the engine code and the template only — never the texts or seed
data, which remain under the control of their respective organizations. Each instance
licenses its own data.

### Larger bodies (e.g. the LNC or the national Bylaws Committee)

- **Identity:** Worker is the target member access model. During development, `access` still accepts two modes in `librecanon.yml`:
  - `worker` (default): the instance's Worker holds the GitHub credential and each member signs
    in through Cloudflare Access (§10). A large body gets real identity and roles without anyone
    needing a GitHub account.
  - `personal-token` (temporary development support, scheduled for deletion): writers use their own GitHub account and fine-grained token; PR authors and comments are GitHub identities.
  Current implementation and integration evidence for each mode are tracked in HANDOFF.md; the
  existence of a mode or an endpoint is not proof that its complete member workflow is verified.
- **Scale:** paginate every list API call; snapshot stores edits, not full texts (§7);
  Proposals list virtualizes long lists and filters by article; Combined view renders
  collapsed sections lazily. Acceptance includes a synthetic test: a 60-page document with
  200 proposals loads and combines 30 of them in under 2 s on a mid-range laptop.
- **Records:** decisions and comments already live in the PR history; Export › Report adds a
  per-proposal log (decisions with dates and recorders) for committees that must publish one.

### Order of work

**Development and adoption policy** (decided 2026-11-14): work independently as far as practical,
building confidence through the isolated checks of §13. An early committee pilot is not a gate
on any development milestone, and the existing broker/UI/milestone sequence remains available.
Once there is reasonable demonstrated confidence that the required workflow is functional, bring
the LPO Bylaws Committee in at whatever stage its work has reached. Do not require a new cycle,
restart its deliberations or re-enter work unnecessarily: import the current adopted text,
proposals and recorded decisions from their actual sources, preserving known ids and provenance.
Historical decisions whose exact wording cannot be established remain explicitly unbound (§5);
never attach them to today's wording by assumption.
First committee use provides the real-user validation of navigation and efficiency; it is not
a prerequisite to taking development further in isolation. Broader affiliate rollout still follows
the setup and operator checks below. This changes adoption timing, not the application's scope.

1. **M1, read-only.** Initial implementation: snapshot; Proposals, Combined, Proposal, Text and Present
   screens; both test sets; the reader, and a sandbox deploying from real pull requests. Current
   defects and verification limits are recorded in HANDOFF.md.
2. **M2, committee work.** Existing personal-token implementation includes the editor, comments,
   statuses with tallies, fold-in, rebase/Update, import and seed. Completion of the write broker,
   end-to-end working-letter/location support (§5), coordinated changes (§9), decision/consideration
   records and locks, roll calls and minority reports (§5), and live reads (§7) remains required.
   Passphrase removal is complete; HANDOFF.md tracks the partially built broker and the real-service
   verification still owed. This milestone list is scope, not a claim those workflows all passed.
   Acceptance 3–6, 12, 13 and 15.
3. **Interim record** (§18): needs only the snapshot, so it comes before editions.
4. **M3, publishing.** Editions; Report and Notice with an optional Composite; history and compare.
   Acceptance 9 and 10.
5. **M4, a new term** (§19). Import the official text as the new base; outcomes; carry forward;
   archive. Acceptance 11, 14 and 16.
6. **M5, 1.0.** Engine/instance split, template, `SETUP.md` with the scripted setup, docs and
   videos (acceptance 17), and moving LPO's data to a private `LPOregon/librecanon-lpo`; the engine
   repo then loses its LPO data and history and becomes public. Before inviting a second
   organization: cut release 1.0.0 and check the setup steps by creating a second test instance.

A threat-model pass (§20) and a UI redesign (§8) come before M3.

## 16. Open questions

- the App's name; who holds admin.
- How CI recognises a production instance, for the check that rejects `dev: true` on one (§15,
  Dev/test instance).
- Whether a request to the Worker fits Cloudflare's free plan (10 ms of compute, 50 outgoing
  calls): to measure on the sandbox once the first write endpoint exists (§7).
- Whether Cloudflare's rate-limiting binding is available on the free plan (§10, per-person limit).
- How many Worker requests a private committee's day of use makes, now that its `/data/*` reads go
  through the Worker (§10): expected to be far below the free plan's 100,000; to count on the sandbox.

## 17. Lessons from the LP national Bylaws Committee

Sources: the 2024 committee's Google Group (public archive) and the 2026 committee report
(v5.2) on lp.org, tested against the 2024 Bylaws and Convention Special Rules.

### How that committee works

- Proposals arrive under working letters (A, B, … AA, P1), are discussed by email and in noticed,
  recorded meetings, and triaged: "red-line" = struck from the report, "yellow-line" = held
  (cut items go to an after-action report for the next committee).
- Members rank the surviving proposals; the secretary compiles mean/median rankings; the
  report numbers proposals **in the order the committee wants them considered**.
- Decisions are email ballots (yes / no / abstain, numbered, 7-day window, co-sponsor needed to
  start one; alternates vote when a member is silent), plus chair rulings and appeals.
- The report gives each proposal: title, origin ("similar to Proposal 10 from the 2024
  report"), affected sections tagged (Amend) / (New) / (Delete), Problem, Solution, Benefit,
  Proviso (effective date), then the marked text. It has a formatting key (additions blue bold
  underline, deletions red bold-italic strikethrough), a thresholds header, minority reports
  with signers and substitute text, and revisions issued as supplements.
- The report states that each proposal stands alone against current text and that
  overlapping proposals may conflict — without saying where. The membership then rated each
  proposal 1–5 in a survey.

### Smoke test (`fixtures/lp-national-2026`)

Two documents: `bylaws` (Article 15) and `special-rules` (Rule 8).

| Selection | Result | Meaning |
|---|---|---|
| #4 + #8 | Article 15 Section 1: identical edit, applied once. Rule 8 Section 2: one **hard conflict** over the whole sub-item block | #4 deletes sub-items (a)–(c) that #8 rewrites. The report doesn't flag this; LibreCanon does. |
| #4 + #1, #8 + #1 | clean | Different sections of Rule 8. |

Other overlaps the report leaves to the reader: #4 and #8 also share Article 15; #10 and #13
share Article 11; #11, #12 and #15 share Article 10; #2 renumbers articles that #18 cites.

### Requirements this adds

v1:
- Several documents per set (§4, §15).
- Section-level and per-document amendment thresholds (§15).
- Configurable status vocabulary per instance (`statuses`, §5), including triage (keep / cut /
  hold → carried to the next cycle) and a **report number** separate from the working id.
  The number is report-facing; consideration order follows the chair-set `report_order` and its
  document-order fallback (§5), not the report number.
- Status changes record tallies (yes / no / abstain), a ballot reference, and an optional
  rationale (`Recorded`, §7); the app records results, it does not run ballots.
- Minority reports: `minority_report: {for, signers}` in the PR block, a substitute for the
  proposal `for`; once the organization's minimum number of signers is met (`min_signers`, §5),
  exports print it in the separate minority-report section after the package, with a pointer
  from the majority proposal (§18). The editor can declare one and its page shows the signers
  (implementation status in HANDOFF.md).
- Proposal template per instance (`template`, §5; e.g. Problem / Solution / Benefit / Proviso,
  or Justification / Problems / Notes) plus `origin:` (carried over from an earlier report).
- **Report export** (to be implemented as the Report edition, §18) in the national shape: formatting key, thresholds header, per proposal
  the computed (Amend)/(New)/(Delete) section tags, template sections, marked text, minority
  reports, and an **Interactions appendix** listing every pair of proposals that conflict,
  make identical changes, touch the same section, or renumber/delete sections another cites.
  Published as editions (§18): Draft, Final, Supplement; publishing tags the repo.
- **Cross-reference warnings:** when a proposal deletes or renumbers an article, section or
  rule, list every citation of it ("Article 8", "Rule 8 Section 2") in the merged documents
  and in other proposals.
- New term offers **Carry forward** (unconsidered or held proposals move to the next cycle
  with `origin:` set) as well as close (§19). Carried proposals are rebased onto the new cycle's `main`
  (§5); one that comes out `empty` is suggested for closing as "already adopted".
- Identity: real sign-in and roles for every member (§10), which the national committee needs.

### Practice this follows: the national Platform Committee (reviewed 2026-11-12)

From the committee's public lists (2022, 2026), the 2024 Bylaws Committee list, the 2022, 2024 and 2026
Platform reports, and the national Bylaws and Convention Rules. No public 2024 Platform list was found, and
some threads were read only in part, so treat this as a sample of practice, not a survey. National
numbers below are LP-specific and belong in an instance's configuration, never in the engine.

- **Votes are the committee's and are printed as tallies.** Reports show "Adopted 9-3-1 3/3/22",
  "Approved 11-1", "Approved as amended 11-2-0", "Adopted Without Objection 1/30/22"; the words Adopted,
  Approved and Passed are used for the same thing. Votes are taken in meetings and by email ballot
  (numbered by the secretary, open seven days, replies to the whole list). Reports print counts,
  not names. The current national bylaws, Article 11 §6(a), require a majority of committee members
  present for a do-pass recommendation; "majority of votes cast" is not an interchangeable
  denominator. Source: https://lp.org/wp-content/uploads/2026-Indexed-LP-Bylaws-and-Convention-Rules-w-2026-JC-Rules-1.pdf.
  This national rule is configuration guidance, not an engine default for affiliates; quorum and
  other applicable requirements are confirmed for each body (§5).
  → §5: recorded decisions, counts without names, `without_objection`, `as_amended`, configurable labels.
- **Rejected proposals drop out quietly;** there is no "failed" label in the reports. → §5 three kinds of
  status; §8 the quiet chip.
- **Authors revise ("v2") and withdraw informally before a vote; after a vote, changes are
  committee business.** A withdrawn proposal has been revived. This sampled drafting practice is not
  permission to replace formally pending wording: §5 distinguishes drafts, formal consideration,
  committee-authorized release and post-decision changes; restore retains the relevant locks.
- **Alternatives are independent proposals** flagged in words ("if proposal 16 does not pass"), each shown
  against current text, with a standing note that the report does not account for other proposals; the
  committee recommends several on one plank. → §5 `condition`, no bar on recommending alternatives.
- **The committee sets the order of consideration itself** (Convention Rule 5.2), in practice by members
  scoring items and the secretary averaging. → §5 `report_order` by hand; member ranking in v1.1.
- **Minority reports:** four or more Platform Committee members (two for Bylaws and Rules), printed in a
  separate section or supplement. → §5 per-set `minority_report`, own section in the report.
- **Report format:** current wording / proposed amendment / if adopted will read; rationale (Problem /
  Solution / Benefits in 2026, which a set's `template:` can express); additions blue and underlined,
  deletions red and struck; a header stating the vote each kind of change needs. → §18, §8 redline colours.
- **Where it hurts:** the exact wording scattered across emails, numbered report drafts passed as
  attachments, unhighlighted fixes slipping in, votes whose state nobody can find, several tools at once.
  These are what the proposal page, the history and the recorded decision exist to remove.
- **Struck text comes before added text.** The 2026 report states "Where possible, strikeouts precede
  additions." → §6: wherever a deletion and an insertion meet, on screen and in every report, the
  deletion is shown first. A test asserts it (§13).
- **Carried-over proposals name their origin** ("This was Proposal 9 from the 2024 Platform Committee").
  → `origin:` (§5) is printed under the title on the proposal page, in its list row's meta line and in
  the report.
- **Already covered:** changes after publication go out as supplements (§18 editions, `supplement-1`).
- **Seen and declined (decided 2026-11-13):** cosponsors as a gate on late proposals, and a cutoff after
  which only items already noticed are in order. Neither is built: the chair's `report_order` and
  decisions already cover it. Revisit only when an organization asks.
- **Not adopted from practice:** second-degree amendments were not seen, but RONR allows them and they stay
  (§5). Seating alternates and in-app ballots remain v1.1.

v1.1:
- **Floor sequence** view: apply the package in report order and show, after each adoption,
  which later proposals still apply cleanly — what delegates face when an earlier proposal
  passes.
- Member ranking: each member ranks proposals in the app; mean and median shown; the chair
  sets the report order.
- **Seating an alternate for one vote** without promoting them (the national committee's practice
  when a member is absent). Until then the recorder notes it in the roll call.
- **In-app ballots** (needs the write broker, §10): the chair opens and closes a ballot on a
  proposal; each signed-in member votes once; the app tallies and records the result with its roll
  call. Every vote is a roll-call vote (the repo is readable by the committee, so no secret
  ballot). Quorum, who may open a ballot, how long it stays open and whether alternates vote are
  per-instance config.

v2:
- Import proposals from a published redline PDF. Feasible: in the 2026 report, additions are
  set in bold and deletions in bold-italic fonts, and pdf.js recovered both from #4 and #8
  exactly (headings are also bold and need excluding by position/pattern).
- Public feedback (ratings and comments from members who aren't on the committee).

## 18. Published documents, editions and end-user docs

### What the committee publishes

| Document | Reader | Contents |
|---|---|---|
| **Committee Report** | delegates, members | Front matter from `reports/<set>/<cycle-slug>/front.md` (cover letter, committee members, process summary); formatting key; thresholds; the package in report order (§5), each proposal with computed section tags, its `origin` line if it was carried over ("Proposal 10, 2024 report", §5), its `condition` line if any, template sections, proviso, three texts (current wording, proposed amendment, and how it will read if adopted; each proposal against the current text alone, with a standing note that it does not account for other proposals), marked text, committee vote (the latest decision as "Recommended 9–3–1 · date", "without objection" or "as amended", §5), and a pointer to its minority report if any; then the minority reports in their own section; **Interactions** appendix (§17); appendix of cut / held / carried-over proposals. |
| **Notice** | the convention call | The package's formal text as §8 describes, with the scope-of-notice note. |
| **Composite (optional)** | delegates | Each document as it would read under the illustrated selection: clean text, change badges in the margin, "Unofficial composite — not adopted text" on every page. No Composite is produced while that selection has a hard conflict. Where recommendations are alternatives, the publisher may choose an illustration and print those choices in its header, or omit the Composite. This never removes recommendations from the Report or Notice. |

Front matter is edited in the app (plain section editor, same save path as proposals) and is
the only free text the publication adds.

### Editions

Non-technical readers track **named, dated editions**, never version numbers or commits.

- Names per cycle: `Draft 1`, `Draft 2`, … then `Final` (once), then `Supplement 1`, `2`, …
  for corrections after Final. The app suggests the next name; slugs are `draft-1`, `final`,
  `supplement-1`.
- One edition = Report + Notice, with an optional Composite, from the same frozen state
  (decided 2026-11-14). Separately recommended alternatives or overlapping changes may prevent a
  single Composite without preventing a valid Report or Notice. The publisher chooses whether to
  include it; if omitted, the edition preserves and displays the reason (for example, conflicting
  recommendations or unresolved alternative choices). No download is offered for an omitted file.
  Omitting the Composite never waives Report/Notice validation or committed-text requirements.
  Inclusion or omission is fixed at publication; later changes require a new edition.
- **Publish** (the chair, after a confirmation; the publisher's name comes from their sign-in,
  §10) writes `reports/<set>/<cycle-slug>/editions/<slug>.yml` (`v: 1`): name, date,
  published_by, notes, the package and its order, whether the Composite is included or its omission
  reason, any illustrative alternative choices for an included Composite, each
  proposal's head SHA and each document's base SHA, plus a frozen copy of every other publication
  input: each package proposal's PR body sections and its status record at publish time (status,
  date, recorder, tally, roll call, ballot). `editions.yml` renders from these frozen copies,
  never from live PRs, so later edits cannot change a published edition. Refuses while any
  package proposal is behind (§5, committed text only).
- These files live on the branch `reports/<set>/<cycle-slug>`, which the Worker writes for the
  chair (§10). Publishing also creates the tag `report-<set>-<cycle-slug>-<slug>`, pushed by the
  App: a tag pushed with a workflow's `GITHUB_TOKEN` would not start the next workflow, and one
  pushed by an App should (to confirm on the sandbox).
- **Frozen output:** a separate workflow, `editions.yml`, runs on an edition tag. Like the deploy
  workflow it runs only the pinned engine release (§15), and the App cannot change workflow
  files (§10). It renders the Report, Notice and any included Composite to PDF with headless Chromium,
  commits them and `edition.json` (`v: 1`) to `reports/<set>/<cycle-slug>/editions/<slug>/` on
  the reports branch with the workflow's own `GITHUB_TOKEN`, so no App secret is stored in
  Actions, and attaches the same files to a GitHub Release for the tag as the archive copy.
  Only an intentional omission recorded at publication leaves out a Composite; an unexpected
  rendering failure is reported, never silently converted into an omitted output.
  A commit pushed with `GITHUB_TOKEN` starts no other workflow (only `workflow_dispatch` and
  `repository_dispatch` are exempt), so it finishes by dispatching the deploy workflow (§7). The deploy build copies editions from the branch
  into the site, so the site never fetches release assets (they send no CORS headers) and the CSP
  is unchanged. Chromium lives only in `editions.yml`: the deploy workflow stays minimal, and if
  rendering ever breaks the site still deploys. An edition never changes even if branches are
  later edited, rebased or deleted.
  The frozen decision inputs include each decision's exact-wording binding and blank data (§5),
  even when a later approved amendment means the report's current wording differs from the wording
  of an earlier vote. Publication and cycle archives retain the material those decisions reference.
- **Every PDF page** has a footer: "<organization> <body> Report <cycle> — <edition> —
  <date> — page x of y". Drafts also carry "DRAFT — not for adoption" in the header.
- **Interim record.** The record of everything approved so far, available to any member at any
  time from the Reports screen and the Export menu, built in the browser from the snapshot the page
  already holds (no GitHub call, no workflow, no publishing step), so it works at a meeting and still
  works if GitHub or the site is unreachable the next hour. A member keeps the file; nothing about the
  committee's work then depends on the system staying up or staying honest. It is a zip:
  - `report.md` (and a print view to PDF): first the **approved package** (proposals whose status has
    `in_package`, in report order), each with its id, title, status, the vote with its roll call and
    tally, who recorded it and when, the full text of its change against the current text, its
    justification, its comments, and any minority report with its signers; then every other proposal
    and amendment briefly, with its status, so nothing is silently omitted.
  - `snapshot.json`: the exact data the report was made from.
  - `manifest.json`: when it was made, the repository, the commit id of `main`, and for every
    proposal its pull request number, branch, head commit id and base commit id, plus the SHA-256 of
    every other file in the zip. Each commit id can be looked up in the repository by anyone with
    access, and a copy of the repository (`git clone`) holds the same history, so the record can be
    checked against git itself, not just against this tool.
  - A header on `report.md` says it is **interim and unofficial**, names the moment and the
    snapshot's age, lists any proposal that was behind (and shown rebased) and any status record the
    build ignored (§5), and says which names come from a verified sign-in and which do not (§10).
  What it does not claim: it is a record of what the system showed, not a signed document.
  An edition freezes and tags its inputs, but neither a tag nor hashes stored alongside the files
  prevent a privileged operator from replacing them. Independently retained copies provide a
  comparison point; interim manifests must agree about commits they share.
- **Report history** (`#/<set>/reports`): editions newest first, each with date, publisher,
  notes, PDF downloads, a permanent link, and an automatic plain-English changelog against
  the previous edition: proposals added to or dropped from the package, status changes,
  "#4.2 revised" (text changed), renumbered (report number changed), front matter edited.
  **Compare** shows a redline between any two editions, per proposal and for the whole report.
  `latest` always resolves to the newest edition.
- **Proposal pages** show "Revised <date>" and a history of its commits (date and member name
  from the commit message, shown as claims, §10), independent of editions.

### End-user documentation and videos

- `docs/` in the engine: task pages written for non-technical members — viewing and
  presenting; signing in; proposing; amending; commenting; setting status and recording votes;
  publishing an edition; keeping an interim record; managing the committee's list; and an admin
  set: instance setup (§15) and starting a new term. Each screen's "?" opens its page.
- Publishing help is `docs/publishing.md`. It explains a clean package with all outputs, alternatives
  illustrated by a printed choice or left without a Composite, and overlapping recommendations
  published separately without a Composite. It states that the illustration is not a committee
  decision, that omitted-output reasons stay with the edition, and that all other validation remains.
- **Help renders in the app** (decided 2026-11-14): the "?" opens that screen's page inside the
  app, through the one Markdown component (no raw HTML, §10). A member is never sent to GitHub
  to read help.
- **Every task page says where the task happens** (decided 2026-11-14): what is done in the app,
  and what happens out of band, in the committee's meetings (debate, the vote itself, rulings),
  with the app only recording the result.
- **Videos:** one task per clip, 30–90 s, 1280×720. Each is a Playwright script
  (`docs/videos/<task>.spec.ts`) run against a freshly reset sandbox (§15) with
  `recordVideo`; every step declares caption text, and the runner writes timestamps into a
  WebVTT file as it goes. ffmpeg encodes H.264 MP4 plus a poster frame. The same runs capture
  the docs' screenshots.
- Engine CI re-records all clips and screenshots on each release and attaches them to the
  release (not committed: size). Docs reference them by release URL, so documentation always
  shows the released screens. A clip whose script fails fails the release: the scripts are
  also end-to-end tests.
- Captions only in v1 (accessible and usable with sound off); a human voice-over track can be
  added later without re-recording.

## 19. After the convention: a new term

The formal act happens at the convention, outside the app, and by the time the minutes are
published the committee has disbanded and a new one is forming. The organization already
produces the authoritative result, the amended text its secretary publishes, and the app adds no
authority to it. So there is no reconciliation, no certification and no minutes import. The
steps, in the order of §11:

1. **Import the official text.** The admin imports the published amended document as the new
   base of each document, with the same import and word-count check as at setup (§4, §15). The
   Worker commits it to `main` and tags `adopted-<set>-<YYYY-MM-DD>`; the redline against the
   previous text is the history. One person does this, as a visible commit; there is no
   certifier role and no second approval. If the convention adopted nothing, the admin confirms
   that and the base stays.
2. **Outcomes, if wanted.** The chair or admin may mark each proposal with an ordinary status
   from the config ("adopted at convention", "failed", "not reached"). The minutes remain the
   record of what happened on the floor.
3. **Carry forward.** Each unfinished proposal is rebased onto the new text (§5, §17). One
   adopted as written comes out `empty` ("already in") and is closed; one adopted with floor
   changes, or colliding with something else that passed, shows as a conflict for a person to
   close or rework; the rest continue into the new cycle with `origin:` set.

**What the import means.** The imported text is the text in force as the organization published
it. Two cases need a person's judgement, and the app models neither:

- **Two-convention rules** (LPO Art. XVIII). An item passed once is not yet in the published
  text. It is carried forward with the `ratify` status and `origin: passed-first <cycle>`.
- **Delayed effect** (a proviso, or LPO Art. XV's four-year delay). The secretary's published
  text decides whether the change appears yet; if it does not, the proposal is carried forward
  with a note of its effective date.

Given up, knowingly: floor changes traced inside the tool, and a two-person check on the adopted
text (§20).

## 20. Threat model

This is the **durable security and privacy design contract**, reviewed against the current
design on 2026-11-14. Read it when developing or auditing LibreCanon. Requirements below are
not claims that controls are implemented or deployed. §5, §7, §10, §11, §15, §18 and §19 define
the detailed behavior; HANDOFF.md records implementation progress.

The dated files under `threat-model/` are historical, local-only analysis, not the current
contract or a release approval. The broker-era report is
`threat-model/2026-11-11-deep-web-2/report.md`; the earlier run predates the broker.
That report is partial; its selected STRIDE per element and LINDDUN PRO methods did not run.
This review updates durable design only: no findings were added, closed, re-rated or verified.
It read the relevant design sections and historical Markdown context, not current implementation,
instance configuration or live services; it makes no new assurance or regulatory-compliance claim.

### Scope, assets and authority

- **Assets:** adopted text; proposals and their revision-bound decisions; attribution, roles and
  membership; frozen editions and recoverable archives; unpublished committee work; personal
  data; credentials; and enough read/write availability to conduct committee business.
- **Actors:** anonymous viewers; signed-in nonmembers and removed members; commenters, members,
  chairs and instance admins; direct GitHub writers/owners; engine maintainers and release
  publishers; Cloudflare operators; outsiders and compromised accounts. GitHub, Cloudflare and
  the member's email provider are trusted dependencies, not authorities on committee decisions.
- **Authority:** LibreCanon records business conducted outside it. A verified recorder is not
  proof of a vote, quorum, consent, eligibility or adoption. The organization's published text,
  not a composite or recorded status, establishes the adopted text (§19).
- **Modes:** broker-mode members receive no GitHub credential. `personal-token` instead grants
  the user's GitHub authority directly and cannot enforce broker roles against direct API use.
  Sets separate writes, not readers, admins, credentials or budgets. Different private audiences
  need separate instances (§15); separate instances in one Cloudflare account still share its
  operator and the account-wide Access-policy credential's blast radius.
- **Input trust:** all PR-controlled strings, repo text, configuration values and imported
  documents remain data, never executable instructions. Valid syntax or App attribution does
  not make their text safe to render, interpolate into commands, or use as paths.

### Trust boundaries and invariants

| Crossing | Required invariant |
|---|---|
| Browser → Access → Worker | Validate the token independently of edge routing, then membership and operation-specific authority; a valid sign-in alone grants no write. Missing configuration or failed validation refuses access. |
| Caller → broker operation → GitHub App | Bind the request to the configured instance repo, set, PR, allowed paths, actual base/head and current state. Never accept arbitrary upstream URLs or GitHub operations. Browser controls are not authorization. |
| Members file ↔ Access policy | The file governs authority. Preserve §10's add/remove ordering, guarded tidy and explicit partial failures; writes use current membership, private data reads allow at most the stated five-minute cache. |
| GitHub records → reader → browser | Enforce provenance before interpreting markers, and safe rendering afterwards. Snapshot, targeted live read, print and export must not disagree about trust or decision meaning. |
| Repo/event/package → privileged build → deployment | Execute only the pinned, verified engine and trusted workflow/dependencies; instance records and PR content are data. No PR checkout or shell interpolation; credentials belong only in the steps that need them. |
| Repo records → site/publications/downloads | Apply visibility to every derived artifact, not just `snapshot.json`: private record-derived files belong under protected `/data/*`, with private/no-store responses. Public/redacted output contains only the intended public projection. |
| Member browser → local storage/export/link | Drafts and remembered tokens are sensitive on shared devices; honor the Remember/Leave rules. Exported files and shared URLs must not accidentally carry credentials or private state. A saved copy cannot be revoked. |
| Operator/admin → configuration/import/release | Administrative authority is distinct from committee rights. Configuration can change identity trust, readers and executable engine pins; treat it as a privileged change, not harmless styling. |
| GitHub/Cloudflare → archive/recovery | History, tags and releases remain mutable by privileged operators. Retain independent archives and required decision inputs; document secret custody, expiry, revocation and handover (§11). |

The broker is a shared-credential boundary: its App can do more than any one member may.
Revalidate authority and the target revision for each state-changing operation; a stale tab,
concurrent update or changed PR base must not turn an authorized operation into another one.
Report conflicting or partially completed writes honestly; do not silently repeat an uncertain write.
In particular, fold targets an eligible amendment's parent branch, **never `main`**.

Formal consideration and substantive decisions bind immutable head/base commits and blank data
(§5). Author edits, restoration, ordinary status changes, rebases and folds must preserve those
locks and earlier decisions; a vote never silently transfers to different wording. Publishing
freezes the actual inputs and illustrative choices (§18), not whatever live PRs contain later.

### Personal data and lifecycle

Email addresses pass through the email provider, Access and Worker memory; never persist them
in the repo or application logs. Cloudflare/GitHub operational logs, backups and retention are
separate provider/operator surfaces to inspect, not covered by "no database".
The roster's keyed fingerprints are stable **pseudonyms, not anonymization**: they link records
even without the key; key compromise enables testing guessed emails. Names, membership, named
votes and authored prose can reveal political association and opinions.

The permanent-record notice, optional tally-only recording and limited deletion promises in §10
apply across snapshots, live reads, editions, archives and browser copies. `redacted` is only
structured-identity stripping, including roll calls and any newly added identity fields; free prose,
links and contextual clues can still identify people. Audit every output's projection rather than
assuming a private repo makes a public export safe. Removal stops future authorized access within
the documented bounds; it cannot retract downloaded records, git history or previously public data.

### Development and future audit use

- For a change to identity, roles, write targets, decision state, rendering, data fields,
  publication, visibility, storage, dependencies, deployment or recovery, identify the affected
  boundary above and preserve its invariant. Update this section with intentional design changes
  in the same change; do not leave the durable decision only in a chat or dated audit.
- Verify the changed boundary's refusal and success paths at its enforcement point, including
  the applicable unauthorized, cross-set, stale/concurrent and partial-failure cases. Reuse
  existing checks; a hidden UI action is not evidence that a direct request is refused.
- An audit starts from this contract and the actual deployed revision, then traces each relevant
  boundary through code, workflows and instance settings. Distinguish specified, implemented,
  tested and deployed controls; retain evidence and unknowns rather than inheriting old verdicts.
  Include alternate hostnames, static downloads, publication jobs and direct GitHub access.
- Keep dated findings, severity, remediation and verification status separate. An accepted risk
  applies only while its stated conditions hold; changes to operators, collaborators, account
  contents, visibility, access mode or credential scope require renewed review, not automatic
  acceptance. A future audit may challenge those conditions without reopening settled product
  choices merely because a stronger design exists.

### Spoofing

- A member's identity is their Cloudflare Access sign-in, validated by the Worker on every
  request (§10). Whoever controls a member's mailbox can sign in as them: the emailed code is
  the only factor.
- A name on a Worker-written record is the name assigned in the members file, attested by the
  Worker for as long as the App made the record's last edit; a name marker on any other
  account's record, or on an App record someone else edited last, is ignored (§10). Key accounts by numeric
  `id`, not login. `ghost` (a deleted account) shows as "former account".
- A status marker counts only from the instance's App or an account with write or admin
  permission (§5), never from organization membership alone.
- In `personal-token` mode the GitHub account is the identity.

### Tampering

- In broker mode no ordinary member holds a GitHub credential. The Worker checks the caller's role for the set, writes
  only where §10 allows, and never forwards an arbitrary request. It writes to `main` only for
  the members file, an admin's configuration change and an admin's import.
- **Who can still change `main` directly:** the repo's GitHub owners and anyone given write
  access on GitHub, and anyone who obtains the App's key. A private repo on a free plan has no
  ruleset to stop them (§15); every such change is a commit in history. Before 1.0, a workflow
  flags every commit to `main`, members-file change and status marker not made by the App.
- **GitHub write access reaches the Worker itself.** The deploy token (`CLOUDFLARE_API_TOKEN`,
  Workers Scripts edit) can deploy any code as the site Worker, and that code can read every
  Worker secret: the App key, the fingerprint key and the Access-policies token. A private repo
  on a free plan has no deployment environments, so the token is a plain repository secret that
  any workflow run can read. That includes a workflow file changed on any branch by someone with write access, and any package the
  deploy job installs. The App lacks permission to change workflow files directly, but that alone
  does not isolate the deploy secret: App-writable configuration or other files consumed by a
  privileged job must not select untrusted executable code. So the engine version is chosen only by
  the instance's own update job from a repository address fixed in the workflow (§15), and the
  admin's configuration change refuses the `engine:` block. Whoever has GitHub write access can
  take over the Worker and, with it, every member's writes, the sign-in list and the means to test guessed
  emails against the members file. What limits this: keep GitHub write access to the operators;
  scope the deploy token to the instance's own Workers with an expiry (the sandbox's is one Worker,
  one year); install from the lockfile (`npm ci`). On a public repo, a deployment environment
  limited to `main` would hold the token instead (§16).
- A chair can add or remove members of their own set and record decisions; the members file's
  history and the status history show each act.
- Editions freeze their inputs at publish time (§18); normal app operations never rewrite one.
  This is not immutability against privileged operators. Independently retained copies provide
  a record the system cannot subsequently alter.
- The workflow layer: `pull_request_target` runs in `main` context, **never checks out PR
  code**, and reads everything through the API with `GITHUB_TOKEN`. No PR-controlled string is
  interpolated into a shell command or a `run:` block. Deploy steps run only for the
  repository's own events, never a fork's. The instance workflow runs only the pinned engine
  (§15).

### Repudiation

- Writes leave GitHub records, but those records are not an append-only independent audit log:
  comments, labels, refs and history can be edited or deleted by privileged accounts. Attribution
  rests on the Worker having written the right member name and the record retaining trusted
  provenance. Commit author fields and messages are claims; a name does not prove human intent.

### Information disclosure

- On a `private` instance the site, the snapshot and the API are behind Cloudflare Access, and
  the repo is private. The Worker validates the sign-in itself before serving the snapshot or
  any API call (§10), so a hostname Access does not cover leaks no records. On a `public` one everything in the repo is public by design. `redacted`
  publishes a snapshot with structured names removed; names in free prose leak (§15).
- Emails are stored in Cloudflare Access and processed transiently by the Worker, never written
  to the repo. The keyed fingerprint prevents testing guessed addresses without the key, but
  still links records (§10). Names and roles are public on a `public` instance.
- Worker secrets (the App key, the fingerprint key, the Access-policies token) are never in git,
  never logged and never sent to the browser. A `personal-token` user's token goes only to
  `https://api.github.com`, is never logged or rendered, and is stored in `localStorage` only
  with "Remember this device" (default off; `localStorage` otherwise holds only `librecanon/theme`,
  plus passage-keyed editor drafts when "Remember this device" is on, cleared on Leave).
- Errors shown to people never include raw GitHub or Cloudflare output.
- Access's login page does not reveal whether an address is on the list (it says a code was sent
  either way), which protects a private committee's membership and can confuse a person who is
  not listed; the onboarding text says so.

### Denial of service

- Viewers make no GitHub calls (snapshot only). Members' writes go through the App, which has
  its own rate limit; the Worker serves one proposal per live read and never rebuilds the
  snapshot (§7). The free Cloudflare plan caps requests per day, compute per request and
  outgoing calls per request; a request over a cap fails closed, with a plain message.
- One unreadable proposal is skipped into `skipped`, never a failed build; a bad
  `librecanon.yml`, `config.yml` or `members.yml` fails CI before deploy, keeping the previous
  site up (§15). A transient GitHub error is retried (§7).

### Elevation of privilege

- Roles are checked by the Worker against the current members file on every request, per set;
  nothing in the browser decides a permission. A chair cannot assign a chair or an admin;
  an instance admin has no committee rights without a role in that set (§10).
- The App's permissions exclude Workflows and Administration, preventing direct changes to
  workflow files or repo settings, not indirect influence through files a workflow consumes.
- The Worker's Access-policies token can change any Access policy in its Cloudflare account
  (accepted below).
- The deploy token sits above the Worker: GitHub write access is enough to replace the Worker
  and read its secrets (Tampering, above).
- The renderer is the boundary against script injection: untrusted Markdown must not execute
  script, which in Worker mode could act as the signed-in member through `/api/*`, and in
  `personal-token` mode could take the token.
  - One Markdown component owns the no-raw-HTML rule: no `{@html}`; `html` nodes render as
    escaped text, unknown nodes render children only.
  - `href` allowlist: `http(s)` (new tab, `rel="noopener noreferrer"`) and relative or hash
    links only; anything else (`javascript:`, `data:`, `vbscript:`) renders as text with no
    `href` (`core/markdown.ts` `isSafeHref`).
  - The CSP of §10 ships with the app and is asserted in the rendering Playwright spec.
  - The Worker accepts a write only with a JSON content type and a same-origin `Origin`, so
    another site cannot make a signed-in member's browser write.

### Accepted risks and decisions (2026-11-11)

- **A server, after all.** The founding rule "no backend, no server" became "no database; one
  write-brokering Worker" (§10), for real identity, roles, and protection of `main` on a free
  private repo. The Worker is security-critical code, and whoever controls the Cloudflare account
  controls every write.
- **One model.** The shared-passphrase mode was removed. An affiliate that wants every member
  editing must use Cloudflare. A hosted option, where one trusted body runs instances for
  affiliates that ask, is a possible later "easy mode" and is not designed.
- **No reconciliation, no certification** (§19). One person, not two, changes the adopted text in
  the instance, and floor changes are not traced in the tool.
- **The Worker holds a Cloudflare token for Access policies**, so that a chair can add and remove
  members. It reaches every Access policy in its Cloudflare account. Accepted because the account
  in use holds nothing but this project (the site and its sandbox); keep the account for
  LibreCanon alone.
- **The Cloudflare account is personal, single-owner.** The first deployment runs on the
  operator's own Cloudflare account, which breaks the succession rule of §11 for the hosting
  layer. Accepted until people exist to share the burden; then migrate to an
  organization-controlled account (no one else is added to the personal account). What moves: the
  site Worker and its secrets (the App key, the fingerprint key, the Access-policies token), the
  dispatch Worker and its token, the Access application and policy, and the deploy token and
  account id in each repo. The fingerprint key must move unchanged, or the members' emails are
  re-entered (§10).
- **GitHub write access controls the Worker** (Tampering, above; decided 2026-11-12). Accepted
  because write access stays with the operators, who can already change `main`; committee people
  never get it. The deploy token covers only the instance's own Workers and expires within a
  year. Revisit if the repo ever has collaborators who are not operators.
- **The Cloudflare account carries a phishing-resistant second factor** (passkey or hardware
  key): it controls everything, so this is the cheapest real protection here.
- **The emailed code is the only sign-in factor** (Spoofing, above): accepted, since members are
  volunteers and a stronger method would cost participation.
- **No paid GitHub plan.** A private repo therefore has no ruleset; `main` is protected from
  members by the Worker, and from GitHub owners by nothing but history (Tampering, above).
- **The GitHub organization does not require two-factor authentication.** This now concerns only
  the people with GitHub access (owners and admins), since members have no GitHub accounts.
- **The dispatch token is a personal fine-grained token.** The cron Worker's `GH_TOKEN` belongs
  to the operator's own GitHub account (Contents read/write on one repo, one-year expiry). Replace
  it with the App once the App exists.
- **The sandbox reads the private engine with a personal fine-grained token** (`ENGINE_TOKEN`,
  Contents read-only, one-year expiry), because deploy keys are disabled for the engine repo. It
  disappears when the engine repo is public.
- **Several sets in one instance** share readers, admins and the repo, but not write access
  (§15).
- **A `personal-token` user's token may sit in `localStorage`**, as an opt-in that is off by
  default.
