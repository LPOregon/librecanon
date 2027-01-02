# LibreCanon — spec v1

A small web app for platform and bylaws committees to draft, compare and combine proposed amendments,
between meetings and during them. Desktop, tablet and phone are the design targets; the existing Present
mode remains available without a separate projector redesign (§8). Visual design is governed by
`docs/design/DESIGN.md` (§8); the working reference is `app/design.html`.

LibreCanon is built **once** as an engine and run by **many organizations** (state and local LP affiliates,
the LP Radical Caucus, others), each in a Cloudflare instance it controls. §15 defines that split; read it
before §3. The project began with the Libertarian Party of Oregon's bylaws committee (§1). No LPO instance is
planned, and the only deployed instance is the operator's sandbox (§15 Dev/test instance).

- **Instance.** A single Cloudflare Worker backed by Cloudflare D1 (SQLite on the Workers Free plan, §7, §10,
  §15). D1 holds the instance's adopted texts, set configuration, member fingerprints and roles, proposals,
  immutable numbered revisions, comments, status and decision events, and published editions.
- **Sign-in.** Committee members, chairs and admins never need a GitHub account: they sign in exclusively
  through Cloudflare Access with an emailed code, and the Worker writes atomically to D1 for them (§10).
- **Backups.** A one-click portable `.json.gz` archive export and restore in `Admin` provides off-Cloudflare
  backups (§7, §11).
- **Repository.** GitHub hosts only the software: `LPOregon/librecanon`, the open-source engine and its public
  test fixtures.
- **License.** **0BSD**, for the engine code only; texts and seed data belong to their organizations.

## Objective

A committee amending its bylaws or platform does the whole job in LibreCanon, from a member's
question about a passage to the wording the committee recorded, and prefers it to the shared
document it uses now.

- **For whom.** A small committee working informally, between meetings and during them: members
  and a chair who sign in with an emailed code, and an organization that runs its own instance
  on Cloudflare's free plan without a repository or a developer.
- **What it must win on.** Two things a shared document cannot do: every comment is filed under
  the proposal it is about, and a reader can see how the text would read with any combination of
  proposals they choose (§1 Document first).
- **What it must not lose on.** A newcomer's first minute: land on the text, see every change
  where it applies, click and type (§1 First-minute test).
- **Not the objective.** Conflict handling as the pitch, enforcing parliamentary procedure, or
  live co-typing.

Where a section is silent or ambiguous, this decides.
A section that works against it is a defect in the spec, to be raised and changed, not built
around.
It does not override §20 or the merge rules of §6.
If the stop rule (§1) is met, the objective narrows as that rule says.

## 1. Problem

The Oregon committee works in a Google Doc. Each proposal restates whole sections with inline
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

### Committee drafting and live comparison (1.0 target, 2026-11-21)

One passage carries the work from a member’s question to the committee’s recorded wording.
These requirements span the editor (§9), Combined (§6, §8) and the recording of decisions (§5).
They govern the 1.0 target wherever a later section still describes earlier behaviour.

- **Capture and suggest (#48).** A member can save a question anchored to adopted text before
  supplying a change, then add wording and file the same item. Show its audience before saving.
  Preparatory work is committee-only, including on public and redacted instances. Preserve its
  identity, discussion and attribution through filing; internal discussion stays committee-only.
  Members with comment access can suggest exact replacement wording against a revision. The author can
  accept or dismiss it while drafting. The set's chair does so instead where the proposal has no author
  (such as an import) or its author is now neither a member nor the chair. If the target changes, review the
  suggestion again.
  A question without wording contributes no change and cannot be decided or included in a report.
- **Compare while typing (#49).** Keep the active passage, the member’s own edit and the selected
  proposals together. Every keystroke or selection change recomputes the resulting wording locally,
  before save. Distinguish what this idea changes from context supplied by other proposals. Apply a
  shared change once. Personal what-if selections and unshared typing stay local. After someone
  shares a revision, authorized readers viewing the passage see the update without manual reload.
  Identify changed sources, preserve unsaved work and require review before replacing a draft’s
  inputs. Catch up after reconnect without displaying older revisions or exposing restricted data.
- **Inspect the result (#47, #50, #51).** Apply independently anchored disjoint edits within one sentence,
  show both sources and flag the combined sentence for review. Surface incompatible changes and
  ambiguous alignment at the affected words. An unresolved passage cannot be exported as a clean
  outcome.
  - **Citations.** For every structural selection (#51), flag recognizable internal citations affected
    by a selected deletion or numbering change and let the reader inspect the referring passage. Members
    decide the intended meaning.
  - **Cited elsewhere (#201).** The warning above says a cited provision moves or goes. For a provision whose words
    change, the editor and the proposal page say who points at it (§9 In this proposal, §8). Neither says that a
    citing provision is affected, and no line is no assurance that nothing depends on the change.
  - **Citations during a conflict (#144).** While a conflict leaves a document's numbering unknown, a
    citation whose target a selected edit deletes is still flagged. For that check the conflicting changes
    are left unapplied, except that a heading every side of a conflict removes counts as deleted. A citation
    that would only renumber is not checked, and Combined says so.
- **Use the procedure the committee actually followed (#45).** Anyone entitled to draft can try
  wording against a pending or decided revision without changing the record. The authorized chair
  can record agreement to revised pending wording or record a substantive outcome by consensus.
  These are distinct actions. Capture the actual manner, exact revision, recorder and date; a
  wording change also retains the previous revision. Verify expected revisions and persist each
  action atomically. Later edits never transfer an earlier decision to new words. Keep formal
  amendment, consideration and voting actions available when used. Informal suggestions, previews
  and consensus need no invented motion, tally or maker request. No instance-wide mode switch.

**Handoffs within a passage (#48, #45, #49, #59).** Return to a saved committee idea from another
signed-in device. An anchored discussion can be resolved and found again with its attribution.
While a proposal is drafted or once it is pending, a member can offer a saved suggestion, unanswered or
declined, as an amendment (#181). The chair can instead open its exact wording in the pending preview and
record what the committee agreed. Carry over the suggestion’s target, source revision and author. A newer
target requires a fresh comparison; opening the preview never records agreement. If two people suggest
wording against the same revision, preserve both suggestions. Accepting one leaves the other available for
review.

**Paste from the meeting (#25, #52).** Rehearse copying a real multi-paragraph passage from the
committee’s shared document and a wording change from Zoom chat. Show what will be used as plain
text, preserve meaningful paragraph breaks, and let the member correct the wording before applying
it. If tracked-change formatting was lost on the clipboard, the member must supply or verify the
intended wording. Never silently interpret brackets or strike markers as instructions.

**Release exercise.** On one passage, save a question, add wording, accept a peer suggestion
and compare it live with two proposals. Have a second member share a newer revision while the first
has unsaved work. Resolve a genuine conflict, record the committee’s agreed wording and reproduce
that exact revision and manner in its report. Complete this without re-entering the proposal or
consulting a separate document.

**Separate parts.** The editing surface is the text itself (§9 In place on Text, #25). Authors can prepare
and file separate proposals from one passage (§9 Working passage, #46). To take part of an offered amendment
separately, record agreed wording and file the rest as its own proposal, or offer an amendment striking the
disputed part (§5).

### Document first (decided 2026-12-05; #119)

A shared document wins a newcomer's first minute: they land on the text, see every change and
comment where it applies, and click to type. LibreCanon must match that minute before its own
advantage can be seen, then show the advantage at once. Proposals that formally collide are
uncommon, so the advantage shown is not conflict handling. It is two things a shared document
cannot do: every comment is filed under the proposal it is about, and a reader can see the text
with this change and that one made but not a third.

- **Land on the document.** Opening a set lands on its adopted text, not on the proposal list (§8).
- **Every change is already in the text** (#180). Each open proposal is drawn
  where it changes the adopted text, with a note beside the passage saying whose it is (§8 Text).
- **A sentence is changed by typing on it** (#180). A member clicks the sentence,
  types, and presses **Propose**; no editor screen, title or form comes first (§9).
- **What-if in place.** Any change can be hidden, or shown alone, from its note, each with one
  click, and the text reads as it would with exactly those made. Where changes collide, the passage
  shows each version (#106); this is the exception, not the pitch.
- **Comments are organized by proposal.** A note links to its proposal's comments, apart from the
  comments on every other proposal.
- **Any passage takes a comment** (§9 Highlight to edit).
- **Two actions first, the rest one step behind.** A member always sees Comment and one way to
  change the wording; every other action stays reachable under **More** (§9 Highlight to edit).
- **No new engine work.** These reuse the merge, the selection and the redline. Proposals stays
  the index and Combined the full what-if workspace.

Not goals: live co-typing or cursors (a proposal is one person's wording, and keeping proposals
apart is the point), and threaded replies (#114).

**First-minute test** (#180). On the public fixture, a chair who never opens
help goes from the landing page to Article XI by the contents list, opens #4.0's note, presses
**Change the wording**, changes one word and presses **Record as agreed wording**. One write is
sent, and the page says the proposal now reads as the committee agreed. A Playwright spec holds
this (§13).

**Stop rule.** The simulated comparison is repeated against an actual shared document
holding the same proposals, scored by task. If LibreCanon still loses on reading the text with some
changes made and others not, and on finding what was said about one proposal, narrow the product to a
chair's tool that takes proposals in from the committee's document (#119).

## 2. Decisions already made

| Decision | Choice |
|---|---|
| Storage | Cloudflare D1 (SQLite on Workers Free) is the sole runtime datastore for an instance (the updater Worker keeps its own records in one Workers KV namespace, §15): twenty-eight `STRICT` tables holding settings, sets, adopted documents and their earlier base texts, member fingerprints and roles, the sign-in list's lease and out-of-step marker, proposals, immutable numbered revisions, comments, private passage ideas and suggestions, each member's private ranking of proposals, the item now before a set's meeting, minority-report declarations and signatures, status/decision events, report rationales supplied after the vote, published editions, and the optional machine review's settings, latest results and hourly counts, plus the derived stored snapshot and the updater's two operational tables (§7, §10, §15, §20). A single Cloudflare Worker (`app/worker`) serves static assets and `/api/*`. |
| Distribution | One open-source engine repo (`LPOregon/librecanon`) publishes versioned releases; each organization runs its own Cloudflare Worker + D1 database + Cloudflare Access policy (§15). Nothing is LPO-specific in the engine. |
| Proposal = | One `proposals` row + append-only immutable `proposal_revisions` rows (`rev = 1, 2, …`), each storing `changes_json` across one or more documents (§5). |
| Amendment to a proposal | Proposal whose `parent_id` is the parent proposal's id (first level), then amendments to it (second level). The app supports two levels; the Worker refuses a third (§5). |
| Hosting | Cloudflare (one Worker serving static assets and `/api/*` against D1) behind Cloudflare Access (private by default; a public committee can open it). |
| Viewers | On `public` or `redacted` instances, no sign-in needed; `GET /api/snapshot` is served from Cloudflare's edge cache (`caches.default`) with one D1 row read between writes (§7). A `private` instance requires Cloudflare Access sign-in and current D1 membership (`Cache-Control: private, no-store`, §7, §10, §15). |
| Committee members | Sign in exclusively through Cloudflare Access with an emailed code; the Worker validates the Access JWT, checks D1 `members` / `member_roles`, and executes atomic D1 transactions with their attested name (§10). |
| Admin | Flagged in the D1 `members` table (`admin = 1`, §10). Imports adopted text, changes set configuration, seeds proposals, starts a new term, and exports or restores portable `.json.gz` backups (`librecanon-backup`) through `Admin` (§10, §11, §15). |
| Discussion | In the app: comments are stored in D1 `comments` with the member's attested roster name and optional verbatim quote (§9, §10). |
| Committee lifetime | One committee per convention cycle. The organization sets its dates. A term can span 18 months and ends through New term (§11). |
| Procedure model | Committee-directed drafting and decision recording (§1). Robert's Rules defaults shown as optional background where the organization configured none (§5). |
| Text format | Markdown, one sentence per line (§4). |
| Merge | Three-way merge with same-sentence composition in the browser and Worker (§6). |
| Merge implementation | `app/core/merge/` (TypeScript), the only one. `fixtures/<set>/combos.json` and `rebase.json` are golden files it wrote; a test fails on any difference (§13). |
| Stack | Vite, Svelte 5, TypeScript, Vitest. Hash routing. No component library. |
| Slow devices | Design quality comes first; the first load targets about 150 KB gzipped JS, and the shell always paints immediately (below). |

### Slow devices and design quality

Viewers may be on old devices with spotty connections, and the application must be of award-winning quality.
Design for the people using the app. Where the two conflict, design quality comes first and the slow-device
concessions give way: self-hosted webfonts and designed motion are allowed (§8).

What does not give way:

- the shell paints before the snapshot or any font arrives;
- text is readable in a fallback font at once (`font-display: swap`, no layout shift);
- no third-party UI asset request is made (§10).

**Budgets.** The target is about 150 KB gzipped JS on first load. It is a target, not a veto: a modern UI that
costs more is acceptable if the shell still paints immediately and the app stays usable on Slow 4G. Judge each
addition on that test. Fonts and CSS do not count against the JS target; fonts have their own budget of
200 KB woff2.

**Loading.** The snapshot is fetched once and shown before any other request. The shell loads the chosen
screen after the snapshot, and Help content when it is opened. An open passage editor, and Admin while nothing
is being saved, no backup was taken there and no changed text is being brought in (§19), then re-read the
snapshot every 10 seconds, less often once the record has been quiet (§9 Shared
revisions, cost in #55).

**Measuring.** Measure with `vite build --manifest` on every release and record the shell and cold screen
totals, counting each JS chunk once per load. The totals of 2027-01-01, where a screen's figure includes
the shell and the screen's static JS dependencies:

| Cold load | JS raw | JS gzipped |
|---|---|---|
| Shell | 426.03 KB | 149.16 KB |
| Text | 930.63 KB | 319.05 KB |
| Proposals | 806.97 KB | 278.08 KB |
| Proposal detail (the largest) | 956.78 KB | 327.77 KB |

The shell's CSS is 60.14 KB raw, 12.71 KB gzipped, and the woff2 fonts total 150.12 KB. The screens over the
target are accepted under the test above: the shell paints before the snapshot, and on Slow 4G Proposals loads
without a layout shift and responds to a search.

## 3. Repo layout

This section describes the **engine** repository (`LPOregon/librecanon`), which holds the software,
D1 schema, tools, documentation and reference fixtures (fictional and public test fixtures). Active
work is tracked in GitHub Issues on `LPOregon/librecanon`. §15 describes how an organization runs an
instance on Cloudflare.

```
SPEC.md                         this file
texts/<set>/<file>.md           reference adopted text (base) of each document in the set, one file
                                per `documents:` entry of config.yml
texts/<set>/config.yml          set metadata, current cycle, `documents:` with each one's rules
docs/help/                      the help pages (§18)
docs/publishing.md              publishing a committee report, for chairs
docs/design/DESIGN.md           governs visual design (§8)
seed/birthday-party-2027.yml    a fictional party's proposals as exact edits (test fixture)
seed/lp-national-2026-test.yml  LP national multi-document test seed (§17)
seed/lprc-test.yml              LPRC Platform test seed: invented edits to a long Plank document (§17)
fixtures/<set>/                 generated by `npm run fixtures`, never by hand: <doc>/<id>.md (each proposal's full text of
                                each document), combos.json (golden merges per document), seed-import.json (golden seed
                                import), and rebase.json + rebase/ where the seed has `rebases:`
fixtures/structural-numbering.json  numbering cases shared by the unit and end-to-end tests
fixtures/backup-v0.11.0*        two backups written by v0.11.0's own export, which every later release must restore (§15, Format versions); never
                                made again
fixtures/pdf/                   two fictional PDFs and the HTML each was printed from (`node e2e/pdf.ts`), for Set up from a PDF (§15)
fixtures/lived-in.sql           a lived-in database for the invariant crawl (`e2e:lived-in`, §13), the hosted sample and the marketing page's pictures (§13)
fixtures/larkspur-closed-2028.sql  a second lived-in database, for the crawl only (`CRAWL_STATE=larkspur-closed-2028`, §13): two documents, a text adopted mid-year, a closed year, a time zone
tools/bylaws2md.py              PDF text -> Markdown importer (pdftotext -layout input)
tools/check_release.py          refuses a release folder whose page and Worker versions differ (§15)
tools/lived_in_backup.py        puts the lived-in fixture's set into an Admin backup: a test instance's baseline to restore
tools/throwaway.sh              sets up, updates and restore-tests the operator's second test instance (§15 Dev/test instance)
tools/sandbox-unchanged.sh      tells CI and the deploy whether a push leaves the sandbox as it is
tools/test_*.py                 the tests of the importer and the release check
app/worker/fixture.gen.ts       writes the static data/snapshot.json fixture through the real Worker (offline/tests)
app/worker/sample.gen.ts        writes the hosted sample's data from fixtures/lived-in.sql through the real Worker (§13 Hosted sample)
app/worker/fixtures.gen.ts      `npm run fixtures`: writes the golden merge, rebase and seed-import fixtures from the TypeScript
app/                            the Vite + Svelte 5 app and its npm scripts
app/src/                        the Svelte screens, components, state and styles
app/core/                       framework-free TypeScript; `core/merge/` is the only merge (§6)
app/design.html                 the rendered design reference (§8)
app/setup/                      the `librecanon` command (npm package; `setup`, `access`, `check`, `deploy`): Cloudflare REST client, one module per part (§15 Instance setup)
app/e2e/                        Playwright end-to-end tests (e2e/backend/: the real Worker + D1 behind a stub Access)
app/worker/                     the Cloudflare Worker serving static assets and `/api/*` against D1 (§10)
app/worker/schema.sql           the Cloudflare D1 SQLite schema (§7, §10)
app/worker/steps/               additive database steps an update applies itself (`NNNN-<name>.sql`) and `base.sql`, the frozen
                                schema they start from (§15 Engine updates)
app/updater/                    the updater Worker setup installs beside an instance's site (§15 Engine updates): policy, run, Cloudflare API calls
app/site/                       the marketing page; `npm run sample` builds the read-only sample beside it (§13 Hosted sample)
app/scripts/                    build helpers: the engine version and date, the release folder (`release.mjs`)
.github/workflows/ci.yml        the checks of §13
.github/workflows/deploy.yml    build (with typecheck) + sandbox deploy after CI (§15)
.github/workflows/release.yml   a tagged release: the feed and the npm package, behind the `release` environment (§15)
.github/workflows/pages.yml     publishes the marketing page and the sample to GitHub Pages (§13)
```

In a deployed instance, the D1 `documents` table holds the **currently adopted** text of each
document (`text` and its SHA-256 `sha`), changing only when an admin imports the organization's
adopted text at setup or when starting a new term after a convention (§19). The `texts/` files in
this repository are the canonical seed inputs and test fixtures.

## 4. Text conventions

A document file (`texts/<set>/<file>.md`, as listed in `config.yml`):

```
---
title: The Birthday Party Bylaws
source: <url of signed PDF>
adopted: 2025-04-12 (Annual Convention, Port Hamlet)
---

# The Birthday Party Bylaws

## Article VII – Executive Committee

### Sec. 5. Meetings

Regular meetings of the Executive Committee are held ...
The Chair or any three members of the Executive Committee may call ...
```

- `##` = article, `###` = section (`Sec. N.` plus title when the source has one).
- Body: **one sentence per line**; blank line between paragraphs and between list items.
  Markdown renders consecutive lines as one paragraph, so display is unaffected, but merges
  and diffs work per sentence.
- Every stored text ends in a newline: an import, a seed and a save add a missing one, since wording written on
  a text is compared with it by hash. A proposal, an edit and agreed wording lose blank lines at the end of the
  document, unless the text they are written on ends in one.
- **Blank lines:** never two in a row, and none at the start of a document. Save normalizes
  them (§9); the seed import and the set import reject a base or proposal text that breaks the rule, so a
  merge is only ever given valid texts.
- List items like `(a) ...` are one per line.
- Abbreviation periods (`Sec.`, `Art.`, `v.`, `U.S.`, `Comm.`) do not end a sentence. The
  sentence splitter in `tools/bylaws2md.py` (`split_sentences`) is the rule; `app/core/edit/split.ts`
  is its TypeScript port.
- Location of a line = nearest preceding `##` and `###` headings. §6 (Articles touched) says which
  articles and sections a proposal touches.
- **Documents.** A set always lists its documents in `texts/<set>/config.yml` (and in D1 `sets` /
  `documents`) under `documents:`; a set with one document lists one. Each entry has `id` (stable:
  used in fixture paths, URLs and the snapshot), `file` (relative to the set folder on import),
  `title`, and optionally `kind`, `structure`, `amendment_rules` and `default_rule` (§15).
  A single proposal revision may change any of them in its `changes_json` array, because a body may
  amend several documents together: in the LP national 2026 Bylaws Committee Report, Proposal 4 and
  Proposal 8 each amend Article 15 of the Bylaws and Rule 8 of the Convention Special Rules, and the
  national test seed encodes both.
  Line numbers, edits, merges, redlines, conflicts and citations ("Rule 8 Section 2") are all **per
  document**; a selection's status is the worst across its documents. A seed edit names its document
  with `doc:` (optional when the set has one).
- **Blanks** (RONR "filling blanks"): `[[name]]` in proposal text, e.g. `no fewer than
  [[X]] registered members`. Candidate values live in the proposal metadata (§5). Blank definitions
  and interactive candidate choices are always scoped per `(proposalId, blankName)` (in the URL as
  `blank.<proposalId>.<blankName>=<value>`), never flattened globally across proposals, so two
  proposals that both define `[[X]]` never collide. An unfilled blank reads as its label in square
  brackets, or "[to be chosen]" when it has none; its name and the `[[…]]` marker are never shown to a
  reader. The Combined view lets the viewer pick a candidate (part of the selection state). The merge
  treats `[[X]]` as ordinary text; substitution happens at render time (§6).

**Members never have to know this.** On save, the app re-splits edited paragraphs into
sentence lines with the same splitter (§9).

**Importing another document set:** `pdftotext -layout file.pdf raw.txt`, then
`tools/bylaws2md.py raw.txt --title ... --source ... --adopted ...`, then compare word counts
against the raw text (`wc -w`, or Admin's import, which reports source and built word counts, §15).
Expect to tune the importer's regexes per organization; never hand-edit without re-running the comparison.

A source with no Article heading but numbered `1. Title` / `1.1 Title` lines, each a paragraph by itself, is
decimal: they become `## 1. Title` / `### 1.1 Title` on the browser import's rules (§15), and everything
before the first is kept as text except one line equal to `--title`.

## 5. Proposals and amendments

### Amendment levels

A proposal is based on adopted text. **Amend** on a proposal makes an amendment (`parent_id` = the proposal;
first level, also called primary); an amendment to an amendment is the second level (secondary). Two levels is
a product limit, not a procedural rule: the Worker refuses a third (`400 third-degree`), Amend is not offered
on a second-level amendment, and the editor says why. Nor is it offered on an amendment while anything it
amends is not open. Deeper changes go through **Record as agreed wording** (below, §1).

Any number of amendments to the same wording may be under consideration at once. An informal suggestion
becomes a formal amendment only if a member chooses that action. An amendment is any set of edits to the
proposal's wording; the forms of amendment (insert, strike out, substitute) are not enforced, and what goes to
the convention is the full proposed change. To take part of one separately, record agreed wording and file the
rest as its own proposal, or offer an amendment striking the disputed part. Alternatives (#4.0 / #4.1,
#5 / #5-alt) and blanks with candidate values (#4.1's X) are separate mechanisms and do not count as levels.
The app has no seconding and no limit on debate or on how often a member speaks.

Passage suggestions and committee-reported consensus use §1. For external ballots, report-placement votes and
clerical corrections, the prompts describe the question the committee actually decided.

**Robert's Rules.** Most committees adopt RONR and use it loosely; the app follows that practice, and RONR is
background, not a requirement. A proposal is a main motion at convention, the two levels are primary and
secondary amendments (12:12), alternatives are substitutes considered in the order the chair arranges (57:6),
and blanks with candidates are filling blanks (12:92–113). Its committee informalities (no second, 49:21
applied by 50:25) match the app. Where the book asks more (one amendment pending at a time, 12:13; a separate
vote on demand, 12:15), a committee that follows the book closely applies it itself.

### Proposal and revision records

Proposals and their revisions live in two D1 tables (`proposals` and `proposal_revisions`, §7, §10):

- Each proposal has a permanent `(set_id, id)` primary key for its cycle and a monotonic integer `number`
  (`UNIQUE` across the instance) used for compact API routes (`/api/proposal/<number>/*`).
- A single proposal may coordinate several passages within one document or across multiple documents in the
  set (§9); it has one working id, title, explanation and committee decision, not one of each per passage.
- Base: the set's adopted `documents` (`parent_id IS NULL`) for a proposal, or the parent proposal (`parent_id
  = <parent id>`) for an amendment.
- **Proposal ids are working letters.** The Worker assigns a new proposal the next unused letter of its set
  and cycle (`A` … `Z`, `AA`, `AB`, …) atomically inside the SQL transaction. The letter is permanent: never
  edited, never reused after a withdrawal, never renumbered, and it carries no meaning. Relationships live in
  metadata (`alternatives`, `parent_id`), not in the id. Letters restart each cycle; a carried-forward
  proposal gets a new letter and its `origin` records the old one ("C, 2027"). A **report number** identifies
  an item in a report; its position in the committee's chosen order can change between editions, so the
  working id is retained alongside both (§17).
- **Location is a label, not part of the id.** Wherever an id is shown, the sections or planks the proposal
  touches are shown beside it ("C · Art. VII §5", "C · Art. VII §2–3"), computed from its text, so the label
  stays true when the proposal changes (§8). A section-based id was rejected: about a third of the test
  proposals touch several sections or documents or add a new one, and an id that names a section goes stale
  when the text changes.
- **Imported ids are kept.** Ids are free-form strings, so proposals seeded from an existing document keep the
  ids the committee knows (the fixture set: `1a`, `4.2`, `5-alt`).
- Amendment ids: `<parent id>.a<n>`, e.g. `C.a1`, `C.a1.a1`, `5-alt.a1`, assigned atomically the same way (not
  editable).
- **Immutable revision log (`proposal_revisions`).** Every creation, edit, rebase, fold or seed, and every
  other act named under `reason` below, appends a new row `(set_id, proposal_id, rev)` with `rev = 1, 2, …`
  and advances `proposals.current_rev`. Past revision rows are never updated in place. Each revision row
  stores:
  - `editor_fingerprint` (server-side only) and `editor_name` (attested from the member's sign-in, or `'Seed
    import'` on seeded proposals, §10);
  - `reason`: `'create'`, `'edit'`, `'file'`, `'rebase'`, `'fold'`, `'seed'`, `'agree'` (wording the chair
    recorded as agreed), `'relate'` (the chair changed only `alternatives_json`), `'title'` (the chair
    changed only the title), or `'condition'` (the chair changed only the Depends on line of a decided one).
    The list is `REVISION_REASONS` (`core/revisions.ts`; §7, Closed lists);
  - `title`, `sections_json` (array of `{ heading, text }`), `blanks_json` (map of blank name → `{ label,
    candidates }`), `alternatives_json` (symmetric array of proposal ids), optional `condition_text` (one
    line, displayed, never evaluated), optional `origin_text` (carried-over origin, §17), and optional
    `report_number`. A minority-report declaration is not a wording change, so it lives in `minority_reports`,
    not in a revision;
  - `changes_json`: array of `{ docId, baseSha, text }` across **one or more documents** in the set, where
    `baseSha` is the SHA-256 hex of the base document text (or parent revision text for an amendment) against
    which that revision was written.

`config.yml` (stored in `sets.config_json`) lists the set's explanation headings in `template: [{ heading,
role?, required? }]`; `role` is `rationale`, `proviso` or `notes`, so the report export can find the proviso
(the effective date) whatever the instance calls it. The editor offers the headings in order. A heading
outside the template is kept as written. The fixture set's template is Justification (rationale, required),
Problems, Notes (notes); the national committee's is Problem, Solution, Benefit, Proviso (proviso).

Required headings, from which amendments are exempt:

- During drafting, missing ones are flagged while save and filing remain available.
- A new top-level proposal filed with one still empty asks once first ("Add reasons" goes to the field; "File
  anyway" files it as it is). Typing a reason withdraws the question. An edit of an existing proposal keeps
  the passive hint.
- Reports lists missing headings on included top-level proposals. Publication requires an exact heading match
  with nonblank text.

**Rationales after passage.** The report explanation for one heading the template designates `role: rationale`
may be supplied after the vote, on a top-level proposal whose standing decision puts it in the package.

- **Who.** The Worker accepts a submission from anyone with a role in the set, an alternate or non-voting
  member included: a draft is a volunteer's text the chair reviews, not a vote, so it needs no seat's
  authority (planned #64 seats alternates for votes only). The page offers the box only to the chair and the
  proposal's author; on a redacted instance, where the author is not shown, every member who may propose is
  offered it. The set's chair accepts or declines.
- **Submit:** `POST /api/proposal/<n>/rationale {set, decision, revision, heading, expected, text}`. The
  submission is bound to the standing decision (`status_events.id`), the revision that decision voted, the
  exact heading, and the acceptance it would replace (`expected`, 0 for none). Its text (at most 10,000
  characters, a body section's limit) never changes. A person's new submission for the same decision and
  heading replaces their own one still waiting, so accepting the replaced one is `404`.
- **Accept:** `POST /api/proposal/<n>/rationale/accept {set, id, decision, revision}` accepts one as written;
  it takes no text and no authorship from the client.
- **Decline:** `POST /api/proposal/<n>/rationale/decline {set, id, decision, revision}`, the set's chair only: the
  text is not for the Report. No reason is asked and there is no undo. Its writer is told under **Waiting for
  you** and may send another, which removes the declined one. A decline takes the same checks as an acceptance
  (`409 already-declined` beside its refusals) and changes nothing in the snapshot.
- **Guards.** All three writes recheck the role, an open proposal, the same decision standing (no event since
  other than a placement vote, a count correction or an assignment), the same set configuration and the same
  latest acceptance inside the guarded batch, so exactly one of two competing acceptances wins, as does one of an
  acceptance and a decline, and a stale request writes nothing. Refusals: `409 stale-decision`,
  `stale-voted-revision`, `stale-rationale`, `already-accepted`, `not-recommended`; `not-rationale` for a heading
  the template does not designate; `400` for an amendment; `409 minority-report` for a declared minority report,
  which keeps the words its signers signed.
- **State.** A submission is pending, accepted, declined, superseded or stale. Declined is what the chair stored;
  the others are worked out from its binding against what stands now, never stored. A reconsideration and a new
  decision need a new submission and acceptance even for the same words.
- **In the Report.** The Report, its required-heading check, the interim record and a frozen edition all use
  one projection (`reportBody`): the voted sections, with the latest acceptance bound to the standing decision
  and its revision replacing that heading's text, or inserted in template order when the revision has none. An
  acceptance whose heading the template no longer designates does not apply, and the check then reports the
  heading. The voted revision, its blanks, condition, proviso and operative text never change here; they use
  the wording decision path. The Report, its editions and the interim record print "Explanation accepted after
  the vote by <name>, <date>." under the heading it fills; `redacted` hides the name.
- **Privacy.** Pending, declined and superseded submissions, and every submitter's and decliner's identity are
  committee-only: they are read through `GET /api/report-rationales?set=&number=` (any current role in the set,
  every visibility, `private, no-store`, no fingerprint), never the snapshot, an edition or a download (§20). The
  snapshot carries only the acceptances the Report uses, with the acceptor's name and time; a replaced acceptance,
  one for a reconsidered decision and one on a proposal later declared a minority report leave the public record.
  Once a proposal is declared a minority report, the committee read offers none of submit, accept and decline and
  lists its acceptances as no longer in the Report; editions already published keep their own copy.

### Status and committee decisions

Proposals and amendments share one status mechanism. The set's configuration lists the vocabulary (the fixture
set's, `texts/birthday-party/config.yml`):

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

- `applies_to`: a proposal has `parent_id IS NULL`, an amendment has `parent_id IS NOT NULL`.
- Flags, each optional: `default` (the status a new item starts in, and a reopened decision goes back to; one
  per kind, and never `decided`, `in_package` or `enables_fold`: nothing is settled there), `in_package` (initial
  package placement for Select recommended and the Notice, subject to a later placement vote, below),
  `carry_forward` (New term offers to carry these into the next cycle, §19) and `enables_fold` (an amendment
  in it can be folded into its proposal, below).
- An `id` is lowercase letters, digits and hyphens, unique in the list. `proposals.status_id` stores the
  current status derived under the decision and reconsideration rules below, not blindly the last raw event.
- Proposal statuses record the committee's stage. What the convention adopted is the text the organization
  publishes (§19); a config may add outcome statuses ("adopted at convention", "failed", "not reached") for
  the record. Carry-forward sets `ratify` on a first-passage item (§19); it is not the kind's `default`.
- `roles` on a status definition names who may record it (§10). Without `roles`, only the `chair` may; `roles:
  [member, chair]` opens a status to members. The Worker refuses a status the role may not record (`403
  forbidden`), and the page offers no result and no **Set status** to someone who may record none of the
  statuses, or only the one the proposal already has. Someone who is not the chair and whose role a deciding
  status names sees only the outcome buttons, and only while the vote is open; an amendment they record as
  adopted waits for the chair to fold it. Planned (#64): explicitly delegated transcription of external
  decisions in a set (§10).
- **Decision meaning is explicit:** `decided: true` means the status records a substantive committee decision;
  absent or false means an ordinary workflow status. A decision's wording binding, outcome presentation and
  decision lock follow `decided`, never `roles` (which controls only who may record it) and never the package
  and fold flags. A chair-only administrative status is not a decision unless marked. An ordinary status
  change cannot clear a decision lock or replace its outcome; that takes the authorized reconsideration path.
- **Three kinds of status, by what they do,** which is also how they are drawn (§8, DESIGN.md §3): undecided,
  decided and in the report, or decided and outside the report. For a decided proposal, use effective package
  placement (`in_package`, then any carried placement vote, below); for a decided amendment, use
  `enables_fold`. A proposal the committee does not recommend is settled, not condemned: it is drawn quietly,
  and it leaves the report's main body for the appendix (§18). Labels stay the organization's own ("Adopted",
  "Approved" and "Passed" are all in use for the same thing).

#### Status events

Recording a status or procedural event appends a row to the D1 `status_events` table. It holds:

- `event_kind`: `'status'`, `'consider'`, `'return_to_drafting'`, `'agree'`, `'withdraw'`, `'restore'`,
  `'fold'`, `'cycle-closed'`, `'placement'`, `'correction'`, `'held-over'`, `'hold-undone'`, `'assigned'`,
  `'outcome'` (an outcome added or put right after the close, §19: `target_event_id` is the close, `note` the
  outcome) or `'goes-with'` (what the proposal goes with changed, Relationships below: `note` says with whom it is now). The list is `EVENT_KINDS` (`core/deriveState.ts`; §7, Closed lists);
- `recorder_fingerprint` (server-side), attested `recorder_name`, `recorded_date`, `status_id`, optional
  `note` and `ballot`;
- `tally_json` (`{ yes, no, abstain }`), `roll_json` (array of `{ member, vote }` where `vote` is `yes | no |
  abstain | absent`), `without_objection`, `consensus`, `as_amended`;
- `reconsiders_event_id` (foreign key to the reconsidered `status_events.id`, serialized in `Snapshot` as
  `Recorded.reconsiders`: the stringified target event id or `recorded_date` label), `bound_rev`, and
  `from_rev` (on `agree` only: the revision the agreed wording replaced).

The rows in order produce these histories:

| History | Event kinds |
|---|---|
| `statusHistory` | `status` |
| `considerationHistory` | `consider` begins, `agree` records agreed wording, `return_to_drafting` releases. The row's `note` is a release's `authorization`, an agreement's note, or a consideration's note (required when it reopens a decided level above) |
| `stateHistory` | `withdraw`, `restore`, `fold`, `cycle-closed`, `assigned`, `outcome`, `goes-with`, `held-over` (`held_to` as `to`) and `hold-undone` (`target_event_id`, the hold it takes back, as `undoes`) |
| `placementHistory` | `placement`, with `target_event_id` the decision it concerns, `placement`, `carried` and `question` |
| each entry's `corrections` | `correction`, attached to the event `target_event_id` names; `note` is the reason and `ballot` the source |

The latest valid transition sets `proposals.status_id` and `proposals.lock_state` (`'draft'`, `'considering'`,
or `'decided'`), subject to the decision and reconsideration rules here. Placement votes and corrections
change no status or lock. A later ordinary entry cannot supersede an unreconsidered substantive outcome or its
lock; that decision stays separately in history and outcome presentation. An authorized `reconsiders` record
returns the item to its kind's default and releases the decision lock. Routine status records may omit
optional fields; new substantive decisions also require the exact-wording binding below.

**Provenance of status events.** Status and consideration records exist only in `status_events`, written
exclusively by the Worker after verifying the caller's Cloudflare Access JWT and role for the set in D1 (§10).

#### Decisions, votes and counts

- **A decision is the committee's, and is shown that way** (from RONR and the national LP committees'
  practice, §17 "Practice this follows"). A result is recorded with one button per outcome, named by the set's
  own label ("Recommended"), once the vote is open (below), and never through **Set status**: the chair or
  recorder writes down what the committee voted, they do not decide it. Wherever a decided status is shown
  with room for it (the proposal page, the reports, a list row at wide widths), it carries its outcome the way
  committee reports print it, with the count in words so nobody has to remember which number is which:
  "Recommended 9 yes, 3 no, 1 abstain · 3 Mar 2026", "Recommended without objection", "Recommended as amended
  11 yes, 2 no, 0 abstain". One formatter (`tallyWords`, `core/decision.ts`) writes every count: the chip, the
  stage card, reports, editions and the New term list. A corrected count adds "· count corrected". A placement
  is words in the same chip, "· if time permits" (still gold) or "· removed from report" (quiet, not gold), so
  colour is never the only signal (DESIGN.md §3).
- **A decision says how it was decided.** The app preselects no manner: each is its own button, so the record
  holds how the committee actually decided. A `decided` status needs one of:
  - `consensus: true`, a consensus the chair reports, printed "by consensus": the committee's own account of
    how it decided, not a count and not formal consent. It excludes `tally`, `roll` and `without_objection`
    (`400`; a CHECK, and the restore check), and never travels on a consideration, release or reconsideration;
  - `withoutObjection: true`, unanimous consent, which excludes `tally` and `roll` (the Worker refuses both
    together, `400`; a CHECK, and the restore check);
  - a `tally` (yes, no and abstain as whole numbers) or a `roll`.

  With none of these the Worker answers `400 manner-required`, after the role check, so a person who may not
  record it is told `403`. A vote with no votes cast is not a vote: a count of all zeros, or a roll in which
  every member is `absent` (the roll's own count wins over a tally sent with it), is refused the same way. A
  count of only abstentions is accepted, and the recorder states the outcome. Seed and restore write what the
  file holds and are not held to this need for a manner and a vote cast (an admin's import, §7).
- **As amended.** The Worker sets `as_amended` when the proposal has folded amendments at the time of the
  decision; the app does not ask. It reads "as amended" after the status's name. Where the status is decided,
  applies to proposals and is not `in_package`, it reads "<status name>, with its amendments" (and "· with its
  amendments" after a count), since "Cut as amended" reads as a kind of cut; the status's configuration
  decides this, never its id. A frozen edition keeps no status definitions, so it marks such an entry
  `keptOut`.
- **Roll call.** A decision may carry how each member voted (`roll`). The app offers one on a placement vote
  but not on a decision, where it would be a second form in a margin note; the Worker accepts it on both, and
  the history and reports print it. The names come from the set's roster in D1 `members` / `member_roles`
  (§10), its `member` and `chair` rows; the Worker refuses a name that is not on it (`400 unknown-member`).
  The tally is computed from the roll (`absent` counts toward none of the three) and a stored `tally` that
  disagrees is ignored. The roll is what the recorder entered, not each member's own act; the app runs no
  ballot. In-app ballots, one vote per signed-in member, are a later version (§17). Planned (#64): a
  recorder-entered roll extends to a seated alternate under the set's rules (§10). Until then a committee may
  record the sourced aggregate.
- **Dates.** Only a result asks for its date, today by default (in a meeting it does not ask: the date is
  today). Opening, closing, holding over, reopening, correcting and folding are dated the day they are
  recorded. **The day is the instance's (#219):** its
  `timeZone` (§15) decides every "today", every date written on a record, and every bare date made from a
  time, the same for every reader. Where none is set, or the browser does not know it, each reader's own day
  counts. A time of day, and the date beside it, stay on the reader's own clock. Dates already recorded do not
  change with the setting. Every write that records a date sends that day as `date`, so an evening in a western
  time zone does not date the record a day ahead; an absent `date` falls back to the Worker's UTC day. In the
  app the day has one source, `today()` in `core/format.ts`, and a page left open turns over by itself.
  The step refuses a date before 2000-01-01 or after today before sending it. The Worker
  refuses any date outside 2000-01-01 to a day past its own UTC day as `400 bad-date`, on which the app says
  that this device's clock may be ahead. A refused form keeps what was typed.
- **Voting and quorum guidance.** Committee recommendation requirements, committee quorum and convention
  adoption requirements are separate, explicitly labelled rules. Each states its denominator and
  governing-rule basis, in plain language. The organization's own rule, configured for it and for the
  particular body/set with its `basis`, wins. **Where none is configured, New term shows the parliamentary
  authority's default, labelled as that default and never as the organization's rule** ("Robert's Rules
  default, if your bylaws adopt it", §15). The RONR defaults live in `core/decision.ts` with their paragraph
  numbers in a comment:
  - the committee quorum is a majority of its members unless the bylaws, the parent body or the motion that
    established the committee say otherwise (40:5, 50:21), the president, when ex officio, not being counted
    (50:16); business done without a quorum is null and void (40:6);
  - a committee recommendation is an ordinary motion decided by a majority vote, more than half the votes
    cast, abstentions and blanks not counted, a tie lost (44:1; the chair may vote, 44:12, 49:21(7));
  - adopting a bylaw amendment, with no rule in the bylaws, needs previous notice and a two-thirds vote, or a
    majority of the entire membership (57:1(1), 35:2(7)).

  A requirement RONR has no default for (a platform plank's adoption rule) reads "Unspecified". A tally does
  not establish attendance, eligibility or quorum, and an `alternate` or `nonvoting` person is not a member
  for these purposes (a vote cannot be transferred, 45:70). The recorder confirms the applicable rule and
  records the outcome reached outside the app: LibreCanon does not infer passage, reject a recorded outcome or
  certify quorum from counts alone. Document `amendment_rules` / `default_rule` describe convention adoption,
  not committee passage. Where the requirement depends on the action (for example, deleting a whole platform
  plank versus adding or amending one), article matching alone cannot select it: show the applicable
  alternatives and have the recorder confirm the rule, without building a parliamentary decision engine.
  Organization-specific values belong in configuration, not in engine code. A proposal's full record shows the
  configured recommendation rule in one line once its vote is open, and nothing when none is configured; the
  step itself shows no rule.
- **The tally is the vote on the question as put.** Record the motion and counts in their original direction:
  a yes to remove an item from the report supports removal. The recorder states whether that motion carried;
  the Worker never works it out from the count.
- **Placement votes** (`POST /api/proposal/<n>/placement`) move a recommended item within the report or out of
  it.
  - A placement vote records the question as put, the placement it proposed (`primary`, the main report;
    `reserve`, if time permits; `cut`, removed from the report), whether it carried, its manner (count, roll
    call, without objection or by consensus, as for a decision; the sheet preselects none), date, reference
    and note. It names the standing decision it concerns and is bound to that decision's revision. The
    original recommendation, bound wording and vote stay in history.
  - Only a top-level, open proposal whose standing decision has an `in_package` status can be placed (`409
    closed`, `409 not-decided`, `409 not-in-package`, `400` for an amendment): whether the committee
    recommends an item at all is a decision, changed by **Reopen** and a new decision.
  - The effective placement is that of the last carried placement vote on the standing decision, else the main
    report. A placement vote on a decision later reconsidered no longer applies, and a new recommendation
    starts in the main report. Select recommended, Combined's Load recommended proposals, the Report, the
    Notice, the interim record and published editions all use it.
  - A carried cut removes the item and its amendments from the package and Notice and leaves it under "Other
    proposals" for handover. A failed cut leaves its placement intact. A reserve recommendation stays in the
    package and Notice, labelled "If time permits", in its place in the report order.
  - The request names what the chair saw when the sheet opened: the standing decision (`decision`), the
    proposal's current revision (`expectedRev`) and the latest placement vote on that decision (`expected`). A
    decision reconsidered and recommended again on the same wording since is refused whole (`409
    stale-decision`), and the sheet drops that draft (a kept draft belongs to the decision it was opened on);
    a stale placement is `409 stale-placement`. After either refusal the app reads the record again.
- **Clerical corrections.** `POST /api/proposal/<n>/correction` appends a correction of a miscopied count or
  roll on a decision or a placement vote: the event it corrects, the corrected tally or roll (a roll's own
  count wins and is stored as its tally), a required reason and source, the date given, the recorder and the
  time.
  - It changes nothing else: never the outcome, manner, date or reference. A change in the committee's actual
    decision requires its own decision record. It is accepted in any state, since it changes no state.
  - A correction is always a count (`400 votes-required` when no vote is cast), and a consent or consensus
    record has no count to correct (`409 nothing-to-correct`).
  - When `yes > no` holds for the corrected count and not the one it replaces, or the reverse, the form warns
    that the correction leaves the decision (or the placement) as it is and sends it only on a press of
    **Correct the count anyway** (a decision's form offers **Reopen** there too); the Worker accepts it,
    reading no result from a count.
  - The latest correction's count is the record's count; the history keeps the original, whose row is never
    updated, and already published editions keep the count they published.
  - The request names the latest correction the chair saw (`expected`): a duplicate from two tabs, a double
    click or a lost response is refused whole (`409 stale-correction`), and an unchanged record is `409
    count-unchanged` (the same counts, and the same votes by member when a roll is sent; a tally equal to a
    roll's count is no change).
- **Who records them.** The set's chair alone records placement votes and corrections, as for consideration,
  reconsideration and agreed wording. Planned (#64): both extend to a designated secretary.
- **Where the vote happened.** Whether a vote outside a meeting (an email ballot, say) is valid is the
  organization's rule, not the app's; the app makes no claim about it. The `ballot` reference is a pointer to
  the record, not proof that the vote was authorized or valid. (Background: under RONR a committee acts at a
  meeting with a quorum unless its bylaws authorize otherwise, 9:30, 51:2.)
- **External question in progress (planned, #62).** At consideration, the exact question and revision will be
  identified. The recorder may supply its external ballot reference, sponsors and closing time with zone. Each
  outstanding question will be listed by working ID, title and reference. A plain-text notice and a stable
  link to the bound wording can be copied for an email thread, agenda or chat. The motion stays separate from
  any illustrative combined result. A returning reader will see the cited version and the recorded result when
  available. Existing sign-in and visibility checks apply. The committee conducts and closes its own ballot.
  Sponsor counts, time limits and vote eligibility come from its rules.

#### Exact wording, consideration and reconsideration

- **A decision binds exact wording.** Every new substantive decision (`decided: true`) or formal consideration
  (`event_kind = 'consider'`) on a proposal or amendment records `bound_rev = current_rev` on the
  `status_events` row, permanently binding that immutable `proposal_revisions` row (`rev`) and each affected
  document's `baseSha`. For a proposal the base is the adopted document's `sha`; for an amendment it is the
  parent's revision against which that amendment was decided.
  - The bound revision row also freezes the blank definitions (labels and candidate lists): under RONR §12,
    filling a blank before adoption amends the text as a new revision first, while an unfilled `[[blank]]`
    remains visibly unresolved (and carries its candidate list into the convention Notice), never silently
    filled from a reader's exploratory picks or a default.
  - Because `proposal_revisions` is append-only (and included in full in every portable Admin backup archive,
    §7, §11), the decision's exact wording remains readable after later edits, folds, rebases, withdrawals and
    term changes.
  - A later revision never transfers an earlier vote to new wording. The page distinguishes the wording
    attached to a decision from the proposal's current wording and lets members open it; a later
    committee-approved amendment has its own `bound_rev` decision, without rewriting the original vote.
  - This binding does not change when an author may edit or withdraw (**Drafting and formal consideration**,
    below).

  **Viewers read bound wording from the snapshot:** `/api/snapshot` resolves each binding from
  `proposal_revisions` at `bound_rev` and stores that revision's edits beside the decision or consideration
  entry (§7), so "View decided wording" works for every viewer, signed in or not, with no extra request. A
  binding whose edits equal the proposal's current edits stores the marker `"current"`, not a duplicate copy.
  A binding whose revision cannot be resolved is shown as "Exact wording unavailable", and a decision without
  a `bound_rev` (history imported or restored without one) as "Exact wording not recorded"; the reader never
  falls back to, or guesses from, the current revision.

  **The Proposal screen lists every revision since filing**, without gaps, on request, from `GET
  /api/proposal-wording?revisions=1&set=&number=` (the open read, §10, same visibility gate and edge cache, §7).
  Each row gives the stored revision number, what the revision changed (the wording, a restating on a newer
  text, the competing versions, the title, or the reasons and other details), its editor and its time; "View
  wording" opens the comparison with the revision before it where the wording changed. A row whose revision
  changed the title shows the title before it, whoever changed it; no other earlier value of the title, reasons
  or details is served. A revision has one number everywhere: in this list, in the history ("Vote opened ·
  revision N", "Decided on revision N"), on suggestions, in the reports, the hand-over and the editions.
  Revisions before filing are never listed; when the first listed number is above 1 the page says the earlier
  ones were the author's drafts. `redacted` shows every editor as "Committee member".
- **Drafting and formal consideration.** The author may freely revise or withdraw a circulating draft
  (`lock_state = 'draft'`); informal discussion alone does not freeze it. When a revision is formally put
  before the committee, in a meeting or by an external ballot, the chair chooses **Open the vote**
  (`event_kind = 'consider'`), setting `lock_state = 'considering'` and binding `bound_rev = current_rev` as
  above. Author Edit, Update and Withdraw are then absent in the UI, and the Worker refuses them (`409`). This
  applies to proposals and amendments independently: the lock keeps the wording the committee is weighing from
  moving under it.
  - Any number of amendments, at either level, may be under consideration at once, whether or not the wording
    they amend is; below a decided level this reopens that decision (**Reconsider**, below). Members may still
    propose amendments to the fixed wording; doing so does not unlock the parent.
  - A proposal or amendment is not decided while an amendment to it, at any level below, is under
    consideration (`409 amendment-pending`, checked inside the write's transaction): the amendment is written
    on that wording, and deciding or replacing it would strand the amendment. The author's own Edit is refused
    the same way when it changes the wording or the blanks; the title, explanation, condition and alternatives stay
    editable, the editor says so, and typing on the Text offers the author an amendment instead. A document
    sent as its base has it and a blank no text uses are not wording.
  - **Update to the current text** is not refused then: it carries the author's same change onto the new
    adopted text. A proposal that is behind is updated first, since an edit of it sends the wording on the new
    text; so is one an amendment is typed on, and the card says so. If the new adopted text touched the
    sentence the amendment changes, folding the amendment in later can answer `409 fold-conflict`; no text is
    lost. Once the proposal is on the new text, the app says which amendment no longer fits and does not offer
    to adopt or fold it (**The chair's step**, below).
  - An adopted amendment may be folded through the committee-authorized `/api/proposal/<n>/fold` path,
    preserving the earlier wording at its `bound_rev` and appending the resulting parent revision. While the
    parent's vote is open, the folded wording is the one being voted on from then on: suggestions and **Close
    the vote** bind it. Only a fold, agreed wording and competing versions write a revision then, so the
    wording being voted on is always the current revision; ordinary author edits and base updates cannot
    silently replace it.
- **Record as agreed wording** (`POST /api/proposal/<number>/agree`, `event_kind = 'agree'`) is what
  committees actually do. The chair previews wording against an item (typed, pasted, or a saved suggestion,
  §9) and, when the committee agrees, records it in one action: `{set, expectedRev, changes, blanks?, title?,
  note?, date?, suggestionId?}`. Only the set's chair can record the agreement, including on an item they
  authored; the handler checks the chair role before reading the proposal.
  - **What it writes.** A `proposal_revisions` row (`reason 'agree'`, the chair as editor) holding the agreed
    wording and blanks, with the explanation, alternatives and condition carried over, and the title too unless
    the chair sends one (an automatic title is written again; the title the form opened with does not undo one
    set since); and an `agree` event naming `from_rev` (the replaced revision) and `bound_rev` (the agreed one),
    the recorder, the date and the optional note. Blanks are taken as sent (none sent means none), and only the
    wording, the blanks and a sent title are validated.
  - **What it leaves.** Nothing is decided, voted or moved: the item keeps its number, parent, status and lock
    (`deriveState` ignores `agree`), and the prior wording stays in `considerationHistory`. On an item under
    consideration the agreed revision is the wording under consideration from then on (a later decision or
    **Close the vote** binds it).
  - **When.** It is allowed on any open, undecided item, a draft or one under consideration. Refusals: `404
    not-found`; `409` `closed`, `decided`, `stale-revision` (the revision confirmed is not the current one:
    another edit, agreement or a duplicate submission), `amendment-pending` (above), `amendment-adopted` (an
    adopted amendment waits to be folded in; fold it first), `text-unchanged` (a new title alone, without a
    note, is saved as the chair's change of title instead, also when only competing versions were related since
    the form opened; the same words on a text that has changed since are recorded: the committee keeps them over
    the change), `conflict` (a release or another change landed between the check and the commit and left the
    item eligible); and, for wording written on a base that has moved, `stale-base`, `parent-closed` or `400
    unknown-document`.
  - **Guards.** One batch re-checks the chair role, the proposal's state, lock and revision, that no status
    event has landed since, that no amendment at any level below is under consideration and no child amendment
    is adopted but unfolded, that a suggestion used is still open, and the base hashes, so a lost race writes
    nothing and is explained by a fresh check.
  - **With `suggestionId`** (`404`; `409 suggestion-reviewed`; `409 suggestion-wording-changed` when the
    wording does not touch its document), the committee-only suggestion is marked reviewed and applied in the
    same batch (it reads "Used in the wording <chair> recorded as revision N"); its id and author never reach
    an event, the snapshot, an edition or the interim record. Package proposals shown beside the wording for
    comparison are never part of the recorded `changes`.
  - The formal paths (**Close the vote**, a counted decision, without objection, Amend) are secondary: the
    project follows how small committees work, and RONR conformance is not a requirement.
- **Close the vote** (`event_kind = 'return_to_drafting'`) is a chair action before a substantive decision, not a
  unilateral procedural override. The chair records that the committee agreed to reopen the wording (`lock_state`
  returns from `'considering'` to `'draft'`) for revision or withdrawal, and how it agreed. The record identifies
  the wording being voted on (`bound_rev`, the current revision), who released it, when, and the non-empty
  authorization. The request names the event that opened the vote or last agreed its wording (`opening`); a vote
  closed and opened again since, or its wording agreed anew, is refused `409 not-considering`. Author editing is
  available again; placing revised wording before the committee freezes a new `bound_rev`. The earlier pending
  wording and release stay in `considerationHistory`, and the action never discards child amendments or decisions.
  Straight after a **Reopen**, its reason starts as the reopening's reason, to edit (the field shows all of it and
  opens with it selected, so typing replaces it); once the vote has been closed or a result recorded since, or the
  reopening was an Undo, it starts empty.
- **After a decision** (`lock_state = 'decided'`), the text remains locked against ordinary author Edit,
  Rebase and Withdraw (`409`), except that Update may restate the same change on a newer adopted text as a
  rebase revision (**Keeping proposals current**, below). Its vote cannot simply be closed: a change requires
  the appropriate committee-authorized amendment or reconsideration process, retaining the earlier decision.
- **Reconsider** (the button reads **Reopen**) is a `reconsiders` record, the chair's, with a note of how the
  committee agreed to reopen the decision; the app does not run that vote. It cancels the standing decision
  and puts the question before the committee again as it stood before the vote: the item returns to its kind's
  default status and to `lock_state = 'considering'`, on the same bound wording (the reconsidered decision's
  `bound_rev`; one restated since keeps its restated wording), open to debate, amendment and a new decision.
  - It is not a draft: the author still cannot edit or withdraw it, and **Close the vote** is how it is
    released. A new decision binds `current_rev` as any decision does.
  - It is for changing the decision itself. Removing an item from the report is a placement vote and fixing a
    transcribed count is a correction (above), neither of which reopens the wording.
  - A decision can be reconsidered at any time until the cycle closes (New term); publishing a Final edition
    does not stop it, and a later change goes out in a Supplement.
  - Reconsidering an amendment also reopens every decision that stands above it (its proposal, and a decided
    first-level amendment above a second-level one) in the same write, each as its own `reconsiders` record
    with the same note, recorder and date, because the wording those decisions bound changes with it. The
    Reopen form names them, and for each decision it reopens (its own included) lists what stops counting: a
    carried placement vote, accepted report explanations and open minority reports answering it
    (`droppedByReopening`, `core/decision.ts`).
  - Putting a new amendment under consideration while the wording it amends, at any level, is decided does the
    same in one step: the step says "Taking this up reopens #7, which is decided." above **Open the vote** and
    sends the note "To take up #7a." without asking for one, since the reason is always the same. The Worker
    requires the note (`409 parent-decided` without one) and puts it on the consideration and on each
    reopening.
  - Both requests name the decisions above that the step showed (`reopens`, event ids; absent is none), and
    the note authorizes exactly those: a decision above that appeared, was replaced or stopped standing since
    refuses the whole write (`409 reopen-changed`). The app then reads the record again and says what changed
    beside the step, which now names the decisions that stand; nothing is sent again until the chair presses
    once more. A failed read asks for a reload. Every level above, and the set's statuses, are checked again
    in the write's transaction.
  - A folded amendment is closed: its wording is part of the proposal's, so the committee reconsiders the
    proposal and changes the wording there.
  - Who may move or authorize these procedural acts, and by what vote, is the committee's business
    (background: RONR 37:35); the chair records what happened.

#### The chair's step and the meeting

What the chair records here is business conducted outside the app. The meeting bar walks the chair through the
agenda; it opens no ballot and counts no quorum, and it tells only the set's committee that a meeting is on
(**Members' line**, below). While one is on, a proposal page in the same browser says so to the chair and
links back to the text, where the bar is.

- **The chair's step.** What the chair can record next is one component, drawn in the proposal's note on Text,
  in each amendment's row inside that note, on the full record, and in the meeting's bar for its current item.
  It is in more than one place because a proposal with no edits in the open document, or an amendment to an
  amendment, would otherwise have nowhere to be decided. It shows the first of these that applies:
  1. **Decided:** **Correct the record** when the decision that stands has a count, **Fold in** when the item is
     an adopted amendment whose proposal is undecided and nothing keeps it from being folded, and **Reopen**, together at the far end of
     the row (never where **Open the vote** stood). What keeps it is said
     instead, naming the deepest amendment to settle: "Decide #7a.1 first…", "Withdraw #7a.1 first: #7a
     already has this wording.", "Fold #7a.1 in first…", "Reopen #7a first: #7a.1 is adopted and not yet part
     of its wording.", or "#7a is adopted but no longer fits #7 as #7 now reads. Reopen it first."
  2. **An amendment comes first:** "Decide #7a first: it changes this proposal." while an amendment is
     undecided and not held over (on an amendment, held over or not), or while any amendment below, at any
     depth, has its vote open; "Fold #7a in first: it is adopted and not yet part of this wording." The Worker
     refuses only part of this (`amendment-pending`, above); the step covers the rest. Where that amendment
     waits for one of its own, the step names the deepest.
  3. **Vote not open:** **Open the vote** and **Hold over**, with "Opening the vote freezes the wording until
     you record the result. Members see it here; nobody is emailed."
  4. **Vote open:** one button per outcome (the set's deciding statuses, `eligibleStatuses`), then **Hold
     over** and **Close the vote**.

  **An outcome opens a short form:** **Decided on**; **Decided at or by** (optional); for a result that turns
  a proposal down (never an amendment's), **Reason** (optional, at most 500 characters, printed in the interim
  report; offered in a meeting too); then **Without objection**, **By consensus**, or a count with **Record
  count**. Each of the three records at once. The date starts as today and the name empty. On the day a result
  was recorded for this set by the same person since the page was loaded, **Same as the last one: <manner>,
  <name>** fills the name and moves to that manner's button or the count; it copies no date, reason or number,
  is kept in memory only, and a meeting's bar neither shows nor changes it. A name is shown as typed,
  with "ballot" before it only when it is a bare number. Where a competing proposal is already in the package
  the form says so first and asks: **Record anyway** or **Open #W**. One that gives the shared sentences the
  same words is only named (“#Q makes the same change here.”). A form open while the chair's own agreed wording
  changes the text goes on (not where names are hidden: nothing there says whose agreement it was, so it stops
  once); any other change of wording stops it once.

  **A decision already made.** A result between meetings is recorded while the vote is open, so members have
  seen the frozen wording first. For one the committee reached before anyone opened the vote here, the chair
  has **Record the result** beside **Open the vote**: it shows the same results, with the date
  and name, and writes the same single status event and no vote opening. The Worker accepts a decided status
  on an item whose vote is not open; the app sends one only from here and in a meeting (below). Neither
  applies below a standing decision, where the Worker refuses it (`409 parent-decided`, checked again in the
  batch), because only **Open the vote** reopens that decision.

  **The proposal, straight after its amendment.** Taking an amendment up reopens a decided proposal, which then needs a result of
  its own: a yes to the amendment is not a yes to the proposal as amended. Outside a meeting, once an amendment's result is in (and,
  when it is adopted, it is folded), its full record draws the proposal's own step under the amendment's, when the proposal's
  decision was reopened and that step offers results (so nothing under the proposal is left to settle), whoever reopened it and why.
  It is headed “#7 as amended” where any amendment has been folded into #7, which is when the record will say so; else “#7,
  unchanged” where its wording is the one the reopened decision was made on, and “#7, reworded” where an edit or agreed wording
  has changed it since (“#7” alone where that decision names no wording). The heading's tooltip says what is being recorded, and
  the #7 in it links to #7's page, where its wording is. It is the same step: nothing in it is preselected or carried over from the earlier
  decision, and it writes the same status event. One level at a time: only what the amendment directly amends. On Text the note
  already holds both steps, and in a meeting the bar's **Next** goes to the proposal, which the agenda has after its amendments.

  **An amendment that no longer fits its proposal** as that now reads (its change conflicts, and the proposal
  is neither behind, decided nor a minority report) can still go to a vote and be rejected or held over, but
  no route offers an outcome with `enables_fold`, because the fold would be refused after the adoption was
  recorded. The step says so and names only the ways out its page offers: **Record as agreed wording**,
  **Update** while no vote is open, or, when its earlier wording cannot be read, rejecting it (where the set
  has such a result) or withdrawing it, once the vote is closed. In a meeting the bar links to its page, and
  an item decided before the meeting joins the agenda, before what it amends, when the chair goes to it from
  another item's step. While the proposal is itself behind the offer stays, since the Worker's answer can
  differ.

  **What readers see.** Everyone who can read the note sees, in words and without names, that the vote is open
  and since when, the result, a hold-over, and what was recorded earlier; the full record says who.
- **The meeting.** The chair presses **Start meeting** on Text or on Proposals, or **Start meeting on this
  item** on a proposal's page, and Text opens with a bar at the bottom that walks through what is
  left to decide, one item at a time.
  - **A view over the record.** The browser keeps where the meeting is (§20); D1 holds only the decisions. It
    is dropped when the record, read again, has no event as late as its start (an older backup was restored)
    or the reader is not the set's chair. A second device or a second chair sees the record and the members'
    line, not the meeting.
  - **Members' line.** While a meeting is on, anyone with a role in the set, and an admin, reads "Before the
    committee now: #4.2 Title" in the top bar of every screen of the set, where it stays in view on a phone too;
    never the public, on any visibility,
    and not the browser whose bar is up.
    - It links to that item's note on Text, landing with the note's head at the top of the window; an amendment,
      or a change to no text, to its own page. The focus goes with it. In a set of two documents or more the title
      is followed by the item's document, in brackets. It ends with “Decided: 9 (4 today)”, on the title's row:
      all that stand decided and how many of them today, a link to the Decided filter. The item is marked in the
      list and on its page. An item the reader's copy of the record does not have shows no line.
    - It follows the bar, and only the chair's own going to an item moves it: nothing shows until the chair first
      goes to one. Where the item stands is read from the record, so the line says what became of it while the
      bar stays there (**Going on**): “Just decided: #4.2 Title · Recommended, without objection” while that is the
      set's newest result and was recorded today, and “Held over until 4 Feb 2027: #4.2 Title” on the day it was
      put off. Gone back to later, a decided item reads “Before the committee now: #4.2 Title · Recommended”. One
      result for several reads “Just decided: #4, #7, #9 · Recommended, without objection”, each number a link.
      The mark on the item's row and page says the same, but for a held item, whose row says so already. **End
      meeting** removes the line. Signing out leaves the
      line up until the
      meeting ends or 12 hours pass. Demoting or removing a chair of the set takes it down. Two chairs of one
      set share one line; the later send wins.
    - The reader asks every 30 seconds while the page is in view, and reads the record again when the item
      or the set's newest event, which the answer names, changes: the item stays the same when it is decided.
      While a meeting is on, pages that follow the record keep reading it every 10 seconds.
    - The bar sends the item, where it has one, when it changes and when it comes up, after it has stood a
      second (at once when
      the meeting ends). A send that fails is tried once more after 10 seconds, and nothing about it reaches
      the chair. A bar coming up on a meeting started on an earlier day sends nothing until the chair moves.
      The list of a meeting ended that day sends the take-down again when it comes up or is dismissed; an
      older list sends nothing, since the line may by then be another chair's.
  - **What the bar shows.** “Also on this passage” names the others there, each with its standing unless it is still to decide, and each a jump. The
    count and **List of items** both open the agenda, scrolled to the current
    item. Picking the current item there, or closing the editor, brings that item back into view. **Next: #7** names
    the item it goes to: the first still to settle after the current one, else the first passed over, never one
    decided or held over; it is gold once the current item is settled or there is none, and absent, with
    "Nothing is left to decide.", when no other is left. **Previous** (spoken "Previous item") walks the whole
    agenda, decided and held-over items included. While the current item can be amended its step links to
    **Another version** (spoken "Propose another version"); on another item's note its result buttons are
    preceded by "This is #4.2, not the item in the bar." Every write from the meeting is dated the chair's own
    day. Where the current item competes with others, the text draws its version, so the committee sees the
    words it is voting on. The step leaves out "The wording is frozen.", since the wording can be changed at
    the table.
  - **Agenda.** Every open, undecided item whose ancestors are open and not decided against, less those held
    over past today unless the vote is open or the item amends an amendment. Top-level items come in the
    chair's order for the meeting (`agenda_order`) first, then in the set's `report_order`; the rest follow by
    document order, then place in the text, amendments before their proposal, items with no place last. An item
    that comes up during the meeting joins it, and none is dropped. Only a new order from the chair moves
    anything: a running meeting takes it at once, what is already settled in front, and stays on its item. A tab
    takes it only from a record newer than the one the meeting's order came from, so two tabs never write it
    back and forth. An
    item left undecided at the end is therefore on the
    next meeting's agenda without a hold, and the bar's **Hold over** form says so (#189).
  - **The chair's order (#212).** **Set meeting order**, on the list's **Next meeting** filter, for the chair and
    an admin: a sheet with the agenda's top-level items, each naming the amendments that come before it, moved as
    in Set report order. `POST /api/meeting-order {set, expected, order}` writes `agenda_order` only, through the
    same validator, role check and stale-read `409`. Saving keeps what is still on the agenda, so a decided,
    withdrawn or held item leaves the order, and one that comes back follows the ordered ones. **Document order**
    fills the draft with the order there would be without it, and saving that stores an empty list. Everyone who
    sees **Next meeting** sees the order, and **Copy list** follows it. New term drops it.
  - **One step.** The bar holds the chair's step for the current item, and that item's note and amendment row
    do not repeat it. An item whose vote is not open takes a result directly, because the committee is looking
    at the wording: no Open the vote, no date and no ballot field, and no Close the vote. An amendment to a
    decided proposal still needs **Open the vote** first, since that is what reopens the proposal.
  - **Changed wording.** Where the current item's wording changed today or yesterday (the shared mark, §9), the
    bar says so with the time, “Wording changed today, 19:42.”, on one line with the count of suggestions not
    answered. A change that arrives while the item is up is read out; going to another item reads nothing out.
  - **Going on.** The bar starts on no item ("17 left to decide."), or on the one the meeting was started on, and
    only the chair moves it (#212). After a result or a hold-over, once it is confirmed saved or, when its answer
    was lost, once the record shows exactly what was sent, the bar stays on that item until the chair presses
    Next or picks another. **Resume meeting** takes up the item it stopped on. Agreed wording leaves the item
    still to be decided; on the current item **Record as agreed wording** is the change card's
    first and gold button, because at a meeting that is what the chair types for. An adopted amendment
    is folded when the chair leaves it (Next, Previous, a jump, Undo of another item or End), so
    that a misclick can be undone before the words move. A refused fold is said once with **Fold in**, and
    leaving again goes on.
  - **Several at once (#212).** In the open **List of items** the chair ticks what the committee took in one go.
    Only what the bar could take a plain result on has a box: a top-level proposal, undecided and not held over,
    with no amendment to settle first and no declared minority report. From two ticked, the list's foot offers
    the results they all can have (“Record for 3 items:”, or “These items have no result in common.”), then the
    same form as for one: a reason where they are turned down, the same on each, and the manner or one count. Two
    that change the same words, or one that clashes with the report, are named first, with **Record anyway**.
    - `POST /api/status-group {set, items: [{number, expectedRev, last}], status, date?, note?, tally? |
      withoutObjection | consensus}`, 2 to 40 items, the chair only. One transaction: each proposal gets its own
      event, and the others name the first (`group_event_id`). `last` is the newest event the page shows on the
      item, a change of what it goes with apart. If anything else was recorded on one since (a result, a hold, a vote closed), or it was reworded or had
      an amendment's vote opened, nothing is recorded (`409 group-changed`, `problems` the ids):
      “Nothing was recorded: #7 changed since the list was read.”
    - The bar stays on its item when that was not ticked; otherwise, and when it had none, it stands on the first
      of them. History says “Taken together with #4, #9”, and so does the line for the minutes, in brackets. The
      Report, the interim report and editions do not.
    - **Undo** takes back the whole result in one write, each as “Recorded in error”
      (`POST /api/status-group/undo {set, group, date?}`), while it stands on every one of them (`409
      group-changed`). Each can also be reopened by itself.
  - **Undo** reaches only the last thing recorded from the bar. A hold-over is taken back (below), and the
    item is on the agenda again, while no later hold-over, agreed wording or decision has been recorded. A
    decision is reached while it stands, is not folded and nothing later (a hold-over, an agreed wording) has
    been recorded; undoing it is a reopening with the reason "Recorded in error", and it returns to that item.
    When it would reopen a decision above too it opens the reopening form with the reason empty, because that
    reason goes on both.
  - **Unsent typing** refuses Start, Resume, Next, Previous, a jump, Undo, End, a hold-over and every result
    with "Propose or discard your change first." Words typed in the bar's own form refuse Next, Previous, a
    jump, Undo and End with "Record what you typed, or press Back, first."; an open form with nothing typed
    does not. Words typed in the form for several refuse closing the list too; words typed on the bar's item are
    kept under the list, and refuse one result for several that includes that item.
  - **For the minutes.** **End meeting** puts a list above the text, one line per item, read from the record
    between the start and the end, not from what was pressed. Above the items the chair may type one line,
    “Present, and who took the chair”: plain text, 500 characters, first under the heading in **Copy for the
    minutes** (“Present: …”), kept only in this browser with the meeting and cleared with it, never on the
    record. A new
    meeting, or **Dismiss**, asks first when it was typed and not copied.
    - A line gives its parts in the order they happened, ending on what stands: each result with its manner
      and count; one agreed-wording part per proposal for the whole meeting, from before the first agreement
      to after the last (now "…"; was "…", or adds "…", or strikes "…"; "wording agreed, unchanged in the end"
      when they cancel); and a hold-over, with its date and reason, unless it was taken back or followed by
      the opening of the vote in the same meeting.
    - A result of this meeting that was later reopened follows as a note on the same line ("was Recommended, 2
      yes, 6 no, 0 abstain, reopened (reason)"), as does a reopening of an earlier decision, whose result is
      named as that ("was Recommended, 7 yes, 2 no, 0 abstain, at an earlier meeting, reopened (reason)"). An
      item whose only change was a result recorded in error and taken back ("Recorded in error") has no line,
      and the full record keeps both.
    - The line also carries a count corrected on an earlier decision and a vote closed without a result, each
      with its reason. A withdrawal made during the meeting and not restored within it is given with its
      reason, and the amendments withdrawn with it are counted in it ("withdrawn, with 2 amendments").
    - Under the list, one line counts results dated that day and recorded outside the meeting.
    - **Copy for the minutes** copies the lines under a heading with the meeting's date: the day it was
      started, kept with the meeting.
    - **A day's minutes** (#218). Anyone with a role in the committee, and an admin, has **Copy for the minutes**
      on each date heading of the proposals list's **Decided** (§8), so that whoever keeps the record need not be
      the chair. It makes the same lines from every event dated that day, recorded in a meeting or not, under
      “For the minutes, <date>”, with no “Present” line. A result reopened on a later day ends “; reopened
      <date>”, and the later day's list reads “was … on <date>, reopened (reason)”. A result taken back as
      “Recorded in error”, on any day, has no line on its own day; a later day's list says it was recorded in
      error and taken back. A day has a heading only for something the committee did: a withdrawal or a
      correction of a misclick is listed where the day has a heading for another reason, and is otherwise only in
      the proposal's history. A hold-over of the day is lifted only by a decision or an opened vote of the same
      day. The list goes by the events' dates, not by the rows under the heading, so it can name an amendment or
      a held item that is shown elsewhere.
    - The list stays across reloads until the chair dismisses it or starts another meeting. Until then
      **Resume meeting** takes the meeting up again where it stopped, and its minutes go on as one list.
      Starting a meeting over a list that has lines and has not been copied asks first ("The list for the
      minutes has not been copied. Starting a meeting clears it.", **Start the meeting** or **Go back**).
      **Dismiss** on a list not copied in this visit asks "Close the minutes without copying them?"
- **Held over** (`event_kind = 'held-over'`) is the chair's record that the committee put an open, undecided
  item off to a later date without deciding it, from the step: `POST /api/proposal/<n>/hold-over {set, to, note,
  date?, expectedRev?}`. `held_to` is that later date (later than the meeting's `date`, which follows the same
  rule as a decision's), and the note, the reason, is required. It changes no status, lock or state, and is
  listed in `stateHistory` (with `to`). A decided or closed item is refused (`409 decided` / `closed`), and a
  status changed by another session after the read is refused `409 status-changed`. One drawn on wording that
  has since changed is refused `409 stale-revision`; a change of the title, the reasons or the competing
  versions alone is not that.
  - **Until the date.** While it is the item's latest state entry that stands and the item stays open and
    undecided, the proposals list shows "Held over until <date>" and Reports lists it under "Held over". A
    hold wins over an open vote: the Report and the contents count the item as held over, though its note and
    its status chip also say "Vote open".
  - **From the date** it is no longer held: the proposals list and the note's line read "Back on the list
    since <date>", without the reason and not listed under "Earlier:"; the note's chip no longer says "Held
    over"; Reports puts it back under "no recorded decision"; the contents count it as open again; the chair's
    "Waiting for you" lists it; and an amendment whose hold has passed must again be decided before its
    proposal's vote.
  - Opening the vote or reopening after a hold lifts it; once decided, only History shows it. **Next meeting**
    lists it from its date on, and until then under “Held over to a later day”.
  - **The chair takes a hold-over back** from the meeting's bar: `POST /api/proposal/<n>/hold-over/undo {set,
    event, date?}` appends a `hold-undone` event naming the hold. Both stay in the history ("Hold-over taken
    back"); every reader of what stands drops the pair, so an earlier hold stands again. It changes no status,
    lock or state. It is refused `400 bad-request` / `bad-date`, `403 forbidden`, `404 not-found`, `409
    closed` / `decided`, and `409 hold-changed` when `event` is not a hold on the proposal or a later
    `held-over`, `withdraw`, `restore`, `fold`, `cycle-closed` or `hold-undone` was recorded, so a second send
    writes nothing.
- **Observers see why there is no vote button:** a `nonvoting` or `alternate` member on a proposal page reads
  "You can comment, but your role does not include voting." Nobody votes on the page itself; the line only
  explains the absence to someone looking for one.

#### Minority reports

- **Minority reports.** The minimum number of dissenting members needed to file a minority report is the
  organization's rule, set in D1 `instance_settings.minority_report_json` (`minSigners`, plus `allowed` and
  `basis`, §15), asked at instance setup and confirmed when each committee starts, in case the bylaws changed
  (§11, §15). A set may override it in its own `config.yml` (`sets.config_json`) with the same
  `minority_report:` key, because one organization's committees can differ (the national LP requires four
  members of its Platform Committee and two of its Bylaws Committee).
  - **Default minimum.** Where the bylaws are silent, the app's default is 1, with `basis: RONR`: 51:64 speaks
    of "a group of committee members" and 51:66 is written in the plural, but the book names no number.
  - **Allowed by default** (`allowed` defaults to `true`; RONR lets the assembly receive them, 51:65, 51:69).
    An organization whose rules bar them sets `minority_report: { allowed: false, basis: "Bylaws Art. X Sec.
    Y" }`: the app then offers no way to file or sign one, and a proposal carrying `minority_report` is shown
    as an ordinary proposal with the note "Minority reports are not permitted (basis)".
  - **Background.** Under RONR a minority report is views "in the name of a group of committee members not
    concurring with the committee report" (51:64) and its formal presentation is "a privilege that the
    assembly may accord, not a matter of right" (51:65); it is received by a majority vote, undebatable
    (51:69), is for information, and is acted on only by a motion to substitute it for the committee's report
    (51:70). That is the convention's business and the app does not model it. The adopted report is always
    "the committee report", never "the majority report" (51:64), and the app says so.
  - **Short of its signers,** a declared minority report shows "Needs N more signers" and is not printed as a
    minority report (§18). Reports lists it under "Minority reports waiting for signers", the publish dialog
    names it under what is not printed, and the Word report and full record print its reasons under that
    heading. It is not put to a decision: it is not on the meeting's agenda, counted as still to decide or
    listed as a proposal with no recorded decision. Nor is one with its signers, unless its vote is open: it is
    theirs, not the committee's. One that asks for its own proposal's adoption stays. A withdrawn one is not
    listed against the decision it answered.
  - **In the reports** a minority report is printed in its own section, "Minority reports", after the package,
    not inline, with its signers one to a line, each signer's own line beside their name ("Name · their words",
    51:71; on a redacted record the name is "Committee member"). It is never presented as a
    report of the committee (a committee report contains only what the committee agreed, 51:2); the
    committee's proposal carries a line pointing to it ("Minority report: #X", or "Minority reports: #X, #Y"
    for several, §18).

With a roster (D1 `members` / `member_roles`, §10), minority reports are made in the app through `POST
/api/proposal/<number>/minority-report {set, action: "declare" | "undeclare" | "sign" | "unsign", for?, rev?,
note?, was?, seen?}`:

- **Declare** (`for`: the id of the proposal answered; `rev`: the revision the declarer read; optional
  `note`): any `member` or `chair` of the set declares an existing open top-level proposal (anyone's: a losing
  alternative is often what the dissenters want, 51:67; the sheet names the author, unless names are hidden)
  the minority report for a top-level proposal of the same set with a standing decision, and is its first
  signer. That proposal may be itself: where the committee decided against it, its signers ask that it be
  adopted. A proposal is the minority report for one proposal at most; a proposal may be answered by several
  (51:71). A minority report never answers, and is never answered by, another. One that goes with others leaves its
  group in the same write (Relationships, Goes with; `seen`, 0 when left out, is read only then).
  - Refused `409` `already-declared`, `not-open`, `bad-substitute` (an amendment), `stale-report` (a different
    revision), `bad-target` (an amendment, withdrawn or closed, itself a minority report, or not in the set),
    `already-answered` (a minority report already answers this proposal, withdrawn ones included),
    `not-decided`, `in-package` (the proposal has a package status, checked in the batch guard), or
    `not-permitted` (the effective rule, the set's over the instance's, bars them), or `tie-changed` (the group is not
    the one the sheet named).
  - The reverse is refused too: recording a package status on a declared minority report is `409
    minority-report` (undeclare first), and a config import or restore cannot put a declared proposal in a
    package status.
- **Write a minority report** (a member or chair, where the rule allows): from a decided proposal or from
  Reports, though the app offers none against a proposal already in the adopted text. The decision line of the
  proposal's page ends with it; it is under **More** too. The write sheet says
  that filed wording cannot be changed (withdraw the report and file again) and folds the decided wording of
  the answered proposal under "The wording decided". It offers three ways:
  - "Keep the text as it is" files a proposal with no changes and declares it in the same transaction (`POST
    /api/propose` with `changes: []` and `minorityFor: <id>`; no parent, blanks, alternatives, condition,
    suggestion or re-filing). It is refused as a declaration is (`bad-target`, `not-decided`,
    `not-permitted`), and `400` when a required heading is empty. Everywhere it is read it says "The signers
    ask that the text stay as it is." in place of wording. It cannot be undeclared (`409 no-change-report`):
    its author withdraws it.
  - "Other wording" opens the editor.
  - "Adopt #X" opens the declare form on that decision.
- **On its own decision:** wherever another report says which proposal it answers, this one reads "Minority
  report: the signers ask that this proposal be adopted." (the proposals list: "Minority report asking for
  adoption"; the declare sheet offers "The committee's decision on this proposal"; a report or edition adds
  "The undersigned, a minority of the committee, ask that #X be adopted."). It gets no "Minority report: #X"
  pointer and is not listed as its own alternative.
  - It is printed with the other minority reports although it is not in the package, keeps its line under "Not
    recommended" with the committee's result, and, never holding a package status, takes no report
    explanation.
  - A restore takes it where the proposal is decided, or a decision against it has since been reconsidered (a
    reopened recommendation is not one).
  - While the declaration stands it cannot be recommended, also after its decision is reopened: the chair is
    told why, and the declarer (while no one else has signed) or the author can withdraw the declaration, or
    the wording can be filed as a new proposal.
- **Sign / unsign** (on screen **Add my name** and **Take my name off**): a member or chair signs for
  themselves only, the signer being the verified caller (51:66), with an optional `note` of what they do not
  agree with (51:71: one line, at most 500 characters; signing again replaces it, and signing with none clears
  it). Allowed after the text is locked, while the minority report is open; refused `409 not-permitted` under a
  rule that bars them. Below 64rem the signers and **Add my name** stand above the discussion.
  - A signature names the `for` target and the `rev` (the declared proposal's revision) the signer saw, both
    checked in the batch: `409 stale-report` when either has changed. Changing a note sends `was`, the
    caller's note as they read it (`null`: none; a `declare` may send it too, where only `null` stands), also
    checked in the batch: a note changed since (in another tab) is `409 stale-report`, never overwritten.
  - A declared minority report's wording is frozen: edit, agree, rebase, suggesting wording for it, accepting
    a suggestion, amending it and folding into it are refused `409 minority-report` (undeclare first). An
    amendment filed before the declaration stands.
  - Anyone who still holds any role in the set may withdraw (`unsign`) their own signature, so a member
    reduced to `alternate` or `nonvoting` can.
  - When the answered proposal's standing (or latest) decision has a roll call, a signer recorded as other
    than `no` is flagged ("Recorded as yes on #N"; for a report on its own decision, other than `yes`), not
    refused: 51:64 asks whether a member concurs with the report, not how they voted.
- **Undeclare:** a member or chair who declared the report may withdraw it once no one else's name is on it
  (`409 has-signers` otherwise), even if they wrote the proposal. If someone else declared it, the proposal's
  author may withdraw the declaration whoever has signed. The page tells the two apart by name, so an author
  whose namesake declared it is not offered this once others have signed. Withdrawal removes every signature,
  and the page warns the author before removing others'. Like unsign, this works even where the rule bars
  minority reports. A missing report gives `409 not-minority-report`. Other callers and declarations imported
  without a declarer give `403 forbidden`. A proposal without an author gives only the declarer withdrawal
  rights.
- **No one else's say:** only the signer can withdraw an individual signature (background: RONR 51:64–71 gives
  the chair no power over the minority's report). The author exception above prevents others from freezing the
  author's wording indefinitely; dissenters can file the same text as their own proposal and declare that
  instead. A signature outlives its signer's roster entry, so roster removal cannot decide whether a filed
  report meets its minimum.
- **When things change:** if the decision answered is reconsidered, the declaration and signatures stay, the
  page notes "The decision it answered was reopened", signing stays open, and it answers whatever decision is
  next recorded. If the minority report is withdrawn or folded, new signatures stop, existing ones stay shown,
  and unsign and undeclare still work while the cycle is open. Once its cycle is closed, both are refused (`409
  closed`) whatever its state, checked again in the batch, and the page offers neither: who signed what was
  printed stays.
- **Imports:** a seed may declare (`minority_report: { for }`, a top-level proposal of the same seed that is
  not itself declared) with no declarer; every signature is made in the app. A restore holds declarations to
  the same rules.
- **Provisional:** RONR 51:64–71 is silent on withdrawing a name, on a signer who leaves the committee, and on
  what a reconsidered committee decision does to a prepared minority report (it says only that a committee may
  reconsider a vote at any time, 37:35); these rules are the app's, not the book's.

#### Folding, withdrawing, restoring and assigning

- **Fold in:** only an amendment (`parent_id IS NOT NULL`) whose status has `enables_fold` can be folded into
  its proposal (`POST /api/proposal/<number>/fold`), which merges its changes into the parent proposal as a
  new `proposal_revisions` row (`reason: 'fold'`) on the parent — **never into adopted `documents`** — while
  preserving prior `bound_rev` revisions on the parent. The parent's list of wording revisions shows it as "an
  adopted amendment folded in", and the amendment's stage reads "Folded into #parent". Only the chair folds
  (the committee's act, never the proposer's).
  - **Refusals.** A parent whose wording is decided (`409 parent-decided`; reconsider it first), and an
    amendment that still has an amendment of its own that is open and either undecided, held over or not, or
    adopted and not yet folded (`409 open-amendments`: decide or withdraw the first, fold the second). The app
    offers no **Fold in** in any of these cases (**The chair's step**, above).
  - An amendment decided against does not block: it stays as recorded under the folded amendment, as it does
    under a withdrawn one, and neither its vote nor its decision can be reopened once an amendment or proposal
    above it is folded, withdrawn or closed (`409 parent-closed`). A fold whose result passes the line limit
    (§6) is refused `413 too-many-lines`.
  - An amendment written on an earlier revision of the parent is rebased onto the parent's current text as it
    is folded (a decided amendment is locked, so Update could not do it); `409 fold-conflict` if the two
    overlap.
  - **Adopt and fold.** While its proposal is undecided, recording an outcome with `enables_fold` also folds
    the amendment: two writes from one button, the fold sent only after the adoption is confirmed saved. This
    is why the step asks for every undecided amendment to an amendment first, held over or not. It is the
    chair's button: someone else who may record the outcome adopts without folding, and is told the chair
    still has to fold it. If the fold does not land the amendment stays adopted, its row says it is not yet
    folded, and **Fold in** is there unless something keeps it.
  - **Fold in** asks for no confirmation, because the amendment's row already shows the words that move, or,
    when they are in another document, its title and that document.
- **Withdrawing a proposal and cascade to open children.** An author or chair may withdraw an unlocked draft
  (`lock_state = 'draft'`, `POST /api/proposal/<number>/withdraw`); the app does not offer it while an
  amendment below, at any depth, has its vote open.
  - Withdrawing a parent proposal atomically cascades, in the same D1 transaction, to its open child
    amendments, at any depth, that have no recorded decision (an adopted or rejected amendment stays as
    recorded). `closeSelection` excludes any proposal with a withdrawn ancestor as defense-in-depth.
  - The confirmation sheet names what goes: *"Withdrawing #X also withdraws amendment #X.a1 and closes 2
    suggestions."*, only the parts that exist, the suggestions being the unanswered ones on it and on those
    amendments. A note whose proposal has either, or whose suggestions have not been read, leads to its page
    instead of withdrawing at once; the sheet says "Checking for suggested wording…" and holds Withdraw until
    that count is read or fails.
  - Withdrawn overrides the status label for display and selection: the proposal appears only under the Withdrawn
    filter (not All, not its prior status), cannot be selected in Combined (drops out of a shared-link selection,
    and Combined says "#x left the selection: it was withdrawn."), and never shows conflicts with other proposals.
    Its page stays reachable by direct link with a Withdrawn banner; history and discussion remain part of the
    record.
  - Proposals closed at cycle close (`proposals.state = 'cycle-closed'`, shown in the past cycle's view, not
    the Withdrawn filter) and folded amendments (`proposals.state = 'folded'`) are not withdrawn.
- **Naming a replacement.** A withdrawal may name what replaces it (`replacedBy`, an open proposal that does
  not go with it; else `409 bad-replacement`). It ends the event's note: "Replaced by #Z", or "<note>;
  replaced by #Z". The page links it and says if that one was itself withdrawn, closed or folded since.
- **A withdrawn proposal can be restored** by its author or the chair while its cycle is open: the Worker sets
  `proposals.state = 'open'`, appends a `'restore'` event, and returns it with the status and lock state it
  had; restoration never bypasses a remaining consideration or decision lock. Once the set is in another cycle
  (told apart by slug, §11: a relabel is the same cycle) the restore is refused (`409 cycle-over`, checked
  again in the batch) and the app does not offer it, nor for an amendment while anything it amends, at any
  depth, is not open. Its history shows both events.
- **A note from anyone but the author.** A person other than the author who withdraws or restores a draft (in
  practice the chair) must say why in a note, so the history shows why someone else acted on the author's
  draft; the Worker refuses it without one (`400 note-required`).
- **An amendment withdrawn with its parent can be filed as a proposal of its own.** Its page offers **File as
  a new proposal** to its author, when they may propose, the amendment is withdrawn, its parent is not open,
  both are of the current cycle and the amendment is one that still fits the adopted text. It opens the full
  editor with the amendment's own changes typed in (the parent's changes taken back out, also where the two
  sit on neighbouring lines, and each change widened to its adopted paragraph; a change built on words the
  parent added carries them), its sections and blanks, and its title where the author typed one (a title the
  app made is made again from the new proposal's own wording). Filing is the ordinary `POST /api/propose`,
  with no parent; the withdrawn amendment stays as it is.
- **Assign** (`POST /api/proposal/<number>/assign {set, to, date}`): the chair gives an open proposal that no
  one holding member or chair in the set is the author of (its author left, or it was imported without one) to
  someone who holds either. Only the author changes: wording, status, lock, number and discussion stay, and
  the filing key is cleared. The event `assigned` records "From <old> to <new>" and changes no state. Until the
  new author edits it, its reasons carry “Written by Hal Brooks, before #Z was assigned to Lena Ortiz.”, not
  where names are hidden.
  Refusals: `404`; `409 closed`, `author-present`, `not-a-member`, `minority-report` (declared: its author can
  remove every signature).

### Relationships

- **Parent** = `proposals.parent_id`, when the item is an amendment to another proposal. **Depth** = number of
  ancestors (proposal 0, primary amendment 1, secondary 2).
- **Children** = proposals whose `parent_id` is this proposal's `id`.
- **Alternatives** = declared in metadata (`alternatives_json`); on screen the one name is "competing
  versions". They are separate, independent proposals, each shown against the current adopted text. The
  committee **may recommend more than one** of a set of alternatives; the app does not prevent it. Selecting
  two together triggers a warning even when their text combines cleanly (4.0 and 4.1 do).
  - **Declaring.** The author declares one when filing a new proposal (the Editor's "Competing version of"
    choice, beside a one-sentence note that a competing version is a separate proposal for the same place in
    the text, and that to change a proposal's wording one amends it). Afterwards the chair sets or clears them
    on an open, undecided item that is not a declared minority report (`POST /api/proposal/<n>/alternatives
    {set, expectedRev, alternatives}`, the proposal page's Competing versions). The chair's tick list offers
    only open proposals that change the same place (the same heading unit, an addition at the same point, or a
    hard conflict) and those already ticked, none it goes with (below; naming one is `409 goes-with`), and the button is
    absent when there are none.
  - **Not a wording revision.** The chair's change appends a revision, reason `relate`, that copies the current
    one with only `alternatives_json` changed. An open wording suggestion, a decision or consideration sheet, or
    an agreed-wording sheet opened on the revision before it is still current, since only `relate`, `title` or
    `condition` revisions lie between. So is wording being typed on it as a suggestion, an amendment or the
    author's own edit, and an answer to a suggestion (accept, decline, put to the committee). An edit writes the
    alternatives back, so it names the revision they were read at, and one from a browser that has not read the
    change is refused `409 stale-revision`. The snapshot's `wordingFrom` is the oldest revision that reads the
    same: a draft is kept under it. Sending the alternatives already recorded writes nothing. A proposal it
    amends, at any depth, and an amendment to it, at any depth, are not competing versions of it: naming one is
    refused `409 related-alternative`. One the current revision already names (v0.11.0 stored them) is kept by the
    author's edit and the chair's save until either takes it out.
  - **On the page.** A proposal page's **Competing versions** section, under its wording, comes after the
    proposal's own wording and reasons: “Only one of these can be adopted.”, then each one declared on either side
    in a box of its own, with its wording and reasons. A minority report answering it is listed under **Minority
    report**; on a minority report the proposal it answers stands under **Answers #L**, with its decision and,
    once closed, how it ended. A hard conflict is said under the page's facts line, one sentence each, linking to
    the other proposal: "Conflicts with #G, which strikes this paragraph." (strikes / rewrites / adds after, with
    the document's own heading words). Where the proposal changes more than one place, the place is named:
    “Conflicts with #F at Policy 1.2, which rewrites the paragraph.” One that is recommended or still to decide
    and changes the same provision without a clash is named too: “#M (recommended) also changes this section. See
    them combined”, the last words opening Combined with both; one that says the same there: “#Q makes the same
    change here.” “Also on this passage” names the other open proposals there, each with its standing, but one still to
    decide, which its bare number says; the
    meeting's bar names what the item amends and the amendments to it as well. A standing that all of those listed
    share is said once, after their numbers: “#3 and #7, both recommended, also change this section.” Where
    the proposal changes more than one place, each is listed with the places it shares instead: “Also changed by:
    #K (recommended) at Art. III §2; #G (recommended) at Policy 2.2.”
- **The chair's change of title.** The set's chair may change the title, and only the title, of an open
  proposal, a decided one included (`POST /api/proposal/<n>/title {set, expectedRev, title}`). The revisions
  list shows it as `Revision N · title changed by the chair: was “…”`. It appends a revision, reason
  `title`, that copies the current one with the new title; the decision stays bound, and what was open on the
  revision before stays current, as after `relate`. Refused: `409` `closed`, `minority-report`, `vote-open`,
  `stale-revision`. The title already there writes nothing. Invisible characters are removed. When the wording
  has since lost a word the title keeps, the page tells the chair and the author: “The title still says
  “three”.”
- **The chair's change of the Depends on line.** Once a proposal is decided its author can no longer edit it, and
  the line may name a proposal the committee has since turned down. The set's chair, and nobody else, may then
  change or clear it (`POST /api/proposal/<n>/condition {set, expectedRev, condition}`, `""` clears it) without
  reopening the decision. It works as the change of title does: a revision, reason `condition`, that copies the
  current one with the new line; the decision stays bound, and what was open on the revision before stays current.
  The revisions list shows `Revision N · Depends on line changed by the chair: was “…”`, or `… added by the
  chair`. The Report, the Notice, the interim record and later editions print the new line; an edition already
  published keeps the old one. Once the vote is reopened and closed the line is the author's again, and an editor
  they left open takes the chair's line unless they typed one. Refused: `409` `closed`, `minority-report`,
  `vote-open`, `not-decided`, `stale-revision`; `400` on an amendment. The line already there writes nothing.
- **Condition.** A proposal may carry `condition` (`condition_text`), one line of plain text printed under its
  title wherever it is listed and in the reports ("Only if #16 does not pass"); the app displays it and does
  not evaluate it: nothing is selected, blocked, hidden or decided because of it.
  - **Declaring.** The author types it as **Depends on** (§9), and changes it under the same rules as the title.
    The chair does not set it on another member's undecided proposal; on a decided one only the chair changes it
    (above). An amendment has no field: it already depends on its parent.
  - **Where it is printed.** "Depends on: …" on the Proposals list (and its printed packet), the proposal page
    under the title, Combined's selected proposals and margin note, a passage idea's page and filing sheet, the
    Report, the Notice, published editions and the interim record: one label everywhere.
  - **Links.** On screen (not in published editions or downloads), `#` followed by the id of a proposal the reader
    can see is a link to it; anything else is plain text, never Markdown. After each one, on screen and in what is
    printed, stands where that proposal is, in brackets: the set's status label once decided, else “withdrawn”,
    “folded into
    #n”, “closed”, “vote open” or “still to decide” (“Only if #9 (recommended) passes”); a published edition says it
    as it stood when published. The named proposal's page lists the reverse beside its conflicts (“Named in #12’s
    Depends on line: Only if #9 (still to decide) passes.”; once #12 is settled, “Named in #12’s Depends on line (#12
    is not recommended): …”), leaving out withdrawn proposals, and closed ones unless both closed in the same cycle.
- **Goes with.** Proposals the committee takes together ("the definition, with the officers change") are one group:
  those of a set with the same `proposals.group_id`. A proposal is in one group at most, so every one of them names
  the same others and the two ends cannot disagree. The app says it and evaluates nothing: nothing is selected,
  blocked, ordered or decided because of it. A group holds 2 to 20 filed top-level proposals, withdrawn ones counted.
  - **Who sets it.** `POST /api/proposal/<n>/goes-with {set, add: id, seen}` ties two: the author of either, or the
    chair. `{set, remove: true, seen}` takes `<n>` out: its author or the chair. Both work after a decision too.
    Tying one that is in a group joins that group, and two groups become one: the page's **Goes with** sheet names
    everyone who will be together before it is sent. A group left with one member ends.
  - **`seen`** is the newest `goes-with` event the sender's page showed on either proposal (0 for none). Every change
    writes one on each proposal whose group changed, so a newer one means the groups are not those that were shown:
    `409 tie-changed`. The state asked for already holding writes nothing and answers as a save does, whatever `seen`
    is (a resend after a lost answer). It is no revision: an edit, a suggestion or a decision form open on any of
    them stays current.
  - **Refused.** `409 bad-tie` for an amendment (it goes with its parent already), a declared minority report or one
    that is withdrawn or closed; `409 competing-tie` where two of the group would be competing versions of each
    other, declared on either side; `409 group-full` over 20; `409 closed` once any of them closed with its cycle.
    A competing version named within the group later, by the chair or in the author's edit, is refused
    `409 goes-with` until one of the two is taken out.
  - **A minority report leaves its group.** Declaring a member one (below) takes it out in the same write, with the same history
    entries: the report is the minority's, and whoever may declare it needs no one else's leave to untie it. The sheet says
    so first: "Declaring takes #P out of its group: it will no longer go with #4 and #7." `declare` sends `seen` too, and
    a group changed since is `409 tie-changed`. Undeclaring puts nothing back: the author or the chair ties it again.
  - **What keeps it.** Withdrawing and restoring leave it as it is, and a withdrawn one can be taken out. A new term
    gives those carried together a group of their own (§19).
  - **Where it is said.** "Goes with #L (recommended)", each with where it stands as on a Depends on line, wherever
    that line is printed: the Proposals list and its packet, the proposal page, the note on the Text screen, Combined,
    the Report, the Notice, editions and the interim record. The history says "Goes with changed" with who changed
    it, when, and whom it is with now.
- **Report order.** The order in which the package is presented and considered is the committee's to set, by
  hand: `report_order: ["4", "7", "2"]` in the set's configuration. Nothing is ordered automatically by size
  or kind. Package proposals not listed follow the listed ones by number, which is also the order when the
  list is absent.
  - The chair of the set or an admin changes it from the Proposals screen ("Set report order", drag or move
    up/down, `POST /api/report-order {set, expected, order}`). It writes `report_order` only, through the
    shared set-config validator and the stale-read `409` of committee settings (§15); per-proposal
    `report_number` lives on append-only revisions and stays an import/seed field. **Set report order** offers
    **Only if there is time…** on each row, which opens the placement form with that placement chosen, and marks
    a row that has it.
  - The sheet lists the package only (top-level recommended items, items to ratify first), and saving keeps
    the stored place of any other open top-level proposal (so one recommended again later returns to its
    place, ahead of those recommended for the first time).
- **Committee ranking** lets each member or chair submit My ranking for the live top-level package. Removed
  IDs drop out and positions close up. Unranked items and explicit omissions score last, with only explicit
  omissions counted under Would leave out; each ranked row has **Leave out**. Sort by ascending median (average
  the middle pair), then mean, then
  current report order. Sort by committee ranking fills the chair's or admin's draft within each part,
  ratifications first. Only Save in Set report order changes the order.

Selecting a child automatically includes its ancestors (`closeSelection`, shown as "included via #x") for
display only: an ancestor of a selected item is never merged with it (§6), because the child's `edits` already
carry the ancestor's changes. It excludes any item whose ancestor is withdrawn.

### Keeping proposals current

A proposal is **behind** when the base it was written against has moved on: for a proposal, a document's
`baseSha` in its current `proposal_revisions.changes_json` differs from the current `documents.sha`; for an
amendment, its `baseSha` differs from its parent's current revision SHA, or its parent is itself behind. No
screen offers to amend a proposal that is behind, or to edit an amendment whose parent is, since Save refuses
both; the proposal page and the note on Text say what has to be updated first. A proposal that no longer fits
shows its wording as written on the earlier text and under it the passage as it is adopted now, with its number
today. One the committee decided there also has its steps, numbered, each with who takes it, and the next one
named, until it is decided again. Such an amendment is shown on
its parent's rebased text with the parent's worst result (a parent's conflict is its amendments' conflict; a
parent whose changes are all in the adopted text leaves its amendments rebased, not empty), and `onto` stays
the parent.

The diff against the moved base is never shown as is: the base's own change would read as a reversion by the
proposal. The snapshot builder and app **rebase in memory** instead (§6, Inputs) and badge the result:

- `rebased`: chip "Earlier text" (plain), "The adopted text / #parent has changed since. This is how the
  change reads on it now." and who can update it: "Its author, the chair or an admin can update it." (nothing
  on a minority report's record; "It can be updated once the vote is closed." or "#P is updated first." where
  that is so).
- `empty`: every edit is already in the base ("Already in the adopted text", or "#N already has this wording"
  when the base is a parent). At carry-forward this marks a proposal adopted with nothing left, and the UI
  suggests closing it as "already adopted". Nothing is left to decide on it: no vote is offered, it is not
  counted as awaiting a decision, and it does not hold up a top-level parent. An open amendment whose words are
  in its parent reads **In #M**, and its page “#M now has this wording. Nothing is left to decide.”; it is
  counted nowhere as waiting. That is read from the record each time, also where a newer text moved both, so it
  is open again if the parent's wording moves away. A top-level one also leaves the
  package, and its amendments with it. Reports names them to every reader, and says apart which amendments
  left although their own change is not in the adopted text.
- `conflict`: chip "No longer fits the adopted text / #parent" ("No longer fits" in rows; warning), "The same
  passage was changed. It must be edited onto the new text." Excluded from Combined.

A withdrawn, folded, decided-against or closed proposal shows no out-of-date badge (a folded one's page may
still say its parent has the wording; its row in the list says only "Folded into #N", a link to it).

A proposal in conflict stays readable: its page draws its own change against the text it was written on, the
parent's or the earlier adopted text (`behind.written`, §10; the redacted public view keeps it, being wording
with no name in it). Its author has **Update** in place of Edit, which opens the paragraphs it changed, as the
parent words them now, with its own words typed in; saving writes on the parent's current text. A top-level
proposal in conflict opens the same way for its author's Update, and for the chair's agreed wording, on the
adopted text as it is now, with its last wording typed; a document that still fits opens as filed. Where some
document with no edits to show has no `written`, neither is offered. Edit on an amendment already in its
parent opens on the passage it addressed (`behind.included`, §10).

These rebased views are hypothetical. Formal-consideration and decision views instead resolve the recorded
`bound_rev` wording (above); a newer base never silently replaces it. A decided item may still be updated: the
committee decided the change, not the line numbers. The decision stays bound to the revision it was taken on
(for a passed-first item, below, the first-passage wording), and the record says "Decided on revision N;
restated on the adopted text since." A placement vote binds the decision's revision. Reopening puts the
wording as it now stands before the committee, so suggestions and closing the vote bind the current revision.
A decided item in conflict is reopened by the chair and returned to drafting, then edited onto the new text.

**Update** (`POST /api/proposal/<number>/rebase`, by the author, chair, or an instance admin unless its vote
is open, `lock_state === 'considering'`) commits our own three-way rebase (`rebase()` in `core/merge`) as a
new `proposal_revisions` entry (`reason: 'rebase'`) with each document's current `baseSha` in one atomic D1
transaction, checked against `expectedRev` (`409` on mismatch). Git's own conflict rule for adjacent lines
never applies; the only conflicts are the ones our merge reports.

- **Stacks** are processed parents first: a child rebases onto its parent's effective text, and is updated
  only after its parent is current (Update on a child whose parent is behind is refused; Update all handles
  the stack). The app offers no Update on an amendment while anything it amends, at any depth, is not open.
  The child's rebase revision records the SHA of its parent's current revision.
- **Update all** is available to the chair and instance admins. Reports updates the package and Proposals
  updates all behind items in the set, except a proposal decided against and the amendments under it. Both
  update items in parent-first order and show the outcome of each attempted or skipped update.
  - The count on the button ("Update all N proposals on an earlier text") leaves out proposals the run would
    not update: one whose vote is open, and an amendment under a parent that is closed, or is behind and
    cannot itself be updated. An item whose vote is open is skipped with an explanation; Update all never
    releases a lock.
  - A declared minority report keeps the words its signers signed, so no run takes it up.
  - Admin runs it by itself after an import under "Adopted text changed", and for the carried proposals after New
    term closes the year (§19). An update refused because its proposal moved is looked at again: one that another
    run brought along is reported as already up to date.
  - Bulk requests name their scope and expected proposal ID and revision. The Worker checks package membership
    in the update transaction.
- **Saving to an unlocked proposal that is behind** writes the edited text directly on the current base SHA in
  one atomic edit revision (§9).
- **Carry-forward** (§17, §19) copies the wording as it is into a new proposal of the new cycle; Update then
  rebases it onto the new cycle's adopted `documents`.
- **Passed first.** A proposal New term carried as passed first (`proposals.passed_first`, the cycle whose
  convention passed it; §19) is up for ratification of exactly that wording: edited wording would be a new
  first passage.
  - The Worker refuses every wording change to it with `409 passed-first`, each re-checked inside its
    transaction: Edit, agreed wording, a wording suggestion (none is taken on it, and one is never accepted;
    dismissing stays allowed), an amendment naming it as parent, and a fold into it. Update stays allowed
    while it is decided (not while it is under consideration); a conflict is shown as for any proposal. Status
    changes, including reconsideration, are not wording and stay as for any decided item.
  - The page says it passed first, offers none of those actions, and offers **Re-file as a new first-passage
    proposal** instead: the new-proposal editor started from its current wording, and the Worker records the
    new one's origin as "Re-filed from #N (id)" (`propose` with `refiledFrom`, only for a passed-first
    proposal of the set); the original stays as it is.
  - In the package it comes first, in a part of its own (§18), and the chair's report order keeps each part's
    order on its own.

## 6. Merge and redline

Combined and the working passage share the same line merge and compose independently anchored edits
within a sentence (#50). All merge and redline computation is pure TypeScript (`app/core/merge/`,
`app/core/redline.ts`), shared between the browser and the Worker (`/api/snapshot`).

### Inputs

**Selection.** Take each selected proposal's **full text at its current revision** (a child's
text already includes its parent's changes). Base = each document's adopted text in D1 `documents`
(`texts/<set>/` in fixtures); the merge below runs once per document.

Remove any selected proposal that is an ancestor of another selected proposal: its edits
arrive through the child, and keeping both reports a false hard conflict wherever the child
changed lines its parent changed (same range, different text), which the identical-edit rule
does not cover. Also exclude any proposal that is withdrawn or has a withdrawn ancestor.

**Rebase.** A proposal that is **behind** (§5) is first replaced by its **rebased** form, computed by
`rebase(old, new, proposal)` in `app/core/merge/merge.ts`:

- `old` is the base document text at the revision's `baseSha` (from the earlier adopted document or
  parent revision); `new` is the current base text (for an amendment, its parent's effective text).
- It runs the merge below over `old` with two sides, the base's own change (`old` to `new`) and the
  proposal, with word composition disabled, and diffs the merged text against `new`.
- The result is `conflict` (the base's change overlaps the proposal's), `empty` (every edit is already
  in `new`) or `rebased` (the proposal's edits in the new base's coordinates).

Its test scenarios are the seed's `rebases:`. This exploratory combination does not rewrite a consideration
or decision binding (`bound_rev`, §5). Its rebased result must not be presented as the wording the committee
is considering or has approved.

**Raw edits.** The merge consumes **raw edits** (step 1), which `/api/snapshot` precomputes (§7). The browser
diffs a full text only for a proposal a member is actively editing; diffing every selected proposal on
each selection toggle would miss the time budget on a 60-page document (§15 Larger bodies).

**Length (#186).** A document in a proposal, amendment or idea has at most twice the adopted document's lines
plus 200 (`413 too-many-lines`), checked on every write of wording: propose, edit, agree, an idea's capture,
edit and filing, and suggesting, offering or accepting a wording suggestion. Folding, rebasing, carrying into a
new term and importing are not checked, so they can leave longer wording, and the next edit that changes that
document must fit (in an edit or an agreement, a document whose text is the one already stored is not counted).
Each rebuild of the snapshot diffs the wording against the adopted text, and that work grows with both line
counts. The limit bounds the work; it does not make the worst case cheap on a long document.

**Articles touched (`articlesTouched` in `app/core/compute.ts`).** The articles and sections a proposal
touches drive article grouping and the heightened `amendment_rules` procedure badges (`ProcBadge`). For each
edit `[i1, i2)` they are the nearest preceding `##` and `###` headings at `i1` and every `##` and `###`
heading inside the span, so a multi-article replacement or deletion triggers every applicable article's
`amendment_rules`. The preceding provision is left out in two cases, because the edit does not change it:

- the replaced span starts with a heading, once its leading blank lines are skipped;
- a pure insertion starts with a heading: it touches only the provisions it adds.

In both cases a section still belongs to its article, so striking or adding a section triggers that article's
`amendment_rules`.

### Algorithm (`mergeEdits()` in `app/core/merge/merge.ts`)

1. For each proposal, line-diff base → proposal with a port of Python's
   `difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes()` (`app/core/merge/difflib.ts`).
   Myers and patience are **not** substitutes: they can choose different, equally short edit
   ranges, and conflict detection runs on those ranges. Each edit = base range `[i1, i2)` +
   replacement lines + proposal id.
2. Normalize pure insertions. A pure insertion has an **equivalence class**: the same
   insertion written at different positions, because sliding it over a blank line rotates its
   lines (`["", "N"]` at p is `["N", ""]` at p + 1 when base line p is blank). A member is a
   pair (position, lines).
   - The **canonical form** is the leftmost member (`trimBlankInserts` shifts left while the block
     ends with a blank and the base line before it is blank). Identity (the identical-edit check),
     soft conflicts and sort order use the canonical form only, so the result does not depend on
     which member a diff produced.
   - The edit is **applied** at the leftmost member that is not strictly inside another proposal's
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
     → **candidate conflict**. Overlap is transitive: edits chained by overlap form one cluster
     (A overlaps B, B overlaps C: one cluster over the union of their ranges), and edits inside
     the cluster's range join it. A cluster is composed if it can be (below), and is otherwise a
     **hard conflict**;
   - two insertions at the same point → **soft conflict** (keep both in sorted order; report);
   - adjacent edits (one ends where the next starts) → no conflict.
5. Return **segments** that tile the base in order (the fixtures hold them):
   - `base`: an unchanged range;
   - `edit`: an applied edit, with its range, replacement lines and `from` proposal ids, the provenance
     used for badges and hover. A composed edit also carries the source ids of each blank occurrence
     (`blankOwners`), so equal names from separate proposals can use independent picks;
   - `conflict`: the cluster's range, its reason and each proposal's version of the whole range in
     selection order. When only some of the cluster's proposals collide, `clash` names those.

**Same-sentence composition.** Try composing a cluster whose edits replace lines one for one.
Tokenize each line on ASCII space runs and retain the spaces. Use the word matches shared by
every optimal longest-common-subsequence alignment as anchors. Keep all possible placements
of an uncertain edit within the same change range. Deduplicate identical edits, retaining
every source. Changes with different sources must have at least one unchanged word between
them. Apply compatible changes once and mark the segment `composed` for review.

**Conflict reasons.** A cluster that does not compose has one of these:

| Reason | When |
|---|---|
| `lines` | an edit in the cluster changes the number of lines |
| `ambiguous` | an uncertain alignment meets another edit |
| `overlap` | edits change the same words |
| `adjacent` | no unchanged word separates the changes |
| `same-sentence` | any other sentence-level conflict: a rebase, which disables word composition (`words` is `false`), or a cluster over the 250,000-cell alignment budget |

**Result status.** `conflict` if any hard conflict remains; else `clean-ordered` if any soft conflict (merged
text exists, plus a notice); else `clean`.

**With a conflict.** Non-conflicting edits always apply, and each conflict is rendered in place as a block
showing every side. Merged text is the join of the segments and exists only when there is no conflict.
**Clean Markdown download and plain-text copy exports are disabled whenever any conflict segment remains
(`nConflicts > 0`)**, both in button state and in handler guards.

**Blank lines (the seam rule).** A change's new lines never double a blank line: when their first
line is blank and the line emitted before it is blank (or it starts the document), the change drops
that leading blank; likewise a trailing blank before a blank line (or the document end). This
matters because deleting a section leaves its separator behind and the added section brings
another. Removals that meet do the same with no new lines (two proposals each strike one sentence
of a two-sentence paragraph, leaving the separators on both sides of it together): the blank line
after them goes with the removal before it. Given valid input texts (§4), merged text never has two
blank lines in a row, never starts with a blank line, and loses no paragraph break any input had.

### Expected results

From the current proposals (in `fixtures/birthday-party-2027/combos.json`):

| Selection | Result |
|---|---|
| 2 + 7 | clean (different sentences of Art. VII §5) |
| 2 + 7 + 9 | clean, with a soft-conflict notice (`clean-ordered`): 2's sentence, then 9's new §6 |
| 3 + 4.0, 3 + 4.2 | clean (adjacent sentences; git would call this a conflict) |
| 4.0 + 4.1 | clean, but declared alternatives → warning |
| 4.0 + 4.2 | clean, combined Art. XI eligibility sentence flagged for review |
| 4.2 + 4.3 | **hard conflict** on Art. XI notice period (same words) |
| 4.2 + 4.4 | clean, combined Art. XI notice period and delivery method flagged for review |
| 4.1 + 6, 4.2 + 6 | clean |
| 5 + 5-alt | hard conflict + declared alternatives |
| 2 + 3 + 3a + 4.2 + 6 + 7 + 8 + 9 | clean, with the same soft-conflict notice (`clean-ordered`); the sentence 3 and 3a both change is combined and flagged for review |

The composed #4.0 and #4.2 eligibility sentence reads "Every member who was registered forty-five days
prior to the convention and signs in may vote on nominations for every office." The passage's
note names both sources and asks the member to review the sentence; Clean draws no notes, so Combined says it above
the text there.

### Redline rendering

- Group consecutive changed lines into hunks against base; inside a hunk, word-diff old vs
  new (`diffWordsWithSpace` from `diff`/jsdiff).
- Deleted words are struck through (`--del-fg` on `--del-bg`) and inserted words underlined
  (`--ins-fg` on `--ins-bg`), meeting WCAG AA in both themes (§8, DESIGN.md §3); struck text
  precedes added text where they meet, and strike/underline carry the meaning in print.
- A sentence with words both struck and added, and too little left standing, is redrawn: the old wording struck,
  then the new added. Too little is more than half of it changed, under half of its old words kept, or three
  or more places changed with two-thirds of the old words or less kept (a struck run and the added run beside it
  are one place). Three or more unchanged words at its
  start, and at its end, stay unmarked; a shorter start or end is redrawn with the rest. A sentence whose
  unchanged words are one run of three or more at its very start or end keeps word marks instead.
- Added punctuation stands against the word before it, except after a struck sentence's own full stop. A
  paragraph break a change puts between sentences that stay, or takes out from between them, is drawn as "¶",
  added or struck. Display only: the merge is untouched.
- Screen readers hear "Deleted:" and "Inserted:" before each struck or inserted run. This text is
  generated by CSS (`del::before`, `ins::before` in `ui.css`), so it is visually hidden and left
  out of copy and paste; print omits it, since strike and underline carry the meaning there.
  Markdown strikethrough in comments renders as `<s>`, not `<del>`, so it is not announced as a
  deletion and does not take the redline colours inside `.doc`.
- Where two or more proposals make a change in Combined, or mark one paragraph on Text, each changed place is
  followed by the number of the proposal that made it (a struck run and the added run beside it are one place).
  The number is drawn by CSS from an attribute, so no selection, quote or copy holds it. A sentence several
  proposals compose is credited word by word; where word marks from each one alone would not read as the merged
  sentence, it is drawn as merged, credited to all of them, and listed the same way. One that is redrawn (above) is followed by all their numbers,
  and what each alone made of it is listed under the paragraph, opened by “N changes combined here”. Combined
  prints that list open. Competing versions carry their numbers already.
- Attribution (`#id` link and title) and blank candidate pickers sit in the hunk's margin note
  at wide container widths and inline above the hunk when narrower; on a phone the note follows the wording, in the
  markup too, and print keeps it above (DESIGN.md §7).
- Blank definitions and interactive URL choices are keyed by `(proposalId, blankName)` (§4) through
  provenance and `fillMergedBlanks` / `mergedBlankValue` (using `Object.hasOwn` lookups on
  null-prototype maps), never by bare `blankName` across proposals. In the committed **Notice** view
  (§8, §18), proposals render their committed text with unfilled blanks as their labels and full
  candidate lists only, ignoring interactive Combined URL picks (`cur.blanks`).
- Modes:
  - **Redline**.
  - **Clean**: merged text only. A hard conflict shows the same conflict display as Redline, because an
    unmarked passage would read as the outcome.
  - **Changes only**: unchanged runs are collapsed to `"· N unchanged sections ·"`, counted in the
    document's own words for a section, or an article where no whole section is in the run. A changed
    sentence is drawn inside its whole paragraph, and a paragraph is drawn once however many changes
    touch it.

### Conflict view

When hard conflicts remain in Combined, the summary offers one button naming the first
conflict in reading order, e.g. “Jump to conflict in Article XI”. Use the governing heading,
or the document title if there is no heading. For multiple conflicts, include the total in
the same control. Activation scrolls to the conflict and moves keyboard focus there.

Each hard conflict names the proposals and the reason (“#4.2 and #4.3 change the same words”), marks the
possible locations of an ambiguous edit, and stacks the competing proposals' versions under their `#id`s as
inline `<del>`/`<ins>` redlines against the shared base passage (DESIGN.md §7), with actions:

- **Show only #x** on each version: takes the other versions' proposals out of the selection;
- **Write a reconciling amendment** (members): selecting the conflict's text offers **Amend #x** for each
  side. The editor opens on the working passage (§9 Working passage) with a local copy of the selection, so
  the other side is already ticked and the conflict is there to reconcile, as when #4.2 sets a
  forty-five-day notice period and #4.3 sets sixty days.

Adjacent insertions at the same base line (`soft`) show a plain-language ordering notice using
the document's `title`, with **Swap order** offered only when selection order breaks the tie
(plain text before headings is fixed above) and toggling back when clicked again (§8).

## 7. Data flow

### Snapshot (`GET /api/snapshot`), editions (`GET /api/editions/<set>/<slug>`) & version (`GET /api/version`)

`GET /api/snapshot` builds the `Snapshot` JSON from D1. Sentence edits and rebase status are derived from each
document's adopted text and each proposal's `changes_json` with the shared pure `core/merge` functions (§6).
Every write that changes the record bumps `data_version`, which keys the cache and is the snapshot's
`revision`, so readers never see a stale build. The few writes that do not bump it (rankings, the meeting's
item, machine reviews and their settings) change nothing in the snapshot.

The assembler groups rows from its single D1 batch in one pass per result set, appending each row to its group
in query order. Grouping cost is linear in row count, including when one proposal holds most of the comments
or events.

- **Private.** On `private` (or unset/unknown, which fails closed to `private`) a read requires a valid
  Access JWT plus a current D1 membership lookup, and answers `Cache-Control: private, no-store`. After
  authorization, a snapshot request with a matching `If-None-Match` receives `304` without assembly. The
  validator includes the engine and format versions, visibility and `data_version`. The browser holds it in
  memory with the snapshot.
- **Public and redacted.** On `public` or `redacted` the record is open to anonymous viewers. Cloudflare
  Access must not gate the five open read routes: `GET /api/snapshot`, `GET /api/version`,
  `GET /api/editions/*`, `GET /api/proposal-wording` and `GET /api/document-changes` (§10, §15).
  - `redacted` strips structured identity server-side, before serialization: proposal authors, commenters,
    recorders of statuses, placement votes and corrections, acceptors of rationales, minority-report declarers
    and signers, and roll-call voters. A signer's reservation is free prose and stays.
  - Snapshots, editions and the open wording reads are cached in Cloudflare's edge `caches.default`, keyed by
    engine version, snapshot and edition format versions, visibility and `data_version` (editions add set and
    slug, wording reads the set, number and revisions). An edition or revision that does not exist is answered
    `404` from the same cache. Between writes a
    public read therefore costs **one D1 row read** (`instance_settings`, to learn `visibility` and
    `data_version`) and no more.
  - Browsers receive `Cache-Control: no-cache` with an `ETag` (a revalidating `If-None-Match` answers `304`),
    so a write is never hidden behind a browser copy. Only the copy stored in the edge cache carries a long
    `s-maxage`.
- `GET /api/editions/<set>/<slug>` serves a frozen published edition (`editions.snapshot_json`, §18) under the
  same visibility, `redacted` stripping and edge-cache rules as `GET /api/snapshot`.
- `GET /api/version` returns the running engine version and format versions (`v` for snapshot, set config,
  backup archive and edition records; §15, Format versions) with `Cache-Control: private, no-store`, so open
  tabs can detect engine or schema updates before writing.
- Static `data/snapshot.json` and `data/version.json` files exist only for offline, demo and published-archive
  builds, never for live data (§10).

**The stored snapshot.** Assembling on every full read does not fit Workers Free's 10 ms of CPU, so D1 keeps
the private (unredacted) snapshot body (`snapshot_body`) and the Worker serves it while it is current: its
revision equals `data_version`, its visibility is the instance's and its engine is the running build's id.
That id is the release tag, else the commit: two builds under one id, such as uncommitted changes, would share
a body. `generatedAt` is set to the time of the read, so the response is what an assembly at that moment would
give. A `redacted` reader gets the stored body redacted as it is served.

- **Fallback.** A read that finds no current body assembles it as above, serves it, and stores it only if
  `data_version` is unchanged, logging one line without content. A body too large for a D1 row (2 MB) is not
  stored, and reads assemble. While the engine version is the unset placeholder, nothing is stored or served
  from the store.
- **Patches.** The writes made during a meeting bring a current body up to date in their own batch, after the
  version bump. Every other write only bumps `data_version`, and the next read rebuilds. The patched writes
  are:
  - comments and their withdrawal;
  - status, decision, consideration, release and reconsideration, and placement votes;
  - filing a proposal, amendment or idea (not a proposal filed with a minority-report declaration);
  - edits, agreed wording and accepted suggestions (the proposal and every amendment below it);
  - the committee-only passage, suggestion, reply and unaccepted-rationale writes, which move only the
    revision.
- **When a patch does not apply.** A patch applies only to the body one revision before its write and, where
  it read the database first, only if that body has not moved since. A patch may also decline: for a status
  write on an item holding an accepted rationale, for an unusually deep search for earlier texts, or when it
  needs more reads than the request can spare of Workers Free's 50 D1 queries (a batch counts as one). A
  request prepares at most one patch, so a write retried after a conflict commits without it.
- **A write never depends on the body.** If preparing a patch fails, the write commits without it. If the
  batch with the patch fails with a database error, which proves it rolled back, the Worker commits the write
  once without the patch. A failure of unknown outcome is not retried (§20). A CPU-limit termination cannot be
  caught.
- **Parity.** Patched values are worked out with the assembler's own functions. Comments are the exception:
  they are rebuilt in SQL so the batch can read them back. `worker/stored.test.ts` compares every patched
  route, and a seeded random sequence of writes, with a fresh assembly.
- **Edit lists.** `snapshot_edits` keeps each amendment revision's edits against the text it was written on,
  so a parent edit diffs the parent's change once and no amendment again.
- **Manual changes.** The body, the `ETag` and the edge-cache key follow `data_version`, not the rows.
  **After** changing rows by hand in D1, raise `instance_settings.data_version`; if it is raised first, a read
  in between stores the old rows as current. Deleting the `snapshot_body` row is not enough: browsers and the
  edge would keep the old copy. Never lower `data_version`.

**Snapshot shape** (per set):

```ts
type Snapshot = {
  v: number;                       // format version (§15)
  revision: number;                // data_version; keys the edge cache
  generatedAt: string;
  visibility: "private" | "public" | "redacted";
  minorityReport: { allowed: boolean; minSigners: number; basis?: string };   // instance settings; allowed true and 1 when unset (§5)
  easterEggs: boolean;
  organization?: { name?: string; short?: string; url?: string; timeZone?: string };   // only when set, only these fields (instance_settings.organization_json; §15)
  branding?: { title?: string; accent?: string; logo?: string };    // likewise; `redacted` keeps both (they name an organization, not a person)
  sets: Array<{
    id: string; config: SetConfig;
    documents: Array<{ id: string; base: { sha: string; text: string } }>;  // one per config.documents entry
    baseTexts?: Record<string, string>;  // sha → earlier adopted or parent-revision text that a bound wording needs (§5); only those, not every old text. Deduplicated by sha; the snapshot grows by at most (distinct bound bases) × (document size)
    proposals: Array<{
      id: string; title: string; number: number;
      state: "open" | "withdrawn" | "closed"; folded?: boolean;
      author: string;                  // attested roster name (§10)
      cycle: string;
      status: string;                  // proposals.status_id: the write endpoints keep it equal to the §5 derivation (one pure function in core/; restore and seed re-check it)
      statusHistory: StatusEntry[];    // oldest first; proposals and amendments alike (§5)
      considerationHistory: ConsiderationEntry[];  // oldest first; formal wording and releases (§5)
      stateHistory: Array<{ id: string; event: "withdraw" | "restore" | "fold" | "cycle-closed" | "held-over" | "hold-undone" | "assigned" | "outcome" | "goes-with"; by: string; date: string; recordedAt?: string /* cycle-closed only */; note?: string; to?: string /* held-over: the later date */; undoes?: string /* hold-undone: the id of the hold-over taken back */ }>;  // oldest first; kept out of statusHistory (§5)
      placementHistory?: PlacementEntry[];  // oldest first, only when there is one: placement votes on its recommendations (§5)
      rationales?: AcceptedRationale[];  // oldest first, only when there is one: report rationales accepted after the vote (§5); never a pending one or a submitter
      reportNumber?: string;           // an import/seed field (§5)
      origin?: string;                 // §17
      passedFirst?: string;            // §5, §19: carried to be ratified; its wording is locked
      minorityReport?: { for: string; declaredBy?: string; declaredAt: string; signers: Array<{ name: string; note?: string }> };  // declared the minority report for proposal `for` (§5); declaredBy absent for an import
      revision: number;                // current_rev: the revision readers see (§5)
      wordingFrom?: number;            // the oldest revision reading the same, when only `relate`, `title` and
      `condition` revisions came since (§5)
      revisedAt?: string;              // created_at of the newest revision whose reason is edit, fold or agree (never rebase); absent if never revised
      wordingRevision?: number;        // the newest revision whose wording changed
      rewordedAt?: string;             // created_at of that revision when it came after filing (§9, the shared mark); absent while the wording is as filed
      restatedAt?: string;             // created_at of the newest rebase revision since the wording last changed (§5); absent if none
      parentId?: string; depth: number; alternatives: string[];
      condition?: string;   // displayed, never evaluated (§5 Relationships)
      goesWith?: string[];  // the ids of the others in its group, by number (§5 Goes with); never the group's number
      locked: boolean;      // under formal consideration or decided: no ordinary author edit/withdraw (§5)
      blanks: Record<string, { label: string; candidates: string[] }>;
      body: Array<{ heading: string; text: string }>;   // as written; config.template gives roles
      edits: Record<string, Array<[number, number, string[]]>>;
                                       // document id → line edits vs that document's ADOPTED text
                                       // (documents.text), amendments included: the edits of the
                                       // proposal's effective text, its ancestors' changes among them,
                                       // which is what Combined merges (§6). [i1, i2, replacement];
                                       // documents neither it nor an ancestor changes are absent
                                       // (snapshot size scales with changes, not document length ×
                                       // proposal count; app rebuilds full text). The Proposal
                                       // screen's "vs parent" redline is derived from these.
      behind?: {                       // §5
        onto: "adopted" | string;      // the parent's id for an amendment, which is behind too whenever its parent is
        result: "rebased" | "conflict" | "empty";
        // When `behind` is present, `edits` are the rebased effective text diffed against the
        // adopted text: empty for a conflict, the parent's for an amendment already in its parent (`empty`).
        written?: Record<string, { base: string; edits: Array<[number, number, string[]]> }>;
                                       // per document of a proposal in conflict (one the parent already
                                       // holds included): the text it was written on (the parent's, or the
                                       // earlier adopted text) and its own edits against that text
        included?: Record<string, { base: string; edits: Array<[number, number, string[]]> }>;
                                       // the same, for an amendment already in its parent
      };
      comments: Array<{ id?: number; by: string; createdAt: string; quote?: string; body: string; replyTo?: number; withdrawnAt?: string }>;
      updatedAt: string;
    }>;
    editions: Array<{ slug: string; name: string; designation: "draft" | "final" | "supplement";
                      date: string; publishedBy: string }>;   // §18; publishedBy is the member's assigned name (§10)
  }>;
};
```

`SetConfig` is `texts/<set>/config.yml` (`sets.config_json` in D1) as data:

```ts
type SetConfig = {
  v: number;                       // format version; must equal the engine's (§15, Format versions)
  id: string; name: string; short: string;
  cycle: string;                   // display text; cycle_slug is derived from it (§11)
  convention?: { name: string; date: string };   // shown to members; drives the "Next:" line (§11)
  source?: string;
  report_order?: string[];         // chair-set package consideration order (§5)
  agenda_order?: string[];         // the chair's order for what is still to decide (§5, The chair's order)
  minority_report?: { allowed?: boolean; min_signers?: number; basis?: string };  // per-set override (§5)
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
  roles?: Array<"member" | "chair">;   // who may record it; absent means the chair alone (§5, §10)
};
type TemplateEntry = { heading: string; role?: "rationale" | "proviso" | "notes"; required?: boolean };

// A recorded change of status or decision in D1 `status_events` (§5). New substantive decisions
// and formal considerations bind `boundRev` (`status_events.bound_rev`), referencing an immutable
// `proposal_revisions.rev` row across all affected documents. With a `roll`, the tally is computed
// from it (§5).
type Recorded = {
  date?: string; by?: string; note?: string;
  tally?: { yes: number; no: number; abstain: number }; ballot?: string;
  roll?: Array<{ member: string; vote: "yes" | "no" | "abstain" | "absent" }>;
  withoutObjection?: boolean; consensus?: boolean; asAmended?: boolean; reconsiders?: string;   // stringified target status_events.id from reconsiders_event_id (§5)
  boundRev?: number;               // immutable proposal_revisions.rev bound by this decision/consideration (§5)
  together?: { group: string; with: string[] }; // one result for several (§5): group_event_id, and the other proposals' ids
  wording?: {
    boundRev: number;
    baseShas: Record<string, string>;   // docId → baseSha at boundRev across all affected documents (§5)
    blanks: Record<string, { label: string; candidates: string[] }>;
    // Resolved from `proposal_revisions` at `boundRev` by `assembleSnapshot` (§5).
    // Bound edits are in the coordinates of the BOUND base (an earlier adopted text or a parent
    // revision), which the reader may no longer hold, so each carries its `baseSha`, and the set's
    // `baseTexts` holds the texts those hashes name. "current" only when `boundRev` is the proposal's
    // current revision and it is not behind; null when unresolvable.
    edits: "current" | Record<string, { baseSha: string; edits: Array<[number, number, string[]]> }> | null;
  };
  keptOut?: boolean;               // frozen editions only
  corrections?: Correction[];      // oldest first, only when there is one; the latest is the record's count (§5)
};
type StatusEntry = { id: string; status: string } & Recorded;   // id: stringified status_events.id, what a reconsideration names (§5)
type Correction = { id: string; tally: { yes: number; no: number; abstain: number }; roll?: Recorded["roll"]; reason: string; source: string; by: string; date: string; recordedAt: string };
type AcceptedRationale = { id: string; heading: string; text: string; decision: string; revision: number; acceptedBy: string; acceptedAt: string };  // decision: the status_events.id it was accepted for
type PlacementEntry = { id: string; decision: string;   // the status_events.id of the decision it concerns
  question: string; placement: "primary" | "reserve" | "cut"; carried: boolean; boundRev: number;
  date?: string; by: string; note?: string; ballot?: string; tally?: Recorded["tally"]; roll?: Recorded["roll"];
  withoutObjection?: boolean; consensus?: boolean; corrections?: Correction[] };
type ConsiderationEntry = {
  id: string;                        // stringified status_events.id
  action: "begin" | "release" | "agree";
  boundRev: number;
  wording?: NonNullable<Recorded["wording"]>;
  fromRev?: number;                  // on agree: the revision the agreed wording replaced (§5)
  fromWording?: NonNullable<Recorded["wording"]>;   // on agree: that revision's wording
  by: string; date: string;          // attested recorder name and recording time
  authorization?: string;            // required on release: how the committee agreed to reopen the wording; optional on agree: the chair's note; on begin: its note, required when it reopened a decided level above
};
```

### D1 schema (`app/worker/schema.sql`)

One D1 SQLite database (`env.DB`) per deployed LibreCanon instance holds twenty-eight `STRICT` tables with
`FOREIGN KEY` enforcement enabled. Every `*_json` column carries `CHECK (json_valid(...))` (a nullable one
allows NULL), so a writer or restore cannot store text no reader can parse; `snapshot_body.body` (not named
`*_json`) carries the same check. A backup carries every table unless its entry says otherwise.

1. **`instance_settings`** (singleton row `id = 1`): `visibility` (`'private' | 'public' | 'redacted'`),
   `easter_eggs` (`1 | 0`), `organization_json` (name, short name, public URL, time zone; §15), `branding_json` (optional
   title, accent colour, logo; §15), `minority_report_json` (`{ allowed, minSigners, basis }`; §5, §15),
   `data_version` (`INTEGER`; keys `/api/snapshot` and `/api/editions/*` edge caching and is
   `Snapshot.revision`), `updated_at`. The schema inserts the `id = 1` row (private, `data_version` 1), so it
   always exists.
2. **`sets`**: `id TEXT PRIMARY KEY`, `sort_order`, `config_json` (validated `SetConfig`, §15 Format
   versions), `new_term_json` (the latest New term receipt, with its frozen report and handover inputs; §11),
   `updated_at`.
3. **`documents`**: `PRIMARY KEY (set_id, id)`, `sort_order`, `title`, `kind`, `source`, `adopted`,
   `amendment_rules_json`, `default_rule_json`, `text` (adopted canonical Markdown, one sentence per line),
   `sha` (SHA-256 hex of `text`, used for edit and rebase base checks). `sets.config_json` is authoritative
   for document rules/titles read by `assembleSnapshot`; `import-set` keeps `documents` columns derived from
   the set config and Markdown front matter.
4. **`base_texts`**: `PRIMARY KEY (set_id, doc_id, sha)`, `text`. Every adopted text a revision was ever based
   on, by hash: a rebase needs the document text at the revision's `baseSha` (§6), and `documents` keeps only
   the current text. Importing or replacing a document adds its text here. Rows are deleted only with their
   set or by a restore. Same sensitivity as `documents.text`.
5. **`members`**: one row per person.
   - `id INTEGER PRIMARY KEY AUTOINCREMENT` is the only handle the browser gets. An id is never given to a
     later person, so a stale roster page cannot act on someone new. A restore keeps the archive's ids (a
     positive whole number, none twice), and a person added afterwards is still given a higher one.
   - `fingerprint TEXT NOT NULL UNIQUE` is the 64-char hex HMAC-SHA-256 of the email, with A to Z lower-cased
     (§10), under `env.FINGERPRINT_KEY`, the key `member_roles` joins on; **raw email is never stored in D1**.
   - `name` (validated by `isStoredName`, §10), `admin` (`0 | 1`), `created_at`, `founding` (the founding-chair
     grant, §10: `NULL`, empty or a set id).
6. **`member_roles`**: `PRIMARY KEY (fingerprint, set_id)`, `role`
   (`'chair' | 'member' | 'alternate' | 'nonvoting'`, §10).
7. **`proposals`**: `PRIMARY KEY (set_id, id)`, `number INTEGER UNIQUE`, `filed_rev INTEGER DEFAULT 1`,
   `cycle`, `parent_id`, `proposer_fingerprint`, `proposer_name`, `status_id`, `state`, `lock_state`
   (`'draft' | 'considering' | 'decided'`), `current_rev`, `passed_first`, `group_id`, `filing_key_hash` and
   `filing_body_hash` (both or neither; Filing keys, below), `created_at`, `updated_at`.
   - `state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'withdrawn', 'cycle-closed', 'folded'))`.
     `Snapshot` shows `'cycle-closed'` as `state: "closed"` and `'folded'` as `state: "closed", folded: true`.
   - `passed_first` is NULL, or the cycle whose convention passed a top-level filed proposal New term carried
     (`passedFirst` in `Snapshot` and frozen editions; §5, §19).
   - `group_id` is NULL, or the number the filed top-level proposals of a set that go together share (§5 Goes
     with). It means nothing else and never leaves the Worker but in a backup.
   - `(set_id, id, current_rev)` is a deferred foreign key to `proposal_revisions`: a proposal and its
     revision are inserted in one batch, and the commit fails if `current_rev` names no revision.
   - Preparatory rows have a reserved storage ID and null `number` and `filed_rev`. Filing assigns the usual
     identifiers and records the first formal revision (`filed_rev`) in the same row. Private rows that refer
     to it follow the new ID through cascading keys.
8. **`proposal_revisions`**: `PRIMARY KEY (set_id, proposal_id, rev)` (append-only `rev = 1, 2, …`),
   `editor_fingerprint`, `editor_name`, `reason` (Closed lists, below), `title`, `sections_json`, `blanks_json`, `alternatives_json`,
   `condition_text`, `origin_text`, `report_number`, `changes_json` (array of `{ docId, baseSha, text }` across
   zero or more documents for a preparatory item), `created_at`.
9. **`comments`**: `id INTEGER PRIMARY KEY AUTOINCREMENT`, `set_id`, `proposal_id`, `author_fingerprint`,
   `author_name`, `quote` (nullable, verbatim with newlines), `body` (verbatim), `created_at`,
   `committee_only` (default 0).
   - An internal reply (`committee_only = 1`) has a private reply UUID, `reply_id`. The snapshot selects
     ordinary comments only.
   - Only an ordinary comment may have `reply_to` (the public comment answered) and `withdrawn_at` (the
     author's withdraw; the row keeps the text, §9).
10. **`status_events`**: `id INTEGER PRIMARY KEY AUTOINCREMENT`, `set_id`, `proposal_id`, `status_id`,
    `event_kind` (Closed lists, below), `bound_rev`,
    `from_rev`, `recorder_fingerprint`, `recorder_name`, `recorded_date`, `note`, `ballot`, `tally_json`,
    `roll_json`, `without_objection`, `consensus`, `as_amended`, `reconsiders_event_id`, `target_event_id`,
    `placement`, `carried`, `question`,
    `group_event_id`, `held_to`, `created_at`.
    - `bound_rev`, where set, names an existing revision. The schema requires it on `consider`,
      `return_to_drafting`, `agree` and `placement` events. The status endpoint also sets it on every decision
      (`decided = true`), but the schema and a restore accept a decision without one.
    - `reconsiders_event_id` is a foreign key to the reconsidered `status_events.id`, serialized as the string
      `Recorded.reconsiders` in `Snapshot`.
    - `group_event_id` is a foreign key to `status_events.id`, set on a decision recorded for several proposals at
      once (§5, Several at once), on each of its events after the first, which they name. Null on every other event.
    - `target_event_id` is a foreign key to `status_events.id`, set on `placement`, `correction`, `hold-undone` and
      `outcome` events and only on them.
    - A `placement` event, and no other, has `placement` (`'primary' | 'reserve' | 'cut'`), `carried` (0 or 1)
      and `question`. Its `bound_rev` is its decision's. It has a manner (a count, a roll, `without_objection`
      or `consensus`), belongs to a top-level proposal, and has no reconsideration or `as_amended`.
    - A `correction` event has a non-blank `note` (reason) and `ballot` (source) and a `tally_json` (a roll's
      own count, with `roll_json` when it is a roll call). It has no `bound_rev`, consent, consensus,
      `as_amended` or reconsideration.
    - `consensus = 1` is allowed only on a `status` or `placement` event with no count, roll,
      `without_objection` or reconsideration.
    - `without_objection = 1` is allowed only on an event with no count or roll.
    - An `agree` event, and no other, has `from_rev` (a revision of the same proposal). Its `bound_rev` is
      later, and it has no vote, reconsideration or `as_amended`.
    - A `return_to_drafting` event (the release of a consideration) has a non-empty `note`: how the committee
      agreed to reopen the wording.
    - A `held-over` event, and no other, has `held_to`, the date it is held to.
11. **`editions`**: `PRIMARY KEY (set_id, slug)` (the slug starts with the edition's year, §18), `title`,
    `designation` (`'draft' | 'final' | 'supplement'`), `published_by_name`, `published_at`, `snapshot_json`
    (frozen set state + Report/Notice/optional Composite metadata and omission reason, §18).
12. **`minority_reports`**: `PRIMARY KEY (set_id, proposal_id)`, `for_id` (the proposal answered, a foreign
    key in the same set, or the proposal itself for a report on its own decision, §5), `declarer_fingerprint`
    and `declarer_name` (the verified caller; both null for an import's declaration), `created_at`. A
    declaration (§5) is not a wording change, so it is not a revision. The snapshot serves `for`, `declaredBy`
    (the name, never the fingerprint) and `declaredAt`.
13. **`minority_signers`**: `PRIMARY KEY (set_id, proposal_id, fingerprint)`, `(set_id, proposal_id)` a
    foreign key to `minority_reports` (a signature exists only on a declared report), `fingerprint` (64-char
    hex, as in `members`), `name` (the roster name the Worker attested when the person signed), optional
    `note` (what they do not agree with, RONR 51:71; 1 to 500 characters), `created_at`. The snapshot lists
    `{ name, note? }` per signature in the order made (names are not unique), never the fingerprint.
14. **`report_rationales`** (§5): `id INTEGER PRIMARY KEY AUTOINCREMENT`, `set_id`, `proposal_id`, `decision_id`
    (the `status_events` decision it is bound to), `bound_rev` (that decision's voted revision, a foreign key to
    `proposal_revisions`), `heading`, `text` (never updated), `submitter_fingerprint` and `submitter_name`,
    `submitted_at`, `previous_accepted_id` (the acceptance it would replace, an earlier row; null for the first),
    and `acceptor_fingerprint`, `acceptor_name`, `accepted_at` (null until the chair accepts it),
    `decliner_fingerprint`, `decliner_name`, `declined_at` (null unless the chair declined it; never set beside an
    acceptance). Pending, superseded and stale are derived, not stored; a stale row is history. The snapshot
    serves only the acceptances the Report uses, never a fingerprint or a submitter.
15. **`passage_ideas`** holds the stable private UUID, its proposal key, the original adopted
    `(doc_id, base_sha, start_line, end_line)`, question, the selected words it quotes (`quote`, nullable) and
    attested resolution. Earlier adopted hashes remain in `base_texts`, so the original passage stays readable
    after import.
16. **`passage_suggestions`** holds the submission UUID, target key and revision, exact source range and hash,
    source excerpt, replacement and attested author.
    - A phrase range has two UTF-16 column offsets within its first and last source lines. Whole-line ranges
      omit both offsets.
    - A review binds the acting name, date and applied revision, if any. `withdrawn` (0/1) marks a review that
      is the author's own withdrawal.
    - An amendment offer links to the new amendment (`offered_id`). A suggestion that was declined first keeps
      who declined it, and one that was accepted can never be offered.
    - `reason` (nullable) is reserved for why the author suggests it (#217). Nothing writes it, and a restore refuses one.
17. **`review_settings`** (singleton row `id = 1`, §20): `enabled` (`0 | 1`, default `0`), `confirmed_host`
    (the endpoint host the admin agreed to send text to), `model`, `instructions`, `mode`
    (`'button' | 'auto'`), `hourly_limit` (1–500, default 20), `person_hourly_limit` (1–100, default 5), and
    the instance's hourly counter `window_start`, `window_count`. A `CHECK` keeps it off unless `model` and
    `confirmed_host` are set. The endpoint address and key are Cloudflare settings (`REVIEW_BASE_URL`,
    `REVIEW_API_KEY`, §15), never stored here.
18. **`reviews`**: `PRIMARY KEY (set_id, number)`, the latest machine review of one filed proposal (`number` ≥
    1); `set_id` cascades on delete. `state` (`'running' | 'done' | 'failed'`), `run_id`, `model`, `revs_json`
    (`{"<number>": rev}`: what was reviewed), `text` (the reply as plain text, or the failure reason),
    `started_at`, `deadline_at`, `finished_at` (null exactly while running), `kept_json` (only while an
    automatic run holds the row: the finished review it replaces, restored if that run fails or is abandoned).
    Advisory only: read by `GET /api/review` and by the review runs themselves (the in-flight lease and the
    kept review), never by the snapshot, an edition or a report.
19. **`review_usage`**: `fingerprint` (64-char hex, as in `members`; no foreign key), `window_start`, `count`:
    each person's machine reviews in the current hour.

    Tables 17–19 are not in the archive. A restore deletes every `reviews` and `review_usage` row and leaves
    `review_settings` as it is, unless the archive closes an open instance to `private`: that turns machine
    review off and clears `confirmed_host` until an admin confirms the private-instance warning.
20. **`sign_in_state`** (singleton row `id = 1`, §10 "The sign-in list follows the tables"): `lease_holder`,
    `lease_until` (the lease that lets one request at a time read and rewrite the Access policy) and
    `drift_since`, `drift_step` (`'remove' | 'tidy' | 'held' | 'missing' | 'restore'`: the sign-in list may be
    out of step with the members tables). No address and no fingerprint. Operational state: not in the
    archive. A restore keeps its lease. When the Access settings are there, the restore's finish runs under
    that lease (`409 sign-in-busy` while another request holds it) and sets the out-of-step marker (`restore`)
    in the same batch.
21. **`snapshot_body`** (singleton row `id = 1`, "The stored snapshot" above): `engine`, `revision`,
    `visibility`, `body` (the private snapshot JSON).
22. **`snapshot_paths`**: `PRIMARY KEY (set_id, id)`, each filed proposal's JSON path in that body, rewritten
    with it.
23. **`snapshot_edits`**: `PRIMARY KEY (set_id, proposal_id, rev, doc_id)`, an amendment revision's
    `edits_json` against its base text and `eol` (its text ends in a newline). Cascades with its revision.

    Tables 21–23 are derived: any may be emptied at any time, none is in the archive, and a restore clears
    them.
24. **`schema_steps`** (§15 Engine updates): `id TEXT PRIMARY KEY`, `applied_at`. One row `base-<id>` (what
    the database steps start from) and one row per step applied (`NNNN-<name>`). Written by setup and by the
    updater, read by `GET /api/health`.
25. **`update_status`** (singleton row `id = 1`, §15 Engine updates): `notice`
    (`'reinstall' | 'rolled back' | 'failing'`, or null), `version` (null when a `reinstall`
    notice has none to name), `at`. Written by the updater after each run; Admin shows the notice to chairs and admins only. A row with no notice whose `at` is more than two
    days old is read out as `stopped`: the daily updater has not reported (it refreshes `at` after every run
    it finishes, one that errors included), so the site takes no new versions (#142). No address, no
    fingerprint.

    Tables 24 and 25 record what the engine's updater did to this database: they are not in the archive, and a
    restore leaves both as they are.
26. **`rankings`** (§9): `PRIMARY KEY (set_id, fingerprint)`, `ranked` and `left_out` (JSON arrays of proposal
    ids), `updated_at`: one member's own ranking.
27. **`meeting_now`** (§9): `set_id TEXT PRIMARY KEY`, `proposal_id`, `updated_at`: the item the chair's
    meeting is on.

    Tables 26 and 27 are not in the archive, and a restore clears them.
28. **`audit_log`** (§10 "The admin log", §20): `uid TEXT PRIMARY KEY` (lowercase UUID v4), `at`, `actor_id`,
    `actor_name`, `action` (Closed lists, below), `target_id`, `target_name` (both set or both null),
    `set_id`, `detail`. People are roster ids and the names they had then, never fingerprints. No foreign key on
    any column: a removed person and a deleted set keep their rows. Rows are added and never changed: `delete-set`
    leaves them, a restore only adds (below), and only the daily sweep removes them, by age (§10, "Kept").

Comments, status events, report rationales and suggestions are indexed by `(set_id, proposal_id)`.

**Closed lists.** `status_events.event_kind`, `proposal_revisions.reason` and `audit_log.action` each hold a value from a
list in `app/core/` (`EVENT_KINDS`, `REVISION_REASONS`, `AUDIT_ACTIONS`). The Worker holds them to it, not the table: a
`CHECK` cannot be widened by an additive step (§15), so a list in the table would make every new kind a fresh setup. No
request names a value freely, the writers' types and a test (`closedLists.test.ts`) keep every value written on its list, and
a restore refuses any other. The `CHECK`s on which kind of event carries which column stay in the table and hold the
14 kinds in the frozen base; the restore check holds what they leave out. A kind added later may use any column, and the
Worker and the restore check hold it to its shape. Every kind, later ones too, keeps to what a consensus and consent may not
come with and to the three values of `placement` (`steps/README.md`).

### Immediate read-after-write consistency & portable backups

#### Writes

Every endpoint that changes the record executes as a single atomic `db.batch(...)` transaction in D1 and
increments `instance_settings.data_version` in it. It answers with the identifiers it assigned and the new
`dataVersion`, not the record: the browser then reads the snapshot, which already holds the write. These
endpoints are:

- `/api/propose`, and under `/api/proposal/<number>/`: `edit`, `title`, `condition`, `agree`, `placement`,
  `correction`, `rationale`, `rationale/accept`, `rationale/decline`, `rebase`, `fold`, `withdraw`, `assign`,
  `hold-over`, `hold-over/undo`, `alternatives`, `goes-with` and `minority-report`;
- `/api/comment` (and `/withdraw`), `/api/passage-ideas`, `/api/wording-suggestions` and their action routes;
- `/api/status`, `/api/status-group` and its undo, `/api/report-order`, `/api/meeting-order`, `/api/editions`,
  `/api/members`, and the admin mutations.

`/api/rankings`, `/api/meeting`, `/api/review`, the machine-review settings and `reveal`'s log row write outside
the record and leave `data_version` alone.

Initial load and refresh publish through the same revision check. Within one instance, a response older than
the displayed snapshot leaves that snapshot in place. Callers that use the result receive the accepted
snapshot, including when requests finish out of order.

The shared browser write client checks version compatibility before sending and distinguishes four outcomes: a
refusal, an unconfirmed submission, a confirmed save, and a confirmed save whose refresh failed.

- A failed preflight sends nothing.
- After an unconfirmed submission the recovery action reads the record before another attempt. The banner
  names what could not be confirmed and on which proposal, links to it from elsewhere, and the actions it
  holds off say why.
- After a confirmed save with a failed refresh it retries the read only.
- Each screen owns its draft, focus and feedback.

Rules for every write:

- **Concurrency guard (`409`):** The batch begins with guard statements: each is a
  `SELECT CASE WHEN <condition> THEN 1 ELSE abs(-9223372036854775808) END`, which raises an error when its
  condition fails and so rolls the whole batch back (D1 aborts a batch only on an error, never on a statement
  that changed zero rows).
  - The guards re-assert, inside the transaction, everything the write relied on: the caller still holds the
    role (a removal or demotion takes effect at once), the proposal is still at the `expectedRev` and
    `lock_state` seen, and each document's `baseSha` (or each ancestor's revision, for an amendment) still
    holds.
  - A failed guard gives `409` (or `403` when the role is gone) with nothing written, and the client preserves
    the member's unsaved draft in full.
  - Working letters and numbers are allocated by the app and made safe by the unique keys; a collision looks
    again.
- **Filing keys.** Each motion uses the ordinary `POST /api/propose` transaction. An optional lowercase UUID
  v4 `filingKey` identifies that request within its set and author.
  - Keyed amendments include the pinned `parentRev` and check it alongside the base and ancestor guards; only
    `relate` revisions of the parent may lie after it (§5).
  - The proposal and hashes of the filing key and request JSON commit together. A matching retry returns the
    original ID, number and filing revision without writing or scheduling review again. Different content
    under a used key returns `409 filing-key-used`.
  - Archives preserve the optional pair of hashes with the proposal. The snapshot, editions and reports omit
    both.
- **No committee text in browser storage:** Confirmed changes come directly from the Worker's D1 response.
  While separate proposals remain open, their draft group keeps proposal IDs and numbers from confirmed
  filings so authors can resume the group (§20).

#### Portable backups

- **1-click portable backups (`librecanon-backup`):** a backup is one JSON object (`{ format:
  "librecanon-backup", v, exportedAt, instanceSettings, sets, documents, baseTexts, members, memberRoles,
  proposals, proposalRevisions, minorityReports, minoritySigners, comments, statusEvents, reportRationales,
  editions, passageIdeas, passageSuggestions, auditLog }`). Admin downloads it gzipped, as
  `librecanon-backup-YYYY-MM-DD.json.gz`.
  - `instanceSettings` is the one row, the other tables are lists of rows, and an export writes each row with
    exactly the table's columns under their own names (a test keeps the archive's columns equal to the schema's).
  - The archive includes the private passage record and the first filed revision. It holds fingerprints, never
    an email address, but for a person's name that is one (§10, v0.11.0 took them). The D1 schema list above says which tables it leaves out and what a restore does to
    them.
  - Every backup route is a `POST` that requires a same-origin `Origin`, a `Sec-Fetch-Site` of `same-origin`
    or `none` where supplied, and a current instance admin, and answers `Cache-Control: private, no-store`.
- **Export in pages.**
  - `/api/admin/export/start {}` gives the version, the settings and the tables that hold rows.
  - `/api/admin/export/page {version, table, after}` gives one table's next rows (rowid order, at most 500
    rows or about 512 KiB, a larger row alone), checking the caller's admin flag and the version in the batch
    that reads them.
  - `/api/admin/export/end {version}` runs the integrity checks below over the live tables, a step per
    request, until `{done: true}`. A step reads outside a transaction, so a problem it finds is reported
    (`409 invalid-archive`) only if the record did not move.
  - Any change to the record meanwhile is `409 backup-version-changed`. The browser tries the export once more
    by itself and offers no file only if that also fails.
  - Admin shows any integrity problems. For missing decision history, preserve a private copy and verify the
    outcome against committee records or explicit operator confirmation. Reconcile a copy, leave unknown
    wording unbound, and verify restore on an isolated instance before replacing live data.
- **Restore in steps.** Admin accepts gzip and plain JSON files, reads them incrementally and uploads the rows
  into private staging tables in D1: `/api/admin/restore/start {requestId}`, `/chunk {session, seq, items}`
  (at most 500 items), `/seal {session, nextSeq}`, `/validate {session}` until done,
  `/finish {session, confirmOpen?, confirmRights?}`, and `/cancel {session}`.
  - There is one upload at a time, belonging to the admin who started it. A new start replaces an unfinished
    upload from the same admin, or from someone who is no longer an admin; otherwise it is `409 restore-busy`.
  - An upload expires after 30 minutes without a step. Staged rows are emptied when an upload finishes or is
    cancelled. An expired upload's rows are dropped by the next export or restore start or by the Worker's
    daily scheduled sweep (`crons` in `wrangler.toml`), so an abandoned upload does not keep a copy of the
    record.
  - Staging needs free database space for the incoming record while the live one is still there
    (`507 restore-storage-full`).
  - A truncated file, expired upload, concurrent write or full database leaves the live record intact.
- **A long run.** Every transfer step is safe to repeat, and the browser repeats an unanswered one a few
  times; only an unanswered finish leaves the outcome unknown.
  - The repeated steps (`export/page`, `export/end`, `restore/chunk`, `restore/validate`) are not counted
    against an admin's per-person limit (§10), and each stays under Workers Free's 50 D1 queries (a batch
    counts as one).
  - A large record takes a few minutes, and any write meanwhile cancels the run, so it is made at a quiet time.
    The admin reads: "Somebody saved a change while the backup was being read, so nothing was restored. Start
    again. If it keeps happening, take that person's role away first; History shows who." A file is read up to
    512 Mi characters unpacked, and an export stops at the same size. Cancel ends the reading, the upload and
    the checks.
  - Measured 2026-12-05 on Workers Free (temporary instance, invented data up to 27 MB of JSON;
    `wrangler tail`, which drops lines under load): the repeated steps' median CPU was 5–8 ms, 41 of 596
    recorded requests were over the 10 ms allowance (at most 21 ms), and none was stopped.
- **What a restore checks.** The restore validates the archive before replacing live rows:
  - each row's columns, types and size (under a database row's 2 MB). A column that may be null and is not in the
    archive is read as null, so a backup made before a database step added it restores (§15); any other missing column, and
    any unknown one, is refused. A table on the list `LATER_TABLES` (`core/backupFile.ts`: `auditLog`, which v0.11.0 had not) is read
    as empty when the archive lacks it, whichever release made it; an archive that lacks any other is refused;
  - that each event kind, revision reason and log action is on its list (Closed lists, above);
  - that each `*_json` column parses **and has the shape its readers take for granted** (sections, blanks,
    alternatives, tally, roll, instance settings, and each edition as the edition route opens it), because a
    column the snapshot assembler or redaction cannot read would break every reader;
  - that the instance settings pass the settings endpoint's rules (§15);
  - SHA-256 hashes of every document and every `baseTexts` entry, that each document's current text is among
    its `baseTexts`, and that a set holds exactly the documents its config lists;
  - that ids and numbers are ones the routes can reach, and every attested name passes `isStoredName`
    (an email address passes: v0.11.0 took one as a name, §10);
  - that each stored field holds what its write route could have stored: a revision's title, sections, blanks,
    competing versions and Depends on line by the propose route's own parser, a roll and a count by the status
    route's, notes, sources and questions as one line within their limits, a set's config exactly as an import
    stores it, and every time a time;
  - that no text holds half of a character or a hidden one, named by its column;
  - the keys between tables, listed below;
  - each proposal's status and lock, re-derived under §5, and its `state`, re-derived from its withdraw,
    restore, fold and cycle-closed events: a mismatch with the stored values is refused;
  - that the **calling admin's** fingerprint is an admin in the archive's `members`
    (`409 no-admin-in-archive`: no admin self-lockout; this also refuses an archive made under another
    `FINGERPRINT_KEY`).
- **Keys between tables.**
  - A proposal's parent is an earlier proposal, at most 10 deep. Its revisions are exactly `1..n` with
    `current_rev = n`, which the writers' `current_rev + 1` needs.
  - Each revision's `baseSha` resolves to a `baseTexts` entry or an ancestor revision; otherwise a rebase
    could not be computed for it (§5).
  - A revision, comment or event belongs to a proposal. An event's `bound_rev` and `reconsiders_event_id` name
    real ones, the latter an earlier event of the same proposal, and each kind has its own columns.
  - A `target_event_id` names an earlier event of the same proposal: for a placement vote, a decision (a
    decided status, not a reconsideration) of a top-level proposal at the same `bound_rev`; for a correction, a
    status or placement vote with a count; for an `outcome`, the proposal's close; any event's tally is its
    roll's count when it has a roll; a competing version is another filed proposal of the set (one above or
    below the one that names it passes: v0.11.0 stored them, and only the write routes refuse a new one, §5); a
    document's `previous_sha` is among its `baseTexts`; a carried proposal's
    origin gives no hold reason but that of the old proposal's hold that stood at the close (one taken back is
    passed over); for a `hold-undone` event, a
    `held-over` event that no other event has taken back.
  - A `held-over` event has a `held_to` date no earlier than its recorded date, and a note.
  - A `group_event_id` is on a decision of a top-level proposal only, and names an earlier decision, on another
    proposal and fewer than 40 events back, that names none and has the same set, status, date, manner and
    count. No proposal is in one group twice.
  - A `group_id` is on 2 to 20 filed top-level proposals of a set, none of them a declared minority report and no two
    competing versions of each other.
  - An admin log row has a UUID, a time no more than a day ahead of the restore, a listed action, positive ids
    and roster names, a set id of at most 40 characters, and a `detail` of one line of at most 210 (UTF-16
    units). The archive's `exportedAt` is a moment, since the restore's log row repeats it.
  - A minority-report declaration answers another top-level proposal of its set that is not itself one, or its
    own, where that was decided. The declared report is not itself a standing recommendation (§5). It names its declarer by fingerprint and name together or not at all. A
    signature is on a declared report, with a valid fingerprint and name and a reservation the signing
    endpoint would take (§10).
  - A report rationale's proposal is filed and top-level. Its decision is a decision of that proposal and its
    revision is the one voted. Its text and names are valid and its acceptor fields are set together, as are its
    decliner fields, and it is not both accepted and declined. `previous_accepted_id` names an earlier acceptance
    for the same decision and heading, and no two acceptances replace the same one.
- **Known keys only.** Restored archives keep only the known keys of sections and changes, and reads project
  them.
- **How a refusal reads.** A refusal is `400 invalid-archive`. An uploaded chunk lists at most 10 problems and
  a validation step at most 20, each cut to 300 characters. A rule the checks do not look at (a range,
  or a vote opened on no revision) is caught by the schema's own constraints, which roll the batch back and give the same `400` without
  the database's message.
- **Finish.** The validated rows replace the instance state in one `db.batch(...)`, the admin log apart: the
  archive's log rows the instance lacks are added, a row whose `uid` it already holds stays as it is, none is
  removed, and a `restore` row follows (rows older than the log's period leave at the next daily sweep,
  §10). Otherwise restoring an old backup would erase the record of everything
  since. The batch is guarded by the caller
  still being an admin and by `data_version` being what it was when the upload started (a write that landed in
  between is a `409`, never silently replaced). A repeat of a finish returns the same result.
  - The restored `data_version` is the larger of this database's and the archive's, plus one: it keys the edge
    cache, so it only ever moves forward. A restored snapshot equals the exported one except for its
    `revision`, and for the live site's `timeZone` (§15), which stays when the archive names none: setup gives a new
    site one, and a backup from before there was one would clear it.
  - An archive that **opens** the instance (its `visibility` more open than the current one) needs
    `confirmOpen: true` in the body, else `409 confirm-required`, as the settings endpoint does. The Admin
    form reads the chosen file's `instanceSettings.visibility` and asks for the confirmation only then, naming
    both, and ends in the words of the visibility setting (§15). Restore stays off until it is ticked. It shows
    the file's date and its numbers of
    proposals, people and editions first, and how many people have an email address as their name (§10), to be
    renamed in People afterwards.
  - A restore that **gives anyone** the admin flag, a chair's role or a founding grant they do not hold on the
    live site is `409 confirm-required` with the list in `problems` ("Admin: Sam Whitlock", "Chair of Bylaws:
    Theo Brandt", "May import a set: …"), people matched by fingerprint and named as the live site names them,
    or as the archive does with "(not on this site now)". `confirmRights`, the SHA-256 of that list, confirms
    that list and no other; the validated upload waits meanwhile.
- **A restore does not touch the Cloudflare Access policy** (§10). The archive holds fingerprints, not emails,
  so it cannot rebuild the policy.
  - A restored member whose address is not in the policy cannot sign in until the chair re-adds it, and "Check
    sign-in list" (§10) after a restore removes policy addresses the restored roster lacks.
  - When the Access settings are there, the restore sets the sign-in list's out-of-step marker, so Admin says
    so until a clean check. Without them there is no policy to be out of step with, and no check that could
    clear it.
- **Trust in an archive.** An archive is portable only between instances that share `FINGERPRINT_KEY`. An old
  archive brings back members, roles and admins removed since it was made, and the provenance it asserts
  (recorders, names, fingerprints, log rows) is the archive's, not a Worker check: restore only an archive the
  organization trusts.
## 8. Screens

Hash routes, updating `document.title` per route and set (`"<Page or #id Title> · <Set> — LibreCanon"`;
no server-side title rewriting on private sets). Every screen works on desktop, tablet and phone.

### Visual design

**`docs/design/DESIGN.md` is the authority for appearance**: the idea, colour roles,
type, spacing, every shared building block, each screen's layout, motion, wording, a list of things never to
do, and the builder's working method and review checklist. Read it before changing any screen. `app/design.html`
renders every building block and the main layouts (dev only, not shipped). This section keeps the constraints
and each screen's content; where the two disagree on appearance, DESIGN.md wins.

- **Design quality comes first** (§2).
- **Character:** the document is the hero and the interface is its margin. Rule text is set in a serif at
  reading size; everything the software says is set in a sans. Attribution of each change sits in the margin
  beside the text at wide widths.
- **Colour:** the Libertarian Party's brand colours (Gold `#fed000`, Gray `#56565a`, Black `#231f20`) are held in
  one `--brand-*` block in `tokens.css` so another organization can change them there and nowhere else. Gold
  marks what a person has selected and the one primary action of the active layer; it is never text on a light
  ground. The LNC's Torch Eagle logo is not used; the wordmark is type only.
- **Targets:** desktop, tablet and phone. No projector is expected for now: Present mode keeps working, with
  large type and not a separate layout, but gets no design effort beyond the shared type and colour.
- **Scope:** layout and interaction are in scope, not only appearance; behaviour and content stay as specified:
  - a persistent shell (app bar; a bottom navigation bar on phones);
  - a selection tray on Proposals;
  - a selection rail and margin notes on Combined. The rail has **Select all** (**Select all shown** under a
    filter) and **Clear selection**; withdrawn proposals are never added;
  - segmented controls for view switches, and dialogs and sheets for editing.
- **Plain CSS only.**
  - `tokens.css` holds custom properties for colour, space, type scale, radius, shadow and duration; `ui.css`
    holds the shared building blocks (button, chip, field, row, document, shell). Svelte scoped styles cover
    only a screen's own layout, using tokens.
  - No CSS framework, no icon font and no animation library. The few icons are inline SVG.
- **Two self-hosted webfonts.** Source Serif 4 for rule text and titles, Schibsted Grotesk for the interface;
  variable, Latin subset, `font-display: swap`, metric-matched fallbacks. They are served from the site's own
  origin (the CSP is unchanged, §10). No third-party font service.
- **Color.**
  - The palette is defined as roles (paper, ink, line, gold, insert, delete: DESIGN.md §3), with light and dark
    themes through `light-dark()` and `color-scheme`. Neutrals and redline colours are in `oklch()`; the three
    brand colours are the brand's exact hex values.
  - Redline colours pass WCAG AA contrast in both themes, and never rely on colour alone. Insertions are
    underlined and deletions struck through (§6).
- **Layout.**
  - Mobile first, with fluid type and spacing through `clamp()`.
  - Container queries make components such as the proposal row and the redline adapt to their space, not the
    viewport.
  - Touch targets are at least 44 px.
- **Motion.**
  - Motion explains a change of state and uses the duration and easing tokens (DESIGN.md §9); nothing decorative.
  - Route changes get same-document view transitions where supported.
  - Respect `prefers-reduced-motion`.
- **Support floor.**
  - The core look uses only Baseline "widely available" features.
  - Newer features (view transitions, `@starting-style`, anchor positioning) are progressive enhancement.
    Without them the page is still complete, just plainer.
- **Perceived speed** matters more than looks on a bad connection.
  - Paint the app shell immediately, with a skeleton for snapshot loading.
  - Make no layout shift when data arrives.
  - Show clear offline and failure states, never a blank screen. A rate-limited write is reported inline on
    the write.

### Text context, focus and selection

**Text context.** Reading surfaces explicitly identify **Adopted text**,
**Proposal**, **What-if combination**, or **Committee report — [edition]**, as applicable.
Combined carries a short, persistent explanation: selecting proposals and blank candidates explores
possible wording, not votes, recommendations or changes to adopted text. "Combined cleanly" means
no blocking text conflict, not substantive compatibility or procedural admissibility; when the selection
holds declared alternatives it reads just "Combined", since choosing between those is the point (#148). So it does
while a selected proposal names others that are not selected. Combined then says which: "#P’s Depends on line names
#N (recommended) and #O (still to decide), which are not selected." and "#P goes with #Q (still to decide), which is not
selected." A parent an amendment pulls in counts as selected, and an amendment whose words its parent holds is in its
parent. **Add them** selects those that can be, without one that competes, itself or through what it amends,
with what is selected or what else could be added; it is absent
when none can, and in a glance, which leaves the held selection alone. Nothing is selected by itself.
Use quiet context text, not another warning panel; existing navigation and workflows stay.

**Focus.** A screen opened by following a link starts at its top, and after any in-app navigation to another
screen its heading takes focus (a link to a section, line or edition, and the Proposals row left by, take it
instead). The first load, a selection change and a background refresh move nothing.

**Selection.** On Proposals and Combined, the parsed route owns the active selection. The screen,
selection tray and navigation count use the same value. One navigation operation updates
the route and URL together. Opening a shared link, reloading, or using Back or Forward
restores the selection encoded for that route, including an empty selection. Combined
links also restore encoded order, blank choices and presentation mode. Other screens
may remember a selection in memory for the same set only. A sign-out, or a change of account (including to
one not on the list), forgets that selection and the Proposals list's search and filters.

### The screens

1. **Proposals** `#/<set>` — grouped by article (computed from the diff, not metadata), with a
   filter by section or plank.
   - **Row.** Checkbox (none on a proposal that cannot be selected), `#id` (a link to the proposal, not a Tab
     stop: the title is the same link), title, status, the touched location as a short citation (`Art. VII §4`; a
     numbered rule heading keeps its own token, `Rule 8 §1`; a heading with no number stays whole; in a set of
     several documents one after the first is named before its places, `Art. II §4; Operating Policies 1.2`),
     proposer, parent / alternative chips, comment count, an indicator when it conflicts with the current
     selection, and, for the chair or an admin, a badge when the procedure is exceptional.
     - Amendments nest under their proposal. A withdrawn amendment is not counted in its proposal's
       "N amendments".
     - A row's chip is the status alone, with “as amended”, “if time permits” or “removed from report”; the tally and
       manner are in its tooltip, and on the proposal page and Reports.
     - A row in the default status shows no status chip, unless it is withdrawn or its vote is open. In place of
       the status: **Held over until <date>** while a hold stands, **In #M** where its words are in its parent,
       and on a closed one its outcome, never gold, with the committee's decision as a plain line.
     - A row names each competing version with where it stands, and **Also on this passage** (where it
     changes several places, **Also changed by**, each with the places shared), standings as on the proposal page. Where
     every row under an article heading names only others listed there, the rest there are its own family or its competing
     versions, and one place is common to all, the heading says it once instead (“All change the same section.”, “Both …”
     for two, the document's own word). Not under **Decided** or **Next meeting**, and no line naming places or a competing
     version of what an amendment amends is ever dropped. One filed for
     somebody else says “Suggested by …” beside the author (never on a redacted instance, §20); one the committee
       decided against shows the decision's reason on one line; one carried over says “Carried over from 2027
       (#S)”; the meeting's item says **Before the committee now**, or **Just decided** (§5, Members' line).
     - A row says **Report item N**, the number Reports prints, only where the saved report order names it or
       what it amends.
   - **Filter chips.** They are filters and need not add up to All: an amendment folded into its proposal, or one
     already in the adopted text, is under All only and says so on its row. **All** is always drawn. Every other
     chip is drawn once it lists something or is chosen, then stays for the visit, disabled at 0 unless chosen, so
     none moves under the pointer. They are filters, not screens, and read nothing new, except as noted for **Not
     yet taken up**. There is no chip per configured status (#148: the row grew with every status an organization
     adds, and nobody in a seven-person live round used one); **Decided** shows each item's result.

     | Chip | Lists |
     | --- | --- |
     | **All** | Every proposal in the cycle shown, but what is open and was decided against, and whatever is under one: those are under **Decided** (an undecided amendment under one is on its proposal's page), and any search shows every match, those among them. A declared minority report asking for adoption stays listed, signed or not, where the set allows them. The meeting's item stays while its row says **Before the committee now** or **Just decided**. A closed cycle keeps everything. |
     | **Awaiting decision** | What Reports counts as still to decide (item 6 below): nothing held over to a later day, and nothing under an item already settled. |
     | **Mine** | Proposals and amendments filed under the reader's roster name, withdrawn ones left out; another person's amendment to one of them is theirs. Names are what the snapshot shows, so it is empty on a redacted instance, and a signed-out reader's kept choice falls back to All. |
     | **Next meeting** | The agenda a meeting started now would have, in its order (§5), and under it “Held over to a later day” with each item's date and reason. **Copy list** copies one line an item. The chair and an admin have **Set meeting order** there. |
     | **Decided** | Open proposals with a standing decision, so none in a closed cycle, grouped by that decision's date, newest first, in place of the article groups. Nothing nests, so an amendment sits under its own decision's date. |
     | **Held over** | What Reports lists under “Held over”: held to a later day and still undecided. |
     | **Updated** | Changed since this browser last saw them (opened, or as they stood at its first visit): every row that carries the "Updated" mark (§9), a withdrawn one included. Opening a row clears its mark, so it has left the view on return. **Mark all as seen**, beside **Clear filters**, marks the rows listed as if each had been opened: new comments and wording not yet read stay new, and those proposals leave Text's **Since your last visit** too. It then goes to **All** with the search and article kept, puts the focus in the search box and says “4 marked as seen.” Where this browser cannot keep the marks it stays and says “Could not save that in this browser.” |
     | **Not yet taken up** | Open proposals still in drafting that have suggested wording nobody has taken up (accepted, dismissed, withdrawn or offered as an amendment). |
     | **Goes with** | Proposals that go together (§5), each group under a heading of its own. Drawn only where there is a group. |
     | **Withdrawn** | Withdrawn proposals. |

     **Not yet taken up** is only for people with a role in the set. It comes from the same private activity read
     as the "N suggested wording" links (§20), is read for every proposal in the cycle, and is absent for
     everyone else. The activity read carries an `open` flag per suggestion for this, behind the same role check
     and adding nothing a role holder cannot already read.
   - **Search.** The search box says what it finds (a person only where names are shown). It
     looks in the id, title, person, reasons, proposed wording, Depends on line and what it goes with. It selects its text
     when it takes focus, so typing replaces the last search. A number
     typed in full (`#4.1` or `4.1`) finds that proposal and its amendments, not every title or wording that
     contains it. When a search narrowed by a filter or an article finds nothing, **Search all proposals** drops
     those and keeps the search (it stays in the cycle shown). **/** puts focus in the search box from anywhere
     on the screen but a field or a dialog. **Skip to search** comes directly after **Skip to content**, and
     clearing the filters or the search puts focus in the search box. On every screen, **Home** scrolls to the
     top and takes focus there with it, except in a field, a sheet or a box that scrolls by itself; and a
     floating menu is walked with Tab or with the arrows, Home and End, which do not scroll the page: Escape
     closes it and goes back to its button, and it closes when the focus leaves it.
   - **Article filter.** It lists every article of every document in document order, each with the count of
     proposals the current status filter and search leave under it, and groups follow the same order. It matches
     every article a proposal touches, in any document, and lists it once, under the chosen article. With several
     documents each is headed by an entry for the whole of it (“All of Operating Policies”), which counts a
     proposal once; its rows stay grouped by the first article they touch there. An article nothing is proposed
     for says "Nothing is proposed for Article IV.". A search that finds nothing shows only “No matches.”.
   - **Counts.** The summary line's first count is the number listed; under a search it reads “0 of 6 proposals
     match “pet””. A status count says how many of them the adopted text already has: “19 recommended (1 already
     in the adopted text)”. It and the line's status counts cover only the proposals listed under the current filter,
     search and article. So does “N updated since your last visit”, except under **All**, where it counts what **Updated**
     does, so that a rejection **All** leaves out is still announced. Under **All** the line also says how many were left
     out for being decided against (“3 not recommended”, in the set's own labels), each a link to **Decided**. “N in all”
     and “of M” count every proposal not withdrawn, those among them. Under **All**, without a
     search, a proposal's “N amendments” counts only those listed. The chip counts follow the article only, so
     typing a search never moves them. Whenever a status filter, search or article narrows the list the screen
     says "Showing N of M proposals, narrowed to …" with a **Clear filters** button, so a filter kept in memory
     after leaving the screen is never invisible. That line and the header say what they count (proposals, or
     proposals and amendments when the cycle has any).
   - **Newly changed wording.** A row whose wording changed today or yesterday says “Wording changed today” or
     “Wording changed yesterday” (the shared mark, §9) where its “Wording changed” link stands, never beside it.
     It is that link where the reader had read the wording before it changed and has not read the change, else plain
     words; the tooltip of those reads “Changed 9 Dec 2026, 19:42”.
   - **Conflicts.** Each open row shows "conflicts with #F", a link, or "N conflicts": other open proposals, not decided against, that it
     hard-conflicts with in a pairwise merge. An amendment under one decided against is not
     counted either, here or on any other screen, until that decision is reopened (one to a declared minority report is).
     Its own page says what it “would have conflicted with”. An amendment and its own ancestor are never counted, nor is an
     amendment whose words are in its parent (the parent clashes for both), and soft
     conflicts are not. Unselected rows say "conflicts with your selection", and the summary line counts the listed
     proposals that are in conflict ("N in conflict").
   - **Kept view.** Search, filters and the chosen cycle are kept in memory per set; coming back from a
     proposal, by Back or a
     link, restores them and brings the row left by into view with focus. They are dropped when the account
     changes or at sign-out, and kept across a failed session lookup. The cycle lasts while the reader stays on
     the list and on proposals' pages: from the top bar or any other screen the current cycle is shown. The top
     bar's **Proposals** opens the list at its top.
   - **Latest recorded.** Above the list, the newest decision that still stands, agreed wording or carried
     placement on the proposals of the cycle shown, with its date (highest event id), derived from the record
     with no write of its own, so on a call a person who lost the thread can see which item the committee last
     acted on.
   - **Print** puts the listed proposals on paper, as filtered, whatever is ticked, and the selection
     bar's **Print N selected** puts the ticked ones, headed “N of M proposals, selected”: each with its number,
     title, author, status, reasons and redline (changes only), and nothing of the page chrome. Under **Decided**, the
     listed packet follows the same dates. Each date's group there also has
     **Copy for the minutes** (§5) for anyone with a role in the committee and for an admin, and **Copy short
     list** (one line per item: number, title, result) for everyone else, and for all while a search or an
     article narrows the list, so that part of a day never passes for the whole. For those with the minutes
     button, while anything stands decided, a day the committee acted on with no standing result has its
     heading too, at 0. Print stays the full reading packet.
   - **For the chair of the set or an admin:** **Select recommended** (effective placement, §5; disabled with an
     explanation when none apply) and **Set report order** (drag a row by its handle, or move up/down, over the
     recommended top-level proposals; §5 Report order).
   - **Starting a proposal.** A visible, quiet **New proposal** action starts drafting without selecting text (§9),
     including when the set has no proposals. Signed-out viewers see **Sign in to propose**; signed-in people
     without proposing rights do not see a creation action; one who may comment sees **Suggest a change**, a
     link to the document (§9). Someone signed in with no role in the set reads “You have no role in this
     committee: you can read, not propose.” The selection tray's action ("Read in
     context" for 1 proposal, "Combine N proposals" for 2+) remains the screen's gold primary action.
2. **Combined** `#/<set>/combine?sel=2,3,4.2&order=2>9&blank.4.1.X=10` — the **what-if workspace** (#23): it works
   from the reader's own selection and Export covers only that combination, saying why when conflicts disable
   merged text (Markdown, Copy as plain text and Print alike). Both text exports open with the what-if notice.
   The committee's outputs that ignore the selection (Report, Notice, interim record, editions) live
   in Reports.
   - **Parts.** Selection rail; document; conflict panel; procedure summary; Share link (the URL; on a private site
     the confirmation adds that only people on the sign-in list can open it); Export;
     **Present** toggle (large type, no top bar, the text using the width, `n`/`p` jump between changes). A
     blank's chooser stands at the blank it fills.
   - **Views.** Redline / Clean / Changes only. Opened with one proposal, not presenting, it is Redline, scrolled to
     the first change; otherwise Changes only, each passage under its article and section headings. The view does
     not change by itself as the selection does. **Clean** stays clean while numbering is unresolved: the warning
     above the document says why, and merged-text export stays off.
   - **What can be selected.** A proposal with a standing decision that keeps it out of the package (Cut, say, or
     a rejected amendment) or under one, and one folded or closed, cannot be selected: like a withdrawn one it
     leaves the selection, the badge and the count, and the Proposals list draws no box for it; the selection bar
     says once why one left (“#Q left the selection: it was not recommended.”; “no longer recommended” where an
     earlier decision had recommended it). Combined says it in the same words, with its warnings, until the
     selection changes. A minority report that asks for no change cannot be selected either. **Read in context**
     on a proposal that cannot be selected (an open one; a closed one has none, §19) draws it alone under its
     status label, never as combined, from that link only; the held selection stays.
   - **Mixed selections.** Where some of the selected proposals are recommended and others are not, the summary names
     the ones that are not. Of amendments, which are never "recommended", it names only a rejected one (decided, and
    not to be folded in), by its status label. Where the selection holds only recommended proposals and at least half
    of those that can be selected are in it, the summary names the ones that are not (“2 recommended proposals are
    not selected: #N, #O.”) with **Add them**. Nothing is remembered about how the selection was made, and a **Read in
    context** link says nothing of this.
   - **Contents and empty state.** It has the same contents list as Text for long documents, closed until opened so
     the proposals' checkboxes come first. Its empty state offers **Load recommended proposals** (the same rule as
    **Select recommended**). **Skip to the combined text**, first in the side list, and **Load recommended proposals**
    put the focus on the text's heading.
   - **Procedure summary.** Headed **Vote needed to adopt**, it is one line above the side list: the heading and
     the configured `label`, or, where the changed documents' rules differ, one `label` for each rule, strictest
     first, each saying on hover which document it is for. Opened, it names the articles it answers for, then
     gives the configured rule `detail`; where the changes fall under more than one rule, each document is listed
     with its own, strictest first (both are organization data, never engine text). It is not drawn with nothing
     selected.
   - **Insertion order.** Adjacent insertions at the same base line explain their order in plain words using the
     document's `title`, and offer **Swap order** only when selection order breaks the tie (§6; plain text before
     headings is fixed). Once swapped, the button reads **Restore order** and returns to the default order.
   - **Editing.** Text is selectable for highlight-to-edit (§9): **Propose a change** and **Amend #x** open the editor
     with a local copy of the selection, blank picks and insertion order as its starting sources (§9 Working
     passage); the editor never writes them back.
3. **Proposal** `#/<set>/p/<id>`
   - **Wording.** Directly below the title and metadata, show **Proposed wording**
     before justification, problems and notes. Show each affected passage as it would read in
     the proposal's current revision, with its governing heading. For a deletion with no
     replacement, identify the passage as removed. A sentence struck while the rest of its passage stays is named
     under it (“Strikes: “…””). An adjacent **Redline** control shows
     the exact edits, retaining **against #M / against the adopted text** where applicable. Both views
     identify unresolved blanks.
   - **After it is decided against, or changed.** A proposal the committee decided against heads its wording
     **Wording the committee turned down** and opens on **Redline**; while it is open, a top-level one also says “The
     current rule stands.” under its facts, with **See it in the text today**. A wording change that arrives while the
     page is open says “The wording changed while this page was open.” above the wording; one's own save says nothing.
   - **Comments on the passage, and a missing reason.** Under **Discussion**, one line for each place the proposal
     changes that has unresolved comments on the adopted text (“1 comment on Art. IV §5, the passage this changes”)
     links to it on Text. It is a count, never the words; suggested wording is not counted; only a reader with a role
     in the set sees it (§20). An open proposal with no reason offers its author **Add a reason**, which opens the
     editor at “Why?”.
   - **Rest of the page.** Blanks and candidates, amendments with their decisions, alternatives, the proposals that
     depend on it (§5 Condition) and minority report if any, comments, and the actions below. An open top-level proposal not yet decided also
     has, while the set's `convention` date (§11) is still ahead, a "Next:" line (the committee decides, then it can
     go to the convention on that date).
   - **Held over.** A held-over proposal says so, with the date and the reason, at the top of its page.
   - **On a phone** the background lines (procedure, origin, next step) fold under **About this
     proposal**.
   - **Printed**, the page carries the set's name and the print date and leaves out the action buttons, the
     wording switches, the comment box, and the committee's pending explanation drafts and their form.
   - **After filing.** Filing a proposal ends on its page with “Filed as #A. The committee can see it.” Filing a
     passage idea says the same on the idea’s page.

   The actions sit in **two zones** (#10).

   **Stage and decision** holds the next lifecycle step the person may record (the chair's step, §5), and no other
   action. It states the current stage in plain words taken from the configured status and the lock state:
   - “Open. Its author can still change it.”;
   - for a declared minority report, “Open: a minority report, its wording frozen and open to signatures”;
   - “Folded into #N”;
   - “Vote open: the author cannot edit it; the chair can record agreed wording, or a member can propose an
     amendment”;
   - a recorded decision, with its tally; its wording is under History.

   The step has no gold button, because it offers several outcomes and none is the expected one (#182; DESIGN §8).
   While a decision can be taken there (the vote can be opened, or is open), the chair's Comment is quiet as well: the thing to do there is
   the decision (decided 2026-12-31). A member's gold button is Comment.

   **Take part and read** holds every other action. Under the desktop width the author's **Edit**
     stands on the pinned bar, not under **⋯**. In view:
   - **Read in context** (opens Combined with this proposal selected, or **Add to combination** when a selection is
     active; a closed proposal has **See it in the text today** instead, one link for each document it changes,
     §19);
   - Comment and Amend; for the author of an undecided proposal Comment and **Edit**, with Amend under More. A
     person who may not propose but may suggest wording has **Suggest wording** instead of
     Amend, on an amendment too;
   - **Update** or **Update to the current text**, on a proposal on an earlier text, for those who may (§5);
   - the chair's **Competing versions**, when there is something to tick (§5);
   - **Goes with**, for the chair and for the author of either proposal (§5);
   - **Add my name**, on a minority report the person has not signed, where it is the gold button.

   One **More** button holds the rest the person may do; a single such action is its own button, not a menu of one
   (a chair otherwise saw eight near-equal buttons):
   - **Set status** (statuses that decide nothing). Its sheet says it only marks where the proposal stands and that
     the decision records the outcome;
   - the chair's **Record a placement vote** on a recommendation in the package;
   - **Record as agreed wording** (the chair, on an undecided item with no amendment below whose vote is open and no
     adopted one still to fold in; everyone else who may propose, and the chair while recording has to wait, gets
     **Try out a wording**, the same preview, which tells the chair what it waits for, §9);
   - for the author, Edit, only on an unlocked draft, and not while it is behind its text with a vote open on an
     amendment below (nothing could be saved until that vote ends; Update still works);
   - for the author or the chair, Withdraw, only on an unlocked draft, and Restore after a withdrawal (§5);
   - the minority-report and re-file actions.

   **Timelines.** The history is followed by a **Placement** timeline of placement votes (each with its question,
   outcome and manner, any count corrections, and "Applied to a decision that was reopened" when its decision no
   longer stands), then a **Wording** timeline of considerations, agreed wording and releases (§9). Each history entry
   with a count lists its corrections under the original count. The step corrects the count of the decision that
   stands, and **Correct the count** on a placement vote corrects that one; a count that no longer stands is not
   corrected, because nothing reads it (§5).

   **Cited elsewhere** (#201): directly under the wording, one folded line for the whole proposal, "Cited in 3 other
   places", counting as the editor does (§9 In this proposal). Opened, each row links the place to its line on Text and
   gives the citing sentence in plain words; the first 20, then **Show all N**. Everyone who can read the proposal
   sees it, on an open one, vote open and decided included. A closed, withdrawn or folded proposal, one drawn on an
   earlier text, and one nothing cites show no line. It never prints, and nothing of it is in Combined, the
   Report, the Notice or a packet.

   On **Text** (#221) the open note of a proposal drawn there carries the same folded line, above what it
   conflicts with and under the same conditions; an amendment's row does not. A heading's “…” menu holds
   **Cited in N other places** when an adopted provision names that heading, for everyone who reads the text. It
   opens the list under the heading, one heading at a time, kept while its links are followed, with **Close**. It
   answers what points here, so it counts citations of that heading only: a section does not count its article's,
   nor an article its sections', and a line inside the heading's own section or article is left out. The number can
   therefore differ from the one a proposal changing that section shows (§9).

   **Machine review** (#70, §9, §20): on an open proposal, when review is on, a section above Discussion shows its
   latest review to anyone with a role in the set or an admin, labelled "Machine-generated suggestions from <model>,
   for revision <n>. They advise only; nothing has been changed.", with "The wording has changed since this review."
   when the revision moved on and the fixed failure words when it failed. Members and the chair get **Review wording**
   (then **Review again**; **Reviewing…** while it runs). The section never prints, and nothing shows while review is
   off, on a closed proposal, or to someone the Worker refuses.
4. **Text** `#/<set>/text[/<doc>][?line=N][&view=adopted][&note=<id>]` — the current text of a
   document with every open proposal drawn in it (a picker when the set has several; the navigation
   uses the document's `kind`, e.g. Bylaws or Platform). This is the screen a set opens on (#119).
   - **Drawn** means every open proposal not decided against, recommended ones included. An
     amendment is never drawn in the text: its proposal's note has a row for it. A proposal in conflict with the
     adopted text since it moved cannot be drawn: the count line names those (“2 more are not shown because they no
     longer fit the adopted text: #B, #L.”).
   - **Decided against** (#182). A proposal the committee decided against, or removed from the report by a
     placement vote, is not drawn but keeps its note, which says so, without **Show only this** or **Hide in the
     text**: a result recorded by mistake is reopened where it was recorded. An amendment decided and not adopted
     counts as decided against as well, so it does not show as a conflict with its proposal.
   - **View switch.** **With proposed changes** (the default) and **Adopted text only**
     (`view=adopted`); **Report** beside it is a link to the set's reports; below 56rem it is under **More** (on
     a phone Reports is also a tab). Adopted text only draws no suggested
     wording and no open counts in Contents; comments stay. **Copy link** keeps the view. Printing shows the
     adopted wording. Under **More**: **Download (Markdown)**, **Download adopted text (Word)** and **Print the
     adopted text**.
     Where the set has two to four documents, the switch between them is a row of buttons before Contents in the tab
     order.
   - **A visitor** (nobody signed in, or not on the list) reads one line under the title: “You are reading the
     committee’s record. Only committee members can comment or propose.”, and “Names are hidden.” on a
     `redacted` site. A selection offers them nothing, on any screen; the bar's **Sign in to take part** (**Sign
     in** under 64rem) is the way in.
   - **Notes.** Each drawn proposal has a note beside the passage it changes (under the paragraph
     on a narrow screen): author (“Suggested by …” beside the author where someone else filed it; never on a redacted
     site), `#id` and title, which opens to the reason (“No reason yet.”),
     what it competes with, the agreed-wording date, its comments, and one row of actions: **Comment** and
     **Change the wording** (§9) for those who may (it reads **Suggest wording** for someone who can neither save,
     record nor amend), and behind the row's “…” **Show only this**, **Hide in the text**,
     **Open proposal** and, for those who may, **Withdraw proposal**. A reader with neither button has those as
     plain buttons in the row instead.
     - A note also says where the vote stands, and holds the chair's step (§5; #182).
     - Each amendment has its own row in the note: its number, its word changes, where it stands and its own step.
       The row stays once the amendment is decided, and reads “Not yet folded into #7, so the text does not show
       it.” until it is.
     - A section added after a paragraph has a row and a note of its own, beside its heading, and is drawn with
       the number it would take, as on its proposal's page. An open note names the others that change the same
       section, with **See them combined**, which opens them in Combined; where the proposal changes more than one
       place, each is named with where (“Also changed by: #K (recommended) at Art. III §2; …”). It names the
       places it changes in the set's other documents (“Also changes …”), each a link to its note there. Folded,
       it names a single amendment to decide by its title and counts several.
     - `note=<id>` opens that note, its head at the top. Hide and Show only are not in the link and last until
       reload. While one change alone is shown, its note offers **Show all** in place of **Show only this**; a
       document with one drawn change offers neither.
   - **During a meeting** (§5) the header says so in place of the view switch, the current item's paragraph has the
     gold rule, and its step is in the bar at the bottom.
   - **Whose words.** Where two or more proposals mark one paragraph, each changed place is followed by its
     proposal's number, and a sentence redrawn from several lists what each made of it (§6).
   - **Competing versions.** Where proposals hard-conflict, each version is stacked under the paragraph, never
     inside it, under “N proposed versions · #A #B”, and each note says which it conflicts with. A reason over
     six lines is cut there in a note, with **More** to read it. Which are open
     is kept in memory while the tab lives.
     - A sentence that a version adds to the same paragraph is drawn inside that version, not beside the conflict as
       if it passed with either.
     - Where a version rewrites headings or paragraphs, the adopted ones stay, all marked, with one list after them;
       in a meeting the current item's version stands in their place, block for block.
     - Inside a version an unchanged line is drawn once, as unchanged, and an added, struck or changed line is marked
       at its own place, whether or not the number of lines changes.
   - **Yours.** Above the text, the signed-in person's own proposals, “no reason yet” where the
     reason is missing, **Restore** on a withdrawn one, “earlier text” or “no longer fits” on one its author can
     bring up to date, and “in #M”. A `redacted` instance names no author, so
     it shows neither this nor the author's own buttons; the chair's stay.
     Someone who cannot propose (an alternate or non-voting member) gets their own suggestions there instead
     (“Your suggested wording on #L”), each with what became of it; someone who can propose sees those still
     open below their proposals:
     - suggestions on proposals (from the activity read, redacted instances included): “open”, “accepted into #X”,
       “declined”, “put to the committee”, “withdrawn” or “closed with #X”;
     - wording sent from the open document's adopted text: “open”, “no longer fits” (its passage changed since,
       and only its author can suggest it again) or “resolved” until it is filed (the list read
       marks the reader's own by fingerprint), then “accepted into #X” or “closed with #X”.
     - Past five rows, four show and the rest fold under “N more”; a row with **Restore** stays.
   - **Counts and hint.** The contents list names the document, with the switch to another (where the list stands
     beside the text it is the only switch; on a phone the switch is over the title, with short names), and says
     “· N open” beside an article with open proposals; where none is open but the text still marks a change, “· N
     decided” or “· N held over”. Under the title, a status line counts the changes shown and offers **Show all**
     when any are hidden, and one hint line says what clicking or selecting does.
   - **Addresses.** An address without a document shows the first one; the navigation's link, and the others back to
     the text, name the document last read. `?line=N` opens a section (citations link with it), and **Copy
     link** in a heading's “…” menu copies that address with the heading's words (`&at=`, without its number,
     under those of the heading above). The link then opens that section wherever an import has moved it, or
     says that it is not in the text under that name. The words are compared with the record and never shown. A
     link without them opens its line.
5. **Sign-in** (in place)
   - **Session checks.** The browser asks `/api/session` at load and again whenever the window regains focus.
     The rights held stay until it answers (30 s at most) and an unchanged answer changes nothing, so an open
     form survives a closing file picker; a refused, failed or unreadable answer drops them. A visible tab where
     someone is signed in, on the list or not, also asks once a minute, so a page left open learns that a role
     changed or the person was removed, switched or signed out; there an answer that never came, a 429 or a
     Worker error changes nothing, and when the session has ended the record is read once. A private read that
     returns meanwhile waits for the answer before anything is shown or forgotten under the old name, and a
     refused one asks once more who is signed in: if it is someone else, nothing is forgotten. The Worker
     authorizes every request regardless (§20).
   - **Sign in** checks `/api/whoami` and `/api/session` (backed by D1 `members` / `member_roles`); when not yet
     authenticated through Cloudflare Access (including on `public` or `redacted` instances where `/` is open), it
     navigates top-level to Access-gated `GET /api/login` (`303` back to `/`, restoring the route hash) rather
     than reloading ungated `/`. It is never a control that does nothing and is present on every screen while signed
     out, the set picker included, where the top bar's button reads **Sign in to take part**. Write surfaces
     carry the §10 permanent-record notice inline.
   - **Not on the list** (#21). A person who passes Access but is not in the tables (`403 not-on-list`) is told
     which address is signed in, read from `/api/whoami` and held in memory only, with **Sign out** in place of
     every Sign in. On a private site that is the whole screen: “You are signed in as joel@example.org. That
     address is not on this site’s list. If you were on it before, the chair or an admin may have taken you off.
     Proposal drafts and comments you typed while signed in are kept on this device, unless you signed out. Sign
     out to try another address.” After a refused read the page asks who is signed in before it gives a reason,
     so no other message comes first. It asks again every 30 seconds while in view, and shows the record once
     the person is on the list. On an open site they read as a visitor does, under one line: “Signed in as
     joel@example.org, which is not on this site’s list.” Where this browser holds that person's unsent wording,
     each draft is listed, can be opened to read, and has **Copy** (its title, document, the words it replaces
     or stands next to, the wording and its reasons as plain text; "Wording copied."). The list reads storage
     only; nothing can be sent from there.
   - **Person menu.** It shows the roster name, the role in the active set (plain labels, not the role tokens; the
     admin flag is named separately, and where no set is active (the set picker, an unknown route), only the name and
     the admin flag show), Theme, and **Sign out**. From 64rem the role's name also stands beside the initials
     in the bar (“· Alternate”).
   - **Sign out**, after one confirmation when unsaved wording or a typed, unposted comment exists, removes the
     browser's unsaved wording (`librecanon/draft/*`), the tab's unposted comments and the stored return route, then
     navigates top-level to Access's logout (`/cdn-cgi/access/logout`): a navigation, so the CSP is unchanged (§20).
     Sign-out also drops the held record and discards reads in flight (a public record is read again, a private
     one shows the “cannot read” screen, §9 Access), and a save in flight cannot touch the next session.
   - **Whose draft, whose save.** Drafts are keyed by the signed-in person (`librecanon/draft/<activityOwner>/…`), so
     the next sign-in on this browser never restores them. Every save carries `x-librecanon-owner` (the person the
     browser began the save as); the Worker refuses `409 identity-changed` when Access now names someone else, and
     with no session held the browser sends nothing ("You are not signed in here. Sign in again to save.").
   - **Verified on the sandbox** (2026-11-20; Access covering the whole hostname, emailed-code sign-in): after Sign
     out, opening the site asks for an address again, so no team-domain logout redirect is needed. Not yet
     verified (#30, #72): a passkey sign-in, and an instance where Access covers only `/api/*` (whether
     `/cdn-cgi/access/logout` is then honoured).
6. **Reports** `#/<set>/reports` — editions of the cycle's published documents, with
   history and comparison (§18). `#/<set>/reports/<slug>` shows one edition;
   `#/<set>/reports/latest` the newest of the current year; `#/<set>/reports/compare/<older>/<newer>` compares
   two (**Compare editions**, chosen from the published editions). Reports is the **official-package hub** (#26) and is
   always in the navigation, including before the first edition. The screen reads the record again while it is
   open, as the Proposals list does (§9), and once more before each download; it sends nothing else (§20). Its
   heading names the set.
   - **Live draft.** Without an edition in the address it shows the live draft preview for the effective
     package (§5): a **Report** / **Notice** / **Full text as amended (unofficial)** switch, with Print, under a
     "Live draft from the current record — not a published edition." line, which links to the latest edition once
     one is published this year. A line above the draft says what the page is for. The live preview omits the
     Interactions appendix that a published edition carries.
   - **Reasons and minority reports.** Each package proposal lists its reasons (each template heading with its
     accepted explanation) and points to its minority reports, which follow the package in their own section (the
     ones an edition would print: `publishableMinority`, the same filter `freezeEdition` uses). **Minority reports**
     is drawn for a member or chair, with **Write a minority report**, whenever a decision can be answered, even if
     no report exists; that empty section does not print.
   - **Downloads and publishing.** The interim record download (#12; the .zip button's tooltip says what it holds:
     the report with the comments on every proposal, the record as data and a list of the files, and that notes on
     the adopted text and suggested wordings are not in it) is grouped with the chair's **Publish edition…**,
     above the published editions. Those are headed by the current cycle and reached from a "Published editions"
     link at the top of the page.
   - **Nothing to show.** With nothing in the package it says why (naming the statuses that put a proposal there, or
     that none does) and links to Proposals. While a package proposal is behind it shows **On an earlier text** with
     a link to each, instead of the Report, Notice or full text. Combined does not offer a no-change report.
   - **Where things stand** comes first on screen, for every reader (#182). It says:
     - how many top-level proposals are in the report under each status;
     - how many were not recommended, then what is held over until when, both before what is still to decide;
     - how many are still to decide, with the undecided amendments counted beside them by the agenda's own test
       (`toDecide`, `core/meeting.ts`): "3 still to decide, and 2 amendments"; with none left, "nothing left to
       decide", or "nothing else to decide" after what is held over, or "no proposals yet" in an empty set;
     - how many have the vote open;
     - items agreed earlier whose decision was reopened with no new result (“1 item agreed earlier is open again:
       #H.”); while there is one it does not say that nothing blocks publishing;
     - declared minority reports with their signers, counted apart and never as still to decide ("1 minority
       report, signed."), and those short of signers ("1 minority report needs 1 more signer.");
     - what stops publishing: on an earlier text (“was decided on the earlier text” where it was decided and has
       to be fitted again), a required field missing, wording that cannot be verified ("The
       report cannot be published yet");
     - what leaves the text unsettled though it can be published: a blank left to fill, competing versions that
       "compete and are both in the report" ("all" for three or more, and never a status's label, since a set may
       name several in-report statuses), and changes to the same words ("It can be published, but the text is not
       settled").

     Each number links to the note, or to the full record when the text draws no note for it. A proposal on an
     earlier text links to its own page, where Update is.
   - **Before you publish** (#117), at the top of the live draft for the chair and not on a published edition,
     gathers what is left, each item linking to the proposal. It holds only what the snapshot already
     carries:
     - on an earlier text (with Update all), one that was decided on it with its next step;
     - required report headings still blank;
     - a standing decision whose wording cannot be verified;
     - hard conflicts in the package (undeclared overlaps apart from declared alternatives still to choose among;
       soft conflicts are left out);
     - amendments still to settle;
     - minority reports short of signers, with how many each needs (they will be left out; this stops nothing);
     - open proposals with no recorded decision, and apart from them those reopened and not decided again, with
       the earlier result, date and reason;
     - proposals held over to a later date (§5; listed apart, so a hold is never read as "no decision"; from its date
       it returns to the undecided list);
     - blanks with candidates but no chosen value;
     - citations to review.

     The Report prints each item's adopting rule, as the Notice does, and names an amendment to it still
     undecided: “An amendment is not yet decided: #H.a1.” The publish dialog lists those amendments and, for the
     chair, the proposals with report text waiting to be accepted. It names the items whose reasons were written
     before the committee changed their wording (agreed wording, or an amendment folded in) and have no accepted
     explanation.
   - **Printed**, a Report, Notice or full text carries none of the screen's working lines, **Where things stand**
     included, and is headed by its own title (“<set>: Committee Report”).
   - **Full text.** The composite's top line names only what it is: "Unofficial full text as amended — not adopted
     text" and "Recommended proposals" or "Selection from Combined"; the proposals it is built from are listed in a
     "Built from #…" line after the text, so every id in a scope line appears below it (#144).
   - **Missing wording.** A package item with no recorded wording binding keeps its decision and tally in the live
     Report with “Exact wording not recorded”. An unresolved binding shows “Exact wording unavailable”.
     An item with no standing decision shows “No standing decision recorded”. These items appear
     without wording in the Report, Notice and interim download and are outside the stated Notice scope.
7. **Admin** `#/<set>/admin`, and `#/admin` (the same page without a set, with only the Instance part; hence the
   set id `admin` is reserved, as is `constructor`). An action a person's role does not allow is not shown, and
   the Worker refuses it
   regardless. The screen has two parts by role (#22, #24).
   - **Committee** (the chair for their set, an admin for any):
     - the people of the set as a **roster table** (name, plain role label and what it permits; change role, rename
       and remove act on a row, removal behind a confirmation; an email is typed only to add a person, §10), synced
       with Cloudflare Access (§10). Making or removing an admin asks for confirmation first;
     - the **committee settings** form (§15);
     - the configuration check, **Find people who cannot sign in**, and for an admin **Check sign-in list**.
   - **Instance** (an admin). On `#/admin` only; the set page names these in one line that links there:
     - instance settings (`POST /api/admin/settings`: visibility, organization, branding, easter eggs,
       minority-report rule). Visibility is chosen from plain-worded choices that state what `redacted` hides and
       keeps (§15 Visibility); opening it asks the admin to confirm (§15);
     - machine review;
     - import a set (`POST /api/admin/import-set`), seed (`POST /api/admin/seed`) and **Delete a set**
       (`POST /api/admin/delete-set`, #157).

     On the set page: **Adopted text changed** (`POST /api/admin/import-document`; the year stays open) and New term
     (`POST /api/admin/import-document`, `POST /api/admin/new-term`). On both pages: 1-click
     portable `.json.gz` backup export (`/api/admin/export/*`) and restore (`/api/admin/restore/*`) (§7, §10, §11,
     §15, §19).
   - **Set up from a PDF** `#/admin/setup` (§15, #224): an admin, or the holder of a pending founding grant, chooses a PDF,
     checks one review screen and creates a set. **Import a set** and the empty instance link there. The review belongs to this
     tab: opening another page keeps it, a reload drops it after asking, and **Start over**, sign-out and a change of person
     drop it. Anyone else sees that only an admin can use the page.
   - **`#/admin`** has the same header as every page: the mark, a link back to the last set opened, Theme, Help and
     the account menu. It begins with the instance's people, so an empty instance can invite a founding chair or
     another admin (with no set there is no role to give) and import its first set.
   - **A founding grant** (§10). Its holder sees on `#/admin` only **Import a set** while the grant is pending, and
     **Import a set** and **Seed proposals** there and on that set's page while the set they founded has no filed
     proposal and no admin has changed it.
   - **Configuration check.** It also tells, without refusing anything, when the committee quorum or recommendation
     rule is blank (#94): a blank quorum is a **Note** (New term shows the Robert's Rules default, and nothing is
     wrong), a blank recommendation rule a **Warning**.
   - **Results.** A section nav lists the sections this person has, and each action's result is shown beside its
     section and scrolled into view (a refusal as a notice, a success also in a toast). **Find people who cannot sign
     in** and **Check sign-in list** show a refusal, such as the Cloudflare Access connection not being set up,
     beside their own buttons, in words for the person who must act (#148).
   - **Anyone else.** A signed-in person with a role in the set but neither chair nor admin who opens the address (it
     is not linked for them) sees the line “This page is for the chair of <set> and admins. It has nothing for you to
     change.” and a link to People. A signed-out reader sees the sign-in prompt and the configuration check.
8. **People** `#/<set>/people`: who holds a role in the set, as a table of name and plain role label, the chair
   first, from the reduced roster read (§10). Linked from the person menu as **People in <set>** for anyone with a
   role there (or an admin); a signed-out reader is asked to sign in and a person with no role in the set is told the
   page is for its members, and neither causes a read. While signed in with a role, Help adds a line naming the chair
   from the same read.
9. **Idea** `#/<set>/idea/<id>`: one passage idea (§9) with its wording and replies, shown under the document
   in the navigation. Whoever may file it as a proposal does so here.
10. **What changed** `#/<set>/changes/<doc>`: the passages the latest import of a document changed, under their
    headings, with the open proposals on each and, for people with a role in the set, the suggestions and
    comments.

**Set picker** at `#/` once there is more than one set. Opening a set (from the picker, or `#/` with one set) lands
on its document, `#/<set>/text`; the navigation lists the document first, then Proposals, Combined, Reports and Admin
(#119). With no sets, an admin sees "No documents yet", with **Set up from a PDF** (`#/admin/setup`) first and a
link to `#/admin` to invite people or import documents; a holder of a pending founding grant (§10) sees the same button and
a link to import documents, which is also in the person menu and the picker once sets exist; anyone else sees a plain empty state. Screens call a set a "document set": it may be bylaws, rules or a
platform.

### Outputs

The Report and formal Notice, with an optional Composite, are published as **editions** (§18);
the Reports screen links to this year's latest edition and, for the chair, to **Publish edition…**.

**Export** (in Combined) offers the reader's combination only: Markdown; print stylesheet (PDF via browser); "Copy as
plain text" (for the Google Doc; a blank still open reads as its label in square brackets, or "[to be chosen]", with
labels taken only from the selected proposals). Markdown download and plain-text copy are disabled whenever
`nConflicts > 0` (§6), while numbering is unresolved, or while a selected proposal no longer fits the adopted text,
with the reason shown in the menu.

**Notice** (in Reports) is a committed-text document of the committee's package (effective placement, §5) for the
convention call.
- Per proposal it gives the id, title, procedure (ordinary / exceptional / delayed effect), **the amendment stated
  formally** (RONR 57:14, §18), current text, proposed text, redline, and unfilled blanks as their labels with every
  option (never substituting interactive Combined URL picks, §6).
- Its header says that floor amendments to a noticed bylaw amendment cannot exceed the scope of the notice (the RONR
  rule), so ranges and competing versions the committee wants available on the floor must be in it.
- Under each item it names the competing versions the notice carries and, apart, those not in it that the committee has
  yet to decide; a version decided either way, withdrawn, folded or closed is not named. A declaration on either
  proposal counts, here and in the published edition, and a minority report is never named as a competing version of
  the decision it answers (§5).

**Interim record** (any member, any time; once this year's Final is published, only the full record): Reports also
offers the record of everything the committee has approved so far, as a Word document (`.docx`) for reading, or as the
full zip a member can keep (§18, Interim record). Unlike an edition it is not published and not frozen in D1. Reports
and the Word document print the organization name, the set and any upcoming convention (`recordHeader`) at the top of
every page with page numbers; only the Word document has a contents list (a Word `TOC` field, refreshed when Word opens
it), and browser print has none.

**Committed text only.** Notice and Report (both in Reports) are the published record, so they refuse a package
containing a proposal that is behind (rebased only in memory) and link each such proposal to its page, where Update
works (§5). The chair can use **Update all recommended proposals** from Reports, under **Before you publish**;
the chair and instance admins can update every proposal that is behind from Proposals. The Combined view, Present mode and the Markdown / plain-text copies may use
rebased text, with the badge.

### Easter eggs

Small, original, and never in the way. Off in Present mode, exports, prints and the Notice;
an instance can disable them with `easter_eggs: 0` in `instance_settings` (Admin).

- **The porcupine.** On one in four visits to the bylaws reader, a sleeping porcupine appears
  on a stack of papers after the adopted text. The draw stays fixed while the reader is open.
  Activating the porcupine rolls it over and announces “Motion to adjourn.” Under
  `prefers-reduced-motion` it changes pose immediately. When a Combined selection shortens the
  text, the same porcupine appears in the summary line on a thinner stack with a lunch receipt.
- **TANSTAAFL.** Activating the lunch receipt or typing `tanstaafl` (case-insensitive) in
  Combined view outside an editable field shows a toast for 6 s. “There ain't no such thing
  as a free lunch. (This software is, though: effectively public domain.)” The toast uses a polite live region.
- **Off the chart.** The not-found page reads "You're off the chart." over a small original drawing of
  the Nolan Chart with a point outside it, credited "after David Nolan (1943–2010), who founded the
  Libertarian Party in 1971". With `easter_eggs: 0` it is a plain "Page not found".

No partisan jabs at named people or parties; nothing that appears in anything a committee
publishes.

## 9. Editing and commenting (members)

### Start a proposal

The Proposals toolbar's **New proposal** action opens a document and heading chooser, then the same editor
that highlight-to-edit uses. It adds no second editor, editing format or permanent route: highlight-to-edit is
a shortcut, not the only way to discover drafting. The document choice is omitted for a set with a single
document. The role gate (member or chair) and normal validation apply in either entry path.

New proposals start from the adopted text; amendments to a proposal use its Amend action.

**The chooser** lists a document's headings, with its start and end, and names headings by the document's own
words (`structure`):

- **Change this section** (or article): the heading's own wording. It is not offered for a heading with no
  wording of its own.
- **Rename this heading**: the full editor opens on the heading alone and takes the new name, with the
  heading's marks and automatic number kept as they are.
- **Strike this section** (or plank), on a `###` heading: the same editor on the whole section struck. The
  form is headed “Strike <number and name>”.
- **Add a new section after it** (or plank): the member also chooses its insertion location.
- **Add a new article** inserts a level-two heading before the first existing heading below the title, after
  the selected article and all its sections, or at the end of the document. When there are no article or
  section headings, the new article goes after the existing text.

**Add another change** reuses the chooser inside the editor. The “…” menu at each heading on the text also
offers **Rename this heading**; on a `##` heading, **New section in this article**; and on a `###` heading,
**Add another section after this** and **Strike this section**.

**Edit** and **Amend** open on every changed passage of every document the proposal changes, each removable,
so there is no separate document picker.

**Sign in to propose** returns to proposal creation for the same set after sign-in, subject to the person's
permissions. The route is stashed under `librecanon/return` in `sessionStorage` (JSON `{ hash, resume, at }`;
not used after 15 minutes).

Cancel, Close and Escape on typed wording ask first and then delete the browser's draft, unless a save's
result is unknown, when the draft is kept.

**The editor asks for wording, never for file syntax** (#9).

- A new section is entered as a **Section heading** and **Section wording**; the editor writes the heading
  line. A heading line of the new section's own level, typed at the top of its wording, moves into the heading
  box.
- **Make a blank** works at the cursor or on a selection, names the blank itself (the stored form is
  `[[name]]` and is never typed), and asks what is being chosen and for the options as separate entries, so an
  option may contain a comma.
- Any `[[name]]` in the wording that names no blank of the draft, of a selected proposal or of the target is a
  Save problem ("reads as a blank"), so typed or pasted double brackets are never filed as an undefined blank.
  Single brackets are ordinary wording.
- Required fields are marked from the start, but their errors appear on Save, not on first open.
- **Depends on** (optional; §5 Condition) is one line of at most 200 characters under the explanation, offered
  for a new proposal, the author's edit, a passage idea's edit and each separate proposal; not for an amendment
  or recorded wording, which carry the stored line over. It is sent as `condition` (an emptied line as none) and
  kept in the local draft beside the title. The Text screen's card has no field: it keeps what a draft holds,
  and opens the full editor when that differs from the proposal's.

**In place on Text and Combined** (#25, #68). On Text, **Change this** over several paragraphs (for those who
may propose) and **Open in the full editor** on the typed-change card (below) open the editor where the
selected paragraphs sat in the document. On Combined, **Propose a change** from an unchanged passage opens in
place over the passage, using Combined’s selected proposals and blank picks; Combined’s chosen text remains
available in print during editing.

- The paragraphs it covers are hidden, the wording field comes first with the motion's preview directly under
  it, and Cancel or Escape restores them and returns focus to the first. The selection's line range, the draft
  key, the merge and the save are the same as in the sheet.
- While it is open the selection menu, the document switch, **New proposal** and the floating **Contents**
  button are hidden.
- Following a link out of the page with typed wording asks first, as Cancel does. Back and Forward through
  numbered entries in this app also ask before leaving typed wording or edited metadata. The title, the
  explanation and the Depends on line are part of the saved local draft, typed alone too.
- **Edit**, **Amend**, **New proposal**, **Write the wording** and **Try out a wording** use the sheet. For
  the last it is titled “Record agreed wording · #N” where the chair can record, and “Try out a wording · #N”
  otherwise.
- The field is a plain text field, which keeps native plain-text input, undo, mobile keyboards, screen-reader
  behaviour and line-range addressing. A fully editable document (`contenteditable`) gives those up for the
  same result, so it is not used.
- Whatever the surface, wording whose vote is open or that is decided is never edited directly: selecting it
  offers **Amend**, as below (§5 locks).

#### Typing on the Text screen

**Typing on the text** (#180). A click on a paragraph, its **Change this paragraph** button (keyboard),
**Change** after a tap (touch), or **Change this** on a selection (on a changed sentence too) turns the
paragraph into a plain text field where it stands. A click that ends a selection, or lands on a link or
button, types nothing. Opening the field scrolls the page, where needed, so that the field and its card both
show when they fit; typing never scrolls. The contents list keeps marking the section being typed in while the
field has the keyboard.
The card has no "Cited in" line (#201), by decision: it is for a small change in place, and the full editor and the
proposal page have it.

Under the field, in the text column, the card **Your change** shows:

- the old and new wording, once they differ, and only the sentences that changed;
- which open proposals the words compete with;
- the title the app wrote (place, then “old” to “new”; editable). A title of 100 or more characters says how
  much of the 120 it uses, here and in the full editor;
- one line above the send button saying what it does: “This goes to Joel Park as suggested wording. #W changes
  only if they accept it.”, “This is filed as an amendment for the committee to decide.” or “This changes #W
  itself.”; and an optional
  **Why?**, which keeps its paragraphs, filed under the template’s first required heading, else its first. The
  full editor and the filing form label that field **Why?** too; reports and exports keep the heading;
- **Propose** (for an alternate or non-voting member **Suggest**, below), and **Open in the full editor**,
  which carries the words over for blanks, alternatives, a second passage or a fuller explanation.

**Propose** files a proposal at once through `/api/propose`, visible to everyone who can read the set; its
author can withdraw and restore it.

- **Someone else filed meanwhile.** The press first reads the snapshot again. A proposal filed on that
  sentence since the form opened holds it, “#X was filed on this sentence while you were typing.” (“… on
  wording you are changing” where the draft has several passages), until **Propose anyway**; **Read #X** opens
  it and keeps the typed wording. The full editor’s Propose of a new proposal does the same. A failed read
  holds nothing. Motions, a comment on the sentence and filing an idea are not checked: none is a new proposal
  on a sentence someone else just filed on.
- **The draft.** The typed words are kept as a local draft, survive a reload and a refused or unanswered send,
  and are shown to no one else who signs in on that browser.
- **The filing key.** Each **Propose** of a new proposal, here or in the full editor, carries a filing key
  (§7), kept with the draft and shared by every tab, so pressing again after a lost answer finds the first
  filing instead of making a second. If the words changed in between, or another tab has sent them, the page
  names the proposal that was filed, and only another press files them as a second one. Nothing can be typed
  while a send is on its way.
- **Discard** asks first when words would be lost.
- **The text moved.** When the text or the proposal the words were typed on has changed, or that proposal can
  no longer be changed, the words are applied to nothing: Text lists them above the document, read-only, to
  copy or discard.
- **One change at a time.** A change refused because another is open (“Propose or discard your change first.”)
  brings that one into view. The note of unsent drafts links to the first of them, opening it at its
  paragraph; a draft whose box is open is not counted in the note.
- **No session.** Without a session for the person who typed the words, no send button works.
- **A changed role.** A send refused for the person's role reads the role again. Words that person can still
  suggest turn into suggested wording, and the card says so (“You are an alternate now. Your words are kept:
  send them as suggested wording.”). Where a title or a reason was typed that a suggestion has no place for,
  nothing switches by itself: the card shows those words to copy and offers **Send the wording as a suggestion
  instead**. If this browser already holds other suggested wording for the paragraph, the card says so. Without
  a role they are kept to copy. A suggestion never turns into a proposal by itself.
- **Other changes.** While typing, other people's changes to that paragraph are hidden and are not touched.

**Changing a proposal's wording.** **Change the wording** on a note, or a click on one's own changed words,
puts the field on that proposal's wording.

- The author **Save**s; a chair presses **Record as agreed wording** (§5), which leaves the title as it was.
  Neither is offered while an amendment to it is under consideration (§5): the author is offered an amendment.
  An editor already open then locks its fields, and **Put the wording back** drops what was typed, blanks
  included, with its stored draft.
- A proposal whose wording cannot be typed in place (a blank, an amendment, one that is behind and conflicts)
  opens the full editor. So does a new paragraph or section, on the added words alone; a sentence added inside
  a paragraph is typed on in that paragraph.
- A click on someone else's changed or competing words opens their note; on touch, a click on one's own does
  too, so the keyboard does not open unasked. Escape closes an open note and returns focus to what opened it,
  unless the note holds typed text or an open menu.

**Typing on someone else's proposal** (#181). The same field and card open on another person's proposal; who
is typing and where the proposal stands decide what the button does. No one ever writes into another person's
proposal by typing. Where the person has an open suggestion on those lines of that wording, the field starts
from it and the line above says so; words already typed, or kept in this browser, win, and the suggestion
unchanged cannot be sent again.

- **One's own, being drafted:** **Save**; **Propose as an amendment** while an amendment to it is under
  consideration.
- **Someone else's, being drafted:** **Suggest to** its author by name. It goes to the chair instead when the
  proposal has no signed-in author, or its author is no longer a member or the chair. Only people on the
  committee see it, and nothing is filed.
- **Vote open:** **Propose as an amendment**, for those who may propose.
- **Decided:** the same, with a line that this asks the committee to reopen it.
- **Declared a minority report:** no field and no suggestion, since its wording is frozen (§5).
- **Vote open or decided, for those who may not propose:** no field; the note says a voting member or the
  chair can ask the committee.
- **The chair, on any undecided proposal with no amendment to it under consideration:** **Record as agreed
  wording** (§5) as a second button. Where the chair is the one who reviews the proposal's suggestions (no
  author is there to answer), the first button is the amendment, never a suggestion to themselves.
- **Adopted text, for an alternate or non-voting member:** **Suggest** sends the wording to the chair as a
  private passage idea (`POST /api/passage-ideas` with a `draft`), titled as a proposal would be; the title
  and a one-line reason are optional. The chair finds it under **Waiting for you** and files it from the
  idea's page.

A private suggestion never becomes a public amendment by itself. When the vote opens under typed words, on the
proposal or, for its author, on an amendment to it, the card says so, sends nothing, and offers **Propose as
an amendment instead** as a separate button; the reverse is offered when a proposal returns to drafting.

**Answering a suggestion** (#181). The proposal's note shows each open suggestion as a redline.

- **The reviewer** presses **Accept**, which makes it the proposal's wording, or **Decline**. Where accepting
  would put a pending amendment out of date, Accept first names it and asks.
- **The suggester** sees that it waits, may **Withdraw** it after a confirmation, and when it is declined may
  **Ask the committee to decide** or **Leave it**. The proposal's page offers both too (**Offer as
  amendment**, **Leave it**), since an amendment has no note. Leave it hides the reminder in this browser only
  and writes nothing.
- **Declined, then used anyway.** A declined suggestion whose wording has since been typed into the place it
  was suggested for reads “Accepted”, offers neither, and leaves the note like an accepted one; the list above
  the text does not say it was declined. This is read from the text on screen and writes nothing.
- **Accepted, then taken out.** An accepted suggestion adds “Reworded since, in revision N” only when a later
  edit, fold or agreement takes its words off the line the accept put them on; the same words elsewhere, and an
  Update, count for nothing.
- **Ask the committee to decide** files an amendment in the suggester's name and links the suggestion to it in
  one write (`suggestionOffer` on `/api/propose`), so no half-done state exists and pressing it again answers
  with the same amendment. For a suggester who may not propose, any member or the chair can file it instead
  (**Propose as an amendment** in the note); the amendment is theirs and its origin reads “Suggested by” and
  the name. The Worker lets any member offer any unanswered or declined suggestion, as §5 says; the note
  offers it only in these cases. A redacted instance writes no such credit, and one that becomes redacted
  later stops showing it (§20).

**Lost answers.** A suggestion, an amendment and an idea each carry an id made at the first press and kept
with the draft in every tab. After an unanswered send of a suggestion, or of an amendment that can no longer
be sent, the field is read-only until the record has been read: found, it counts as sent; not found, the words
can be sent again under the same id. Any other amendment, and an idea, is simply sent again under its id,
which the Worker answers with what it already filed. If the proposal changed underneath, the send is refused
and the words are kept.

**Suggest wording and Amend say what they do** (#148: a member could not tell them apart).

- Suggest wording: "Offer the author different wording. The author decides whether to use it." The line is not
  shown to the author, nor where the chair answers for an author who has left.
- Amend: "File your own change to this proposal. The committee decides, not the author."

In the menu that opens on selected words the line stands under the entry; in a proposal page's actions it is
the button's tooltip, which a phone does not show. Comment carries no line. The Suggest window offers no
Amend: Amend sits with the page's actions.

#### Unfiled ideas on Text

An unfiled idea is drawn as a card under its heading, labelled **Suggested wording** (**Comment** where it has
no wording), visible only to people with a role in the set. It carries the date it was written. Where it has
wording, or holds an open wording suggestion there (the list read carries the newest one as `suggestion: {
range, replacement }`), the card shows that change redlined inside itself; it is never drawn in the text. Its id
and wording never reach the Text URL, print, the snapshot, editions or exports, and Combined never lists it. A
filed idea is a proposal and is drawn as one.

**File proposal** on the idea (`POST /api/passage-ideas/:id/file`, with optional `title` and `sections`, both or
neither) is open to the idea's author and to the set's chair (`canFile`). The request names the adopted text the
form showed (`placedOn`); if the text moved again since, it is refused (`409 stale-base`). The proposer stays
the author, except as **Save now, justify at filing** (Comments, below) says. The comment box says a comment
shows support or concern and cannot be voted on.

#### Pasting

**Paste** (#25). Rule-text fields read only the clipboard's plain text, never its HTML.

- Each pasted line break becomes a paragraph break, except before a short list item or a bulleted line, which
  keeps its own line.
- Zero-width, text-direction and tag characters are removed. The Worker refuses text-direction overrides, tag
  characters and half of a surrogate pair in wording instead of removing them; the England, Scotland and Wales
  flag emoji, which use tags, are refused too.
- Non-breaking spaces and tabs become ordinary spaces.
- Every visible character, brackets included, is kept as pasted, and the field says when a paste was changed.
  Hard-wrapped text and lost tracked-change formatting are left for the member to correct.

### Coordinated changes

**Add another change** chooses another passage in the same document or a different document in the set,
including a new section or plank. Every entry path uses one editor and one draft per affected document:
revisiting a passage edits that same draft, rather than keeping independent replacements that could overwrite
one another. Keep all changes under one title, explanation and working id when they belong in one motion;
unrelated recommendations remain separate.

**Replace throughout**

- Beside **Add another change**: the person gives the words to find and the words to put in their place. Every
  place they stand in the set's documents is listed under its heading, all ticked, as the draft now reads: in open
  boxes, their wording; elsewhere, the text the change is written on. A row that can be ticked shows the words
  struck and what will stand there inserted.
- Only whole words are found, a hyphen or an apostrophe ending one ("Chair" is in "Vice-Chair", not in
  "Chairman"). Capitals count unless **Ignore capitals** is ticked, and then the replacement takes the capital of
  the word it replaces where the two typed phrases do not differ in that. A heading's number, a blank's marker
  and a link's address are never changed.
- A place that cannot be replaced from the list is shown, not ticked, with why: it already reads that way, its
  change was removed here, or other unsent words of the person's are kept on it.
- The ticked places become ordinary changes of the draft: in an open box where one holds them, else in a box on
  the whole paragraph or heading, widening a box open on part of it. **Undo** puts back what stood before, until
  something else is changed. If the text reads differently from the list, nothing is changed and the list is read
  again, a place unticked staying unticked. Nothing is replaced while a blank is being made.
- With nothing to put in their place the list only finds: each row opens its passage as **Add another change** does.
- What is typed to find and replace is not kept in the browser.

**Removing and striking a passage**

- On an edit, **Remove this change** on a passage the editor opened on puts it back as it stood before the
  proposal (the adopted text, or the amended proposal's text), so saving drops the change. On a passage added
  with **Add another change** it drops only what was typed there. When the chair records agreed wording it never
  takes the proposal's change out.
- In **Amend**, a box on a passage the amended proposal changes says nothing of the amendment's own until it is typed
  in. While nothing is typed, borrowed or filed from it, and there are several boxes, its button reads **Leave #T's
  change as it is**; otherwise it reads **Remove this change**. Either way the proposal's change stands: the line left
  there reads "Your amendment leaves #T's change to … as it is." with **Put it back**, and the preview keeps the
  passage under its heading. Amending an amendment, the words name whoever changed the passage ("the changes of #T and
  #T.a1"). **Put the adopted words back** fills an untouched box with the adopted wording, so the amendment undoes
  those changes there; it is not offered on a box that holds only part of a change.
- The Depends on line in the editor follows the record until somebody types in it. A typed line is kept, and where the
  record's has changed since, the editor says so beside Save before it is saved over.
- Edit and Amend ask for the title and reasons before they offer other proposals to borrow from. **Show the change**
  brings the preview to the change; **Back to your wording** appears when the box being typed in is out of view.
- Adding a removed passage again takes the removal back. A line where the box was offers **Put it back** until
  something else is added, removed or saved. The removal is kept in that passage's browser draft, so a reload
  keeps it.
- Adding a passage that touches open wording widens that box to hold both.
- Striking a passage never drops words typed in it: the box stays, and the person is told to remove that
  change first. Wording the editor itself opened with (a proposal's earlier wording, a proposal filed again)
  is not typed: it can be struck.

**What a reload keeps**

- Passages added, widened, struck or added as new sections are kept with their words over a reload. The
  passages of one change belong together: opening any of them again, in place or in the sheet, opens them all,
  and none is opened alone in the card on Text. The sheet editing a proposal opens every passage kept on it.
- A kept strike or widened box opens in place of wording the editor opened with only when it was made over
  exactly that wording, which its draft records. A draft kept on exactly the lines the editor opens on takes
  their place.
- Any passage kept in the browser opens again only while the lines it was typed on still read the same. Where
  they have changed, or it only overlaps what is open, its words are shown to be copied instead, and a strike
  or a removal is said not to stand.

**Accepting an amendment.** On the parent's page its author can **Accept into #M** an open amendment that is
neither decided nor behind: their ordinary edit, begun from the amendment's wording. The amendment is not
decided or withdrawn by it. It is drawn against the parent's wording, so only its own change shows, and the button
reads **Accept #M.a1**.

**Saving several changes together.** Before saving, review all affected passages grouped by document. Every
document uses the same proposal base, and the decision binding (§5) covers the resulting complete revision. The
`/api/propose` and `/api/proposal/<n>/edit` transactions accept the changed documents together, as one
`changes_json` array saved atomically in a single `proposal_revisions` row, so there are no independently
visible partial saves. They verify each document's expected base SHA (unless the wording is unchanged) and the
expected `current_rev`; a `409` on mismatch preserves the complete draft for review and never overwrites another
edit. The title, explanation, text, blank and permission checks apply across the whole change. New proposals are
created only after the complete revision exists. A later-step failure is reported as such, not as a reason to
discard a saved revision.

### Working passage

The Editor can start from other proposals' wording: a member ticks proposed changes to the passage, reads the
result, edits it and files a proposal or prepares separate proposals (#46). The same Editor handles both, and
its merge is Combined's (§6). It shows the composed sentence with its sources and a review note when the edits
are independently anchored. Hard conflicts show the reason alongside the resolution status and stay open for
the member to choose wording or reconcile in the wording field. The continuous comparison and shared revision
updates below carry out **Compare while typing** in §1 (#49).

- **Target.** Fixed by how the editor was opened: the adopted text (Text, or Combined without Amend), the
  proposal under **Amend #x**, or the proposal under **Edit**. The target is always part of the merge and
  selecting sources never changes it, so wording borrowed from a secondary amendment never makes that
  secondary a parent (§5). Changing target means cancelling and choosing Amend elsewhere.
- **Sources.** A fieldset lists every open proposal, not withdrawn and with no withdrawn ancestor, that
  changes the passage (a replacement overlapping it, or an insertion inside it or at its edge that does not
  begin a new section).
  - The target and its ancestors cannot be ticked: the target reads "The wording you are writing on", an
    ancestor "Included with #x". A proposal that no longer fits the adopted text is listed and disabled.
    Select all and Clear are offered.
  - Opened from Combined, the editor starts with a **local copy** of Combined's selection, blank picks and
    insertion order; otherwise nothing is ticked. The selection is browser-local: ticking, choosing, swapping
    order and typing make no request, change no route and never write Combined's saved selection.
- **Same coordinates as Combined.** The passage is merged with Combined's own merge, so before any local edit
  its segments equal Combined's segments over the same lines. The passage grows to cover every change that
  crosses its edge, so a source is never half-applied.
- **Conflicts.** A conflict stays highlighted in **Selected changes** and the wording field reads the current
  wording there. It is reconciled by choosing one version (**Use #x’s wording**, **Keep the current wording**)
  or by rewording it in the field, and its heading says which ("Choose a version or reword it", "Reconciled
  here: …", "Reconciled in your wording"). Save is refused with a linked problem while any conflict in the
  filed passage is unreconciled. A summary lists every conflict with **Go to** buttons, and one polite status
  line gives the count left. Adjacent insertions that tie show Combined's sentence and **Swap order**.
- **Typing wins.** Until the member types, the field follows the selection and nothing is stored. The first
  keystroke makes the whole field their wording, including any words they chose to keep from the selected
  changes, stored as a draft (§20). If the selected changes later read differently, the editor says so and
  offers **Use the selected changes’ wording** (drops the typing, after one confirmation, as Cancel asks) or
  **Keep my wording**.
- **Blanks.** Picks fill a borrowed blank as in Combined. A borrowed blank of a proposal outside the target's
  line that is still unpicked in the wording blocks Save with a message naming it.
- **Two passages** whose spans grow into each other turn Save off, with an alert naming the two changes.
- **Continuous comparison (#49).** Beside the field, **With selected proposals** shows what the passage would
  read as with the member's current wording (the ticked changes of **In this proposal**) and every ticked
  proposal together. It is recomputed locally on each keystroke and selection change, makes no request and
  stores nothing.
  - *Credit:* the member's own wording is one more side of the merge, credited as **Your wording**; a part of
    it left as the target wrote it is credited to the target, and a change they share with a proposal is
    credited to both.
  - *Conflicts:* a conflict the member chose a side for or reworded is theirs to settle (the sides that
    conflicted there are set aside). Every other overlap, including a ticked proposal that reaches into the
    member's lines, stays a conflict, shown as "Still in conflict here", and until none is open there is no
    clean wording.
  - *Against the adopted text:* in **Edit** and **Amend**, **Compare with adopted wording** shows the adopted
    lines the passage covers. In **Edit** of a proposal that is behind or no longer fits, that fold is
    replaced by the preview itself, drawn against the text a save is written on now (the adopted text; an
    amendment's, its parent's), open under the wording and above Title, with a line saying that everything
    marked would change it (and, where it no longer fits, that the box holds the earlier wording).
  - Declared alternatives ticked together warn once, in Combined's words (§5).
- **Shared revisions (#49).** An open editor follows the shared record.
  - *Schedule:* it reads `GET /api/snapshot` every 10 seconds while the tab is visible and the browser online,
    and at once on return, one read at a time. After 5 minutes in which no read showed a new `data_version`
    the wait doubles up to 60 seconds, except while a meeting is on; a new one (anyone's change, or the member's
    own save), the window
    gaining focus or a return brings it back to 10 seconds. This only spaces reads out; it never refuses one
    (#97). The same schedule drives every passive read (the committee discussion, report explanations, machine
    review).
  - *What it sends:* the held snapshot's validator when available, and nothing about the passage, the
    selection or the draft.
  - *Pinned sources:* a ticked proposal is **pinned** at the revision (and effective inputs: edits, blanks,
    lineage) it was ticked at, in memory only. A newer revision, or an upstream change to its effective edits,
    is offered as **Review revision N** with the old and new wording over the passage, **Keep using revision
    M** and **Use revision N**; the preview changes only when the member accepts exactly the revision they
    reviewed (a revision that lands during review must be reviewed again).
  - *New and withdrawn sources:* newly shared proposals that touch the passage are offered unchecked as new. A
    withdrawn source (or one with a withdrawn ancestor) stops contributing at once and the member's wording is
    kept.
  - *Conflict choices:* a choice belongs to the wording of its sides, so a side revised in place reopens it. A
    rewording settles only the conflicts the member had in front of them while typing, so a source that joins
    or a revision that is accepted later reopens its conflict.
  - *What a read never does:* it never moves typing, focus or caret, and never clears a pending or uncertain
    write. An equal revision for the same audience changes nothing.
  - *Access:* a different audience (visibility) replaces the held record at once. A confirmed 401/403, or
    Access redirecting an expired session to its login (the read does not follow it, #73), removes the shared
    record from memory and says “You cannot read this committee’s record right now. The list of people may be
    changing, or your sign-in ran out.”, with **Try again** and **Sign in**. The page tries again when the
    window regains focus and every 30 seconds while in view, and shows the same address again once the read
    succeeds. Meanwhile the member's draft stays in this browser (§20).
  - *An open proposal page* follows the record too (#148). For a person who may comment, the page's one
    private poll says when the instance's data version moved past the snapshot held and only then re-reads the
    snapshot, so a status, a decision or a wording shows without a reload and the page costs one poll, not
    two; after the page's own save, restore or withdrawal it reads the private record at once. For anyone
    else, and for an address the snapshot does not yet hold, the page polls the snapshot itself on the same
    schedule.
  - *Any open tab* on a deployed instance also reads the snapshot on a route change and when the window
    regains focus, at most once every 30 seconds (ETag-conditional); a failed read is ignored. The Text screen's
    poll of adopted-text comments re-reads the snapshot when the instance's data version has moved past the one
    held, as the proposal page's does.
  - **Cost (#55):** about 360 requests per active editor-hour, about 60 per idle one. An unchanged private
    poll reads the settings and membership rows; a changed snapshot is returned in the same request, from the
    stored body when it is current (§7; §15 Larger bodies, Requests).
- **Which wording goes in this proposal.** Under **In this proposal** (**In this wording** while suggested
  wording is written, where nothing is filed) the editor names the target ("This proposes a change to the
  adopted text.", "This proposal amends #x.", "This revises #x.").
  - Once there are two changes to tell apart, it lists each change from the target's wording to the member's,
    word by word, each with **Include in this proposal**, ticked by default. An Edit offers no such choice,
    because it replaces the proposal's whole revision.
  - Where there is that choice, the list says "Untick a change to leave it out of this proposal." and each
    passage's changes sit under the place they land (the adopted heading, with the paragraph where the section has
    several and the passage is in one of them). Changes of quote marks alone are one line for each way they go, in
    words ("straight quotes to curly quotes, 2 places"), with one tick. While any change is unticked, a line by
    the button that files says how many are left out ("2 of 5 changes are left out.").
  - The preview and the filed text hold only the ticked changes, so "timing alone" files "50 days’ notice by
    mail" while the field keeps "by email". This word-level step works on the member's own wording only;
    it does not change Combined's merge (§6).
  - **Cited elsewhere (#201).** Under that, for each changed passage that adopted provisions elsewhere cite, one
    folded line: "Cited in 3 other places", with the place named first when several passages are open. Each row
    names the place and gives the citing sentence, with **Add another change** to open that paragraph in the same
    draft; the first 20, then **Show all N**. It is there for proposals, amendments, agreed wording, trying out a
    wording and suggested wording. Nothing cites the passage: nothing is shown.
    - A change to a section finds citations of it and of its whole article. A change to an article's own text
      finds citations of the article, not of its sections. A new section is a change to its article; a new
      article finds nothing. A citation inside the changed section or the article's own text is not counted.
    - An amendment counts only its own changes, not its parent's. Adopted wording put back counts nothing.
      Known limit: a change that shares a hunk of the diff with one of the parent's counts the whole hunk.
    - A citing line that the draft, or the proposal it amends, already changes is left out. An opened passage
      nobody has typed in keeps its row.
  - Filed changes are remembered with the draft, so a reload does not offer them again, and a proposal this
    editor just filed is not offered back as a source.
- **After filing.** A new proposal or amendment that left a change out keeps the editor open: it says "Filed
  as #N." with **Go to #N**, marks the filed changes "Filed as #N" (they stay out of the next proposal),
  empties the title, explanation and Depends on, and keeps the passage, the member's wording, the selection and the stored
  draft, so the next proposal can be filed against the same target. When every change was filed, and always
  for an Edit, it closes and goes to the proposal. A refused or uncertain save keeps everything.
- **Separate proposals (#46).** On a single working passage select the changes for the first draft, leave the
  other changes unchecked and choose **Prepare separate proposals**.
  - Each draft shows its target, exact changes, resulting wording, title and reasons, and is revised or
    removed separately. Each resulting text starts from the same target. For “50 days’ notice by email,”
    timing alone gives “50 days’ notice by mail,” and delivery alone gives “30 days’ notice by email.”
  - **File 2 proposals** files each in order under its own proposal number. It stops on refusal, uncertainty
    or failed refresh. Filed drafts show their links and the rest stay in the editor. **File remaining** skips
    confirmed proposals.
  - On an unknown result, **Check the record** finds the original filing or offers a retry of the same request.
  - A changed target leaves the draft available under **Review saved separate proposals** on Text.

### Highlight to edit

**The popover.** Selecting text in any document view opens a small popover. The action decides what is
created: a new proposal (based on the adopted text) or an amendment (based on that proposal's current
revision). Show the third-degree warning (§5) when it applies.

- **On unchanged text:**
  - **Change this** on Text, for everyone who may comment; **Propose a change** elsewhere, for those who may
    propose.
  - **Comment**, on Text: it opens the comment box under the paragraph (Comments, below).
  - **Comment on #x** for each open proposal whose changes overlap the selected lines (a choice when several
    do), quoting the adopted wording. A comment on a proposal belongs to it (`comments.proposal_id`), so text
    no open proposal touches has no proposal to attach one to (#9).
- **On text a proposal changed** (provenance from §6), **or on a Proposal page:** **Amend #x** (not on Text,
  where an amendment starts from the proposal) and **Comment**. On Text **Change this** leads there too, for
  those who may comment: it types on the adopted paragraph.
- **Where a comment on a proposal opens:** on Text, in that proposal's note on the same screen, with the words
  quoted; elsewhere, or where the proposal has no note on Text, in the comment field on the proposal's page.

**On a whole section,** the “…” at the end of each heading holds **Copy link** and **Comment on this section**
(with the document's own word for that heading level), with the heading actions of **Start a proposal**.
Where an adopted provision cites the heading, the menu also holds **Cited in N other places** (§8).

**Two actions first** (#119). The popover, and the action list on a Proposal page, lead with two actions and
put the rest under **More**:

- **Comment**, wherever the popover lists above offer it.
- One way to change the wording there. On the Text screen it is **Change this**, typing on the paragraph
  (above), whoever is typing. On a Proposal page **Suggest wording** goes to its author. Neither asks for
  explanation fields.
- **More** holds **Amend #x** and, for a chair, the status and decision actions. Where a chair's decision is
  the gold action (DESIGN §8), it stays outside More.

No action depends on role to be reachable: role decides only what shows first. Status chips show to everyone.
Procedure badges, package controls and blank choices show by default to chairs; members reach them in
Combined. The procedure badge on a Proposals row and **Select recommended** are the chair's or an admin's (as
Set report order).

On a phone the in-place editor's Save row stays pinned above the bottom navigation while the form scrolls
(#114).

**Automatic titles.** A new idea's or proposal's title is written by the app and editable
(`core/autoTitle.ts`). It holds the place and the changed words only:

| Change | Title |
|---|---|
| Wording | “3. The Community, 3.9 Libraries: “100%” to “wholly””; “add …”, “strike …” |
| A struck or new heading, by its own name | “Strike 3.9 Libraries”, “Add plank: Museums” (the word from the document's `structure`) |
| Several changes: the first, and how many more | “1.5 Smoking: add “Pipes too” and 1 more change” |
| A whole new or struck heading among several changes | keeps its own words, “Add rule: Candles and 1 more change” |
| A new section with no heading yet | says where it goes, “Add a new rule after …” |
| No wording changed yet | names the place, "Change to Art. VII §4" |

It is written again on every change of wording (edit, accepted suggestion, agreed wording, fold, Update) until
a person types a title of their own, which is never touched: a stored title equal to the one generated from
its wording is an automatic one.

**How a selection is addressed.** Rendered rule sentences carry their 0-based source-line index, so
highlight-to-edit passes an explicit `[startLine, endLine]` range in `docId` (expanded to the enclosing
paragraph or intersected paragraphs, including multi-paragraph selections) rather than matching quoted text by
first-occurrence substring or visible line breaks. Consecutive source sentences therefore render as flowing
paragraphs (§4) across Text, Combined and Proposal. The selected passage opens in the editor's wording field
with a live redline as they type; from Text and Combined the field opens in place of the passage in the
document (**In place on Text and Combined**, above).

- **Progressive disclosure:** initially show current wording, editable wording, live redline, title and every
  explanation field required by the set's template. Optional explanation sections and blank-management
  controls use labelled native `details` / `summary`, not a wizard. All configured sections remain available
  and their content is preserved. Open optional sections containing existing content, and blank controls when
  the draft uses blanks; validation opens any section containing an error. Fields required to save are never
  hidden; fields required only to file appear at filing (Comments, Save now, justify at filing). Working ids
  stay automatic (§5).
- **Save** re-splits each changed paragraph into sentence lines and normalizes blank lines (§4), rejects an
  unchanged proposal, then `POST /api/propose`: one atomic transaction that verifies each base SHA, appends
  revision 1 with the complete `changes_json`, title, sections, blanks and default status, and assigns the
  next working letter (§5). A `409` preserves the draft.
- **Edit or amend from a proposal page:** both **Edit** and **Amend** seed the editor with the whole paragraphs
  the proposal changes, and the preview shows all of its change (or open the section chooser when a proposal has
  no text edits yet), never an empty selection that appends to the end of the document. Editing appends one
  coherent multi-document revision (`reason: 'edit'`), checked against `expectedRev` and each edited document's
  base SHA. A stale (`409`) save preserves the draft and shows the newer revision beside it for review. Title,
  sections, blanks and body update in the same revision row.
- **Behind?** On an unlocked proposal (§5), the editor starts from the rebased text, and Save writes the edited
  text on the new base SHA as a single atomic revision (`reason: 'edit'`). Committing an edit onto the old base
  SHA is refused (`409 stale-base`), so it never commits a reversion of the newer base. A title, reasons or a
  Depends on line typed alone are saved without the wording: the request leaves `changes` out (it is optional on
  an edit), the Worker keeps the stored changes and their base, and the proposal stays on the earlier text until
  it is updated. This holds while the vote on an amendment is open. Wording sent as it is stored, on the text it
  was written on, is saved the same way. Otherwise the editor says “The adopted text changed while you were
  typing.” beside Save and offers **Update and keep my words**: each passage is placed on the new text, and
  where both changed the same words both are shown. A new section stays an insertion: where the lines around its
  place were rewritten, it goes after the last line before it that still stands, and the editor asks to compare.
  Suggested wording sent with a change left out keeps the editor open and names what was not sent; it cannot
  carry a blank, a Depends on line or a competing version. An edit that changes the vote needed says so beside
  Save. A typed title that names a word the change took out is pointed out: “The title still says “three”.” If
  the rebase conflicts, the editor opens with the conflict shown and the member resolves it before saving.
  Amending an unlocked proposal that is behind updates it first. Amending locked wording instead starts from its
  pinned `bound_rev` revision: it must not update the parent implicitly. The pending or decided text stays fixed
  while the committee considers the proposed amendment.

### Comments

**Comment where you read** (#181). A comment is written and read on Text, without leaving the paragraph.

Comment, propose, edit and agree take `expectedVisibility`, who could read the site when the form was shown. When
that has changed, before the save or during it, nothing is stored: `409 visibility-changed`.

- **On a proposal:** its open note shows its comments and the field. The line above Post names who can read it
  by the instance's visibility (`readersLine`, `core/proposalView.ts`; #184), then says what withdrawing does.
  Its author can withdraw it (below).

  | Visibility | Who can read it | Withdrawing |
  |---|---|---|
  | Private | “Only people on this site’s sign-in list can read this, with your name, while this site is private.” | “You can withdraw it, but it stays readable.” |
  | Public | “Anyone can read this, with your name.” | “You can withdraw it, which hides its words while anyone can read this site.” |
  | Redacted | “Anyone can read this, without your name.”, since a member is served the same stripped names | as for public |

- **On adopted text:** a box under the paragraph, with the selected words quoted. The line reads “Only people
  on the committee will see this, with your name. You can take it back, but it stays readable.” There is no
  title field: the title is the comment's first line cut to 120 characters. After Post the person stays on
  Text and the comment is a folding card under its paragraph, with **Reply on the full record** and **Mark
  resolved** (**Take back** on one's own suggested wording, below). The open card says
  the words once: it hides a title that only repeats the comment's first line, and shows suggested wording's
  reason. A card, suggested wording too, stands under the paragraph it is on; one on a heading under the
  heading's first paragraph.
- **Drawn:** a comment or reply keeps its single line breaks, and `#<id>` of a listed proposal in it is a link
  the app builds, cut as a Depends on line is (`core/dependsOn.ts`); inside code or a link it stays as typed.
- **Name someone:** `@` and the start of a name offers the people holding a role in the set, and `@chair`;
  picking one writes the whole name. `@` counts at the start of the text or after white space, and the longest
  matching name wins. On a `redacted` instance a public comment offers only `@chair`, since a typed name would
  be public; a committee-only comment offers names. The toast after posting says who will find it.
- **Lost answer:** an adopted-text comment keeps its id until answered, so posting it again cannot save it
  twice. **Discard** on words already sent reads the record first: if the comment is there it says so, and if
  the record cannot be read a second Discard clears the box. If other words are on the record under that id,
  the box says so and the next Post makes a separate comment. Two tabs each posting the same words make two
  comments: each Post is deliberate. A duplicated tab carries the same id, so the same words posted from both
  are one comment.
- **Words already quoted:** choosing **Comment** on other words does not change what an unposted or
  unconfirmed proposal comment is about.

#### The lists above the text

**Waiting for you** (#181). Above the text, anyone with a role in the set sees what waits for them, one item
to a row; past five, four show and the rest fold under “N more”, as under **Since your last visit**. For
both lists, nothing is emailed and nothing is stored on the server.

| Waits for | What | Until |
|---|---|---|
| The person named, or a chair for `@chair` | a comment by someone else that names them | they comment there, press **Done**, or the item is decided, withdrawn or closed after it was written (for adopted text: resolved or filed) |
| A chair | a vote left open, a held-over item now due, an adopted amendment not yet folded in (each leads to the step that answers it, an amendment's to its row) | that step is taken |
| A chair | wording an alternate or non-voting member sent for filing | it is filed or resolved |
| A chair | an open, undecided proposal with no author on the committee | it is assigned or withdrawn |
| A chair | report text sent for a recommended proposal and not yet answered: “Report text for #B is waiting for you” (leads to its Report explanation) | it is accepted or declined, its writer replaces it, or the decision it was written for no longer stands |
| Its writer | report text a chair declined, one's own decline aside, for a heading the template still has: “Your report text for #B was declined” (leads to its Report explanation) | **Done**, they send another, or the decision no longer stands |
| A chair | a comment on the open document's adopted text that somebody else wrote | it is answered or resolved, or **Done** |
| The author | their open proposal on an earlier text, while Update is open to them, or one that no longer fits, while they can edit it (**Update** is beside the first) | that is done |
| The author | another's proposal, still to decide or recommended, that cannot pass with their undecided one: “#T conflicts with your #F” (one row each; an amendment, the reader's own or another's, adds nothing its parent already conflicts on; none for one they declared theirs a competing version of) | the conflict goes, or either is decided against or withdrawn |
| Whoever can accept it | a suggestion on a proposal | it is answered, or a vote opens |
| Its suggester | a declined suggestion | they put it to the committee or leave it |
| The idea's author | an idea of theirs that someone else filed as a proposal (read with the document’s ideas, as idea mentions are) | **Done** |
| The amendment's author or the suggester | a withdrawal by someone else that took their amendment, or their unanswered suggestion, with it; it is not listed again under **Since your last visit** | **Done** |

- Opening a mention does not clear it (#184: a question was lost by looking at it). Done is remembered on this
  device only, and is kept at sign-out (§20).
- More than three held-over items due are one line, “11 held-over items are due”.
- Comments on proposals are scanned across the set, adopted-text comments in the open document
  only.
- With nothing waiting, the list is not drawn: no label and no line stands above the text for it (decided
  2026-12-31). Only in the visit where the person has just cleared their last item (“Done”, or “Mark all as
  seen”) does it say so, once everything the list is made from has been read: “Nothing is waiting for you.”; in a
  set of more than one document, where only the document on screen was read, “Nothing is waiting for you in this
  document.” Until then it says “Done.” A read that failed is always said.
- A suggestion's card draws the whole sentence with the change marked, so nobody accepts words out of their
  place.
- Where the list of people is needed (a comment holds an “@”, or a chair has unfiled wording to sort), the
  line waits for it, so it does not change under the reader. If the list cannot be read, no name in a proposal
  comment is matched, unfiled wording is left out, and the line says so.

**Since your last visit** lists the document's proposals that are new or changed, each with what happened to it,
with an “Updated” chip on
the note, “N proposals updated” in Contents, and **Mark all as seen**. The marks are the `librecanon:activity:`
values
below.

- To the new author of a proposal someone else assigned to them it says “#AB <title> was assigned to you by
  <name>” (from its `assigned` state event, until marked seen; not on a first visit, nor where names are
  hidden).
- It lists new comments by others on the document's adopted text, and says once each: that the reader's
  amendment has been taken in (“#M.a1: #M now has your wording.”), that the adopted text changed (with **What
  changed**; that a proposal was only restated on it is said to its author alone), and how the last cycle closed
  (“The 2027 cycle closed: 14 adopted, 1 failed, 2 carried over.”). One noted as adopted or failed counts as
  that, also when it was carried forward; “Not reached” and no note count as carried over. A minority report has
  no outcome of its own, and reads so.
- A first visit records everything as it stands, proposals never opened included, so a later change counts. A
  new comment is no news once its card or page was opened, or it was answered with **Done**.
  One's own new proposal starts as it was filed.
- **A changed role** is said once above the text (“You are an alternate now: you can comment and suggest
  wording.”), with **Done**.
- It says once, without chip or count, that a proposal you wrote, commented on, amended or suggested on was
  withdrawn by someone else: “#X was withdrawn by its author.”, “by the chair” where the withdrawal carries
  the chair’s note, “with #parent”, else only “withdrawn”. Opening it or **Mark all as seen** clears that.
  Where names are redacted only your own suggestion shows your part.

#### Passage questions and ideas

**Comments after the text moves.** A comment whose passage still stands once in the adopted text, word for
word, is drawn there again; the others are listed above the text under “Comments on passages no longer in the
text”, each with the passage it was made on. Suggested wording is placed on today's text by the rebase an Update
uses (§6), from the kept earlier text. Where it fits, its card and page show the changed paragraph against
today's wording and it can be filed as it reads there. Where it does not, they say “The passage was changed
after this was written.” and show the earlier paragraph with the suggestion and today's paragraph; its author
has **Suggest again on the current text**, which opens the box on today's paragraph with their words typed. A
document's own heading lines (`title:`, `source:`, `adopted:`) are never drawn.

**Passage questions.** A comment on adopted text is stored as a passage question: a title, question and
zero-based, end-exclusive range pinned to the adopted SHA, plus the words selected (`quote`, up to 5,000
characters). The thread quotes those, not the whole passage; without a selection it quotes the passage's first
line cut to about 200 characters. The title and stable private link are discoverable on another signed-in
device. A changed adopted base keeps the original excerpt and asks the author to select a current passage.

- The author or chair can resolve the thread (**Mark resolved**). On the author's own unfiled suggested wording
  the button reads **Take back**, since it withdraws words, and the thread then reads “Taken back by <name>.” A
  comment, one's own unanswered one too, and an idea already filed as a proposal read **Mark resolved**.
- **Reopen** undoes either. A resolved idea cannot be filed, by the chair either, until it is reopened
  (`409 idea-resolved`; #184).
- **Show resolved** on Text finds a resolved thread again with its replies and attribution.

**Develop and file.** The passage editor saves wording and explanation as revisions of the idea. **File
proposal** confirms the saved revision and the audience for the filed portion. The Worker checks both, then
assigns the working letter and formal number atomically. The private link, attributed replies and suggestions
remain available to the committee. Only filed revisions can reach the ordinary snapshot and the formal
proposal workflow. A suggestion's page names its place under the title, and keeps the name of whoever wrote it
(revision 1's), whoever files it. The filing sheet starts with the suggestion's title (empty where that is only
a comment's first line) and says whose name the proposal will carry: the writer's, or the filer's with
“Suggested by <writer>” when the writer cannot propose (on a redacted instance the sheet names nobody).

**Save now, justify at filing** (#119, #180). A small edit must cost no more than a shared document's
suggestion: click, type, send.

- **Propose** on Text does not ask for the explanation fields the set's template requires; the note and the
  “Yours” line say “no reason yet” until one is added.
- An idea (an alternate's or non-voting member's **Suggest** on Text) asks for nothing but the wording. **File
  proposal**, by the author or a chair, shows the required fields. A chair who files an idea left by an
  alternate or non-voting member becomes the proposal's proposer, since they cannot edit a proposal.
- An unfiled idea shows only to the set membership that can read it, and never reaches the ordinary snapshot
  (§20).

**Limits on unfiled ideas**

- **An unfiled idea always holds a question or wording.** Editing one, or accepting a suggestion on one, so
  that it would hold neither is `409 needs-wording`; a backup holding such an idea would be refused on
  restore.
- **At most 20 open ideas per person on a document** (#186): the next one, or reopening a resolved one, is
  `409 too-many-ideas`. Filed and resolved ideas do not count, and a resent capture is answered as before. The
  document's list sends an open idea's wording; for a resolved one it says only that there is some (`worded`),
  and the full record carries it.
- **An unfiled idea's wording is at most 100,000 bytes (UTF-8) longer than the adopted text**, for each
  document it changes: capturing, editing and accepting a suggestion past that is `413 too-large`. It is a
  margin and not a flat cap, so a long document can still be reworded. A filed proposal keeps its own limits,
  and filing does not check this one.

#### Suggested wording

**Suggestions (#59).** Comment-capable members start from a highlight in proposed wording or the **Suggest
wording** button. On a proposal, the button identifies the proposal and starts with the first affected passage
that fits in a suggestion. When the person already has an open suggestion on this revision, it starts from
that suggestion's passage and replacement (saving makes a new one).

- **Choosing the passage.** **Change target** opens the passage finder, which opens directly when there is no
  suitable passage to preselect. The finder supports keyboard selection of a phrase and an explicit
  whole-passage choice. Search matches show their surrounding words. When the rendered highlight cannot be
  mapped to its exact source, ask the member to select the exact target or explicitly choose the whole
  passage.
- **Writing it.** The composer shows document, passage, revision and a live redline before Save. Removing
  wording requires an explicit action. Returning to the passage restores focus and leaves an unsent draft
  available to resume.
- **Reading it.** An open suggestion says "Not yet taken up by a member or the chair" (on a withdrawn
  proposal, "Proposal withdrawn"); an idea its viewer cannot edit or file says it is not yet taken up by a
  member or the chair. Saved suggestions can open the target in context: the changed words marked within the
  text around them, or, once the wording has moved on, the suggestion against the words it was written on.

A suggestion binds a source revision and document hash to its exact target. Phrase replacements preserve all
characters outside the target.

- **Who answers.** The author can accept or dismiss while drafting. A proposal with no author fingerprint (a
  seeded or imported one), or whose author is no longer a member or the chair, has no author to do it, so the
  set's chair accepts or dismisses its suggestions on the same terms; while the author can answer, the chair
  cannot (#112, #181). An author who gets the role back answers again.
- **Acceptance** appends a revision and records the suggestion disposition together. It is refused with
  `409 amendment-pending` while an amendment to the proposal, at any level below, is under consideration, as
  agreed wording is (§5; #187), and with `409 stale-base` while the proposal, or one it amends, is behind its text (§5). The
  private record says both (`amendmentPending`, `behind`), so the screens say so in place of Accept; declining
  stays. While it is behind, **Suggest wording** is not offered either (`409 target-behind`).
  Words typed before then stay within reach, to copy or discard, with the reason they cannot be sent.
- **When the source moves.** Concurrent suggestions retain their individual source wording. When the source
  changes during composition or review, retain unsent replacement wording, identify the earlier target and
  require a fresh comparison and explicit review against the current target. A suggestion on a document its
  target does not itself change (an idea with no wording yet, say) is marked `moved` in the private record once
  that document's text changes, and is likewise placed on the current text before it can be accepted. It can be
  placed only where it was made: the same passage, followed through the changes since, or part of it. Anywhere
  else, accepting it and putting it to the committee are refused `409 suggestion-elsewhere`, since the amendment
  names its author.
- **Other ways to use one.** Pending suggestions can open an amendment preview and retain their provenance
  when offered. The chair can open a suggestion in the wording preview and record the agreed wording (§5,
  Record as agreed wording); opening the preview does not record agreement. A used suggestion reads “Used in
  the wording … recorded as revision N” (`disposition: 'recorded'`).

#### Activity marks

**Proposal activity (#59).** The list row and proposal heading distinguish wording changes from comments,
private suggestions and filed amendments using distinct icons and visible links.

- **Naming.** Suggestion links read “N suggested wordings”, never bare “suggestions”, and the Suggest wording
  sheet says suggested wording is replacement wording for one passage, not a comment, and that saving it does
  not file a proposal or amendment (#58).
- **Links.** An activity link focuses its corresponding section or first unseen item. A substantive wording
  change links to a redline between the previous viewed revision and the new revision; if the earlier revision
  cannot be compared, offer the current wording. A newly filed amendment or a procedural status change does
  not mark the parent wording changed.
- **Baselines.** Each activity type has its own viewing baseline. Show totals before a baseline exists. New
  counts refer to activity since the reader last viewed that category on this device. Marking one category
  read does not clear the others.
- **The "Updated" chip.** Separately, a proposal this browser has seen whose revision, status or comments
  (one added or withdrawn) have changed since carries an "Updated" chip on the Proposals list and, once, on
  its page. The chip says what changed: “Updated: recommended, wording changed”. “Wording changed” is said only
  of a revision that changed it; an Update reads “restated on the new text”, and others “reasons changed” or
  “title, Depends on line or competing versions changed”. The list summary says "N
  updated since your last visit", and opening the proposal clears its mark.
- **The shared mark (#219).** Beside that private chip, the list row and the chair's bar carry one mark drawn
  from the record, the same for every reader: `rewordedAt`, when the wording last changed after filing, read
  against the instance's day (§5, Dates). It says “today” on that day, “yesterday” on the next, then nothing.
  A change dated after the reader's own day (a clock a little behind) reads as today. In the bar the time beside
  the word is still the reader's own clock's (§5, Dates). New wording, a folded
  amendment and agreed wording count, also when changed back, and also on a proposal filed the same day; a
  restatement on a newer text, new reasons or a new title do not. A withdrawn, closed or decided row keeps it.
  While a row carries it, that row's chip leaves out “wording changed” and keeps the rest. It is not on the
  proposal's page, the Text note or the members' line of a meeting.
- **The reader's own actions.** Their own comment, comment withdrawal, new wording or status record never sets
  the chip (their own comment is never counted as new, wherever it was written). Posting a reply marks the
  comment it answers as read, and leaving a proposal's page marks its comments read.
- **Storage.** The last-seen values live only in `localStorage` under the `librecanon:activity:` keys; there
  is no server state. A batched, access-checked read provides suggestion markers only to current members of
  the specified set; a refusal clears them without offering a retry. Private suggestion identity and text stay
  out of public snapshots, editions and links.

#### Comment and suggestion requests

- **Comment** (`POST /api/comment`) appends a comment row: `> quoted selection` (when there is one) + the
  comment, both stored verbatim with newlines intact, carrying the author's attested name from their sign-in
  (§10).
  - The editor sends selected wording as an editable Markdown blockquote in `body`. The API also accepts a
    separate `quote` field and renders it for comments that use it. Comments render through the single
    Markdown component, no raw HTML (§10, §20).
  - An `alternate` or `nonvoting` member may comment, on a proposal, and on adopted text by a passage question
    or an idea (**Suggest**): as in a meeting, those who read along may speak. They may not develop, edit,
    file or amend; the Worker allows `POST /api/passage-ideas` (capture) and replies to the `comment` roles
    and keeps edit and file with the author or chair (`propose` roles).
  - A resend of a comment the same person posted there in the last ten minutes (same proposal, text, quote and
    reply, not withdrawn; a second tab, or a retry after an unconfirmed answer) is answered `201` with that
    comment's id and writes nothing, so it is never posted twice. The same words posted later (after a
    revision, say) are a new comment (#147, chosen over a client-made key, which a second tab would not share
    and which needed a new column).
- **Reply** on a comment (`replyTo`, the id of a public comment on the same proposal) posts an ordinary
  comment that names the one it answers ("replying to Name"). Anyone who may comment may reply; a reply to a
  comment on another proposal, a private reply, a withdrawn comment or a missing one is `404`.
- **Withdraw** (`POST /api/comment/withdraw {set, id}`) is the author's alone, while they still hold a role in
  the set: it stamps `withdrawn_at` once, after an inline confirmation. There is no edit and no undo. The button
  stands on the reader's own comments: by name, and where names are hidden by the ids the private activity read
  gives them. A comment written before the wording last changed is tagged “before the wording changed on 12 Dec
  2026”. Anyone else's withdraw, a second one, or one on a private reply is `404`.
  - The row and a backup keep the text. On a private instance the snapshot serves it, folded away under
    "Withdrawn by author"; on a public or redacted one the snapshot, and every report made from it afterwards,
    has the comment with an empty body and no quote (#187). An instance made private again serves the words to
    its members, and Admin says so before the change is saved.
  - Redaction keeps `replyTo` and `withdrawnAt`, which carry no identity.
- **Withdraw a wording suggestion** (`POST /api/wording-suggestions/:id/withdraw {set}`) mirrors it: the
  author's alone (fingerprint match), while they hold a role in the set, on an open suggestion not yet
  offered, after an inline confirmation. It closes the suggestion as reviewed by the author with
  `withdrawn = 1`; the text stays in the record, shown "Withdrawn by author", and it can no longer be
  accepted.
  - There is no edit: Suggest wording reopens the person's own open suggestion to revise.
  - Anyone else's or a second withdraw is `404`; a reviewed or offered one `409 suggestion-reviewed`.
  - The record read marks the reader's own suggestions `mine: true` (computed in the Worker; no fingerprint
    leaves it), which drives Withdraw and Suggest wording's reopen.

#### Committee-only reads

Each of these is for a current role in the specified set in every visibility mode, is served
`private, no-store`, and carries no fingerprint. Rankings and the meeting row are also served to an admin.

- **Passage ideas:** `GET /api/passage-ideas` with a set and a document, idea ID or formal number. It also
  excludes preparatory aliases. Both reads carry `earlierTexts`, the replaced adopted texts that wording was
  written on, by hash. With `brief=1` beside a document it answers only where the open comments are, with none of that
  (§20). Active private views check for shared updates with the passage watcher
  (**Shared revisions**, above). A private write recovery checks that record before another submission. Export
  and restore carry the internal threads and suggestion history in the full Admin export.
- **What an import changed:** `GET /api/document-changes?set=&doc=` answers `{ sha, previousSha, previous }`: the
  text the latest import replaced (`documents.previous_sha`). It is gated as `GET /api/snapshot` and served
  `private, no-store`; `404` where no earlier text is kept. It crosses the same boundary as the snapshot: both
  texts were adopted text. What the committee had on a passage comes from the snapshot and `GET
  /api/passage-ideas`, each under its own rule.
- **The box for report text** opens holding what the Report prints for that heading now, labelled “Report text for
  <heading> (replaces the text above in the Report)”; the chair's button reads “Use in the Report in place of
  <heading>”. Where nothing prints under the heading, the bracket is left out. A person with a text of their own
  waiting finds the box holding that, since sending replaces it. The button to send is off while the box holds what
  prints or what is waiting. One exception: while the item is listed under “Reasons written before the committee changed
  the wording”, the chair may send and accept the text unchanged, which records that the reason still holds and ends the
  notice. Where the printed text changes under words being typed, the page says “The text above
  changed while you were typing.” and keeps them; a send that would replace an acceptance the page has not shown is
  refused. “for revision N” is shown to the chair, and on a text that is out of date.
- **Report explanations** supplied after the vote (§5, #65): `GET /api/report-rationales?set=&number=`. The
  Proposal page reads it, and checks for others' submissions with the passage watcher.
- **Rankings:** `POST /api/rankings {set, order, out}` replaces the voting member’s own ranking (500 distinct
  proposal IDs total) without changing `data_version`. `GET /api/rankings?set=` returns named voting members’
  rankings and the caller’s own lists to any set role or admin.
- **The meeting:** `POST /api/meeting {set, item}` (the set's chair only; `item` a filed proposal of the set,
  or `null` to take it down) keeps the one row per set of `meeting_now`: proposal and time, no name.
  `GET /api/meeting?set=` answers `{item, last}` (`last`: the id of the set's newest event) or `{}` to any set
  role or admin, and `{}` once the row is 12 hours
  old, so a laptop shut without **End meeting** stops showing. The row is outside the record like rankings: no
  `data_version` change, not in the snapshot, an edition or an archive. Restore, New term, clearing the
  roster, deleting the set and demoting or removing a chair remove it.

#### Machine review

**Machine review (#70; §15 Instance configuration, §20).** Off by default; an admin turns it on. It advises
only: a review never edits text, files anything, changes a status, moves `data_version` or blocks a save, and
nothing depends on one having run.

- **What and who.** One open, filed proposal at a time (amendments included), reviewed by a member or the
  chair of its set: `POST /api/review {set, number, expectedRev}`, where `expectedRev` is the revision the
  person saw (any other is `409 stale`). Withdrawn, folded and cycle-closed proposals are refused
  (`409 closed`); an unfiled `~` draft has no number, so it can never be named. An amendment is reviewed
  against its parent's wording, a proposal against the adopted text. There is no whole-set review: at a
  national committee's size, its adopted texts and proposals together exceed the prompt cap and Workers Free's
  10 ms of CPU per request. Cross-proposal conflicts stay with the merge's conflict counts (§5).
- **One at a time, within limits.** One review in flight per proposal (`409 review-running`); a run past its
  deadline reads as a timed-out failure and no longer blocks. Every run counts against the instance's hourly
  pool (`429 review-instance-limit`) and the person's hourly cap (`429 review-person-limit`); a prompt over
  200,000 characters is refused, never cut (`413 review-too-large` with the count). Each refusal comes before
  the service is called or anything is counted.
- **In the request.** The button waits for the reply (90 s; the browser waits 95 s). This is not a write to
  the record: the browser takes no write lock and reads no snapshot, so editing, commenting and deciding stay
  available while it runs. The reply, or the failure, replaces the stored review for that proposal; re-running
  is always allowed. A reply that contains the key has it replaced before it is stored.
- **Automatically.** Review button only is the default on every instance. In the admin's "Also review each
  draft save" mode, the Worker also reviews a filed draft after each save that changes its wording or blanks
  (propose, except a minority report that asks for no change; an edit that changes them; filing an idea;
  accepting a wording suggestion), charged to the person who saved, in the background after the response
  (`waitUntil`, 25 s). A refusal there is silent, a failure leaves the last finished review in place, and the
  save is never delayed or failed. A `private` instance may opt into this mode once the admin has confirmed
  the host with its private-instance warning (§20).
- **Reading.** `GET /api/review?set=&number=` answers `{ enabled, runnable, review, stale }` to anyone with a
  role in the set or an admin, on every visibility, `private, no-store`. `stale` is true when the proposal has
  moved past the reviewed revision or is no longer open, and `runnable` is false while the endpoint is missing
  or its host unconfirmed (the panel then says new reviews are paused instead of offering the button). The
  panel checks again with the passage watcher, so an automatic review appears when it finishes. The reply
  renders only through `Markdown.svelte`, its headings starting at level 3 under the panel's own heading.

### Status

**Try out a wording.** Any member or the chair can open the wording of an open item in the preview: the editor
in `agree` mode, typed from the item's own wording, where selected changes feed only the comparison. The
page's button reads **Record as agreed wording** for the chair where that can be recorded now and **Try out a
wording** otherwise (#109).

- **The chair, on an undecided item,** also sees a **Committee agreement** fieldset (note, date) and **Record
  as agreed wording**, the only gold button, and can correct the title. An automatic title is shown as it will
  be written again: the title shown is the one recorded. The chair can also give each blank the value the
  committee chose: it is written into every use, and the blank is gone, with Undo until the wording or the
  blanks change.
- **Everyone else, and anyone on a decided item,** sees “preview only”. So does the chair while recording has to
  wait (§5), with what it waits for: an amendment below whose vote is open or that is not folded in, or a parent
  behind its text. A note or title already typed stays in view.
- **The page's button** is under **More** in Take part and read, or a button of its own when it is the only
  extra action.
- **The record.** The proposal page's **Wording** timeline lists each consideration, agreed wording (“Wording
  agreed · revision N → M”, with **View wording** and **View earlier wording**) and release.

**Set status** marks a stage that decides nothing: pick a status (the current one is preselected, else the
first the person may record) that applies to the kind and that the person's role may record (§5), then
optionally a note, a ballot reference and a count (a non-numeric count is marked), with a date, today by
default and not later.

**A result** is recorded in the chair's step (§5): the outcome, then without objection (`withoutObjection`),
by consensus (`consensus`) or a count (yes and no as whole numbers, abstain blank meaning 0; empty fields and
a count of zeros are marked and not sent). A `decided` status with no manner is `400 manner-required` (§5).

**What the step sends** (#182). Every write names what the chair was looking at, so a second tab or a second
chair is refused and shown what the first one did.

| Button | Request | What it is checked against |
|---|---|---|
| Open the vote | `POST /api/status`, `event: "consider"` | the revision shown, and the decisions above that it said it would reopen (`reopens`) |
| An outcome | `POST /api/status`, `event: "status"` with the manner, date and ballot | the revision shown |
| Fold in | `POST /api/proposal/<amendment>/fold` | the amendment's revision |
| Take a hold-over back | `POST /api/proposal/<n>/hold-over/undo` | the hold named is the item's, nothing later ended or replaced it, and the item is open and undecided |
| Hold over | `POST /api/proposal/<n>/hold-over` | the revision shown; the item is still open and undecided |
| Close the vote | `POST /api/status`, `event: "return_to_drafting"` with the reason | the vote shown is still open |
| Reopen | `POST /api/status` with `reconsidersEventId`, the reason and `reopens` | the decision that stood when the form was opened |
| Correct the record | `POST /api/proposal/<n>/correction` with the count, the reason and where the right count is recorded | the count and last correction that stood when the form was opened |

- **In flight:** every button of the step is off, here and in every other note, because the app sends one
  write at a time.
- **Refused:** the record is read again, the step says why in words, and what was typed stays while its form
  still applies.
- **No answer:** the step offers **Check the record** and never sends again by itself. An adoption that was
  not confirmed sends no fold.
- **Saved but not refreshed:** the step offers **Retry refresh**.
- **Reload, or the note closed:** an open form and its words are lost. Nothing of the step is kept in the
  browser.
- **The record moves under an open form:** the form stays while it still applies and otherwise gives way to
  what the record says. If the decision or count it was opened on changed, the first press says so and sends
  nothing.
- **From the meeting's bar** (§5; #183): the same requests.
  - An outcome sends today's date and no ballot. Undo of a decision is Reopen with the reason "Recorded in
    error" (or the Reopen form with an empty reason when a decision above it would reopen too), and Undo of a
    hold-over takes it back (above). Leaving an adopted amendment sends Fold in.
  - While one is in flight or unanswered the bar cannot leave the item. After a reload the current item comes
    back, and an adopted amendment that is not folded is still folded on leaving, unless something keeps it
    (§5).
  - A meeting open in two tabs is one meeting: each takes up what the other stores.

**What a status write records**

- The write appends the status event (`bound_rev` set on `consider` and every `decided` status) in one atomic
  transaction (§5). The history shows who recorded it and when, and the roll when there is one.
- It is accepted only on an open proposal: a withdrawn, cycle-closed or folded one is refused, and restore
  comes first.
- `by` is the member's assigned name, never sent by the app. `date` is the decision date, which the app may
  send (a real `YYYY-MM-DD`, at most one day ahead for time zones) and which defaults to the day of recording
  (UTC). Text fields (`note`, `ballot`) are one line.
- For a substantive decision, the recorder confirms the exact revision, comparison base and any blank
  definitions in that revision (§5). The write path verifies those references and stores that binding
  (`bound_rev`), rather than silently substituting the newest revision or the recorder's current exploratory
  selection; no record is written when the references do not verify. Unavailable wording cannot be recorded as
  an exact-wording decision. Later reads resolve the recorded `bound_rev`, not the current revision.
- The app records results; it does not run ballots. The full record shows the set's configured recommendation
  rule in one line, separately from convention adoption guidance (§5). The recorder confirms the applicable
  rule; the entered outcome is never computed from tally fields. This adds no attendance or quorum tracking,
  and does not make the app's record a certification that the meeting was quorate.

### Formal consideration

The chair for the set may open the vote, or close it without a result (a release) (§5). Planned (#64): a
designated recorder will also be able to mark the exact revision put to an external ballot. Release stays with
the chair.

- Both append a consideration event validated against the current D1 state; neither changes the set's outcome
  vocabulary. Both events stay in `considerationHistory`.
- Opening the vote preserves the exact revision and base confirmed by the chair, as `bound_rev` (§5).
- A release names the wording being voted on (the current revision, §5) and requires a non-empty note of how
  the committee agreed to reopen it. The Worker checks current state, not a stale browser's controls, and
  refuses a release after a substantive decision. Pending wording remains available from the history (§5).
- Two acts of the committee change the pending wording, and from then on the new revision is the wording under
  consideration (a decision or a release binds it): agreed wording (§5, Record as agreed wording), which
  appends an `agree` entry that names the revision it replaced and the one agreed, and folding in an adopted
  amendment (§5), whose own record says what changed. The page links the wording the vote was opened on as the
  one being voted on only until then; it stays in the history.

## 10. Access and security

Members write through the instance's Worker, the **write broker**. The sole auth model is
Cloudflare Access JWT validation plus a D1 `members` / `member_roles` lookup on every request.
There is no second mode and no member path around the Worker.

### The write broker

- **Where it runs.** The site is a single Cloudflare Worker serving static assets and `/api/*`
  against its D1 database (§7, §15); every other path is a static file and runs no code.
- **Private data is never a static file.** Live snapshots, editions and API responses are served by the Worker.
  - On a `private` instance they are served only after the same sign-in check as writes (below) plus a current
    D1 membership lookup, with `Cache-Control: private, no-store`.
  - On `public` and `redacted` instances the five open read routes (`GET /api/snapshot`, `GET /api/version`,
    `GET /api/editions/*`, `GET /api/proposal-wording`, `GET /api/document-changes`) are open (not gated by
    Cloudflare Access, §15) and snapshot, edition and wording reads are edge-cached (§7), since there is nothing
    to protect.
  - **`GET /api/health`** (§15 Engine updates) is not one of the four and is not in the Bypass application.
    The Worker answers it without a sign-in check because it returns no record, only `{ "engine" }` or
    `{ "error": "unhealthy", "failed", "engine" }`, `Cache-Control: no-store`, GET and HEAD only. On a
    `private` instance, and on any instance for a caller outside the Bypass routes, Access still stands in
    front of it; the updater reaches it through a service binding. It costs one D1 read and one asset fetch.
  - Static `data/snapshot.json` and `data/version.json` files exist only for offline and test builds
    (`npm run snapshot` writes them through the real Worker) and in the hosted sample (§13), and are never
    part of a deployed site: the deploy workflow does not run that step, and the Worker answers `404` to
    anything under `/data/*` (it is in `run_worker_first`), so a copy left in `dist/` by a local build is
    never served. A static file is never redacted, so it must never hold live private data.
- **Sign-in.** A member signs in through Cloudflare Access with a code emailed to them; no
  password and no other account. The Worker validates the Access token on every protected API request
  (signature against the team's published keys, a fixed algorithm, the application's audience
  tag, the issuer, the expiry, the not-before time when the token has one, and a non-empty email) and takes
  the verified email as the
  member's identity (`app/core/accessJwt.ts`). It never trusts the header unvalidated, and
  every failure, including missing configuration, is a refusal.
- **Storage.** D1 is the only storage of the site Worker (the updater Worker keeps its own records in
  one KV namespace, §15): twenty-eight tables (`STRICT`, foreign keys enforced; schema in
  `app/worker/schema.sql`). No member's browser holds any credential beyond its Access session.
- **Not a proxy.** The Worker exposes the app's own operations and never forwards an arbitrary request.
  - The operations are: propose a single- or multi-document proposal or amendment, edit, rebase, fold, withdraw,
    comment, change a title (chair), set a status, record formal consideration or its release, record agreed
    wording (chair only), publish an edition, change the roster, and the admin's import, seed, delete-set,
    configuration, new-term, an outcome after the close, export and restore.
  - Each checks the caller's role for the set it touches, binds the exact revision it acts on, and executes
    atomically.
  - The Worker changes adopted documents only through an admin's import (`import-set`, or `import-document` at
    New term), removes a set only through an admin's `delete-set` (§12), and replaces instance state only
    through a validated admin restore.
- **Requests.** Every write is a `POST` with a JSON body, a same-origin `Origin` header and only the listed
  fields; anything else is refused.
  - A write names its set, and the Worker checks that the proposal belongs to that set before it applies the
    role.
  - Mutating writes carry the `expectedRev` (or base SHAs) the writer saw; a stale one refuses with `409` and
    the draft is preserved (§7).
  - Text a member sends is stored verbatim and rendered only through the single Markdown component, never as
    raw HTML (§20).
  - Text that could nest quotes or lists more than 32 deep is refused (400), both what a member sends and
    adopted text (seed, set or document import, restore). On a line, each leading quote mark, list marker or
    typed bullet counts as one level, and so does each two columns of indentation before or between them (a
    tab is four); indentation alone and a rule line such as `* * * *` do not count.
- **Little stored.** The Worker keeps no member data of its own. D1 holds the records; portable
  backup files hold fingerprints, never email addresses (§7, §20; a name that is one apart, §10).
- **Secrets** (Worker secrets, set at setup, never in git): the key that fingerprints emails (Members and
  roles) and a Cloudflare API token limited to **Access: Policies**. The Access JWT settings (the team domain
  and audience tag, `TEAM_DOMAIN` and `POLICY_AUD`) are identifiers, not secrets, and are plain Worker
  variables.

Costs accepted with this design (§20): the Worker is security-critical server code; whoever
controls the Cloudflare account controls every write and every record. An instance keeps
portable Admin exports outside Cloudflare so its record does not depend on one account.

Proved on the deployed site (2026-11-11): the `Cf-Access-Jwt-Assertion` header reaches a static-assets
Worker's script on the `workers.dev` hostname, and `GET /api/whoami` returned the signed-in member's verified
email. From outside, a request with no sign-in, with a forged header or with a forged cookie is redirected to
the Access login before it reaches the Worker. Not proved: that no other hostname reaches the Worker (preview
URLs are off in `wrangler.toml`, and the validator refuses any token not issued for this application's
audience tag either way).

**Sign-in routes** (`app/worker/read.ts`; `GET`/`HEAD` only, `405` with `Allow: GET, HEAD` otherwise). They
work on every visibility, need only a verified Access token, and answer the caller alone, so every answer is
`Cache-Control: private, no-store` with no `ETag`.

- `/api/whoami` returns `{ email }` for any verified caller, listed or not.
- `/api/session` looks the caller up by fingerprint in `members` and `member_roles`, fresh on every request,
  and returns `{ name, admin, roles, activityOwner }`, with `founding` for a holder of a founding grant
  (below).
  - The activity owner is the browser's key for the verified caller: the SHA-256 of `activity:` and the
    member's keyed fingerprint, so an address cannot be tested against it by anyone who reads the browser's
    storage. It is used only to scope local activity and suggestion drafts. Keeping it in the session lets the
    browser clear the right account's data if Access refuses a passage read after that session expires.
  - It can return `403 not-on-list`, whose body is `{ error, activityOwner }`: the verified caller's own
    activity owner and nothing else, so their browser can show them what they had typed and not sent (§20). No
    other refusal carries it.
  - It can also return `500 not-configured` (no fingerprint key), `500 bad-member-name` (a stored name that
    fails `isStoredName`) or `503 unavailable` (D1 failed, never with SQL).
- `/api/login` returns `303` to `/` for a verified caller; it exists so the app can send the browser through
  the Access login on an open instance, where `/` itself is not gated (§8 Sign-in).

An unverified caller gets the validator's own refusal (`401` with its reason, `500 not-configured`,
`503 signing-keys-unavailable`), on write routes too. Every other `/api/*` path the Worker does not serve is
`404 not-found`.

### Members and roles

The D1 `members` table lists each person: a numeric `id` (the browser's only handle on them), a display
`name`, a unique fingerprint, an optional instance-wide `admin` flag and an optional `founding` grant;
`member_roles` holds their role per set.

- **No sign-in address is ever stored in D1 or backups**, in any visibility mode, except where a person's name is
  one (Names, below). Cloudflare Access holds the
  emails (it must, as the sign-in list). The Worker hashes the verified email with its key (`FINGERPRINT_KEY`:
  HMAC-SHA-256 of the trimmed email with A to Z lower-cased and every other character as it is, `foldAddress`,
  `core/members.ts`) and looks the entry up; without the key nobody can test a guessed
  address against the tables. Losing the key costs re-entering the members' emails, nothing else. Fingerprints
  never leave the Worker in a read: the snapshot and text exports carry names, never fingerprints, and only the
  Admin export (§7) holds them. The one place a roster
  address is returned to someone else is `reveal` (below), read from Access for one row.
- **Names are assigned, not typed.** The name on a member's records is the `name` the chair or
  admin entered for them, looked up from their verified sign-in. A name is 1 to 100 characters
  with no leading or trailing space, no `<` or `>`, no control character (`\p{C}`), no line or
  paragraph separator (`\u2028`, `\u2029`), and no line break (`isStoredName`,
  `core/members.ts`): a name that could break rendering or exports is refused when
  the roster is written, makes the tables invalid when they are read (a bad row fails closed,
  §20), and is refused again wherever a name is recorded. A new name (a person added or renamed, a seed's proposer) is also refused
  when it is an email address (`isNewName`). One stored by v0.11.0, which took them, is kept: its records restore and its owner can
  still sign in, and a chair or admin can rename them. Until then that address stands in `members`, and afterwards it
  stays in D1, in backups, in what the person wrote and in the admin log, as any earlier name does. The restore form counts the people
  on the roster whose name is one, not names left only on records by people since removed or renamed.
- **Roles, per set.**

  | Role | May |
  |---|---|
  | `alternate`, `nonvoting` | view and comment (on proposals, and on adopted text by a passage question or a suggested wording, §9), and supply a report explanation after the vote for the chair to accept (§5, #65). Two names, one set of permissions: an alternate, or a non-voting member. Neither counts toward a quorum or a vote (a vote cannot be transferred, RONR 45:70; the president, ex officio, is not counted for a quorum, 50:16) unless the organization's rules say otherwise |
  | `member` | also propose, amend, edit an unlocked draft, record the statuses whose `roles` name `member` (none unless the configuration says so, §5), declare and sign a minority report, withdraw their own signature or a declaration as declarer or proposal author (§5), and be listed in a roll call |
  | `chair` | also record formal consideration and its committee-authorized release, record every status whose `roles` name the chair (a status without `roles` is the chair's alone), publish an edition, and add, remove, rename and change the role of people in this set (alternate, nonvoting, member), set the report order (§5), and change the date of the set's convention, nothing else in Committee settings (§15) |
  | `admin` (instance-wide flag) | invite a founding chair (below), assign the chair and the admin flag, change any role in any set, import, change configuration, start a new term, export and restore; no committee rights unless also given a role |

  There is no reader role. On a `public` instance anyone views without signing in; on a `private` one only the
  people in these tables get in. The Worker checks the role for the set being written, so two committees in
  one instance are separated for writing (§15, Several sets).
- **The founding chair.** An admin invites someone to set up a document set without making them an admin.
  - **Invite.** `add {email, name, founding: true}`, with no set, role or admin flag, sets `members.founding`
    to `""` (pending), also on a person already listed. Inviting someone who is already an admin is
    `409 already-admin` (re-asserted in the transaction), and inviting a holder of a used grant starts it
    over, ending their rights on the set it named.
  - **Use.** A pending grant allows one `import-set` of a set that does not exist (`409 set-exists`); the same
    transaction makes the holder its `chair` and sets `founding` to that set id. While they chair it and it
    holds no filed proposal, they may also `import-set` it again to correct it (the same rules as an admin's
    import) and `seed` it (`409 not-empty` afterwards). Nothing else opens: no other admin route, no other
    set. Every such write re-asserts the grant, and that the set is still empty, inside the batch.
  - **End.** An admin's change to that set (`import-set`, `committee-settings`, `import-document`, `new-term`)
    sets `founding` back to `NULL` in the same batch: the founder stays chair, and their next upload cannot
    undo it. A `committee-settings` save that changes no value is no change; an `import-set` ends the right even
    when nothing differs. So does an admin's `delete-set` of it, and so does their ceasing to chair it (`set-role`,
    `remove` from the set, `clear-set`): being made its chair again does not bring the right back.
  - **On the list.** A pending grant keeps a person with no role and no admin flag on the list (removal from a
    set, `set-admin false`, `clear-set`); removing them from the instance ends it. The roster marks pending
    rows (`founding: true`) for an admin only, never an admin's row. Backups carry the column and restore
    checks it.
- **Designated recorder (planned, #64; for committees using a separate secretary).** The chair
  may designate or revoke a member of the set to transcribe external questions, decisions and
  clerical corrections. Each entry is attributed to its actual recorder. This grant covers recording
  only. Roster management, publishing and changing motion wording keep their existing role checks.
  Where the committee supplies its seating rule, a seated alternate and the seat filled are recorded on
  that roll call. The seat counts once, the source is retained and the membership of the set
  is preserved across ballots. A later permanent appointment uses the ordinary roster change.
- **Changes during a term.** Membership and roles change whenever the committee does: a new chair, a
  resignation, an alternate promoted to member.
  - Each change is one action by the chair (for their set) or an admin in the Admin screen. The Worker writes
    the new membership in the same D1 transaction and updates the sign-in list in the ordered steps below,
    reporting partial failure rather than claiming an atomic change. Writes use the current tables, never a
    role cached in the browser.
  - Records are judged by the role held when they were made: a decision recorded by the chair stays valid
    after the chair changes. Revision and status-event history identify who recorded an act. The admin log
    (§10) says who changed the roster and when; it is not a roster for a given date, which it does not hold
    whole (setup's first admin and what a restore replaced are not in it).
  - Removing someone from the instance refuses their writes at once and, on a `private` instance, their reads
    at once (the membership check). The Access session is set to 24 hours as a backstop; an admin can also
    revoke it in the Cloudflare dashboard.
- **Per-person write limit.** When the binding is configured, target about 20 writes a minute per member,
  counted by Cloudflare's rate-limiting binding keyed on the fingerprint (no storage of the Worker's own), so
  one person or a stuck client cannot spend the instance's write budget (§7). Over the limit is a plain
  refusal; the app never retries a write by itself. Setup makes the binding and `check` reports it; an instance
  without it has no such limit, an accepted risk (only listed people reach the API, and an admin can remove
  one). Two exceptions:
  - The meeting's item (`POST /api/meeting`) is counted apart from the chair's other writes, at the same rate,
    so stepping through an agenda does not use up the decisions' allowance; it is the one write the app
    retries, once (§5).
  - A backup transfer (§7): its steps are safe to repeat, so the app may repeat them, and the repeated ones are
    not counted for an admin, who can already replace the whole record.
- **Roster.** The roster for roll calls and minority-report signers (§5) is the set's `member`
  and `chair` rows.

#### The sign-in list

- **The sign-in list follows the tables.** Adding or removing a person must also change the Cloudflare Access
  policy, and a chair does that without touching Cloudflare: the Worker changes the instance's one committee
  policy (its id is a Worker setting) with its worker token (`CF_ACCESS_TOKEN`, §15). The tables hold
  fingerprints, not emails, so the policy cannot be rebuilt from them. Instead the tables are authoritative,
  and the two writes are ordered so that a half-finished change can only leave the policy with an address too
  many, never one too few, which the next change removes:
  - **Add:** the chair or admin enters the email. The Worker adds it to the policy, then writes
    the entry and its fingerprint to the tables.
  - **Remove:** the Worker deletes the entry from the tables (writes are refused from that
    moment), then removes the address from the policy.
  - **Tidy, after an add or a removal:** the Worker reads the policy's addresses, fingerprints each
    (A to Z lower-cased, as for the tables) and removes every address whose fingerprint is not in the tables.
    The
    Admin screen's "Check sign-in list" runs the same step on demand and reports how many addresses it
    removed, never the addresses. The addresses are held in the Worker's memory for the request only, never
    logged or returned.
- Everyone who signs in must be in the tables, admins included: tidying removes any other address
  (the first admin is written to both at setup, §15 Instance setup).
- **Tidying never runs on doubtful tables.** It runs only when the membership reads and validates (empty
  tables, or tables with no admin, are invalid), and only in a request whose caller was found in those same
  tables by fingerprint. That proves the Worker's key matches the data, so a wrong or rotated key cannot pass
  this check and wipe the list. The caller's own address stays because the caller was found in those tables.
- **A large removal is held.** A tidy that would remove more than half the addresses left once a just-removed
  person's own address is out is not applied: the Worker reports the count, and an admin confirms it
  (`confirm`) before it runs; a chair is told an admin must confirm. The same check runs before the tidy that
  follows an add or a removal. Removing one of two people, or the last person other than the caller, is not
  held.
- A failed step is reported (`The sign-in list could not be updated (tidy); choose Check sign-in list.`),
  never retried silently, and the out-of-step marker below keeps saying so across reloads. A leftover address
  can still pass Access sign-in, but the membership check refuses writes immediately and private reads at
  once.
- **One policy edit at a time.** Cloudflare's policy `PUT` has no version check, so two overlapping
  read-then-write edits would lose one.
  - Every request that rewrites the policy (`add`, every `remove`, `clear-set`, `re-address`, `tidy`, when the
    Access settings are there) and every restore when they are there (§7) first takes a lease in D1
    (`sign_in_state`), before anything is written, and holds it to the end of the tidy that follows. Another
    request meanwhile is refused `409 sign-in-busy` before anything is written ("Another change to the sign-in
    list is still running. Try again in a minute.").
  - The lease runs 60 seconds (four Access calls at 10 seconds each, plus D1) and is let go when the request
    ends, however it ends; a Worker that dies holding it is freed by the time running out. D1 calls have no
    timeout, so a hung D1 can outlive the lease and let a second request in: accepted.
  - `unmatched` reads the policy but never rewrites it, and `set-role`, `set-admin` and `rename` never touch
    it: none takes the lease. Edits made by hand in the Cloudflare dashboard are outside it.
- **Out of step, until a clean check.** The tables and the policy can disagree after a failed step, an add
  whose tables refused it after its address went on the policy, a tidy held for an admin, a person on the
  tables with no address on the policy, or a restore (§7).
  - Each of these sets a marker in D1 (`sign_in_state`: the step and since when, never an address or a
    fingerprint), only on an instance with the Access settings, since only there can a check clear it. A
    marker that cannot be saved is logged with a fixed line and does not change the answer.
  - `GET /api/members` carries it to the chair or admin, so across reloads Admin shows "The sign-in list may
    have been out of step with the committee's list since <date>. Choose Check sign-in list." While a tidy is
    held it says instead "An admin must choose Check sign-in list and confirm the large removal."; otherwise
    someone who is not an admin, who has no such button, reads "Ask an admin to choose Check sign-in list."
  - Every tidy reads the whole policy, so any tidy that holds nothing back and finds nobody missing clears it,
    including the one after an add or a removal.
  - The marker is instance-wide: a chair sees it for drift in any set. It assumes the one committee policy is
    the only way in: a deployment that also admits members by another Access rule or policy would see
    `missing` that no check can clear.
  - Each tidy also reports `missing`, the number of people in the tables with no address on the policy (named
    by `unmatched`), and Admin says "N people on the list cannot sign in: choose Find people who cannot sign
    in." when it cannot name them.
- **The policy** is one reusable Access policy (Worker settings `CF_ACCOUNT_ID`, `CF_ACCESS_POLICY_ID`, secret
  `CF_ACCESS_TOKEN`, token limited to Access policies).
  - The Worker reads it, replaces only its email rules and writes the whole policy back
    (`/accounts/{id}/access/policies/{policy_id}`), keeping its non-email rules and every setting it was sent
    except the read-only ones (so a setting the Worker has never heard of is kept, never dropped, which would
    loosen the policy). A policy with no rule is never written; a call that does not answer in 10 seconds
    fails.
  - Verified against a live policy (2026-12-02): a PUT of what a GET returns, less the read-only ones, is
    accepted (a refusal would be a safe `502`, and the field would belong in the client's read-only list).
  - The read-modify-write is not atomic at Cloudflare, so the Worker holds its own lease around it (above). A
    change made in the dashboard at the same moment can still be lost, and a lost add is put back by the add's
    own check afterwards or by repeating the add.
  - Cloudflare offers no token scoped to a single policy, so this token could change any Access policy in its
    Cloudflare account (§20). An Access rule that asks the Worker at sign-in (External Evaluation) would need
    no token but was not chosen: the documentation does not say how it combines with emailed codes, and a
    person who signs in uses one of the plan's seats even when refused.
- An address is accepted without a space, quote, bracket or control or invisible character, with A to Z
  lower-cased. Any other letter is kept as typed, so addresses that differ in one are different people. How
  Access compares non-ASCII addresses is not verified. A chair's
  `add` shows (`signIn.added`) whether an address already belongs to anyone on the instance; accepted, since
  the chair is trusted with the roster of their set.

#### Changing the roster

**`POST /api/members {action, ...}`** is the one endpoint (chair or admin; what the request alone decides is
refused before anything is written, and an add that loses a race after its policy step leaves an address too
many).

| Action and fields | Effect |
|---|---|
| `add {email, name, set?, role?, admin?, founding?}` | puts a person on the list, or gives a listed person a role in another set, the admin flag or a founding grant |
| `remove {email\|id, set?}` | takes the role from one set, or the person from the whole instance |
| `set-role {email\|id, set, role}` | changes a role, or gives a listed person their first one in a set |
| `set-admin {email\|id, admin}` | sets or clears the admin flag |
| `rename {id, name}` | changes the assigned name |
| `re-address {id, email}` | gives a listed person a new address |
| `reveal {id}` | returns one person's address |
| `unmatched {set?}` | names the people whose address is not on the policy |
| `tidy {confirm?}` | runs "Check sign-in list" |
| `clear-set {set, expectedDataVersion?, transition?}` | removes every role in a set (admin only; New term, §11, and before `delete-set`, §12) |

- **Naming a person.** A new person is named by `email`, which is folded as above, fingerprinted and dropped: no
  address is stored or logged, and none is returned except by `reveal`. A person already on the roster is
  named by that `email` or by their roster `id` (exactly one of the two); `rename`, `re-address` and `reveal`
  take the `id`.
- **Authority.** A **chair** acts in their own set only, on `alternate`, `nonvoting` and `member`; the chair
  role, the admin flag, a removal from the whole instance, another set and another chair are the **admin's**.
- **Writes and answers.** The write is one `db.batch` that re-asserts the caller's authority and what was read
  (`409`, or `403` if the authority is gone).
  - Responses report `signIn: { added, removed, tidied, held, missing, skipped?, failed? }`: counts only.
    `skipped` says the tables changed and there was no policy to tidy because Access is not set up; `failed`
    names the step (`remove`, `tidy`) that left the policy as it was.
  - A failed policy step before an add writes anything is `502 sign-in-list-failed`; any failure after the
    tables changed (including one that is not Cloudflare's) is a `201` with `failed` set, never a failed
    request.
  - A request that needs the policy when the settings are not there is `503 access-not-configured`; one that
    overlaps another policy edit is `409 sign-in-busy` and writes nothing. `tidy` on tables with no member or
    no admin is `409 tables-invalid`.
- **`add`** always makes sure the address is on the policy, so repeating an add is how an address is put back.
  A person already on the list gains a role in another set (their name is kept, whatever name is sent), the
  same role again changes nothing in the tables (`201`, no `dataVersion`), and a different role in the same
  set is `409 exists` (use `set-role`). Afterwards the add checks that a simultaneous change to the policy did
  not overwrite the address.
- **`set-role`** on a person already on the roster who has **no role in that set** inserts their first one (D1
  only, no policy call, since their address is already on the sign-in list; `404` only for a person not on the
  roster or a set that is not there). Only an admin may do it, any role in any set; a chair gets the same
  `404` as for a stranger, so roster ids cannot be probed. The transaction asserts they still hold none, else
  `409`. The admin's roster shows such a row with a **Give a role** control.
- **`remove`** takes the role from one set; a person left with no role and no admin flag leaves the tables and
  the policy. Removing the caller is refused (`409 self`, which with "the caller is an admin" also means the
  instance always keeps one). A removal by `id` cannot name the policy address, so it deletes the rows and
  relies on the tidy step (the removed person's entry is one of those the tables no longer hold), with the
  same "more than half" hold.
- **`set-admin`** refuses an admin removing their own admin flag (`409 self`, which also keeps the instance one
  admin); `set-admin false` on an admin with no role and no pending founding grant is `409 no-roles` (remove
  them instead), asserted again in the batch (`409 conflict`), and `set-admin` to
  the value already held writes nothing.
- **`rename`** takes a name that passes `isNewName`. A name is instance-wide, so a chair may rename only a
  person who is not an admin and whose every role is `member`, `alternate` or `nonvoting` in a set the chair
  chairs (never a chair, not even themself, and never someone who also sits in another set); anyone else is
  renamed by an admin. The rename is re-asserted in the transaction (`403` if the chair's reach is gone, `409`
  if the person is) and a name already held writes nothing. A rename changes the roster and later records
  only; earlier records keep the name they were written with (Identity and attribution, below), and the rename
  control says so.
- **Re-address** (`re-address`) gives a person already on the roster a new address and keeps the row: the same
  `id`, name, roles, admin flag and founding grant, and everything they wrote (authorship follows the person:
  every `*_fingerprint` column is rewritten in the same batch, §20).
  - **Who.** The authority is `rename`'s: an admin on anyone but themselves (`409 self`: their session would
    end mid-request); a chair only on a non-admin whose every role is a non-chair role in a set they chair. A
    chair cannot re-address or reveal a person holding a founding grant (an admin hands that right on).
  - **Order.** Under the sign-in lease the new address goes onto the policy first, one guarded batch then
    moves the tables (roles deleted and re-inserted, fingerprint and history rewritten, `data_version` bumped
    once), and a tidy takes the old address off.
  - **Address already known.** An address that already belongs to another row is `409 address-in-use`; the
    same address is a repair of the policy only. A person already counted, ranked or signed under the new
    address keeps one row (`review_usage` counts of the same hour add; `minority_signers` and `rankings` keep the new
    address's row), and when the new address belonged to a removed former member, that member's remaining
    records become this person's.
  - **What is not carried over.** The old address is refused at once, and the person's activity owner (the
    draft key, above) changes with it: open drafts are not carried over, and the help tells people to save
    first. An admin's restore upload in progress is not carried over either: they start it again. A restore of
    an older backup undoes a re-address, and the row then shows Cannot sign in until it is re-addressed again.
- **`reveal`** returns `{address}` for the same callers as `re-address`: the address on the policy whose
  fingerprint is that row's, or `null`. It is the only place a roster address is returned to another person.
  It is read from the policy for that one request and never from D1, `private, no-store`, re-asserts the
  caller's right in the batch that writes the look-up's admin-log row, and returns no address unless that row
  is written. It returns only the one row's address, never the list. This is a convention-level guard, not a defence against the chair, who typed the address and can
  already read it in Cloudflare.
- **`unmatched`** lists the roster rows (member `id` and name only) whose address is not on the policy. A
  table entry with no matching address (the policy was changed in the dashboard) cannot be repaired without
  the email: the chair re-enters the address, and an `add` of the same person puts it back.
  - An admin may ask for the whole roster or one set; a chair only for a set they chair (`set` required;
    another set, or none, is `403`); everyone else `403`. It is read-only and `private, no-store`, runs only
    on tables that read and validate (`409 tables-invalid`), holds the policy's addresses in memory for the
    request only, and returns neither an address nor a fingerprint.
  - On Admin, **Find people who cannot sign in** (a chair or an admin, for the active set) asks for it and
    marks those rows of the roster table "Cannot sign in". The marks are cleared whenever the set or the
    record changes (a person added, say), so none outlives the answer it came from.
  - The row's **Add address again** fills Add person with the row's name and role and moves to the Email
    field, since the address cannot be recovered. The old row's address is not known: the same address puts
    that row back, a different one makes a second row beside it, so the notice after the repair tells the
    chair to use **Change address** on the old entry, since removing it would lose that person's history.
    **Change address** (`re-address`) is the fix when the address was mistyped or has changed.

#### Reading the roster

- **Roster by member id.** `members` has `id INTEGER PRIMARY KEY AUTOINCREMENT`, so an id is never given to
  another person and a stale roster page cannot act on someone new; the backup carries it like every column
  (§7). The fingerprint stays unique and stays the key `member_roles` joins on. The id is the only handle the
  browser gets: fingerprints and emails still never leave the Worker, except the one address `reveal` returns.
- **`GET /api/members?set=<id>`** is served as a read like the sign-in routes, `private, no-store`, never
  edge-cached and never in the snapshot, whatever the visibility (§20). What it returns depends on the caller:
  - **The chair of that set, or an admin,** gets
    `{ people: [{ id, name, admin, role, founding? }], drift: null | { since, step }, update: null | { notice, version, at }, newTerm? }`
    for the set's people. `drift` is the sign-in list's out-of-step marker (above). `update` is the updater's
    one `update_status` row (§15 Engine updates): `notice` is `reinstall`, `rolled back`, `failing` or
    `stopped` (table 25), and Admin words it for a chair or an admin, who are the only readers. `newTerm`, the
    close receipt's summary (§11), is for an admin only.
  - **An admin** may also list people with no role in the set, `role: null`. Without `set` an admin gets
    everyone on the instance, all with `role: null`, and anyone else is refused. A malformed `set` is `400`;
    an admin naming a set that is not there gets `404`.
  - **Anyone else holding a role in that set** (member, alternate, non-voting) gets the reduced roster
    `{ people: [{ name, role }] }` of the people holding a role in it, and nothing more: no id, admin flag,
    founding grant, person without a role, `drift`, `update` or `newTerm`. `set` is required for them.
  - **Everyone else is refused.** A signed-in person with no role in that set gets `403` (there is no
    instance-wide list but an admin's), and a signed-out reader gets nothing, whatever the visibility,
    `redacted` included.
- The caller's role is read again in the same batch as the list, so a person removed after the check is
  refused, not answered.
- The names `@` offers in a comment (§9) come from this same read; there is no other. The **People** screen
  (`#/<set>/people`, §8) and Help's line naming the chair read it.

#### The admin log
A record of who changed the roster, a setting or a set, and who looked up an address, for the dispute after
the fact (`audit_log`, §7; limits in §20).

- **What is written.** One row, in the same `db.batch` as the change it records, so there is no row without its
  change and no change without its row. The Worker reads the actor's and the target's id and name from the
  roster inside that batch. `detail` is built by the Worker from a fixed vocabulary, never from request text
  (a `rename`'s new name, which has passed the name rule, and a `new-term`'s cycle labels apart), at most 210
  UTF-16 units. `at` is when the
  request began.

  | `action` | `detail` |
  |---|---|
  | `add` | what was gained: `role <role>`, `admin`, `founding` |
  | `remove` | `role <role>`, `whole instance`, or both when the person left the list with the role |
  | `set-role` | `<role> to <role>`, or `first role <role>` |
  | `set-admin` | `on` or `off` |
  | `rename` | `to <new name>` (the target is the name before) |
  | `clear-set` | how many roles ended |
  | `re-address`, `reveal`, `report-order`, `meeting-order`, `delete-set` | none |
  | `settings`, `committee-settings` | the fields whose value changed; for `visibility` also what it was and became, and `machine review off` when going private ends it |
  | `review-settings` | the fields that changed, `enabled on` or `off`, `third-party consent` when the save records it |
  | `import-set` | `founding chair` when a founding grant takes the chair, the documents whose text changed, and `the configuration` when a set's config did; `no change` for none. Those past the limit are counted (`and 3 more`) |
  | `import-document` | the document |
  | `new-term` | `<cycle closed> to <cycle begun>` (the new one alone when both do not fit; a line break in a label is a space), then `convention` and `committee_rules` where the close changes them and they fit |
  | `restore` | the archive's `exportedAt`; a restore that closes the site to `private` also ends machine review, which the row does not name |

- **Not written:** a refused request; one that changes nothing (the same name, role or flag again, a settings,
  report-order or machine-review save with every value as it was, the same adopted text); a call that only
  repairs the sign-in list (`tidy`, an `add` or `re-address` with no table write); `unmatched`; setup's first
  admin; the updater; and `seed`, whose revisions name who ran it. A `clear-set` of a set with no roles writes
  none. An `import-set` is written even when nothing differs, since it
  ends a founder's right.
- **`reveal`** writes its row even when no address is found, and twice when asked twice: each was a look-up.
- **Kept.** 180 days, or the whole number of days from 30 to 3650 in the site Worker's `AUDIT_LOG_DAYS`; unset
  or anything else reads as 180. It is set in Cloudflare and on no screen, so an admin of the app cannot shorten it.
  The Worker's daily scheduled sweep deletes rows whose `at` is older, and nothing else removes one. The sweep writes
  no row and moves no `data_version`. A restore adds every row its archive holds, however old; the next sweep drops
  those past the period. Admin reading back from a row the sweep has since dropped starts again at the newest.
- **Reading.** `GET /api/admin/log[?before=<uid>]`, admins only (`403` otherwise), `private, no-store`, never
  edge-cached or in the snapshot: `{ rows, more }`, 100 rows newest first, or those older than the row
  `before`, which must be a row's `uid` (`400`). A row is `{ uid, at, actor, action, target?, set?, detail? }`:
  names, no ids. Admin shows it at the foot of the page, closed until opened, with each action in a sentence
  and roles, settings and documents in words. Nothing of it is stored in the browser.

### Signing in

A signed-in person listed in the D1 members tables acts within their role, and **Sign in** / write entry
checks `/api/whoami` through Cloudflare Access and returns in place. A person who is signed in but not in the
tables sees the standing not-on-list banner with **Sign out** (§8, Sign-in), never a Cloudflare error.

A key id the Worker does not know makes it fetch Access's keys again, at most once in 30 seconds per isolate;
the keys fetched serve every request.

Write surfaces display the permanent-record notice inline, as one short line directly above the submit action.
In the editor it reads "Your name and this wording become part of the permanent record." Under the comment box
it says who can read the comment, and whether with the writer's name, by the site's visibility; then what
withdrawing does (§9). The full wording is in Help (`docs/help/proposals.md`, What stays on the record): "Your
name, proposals and comments are permanent and visible to everyone who can read this committee's proposals.
Names in the change history stay after a person leaves the committee's list, and a minority report keeps its
signatures." That wording holds for every `visibility` value.

A posted comment's text is never deleted: its author can withdraw it (§9), which marks it "Withdrawn by
author" and, on a public or redacted instance, stops serving its words; the database and backups keep them, so
no notice offers deletion. Minority-report signatures (§5) are part of the permanent record once their signer
leaves the roster.

### Identity and attribution

Every record carries the name the Worker attested at write time, from the writer's verified
sign-in and assigned roster name. There is no markup to forge and no edit window that voids it.

- **Names come from the roster.** The Worker looks the verified email up in the D1 members tables and writes
  the assigned `name` (plus the fingerprint, server-side only) onto every proposal revision, comment and
  status event. Readers see names only.
- **History keeps the name it was written with.** A later rename does not rewrite past records;
  each revision row says who wrote it and when. Key people by fingerprint, not name: names are
  not unique and the chair may rename a member.
- **A fingerprint missing from the roster** (a removed member's past records) shows its stored
  name flagged as a former member — the record stands, the role does not.
- **Status records** exist only because the Worker checked the recorder's role for the set at
  write time (§5).
- **Revision rows are the record, not proof of intent.** An editor-name field says whom the
  Worker authenticated, not what a human meant; privileged Cloudflare operators can rewrite D1
  (§20).
- **Authorship.** Edit is the author's, and withdraw and restore are the author's or the chair's (§5), so the
  Worker must know who the author is. A display name cannot say, since names change and are not unique.
  - Each proposal stores its author's fingerprint (server-side, never rendered), and the Worker treats as the
    author only a caller whose fingerprint equals it. The chair may withdraw and restore any proposal of their
    set on the author's behalf.
  - A member whose email changes is **re-addressed** by a chair or admin (Changing the roster, above): every
    fingerprint column (`proposals.proposer_fingerprint`, `proposal_revisions.editor_fingerprint`, comment,
    suggestion, status-event, rationale, minority-report, ranking and review-usage keys) moves to the new
    fingerprint in the same batch, so authorship and the former-member flag follow the person.
  - A person removed and added again at another address is a new person with no history; at the same address
    they have the same fingerprint and are the author again.
  - A re-address is itself a transfer: a chair who re-addresses a member of their set to an address they
    control holds that member's authorship (edit, withdraw, minority-report signature) until it is moved back,
    and the admin log (§10) records that it was made. The chair already holds the roster, the sign-in list and
    every proposal's withdraw and restore, so this is the same trust, written down, not a new power.

### General

- The browser calls only its own origin (`/api/*`, the snapshot). It never calls Cloudflare's API: the Worker
  maintains the sign-in list.
- CSP meta tag: `default-src 'self'; connect-src 'self';
  img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self';
  base-uri 'none'; form-action 'self'`. No third-party scripts, CDNs or third-party font services at runtime; the two webfonts are served from the site's own origin (§8).
- No page may frame the app (clickjacking): every response the app itself serves carries the headers
  `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`, which a `<meta>` CSP cannot
  express. Static files get them from `app/public/_headers`; the Worker adds them to everything it answers
  (`/api/*`, `/data/*`). Pages Cloudflare itself generates (Access's login, a Worker exception's error page, a
  missing file's empty 404) carry neither and show no app UI. The worker that reads a PDF (`/assets/pdfWorker-*`) also
  carries `default-src 'none'` from `_headers`: a worker takes its policy from its own response, not from the page's `<meta>`,
  and this one needs no network. Every `/api/*` answer carries
  `Cross-Origin-Resource-Policy: same-origin`, so no other site's page can load one as a picture, a script or a
  frame.
- Proposal bodies and comments are untrusted: rendered by the single Markdown component, **no raw
  HTML** (no `{@html}`), links `rel="noopener noreferrer"` (§20).
- No secret or token value is ever logged or rendered, in the app or the Worker.

## 11. Committee lifecycle

- **Cycle.** A set's config has `cycle: "2027"`. New proposals carry it, and the Proposals list shows the
  current cycle by default. `cycle` is display text; `cycle_slug` is derived from it (lowercase, `[a-z0-9-]`,
  any run of other characters becomes `-`, none at either end). The slug is validated as unique within a set
  and is the first part of every edition's slug (§18). A cycle with no Latin letter or digit has an empty slug:
  its editions are named without a year, and a second such cycle is refused as already used.
- **Convention.** `convention: { name, date }` is shown to members and drives the "Next:" line on a proposal's
  page (§8); nothing expires on that date. `date` is a real calendar day, YYYY-MM-DD: `2027-02-30` is refused.
- **During a term** the chair manages the committee's list (§10) and the committee works.
- **New term** (Admin › New term, after the convention; §19), in order, each step opening when the one before
  it is done:
  1. Download a restore point (the Admin export, §7).
  2. Import the officially published text of each document as the new adopted text, or confirm that nothing
     changed.
  3. Close the cycle (`POST /api/admin/new-term`, one transaction; details below).
  4. Build the **cycle archive** (below) with the 1-click Admin export, and store the file outside Cloudflare.
  5. Clear the set's roles (details below).
  6. Confirm the engine is current (Admin shows the software version, §15). New term has no step for this.
  7. Confirm again the organization's rules that may have changed: the minority-report minimum (§5), committee
     recommendation and quorum guidance (`committee_rules`), and convention adoption thresholds
     (`amendment_rules` / `default_rule`, §15). New term lists each read-only with its current value and basis;
     they are changed in Committee settings (`amendment_rules` by a config-only import), so there is no second
     editor. Then assign the new chair in People. The chair adds the members and seeds the set if there is an
     outside document (§12).

#### Closing the cycle (step 3)

- Every open filed proposal of the set is closed: `proposals.state = 'cycle-closed'`, with a `'cycle-closed'`
  event whose note says what became of it (§19 step 2). Closed proposals are **not** marked `withdrawn`, so they
  stay out of the `Withdrawn` filter and remain visible in the past cycle's view (the Proposals list's **Cycle**
  picker). All revisions, decisions, placement and editions stay intact in D1 (§5).
- The proposals the admin chooses are carried forward as new ones (§19 step 3).
- The same transaction sets the new cycle and the next convention through the Committee settings validator,
  clears the chair's report order, and deletes the set's rankings, meeting item and machine reviews.
- The new cycle's slug must be new to the set (`409 cycle-used`). New term is how a set moves on: Committee
  settings and Admin import refuse any change of cycle while a filed proposal sits under the held one, or to a
  slug a filed proposal already uses.
- The close is bound to the `data_version` the list was read at, so any write landing after that (a status, a
  proposal, a second Close) refuses the whole close (`409`). It is also bound to the exact list of open proposals
  (`409 rows-changed`), at most 2,000 of them (`409 too-many-open`).
- The same transaction saves the set's latest close receipt, outgoing proposal identifiers and live report. If
  the frozen report would exceed the D1 row limit, it is written again without comments and says so; the close
  is refused (`409 cycle-report-too-large`) only if it is still too large. The comments themselves stay in D1
  and in the Admin export.
- Admin can resume the archive by receipt after a reload, a lost response or a cycle rename. A pending receipt
  prevents a second close. The Admin export holds the report and handover inputs. The private roster read
  returns the receipt summary.

#### Clearing the roles (step 5)

- `POST /api/members {action: "clear-set", set, expectedDataVersion?, transition?}`, admin only. Under the
  sign-in lease, D1 removes the set's roles and then removes roster entries with no other role, no instance
  admin flag and no pending founding grant. The Access list follows D1.
- New term supplies the close receipt ID and archive revision. The same transaction marks the receipt cleared,
  so a retry cannot remove the incoming committee's roles (`409 term-advanced`). If the record changed before
  the first clear, download the archive again (`409 archive-changed`).
- The usual large-removal confirmation and policy-failure reporting apply (§10); the D1 changes stay in effect.
- An admin can do this step alone at any time to stop writing, for example at adjournment.

#### Archive, handover and later terms

- **Cycle archive:** one `<set>-<cycle-slug>-archive.zip` per cycle. Keep it private and outside Cloudflare. It
  contains:
  - `backup.json`: the whole Admin export in `librecanon-backup` format, including the outgoing roster and the
    text in force after import;
  - `handover.md`: where each closed proposal stood, its outcome (one put right since, with its date) and any
    carried proposal;
  - `report.md`: the committee's report as decided. Every proposal that held a package status at the close is
    printed in full, in report order, with the wording its decision was taken on, its vote, and its outcome
    beside the title, whether or not the adopted text now holds it; one a placement vote removed from the report
    is left out. It says that outcomes are as recorded at the close and is not changed afterwards, omits 'On an
    earlier text', and gives times in UTC. It leaves comments out, and says so, when they would make it too
    large to store (step 3); `proposals.md` and `backup.json` still have them;
  - `proposals.md`: each proposal of the cycle, with its outcome, the passages it finally changes, metadata,
    revisions, decision history and discussion as Markdown;
  - `editions/<slug>-<view>.md`: each edition's Report, Notice, and any included Composite or Supplement. The
    following cycle's editions are left out.
  - **Again.** The archive of the latest closed cycle can be downloaded again until another closes. The outgoing
    list of people is only in one downloaded before the roles were cleared. A later one gives a corrected outcome
    in the hand-over and the proposals list.
- **Between committees:** the site stays up read-only: the text in force and past reports. With
  no roles in the set, nobody can write; on a `private` instance only admins and people with a
  role in another set can then sign in to read it.
- **Succession:** the instance's Cloudflare account should have at least two operators; the
  Worker's secrets are held where the organization, not one person, controls them;
  `SETUP.md` has a one-page handover (who holds what, how to rotate, where archives are). Where
  that is not true (Solo operator, §15; a personal Cloudflare account, §20), the portable archive is
  the organization's safeguard.
- **Deleting the instance** is possible and the app cannot prevent it. `SETUP.md` says what is lost
  (amendment history, permanent edition links) and requires building the cycle archive first.
- **Two successive conventions.** Where the rules require adoption at two successive conventions (LPO Art.
  XVIII, at odd-year conventions, is the example), an amendment adopted in 2027 is only at first passage and is
  re-voted in 2029. The 2029 cycle starts with those items carried forward as proposals to ratify (§19). Whether
  the second convention may amend them beyond what the first adopted (scope of notice) is a question for the
  organization's judicial body or a parliamentarian, not the app.

## 12. Seeding

**Admin › Seed proposals** reads a seed file (`seed/<set>-<year>.yml`) and writes its proposals in one atomic D1
transaction. An admin may use it, and so may a founding chair on the set they founded while it holds no filed
proposal (§10).

For each proposal, in order, the seeder writes one `proposal_revisions` row (`reason: 'seed'`) with its
`changes_json` across every document it touches, its §5 metadata (working id, title, sections, blanks,
alternatives, `parent:`), and the default status of its kind. Multi-document proposals and `parent:` amendments
are fully supported. A proposal whose id already exists in the set is skipped, so seeding is idempotent. A section's
text with hidden characters is refused, and a proposal names at most 20 competing versions.

#### The seed file

- A file holds 1 to 200 proposals.
- Each edit names its document with `doc:` (optional with one document).
- `alternatives:` is a list of proposal ids of the same file, and each must name the proposal back.
- `minority_report: { for: <id> }` declares the proposal the minority report for another one.
- A proposal's `id` is a quoted string. Its `parent:` names an earlier proposal of the same file; one already in
  the instance is refused (add that amendment in the app).
- Body sections come from the template headings (`justification:` answers to the rationale).
- Numbers continue from the instance's highest (they are unique across sets).
- The author is `Seed import` unless `proposer:` names a person; the revision's editor is the person who ran it.
- Keys the file does not define are refused, except the reference tools' own (`source_doc`, `rebases`, `combos`).
- Any `find` that does not occur exactly once in its document is refused, and so is any base or resulting text
  that breaks the blank-line rule (§4). Any validation failure rejects the whole batch before anything is written.

#### Endpoints

- `POST /api/admin/import-set {config, files, create?}` imports the set: `config.yml` as text and each document it lists
  as `files[<file>]`, so the folder under `texts/<set>/` uploads as it is. It refuses, before and inside its
  transaction, a config that drops any document, or drops a status that a proposal or recorded decision uses, or
  changes what a status in use means (whether it decides, which kind it applies to, the default of its kind):
  each proposal's recorded events must still give the status and lock it holds (§5). With `create: true` (Set up from a PDF,
  §15) it only creates: a set that has the id already is `409 set-exists` for every caller, checked before and inside the
  transaction, and nothing of that set changes. Any other value of `create` is refused.
- `POST /api/admin/seed {seed}` takes the file as text. The set it names (`set:`) must already be imported.
  Inside the transaction the caller must still have the right to seed, the set's config must be unchanged, and
  each adopted text must be unchanged and kept by hash in `base_texts`, so a seed that lost a race to an import
  writes nothing (`409`).
- Both endpoints are for admins and, within the limits of their grant, a founding chair (§10). Anyone else is
  refused before the body is read.

#### Deleting a set

**Admin › Delete a set** (on `#/admin`, #157) sends `POST /api/admin/delete-set {set, expectedDataVersion}`. It is
admin only (`403` before the body is read); a chair cannot delete a set.

- **What goes.** The set and every row that carries its `set_id`: proposals and their revisions, comments,
  passage ideas and suggestions, status events, report rationales, minority reports and signers, editions,
  rankings, the meeting's item, reviews, adopted and base texts, and the stored snapshot's rows for it. It is one
  batch, children first and the set last.
- **Guards inside the transaction.** The caller is still an admin, the set exists, `data_version` is still
  `expectedDataVersion` (the record the admin saw), and **no `member_roles` row is left for the set**. The batch
  then adds one to `data_version` and ends a founding grant for the set.
- **Refusals.** `403` (not an admin, or demoted meanwhile), `404 not-found` (no such set), `409 has-people`
  (someone still holds a role in it), `409 conflict` (the record moved), `400 bad-request`. A moved record is
  answered `conflict` before `has-people`, so the people are never cleared against a record the admin did not see.
- **People.** The endpoint never touches the roster, `member_roles` or the Access list. When the first attempt
  answers `has-people`, the screen sends `clear-set` (§10), held to the same `expectedDataVersion`, and then the
  delete with the new `dataVersion`. Admins and people with a role in another set stay. Without a Cloudflare
  Access connection a set that still has people cannot be deleted.
- **Confirmation.** The screen counts filed proposals and names drafts, reminds the admin to download a backup
  first, and has them type the set's id. Nothing else is asked.
- **Answer.** The screen shows the sign-in list's part of `clear-set`'s answer as New term does (a failed step, a
  large removal held for confirmation) and reads the roster again. It says which step was refused in plain words,
  including that the people were already removed when only the delete was refused.

#### Fixtures

`npm --prefix app run fixtures` writes the golden merge and seed-import fixtures from the TypeScript (§6, §13).

`seed/birthday-party-2027.yml` is a fictional fixture with the shape of a real committee's work: the
same ids, links, alternatives, conflicts, compositions and rebase scenarios the tests need. #4.1's
`[[X]]` blank has candidate "10"; #4.3 and #4.4 are synthetic cases for overlap and composition on the
notice sentence. Every name, rule and argument in it is invented.

## 13. Testing and acceptance

#### Suites

- **Browsers.** The Playwright specs run in Chromium; `rotation.spec.ts` (turning a phone while reading or
  typing) also runs in WebKit, and a `*.webkit.spec.ts` in WebKit alone. No spec launches WebKit itself: CI
  installs it only where that project runs.
- **Admin log** (`worker/auditLog.test.ts`): after a synthetic member is added, re-roled and removed and a
  backup restored, an admin reads all four. The random sequences (`worker/sequences.test.ts`) hold every
  request to one row for a change on a logged route and none otherwise. The daily sweep drops only rows past
  the period, and nothing else deletes one (`worker/closedLists.test.ts`).
- **Worker tests** use a real SQLite database, never SQL mocks (`worker/testdb.ts`): `npm test` runs them on
  in-process `node:sqlite` behind the D1 interface, `npm run test:workerd` on wrangler's local D1, and CI runs
  both.
- **Invariant crawl** (`npm run e2e:lived-in`, in CI): the real local Worker on a lived-in database
  (`fixtures/lived-in.sql`), with every screen checked for the same invariants.
  - A known defect is declared `test.fail` with its issue, never skipped.
  - It visits the screens it names as each committee role, then walks the in-app links those screens show (one
    page for each screen and kind of parameter, and each view of a published edition). It also opens the app as
    an instance admin, as someone not on the list and signed out.
  - It opens what a screen keeps folded before it reads it (the admin log loads only then), and reads a dialog once it
    has loaded.
  - It reads the Word and plain-text files those screens offer to download, and the report inside the record's
    zip, for markup that belongs to Markdown, and compares the items each one heads with the screen it came
    from. Combined's Markdown file is not read.
  - A page error, a logged error, a failed request or an unexpected refusal by the server fails it.
  - On the lived-in database it also presses the buttons in sight on the main screens by keyboard, as the chair and
    the first of each name, with writes cut off, and fails where the focus is left nowhere. What a menu or a sheet
    holds is not pressed.
  - What a nonvoting member may be offered is a list in the crawl: a button that is not on it fails.
  - What the lived-in database was given for a rule to judge (placement votes, rankings, a report order, one result
    for two items, admin log rows) must be seen on the screens, or the crawl fails. That file is also the hosted sample: what is added to it is written for a visitor.
  - CI runs it a second time with `CRAWL_STATE=larkspur-closed-2028`, on the second database in `fixtures/`.
    Rules written for the lived-in round's own proposals are skipped there, and so is a rule the database holds
    no case for (it has no minority report).
  - That database has a time zone. There the chair's Proposals, a folded and a reworded proposal's page, and Text
    must read the same from Los Angeles and from London, but for dates followed by a time (§5, Dates).
  - `CRAWL_ALL=1` lists the violations of every rule in one run instead of stopping at the first.
  - `CRAWL_STATE=generated` crawls the database `CRAWL_SQL` names, by hand: one that the random sequences of
    `worker/sequences.test.ts` left. `CRAWL_OUT=<folder>` makes that test write them, `CRAWL_COUNT` of them
    (three unless given) from the seed `CRAWL_SEED` on, each with the steps that made it beside it.

#### Merge and rebase fixtures

`npm --prefix app run fixtures` writes the golden fixtures from the TypeScript merge for three sets:

| Seed | Fixtures |
|---|---|
| `seed/birthday-party-2027.yml` | `fixtures/birthday-party-2027` |
| `seed/lp-national-2026-test.yml` | `fixtures/lp-national-2026` |
| `seed/lprc-test.yml` | `fixtures/lprc-2026` |

There is no second implementation: after a rule change, the diff of those files is the review, read line by
line, and they are never regenerated to make a test pass. `fixtures.gen.ts` makes the blank-line checks below when
it writes them, and fails a scenario that misses its `expect`.

- **Combos.** Vitest loads the fixtures and asserts, for every combo and each of its documents:
  - the same status (a combo's own status is the worst across its documents);
  - the same segment list: base ranges, applied edits with their `from` ids, and each conflict's range with every
    side's lines, which is what the conflict block renders;
  - the same soft-conflict records;
  - merged text equal to the golden file's (none while a conflict remains).

  It also asserts that merging raw edits equals merging whole texts.
- **Rebase scenarios** (`rebase.json` and `rebase/<id>/<doc>/{old,new,proposal}.md`) are asserted for the same
  result and edits as the golden file:
  - a typo fix far from #4.2's sentences (rebased, edits unchanged);
  - a fix inside a sentence #4.2 rewrote (conflict);
  - a base change identical to #7's edit (empty);
  - a fix in sentence 1 of Article XI against #4.0 on sentence 2 (rebased: adjacent edits, which git would
    reject);
  - a stacked child whose parent was revised in another sentence (rebased, with the revision in the new base)
    and in the same sentence (conflict: a sentence is one line, §4).
- **Blank-line rules** (§4) are asserted on every base and proposal text and on every merged and rebased text (no
  doubled or leading blank, no lost paragraph break). Two national test combos cover the cases that matter:
  `10 + 11` (#10 deletes Section 3 with its trailing blank, #11 adds Section 3A right after it: a false hard
  conflict without the sliding rule) and `8 + 9` (#8 deletes Section 4, #9 adds Section 5 after it: a doubled
  blank without the seam rule).
- **Synthetic cases** in `merge.test.ts` cover what the seed does not reach: chained overlaps,
  insertion-before-replacement order, identical edits, selection-order tie-breaks, ambiguous word alignment,
  occurrence-specific blank ownership, rotation, identity of one block at two positions of its class, soft
  conflicts after sliding, and a real conflict that must remain.

#### Unit tests

- Sentence splitter: abbreviations, quotes, `(a)` items.
- Proposal record round-trip: sections and blanks, including candidates.
- Selection closure: a child pulls in its ancestors; an ancestor is dropped as redundant.
- The depth (third-degree) warning.
- Working-letter assignment: next unused, never reused, `Z` then `AA`.
- Citations (#51): a section cited before its article ("Section 2 of Article VII", one or a list) finds that article's section,
  gives no whole-article warning, and survives on an edited line that keeps it in either order.
- Roll call: tally computed from the roll, a disagreeing stored tally ignored, `absent` uncounted.
- Minority-report threshold: below, at and above `min_signers`, and the default of 1 when unset; a signer who
  has since left the roster is still counted (§5).
- Format-version handling: a missing, older or newer `v` is refused.
- Status-config validation: id charset, unique ids, one default per kind.
- Attribution: every name comes from the verified members tables; a fingerprint missing from the roster shows
  its stored name flagged.
- `cycle_slug` derivation and uniqueness within a set.
- Property tests of the pure logic (`app/core/properties.test.ts`, generators in `app/core/testgen.ts`) and
  random sequences of committee actions against the real write handlers (`app/worker/sequences.test.ts`), the
  record checked after each step. A failure shrinks to the shortest case; `PROPERTY_RUNS` raises the number of
  runs. Each run must take every write route (but those the test lists with what runs them instead), every button of a
  proposal's page and every action on the test's closed list: after the usual sequences more follow, up to a limit,
  aimed at what is left, and the test fails naming what none of them got through. A check that only speaks in a rare
  case (an accepted suggestion that outlives a later edit) has that case on the same list, so it cannot pass on nothing.
- The setup command (`app/setup/*.test.ts`) and the updater (`app/updater/*.test.ts`), against a faked
  Cloudflare API.

#### Decisions and amendments

- **Redline order** (§17): where a deletion and an insertion are adjacent, the deletion is rendered first, in
  the app and in each report format. A changed passage is rendered once, inline, not as an old block followed by
  a new block; a test asserts one block per changed passage.
- **Decisions, locking and order** (§5):
  - `without_objection` with a tally or a roll is refused by the write, the schema and the restore check; the
    outcome line is tested for each form (tally, without objection, as amended);
  - an author's edit and withdraw are accepted on an unlocked draft and refused under formal consideration or
    after a decision, in both app and Worker;
  - a `reconsiders` record returns the item to its default status and to Under consideration on the reconsidered
    wording as it stood before the vote;
  - a withdrawn proposal restores with its earlier status;
  - `report_order` with listed, unlisted and unknown ids: unknown ids are ignored, unlisted follow by number;
  - two recommended alternatives are accepted;
  - `condition` is never evaluated; only `#<id>` in it is linked;
  - a set's `minority_report` overrides the organization's, and `allowed: false` hides filing and signing.
- **Agreed wording and consensus** (§5, #45):
  - the chair records agreed wording on a draft, on an item under consideration and on a pending secondary
    amendment, each as a new `agree` revision with the replaced revision kept and the item's number, parent,
    status and lock unchanged; a chair can record agreement on their own item;
  - an author without the set's chair role, an ordinary member, an alternate, another set's chair and an admin
    with no set role receive `403`;
  - a stale revision, a decision, an author edit, a second agreement, an adopted-and-folded or newly considered
    amendment, a release or a moved base landing between the check and the commit write nothing; a duplicate
    submission writes once; a failed batch writes nothing;
  - wording shown for comparison never enters the recorded `changes`; a suggestion used is marked recorded and
    never named in a snapshot;
  - a decision by consensus is its own manner, and history, reports and restore carry both.
- **Exact-wording decisions** (§5):
  - a multi-document decision resolves to its recorded `bound_rev`, and an amendment uses its recorded parent
    `bound_rev`; subsequent edits, folds and rebases do not change the earlier decision's text;
  - blank definitions in the bound revision round-trip without taking another reader's exploratory choices;
  - a missing reference is refused when recording; an existing unbound record is labelled as such, never
    attached to the current revision;
  - referenced wording remains readable after later edits, folds, rebases and a new term: every binding is an
    immutable revision row, and a decision is refused when its base SHAs cannot be verified;
  - a signed-out viewer can open the decided wording from the snapshot alone; an unresolvable binding says so and
    shows no text.
- **Formal consideration** (§5, §9):
  - informal discussion leaves a draft editable; only the set's chair may record its committee-authorized
    release. The chair, or a designated recorder for an external ballot once #64 (planned) ships, may freeze the
    confirmed revision;
  - release requires authorization, preserves the earlier wording, permits drafting again, and is refused after
    a substantive decision;
  - a stale client cannot bypass the lock through Edit, Withdraw, blank changes or Update;
  - members may propose amendments without unlocking the parent; an authorized fold records the resulting
    revision and preserves the earlier pending wording;
  - a renewed consideration freezes a new revision; returning a parent to drafting does not discard its children
    or their decisions.
- **Voting guidance** (§5):
  - bodies with different recommendation denominators and quorum rules show their own configured guidance, not a
    national or engine default;
  - where none is configured, the RONR default shows labelled "Robert's Rules default, if your bylaws adopt it"
    (committee quorum: a majority of the members; recommendation: a majority of the votes cast), with its
    paragraph numbers in a code comment only; a requirement RONR has no default for reads "Unspecified";
  - convention requirements are labelled separately; a whole-plank deletion and an amendment show the applicable
    alternatives when their requirements differ;
  - entering a tally neither selects an outcome nor certifies quorum; the recorder's externally determined
    outcome is preserved.
- **Amendment levels and ownership** (§5):
  - a reconsideration puts the item under consideration on the reconsidered decision's wording, not back to
    draft, and closing the vote releases it;
  - a third-level amendment is refused (`400 third-degree`) and Amend is not offered on a second-level amendment;
  - sibling amendments, and an amendment whose parent is a draft, may be under consideration at once;
  - a proposal or amendment is not decided while an amendment to it, at any level below, is under consideration
    (`409 amendment-pending`), and its author cannot change its wording then, though the title, explanation and condition
    can still change;
  - reconsidering an amendment reopens each decided level above it in one write, and so does putting an amendment
    under consideration below a decided level, which needs a note (`409 parent-decided` without one). Each is
    checked again at commit. Both name the decisions above that the chair confirmed (`reopens`), and any other set
    refuses the whole write (`409 reopen-changed`);
  - a chair who withdraws or restores another member's draft must give a note (`400 note-required`); the author
    needs none.
- **Decision semantics** (§5): a chair-only ordinary status neither creates a decision binding nor locks an
  otherwise editable draft. A `decided` status binds wording, shows the outcome and locks author editing whatever
  its `roles`; permissions remain checked separately. An ordinary status cannot clear a recorded decision or its
  lock, and readers never infer `decided` from role restrictions.

#### Writing and reading

- **Proposal entry** (§9): a permitted member can begin from New proposal without a text selection, choose an
  existing section or add a section/plank at a chosen location, and use the same preview and save path as
  highlight-to-edit. The entry remains visible on an empty set; sign-in returns to the same set, and signed-in
  people without proposing rights cannot use it.
- **Coordinated changes** (§9): one proposal changes multiple separated passages and multiple documents, previews
  them together by document, and saves a single complete revision row. Concurrent change to any edited document
  or the expected revision refuses the save without partial visible changes or lost drafts. A new proposal is not
  created with only some requested changes; later-step failures after a revision save are reported accurately.
  Single-passage proposals use the same path.
- **Editor disclosure** (§9): required fields remain visible for each configured template; optional sections with
  existing content and blank controls for used blanks open automatically. Collapsing a section never drops its
  content on save, and validation reveals the field needing correction.
- **Text context** (§8): readers can distinguish adopted, proposed, hypothetical and published wording without
  relying on colour. Changing a what-if selection or blank choice does not record a decision, change committee
  recommendations or alter adopted text.
- **Freshness** (§7): a confirmed save shows at once, with no rebuild delay: the browser reads the snapshot,
  which already holds the write. A stale `expectedRev` refuses with `409` and the complete draft is preserved;
  a failed or unconfirmed save is reported as such, with no instruction to resubmit a known-saved proposal.
  The live snapshot is the source after reload. Device-local activity history stores viewed revisions and item
  identifiers, without saving proposal wording or comment bodies. Responses carry the snapshot revision, and
  updates against different document SHAs never combine incompatible edit coordinates.
- **Comments and waiting lines:** `e2e/comment.spec.ts` (the box, the note's comments, `@`, lost answers) and
  `e2e/waiting.spec.ts` (the waiting lines, the updated marks), unit tests for `core/mentions.ts` and
  `core/waiting.ts`, Worker tests for the reader's mention mark, and a backend spec in which a named person finds
  the comment.
- **Set up from a PDF:** unit tests for `core/importPdf/` on pages written by hand or generated (`testkit.ts`); two properties
  in `core/properties.test.ts` (every character of a PDF is in the lines and the blocks once and in order; whatever the review
  chose, the set is built whole or refused); `e2e/set-up.spec.ts` (the review, on the two fictional PDFs in `fixtures/pdf/`
  and on hostile ones); `worker/admin.test.ts`, `worker/founding.test.ts` and `worker/sequences.test.ts` for `create`; and in
  `e2e/backend/backend.spec.ts` a set made from a PDF on the real Worker, and the PDF worker's policy. The crawl reaches the
  page but not the review, which needs a file.
- **Suggested wording:** `e2e/suggest.spec.ts` (what each person's button does, lost answers, a vote opening under
  typed words, accept, decline, asking the committee, withdrawing, alternates and non-voting members), Worker tests
  for the offer's states, races and credit, and a backend spec in which a member, the chair and a non-voting member
  each have a suggestion accepted and another declined and then put to the committee.
- **Chair's steps:** `e2e/chair.spec.ts` (each kind of step in the note, the amendment's row and the full record;
  opening a vote and recording a counted result, adopting an amendment and seeing it folded, holding over, closing,
  reopening, correcting a count; refusals, lost answers and a record that moves under an open form), the Report's
  standing line and each blocker in `e2e/reports.spec.ts`, unit tests for `core/chairStep.ts` and for `standingOf`
  in `core/report.ts`, and the same writes against the real Worker in `e2e/backend/backend.spec.ts`.
- **Meeting:** `e2e/meeting.spec.ts` (the chair's order taken by a running meeting, one result for several with its
  Undo and refusals, and a whole agenda walked at desktop width and at 360 px and its list for the
  minutes, Undo, a refused fold, lost answers, unsent typing, two tabs, Resume meeting, what the bar must not
  cover), unit tests for `core/meeting.ts`, and a walk over two documents against the real Worker in
  `e2e/backend/backend.spec.ts`.
- **Also covered:** Done on a mention, Take back and Reopen, the current item's own version at a contested
  sentence, and the account menu closing on a link.

#### Server, roster and records

- **Write broker** (§10):
  - the sign-in validator, with every refusal: no token, wrong algorithm including `none`, unknown key, bad
    signature, altered payload, wrong issuer, wrong audience, expired, no email, missing configuration;
  - role checks per operation and per set: an `alternate` may only comment; a `member` cannot record a status
    whose `roles` do not name `member` (a status without `roles` included); a status that does not apply to the
    proposal's kind, or on a proposal that is withdrawn or closed, is refused; edit is refused to any caller whose
    fingerprint is not the proposal's author fingerprint, and withdraw and restore are refused to any caller who
    is neither the proposal's author fingerprint nor the set's chair; a chair cannot change another set, assign a
    chair or grant admin;
  - the email fingerprint: the same email in any A to Z letter case matches, one with another letter does not,
    another key does not;
  - a write naming a document outside the set is refused; a request without a same-origin `Origin`, without a JSON
    body, with an unknown field, or naming a proposal of another set than its role is for, is refused;
  - a member name with `<`, `>`, a control character, a line break or a Unicode separator, or that is an email
    address, is refused in the D1 members tables;
  - the sign-in list (§10, Members and roles): an add writes the policy before the tables, a remove the tables
    before the policy, a failure at either step is reported, and the tidy step removes exactly the policy
    addresses whose fingerprints are not in the tables; tidy is refused on invalid or admin-less tables and for a
    caller not found in them, never removes the caller, and holds a removal of more than half the addresses for an
    admin's confirmation.
- **Roster** (§10): the roster read's gating by role, set and visibility, with no fingerprint or email in any
  response; id-addressed role, admin, rename and remove actions under every existing authority rule, the chair's
  cross-set rename refusal, ids never reused, and the tidy hold on a removal by id; roster entries with no sign-in
  address reported by id and name only; the not-on-list banner, and sign-out clearing only the draft and return
  keys.
- **Committee settings** (§15): the endpoint's role gate, field allowlist, required `basis` and stale-read `409`,
  and config-only import keeping texts and report order.
- **Snapshot builder** (§7, §10): visibility gating (private requires Access JWT plus current D1 membership with
  `private, no-store`; public open; redacted strips structured names server-side including roll calls); the edge
  cache keyed as in §7, serving repeats with one D1 row read; atomic writes with `409` on stale `expectedRev`;
  `bound_rev` locks surviving edits, folds and rebases.
- **Snapshot parity** (§7): the served snapshot's `edits` equal the seed builder's for every proposal of the seeded
  set: behind proposals (rebased, conflict, empty), changed and untouched documents, multi-document proposals, and
  the parent taken from `parent_id`.
- **Interim record** (§18): the zip's manifest hashes match its files and its revision matches the snapshot
  revision; the approved package follows `in_package` and any carried placement vote (§5); a cut item is listed
  under other proposals; and the same snapshot always yields the same zip bytes except the timestamp.
- **Reports** are reachable with no edition, and Combined's Export has no Notice.

#### Readiness and acceptance

- **Independent readiness before committee use**: develop and exercise as
  much functionality as practical without requiring committee participation. Use local scenarios,
  realistic bylaws/platform fixtures, browser checks and the dev instance's real sign-in,
  API and snapshot path; mocked/replayed writes alone do not prove that path.
  Before a committee starts using it, resolve known text-display consistency and required access/identity
  blockers, and demonstrate the workflows needed at the committee's current stage without
  retyping or losing its work. Further scope remains planned, not silently dropped or claimed built.
- **Acceptance** (manual, against a seeded dev instance; code and §15 cite these numbers):
  1. A viewer opens the site on desktop and a phone; the snapshot loads once and public reads
     repeat from the edge cache.
  2. Selecting 2 + 3 + 4.2 + 6 + 7 + 8 + 9 shows the merged text with one soft-conflict notice
     and an "Exceptional procedure" badge (Art. II).
  3. A member signs in with an emailed code, highlights a sentence in
     #4.0's change, chooses "Amend #4.0", edits it to the reconciled wording, saves, and sees it
     at once. Selecting the amendment + #4.2 gives clean text for
     everyone. The amendment carries the member's attested name.
  4. The chair sets that amendment to "adopted" (a chair-only status with `enables_fold`), which
     enables Fold in; folding updates #4.0's text. A member trying the same status is refused.
  5. Editing #4.0 marks its other amendments behind: they show as rebased onto the new #4.0
     (its revision in their text, no reversion), and Update appends that as a new revision.
  6. No member action changes adopted text directly: a request to write a document outside an
     admin import or a new term, or to touch another set, is refused, and an `alternate` can
     comment but not propose.
  7. Selecting #4.1 shows the blank; choosing "10" fills it in the Clean view and Export.
  8. Print of the Redline view is legible in black and white; the Notice in Reports lists blanks and
     alternatives.
  9. Publish "Draft 1"; revise #4.2; publish "Draft 2". Published editions lists both with the
     changelog line "#4.2 revised", the edition comparison shows only #4.2's change, and every
     page footer names its edition and date. Draft 1 and its page are unchanged.
  10. With a hard conflict or unresolved alternative choices, publish Report and Notice without
      a Composite: both retain all separately recommended items, and the frozen edition explains
      the omission without offering a nonexistent download. A requested conflict-free Composite
      renders, watermarked "Unofficial full text as amended", with any illustrative choices printed.
  11. New term: the admin imports an amended text in which one proposal was adopted as written, one was
      adopted with a changed word, and one was not reached. The first shows "Already in" and is closed, the
      second shows a conflict, and the third is carried forward into the new cycle as a new proposal with
      `origin:` set, behind until Update. The closed ones keep their decisions, placement and number, with the
      outcome noted. The documents hold exactly the imported text, with the adoption recorded in its front
      matter (`adopted:`, from the import form's Adopted line).
  12. The chair adds a member by email: the person can sign in and propose within a minute, Admin
      shows their name and role, the address is not stored in D1, backups, Git or logs, and removing
      them refuses their next write.
  13. Two committees in one instance: a member of one cannot write in the other, and can read it.
  14. A two-convention rule (as LPO Art. XVIII): an item passed in 2027 is absent from the imported text and
      appears as a proposal to ratify in the 2029 cycle, decided and in the package, its first passage
      recorded. It prints in its own part of the Report and Notice before the new recommendations, Update
      brings it onto the 2029 text, and every wording change to it is refused (`409 passed-first`).
  15. A person signed in but not on the list is told that their address is not on this site's list and
      can change nothing.
  16. Before clearing roles, New term downloads the §11 ZIP, including the outgoing roster, the readable
      proposal record and rendered editions.

### Hosted sample (#122)

The marketing page (`app/site/`, `npm --prefix app run site`) links a read-only sample at `demo/` beside it:
the real app, built with no Worker by `npm --prefix app run sample` (`app/vite.sample.config.ts`, after
`site`, which empties `dist-site`). `pages.yml` publishes both to GitHub Pages on a push to `main` that
touches them; CI builds both and `e2e:site` covers them.

- **Data.** `fixtures/lived-in.sql`, a simulated round on the Birthday Party set, so a visitor sees decisions by
  consensus, by count, by roll call and without objection, one reopened, an item held over, placement votes, one
  result for two items, Depends on lines, minority reports, an amendment out of date and a published edition.
- **Generation.** `app/worker/sample.gen.ts` loads that file on a local D1, makes the instance `public`, takes
  out the round's test text, and records the roll call (#6) and the hold-over (#9) through the Worker's own
  routes. It saves the answers to what a signed-out visitor may read: the snapshot, each published edition,
  and each proposal's revisions with the comparison of each to the one before. It refuses to write a member's
  fingerprint or an address. What only a signed-in member may read (rankings, passage ideas, open wording
  suggestions) is not in it.
- **No requests.** The build never asks `/api/*`: `publicRead` (`app/core/sample.ts`) turns those reads into
  the saved files, and the `whoami` and session lookups are skipped. A banner says the sample is read-only;
  every Sign in control (`ensureWorkerSession`) only moves focus to it, so no tap goes to `/api/login`. A
  selection offers **Sign in to amend or comment**, answered the same way, since that is how a visitor to the
  demo finds what members do; a real instance offers a visitor nothing (§8).

The page also shows four pictures of signed-in work (a meeting at a desk, suggesting wording in place, a decision
in a meeting, a member's ranking). They are not kept in the repository: `npm --prefix app run site:shots`
(`app/e2e/backend/site-shots.ts`, after `build`) takes them from the lived-in instance into `app/site/shots/`,
light and dark, and `pages.yml` runs it before `site` on every publish, so the pictures are always of the app
as published. Each stops before anything is recorded (in a meeting, **Next** does send which item is before the
committee). A control it can no longer find fails the publish. The people in them are the fixture's fictional ones.

## 14. Not in v1

- Logins for viewers on a `public` instance.
- Simultaneous keystroke sharing and live cursors (local preview and shared revision refresh are in scope, §1).
- Floor-procedure ordering (secondary before primary, perfecting before substituting) for the convention itself.
- Docs videos.
- In the Report: per-proposal (Amend) / (New) / (Delete) section tags and a thresholds header, as the national
  report has them (§17).

## 15. Other organizations: engine and instances

### Split

| | Engine repo (one) | Instance (one per organization) |
|---|---|---|
| Owner | `LPOregon/librecanon` | The organization (its Cloudflare account) |
| Holds | App source, Worker script, D1 schema (`app/worker/schema.sql`), tools, docs, test fixtures | One Worker + one D1 database + one Access application and policy (plus an application with a Bypass policy for the open read routes on a `public` or `redacted` instance), and the updater Worker with its KV namespace (an operator may delete it); every adopted text, configuration value, member, proposal, comment, decision and edition lives in D1 |
| Publishes | Per version: the files of `feed/` as GitHub Release assets with build provenance (what an instance's updater reads), and the npm package `librecanon` (the setup command, with the database schema and steps and the updater Worker's script; no site and no site Worker code in it) | The organization's site, on Cloudflare behind Cloudflare Access |
| Proposals | none | rows in D1, as §5 |

GitHub hosts only the open-source engine. Committee members, chairs and admins sign in with
Cloudflare Access emailed codes, and the Worker writes to D1 for them (§10). Work is tracked in GitHub Issues on
the engine repo; there is no planning backlog file.

An instance runs a released engine build, and only the updater deploys code. Setup installs a placeholder Worker, and the
instance's own updater takes the first release at once and every later one after the waiting period. The updater checks every
file's SHA-256 against `release.json` before it uploads it.

**Engine updates.** Administration stays within reach of a non-technical admin, and nothing any member writes chooses the
engine version.

- **One deploy path.** Every instance takes releases by itself (Unattended updates, below), and an organization has no
  operator-run update. Setup always installs the updater, because it also makes the first deploy. The setup command's
  `deploy --feed DIR` is for the engine's own dev instance and tests only (Dev/test instance, below). It applies the database
  steps the instance lacks before it deploys, and stops with the set-up-again message when the database does not start from
  what the steps assume.
- **Waiting period.** The wait is the control that matters: it is the time in which a bad release can be withdrawn, and a
  withdrawn release is never taken.

  | Release | Wait |
  |---|---|
  | Marked as a security fix | 48 hours |
  | Any other release, including one that carries a database step or needs a fresh setup (`reinstall`) | 7 days |

  A database step waits no longer (decided 2026-12-28), although going back does not undo one.
  A security fix still waits because whoever publishes a release sets that mark: someone who took over publishing would set
  it too, and no wait would leave no control.
- **No approval in the app.** No person approves an update inside the app, and there is no "upgrade" button: an admin has
  nothing to judge it by. Admin shows chairs and admins the software version and the date of its commit, so an old one is
  visible, and the updater's own notice (The notice, below). Nothing says that a hand-deployed engine is behind the latest
  release.
- **What this rests on:** trust in whoever can publish a release in the engine repository. The hash shows only that the
  download was not altered on the way; it is published with the release, so it is no defence against a release that is itself
  bad. That is the waiting period's job. Signing releases with a key held off GitHub is deferred (#141).
- A dev instance (Dev/test instance, below) may run an unpinned engine build freely.

#### The updater and its feed

**Unattended updates** (#140): an instance takes releases without waiting for its operator. Deleting the updater Worker is the
only opt-out; `check` then warns that updates have stopped.

- **The updater** is a second Worker in the organization's own account, `librecanon-<org>-updater`: no public address (no
  `workers.dev` route, no preview URLs), one daily Cron Trigger, a KV namespace for its few records, its own D1 binding and a
  service binding to the site Worker.
  - It alone holds the updater token (`CF_DEPLOY_TOKEN`, an account token with the one permission *Workers Admin*, no
    expiry, minted by setup and written straight into the secret); the site Worker never does. The token can change any
    Worker in the account, which is why the account must be used for nothing else.
  - Each instance uses two Cron Triggers (the site's sweep and the updater) of the account's allowance (Workers Free: 5 per
    account).
- **The feed.** A release publishes `feed/` as release assets: `release.json` (version, `security`, `reinstall`, the database
  base and steps, the site's files with their hashes, the Worker script and the updater script, each with its SHA-256) and the
  files it names.
  - The updater reads GitHub's release downloads (`…/releases/latest/download/<file>`: no API, no rate-limited endpoint),
    refuses any file whose SHA-256 differs from the list, and never needs a repository, a token or a local folder of the
    engine's. These downloads need a public repository.
  - The host is set at setup (`RELEASE_URL`, from the npm package's `engine.releases`). It may redirect a download at most
    twice; GitHub's downloads do exactly that. Each hop is a subrequest and a run has 50. The updater does not count hops, so
    a third one is not refused, but it can leave a run without the calls it needs, and the next run finishes it.
  - A release with more than 18 upload jobs of up to 10 site files each is refused before anything is written.
  - **Withdrawing a release means deleting it there** (or marking it a pre-release): "latest" then names the previous one,
    which the updater never goes back to. There is no separate list of withdrawn releases.
- **The wait is counted from when this updater first saw that exact `release.json`**, never from a date inside it: whoever
  publishes could write any date, and a changed list is a new digest that starts the wait again.
  - Releases published less than a wait apart therefore keep restarting every instance's wait. A run of quick fixes is held
    and published as one release (a security fix waits 48 hours from its own first sight).
  - `release.yml` sets `security` when the annotated tag's subject starts with `security:`.
  - A release list republished unchanged after a withdrawal has the same digest and its wait already served: it is the same
    release.
- **Forward only.** The updater acts only when the running engine (the `engine` in the site's `GET /api/health` answer, healthy
  or not) and the release are both `vN.N.N` and the release is higher. An instance deployed from a commit (the sandbox) is never
  touched, and a site whose health check names no engine is an error every day, never a deploy.
- **Updating itself.** The updater updates last, from the same release, and only after the site is healthy. It is only replaced
  by a higher version than its own. A later run that has to bring it along takes only a list it first saw at least 7 days
  earlier (48 hours for a security release; a fresh site's first list counts as waited). Nothing checks the new updater's
  health, so an updater release that cannot run leaves the instance at that release until the operator runs `librecanon setup`
  again (it installs the package's updater when the Worker's is older); `check` warns when it has not run for two days.
- **Variables.** `[vars]` in the site Worker's `wrangler.toml` go into the release list as plain-text bindings. The updater
  adds each one the running version lacks; a name it already has keeps the instance's value, so a release cannot change or
  remove one. The updater Worker gets none (`setup` uploads it with its own bindings): a constant it needs goes in its code.

#### Database changes

**Database changes** ship with the release, since a non-technical admin would otherwise be stranded. A change is a file
`app/worker/steps/NNNN-<name>.sql`, and `release.json` lists every step since the base.

- The updater applies the steps the instance lacks before it deploys anything, each as one all-or-nothing batch that also
  records its id in `schema_steps`. A step that fails changes nothing, deploys nothing, and is tried again the next day. Of its
  error only the step id and SQLite's result code are recorded and logged, never D1's message, which can quote a row.
- The updater reaches the database through its own binding. The credential itself holds no D1 permission, though a token that
  can deploy any code with any binding reaches every database in the account through a Worker (§20).
- Steps only add: `CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE … ADD COLUMN`, `INSERT`, `UPDATE`, one statement each, nothing
  that drops, renames, replaces or deletes rows. A test, the updater and `librecanon deploy` all refuse anything else. So the
  previous version still runs on the changed database and going back is safe; a rename or removal takes two releases. This
  guards against mistakes, not against a hostile publisher, who could ship any Worker code after the wait.
- A new column may be null, so that a backup made before it still restores (§7).
- Going back keeps the site running, but an older version cannot make or restore a backup that holds an event kind, revision
  reason, log action or column value only the newer one knows. It can again once the site is updated.

**Base.** `schema_steps` also holds one row `base-<id>`: what the steps start from.

- `app/worker/steps/base.sql` is the frozen base, a copy of `schema.sql` made at a release. The id is the first 16 hex
  characters of its SHA-256 (of `schema.sql` while there is no `base.sql`). A test requires base plus steps to produce exactly
  `schema.sql`.
- Before 1.0 `schema.sql` may still be edited in place and the base frozen again (§20, Pre-release status), after v0.12.0 only
  with the operator's yes. That changes the id,
  which gives every existing instance the last resort below, so it starts a new release line (Release checklist, below). A schema
  change within a line is a step.
- A build from a commit (the operator's sandbox) applies no step. When its database holds another base, the deploy first
  rebuilds every `schema.sql` table in ONE query, so D1 applies all of it or none:
  1. the rows are copied aside, and the tables dropped and made again from `schema.sql`;
  2. the rows are copied back by the columns the old and new table share (a column `schema.sql` dropped or renamed loses its
     data; a new NOT NULL column needs a DEFAULT, or a table with rows refuses it);
  3. `sqlite_sequence` is kept, `data_version` is advanced, and the base is restamped.

  A row the new constraints refuse fails the query: the deploy stops with "cannot be rebuilt" and nothing changed. When
  `schema.sql` changed by a step and the base did not, there is no rebuild, and a commit build needs the step applied by hand
  (`app/worker/steps/README.md`).

**Last resort: set up again.** When the instance's base differs from the release's, or the release says `reinstall` (a change
no additive step can make), the updater deploys nothing, and chairs and admins see a notice in Admin: download a backup, set
the site up again (setup installs the latest release, without a wait), restore the backup. Deleting the old database cannot be undone and
no setup goes back to an older release, so `SETUP.md` has the backup restored into a second instance first.

- The notice has its own clock (the KV record `setup-again`). It starts when the updater first sees a release that needs a
  fresh setup, and a newer release does not restart it. After 7 days (48 hours when the latest release is a security fix) the
  notice goes up, and it stays up.
- It names the last release that served its own wait while it was the latest, so the version moves on as releases do. It names
  no version when there is none, when the one named was withdrawn (the latest is lower), or when that version was published again
  with other content and has not waited. A withdrawal followed by a higher release is not noticed: the feed shows only the latest.
- Notice and clock clear only when no fresh setup is needed: the release was withdrawn and the site is up to date, the latest
  release can be installed in place, or the site runs a build that is not a release. A clock kept from another running version starts again.
- The notice installs nothing, so this does not shorten any release's wait.

So a backup made by one release must restore into the next, or this path loses data (Format versions, below).

#### Health check, going back and notices

- **Health check and going back.** `GET /api/health` is open without sign-in to the Worker (Access may still stand in front of
  it, §10) and names no record. It answers `200 {"engine"}` when the database answers, `schema_steps` holds the base and every
  step this build was made with, and the site's page is served; else
  `503 {"error": "unhealthy", "failed": "database" | "steps" | "site", "engine"}`.
  - The updater asks it on every run, before a deploy and after it. Healthy after means the release's version, within 6 tries
    5 s apart.
  - Unhealthy after a deploy always goes back to the previous version. The release is given up when the site was healthy before
    it, or on its third rollback; an outage that was already there is not blamed on the release.
  - A give-up lapses 7 days after it was recorded (48 hours for a security release), so one bad moment does not keep a release
    off the site for good: the release is then tried again with its count of rollbacks at zero, and given up again by the same
    rule. A failed database step is not a give-up (Database changes, above).
  - A run that dies after the deployment is finished by the next one (the record `pending`), so a site is never left on an
    unverified release.
- **The notice.** The updater records its last run in KV and one row in `update_status` (neither is part of a backup nor changed
  by a restore). Chairs and admins (never the snapshot) see in Admin when a release was installed and removed again, when the
  updater has failed three days running, when the site must be set up again, or when the updater has not reported for two days
  (`stopped`). An operator who removes the updater deletes the `update_status` row too (`DELETE FROM update_status`), or chairs
  see `stopped` from then on.

#### First deploy and known limits

- **A fresh site.** Setup uploads the site Worker as a placeholder (it answers `503 {"engine": "none"}`) carrying every binding
  the site needs, installs the updater with a five-minute Cron Trigger and polls its KV `last` record.
  - A site whose health check names the engine `none` is a fresh site: `decide()` deploys the release at once with every step
    not yet applied, with no wait. The list's first sight is recorded as already waited, so a failed first self-update is
    retried on the next run.
  - The shared checks (a base row the database lacks, additive steps) still apply. A give-up recorded earlier (a reused
    namespace) and the release's `reinstall` flag do not, since the database was just made from the release's own base.
  - After the updater's first run setup sets its cron to its daily slot. When no run is recorded within 25 minutes setup stops
    waiting and leaves the five-minute schedule, so running setup again resumes; `check` warns while that schedule stands.
- **Which release a Worker runs.** A Worker's version tag is that of the code it runs. A secret put or a settings change makes
  a newer version with no tag (a settings PATCH is even labelled `triggered_by: "upload"`) but the same script etag. Setup
  therefore takes the newest tagged version at or before the live one in `GET /workers/scripts/<name>/versions` and keeps its
  tag only when its `resources.script.etag` equals the live version's.
- **Known limits.**
  - A release cannot add a secret or a resource binding (D1, KV, R2, rate limit, service) to either Worker. The release build
    declares only the site's assets and variables, and every binding the deployed version names is inherited (Cloudflare takes
    its value from the newest upload). A release that needs more is marked `reinstall` or ships with a note to run the setup
    step again.
  - D1 Time Travel (always on) stays an operator's tool: a restore discards every write made since.
  - After a rollback Cloudflare refuses any secret put on the site's Worker (`wrangler secret put`, and the REST call setup
    uses: 400, Cloudflare error 10215) or change to its settings (400, 10214) until the newest uploaded version is the live one
    again, which is the next release the updater takes (#178). Setup puts a secret only when one is missing or a token is made
    again, and changes bindings only when one differs, and then says to run it again after that release. Cloudflare also
    refuses to delete the latest version (409, 10339). Copying the previous version through the beta Workers API was not
    pursued (pre-release; it adds a second automatic deployment after a failed one).

### Hosting

- The instance site deploys to **Cloudflare** as a single Worker serving static assets and `/api/*` against its D1 database
  (`app/wrangler.toml`), not Cloudflare Pages (whose dashboard labels it "legacy").
- On a `private` instance Access must cover every hostname that reaches the Worker: `workers.dev`, any custom domain, and
  preview URLs (which `wrangler.toml` turns off). The Worker also checks the sign-in itself before serving the snapshot or any
  API response (§7, §10), so a hostname Access misses exposes the app's code but not the committee's records.
- An organization sets its instance up with `npx librecanon@<version> setup` from its own terminal and its own Cloudflare
  account: no GitHub account, repository or secret of the engine's is involved, and nobody approves it (§20). The npm package
  is published by a `v*` tag through `.github/workflows/release.yml`, and the first deploy comes from the latest release's
  attested `feed/`. The updater takes later releases from the same place, so the operator's terminal is no longer needed for them.
- Reads are live D1 queries with edge-cached public snapshots (§7), publishing renders in-app (§18), and backups are 1-click
  Admin downloads (§11).
- The engine repository's workflows are listed here; an instance runs none of them. There is no production deployment of the
  engine itself.

  | Workflow | Does |
  |---|---|
  | `ci.yml` | tests and the sandbox deployment gate |
  | `deploy.yml` | deploys the **dev instance** (Dev/test instance, below); called by CI after the checks pass on a `main` push |
  | `release.yml` | a `v*` tag builds the feed and the npm package, lists the changed npm packages, drafts the GitHub release and stages the package |
  | `pages.yml` | publishes the marketing page and the read-only sample to GitHub Pages (§13) |

**Provisioning** (none of it in git). The operator makes these in the Cloudflare dashboard: an account used for nothing else
(§20), Zero Trust, its workers.dev subdomain, and one account token, the setup token (`CLOUDFLARE_API_TOKEN`, the
organization's own, held by whoever runs `librecanon`). `librecanon setup` makes the rest through the
Cloudflare API:

- the D1 database (with the package's `schema.sql`);
- the site Worker and its secrets (§10: `FINGERPRINT_KEY`, Access JWT settings);
- one Cloudflare Access application and committee policy per instance, which the Worker keeps in step with the D1 members
  tables. The Worker rewrites the whole email list of its policy, so a policy belongs to exactly one instance that has the
  Access settings: two instances syncing one policy overwrite each other's lists;
- the updater Worker and its KV namespace;
- two account tokens, so the person running it makes one token by hand, not three: `CF_ACCESS_TOKEN` for the site Worker
  (*Access: Policies Write* only) and `CF_DEPLOY_TOKEN`, held as a secret of the updater Worker alone (*Workers Admin* only).

There is no template repository: `SETUP.md` plus the npm package give an organization everything (Instance setup, below).

### Instance configuration (in D1, edited in Admin)

There is no configuration file. Instance settings live in the `instance_settings` row and the
`sets` table, edited by an admin in the Admin screen and validated before saving (sentence and
blank-line invariants, id charsets, one default status per kind, which carries no result, §5); a refused save names the
reason and keeps the previous state. An admin's change never touches secrets or engine code.
The snapshot carries the instance's `revision` (`data_version`); the app never hardcodes instance values.

Instance settings:

- `organization`: name, short name, public URL (e.g. Libertarian Party of Oregon, LPO), and the time zone its
  days are counted in (§5, Dates; **Time zone** in Admin, where **Each reader's own** stands for none).
- `branding` (optional): title, accent colour, logo, so another organization changes them in
  one place and nowhere else.
- `visibility`: `private` (default) | `public` | `redacted`: who can read proposals and the
  site (Visibility, below).
- `easter_eggs`: on by default; `false` turns them off (§8).
- `minority_report`: the organization's rule for committee minority reports (§5): `allowed`
  (default `true`), `minSigners` (default 1: RONR sets no minimum), and `basis` (a bylaws
  citation or the parliamentary authority).

Per set (`sets`): id, name, `cycle`, convention name and date, `statuses`, `template`, `committee_rules`, and `documents`
(each with id, title, `file`, `kind`, `structure`, `amendment_rules`, `default_rule`).

#### Instance settings endpoint

**`POST /api/admin/settings`** (admin only; a non-admin gets `403` before the body is read) takes any
subset of `{ visibility, confirmOpen, easterEggs, organization, branding, minorityReport, shown }` (at least
one; any other key is `400`) and validates every field sent before writing.

| Field | Shape and limits |
|---|---|
| `organization` | `{ name ≤ 100, short ≤ 20, url, timeZone }`; `timeZone` is a named zone the runtime knows, ≤ 64 characters, never an offset; `url` is an `http(s)` URL of printable ASCII (an internationalized domain is given as punycode) without credentials, ≤ 300 characters, stored in the normalized form a browser would navigate to |
| `branding` | `{ title ≤ 100, accent: "#rrggbb", logo }`; the accent reaches a stylesheet, so it is nothing but a colour; the logo is a path on this origin (the CSP allows images from `'self'` only) and not under `/api/` |
| `minorityReport` | `{ allowed, minSigners 1–100, basis? ≤ 200 }` |

- Text fields are plain lines (trimmed; no control, invisible or bidi character, no `<` or `>`).
- One shared validator (`core/instanceSettings.ts`) serves this endpoint, restore (§7) and the snapshot: a stored value that
  fails it is not served, however it got into D1. A refusal is `400 invalid-settings` naming the field.
- An object is replaced whole (`{}` clears it); a field not sent keeps its value.
- The update is one statement that also adds one to `data_version`, guarded inside the transaction by the caller
  still being an admin (`403` if demoted) and, when `visibility` is sent, by the visibility the check was made
  against (`409`). The response is `{ ok, settings, dataVersion }` with the stored values.
- **Making the instance more open** (`private` → `redacted` → `public`) is refused with `409 confirm-required`
  unless the body carries `confirmOpen: true`. Opening can be undone, but data already exposed stays exposed
  (mirrors, search caches, copies; Visibility, below), so the admin says so first. Closing or leaving it needs
  no confirmation (`confirmOpen: true` beside such a change is ignored), and `confirmOpen` without `visibility`
  is `400`. A restore (§7) follows the same rule for the archive's visibility. On a private site the tick says
  that everything already written (proposals, comments on them, decision notes) becomes readable by anyone, and
  that comments on the adopted text stay with the committee.
- **`shown`** holds the values the form was filled from. A save over settings that changed since is
  `409 settings-changed` and writes nothing.

#### Machine review settings

**Machine review** (#70, §20) is off by default. The endpoint is set in Cloudflare, not in Admin, as two Worker secrets, so
changing the provider needs Cloudflare-account access, not only an admin sign-in:

- `REVIEW_BASE_URL`: an `https:` URL of at most 500 characters, no user, password, query or fragment, with any path without
  `//`, a final slash dropped, since providers name their OpenAI-compatible base differently. It is a secret, not a plain
  variable, because a `wrangler deploy` replaces plain variables with `wrangler.toml`'s and would drop it.
- `REVIEW_API_KEY`: 1–1,000 printable ASCII characters, no space.

Either missing or malformed means not set up, and review cannot be turned on.

`GET /api/admin/review` (admin only, private, uncached, not counted against the write limit) answers
`{ config: { configured, endpointHost, enabled, confirmedHost, model, instructions, mode, hourlyLimit, personHourlyLimit }, visibility }`;
nothing ever returns the key.

`POST /api/admin/review-settings` (admin only; `403` before the body is read) takes any subset of
`{ enabled, model, instructions, mode, hourlyLimit, personHourlyLimit, confirmThirdParty, confirmHost, confirmVisibility }`; a
refused value is `400 invalid-settings`.

| Field | Accepts |
|---|---|
| `model` | one trimmed line of 1–200 characters with no control, invisible or bidi character (`null` clears it while off) |
| `instructions` | at most 4,000 characters (empty means none) |
| `mode` | `button` or `auto` |
| `hourlyLimit` | 1–500 |
| `personHourlyLimit` | 1–100 |

- **Consent to the third party.** Turning review on, or keeping it on after the operator pointed `REVIEW_BASE_URL` at another
  host, needs `confirmThirdParty: true` together with the host and visibility the admin was shown (`confirmHost`,
  `confirmVisibility`; else `409 confirm-third-party`, and Admin shows the current ones and asks again), and records that host
  as `confirmed_host`; the batch also holds the visibility the warning was given for. Without an endpoint it is
  `409 review-not-configured`.
- While the configured host differs from `confirmed_host`, every review is refused (`409 review-unconfirmed`) until an admin
  confirms again.
- Closing an open (`public` or `redacted`) instance to `private` (by `POST /api/admin/settings` or a restore) turns machine
  review off and clears `confirmed_host`, so unpublished work never leaves Cloudflare under consent given when the instance
  was open.
- The write is one guarded batch (still an admin, and the on/off, confirmed host and model it was judged against); it does not
  change `data_version`, since nothing here is in the snapshot.

#### Committee settings

- **Committee settings form.** The cycle, the convention name and date, and the committee quorum and recommendation guidance
  (`committee_rules`) are edited in a form on Admin, through a validated endpoint that changes only those fields of
  `sets.config_json`, with the one validator import and restore use.
  - **Admin only**, except the date of the adopting meeting, which the set's chair may also change (§10 role table). Where a
    convention is set, the chair's date field is editable, **Save the date** sends only that change, and a line says only an
    admin can change the rest. With no convention set the chair sees the form read-only with a line saying an admin can change
    it.
  - The form records the governing rule and does not set it, since a committee's quorum comes from the bylaws or the parent
    body, not from the chair or the admin. Quorum and recommendation guidance cannot be saved without its governing-rule
    basis, by the form, an import or a restore alike: the shared validator requires `basis` on each `committee_rules` rule
    (§5, Voting and quorum guidance).
  - `statuses` are shown there with their meaning but changed only by import, because a change mid-cycle affects proposals
    that already carry them.
- **Committee settings endpoint.** `POST /api/admin/committee-settings {set, expected, cycle?, convention?, committee_rules?}`
  runs as one transaction.
  - It is for an admin, or for the chair of that set for the date of the adopting meeting alone. A chair may send only
    `convention`, with `expected.convention` and `convention` both objects equal apart from `date`: they cannot rename, add or
    clear the convention, or touch the cycle or guidance. Anyone else, and anything else from a chair, is `403` (everyone but
    that set's chair and admins is refused before anything about the set is read). The chair's role is asserted again inside
    the batch, and a chair's change does not end a founding grant.
  - The stored three fields must equal `expected`, exactly as the form read them, and the stored `config_json` must be
    unchanged at commit, else `409`.
  - The merged config goes through the shared validator: `400 invalid-config` with the problems. The form marks the field each
    names (`aria-invalid`, the reason in the field's description, focus on the first: `core/fieldProblems.ts`, DESIGN §7). Any
    other field in the body is `400 bad-request`.
  - A `null` clears an optional field (`convention`, `committee_rules`), and the validator then judges what is left, so the
    cycle cannot be cleared. The form sends it for `convention` when both its fields are blank, and for `committee_rules` when
    both rules are wholly blank; one blank rule is left out of the object.
  - The response is `{ ok, config, dataVersion }`.
- **Config-only import.** `import-set` accepts the config alone (`files: {}` for a set that exists). It must list the same
  document ids and file names, takes each text from the stored document and writes no new base text; the config's own metadata
  (titles, kinds, rules) updates. Adding a document needs the files, and an import never removes one, since proposals may rest
  on it.
- **The chair's orders.** An import keeps the stored `report_order`, `agenda_order` and report numbers unless the
  uploaded config sets them, so re-importing an offline `config.yml` does not erase an order the chair set in
  the app. The
  chair's `POST /api/report-order` and `POST /api/meeting-order` (§5) write through the same validator and
  stale-read guard.

### Visibility

One question for the organization, in plain language: **"Who can read the proposals?"**

- `public`: the site is open. Anyone can read proposals, comments and history. Snapshot
  responses are served from the edge cache (§7).
- `private` (default): the site sits behind Cloudflare Access. Only the people in the D1
  members tables (§10) get in, and every snapshot and API response requires that membership
  with `private, no-store`.
- `redacted`: the site is open, but its snapshot is authorship-stripped.
  - The Worker strips every structured name server-side (proposal authors, commenters, status recorders, minority-report
    signers, roll-call voters) to "Committee member" and drops claims that go empty. A roll call is only names, so it is
    dropped and the recorded tally stays.
  - It does this at serve time, rebuilding every object from an allowlist of known fields so a field added later stays hidden
    until it is reviewed. It applies to published editions as well, because visibility can change after publication.
  - Free prose is left untouched, so a committee that wants this must keep names out of Justification and Notes bodies.
  - The app needs no changes: it renders whatever the snapshot says.

A new instance is private. An admin changes that in Admin (Who can read, stored in `instance_settings`), and
`SETUP.md` gives the matching Access step.

**What Access covers.** On a `private` instance the Access application covers the whole site. On a `public` or
`redacted` one, everything outside `/api/*` (the static app) and the five open read routes (`GET /api/snapshot`,
`GET /api/version`, `GET /api/editions/*`, `GET /api/proposal-wording`, `GET /api/document-changes`) must
**not** be gated by Cloudflare Access, and every other `/api/*` path must be. There is one rule, not a list of
protected routes to keep in step with `read.ts`:

- An Access application covers `/api/*`, so new committee routes such as `/api/passage-ideas`, `/api/report-rationales`,
  `/api/rankings`, `/api/meeting` and `/api/review`, which refuse a request without a verified `Cf-Access-Jwt-Assertion`, are
  covered without a setup change.
- A second application with a Bypass policy covers exactly those four paths and nothing else. Access matches paths, not
  methods: the Bypass lets any method through, and the Worker refuses anything but `GET` and `HEAD` there.

The Worker still enforces visibility independently, so anonymous viewers load the app and a member signs in via `/api/login`
only when they act.

**Direction matters**, and `SETUP.md` says so verbatim: *"Start private — you can
open up later. The reverse is not true: once proposals are public, mirrors
and search caches keep them public."*

- A dev instance holds seed and fixture data only, never a real committee's proposals.
- Changing `public` → `private` later is allowed like any config change, but it does not retract what was already public.
- Changing visibility also changes the Access setup, at the same time: after the change in Admin, the operator runs
  `librecanon access --visibility <value>`.
  - Going `private` deletes the application with the Bypass policy and widens the Access application to the whole hostname.
    Until then the Worker, which gets no Access token on a bypassed path, refuses members too (it fails closed, but the
    instance does not load).
  - Going `public` or `redacted` narrows the Access application to `/api/*` and adds the application with a Bypass policy.
    Until then anonymous viewers never reach the open routes.

Member management lives in the app, not the dashboard: the chair or an admin
changes the committee's list in the Admin screen, and the Worker updates the
D1 members tables and the Access policy together (§10). Only the one-time jobs of setup stay outside the app:
the account, the Access application and the secrets.

### Making the engine generic

- **Document kind:** each document in a set's `documents` config carries `kind: bylaws |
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
- **Procedure rules:**
  - `amendment_rules` and `default_rule` are per-document convention adoption guidance, with the denominator and `basis`
    (a governing-rule citation or link). They may target an article or section, but action-dependent requirements must also be
    explained (§5).
  - The set's `committee_rules.recommendation` and `committee_rules.quorum` use the same `Rule` shape for the particular body's
    guidance. A quorum requirement may differ between organizations and between bodies in one organization; neither membership
    count nor a recorded tally supplies a default. Setup and each new term confirm these rules with their basis.
  - The defaults shown come from RONR (an organization's bylaws usually adopt it): where an organization configures no rule,
    RONR's default is shown, labelled "Robert's Rules default, if your bylaws adopt it" (§5, Voting and quorum guidance).
  - The app supports two levels of amendment (a product limit, the constant `MAX_AMENDMENT_DEPTH`; no setting is built).
- **Cycle:** config `cycle` is free text ("2027", "2026-27"); some bodies amend every year.
- **YAML aliases are refused** (`maxAliases: 0`) in every YAML the Worker parses: a few bytes of aliases expand to megabytes.
- **Seeding in the browser:** Admin › Seed proposals accepts a seed YAML (§12) and writes the
  proposals to D1 for an admin, in one atomic transaction per seed, with `parent:` amendments
  supported, after the same exactly-once check.
- **Versioned formats:** the snapshot, the set config JSON, the backup archive and the edition
  records each carry a `v` (Format versions, below).

#### Import without local tools

**Import without local tools (#15):** Admin › New term accepts pasted text or a `.md`/`.txt` file for each document of the set
and rebuilds it in the browser (`importDocument`, `core/admin.ts`) on the rules of `tools/bylaws2md.py`, tightened where a
silent mistake was possible.

Importing a set takes its documents as they are: before the import Admin lists each chosen file's headings and
its number of paragraphs, and a file with no headings is named, with how to mark them.

Cleaning the source:

- Line breaks, invisible characters, odd spaces and runs of spaces are normalized. Text that was not read as UTF-8 and control
  characters are refused.
- Page-number-only lines are dropped and listed. The text ends at the `###` end mark: the mark and any lines after it are left
  out and listed. Footers such as "Page 3 of 12" are not recognised and stay in the text (listed when they repeat).
- Lines that repeat three or more times (running headers and footers, not headings or items) are listed.
- A Markdown source (a leading `# ` title, or two or more `##`/`###` headings) keeps its lines, each split one sentence per
  line, and lines that look broken mid-sentence are listed.
- Plain text, as copied from a PDF, is first joined into blocks. A block ends at a heading or list-item line (`(a)`, `a)`,
  `1.`, `a. Capitalised`), after a line holding only a heading, and at a blank line that follows the end of a sentence, so a
  sentence broken by a page break is joined again. Words broken at a line-end hyphen or soft hyphen are joined and listed.

Recognising headings in plain text:

- A heading is `Article`, `Rule` or the stored text's own `##` word, in that capitalisation or all capitals; `Sec.`/`Section`,
  in capitals too and `Sec` without its point; or `Provisos`. A heading or a `1.`/`a.` item counts only where one can start: first, after a blank line, after
  the end of a sentence, or after a heading or item line. A heading may also follow a short title or cover line.
- A number is in figures, Roman numerals or, for an article, a word (`ARTICLE TWENTY-ONE`, to 99), capitalised or in capitals.
- A heading also needs a name, title or nothing after its number, so "Article V shall not…" or a wrapped "Section 7 of
  Article IV…" stays a sentence.
- A section line that is a paragraph by itself, ends in no sentence punctuation and is not followed by a lowercase line is a
  heading whose whole rest is its title.
- Where the stored text's headings are decimal (`## 1. Title`, `### 1.1 Title`), a paragraph by itself of that form with no
  closing punctuation is a heading too, when its number follows on from the last and it does not continue a list. The stored
  text's unnumbered headings before the first number are kept as headings, and a pasted first line equal to the stored title is
  kept as the `# ` title.
- Headings are written in the stored text's own words, capitals and punctuation (`## Article N – Name` or `## RULE N. Name`;
  `### Sec. N. Title` or `### Section N – Title`). Where the stored text's sections are its top level (`## Sec. N. Name`), they stay there.

What is stored around the text:

- Lines before the first article (cover, title, contents) are left out and listed unless the stored text has a preamble there.
- A pasted file's own front matter is kept; otherwise the stored document's is, with its `adopted:` entry replaced by the form's
  Adopted line (one line, at most 500 characters). The stored `# Title` line is added to a body that has none.

Checking and saving:

- The admin sees the text to store, a word-count check against the source (counted after joining, so it catches words lost or
  doubled by splitting), and the stored and new texts' words, headings and paragraphs.
- Import stays off while a check fails. Any change in the number of headings, a top-level heading that appears twice, or fewer
  than 90% of the stored words or paragraphs needs an explicit confirmation of that exact text.
- `POST /api/admin/import-document {set, doc, expectedSha, text}` (admin only, the admin flag re-asserted inside the
  transaction) stores the text under the document rules of `import-set` (a front-matter value over 500 characters is refused,
  not dropped) and keeps the new text in `base_texts` beside the old. It answers `409 conflict` when the stored text is no
  longer the one at `expectedSha`; the page then reads the record again, keeps what was pasted, and says when the stored text
  changed. The same text again writes nothing (`changed: false`).

A PDF is read only when a set is first set up (next section); New term takes text. `tools/bylaws2md.py` remains for CLI
`pdftotext` imports (§4).

#### Set up from a PDF
**Set up from a PDF (#224):** an admin or a founding chair makes a set from the PDF they have, without writing `config.yml`
(`#/admin/setup`, `src/screens/SetUp.svelte`). Word files are not read: one can be saved as a PDF first.

Reading the file (`src/pdfText.ts`, the only file that uses pdf.js):

- The PDF is read in the browser, in a worker of its own, by pdf.js, which is fetched only once a file has been chosen. The
  file, its name and its metadata are never sent, stored or logged.
- It is refused, with the reason, when it is over 20 MB, 400 pages or 1,000,000 characters, takes over 30 seconds, needs a
  password, is no PDF, has no text (a scan), comes in more than 500,000 pieces, or has fonts that do not say what their
  letters are. The time covers pdf.js; finding the parts afterwards runs on the page's own thread and is bounded by the caps on
  characters and pieces.
- pdf.js leaves out soft hyphens, and some programs write every hyphen as one. The glyphs each page draws are compared with the
  text pdf.js gives, and a hyphen that is drawn and missing is put back. A page where the two differ otherwise is one to check.

Finding the parts (`core/importPdf/`, rules and no model):

- **Lines** keep the PDF's own order. A line that stands at the same place on at least 40% of the pages (three or more), at
  the top or bottom and outside everything else there, once on a page, is a header or footer when its numbers stay the same or count with the
  pages. Numbers that count the lines in the margin of at least half the pages are line numbers. Both are left out and listed
  by what they have in common, each with **Put back**, which reads the file again with those lines as text, where the PDF has
  them. One that reads like text is marked to be checked.
- **Headings** are numbered lines whose number goes on from the one before: Article, Rule, Bylaw, Chapter, Title, Part or
  Section (or `Sec.`, `Sec`), or a bare number in a heading's font; Section or `N.M` beneath them; and Addendum, Appendix, Exhibit,
  Schedule and Annex in runs of their own. Anything else is text. A gap in the numbering is listed.
- **A contents list and the cover before it** are left out and can be put back line by line. A preamble is kept.
- **A second document** starts where such a run starts again at 1. Each is a document of the set, unless the admin joins it to
  the one before.
- **A word broken at a line's end** is joined or keeps its hyphen as the rest of the text has it; where that does not tell,
  the admin chooses. A hyphen between two numbers stays, and a slash or a long dash at a line's end takes no space after it.

The review:

- It shows the set's name, short name, address (the id), cycle and adoption; each document's title, kind and **Vote to amend**;
  and its headings, or all its text, each line with a choice of title, heading, subheading, text or left out. Wording is not
  edited there. **Download these files** gives the `config.yml` and the documents, to correct by hand and import.
- **Voting rules are never guessed.** `default_rule` is only what the admin types in Vote to amend, and `amendment_rules` is
  never written.
- Create is off, with the reason, while a field is wrong, a broken word is not settled, a page whose order jumps back (a
  table, columns, a line or a word drawn out of its turn) or a word with a letter its font gives wrongly is not ticked as checked, or a problem stands. A line the app would
  read as markup (`#` marks, a line of dashes, `[[ ]]`) or as a page number is such a problem.

What is sent:

- The source's words, headings included, with only heading marks and the line breaks of §4 added. Invisible characters are
  removed, and the private bullet of Word's Symbol font becomes `•`. Statuses and template are the starter file's.
- **Nothing is lost unseen.** Before Create, the built texts are compared with the PDF's own characters, less what is listed as
  left out and the hyphens joined: each must be there once, in order, with white space wherever a line ended (after a slash or
  a long dash there is none). A space the PDF shows only as a very narrow gap inside a line cannot be seen. The result must
  also pass the import's own rules (`importDocument`, `documentProblems`, `validateSetConfig`).
- It goes to `import-set` with `create: true` (§10), so it never replaces a set. After a lost answer the record is read again: a
  set with that address, the same config and the same texts is opened as made, and otherwise the review stays.

### Format versions

These formats carry an integer `v` (each is 2 today; `app/core/snapshot.ts`): the snapshot, a set's config JSON, the
backup archive format, and the edition records (§18). `GET /api/version` reports the engine version and the `v` each format has
in that release.

- **Reading.** A reader accepts only the `v` it knows and refuses any other. The set config
  JSON, the snapshot, backups and edition rows must all carry `v`.
- **Bump only for a breaking change:** a field's meaning changes, a field becomes required, or
  a field is removed. Adding an optional field is not a bump, since otherwise every new option would force an engine upgrade.
  Readers ignore unknown keys, and the Admin page lists them as warnings so typos get noticed. Set import does this for the top
  level of a config: an unknown key there is dropped and listed; one inside a status, document or template
  entry is refused, because those entries are stored and acted on.
- **A snapshot in another format** means a stale tab met a newly deployed engine (the same
  release builds the site and serves its snapshot), so the admin has nothing to fix. The message is
  "A newer version of this site is available — reload."
- **Stale tabs do not write.** The app fetches `GET /api/version` (`Cache-Control: no-store`, with
  `data/version.json` as the static demo fallback; §7) when the tab regains focus and before every
  write. If the deployed engine version, or its snapshot or config `v`, differs from what the tab was built with, it
  shows the reload banner and blocks saving until the user reloads. Every write also carries its
  `expectedRev`, so a tab that missed a newer revision gets a `409` that preserves its draft (§7,
  §9).
- **A backup restores into the next release** (from v0.11.0 on, except the four kinds of set and seed `SETUP.md` lists under "If the site says it must be set up
  again", which v0.11.0 took and later releases refuse: `worker/backup.test.ts` restores two backups v0.11.0 made, `fixtures/backup-v0.11.0*`). The
  set-up-again path (Engine updates, Last resort) works by downloading a backup, setting the site up from the new release and
  restoring it, so a backup the next release cannot read loses data. A change that would break this is a breaking change of
  the backup format (a `v` bump) and ships with a reader for the old one.
- **Revisions are append-only.** A writer never rewrites a past revision; a new revision or event
  row supersedes, never edits. A stale `expectedRev` refuses with `409` (for an edit `stale-revision`, shown as "Someone changed
  this since you opened it. Your text is kept: reload, then apply it again."), never by silently dropping the other tab's fields.
- **Config validation is a save-time check.** A set config failing
  validation (including a `v` that is not the engine's) refuses the Admin save with the
  reason. The previous config stays in force, and the message names the setting or table
  and the fix.

### Several sets in one instance

An instance may hold several sets (`lpo-bylaws`, `lpo-platform`), for example a bylaws
committee and a platform committee. Each set has its own id, config JSON (cycle, convention
date, statuses, template), roles in the members tables and edition history,
so the committees run on separate timelines and start new terms separately.

- **Separate: writing.** The Worker checks a person's role for the set being written (§10), so a
  member of one committee cannot change the other's proposals. One person may hold different
  roles in each.
- **Shared: reading.** `visibility` and the sign-in list cover the whole instance, so everyone
  listed for either committee can read both. Committees that need different readers run separate instances.
- **Shared: admins and the database.** One Admin screen, one D1 database, one write budget (§7).
- **Removing a set.** An admin deletes a set from Admin › Delete a set (§7, §12): the set and all it owns go, the other sets are
  untouched, and its people leave first through `clear-set` (§10). The set id can be imported again afterwards.

### Solo operator (an instance under one personal account)

An organization may run its instance from one person's Cloudflare account. The engine does not
care who owns the account, and members and the chair never need Cloudflare access of their own,
so nothing else in the design changes. What is weaker, and `SETUP.md` must say so before the choice is made:

- **Succession.** §11 asks for two operators; a personal account has one. If that person leaves
  or is lost, the Worker, D1 and its secrets go with the account unless transferred first. The
  portable archive (§11) kept outside Cloudflare is then the organization's only copy, so a solo
  instance exports it at every edition, not only at a new term.
- **No second pair of eyes.** The one operator can change anything directly, including D1.

### Instance setup (`SETUP.md`, written for a non-developer admin)

The aim is a short setup: one command, then everything else happens in the Admin web
UI: importing texts, seeding, member management, new terms, and 1-click backup and restore.

**The command** is `npx librecanon@<version> setup --org <org> --admin-name "<name>"` (the package is `app/setup/`). It needs only
Node and the Cloudflare REST API: no engine source, no GitHub, no archive, no local folder or state file, since every resource is
found by name. It has parts, run in this order and each safe to repeat:

1. the database (`librecanon-<org>`, schema applied once, and every step id of its own release marked as applied; a new one
   also takes the time zone of the computer that sets it up, which the command prints, and an existing one keeps its own);
2. Access (application and policy);
3. the site Worker (a placeholder; Engine updates, **A fresh site**);
4. `FINGERPRINT_KEY` and the first admin;
5. the worker token;
6. the updater (Worker, KV namespace, updater token) and the first deploy;
7. `check`.

`access` and `check` also run alone; `deploy --feed DIR` deploys a locally built feed (the dev instance). No
part prints an email address. The command adopts a sign-in policy of its name only when that policy lets people
in by sign-in and not everyone, and changes an open-reads application only when it holds this instance's Bypass
policy.

**`check`** verifies:

- the secrets, and the `WRITE_LIMIT` binding;
- that the sign-in policy belongs to this instance's application only, that emailed codes are enabled, that the Bypass
  application matches the visibility, and that an anonymous request is turned away;
- whether the updater holds the updater token, when it last ran and whether the site answered;
- whether the setup token is still active (a warning).

**Tokens.** The setup token is the one credential made by hand. It must hold *Account API Tokens Write* (setup mints the worker
token and the updater token), so it can mint a token with any permission and must expire (a day or two) and be deleted afterwards
(§20). A minted token's value goes straight into a Worker secret: never printed, logged or written to disk. A token
found by name whose secret is missing is deleted and minted again; one whose secret is set is left alone.

**`FINGERPRINT_KEY`** is generated once, shown once as soon as it is set, and never replaced by the command, and a stored copy
supplied later must match a member on the roster. A new instance takes a stored key only with `--restore-key BACKUP`, so that
the backup restores there (§7): the key and the address must match an admin in that backup, which is checked before anything is
created or changed. On a new instance a `FINGERPRINT_KEY` set without the flag is refused.

**One version.** The package reports the release tag as its engine version. The feed's page and Worker are built as that one
version (a page of another version refuses every write), and `tools/check_release.py` refuses a release folder where they differ.

The steps for an organization:

1. Cloudflare: an account used for nothing else (§20). The database part creates the database
   (`librecanon-<org>`) and applies the schema (`schema.sql`); the site part declares `WRITE_LIMIT` (§20).
2. The key part sets the Worker secret `FINGERPRINT_KEY` (§10) and records the first
   admin's fingerprint. A database with no admin refuses all writes.
   Keep a copy of the fingerprint key where the organization controls it, since losing it means
   re-entering every member's email. Optional: to allow machine review (Machine review settings, above; §20), set the
   `REVIEW_BASE_URL` secret (the provider's OpenAI-compatible `https://` base, the part before `/chat/completions`), as a secret
   in the dashboard so a deploy keeps it, and the `REVIEW_API_KEY` secret; an admin then turns it on in Admin.
   Optional: `AUDIT_LOG_DAYS`, the admin log's period (§10), added the same way.
3. The access part (`librecanon access`) creates the Access application and policy.
   - The application uses emailed codes as the sign-in method (One-time PIN is enabled if the account lacks it). The session
     length and methods set on an existing application by hand are kept.
   - The committee policy is the one the Worker keeps in step with the members tables: one policy per instance, and the command
     refuses a policy another application uses.
   - On a `public` or `redacted` instance the application is scoped to `/api/*`, and an application with a
     Bypass policy is added for the five open read routes (Visibility, above). Changing visibility later means
     running it again, and going back to `private` removes the Bypass application.
   - A custom domain turns the `workers.dev` address off.
   - Passkeys are optional: in Zero Trust, Integrations › Identity providers › Add › Passkeys (auto-prompt off), then enable it
     on the Access application beside One-time PIN. A passkey sign-in carries no identity-provider groups, so the policy stays
     an email rule. A lost passkey is recovered by signing in with the emailed code; a stolen device is dealt with by an admin
     removing the passkey in Zero Trust › Users.
   - Sign out was verified to end a code session on the sandbox (§8); whether it also ends a passkey session is still unchecked
     (#30).
4. The admin signs in on the site and, in Admin: imports the document(s) and set config; sets
   the cycle and meeting date; and sets the minority-report minimum (§5). The admin reads the number off the
   bylaws and enters it; the field starts at the parliamentary authority's rule, 1 for RONR, and the admin may
   record its basis. Every later membership change is made in the app (§10).
5. The admin assigns the chair; the chair adds the members and shares the site link.
6. Write the handover page (§11 Succession); give the Cloudflare account a second operator.
7. After each convention: Admin › New term (§11, §19). Download the cycle archive before clearing roles and keep it private and
   outside Cloudflare. Before abandoning the account, build the cycle archive.

### Dev/test instance

**Database.** A dev database is a local Miniflare D1 in the loop, or a separate Cloudflare D1 for the
shared dev site, which sits behind Cloudflare Access. Its data is test fixtures: a `birthday-party` set seeded from
`seed/birthday-party-2027.yml` and an `lp-national` set from the national fixture. A dev database holds fixture data only, never
a real committee's proposals.

**Throwaway instance.** A throwaway test instance (slug `throwaway`: Worker `librecanon-throwaway`, its own D1 database and Access
application, and the updater and a test feed Worker) is made when setup, updates or restore need exercising on a live account,
which the sandbox's deploy does not do. It is not a standing instance and holds no committee data. `tools/throwaway.sh`, run by
the operator, sets it up and updates it with the same `librecanon` command an organization runs:

- `restore-test` backs it up, deletes it, rebuilds it, restores and compares;
- `setup-test` deletes it, sets it up from a release package and waits for the updater's first deploy, an upgrade and a rollback
  (run live 2026-12-11, #140).

**Deployment.** The shared dev site is an ordinary instance (slug `sandbox`: Worker
`librecanon-sandbox`, its own D1 database, Access application, sign-in policy and `FINGERPRINT_KEY`),
set up once with `librecanon setup`, exactly as an organization would. Everything is found by name (`sandbox`), so there is no
stored list of the instance's ids, `app/wrangler.toml` holds none, and the deploy token serves this deployment alone.

- Pushes confined to `app/site/`, the site and sample Vite configs, `.github/workflows/ci.yml`, or `.github/workflows/pages.yml`
  run CI but skip sandbox deployment.
- For other pushes to `main`, once all CI checks pass, the deployment workflow builds the release folder from the tested commit
  and validates it with `tools/check_release.py`. It checks the live `main` ref immediately before
  `npm/setup.js deploy --org sandbox --feed feed` and skips deployment if `main` differs outside those files.

**Dev-only allowances.**

- **Unpinned engine.** A dev instance may run any engine build freely. Production instances deploy a pinned release with a verified hash.
- **Local loop.** `npm run dev` against a local D1, with no deploy in the loop.
- **Seeding and scenarios.** Admin › Seed proposals with the seed YAML (§12); the import validates it.
- **Reset.** There is no reset tool, and none is planned. The sandbox keeps a clean baseline backup and is reset on demand, not on a schedule:
  all of it by restoring that backup in Admin (§7), or one set by Admin › Delete a set (§12), importing it again and seeding it (a repeated
  seed import skips the proposals already there, §12). The throwaway instance is deleted and rebuilt by `tools/throwaway.sh`.
- **Local real-Worker end-to-end** (`npm --prefix app run e2e:backend`, built). A fresh local D1 and
  `wrangler dev --local` serve the built app behind a stub Access (`app/e2e/backend/`: a signing key at
  `/cdn-cgi/access/certs` and a token per email). It runs the real Worker for sign-in refusals, set import
  and seed, comment, propose, edit, a decision and a backup round trip. It never touches a Cloudflare
  account: the Access policy variables are blanked, so member changes answer `503 access-not-configured`.
- **Live verification.** There is no automated end-to-end run through a real Access sign-in, and none is planned: an emailed code
  cannot be scripted. The path is covered in parts:
  - `e2e:backend` (above) runs the real Worker, role checks, writes and snapshot on a local D1 behind a stub Access;
  - `tools/throwaway.sh setup-test` and `restore-test` run setup, the updater and a backup round trip on a live account;
  - the sandbox, seeded with the 30 proposals of the two sets, is where the operator signs in for real. Adding a person on a
    live Access instance was verified by hand (#38); Sign out where Access covers only `/api/*` is not yet (#72).

### Licensing

The 0BSD license covers the engine code only — never the texts or seed
data, which remain under the control of their respective organizations. Each instance's data
and exports belong to that organization.

### Larger bodies (e.g. the LNC or the national Bylaws Committee)

- **Identity:** every member, chair and admin signs in through Cloudflare Access and is
  authorized from the D1 members tables (§10). A large body gets real identity and roles without
  anyone needing any other account. The existence of an endpoint is not proof that its complete member workflow is verified.
- **Scale:** paginate every list API call; the snapshot stores edits, not full texts (§7);
  the Proposals list filters by article.
  - Acceptance includes a synthetic test: a 60-page document with 200 proposals loads and combines 30 of them in under 2 s on a
    mid-range laptop. Include a realistic comment and decision history. Record uncached snapshot assembly time, serialized
    snapshot bytes, and elapsed time from a confirmed write to display of the refreshed snapshot (the last was dropped as a
    measurement, with the Cache API on a custom hostname, because deployed reads already take 1–8 ms from the stored body; #16).
  - Per-set delivery was not pursued (#16): it reduces payload, not CPU, and the 202-proposal snapshot is 281 KB.
  - **Measured 2026-12-01** (`worker/scale.test.ts`, local D1, node 24, #16). The data: a 1,590-line text plus a 200-line second
    document, 202 proposals (every fifth amends both documents; two rivals rewrite one sentence and combine as a conflict),
    1,000 comments (400 on one proposal), 300 events. The result: assembly 300 ms, snapshot 281 KB, combining 30 proposals 2 ms.
    These are wall-clock times on a laptop, with D1 time and JavaScript time mixed. They show the interface is fast, not that
    the limits of the Workers Free plan are met: 10 ms CPU per invocation (D1 waits do not count), 50 queries per invocation,
    and D1's 5M reads and 100K writes per day. The deployed-sandbox figures are in the next item.
- **Document size on Workers Free** (#97): keep each adopted document to about 600 lines (one sentence per
  line) and split a longer rulebook into several documents. Past that, the first write in a fresh isolate that has to diff the
  document goes over the plan's 10 ms of CPU. This is guidance: the app sets no limit and shows no warning. Occasional write
  overruns are accepted; revisit if the Worker reports `exceededCpu`. Larger documents are unmeasured on deployed Workers.

  **Measured locally 2026-12-04** with the stored snapshot (#97; local workerd process CPU including its D1 emulator, 202
  proposals, 337- and 600-line documents, 0, 2 and 12 amendments under the edited proposal):

  | Operation | CPU |
  |---|---|
  | Full private read, and first read after a write | warm medians 2.1–2.3 ms |
  | Comment | warm medians 2.9–3.1 ms |
  | Filing | warm medians 4.4–4.8 ms |
  | Vote | warm medians 5.2–5.5 ms |
  | Parent edit | warm medians 4.1–8.3 ms; 4 of 33 over 10 ms (the most 12.9) at 600 lines and 12 amendments; no other warm write over |
  | First edit in a fresh isolate | 8.3–12.9 ms |
  | Public or redacted edge miss served from the stored body | median 2.9–3.8 ms |
  | Rebuild when the body is stale | 52–79 ms, as assembly without a stored body costs |

  A patched write writes about 8–11 D1 rows; a rebuild writes about two rows per proposal.

  **Measured on the deployed sandbox 2026-12-04** (small public fixtures): full reads, including the first after a write, 1–8 ms
  (13–33 ms before the stored snapshot), a rebuild 27 ms; writes 3–33 ms (comment 3, vote 9, filing 9–24, edit 9–33), 7 of 11
  over 10 ms, all succeeded.
- **Requests on Workers Free:** the plan allows 100,000 Worker requests a day. Only `/api/*` (and the refused
  `/data/*`) runs the Worker; static files are served without it (`run_worker_first`, §10), and an open editor
  costs about 360 requests an active hour (§9, #55), so ten people editing for three hours make about 11,000. On
  the sandbox the busiest day in the 30 days to 2026-12-11 was about 2,480 requests (2026-12-04, one person
  testing; Cloudflare's sampled analytics) and most days were under 500. No committee's real day has been
  counted. A visible tab with someone signed in also makes about 60 session checks an hour, and one whose read
  is refused about 240 requests an hour until it succeeds.
- **Records:** decisions and comments live in D1 history; Reports adds a per-proposal log (decisions with dates and
  recorders), in its full record download, for committees that must publish one.

### Order of work

**Development and adoption policy.** Work independently as far as practical,
building confidence through the isolated checks of §13. An early committee pilot is not a gate
on any development milestone.

- Once there is reasonable demonstrated confidence that the required workflow is functional, bring
  a first committee in at whatever stage its work has reached. Do not require a new cycle,
  restart its deliberations or re-enter work unnecessarily: import the current adopted text,
  proposals and recorded decisions from their actual sources, preserving known ids and provenance.
- Historical decisions whose exact wording cannot be established remain explicitly unbound (§5);
  never attach them to today's wording by assumption.
- First committee use provides the real-user validation of navigation and efficiency; it is not
  a prerequisite to taking development further in isolation. Broader affiliate rollout still follows
  the setup and operator checks below. This policy governs adoption timing, not the application's scope.

**First committee release** (#39, closed on simulated rounds and the operator's review; this rehearsal is for whoever brings a
first committee in). Prepare one committee’s instance and agenda before the meeting.

- The release owner rehearses live invites, deployed sign-in/sign-out, privacy, performance
  on the actual materials and isolated backup/restore (#38, #32 as deployed, #52). Members returning
  from sign-in are back on the screen they left (#53).
- Keep short instructions at first use and correct misleading user-facing text. Check keyboard use, recovery from failed saves
  and occlusion on the meeting screen (#44).
- An independent person outside development must complete the §1 exercise unaided: take a real
  overlapping pair, show what passes together, change a phrase, and retrieve the exact agreed wording
  from the report. Use two sessions to check shared updates and a stale suggestion. Record the result
  before inviting volunteers.
- Protect what #25, #45, #46, #47–#49 and #50’s same-sentence merge built. Optional passkeys (#30) follow first use, and #40
  remains post-1.0. Updater follow-ups are #149, #178 and #179.

The committee-flexibility assessment’s remaining proposals have these dispositions for first use:

- **Margin threads and drafts.** A passage question and its replies serve both as a margin thread and a placeholder (#48).
  Required rationale is checked at publication (§5). A saved preparatory item is visible to the
  committee; show that audience before saving. Private subgroup spaces, shared edit ownership,
  automatic merging of concurrent author edits, and live cursors can follow first use. The shared
  proposal merge in #50 solves a different problem.
- **Live revisions.** #49 refreshes shared revisions, and the choice of transport for live revision updates belongs to it.
  Members can read the same passage on their own devices while
  retaining their personal selections. Automatic navigation with the chair and broadcasting
  unshared typing are outside first release. Keep private working data out of public snapshots,
  notifications and shared caches; round-trip saved discussion and suggestions in the private backup.
- **Pasted redlines.** Defer automatic interpretation of pasted redlines and hard wraps.
- **Structural numbering** (#54). For structural insertions or deletions, derive article, section and plank labels from the
  selected result using the document’s numbering convention.
  - Show old and new labels in comparison and resulting labels in clean text. Keep each proposal attached to its original
    provision as labels shift. Preserve adopted and historical wording and proposal IDs.
  - Detect ambiguity, including explicit numbering in older proposals, before offering a clean result.
  - Report, Notice and Composite use the numbering for their own inputs (§18); the Notice states the consequential renumbering.
  - A number written as a word after the heading's own word (`ARTICLE ONE`, to 99) is counted too, and written in its own capitals.
  - Leading (`## Preamble`) and trailing (`## Provisos`) unnumbered headings sit outside the numbering sequence: they are
    neither counted nor renumbered.
- **Citations** (#51). Flag recognizable references whose original target moves or disappears, even if the old number still
  exists. "Article 2" and "Article Two" both cite ARTICLE TWO. A plural list ("Articles II, III, and V") is one citation per listed number; a "through" range yields its endpoints
  only. A section and the article it belongs to are one citation, whether the article comes first or after "of" ("Article VII, Section 2",
  "Section 2(a) of Article VII", "Sections 3 and 4 of Article II"): never also a citation of the whole article, nor of the citing
  article's own Section 2. Known limit: "Section 2, Article VII", "Section 2 in Article VII" and "Section 2 of Articles II and III"
  still read as two separate citations. Members review conforming citation changes.
- **Cited elsewhere** (#201). The same parser (`app/core/citations.ts`) finds the adopted lines that cite a changed
  provision; what is shown where is in §8 and §9.
  - *Ranges.* Here "Sections 2 through 4" cites 2, 3 and 4 (headings of one level, sections within one article), because a
    change to Section 3 bears on that sentence. The numbering warnings above keep the two ends: a deletion or insertion in
    the middle always moves the far one. If one end is not in the text, only the other counts.
  - *Known limits.* Not read: a reference by name or meaning; level names other than Article, Rule, Section and Plank;
    "Sections 2–4". "§§ 2-4" reads only 2. "Section 2 and Section 3 of Article VII" reads Section 2
    without the article, and "Sections 2(a) and 3 of Article II" only the whole article, so a row can name the wrong place.
  - *Cost.* Computed in the browser from the snapshot already held, with no request and nothing stored. Citations are indexed
    once per adopted text and looked up again only when the changed headings or replaced lines differ, not on every keystroke.
- **Checking numbering and citations.** Insert a section before §4 while
  another proposal edits old §4 and a third passage cites it. Toggle the insertion and verify the
  edited provision, displayed number, reference warning and printed wording both ways. Repeat for
  deletion. Use a fixture when the first agenda contains no structural change.
- **Ranking and ballots.** Member ranking is built (#66). Authorized in-app ballots stay in §17’s v1.1 scope. The chair can
  order items and record an external ballot under the existing rules. Keep existing D1, access, rendering and merge-parity
  guarantees.
- **Handoffs.** Follow one actual handoff from email or the meeting agenda to the exact motion and back
  to the recorded decision. Try the link as its intended reader. Check who supplies the tally and
  rationale, how the package is ordered and what must be distributed next. Bring forward #62 and #64
  when that committee’s next task depends on them. An existing
  worksheet, external ballot or printable packet can satisfy the rehearsal if it preserves the
  exact wording, attribution, audience and outcome.

**Release checklist** (#140).

- **The frozen base.** `release.mjs` refuses a `vN.N.N` tag while `app/worker/steps/base.sql` is absent, so
  a pipeline-test tag cannot publish an immutable npm version and a feed with no frozen base. Freezing is
  `cp app/worker/schema.sql app/worker/steps/base.sql`. From then on a test requires base plus steps to produce `schema.sql`, and
  a schema change within a release line is a step.
- **The current freeze.** The base was frozen again after v0.11.0, so an instance of v0.11.0 or earlier needs a
  fresh setup, and the next tag, v0.12.0, starts a new release line (not v0.11.x). A backup made by v0.11.0 restores into it, with the
  exceptions `SETUP.md` lists. It is meant to be the last that does:
  after it a schema change is a step, and one no step can make needs the operator's yes.
- **npm, once.** The operator makes a personal npm account with WebAuthn two-factor sign-in, publishes a placeholder
  `librecanon@0.0.0` by hand, and adds this repository's `release.yml` with environment `release` as the package's trusted
  publisher, allowing `npm stage publish` only.
- **npm, each release.** The release stages its version, and the operator approves it with `npm stage approve` and two-factor
  sign-in (the OIDC identity cannot), a second human gate after the `release` environment approval.
- **Between the two.** The GitHub release is a draft: the operator publishes it right after approving the npm
  stage, and no updater sees it before. For that interval new setups may use the newer package while the feed is
  still the previous one. That is safe only because `base.sql` is frozen: the database base
  never differs between two releases of the same line.

**Milestones** of the broader rollout. "Landed" means built; it does not claim each workflow passed first committee use. Open
defects and verification limits are tracked in GitHub Issues.

1. **M1, read-only (landed).** Snapshot served from D1 (`GET /api/snapshot`); Proposals, Combined,
   Proposal, Text and Present screens; both test sets; the D1 schema and a dev instance on
   local D1.
2. **M2, committee work (landed).** The `/api/*` editor, comments, statuses with tallies, fold-in,
   rebase/Update, import and seed; end-to-end working-letter/location support (§5), coordinated
   changes (§9), decision/consideration records and locks, roll calls and minority reports (§5).
   Acceptance 3–6, 12, 13 and 15.
3. **Interim record (landed)** (§18). It needs only the snapshot, so it came with the Reports shell and the live Report and Notice
   preview (#26), before editions.
4. **M3, publishing (landed).** Editions frozen in D1; Report and Notice with an optional Composite;
   history and compare. Acceptance 9 and 10.
5. **M4, a new term (landed)** (§19). Import the official text as the new adopted text; outcomes; carry
   forward; archive. Acceptance 11, 14 and 16.
6. **M5, 1.0.** Landed: `SETUP.md` with the scripted setup and docs; public fixtures in place of the LPO
   paths (`texts/birthday-party`); `LPOregon/librecanon` public; the first releases (v0.9.0 and v0.10.0, 2026-12-12).
   No 1.0 release is tagged yet. Git history is not rewritten: LPO's earlier committee working text stays in it and is published with the
   repository. No LPO instance is planned.


## 16. Open questions

None open. Two settled questions are answered elsewhere: who holds the instance admin flag at handover is each
organization's choice, recorded on the handover page (`SETUP.md`; §11 Succession); a committee's daily Worker
requests are estimated in §15 Larger bodies.

## 17. Lessons from the LP national Bylaws Committee

Sources include the 2024 committee's Google Group and the 2026 committee report (v5.2)
on lp.org, tested against the 2024 Bylaws and Convention Special Rules.

### Committee work from intake to handover (archive review, 2026-11-24)

These examples come from public discussions of the 2022 Platform and 2024 Bylaws and Rules
committees and their published records. The two terms illustrate workflow requirements.
An affiliate chooses its own procedures and dates.

- **Intake and discussion.** Platform workshopped a prior committee’s wording and relayed a
  member’s suggestion. Bylaws kept an idea log, discussed draft proposals on its public list and
  invited feedback at successive town halls. Use a passage idea (§9) for an unfinished suggestion.
  For a relayed or carried item retain its source in the origin or explanation, with the signed-in
  filer identified separately. For public review, share filed wording or a dated packet under the
  chosen visibility. Private ideas, internal replies and survey responses stay out of the packet.
  [Platform workshop](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/I6ARwleBkug) · [Bylaws intake](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/_6jZzd3DQTY) · [Town-hall packet, pp. 5–6](https://www.lp.org/wp-content/uploads/2023/09/Town-Hall-Report-20230921-V1.pdf#page=5)
- **Between meetings.** A Platform secretary had to reconcile four threads about one plank.
  The maker distinguished its ballot wording from the reading if another proposal also passed.
  Bylaws circulated several numbered questions at once and members reported access failures on
  proposal links. Planned #62 covers finding the external question and sharing its exact revision.
  Planned #64 would let the secretary record the result once for use in minutes and reports, including
  which seat an alternate filled when a named roll is needed.
  [Platform clarification](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/jd7eoZ5UzxA) · [Ballot wording](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/SNplclU6Fe0) · [Bylaws access problem](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/2r2Dlrgp2u8) · [Secretary’s results](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/cX12tAmAU3c)
- **Recommendation and priority.** Bylaws held a separate vote on cutting a recommendation and
  used a worksheet to reconcile working IDs and proposed combinations. Platform compared its
  committee ranking with a membership survey. Record the motion actually voted on, use
  committee ranking to set the order, and label lower-priority recommendations that delegates may
  hear if time permits (§5). A draft merger or advisory score changes neither underlying decision.
  [Bylaws removal ballot](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/M2q0e40jNes) · [Ordering worksheet](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/rA36aNqYxOY) · [Platform order and overlap](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/50MEPF38coY)
- **Preparing the packet.** Bylaws asked volunteers to draft rationales after passage. Platform
  reviewed rationales across successive PDFs, corrected a recorded vote and issued a single late
  proposal for printing and online distribution. So a rationale written after the vote is kept
  apart from the motion (§5), a corrected count keeps its trail (§5), and an edition freezes what
  delegates saw, shows the changes between packets and supplies the supplement on its own (§18).
  [Bylaws rationale work](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/eFry5J9XN1Y) · [Platform draft review](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/ohYQsrgAwUM) · [Corrected ballot](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/W4ERywSPFDM) · [Proposal 20 print handoff](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/5UdCx6tvG6Y)
- **After convention.** The 2024 Bylaws report prioritized 15 items and linked a second tier.
  The convention ran out of time for both committee reports. The minutes preserve them as
  appendices. New term (§19) therefore retains the recommendations and their report identities and
  lets the next committee pick up unheard work using the organization’s officially published text.
  [Final convention minutes, p. 8 and Appendix A](https://lp.org/wp-content/uploads/2025/02/CONVENTION-MINUTES_2024-FINAL3.pdf#page=8)

### How that committee works

- Proposals arrive under working letters (A, B, … AA, P1), are discussed by email and in noticed,
  recorded meetings, and triaged: "red-line" = struck from the report, "yellow-line" = held
  (cut items go to an after-action report for the next committee).
- Members rank the surviving proposals; the secretary compiles mean/median rankings; the
  report numbers proposals **in the order the committee wants them considered**.
- Members decided questions in meetings and by numbered yes/no/abstain email ballot. The chair
  could initiate a ballot under the committee’s rules. Members also sought co-sponsors. The list
  records chair rulings, appeals and instances of alternate seating.
- Balloting by email is the national bylaws' own authorization, not RONR's default:
  - e-mail deliberation is not a meeting (9:34);
  - a committee may act outside a meeting only as its bylaws or parent allow (9:30, 9:35);
  - absentee and e-mail voting need express bylaw authority (45:56), and so do proxies, so a vote
    cannot be transferred to an alternate (45:70);
  - a report that was not agreed at a meeting may contain only what every member agreed to (51:2).

  The engine therefore records a ballot reference and an organization's own rule, and supplies
  neither as a default (§5).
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

### Long Plank fixture (`texts/lprc`, `fixtures/lprc-2026`)

`texts/lprc/platform.md` is the LPRC Platform as amended 2023-06-25 (about 15,800 words; source URL in
its front matter), a public text of the Libertarian Party Radical Caucus, converted from the published
web page. The page states no license, so the text is here as a test fixture only (the repository's 0BSD
covers code, not data) and is not the caucus's current platform.

Its `structure` is `Section`/`Plank`, decimal. It has five numbered sections (`## 1. The Individual`) of planks
(`### 1.1 Title`) with lettered lists inside, the unnumbered `## Statement of Principles` and
`## Preamble` before the first section, and `## 6. Omissions` after the last.

The proposals in `seed/lprc-test.yml` are invented:

- #1 and #4 reword one sentence of plank 1.5 differently (a conflict).
- #2 adds plank 2.16.
- #3 deletes plank 3.9, so 3.10 to 3.19 renumber.
- #5 inserts a new section 4 before The State, so The State and Omissions renumber (the unnumbered
  Statement and Preamble ahead of section 1 stay outside the sequence).

### Requirements this adds

v1:
- Several documents per set (§4, §15).
- Section-level and per-document amendment thresholds (§15).
- Configurable status vocabulary per instance (`statuses`, §5), including triage (keep / cut /
  hold → carried to the next cycle) and a **report number** separate from the working id.
  The number is report-facing; consideration order follows the chair-set `report_order` (§5),
  not the report number; items it does not list follow by number.
- Status changes record tallies (yes / no / abstain), a ballot reference, and an optional
  rationale (`Recorded`, §7); the app records results, it does not run ballots.
- Minority reports: a declaration (`minority_reports`, §5, §10; seed key `minority_report: { for }`)
  makes a proposal the minority report for the proposal `for`. Once the organization's minimum number
  of signers is met (`min_signers`, §5), exports print it in the separate minority-report section after
  the package, with a pointer from the committee's proposal (§18), except one on its own decision, which
  answers nothing above it (§5). The editor can declare one and its page shows the signers.
- Proposal template per instance (`template`, §5; e.g. Problem / Solution / Benefit / Proviso,
  or Justification / Problems / Notes) plus `origin:` (carried over from an earlier report).
- **Report export** (the Report edition, §18) in the national shape: formatting key, per proposal the
  template sections and marked text, minority reports, and an **Interactions appendix** listing every pair of proposals that conflict,
  make identical changes, touch the same section, or renumber/delete sections another cites.
  Published as editions (§18): Draft, Final, Supplement; publishing freezes the edition in D1.
- **Cross-reference warnings:** when a proposal deletes or renumbers an article, section or
  rule, list every citation of it ("Article 8", "Rule 8 Section 2") in the merged documents
  and in other proposals. Built for the adopted texts (#51, and #201 for a provision whose words change); the
  wording other proposals would add is not read for citations.
- New term offers carrying forward (the control reads **Carry**: unconsidered or held proposals move to the
  next cycle with `origin:` set) as well as close (§19). Carried proposals are rebased onto the new cycle's
  adopted documents with Update (§5); one that comes out `empty` is suggested for closing as "already adopted".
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
  denominator ([Bylaws and Convention Rules](https://lp.org/wp-content/uploads/2026-Indexed-LP-Bylaws-and-Convention-Rules-w-2026-JC-Rules-1.pdf)).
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
  scoring items and the secretary averaging. → §5 `report_order` by hand, with the advisory committee ranking.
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
- **Already covered:** changes after publication go out as supplements (§18 editions, `2027-supplement-1`).
- **Seen and declined (decided 2026-11-13):** cosponsors as a gate on late proposals, and a cutoff after
  which only items already noticed are in order. The engine imposes neither gate. Planned #62 allows the
  recorder to include the reported sponsors and closing time in the circulated notice. Revisit only when
  an organization asks.
- **Formal amendments** remain available (§5). Planned #64 covers recording an alternate seated on an
  external ballot. In-app voting remains v1.1.

v1.1:
- **Floor sequence** view: apply the package in report order and show, after each adoption,
  which later proposals still apply cleanly — what delegates face when an earlier proposal
  passes.
- An in-app ballot that permits alternates must honor the same seat-specific authority and
  single count as the external record (§10, #64).
- **In-app ballots** (through the write broker, §10): the chair opens and closes a ballot on a
  proposal; each signed-in member votes once; the app tallies and records the result with its roll
  call. Every vote is a roll-call vote (the database is readable by the committee, so no secret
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
| **Committee Report** | delegates, members | The committee's recommendations with their reasons, votes and texts, the minority reports, and what was left out |
| **Notice** | the convention call | The package's formal text as §8 describes, with the scope-of-notice note |
| **Composite (optional)** | delegates | Each document as it would read under the illustrated selection |

#### Committee Report

In order:

1. **Front matter** (title, date, cover note, organization, committee, cycle and meeting) and a formatting key.
   The cover note is written when publishing; all of it is frozen into the edition.
2. **The package**, in report order (§5). When it holds both, the passed-first items (§5, §19) come first
   under their status label (e.g. "To ratify") and the rest under "New proposals", each part in report
   order (decided 2026-11-30). The Notice, the interim download and the Reports screen use the same parts.
3. **Minority reports**, in their own section.
4. **Interactions** appendix (§17).
5. **Removed from the report** appendix: each open recommendation a carried placement vote removed (§5),
   with the recommendation decision it removed and that vote (each with its count, roll and corrections)
   and the amendments that left with it. It is frozen with the edition (`cut` in `snapshot_json`). It has
   no wording and is not in the Notice, since a cut item is not noticed.
6. **Not recommended**, the decided proposals the committee left out of the package, and **Held over**, the
   proposals put off (frozen as `declined` and `held`; the Notice has neither). Neither list has wording. An
   edition prints one line for each: number, title, status, the recommended proposal it competed with, date,
   count or manner and reason; or the date it is held until and the reason.

Each proposal in the package shows:

- its computed section tags, cited as the screens cite them (a document after the set's first is named once,
  before its places), its `origin` line if it was carried over ("Proposal 10,
  2024 report", §5) and its "Depends on" line if any, with where each proposal it names stood at publication ("#9
  (recommended)"), frozen with the item, and beside it the line as typed where the two differ (`conditionTyped`;
  the interim record says where each stands at the download);
- what it goes with (§5): the ids, and for one the edition leaves out where it stood at publication (`goesWith`);
- the template sections and proviso;
- three texts: current wording, how it will read if adopted, and the proposed amendment, one set per changed
  paragraph however many edits it has. A sentence added to a paragraph prints with the whole paragraph; only an
  added paragraph, section or rule has the paragraph beside it as "Unchanged context". Where another package item
  changes the section that paragraph is in, it reads "Current wording before it" (or "after it"). The proposed
  amendment shows only the changed sentences, with words struck and inserted on screen and in Word, and the old
  sentence after "−" and the new after "+" in Markdown and plain text. An unfilled blank reads as its label;
- the marked text;
- the committee vote: the recommendation decision as "Recommended 9 yes, 3 no, 1 abstain · date", "without
  objection" or "as amended" (§5);
- which of a blank's options the agreed wording took ("The committee chose 21 of: 14, 21, 30."), since reasons
  written before still ask for the choice;
- the other recommended items that change the same provision ("Also changes this section: #M.", or, where the item
  changes more than one place, "Also changed by: #M at Art. III §2; #K at Policy 2.2.", frozen with the item as
  `also`), its declared competing versions apart in an edition. The section of a paragraph quoted beside an added
  one counts. Each block of wording is headed with its places ("Bylaws · Art. III §2", the document's short title;
  its full title alone when the place cannot be told), and "Also changes this section: #M." sits under the heading
  of the block it is about. A line no block can take stays whole with the item;
- a pointer to its minority report if any, with who signed it.

Each proposal is shown against the current text alone, with a standing note that it does not account for
other proposals. On the Reports screen each change is instead a redline against the current text, and a
proposal on an earlier text keeps its current and proposed passages. A recommendation already in the adopted
text is left out of the package, and a decision restated on a newer text prints its change once, as it reads
now (§5). Unconsidered and held proposals are identified at New term (§19).

**A minority report** is the views of its named signers who do not concur and **not a report of the
committee** (a committee report holds only what the committee agreed, RONR 51:2). It opens "The undersigned,
a minority of the committee…" (51:66), with its signers one to a line and what each wants to add or does not
agree with beside their name.
The committee's own report is never called "the majority report" (51:64). On the Reports screen a minority
report also shows its own result and count, and its wording as a redline.

#### Notice

Each proposal opens with **the amendment stated formally**, one sentence of the kind RONR gives: "To amend
Article IV, Section 2, by striking out 'March' and inserting 'April' after the words 'second Tuesday in'"
(57:14). The current and proposed texts and the redline sit beneath it as parallel columns, which RONR accepts
only when that exact statement is set out above them. The Notice must fairly inform members of the changes
contemplated (57:14).

- The redline shows the item's changed passages with their headings, not the whole document (unchanged text
  between them opens on request).
- The printed live Notice shows each change once (2026-12-25): the statement, then the redline, without the
  current and proposed columns or the rows counting unchanged sections.

Each statement is generated from the edit, and names one occurrence:

- Insert, add, strike out, and strike out and insert are used for a single run of words (12:8, 12:26, 12:46,
  12:56), with the place named when the words are ambiguous.
- When no words locate the change within its section, as in identical sentences, the sentence is also numbered
  within it ("in the second sentence").
- A whole sentence quoted for striking out, or as the one an insertion follows, is numbered when it repeats
  ("the third sentence"). Words or sentences that occur once get no number.
- Anything else is struck out and inserted as whole sentences (12:47). Paragraph forms and "substitute" are
  not generated (Provisional).

An amendment in the package with its parent also carries the parent's change (§5), so the two statements
overlap; each is accurate against the current text.

#### Composite

Clean text in paragraphs, with the proposals that changed each beside it (after it, "(#J)", in a file), and
"Unofficial full text as amended — not adopted text" on every
page.

- **Name.** On the live Reports screen it is the **Full text as amended (unofficial)** tab ("Each document in
  full, as it would read if every recommended change is adopted. For reading only: the Notice is what members
  vote on."). A published edition names it the same way (its button, the publish dialog and the omission line);
  the stored key and the download file names keep "composite".
- **Selection.** The tab is always offered and defaults to the recommended package. The chair's illustration
  from Combined replaces that default for the screen only: publishing freezes a selection only when the
  publisher chooses to use the illustration (decided 2026-12-06, #123).
- **Conflicts.** No Composite is produced while that selection has a hard conflict. The tab then opens to the
  reason, the proposals involved and the two ways out: choose an illustration in Combined, or publish without
  a Composite.
- **Alternatives.** Where recommendations are alternatives, the publisher may choose an illustration and print
  those choices in its header, or omit the Composite. This never removes recommendations from the Report or
  Notice.

#### Votes and rationales in the frozen record

Freeze working IDs, report labels, priority tiers, placement and appendix inputs along with the package. Prior
editions must render from their own records.

- **Rationales.** A report rationale accepted after the vote (#65) is frozen in the proposal's body, and the
  proposal carries `rationales` naming who accepted each and when. A later correction reaches only a later
  edition, and a pending one reaches none.
- **Placement.** Votes about placement are labelled separately from the recommendation vote. Each frozen
  proposal carries its `placementHistory`, and `placement: "reserve"` when it is on the if-time-permits list
  (absent means the main report; a cut item is never in a package).
- **The `cut` list** names each removed item with its standing decision, the vote that removed it and the
  amendments that left with it, by id and title. The edition comparison reports each entry that is new or
  changed, and a Supplement shows only those.
- **Corrected counts.** An edition uses the effective, corrected count as of publication. A correction is nested
  in the `statusHistory` it corrects, so an edition published before it keeps the count it published and the
  next lists the item as "decision record changed".
- **Printing a corrected vote.** The report, its download and the appendix print each vote from that frozen
  record:
  1. the count that stands leads, marked "count corrected, first recorded 7 yes, 2 no, 0 abstain" when a
     correction changed it;
  2. the roll call as corrected and as first recorded;
  3. each correction from the count it replaced to the count it made ("kept the count" for a roll-only change),
     with the roll votes it changed, or that it added or dropped the roll call, the last marked "this count
     stands".
- **Placement votes and the decision they target.** The carried placement vote that applies is a line of its own
  under the decision, starting with what it says and its own count ("Only if there is time · carried, 7 yes, 1
  no, 0 abstain · 30 Dec 2026"), then the motion. Any other carried one says that it was replaced by a later placement vote, or targeted a reconsidered or
  earlier decision (named by date and count, and printed with the report) and no longer applies. A vote that
  did not carry names only its target when that is not the standing decision.
- **`redacted` editions** carry no rolls or names, so only counts print; a vote recorded only as a roll keeps
  the roll's own count.

### Editions

Non-technical readers track **named, dated editions**, never version numbers or commits.

One edition = Report + Notice, with an optional Composite, from the same frozen state (decided 2026-11-14).

#### Names, years and circulation

- **Names per cycle:** `Draft 1`, `Draft 2`, … then `Final` (once), then `Supplement 1`, `2`, … for corrections
  after Final. The app suggests the next name; the slug is the cycle's slug (§11) and the name:
  `2027-draft-1`, `2027-final`, `2027-supplement-1`.
- **An edition belongs to its year**, and the slug is the only place that says which. The next name, the one
  Final, a supplement's Final and preceding edition, the automatic changelog and `latest` look only at editions
  of the same year, so a new year starts at Draft 1 and nothing in it is built from an old edition.
- **Circulation (#13).** A town-hall Draft gives readers the approved package as it stood on that date. Include the
  committee’s feedback route in the front matter. A later edition identifies what changed.
- **Supplements.** A late addition after Final can be downloaded and printed as a stand-alone supplement with
  its edition, item ID, rationale, decision and markup visible in grayscale. Link it to the frozen Final and
  keep a complete current package available. A supplement lists as removed each recommendation of the preceding
  edition that is no longer in the package, also one it now prints as a minority report.
- **Delivery.** The recipient can use the edition link at the instance’s normal visibility or receive the
  exported document through the committee’s existing distribution channel.

#### Including or omitting the Composite

Separately recommended alternatives or overlapping changes may prevent a single Composite without preventing a
valid Report or Notice. The publisher chooses whether to include it. If omitted, the edition preserves and
displays the reason (for example, conflicting recommendations or unresolved alternative choices), and no download
is offered for the omitted file. Omission never waives Report and Notice validation or committed-text
requirements. Inclusion or omission is fixed at publication; later changes require a new edition.

#### Publish

**Publish** is the chair's, after a confirmation; the publisher's name comes from their sign-in (§10).

**What it freezes**, into the D1 `editions` table (`designation` draft, final or supplement):

- name, date, published_by and notes;
- the package and its order;
- whether the Composite is included or its omission reason, and any illustrative alternative choices for an
  included Composite;
- each proposal's current revision and each document's SHA;
- a frozen copy of every other publication input: each package proposal's body sections and its status record at
  publish time (status, date, recorder, tally, roll call, ballot).

Rendering reads these frozen copies, never live proposals, so an edition never changes even if proposals are
later edited or rebased.

**What it refuses:**

- while any package proposal or included minority report is behind (§5, committed text only);
- while a package item's standing decision wording cannot be verified;
- while an included top-level recommendation or minority report lacks a required report heading. Run
  `publicationFieldProblems` against the same proposal revisions and configuration that the Worker freezes,
  resolving accepted rationales from the same snapshot, and include the affected proposal IDs and headings in
  the refusal;
- an edition a restore would refuse (422 `publication-problems`).

**The publish dialog** re-reads the record before it opens and can show the report as it will be published. If
the record changes while it is open, or the day does (a hold ends, the meeting's date passes) and what would be
published with it, the dialog says so beside its buttons with what changed and **Use the refreshed list**.
**Confirm publication** stays off until that is pressed, even if the record is put back. A refusal that finds the
record moved on and this edition as reviewed is sent once more by the dialog, so one press
  publishes; any other refusal brings its notice into view with the focus on it. A change that leaves the edition as
  reviewed needs only Confirm publication, and never both. A refusal because only the day had
moved on says that the day changed.

**The publisher's day.** The request carries it as `today`: the Worker's day, the day before or the day after,
else 400 `bad-date`; absent means the Worker's. It settles what is still held over and whether the meeting is
ahead, and the dialog renews it when the record is reviewed again.

#### Frozen record and output

- **Frozen record.** The edition format is version 2, and a reader refuses any other. It holds the package order,
  Composite selection or omission, proposal revisions and formal histories, the organization, body, cycle,
  document titles and numbering, the packet's display date, and a SHA-keyed `baseTexts` map containing only the
  adopted and historical text referenced by the packet. Restore verifies each SHA against the saved text. The
  row's server publication timestamp controls chronology. When historical text is unavailable, the reader says
  so.
- **Decision inputs** include each decision's `bound_rev` and blank data (§5), even when a later approved
  amendment means the report's current wording differs from the wording of an earlier vote. Publication and cycle
  archives retain the material those decisions reference.
- **Redaction.** Placement votes and corrections extend the same frozen record and visibility projection
  (`redacted` strips their recorders and rolls); accepted rationales are frozen the same way (`redacted` strips
  the acceptor). The closing lists (`declined`, `held`) and the `meeting` are optional and hold only ids,
  titles, status labels, dates, counts, reasons (the notes, free prose) and the meeting's name, so `redacted`
  keeps them. A malformed one is left out of a read
  and refused in a restore.
- **Frozen output (`GET /api/editions/<set>/<slug>`):** the Worker serves the frozen edition JSON from
  `editions.snapshot_json` under the same visibility, `redacted` name-stripping and edge-cache rules as
  `GET /api/snapshot` (§7). The Report, Notice and any included Composite render in-app from that frozen edition,
  with a print stylesheet for browser print-to-PDF and Markdown / plain-text / Word (.docx) downloads built from
  the same frozen text.
- **Backups.** Editions are included in the portable Admin export archives (§11), so the record does not depend on
  one Cloudflare account surviving.

#### What an edition prints

- The page heading carries its cycle ("Report 2028: Draft 1"), and does not repeat one its title already
  contains.
- The cover note (`notes`) prints after the "Committee Report" heading and masthead.
- Publishing freezes the upcoming meeting (`meeting`, from the set's `convention`), and the masthead names it
  ("for the Annual Members' Meeting, 20 Mar 2027").
- A package item without a report number is numbered by its place in the frozen package order ("1. #J — Title");
  minority reports and the closing lists are not numbered.
- An edition prints no note of a recommendation's decision; the reason beside a proposal not recommended or held
  over is that decision's or hold's note.
- An earlier decision's wording is printed again only where it differs from what the item prints: the passages
  that differ, or all of them when the item has since gained one. Heading numbers the package assigns are no
  difference.
- A decision reopened and recorded again with the same result, count, manner and date prints once, as the one
  that stands, unless a placement vote was taken on the first.
- A decision line names its recorder as one ("recorded by Dev Anand"), and no one where names are hidden. A
  status reads as its label at publication (`statusLabels`).
- A file made after the edition's year has closed starts with "This is an edition of the committee's 2027
  report. It does not say what was adopted."; the edition does not hold it.
- On screen every proposal an edition names links to its page.
- A reconsidered decision prints as its one-line record only (status, count, date, who, "Reconsidered
  decision"),
  with no wording: the standing decision prints the wording.
- Dates in editions and in the Word report read as on screen ("18 Nov 2026").
- A passage that only adds text reads "New: nothing is replaced." in place of current wording, and an illustrated
  full text is introduced by "Applied in the full text as amended: #…".
- Editions leave document front matter and the document's own title line out of the full text as amended.
- **Every PDF page** has the edition's name at the top, with "DRAFT — not for adoption" on a Draft, and a
  footer: "<organization> · <body> Report <cycle> · <edition> · <date>", then " · for the <meeting>, <date>"
  when an upcoming meeting was frozen, and "page x of y".

#### Interim record

- **Interim record.** The record of everything approved so far, available to any member at any time from the
  Reports screen (once this year's Final is published, only the full record). It is built in the browser (no
  publishing step) from the record read again at the press; when that read fails the page says so and makes no
  file. A member keeps the file; nothing about the committee's work then depends on the
  system staying up or staying honest. The Reports screen says beside both buttons which of the two holds the
  comments.
- **The report alone** is the primary download, since most members only want to read it: a `.docx` titled "Interim
  report". It is `report.md` without its comments, since a Word file gets passed on, with real headings, bullets
  and monospace passages; Word does not render Markdown.
- **The full record** is a zip:
  - `report.md` (and a print view to PDF), in this order:
    1. a header that says it is **interim and unofficial**, names the moment and the snapshot's age, and says
       which names come from a verified sign-in (§10), then, when there is one, a list of any proposal that was
       behind (and shown rebased); an amendment whose wording its parent already holds is listed apart, as "#M
       already has this wording";
    2. the **approved package** (effective placement under §5, in report order), each with its id, title, status,
       the vote with its roll call and tally, who recorded it and when, the full text of its change against the
       current text, its justification, its comments, and a pointer to any minority report; after its
       decision, any amendment to it still to decide ("An amendment is not yet decided: #H.a1."), except in a closing
       report;
    3. the minority reports in their own section, each with its signers and their reservations, then those still
       waiting for signers;
    4. the proposals held over, each with its comments;
    5. every other proposal and amendment briefly, with its status, so nothing is silently omitted. A proposal the
       committee did not recommend also gives its result and count there, and the reason when one is recorded.
       Each has its comments under it. A hold-over the committee got past before deciding is said, here and on a
       package item, and an amendment folded into its proposal reads "taken into #T".

    Comments are those the reader is served (§9, §20): never a committee-only reply, and a withdrawn one's words
    only on a private instance.
  - `snapshot.json`: the exact data the report was made from.
  - `manifest.json`: when it was made, the instance, the snapshot `revision`, and for every proposal its number,
    id and current revision, plus the SHA-256 of every other file in the zip. Each revision can be looked up in
    the instance by anyone with access, and a portable Admin export (§11) holds the same history, so the record
    can be checked against the database, not just against this tool.
- **What it does not claim.** It is a record of what the system showed, not a signed document. An edition freezes
  its inputs, but neither a frozen row nor hashes stored alongside the files prevent a privileged operator from
  replacing them. Independently retained copies provide a comparison point; interim manifests must agree about
  revisions they share.

#### Report history

- **Report history** (`#/<set>/reports`, under the heading "Published editions") lists the current year's editions
  newest first, each with its designation, name and date. An edition's own page gives its publisher, notes, print
  and downloads, a permanent link, and an automatic plain-English changelog against the previous edition of its
  year, naming each item by its letter and title: proposals added to or dropped from the package, status changes,
  a changed "Depends on" line (the lines are compared as typed, so where a proposal it names now stands is no
  change to the item, though the publish dialog lists it: "its Depends on line now reads …"), a change of what it goes
  with (the ids alone are compared), items newly held
  over or not recommended, ones that left either list or were held over to a new date, "#4.2 revised" (text
  changed), renumbered (report number changed), front matter edited. An older edition's page says “A later edition
  exists” with a link.
- **Compare** shows a redline between any two editions, per proposal and for the whole report.
- **`latest`** resolves to the newest edition of the current year; with none it says so and links to Reports.
- **Previous years** lists the editions of every other year under its year, newest first (one whose slug names no
  year is under "Earlier"). Such an edition opens, on screen, on paper and in a comparison, with a notice that it
  is an edition of the committee's report of that year and not what was adopted, with a link to the text in force.
  The notice is worked out from the live record; it is never in the frozen edition; a file made then starts with
  a line that says so.
- While nothing is recommended, Reports links to the edition last published, with its year when that is an earlier
  one.
- **Proposal pages** show "Revised <date>" and a history of its revisions (date and member name from the revision
  log, attested at write time, §10), independent of editions.

### End-user documentation

- **Task pages.** `docs/help/` in the engine holds one page per screen (Proposals, a proposal, the editor, the
  text, Combined, Reports, Admin; the picker, People and unknown routes open Proposals), written for non-technical
  members. They cover viewing, signing in, proposing, amending, commenting, recording outcomes, publishing, the
  interim record, managing the committee's list, instance setup (§15) and starting a new term. Each screen's "?"
  opens its page; the editor has its own. The pages lead with what the interface cannot show; a proposal's page
  also gives the usual order of its actions.
- **What the record keeps and who reads it** (TP-01 to TP-03) is stated on the pages:
  - names outlast a roster removal;
  - a posted comment stays, and removing a person recalls no copy already made;
  - the next committee reads this one's working record, and whole-site backups hold it;
  - a roll call names each voter, and the recorder, not the voter, enters it (a committee that does not publish
    named votes records a count);
  - on `redacted` a name typed into prose stays visible (the editor and comment form say this too).
- **Publishing help** is `docs/publishing.md`. It explains a clean package with all outputs, alternatives
  illustrated by a printed choice or left without a Composite, and overlapping recommendations published
  separately without a Composite. It states that the illustration is not a committee decision, that
  omitted-output reasons stay with the edition, and that all other validation remains.
- **Help renders in the app** (decided 2026-11-14): the "?" opens that screen's page inside the app, through the
  one Markdown component (no raw HTML, §10). A member is never sent to GitHub to read help. Every Help sheet also
  has a "First steps" button that shows `docs/help/first-steps.md` (for someone new to the site, and for the chair
  or admin who runs it) in the same sheet, with a way back. The sheet names the page it shows (“Help for:”, the
  text by its tab's name) and links to every other task page, which opens in the same sheet and is read from its
  top; closing starts over at the screen's page.
- **Every task page says where the task happens** (decided 2026-11-14): what is done in the app, and what happens
  out of band, in the committee's meetings (debate, the vote itself, rulings), with the app only recording the
  result.
- **Help is available but should not be needed to operate the interface** (decided 2026-11-19; #14). Each screen,
  control, disabled state and stage explains itself in place: by its name, its state and its tooltip, not by a
  standing line (below). The "?" pages stay on every screen for what the
  interface cannot show: the meeting and convention boundary above, scope-of-notice limits and publishing choices.
- **Standing hints are kept to a short list** (decided 2026-12-31, replacing the rule of 2026-12-25, which let too
  many lines stand). A line of plain explanation stays on a screen only when it warns what the action cannot undo,
  freezes or removes, says who will read what is typed or downloaded, parts Suggest wording from Amend in the menu
  on selected words (§9), or is the one line on the text saying that a click on a paragraph or a selection begins a
  change. Each such line is listed in `app/src/hints.json` with its kind, and `hints.test.ts` fails on
  one that is not listed. What a thing is, how a control is used and how two controls differ are said by the
  control's `title` and on that screen's "?" page. The app draws every `title` as its own tooltip (`src/tooltip.ts`):
  at once on keyboard focus and on a tapped field, after a short wait under the pointer. A button on a phone shows
  none, so the "?" page always says it too. A line that reports where things stand (an error, a result, a count, why
  a control is off) is not a hint and is not listed.
- **No videos** (decided 2026-12-10, #16): the screens still change, the "?" pages and the `/demo/` sample cover the
  need, and the Playwright suites are the end-to-end tests.

## 19. After the convention: a new term

The formal act happens at the convention, outside the app, and by the time the minutes are
published the committee has disbanded and a new one is forming. The organization already
produces the authoritative result, the amended text its secretary publishes, and the app adds no
authority to it. So there is no reconciliation, no certification and no minutes import. §11 gives
the whole order of New term; the three steps that touch text and proposals are below.

**Text adopted during the year.** Admin, "Adopted text changed", runs step 1's import alone, after a
backup: nothing closes, no role changes, and each proposal whose change still fits is brought onto the new text
at once by Update all (§5), without a press. A run that meets the limit on writes waits and goes on by itself.

- A finished import leaves the step ready for another, with no "This document did not change" choice.
- While this form is open, a backup it shares with New term does not open New term's own import boxes until the
  admin asks for them there.
- After an import here the page lists what became of each proposal. After New term's import, which updates
  nothing, it says under that document how many open proposals are marked "Earlier text" and how many "No longer
  fits", with a link there, and how many Update all would bring along where that is fewer.
- The list of passages that would change starts open, so the difference is not confirmed unseen.

1. **Import the official text.** The admin imports the published amended document as the new
   adopted text of each document, with the same import and word-count check as at setup (§4, §15).
   - **What is stored.** The Worker writes it to the `documents` table in one atomic transaction, with the
     adoption (when and by whom) in the document's front matter `adopted:`; the previous text stays in
     `base_texts`, and the redline against it is the history. One person does this as one recorded Admin
     action; there is no certifier role and no second approval.
   - **Nothing adopted.** If the convention adopted nothing, the admin confirms that and the adopted text stays.
   - **When and by whom.** The box opens filled from Committee settings' convention only when that is dated
     today or earlier. The import waits until it says something, and the step says "Say when and by whom this
     text was adopted." when that is all that is missing. Under "Adopted text changed" the box opens with the
     line the stored text carries.
   - **Before it is sent,** the step lists the passages it would change (the stored wording struck, the pasted
     wording added) beside the word counts. A line that only became a heading, or a heading that only gained its
     number, is listed as that and not as changed wording.
   - **Afterwards** the Text page shows the document's `adopted:` line under its title and offers the stored
     text as a Markdown download, so the adopted text can be handed to members. **What changed** (§8) shows the
     passages the import changed; only the latest change of a document is shown, and the snapshot says when
     there is one (`changed`). The import's result counts what it did: “3 open proposals restated, 1 no longer
     fits. 2 comments and 1 suggestion were on wording that changed.” Comments and suggestions are counted only
     for someone with a role in the set.
   - **Restore point.** A backup downloaded from the Backup section on the same page counts as this term's
     restore point while the record has not changed since. Each step says its own result or refusal at that step.
2. **Outcomes.** Closing the cycle notes, per proposal, what became of it: a preset phrase ("Not reached",
   "Adopted as recommended", "Adopted with changes", "Already in the published text", "Failed") or the admin's
   own words (at most 500 characters), as the note on its `cycle-closed` event.
   - **An outcome is never a status** (decided 2026-11-30): the committee's decision, its placement (main report,
     if time permits, removed), the published order and the working id stay exactly as recorded, so a whole
     report that went unheard is closed "Not reached" row by row without touching what the committee voted. The
     minutes remain the record of what happened on the floor.
   - **The close list** groups the rows as the handover does: recommended, if time permits, removed from the
     report (with the recorded reason), not recommended, held or undecided, minority reports (a signed one on
     another decision: printed with the report, no outcome asked), amendments. An amendment whose wording its
     parent took in opens with the note "Its wording was taken into #W." A row that opens on Carry because of
     its status says so. A row the admin has not touched follows the record when the text is imported. The
     confirmation names what is carried and, once, the rows with no outcome. While the cycle cannot be closed,
     the step says what is missing (the new cycle's name first).
   - **Mark every recommended proposal: Adopted as recommended** marks only those whose recommended wording is in
     the adopted text (each passage written stands there, a new section's added number aside, and each passage
     only struck is gone). The step names the rest ("The adopted text differs from what was recommended: #A, …")
     and leaves them to the admin. Where the recommended wording cannot be read (or the text it was restated on
     was not kept), nothing was compared: the row is left unmarked and named apart ("The recommended wording of
     #A cannot be read here; check it against the published text.").
   - **Dates.** Every recorded date the close writes (the `recorded_date` of its status events) is the
     instance's day (§5, Dates), sent with the request (today's Worker day when absent; the day before and the day after
     are also taken, anything else is 400 `bad-date`), except that a first passage is dated by the convention
     that passed it (below). The closing report's held-over list is read by that day. Row timestamps
     (`created_at`) stay the Worker's instant.

   **How a closed proposal reads afterwards:**
   - Its page says in one line how it ended: "Closed with the <cycle> cycle: <note>.", or "… No outcome was
     recorded at the close." A note with a colon of its own follows a full stop: "Closed with the 2027 cycle.
     Adopted with changes: …" (adding that its wording is already in the adopted text when it is). A folded
     amendment says "Folded into #G, which ended: <the parent's outcome>"; one taken into its parent, "its
     wording was taken into #W, which ended: …".
   - Its chip is its outcome ("Failed", "No outcome recorded") and the committee's decision a plain line beside
     it; one never decided and without a note has no chip. The list of a closed cycle is headed with its outcomes
     counted.
   - For one the close closed, it also links the proposal it was carried forward as.
   - It shows the wording its decision was taken on, or that wording as an Update restated it on a newer text,
     where that text is kept.
   - Where the note is "Adopted as recommended" and the adopted text differs from the recommended wording, the
     page and the list say so; the note stays in History and a correction may follow it. After the close an
     instance admin may add or correct an outcome (`POST /api/admin/outcome {set, number, event, note, date?}`),
     guarded by the close or the latest outcome it was read against (`409 stale-correction`; `409 not-closed`
     for a proposal no cycle closed). It is an `outcome` event naming the close; the latest one is shown and
     every earlier note stays in History ("Outcome recorded by Marta Reyes, 3 Jan 2028: was no outcome
     recorded.", or "corrected" where there was one). Where the outcome says it was adopted, or already in the
     text, and the adopted text does not hold that wording, both are shown: "The committee recommended" ("The
     proposal said" for one it did not recommend) and "The adopted text says now". Nothing says who wrote the
     later words, and nothing is compared when the restated text was not kept.
   - No finished proposal (closed, folded, withdrawn or decided against) is called out of date.
   - The closed cycle's list keeps each proposal under the place it was written for, shows the note, and has no
     tick boxes. **See it in the text today** (in place of **Read in context**) opens Text at its passage.
   - Comments stay open; one written after the close is marked "added after the close".
   - Wherever a person reads a carried-forward note or origin (history, origin line, editions, the interim
     record, the cycle archive) the proposal is named by its letter; the stored string keeps its number.
3. **Carry forward.** Before closing, the list shows each proposal against the imported text (§5, behind): one
   adopted as written comes out "already in" and is suggested for closing; one adopted with floor changes, or
   colliding with something else that passed, shows as a conflict; the rest "will need Update".
   - **What is suggested.** A top-level proposal the committee never decided (its status is not a `decided` one),
     or whose status carries forward (`carry_forward`), is suggested for carrying unless its change is already in
     the text. A no-change minority report is suggested for closing.
   - **What may be carried.** Any top-level one, except a no-change minority report (refused
     `409 no-change-report`). An amendment never (its wording is relative to an old revision of its parent).
   - **What the carried proposal is.** A **new** proposal of the new cycle, with the next number and working
     letter, the original proposer, the set's default status and a first revision (`reason: 'seed'`, edited by the
     admin) that copies the old current wording as it is, on the base it was written on, without its old report
     number or alternatives. Its `origin` reads "Carried forward from #N (id), <cycle>[, report R][, passed-first
     <cycle>][: outcome]", then, for one held over when the year closed, "Held over with the reason “…”", and the old
     proposal's close note names the new number. After the close the admin's page brings the carried copies onto
     the new text at once.
   - **Its Depends on line** (§5 Condition) is copied with each `#<id>` of a proposal carried at the same close
     changed to the copy's id. Any other `#<id>` stays as typed and still names the closed cycle's proposal, and an
     unfiled idea's line is not touched: it is its author's to edit. A renumbered line may pass 200 characters,
     and its author then shortens it at their next edit.
   - **What it goes with** (§5): those of a group that are carried at the same close go together again, in a group of
     their own. One carried without the others goes with nothing, and the closed ones keep theirs.
   - **Why a new one.** The old proposal is closed, so each decision stays bound to the wording it decided; the new
     one is brought onto the new text with Update (§5) like any proposal that is behind.

   Editions stay with the year they were published in (§18, Editions).

**What the import means.** The imported text is the text in force as the organization published
it. Two cases need a person's judgement, and the app models neither:

- **Two-convention rules** (LPO Art. XVIII). An item passed once is not yet in the published text.
  - It belongs in the succeeding committee's report, not a separate track, in a part of its own before the new
    recommendations (§18): it changes the same text, so Combined, conflicts and renumbering see it with them, but
    the vote on it is a second passage of wording already passed, so its wording is locked (§5, passed first).
  - It is carried forward as "Passed first", in a status the admin picks from the set's decided package statuses
    (`ratify` when the set has it), with `passed-first <cycle>` in its origin. It is recorded by the admin as one status
    event dated the closing cycle's convention ("Passed first at <convention>"). When Committee settings name no
    convention on or before the admin's day, the event takes that day and reads "Passed first in <cycle>".
  - The choice is on the rows when "Some of these passed the first of two votes" is ticked; it starts ticked when
    the set has a `ratify` status.
  - Carried as "Passed first" a second time, it keeps the date, note and cycle of its first passage.
- **Delayed effect** (a proviso, or LPO Art. XV's four-year delay). The secretary's published
  text decides whether the change appears yet; if it does not, the proposal is carried forward
  with a note of its effective date.

Given up, knowingly: floor changes traced inside the tool, and a two-person check on the adopted
text (§20).

## 20. Threat model

This is the **durable security and privacy design contract**. Read it when developing or auditing LibreCanon.
Requirements below are not claims that controls are implemented or deployed. §5, §7, §10, §11, §15, §18 and
§19 define the detailed behavior; GitHub Issues track implementation progress.

**What the source reviews covered.** They covered the checked-in controls. Live Access coverage, account
ownership, credential scopes and expiry, MFA, deployed bindings, and independently retained backups require
operator verification.

- **2026-11-19:** the repository's Worker, schema, browser and deployment workflow.
- **2026-11-29:** confirmed that the set's chair can publish a frozen edition (§18) and record agreed wording
  on any eligible item in the set (§5). Proposal history displays the wording bound to a decision when the
  revision and its source text are available. New term (§19, #15) includes document import, cycle close, a
  private admin archive and a role reset that commits to D1 before updating Access.
- **2026-12-25, in part:** the updater, the setup command, the health check and the release workflows.
  Confirmed the waits, the per-file SHA-256 check, the rollback, and that the updater's token is a secret of
  the updater alone.

**Dated reports.** The files under `threat-model/` are historical, local-only analysis, not the current
contract or a release approval.

- `threat-model/2026-11-11-deep-web-2/report.md` is the last report from before the D1 pivot (the GitHub
  broker). It is partial, and its selected STRIDE per element and LINDDUN PRO methods did not run.
- `threat-model/2026-12-09-quick-agentic-ai/` analyzes the planned assistant connection from its design,
  before any code (MAESTRO and PHANTOM-B). It is partial, and nothing in it is rated or tested.
- `threat-model/2026-12-25-change/` is the latest dated run: a change review of the commits from 2026-12-07 to
  2026-12-25 against `threat-model/2026-12-06-change/`. It is partial (it did not read the proposal,
  suggestion, voting or backup code changed in that range), and nothing in it is rated or tested.

**Pre-release status (for reviewers).** The following guidance assumes no instance holds real data or supports
committee business. Operators must confirm both conditions for it to apply. Edit `schema.sql`, backup and
config formats in place; do not report missing migrations, compatibility with archives exported before a
change (but a backup made by v0.11.0 or later must restore, §15 Format versions), reads that tolerate a table or column an older
database lacks, or grandfathering of already-stored configs. Applying a schema change to the sandbox database is an operator step tracked outside this change.
Report anything that would still be wrong on a fresh database created from the current `schema.sql`.

### Scope, assets and authority

- **Assets:** adopted text; proposals and their revision-bound decisions; attribution, roles and membership;
  frozen editions and portable archives; unpublished committee work; personal data; credentials; and enough
  read/write availability to conduct committee business.
- **Actors:** anonymous viewers; signed-in nonmembers and removed members; commenters, members, chairs and
  instance admins; Cloudflare operators; engine maintainers and release publishers; outsiders and compromised
  accounts. Cloudflare and the member's email provider are trusted dependencies, not authorities on committee
  decisions. Engine-repository access alone grants no D1 role. Authority to change code that an instance
  deploys, its workflow, or its deployment credential reaches that instance.
- **Authority:** LibreCanon records business conducted outside it. A verified recorder is not proof of a vote,
  quorum, consent, eligibility or adoption. The organization's published text, not a composite or recorded
  status, establishes the adopted text (§19).
- **Modes:** one access model — Cloudflare Access sign-in plus D1 role lookup (§10). There is no token mode
  and no direct member path around the Worker. Sets separate writes, not readers, admins or budgets. Different
  private audiences need separate instances (§15); separate instances in one Cloudflare account still share
  its operator and the blast radius of the account-wide worker token (§15).
- **Input trust:** all D1-stored strings, configuration values and imported documents remain data, never
  executable instructions. Valid syntax or Worker attribution does not make their text safe to render,
  interpolate into commands, or use as paths.
- **A PDF chosen for set-up (#224).** An admin or a founding chair opens a file that someone else may have made. pdf.js reads it in
  the browser, in a worker that is ended after each file and whose policy, `default-src 'none'` (§10), reaches no network: a
  file that got the better of pdf.js could call neither this site's API nor another site. pdf.js runs without its font
  loading, XFA and WebAssembly, and under the caps of §15. What it returns is untrusted text: it is drawn as plain text in the
  review, and stored only through `import-set` and its checks. The file never leaves the browser.
- **Machine review (#70).** This is an optional, off-by-default review (decisions of 2026-11-29). The Worker
  sends proposal wording to a language-model endpoint, and the reply is shown to the committee as advice. It
  adds three things to this model:
  - *Assets:* the provider's API key, which is spend authority on someone's account, and the provider bill.
  - *Actors:* the **review provider**. It receives committee text, may keep it under its own terms, and
    returns untrusted text. It is a recipient chosen by the operator, not a trusted dependency like
    Cloudflare.
  - *Flow:* browser → Worker (`POST /api/review`, or `waitUntil` after a filed draft save; admin
    `POST /api/admin/review-test`) → D1 read → provider → D1 `reviews` → `GET /api/review` → browser.

  The endpoint address (`REVIEW_BASE_URL`) and the key (`REVIEW_API_KEY`) are Cloudflare settings and are
  never stored in D1. Pointing committee text at a third party therefore needs Cloudflare-account access, the
  same authority that already reaches every secret (Tampering). An app admin only turns review on or off,
  after confirming the host by name. A stolen admin mailbox can still export the archive once (§7), but it
  cannot redirect future reviews. What is new is an automatic, continuing flow of committee text to a third
  party, which outlives the people who set it up until someone turns it off.
- **Assistant connection (planned, not built; decisions of 2026-12-09).** A member may connect the AI client
  they already use to the instance. It is offered only when setup answered yes (the default is no); there is
  no in-app switch. It adds three things to this model:
  - *Assets:* the OAuth grant the member's AI client holds, and wording held for a member (`prepared_drafts`).
  - *Actors:* the **member's AI client** and the model behind it. The member chooses it; neither the operator
    nor the engine does. It receives everything the member can read, may keep it under its own terms, and
    returns untrusted text. Its cost, retention, memory and other connectors are the member's affair and
    outside this contract.
  - *Flow:* AI client → Access (Managed OAuth, the usual emailed code) → Worker (`POST /mcp`) → the caller's
    redacted snapshot → AI client; and AI client → Worker → D1 `prepared_drafts` → member's browser
    (`GET /api/prepared`) → editor → the existing write route.

  The assistant reads and prepares; it never posts. Text returned to it (proposals, rationales, comments,
  imported documents) was written by other people and can carry instructions aimed at the model. No code can
  stop a model following them, so the contract bounds the effect instead: nothing the assistant produces
  reaches the record until the member loads it and sends it as their own. What is new is that member-readable
  text, including a private instance's unpublished work, flows to a third party each member picks for
  themselves.

### Trust boundaries and invariants

Rows that name a heading have the rest of their invariant under that heading, below the table; it binds
equally.

| Crossing | Required invariant |
|---|---|
| Browser → Access → Worker → D1 | Validate the token independently of edge routing, then D1 membership and operation-specific authority; a valid sign-in alone grants no write. Missing configuration or failed validation refuses access. Exceptions: *Routes open without membership*. |
| Caller → API operation → D1 transaction | Bind the request to the configured instance, set, proposal number, allowed documents, actual base SHAs and current lock state. Never accept arbitrary operations. Browser controls are not authorization. D1 changes for a write commit atomically. Access-policy updates are separate external operations (§10); a stale `expectedRev` aborts with `409` and keeps the member's draft. |
| D1 members ↔ Access policy | The members tables govern authority (an admin restore replaces them and leaves the policy as it was, §7). Preserve §10's add/remove ordering, guarded tidy, explicit partial failures, the lease that serializes policy edits and the out-of-step marker (no address or fingerprint in it; #77); private snapshot and API reads require current membership and answer `private, no-store`. Passage-idea reads additionally require a current role in the requested set, even when the instance is public or redacted. |
| D1 records → snapshot → browser | Provenance comes from role-checked Worker writes (after an admin restore, from the archive the admin vouched for); safe rendering applies afterwards. Snapshot, live view, print and export must not disagree about trust or decision meaning. |
| D1 records → stored snapshot (#97) | The stored body is the full private record in the same database as its sources. It is served only after the same gate as an assembly, redacted with the allowlist for `redacted`, only while its revision, visibility and engine match, and never copied anywhere else: not into the archive, a log line or a shared cache (the open edge cache holds only the response already allowed). A restore empties it. A write never depends on it, and a write of unknown outcome is never repeated to get around it (§7). |
| Backup file → admin restore | Validate schema, row shapes the readers rely on, hashes, foreign keys and the §5 derivations before writing any live row, over private staging (§7 lists them). Event kinds, revision reasons and log actions are held to the engine's lists here and by the writers alone, not by the tables; an absent column that may be null is read as null and then checked as any other; refuse an archive that does not leave the **caller** an admin (no self-lockout); replace state atomically, guarded by the caller still being an admin and by `data_version` unchanged. Every gain of rights is confirmed by name first (§7). The archive carries no signature: provenance after a restore is what the admin's archive asserts, and the Access policy is not touched (§7). |
| D1 restore staging (#96) | A staged upload is a second copy of a record (names, unpublished work, committee-only replies, fingerprints; in a restore test, perhaps another instance's). Only its starting admin's restore steps use it; no read, snapshot or export does. It is emptied on finish or cancel and dropped by a new upload; an expired one is dropped by the site Worker's daily sweep, or sooner by the next backup download or restore. |
| Instance records → site/publications/downloads | Apply visibility to every derived artifact, not just the snapshot; the admin export (§7) is excepted: it is whole, for admins. See *Visibility in derived outputs*. |
| Member browser → local storage/export/link | Keep credentials out of all three surfaces. Removal cannot retract a saved copy. One account on a browser is never shown another's drafts, marks or meeting. See *Browser storage, links and exports*. |
| Operator/admin → configuration/import/restore | Administrative authority is distinct from committee rights. Configuration can change identity trust and readers; imports and restores replace adopted text and history. Treat all three as privileged changes, not harmless styling. See *Configuration, import and restore*. |
| Clipboard → rule-text field | Pasted rule text is read as `text/plain` only; pasted HTML is never read, and (as in every field that holds wording, a title or a reason, however the words came in) invisible format and text-direction characters are removed before it reaches the wording (§9 Paste). The fields are plain textareas, and `Markdown.svelte` stays the only renderer (zero `{@html}`). The Worker also refuses text-direction overrides, isolates, tag characters and half of a surrogate pair in wording and documents on every write route (proposals, comments, rationale, seed, import, restore), so a client that skips the paste step cannot store them. |
| Worker → review endpoint configured in Cloudflare (#70) | Off by default, and on only for a host an admin confirmed by name. Never send identity fields; never return the key; never act on the reply. See *The machine-review call*. |
| Member's AI client → Access → Worker (`POST /mcp`; planned) | A verified Access token for a person on the members list, looked up on every request and on every visibility. Tools read what the caller may read and prepare wording; none posts. See *The assistant connection*. |
| Updater → release host, Cloudflare API, site (#140) | Act only on a release that parses, is higher than the running engine, has waited, and whose every file matches its SHA-256. The updater's credential never reaches the site Worker, the browser, an archive or a log. See *The updater*. |
| Cloudflare → archive/recovery | D1, backups and published files remain mutable by privileged operators. Retain independent archives and required decision inputs; document secret custody, expiry, revocation and handover (§11). |

The Worker is a shared-credential boundary: it can do more than any one member may. Revalidate authority and
the target revision for each state-changing operation; a stale tab, concurrent update or changed base must not
turn an authorized operation into another one. The browser contract (§7) distinguishes an uncertain submission
from a confirmed save followed by a failed refresh. Recovery reads the record. Overlapping reads within the
instance must never replace a displayed revision with an older one. Selection belongs to the set in the
route (§8); a URL or remembered selection conveys no write authority. In particular, fold targets an eligible
amendment's parent proposal, **never adopted text**.

Formal consideration and substantive decisions bind `bound_rev` plus blank data (§5):

- Author edits, restoration, ordinary status changes, rebases and folds must preserve those locks and earlier
  decisions.
- Two paths replace the wording under consideration, both the chair's to take for the committee: agreed wording
  (`/api/proposal/<n>/agree`) and folding in an adopted amendment. Each keeps the earlier revision and its
  history.
- A vote never silently transfers to different wording.
- Publishing freezes the actual inputs and illustrative choices (§18), not whatever live proposals contain
  later.
- `expectedRev` concurrency guards (§7) make a stale writer lose loudly (`409`) instead of overwriting.

#### Routes open without membership

- The only routes that need a verified sign-in but not membership are `GET /api/whoami` and `GET /api/login`.
  They tell a signed-in nonmember who Access thinks they are, and send the browser through the Access login.
  Both answer `private, no-store`. Login redirects to the fixed site root (§10).
- Only whoami returns the caller's own verified email, which the page shows to a caller who is not on the list
  and never stores, and `reveal` (§10) returns one roster row's address to
  the chair or admin who may re-address it.
- `GET /api/health` (§15) is answered before any sign-in check. It returns only the engine version and, when
  unhealthy, which of three checks failed. Access stands in front of it on every visibility (it is not one of
  the open reads), so it is open only on a hostname left outside Access.

#### Visibility in derived outputs

- `redacted` strips structured names server-side: proposal authors, commenters, status recorders,
  minority-report declarers and signers, roll calls, and any newly added identity field.
- Free prose is untouched, and so is the wording an amendment was written on (`behind.written`,
  `behind.included`): its own lines, which `GET /api/proposal-wording` serves the same reader, on the parent's
  wording or an earlier adopted text.
- Public/redacted snapshot, edition and wording cache entries are scoped by origin, resource, engine and format
  versions, visibility and data revision (§7).
- Redact using the visibility read with the data. Recheck current visibility before honoring an ETag or edge
  hit; an anonymous build that sees a switch to private fails closed.

#### Browser storage, links and exports

**Unsent wording (localStorage)**

- The editor keeps unsaved wording, the proposal title, justification and Depends on line typed with it, and which passages an
  edit removed, under a document/revision/quote key in the shared browser profile. Wording being typed on Text
  is one of these local drafts.
- A draft is owned by the person signed in when that editor opened, even for a passage added after the session
  lapsed. An editor opened with no session reads and stores nothing, even once someone signs in, and says that
  the wording is not saved.
- Another account on the browser is never shown a draft, and sign-out clears it. It survives confirmed expiry,
  a temporary connection failure, and closing and reopening the browser, so it can be recovered after signing
  in again (#74).
- Nothing typed on Text is sent until **Propose**, **Save** or **Record as agreed wording**. **Propose**
  publishes the wording, title and reason at once to everyone who can read the set, under the author's name;
  withdrawing takes it out of the text but not out of the record.
- A new proposal's draft also holds its filing key, a random identifier (§7) stored only until the send is
  answered, which names nobody outside that writer's own lookup.
- A draft is sent only under its own writer's session (the write names that activity owner, which the Worker
  checks). Once the text it was typed on has changed, or its proposal can no longer be changed, Text shows it
  back to that writer only, read-only.
- A person Access verifies but the list does not hold is given their own activity owner with the refusal (§10)
  and nothing else: no name, role, right or record. The browser uses it only to list the unsent wording kept
  under that owner, for copying, and to clear it on their sign-out. Another address signing in on the same
  browser is given its own owner and is shown none of it.

**Activity marks (localStorage)**

- Marks are kept per account and set, under the hash of the account's fingerprint. Another account on the
  browser reads only its own.
- They are kept as `public` when no listed session is found, a failed lookup included; this is decided only
  once the page's first session answer is in. Known gaps: a visit is marked `public`, though someone may be at
  the screen under a name, after a lapsed sign-in, after a failed first lookup, for a person not on the list,
  and in a sibling tab after a sign-out.
- At sign-out only the marks below stay. Without them answered lines and old news would come back, a
  withdrawal since would never be told and the list of what was updated would be wrong. They hold no names or
  wording.
  - Per proposal: the ids of comments pressed Done on; the suggestion ids, event ids, declined report-text
    submission ids and the literal `filed` mark pressed Done or Leave it on; the event ids of withdrawals and of
    assignments already told, and the word `taken` for an amendment told as taken in; and what the proposal looked
    like at the last look or the first visit (`visit`: its revision number, status id, and how many comments it
    had and how many were withdrawn).
  - For adopted text: idea ids with the time of the mention pressed Done on, and, by document or idea id, the
    time of the newest comment seen.
  - One value for the set (`newest`): the highest proposal number at the first visit, which does not move
    afterwards, the reader's role when last told it, the event id of the last close told, and the hash of each
    adopted text told.
- Someone reading the device's storage can still tell which ideas and suggestions that account wrote (`filed`
  says its idea became that proposal, and a declined suggestion's id in these marks says it made it), even in
  a set that redacts authors, and the hashed owner does not hide who used the browser.

**Comment drafts and sign-in return (memory and sessionStorage)**

- Comment drafts, with the words they quote, stay in memory and in this tab's sessionStorage
  (`librecanon:comment-drafts`), so a reload keeps them. They are keyed by account, set and proposal, or as
  the one open comment on adopted text with its random id; with no account known nothing is stored or
  restored.
- Two are not kept across a reload: a reply, whose target the stored text would lose, and an unconfirmed send,
  which waits for the record check.
- Sign-out and closing the tab clear them.
- The words of **Change title**, **Change the Depends on line** and **Add outcome** not saved yet are kept in this
  tab's sessionStorage (`librecanon:form-draft`), one form at a time, under the account that typed them. A save,
  Cancel, sign-out and closing the tab clear them; another account's are removed, never shown.
- Sign-in return routes use sessionStorage: the return stash holds the route and whether the New proposal
  chooser was asked for, and no words. It names no owner, since nobody is signed in when it is written: reading
  it removes it, sign-out and a
  change of account clear it, and after 15 minutes it is not used.

**A meeting (localStorage)**

- A meeting (§5) is kept as `librecanon/meeting/<activityOwner>/<set>`: the proposal numbers on its agenda,
  the current one, the chair's order as it last took it and the revision that came from, the event ids it began
  at, last recorded and ended at, and the one line the chair typed
  for who was present (at most 500 characters; it can hold names); no wording. Dismissing its list, or starting
  another meeting, removes it.
- Sign-out leaves it, so a chair who signs out at a recess finds the meeting and its list on signing in again.
  Another account on the browser is never shown it, and it changes nothing about who may record a decision.

**What clears storage**

- Sign-out clears drafts and the return stash in the current and other open tabs (#21, #59). A tab that was
  not running then (discarded, or away on another site) clears them when it next starts, by comparing the
  sign-out marker (`librecanon:sign-out`, a random value in localStorage) with the last one it cleared for
  (`librecanon/sign-out-seen` in its sessionStorage).
- New term keeps two keys for the admin who closed a cycle, under their owner fingerprint and the set:
  `librecanon/new-term/<owner>/<set>` in sessionStorage (the close's id, the revision its archive was made at, a hash
  of the rules shown) and the same with `/finished` in localStorage (the id of the close they were done with).
  Neither holds anything of the record. "Start another new term" clears the first; it otherwise ends with the tab.
  Sign-out leaves both, so that person finds the step they were at.
- A set-level passage or suggestion refusal clears that account's saved suggestion drafts, suggestion activity
  markers and idea mentions for that set. Public activity and other sets are retained. The markers are those
  seen and, on a real refusal only (a 403, a 404 for one thread, or a read refused while the same session is
  still found), those pressed Done or Leave it: a sign-in that has only run out (401 or a redirect with no
  session found) keeps those.
- A refused private read clears this storage only after asking `/api/session` who is signed in, and never when
  it names someone else; a missing one (`404`) waits for any check in flight (§8 Sign-in).

**Links, exports and the Text screen**

- Shared links can disclose set and proposal identifiers and illustrative blank choices; opening one still
  requires the destination's read authority. The Text URL may carry a proposal id (`note=`), never text or
  names.
- Exports can contain the readable record.
- The Text screen shows a proposal's comments from the held snapshot only (the same projection Proposal reads,
  so `redacted` and `private` apply unchanged; no new endpoint or storage).

#### Configuration, import and restore

- **Exceptions to the split between admin authority and committee rights.** There are two: the date of the
  adopting meeting, which a chair may change (Committee settings, below), and the founding grant (§10).
- **The founding grant** imports one set that does not exist, then replaces or seeds that set only while its
  holder chairs it, it has no filed proposal and no admin has changed it. An admin's change, or losing the
  chair, ends the grant for good. The grant is re-asserted inside each batch, and must never reach another set
  or any instance-wide setting.
- **Opening visibility.** Opening the instance's visibility needs an explicit confirmation (`confirmOpen`),
  whether by the settings endpoint or by a restore.
- **Free-text settings.** One reaches the page only as a validated field (an accent as `#rrggbb`, a logo as a
  path on this origin) by every route into D1 (settings, restore, and the snapshot's own check). The snapshot
  serves `organization` and `branding` only when they pass that validator.
- **Committee settings (#24)** change only the cycle, convention and `committee_rules` fields of a set's
  config, through the shared validator with a stale-read `409`. They are admin only, except that the set's
  chair may change `convention.date` and nothing else (role re-asserted inside the batch; New term may later
  record that date as when a carried proposal first passed, and shows it to the admin first).
- **A config-only import** keeps the stored document texts and the chair's report order.
- **A New term document import** (`import-document`, admin only, #15) replaces one adopted text only when the
  stored one is still the text the admin saw (`expectedSha`, re-checked inside the transaction).
- **Closing the cycle** (`new-term`, admin only) is one transaction bound to the `data_version` its list was
  read at: it closes every open filed proposal, creates the carried ones and changes the cycle, and writes
  nothing if anything changed since. It never changes an adopted text or a recorded decision. The same
  transaction writes its admin-log row (§10), which names who ran it even when no proposal was open.

#### The machine-review call

- **Turning it on.** Review is off by default. An admin turns it on only after confirming the endpoint's host
  by name; a `private` instance also warns that its unpublished work leaves Cloudflare. The confirmed host is
  stored, and if `REVIEW_BASE_URL` later names another host, every review is refused until an admin confirms
  again.
- **The request.** The call is made from the Worker (`connect-src 'self'` is unchanged). The address is an
  `https:` base with no userinfo, query or fragment, and the Worker posts to `<base>/chat/completions` with
  Bearer auth, `redirect: "manual"` (a redirect is an error, so the key never follows it), a timeout, unread
  stream cancellation on non-2xx responses, and a 1 MB streamed reply byte cap on 2xx.
- **The prompt** holds proposal ids, titles, structural relationships (parent id, declared alternatives,
  adoption condition), sections, blanks, changes and base/adopted text. It never holds the record's identity
  fields (proposer, editor, commenter or recorder names, fingerprints), comments, passage ideas, wording
  suggestions or status-event notes. A name someone typed into the proposal's own text or sections is part of
  that text and is sent with it.
- **The key** is a Worker secret: no `/api/*` read, archive, log line or error returns it (reads say only
  whether review is configured, and the host). A reply that echoes the key has it redacted before the reply is
  stored or shown.
- **The reply** is stored as text, rendered only by `Markdown.svelte`, and never parsed into an action, a tool
  call or a status. Errors shown to people come from a fixed list (with the HTTP status on the admin
  connection test at most).
- **Isolation.** A review never writes proposal data, never bumps `data_version`, never locks `writeRecovery`
  in the browser and never blocks a save.

#### The assistant connection

This is planned, not built.

- **Access.** `POST /mcp` is under the instance's Access application on every visibility, never an open path.
  Setup registers a fixed list of AI-client redirect addresses, never a wildcard. Every request needs a
  verified Access token for a person on the members list, looked up on every request, even where the site is
  `public`. A browser request from another origin is refused before the token is read.
- **Tools** are a fixed list written in the engine; none posts, changes a status, or does chair or admin work.
- **Read tools** answer only from the snapshot the caller's own `GET /api/snapshot` would return, never from
  tables. They count against a per-person limit.
- **Prepare tools** accept listed keys and strings within the existing size limits, refuse a base or revision
  that is no longer current, count against the per-person write limit, and store one row per member per target
  in `prepared_drafts`, keyed by fingerprint.
- **Held wording.** Only its owner's browser lists, loads or discards a `prepared_drafts` row; it is in no
  snapshot, archive or log; a restore empties it; unclaimed rows are swept.
- **Loading** asks before replacing unsent local wording, fills the member's local draft, shows the wording as
  a redline against the current text before the send action can be reached, and sends nothing. The send is the
  ordinary write with every existing check (role, base, lock, `expectedRev`).
- **Model output is data:** it is stored as text and never parsed into an operation. The Worker calls nothing
  on the assistant's behalf, and no secret or other member's fingerprint appears in a tool result or error
  (errors come from a fixed list).

#### The updater

- **What it reads.** It reads only `release.json` and the files it lists from the engine's release downloads,
  over HTTPS. The wait is counted from the updater's own first sight of that exact list.
- **Database steps.** It applies only database steps in the additive forms (create a table or an index, add a
  column, insert or update rows), each in one transaction with its `schema_steps` row.
- **Deploying.** It deploys through the Cloudflare API with `CF_DEPLOY_TOKEN`, asks `GET /api/health` before
  and after, and goes back to the previous version when the new one does not answer.
- **Replacing itself.** It replaces itself only with a higher version than its own, and, outside the run that
  deploys a release, only from a list that has waited.
- **What it writes.** It records its state in KV and one `update_status` row. Its own code writes no member,
  proposal or secret (a release's database step can insert or update rows in any table, Tampering below), and
  it never logs or stores a credential.

### Personal data and lifecycle

**Roster addresses.** Roster email addresses pass through the email provider, Access and Worker memory (for
the request only, in a tidy, in the `unmatched` check and in `reveal`, which returns one row's address to the
chair or admin allowed to re-address it, §10). The admin log (§10) holds no fingerprint, and no address but one that is somebody's name; it
keeps the names of people since removed or renamed; only an admin reads it, and backups carry it. Store only keyed fingerprints for roster identity in D1 and
archives, and keep roster emails out of application logs. **Exception:** v0.11.0 let a person's name be an email
address. A restored backup keeps such a name, in the roster and on every record it signs, readable by whoever can read names
there; the restore form counts those on the roster now (not one left only on the records of somebody removed or renamed), no later release takes a new one (`isNewName`), and renaming changes only later records
(§10). Free prose and imported documents can themselves
contain an email address.

**Fingerprints.** The roster's keyed fingerprints are stable **pseudonyms, not anonymization**: they link
records even without the key; key compromise enables testing guessed emails. Names, membership, named votes
and authored prose can reveal political association and opinions.

**Logs.** `librecanon setup` turns on Cloudflare's Workers Logs for the site Worker and the updater. The
application's own log lines hold only fixed text, a route label and an error's class name (the updater also
logs its outcome and a Cloudflare or D1 error message); what Cloudflare records about each request beside
them, and for how long, is the provider's and has not been inspected. Cloudflare operational logs, backups and
retention are separate provider/operator surfaces to inspect.

**Limits of redaction and removal.** The permanent-record notice, optional tally-only recording and limited
deletion promises in §10 apply across snapshots, editions, archives and browser copies.

- `redacted` is only structured-identity stripping, including roll calls and any newly added identity fields;
  free prose, links and contextual clues can still identify people. That includes a name typed by hand after
  `@` in a public comment (only the picker withholds names there, §9).
- A withdrawn comment's text is not served on a redacted or a public instance (§9); copies made before keep
  it.
- Audit every output's projection rather than assuming a private instance makes a public export safe.
- Removal stops future authorized access within the documented bounds; it cannot retract downloaded records or
  previously public data.

**Assistant connection (planned).** A member's AI vendor receives what that member can read, names included,
under terms the organization did not choose. Held wording is stored against the member's fingerprint only and
is deleted when loaded, discarded or swept.

### Development and future audit use

- For a change to identity, roles, write targets, decision state, rendering, data fields, publication,
  visibility, storage, dependencies, deployment or recovery, identify the affected boundary above and preserve
  its invariant. Update this section with intentional design changes in the same change; do not leave the
  durable decision only in a chat or dated audit.
- Verify the changed boundary's refusal and success paths at its enforcement point, including the applicable
  unauthorized, cross-set, stale/concurrent and partial-failure cases. Reuse existing checks; a hidden UI
  action is not evidence that a direct request is refused.
- An audit starts from this contract and the actual deployed revision, then traces each relevant boundary
  through code, Worker routes, D1 schema and instance settings. Distinguish specified, implemented, tested and
  deployed controls; retain evidence and unknowns rather than inheriting old verdicts. Include alternate
  hostnames, static downloads, publication outputs and direct console access.
- Keep dated findings, severity, remediation and verification status separate. An accepted risk applies only
  while its stated conditions hold; changes to operators, account contents, visibility or credential scope
  require renewed review, not automatic acceptance. A future audit may challenge those conditions without
  reopening settled product choices merely because a stronger design exists.

### Spoofing

- A member's identity is their Cloudflare Access sign-in, validated on protected API requests (§10). The
  Worker checks the RS256 signature with the configured Access issuer's keys, expected issuer and application
  audience, expiry, the not-before window when supplied, and an email claim.
- Whoever controls a member's mailbox can sign in as them: the sign-in is an emailed code, or an optional
  passkey. A passkey speeds sign-in and does not raise its floor, because the code still works for the same
  address. The Worker is unchanged by it (the token and its email claim are what it checks; a passkey sign-in
  carries no identity-provider groups, so policies stay email rules).
- A name on a record is the name assigned in the D1 members table, attested by the Worker from the verified
  sign-in at write time; there is no markup a member can forge because there is no markup in the trust path at
  all (§10). Key people by fingerprint, not name: names are not unique and the chair may rename a member.
- A status record counts only when the Worker checked the recorder's role for the set at write time (§5).

### Tampering

- No ordinary member holds a credential beyond their Access session. The Worker checks the caller's role for
  the set, writes only where §10 allows, and never forwards an arbitrary request. It changes adopted documents
  only through an admin's import (`import-set`, or `import-document` at New term), removes a set only through
  an admin's `delete-set` (§12), and replaces instance state only through a validated admin restore.
- **Who can still change data directly:** whoever controls the Cloudflare account (dashboard, API tokens,
  `wrangler`) can read and write D1 and deploy Worker code. D1 keeps no member-visible history of its own.
  Normal proposal and status writes append revision and event rows. Independent archives (§11) preserve a copy
  outside those operators' control when held by a separate custodian.
- **Deploy credentials reach the Worker itself.** Whoever can deploy the site Worker can run any code as it,
  and that code can read every Worker secret: the fingerprint key and the worker token.
  - This includes deploying with `wrangler deploy` or through `.github/workflows/deploy.yml`, which CI calls
    for the dev instance after a `main` push passes its checks, using `CLOUDFLARE_API_TOKEN`, a secret of the
    `sandbox` deployment environment that only `main` may use.
  - Cloudflare's token permissions document no per-Worker scope, so the account holds only LibreCanon.
  - Give `CLOUDFLARE_API_TOKEN` an expiry (≤ 1 year), install from the lockfile with install scripts off (`npm
    ci --ignore-scripts`), and keep
    Cloudflare and GitHub write access restricted to the operators; committee people never get it.
  - The admin's configuration change cannot alter secrets, and no API operation selects executable code.
- **The setup token (#140; §15 Instance setup).** The one token made by hand holds *Account API Tokens Write*
  so setup can mint the worker token and the updater token, which means it can mint a token with any
  permission: it is in effect account administration.
  - It must be made with an expiry of a day or two and deleted when setup has finished (setup's last line says so, and
    `check` warns while an active `librecanon-<org>-setup` token exists).
  - A minted token's value goes straight into a Worker secret and is never printed, logged or written to disk;
    the hand-made token is read from the environment and never put on a command line.
  - The command is the npm package `librecanon`: whoever can publish a version of that package (§15, Release
    checklist) runs code on the operator's machine with this token in its environment. `SETUP.md` therefore
    gives the command with a version, `npx librecanon@<version> setup`, taken from the engine's releases page:
    a published version cannot be changed, and without one `npx` runs whatever was published last. Nothing
    enforces this, and it does not help if the chosen version is itself bad.
- **The updater and its credential (#140; §15 Engine updates).** Every instance holds a second credential,
  `CF_DEPLOY_TOKEN` (an account token with the one permission *Workers Admin*, no expiry, minted by setup), as
  a secret of the updater Worker alone; the site Worker never holds it.
  - *Reach of the credential.* It can change any Worker in the account, so it is as strong as
    `CLOUDFLARE_API_TOKEN` above and the account is used for nothing else. It holds no D1 permission of its
    own (the updater has its own D1 binding for database steps), but because it can deploy any code with any
    binding it reaches every database in the account through a Worker.
  - *Exposure.* The updater has no public address, no `workers.dev` route and no preview URL: it runs on a
    daily schedule and calls its own entrypoint, which answers only Workers of the same account that bind it,
    and whoever can do that already holds deploy rights.
  - *Publishing authority.* Whoever can publish a release in the engine repository can ship any Worker code to
    every instance that updates itself; the waiting period is the only control (7 days, or 48 hours for a
    release marked as a security fix), so publishing authority is as sensitive as the credential it reaches.
    That authority belongs to every owner of the engine repository's GitHub organization, not only to the
    maintainer who releases: an owner sits above the `release` environment's required reviewer and the tag
    rules, so an owner kept for continuity, who does not maintain the engine, holds it too (accepted
    2026-12-12). Creating a GitHub release needs only write access to the repository and does not pass the
    `release` environment's reviewer; the tag ruleset covers all tags. Every owner account must use two-factor
    authentication; a signature from a key held off GitHub
    (#141) would take those accounts out of this trust.
  - *The wait.* During it the publisher can withdraw the release (delete it or mark it a pre-release); after
    it, a bad release is caught only by the health check and the rollback, which see a Worker that fails to
    answer, not one that answers wrongly. The updater never trusts a date in a release; it counts the wait
    from its own first sight. The release says of itself whether it is a security fix, so its publisher
    chooses the 48-hour wait, and a new instance installs the current release at once.
  - *What is not verified.* A file whose SHA-256 differs from the list is refused; the hash proves only that
    the download was not altered on the way. Nothing checks a signature or the release's build attestation
    before installing, in the updater or in `librecanon setup`: the attestation is there for a person to check
    (#141).
  - *Database steps* are limited to five forms (create a table, create an index, add a column, insert rows,
    update rows) and refused otherwise by the updater itself, a guard against mistakes: a step can still add
    or change rows in any table, the roster included.
  - *Bindings and secrets.* A release can add a binding of any type under a name the Worker does not have yet
    (the release build declares only assets and variables, §15, but the updater does not refuse another type);
    it cannot change or remove one the instance holds. An update never reads or writes a secret value:
    bindings, secrets included, are inherited by the new version, and nothing the updater logs or records
    holds a token, an upload session or an address.
- A chair can add or remove members of their own set and record decisions; status history records decisions.
  The membership tables describe current authority; the admin log (§10) records how they changed.
- **The admin log adds detection, not prevention.** It lives in the same D1: whoever controls the Cloudflare
  account can alter it or shorten its period, and an admin who restores an archive can add rows nobody on this
  instance wrote (never change or remove one). It serves an honest dispute, not a takeover, and only one raised
  within the period (§10, 180 days unless set); a downloaded backup keeps what the log held when it was
  made. The person looked up or re-addressed is
  still not told. Its ids in rows an archive brought may name other people here, so Admin shows the recorded
  names.
- Editions freeze their inputs at publish time (§18); normal app operations never rewrite one. This is not
  immutability against privileged operators. Independently retained copies provide a record the system cannot
  subsequently alter.

### Repudiation

- Removing a person from the roster never removes their minority-report signatures, so a removal cannot defeat
  a filed report (§5).
- Writes leave D1 records, but D1 is not an append-only independent audit log: privileged operators can alter
  it. Attribution rests on the Worker having checked the role and written the attested name at the time, plus
  the append-only revision and status-event log. Editor-name fields are claims; a name does not prove human
  intent.
- An admin's delete-set (§12) or restore (§7) removes records, including a set's revisions, comments, status
  events and minority-report signatures; the app's "permanent" wording describes what members and chairs can
  do, not an admin. A backup downloaded beforehand is the only copy.
- A change to the roster, a setting or a set, and each look-up of an address (`reveal`), writes who did it and
  when to the admin log (§10), with the limits above, `seed` apart (§10, "Not written"). The person is not told. The
  updater keeps only its latest outcome (`update_status` and its KV state), not a history of what it
  installed.

### Information disclosure
- "Cited in N other places" (#201) is worked out in the browser from adopted text and a draft or proposal the reader already
  has: no request, nothing stored, and no reader sees more than before.

- A wording suggestion's id and author stay committee-only when the chair records it as agreed: the `agree`
  event, snapshot, editions and interim record name the recorder, never the suggestion or its author.
- Member rankings (`rankings`) are keyed by set and fingerprint. Only current set roles and admins read names
  and rankings. Rankings stay out of snapshots, editions, logs and archives. Restore clears all rows. New
  term, roster clearing and set deletion clear the set. Losing voting rights clears that member's ranking in
  the set.
- Which item the chair's meeting is on (`meeting_now`, §5 Members' line) crosses from the chair's browser to
  the set's committee and admins only, verified and role-checked on every read, on every visibility; the
  public learns neither the item nor that a meeting is on. It holds a proposal id and a time, no name.
- A report rationale supplied after the vote (#65) stays committee-only until the chair accepts it, and its
  submitter stays committee-only after.
  - The snapshot, interim record and ordinary downloads carry only the accepted text the Report uses, editions
    the text accepted when they were published, each with the acceptor's name and time only (`redacted` hides
    the name).
  - Pending and superseded text and every submitter are read through `GET /api/report-rationales` (a current
    role in the set, every visibility, `private, no-store`, no fingerprint) and travel only in the admin
    backup.
- An unfiled passage idea's wording reaches a browser only through the committee-only `GET
  /api/passage-ideas?doc=` read (`changes`, for a caller with a role in the set), and the idea card that draws it
  is local state: its id and wording are never in the Text URL, a remembered view, print, the snapshot, editions
  or exports (§9, #119 S8). The proposal page counts the unresolved comments where the proposal changes the text
  from the light form (`?doc=&brief=1`): the same callers, and of those rows only each open comment's place and,
  once the text has moved, the passage it was made on; no words, title or writer. It asks only for a caller with a
  role in the set. Filing an idea is the author's or the chair's; the Worker re-checks the role, the revision and
  the visibility at the write.
- Naming someone with `@` (§9, #181) is text in the comment and nothing else: no address, id, notification or
  server-side mark is stored.
  - *On adopted text* the Worker works out, from committee-only bodies, whether a comment by someone else
    names the caller, and the `GET /api/passage-ideas?doc=` read carries the time and the writer's name
    (`mentionedAt`, `mentionedBy`) and the thread's selected words (`quote`), never a comment's body; the same
    current-role check covers it on every visibility.
  - That read also marks, to its writer alone, an idea someone else filed (`filedForYou`, worked out from the
    revisions' fingerprints), so it holds on `redacted` and after a rename, and names nobody.
  - *On a proposal* the browser works a mention out from the snapshot it already holds.
  - Accepted limits: a mention matches the name as it is on the list now, so two people with one name are both
    named and answer for each other, and a rename loses earlier mentions. On `redacted`, where the snapshot
    hides who wrote a comment, a person's own comment naming themselves can show as waiting in another
    browser, and their answer clears a mention only in the browser they answered from (elsewhere they press
    Done). The lines matched by name in **Waiting for you** and **Since your last visit** (your amendment or
    suggestion going with a withdrawal, a withdrawal of your own proposal by someone else) are missed after a
    rename, shared by two people of one name, and absent on `redacted`.
- On private instances, operators must cover the static site with Access. The Worker independently gates
  snapshot, version and edition reads on a verified identity and current D1 membership.
- Static assets must contain no committee records. The Worker refuses `/data/*` fixture requests. Review every
  serving hostname (§15).
- The filed-wording comparison read uses the same visibility gate as the snapshot, version and edition reads and
  serves only formal revisions; a change written on an adopted text since replaced carries that text (`base`), so
  that the two can be compared; its `revisions=1` form gives, for each revision since filing, its number, reason,
  time and editor name, whether the wording is the one before, and an earlier title, or an earlier Depends on line
  the chair changed, where a revision replaced it. It serves no revision from before filing, no other earlier
  details, and no fingerprint; on `redacted` no editor name. What it adds to the snapshot for an anonymous reader
  of a public site is the kind, time and editor of each save, and titles and Depends on lines the proposal carried
  after it was filed. `behind.written` of a top-level proposal carries only its current filed wording and the
  adopted text it was written on, never a revision from before filing.
- The suggestion activity read additionally requires a current role in the set and answers
  `private, no-store`.
  - Its rows say whether a suggestion is the reader's own (`mine`), how it stands and whether it was put to
    the committee (`offered`); the suggester's name (`author`) goes only to whoever reviews that proposal.
  - On the reader's own declined suggestion, not yet offered, it also carries what they suggested (`words`:
    the place, the words there and the replacement), so their page can tell whether it has been typed in since
    (§9); on their own one still waiting, where it is (`range`), so the note can name the place.
  - It also carries the ids of the reader's own public comments on the proposals asked about (`ownComments`, by
    fingerprint), so that **Withdraw comment** shows on those alone; nobody else is told whose a comment is.
  - To the set's chair alone it names the open proposals whose author is not a member or the chair
    (`authorless`). An admin without a role in the set is refused, as for the rest of the read.
  - Report text waiting to be accepted is announced to the set's chair alone: the read's `reportText` holds proposal
    ids and decision event ids only, no words and no name. A member, alternate, non-voting member, or admin without
    the chair's role gets no such field.
  - `reportTextDeclined` holds, for anyone with a role in the set, their own submissions that someone else
    declined, under a heading the template still has, matched by fingerprint: proposal id, decision event id and
    submission id, no words and no name. The decliner's name is served only by the committee read, never the
    snapshot, an edition or a download.
- The record read says whether the reader proposed the item (`proposer`: `self`, `other`, or null when the chair
  answers for it: no signed-in author, or one who is not a member or the chair), never whose fingerprint it is
  (#181). To the chair of an unfiled suggestion whose writer is not a member or the chair it says that filing puts
  it under the chair's own name (`filedUnderFiler`). Accepted limit: on `redacted`, someone with a role who knows
  that one person has just left the committee can infer from the change to null that the item is theirs.
- A suggester's name reaches the public only as an amendment's or proposal's origin, “Suggested by” and the
  name. The Worker writes none on `redacted`, checked again inside the write, and redaction drops every origin
  that begins that way, for rows written before the instance was redacted. Accepted limit: an imported origin
  that begins with the same words is dropped too, the safe side.
- Earlier committee working text remains in the repository's Git history, which the operator accepted on
  2026-12-08 as not sensitive (§15). Worker access checks cannot protect Git history, build artifacts or
  copies already downloaded. Before public release, verify the release artifacts as required by §15;
  credentials, tokens, the fingerprint key and raw member addresses must never appear in history. Only a
  tested `main` push can deploy the sandbox; no workflow deploys anything else, and an organization's instance
  is deployed from its own account, never by the engine repository.
- **What goes together** (§5) is served with the proposals themselves, by their ids, at every visibility: it says
  nothing of a person. Its history entries hold ids only, so `redacted` keeps their notes and hides who made the change.
  An unfiled idea's id is refused as malformed whether or not there is such an idea, so the route confirms none.
- Public and redacted visibility open the snapshot, version and edition read routes. Session, writes, roster
  administration and the Admin export retain their own gates. Redaction projects allowed fields server-side for
  both snapshots and editions; documents and prose may still identify people. Public attribution does not
  publish the D1 membership tables.
- **The Admin export (§7) is the one output that ignores visibility**: it holds every table whole, including
  names, rolls, comments and unpublished work, even on a `redacted` instance, so it is admin only,
  `private, no-store`, and carries roster fingerprints; user-authored data may include emails. A saved copy
  cannot be revoked (§10). A restore is a privileged change of identity trust: it replaces `members`, roles
  and admin flags with the archive's, which is why it refuses an archive that leaves its caller without admin.
- **The roster read (#22)** discloses the names, roles and admin flags of one set to that set's chair or an
  admin, by a member id that is not the fingerprint. It is uncached and outside the snapshot, and closed to
  anonymous readers on every visibility. An admin may also read the whole list, and alone sees which rows hold
  an unused founding grant.
  - A signed-in person holding a role in the set reads its names and roles only (operator decision,
    2026-12-09), even on a `redacted` instance, where the committee knowing its own members is not the
    disclosure `redacted` guards against (outsiders). They get no id, admin flag or grant; a person with no
    role in that set gets nothing; and this too is never in the snapshot, editions, downloads or reports.
  - Authority is re-read in the same batch as the list.
  - For a designated recorder (planned, #64), expose only the set-scoped seat and member choices needed to
    transcribe the roll. Recheck the grant on read and write. Keep administrative roster fields private and
    redact structured sponsor, voter and substitute identities in published records.
- **Drafts on a shared device.** Anyone with access to the same browser profile can inspect wording left
  there, and unsent editor wording in localStorage outlives an expired sign-in and a closed browser. Sign out
  before leaving a shared device: that clears unsaved wording, but not a kept meeting, which holds no wording.
  *Browser storage, links and exports* (above) says what is kept, under which owner, and what clears it.
- Worker secrets (the fingerprint key, the worker token) are never in git, never logged and never
  sent to the browser.
- Errors shown to people never include raw Cloudflare or provider output.
- Sign-in routes (§10) accept GET and HEAD, verify Access, and return private, uncached responses. They expose
  the caller's own identity or session, or a fixed redirect to `/`. Session additionally requires current
  membership. These reads have no per-person write limit or Fetch Metadata gate. Session looks up the member
  and roles in one D1 batch.
- Browser API fetches use manual redirect handling (#73, #74). An opaque redirect from Access to sign-in
  counts as a confirmed refusal. A snapshot refusal drops the held record and shows that access ended; with no
  record held yet, it discards any read still in flight. A refused version check before Save sends nothing and
  reads the record. An opaque redirect on the write itself is a signed-out refusal. A connection failure after
  sending a write leaves its result uncertain and requires checking the record before retrying. The browser
  still follows redirects on top-level navigation for sign-in and sign-out.
- **Separate motion recovery (#46).** The owner's local draft holds the filing key and a hash of any request
  awaiting confirmation. The browser checkpoints those before sending. A private, uncached
  `GET /api/filing?set=…` takes the filing key and activity owner in headers, verifies Access, and checks the
  current set role and author in the same query. It returns the original ID, number and request hash to that
  author. A missing receipt allows explicit retry of the same request after the record check. Keep unfiled
  drafts through refusal and expiry. Explicit sign-out clears the group with other drafts for that owner.
- Access's login page does not reveal whether an address is on the list (it says a code was sent either way),
  which protects a private committee's membership and can confuse a person who is not listed; the onboarding
  text says so.
- **Machine review (#70)** discloses committee text to the provider by design. Once it is on, every review
  sends that text out of Cloudflare under the provider's retention terms. Removal, redaction and visibility
  cannot retract what was sent. The admin's confirmation names the host and says the service's own terms
  decide what it keeps; on a `private` instance it also says that unpublished work will leave Cloudflare. A
  `private` instance may then use automatic mode like any other (§9).
  - *What is reviewed:* only open, filed proposals (`state = 'open'` and `number` set, amendments included).
    Unfiled `~` drafts, withdrawn, folded and cycle-closed items are never sent.
  - *Who reads reviews:* anyone with a role in the set (chair, member, alternate, nonvoting) or an instance
    admin, `private, no-store`, on every visibility (`GET /api/review`, a read route not counted against
    `WRITE_LIMIT`; `GET /api/admin/review` is the admin settings read). Browser review calls use
    `redirect: "manual"` (#74).
  - *Reviews are never published.* They stay out of the snapshot, editions, the interim record, downloads and
    the Admin export, so `redacted` has nothing to strip.
  - *Restore:* it deletes every review and per-person usage counter, and leaves the review settings as they
    are (unless the restore closes an open instance to `private`, which turns review off and clears
    `confirmed_host`). Those settings belong to the deployment, like the endpoint secret, and are not in the
    archive either.
  - *Personal data:* the per-person counter keys a fingerprint to an hour's count, a pseudonym like every
    other `*_fingerprint` column.

### Denial of service

- A public/redacted cache hit or successful conditional read costs one settings-row lookup. A successful
  private conditional read adds identity verification and a current membership lookup. Cache misses and
  unconditional or changed private snapshot reads cost one stored-body row while it is current (§7), and
  otherwise assemble the full snapshot. Measure assembly, payload and refresh cost (§15).
- An unfiled idea's wording is held to the adopted text plus 100,000 bytes per document, and each person to 20
  open ideas per document (§9), because the document's idea list returns that wording whole. The total still
  grows with the number of members.
- Write routes enforce method, allowed fields and route-specific body limits.
- The optional `WRITE_LIMIT` binding applies per fingerprint to writes and the Admin export, except an admin's
  repeated backup-transfer steps (§7), each bounded in size and queries; the roster read (`GET /api/members`,
  #22) is a read and is not counted. Exhaustion gives 429; limiter failure gives 503. Accepted limit: open reads
  have no limiter in the Worker, since one there could not protect the daily request allowance, which is spent
  before it runs. Repeated reads of one address are answered from the edge cache (§7); a different missing
  address each time is a new read. A site on its own domain can add Cloudflare's rate limiting rule (SETUP.md).
  - The site Worker that `librecanon setup` creates binds it (20 writes a minute per fingerprint, and as many
    again for the meeting's item) and `librecanon check` reports it; the engine's own `app/wrangler.toml`
    (local development) does not.
  - Where it is absent, request-size and authorization checks still apply, but there is no application
    per-person rate limit: the release owner records that exposure and the accepted control (SETUP.md
    handover). Reads consume a separate workload.
- The decision-history view (§5) shows “Exact wording not recorded” when the decision has no bound revision
  and “Exact wording unavailable” when the bound wording cannot be reconstructed. A snapshot assembly failure
  returns an unavailable response. Validate configuration and imports before committing their changes.
- **Machine review (#70)** spends the provider account's money and the Worker's time. Bounds:
  - one review in flight per proposal, where a run past its deadline stops blocking and reads back as a
    timed-out failure so the UI never stays stuck;
  - one instance-wide hourly pool and a per-person hourly cap, both set by the admin, which every review
    counts against (the admin's `review-test` is not counted: it sends a one-line prompt and, like a review,
    no token limit, since providers name that setting differently and some refuse the other name; it uses a
    15 s timeout, and is rate-limited only where the `WRITE_LIMIT` binding exists);
  - a fixed handful of D1 queries per review (Workers Free allows 50 per request), whatever the size of the
    set;
  - a prompt-size cap (refused, never truncated);
  - the generic `WRITE_LIMIT` on `POST` routes when that binding exists (never on `GET /api/review` or
    `GET /api/admin/review`).

  Members and chairs of a set may run, and re-run, a review of one proposal. The limits cap runs, not cost:
  the worst case is runs × the prompt cap per hour. Members together can use up the instance pool for the
  hour. A slow or failing endpoint never delays a save, because automatic reviews run after the response
  (`waitUntil`, at most 30 s, so they time out at 25 s).

### Elevation of privilege

- Placement votes and count corrections (`/api/proposal/<n>/placement`, `/correction`) are the set's chair's
  alone, checked before any read and re-asserted inside the write; they append rows and never change status,
  lock, the original event or a published edition. `redacted` strips their recorders and roll calls everywhere
  (snapshot, editions, interim record); counts, questions, reasons and sources stay.
- Accepting or dismissing a wording suggestion is the proposal author's alone, matched by fingerprint. Only
  where a proposal has no author fingerprint (an import), or its author is no longer a member or the chair,
  may the set's chair do it; the chair's role and the author's absence are checked before the write and again
  inside it, and no other member, alternate, other set's chair or admin may.
  - Accepting appends an `edit` revision naming the chair, or the author.
  - Restore checks that its editor and time match the suggestion's review, not that the editor is the author:
    the author may have left since, or returned.
- `/api/proposal/<n>/agree` is the only path that lets a chair write wording of their own choosing into
  another member's item (a rebase or a fold appends only what the engine computes). Only the set's chair can
  record agreed wording, including on their own item. Authorship or instance-admin status alone grants no
  authority. The write is bound to the confirmed revision (`expectedRev`), preserves the replaced wording, and
  neither decides the item nor creates an amendment.
- For protected mutations the Worker checks current D1 authority for the operation and target set; nothing in
  the browser decides a permission. A chair cannot assign a chair or an admin; an instance admin has no
  committee rights without a role in that set (§10).
- A minority-report signature and declaration are the caller's own: `declare`, `sign` and `unsign` take no
  name or id, so no one can add or remove another person's individual signature (the signer and declarer are
  the verified fingerprint, the name the roster's).
  - Undeclare checks the declaration again in the batch. For the declarer it checks that no one else has
    signed, and for the author withdrawing someone else's declaration it checks that the proposer fingerprint
    still matches the caller (§5). Undeclare and unsign also check in the batch that the cycle is still open.
    Accepted limit: on a withdrawn or folded report in an open cycle, the author's undeclare removes every
    signature.
  - The chair has no special power over it (RONR 51:64–71). An alternate, another set's chair and an admin
    with no role in the set are refused before anything is read, except that an alternate who signed as a
    member may still withdraw their own signature (§5).
  - The declarer's and signers' names are structured identity (`redacted` replaces them); a signer's
    reservation is free prose and stays.
  - The report order is the chair of the set's or an admin's, and only that field of the config changes (§5,
    §15).
  - The signature and declaration writes and the report order both re-assert the caller's role inside the
    batch.
- The Worker requires a JSON POST and a same-origin `Origin` for writes and the Admin export download. A
  supplied `Sec-Fetch-Site` must be `same-origin` or `none`. The Worker checks the method and origin before
  Access and D1 membership checks. The admin flag (or, on `import-set` and `seed`, a founding grant, §10) is
  checked before the body on admin routes, except `committee-settings`, whose handler checks for an admin or
  that set's chair before it reads anything about the set. Set and proposal authorization follows body
  validation on routes that take those targets in JSON.
- The renderer is the boundary against script injection: untrusted Markdown must not execute script, which
  could act as the signed-in member through `/api/*`.
  - One Markdown component owns the no-raw-HTML rule: no `{@html}`; `html` nodes render as escaped text,
    unknown nodes render children only.
  - `href` allowlist: `http(s)` (new tab, `rel="noopener noreferrer"`) and relative or hash links only;
    anything else (`javascript:`, `data:`, `vbscript:`) renders as text with no `href` (`core/markdown.ts`
    `isSafeHref`). A link to `/cdn-cgi/`, where Access serves sign-out, renders as text too. A Markdown or Word
    download escapes raw HTML, every image, every link this allowlist refuses, and a relative link with "&".
  - A bare `https://` address in prose is drawn as a link to itself through the same `isSafeHref`; code, HTML
    and written links are left as they are. It is left as plain text when Markdown split it, or it holds a
    user name before the host or a hidden character.
  - Markdown nested past 100 levels is drawn as plain text. The Worker refuses (400) a member's text, and
    adopted text, over the nesting limit of §10, since thousands of nested markers cost the parser seconds.
  - The parser is also quadratic in the marks of a paragraph and in the number of blocks: the renderer does
    not parse a text over the nesting limit, with more than 1,000 `*`, `_`, `[` or `<` characters in one
    paragraph,
    or with more than 2,000 lines and container markers, and draws it as plain text (those two limits are not
    refused on save). A text that fails to draw also shows as plain text without taking the screen with it.
  - The CSP of §10 ships with the app and is asserted in the rendering Playwright spec.
- No page, on this or any other origin, may frame the app, so a signed-in member cannot be tricked into
  clicking a hidden write (§10: `frame-ancestors 'none'` and `X-Frame-Options: DENY` on static and Worker
  responses alike, asserted in `worker/index.test.ts` and the backend e2e).

### Accepted risks and decisions (2026-11-11; D1 update 2026-11-15)

- **A server and a database, after all.** One Worker plus one D1 database replace the founding rule "no
  backend, no server", for real identity, roles, atomic writes and instant reads. The Worker is
  security-critical code, and whoever controls the Cloudflare account controls every write and every record:
  keep portable Admin exports outside Cloudflare (§11).
- **One model.** There is no shared-passphrase mode. An affiliate that wants every member editing must use
  Cloudflare. A hosted option, where one trusted body runs instances for affiliates that ask, is a possible
  later "easy mode" and is not designed.
- **No reconciliation, no certification** (§19). One person, not two, changes the adopted text in the
  instance, and floor changes are not traced in the tool.
- **A member's AI client is outside the boundary** (decided 2026-12-09; planned feature). What a connected
  assistant does with what the member can read, at its vendor or through its other connectors, is not
  controlled here, any more than a member pasting text into one. Instructions hidden in member-written text
  cannot be filtered out; they are contained by the rule that the assistant never posts. Sent wording carries
  no mark saying an assistant drafted it: the member who sends it is its author and answers for it, and a mark
  could not be made honest while a member can paste.
- **The next committee reads the last one's working record** (decided 2026-11-30, TP-02). After a new term,
  anyone with a current role in the set reads the earlier cycle's unfiled ideas, pre-filing revisions,
  committee-only replies, wording suggestions and pending or superseded report rationales, exactly as a role
  holder did before: these reads follow the current role, never the cycle, so an outgoing member whose role is
  cleared loses them and an incoming one gains them. They are committee-wide records, not one author's private
  notes, and the next committee is expected to pick up the work (§17); scoping them by cycle would add a
  redaction boundary to four reads. The outgoing admin's archive keeps all of it. The help is to say so (#14).
- **A restore pauses nobody's writes.** One save meanwhile voids it, safely and with the remedy named (§7).
- **The Worker holds a Cloudflare token for Access policies**, so that a chair can add and remove members. It
  reaches every Access policy in its Cloudflare account. Accepted because the account in use holds nothing but
  this project; keep the account for LibreCanon alone.
- **The Cloudflare account is personal, single-owner.** The first deployment runs on the operator's own
  Cloudflare account, which breaks the succession rule of §11 for the hosting layer. Accepted until people
  exist to share the burden; then migrate to an organization-controlled account (no one else is added to the
  personal account). What moves: the site Worker and its secrets (the fingerprint key, the worker
  token), the D1 database, the Access application and policy, and the deploy credential. The fingerprint key
  must move unchanged, or the members' emails are re-entered (§10).
- **Deploy access controls the Worker** (Tampering, above). When automated `push`-to-`main` deployment via
  `.github/workflows/deploy.yml` (`CLOUDFLARE_API_TOKEN`) is used, GitHub write access on that repository also
  reaches the Worker. Accepted because `CLOUDFLARE_API_TOKEN` is held in a `main`-only Deployment Environment
  and GitHub write access stays restricted to the operators, who can already rewrite D1; committee people
  never get it. `CLOUDFLARE_API_TOKEN` is account-wide (Cloudflare's token permissions document no per-Worker
  scope), so the account holds only LibreCanon, and it expires within a year. Revisit if anyone who is not
  an operator gains write access.
- **The operator is required to protect the Cloudflare account with a phishing-resistant second factor**
  (passkey or hardware key): it controls everything, so this is the cheapest real protection here.
- **The emailed code is always a way in** (Spoofing, above): a passkey is optional and does not replace it, so
  a committee's sign-in is never stronger than its members' mailboxes. Accepted, since members are volunteers
  and a mandatory stronger method would cost participation.
- **Machine review steering (#70; accepted).** Proposal text is the model's input, so a proposal can instruct
  the model. It can produce a false "No problems found", or a link like any link in a proposal body. Accepted
  because the reply is labelled machine-generated advice with its model and revision, rendered escaped with
  the same `isSafeHref` rule, and never acted on. Nothing depends on a review having run or passed.
- **Whoever can publish a release reaches every instance that updates itself** (decided 2026-12-25). A
  committee with no technical person runs code the publisher chose, unread, so trust in the publisher stays.
  The wait before an update (§15) helps only if somebody notices a bad release in that time, and nobody is
  assigned to watch yet. Before 1.0 (#141): releases signed with a key held off GitHub, a new instance that
  also honours the wait, and no shorter wait that a release can give itself. A committee that cannot accept
  this removes the updater or runs its own fork.
- **Smaller risks accepted 2026-12-25**, each because the remedy would cost more than the harm:
  - A dependency update merged automatically reaches the operator's sandbox, which holds no real data; a
    release still needs approval.
  - The Worker answers `GET /api/health` without a sign-in check, with the version and, when unhealthy, which
    part failed (§10), because the updater has to read it.
  - A signed-in member can write a great deal. The rate limiter slows this; there is **no quota on what one
    person stores**, and an admin removes the person's role.
  - A public instance shows recorded roll calls by name; a redacted one does not.
  - Unsent words stay in the browser of a shared computer until they are sent, discarded or cleared by signing
    out.
  - An Admin export is not encrypted; the backup screen says so.
  - A redacted instance cannot remove a name somebody typed into ordinary text. (The note of an `assigned`
    event names two people, so it is dropped whole.)
- **Several sets in one instance** share readers, admins and the database, but not write access (§15).
