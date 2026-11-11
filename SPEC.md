# LibreCanon — spec v1

License: **The Unlicense** (engine code only; texts and seed data belong to their organizations). Repos: engine `LPOregon/librecanon`
(also the instance template); LPO instance `LPOregon/lpo-bylaws` (name proposed).

A small web app for platform and bylaws committees to draft, compare and combine proposed amendments,
both between meetings and on a projector during them. Proposals live as git branches and
pull requests in a GitHub repo; the app is a static Svelte site (§15). Committee
members never touch GitHub: they sign in with an emailed code and the instance's Worker writes
for them (§10 Write broker; decided 2026-11-11, to build). The shared-passphrase mode built
earlier is being removed. The two
certifying officers are the one exception, and only to certify results (§19).

Name: **LibreCanon**. Visual reference: the "LibreCanon mockup" design canvas on
claude.ai (combine workspace, proposal list, proposal detail, projector mode, editing).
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
| Storage | GitHub only. No database. The one piece of server code is the instance's Worker, which brokers members' writes and stores nothing (§10 Write broker; decided 2026-11-11, replacing "no server"). |
| Distribution | One engine repo publishes versioned releases; each organization has its own instance repo with its data, config, bot and passphrase (§15). Nothing is LPO-specific in the engine. |
| Proposal = | One branch + one pull request. |
| Amendment to a proposal | PR whose base branch is the proposal's branch (primary amendment); one more level allowed (secondary). §5. |
| Hosting | Cloudflare (a Worker serving static assets) behind Cloudflare Access (private by default; a public committee can open it). |
| Viewers | No account. Read from a static snapshot (§7). |
| Committee members | No GitHub account needed. Decided: sign in through Cloudflare Access (emailed code); the Worker holds the GitHub credential and writes for them, so identity and roles are real (§10 Write broker; to build). The earlier shared-passphrase mode is removed (decided 2026-11-11; its code is still present until the removal is done). Someone with a GitHub account can also act as themselves (`personal-token`, §15). |
| Admin | Uses a personal fine-grained token for setup and for merging to `main`. |
| Discussion | In the app: comments are posted as PR comments, with the member's name (§9, §10). |
| Committee lifetime | One committee per convention cycle, active ~6–10 months (§11). |
| Procedure model | Robert's Rules (LPO Art. XIX adopts the current RONR). §5. |
| Text format | Markdown, one sentence per line (§4). |
| Merge | Custom overlap-only three-way merge in the browser (§6), **not** git merge. |
| Reference implementation | `tools/check_seed.py` (Python). The TypeScript merge must reproduce its results on `fixtures/`. |
| Stack | Vite, Svelte 5, TypeScript, Vitest. Hash routing. No UI framework required. Ported from React 19 (plan: `docs/superpowers/plans/2026-11-09-react-to-svelte.md`). |
| Slow devices | Viewers may be on old devices with spotty connections. Target: ≤ 100 KB gzipped JS on first load — a target, not a veto. A modern UI that costs more is acceptable if the shell still paints immediately and the app stays usable on Slow 4G; judge each addition on that test. The snapshot is fetched once and shown before any API call. Measure with `vite build` on every release and record the number. Don't use the standard AI design playbook; think about the end user. This application must win design awards without crippling slow devices. |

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
access/<set>.json          passphrase-encrypted bot token for the current committee; written by
                           Admin › Committee access, so absent from this repo
reports/<set>/<cycle-slug>/front.md          report front matter: cover letter, members, process (§18)
reports/<set>/<cycle-slug>/editions/<slug>.yml an edition's record, written when published (§18)
reports/<set>/<cycle-slug>/editions/<slug>/    its PDFs and edition.json, rendered by editions.yml (§18)
reports/<set>/<cycle-slug>/results.yml         convention results, built from the minutes (§19)
reports/<set>/<cycle-slug>/minutes/            the convention minutes, draft and approved (§19)
                           (these live on the branch `reports/<set>/<cycle-slug>`, not on main)
docs/                      (to build) end-user docs; docs/videos/*.spec.ts record the clips (§18);
                           docs/superpowers/ holds the working plans
seed/lpo-2027.yml          the committee's existing proposals as exact edits
fixtures/<set>/            <doc>/<id>.md (each proposal's full text of each document)
                           + combos.json (expected merges per document); generated
tools/bylaws2md.py         PDF text -> Markdown importer (pdftotext -layout input)
tools/check_seed.py        seed validator + reference merge; regenerates fixtures
tools/test_merge.py        self-check of the reference merge on cases the seed does not reach
tools/make_access.py       encrypts the bot token with a passphrase (§10)
tools/build_snapshot_local.py  builds data/snapshot.json from the seeds (dev, tests, current deploy)
tools/test_redact.py       self-check of --redact-authors (§15, Visibility)
tools/reset_sandbox        (to build) resets a dev/test instance (§15)
tools/verify_import.py     (to build) word-sequence check of an import against its PDF text
app/                       the Vite + Svelte app; `src/core/` is framework-free (CLAUDE.md)
                           (seeding: Admin › Seed in the app, one document per proposal; and
                           `tools/seed_repo.py` for a dev instance, §12)
app/e2e/                   Playwright end-to-end tests
app/src/core/read.ts       the reader: real PRs to a Snapshot through the GitHub API (§7)
app/scripts/build-snapshot.ts runs the reader in CI (`npm run snapshot:api`) and writes data/snapshot.json
                           and data/version.json; the deploy workflow still builds from the seeds until
                           an instance repo runs it (§15)
tools/seed_repo.py         seeds a dev instance repo with one PR per proposal (§12)
tools/compare_snapshots.py the reader's parity check against the seed-built snapshot (§7, §13)
.github/workflows/deploy.yml snapshot + build + deploy to Cloudflare (§15)
workers/dispatch/          Cloudflare Worker cron that fires `repository_dispatch` (§15)
HANDOFF.md                 notes for the next session
.github/workflows/editions.yml (to build) renders an edition's PDFs on its tag (§18)
```

`main` always holds the **currently adopted** bylaws. It changes only when an adopted
package is merged after a convention, or when a set is imported.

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
  Convention Special Rules, and single proposals change both), so a proposal branch may change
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
proposer: Jane Doe          # a claim, written only when the member joined with the passphrase (§10)
alternatives: ["4.0"]       # optional; must be symmetric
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
  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true }
  - { id: not-recommended, label: Not recommended, applies_to: [proposal] }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: adopted, label: Adopted, applies_to: [amendment], enables_fold: true }
  - { id: rejected, label: Rejected, applies_to: [amendment] }
  - { id: adopted-on-floor, label: Adopted on the floor, applies_to: [amendment], enables_fold: true }
  - { id: failed-on-floor, label: Failed on the floor, applies_to: [amendment] }
  - { id: ratify, label: To ratify, applies_to: [proposal], in_package: true }
```

- `applies_to`: a proposal is a PR based on `main`, an amendment one based on a proposal.
- Roles, each optional: `default` (the status a new PR starts in; one per kind), `in_package`
  (proposals in it form the committee's package: "Select package", the Notice, §8),
  `carry_forward` (Close cycle offers to carry these into the next cycle, §17) and
  `enables_fold` (an amendment in it shows "Fold into #parent").
- An `id` is lowercase letters, digits and hyphens, unique in the list: it appears in GitHub
  label names. The PR carries the label `status:<id>`, which mirrors the newest history entry.
- PR statuses record the committee's stage; after the convention `results.yml` is authoritative
  for what passed (§19). Reconciliation sets `adopted-on-floor` and `failed-on-floor` on floor
  amendments. Carry-forward sets `ratify` on a first-passage item (§19); it is not the kind's
  `default`, which is where a new PR starts.
- Setting a status posts a comment (by the token's account, §10): a `<!-- status ... -->`
  marker, versioned like the PR block (§15), holding the `Recorded` fields (§7), then a
  readable line.

  ```
  <!-- status
  v: 1
  status: adopted
  date: 2026-11-08
  by: Jane Doe
  note: Reconciles 4.0 and 4.2
  tally: {yes: 5, no: 1, abstain: 0}   # optional
  roll:                                # optional roll call; when present the tally is computed from it
    - {member: Jane Doe, vote: yes}    # vote: yes | no | abstain | absent
    - {member: Sam Roe, vote: no}
  ballot: "2026-11 #7"                 # optional
  -->
  Committee status (2026-11-08): adopted — Reconciles 4.0 and 4.2 — recorded by Jane Doe
  ```

  The status comments in order are `statusHistory`; the latest is authoritative and the label
  mirrors it. Every field except `status` is optional, so a small committee records only a
  date and a name.
- **Roll call.** The recorder may enter how each member voted (`roll`). The names come from the
  set's roster in `members.yml` (§10) when the instance has one, else they are typed. When a roll is present
  the tally is computed from it (`absent` counts toward none of the three) and a stored `tally`
  that disagrees is ignored. The roll is what the recorder entered, a claim like every name
  (§10); the app still runs no ballot. In-app ballots, one vote per signed-in member, are a later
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
  With a roster (`members.yml`, §10), each signer must be on it; when the `for` proposal has a roll call,
  a signer not recorded as voting against it is flagged, not refused.
- The build honors a status marker only on a comment authored by a listed bot (`bots`, §10) or by an account whose permission on the repo is `write` or `admin` (`GET /collaborators/{login}/permission`, the highest grant across repo, teams and organization; `maintain` counts as write). `author_association` is not used: GitHub defines MEMBER by organization membership alone, so a read-only member would pass. A marker posted by anyone else renders as an ordinary comment and never enters `statusHistory`. The app's Set-status action always posts as the token account, which satisfies this rule in both modes.
- **Fold in:** only an amendment whose status has `enables_fold` shows "Fold into #parent",
  which merges its PR into the parent's branch (`PUT /pulls/{n}/merge`). Folded amendments
  show in the parent's history ("includes #4.0.a1, adopted 2026-11-08").
- A PR closed without merge = withdrawn, except `cycle-closed` (closed at cycle close: shown in
  the past cycle's view, not the Withdrawn filter) and merged PRs (folded amendments, certified
  packages — never withdrawn). Withdrawn overrides the status label for display and selection:
  the PR appears only under the Withdrawn filter (not All, not its stale status), cannot be
  selected in Combine (drops out of a shared-link selection with a "#x was withdrawn" notice),
  and never shows conflicts with other proposals. Its page stays reachable by direct link with a
  Withdrawn banner; history and discussion remain part of the record.

### Relationships

- **Parent** = the PR's base branch, if it is another proposal's branch. **Depth** = number of
  ancestors (proposal 0, primary amendment 1, secondary 2).
- **Alternatives** = declared in metadata. Selecting two alternatives together triggers a
  warning even when their text combines cleanly (4.0 and 4.1 do).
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
- **Saving to a proposal that is behind** updates it first (§9).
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
- Deleted words: orange-brown **strikethrough** (`#9a3b00` on `#fdf0e6`); inserted words: blue
  **underline** (`#0b4fb3` on `#e8f0fd`). Blue/orange rather than red/green for colorblind
  readers; the strike/underline carries the meaning in print.
- A small badge `#4.2` at each hunk; hover/tap shows the proposal title.
- Modes: **Redline**, **Clean** (merged text only), **Changes only** (unchanged sections
  collapsed to "Sec. 1–4 unchanged").

### Conflict view

Each hard conflict shows the base sentence(s) and each proposal's version, side by side,
with actions:
- **Drop #x** from the selection;
- **Write a reconciling amendment** (members): creates an amendment to one side, opened in the
  editor with that hunk pre-filled from the other side. This is the 4.0 → 4.2 case: result
  would read "All who have been registered members at least forty-five days prior to the
  convention shall be eligible to vote for all offices."

Soft conflicts show a one-line notice with a **Swap order** control; the chosen order is
part of the selection state.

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
- `repository_dispatch` (type `snapshot`), sent by `editions.yml` when it finishes and by the app
  after it writes to `reports/**`, `first-passage/**` or `scheduled/**`. A push to those branches
  does not run the workflow (`push` is limited to `main`); a dispatch always runs on `main`.

`pull_request_target` runs in the context of `main`. **The workflow must never check out PR
code** (it checks out `ref: main`); it reads everything through the API with `GITHUB_TOKEN`.
The deploy and Worker-deploy steps skip a PR from a fork, so a fork PR builds but never
deploys and never sees the Cloudflare secrets. Verify both on the first run.

Shape (per set):

```ts
type Snapshot = {
  v: number;                       // format version (§15)
  generatedAt: string;
  repo: { owner: string; name: string };
  access: "worker" | "personal-token";       // from librecanon.yml: how members write (§10, §15)
  minorityReport: { minSigners: number; basis?: string };   // from librecanon.yml; 1 when unset (§5)
  sets: Array<{
    id: string; config: SetConfig;
    documents: Array<{ id: string; base: { sha: string; text: string } }>;  // one per config.documents entry
    proposals: Array<{
      id: string; title: string; number: number; url: string;
      state: "open" | "closed"; merged: boolean;
      author: Person;                  // who opened the PR: evidence (§10)
      proposer?: string;               // the name claimed in the PR block (§10)
      cycle: string;
      labels: string[];
      status?: string;                 // id in config.statuses: the newest history entry, else the kind's default
      statusHistory: StatusEntry[];    // oldest first; proposals and amendments alike (§5)
      reportNumber?: string;           // sorted naturally (§17)
      origin?: string;                 // §17
      minorityReport?: { for: string; signers: string[] };  // substitutes for proposal `for` (§17)
      baseRef: string; headRef: string; headSha: string;
      parentId?: string; depth: number; alternatives: string[];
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
                      notes?: string; url: string }>;       // §18; publishedBy is a claim (§10)
    results?: Results;                                      // §19
    minutes?: { status: "draft" | "approved"; approved?: string };   // §19
    changes: Array<{ kind: "first-passage" | "scheduled"; branch: string; effective?: string; pr?: number }>;  // §19
  }>;
};
```

`SetConfig` is `texts/<set>/config.yml` as data:

```ts
type SetConfig = {
  v: number;                       // absent in the file means 1
  id: string; name: string; short: string;
  cycle: string;                   // display text; cycle_slug is derived from it (§11)
  convention?: { name: string; date: string };   // sets the access-token expiry (§10)
  access_expires?: string;         // optional override of that expiry (§10)
  source?: string; branch_prefix?: string;
  statuses: StatusDef[]; template: TemplateEntry[];       // §5
  documents: Array<{
    id: string; file: string; title: string; kind?: string;
    structure?: { level1: string; level2: string; numbering: "roman" | "arabic" | "decimal";
                  level2_marker: string; item_markers: string[] };         // §15
    amendment_rules?: Rule[]; default_rule?: Rule;
  }>;
};
type Rule = { articles?: string[]; label: string; detail?: string };

type StatusDef = {
  id: string; label: string; applies_to: Array<"proposal" | "amendment">;
  default?: boolean; in_package?: boolean; carry_forward?: boolean; enables_fold?: boolean;  // §5
};
type TemplateEntry = { heading: string; role?: "rationale" | "proviso" | "notes"; required?: boolean };

// A person on a record (§10). `verified`: the account is the evidence, because it is neither a
// listed bot nor of type Bot. `name` is the claimed name for an unverified record, the profile
// name (else the login) for a verified one. A deleted account is { name: "former account",
// login: "ghost", verified: false }.
type Person = { name: string; login?: string; id?: number; verified: boolean };

// A recorded change of status (§5). Every field is optional except the status in StatusEntry.
// The tally can gain fields later (an `absent` count, say) without a version bump.
// With a `roll`, the tally is computed from it (§5).
type Recorded = {
  date?: string; by?: Person; note?: string;
  tally?: { yes: number; no: number; abstain: number }; ballot?: string;
  roll?: Array<{ member: string; vote: "yes" | "no" | "abstain" | "absent" }>;
};
type StatusEntry = { status: string } & Recorded;

// results.yml as data (§19). It is authoritative for what passed; PR statuses are the stage.
type Results = {
  v: number;
  proposals: Array<{
    id: string;
    outcome: "adopted" | "adopted-as-amended" | "failed" | "not-reached" | "withdrawn" | "referred" | "postponed";
    stage?: "passed-first" | "adopted";
    vote?: { tally: { yes: number; no: number; abstain: number }; threshold: string; met: boolean };
    floor_amendments: Array<{ instruction: string; edits: Array<{ doc?: string; find: string; replace: string }>;
                              vote?: { tally: { yes: number; no: number; abstain: number }; met: boolean };
                              minutes_ref?: string; adopted: boolean }>;
    effective?: string;            // a date, or "on adjournment"
    minutes_ref?: string;
    origin?: "floor";
  }>;
};
```

The UI shows "Updated <relative time>" from `generatedAt`. `data/version.json` is deployed beside
the snapshot (§15, Format versions).

### The reader (one function, two callers)

`app/src/core/read.ts` turns a repo's real pull requests into a `Snapshot`. It takes a `fetch`
and a token and uses only the GitHub API, so the same code runs in both places:

- **CI:** `app/scripts/build-snapshot.ts`, bundled with Vite into the release's
  `build-snapshot.js` (§15), runs it with the workflow's `GITHUB_TOKEN`.
- **The app:** live mode (below) runs it with the member's token.

Reading the branches with git in CI would cost fewer requests, but the browser cannot use git,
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
   each distinct account once (§10, Lookup). For each distinct account (other than a listed bot)
   that posted a status marker, read its permission once (§5); a 404 means no access, and any other
   refusal, such as a token that cannot read permissions, fails the build with that explanation.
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

A member sees their own change immediately; everyone else sees it when the Action finishes
(~1–2 min). Decided 2026-11-11: after a save, the app asks the Worker for **the one proposal just
written** (`GET /api/proposal/<number>`); the Worker reads it from GitHub with the reader above,
limited to that pull request, and the app patches it into the snapshot it holds. "Refresh now"
re-fetches the deployed snapshot. The Worker never rebuilds the whole snapshot: a full read is
about three GitHub calls per proposal, and Cloudflare's free plan allows 50 outgoing calls per
request. To measure on the sandbox before relying on it: that validating the sign-in and reading
one proposal fit the free plan's 10 ms of compute per request. (To build: no screen calls it yet.
In `personal-token` mode the app runs the same single-proposal read itself.)

**Rate budget.** GitHub's authenticated limit is per *user*: every member using the
passphrase shares the bot account's 5,000 requests/hour, and its secondary limits (900
points/minute; 80 content-creating requests/minute and 500/hour). A meeting where ten members
each poll freely would exhaust it. So:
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
  with a banner ("GitHub is rate-limiting the committee account; viewing is unaffected;
  saving resumes at hh:mm"). Unsaved edits stay in the editor (in memory + `localStorage`
  draft) until they can be saved.
- `personal-token` instances have one budget per member and are less exposed, but use the
  same code path.

## 8. Screens

Hash routes. Every screen works at phone width and on a projector.

### Visual design

The interface should look current, and its cost goes in CSS first — bytes and JS second. Against the §2 target, design and performance are balanced case by case: a heavier choice ships if it keeps first paint fast on Slow 4G.

- **Plain CSS only.**
  - One `tokens.css` holds custom properties for color, space, type scale and radius. Svelte scoped styles cover the rest.
  - No CSS framework, no icon font and no animation library.
- **No webfonts.**
  - Use the system font stack (`system-ui`), plus `ui-monospace` for IDs.
  - Inline SVG for the few icons.
- **Color.**
  - Define the palette in `oklch()`, with light and dark themes through `light-dark()` and `color-scheme`.
  - Redline colors pass WCAG AA contrast in both themes, and never rely on color alone. Insertions are underlined and deletions struck through, as §6 already specifies.
- **Layout.**
  - Mobile first, with fluid type and spacing through `clamp()`.
  - Container queries make components such as the proposal row and the redline adapt to their space, not the viewport.
  - Touch targets are at least 44 px.
  - The projector view gets large type, not a separate layout.
- **Motion.**
  - Use subtle transitions on state changes only.
  - Route changes get same-document view transitions where supported.
  - Respect `prefers-reduced-motion`.
- **Support floor.**
  - The core look uses only Baseline "widely available" features.
  - Newer features (view transitions, `@starting-style`, anchor positioning) are progressive enhancement. Without them the page is still complete, just plainer.
- **Perceived speed** matters more than looks on a bad connection.
  - Paint the app shell immediately, with a skeleton for snapshot loading.
  - Make no layout shift when data arrives.
  - Show clear offline and rate-limit states, never a blank screen.

1. **Proposals** `#/<set>` — grouped by article (computed from the diff, not metadata), with a
   filter by section or plank.
   Row: checkbox, `#id`, title, status, proposer, parent / alternative chips,
   procedure badge, comment count, and an indicator when it conflicts with the current
   selection. Amendments nest under their proposal. Filter by status. "Select package" (statuses with `in_package`).
2. **Combined** `#/<set>/combine?sel=2,3,4.2&order=2>9&blank.4.1.X=10` — the main
   workspace. Selection rail; document in Redline / Clean / Changes-only; conflict panel;
   procedure summary; Share link (the URL); Export; **Present** toggle (large type, chrome
   hidden, `n`/`p` jump between changes). Text is selectable for highlight-to-edit (§9).
3. **Proposal** `#/<set>/p/<id>` — metadata, justification/problems/notes, its own redline
   (**vs parent / vs current text**), blanks and candidates, amendments with their
   decisions, alternatives, comments, and actions: Amend, Edit, Comment, Set status,
   Fold in (statuses with `enables_fold`), Withdraw.
4. **Text** `#/<set>/text[/<doc>]` — current adopted text of a document (a picker when the
   set has several; the screen is labelled with the document's `kind`, e.g. Bylaws or Platform) with section anchors; each section lists proposals touching it. Highlight-to-edit starts new proposals here.
5. **Join** `#/join` — name + passphrase (§10). Shown when a member first tries to change
   anything.
6. **Reports** `#/<set>/reports` — editions of the cycle's published documents, with
   history and comparison (§18). `#/<set>/reports/<slug>` shows one edition;
   `#/<set>/reports/latest` the newest.
7. **Results** `#/<set>/results` — convention results, imported from the minutes and
   reconciled (§19).
8. **Admin** `#/<set>/admin` — committee access (create, replace token, rotate passphrase);
   import a document; seed; configuration check; publish an edition; minutes and
   reconciliation; close cycle (§10, §11, §15, §18, §19). Each action says what it needs: the
   admin's personal token for imports, committee access and close, and the members' passphrase
   for publishing an edition and entering results.

Report, Composite and the formal Notice are published as **editions** (§18); the Export menu
links to the latest edition and to "Publish an edition".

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

No partisan jabs at named people or parties; nothing that appears in anything a committee
publishes.

## 9. Editing and commenting (members)

### Highlight to edit

- Selecting text in any document view opens a small popover:
  - in the **Bylaws** view, or on unchanged text elsewhere: **Propose a change**, **Comment**;
  - on text a proposal changed (provenance from §6) or on a Proposal page: **Amend #x**,
    **Comment**.
  The action decides what is created: a new proposal (base `main`) or an amendment (base =
  that proposal's branch). Show the third-degree warning (§5) when it applies.
- The selected sentence(s) become editable in place (the whole paragraph is editable; the
  selection only sets the caret and highlight), with a live redline as they type. "Add a new
  section after this one" is available at section ends.
- A side panel collects: title, justification, (optional) problems; "Insert blank" turns the
  selected word into `[[X]]` and asks for a label and candidate values.
- **Save** re-splits the paragraph into sentence lines and normalizes blank lines (§4),
  rejects no-op changes, then:
  create branch from the base head (`POST /git/refs`), commit (`PUT /contents/{path}` with the
  current blob `sha`), open PR (`POST /pulls`) with title and §5 body, add the default label.
  Commit message: `#<id> <title> — proposed by <name> via LibreCanon`.
- **Edit an existing proposal:** same flow on its text; commit to its branch with the known
  `sha`. A 409 means someone else changed it: reload and show the difference. Title/body via
  `PATCH /pulls/{n}`.
- **Behind?** If the proposal is behind (§5), the editor starts from the rebased text, and Save
  writes the merge commit before the member's edit; committing the edit onto the old branch
  would commit a reversion of the newer base. If the rebase conflicts, the editor opens with
  the conflict shown and the member resolves it before saving. Amending a proposal that is
  behind updates that proposal first, so an amendment is not born behind.

### Comments

- **Comment** posts a PR comment (by the bot in passphrase mode, by the member's own account
  otherwise):
  `<!-- by: Jane Doe -->` + `> quoted selection` (when there is one) + the comment.
  The marker is written only when the member joined with the passphrase, and the build honors
  it only on a comment by a bot account (§10); any other comment shows its GitHub author.
- Comments render through the single Markdown component, no raw HTML (§10, §20).

### Status

"Set status" (proposals and amendments alike): pick a status that applies to the kind, then
optionally a note, a tally or a roll call (each member's vote, §5) and a ballot reference; posts
the status comment and sets the label (§5). Shows who recorded it and when, and the roll when
there is one. The app records results; it does not run ballots.

## 10. Access and security

### Write broker (decided 2026-11-11; design pending, not built)

**Passphrase mode is removed** (decided 2026-11-11). The write broker is the way members write;
`personal-token` (§15) remains for people acting with their own GitHub account. The subsections
after this one (Committee passphrase, Expiry and rotation, What a passphrase holder can and cannot
do) describe the removed mode and stay only until its code is deleted and this section is
rewritten around the broker; Identity and attribution, and General, still apply. Why it went: it
needed a second GitHub account for a bot, usually an organization, and a token re-issued yearly; it
was sound only on a public repo, where a ruleset protects `main`; and its names were self-typed.
It had more GitHub setup than the broker and saved only the Cloudflare account. The broker:

- The site is already a Cloudflare Worker serving static assets (§15). It gains an API route
  (`run_worker_first` for `/api/*`); every other path stays a static asset.
- A member signs in through Cloudflare Access with an emailed code. The Worker validates the
  Access token on every API request (signature against the team's keys, audience tag, issuer,
  expiry) and takes the verified email as the member's identity. It never trusts the header
  unvalidated, and it fails closed.
- The credential is a **GitHub App** (decided 2026-11-11) installed on the instance repo: it
  belongs to the account that owns the repo, not to a person's login, its tokens are short-lived
  and minted by the Worker on demand, and its permissions are fixed at install. The same design
  serves an instance run under one personal account: an App can be owned by and installed on a
  personal account as well as an organization (Solo operator, §15).
- The Worker holds the GitHub credential as a secret. No member's browser ever holds a token,
  so there is no passphrase, no access file to guess offline, and no token in `localStorage`.
- The Worker applies the rules: each person's role (below), decision statuses recordable only by
  the roles the config names, and no
  write to workflow files. It writes to `main` for exactly three things: the members file, an
  admin's configuration change, and an admin's import of a document (§19). It never writes
  proposal text to `main`. Since no member holds a credential, the adopted text is
  protected without a ruleset, which a private repo on a free plan cannot have (§15).
- Names on records come from the verified sign-in, not from what a member types.
- **Members file** (decided 2026-11-11). `members.yml` on `main` lists each person: display
  `name`, a fingerprint `id`, an optional instance-wide `admin: true`, and a role per set:

  ```yaml
  v: 1
  members:
    - name: Jane Doe
      id: 9f2c…            # HMAC-SHA-256 of the lower-cased email under the Worker's secret key
      admin: true          # optional
      roles: { lpo-bylaws: chair, lpo-platform: alternate }
  ```

  **No email address is ever written to the repo**, in any visibility mode: the repo may be
  public, and git history is permanent. Cloudflare Access holds the emails (it must, as the
  sign-in allow-list). The Worker hashes the verified email with its key and looks the entry up;
  without the key nobody can test a guessed address against the file. Losing the key costs
  re-entering the members' emails, nothing else.
- **Roles, per set.**
  | Role | May |
  |---|---|
  | `alternate`, `nonvoting` | view and comment. Two names, one set of permissions: an alternate, or a non-voting member |
  | `member` | also propose, amend, edit, set ordinary statuses, sign a minority report, and be listed in a roll call |
  | `chair` | also record the decision statuses the config reserves, publish an edition, and add, remove and change the role of people in this set (alternate, nonvoting, member) |
  | `admin` (instance-wide flag) | assign the chair and the admin flag, change any role in any set, import, close a cycle; no committee rights unless also given a role |

  There is no reader role. On a `public` instance anyone views without signing in; on a `private`
  one only the people in this file get in.

  **The sign-in list follows the file.** Adding or removing a person must also change the
  Cloudflare Access policy, and a chair does that without touching Cloudflare, so the Worker
  holds a Cloudflare API token limited to **Access: Policies** (read and write, no applications,
  no other product) and rewrites the instance's one committee policy from the file on every
  change. This replaces the pasted Cloudflare token of Admin › Visibility (§15). Cloudflare offers
  no token scoped to a single policy, so this token could change any Access policy in its
  Cloudflare account (§20). An Access rule that asks the Worker at sign-in (External Evaluation)
  would need no token, but was not chosen: the documentation does not say how it combines with
  emailed codes, and a person who signs in uses one of the plan's seats even when refused.

  Because the Worker checks the role for the set being written, two committees in one instance
  are now separated for writing, which the shared token could not do (§15, Several sets).
- **Changes during a term.** Membership and roles change whenever the committee does: a new
  chair, a resignation, an alternate promoted to member. Each change is one action by the chair (for
  their set) or an admin in the Admin screen; the Worker commits the new `members.yml` and updates the Access allow-list together,
  so they cannot drift. The change takes effect on the person's next request: the Worker reads
  the current file, never a role cached in the browser. Records are judged by the role held when
  they were made: a decision recorded by the chair stays valid after the chair changes, and the
  file's history shows who held which role on any date. Removing someone refuses their writes at
  once; their sign-in session for reading lasts until it expires (the Worker's token cannot revoke
  sessions; an admin can, in the Cloudflare dashboard).
- The roster for roll calls and minority-report signers (§5) is the set's `member` and `chair`
  entries of this file.
- The Worker stores nothing. GitHub remains the only storage.

Costs accepted with the decision: the Worker is security-critical server code; whoever controls
the Cloudflare account controls every write (§20, personal account); every instance whose
members write without GitHub accounts now needs a Cloudflare account; and the passphrase screens
and tooling built in M2 are deleted.

Proved on the deployed site (2026-11-11): the `Cf-Access-Jwt-Assertion` header reaches a
static-assets Worker's script on the `workers.dev` hostname, and `GET /api/whoami`
(`app/worker/index.ts`, validator `app/src/core/accessJwt.ts`) returned the signed-in member's
verified email. From outside, a request with no sign-in, with a forged header or with a forged
cookie is redirected to the Access login before it reaches the Worker. Not proved: that no other
hostname reaches the Worker (preview URLs are off in `wrangler.toml`; the validator refuses any
token not issued for this application's audience tag either way).

### Committee passphrase

**Bot account:** a dedicated GitHub machine account (e.g. `lpo-bylaws-bot`), added to the
  repo with Write access as an organization member (fine-grained PATs cannot contribute as
  outside collaborators). In passphrase mode it authors every PR, commit and comment made
  through the app.
- **Token:** a fine-grained PAT for the bot, this repository only: Contents read/write, Pull
  requests read/write, Issues read/write, Metadata read. It has no Workflows permission, so
  it cannot change workflow files. Expiration: the Admin page computes it when it creates the
  token, from the cycle's `convention: { name, date }` in `config.yml` plus 60 days (so it
  outlives results entry and certification, §19), or from an optional `access_expires`
  override, and writes it into `access/<set>.json` as `expires`. At runtime that file's
  `expires` is authoritative, because it is the date the token was actually minted for. LPOregon's org policy requires owner approval for
  fine-grained tokens by default, once per token.
- **Encryption** (the app's **Admin › Committee access** page, in the browser, so affiliate
  admins need no local tooling; `tools/make_access` is the scripted equivalent): passphrase → PBKDF2-SHA256,
  600,000 iterations, random 16-byte salt → AES-256-GCM key; random 12-byte IV. Writes
  `access/<set>.json`:
  `{ "v": 1, "kdf": "PBKDF2-SHA256", "iter": 600000, "salt": "<b64>", "iv": "<b64>",
  "ct": "<b64>", "cycle": "2027", "expires": "2027-04-30" }`. The Admin page commits it to
  `main` with the admin's personal token (through a PR, since `main` is protected).
  The envelope binds no associated data: successful decryption proves the passphrase,
  not which set or cycle the file belongs to. Token authority comes from repo-wide push
  plus the `validatePush` check, so a swapped access file grants nothing new. Any future
  per-set scoping must bind set and cycle (AAD) or use separate keys.
- **Passphrase:** at least five random words (e.g. diceware). The ciphertext is readable by
  everyone who can read the site or the repo (anyone, on a public instance), so the passphrase is
  the only protection against offline guessing. Shared with the committee
  out of band.
- **Permanent record:** the Join screen states before anything is saved: "Your name,
  proposals and comments are permanent and visible to everyone who can read this committee's
  proposals. Comments can be removed on request by an admin; names in the change history
  cannot." Joining requires ticking that box. The wording holds for every `visibility` value.
- **Join:** member enters name + passphrase; the app decrypts with WebCrypto, validates with
  `GET /repos/{o}/{r}` (`permissions.push`), and keeps the token and name in memory, and in
  `localStorage` only when "Remember this device" is ticked (it defaults to off, so a shared or
  borrowed device forgets them when the tab closes). "Leave" clears both.
- **Identity with the shared passphrase is self-asserted.** Names go into metadata, comments
  and commit messages. Fine for a small committee that knows each other; git history keeps every
  change. What the app can and cannot vouch for is set out under Identity and attribution.

### Expiry and rotation

- The app reads `expires` from `access/<set>.json`. From 14 days before, members and the admin
  see "Committee access ends <date>"; after it, Join and saving are disabled with that message
  (never a raw GitHub error). Viewing is unaffected.
- GitHub sends token-expiry emails to the token owner, so the **bot account's email must
  forward to the admin** (a setup step, §15).
- **Replace token, keep passphrase** (Admin › Committee access): re-encrypts a new token under
  the existing passphrase and updates `expires`. Used when a convention moves or a token is
  suspected exposed; members rejoin once with the unchanged passphrase (see Generation check).
  The old token is revoked on GitHub.
- **Rotate passphrase:** new token and new passphrase, for a leaked passphrase or a change of
  committee membership. Old devices are sent to Join.
- **Generation check.** The app stores a fingerprint (SHA-256 of the access file's `ct`) with the
  cached token. On load and on regained focus it refetches `access/<set>.json` (no cache); on a
  fingerprint mismatch it discards the cached token and routes to Join ("Committee access changed —
  join again"). A 401 from any API call discards cached credentials the same way. Viewing is unaffected.
- Expiry is a backstop. Closing a cycle (§11) revokes the token and deletes the access file
  explicitly, whatever the date.

### What a passphrase holder can and cannot do

- Can: create and edit proposal branches (including someone else's — visible in history),
  open/close PRs, comment, set labels, fold adopted amendments into proposal branches.
- Cannot change the adopted bylaws: `main` is protected by a repository **ruleset** (which needs a
  public repo or a paid GitHub plan, §15 setup step 2) (a pull
  request with two approving reviews, because `main` changes only at certification (§19);
  approvals count only from people with Write access; stale approvals are dismissed when new
  commits are pushed; no bypass actors). Every PR a passphrase member makes is authored by the
  bot and GitHub does not let an author approve their own PR, so nothing made with the shared
  token can reach `main` without a human with their own account approving it.
- Revocation: delete the bot's token on GitHub (immediate lockout); rotate by re-running
  `make_access` with a new token and passphrase.

### Identity and attribution

A name is a **claim**; the GitHub account that acted is **evidence**.

- **Evidence is PR authors and comment authors, and nothing else.** Status records are
  comments, so they count. A commit's author and committer names and emails are typed in by
  whoever makes the commit, and GitHub links a commit to an account by email match, which anyone
  can fake. So commit attributions ("proposed by X via LibreCanon" in a message, and the
  history of a proposal's commits) are shown as claims. Whether commits made through the
  contents API with an explicit `author` field are recorded reliably is to be checked in the
  sandbox (§15); until it is confirmed, do not rely on it.
- **Classifying an actor.** `librecanon.yml` lists `bots: [login, …]`. An actor in that list, or
  any account whose type is `Bot` (a GitHub App, such as a future Worker), is **unverified**:
  its record shows the name in the marker the app wrote, and a record with no marker shows the
  account as it is. Any other account is **verified**, and a name marker on its record is
  ignored. A deleted account comes back as `ghost`; it shows as "former account", unverified.
- **Writers.** The app writes a name marker (`proposer:`, `<!-- by: -->`, `by:`) only when the
  member joined with the shared passphrase. With their own account (`personal-token`, or an
  admin's pasted token) it writes none, and the account is the evidence. So the admin seeding
  PRs for other people produces "proposed by Jane Doe, entered by @admin".
- **Keying and display.** Compare and key accounts by the numeric `id`: logins can be renamed.
  Show the verified login first and the profile name second, "Jane Doe (@jdoe)", or "@jdoe"
  when the profile name is empty: the profile name is typed in by the account holder, so what
  is verified is the account, not the name. A claim shows as "Jane Doe", with "entered by
  @login" when its actor is a different, verified account.
- **Lookup.** The build resolves each distinct account once (`GET /users/{login}` returns
  `name`, `type` and `id`; `name` is empty when unset). It works for users and bots.
- **PR bodies are editable** by anyone with write access, in either mode, including the
  `proposer` claim. `author` is the PR's creator, so a claim stays a claim. The body is shown as
  the proposal's text, never as the verified author's own words; `updatedAt` shows when
  anything last changed.

### General

- API calls go only to `https://api.github.com` (GitHub token) and `https://api.cloudflare.com` (Cloudflare token, site visibility only).
- CSP meta tag: `default-src 'self'; connect-src 'self' https://api.github.com https://api.cloudflare.com;
  img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'`. No third-party
  scripts, CDNs or webfonts at runtime (§8).
- PR bodies and comments are untrusted: rendered by the single Markdown component, **no raw HTML** (no `{@html}`),
  links `rel="noopener noreferrer"`.
- The admin can also paste a personal token in Settings (same storage) for admin actions.

## 11. Committee lifecycle

- `texts/<set>/config.yml` has `cycle: "2027"`. New proposals carry it; the Proposals list
  shows the current cycle by default. `cycle` is display text: `cycle_slug` is derived from it
  (lowercase, `[a-z0-9-]`, any run of other characters becomes `-`), validated as unique within a
  set, and used in branch, path and tag names.
- **Start of a committee:** admin creates the bot token (expiring per §10), runs
  `make_access`, shares the passphrase, optionally seeds existing proposals (§12).
- **After the convention:** import the minutes and reconcile (§19). Certification merges the
  in-force text to `main`; first-passage and scheduled changes wait on their own branches.
- **Close cycle** (Admin), in order, each step confirmed:
  1. results certified, or explicitly deferred;
  2. carry forward (not reached, held, first-passage) or close the remaining PRs
     (`cycle-closed`);
  3. delete the cycle's proposal branches (GitHub keeps every PR's commits, so history and
     editions are unaffected);
  4. check the adoption tag (`adopted-<set>-<YYYY-MM-DD>`) that certification created;
  5. build the **cycle archive** (below) and attach it to a release;
  6. revoke the bot token and delete `access/<set>.json`;
  7. remind the admin to store the archive outside GitHub.
- **Cycle archive:** one zip per cycle containing every edition's PDFs, the imported minutes,
  `results.yml`, each proposal's final text, metadata, history and discussion (as Markdown), and
  the bylaws in force after certification (Markdown and PDF). The record must not depend on a
  single GitHub organization surviving.
- **Between committees:** the site stays up read-only: bylaws in force, scheduled and
  first-passage changes, past reports and results. With no access file, Join shows "No
  committee is active".
- **Starting a committee:** first step is **upgrade the engine** to the current release (a
  pinned engine left for two years can stop deploying as GitHub retires old Actions runners;
  the deploy workflow stays minimal for the same reason). Then: bot token (expiring per
  the cycle's convention date, §10), committee access, seed or carry-forward import (§12).
  Starting a committee also re-asks the organization's rules that may have changed since the
  last one, each shown with its current value and basis: the minority-report minimum (§5) and
  the amendment thresholds (`amendment_rules`, §15).
- **Succession:** the instance's GitHub org must have at least two owners; the bot account's
  credentials and recovery codes are held where the organization, not one person, controls
  them; `SETUP.md` has a one-page handover (who holds what, how to rotate, where archives are).
- **Deleting the repo** is possible and the app cannot prevent it. `SETUP.md` says what is lost
  (amendment history, permanent edition links) and requires building the cycle archive first.
- For LPO specifically, Art. XVIII requires adoption at two successive odd-year conventions,
  so an amendment adopted in 2027 is only at first passage and is re-voted in 2029 (§19
  stages). The 2029 cycle starts with the 2027 first-passage texts as proposals to ratify. Whether the 2029 convention may amend them beyond what
  2027 adopted (scope of notice) is a question for the LPO Judicial Committee or a
  parliamentarian, not the app.

## 12. Seeding

Seeding reads `seed/<set>-<year>.yml` and, for each proposal in order: creates
the branch from `main` (or the parent's branch when `parent:` is set), applies the edits,
commits, opens the PR with the §5 body and default label. Idempotent: skip proposals whose
branch exists. Each edit names its document with `doc:` (optional with one document). Run
`tools/check_seed.py` first; it fails on any `find` that does not occur exactly once in its
document, and on any base or resulting text that breaks the blank-line rule (§4).

There are two seeders. **Admin › Seed** (in the app, with the admin's token) writes one document
per proposal and supports `parent:`. **`tools/seed_repo.py`** (a script, with a token in
`GH_TOKEN`) writes every document a proposal changes but not `parent:`; it is for dev instances
only and refuses unless the repo is private, its `librecanon.yml` says `dev: true` and lists the
set, and its `main` texts equal the local set folder. Without `--apply` it only reports.

`seed/lpo-2027.yml` encodes the 2026-09-27 committee doc. Where the doc restated a whole
section, only the sentences it changed are encoded. Discrepancies found while encoding are in
each proposal's `notes` (e.g. #1b leaves "LPO" in Art. X §3 while §4 says "Secretary of
State"; #4.2 claims compatibility with #4.0 but rewrites the same sentence; #9's 75% rule and
two-absence rule diverge for terms of eight or more meetings). #4.1's "X" is encoded as the
blank `[[X]]` with candidate "10".

## 13. Testing and acceptance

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
  as redundant), depth/third-degree warning, `make_access` ↔ app decryption round-trip, comment
  name-marker parsing, roll call (tally computed from the roll, a disagreeing stored tally ignored,
  `absent` uncounted), minority-report threshold (below, at and above `min_signers`, and the default of 1 when unset; a signer off the
  roster refused), format-version handling (absent `v` = 1, a newer `v` refused, unknown
  PR-block keys preserved on rewrite, an unreadable proposal skipped without failing the build), status-config validation (id
  charset, unique ids, one default per kind), attribution (a listed bot, an App of type `Bot`, a
  `ghost` and an ordinary account classified; a name marker honored only for bots), `cycle_slug` derivation and uniqueness within a set.
- Interim record (§18): the zip's manifest hashes match its files and its commit ids match the repo;
  the approved package lists exactly the `in_package` proposals; a status marker the build ignored is
  listed in the header; and the same snapshot always yields the same zip bytes except the timestamp.
- Reader (§7): replayed API responses cover pagination, a fork PR skipped with its reason, a
  behind proposal (rebased, conflict, empty), a changed and an untouched document, and the parent
  taken from the base branch. On the sandbox, the parity check: the reader's `edits` equal the seed
  builder's for every proposal of the seeded set.
- Acceptance (manual, against a seeded test repo):
  1. A viewer opens the site on a phone and a projector; no API calls in the network log.
  2. Selecting 2 + 3 + 4.2 + 6 + 7 + 8 + 9 shows the merged text with one soft-conflict notice
     and an "exceptional procedure" badge (Art. II).
  3. A member with no GitHub account joins with name + passphrase, highlights a sentence in
     #4.0's change, chooses "Amend #4.0", edits it to the reconciled wording, saves. After the
     snapshot rebuilds, selecting the amendment + #4.2 gives clean text.
  4. Setting that amendment to "adopted" (a status with `enables_fold`) enables Fold in; folding updates #4.0's text.
  5. Editing #4.0 marks its other amendments behind: they show as rebased onto the new #4.0
     (its revision in their text, no reversion), and Update commits that.
  6. The bot token cannot get a PR into `main` without a human review.
  7. Selecting #4.1 shows the blank; choosing "10" fills it in the Clean view and Export.
  8. Print of the Redline view is legible in black and white; Notice export lists blanks and
     alternatives.
  9. Publish "Draft 1"; revise #4.2; publish "Draft 2". Report history lists both with the
     changelog line "#4.2 revised", the edition comparison shows only #4.2's change, and every
     PDF page footer names its edition and date. Draft 1's PDF and page are unchanged.
  10. The Composite refuses while the package has a hard conflict and names it; with a
      conflict-free package it renders, watermarked "Unofficial composite" on every page.
  11. Importing sample minutes (one proposal adopted, one adopted after a floor amendment
      "strike 'thirty' and insert 'forty-five'", one failed, one not reached, one floor-origin
      proposal) produces those five records with minutes references; the floor amendment
      becomes an amendment branch with status `adopted-on-floor`; certification opens a PR to
      `main` with exactly the in-force texts; Close cycle offers to carry forward the
      not-reached proposal.
  12. An ambiguous minutes instruction (its quoted text occurs twice) is listed for manual
      entry beside the minutes excerpt; nothing is applied until a person resolves it.
  13. Two adopted proposals that conflict stop reconciliation at that point and require a
      conforming resolution with its authority recorded.
  14. LPO stages: a 2027 adoption records `passed-first`, leaves `main` unchanged, and appears
      as a proposal to ratify in the 2029 cycle; a proviso-delayed change waits on a scheduled
      branch with its effective date shown on the affected sections.
  15. Token expiry: with `expires` 10 days away members see the warning; after it Join and
      save are disabled; Replace token keeps the passphrase working.
  16. Close cycle produces an archive whose contents match the list in §11.
  17. The docs clips re-record from a reset sandbox without manual steps.

## 14. Not in v1

Logins for viewers on a `public` instance; real-time co-editing; automatic renumbering of sections; floor-procedure
ordering (secondary before primary, perfecting before substituting) for the convention
itself; fork-based proposals; narrated (voice-over) videos — clips are captioned only.

## 15. Other organizations: engine and instances

### Split

| | Engine repo (one) | Instance repo (one per organization) |
|---|---|---|
| Owner | Neutral owner (open question) | The organization |
| Holds | App source, snapshot script, tools, instance template, docs | `librecanon.yml`, `texts/`, `access/`, the deploy and editions workflows |
| Publishes | GitHub Release per version: `librecanon-<ver>.tar.gz` (built static app + bundled `build-snapshot.js`) and its SHA-256 | The organization's site, on Cloudflare behind Cloudflare Access |
| Proposals | none | branches + PRs, as §5 |

The instance's deploy workflow downloads the release **pinned in `librecanon.yml`**, verifies
the SHA-256 before using it, runs the bundled snapshot script against the instance repo, adds
`texts/`, `access/` and the snapshot, and deploys. Upgrading = changing the version and hash
(a PR the instance's admin reviews). `editions.yml` (§18) is pinned the same way. An organization
never runs code it did not pin.

### Hosting and scheduling

- The instance site deploys to **Cloudflare** as a Worker serving static assets (`app/wrangler.toml`),
  not Cloudflare Pages (whose dashboard now labels it "legacy") and not GitHub Pages, gated by
  **Cloudflare Access**, so a private committee stays private; GitHub Pages cannot
  gate viewers without a paid plan. Access must cover the Worker's `workers.dev` and
  preview URLs as well as any custom domain. The deploy workflow is pinned like the engine
  release: same SHA-256 verification, same snapshot build, `wrangler deploy` as the last step.
- **Scheduling is a Worker cron; work stays on Actions.** Scheduled GitHub Actions
  runs are flaky, so a small Cloudflare Worker holds the schedules (nightly engine
  publish, token-expiry nudges) and fires `workflow_dispatch` into the repo, where
  Actions does the heavy lifting (checkout, Python/Node build, Chromium PDFs). The
  Worker needs one fine-grained PAT (Contents read/write on the repo) stored as a
  Worker secret. Event-driven workflows (snapshot on push/PR/comment, editions on
  tag) stay on Actions directly.

Provisioning (all in the Cloudflare dashboard plus repo settings, none in git):
`CLOUDFLARE_API_TOKEN` (repo secret: Workers Scripts edit, for the site and the dispatch Worker),
`CLOUDFLARE_ACCOUNT_ID` (repo variable), `GH_TOKEN` (Worker secret: fine-grained
PAT with Contents read/write on every repo in the Worker's `TARGETS`), and one
Cloudflare Access policy per private instance (committee emails or IdP group).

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
bots: [lpo-bylaws-bot]   # optional: accounts whose writes are claims, not evidence (§10); default []
dev: false           # optional: true only for a dev/test instance (see Dev/test instance)
easter_eggs: true    # optional: false turns them off (§8)
minority_report:     # optional: the organization's rule for committee minority reports (§5)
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
(branches, PRs, comments, history), while the deploy workflow reads
`visibility` and turns the Cloudflare Access policy on or off accordingly.

Direction matters, and setup says so verbatim: *"Start private — you can
open up later. The reverse is not true: once proposals are public, mirrors,
forks and search caches keep them public."*

- A `dev: true` instance holds seed and fixture data only, never a real
  committee's proposals.
- Changing `public` → `private` later is allowed like any config change, but
  it does not retract what was already public.

Member management lives in the app, not the dashboard. `Admin › Visibility`
takes a Cloudflare API token (memory-only, never stored — the same pattern as
the admin GitHub token) plus the account ID, then creates and updates the
Access application and its email policy through the Zero Trust API: adding or
removing a member is a text field. The dashboard keeps one short job: create
the account and mint that token. A static app can write policies with a pasted
token but cannot read who the visitor is — Access identity stays server-side —
so per-member views and dropping the passphrase need the Worker
(`worker` mode, Larger bodies).

### Making the engine generic

- **Document kind:** each `documents:` entry in `texts/<set>/config.yml` gains `kind: bylaws |
  constitution | platform | rules | resolutions` (its `title` is already there). UI strings say "the document"/its title, not "bylaws".
  Platforms (planks) use the same mechanism, and caucuses or parties may use it for those too.
  A platform's amendments are whole-plank additions and deletions or sentence-level edits; both
  are plain edits to the line-based merge, and its `default_rule` carries whatever vote the
  organization requires.
- **Structure labels:** each document's `structure: { level1: Article | Rule, level2: Section,
  numbering: roman | arabic | decimal, level2_marker: "Sec. N." | "N.", item_markers: ["(a)",
  "a.", "o"] }`. National documents write sections as bare `1.` items under `ARTICLE 15:` /
  `RULE 8:` headings, sub-items as `a.`, and bullets as `o`, yet are cited as "Article 15
  Section 1"; the importer and badges must handle that.
- **Procedure rules:** `amendment_rules` and `default_rule` stay in config, per document, and
  may target a whole article or one section (national: 7/8 for Article 3 Section 1 and
  Article 17 Section 2, 2/3 otherwise).
  Add `parliamentary_authority: RONR` (default) and `max_amendment_depth: 2` so an
  organization with different rules can change the warning.
- **Cycle:** config `cycle` is free text ("2027", "2026-27"); some bodies amend every year.
- **Import without local tools:** Admin › Import accepts pasted text or a `.md`/`.txt` file for one document of the set,
  runs the same heading and sentence rules in the browser, and shows a word-count check
  against the pasted source before committing. PDF import in the browser (pdf.js) is v2;
  `tools/bylaws2md.py` remains for anyone with `pdftotext`.
- **Seeding in the browser:** Admin › Seed accepts a seed YAML (§12) and creates the
  branches/PRs with the admin's token, after the same exactly-once check.
- **Versioned formats:** the snapshot, `config.yml`, `librecanon.yml`, `access/*.json`, the PR
  block, the status-comment marker and the publication files each carry a `v` (see Format
  versions below).

### Format versions

These formats carry an integer `v`, starting at 1: the snapshot, `texts/<set>/config.yml`,
`librecanon.yml`, `access/*.json`, the PR metadata block and the status-comment marker (§5), and the
publication files: an edition's record and `edition.json` (§18), `results.yml` and the minutes'
metadata (§19). `data/version.json` is deployed with the site and records the engine version and the `v` each format has in that release.

- **Reading.** A reader accepts any `v` up to the highest it knows (an older one goes through
  an upgrade step, once one exists) and refuses a higher one. An absent `v` means 1 in the
  places people edit by hand: `config.yml`, `librecanon.yml` and a PR block (a PR body can be
  edited on GitHub). The snapshot, `access/*.json` and the publication files are always written with `v`.
- **Bump only for a breaking change:** a field's meaning changes, a field becomes required, or
  a field is removed. Adding an optional field is not a bump. Readers ignore unknown keys, and
  the Admin page lists them as warnings so typos get noticed. Otherwise every new option would
  force an engine upgrade.
- **A snapshot newer than the app** means a stale tab met a newly deployed snapshot (the same
  release builds the site and its snapshot), so the admin has nothing to fix. The message is
  "A newer version of this site is available — reload." A newer app reading an older snapshot
  just accepts it.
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
- **Config files are different.** `librecanon.yml`, `config.yml` or `access/*.json` failing
  validation (including a `v` too new for the pinned engine) fails the workflow before
  deployment. Cloudflare then keeps serving the previous site, and the Actions log names the file,
  both versions and the fix.

### Several sets in one instance

An instance may list several sets (`sets: [lpo-bylaws, lpo-platform]`), for example a bylaws
committee and a platform committee. Each set has its own folder, `config.yml` (cycle, convention
date, statuses, template), branch prefix, `access/<set>.json` with its own passphrase, and
`reports/<set>/…` paths, so the committees run on separate timelines and close their cycles
separately.

What they share is the repo, not a security boundary:

- **Write access.** Every set's token is the bot's repo-wide token. Someone with one committee's
  passphrase can edit the other's proposals (visible in history, not blocked). GitHub fine-grained
  tokens scope to a repo, not to a branch prefix, so per-set tokens would not change this.
- **Certifiers and `main`.** The ruleset and the two certifying officers (§19) belong to the
  instance.
- **Readers.** `visibility` and the Cloudflare Access policy cover the whole instance.
- **Admin and rate limit.** One admin token and one bot account; the bot's request budget (§7) is
  shared.

Committees that trust each other and share readers and officers can share an instance. Committees
that need different readers, officers or write isolation run separate instances; that is the only
hard partition.

### Solo operator (an instance under one personal account)

An organization may run its instance from one person's GitHub account, with no GitHub
organization. The engine does not care who owns the repo, and with the write broker (§10) members
and the chair never need GitHub access, so nothing else in the design changes. What is weaker, and
`SETUP.md` must say so before the choice is made:

- **Succession.** §11 asks for two owners; a personal account has one. If that person leaves or
  is lost, the repo, the App and its key go with the account unless transferred first. The cycle
  archive (§11) kept outside GitHub is then the organization's only copy, so a solo instance
  builds it at every edition, not only at cycle close.
- **Certification.** The two certifying officers (§19) must be added as collaborators, and a
  personal repo gives every collaborator write access.
- **No ruleset on a private repo**, as for a free organization (setup step 2).

An instance never needs its own fork of the engine: it pins an engine release (Split, above).

### Instance setup (`SETUP.md`, written for a non-developer admin)

1. Create the repo from the template; deploy to Cloudflare with Access turned on (per `SETUP.md`).
2. Check the plan first: rulesets work on a public repo, but a private repo needs a paid GitHub plan
   (the rulesets API answers 403 "Upgrade to GitHub Pro or make this repository public" on a free
   organization). Setup refuses to continue until `GET /repos/{o}/{r}/rulesets` returns 200. Then
   protect `main` with a repository ruleset: a pull request with 2 approving reviews (counted
   only from people with Write access), stale approvals dismissed when new commits are
   pushed, no bypass actors.
3. Create the bot account; add it to the repo with Write access.
4. Create the bot's fine-grained token (repo-only scopes in §10); approve it if the org
   requires approval.
5. Give the two certifying officers (secretary and chair, or whoever the organization
   designates) their own GitHub accounts with Write access. GitHub counts approvals only from
   people with write permission; they need the accounts only to certify (§19).
6. Open the site, paste the admin's own token, Admin › Import the document, Admin ›
   Committee access: set the convention date — this sets the committee term, i.e. the
   access-token expiry — and the passphrase. Then set the minority-report minimum (§5): the
   page searches the imported documents for "minority report" and shows each passage beside
   the field, so the admin reads the number off the bylaws; if nothing is found (or the
   instance holds no bylaws, as for a platform-only instance, where the admin enters it from
   the bylaws by hand), it proposes the parliamentary authority's rule, 1 for RONR. Either
   way the admin confirms it and its basis is recorded. Share the site link and passphrase
   with the committee.
7. Make the bot account's email forward to the admin (token-expiry notices, §10).
8. Write the handover page (§11 Succession); ensure the org has two owners.
9. After the convention: import the minutes and reconcile (§19), then Admin › Close cycle
   (§11). Before ever deleting the repo, build the cycle archive.

### Dev/test instance

**Repo.** A public repo owned by an organization the sandbox owner controls (e.g.
  `LPOregon/librecanon-sandbox`), created from the template once it exists. Until then it can be an empty repo with the instance layout.
Gated by Cloudflare Access, so repo visibility is the org's choice, not a hosting requirement. `librecanon.yml` gets `dev: true`, which
turns on the allowances below; a production instance with `dev: true` should fail validation
in CI. Data: an `lpo` set seeded from `seed/lpo-2027.yml`, an `lp-national` set from the
national fixture, and a `scratch` set for experiments.

**Dev-only allowances.**

- **Unpinned engine.** Engine CI publishes a rolling `nightly` prerelease on every push to the
  engine's `main`. A dev instance may set `engine: { version: nightly }` without a SHA-256. The
  site shows a DEV banner. Production instances still require a pinned version and hash.
- **Local loop.** `npm run dev` with `LIBRECANON_REPO=<owner>/<repo>` and a token in `.env.local`.
  It builds the snapshot locally against the sandbox repo, with no deploy in the loop, so
  most iteration never waits on Actions.
- **Reset.** `tools/reset_sandbox` closes every proposal PR, deletes every `*/p/*` branch,
  restores `main`'s texts and re-seeds. It refuses unless `librecanon.yml` has `dev: true` and the
  repo name matches what was passed on the command line. It writes `main` as the sandbox
  owner, who is the dev ruleset's one bypass actor.
- **Protection.** Repository rulesets, not classic branch protection, everywhere. Production:
  two approvals and nobody can bypass. Dev instance: the same rules, plus the sandbox owner as
  a bypass actor, which `reset_sandbox` uses. The bot is never a bypass actor, so acceptance
  test 6 still means something in the sandbox.

**Tokens and the bot.** For daily work, use `passphrase` mode with a fine-grained token for the
  bot account, which must be an organization member (never an outside collaborator: fine-grained
  PATs cannot contribute as collaborators). Its blast radius is just that repo. Every request counts
  against the token's 5,000 per hour; a runaway loop in dev will be noticed.

To run acceptance test 6 (the shared token cannot get a PR into `main` without human review),
the bot must be a second account holding organization membership. You cannot approve your own PRs,
so with your own token as the "bot" the test proves nothing. Creating the LPO bot account early and
using it on the sandbox first is a good dry run. GitHub's terms allow one machine account per person.
The sandbox organization approves the bot's fine-grained token the same way the production
organization will, so the approval step is exercised too.

**Attribution check.** Make a commit through the contents API with an explicit `author` field,
then compare the resulting `committer`, `author.login` and `verification`. Record the result in
§10; until then commits are claims.

**First milestone.** The sandbox deploys from `nightly` with the two seeded sets, and the
Combined view shows the #4.0 / #4.2 and national #4 / #8 conflicts from the snapshot.

### Licensing

The Unlicense covers the engine code and the template only — never the texts or seed
data, which remain under the control of their respective organizations. Each instance
licenses its own data.

### Larger bodies (e.g. the LNC or the national Bylaws Committee)

- **Identity:** `access` has two modes, chosen per instance in `librecanon.yml` (a third, a
  shared passphrase with self-typed names, was removed 2026-11-11, §10):
  - `personal-token`: every member uses their own GitHub account and fine-grained token;
    PR authors and comments are real GitHub identities (no `bots` entry, so every actor is
    verified, §10);
  - `worker`: the instance's Worker holds the GitHub credential and each member signs in
    through Cloudflare Access (§10 Write broker). Decided 2026-11-11 as the default
    mode; to build. The app talks to an `AccessProvider` interface so screens do
    not change with the mode. The credential's writes are claims on GitHub (§10); the
    Worker-attested identity is the evidence.
  `personal-token` is built; `worker` is next.
- **Scale:** paginate every list API call; snapshot stores edits, not full texts (§7);
  Proposals list virtualizes long lists and filters by article; Combined view renders
  collapsed sections lazily. Acceptance includes a synthetic test: a 60-page document with
  200 proposals loads and combines 30 of them in under 2 s on a mid-range laptop.
- **Records:** decisions and comments already live in the PR history; Export › Report adds a
  per-proposal log (decisions with dates and recorders) for committees that must publish one.

### Order of work

Keep every LPO-specific value in `texts/lpo/config.yml` / a draft `librecanon.yml` from the start.

1. **M1, read-only.** The sandbox deploys; snapshot; Proposals, Combined, Proposal, Bylaws and
   Present screens; both test-data sets. Acceptance 1, 2, 7 and 8. Useful on its own: once the
   2027 proposals are seeded, the committee can view and combine them at the next meeting
   before editing exists.
2. **M2, committee work.** Passphrase Join; highlight-to-edit; comments; statuses with tallies;
   fold-in; rebase and Update; the Admin access, import and seed actions. Acceptance 3–6.
3. **M3, publishing.** Editions; Report, Notice and Composite; history and compare. Acceptance
   9 and 10.
4. **M4, a new term** (shrunk 2026-11-11, §19). Import the official text as the new base; carry
   forward; optional outcome statuses; close cycle and archive. Acceptance 11–16 are to be
   rewritten for this.
5. **M5, 1.0.** Engine/instance split, template, `SETUP.md`, docs and videos (acceptance 17),
   and moving LPO's data to `LPOregon/lpo-bylaws`. Before inviting a second organization: cut
   release 1.0.0 and check the setup steps by creating a second test instance from the template.

## 16. Open questions

- LPO instance repo name (`lpo-bylaws` proposed); bot account name; who holds admin.
- How `main` is protected in a private instance without a paid GitHub plan: public instance repos, or
  a private repo with detection only (a workflow that flags any push to `main` not made by a merged,
  twice-approved PR). Rulesets need a public repo or a paid plan (§15 setup step 2).
- Engine repo owner: the header proposes `LPOregon/librecanon`, §15 says a neutral owner.
- How CI recognises a production instance, for the check that rejects `dev: true` on one (§15,
  Dev/test instance).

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
  hold → carried to the next cycle) and a **report number** separate from the working id; the
  report number sets the default selection and consideration order.
- Status changes record tallies (yes / no / abstain), a ballot reference, and an optional
  rationale (`Recorded`, §7); the app records results, it does not run ballots.
- Minority reports: `minority_report: {for, signers}` in the PR block, a substitute for the
  proposal `for`; exports print it under that proposal once it has the organization's minimum
  number of signers (`min_signers`, §5). The editor can declare one and the proposal page shows
  it with its signers (to build: today the field is only carried through).
- Proposal template per instance (`template`, §5; e.g. Problem / Solution / Benefit / Proviso,
  or Justification / Problems / Notes) plus `origin:` (carried over from an earlier report).
- **Report export** (built as the Report edition, §18) in the national shape: formatting key, thresholds header, per proposal
  the computed (Amend)/(New)/(Delete) section tags, template sections, marked text, minority
  reports, and an **Interactions appendix** listing every pair of proposals that conflict,
  make identical changes, touch the same section, or renumber/delete sections another cites.
  Published as editions (§18): Draft, Final, Supplement; publishing tags the repo.
- **Cross-reference warnings:** when a proposal deletes or renumbers an article, section or
  rule, list every citation of it ("Article 8", "Rule 8 Section 2") in the merged documents
  and in other proposals.
- Close cycle offers **Carry forward** (unconsidered or held proposals move to the next cycle
  with `origin:` set) as well as close. Carried proposals are rebased onto the new cycle's `main`
  (§5); one that comes out `empty` is suggested for closing as "already adopted".
- Identity: the national committee should use `personal-token` mode (§15), not a passphrase.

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
| **Committee Report** | delegates, members | Front matter from `reports/<set>/<cycle-slug>/front.md` (cover letter, committee members, process summary); formatting key; thresholds; the package in report order, each proposal with computed section tags, template sections, proviso, marked text, committee vote (latest status record with tally), minority reports; **Interactions** appendix (§17); appendix of cut / held / carried-over proposals. |
| **Notice** | the convention call | The package's formal text as §8 describes, with the scope-of-notice note. |
| **Composite** | delegates | Each document as it would read if the whole package passed: clean text, change badges in the margin, "Unofficial composite — not adopted text" on every page. Refuses while the package has a hard conflict and lists the conflicts; where the package holds alternatives, the publisher picks one per pair for the composite and the choice is printed in its header. |
| **Floor results** (after the convention) | the body, the next committee | Built from the convention minutes (§19): per proposal its outcome, stage, vote and every floor amendment; drives certification, scheduled changes and carry-forward. Published as a "Bylaws as amended <date>" edition at certification. |

Front matter is edited in the app (plain section editor, same save path as proposals) and is
the only free text the publication adds.

### Editions

Non-technical readers track **named, dated editions**, never version numbers or commits.

- Names per cycle: `Draft 1`, `Draft 2`, … then `Final` (once), then `Supplement 1`, `2`, …
  for corrections after Final. The app suggests the next name; slugs are `draft-1`, `final`,
  `supplement-1`.
- One edition = Report + Notice + Composite published together, from the same frozen state.
- **Publish** (any member with the passphrase, after a confirmation; the publisher is recorded as
  a claim, §10) writes `reports/<set>/<cycle-slug>/editions/<slug>.yml` (`v: 1`): name, date,
  published_by, notes, the package and its order, alternative picks for the Composite, each
  proposal's head SHA and each document's base SHA, plus a frozen copy of every other publication
  input: each package proposal's PR body sections and its status record at publish time (status, date,
  recorder, tally, ballot). `editions.yml` renders from these frozen copies, never from live PRs, so
  later edits cannot change a published edition. Refuses while any package proposal is
  behind (§5, committed text only). Any member may publish: enough for a small committee, not for a
  larger body such as the national committee, which would need a second "chair" passphrase or the
  admin's personal token. The instance admin can change this, so it is not built in.
- These files live on the branch `reports/<set>/<cycle-slug>`, which the bot may write (`main`
  stays protected). Publishing also creates the tag `report-<set>-<cycle-slug>-<slug>`, pushed
  with the bot's token: a tag pushed with `GITHUB_TOKEN` would not start the next workflow.
- **Frozen output:** a separate workflow, `editions.yml`, runs on an edition tag. Like the deploy
  workflow it runs only the pinned engine release (§15), and the bot token cannot change workflow
  files (§10). It renders the three documents' print views to PDF with headless Chromium,
  commits them and `edition.json` (`v: 1`) to `reports/<set>/<cycle-slug>/editions/<slug>/` on
  the reports branch with the workflow's own `GITHUB_TOKEN`, so no bot secret is stored in
  Actions, and attaches the same files to a GitHub Release for the tag as the archive copy. A
  commit pushed with `GITHUB_TOKEN` starts no other workflow (only `workflow_dispatch` and
  `repository_dispatch` are exempt), so it finishes by dispatching the deploy workflow (§7). The deploy build copies editions from the branch
  into the site, so the site never fetches release assets (they send no CORS headers) and the CSP
  is unchanged. Chromium lives only in `editions.yml`: the deploy workflow stays minimal, and if
  rendering ever breaks the site still deploys. An edition never changes even if branches are
  later edited, rebased or deleted.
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
    build ignored (§5), and states that the signed-in names on it are claims (§10).
  What it does not claim: it is a record of what the system showed, not a signed document. For a
  tamper-evident copy, publish an edition (below), which is frozen in the repository and tagged. An
  interim record taken by several members at different times is also a check on the system: their
  manifests must agree about commits they share.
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
  presenting; joining; proposing; amending; commenting; setting status and recording votes;
  publishing an edition; entering results; and an admin set: instance setup (§15), committee
  access, closing a cycle. Each screen's "?" links to its page.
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

**Decided 2026-11-11: reconciliation and certification are dropped.** The formal act happens at
the convention, outside the app; by the time the minutes are published the committee has
disbanded and a new one is forming. The organization already produces the authoritative result,
the amended text its secretary publishes, and the app adds no authority to it. So:

1. **Import the official text.** The admin imports the published amended document as the new
   base of each document, with the same import and word-count check as at setup (§4, §15). The
   Worker commits it to `main`; the redline against the previous text is the history. One person
   does this, and it is a visible commit; there is no certifier role and no second approval.
2. **Carry forward.** Each unfinished proposal is rebased onto the new text (§5, §17). One adopted
   as written comes out `empty` ("already in") and is closed; one adopted with floor changes, or
   colliding with something else that passed, shows as a conflict for a person to close or
   rework; the rest continue. Under a two-convention rule (LPO Art. XVIII), an item passed once is
   carried forward with the `ratify` status.
3. **Outcomes, if wanted.** Before closing the cycle the chair may mark each proposal with an
   ordinary status from the config ("adopted at convention", "failed", "not reached"). There are
   no results records, no minutes import and no floor-amendment branches; the minutes remain the
   record of what happened on the floor.

Given up: floor changes traced inside the tool, and a two-person check on the adopted text.

*The rest of this section describes the dropped design and is kept only until the cleanup pass
(HANDOFF.md) deletes it, together with its references in §3, §7, §8, §11, §13, §15, §17 and §18.*

### Dropped design

The convention minutes are the authority for what passed. Reconciliation turns them into the
bylaws in force, keeping every floor change as traceable as a committee change.

### Importing the minutes

- **Input (v1):** the minutes as pasted text or a `.md`/`.txt` file; a secretary can copy the
  text out of a PDF. PDF import (pdf.js) arrives in v2 together with redline-PDF import (§17),
  so the v1 security policy (§10) is unchanged. Stored under
  `reports/<set>/<cycle-slug>/minutes/` with its status (`v: 1`): `draft` (reconcile from it) or
  `approved` with the approval date (certify from it). Importing the approved minutes re-runs
  the comparison and flags any difference from the draft.
- **Parser (v1):** finds every motion that touches a proposal or the documents, and extracts:
  - the proposal reference (`Proposal 4`, `#4.2`, a working letter, or "from the floor");
  - the motion: adopt, amend, substitute, fill a blank, divide, refer, postpone, withdraw;
  - the RONR amendment forms with quoted text: strike "A"; insert "B" after/before "A";
    strike "A" and insert "B"; substitute (section/paragraph) with the quoted new text; fill
    the blank with "10";
  - the result: adopted / failed, tally, required threshold and whether it was met;
  - a minutes reference (page and line, or the quoted excerpt).
- Each amendment instruction becomes a find/replace edit in the seed format (§12) against the
  proposal's text **as it stood at that point on the floor**, with the same exactly-once rule.
  Anything unparsed, ambiguous (quoted text found zero or several times) or unmatched to a
  proposal is listed for **manual entry beside the minutes excerpt**; nothing ambiguous is
  applied automatically.
- A person confirms every record before it counts (recorded with `Recorded`, §7). If the
  minutes contain the full adopted text of a proposal, the app compares it with the computed
  text and flags any difference.

### Results records (`reports/<set>/<cycle-slug>/results.yml`, `v: 1`)

`results.yml` is authoritative for what passed; PR statuses record the committee's stage (§5).

Per proposal: `outcome` (adopted, adopted-as-amended, failed, not-reached, withdrawn,
referred, postponed), `stage` (below), `vote` (tally, threshold, met), `floor_amendments`
(each with instruction text, edits, vote, minutes reference, adopted or failed),
`effective` (date or "on adjournment"), `minutes_ref`. Proposals that originated on the floor
get `origin: floor` and are created as proposals with their adopted text.

### Applying

- Adopted floor amendments become amendment branches on their proposals (depth as RONR,
  status `adopted-on-floor`) and are folded in, so the final text is computed by the merge and
  each floor change stays visible in history and redlines. Failed floor amendments are kept in
  `results.yml` only.
- Adopted proposals are applied **in the order the floor adopted them**, each rebased onto the
  previous result (§5). If two adopted items conflict, reconciliation stops there and asks for
  the conforming wording, recorded with its authority (a conforming-changes motion or the
  secretary's authority, with the minutes reference). Renumbering and cross-reference fixes
  (§17 warnings) are handled the same way.
- Entering final text by hand remains a fallback for a proposal whose floor history the
  minutes do not give; it is marked as such.

### Stages and what changes `main`

- `passed-first`: adopted where the bylaws require a second passage (LPO Art. XVIII). Stored on
  `first-passage/<set>/<cycle-slug>`; carried into the next cycle as proposals with status
  `ratify` (set by carry-forward) and `origin: passed-first <cycle>`. `main` does not change.
- `adopted` with a later `effective` date (a proviso, or LPO Art. XV's four-year delay): stored
  on `scheduled/<set>/<date>` with an open PR; the affected sections show "Scheduled change,
  effective <date>". The certifiers approve it together with certification (the same two approvals, §10);
  the admin merges it on or after that date (the app reminds; there is no server to do it
  automatically).
- `adopted`, effective now: goes into the certification PR.
- **Certification:** one PR to `main` with the in-force text, a full redline against the
  previous `main`, and the results summary. Two human approvals (the certifying officers, e.g. secretary and chair, with their own
  accounts and Write access, checking against the approved minutes) are required by the ruleset
  (§10); stale approvals are dismissed if the PR changes. Merging tags
  `adopted-<set>-<YYYY-MM-DD>` and publishes a **"Bylaws as amended <date>"** edition (§18),
  which serves as the promulgation document where the bylaws require one.

## 20. Threat model

Inventory: §10 (passphrase, token, identity), §7 (snapshot build + triggers), §5
(status markers, fold, rebase/Update). All PR-controlled strings — titles, branch
names, bodies, comments, status notes, labels — and all repo text that lands in the
snapshot (PR titles, `proposer`/`by:` claims, body sections, edition notes, minutes
excerpts) are **untrusted input**. Viewers have no accounts (open on a `public` instance, behind Cloudflare Access on a `private` one); members share one
bot token; the adopted text on `main` is the asset that must not move without two
human approvals.

### Spoofing

- Names are claims; only the GitHub account is evidence (§10). The build honors a
  status marker only from a listed bot or an account with write or admin permission
  (§5; not `author_association`, which a read-only org member also has); any other marker renders as an ordinary comment. Key accounts by
  numeric `id`, not login.
- A passphrase holder can write any name into metadata, comments and commit messages
  (including someone else's). Small committees accept this; larger bodies use
  `personal-token` mode (§15), where the account is the evidence and no marker is written.
- `ghost` (deleted account) shows as "former account", unverified.

### Tampering

- `main` is protected by a ruleset: PR + 2 approving reviews from Write-access humans,
  stale approvals dismissed, no bypass actors; the bot is never a bypass actor. The bot
  authors every passphrase-mode PR, and GitHub forbids self-approval, so shared-token
  writes cannot reach `main` without human review (acceptance 6).
- PR bodies are editable by anyone with Write access; `proposer` stays a claim and the
  body never counts as the author's words. Editions freeze their inputs at publish time
  (§18) so later edits cannot rewrite a published edition.
- The snapshot/workflow layer: `pull_request_target` runs in `main` context, **never
  checks out PR code**, reads everything through the API with `GITHUB_TOKEN`. No
  PR-controlled string (title, branch, body, label) is interpolated into a shell
  command or workflow `run:` block; pass values via env/inputs and quote. The instance
  workflow runs only the pinned engine release after SHA-256 verification (§15).

### Repudiation

- Every write leaves GitHub history: PR authors, comments, labels, merges. Commit
  `author`/message names are claims until the §15 attribution check confirms what the
  contents API records reliably. Proposal pages show commit history as claims.

### Information disclosure

- Drafts are readable by everyone on a `public` instance and by Access-admitted readers on a
  `private` one. `access/<set>.json` is readable by every reader, so the passphrase is the
  only protection against offline guessing: $\ge$ 5 random words (diceware), PBKDF2-SHA256
  600,000 iterations / 16-byte salt / AES-256-GCM enforced on both ends (`make_access.py`
  refuses fewer; `decryptAccess` rejects any other `kdf`/`iter`). Assume guessing scales
  with attacker budget: rotate on leak or membership change, expiry (`convention + 60d`)
  is only a backstop, Close cycle revokes the token and deletes the file.
- Token handling: sent only to `https://api.github.com`, never logged or rendered;
  stored in `localStorage` only with "Remember this device" (default off), else memory; "Leave" clears
  both. Generation check (SHA-256 of `ct`) plus 401 handling discard cached credentials;
  viewing is unaffected throughout. Token-expiry emails forward to the admin (§10).
- Errors shown to members never include raw GitHub output (post-expiry Join/save
  messages name the date, not the API error).

### Denial of service

- Viewers make zero API calls (snapshot only). Members share the bot's 5,000/hour plus
  secondary limits: live reads only for just-written proposals and explicit Refresh,
  `per_page=100`, below 10% remaining stop live reads, 403/429 back off with the
  `retry-after` → reset → +60 s rule and fall back to snapshot + banner (§7).
- One unreadable proposal is skipped into `skipped`, never a failed build; a bad
  `librecanon.yml`/`config.yml`/`access/*.json` fails CI before deploy, keeping the previous
  site up (§15).

### Elevation of privilege

- Bot token scope (fine-grained, this repo only): Contents read/write, Pull requests
  read/write, Issues read/write, Metadata read. No Workflows permission, so it cannot
  change workflow files. A holder can create/edit branches (anyone's), open/close PRs,
  comment, label and fold adopted amendments — but cannot touch `main` (§10 ruleset),
  cannot change access without the admin's personal token (committed via PR), and cannot
  mint tokens.
- Revocation: delete the token on GitHub for immediate lockout; replace-token keeps the
  passphrase, rotate-passphrase replaces both; both flip the `ct` fingerprint so old
  devices drop to Join.
- Renderer is the privilege boundary for theft: untrusted Markdown (bodies, comments,
  titles rendered as text) must not execute script or exfiltrate the cached token.
  Decisions, locked before the Svelte port (plan step 5):
  - One Markdown component owns the no-raw-HTML rule: no `rehype-raw`, no `{@html}`;
    `html` AST nodes render as escaped text, unknown nodes render children only.
  - `href` allowlist: `http(s)` (new tab + `rel="noopener noreferrer"`) and relative /
    hash links only; anything else (`javascript:`, `data:`, `vbscript:`) renders as text
    with no `href`. (Enforced in `Markdown.svelte` via `core/markdown.ts`
    `isSafeHref`, including the empty string left after stripping a dangerous scheme.)
  - CSP meta ships with the app (`default-src 'self'; connect-src 'self'
    https://api.github.com https://api.cloudflare.com; img-src 'self' data:;
    style-src 'self' 'unsafe-inline'; script-src 'self'`, §10), asserted in the
    rendering Playwright spec.

### Accepted risks and decisions (2026-11-11)

Recorded after the first threat-model run (`threat-model/`, not yet redone against this spec).

- **Shared write identity** (one bot token, no per-proposal ACL): accepted earlier the same day
  for LPO's small committee; **superseded** by the removal of passphrase mode below.
- **Token in `localStorage`:** kept as an opt-in, default off ("Remember this device", §10).
- **Several sets in one instance share one repo-wide token** (§15, Several sets in one instance):
  the partition between committees is by convention and UI, not enforced. Separate instances are
  the hard boundary.
- **Cloudflare account is personal, single-owner** (2026-11-11): the first deployment runs on the
  operator's own Cloudflare account with no second administrator, which breaks the succession rule in
  §11 for the hosting layer. If the operator is lost, the site, Access policy and dispatch Worker must
  be reprovisioned from `SETUP.md`; the data (repo, proposals, history) is unaffected. Accepted until a
  people exist to share the burden; then migrate to an organization-controlled account (no one else
  is added to the personal account). What moves: the site Worker and its secrets (the GitHub App
  key, the members-file hashing key, the Access-policies token), the dispatch Worker and its token,
  the Access application and policy, and the deploy token and account id in each repo. The hashing
  key must move unchanged, or the members' emails are re-entered (§10). Revisit before the first real committee depends on the site and
  before a second organization is invited.
- **The dispatch token is a personal fine-grained token** (2026-11-11): the Worker's `GH_TOKEN`
  belongs to the operator's own GitHub account (Contents read/write on this repo only, one-year
  expiry), not to the bot account. It can fire `repository_dispatch` and, as Contents write, push
  to branches the ruleset does not protect. Move it to the bot account at step 8 of the setup.
- **The GitHub organization does not require two-factor authentication** (2026-11-11): accepted by the
  operator. Members, the bot account and the certifying officers may have accounts without 2FA, which
  weakens the human-approval control on `main` (§10) and the bot token's protection.
- **No paid GitHub plan** (2026-11-11): the operator has ruled out upgrading the organization, so a
  private repo cannot have a ruleset (§15 setup step 2). How `main` is protected for a private instance
  is open (SPEC §16).
- **A server, after all** (2026-11-11): the founding rule "no backend, no server" is replaced by
  "no database; one write-brokering Worker" (§10 Write broker). The operator chose it for real
  identity, roles, and protection of `main` on a free private repo, accepting a security-critical
  server component on the personal Cloudflare account.
- **The sandbox reads the private engine with a personal fine-grained token** (2026-11-11): deploy keys are
  disabled for the engine repo, so the sandbox's workflow checks the engine out with a token of the
  operator's own account (Contents read-only, this repo only, one-year expiry) stored as the sandbox secret
  `ENGINE_TOKEN`. It disappears when the engine repo is public (§16, the split); until then it can read all
  of the engine's code and history.
- **Passphrase mode removed; one model** (2026-11-11): members write through the broker, or as
  themselves with their own GitHub account. Accepted cost: an affiliate that wants every member
  editing must use Cloudflare. A hosted option, where one trusted body runs instances for affiliates
  that ask, is a possible later answer to "easy mode" and is not designed.
- **The Worker holds a Cloudflare token for Access policies** (2026-11-11): so that a chair can add
  and remove members. It is limited to Access policies, but to every such policy in its Cloudflare
  account, so a compromised Worker could open other Access-protected sites on the same account.
  Accepted by the operator: the Cloudflare account in use holds nothing but this project (the site
  and its sandbox), so the exposure is the sandbox only. It returns if the account is ever used for
  anything else; keep the account for LibreCanon alone.
- **No reconciliation, no certification** (2026-11-11): a new term starts from an admin's import of
  the officially published text (§19). Accepted: one person, not two, changes the adopted text in
  the instance, and floor changes are not traced in the tool.
