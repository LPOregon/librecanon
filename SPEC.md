# LibreCanon — spec v1

License: **0BSD** (engine code only; texts and seed data belong to their organizations).
Repository: `LPOregon/librecanon` (open-source engine and public test fixtures).

A small web app for platform and bylaws committees to draft, compare and combine proposed amendments,
between meetings and during them. Desktop, tablet and phone are the design targets; existing Present
mode remains available without a separate projector redesign (§8). An instance runs as a single
Cloudflare Worker backed by Cloudflare D1 (SQLite on the Workers Free plan, §7, §10, §15): D1 holds
the instance's adopted texts, set configuration, member fingerprints and roles, proposals, immutable
numbered revisions, comments, status and decision events, and published editions. GitHub hosts only
the open-source LibreCanon software repository (`LPOregon/librecanon`). Committee members, chairs and
admins never need a GitHub account: they sign in exclusively through Cloudflare Access with an
emailed code, and the Worker writes atomically to D1 for them (§10). A 1-click portable `.json.gz`
archive export and restore in `Admin` provides off-Cloudflare backups (§7, §11).

Name: **LibreCanon**. Visual design is governed by `docs/design/DESIGN.md` (§8); the working reference is
`app/design.html`.
LibreCanon is built **once** as an engine and run by **many organizations**, each in a Cloudflare
instance it controls (state and local LP affiliates, the LP Radical Caucus, others). §15 defines that
split; read it before §3. The project began with the Libertarian Party of Oregon's bylaws committee (§1);
no LPO instance is planned, and the only deployed instances are the operator's two test instances (§15 Dev/test instance).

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
The following requirements extend the shipped editor (#9, #43), Combined (#23) and decision
sheet (#10, #37). They govern the 1.0 target wherever the implementation descriptions below
still describe the earlier save gates, sentence-only merge, refresh or decision forms.

- **Capture and suggest (#48).** A member can save a question anchored to adopted text before
  supplying a change, then add wording and file the same item. Show its audience before saving.
  Preparatory work is committee-only, including on public and redacted instances. Preserve its
  identity, discussion and attribution through filing; internal discussion stays committee-only.
  Members with comment access can suggest exact replacement wording against a revision. The author
  (on a proposal with no author, such as an import, or whose author is no longer a member or the chair, the set's chair) can accept or dismiss it while drafting. If the target changes, review the suggestion again.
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
  outcome. For every structural selection (#51), flag recognizable internal citations affected by a selected deletion or numbering
  change and let the reader inspect the referring passage. Members decide the intended meaning. While a conflict leaves a document's numbering unknown, a citation whose target a selected edit deletes is still flagged (the conflicting changes are left unapplied for that check, except that a heading every side of a conflict removes counts as deleted); a citation that would only renumber is not checked, and Combined says so (decided 2026-12-10; #144).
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
While a proposal is drafted or once it is pending, a member can offer a saved suggestion, unanswered or declined, as an
amendment (widened from pending only 2026-12-24, #181), or the chair can open its exact wording in the pending preview and record what the committee agreed. Carry over
the suggestion’s target, source revision and author. A newer target requires a fresh comparison;
opening the preview never records agreement. If two people suggest wording against the same
revision, preserve both suggestions. Accepting one leaves the other available for review.

**Paste from the meeting (#25, #52).** Rehearse copying a real multi-paragraph passage from the
committee’s shared document and a wording change from Zoom chat. Show what will be used as plain
text, preserve meaningful paragraph breaks, and let the member correct the wording before applying
it. If tracked-change formatting was lost on the clipboard, the member must supply or verify the
intended wording. Never silently interpret brackets or strike markers as instructions.

**Release exercise (#39).** On one passage, save a question, add wording, accept a peer suggestion
and compare it live with two proposals. Have a second member share a newer revision while the first
has unsaved work. Resolve a genuine conflict, record the committee’s agreed wording and reproduce
that exact revision and manner in its report. Complete this without re-entering the proposal or
consulting a separate document. #25 settled the editing surface (§9 In place on Text). Authors can prepare and file
separate proposals from one passage (§9 Working passage, #46). To take part of an offered amendment separately, record agreed wording and file the rest as
its own proposal, or offer an amendment striking the disputed part (§5).

### Document first (decided 2026-12-05; #119)

A shared document wins a newcomer's first minute: they land on the text, see every change and
comment where it applies, and click to type. LibreCanon must match that minute before its own
advantage can be seen, then show the advantage at once. Proposals that formally collide are
uncommon, so the advantage shown is not conflict handling. It is two things a shared document
cannot do: every comment is filed under the proposal it is about, and a reader can see the text
with this change and that one made but not a third.

- **Land on the document.** Opening a set lands on its adopted text, not on the proposal list (§8).
- **Every change is already in the text** (decided 2026-12-24; #180). Each open proposal is drawn
  where it changes the adopted text, with a note beside the passage saying whose it is (§8 Text).
- **A sentence is changed by typing on it** (decided 2026-12-24; #180). A member clicks the sentence,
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

**First-minute test** (rewritten 2026-12-24; #180). On the public fixture, a chair who never opens
help goes from the landing page to Article XI by the contents list, opens #4.0's note, presses
**Change the wording**, changes one word and presses **Record as agreed wording**. One write is
sent, and the page says the proposal now reads as the committee agreed. A Playwright spec holds
this (§13).

**Stop rule.** The simulated comparison (#39) is repeated against an actual shared document
holding the same proposals, scored by task. If LibreCanon still loses on reading the text with some
changes made and others not, and on finding what was said about one proposal, narrow the product to a chair's tool
that takes proposals in from the committee's document (#119).

## 2. Decisions already made

| Decision | Choice |
|---|---|
| Storage | Cloudflare D1 (SQLite on Workers Free) is the sole runtime datastore for an instance (the optional updater Worker keeps its own records in one Workers KV namespace, §15): twenty-five `STRICT` tables holding settings, sets, adopted documents and their earlier base texts, member fingerprints and roles, the sign-in list's lease and out-of-step marker, proposals, immutable numbered revisions, comments, private passage ideas and suggestions, minority-report declarations and signatures, status/decision events, report rationales supplied after the vote, published editions, and the optional machine review's settings, latest results and hourly counts, plus the derived stored snapshot and the updater's two operational tables (§7, §10, §15, §20). A single Cloudflare Worker (`app/worker`) serves static assets and `/api/*`. |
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
| Stack | Vite, Svelte 5, TypeScript, Vitest. Hash routing. No UI framework required. |
| Slow devices | Viewers may be on old devices with spotty connections. Target: ≤ 100 KB gzipped JS on first load — a target, not a veto. A modern UI that costs more is acceptable if the shell still paints immediately and the app stays usable on Slow 4G; judge each addition on that test. The snapshot is fetched once and shown before any other request; an open passage editor then re-reads it every 10 seconds, less often once the record has been quiet (§9 Shared revisions, cost in #55). Measure with `vite build --manifest` on every release and record the shell and cold screen totals, counting each JS chunk once per load. Design for the people using the app. Decided 2026-11-12: design quality comes first. The application must be of award-winning quality, and the slow-device concessions give way where they conflict with that: self-hosted webfonts and designed motion are allowed (§8). What does not give way: the shell paints before the snapshot or any font arrives, text is readable in a fallback font at once (`font-display: swap`, no layout shift), and no third-party UI asset request is made (§10). Fonts and CSS do not count against the JS target; fonts have their own budget of 200 KB woff2. Measured 2026-12-12 (`vite build`, #101), including each screen’s static JS dependencies and the shell. The shell uses 124.32 KB raw / 46.67 KB gzipped JS and 38.93 / 8.85 KB CSS. A cold entry to Text uses 485.99 / 171.09 KB JS and Proposals uses 482.47 / 170.55 KB. Proposal detail is the largest cold entry at 590.34 / 202.94 KB. The shell paints before the snapshot, and Proposals loads without a layout shift and responds to a search on Slow 4G, so the over-target screen totals are accepted under the rule above. Woff2 fonts total 149.25 KB. The old eager JS bundle went from 118.06 KB gzipped in #11 to 212.06 KB at `a7699f0` and 269.66 KB at `ca41593`. Source maps traced the original growth mainly to editor and proposal detail work, New term, passage suggestions and published editions. The shell now loads the chosen screen after the snapshot and Help content when opened. |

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
docs/                           end-user docs; help pages (§18);
                                docs/design/DESIGN.md governs visual design (§8)
seed/birthday-party-2027.yml    a fictional party's proposals as exact edits (test fixture)
seed/lp-national-2026-test.yml  LP national multi-document test seed (§17)
seed/lprc-test.yml              LPRC Platform test seed: invented edits to a long Plank document (§17)
fixtures/<set>/                 <doc>/<id>.md (each proposal's full text of each document)
                                + combos.json (golden merges per document), rebase.json + rebase/, seed-import.json (golden
                                seed import); generated by `npm run fixtures`, never by hand
fixtures/lived-in.sql           a lived-in database for the invariant crawl (`e2e:lived-in`, §13), the hosted sample and the marketing page's pictures (§13)
fixtures/larkspur-closed-2028.sql  a second lived-in database, for the crawl only (`CRAWL_STATE=larkspur-closed-2028`, §13): two documents, a text adopted mid-year, a closed year
tools/bylaws2md.py              PDF text -> Markdown importer (pdftotext -layout input)
tools/check_release.py          refuses a release folder whose page and Worker versions differ (§15)
tools/lived_in_backup.py        puts the lived-in fixture's set into an Admin backup: a test instance's baseline to restore
app/worker/fixture.gen.ts       writes the static data/snapshot.json fixture through the real Worker (offline/tests)
app/worker/sample.gen.ts        writes the hosted sample's data from fixtures/lived-in.sql through the real Worker (§13 Hosted sample)
app/worker/fixtures.gen.ts      `npm run fixtures`: writes the golden merge, rebase and seed-import fixtures from the TypeScript
app/                            the Vite + Svelte 5 app; `core/` is framework-free
app/setup/                      the `librecanon` command (npm package; `setup`, `access`, `check`, `deploy`): Cloudflare REST client, one module per part (§15 Instance setup)
app/e2e/                        Playwright end-to-end tests (e2e/backend/: the real Worker + D1 behind a stub Access)
app/worker/                     the Cloudflare Worker serving static assets and `/api/*` against D1 (§10)
app/worker/schema.sql           the Cloudflare D1 SQLite schema (twenty-five STRICT tables, §7, §10)
app/worker/steps/               additive database steps an update applies itself (`NNNN-<name>.sql`; from the first public release also
                                the frozen `base.sql`; §15 Engine updates)
app/updater/                    the updater Worker an instance may run beside its site (§15 Engine updates): policy, run, Cloudflare API calls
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
- **Blank lines:** never two in a row, and none at the start of a document. Save normalizes
  them (§9); the seed import and the set import reject a base or proposal text that breaks the rule, so a
  merge is only ever given valid texts.
- List items like `(a) ...` are one per line.
- Abbreviation periods (`Sec.`, `Art.`, `v.`, `U.S.`, `Comm.`) do not end a sentence. The
  sentence splitter in `tools/bylaws2md.py` (`split_sentences`) is the rule; `app/core/edit/split.ts` is its TypeScript port.
- Location of a line = nearest preceding `##` and `###` headings. To determine which articles a
  proposal touches (`articlesTouched`, used for article grouping and the heightened
  `amendment_rules` / `ProcBadge` procedure badges), scan both the nearest preceding `##` heading
  at `i1` and every `##` heading inside the full `[i1, i2)` replaced span (§6).
- **Documents.** A set always lists its documents in `texts/<set>/config.yml` (and in D1 `sets` /
  `documents`) under `documents:`; a set with one document lists one. Each entry has `id` (stable:
  used in fixture paths, URLs and the snapshot), `file` (relative to the set folder on import),
  `title`, and optionally `kind`, `structure`, `amendment_rules` and `default_rule` (§15). A body
  may amend several documents together (the LP national committee's report amends the Bylaws and the
  Convention Special Rules, and single proposals change both: in the 2026 Bylaws Committee Report,
  Proposal 4 and Proposal 8 each amend Article 15 and Rule 8, and the national test seed encodes
  both; checked 2026-11-14), so a single proposal revision may change any of them in its
  `changes_json` array. Line numbers, edits, merges, redlines, conflicts and citations ("Rule 8
  Section 2") are all **per document**; a selection's status is the worst across its
  documents. A seed edit names its document with `doc:` (optional when the set has one).
- **Blanks** (RONR "filling blanks"): `[[name]]` in proposal text, e.g. `no fewer than
  [[X]] registered members`. Candidate values live in the proposal metadata (§5). Blank definitions
  and interactive candidate choices are always scoped per `(proposalId, blankName)` (in the URL as
  `blank.<proposalId>.<blankName>=<value>`), never flattened globally across proposals, so two
  proposals that both define `[[X]]` never collide. An unfilled blank reads as its label in square brackets, or "[to be chosen]" when it has none; its name and the `[[…]]` marker are never shown to a reader; the Combined view
  lets the viewer pick a candidate (part of the selection state). The merge treats `[[X]]` as
  ordinary text; substitution happens at render time (§6).
**Members never have to know this.** On save, the app re-splits edited paragraphs into
sentence lines with the same splitter (§9).

**Importing another document set:** `pdftotext -layout file.pdf raw.txt`, then
`tools/bylaws2md.py raw.txt --title ... --source ... --adopted ...`, then compare word counts
against the raw text (`wc -w`, or Admin's import, which reports source and built word counts, §15; the LPO import matched at 3,646 words). A source with no Article heading but numbered `1. Title` / `1.1 Title` lines, each a paragraph by itself, is decimal: they become `## 1. Title` / `### 1.1 Title` on the browser import's rules (§15), and everything before the first is kept as text except one line equal to `--title`. Expect to tune the
importer's regexes per organization; never hand-edit without re-running the comparison.

## 5. Proposals and amendments

### Amendment levels

A proposal is based on adopted text. "Amend this proposal" (`parent_id` = the proposal) makes an
amendment (first level, also called primary); an amendment to an amendment is the second level
(secondary). The app supports two levels of amendment
(a product limit, not a procedural rule): the Worker refuses a third (`400 third-degree`), Amend is
not offered on a second-level amendment, and the editor says why. Nor is it offered on an amendment while anything it amends is not open. Deeper changes go through **Record
agreed wording** (§1, #45). Any number of amendments to the same wording may be under consideration
at once. An informal suggestion becomes a formal amendment only if a member chooses that action. An
amendment is any set of edits to the proposal's wording; the forms of amendment (insert, strike out,
substitute) are not enforced, and what goes to the convention is the full proposed change. To take part of one separately,
record agreed wording and file the rest as its own proposal, or offer an amendment striking the
disputed part. Alternatives (#4.0 / #4.1, #5 / #5-alt) and blanks with candidate values (#4.1's X)
are separate mechanisms and do not count as levels. The app has no seconding and no limit on
debate or on how often a member speaks.

Passage suggestions and committee-reported consensus use §1. For external ballots, report-placement
votes and clerical corrections, the prompts describe the question the committee actually decided.

**Robert's Rules.** Most committees adopt RONR and use it loosely; the app follows that practice,
and RONR is background, not a requirement (decided 2026-11-22). A proposal is a main motion at convention, the two levels are primary and secondary
amendments (12:12), alternatives are substitutes considered in the order the chair arranges (57:6),
and blanks with candidates are filling blanks (12:92–113). Its committee informalities (no second,
49:21 applied by 50:25) match the app. Where the book asks more (one amendment pending at a time,
12:13; a separate vote on demand, 12:15), a committee that follows the book closely applies it itself.

### Proposal and revision records

Proposals and their revisions live in two D1 tables (`proposals` and `proposal_revisions`, §7, §10):

- Each proposal has a permanent `(set_id, id)` primary key for its cycle and a monotonic integer
  `number` (`UNIQUE` across the instance) used for compact API routes (`/api/proposal/<number>/*`).
- A single proposal may coordinate several passages within one document or across multiple documents
  in the set (§9); it has one working id, title, explanation and committee decision, not one of each
  per passage.
- Base: the set's adopted `documents` (`parent_id IS NULL`) for a proposal, or the parent proposal
  (`parent_id = <parent id>`) for an amendment.
- **Proposal ids are working letters.** The Worker assigns a new proposal the next unused letter of
  its set and cycle (`A` … `Z`, `AA`, `AB`, …) atomically inside the SQL transaction. The letter is
  permanent: never edited, never reused after a withdrawal, never renumbered, and it carries no
  meaning. A **report number** identifies an item in a report. Its position in the committee’s
  chosen order can change between editions. Retain the working ID alongside both (§17).
  Relationships live in metadata (`alternatives`, `parent_id`), not in the id. Letters restart each
  cycle; a carried-forward proposal gets a new letter and its `origin` records the old one
  ("C, 2027").
- **Location is a label, not part of the id.** Wherever an id is shown, the sections or planks the
  proposal touches are shown beside it ("C · Art. VII §5", "C · Art. VII §2–3"), computed from its
  text, so the label stays true when the proposal changes (§8). A section-based id was considered
  and rejected (2026-11-11): about a third of the test proposals touch several sections or
  documents or add a new one, and an id that names a section goes stale when the text changes.
- **Imported ids are kept.** Ids are free-form strings, so proposals seeded from an existing
  document keep the ids the committee knows (the fixture set: `1a`, `4.2`, `5-alt`).
- Amendment ids: `<parent id>.a<n>`, e.g. `C.a1`, `C.a1.a1`, `5-alt.a1`, assigned atomically the
  same way (not editable).
- **Immutable revision log (`proposal_revisions`).** Every creation, edit, rebase, fold or seed
  appends a new row `(set_id, proposal_id, rev)` with `rev = 1, 2, …` and advances
  `proposals.current_rev`. Past revision rows are never updated in place. Each revision row stores:
  - `editor_fingerprint` (server-side only) and `editor_name` (attested from the member's sign-in,
    or `'Seed import'` on seeded proposals, §10);
  - `reason`: `'create'`, `'edit'`, `'file'`, `'rebase'`, `'fold'`, `'seed'`, `'agree'` (wording the chair recorded as agreed, §5), or `'relate'` (the chair changed only `alternatives_json`, §5);
  - `title`, `sections_json` (array of `{ heading, text }`), `blanks_json` (map of blank name →
    `{ label, candidates }`), `alternatives_json` (symmetric array of proposal ids), optional
    `condition_text` (one line, displayed, never evaluated), optional `origin_text` (carried-over
    origin, §17), and optional `report_number` (a minority-report declaration is not a wording change, so it lives in `minority_reports`, not in a revision);
  - `changes_json`: array of `{ docId, baseSha, text }` across **one or more documents** in the set,
    where `baseSha` is the SHA-256 hex of the base document text (or parent revision text for an
    amendment) against which that revision was written.

`config.yml` (stored in `sets.config_json`) lists the set's explanation headings in
`template: [{ heading, role?, required? }]`; `role` is `rationale`, `proviso` or `notes`, so the
report export can find the proviso (the effective date) whatever the instance calls it. The editor
offers the headings in order. During drafting, missing required headings are flagged while save and
filing remain available. A new top-level proposal filed with a required heading still empty asks once first
("Add reasons" goes to the field; "File anyway" files it as before); an edit of an existing proposal keeps the
passive hint, and capture mode (§9) still blocks until the owed reasons are given. Typing a reason withdraws the question. Reports lists missing headings on included top-level proposals. Publication
requires an exact heading match with nonblank text. Amendments are exempt. A heading outside the
template is kept as written. The fixture set's template is Justification (rationale, required), Problems, Notes (notes);
the national committee's is Problem, Solution, Benefit, Proviso (proviso).

**Rationales after passage (#65).** Anyone with a role in the set may supply the report explanation
for one heading the template designates `role: rationale`, an alternate or non-voting member included
(decided 2026-11-28): a draft is a volunteer's text the chair reviews, not a vote, so it needs no seat's
authority (planned #64 seats alternates for votes only). The Worker accepts any role, but the page offers the box only to the chair and the proposal's
author (decided 2026-12-10, second simulated round); on a redacted instance, where the author is not shown, every member who may propose is
offered it. It is offered on a top-level proposal whose standing decision
puts it in the package (`POST /api/proposal/<n>/rationale {set, decision, revision, heading, expected,
text}`). Amendments and declared minority reports are not eligible (`400`; `409 minority-report`): a
minority report keeps the words its signers signed. The submission is bound to the standing decision
(`status_events.id`), the revision that decision voted, the exact heading, and the acceptance it would
replace (`expected`, 0 for none); its text (at most 10,000 characters, a body section's limit) never
changes. A person's new submission for the same decision and heading replaces their own one still waiting, so accepting the
replaced one is `404` (decided 2026-12-25, #186). The set's chair accepts one as written (`POST /api/proposal/<n>/rationale/accept {set, id,
decision, revision}`); acceptance takes no text and no authorship from the client. Both writes recheck
the role, an open proposal, the same decision standing (no event since other than a placement vote or
a count correction), the same set configuration and the same latest acceptance inside the guarded
batch, so exactly one of two competing acceptances wins and a stale request writes nothing
(`409 stale-decision`, `stale-voted-revision`, `stale-rationale`, `already-accepted`, `not-recommended`; `not-rationale` for a
heading the template does not designate). A reconsideration and a new decision need a new submission
and acceptance even for the same words. A submission is pending, accepted, superseded or stale, worked
out from its binding against what stands now, never stored. The Report, its required-heading check, the
interim report and a frozen edition all use one projection (`reportBody`): the voted sections, with the
latest acceptance bound to the standing decision and its revision replacing that heading's text, or
inserted in template order when the revision has none. An acceptance whose heading the template no
longer designates does not apply, and the check then reports the heading. The voted revision, its
blanks, condition, proviso and operative text never change here; they use the wording decision path.
Pending and superseded submissions and every submitter's identity are committee-only: they are read
through `GET /api/report-rationales?set=&number=` (any current role in the set, every visibility,
`private, no-store`, no fingerprint), never the snapshot, an edition or a download (§20). The snapshot
carries only the acceptances the Report uses, with the acceptor's name and time; a replaced acceptance,
one for a reconsidered decision and one on a proposal later declared a minority report leave the public
record (decided 2026-11-28). Once a proposal is declared a minority report, the committee read offers
neither submit nor accept and lists its acceptances as no longer in the Report; while editions already published keep
their own copy. `redacted` hides the name. The Report, its editions and the interim report print
"Explanation accepted after the vote by <name>, <date>." under the heading it fills.

### Status and committee decisions

Proposals and amendments share one status mechanism. The set's configuration lists the
vocabulary (the fixture set's, `texts/birthday-party/config.yml`):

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
- Flags, each optional: `default` (the status a new item starts in; one per kind), `in_package`
  (initial package placement for Select recommended and the Notice, subject to a later placement vote, §5),
  `carry_forward` (New term offers to carry these into the next cycle, §19) and
  `enables_fold` (an amendment in it can be folded into its proposal, below).
- An `id` is lowercase letters, digits and hyphens, unique in the list. `proposals.status_id`
  stores the current status derived under the decision and reconsideration rules below, not blindly
  the last raw event.
- Proposal statuses record the committee's stage. What the convention adopted is the text the
  organization publishes (§19); a config may add outcome statuses ("adopted at convention",
  "failed", "not reached") for the record. Carry-forward sets `ratify` on a first-passage item
  (§19); it is not the kind's `default`, which is where a new item starts.
- `roles` on a status definition names who may record it (§10). Without `roles`, only the `chair`
  may (decided 2026-12-10, second simulated round: members were offered **Set status** and
  **Record the committee's decision** that only a chair uses; before that, absent meant member or
  chair); `roles: [member, chair]` opens a status to members. The page offers no result and no
  **Set status** to someone who may record none of the statuses, or only the one the proposal already has
  (decided 2026-12-25, #184), and the Worker refuses a status the role may not record
  (`403 forbidden`). Someone who is not the chair and whose role a deciding status names sees only the
  outcome buttons, and only while the vote is open (decided 2026-12-24, #182); an amendment they record as adopted waits for the chair to fold it.
  The fixture set names the chair on `recommended`,
  `not-recommended`, `adopted`, `rejected` and `ratify`: every status that decides
  something or puts a proposal in the package. Planned (#64): explicitly delegated
  transcription of external decisions in that set (§10).
- **Decision meaning is explicit** (decided 2026-11-14): `decided: true` means the status records a
  substantive committee decision; absent or false means an ordinary workflow status. `roles`
  controls only who may record it, never whether it binds wording or locks an item. Package and
  fold flags keep their existing purposes, not permission or decision inference.
  A chair-only administrative status is not a decision unless explicitly marked. A decision's
  wording binding, outcome presentation and decision lock follow `decided`, regardless of whether
  `roles` names its recorder. The fixture set keeps all seven names, the five decisions naming the chair.
  An ordinary status change cannot clear a decision lock or replace its outcome; use the authorized
  reconsideration path. There is no fallback that infers decision meaning from `roles`.
- Recording a status or procedural event appends a row to the D1 `status_events` table (`event_kind`:
  `'status'`, `'consider'`, `'return_to_drafting'`, `'agree'`, `'withdraw'`, `'restore'`, `'fold'`,
  `'cycle-closed'`, `'placement'`, `'correction'`, `'held-over'`, `'hold-undone'` or `'assigned'`), holding the `recorder_fingerprint` (server-side), attested `recorder_name`,
  `recorded_date`, `status_id`, optional `note`, `ballot`, `tally_json` (`{ yes, no, abstain }`),
  `roll_json` (array of `{ member, vote }` where `vote` is `yes | no | abstain | absent`),
  `without_objection`, `consensus`, `as_amended`, `reconsiders_event_id` (foreign key to the reconsidered
  `status_events.id`, serialized in `Snapshot` as `Recorded.reconsiders`: the stringified target
  event id or `recorded_date` label), `bound_rev`, and `from_rev` (on `agree` only: the revision the agreed wording replaced).
  The `status_events` rows in order produce `statusHistory` (`status`), `considerationHistory`
  (`consider` begins, `agree` records agreed wording and `return_to_drafting` releases; a release's `authorization`, an agreement's note, and a consideration's note (required when it reopens a decided level above) is the row's
  `note`), `stateHistory` (`withdraw`, `restore`, `fold`, `cycle-closed`, `held-over` with `held_to` as `to`, and `hold-undone` with `target_event_id`, the hold it takes back, as `undoes`, and `assigned`), `placementHistory` (`placement`,
  with `target_event_id` the decision it concerns, `placement`, `carried` and `question`) and each entry's
  `corrections` (`correction`, attached to the event `target_event_id` names; `note` is the reason and
  `ballot` the source). Placement votes and corrections change no status or lock. The latest
  valid transition sets `proposals.status_id` and `proposals.lock_state` (`'draft'`, `'considering'`,
  or `'decided'`), subject to the decision and reconsideration rules above and below. A later
  ordinary entry cannot supersede an unreconsidered substantive outcome or its lock; retain that
  decision separately in history and outcome presentation. An authorized `reconsiders` record
  returns the item to its kind's default and releases the earlier lock. Routine status records may
  omit optional fields. New substantive decisions also require the exact-wording binding below.
- **A decision is the committee's, and is shown that way** (decided 2026-11-12, from RONR and from the
  national LP committees' practice, see "Practice this follows" below). A result is recorded
  with one button per outcome, named by the set's own label ("Recommended"), once the vote is open (below), and never
  through "Set status": the chair or recorder writes down what the committee voted, they do not decide it. Wherever a decided status is shown with room for it
  (the proposal page, the reports, a list row at wide widths), it carries its outcome the way committee
  reports print it, with the count in words so nobody has to remember which number is which (a person misread a bare 1–2–0 aloud, #148):
  "Recommended 9 yes, 3 no, 1 abstain · 3 Mar 2026", "Recommended without objection",
  "Recommended as amended 11 yes, 2 no, 0 abstain". One formatter (`tallyWords`, `core/decision.ts`) writes every count: the chip, the stage card, reports, editions and the New term list. A corrected count reads "Recommended 8 yes, 3 no, 1 abstain · corrected", and a
  placement is words in the same chip: "· if time permits" (still gold) or "· removed from report" (quiet,
  not gold), so colour is never the only signal (§5, DESIGN §3). `without_objection` records unanimous consent and excludes `tally`
  and `roll` (a status event with both is treated as `without_objection` unset). `consensus` records a
  consensus the chair reports, prints "by consensus", and excludes `tally`, `roll` and `without_objection`
  (a CHECK, and the restore check): it is the committee's own account of how it decided, not a count and not formal consent. `as_amended` is set by the
  Worker when the proposal has folded amendments at the time of the decision; the app does not ask (decided 2026-12-24, #182, replacing
  the tick box of #107). It reads "as amended" after the status's name. Where the status is decided, applies to proposals and is not `in_package`,
  it reads "<status name>, with its amendments" (and "· with its amendments" after a count), since "Cut as amended" read as a kind of cut; the status's
  configuration decides this, never its id. A frozen edition keeps no status definitions, so it marks such an entry `keptOut`.
- **Voting and quorum guidance** (decided 2026-11-14; corrected 2026-11-21 against RONR). Committee
  recommendation requirements, committee quorum and convention adoption requirements are separate,
  explicitly labelled rules. Each states its denominator and governing-rule basis, in plain language.
  The organization's own rule, configured for it and for the particular body/set with its `basis`,
  wins. **Where none is configured, New term shows the parliamentary authority's default, labelled as that
  default and never as the organization's rule** (the defaults shown come from RONR, §15, labelled
  "Robert's Rules default, if your bylaws adopt it"): the committee
  quorum is a majority of its members unless the bylaws, the parent body or the motion that
  established the committee say otherwise (RONR 40:5, 50:21), the president, when ex officio, not being counted
  (50:16), and business done without a quorum is null and void (40:6); a committee recommendation
  is an ordinary motion decided by a majority vote, more than half the votes cast, abstentions and
  blanks not counted, a tie lost (44:1; the chair may vote, 44:12, 49:21(7)); adopting a bylaw
  amendment, with no rule in the bylaws, needs previous notice and a two-thirds vote, or a majority
  of the entire membership (57:1(1), 35:2(7)). A tally does not establish attendance, eligibility
  or quorum, and an `alternate` or `nonvoting` person is not a member for these purposes (a vote
  cannot be transferred, 45:70). The recorder confirms the applicable rule and records the outcome
  reached outside the app. LibreCanon does not infer passage, reject a recorded outcome or certify
  quorum from counts alone. Document `amendment_rules` / `default_rule` describe convention
  adoption, not committee passage. Where the requirement depends on the action (for example,
  deleting a whole platform plank versus adding or amending one), article matching alone cannot
  select it: show the applicable alternatives and have the recorder confirm the rule, without
  building a parliamentary decision engine. A requirement RONR has no default for (a platform
  plank's adoption rule) reads "Rule not configured". Organization-specific values belong in
  configuration, not in engine code. A proposal's full record shows the configured recommendation rule in one line once its
  vote is open, and nothing when none is configured; the step itself shows no rule (decided 2026-12-24, #182). RONR's defaults are background, not the organization's,
  and live in `core/decision.ts` with their paragraph numbers in a comment.
- **The tally is the vote on the question as put.** Record the motion and counts in their original
  direction. A yes to remove an item from the report supports removal. The recorder states whether
  that motion carried; the Worker never works it out from the count. A placement vote
  (`POST /api/proposal/<n>/placement`) records the question as put, the placement it proposed
  (`primary`, the main report; `reserve`, if time permits; `cut`, removed from the report), whether
  it carried, its manner (count, roll call, without objection or by consensus, as for a decision; the sheet preselects none),
  date, reference and note. It names the standing decision it concerns and is bound to its revision.
  It keeps the original recommendation, bound wording and vote in history, and changes no status or
  lock. Only a top-level, open proposal whose standing decision has an `in_package` status can be
  placed (`409 closed`, `409 not-decided`, `409 not-in-package`, `400` for an amendment): whether the committee
  recommends an item at all is a decision, changed by Reopen and a new decision. The effective
  placement is that of the last carried placement vote on the standing decision, else the main
  report; a placement vote on a decision later reconsidered no longer applies, and a new
  recommendation starts in the main report. Select recommended, Combine's Load recommended proposals, the
  Report, the Notice, the interim record and published editions all use it. A carried cut removes
  the item and its amendments from the package and Notice and leaves it under "Other proposals" for
  handover. A failed cut leaves its placement intact. A reserve recommendation stays in the package
  and Notice, labelled "If time permits", in its place in the report order. The request names what
  the chair saw when the sheet opened: the standing decision (`decision`), its wording revision
  (`expectedRev`) and the latest placement vote on it (`expected`). A decision reconsidered and
  recommended again on the same wording since is refused whole (`409 stale-decision`), and the sheet
  drops that draft (a kept draft belongs to the decision it was opened on); a stale placement is
  `409 stale-placement`. After either refusal the app reads the record again.
- **Clerical corrections.** `POST /api/proposal/<n>/correction` appends a correction of a miscopied
  count or roll on a decision or a placement vote: the event it corrects, the corrected tally or
  roll (a roll's own count wins and is stored as its tally), a required reason and source, the
  date given, the recorder and the time. A correction is always a count (`400 votes-required` when no
  vote is cast). It
  changes nothing else: never the outcome, manner, date or reference, and a consent or consensus
  record has no count to correct (`409 nothing-to-correct`). It is accepted in any state, since it
  changes no state. When `yes > no` holds for the corrected count and not the one it replaces, or the reverse,
  on a decision or a placement vote, the form warns that the correction leaves the decision (or the placement) as it is and sends it only on a press of
  **Correct the count anyway** (a decision's form offers **Reopen** there too); the Worker accepts it, reading no result from a count.
  The latest correction's count is the record's count; displays mark it
  "corrected" and the history keeps the original. The request names the latest correction the
  chair saw (`expected`): a duplicate from two tabs, a double click or a lost response is refused
  whole (`409 stale-correction`), and an unchanged record is `409 count-unchanged` (the same counts,
  and the same votes by member when a roll is sent; a tally equal to a roll's count is no change). The original
  row is never updated, and already published editions keep the count they published. A change in
  the committee's actual decision requires its own decision record.
- **Who records them.** The set's chair alone records placement votes and corrections, as for
  consideration, reconsideration and agreed wording. Planned (#64): both extend to a designated secretary.
- **Where the vote happened.** Whether a vote outside a meeting (an email ballot, say) is valid is
  the organization's rule, not the app's; the app makes no claim about it. The `ballot` reference is
  a pointer to the record, not proof that the vote was authorized or valid. (Background: under RONR a
  committee acts at a meeting with a quorum unless its bylaws authorize otherwise, 9:30, 51:2.)
- **External question in progress (planned, #62).** At consideration, the exact question and
  revision will be identified. The recorder may supply its external ballot reference, sponsors and closing time with
  zone. Each outstanding question will be listed by working ID, title and reference. A plain-text notice
  and a stable link to the bound wording can be copied for an email thread, agenda or chat. The motion
  stays separate from any illustrative combined result. A returning reader will see the cited version and the recorded
  result when available. Existing sign-in and visibility checks apply. The committee conducts and
  closes its own ballot. Sponsor counts, time limits and vote eligibility come from its rules.
- **A decision binds exact wording** (decided 2026-11-14). Every new substantive decision
  (`decided: true`) or formal consideration (`event_kind = 'consider'`) on a proposal or amendment
  records `bound_rev = current_rev` on the `status_events` row, permanently binding that immutable
  `proposal_revisions` row (`rev`) and each affected document's `baseSha` across all affected
  documents. For a proposal the base is the adopted document's `sha`; for an amendment it is the
  parent's revision against which that amendment was decided.
  The bound revision row also freezes the blank definitions (labels and candidate lists) as part
  of that revision: under RONR §12, filling a blank before adoption amends the text as a new
  revision first, while an unfilled `[[blank]]` remains visibly unresolved (and carries its
  candidate list into the convention Notice), never silently filled from a reader's exploratory
  picks or a default.
  Because `proposal_revisions` is an append-only table in D1 (and included in full in every portable
  Admin backup archive, §7, §11), the decision's exact wording remains readable after later edits,
  folds, rebases, withdrawals and term changes.
  **Viewers read bound wording from the snapshot** (decided 2026-11-14): `/api/snapshot` resolves
  each binding from `proposal_revisions` at `bound_rev` and stores that revision's edits beside the
  decision or consideration entry (§7), so "View decided wording" works for every viewer, signed in
  or not, with no extra request. A binding whose edits equal the proposal's current edits stores the
  marker `"current"`, not a duplicate copy. A binding whose revision cannot be resolved is shown as
  "Exact wording unavailable"; the reader never falls back to the current `current_rev`.
  **The Proposal screen lists every revision of the wording since filing** (rev, date, editor, with "View wording" opening the comparison with the revision before it) on request, from `GET /api/proposal-wording?revisions=1&set=&number=` (the open read, §10, same visibility gate, `private, no-store`); revisions before filing stay committee-only (§20) and `redacted` shows the editor as "Committee member".
  A later revision never transfers an earlier vote to new wording. The page distinguishes the
  wording attached to a decision from the proposal's current wording and lets members open it;
  a later committee-approved amendment has its own `bound_rev` decision, without rewriting
  the original vote. A decision without a `bound_rev` (history imported or restored without one) is labelled
  "Exact wording not recorded"; the reader never guesses their wording from today's revision.
  This binding does not change when an author may edit or withdraw (§5 below).
- **Three kinds of status, by what they do,** which is also how they are drawn (§8, DESIGN.md §3):
  undecided, decided and in the report, or decided and outside the report. For a decided proposal,
  use effective package placement (`in_package`, then any carried placement vote, above). For a decided amendment, use `enables_fold`. A proposal the committee
  does not recommend is settled, not condemned: it is drawn quietly, and it leaves the report's main
  body for the appendix (§18). Labels stay the organization's own ("Adopted", "Approved" and "Passed"
  are all in use for the same thing).
- **Drafting and formal consideration** (decided 2026-11-14; replaces the earlier
  "editing and withdrawing follow the vote" rule). The author may freely revise or withdraw a
  circulating draft (`lock_state = 'draft'`); informal discussion alone does not freeze it. When a
  revision is formally put before the committee, in a meeting or by an external ballot, the
  chair chooses **Open the vote** (`event_kind = 'consider'`; called Mark under consideration until 2026-12-24, #182), setting
  `lock_state = 'considering'` and binding `bound_rev = current_rev` as above. Author Edit, Rebase
  and Withdraw are then absent in the UI, and the Worker refuses them (`409`). This applies to
  proposals and amendments independently: the lock keeps the wording the committee is weighing from
  moving under it.
  Any number of amendments, at either level, may be under consideration at once, whether or not the
  wording they amend is; below a decided level this reopens that decision (below). A proposal or amendment is not decided while an amendment to it, at any level below, is under
  consideration (`409 amendment-pending`, a data-integrity rule): the amendment is written on that
  wording, and deciding or replacing it would strand the amendment. It is checked inside the write's
  transaction. The author's own Edit is refused the same way when it changes the wording or the blanks; the title,
  explanation and alternatives stay editable, the editor says so, and typing on the Text offers the author an amendment instead.
  A document sent as its base has it and a blank no text uses are not wording. **Update to the current text** is not refused: it
  carries the author's same change onto the new adopted text. A proposal that is behind is updated first, since an edit of it
  sends the wording on the new text; so is one an amendment is typed on, and the card says so. If the new adopted text touched the sentence the amendment changes, folding the amendment in later can
  answer `409 fold-conflict`; no text is lost. Once the proposal is on the new text, the app says which amendment no longer fits and does not offer to adopt or fold it (**The chair's step**, below).
  Members may still propose amendments to the fixed wording; doing so does not unlock the parent.
  An adopted amendment may be folded through the committee-authorized `/api/proposal/<n>/fold` path,
  preserving the earlier wording at its `bound_rev` and appending the resulting parent revision;
  ordinary author edits and base updates cannot silently replace the wording under consideration.
- **Record as agreed wording** (`POST /api/proposal/<number>/agree`, `event_kind = 'agree'`; #45): what committees actually do. The
  chair previews wording against an item (typed, pasted, or a saved suggestion, §9) and, when the committee agrees, records it in one
  action: `{set, expectedRev, changes, blanks?, title?, note?, date?, suggestionId?}`. Only the set's chair can record the agreement, including on an item they authored.
  The handler checks the chair role before reading the proposal. It appends a `proposal_revisions` row (`reason 'agree'`, the chair as editor) holding the
  agreed wording and blanks, with the explanation, alternatives and condition carried over, and the title too unless the chair sends one (an automatic title is written again), and an `agree` event naming `from_rev`
  (the replaced revision) and `bound_rev` (the agreed one), the recorder, the date and the optional note. Nothing is decided, voted or
  moved: the item keeps its number, parent, status and lock (`deriveState` ignores `agree`), the prior wording stays in
  `considerationHistory`, and on an item under consideration the agreed revision is the wording under consideration from then on (a later
  decision or Close the vote binds it). It is allowed on any open, undecided item, a draft or one under consideration; refused with
  `404 not-found`, `409` `closed`, `decided`, `stale-revision` (the revision confirmed is not the current one: another edit, agreement or a duplicate
  submission), `amendment-pending` (an amendment to it, at any level below, is under consideration and is written on the old wording), `amendment-adopted` (an adopted
  amendment waits to be folded in; fold it first), `text-unchanged`, `conflict` (a release or another change landed between the check and the commit and left the item eligible), and, for
  wording written on a base that has moved, `stale-base`, `parent-closed` or `400 unknown-document`. One batch re-checks the chair role, the
  proposal's state, lock and revision, that no status event has landed since, that no amendment at any level below is under consideration and no child amendment is adopted-but-unfolded, that a suggestion used is still open, and the base
  hashes, so a lost race writes nothing and is explained by a fresh check. Blanks are taken as sent (none sent means none) and only the wording, the blanks and a sent title are validated; a title without new wording is refused (`text-unchanged`). With `suggestionId` (`404`; `409 suggestion-reviewed`; `409 suggestion-wording-changed` when the wording does not touch its document), the committee-only suggestion is marked
  reviewed and applied in the same batch (it reads “Used in the wording <chair> recorded as revision N”); its id and author never reach an event,
  the snapshot, an edition or the interim report. Package proposals shown beside the wording for comparison are never part of the recorded
  `changes`. The formal paths (Close the vote, a counted decision, without objection, Amend) are unchanged and secondary;
  RONR conformance is not a requirement (decided 2026-11-22, the project follows how small committees work; #57).
- **Close the vote** (`event_kind = 'return_to_drafting'`; called Return to drafting until 2026-12-24, #182) is a chair action before a substantive
  decision, not a unilateral procedural override. The chair records that the committee agreed to
  reopen the wording (`lock_state` returns from `'considering'` to `'draft'`) for revision or
  withdrawal, and how it agreed. The record identifies the pending
  `bound_rev`, who released it, when, and the non-empty authorization. Author editing is available
  again; placing revised wording before the committee freezes a new `bound_rev`. The earlier pending
  wording and release stay in `considerationHistory`, and the action never discards child amendments
  or decisions.
  These actions record business conducted outside the app. The meeting bar (below) walks the chair through the agenda; it opens no ballot and counts no quorum, and it tells only the set's committee that a meeting is on (**Members' line**, below). While one is on, a proposal page in the same browser says so to the chair and links back to the text, where the bar is. Straight after a **Reopen**, its reason starts as the reopening's reason, to edit; once the vote has been closed or a result recorded since, or the reopening was an Undo, it starts empty.
- **The chair's step** (decided 2026-12-24, #182; it replaces the decision, consideration, Undo and fold sheets). What the chair can record next is
  drawn in the proposal's note on Text, in each amendment's row inside that note, and on the full record: one component in three places, and in the meeting's bar for its current item, because
  a proposal with no edits in the open document, or an amendment to an amendment, would otherwise have nowhere to be decided. It shows the first of these that applies:
  1. **Decided:** **Correct the record** when the decision that stands has a count; then, at the far end of the row (never where **Open the vote** stood), **Fold in** when the item is an adopted amendment whose proposal is undecided and nothing keeps it from being folded, and **Reopen**.
     What keeps it is said instead, naming the deepest amendment to settle: "Decide #7a.1 first…", "Withdraw #7a.1 first: #7a already has this wording.", "Fold #7a.1 in first…", "Reopen #7a first: #7a.1 is adopted and not yet part of its wording.", or "#7a is adopted but no longer fits #7 as #7 now reads. Reopen it first."
  2. **An amendment comes first:** "Decide #7a first: it changes this proposal." while an amendment is undecided and not held over (on an amendment, held over or not), or while any amendment below, at any depth, has
     its vote open; "Fold #7a in first: it is adopted and not yet part of this wording." The Worker refuses only part of this (`amendment-pending`, above); the step covers the rest. Where that amendment waits for one of its own, the step names the deepest.
  3. **Vote not open:** **Open the vote** and **Hold over**, with "Opening the vote freezes the wording until you record the result. Members see it here; nobody is emailed."
  4. **Vote open:** one button per outcome (the set's deciding statuses, `eligibleStatuses`), then **Hold over** and **Close the vote**.
  **An amendment that no longer fits its proposal** as that now reads (its change conflicts, and the proposal is neither behind, decided nor a minority report) can still go to a vote and be rejected or held over, but no route offers an outcome with `enables_fold`, because the fold would be refused after the adoption was recorded (decided 2026-12-28).
  The step says so and names only the ways out its page offers: **Record as agreed wording**, **Update** while no vote is open, or, when its earlier wording cannot be read, rejecting it (where the set has such a result) or withdrawing it, once the vote is closed. In a meeting the bar links to its page, and an item decided before the meeting joins the agenda, before what it amends, when the chair goes to it from another item's step. While the proposal is itself behind the offer stays, since the Worker's answer can differ.
  A result between meetings is therefore recorded while the vote is open, so members have seen the frozen wording first, except one already made elsewhere (below). The Worker still accepts a decided status on an item whose
  vote is not open; the app sends one only in a meeting (below) and from **Record a decision already made**. Below a standing decision it refuses one (`409 parent-decided`, checked again in the batch), because only **Open the vote** reopens that decision (#187). Decided 2026-12-27: beside **Open the vote** the chair also has **Record a decision already made** (not below a standing decision), for a result the committee reached before anyone opened the vote here: it shows the same results, with the date and name, and writes the same single status event. No vote opening is written. An outcome opens a short form: **Decided on**, **Decided at or by** (optional), for a result that turns a proposal down (never an amendment's) **Reason** (optional, at most 500 characters, printed in the interim report; offered in a meeting too), then **Without objection**, **By consensus**, or a count with
  **Record count**; each of the three records at once. The date starts as today and the name empty. After a result has been recorded for this set since the page was loaded, **Same as the last one: <date>, <name>** fills both; they are kept in memory only, and a meeting's bar neither shows nor changes them. A name is shown as typed, with "ballot" before it only when it is a bare number. The form names a competing proposal already in the package. Everyone who can read the note sees, in words and without names, that the vote is
  open and since when, the result, a hold-over, and what was recorded earlier; the full record says who.
- **The meeting** (decided 2026-12-25, #183). On Text the chair presses **Start meeting** and a bar at the bottom walks through what is left to decide, one item at a time.
  - **A view over the record.** The browser keeps where the meeting is (§20); D1 holds only the decisions. It is dropped when the record, read again, has no event as late as its start (an older backup was restored) or the reader is not the set's chair. A second device or a second chair sees the record and the members' line, not the meeting.
  - **Members' line** (decided 2026-12-27, #188). While a meeting is on, anyone with a role in the set, and an admin, reads "Before the committee now: #4.2 Title" on Text, Proposals and a proposal's page, linking to that item's note on Text; never the public, on any visibility, and not the browser whose bar is up. It follows the bar: a result or a hold-over moves it with the chair, a held item leaves no trace on it (its own note says until when), and **End meeting** removes it. An item the reader's copy of the record does not have shows no line. The reader asks every 30 seconds while the page is in view, and reads the record again when the item changes. The bar sends the item when it changes and when it comes up, after it has stood a second (at once when the meeting ends). A send that fails is tried once more after 10 seconds, and nothing about it reaches the chair; the list of a meeting ended that day sends the take-down again when it comes up or is dismissed; an older list sends nothing, since the line may by then be another chair's. A bar coming up on a meeting started on an earlier day sends nothing until the chair moves. An amendment's line links to its top proposal's note, a change to no text to the proposal's page. Signing out leaves the line up until the meeting ends or 12 hours pass. Two chairs of one set share one line; the later send wins. Demoting or removing a chair of the set takes the line down.
  - **What the bar shows.** The count and **List of items** both open the agenda, scrolled to the current item. Picking the current item there, or closing the editor, brings that item back into view. **Next** and **Previous** (spoken "Next item", "Previous item") walk the whole agenda, decided and held-over items included and marked as such; Next does not wrap, and on the last item the bar says how many earlier items are left, or "Nothing is left to decide." While the current item can be amended its step links to **Another version** (spoken "Propose another version"); on another item's note its result buttons are preceded by "This is #4.2, not the item in the bar." Every write from the meeting is dated the chair's own day. Where the current item competes with others, the text draws its version, so the committee sees the words it is voting on. The step leaves out "The wording is frozen.", since the wording can be changed at the table (decided 2026-12-25, #184).
  - **Agenda.** Every open, undecided item whose ancestors are open and not decided against, less those held over past today unless the vote is open or the item amends an amendment. Top-level items in the set's `report_order` come first, in that order; the rest follow by document order, then place in the text, amendments before their proposal, items with no place last. It is fixed at the start; an item that comes up meanwhile joins it, and none is dropped or moved. An item left undecided at the end is therefore on the next meeting's agenda without a hold, and the bar's **Hold over** form says so (decided 2026-12-27, #189).
  - **One step.** The bar holds the chair's step for the current item, and that item's note and amendment row do not repeat it. An item whose vote is not open takes a result directly, because the committee is looking at the wording: no Open the vote, no date and no ballot field, and no Close the vote. An amendment to a decided proposal still needs **Open the vote** first, since that is what reopens the proposal.
  - **Going on.** A result or a hold-over goes on to the next item still to settle once it is confirmed saved, or, when its answer was lost, once the record shows exactly what was sent. Agreed wording stays on the item, which is still to be decided; on the current item **Record as agreed wording** is the change card's first and gold button, because at a meeting that is what the chair types for. An adopted amendment also stays, and is folded when the chair leaves it (Next, Previous, a jump, Undo of another item or End), so that a misclick can be undone before the words move. A refused fold is said once with **Fold in**, and leaving again goes on.
  - **Undo** reaches only the last thing recorded from the bar. A hold-over is taken back (below), and the item is on the agenda again, while no later hold-over, agreed wording or decision has been recorded. A decision is reached while it stands, is not folded and nothing later (a hold-over, an agreed wording) has been recorded; undoing it is a reopening with the reason "Recorded in error", and it returns to that item. When it would reopen a decision above too it opens the reopening form with the reason empty, because that reason goes on both.
  - **Unsent typing** refuses Start, Resume, Next, Previous, a jump, Undo, End, a hold-over and every result with "Propose or discard your change first." Words typed in the bar's own form refuse Next, Previous, a jump, Undo and End with "Record what you typed, or press Back, first."; an open form with nothing typed does not.
  - **For the minutes.** End meeting puts a list above the text, one line per item. The line gives its parts in the order they happened, ending on what stands: each result with its manner and count, one agreed-wording part per proposal for the whole meeting, from before the first agreement to after the last (now “…”; was “…”, or adds “…”, or strikes “…”; “wording agreed, unchanged in the end” when they cancel), a hold-over not taken back and not followed by the opening of the vote in the same meeting, with its date and reason. It is read from the record between the start and the end, not from what was pressed. A result of this meeting that was later reopened follows as a note on the same line ("was Recommended, 2 yes, 6 no, 0 abstain, reopened (reason)"), as does a reopening of an earlier decision, whose result is named as that ("was Recommended, 7 yes, 2 no, 0 abstain, at an earlier meeting, reopened (reason)"); an item whose only change was a result recorded in error and taken back ("Recorded in error") has no line, and the full record keeps both. The line also carries a count corrected on an earlier decision and a vote closed without a result, each with its reason; a withdrawal made during the meeting and not restored within it is given with its reason, and the amendments withdrawn with it are counted in it ("withdrawn, with 2 amendments"). **Copy for the minutes** copies the lines under a heading with the meeting's date: the day it was started, kept with the meeting. The list stays across reloads until the chair dismisses it or starts another meeting; starting one over a list that has lines and has not been copied asks first ("The list for the minutes has not been copied. Starting a meeting clears it.", **Start the meeting** or **Go back**). Until then **Resume meeting** takes the meeting up again where it stopped, and its minutes go on as one list. Under the list, one line counts results dated that day and recorded outside the meeting. **Dismiss** on a list not copied in this visit asks “Close the minutes without copying them?”
- **Dates.** Only a result asks for its date, today by default (in a meeting it does not ask: the date is today). Opening, closing, holding over, reopening, correcting and folding are dated the day they are recorded (decided 2026-12-24, #182).
  The step refuses a date before 2000-01-01 or after the recorder's own today before sending it; the Worker refuses any date outside 2000-01-01 to a day past its own UTC day as
  `400 bad-date`, so the app can say "check this device's clock" when the two disagree. A refused form keeps what was typed (#148).
- **Observers see why there is no vote button** (#148): a `nonvoting` or `alternate` member on a proposal page reads "You can comment, but your role does not include voting." Nobody votes on the page itself (the chair records the committee's vote, above); the line only explains the absence to someone looking for one.
- **Held over** (`event_kind = 'held-over'`, decided 2026-12-09) is the chair's record that the committee put an open, undecided item
  off to a later date without deciding it, from the step, with a date and a reason (`POST /api/proposal/<n>/hold-over {set, to, note, date?}`): `held_to` is that date (no earlier
  than the meeting's `date`, which follows the same rule as a decision's), and the note is required. It changes no status, lock or
  state; it is listed in `stateHistory` (with `to`) and, while it is the item's latest state entry that stands and the item stays open and undecided,
  the proposals list shows "Held over until <date>", and "Back on the list since <date>" from that day, and Reports lists it under "Held over"; from that date it goes back to "no recorded decision".
  From the date itself it is no longer held: the note's chip no longer says "Held over", its line reads "Back on the list since <date>" without the reason and is not listed under "Earlier:", the contents count the item
  as open again, and an amendment whose hold has passed must again be decided before its proposal's vote. The chair's "Waiting for you" lists a held-over item from its date on. Opening the vote or reopening after a hold lifts it; once decided, only History shows it. Until then a hold wins over an open vote: the Report and the contents count the item as held over, though its note and its status chip also say "Vote open" (decided 2026-12-25, #182). **Next call** lists the held-over item and every open amendment to it (an amendment is on the call's agenda with its proposal, #148). A decided or closed item is
  refused (`409 decided` / `closed`), and a status changed by another session after the read is refused `409 status-changed`.
  **The chair takes a hold-over back** from the meeting's bar (decided 2026-12-25): `POST /api/proposal/<n>/hold-over/undo {set, event, date?}` appends a `hold-undone` event naming the hold.
  Both stay in the history ("Hold-over taken back"); every reader of what stands drops the pair, so an earlier hold stands again. It changes no status, lock or state.
  It is refused `400 bad-request` / `bad-date`, `403 forbidden`, `404 not-found`, `409 closed` / `decided`, and `409 hold-changed` when `event` is not a hold on the proposal or
  a later `held-over`, `withdraw`, `restore`, `fold`, `cycle-closed` or `hold-undone` was recorded, so a second send writes nothing.
- **After a decision** (`lock_state = 'decided'`), the text remains locked against ordinary author
  Edit, Rebase and Withdraw (`409`), except that Update may restate the same change on a newer adopted text as a
  rebase revision; the decision stays bound to the revision it was taken on (for a passed-first item, below, the first-passage wording). Its vote cannot simply be closed: a change requires the
  appropriate committee-authorized amendment or reconsideration process, retaining the earlier
  decision. **Reconsider** (the button reads **Reopen** since 2026-12-24, #182, "Undo this decision" before; decided 2026-11-21, replacing "returns the item to draft"; restated by #57):
  a `reconsiders` record (the chair's, with a note of how the committee agreed to reopen it) cancels
  the standing decision and puts the question before the committee again as it stood before the vote: the item
  returns to its kind's default status and to `lock_state = 'considering'`, on the same bound
  wording (the reconsidered decision's `bound_rev`), open to debate, amendment and a new decision.
  It is not a draft: the author still cannot edit or withdraw it, and **Close the vote** (above,
  when the committee agrees to reopen the wording) is how it is released. A new decision binds `current_rev` as any
  decision does. Reconsider is for changing the decision itself: removing an item from the report is
  a placement vote and fixing a transcribed count is a correction (above), neither of which reopens
  the wording. The chair records how the committee agreed in the note; the app does not run the
  vote. A decision can be reconsidered at any time until the cycle closes (New term); publishing a
  Final edition does not stop it, and a later change goes out in a Supplement (decided 2026-11-29).
  Reconsidering an amendment also reopens every decision that stands above it (its proposal, and a
  decided first-level amendment above a second-level one) in the same write, each as its own
  `reconsiders` record with the same note, recorder and date, because the wording those decisions
  bound changes with it (decided 2026-11-29). The Reopen form names them, and for each decision
  it reopens (its own included) lists what stops counting: a carried placement vote, accepted report
  explanations and open minority reports answering it (`droppedByReopening`, `core/decision.ts`). Putting a new
  amendment under consideration while the wording it amends, at any level, is decided does the
  same in one step (decided 2026-11-29): the step says "Taking this up reopens #7, which is decided." above **Open the vote**
  and sends the note "To take up #7a." without asking for one, since the reason is always the same (decided 2026-12-24, #182); the
  Worker requires the note (`409 parent-decided` without one) and puts it on the consideration and on each reopening. Both requests name the decisions above
  that the step showed (`reopens`, event ids; absent is none), and the note authorizes exactly those:
  a decision above that appeared, was replaced or stopped standing since refuses the whole write
  (`409 reopen-changed`). The app then reads the record again and says what changed beside the step, which now names the
  decisions that stand; nothing is sent again until the chair presses once more. A failed read asks for a reload. Every level above, and the set's statuses, are
  checked again in the write's transaction. A folded amendment is closed: its wording is part of
  the proposal's, so the committee reconsiders the proposal and changes the wording there. Who may
  move or authorize these procedural acts, and by what vote, is
  the committee's business (background: RONR 37:35); the chair records what happened. Restoration never bypasses a remaining consideration or
  decision lock.
- **A withdrawn proposal can be restored** by its author or the chair while its cycle is open: the
  Worker sets `proposals.state = 'open'`, appends a `'restore'` event, and returns it with the
  status and lock state it had. Once the set is in another cycle (told apart by slug, §11: a relabel is the same cycle) the restore is refused (`409 cycle-over`, checked again in the batch; #187)
  and the app does not offer it, nor for an amendment while anything it amends, at any depth, is not open. Its history shows both events. A person other than the author who
  withdraws or restores a draft (in practice the chair) must say why in a note, so the history shows
  why someone else acted on the author's draft; the Worker refuses it without one (`400 note-required`,
  an audit-trail rule).
- **An amendment withdrawn with its parent can be filed as a proposal of its own.** Its page offers **File as a new proposal** to its
  author, when they may propose, the amendment is withdrawn, its parent is not open, both are of the current cycle and the amendment is
  one that still fits the adopted text. It opens the full editor with the amendment's own changes typed in (the parent's changes
  taken back out, also where the two sit on neighbouring lines, and each change widened to its adopted paragraph; a change built on
  words the parent added carries them), its sections
  and blanks, and its title where the author typed one (a title the app made is made again from the new proposal's own wording). Filing is the ordinary `POST /api/propose`, with no parent; the withdrawn amendment stays as it is.
- **A decision says how it was decided.** A reported consensus is its own manner (`consensus: true`, shown “by consensus”). The app preselects no manner: each is its own button, so the record holds how the committee actually decided (decided 2026-12-05, #94; three buttons since 2026-12-24, #182). The form for a `decided` status needs `consensus: true`, a `tally` (yes, no and abstain as whole numbers), a `roll`, or `withoutObjection: true`; `consensus` never travels with another manner (`400`), nor on a consideration, release or reconsideration. With none of the four the Worker answers `400 manner-required` (after the role check, so a person who may not record it is told `403`). A count in which yes, no and abstain are all zero, or a roll in which every member is `absent` (the roll's own count wins over a tally sent with it), records no vote and is refused `400 manner-required`: a vote with no votes cast is not a vote. A count of only abstentions is accepted, and the recorder states the outcome. Seed and restore write what the file holds and are not held to this (an admin's import, §7). The date of a status is the recorder's local day by default and never later: every write that records a date (decision, consideration, reconsideration, release, withdrawal, restoration, fold, agreed wording) sends the browser's local day as `date`, and the Worker accepts it up to a day ahead of its UTC day, so an evening in a western time zone does not date the record a day ahead; an absent `date` falls back to the Worker's UTC day.
- **Roll call.** A decision may carry how each member voted (`roll`). The app no longer offers one for a decision (decided 2026-12-24,
  #182: a roll call in a margin note is a second form); the Worker accepts it, the history and reports print it, and a placement vote still takes one. The names come from the
  set's roster in D1 `members` / `member_roles` (§10), its `member` and `chair` rows; the Worker
  refuses a name that is not on it (`400 unknown-member`). When a roll is present the tally is computed from it (`absent` counts toward none of the
  three) and a stored `tally` that disagrees is ignored. The roll is what the recorder entered, not
  each member's own act; the app still runs no ballot. In-app ballots, one vote per signed-in
  member, are a later version (§17). Planned (#64): this recorder-entered roll extends to a seated alternate
  under the set’s rules (§10). Until then a committee may record the sourced aggregate.
- **Minority reports.** The minimum number of dissenting members needed to file a minority
  report is the organization's rule, set in D1 `instance_settings.minority_report_json` (`minSigners`,
  plus `allowed` and `basis`, §15). Where the bylaws are silent, the app's default is 1, with
  `basis: RONR` (background: RONR sets no number; decided 2026-11-21: 51:64 speaks of "a
  group of committee members" and 51:66 is written in the plural, but the book names no number, so
  the default is 1 unless the organization's bylaws set one). Under RONR a minority report is
  views "in the name of a group of committee members not concurring with the committee report"
  (51:64) and its formal presentation is "a privilege that the assembly may accord, not a matter of
  right" (51:65); it is received by a majority vote, undebatable (51:69), is for information, and
  is acted on only by a motion to substitute it for the committee's report (51:70). That is the
  convention's business and the app does not model it. The adopted report is always "the committee
  report", never "the majority report" (51:64), and the app says so. The rule is asked at instance
  setup and confirmed when each committee starts, in case the bylaws changed (§11, §15). A proposal
  whose `minority_report` has fewer signers shows "Needs N more signers" and is not printed as a
  minority report (§18). Reports lists it under "Minority reports waiting for signers", the publish dialog names it under what is
  not printed, and the Word report and full record print its reasons under that heading. A declared minority report short of its
  signers is not put to a decision: it is not on the meeting's agenda, counted as still to decide or listed as a proposal with
  no recorded decision (one with its signers is, like any other proposal, until a decision stands), and a
  withdrawn one is not listed against the decision it answered. The write sheet says that filed wording cannot be changed (withdraw
  the report and file again) and folds the decided wording of the answered proposal under "The wording decided".
  A set may override the organization's rule in its own `config.yml` (`sets.config_json`) with the
  same `minority_report:` key, because one organization's committees can differ (the national LP
  requires four members of its Platform Committee and two of its Bylaws Committee). In the reports a
  minority report is printed in its own section, "Minority reports", after the package, not inline,
  with its signers one to a line, each signer's reservation beside their name ("Name · Reservation: …", 51:71;
  on a redacted record the name is "Committee member"), and it is never presented as a
  report of the committee (a committee report contains only what the committee agreed, 51:2); the
  committee's proposal carries a line pointing to it ("Minority report: #X", or "Minority reports: #X, #Y" for several, §18).
  Minority reports are **on by default** (RONR allows the assembly to receive them, 51:65, 51:69; decided 2026-11-12). An organization
  whose rules bar them sets `minority_report: { allowed: false, basis: "Bylaws Art. X Sec. Y" }`:
  the app then offers no way to file or sign one, and a proposal carrying `minority_report` is shown
  as an ordinary proposal with the note "Minority reports are not permitted (basis)". `allowed`
  defaults to `true`.
  With a roster (D1 `members` / `member_roles`, §10), minority reports are made in the app through
  `POST /api/proposal/<number>/minority-report {set, action: "declare" | "undeclare" | "sign" | "unsign", for?, rev?, note?, was?}` (built in #10, decided 2026-11-21):
  - **Declare** (`for`: the id of the proposal answered; `rev`: the revision the declarer read; optional `note`): any `member` or `chair` of the set declares an existing
    open top-level proposal (anyone's: a losing alternative is often what the dissenters want, 51:67; the sheet names the author, unless names are hidden) the minority report for a top-level
    proposal of the same set with a standing decision, and is its first signer. That proposal may be itself (decided 2026-12-26): where the
    committee decided against it, its signers ask that it be adopted. A proposal is the minority report for one proposal
    at most; a proposal may be answered by several (51:71). Refused `409 already-declared`, `not-open`, `bad-substitute` (an amendment), `stale-report` (a different revision), `bad-target` (an
    amendment, withdrawn or closed, itself a minority report, or not in the set), `already-answered` (a minority report already
    answers this proposal: a minority report never answers, and is never answered by, another), `not-decided`, `in-package` (the proposal has a package status, checked in the batch guard), or `not-permitted` (the effective rule, the set's over the instance's, bars them). The reverse is refused too: recording a package status on a declared minority report is `409 minority-report` (undeclare first), and a config import or restore cannot put a declared proposal in a package status (#96 U3).
  - **Write a minority report** (a member or chair, where the rule allows): from a decided proposal or from Reports, though the app offers none against a proposal already in the adopted text. "Keep the text as it is"
    files a proposal with no changes and declares it in the same transaction (`POST /api/propose` with `changes: []` and `minorityFor: <id>`; no
    parent, blanks, alternatives, condition, suggestion or re-filing). It is refused as a declaration is (`bad-target`, `not-decided`,
    `not-permitted`), and `400` when a required heading is empty. Everywhere it is read it says "The signers ask that the text stay as it is." in
    place of wording. It cannot be undeclared (`409 no-change-report`): its author withdraws it. "Other wording" opens the editor; "Adopt #X" opens
    the declare form on that decision.
  - **On its own decision:** wherever another report says which proposal it answers, this one reads "Minority report: the signers ask
    that this proposal be adopted." (the proposals list: "Minority report asking for adoption"; the declare sheet offers "The committee's
    decision on this proposal"; a report or edition adds "The undersigned, a minority of the committee, ask that #X be adopted."). It gets no "Minority report: #X" pointer and is not listed as its own alternative. It is printed with the other
    minority reports although it is not in the package, keeps its line under "Not recommended" with the committee's result, and, never
    holding a package status, takes no report explanation. A signer the decision's roll records as other than "yes" is the one flagged.
    A restore takes it where the proposal is decided, or a decision against it has since been reconsidered (a reopened recommendation is not one).
    While the declaration stands it cannot be recommended, also after its decision is reopened: the chair is told why, and the
    declarer (while no one else has signed) or the author can withdraw the declaration, or the wording can be filed as a new proposal.
  - **Sign / unsign** (on screen **Add my name** and **Take my name off**): a member or chair signs for themselves only, the signer being the verified caller (51:66), with an optional
    `note` of what they do not agree with (51:71: one line, at most 500 characters; signing again replaces it, and signing with none
    clears it). Allowed after the text is locked, while the minority report is open; refused `409 not-permitted` under a rule that
    bars them. A signature names the `for` target and the `rev` (the declared proposal's revision) the signer saw, both checked in the
    batch: `409 stale-report` when either has changed. Changing a note sends `was`, the caller's note as they read it (`null`: none; a `declare` may send it too, where only `null` stands),
    also checked in the batch: a note changed since (in another tab) is `409 stale-report`, never overwritten. A declared minority report's wording is frozen: edit, agree, rebase,
    suggesting wording for it, accepting a suggestion, amending it and folding into it are refused `409 minority-report` (undeclare first).
    An amendment filed before the declaration stands (decided 2026-12-24, #181).
    Anyone who still holds any role in the set may withdraw (`unsign`) their own signature, so a member reduced to
    `alternate` or `nonvoting` can.
  - **Undeclare:** a member or chair who declared the report may withdraw it once no one else's name is on it
    (`409 has-signers` otherwise), even if they wrote the proposal. If someone else declared it, the proposal's author may
    withdraw the declaration whoever has signed (decided 2026-12-12, #153). Withdrawal removes every signature. The page
    warns the author before removing others' signatures. Like unsign, this works even where the rule bars minority reports.
    A missing report gives `409 not-minority-report`. Other callers and declarations imported without a declarer give
    `403 forbidden`. A proposal without an author gives only the declarer withdrawal rights.
  - **No one else's say** (decided 2026-11-21, replacing the 2026-11-20 rule that let the chair remove a signer): the app's rule (background:
    RONR 51:64–71 gives the chair no power over the minority's report) is that only the signer can withdraw an individual
    signature. The author exception above prevents others from freezing the author's wording indefinitely. Dissenters can
    file the same text as their own proposal and declare that instead. A signature outlives its signer's roster entry
    so roster removal cannot decide whether a filed report meets its minimum.
  - **When things change** (decided 2026-11-21): if the decision answered is reconsidered, the declaration and signatures stay, the
    page notes "The decision it answered was reopened", signing stays open, and it answers whatever decision is next recorded. If
    the minority report is withdrawn or folded, new signatures stop, existing ones stay shown, and unsign and undeclare still work.
  - **Imports:** a seed may declare (`minority_report: { for }`, a top-level proposal of the same seed that is not itself declared)
    with no declarer; every signature is made in the app. A restore holds declarations to the same rules.
  - **Provisional:** RONR 51:64–71 (read in full, 2026-11-21) is silent on withdrawing a name, on a signer who leaves the committee,
    and on what a reconsidered committee decision does to a prepared minority report (it says only that a committee may reconsider a
    vote at any time, 37:35); these rules are the app's, not the book's.
  - When the answered proposal's standing (or latest) decision has a roll call, a signer recorded as other than `no` is flagged
    ("Recorded as yes on #N"; for a report on its own decision, other than `yes`), not refused: 51:64 asks whether a member concurs with the report, not how they voted.
- **Provenance of status events.** Status and consideration records exist only in `status_events`,
  written exclusively by the Worker after verifying the caller's Cloudflare Access JWT and role for
  the set in D1 (§10).
- **Fold in:** only an amendment (`parent_id IS NOT NULL`) whose status has `enables_fold` can be
  folded into its proposal (`POST /api/proposal/<number>/fold`), which merges its changes into the parent
  proposal as a new `proposal_revisions` row (`reason: 'fold'`) on the parent — **never into adopted
  `documents`** — while preserving prior `bound_rev` revisions on the parent. Folded amendments
  show in the parent's history ("includes #4.0.a1, adopted 2026-11-08"). Only the chair folds (the
  committee's act, never the proposer's). The Worker refuses a parent whose wording is decided
  (`409 parent-decided`; reconsider it first) and an amendment that still has an amendment of its own that is open and either
  undecided, held over or not, or adopted and not yet folded (`409 open-amendments`: decide or withdraw the first, fold the second).
  An amendment decided against does not block: it stays as recorded under the folded amendment, as it does under a withdrawn one, and
  neither its vote nor its decision can be reopened once an amendment or proposal above it is folded, withdrawn or closed (`409 parent-closed`).
  The app offers no **Fold in** in any of these cases (**The chair's step**, above).
  Because adopting an amendment also folds it, the step asks for every undecided amendment to an amendment first, held over or not
  (decided 2026-12-25, #182). An amendment written on an earlier
  revision of the parent is rebased onto the parent's current text as it is folded (a decided
  amendment is locked, so Update could not do it); `409 fold-conflict` if the two overlap. The step offers **Fold in** with no
  confirmation, because the amendment's row already shows the words that move, or, when they are in another document, its title and that document (decided 2026-12-24, #182). While its proposal is undecided,
  recording an outcome with `enables_fold` also folds the amendment: two writes from one button, the fold sent only after the adoption is confirmed saved. That is the chair's button: someone else who may record the outcome adopts without folding, and is told the chair still has to fold it.
  If the fold does not land the amendment stays adopted, its row says it is not yet folded, and **Fold in** is there unless something keeps it (**The chair's step**). A folded amendment's stage reads
  “Folded into #parent” (#108).
- **Naming a replacement.** A withdrawal may name what replaces it (`replacedBy`, an open proposal that does not go with it; else
  `409 bad-replacement`). It ends the event's note: "Replaced by #Z", or "<note>; replaced by #Z". The page links it and says if that one was
  itself withdrawn, closed or folded since.
- **Assign** (`POST /api/proposal/<number>/assign {set, to, date}`): the chair gives an open proposal that no one holding member or
  chair in the set is the author of (its author left, or it was imported without one) to someone who holds either. Only the author changes: wording, status, lock, number and discussion stay, and the filing key is
  cleared. The event `assigned` records "From <old> to <new>" and changes no state. Refusals: `404`; `409 closed`, `author-present`,
  `not-a-member`, `minority-report` (declared: its author can remove every signature).
- **Withdrawing a proposal and cascade to open children.** An author or chair may withdraw an
  unlocked draft (`lock_state = 'draft'`, `POST /api/proposal/<number>/withdraw`); the app does not offer it while an amendment below, at any depth, has its vote open. Withdrawing a
  parent proposal atomically cascades withdrawal to its open child amendments, at any depth, that have no recorded decision (an adopted or rejected amendment stays as recorded), in the same
  D1 transaction (the confirmation sheet names what goes: *"Withdrawing #X also withdraws amendment #X.a1 and closes 2 suggestions."*, only the parts that exist, the suggestions being the unanswered ones on it and on those amendments; a note whose proposal has either, or whose suggestions have not been read, leads to its page instead of withdrawing at once; the sheet says “Checking for suggested wording…” and holds Withdraw until that count is read or fails), and
  `closeSelection` excludes any proposal with a withdrawn ancestor as defense-in-depth. Proposals
  closed at cycle close (`proposals.state = 'cycle-closed'`, shown in the past cycle's view, not the
  Withdrawn filter) and folded amendments (`proposals.state = 'folded'`) are not withdrawn. Withdrawn overrides the status label for display and
  selection: the proposal appears only under the Withdrawn filter (not All, not its prior status),
  cannot be selected in Combine (drops out of a shared-link selection with a "#x was withdrawn"
  notice), and never shows conflicts with other proposals. Its page stays reachable by direct link
  with a Withdrawn banner; history and discussion remain part of the record.

### Relationships

- **Parent** = `proposals.parent_id`, when the item is an amendment to another proposal. **Depth** =
  number of ancestors (proposal 0, primary amendment 1, secondary 2).
- **Alternatives** = declared in metadata (`alternatives_json`). The author declares one when filing a new proposal (the Editor's
  "Competing version of" choice, beside a one-sentence note that a competing version is a
  separate proposal for the same place in the text, and that to change a proposal's wording one amends it); afterwards the chair sets or clears them on an open, undecided item that is not a declared minority
  report (`POST /api/proposal/<n>/alternatives {set, expectedRev, alternatives}`, the proposal page's Competing versions): a new
  revision, reason `relate`, copies the current one with only `alternatives_json` changed, so it is not a wording revision (decided 2026-12-09):
  an open wording suggestion, a decision or consideration sheet, or an agreed-wording sheet opened on the revision before it is still
  current, since only `relate` revisions lie between, and sending the alternatives already recorded writes nothing.
  The chair's tick list there offers only open proposals that change the same place (the same heading unit, an addition at the same
  point, or a hard conflict) and those already ticked, and the button is absent when there are none. A proposal page's **Competing versions**
  section, under its wording, shows those declared on either side, each with its own wording; a minority report answering it and, on a
  minority report, the proposal it answers are listed apart under **Minority report**. A hard conflict is said under the page's facts line,
  one sentence each, linking to the other proposal: “Conflicts with #G, which strikes this paragraph.” (strikes / rewrites / adds after,
  with the document's own heading words). On screen the one name is "competing versions". Selecting two competing versions together
  triggers a warning even when their text combines cleanly (4.0 and 4.1 do). Alternatives are
  separate, independent proposals, each shown against the current adopted text. The committee **may
  recommend more than one** of a set of alternatives; the app does not prevent it. A proposal may
  carry `condition` (`condition_text`), one line of plain text printed under its title wherever it
  is listed and in the reports ("Only if #16 does not pass"); the app displays it and does not
  evaluate it.
- **Report order** (decided 2026-11-12). The order in which the package is presented and considered is
  the committee's to set, by hand: `report_order: ["4", "7", "2"]` in the set's configuration, changed by
  the chair from the Proposals screen ("Set report order", drag or move up/down, `POST /api/report-order {set, expected, order}`, built in #10: the chair of the set or an admin; it writes `report_order` only, through the shared set-config validator and the stale-read `409` of committee settings, §15; decided 2026-11-20: per-proposal `report_number` lives on append-only revisions and stays an import/seed field). Package proposals not
  listed follow the listed ones by number, which is also the order when the list is absent. The sheet lists the package only
  (top-level recommended items, items to ratify first), and saving keeps the stored place of any other open top-level proposal (so one recommended again later returns to its place, ahead of those recommended for the first time). Nothing is ordered automatically by size or kind.
  **Committee ranking** (#66) lets each member or chair submit My ranking for the live top-level package.
  Removed IDs drop out and positions close up. Unranked items and explicit omissions score last, with only
  explicit omissions counted under Would leave out. Sort by ascending median (average the middle pair),
  then mean, then current report order. Sort by committee ranking fills the chair’s or admin’s draft within
  each part, ratifications first. Only Save in Set report order changes the order.
- **Children** = proposals whose `parent_id` is this proposal's `id`.

Selecting a child automatically includes its ancestors (`closeSelection`, shown as "included via #x")
for display only: an ancestor of a selected item is never merged with it (§6), because the child's
`edits` already carry the ancestor's changes. It excludes any item whose ancestor is withdrawn.

### Keeping proposals current

A proposal is **behind** when the base it was written against has moved on: for a proposal, a
document's `baseSha` in its current `proposal_revisions.changes_json` differs from the current
`documents.sha`; for an amendment, its `baseSha` differs from its parent's current revision SHA, or
its parent is itself behind. No screen offers to amend a proposal that is behind, or to edit an amendment
whose parent is, since Save refuses both; the proposal page, and the note on Text (2026-12-26), say what has to be updated first. Such an amendment is shown on its parent's rebased text with the parent's
worst result (a parent's conflict is its amendments' conflict; a parent whose changes are all in the
adopted text leaves its amendments rebased, not empty), and `onto` stays the parent.
The diff against the moved base is never shown as is: the base's own change would read as a
reversion by the proposal. The snapshot builder and app **rebase in memory** instead (§6, Inputs)
and badge the result:

- `rebased`: chip "Earlier text" (plain), "The adopted text / #parent has changed since. This is how the change reads on it now." and who can update it: "Its author, the chair or an admin can update it." (nothing on a minority report's record; "It can be updated once the vote is closed." or "#P is updated first." where that is so).
- `empty`: every edit is already in the base ("Already in adopted text", or "#N already has this wording" when the base is a parent). At carry-forward this
  marks a proposal adopted with nothing left, and the UI suggests closing it as "already adopted". Nothing is left to decide on it: no vote is
  offered, it is not counted as awaiting a decision, and it does not hold up a top-level parent. A top-level one also leaves the package, and its amendments with it. Reports names them to every reader, and says apart which amendments left although their own change is not in the adopted text.
- `conflict`: chip "No longer fits the adopted text / #parent" ("No longer fits" in rows; warning), "The same passage was changed. It must be edited onto the new text." Excluded from Combine.

A proposal in conflict stays readable: its page draws its own change against the text it was written on, the parent's or the earlier adopted text
(`behind.written`, §10; the redacted public view keeps it, being wording with no name in it), and its author has **Update** in place
of Edit, which opens the paragraphs it changed, as the parent words them now, with its own words typed in; saving writes on the
parent's current text. A top-level proposal in conflict opens the same way for its author's Update, and for the chair's agreed wording, on the adopted text as
it is now, with its last wording typed; a document that still fits opens as filed. Where some document with no edits to show has no `written`, neither is offered. Edit on an amendment already in its parent opens on the passage it addressed (`behind.included`, §10).
A withdrawn, folded, decided-against or closed proposal shows no out-of-date badge (a folded one may still say its parent has the wording).

These rebased views are hypothetical. Formal-consideration and decision views instead resolve the
recorded `bound_rev` wording (§5); a newer base never silently replaces it. Update may place
a decided item's same change on the newer text, never while its vote is open: the committee decided the change, not the line numbers.
The decision stays bound to the revision it was taken on, and the record says "Decided on revision N; restated on the adopted text since."
A placement vote binds the decision's revision. Reopening puts the wording as it now stands before the committee, so suggestions and closing the vote bind the current revision.
A decided item in conflict is reopened by the chair and returned to drafting, then edited onto the new text.

**Update** (`POST /api/proposal/<number>/rebase`, by the author, chair, or an instance admin unless its vote is open, `lock_state === 'considering'`) commits
our own three-way rebase (`rebase()` in `core/merge`) as a new `proposal_revisions` entry
(`reason: 'rebase'`) with each document's current `baseSha` in one atomic D1 transaction, checked
against `expectedRev` (`409` on mismatch). Git's own conflict rule for adjacent lines never applies;
the only conflicts are the ones our merge reports.

- **Stacks** are processed parents first: a child rebases onto its parent's effective text, and
  is updated only after its parent is current (Update on a child whose parent is behind is refused;
  Update all handles the stack). The app offers no Update on an amendment while anything it amends, at any depth, is not open. The child's rebase revision records the SHA of its parent's current
  revision.
- **Update all** is available to the chair and instance admins. Reports updates the package and
  Proposals updates all behind items in the set, except a proposal decided against and the amendments under it. Both update items in parent-first order
  and show the outcome of each attempted or skipped update. The count on
  the button ("Update all N proposals on an earlier text") leaves out proposals the run would not update: one whose vote is open, and an
  amendment under a parent that is closed, or is behind and cannot itself be updated. A declared minority report keeps the words its
  signers signed (§5), so no run takes it up. Bulk requests name their scope and
  expected proposal ID and revision. The Worker checks package membership in the update transaction.
  Items whose vote is open are skipped with an explanation; Update all never
  releases a lock.
- **Saving to an unlocked proposal that is behind** writes the edited text directly on the current base SHA in one atomic edit revision (§9).
- **Carry-forward** (§17, §19) copies the wording as it is into a new proposal of the new cycle; Update then rebases it onto the
  new cycle's adopted `documents`.
- **Passed first** (decided 2026-11-30, #15). A proposal New term carried as passed first (`proposals.passed_first`, the cycle
  whose convention passed it; §19) is up for ratification of exactly that wording: edited wording would be a new first passage.
  The Worker refuses every wording change to it with `409 passed-first`, each re-checked inside its transaction: Edit, agreed
  wording, a wording suggestion (none is taken on it, and one is never accepted; dismissing stays allowed), an amendment
  naming it as parent, and a fold into it. Update stays allowed while it is decided (above; not while it is under consideration); a conflict is shown as for any proposal. Status
  changes, including reconsideration, are not wording and stay as for any decided item. The page says it passed first, offers
  none of those actions, and offers **Re-file as a new first-passage proposal** instead: the new-proposal editor started from its
  current wording, and the Worker records the new one's origin as "Re-filed from #N (id)" (`propose` with `refiledFrom`, only for a
  passed-first proposal of the set); the original stays as it is. In the package it comes first, in a part of its own (§18), and the chair's
  report order keeps each part's order on its own.

## 6. Merge and redline

Combined and the working passage share the same line merge and compose independently anchored edits within a sentence (#50).

All merge and redline computation is pure TypeScript (`app/core/merge/*`), shared between the
browser and the Worker (`/api/snapshot`).

### Inputs

**Length (decided 2026-12-25, #186).** A document in a proposal, amendment or idea has at most twice the adopted document's lines plus 200
(`413 too-many-lines`), checked on every write of wording: propose, edit, agree, an idea's capture, edit and filing, and suggesting,
offering or accepting a wording suggestion. Folding, rebasing, carrying into a new term and importing are not checked, so they can leave
longer wording, and its next edit must fit. Each rebuild of the snapshot diffs the wording against the adopted text, and that work grows with both line counts. The limit
bounds the work; it does not make the worst case cheap on a long document.

For a selection, take each selected proposal's **full text at its current revision** (a child's
text already includes its parent's changes). Base = each document's adopted text in D1 `documents`
(`texts/<set>/` in fixtures); the merge below runs once per document.
Remove any selected proposal that is an ancestor of another selected proposal: its edits
arrive through the child, and keeping both reports a false hard conflict wherever the child
changed lines its parent changed (same range, different text), which the identical-edit rule
does not cover. Also exclude any proposal that is withdrawn or has a withdrawn ancestor.

A proposal that is **behind** (§5) is first replaced by its **rebased** form. With `old` = the base
document text at the revision's `baseSha` (from the earlier adopted document or parent revision) and
`new` = the current base text (for an amendment, its parent's effective text), `rebase(old, new,
proposal)` runs the merge below over `old` with two sides, the base's own change (`old` to `new`)
and the proposal, with word composition disabled, and diffs the merged text against `new`. The result is `conflict` (the base's
change overlaps the proposal's), `empty` (every edit is already in `new`) or `rebased`: the
proposal's edits in the new base's coordinates. `rebase()` in `app/core/merge/merge.ts` does it; its scenarios are the seed's `rebases:`.
This exploratory combination does not rewrite a consideration or decision binding (`bound_rev`, §5).
Its rebased result must not be presented as the wording the committee is considering or has approved.

The merge consumes **raw edits** (step 1), which `/api/snapshot` precomputes (§7). The browser diffs
a full text only for a proposal a member is actively editing; diffing every selected proposal on
each selection toggle would miss the §15 time budget on a 60-page document.

**Articles touched (`articlesTouched`).** For each edit `[i1, i2)`, `articlesTouched` inspects both
the nearest preceding `##` heading at `i1` and every `##` heading inside the `[i1, i2)` span, so a
multi-article replacement or deletion triggers every applicable article's `amendment_rules`
(`ProcBadge`).
### Algorithm (`mergeEdits()` in `app/core/merge/merge.ts`)

1. For each proposal, line-diff base → proposal with a port of Python's
   `difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes()` (`app/core/merge/difflib.ts`).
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
     → **candidate conflict**. Overlap is transitive: edits chained by overlap form one cluster
     (A overlaps B, B overlaps C: one cluster over the union of their ranges), and edits inside
     the cluster's range join it;
   - **Same-sentence composition.** Try composing a cluster whose edits replace lines one for one.
     Tokenize each line on ASCII space runs and retain the spaces. Use the word matches shared by
     every optimal longest-common-subsequence alignment as anchors. Keep all possible placements
     of an uncertain edit within the same change range. Deduplicate identical edits, retaining
     every source. Changes with different sources must have at least one unchanged word between
     them. Apply compatible changes once and mark the segment `composed` for review.
   - Otherwise the cluster stays a **hard conflict**. Its reason is `lines` for line count
     changes, `ambiguous` when uncertain alignment meets another edit, `overlap` for
     edits to the same words, or `adjacent` when no unchanged word separates changes.
     Rebase uses `words=False` and keeps sentence-level conflicts. Other sentence-level
     conflicts, including clusters exceeding the 250,000-cell alignment budget, use `same-sentence`.
   - two insertions at the same point → **soft conflict** (keep both in sorted order; report);
   - adjacent edits (one ends where the next starts) → no conflict.
   Result status: `conflict` if any hard conflict remains; else `clean-ordered` if any soft conflict (merged
   text exists, plus a notice); else `clean`.
5. Return **segments** that tile the base in order: `base` (unchanged range), `edit` (applied
   edit: range, replacement lines, `from` proposal ids, the provenance used for badges and
   hover) and `conflict` (cluster range, reason and each proposal's version of the whole range
   in selection order). Composed edits carry the source IDs of each blank occurrence so equal
   names from separate proposals can use independent picks. Non-conflicting edits always apply. Each conflict
   is rendered in place as a block showing every side; **clean Markdown download and plain-text copy
   exports are disabled whenever any conflict segment remains (`nConflicts > 0`)**, both in button
   state and in handler guards. Merged text is the join of the segments and exists only when there
   is no conflict. (The fixtures hold the segments this produces.)
**Blank lines (the seam rule).** A change's new lines never double a blank line: when their first
line is blank and the line emitted before it is blank (or it starts the document), the change drops
that leading blank; likewise a trailing blank before a blank line (or the document end). This
matters because deleting a section leaves its separator behind and the added section brings
another. Removals that meet do the same with no new lines (two proposals each strike one sentence
of a two-sentence paragraph, leaving the separators on both sides of it together): the blank line
after them goes with the removal before it. Given valid input texts (§4), merged text never has two blank lines in a row, never
starts with a blank line, and loses no paragraph break any input had.

Expected results from the current proposals (in `fixtures/birthday-party-2027/combos.json`):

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
| 2 + 3 + 4.2 + 6 + 7 + 8 + 9 | clean, with the same soft-conflict notice (`clean-ordered`) |

### Redline rendering

- Group consecutive changed lines into hunks against base; inside a hunk, word-diff old vs
  new (`diffWordsWithSpace` from `diff`/jsdiff).
- Deleted words are struck through (`--del-fg` on `--del-bg`) and inserted words underlined
  (`--ins-fg` on `--ins-bg`), meeting WCAG AA in both themes (§8, DESIGN.md §3); struck text
  precedes added text where they meet, and strike/underline carry the meaning in print.
- Screen readers hear "Deleted:" and "Inserted:" before each struck or inserted run. This text is
  generated by CSS (`del::before`, `ins::before` in `ui.css`), so it is visually hidden and left
  out of copy and paste; print omits it, since strike and underline carry the meaning there.
  Markdown strikethrough in comments renders as `<s>`, not `<del>`, so it is not announced as a
  deletion and does not take the redline colours inside `.doc`.
- Attribution (`#id` link and title) and blank candidate pickers sit in the hunk's margin note
  at wide container widths and inline above the hunk when narrower (DESIGN.md §7). Blank definitions
  and interactive URL choices are keyed by `(proposalId, blankName)` through provenance and
  `fillMergedBlanks` / `mergedBlankValue` (using `Object.hasOwn` lookups on null-prototype maps), never by bare `blankName`
  across proposals. In the committed **Notice** view (§8, §18), proposals render their committed
  text with unfilled blanks as their labels and full candidate lists only, ignoring interactive
  Combined URL picks (`cur.blanks`).
- Modes: **Redline**, **Clean** (merged text only; a hard conflict shows the same conflict display as Redline, because an unmarked passage would read as the outcome, #119 S3), **Changes only** (unchanged runs collapsed
  to `"· N unchanged sections ·"`, counted in the document's own words for a section, or an article where no whole section is in the run). Changes only draws a changed sentence inside its whole paragraph, and draws a paragraph once however many changes touch it.
### Conflict view

When hard conflicts remain in Combined, the summary offers one button naming the first
conflict in reading order, e.g. “Jump to conflict in Article XI”. Use the governing heading,
or the document title if there is no heading. For multiple conflicts, include the total in
the same control. Activation scrolls to the conflict and moves keyboard focus there.

Each hard conflict names the proposals and the reason (“#4.2 and #4.3 change the same words”), marks the possible locations of an ambiguous edit, and stacks the competing proposals' versions under their `#id`s as inline
`<del>`/`<ins>` redlines against the shared base passage (DESIGN.md §7), with actions:
- **Show only #x** on each version: takes the other versions' proposals out of the selection;
- **Write a reconciling amendment** (members): selecting the conflict's text offers **Amend #x** for each side. The editor opens
  on the working passage (§9 Working passage) with a local copy of the selection, so the other side is already ticked and the
  conflict is there to reconcile, as when #4.2 sets a forty-five-day notice period and #4.3 sets sixty days.

The composed #4.0 and #4.2 eligibility sentence reads "Every member who was registered forty-five days
prior to the convention and signs in may vote on nominations for every office." The hunk and
Combined summary name both sources and ask the member to review the sentence.

Adjacent insertions at the same base line (`soft`) show a plain-language ordering notice using
the document's `title`, with **Swap order** offered only when selection order breaks the tie
(plain text before headings is fixed above) and toggling back when clicked again (§8).

## 7. Data flow

### Snapshot (`GET /api/snapshot`), editions (`GET /api/editions/<set>/<slug>`) & version (`GET /api/version`)

`GET /api/snapshot` builds the `Snapshot` JSON from D1: sentence edits and rebase status are
derived from each document's adopted text vs each proposal's `changes_json` with the shared
pure `core/merge` functions (§6). Every write bumps `data_version`, which keys the cache and
the snapshot's `revision`, so readers never see a stale build and never wait on one.

The assembler groups rows from its single D1 batch in one pass per result set,
appending each row to its group in query order. Grouping cost is linear in row count,
including when one proposal holds most of the comments or events.

- On `private` (or unset/unknown, which fails closed to `private`): requires a valid Access JWT
  plus a current D1 membership lookup, and answers `Cache-Control: private, no-store`.
  After authorization, a snapshot request with a matching `If-None-Match` receives `304`
  without assembly. The validator includes the engine and format versions, visibility and
  `data_version`. The editor holds it in memory with the snapshot.
- On `public` or `redacted`: open to anonymous viewers (Cloudflare Access must not gate the four open read routes,
  `GET /api/snapshot`, `GET /api/version`, `GET /api/editions/*` and `GET /api/proposal-wording`; §10, §15). `redacted` strips
  structured identity server-side — proposal authors, commenters, status recorders, minority-report declarers
  and signers, and roll-call voters (a signer's reservation is free prose and stays) — before serialization. Both are cached in Cloudflare's edge `caches.default`
  keyed by `(engine version, format version, visibility, data_version)` (editions add set and slug),
  so between writes a public read costs **one D1 row read** (`instance_settings`, to learn
  `visibility` and `data_version`) and no more. Browsers receive `Cache-Control: no-cache` with an
  `ETag` (a revalidating `If-None-Match` answers `304`), so a write is never hidden behind a browser
  copy; only the copy stored in the edge cache carries a long `s-maxage`.
- `GET /api/editions/<set>/<slug>` serves a frozen published edition (`editions.snapshot_json`, §18)
  under the exact same visibility, `redacted` stripping and edge-cache
  rules as `GET /api/snapshot`.
- `GET /api/version` returns the running engine version and format versions (`v` for snapshot, set
  config, backup archive and edition records; §15, Format versions) with `Cache-Control: no-store`
  so open tabs can detect engine or schema updates before writing.
- Static `data/snapshot.json` and `data/version.json` files are retained only for offline, demo and
  published-archive builds, never for live data (§10).

**The stored snapshot (decided 2026-12-04, #97).** Assembling on every full read does not fit
Workers Free's 10 ms of CPU, so D1 keeps the private (unredacted) snapshot body
(`snapshot_body`) and the Worker serves it while it is current: its revision equals
`data_version`, its visibility the instance's and its engine the running build's id (the
release tag, else the commit: two builds under one id, such as uncommitted changes, would
share a body). `generatedAt` is set to the time of the read, so the response is what an
assembly at that moment would give.
A `redacted` reader gets the stored body redacted as it is served.

- **Fallback.** A read that finds no current body assembles it as above, serves it, and stores
  it, guarded on `data_version` being unchanged, logging one line without content. A body too
  large for a D1 row (2 MB) is not stored; reads assemble. While the engine version is the
  unset placeholder nothing is stored or served from the store.
- **Patches.** The writes made during a meeting bring a current body up to date in their own
  batch, after the version bump: comments; status, decision, consideration, release and
  reconsideration; placement votes; filing a proposal, amendment or idea; edits, agreed wording
  and accepted suggestions (the proposal and every amendment below it); and, moving only the
  revision, the committee-only passage, suggestion, reply and unaccepted-rationale writes.
  Every other write only bumps `data_version`, and the next read rebuilds. A patch applies only
  to the body one revision before its write and, where it read the database first, only if
  that body has not moved since. A patch may also decline: a status write on an item holding an
  accepted rationale, an unusually deep search for earlier texts, or more reads than the
  request can spare of Workers Free's 50 D1 queries (a batch counting as one). A request
  prepares at most one patch, so a write retried after a conflict commits without it.
- **A write never depends on the body.** If preparing a patch fails, the write commits without
  it. If the batch with the patch fails with a database error, which proves it rolled back, the
  Worker commits the write once without the patch. A failure of unknown outcome is not retried
  (§20). A CPU-limit termination cannot be caught.
- **Parity.** Patched values are worked out with the assembler's own functions (comments are
  the exception, rebuilt in SQL so the batch can read them back), and `worker/stored.test.ts`
  holds every patched route, and a seeded random sequence of writes, to a fresh assembly.
- **Edit lists.** `snapshot_edits` keeps each amendment revision's edits against the text it
  was written on, so a parent edit diffs the parent's change once and no amendment again.
- **Manual changes.** The body, the `ETag` and the edge-cache key follow `data_version`, not the
  rows: **after** changing rows by hand in D1, raise `instance_settings.data_version` (raised
  first, a read in between stores the old rows as current). Deleting the `snapshot_body` row is
  not enough: browsers and the edge would keep the old copy. Never lower `data_version`.

**Snapshot shape** (per set):

```ts
type Snapshot = {
  v: number;                       // format version (§15)
  revision: number;                // data_version: bumped on every write; keys the edge cache
  generatedAt: string;
  visibility: "private" | "public" | "redacted";
  minorityReport: { allowed: boolean; minSigners: number; basis?: string };   // instance settings; allowed true and 1 when unset (§5)
  easterEggs: boolean;
  organization?: { name?: string; short?: string; url?: string };   // only when set, only these fields (instance_settings.organization_json; §15)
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
      stateHistory: Array<{ event: "withdraw" | "restore" | "fold" | "cycle-closed" | "held-over" | "hold-undone" | "assigned"; by: string; date: string; recordedAt?: string /* cycle-closed only */; note?: string; to?: string; undoes?: string }>;  // oldest first; kept out of statusHistory (§5)
      placementHistory?: PlacementEntry[];  // oldest first, only when there is one: placement votes on its recommendations (§5)
      rationales?: AcceptedRationale[];  // oldest first, only when there is one: report rationales accepted after the vote (§5, #65); never a pending one or a submitter
      reportNumber?: string;           // sorted naturally (§17)
      origin?: string;                 // §17
      passedFirst?: string;            // §5, §19: carried to be ratified; its wording is locked
      minorityReport?: { for: string; declaredBy?: string; declaredAt: string; signers: Array<{ name: string; note?: string }> };  // declared the minority report for proposal `for` (§5); declaredBy absent for an import
      revision: number;                // current_rev: the revision readers see (§5)
      revisedAt?: string;              // created_at of the newest revision whose reason is edit or fold (never rebase); absent if never revised
      restatedAt?: string;             // created_at of the newest rebase revision since the wording last changed (§5); absent if none
      parentId?: string; depth: number; alternatives: string[];
      condition?: string;   // displayed, never evaluated (§5 Relationships)
      locked: boolean;      // under formal consideration or decided: no ordinary author edit/withdraw (§5)
      blanks: Record<string, { label: string; candidates: string[] }>;
      body: Array<{ heading: string; text: string }>;   // as written; config.template gives roles
      edits: Record<string, Array<[number, number, string[]]>>;
                                       // document id → line edits vs that document's ADOPTED text
                                       // (documents.text), amendments included: the edits of the
                                       // proposal's effective text, its ancestors' changes among them,
                                       // which is what Combine merges (§6). [i1, i2, replacement];
                                       // documents neither it nor an ancestor changes are absent
                                       // (snapshot size scales with changes, not document length ×
                                       // proposal count; app rebuilds full text). The Proposal
                                       // screen's "vs parent" redline is derived from these.
      behind?: { onto: "adopted" | string; result: "rebased" | "conflict" | "empty" };
                                       // §5; onto = the parent's id for an amendment, which is behind
                                       // too whenever its parent is. When present,
                                       // `edits` are the rebased effective text diffed against the
                                       // adopted text (empty for a conflict)
      // `behind.written?: Record<docId, {base, edits}>`: per document of a proposal in conflict
      // (one the parent already holds included): the text it was written on (the parent's, or the earlier adopted text) and its own edits against that text. `behind.included?`: the same,
      // for an amendment already in its parent (`empty`), whose `edits` are the parent's.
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
  convention?: { name: string; date: string };   // shown to members; drives reminders (§11)
  source?: string;
  report_order?: string[];         // chair-set package consideration order (§5)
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
  withoutObjection?: boolean; consensus?: boolean; asAmended?: boolean; reconsiders?: string;   // stringified target status_events.id (or recorded_date label) from reconsiders_event_id (§5)
  boundRev?: number;               // immutable proposal_revisions.rev bound by this decision/consideration (§5)
  wording?: {
    boundRev: number;
    baseShas: Record<string, string>;   // docId → baseSha at boundRev across all affected documents (§5)
    blanks: Record<string, { label: string; candidates: string[] }>;
    // Resolved from `proposal_revisions` at `boundRev` by `assembleSnapshot` (§5).
    // Bound edits are in the coordinates of the BOUND base (an earlier adopted text or a parent
    // revision), which the reader may no longer hold, so each carries its `baseSha`, and the set's
    // `baseTexts` holds the texts those hashes name. "current" only when `boundRev` is the proposal's
    // current revision and it is not behind; null when unresolvable.
    edits?: "current" | Record<string, { baseSha: string; edits: Array<[number, number, string[]]> }> | null;
  };
};
type StatusEntry = { id: string; status: string } & Recorded;   // id: stringified status_events.id, what a reconsideration names (§5)
// Recorded also carries `corrections?: Correction[]`, oldest first, present only when there is one; the latest is the record's count (§5).
type Correction = { id: string; tally: { yes: number; no: number; abstain: number }; roll?: Recorded["roll"]; reason: string; source: string; by: string; date: string; recordedAt: string };
type AcceptedRationale = { id: string; heading: string; text: string; decision: string; revision: number; acceptedBy: string; acceptedAt: string };  // decision: the status_events.id it was accepted for
type PlacementEntry = { id: string; decision: string;   // the status_events.id of the decision it concerns
  question: string; placement: "primary" | "reserve" | "cut"; carried: boolean; boundRev: number;
  date?: string; by: string; note?: string; ballot?: string; tally?: Recorded["tally"]; roll?: Recorded["roll"];
  withoutObjection?: boolean; consensus?: boolean; corrections?: Correction[] };
type ConsiderationEntry = {
  action: "begin" | "release" | "agree";
  boundRev: number;
  wording: NonNullable<Recorded["wording"]>;
  fromRev?: number;                  // on agree: the revision the agreed wording replaced (§5)
  fromWording?: NonNullable<Recorded["wording"]>;   // on agree: that revision's wording
  by: string; date: string;          // attested recorder name and recording time
  authorization?: string;            // required on release: how the committee agreed to reopen the wording; optional on agree: the chair's note; on begin: its note, required when it reopened a decided level above
};
```

### D1 schema (`app/worker/schema.sql`)

One D1 SQLite database (`env.DB`) per deployed LibreCanon instance holds twenty-five `STRICT` tables with
`FOREIGN KEY` enforcement enabled. Every `*_json` column carries `CHECK (json_valid(...))` (a nullable one allows NULL), so a
writer or restore cannot store text no reader can parse; `snapshot_body.body` (not named `*_json`) carries the same check.

1. **`instance_settings`** (singleton row `id = 1`): `visibility` (`'private' | 'public' | 'redacted'`),
   `easter_eggs` (`1 | 0`), `organization_json` (name, short
   name, public URL; §15), `branding_json` (optional title, accent colour, logo; §15),
   `minority_report_json` (`{ allowed, minSigners, basis }`; §5, §15), `data_version` (`INTEGER`,
   bumped on every write to key `/api/snapshot` and `/api/editions/*` edge caching and
   `Snapshot.revision`), `updated_at`. The schema inserts the `id = 1` row (private, `data_version` 1),
   so it always exists.
2. **`sets`**: `id TEXT PRIMARY KEY`, `sort_order`, `config_json` (validated `SetConfig`, §15 Format versions), `updated_at`.
3. **`documents`**: `PRIMARY KEY (set_id, id)`, `sort_order`, `title`, `kind`, `source`, `adopted`,
   `amendment_rules_json`, `default_rule_json`, `text` (adopted canonical Markdown, one sentence per
   line), `sha` (SHA-256 hex of `text`, used for edit and rebase base checks). `sets.config_json` is
   authoritative for document rules/titles read by `assembleSnapshot`; `import-set` keeps `documents`
   columns derived from the set config and Markdown front matter.
4. **`base_texts`**: `PRIMARY KEY (set_id, doc_id, sha)`, `text`. Every adopted text a revision was ever
   based on, by hash: a rebase needs the document text at the revision's `baseSha` (§6), and `documents`
   keeps only the current text. Importing or replacing a document adds its text here; rows are never
   deleted except by a restore (§7, Portable backups). Same sensitivity as `documents.text`.
5. **`members`**: `id INTEGER PRIMARY KEY AUTOINCREMENT` (the only handle the browser gets; an id is
   never given to a later person, so a stale roster page cannot act on someone new), `fingerprint TEXT
   NOT NULL UNIQUE` (64-char hex HMAC-SHA-256 of lower-cased email under `env.FINGERPRINT_KEY`, the key
   `member_roles` joins on; **raw email is never stored in D1**), `name` (validated by `isSafeName`,
   §10), `admin` (`0 | 1`), `created_at`, `founding` (the founding-chair grant, §10: `NULL`, empty or a set id). A backup carries `id` like every column; a restore keeps the
   archive's ids (a positive whole number, none twice) and a person added afterwards is still given a higher one.
6. **`member_roles`**: `PRIMARY KEY (fingerprint, set_id)`, `role` (`'chair' | 'member' | 'alternate' | 'nonvoting'`, §10).
7. **`proposals`**: `PRIMARY KEY (set_id, id)`, `number INTEGER UNIQUE`, `filed_rev INTEGER DEFAULT 1`, `cycle`, `parent_id`,
   `proposer_fingerprint`, `proposer_name`, `status_id`, `state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'withdrawn', 'cycle-closed', 'folded'))`
   (projected as `state: "closed"` for `'cycle-closed'` and `state: "closed", folded: true` for
   `'folded'` in `Snapshot`), `lock_state` (`'draft' | 'considering' | 'decided'`), `current_rev`,
   `passed_first` (NULL, or the cycle whose convention passed a top-level filed proposal New term carried; `passedFirst`
   in `Snapshot` and frozen editions; §5, §19), `created_at`, `updated_at`. `(set_id, id, current_rev)` is a deferred foreign key to
   `proposal_revisions`: a proposal and its revision are inserted in one batch, and the commit fails
   if `current_rev` names no revision. Preparatory rows have a reserved storage ID and null
   `number` and `filed_rev`. Filing assigns the usual identifiers and records the first formal revision
   in the same row. Private references follow the alias with cascading keys.
8. **`proposal_revisions`**: `PRIMARY KEY (set_id, proposal_id, rev)` (append-only `rev = 1, 2, …`),
   `editor_fingerprint`, `editor_name`, `reason` (`'create' | 'edit' | 'file' | 'rebase' | 'fold' | 'seed' | 'agree' | 'relate'`),
   `title`, `sections_json`, `blanks_json`, `alternatives_json`, `condition_text`, `origin_text`,
   `report_number`, `changes_json` (array of
   `{ docId, baseSha, text }` across zero or more documents for a preparatory item), `created_at`.
9. **`comments`**: `id INTEGER PRIMARY KEY AUTOINCREMENT`, `set_id`, `proposal_id`,
   `author_fingerprint`, `author_name`, `quote` (nullable, verbatim with newlines), `body`
   (verbatim), `created_at`, `committee_only` (default 0), a private reply UUID for internal replies, and on ordinary comments only
   `reply_to` (the public comment answered) and `withdrawn_at` (the author's withdraw; the row keeps the text, §9).
   The snapshot selects ordinary comments.
10. **`status_events`**: `id INTEGER PRIMARY KEY AUTOINCREMENT`, `set_id`, `proposal_id`, `status_id`,
   `event_kind` (`'status' | 'consider' | 'return_to_drafting' | 'agree' | 'withdraw' | 'restore' | 'fold' | 'cycle-closed' | 'placement' | 'correction' | 'held-over' | 'hold-undone' | 'assigned'`),
   `bound_rev` (populated whenever `decided = true` or `event_kind` is `'consider'`, `'return_to_drafting'` or `'agree'`),
   `recorder_fingerprint`, `recorder_name`, `recorded_date`, `note`, `ballot`, `tally_json`,
   `roll_json`, `without_objection`, `consensus`, `as_amended`, `from_rev` (a revision of the same proposal; set on `agree` events and only on them), `reconsiders_event_id` (foreign key to the
   reconsidered `status_events.id`, serialized as string `Recorded.reconsiders` in `Snapshot`),
   `target_event_id` (foreign key to `status_events.id`; set on `placement` and `correction` events and only on them),
   `placement` (`'primary' | 'reserve' | 'cut'`), `carried` (0 or 1) and `question`, all three set on a `placement` event and only on it,
   `created_at`. A `placement` event also has `bound_rev` (its decision's) and a manner (a count, a roll, `without_objection` or `consensus`),
   belongs to a top-level proposal, and has no reconsideration or `as_amended`; a `correction` event has a non-blank
   `note` (reason) and `ballot` (source), a `tally_json` (a roll's own count, with `roll_json` when it is a roll call), and no `bound_rev`, consent,
   consensus, `as_amended` or reconsideration.
   `consensus = 1` only on a `status` or `placement` event with no count, roll, `without_objection` or reconsideration. An `agree` event carries `from_rev`, a later `bound_rev`, and no vote, reconsideration or `as_amended`. A `consider` event must carry `bound_rev`, which must name an existing revision; a
   `return_to_drafting` event (the release of a consideration) must also carry `bound_rev` and a
   non-empty `note`, how the committee agreed to reopen the wording.
11. **`editions`**: `PRIMARY KEY (set_id, slug)` (the slug starts with the edition's year, §18), `title`, `designation`
    (`'draft' | 'final' | 'supplement'`), `published_by_name`, `published_at`, `snapshot_json`
    (frozen set state + Report/Notice/optional Composite metadata and omission reason, §18).
12. **`minority_reports`**: `PRIMARY KEY (set_id, proposal_id)`, `for_id` (the proposal answered, a foreign key in the same set,
    or the proposal itself for a report on its own decision, §5), `declarer_fingerprint` and `declarer_name` (the verified caller; both null for an import's
    declaration), `created_at`. A declaration (§5) is not a wording change, so it is not a revision. The snapshot serves `for`,
    `declaredBy` (the name, never the fingerprint) and `declaredAt`. A backup carries it (`minorityReports`); a restore checks the
    proposal, `for_id`, and the declarer's fingerprint and name together.
13. **`minority_signers`**: `PRIMARY KEY (set_id, proposal_id, fingerprint)`, `(set_id, proposal_id)` a foreign key to
    `minority_reports` (a signature exists only on a declared report), `fingerprint` (64-char hex, as in `members`), `name` (the
    roster name the Worker attested when the person signed), optional `note` (what they do not agree with, RONR 51:71; 1 to 500
    characters), `created_at`. The snapshot lists `{ name, note? }` per signature in the order made (names are not unique), never the
    fingerprint. A backup carries the table (`minoritySigners`) and a restore checks each row's report, fingerprint, name and note.
14. **`report_rationales`** (§5, #65): `id INTEGER PRIMARY KEY AUTOINCREMENT`, `set_id`, `proposal_id`, `decision_id` (the
    `status_events` decision it is bound to), `bound_rev` (that decision's voted revision, a foreign key to `proposal_revisions`),
    `heading`, `text` (never updated), `submitter_fingerprint` and `submitter_name`, `submitted_at`, `previous_accepted_id` (the
    acceptance it would replace, an earlier row; null for the first), and `acceptor_fingerprint`, `acceptor_name`, `accepted_at`
    (null until the chair accepts it). Pending, superseded and stale are derived, not stored. The snapshot serves only the
    acceptances the Report uses, never a fingerprint or a submitter. A backup carries the table (`reportRationales`); a restore checks each row's proposal (filed,
    top-level), that its decision is a decision of that proposal and its revision is the one voted, the text and names, the acceptor
    fields together, that `previous_accepted_id` names an earlier acceptance for the same decision and heading, and that no two
    acceptances replace the same one. A stale row is history.
15. **`passage_ideas`** holds the stable private UUID, its proposal key, the original adopted
    `(doc_id, base_sha, start_line, end_line)`, question, the selected words it quotes (`quote`, nullable) and attested resolution. Earlier adopted
    hashes remain in `base_texts`, so the original passage stays readable after import.
16. **`passage_suggestions`** holds the submission UUID, target key and revision, exact source
    range and hash, source excerpt, replacement and attested author. A phrase range has two
    UTF-16 column offsets within its first and last source lines. Whole-line ranges omit both
    offsets. A review binds the acting name,
    date and applied revision, if any. An amendment offer links to the new amendment (`offered_id`); a suggestion that was
    declined first keeps who declined it, and one that was accepted can never be offered.
    `withdrawn` (0/1) marks a review that is the author's own withdrawal.
17. **`review_settings`** (singleton row `id = 1`, #70, §20): `enabled` (`0 | 1`, default `0`), `confirmed_host` (the endpoint host
    the admin agreed to send text to), `model`, `instructions`, `mode` (`'button' | 'auto'`), `hourly_limit` (1–500, default 20),
    `person_hourly_limit` (1–100, default 5), and the instance's hourly counter `window_start`, `window_count`. A `CHECK` keeps it
    off unless `model` and `confirmed_host` are set. The endpoint address and key are Cloudflare settings (`REVIEW_BASE_URL`,
    `REVIEW_API_KEY`, §15), never stored here.
18. **`reviews`** (#70): `PRIMARY KEY (set_id, number)`, the latest machine review of one filed proposal (`number` ≥ 1); `set_id`
    cascades on delete. `state` (`'running' | 'done' | 'failed'`), `run_id`, `model`,
    `revs_json` (`{"<number>": rev}`: what was reviewed), `text` (the reply as plain text, or the failure reason), `started_at`,
    `deadline_at`, `finished_at` (null exactly while running), `kept_json` (only while an automatic run holds the row: the finished
    review it replaces, restored if that run fails or is abandoned). Advisory only: read by `GET /api/review` and by the review runs
    themselves (the in-flight lease and the kept review), never by the snapshot, an edition or a report.
19. **`review_usage`** (#70): `fingerprint` (64-char hex, as in `members`; no foreign key), `window_start`, `count`: each person's
    machine reviews in the current hour.
20. **`sign_in_state`** (singleton row `id = 1`, #77, §10 "The sign-in list follows the tables"): `lease_holder`, `lease_until`
    (the lease that lets one request at a time read and rewrite the Access policy) and `drift_since`, `drift_step`
    (`'remove' | 'tidy' | 'held' | 'missing' | 'restore'`: the sign-in list may be out of step with the members tables). No address
    and no fingerprint. Operational state: not in the archive, and a restore only sets its marker.
21. **`snapshot_body`** (singleton row `id = 1`, #97, "The stored snapshot" above): `engine`, `revision`, `visibility`, `body`
    (the private snapshot JSON).
22. **`snapshot_paths`**: `PRIMARY KEY (set_id, id)`, each filed proposal's JSON path in that body, rewritten with it.
23. **`snapshot_edits`**: `PRIMARY KEY (set_id, proposal_id, rev, doc_id)`, an amendment revision's `edits_json` against its
    base text and `eol` (its text ends in a newline). Cascades with its revision.

    Tables 21–23 are derived: any may be emptied at any time, none is in the archive, and a restore clears them.
24. **`schema_steps`** (§15 Engine updates, #140): `id TEXT PRIMARY KEY`, `applied_at`. One row `base-<id>` (what the database steps
    start from) and one row per step applied (`NNNN-<name>`). Written by setup and by the updater, read by `GET /api/health`.
    Operational state: not in the archive, and a restore leaves it alone.
25. **`update_status`** (singleton row `id = 1`, §15 Engine updates): `notice` (`'reinstall' | 'rolled back' | 'failing'`, or null), `version`,
    `at`. Written by the updater after each run; Admin shows the notice to chairs and admins only. A row with no notice whose `at` is
    more than two days old is read out as `stopped`: the daily updater has not reported (it refreshes `at` after every run it finishes, one that errors included), so the site takes no new versions (#142). No address, no fingerprint.
    Operational state: not in the archive, and a restore leaves it alone.

Comments, status events, report rationales and suggestions are indexed by `(set_id, proposal_id)`.

### Immediate read-after-write consistency & portable backups

Every write endpoint (`/api/propose`, `/api/proposal/<number>/{edit,agree,placement,correction,rationale,rationale/accept,rebase,fold,withdraw,assign,minority-report}`,
`/api/comment` (and `/withdraw`), `/api/passage-ideas`, `/api/wording-suggestions` and their action routes,
`/api/status`, `/api/report-order`, `/api/editions`, `/api/members`, and the admin mutations) executes as a single
atomic `db.batch(...)` transaction in D1, increments `instance_settings.data_version`, and returns
the updated state immediately.

Initial load and refresh publish through the same revision check. Within one instance,
a response older than the displayed snapshot leaves that snapshot in place. Callers that
use the result receive the accepted snapshot, including when requests finish out of order.

The shared browser write client checks version compatibility before sending and distinguishes
a refusal, an unconfirmed submission, a confirmed save, and a confirmed save whose refresh
failed. A failed preflight sends nothing. After an unconfirmed submission the recovery action
reads the record before another attempt; the banner names what could not be confirmed and on which proposal, links to it from
elsewhere, and the actions it holds off say why. After a confirmed save with a failed refresh it
retries the read only. Each screen owns its draft, focus and feedback.

- **Concurrency guard (`409`):** Every write is one `db.batch(...)` that begins with guard
  statements: each is a `SELECT CASE WHEN <condition> THEN 1 ELSE abs(-9223372036854775808) END`,
  which raises an error when its condition fails and so rolls the whole batch back (D1 aborts a batch
  only on an error, never on a statement that changed zero rows). The guards re-assert, inside the
  transaction, everything the write relied on: the caller still holds the role (a removal or demotion
  takes effect at once), the proposal is still at the `expectedRev` and `lock_state` seen, each
  document's `baseSha` (or each ancestor's revision, for an amendment) still holds. A failed guard
  gives `409` (or `403` when the role is gone) with nothing written, and the client preserves the
  member's unsaved draft in full. Working letters and numbers are allocated by the app and made safe
  by the unique keys; a collision looks again.
- **Filing keys (#46).** Each motion uses the ordinary `POST /api/propose` transaction. An optional
  lowercase UUID v4 `filingKey` identifies that request within its set and author. Keyed amendments
  include the pinned `parentRev` and check it alongside the base and ancestor guards. The proposal
  and hashes of the filing key and request JSON commit together. A matching retry returns the original
  ID, number and filing revision without writing or scheduling review again. Different content under
  a used key returns `409 filing-key-used`. Archives preserve the optional pair of hashes with the
  proposal. The snapshot, editions and reports omit both.
- **No committee text in browser storage:** Confirmed changes come directly from the Worker's D1
  response. While separate proposals remain open, their draft group keeps proposal IDs and numbers
  from confirmed filings so authors can resume the group (§20).
- **1-click portable backups (`librecanon-backup`):** a backup is one JSON object (`{ format:
  "librecanon-backup", v, exportedAt, instanceSettings, sets, documents, baseTexts, members, memberRoles, proposals,
  proposalRevisions, minorityReports, minoritySigners, comments, statusEvents, reportRationales, editions,
  passageIdeas, passageSuggestions }`). Admin downloads it gzipped, as `librecanon-backup-YYYY-MM-DD.json.gz`.
  Every backup route is a `POST` that requires a same-origin `Origin`, a `Sec-Fetch-Site` of `same-origin` or
  `none` where supplied, and a current instance admin, and answers `Cache-Control: private, no-store`.
- **Export in pages.** `/api/admin/export/start {}` gives the version, the settings and the tables that hold rows;
  `/api/admin/export/page {version, table, after}` gives one table's next rows (rowid order, at most 500 rows or
  about 512 KiB, a larger row alone), checking the caller's admin flag and the version in the batch that reads them;
  `/api/admin/export/end {version}` runs the integrity checks below over the live tables, a step per request,
  until `{done: true}`. Any change to the record meanwhile is `409 backup-version-changed`; the browser tries the
  export once more by itself and offers no file only if that also fails. A step reads outside a transaction, so a problem it finds is reported only if the record did not move.
  Admin shows any integrity problems. For missing decision history,
  preserve a private copy and verify the outcome against committee records or explicit operator confirmation.
  Reconcile a copy, leave unknown wording unbound, and verify restore on an isolated instance before
  replacing live data. The archive includes the
  private passage record and the first filed revision. `instanceSettings` is the one row, the other
  tables are lists of rows, and each row has exactly the table's columns under their own names (a test
  keeps the archive's columns equal to the schema's). It holds fingerprints, never an email address.
  Rankings and the meeting's item (`meeting_now`) are excluded and cleared by restore. The derived snapshot tables (#97) are not in the archive, and a restore empties them. The three machine-review tables (#70) are not in the archive: a restore deletes every `reviews` and `review_usage` row and
  leaves `review_settings` as it is (unless the archive closes an open instance to `private`, which turns machine review off and clears
  `confirmed_host` until an admin confirms the private-instance warning). Nor is `sign_in_state` (#77): a restore keeps its lease and,
  when the Access settings are there, sets its out-of-step marker (`restore`) in the same batch. Nor are `schema_steps` and `update_status` (#140): they record what the engine's updater did to this database, so a restore leaves both as they are.
- **Restore in steps.** Admin accepts gzip and plain JSON files, reads them incrementally and uploads the rows
  into private staging tables in D1: `/api/admin/restore/start {requestId}`, `/chunk {session, seq, items}` (at most
  500 items), `/seal {session, nextSeq}`, `/validate {session}` until done, `/finish {session, confirmOpen?}`, and
  `/cancel {session}`. There is one upload at a time, belonging to the admin who started it; it expires after 30
  minutes without a step; an expired upload's staged rows are dropped by the next export start or by the Worker's daily
  scheduled sweep (`crons` in `wrangler.toml`), so an abandoned upload does not keep a copy of the record. A new start replaces an unfinished upload from the same admin, or from someone who is no
  longer an admin; otherwise it is `409 restore-busy`. Staging needs free database space for the incoming record
  while the live one is still there (`507 restore-storage-full`). Staged rows are emptied when an upload finishes
  or is cancelled; an expired one is removed by the next backup download or restore. Finish installs the validated
  rows in one transaction, guarded by the caller still being an admin and by the version at start, and a repeat
  of it returns the same result. A truncated file, expired upload, concurrent write or full database leaves the live
  record intact.
- **A long run.** Every transfer step is safe to repeat, and the browser repeats an unanswered one a few times;
  only an unanswered finish leaves the outcome unknown. The repeated steps (`export/page`, `export/end`,
  `restore/chunk`, `restore/validate`) are not counted against an admin's per-person limit (§10), and each stays
  under Workers Free's 50 D1 queries (a batch counting as one). A large record takes a few minutes, and any write
  meanwhile cancels the run, so it is made at a quiet time.
  Measured 2026-12-05 on Workers Free (temporary instance, invented data up to 27 MB of JSON; `wrangler tail`, which
  drops lines under load): the repeated steps' median CPU was 5–8 ms, 41 of 596 recorded requests were over the 10 ms
  allowance (at most 21 ms), and none was stopped.
  The restore validates the
  archive before replacing live rows: each row's columns and types and size (under a database row's
  2 MB); that each `*_json` column parses **and has the shape its readers take for granted** (sections, blanks,
  alternatives, tally, roll, instance settings, and each edition as the edition route opens it),
  because a column the snapshot assembler or redaction cannot read would break every reader; SHA-256 hashes
  of every document and every `baseTexts` entry; that each document's current text is among its `baseTexts`
  and that a set holds exactly the documents its config lists; the keys between tables (a minority-report declaration answers another top-level proposal of its set that is not itself one, or its own, where that was decided, and names its declarer by fingerprint and name together or not at all, a signature is on a declared report with a reservation the signing endpoint would take, §10; a proposal's parent is
  an earlier proposal, at most 10 deep; a proposal's revisions are exactly `1..n` with `current_rev = n`, which the
  writers' `current_rev + 1` needs; a revision, comment or event belongs to a proposal; an event's `bound_rev`
  and `reconsiders_event_id` name real ones, the latter an earlier event of the same proposal; a `target_event_id` names an
  earlier event of the same proposal, a decision (a decided status, not a reconsideration) of a top-level proposal at the same
  `bound_rev` for a placement vote, and a status or placement vote with a count for a correction, whose tally is its roll's count;
  each kind has its own columns); ids and
  numbers the routes can reach; every attested name as `isSafeName`; and that each revision's `baseSha`
  resolves to a `baseTexts` or `documents` entry or an ancestor revision (a rebase could not be computed for it, §5).
  It re-derives each proposal's status and lock under §5, and its `state` from its withdraw, restore, fold and
  cycle-closed events, and refuses a mismatch with the stored values. It verifies that the **calling admin's**
  fingerprint is an admin in the archive's `members` (`409 no-admin-in-archive`: no admin self-lockout; this also
  refuses an archive made under another `FINGERPRINT_KEY`). A refusal is `400 invalid-archive` listing up to 50
  problems (an upload's step lists at most 20), each cut to 300 characters. A rule the checks do not look at (an enum or a range) is caught by the schema's own
  constraints, which roll the batch back and give the same `400` without the database's message. The instance state is
  then replaced atomically in one `db.batch(...)`, guarded by the caller still being an admin and by `data_version`
  being what it was when the request read it, or for an upload when it started (a write that landed in between is a `409`, never silently replaced).
  The restored `data_version` is the larger of this database's and the archive's, plus one: it keys the edge
  cache, so it only ever moves forward, and a restored snapshot equals the exported one except for its `revision`. The
  settings in it must pass the settings endpoint's rules (§15), and an archive that **opens** the instance (its `visibility`
  more open than the current one) needs `confirmOpen: true` in the body, else `409 confirm-required`, as the settings endpoint does. The Admin form reads the chosen file's `instanceSettings.visibility` and asks for the confirmation only then, naming both ("This backup makes the record public (anyone can read it, names included); it is private now."; `redacted`: names hidden); Restore stays off until it is ticked.
- **A restore does not touch the Cloudflare Access policy** (§10). The archive holds fingerprints, not
  emails, so it cannot rebuild the policy: a restored member whose address is not in the policy cannot sign in until the
  chair re-adds it, and "Check sign-in list" (§10) after a restore removes policy addresses the restored roster lacks. When the Access
  settings are there, the restore sets the sign-in list's out-of-step marker, so Admin says so until a clean check (#77); without
  them there is no policy to be out of step with, and no check that could clear it. An archive is
  portable only between instances that share `FINGERPRINT_KEY`. An old archive brings back members, roles and admins
  removed since it was made, and the provenance it asserts (recorders, names, fingerprints) is the archive's, not a
  Worker check: restore only an archive the organization trusts.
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

- **Design quality comes first** (§2).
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
  navigation bar on phones), a selection tray on Proposals, a selection rail (**Select all** / **Select all shown** under a filter, and **Clear selection**; withdrawn proposals are never added) and margin notes on Combined,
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
  - Show clear offline and failure states, never a blank screen.
    A rate-limited write is reported inline on the write.

**Text context** (decided 2026-11-14): reading surfaces explicitly identify **Adopted text**,
**Proposal**, **What-if combination**, or **Committee report — [edition]**, as applicable.
Combined carries a short, persistent explanation: selecting proposals and blank candidates explores
possible wording, not votes, recommendations or changes to adopted text. "Combined cleanly" means
no blocking text conflict, not substantive compatibility or procedural admissibility; when the selection holds declared alternatives it reads just "Combined", since choosing between those is the point (#148). Use quiet
context text, not another warning panel; existing navigation and workflows stay.

A screen opened by following a link starts at its top, and after any in-app navigation to another screen its heading takes focus
(a link to a section, line or edition, and the Proposals row left by, take it instead); the first load, a selection change and a
background refresh move nothing (#89, #91, #110).

On Proposals and Combined, the parsed route owns the active selection. The screen,
selection tray and navigation count use the same value. One navigation operation updates
the route and URL together. Opening a shared link, reloading, or using Back or Forward
restores the selection encoded for that route, including an empty selection. Combined
links also restore encoded order, blank choices and presentation mode. Other screens
may remember a selection in memory for the same ruleset only. A sign-out, or a change of account (including to one not on the list), forgets that
selection and the Proposals list's search and filters.

1. **Proposals** `#/<set>` — grouped by article (computed from the diff, not metadata), with a
   filter by section or plank.
   Row: checkbox, `#id` (a link to the proposal), title, status, the touched location as a short
   citation (`Art. VII §4`; a numbered rule heading keeps its own token, `Rule 8 §1`; a heading with
   no number stays whole), proposer, parent / alternative chips,
   procedure badge, comment count, and an indicator when it conflicts with the current
   selection. Amendments nest under their proposal. Filter by chips: **All**, **Awaiting decision**, the reader's views (**Mine**, **Next call**, **Decided**, **Updated**), and **Withdrawn** once there is one. **Awaiting decision** is what Reports counts as still to decide (§18): nothing held over to a later day, and nothing under an item already settled. A withdrawn amendment is not counted in its proposal's "N amendments". A row in the default status shows no status chip (decided 2026-12-25), unless it is withdrawn or its vote is open. Once a report order is set, a row says **Report item N**, the number Reports prints. **Skip to search** is the screen's second skip link, and clearing the filters or the search puts focus in the search box. There is no chip per configured status (decided 2026-12-11, #148: nobody in a seven-person live round used one, and the row grew with every status an organization adds); **Decided** shows each item's result. **Next call** also lists an amendment to a held-over proposal. The search box selects its text when it takes focus, so typing replaces the last search. A number typed in full (`#4.1` or `4.1`) finds that proposal and its amendments, not every title or wording that contains it. When a search narrowed by a filter or an article finds nothing, **Search all proposals** drops those and keeps the search (it stays in the cycle shown). The "Showing N of M" line says what it counts (proposals, or proposals and amendments when the cycle has any), as the header does. Above the list, **Latest recorded** names the newest event of any kind on the proposals shown, with its date (highest event id: a vote, a hold, a withdrawal, a fold, a corrected count), derived from the record with no write of its own, so on a call a person who lost the thread can see which item the committee last acted on. Under **Decided**, each date's group has **Copy short list** (one line per item: number, title, result; Print stays the full reading packet). People with a role in the set also get **Not yet taken up** (once called Awaiting pickup): open proposals still in drafting that have suggested wording nobody has taken up (accepted, dismissed, withdrawn or offered as an amendment); it comes from the same private activity read as the "N suggested wording" links (§20), is read for every proposal in the cycle, and is absent for everyone else. The activity read (§20) carries an `open` flag per suggestion for this, behind the same role check and adding nothing a role holder cannot already read. Four more chips are the reader's views of the same list, each shown only while it lists something (decided 2026-12-11, second simulated round; they are filters, not screens, and read nothing new): **Mine** (proposals and amendments filed under the reader's roster name, withdrawn ones left out; another person's amendment to one of them is theirs; names are what the snapshot shows, so it is empty on a redacted instance, and a signed-out reader's kept choice falls back to All), **Next call** (open and undecided, and either under consideration or held over to a date, whether or not that date has passed), **Decided** (open proposals with a standing decision, so none in a closed cycle, grouped by that decision's date, newest first, in place of the article groups; nothing nests, so an amendment sits under its own decision's date; printed with nothing ticked, the packet follows the same dates) and **Updated** (changed since this browser last opened them: every row that carries the "Updated" mark, §10, a withdrawn one included; opening a row clears its mark, so it has left the view on return). The article filter matches every article a proposal touches, in any document, and lists it once, under the chosen article. The article filter lists every article of every document in document order, each with the count of proposals the current status filter and search leave under it, and groups follow the same order; an article nothing is proposed for says "Nothing is proposed for Article IV.". The summary line's first count is the number listed, and it and its status counts follow the search and the chosen article; the chip counts follow the article only, so typing a search never moves them. Search, filters and cycle are kept in memory per set; coming back from a proposal, by Back or a link, restores them and brings the row left by into view with focus. They are dropped when the account changes or at sign-out, and kept across a failed session lookup. "Select recommended" (effective placement, §5; disabled with an explanation when none apply). Each open row shows "N conflicts" (other open proposals it hard-conflicts with in a pairwise merge; an amendment and its own ancestor are never counted, soft conflicts are not), unselected rows say "conflicts with your selection", and the summary line counts the listed proposals that are in conflict ("N in conflict"); each status count in it, like the first, covers only the proposals listed under the current filter, search and article. Whenever a status filter, search or article narrows the list the screen says "Showing N of M proposals, narrowed to …" with a **Clear filters** button, so a filter kept in memory after leaving the screen is never invisible. "Print" puts the listed proposals, as filtered, on paper: each with its number, title, author, status and redline (changes only), and nothing of the page chrome. The chair of the set or an admin has "Set report order" (drag a row by its handle, or move up/down, over the recommended top-level proposals; §5 Report order).
   A visible, quiet **New proposal** action starts drafting without selecting text (§9), including
   when the set has no proposals. Signed-out viewers see **Sign in to propose**; signed-in people
   without proposing rights do not see a creation action. The selection tray's action ("Read in
   context" for 1 proposal, "Combine N proposals" for 2+) remains the screen's gold primary action.
2. **Combined** `#/<set>/combine?sel=2,3,4.2&order=2>9&blank.4.1.X=10` — the main
   workspace. Selection rail; document in Redline / Clean / Changes only (opened with one proposal, not presenting, it is Redline, scrolled to the first change; otherwise Changes only, each passage under its article and section headings; the view does not change by itself as the selection does; the pinned adoption guidance names the articles it answers for); conflict panel;
   procedure summary; Share link (the URL); Export; **Present** toggle (large type, chrome
   hidden, `n`/`p` jump between changes). Combined is the **what-if workspace** (decided 2026-11-19; #23): it works from the reader's own selection and Export covers only that combination, saying why when conflicts disable merged text; the committee's outputs that ignore the selection (Report, Notice, interim record, editions) live in Reports. A proposal with a standing decision that keeps it out of the package (Cut, say, or a rejected amendment) or under one, and one folded or closed, cannot be selected: like a withdrawn one it leaves the selection, the badge and the count, and its box on the Proposals list is disabled. **Read in context** on such a proposal (an open one; a closed one has none, §19) draws it alone under its status label, never as combined, from that link only; the held selection stays. **Clean** stays clean while numbering is unresolved: the warning above the document says why, and merged-text export stays off. Where some of the selected proposals are recommended and others are not, the summary names the ones that are not. Of amendments, which are never "recommended", it names only a rejected one (decided, and not to be folded in), by its status label. It has the same contents list as Text for long documents, closed until opened so the proposals' checkboxes come first, its empty state offers **Load recommended proposals** (the "Select package" rule), and its summary is headed **Vote needed to adopt** and leads with the configured rule `detail`, the configured `label` second (both are organization data, never engine text). Adjacent insertions at the same base line explain their order in plain words using the document's `title`, offer **Swap order** only when selection order breaks the tie (§6; plain text before headings is fixed), and toggle back to default order when clicked again. Text is selectable for highlight-to-edit (§9): **Propose a change** and **Amend #x** open the editor with a local copy of the selection, blank picks and insertion order as its starting sources (§9 Working passage); the editor never writes them back.
3. **Proposal** `#/<set>/p/<id>` — directly below the title and metadata, show **Proposed wording**
   before justification, problems and notes. Show each affected passage as it would read in
   the proposal's current revision, with its governing heading. For a deletion with no
   replacement, identify the passage as removed. A sentence struck while the rest of its passage stays is named under it (“Strikes: “…””). An adjacent **Redline** control shows
   the exact edits, retaining **vs parent / vs current text** where applicable. Both views
   identify unresolved blanks. The page also includes blanks and candidates, amendments with their
   decisions, alternatives, its `condition` line and minority report if any, and for an open top-level proposal not yet decided, while the set's `convention` date (§11) is still ahead, a "Next:" line (the committee decides, then it can go to the convention on that date), comments, and actions:
   Amend, Comment, the chair's step (§5), Set status (statuses that decide nothing), and for the author Edit and Withdraw only on an
   unlocked draft, Restore after a withdrawal (§5).
   The actions sit in **two zones** (decided 2026-11-19; #10). **Stage and decision** states the
   current stage in plain words taken from the configured status and the lock state (“Open. Its author can still change it.”, or for a declared minority report “Open: a minority report, its wording frozen and open to signatures”; “Folded into #N”; “Vote open: the author cannot edit it; the chair can record agreed wording, or a member can propose an amendment”; a
   recorded decision with its tally and **View decided wording**) and holds the next
   lifecycle step the person may record, and nothing else: the step (§5). **Take part and read** (below) holds every other action. The Set status sheet says it only marks where the proposal stands and that the decision records the outcome. A held-over proposal says so, with the date and the reason, at the top of its page, and on a phone its background lines (procedure, origin, condition, next step) fold under **About this proposal**. Printed, the page carries the committee name and the print date and leaves out the action buttons, the wording switches and the comment box. Filing a proposal ends on its page with “Filed as #A. The committee can see it.” Filing a passage idea says the same on the idea’s page. The chair's gold button is Comment, as for a
   member; the step has none, because it offers several outcomes and none is the expected one (decided 2026-12-24, #182; DESIGN §8). **Take part and read** holds **Read in context** (opens Combined
   with this proposal selected, or **Add to combination** when a selection is active; a closed proposal has **See it in the text today** instead, §19), Amend and
   Comment in view (the chair's **Competing versions** too, when there is something to tick, §5; and Add my name, on a minority report the person has not signed, where it is the gold button; a person who may not propose but may suggest wording has **Suggest wording** there instead of Amend, on an amendment too), and one **More**
   button for the rest the person may do: **Set status**, the chair's **Record a placement vote** on a recommendation in the
   package, **Record as agreed wording** (the chair, on an undecided item; everyone else who may
   propose gets **Try out a wording**, the same preview, §9), the author's Edit, Withdraw and Restore for the author or the chair,
   and the minority-report, re-file and update actions. A single such action is its own button, not a menu of one
   (decided 2026-12-25; it replaces the no-menu ruling of #182, because a chair saw eight near-equal buttons). The history is followed by a **Placement** timeline of placement votes (each with its question, outcome and manner, any count corrections, and "Applied to a decision that was reopened" when its decision no longer stands), then a **Wording** timeline of considerations, agreed wording and releases (§9). Each history entry with a count lists its corrections under the original count. The step corrects the count of the decision that stands, and **Correct the count** on a placement vote corrects that one; a count that no longer stands is not corrected, because nothing reads it (§5; decided 2026-12-24, #182).
   **Machine review** (#70, §9, §20): on an open proposal, when review is on, a section above Discussion shows its latest review to
   anyone with a role in the set or an admin, labelled "Machine-generated suggestions from <model>, for revision <n>. They advise only;
   nothing has been changed.", with "The wording has changed since this review." when the revision moved on and the fixed failure
   words when it failed. Members and the chair get **Review wording** (then **Review again**; **Reviewing…** while it runs). The section
   never prints, and nothing shows while review is off, on a closed proposal, or to someone the Worker refuses.
4. **Text** `#/<set>/text[/<doc>][?line=N][&view=adopted][&note=<id>]` — the current text of a
   document with every open proposal drawn in it (a picker when the set has several; the navigation
   uses the document's `kind`, e.g. Bylaws or Platform). This is the screen a set opens on (decided
   2026-12-05, #119; redrawn 2026-12-24, #180).
   - **Drawn** means every open proposal not decided against, recommended ones included. An
     amendment is never drawn in the text: its proposal's note has a row for it. One in conflict with the adopted text since it
     moved cannot be drawn: the count line names those (“2 more are not shown because they no longer fit the adopted text: #B, #L.”).
     Where the set has two to four documents, the switch between them is a row of buttons before Contents in the tab order.
   - **Decided against** (decided 2026-12-24, #182). An amendment decided and not adopted counts as decided against as well, so it no longer shows as a conflict with its proposal (2026-12-25). A proposal the committee decided against, or removed from the report by a placement
     vote, is not drawn but keeps its note, which says so, without **Show only this** or **Hide**: a result recorded by mistake is
     reopened where it was recorded.
   - **View switch.** **With proposed changes** (the default) and **Adopted text only**
     (`view=adopted`); **Report** beside it is a link to the set's reports. Printing shows the
     adopted wording. Adopted text only draws no suggested wording and no open counts in Contents; comments stay. **Copy link** keeps the view.
     Under **More**: **Download (Markdown)**, **Download (Word)** and **Print the adopted text**.
   - **Notes.** Each drawn proposal has a note beside the passage it changes (under the paragraph
     on a narrow screen): author, `#id` and title, which opens to the reason (“No reason yet.”),
     what it competes with, the agreed-wording date, a comment link, **Show only this**, **Hide**,
     **Open proposal**, and, for those who may, **Change the wording** and **Withdraw proposal** (§9).
     A note also says where the vote stands, and holds the chair's step (§5; decided 2026-12-24, #182).
     Each amendment has its own row in the note: its number, its word changes, where it stands and its own step. The row stays
     once the amendment is decided, and reads “Not yet folded into #7, so the text does not show it.” until it is.
     During a meeting (§5) the header says so in place of the view switch, the current item's paragraph has the gold rule, and its step is in the bar at the bottom.
     `note=<id>` opens that note. Hide and Show only are not in the link and last until reload. While one change alone is shown, its note
     offers **Show all** in place of **Show only this**; a document with one drawn change offers neither.
   - **Competing versions.** Where proposals hard-conflict, the passage shows each version stacked
     under “N proposed versions · #A #B”, and each note says which it competes with. A sentence that a version adds to the same paragraph
     is drawn inside that version, not beside the conflict as if it passed with either. Where a version rewrites headings or paragraphs,
     the adopted ones stay, all marked, with one list after them; in a meeting the current item's version stands in their place,
     block for block. Inside a version an unchanged line is drawn once, as unchanged, and an added, struck or changed line is marked
     at its own place, whether or not the number of lines changes.
   - **Yours.** Above the text, the signed-in person's own proposals, “no reason yet” where the
     reason is missing, and **Restore** on a withdrawn one. A `redacted` instance names no author, so
     it shows neither this nor the author's own buttons; the chair's stay.
     Someone who cannot propose (an alternate or non-voting member) gets their own suggestions there instead, each with what became of it:
     “open”, “accepted into #X”, “declined”, “put to the committee”, “withdrawn” or “closed with #X” (suggestions on proposals, from the
     activity read, redacted instances included); and wording sent from the open document's adopted text, “open” or “resolved” until it
     is filed (the list read marks the reader's own by fingerprint), then “accepted into #X” or “closed with #X” (2026-12-26).
   - The contents list says “· N open” beside a section with open proposals. Under the title, a
     status line counts the changes shown and offers **Show all** when any are hidden, and one hint
     line says what clicking or selecting does.
   An address without a document shows the first one; the navigation's link, and the others back to the text, name the document last read.
   The route `#/<set>/text/<doc>?line=N` opens a section (citations link with it); a visible
   copy-link control is deferred (decided 2026-11-14; DESIGN §8).
5. **Sign-in** (in place) — The browser asks `/api/session` at load and again whenever the window regains focus. The rights held
   stay until it answers (30 s at most) and an unchanged answer changes nothing, so an open form survives a closing file picker; a
   refused, failed or unreadable answer drops them. A private read that returns meanwhile waits for the answer before anything is
   shown or forgotten under the old name, and a refused one asks once more who is signed in: if it is someone else, nothing is forgotten. The Worker authorizes every request regardless (§20).
   **Sign in** checks `/api/whoami` and
   `/api/session` (backed by D1 `members` / `member_roles`); when not yet authenticated through
   Cloudflare Access (including on `public` or `redacted` instances where `/` is open), it navigates
   top-level to Access-gated `GET /api/login` (`303` back to `/`, restoring the route hash) rather
   than reloading ungated `/`. Write surfaces carry the §10 permanent-record notice inline.
   Decided 2026-11-19 (#21; built): a person who passes Access but is not in the tables (`403 not-on-list`)
   sees a standing banner saying the address is not on the committee's list, with **Sign out**
   (also on a private instance, where the same refusal denies the snapshot, so no "couldn't read the record" screen replaces it);
   Sign in is never a control that does nothing and is present on every screen while signed out, the set picker included (the not-on-list banner's **Sign out** takes its place for an unlisted visitor), and the address is never stored or shown. Decided 2026-12-27: the banner is the only message (no "Your access has ended" screen beside it), and under it, where this browser holds that person's unsent wording, each draft is listed with **Copy** (the wording and its reasons as plain text; "Wording copied."). It reads storage only; nothing can be sent from there. The
   person menu shows the roster name, the role in the active set
   (plain labels, not the role tokens; the admin flag is named separately, and where no set
   is active (the set picker, an unknown route), only the name and the admin flag show), Theme, and **Sign out**. Sign out, after one confirmation when
   unsaved wording or a typed, unposted comment exists, removes the browser's
   unsaved wording (`librecanon/draft/*`), the tab's unposted comments and the stored return route, then navigates top-level to
   Access's logout (`/cdn-cgi/access/logout`): a navigation, so the CSP is unchanged (§20). Sign-out also drops the held record and discards reads in flight (a public record is read again, a private one shows the access-ended screen), and a save in flight cannot touch the next session. Drafts are keyed by the signed-in person (`librecanon/draft/<activityOwner>/…`), so the next sign-in on this browser never restores them. Every save carries `x-librecanon-owner` (the person the browser began the save as); the Worker refuses `409 identity-changed` when Access now names someone else, and with no session held the browser sends nothing ("You are not signed in here. Sign in again to save."). Print omits the committee's pending explanation drafts and the form. Restored archives keep only the known keys of sections and changes, and reads project them. Verified 2026-11-20 on the sandbox (Access covering the whole hostname, emailed-code
   sign-in): after Sign out, opening the site asks for an address again, so no team-domain logout redirect is needed. Not yet
   verified (#30, #72): a passkey sign-in, and an instance where Access covers only `/api/*` (whether `/cdn-cgi/access/logout` is then honoured).
6. **Reports** `#/<set>/reports` — editions of the cycle's published documents, with
   history and comparison (§18). `#/<set>/reports/<slug>` shows one edition;
   `#/<set>/reports/latest` the newest of the current year. Reports is the **official-package hub** and is always in
   the navigation, including before the first edition (decided 2026-11-19; #26 built, then #13). A line above the live draft says what the page is for, and each package proposal lists its reasons (each template heading with its accepted explanation) and points to its minority reports, which follow the package in their own section (the ones an edition would print: `publishableMinority`, the same filter `freezeEdition` uses): with no edition
   it shows the live draft preview of the Report and Notice for the effective package (§5) (a **Report** / **Notice** switch under a
   "Live draft from the current record — not a published edition." line, which links to the latest edition once one is published this year, with Print), the interim record
   download (#12; the page says the .zip holds the report as Markdown, everything the reader can read as one JSON file and a manifest with the date and a checksum of those two) and the chair's **Publish edition…** (grouped with the downloads, above the published editions, which are headed by the current cycle and
   reached from a "Published editions" link at the top of the page); the live
   preview omits the Interactions appendix that a published edition carries. With nothing in the package it says why
   (naming the statuses that put a proposal there, or that none does) and links to Proposals. While a package proposal
   is behind it shows **On an earlier text** with a link to each, instead of either document. The Notice view lives here, not in
   Combined's Export. **Minority reports** is drawn for a member or chair, with **Write a minority report**, whenever a decision can be answered, even if no
   report exists; that empty section does not print. Combined does not offer a no-change report. **Where things stand** comes first on screen, for every reader (decided 2026-12-24, #182), and is not printed: since 2026-12-25 a printed
   Report, Notice or full text carries none of the screen's working lines and is headed by its own title (“<set>: Committee Report”). It says how many top-level proposals are in the report under each status, still to decide, with the undecided amendments counted beside them by the agenda's own test (`toDecide`, `core/meeting.ts`: "3 still to decide, and 2 amendments"; with none left, "nothing left to decide", or "nothing else to decide" before what is held over, or "no proposals yet" in an empty set; #184), how many have the vote open, and what is held over until when.
   Then it separates what stops publishing (on an earlier text, a required field missing, wording that cannot be verified: "The report cannot be published yet")
   from what leaves the text unsettled though it can be published (a blank left to fill, competing versions that "compete and are both in the report", "all" for three or more
   and never a status's label, since a set may name several in-report statuses, and changes to the same words: "It can be published, but the text is not settled"; decided 2026-12-25, #182). Each number links to the note, or to the full record when the text draws no note for it. A **Before you publish** section at the top of the live draft (decided 2026-12-06, #117; not on a published
   edition) gathers what is left, each item linking to the proposal: on an earlier text (with Update all), required report
   headings still blank, a standing decision whose wording cannot be verified, hard conflicts in the package (undeclared overlaps
   apart from declared alternatives still to choose among; soft conflicts are left out), amendments still to settle, open proposals
   with no recorded decision, proposals held over to a later date (§5; listed apart, so a hold is never read as "no decision"; from its date it returns to the undecided list), blanks with candidates but no chosen value, and citations to review. Everyone who can open Reports sees it
   (it holds only what the snapshot already carries). The screen makes no request of its own: it renders the snapshot the reader already holds (§20).
   The composite's top line names only what it is: "Unofficial full text as amended — not adopted text" and "Recommended proposals" or "Selection from Combined"; the proposals it is built from are listed in a "Built from #…" line after the text, so every id in a scope line appears below it (#144).
   A package item with no recorded wording binding keeps its decision and tally in the live Report
   with “Exact wording not recorded”. An unresolved binding shows “Exact wording unavailable”.
   An item with no standing decision shows “No standing decision recorded”. These items appear
   without wording in the Report, Notice and interim download and are outside the stated Notice scope.
7. **Admin** `#/<set>/admin`, and `#/admin` (the same page without a set: only the Instance part, which then begins with the instance's people, so an empty instance can invite a founding chair or another admin (with no set there is no role to give) and import its first set; the holder of a founding grant (§10) sees there only **Import a set** while the grant is pending, and **Import a set** and **Seed proposals** here and on that set's page while the set they founded has no filed proposal and no admin has changed it; hence the set id `admin` is reserved) — the committee's list (add, remove, change roles: the chair for
   their set, an admin for any, synced with Cloudflare Access, §10); and for an admin: instance
   settings (`POST /api/admin/settings`: visibility, organization, branding, easter eggs, minority-report
   rule; opening visibility asks the admin to confirm, §15), import a set (`POST /api/admin/import-set`), seed (`POST /api/admin/seed`), delete a set (`POST /api/admin/delete-set`), configuration check, New
   term (`POST /api/admin/import-document`, `POST /api/admin/new-term`), and 1-click portable `.json.gz` backup export
   (`/api/admin/export/*`) and restore (`/api/admin/restore/*`) (§7, §10, §11, §15, §19). An
   action a person's role does not allow is not shown, and the Worker refuses it regardless.
   Decided 2026-11-19 (#22, #24): the screen has two parts by role. **Committee** holds the
   people of the set as a **roster table** (name, plain role label and what it permits; change
   role, rename and remove act on a row, removal behind a confirmation; an email is typed only to
   add a person, §10) and the **committee settings** form (§15). **Instance** holds instance
   settings, machine review, import, seed and **Delete a set**, on `#/admin` only (decided 2026-12-10, from the second simulated round: the set page names them in one line that links there; Delete a set decided 2026-12-12, #157); backup and restore and New term stay on the set page. Making or removing an admin asks for confirmation first. The configuration check also tells, without
   refusing anything, when the committee quorum or recommendation rule is blank (#94): a blank quorum is a **Note** (New term shows the Robert's Rules default, and nothing is wrong), a blank recommendation rule a **Warning**. **Find people who cannot sign in** and **Check sign-in list** show a refusal, such as the Cloudflare Access connection not being set up, beside their own buttons, in words for the person who must act (#148). The instance page `#/admin` has the same header as every page: the mark, a link back to the last set opened, Theme, Help and the account menu. The configuration check, **Find people who cannot sign in** and **Check
   sign-in list** (admin) stay in Committee, where a chair sees them today. Visibility is
   chosen from plain-worded choices that state what `redacted` hides and keeps (§15 Visibility).
   A section nav lists the sections this person has, and each action's result is shown beside its section and scrolled into view
   (a refusal as a notice, a success also in a toast).
   A signed-in person with a role in the set but neither chair nor admin who opens the address (it is not linked for them) sees the
   configuration check under Committee, the line “This page is for the chair of <set> and admins. It has nothing for you to change.”
   and a link to People (decided 2026-12-09, #119).
8. **People** `#/<set>/people` (decided 2026-12-09): who holds a role in the set, as a table of name and plain role label, the chair
   first, from the reduced roster read (§10). Linked from the person menu as **People in <set>** for anyone with a role there (or an
   admin); a signed-out reader is asked to sign in and a person with no role in the set is told the page is for its members, and
   neither causes a read. While signed in with a role, Help adds a line naming the chair from the same read.

The Report and formal Notice, with an optional Composite, are published as **editions** (§18);
the Reports screen links to this year's latest edition and, for the chair, to **Publish edition…**.

**Export** (in Combined) offers the reader's combination only: Markdown; print stylesheet (PDF via browser); "Copy as plain text" (for
the Google Doc; a blank still open reads as its label in square brackets, or "[to be chosen]", with labels taken only from the selected
proposals). Markdown download and plain-text copy are disabled whenever `nConflicts > 0` (§6),
with the reason shown in the menu.

**Notice** (in Reports, decided 2026-11-19; built in #26, it is no longer in Combined's Export) is a committed-text document of the committee's package (effective placement, §5) for the
convention call: per proposal its id, title, procedure (ordinary / exceptional / delayed effect),
**the amendment stated formally** (RONR 57:14, §18), current text, proposed text, redline, and unfilled blanks as their labels with every option
(never substituting interactive Combined URL picks, §6). Its header notes that under RONR, floor
amendments to a noticed bylaw amendment cannot exceed the scope of the notice, so ranges and
competing versions the committee wants available on the floor must be in it. Under each item it names the
competing versions the notice carries and, apart, those not in it that the committee has yet to decide; a version decided either way,
withdrawn, folded or closed is not named. A declaration on either proposal counts, here and in the published edition, and a
minority report is never named as a competing version of the decision it answers (§5).

**Interim record** (any member, any time; once this year's Final is published, only the full record): Reports also offers the record of everything the
committee has approved so far, as a Word document (`.docx`) for reading, or as the full zip a
member can keep (§18, Interim record). Unlike an edition it is not published and not frozen in D1. Reports and the Word document print the organization name, the set and any upcoming convention (`recordHeader`) at the top of every page with page numbers; only the Word document has a contents list (a Word `TOC` field, refreshed when Word opens it), and browser print has none.

**Committed text only.** Notice and Report (both in Reports) are the published record, so they refuse a package
containing a proposal that is behind (rebased only in memory) and link each such proposal to its page, where Update works (§5). The chair and instance admins can use **Update all recommended proposals** from
Reports. The Combined view, Present mode and the Markdown / plain-text copies may use
rebased text, with the badge.

Set picker at `#/` once there is more than one set. Opening a set (from the picker, or `#/` with one set) lands on its document, `#/<set>/text`; the navigation lists the document first, then Proposals, Combined, Reports and Admin; routes are unchanged (decided 2026-12-05; #119). With no sets, an admin sees "No documents yet" and a link to `#/admin` to invite people or import documents; a holder of a pending founding grant (§10) a link to import documents, also in the person menu and the picker once sets exist; anyone else sees a plain empty state. Screens call a set a "document set": it may be bylaws, rules or a platform.

### Easter eggs

Small, original, and never in the way. Off in Present mode, exports, prints and the Notice;
an instance can disable them with `easter_eggs: 0` in `instance_settings` (Admin).

- **The porcupine.** On one in four visits to the bylaws reader, a sleeping porcupine appears
  on a stack of papers after the adopted text. The draw stays fixed while the reader is open.
  Activating the porcupine rolls it over and announces “Motion to adjourn.” Under
  `prefers-reduced-motion` it changes pose immediately. When a Combined selection shortens the
  text, the same porcupine appears beside the word-count change on a thinner stack with a lunch receipt.
- **TANSTAAFL.** Activating the lunch receipt or typing `tanstaafl` (case-insensitive) in
  Combined view outside an editable field shows a toast for 6 s. “There ain't no such thing
  as a free lunch. (This software is, though: effectively public domain.)” The toast uses a polite live region.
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
document. Members may choose existing wording or **Add a new section/plank** and its insertion
location. **Add a new article** inserts a level-two heading before the first existing heading
below the title, after the selected article and all its sections, or at the end of the document.
When there are no article or section headings, the chooser appends the new article after the
existing text.
New proposals start from the adopted text; amendments to a proposal use its Amend action.
The member/chair role gate and normal validation apply in either entry path. **Sign in to propose**
returns to proposal creation for the same set after sign-in, subject to the person's permissions.
Highlight-to-edit remains a shortcut, not the only way to discover drafting. This adds no second
editor, editing format or permanent route.
Built (#9): the chooser lists a document's headings and offers **Change this section** (the section's own wording)
or **Add a new section after it**; **Add another change** reuses it inside the editor. A heading is renamed with **Rename this
heading**, in the chooser and in the heading's menu on the text: the full editor opens on the heading alone and takes the new name,
with the heading's marks and automatic number kept as they are. That menu, on a `###` heading, also offers **Add another section/plank after this** and
**Strike this section/plank** (2026-12-26): the same editor, on a new section there or on the whole one struck, whose form is then headed
“Strike <number and name>”. **Change this section** is not offered for a heading with no wording
of its own. A selection made while signed out
is stashed with the route under `librecanon/return` in `sessionStorage` (JSON `{ hash, resume }`) and reopens the editor on
return. Cancel, Close and Escape on typed wording ask first and then delete the browser's draft, unless a save's result is
unknown, when the draft is kept. Edit and Amend open on every changed passage of every document the proposal changes,
each removable, so there is no separate document picker.

**The editor asks for wording, never for file syntax** (decided 2026-11-19; #9). A new section
is entered as a **Section heading** and **Section wording**; the editor writes the heading line.
A heading line of the new section's own level, typed at the top of its wording, moves into the heading box.
**Make a blank** works at the cursor or on a selection, names the blank itself (the stored
`[[name]]` form is unchanged and never typed), and asks what is being chosen and for the options
as separate entries, so an option may contain a comma. Required fields are marked from the start
but their errors appear on Save, not on first open. Any `[[name]]` in the wording that names no
blank of the draft, of a selected proposal or of the target is a Save problem ("reads as a
blank"), so typed or pasted double brackets are never filed as an undefined blank; single
brackets are ordinary wording.

**In place on Text and Combined** (#25, #68). On Text, **Change this** over several paragraphs, **Suggest
wording**, and **Open in the full editor** on the typed-change card (below) open the editor
where the selected paragraphs sat in the document: the paragraphs it covers
are hidden, the wording field comes first with the motion's preview directly under it, and Cancel
or Escape restores them and returns focus to the first. The selection's line range, the draft
key, the merge and the save are unchanged. While it is open the selection menu, the document
switch, **New proposal** and the floating **Contents** button are hidden, and following a link
out of the page with typed wording asks first, as Cancel does. Back and Forward through numbered
entries in this app also ask before leaving typed wording or edited metadata. The title and
explanation are part of a saved local draft when wording has been edited. **Propose a change** from
an unchanged passage on Combined opens in place over the passage, using Combined’s selected proposals
and blank picks. Combined’s chosen text remains available in print during editing. **Edit**, **Amend**,
**New proposal**, **Write the wording** and **Try out a wording** use the sheet (titled “Record agreed wording · #N” where the chair can record, “Try out a wording · #N” otherwise). A plain
text field keeps native plain-text input, undo, mobile keyboards and screen-reader behaviour, and
#9's line-range addressing, while editing where the text sits; a fully editable document
(`contenteditable`) was not built, since it gives those up for the same result. Whatever the
surface, wording whose vote is open or that is decided is never edited directly: selecting it
offers **Amend**, as below (§5 locks).

**Typing on the text** (decided 2026-12-24; #180; this replaces, for voting members and the chair,
the 2026-12-05 ruling that wording on Text first saves a private idea). A click on a paragraph, its
**Change this paragraph** button (keyboard), **Change** after a tap (touch), or **Change this** on a
selection (on a changed sentence too) turns the paragraph into a plain text field where it stands. A click that ends a
selection, or lands on a link or button, types nothing. Under the field, in the text column, the card **Your change** shows the
old and new wording, which open proposals the words compete with, the title the app wrote (place,
then “old” to “new”; editable), one optional line **Why?** (filed under the template’s first required heading, else its first; the full editor and the filing form label
that field **Why?** too, 2026-12-26, while reports and exports keep the heading), and
**Propose**. The old and new wording show once they differ, and only the sentences that changed; opening the field
scrolls the page, where needed, so that the field and card both show when they fit (typing never scrolls). A title of
100 or more characters says how much of the 120 it uses, here and in the full editor. A change refused because another
is open (“Propose or discard your change first.”) brings that one into view, and the note of unsent drafts links to the
first of them, opening it at its paragraph; a draft whose box is open is not counted in the note. The contents list keeps marking the section being typed in while the field has the keyboard. Nothing is sent before that press, and the card’s first line says so, naming the button (“Nothing is sent until you press Propose below.”). **Propose** files a proposal at once through
`/api/propose`, visible to everyone who can read the set; its author can withdraw and restore it.
The press first reads the snapshot again: a proposal filed on that sentence since the form opened holds it,
“#X was filed on this sentence while you were typing.” (“… on wording you are changing” where the draft has several
passages), until **Propose anyway**; **Read #X** opens it and keeps the typed wording (2026-12-26). The full editor’s Propose of a new proposal does the same; a failed read holds nothing. Motions, a comment
on the sentence and filing an idea are not checked: none is a new proposal on a sentence someone else just filed on.
The typed words are kept as a local draft, survive a reload and a refused or unanswered send, and
are shown to no one else who signs in on that browser. Each **Propose** of a new proposal, here or
in the full editor, carries a filing key (§7), kept with the draft and shared by every tab, so
pressing again after a lost answer finds the first filing instead of making a second. If the words
changed in between, or another tab has sent them, the page names the proposal that was filed, and
only another press files them as a second one. Nothing can be typed while a send is on its way. When the
text or the proposal the words were typed on has changed, or that proposal can no longer be changed,
they are applied to nothing: Text lists them above the document, read-only, to copy or discard.
Without a session for the person who typed them, no send button works. While typing, other people's
changes to that paragraph are hidden and are not touched. **Open in the full editor** carries the
words over for blanks, alternatives, a second passage or a fuller explanation.
- **Changing a proposal's wording.** **Change the wording** on a note, or a click on one's own
  changed words, puts the field on that proposal's wording. The author **Save**s; a chair
  presses **Record as agreed wording** (§5), which leaves the title as it was. Neither is offered
  while an amendment to it is under consideration (§5): the author is offered an amendment. An editor already open then
  locks its fields, and **Put the wording back** drops what was typed, blanks included, with its stored draft. A proposal whose
  wording cannot be typed in place (a blank, an amendment, one that is behind and conflicts) opens
  the full editor, and so does a new paragraph or section, on the added words alone; a sentence added inside
  a paragraph is typed on in that paragraph. A click on someone else's changed or competing words opens their note; on touch,
  a click on one's own does too, so the keyboard does not open unasked. Escape closes an open note and returns focus to
  what opened it, unless the note holds typed text or an open menu.

**Typing on someone else's proposal** (decided 2026-12-24; #181). The same field and card open on another person's proposal;
who is typing and where the proposal stands decide what the button does. No one ever writes into another person's proposal by typing.
Where the person has an open suggestion on those lines of that wording, the field starts from it and the line above says so;
words already typed, or kept in this browser, win, and the suggestion unchanged cannot be sent again.

- **One's own, being drafted:** **Save**; **Propose as an amendment** while an amendment to it is under consideration.
- **Someone else's, being drafted:** **Suggest to** its author by name. It goes to the chair instead when the proposal has no signed-in
  author, or its author is no longer a member or the chair (decided 2026-12-24, #181). Only people on the committee see it, and nothing is filed.
- **Vote open:** **Propose as an amendment**, for those who may propose.
- **Decided:** the same, with a line that this asks the committee to reopen it.
- **Declared a minority report:** no field and no suggestion, since its wording is frozen (§5).
- **Vote open or decided, for those who may not propose:** no field; the note says a voting member or the chair can ask the committee.
- **The chair, on any undecided proposal with no amendment to it under consideration:** **Record as agreed wording** (§5) as a second button. Where the chair is the one who reviews the
  proposal's suggestions (no author is there to answer), the first button is the amendment, never a suggestion to themselves.
- **Adopted text, for an alternate or non-voting member:** **Suggest** sends the wording to the chair as a private passage idea
  (`POST /api/passage-ideas` with a `draft`), titled as a proposal would be; the title and a one-line reason are optional. The chair finds it under **Waiting for you** and
  files it from the idea's page. This replaces **Suggest wording** on a selection and the editor's capture mode (2026-12-05, #119 S7).

A private suggestion never becomes a public amendment by itself. When the vote opens under typed words, on the proposal or, for its author, on an amendment to it, the card says so, sends nothing, and offers
**Propose as an amendment instead** as a separate button; the reverse is offered when a proposal returns to drafting.

**Answering a suggestion** (decided 2026-12-24; #181). The proposal's note shows each open suggestion as a redline. Whoever reviews it
presses **Accept**, which makes it the proposal's wording, or **Decline**. Where accepting would put a pending amendment out of date,
Accept first names it and asks. The suggester sees that it waits, may **Withdraw** it after a
confirmation, and when it is declined may **Ask the committee to decide** or **Leave it**. The proposal's page offers both too (**Offer as amendment**, **Leave it**), since an amendment has no note. Leave it hides the reminder in this browser only and writes nothing. A declined suggestion whose wording
has since been typed into the place it was suggested for reads “Accepted”, offers neither, and leaves the note like an accepted one;
this is read from the text on screen and writes nothing. Nor does the list above the text then say it was declined.
**Ask the committee to decide** files an amendment in the suggester's name and links the suggestion to it in one write (`suggestionOffer` on
`/api/propose`), so no half-done state exists and pressing it again answers with the same amendment. For a suggester who may not propose, any
member or the chair can file it instead (**Propose as an amendment** in the note); the amendment is theirs and its origin reads
“Suggested by” and the name. The Worker lets any member offer any unanswered or declined suggestion, as §5 says; the note offers it only in these cases.
A redacted instance writes no such credit, and one that becomes redacted later stops showing it (§20).

**Lost answers.** A suggestion, an amendment and an idea each carry an id made at the first press and kept with the draft in every tab.
After an unanswered send of a suggestion, or of an amendment that can no longer be sent, the field is read-only until the record has been read:
found, it counts as sent; not found, the words can be sent again under the same id. Any other amendment, and an idea, is simply sent again under
its id, which the Worker answers with what it already filed.
If the proposal changed underneath, the send is refused and the words are kept.

Suggest wording and Amend each say what they do (decided 2026-12-26; #148: a member could not tell them apart): "Offer the
author different wording. The author decides whether to use it." (not to the author, nor where the chair answers for an author
who has left) and "File your own change to this proposal. The committee decides, not the author." In the menu that opens on
selected words the line stands under the entry; in a proposal page's actions it is the button's tooltip, which a phone does not
show. Comment carries no line. The Suggest window offers no Amend: Amend sits with the page's actions. An unfiled idea is drawn as a card under its
heading, labelled **Suggested wording** (**Comment** where it has no wording), visible only to people
with a role in the set. Where it has wording on the current text, or holds an open wording suggestion
there (the list read carries the newest one as `suggestion: { range, replacement }`), the card shows
that change redlined inside itself; it is never drawn in the text. Its id and wording never reach the
Text URL, print, the snapshot, editions or exports, and Combined never lists it. A filed idea is a
proposal and is drawn as one.
**File proposal** on the idea (`POST /api/passage-ideas/:id/file`, with optional `title` and `sections`,
both or neither) is open to the idea's author and to the set's chair (`canFile`); the proposer stays the author. The procedure
badge on a Proposals row and **Select recommended** are the chair's or an admin's (as Set report order); Combined is unchanged. The comment box says a comment shows
support or concern and cannot be voted on.

**Paste** (decided 2026-11-29; #25). Rule-text fields read only the clipboard's plain text, never
its HTML. Each pasted line break becomes a paragraph break, except before a short list item,
which keeps its own line; zero-width, text-direction and tag characters are removed (the Worker refuses text-direction
overrides, tag characters and half of a surrogate pair in wording instead of removing them; the England, Scotland and Wales flag emoji, which use tags, are refused too), and
non-breaking spaces and tabs become ordinary spaces. Every visible character, brackets included,
is kept as pasted, and the field says when a paste was changed. Hard-wrapped text and lost
tracked-change formatting are left for the member to correct.

### Coordinated changes

**Add another change** (decided 2026-11-14) chooses another passage in the same document or a
different document in the set, including a new section/plank. Both entry paths use one editor and
one draft per affected document: revisiting a passage edits that same draft, rather than keeping
independent replacements that could overwrite one another. Keep all changes under one title,
explanation and working id when they belong in one motion; unrelated recommendations remain separate.
On an edit, **Remove this change** on a passage the editor opened on puts it back as it stood before the proposal (the adopted text, or
the amended proposal's text), so saving drops the change; on a passage added with **Add another change** it drops only what was typed
there. When the chair records agreed wording it never takes the proposal's change out. Adding a removed passage again takes the removal back. The removal is kept in that passage's browser draft, so a reload keeps it.
A line where the box was offers **Put it back** until something else is added, removed or saved.
On the parent's page its author can **Accept into #M** an open amendment that is neither decided nor behind: their ordinary edit, begun from the amendment's wording.
The amendment is not decided or withdrawn by it.
Adding a passage that touches open wording widens that box to hold both.
Striking a passage never drops words typed in it: the box stays, and the person is told to remove that change first.
Wording the editor itself opened with (a proposal's earlier wording, a proposal filed again) is not typed: it can be struck.
In the editor sheet, passages added, widened, struck or added as new sections are kept with their words over a reload; a new proposal's when it is started again from the same first passage.
A kept strike or widened box opens in place of wording the editor opened with only when it was made over exactly that wording, which its draft records. A draft kept on exactly the lines the editor opens on takes their place as before.
Any passage kept in the browser opens again only while the lines it was typed on still read the same.
Where they have changed, or it only overlaps what is open, its words are shown to be copied instead, and a strike or a removal is said not to stand.
Before saving, review all affected passages grouped by document. Every document uses the same
proposal base, and the decision binding (§5) covers the resulting complete revision.
The `/api/propose` and `/api/proposal/<n>/edit` transactions accept the changed documents
together — one `changes_json` array saved atomically in a single `proposal_revisions` row —
verifying each document's expected base SHA and the expected `current_rev`; a `409` on mismatch
preserves the complete draft for review and never overwrites another edit.
Existing front-matter, text, blank and permission checks apply across the whole change.
All document texts land in that one revision row; there are no independently visible partial
saves. New proposals are created only after the complete revision exists. A later-step failure
is reported as such, not as a reason to discard a saved revision.

### Working passage

#49 extends this shipped workflow with the continuous draft-plus-selection comparison and shared revision updates in §1.

Decided 2026-11-21 and built in #43. The Editor can start from other proposals' wording: a member ticks proposed changes to the
passage, reads the result, edits it and files a proposal or prepares separate proposals (#46). The same Editor handles both and the
merge it uses is the same as Combined (§6). It shows the composed sentence with its sources and a review note when the
edits are independently anchored. Hard conflicts show the reason alongside the resolution status and stay open for the
member to choose wording or reconcile in the wording field.

- **Target.** Fixed by how the editor was opened: the adopted text (Text, or Combined without Amend), the proposal under **Amend #x**, or
  the proposal under **Edit**. The target is always part of the merge and selecting sources never changes it, so wording borrowed from a
  secondary amendment never makes that secondary a parent (§5). Changing target means cancelling and choosing Amend elsewhere.
- **Sources.** A fieldset lists every open proposal, not withdrawn and with no withdrawn ancestor, that changes the passage (a
  replacement overlapping it, or an insertion inside it or at its edge that does not begin a new section). The target and its
  ancestors cannot be ticked: the target reads "The wording you are writing on", an ancestor "Included with #x"; a proposal that no longer fits the adopted text is listed and
  disabled. Select all and Clear are offered. Opened from Combined, the editor starts with a **local copy** of Combined's selection,
  blank picks and insertion order; otherwise nothing is ticked. The selection is browser-local: ticking, choosing, swapping order and
  typing make no request, change no route and never write Combined's saved selection.
- **Same coordinates as Combined.** The passage is merged with Combined's own merge, so before any local edit its segments equal
  Combined's segments over the same lines. The passage grows to cover every change that crosses its edge, so a source is never
  half-applied.
- **Conflicts.** A conflict stays highlighted in **Selected changes** and the wording field reads the current wording there.
  It is reconciled by choosing one version (**Use #x’s wording**, **Keep the current wording**) or by
  rewording it in the field, and its heading says which ("Choose a version or reword it", "Reconciled here: …", "Reconciled in
  your wording"). Save is refused with a linked problem while any conflict in the filed passage is unreconciled. A summary lists every
  conflict with **Go to** buttons, and one polite status line gives the count left. Adjacent insertions that tie show Combined's
  sentence and **Swap order**.
- **Typing wins.** Until the member types, the field follows the selection. The first keystroke makes the wording theirs, stored as a
  draft as before (§20). Nothing is stored before they type; once they do, the whole field is their wording, including any words they chose to keep from the selected changes. If the selected changes later read differently,
  the editor says so and offers **Use the selected changes’ wording** (drops the typing, after one confirmation, as Cancel asks) or **Keep my wording**.
- **Blanks.** Picks fill a borrowed blank as in Combined. A borrowed blank of a proposal outside the target's line that is still
  unpicked in the wording blocks Save with a message naming it.
- **Two passages** whose spans grow into each other turn Save off, with an alert naming the two changes.
- **Continuous comparison (#49).** Beside the field, **With selected proposals** shows what the passage would read as with the member's
  current wording (the ticked changes of **In this proposal**) and every ticked proposal together, recomputed locally on each keystroke and
  selection change; it makes no request and stores nothing. The member's own wording is one more side of the merge, credited as **Your
  wording**; a part of it left as the target wrote it is credited to the target, and a change they share with a proposal is credited to
  both. A conflict the member chose a side for or reworded is theirs to settle (the sides that conflicted there are set aside); every
  other overlap, including a ticked proposal that reaches into the member's lines, stays a conflict, shown as "Still in conflict here",
  and until none is open there is no clean wording. In **Edit** and **Amend**, **Compare with adopted wording** shows the adopted lines
  the passage covers. In **Edit** of a proposal that is behind or no longer fits, that fold is replaced by the preview itself, drawn
  against the text a save is written on now (the adopted text; an amendment's, its parent's), open under the wording and above
  Title, with a line saying that everything marked would change it (and, where it no longer fits, that the box holds the earlier wording). Declared alternatives ticked together warn once, in Combined's words (§5).
- **Shared revisions (#49).** While the editor is open it reads `GET /api/snapshot` every 10 seconds while the tab is visible and the
  browser online, and at once on return, one read at a time. After 5 minutes in which no read
  showed a new `data_version` the wait doubles up to 60 seconds; a new one (anyone's change, or the member's own save), the window
  gaining focus or a return brings it back to 10 seconds. This only spaces reads out; it never refuses one (#97). The same schedule drives every passive read (the committee discussion,
  report explanations, machine review). It sends the held snapshot's validator when available
  and carries nothing about the passage, the selection or the draft.
  A ticked proposal is **pinned** at the revision (and effective inputs: edits, blanks, lineage) it was ticked at, in memory only. A newer
  revision, or an upstream change to its effective edits, is offered as **Review revision N** with the old and new wording over the
  passage, **Keep using revision M** and **Use revision N**; the preview changes only when the member accepts exactly the revision they
  reviewed (a revision that lands during review must be reviewed again). Newly shared proposals that touch the passage are offered
  unchecked as new. A withdrawn source (or one with a withdrawn ancestor) stops contributing at once and the member's wording is kept.
  Typing, focus and caret are never moved by an arrival. A passive read never clears a pending or uncertain write; an equal revision for
  the same audience changes nothing; a different audience (visibility) replaces the held record at once; a confirmed 401/403, or Access
  redirecting an expired session to its login (the read does not follow it, #73), removes the shared record from memory and says so
  ("Your access has ended."), while the member's draft stays in this browser (§20). A conflict
  choice belongs to the wording of its sides, so a side revised in place reopens it; a rewording settles only the conflicts the member
  had in front of them while typing, so a source that joins or a revision that is accepted later reopens its conflict.
  An open proposal page follows the record too (#148): for a person who may comment, the page's one private poll says when the instance's data version moved past the snapshot held and only then re-reads the snapshot (so a status, a decision or a wording shows without a reload and the page costs one poll, not two; after the page's own save, restore or withdrawal it reads the private record at once); for anyone else, and for an address the snapshot does not yet hold, the page polls the snapshot itself on the same schedule.
  Decided 2026-12-27: on a deployed instance an open tab also reads the snapshot on a route change and when the window regains focus, at most once every 30 seconds (ETag-conditional); a failed read is ignored.
  **Cost (#55):** about 360 requests per active editor-hour, about 60 per idle one. An unchanged private poll reads the
  settings and membership rows; a changed snapshot is returned in the same request, from the stored body when it is current (§7; §15 Larger bodies, Requests).
- **Which wording goes in this proposal.** Under **In this proposal** (**In this wording** while suggested wording is written, where nothing is filed) the editor names the target ("This proposes a change to the
  adopted text.", "This proposal amends #x.", "This revises #x.") and, once there are two changes to tell apart, lists each change
  from the target's wording to the member's, word by word, each with **Include in this proposal** (ticked by default; an Edit offers no such choice, because it replaces the proposal's whole revision). Where there is that choice, the list says "Untick a change to leave it out of
this proposal." and each passage's changes sit under the place they land (the adopted heading, with the paragraph where the
section has several and the passage is in one of them; 2026-12-26). Filed changes are remembered with the draft, so a reload does not offer them again, and a proposal this editor just filed is not offered back as a source. The preview
  and the filed text hold only the ticked changes, so "timing alone" files "50 days’ notice by mail" while the field keeps "by
  email". This word-level step works on the member's own wording only; Combined's merge stays sentence-level.
- **After filing.** A new proposal or amendment that left a change out keeps the editor open: it says "Filed as #N." with **Go to #N**,
  marks the filed changes "Filed as #N" (they stay out of the next proposal), empties the title and explanation, and keeps the
  passage, the member's wording, the selection and the stored draft, so the next proposal can be filed against the same target. When
  every change was filed, and always for an Edit, it closes and goes to the proposal as before. A refused or uncertain save keeps
  everything.
- **Separate proposals (#46).** On a single working passage select the changes for the first draft,
  leave the other changes unchecked and choose **Prepare separate proposals**. Each draft shows its
  target, exact changes, resulting wording, title and reasons. Revise or remove each separately.
  Each resulting text starts from the same target. For “50 days’ notice by email,” timing alone
  gives “50 days’ notice by mail,” and delivery alone gives “30 days’ notice by email.”
  **File 2 proposals** files each in order under its own proposal number. It stops on refusal,
  uncertainty or failed refresh. Filed drafts show their links and the rest stay in the editor.
  On an unknown result, **Check the record** finds the original filing or offers a retry of the
  same request. **File remaining** skips confirmed proposals. A changed target leaves the draft
  available under **Review saved separate proposals** on Text.

### Highlight to edit

- Selecting text in any document view opens a small popover:
  - in the **Bylaws** view, or on unchanged text elsewhere: **Change this** (on Text to everyone who may
    comment, elsewhere to those who may propose), **Comment**, and **Comment on
    #x** for each open proposal whose changes overlap the selected lines (a choice when several do),
    quoting the adopted wording. A comment belongs to a proposal (`comments.proposal_id`), so
    text no open proposal touches has no proposal to attach one to (decided 2026-11-19; #9). There,
    **Comment** opens the comment box under the paragraph (Comments, below), and the section action
    reads **Comment on this section** (with the document's own word for that heading level), behind the “…” at the end of each heading beside **Copy link** (decided 2026-12-05; #119; the box
    replaced the sheet 2026-12-24, #181).
    **Comment on #x** opens the comment field in that proposal's note, on the same screen, with the words quoted;
  - on text a proposal changed (provenance from §6) or on a Proposal page: **Amend #x**,
    **Comment**. On the Text screen **Change this** leads there too, for those who may comment (and,
    signed out, beside **Comment**): it types on the adopted paragraph.
  The action decides what is created: a new proposal (based on the adopted text) or an amendment (based on
  that proposal's current revision). Show the third-degree warning (§5) when it applies.
  **Two actions first (decided 2026-12-05; #119).** The popover, and the action list on a Proposal
  page, lead with two actions and put the rest under **More**; this governs the order above.
  - **Comment**, on any text.
  - One way to change the wording there. On the Text screen it is **Change this**, typing on the
    paragraph (above), whoever is typing. On a Proposal page
    **Suggest wording** goes to its author. Neither asks for explanation fields.
  - **More** holds **Amend #x** and, for a chair, the status and decision actions. Where a chair's decision is the gold action
    (DESIGN §8), it stays outside More.
    On a phone the in-place editor's Save row stays pinned above the bottom navigation while the form
    scrolls (#114).
  Nothing is removed and no action depends on role to be reachable: role decides only what shows
  first. Status chips show to everyone. Procedure badges, package controls and blank choices show
  by default to chairs; members reach them in Combined.
  A new idea's or proposal's title is written by the app and editable (`core/autoTitle.ts`): the place and the changed words
  only (“3. The Community, 3.9 Libraries: “100%” to “wholly””; “add …”, “strike …”), a struck or new heading by its own name
  (“Strike 3.9 Libraries”, “Add plank: Museums”, the word from the document's `structure`), both names for a change in two
  places. More than one change names the places and not the changes: “Changes to 1. Living Here, 1.5 Smoking”, “Changes to 1.5 Smoking and
  3.3 Towing”, “Changes to 1.20 Protection of Privacy and 2 more planks” (“places” where the levels differ). A whole new or struck heading
  keeps its own words, “Add rule: Candles and 1 more change”. A new section with no heading yet says where it goes, “Add a new rule after …”.
  Before any wording changes it names the place ("Change to Art. VII §4").
  It is written again on every change of wording (edit, accepted suggestion, agreed wording, fold, Update) until a person types
  a title of their own, which is never touched: a stored title equal to the one generated from its wording is an automatic one.
  Required explanation fields stay required to file (Progressive disclosure, below).
- Rendered rule sentences carry their 0-based source-line index (decided 2026-11-15), so
  highlight-to-edit passes an explicit `[startLine, endLine]` range in `docId` (expanded to the
  enclosing paragraph or intersected paragraphs, including multi-paragraph selections) rather
  than matching quoted text by first-occurrence substring or visible line breaks. Consecutive
  source sentences therefore render as flowing paragraphs (§4) across Text, Combined and Proposal.
  The selected passage opens in the editor's wording field with a live redline as they type; from
  Text and Combined the field opens in place of the passage in the document (see "In place on Text and Combined"). **Add another section after this** (the heading's menu) is
  available at section ends.
- **Progressive disclosure** (decided 2026-11-14): initially show current wording, editable wording,
  live redline, title and every explanation field required by the set's template. Optional
  explanation sections and blank-management controls use labelled native `details` / `summary`,
  not a wizard. All configured sections remain available and their content is preserved.
  Open optional sections containing existing content, and blank controls when the draft uses
  blanks; validation opens any section containing an error. Fields required to save are never hidden; fields required only to file appear at filing (Comments, Save now, justify at filing).
  Working ids stay automatic (§5). **Make a blank** (Start a proposal, above) creates the blank; the
  stored form is `[[name]]`.
- **Save** re-splits each changed paragraph into sentence lines and normalizes blank lines (§4),
  rejects an unchanged proposal, then `POST /api/propose`: one atomic transaction that verifies
  each base SHA, appends revision 1 with the complete `changes_json`, title, sections, blanks and
  default status, and assigns the next working letter (§5). A `409` preserves the draft.
- **Edit or amend from a proposal page:** both **Edit** and **Amend** seed the editor with the
  proposal's changed passage range(s) (or open the section chooser when a proposal has no text
  edits yet), never an empty selection that appends to the end of the document. Editing appends
  one coherent multi-document revision (`reason: 'edit'`), checked against `expectedRev`
  and each edited document's base SHA. A stale (`409`) save preserves the draft and shows the
  newer revision beside it for review. Title, sections, blanks and body update in the same revision row.
- **Behind?** On an unlocked proposal (§5), the editor starts from the rebased text, and Save
  writes the edited text on the new base SHA as a single atomic revision (`reason: 'edit'`); committing
  an edit onto the old base SHA is refused (`409 stale-base`) so it never commits a reversion of the newer base. If the rebase conflicts,
  the editor opens with the conflict shown and the member resolves it before saving. Amending an
  unlocked proposal that is behind updates it first. Amending locked wording instead starts from
  its pinned `bound_rev` revision:
  it must not update the parent implicitly. The pending/decided text stays fixed while the
  committee considers the proposed amendment.

### Comments

**Comment where you read (decided 2026-12-24; #181).** A comment is written and read on Text, without leaving the paragraph.
- **On a proposal:** its open note shows its comments and the field. The line above Post names who can read it by the instance's visibility (`readersLine`, `core/proposalView.ts`; decided 2026-12-25, #184),
  then, on a private instance, “You can withdraw it, but it stays readable.” and on any other “You can withdraw it, which hides its words while anyone can read this site.” Private: “Only people on this site’s sign-in list can read this, with your name.” Public: “Anyone can read this, with your name.”
  Redacted: “Anyone can read this, without your name.”, since a member is served the same stripped names. Its author can withdraw it (below).
- **On adopted text:** a box under the paragraph, with the selected words quoted. The line reads “Only people on the committee will see this,
  with your name. You can take it back, but it stays readable.” There is no title field: the title is the comment's first line cut to 120 characters. After Post
  the person stays on Text and the comment is a folding card under its paragraph, with **Reply on the full record** and **Mark resolved**
  (**Take back** on one's own suggested wording or unanswered comment, below). The open card says the words once: it hides a title that only repeats the comment's first line, and shows suggested wording's reason.
- **Name someone:** `@` and the start of a name offers the people holding a role in the set, and `@chair`; picking one writes the whole name.
  `@` counts at the start of the text or after white space, and the longest matching name wins. On a `redacted` instance a public comment
  offers only `@chair`, since a typed name would be public; a committee-only comment offers names. The toast after posting says who will find it.
- **Lost answer:** an adopted-text comment keeps its id until answered, so posting it again cannot save it twice. **Discard** on words already
  sent reads the record first: if the comment is there it says so, and if the record cannot be read a second Discard clears the box. If other
  words are on the record under that id, the box says so and the next Post makes a separate comment. Two tabs each posting the same words make
  two comments: each Post is deliberate. A duplicated tab carries the same id, so the same words posted from both are one comment.
- **Words already quoted:** choosing **Comment** on other words does not change what an unposted or unconfirmed proposal comment is about.

**Waiting for you (decided 2026-12-24; #181).** Above the text, anyone with a role in the set sees what waits for them; with nothing waiting, once everything the list is made from has been read, it reads “Nothing is waiting for you.” (2026-12-26), and in a set of more than one document, where only the document on screen was read, “Nothing is waiting for you in this document.” It lists one item to a row; past five, four show and the rest fold under “N more”, as under **Since your last visit**. What waits: a comment by someone
else that names them (or `@chair`, for a chair) and, for a chair, a vote left open, a held-over item now due, an adopted amendment not yet
folded in (each leads to the step that answers it, an amendment's to its row) and wording an alternate or non-voting member sent for filing. A suggestion on a proposal waits for whoever can accept it, until a vote opens;
a declined one waits for its suggester until they put it to the committee or leave it. Also waiting, each until **Done** (2026-12-26; a withdrawal listed here is not listed again under **Since your last visit**): an idea of yours that someone else filed as a proposal (read with the document’s ideas, as idea mentions are), and a withdrawal by someone else that took your amendment, or your unanswered suggestion, with it. Comments on open, undecided proposals are scanned across the set, adopted-text comments in the open document only. A mention stays until the person named comments there,
presses **Done**, or the item is decided (for adopted text: resolved or filed); opening it does not clear it (decided 2026-12-25, #184: a question was lost by looking at it). Done is remembered on this device only, and is kept at sign-out (§20).
A suggestion's card draws the whole sentence with the change marked, so nobody accepts words out of their place. Where the list of people is needed (a comment holds an “@”, or a chair has unfiled wording to sort), the line waits for it, so it does not change under the reader. If the list cannot be read, no name in a proposal comment is matched, unfiled wording is left out, and the line says so. **Since your last visit** also says, to the new author of a proposal someone else assigned to them, “#AB <title> was assigned to you by <name>” (from its `assigned` state event, until marked seen; not on a first visit, nor where names are hidden). It lists the document's proposals that are new or changed, with an “Updated” chip on the note, “N updated”
in Contents, and **Mark all as seen**. It also says once, without chip or count, that a proposal you wrote, commented on, amended or suggested on was withdrawn by someone else (“#X was withdrawn by its author.”, “by the chair” where the withdrawal carries the chair’s note, “with #parent”, else only “withdrawn”); opening it or **Mark all as seen** clears that. Where names are redacted only your own suggestion shows your part. Nothing is emailed and nothing is stored on the server: the marks are the `librecanon:activity:` values below.

**Comments after the text moves.** A comment whose passage still stands once in the adopted text, word for word, is drawn there
again; the others are listed above the text under “Comments on passages no longer in the text”, each with the passage it was made on.

**Passage questions.** A comment on adopted text is stored as a passage question: a title, question and
zero-based, end-exclusive range pinned to the adopted SHA, plus the words selected (`quote`, up to 5,000 characters): the thread quotes
those, not the whole passage, and without a selection it quotes the passage's first line cut to about 200 characters (2026-12-09). The title and stable private link are
discoverable on another signed-in device. The author or chair can resolve the thread; on the author's own unfiled suggested wording
and on their own comment nobody has answered (2026-12-25, a member looked for a way to take a remark back and did not read **Mark resolved** as one), the button reads **Take back**, and the thread then reads “Taken back by <name>.” (an idea already filed as a proposal keeps **Mark resolved**: the proposal stands) **Reopen** undoes either. A resolved idea cannot be filed, by the chair either, until it is reopened (`409 idea-resolved`; decided 2026-12-25, #184). **Show
resolved** on Text finds it again with its replies and attribution. A changed adopted base keeps
the original excerpt and asks the author to select a current passage.

**Develop and file.** The passage editor saves wording and explanation as revisions of the idea.
**File proposal** confirms the saved revision and the audience for the filed portion. The Worker
checks both, then assigns the working letter and formal number atomically. The private link,
attributed replies and suggestions remain available to the committee. Only filed revisions can
reach the ordinary snapshot and the formal proposal workflow.

**Save now, justify at filing (decided 2026-12-05; #119; narrowed 2026-12-24, #180).** A small edit
must cost no more than a shared document's suggestion: click, type, send. The explanation fields the
set's template requires are not asked for by **Propose** on Text; the note and the “Yours” line say
“no reason yet” until one is added. An idea (an alternate's or non-voting member's **Suggest** on Text) asks for nothing but the
wording; **File proposal**, by the author or a chair, shows the required fields (a chair who files an
idea left by an alternate or non-voting member becomes the proposal's proposer, since they cannot
edit a proposal). The one-tap reasons above the first field were removed 2026-12-24 (#181). Visibility of an unfiled idea does not
change: it shows, as a card labelled **Suggested wording** or **Comment**, only to the set membership
that can read it, and never reaches the ordinary snapshot (§20).

**Suggestions (#59).** Comment-capable members start from a highlight in proposed wording or
the **Suggest wording** button. When the person already has an open suggestion on this revision, the button starts from that suggestion's passage and replacement (saving makes a new one). An open suggestion says "Not yet taken up by a member or the chair" (on a withdrawn proposal, "Proposal withdrawn"); an idea its viewer cannot edit or file says it is not yet taken up by a member or the chair. On a proposal, the button identifies the proposal and starts
with the first affected passage that fits in a suggestion. **Change target** opens the passage
finder, which opens directly when there is no suitable passage to preselect. The finder supports keyboard
selection of a phrase and an explicit whole-passage choice. Search matches show their surrounding
words. When the rendered highlight cannot be mapped to its exact source, ask the member to select
the exact target or explicitly choose the whole passage. The composer shows document, passage,
revision and a live redline before Save. Removing wording requires an explicit action. Returning
to the passage restores focus and leaves an unsent draft available to resume. Saved suggestions
can open the target in context: the changed words marked within the text around them, or, once the wording has moved on, the
suggestion against the words it was written on.

A suggestion binds a source revision and document hash to its exact target. Phrase replacements
preserve all characters outside the target. The author can accept or dismiss while drafting. A proposal
with no author fingerprint (a seeded or imported one), or whose author is no longer a member or the chair, has no author to do it,
so the set's chair accepts or dismisses its suggestions on the same terms; while the author can answer, the chair cannot
(decided 2026-12-05, #112; departed authors 2026-12-24, #181). An author who gets the role back answers again.
Acceptance appends a revision and records the suggestion disposition together. It is refused with `409 amendment-pending` while an
amendment to the proposal, at any level below, is under consideration, as agreed wording is (§5; #187); the screens then say so in place of Accept, and declining stays. Concurrent
suggestions retain their individual source wording. When the source changes during composition
or review, retain unsent replacement wording, identify the earlier target and require a fresh
comparison and explicit review against the current target. Pending suggestions can open an
amendment preview and retain their provenance when offered. The chair can open a suggestion
in the wording preview and record the agreed wording (§5, Record as agreed wording). Opening
the preview does not record agreement. A used suggestion reads “Used in the wording …
recorded as revision N” (`disposition: 'recorded'`).

**Proposal activity (#59).** The list row and proposal heading distinguish wording changes
from comments, private suggestions and filed amendments using distinct icons and visible links.
Suggestion links read “N suggested wordings”, never bare “suggestions”, and the Suggest wording
sheet says suggested wording is replacement wording for one passage, not a comment, and that saving it does not file a proposal or amendment (#58). An activity link focuses its
corresponding section or first unseen item. A substantive wording change links to a redline
between the previous viewed revision and the new revision. If the earlier revision cannot be
compared, offer the current wording. A newly filed amendment or a procedural status change does
not mark the parent wording changed. Each activity type has its own viewing baseline. Show
totals before a baseline exists. New counts refer to activity since the reader last viewed that
category on this device. Marking one category read does not clear the others. Separately, a
proposal this browser opened before whose revision, status or comments (one added or withdrawn) have changed since
carries an "Updated" chip on the Proposals list and, once, on its page; the list summary says
"N updated since your last visit", and opening the proposal clears its mark. The reader's own comment, comment withdrawal, new wording or status record never sets it (their own comment is never counted as new, wherever it was written), and posting a reply marks the comment it answers as read. The last-seen
values live only in `localStorage` under the same `librecanon:activity:` key; no server state. A batched,
access-checked read provides suggestion markers only to current members of the specified set;
a refusal clears them without offering a retry. Private suggestion identity and text stay out
of public snapshots, editions and links.
Leaving a proposal's page marks its comments read. The chip says what changed: “Updated: recommended, wording changed”.

Report explanations supplied after the vote (§5, #65) have their own committee-only read,
`POST /api/rankings {set, order, out}` replaces the voting member’s own ranking (500 distinct proposal IDs total) without changing data_version. `GET /api/rankings?set=` returns named voting members’ rankings and the caller’s own lists to any set role or admin, private, no-store. See also `GET /api/report-rationales?set=&number=`, under the same rules: a current role in the set in every
visibility mode, `private, no-store`, no fingerprint. The Proposal page reads it, and checks for others'
submissions with the passage watcher.

`POST /api/meeting {set, item}` (the set's chair only; `item` a filed proposal of the set, or `null` to take it down) keeps the one row per set of `meeting_now`: proposal and time, no name. `GET /api/meeting?set=` answers `{item}` or `{}` to any set role or admin, `private, no-store`, and `{}` once the row is 12 hours old, so a laptop shut without **End meeting** stops showing. The row is outside the record like rankings: no `data_version` change, not in the snapshot, an edition or an archive; restore, New term, clearing the roster, deleting the set and demoting or removing a chair remove it.

The committee-only read uses `GET /api/passage-ideas` with a set and a document, idea ID or formal
number. The Worker requires a current role in the specified set in every visibility mode, serves
`private, no-store`, and excludes fingerprints and preparatory aliases. Active private views
check for shared updates with the passage watcher. A private write recovery checks that record
before another submission. Export and restore carry the internal threads and suggestion history
in the full admin archive.

- **Comment** (`POST /api/comment`) appends a comment row: `> quoted selection`
  (when there is one) + the comment, both stored verbatim with newlines intact, carrying the
  author's attested name from their sign-in (§10). An `alternate` or
  `nonvoting` member may comment: on a proposal, and on adopted text by a passage question or an idea (**Suggest**)
  (§9, decided 2026-12-08 after a simulated first-time-user round: as in a meeting, those who read along may speak). They may not develop, edit,
  file or amend; the Worker allows `POST /api/passage-ideas` (capture) and replies to the `comment` roles and keeps edit and file with
  the author or chair (`propose` roles).
  A resend of a comment the same person posted there in the last ten minutes (same proposal, text, quote and reply, not withdrawn; a second
  tab, or a retry after an unconfirmed answer) is answered `201` with that comment's id and writes nothing, so it is never posted twice;
  the same words posted later (after a revision, say) are a new comment (#147,
  decided 2026-12-11 over a client-made key, which a second tab would not share and which needed a new column).
- **Reply** on a comment (`replyTo`, the id of a public comment on the same proposal; 2026-12-09) posts an ordinary comment that
  names the one it answers ("replying to Name"). Anyone who may comment may reply; a reply to a comment on another proposal, a
  private reply or a missing comment is `404`.
- **Withdraw** (`POST /api/comment/withdraw {set, id}`; 2026-12-09) is the author's alone, while they still hold a role in the set:
  it stamps `withdrawn_at` once. The row and a backup keep the text. On a private instance the snapshot serves it, folded away under
  "Withdrawn by author"; on a public or redacted one the snapshot, and every report made from it afterwards, has the
  comment with an empty body and no quote (decided 2026-12-25, #187). An instance made private again serves the words to its members, and
  Admin says so before the change is saved. There is no edit and no undo. Anyone else's withdraw, a second one, or one on a private
  reply is `404`. Redaction keeps `replyTo` and `withdrawnAt`, which carry no identity. Withdraw asks for an inline
  confirmation first.
- **Withdraw a wording suggestion** (`POST /api/wording-suggestions/:id/withdraw {set}`; 2026-12-09) mirrors it: the author's
  alone (fingerprint match), while they hold a role in the set, on an open suggestion not yet offered. It closes the suggestion
  as reviewed by the author with `withdrawn = 1`; the text stays in the record, shown "Withdrawn by author", and it can no longer
  be accepted. There is no edit: Suggest wording reopens the person's own open suggestion to revise. Anyone else's or a second
  withdraw is `404`; a reviewed or offered one `409 suggestion-reviewed`. The record read marks the reader's own suggestions
  `mine: true` (computed in the Worker; no fingerprint leaves it), which drives Withdraw and Suggest wording's reopen. Withdraw
  asks for an inline confirmation first.
- **An unfiled idea always holds a question or wording.** Editing one, or accepting a suggestion on one, so that it would hold
  neither is `409 needs-wording`; a backup holding such an idea would be refused on restore.
- **At most 20 open ideas per person on a document** (decided 2026-12-25, #186): the next one, or reopening a resolved one, is
  `409 too-many-ideas`. Filed and resolved ideas do not count, and a resent capture is answered as before. The document's list sends an open
  idea's wording; for a resolved one it says only that there is some (`worded`), and the full record carries it.
- **An unfiled idea's wording is at most 100,000 bytes (UTF-8) longer than the adopted text**, for each document it changes
  (decided 2026-12-27): capturing, editing and accepting a suggestion past that is `413 too-large`.
  It is a margin and not a flat cap, so a long document can still be reworded.
  A filed proposal keeps the limits it already had, and filing does not check this one.
- The editor sends selected wording as an editable Markdown blockquote in `body`.
  The API also accepts a separate `quote` field and renders it for comments that use it.
- Comments render through the single Markdown component, no raw HTML (§10, §20).

**Machine review (#70; §15 Instance configuration, §20).** Off by default; an admin turns it on. It advises only: a review never edits
text, files anything, changes a status, moves `data_version` or blocks a save, and nothing depends on one having run.
- **What and who.** One open, filed proposal at a time (amendments included), reviewed by a member or the chair of its set:
  `POST /api/review {set, number, expectedRev}`, where `expectedRev` is the revision the person saw (any other is `409 stale`). Withdrawn,
  folded and cycle-closed proposals are refused (`409 closed`); an unfiled `~` draft has no number, so it can never be named. An
  amendment is reviewed against its parent's wording, a proposal against the adopted text. There is no whole-set review (decided
  2026-11-29): at a national committee's size, its adopted texts and proposals together exceed the prompt cap and Workers Free's
  10 ms of CPU per request. Cross-proposal conflicts stay with the merge's conflict counts (§5).
- **One at a time, within limits.** One review in flight per proposal (`409 review-running`); a run past its deadline reads
  as a timed-out failure and no longer blocks. Every run counts against the instance's hourly pool (`429 review-instance-limit`) and
  the person's hourly cap (`429 review-person-limit`); a prompt over 200,000 characters is refused, never cut (`413 review-too-large`
  with the count). Each refusal comes before the service is called or anything is counted.
- **In the request.** The button waits for the reply (90 s; the browser waits 95 s). This is not a write to the record: the browser
  takes no write lock and reads no snapshot, so editing, commenting and deciding stay available while it runs. The reply, or the
  failure, replaces the stored review for that proposal; re-running is always allowed. A reply that contains the key has it replaced
  before it is stored.
- **Automatically.** In the admin's "Also review each draft save" mode, the Worker also reviews a filed draft after each save that
  changes its wording or blanks (propose, except a minority report that asks for no change; an edit that changes them, filing an idea, accepting a wording suggestion), charged to the
  person who saved, in the background after the response (`waitUntil`, 25 s). A refusal there is silent, a failure leaves the last
  finished review in place, and the save is never delayed or failed. Review button
  only is the default on every instance; a `private` instance may opt into this mode once the admin has confirmed the host with its
  private-instance warning (§20; decided 2026-11-29).
- **Reading.** `GET /api/review?set=&number=` answers `{ enabled, runnable, review, stale }` to anyone with a role in the set or an
  admin, on every visibility, `private, no-store`; `stale` is true when the proposal has moved past the reviewed revision or is no longer
  open, and `runnable` is false while the endpoint is missing or its host unconfirmed (the panel then says new reviews are paused
  instead of offering the button). The panel checks again with the passage watcher, so an automatic review appears when it finishes.
  The reply renders only through `Markdown.svelte`, its headings starting at level 3 under the panel's own heading.

### Status

**Try out a wording.** Any member or the chair can open the wording of an open item in the preview (the editor in `agree` mode: typed from the item's own wording, selected changes feed only the comparison). The page's button reads **Record as agreed wording** for the chair on an undecided item and **Try out a wording** otherwise (#109). On an undecided item the chair also sees a **Committee agreement** fieldset (note, date) and **Record as agreed wording**, the only gold button, can correct the title, and can give each blank the value the committee chose: it is written into every use, and the blank is gone, with Undo until the wording or the blanks change, and an automatic title is shown as it will be written again (the title shown is the one recorded); everyone else, and anyone on a decided item, sees “preview only”. The proposal page's **Wording** timeline lists each consideration, agreed wording (“Wording agreed · revision N → M”, with **View wording** and **View earlier wording**) and release.

**Set status** marks a stage that decides nothing: pick a status (the current one is preselected, else the first the person may record) that
applies to the kind and that the person's role may record (§5), then optionally a note, a ballot reference and a count (a non-numeric count is marked), with a date, today by default and not later.
A result is recorded in the chair's step (§5): the outcome, then without objection (`withoutObjection`), by consensus (`consensus`) or a count (yes and no as whole numbers, abstain blank meaning 0;
empty fields and a count of zeros are marked and not sent). A `decided` status with no manner is `400 manner-required` (§5). Appends
the status event (`bound_rev` set on `consider` and every `decided` status) in one atomic
transaction (§5). The history shows who recorded it and when, and the roll when
there is one. The app records results; it does not run ballots.

**What the step sends (decided 2026-12-24, #182).** Every write names what the chair was looking at, so a second tab or a second chair is refused and shown what the first one did.

| Button | Request | What it is checked against |
|---|---|---|
| Open the vote | `POST /api/status`, `event: "consider"` | the revision shown, and the decisions above that it said it would reopen (`reopens`) |
| An outcome | `POST /api/status`, `event: "status"` with the manner, date and ballot | the revision shown |
| Fold in | `POST /api/proposal/<amendment>/fold` | the amendment's revision |
| Take a hold-over back | `POST /api/proposal/<n>/hold-over/undo` | the hold named is the item's, nothing later ended or replaced it, and the item is open and undecided |
| Hold over | `POST /api/proposal/<n>/hold-over` | the item is still open and undecided |
| Close the vote | `POST /api/status`, `event: "return_to_drafting"` with the reason | the vote is still open |
| Reopen | `POST /api/status` with `reconsidersEventId`, the reason and `reopens` | the decision that stood when the form was opened |
| Correct the record | `POST /api/proposal/<n>/correction` with the count, the reason and where the right count is recorded | the count and last correction that stood when the form was opened |

- **In flight:** every button of the step is off, here and in every other note, because the app sends one write at a time.
- **Refused:** the record is read again, the step says why in words, and what was typed stays while its form still applies.
- **No answer:** the step offers **Check the record** and never sends again by itself. An adoption that was not confirmed sends no fold.
- **Saved but not refreshed:** the step offers **Retry refresh**.
- **Reload, or the note closed:** an open form and its words are lost. Nothing of the step is kept in the browser.
- **From the meeting's bar** (§5; #183): the same requests. An outcome sends today's date and no ballot, Undo of a decision is Reopen with the reason "Recorded in error" (or the Reopen form with an empty reason when a decision above it would reopen too), Undo of a hold-over takes it back (above), and leaving an adopted amendment sends Fold in. While one is in flight or unanswered the bar cannot leave the item. After a reload the current item comes back, and an adopted amendment that is not folded is still folded on leaving, unless something keeps it (§5). A meeting open in two tabs is one meeting: each takes up what the other stores.
- **The record moves under an open form:** the form stays while it still applies and otherwise gives way to what the record says. If the decision or count it was opened on
  changed, the first press says so and sends nothing.
The full record shows the set's configured recommendation rule in one line, separately from convention adoption guidance (§5). The recorder confirms the applicable rule;
the entered outcome is never computed from tally fields. This does not add attendance or quorum
tracking, and does not make the app's record a certification that the meeting was quorate.
For a substantive decision, the recorder confirms the exact revision, comparison base and any blank
definitions in that revision (§5). The write path verifies those references and stores that binding (`bound_rev`),
rather than silently substituting the newest revision or the recorder's current exploratory
selection; no record is written when the references do not verify. Unavailable wording cannot be
recorded as an exact-wording decision. Later reads resolve the recorded `bound_rev`, not
the current revision.
Through the Worker (decided 2026-11-12): only on an open proposal (a withdrawn, cycle-closed or folded one is
refused; restore comes first); `by` is the member's assigned name, never sent by the app; `date` is the
decision date, which the app may send (a real `YYYY-MM-DD`, at most one day ahead for time zones) and
which defaults to the day of recording (UTC). Text fields (`note`, `ballot`) are one line.
### Formal consideration

The chair for the set may open the vote or close it without a result (§5). Planned (#64): a designated recorder will also be able to mark the exact revision put to an external ballot. Release stays with the chair.
Both append a consideration event validated against the current D1 state; neither changes the
set's outcome vocabulary.
Begin preserves the exact revision and base confirmed by the chair, as `bound_rev` (§5). Release names that pending
wording and requires a non-empty note of how the committee agreed to reopen it.
Both events stay in `considerationHistory`. The Worker checks current state, not a stale browser's
controls, and refuses a release after a substantive decision. Pending wording remains available from the history (§5).
Agreed wording (§5, Record as agreed wording) is the one change to the pending wording: it appends an `agree` entry that names the revision it
replaced and the one agreed, and from then on the agreed revision is the wording under consideration (a decision or a release binds it).
Record as agreed wording is under **More** in Take part and read, or a button of its own when it is the only extra action.

## 10. Access and security

Members write through the instance's Worker, the **write broker**. The sole auth model is
Cloudflare Access JWT validation plus a D1 `members` / `member_roles` lookup on every request.
There is no second mode and no member path around the Worker.

### The write broker

- **Where it runs.** The site is a single Cloudflare Worker serving static assets and `/api/*`
  against its D1 database (§7, §15); every other path is a static file and runs no code.
- **Private data is never a static file.** Live snapshots, editions and API responses are served by
  the Worker: on a `private` instance only after the same sign-in check as writes (below) plus a
  current D1 membership lookup, with `Cache-Control: private, no-store`. On `public` and
  `redacted` instances the four open read routes (`GET /api/snapshot`, `GET /api/version`, `GET /api/editions/*`,
  `GET /api/proposal-wording`) are open (not gated by Cloudflare Access, §15) and snapshot/edition reads are edge-cached (§7), since there
  is nothing to protect. **`GET /api/health`** (§15 Engine updates) is not one of the four and is not in the Bypass application: the
  Worker answers it without a sign-in check because it returns no record, only `{ "engine" }` or `{ "error": "unhealthy", "failed",
  "engine" }`, `Cache-Control: no-store`, GET and HEAD only. On a `private` instance, and on any instance for a caller outside the
  Bypass routes, Access still stands in front of it; the updater reaches it through a service binding. It costs one D1 read and one
  asset fetch. Static `data/snapshot.json` and `data/version.json` files exist only for
  offline and test builds (`npm run snapshot` writes them through the real Worker) and in the hosted sample (§13), and are never part of a deployed
  site: the deploy workflow does not run that step, and the Worker answers `404` to anything under `/data/*` (it is in `run_worker_first`), so a copy left in `dist/` by a local build is never served. A static file is never redacted,
  so it must never hold live private data.
- **Sign-in.** A member signs in through Cloudflare Access with a code emailed to them; no
  password and no other account. The Worker validates the Access token on every protected API request
  (signature against the team's published keys, a fixed algorithm, the application's audience
  tag, the issuer, the expiry, and a non-empty email) and takes the verified email as the
  member's identity (`app/core/accessJwt.ts`). It never trusts the header unvalidated, and
  every failure, including missing configuration, is a refusal.
- **Storage.** D1 is the only storage of the site Worker (the optional updater Worker keeps its own records in one KV namespace, §15): twenty-five tables (`STRICT`, foreign keys enforced; schema in
  `app/worker/schema.sql`). No member's browser holds any credential beyond its Access session.
- **Not a proxy.** The Worker exposes the app's own operations (propose a single- or
  multi-document proposal or amendment, edit, rebase, fold, withdraw, comment, set a status,
  record formal consideration or its release, record agreed wording (chair only), publish an edition, change the roster, and the
  admin's import, seed, delete-set, configuration, new-term, export and restore), each
  checking the caller's role for the set it touches, binding the exact revision it acts on, and
  executing atomically. It never forwards an arbitrary request. It changes adopted documents
  only through an admin's import (`import-set`, or `import-document` at New term), removes a set only through an admin's
  `delete-set` (§12), and replaces instance state only through a validated admin restore.
- **Requests.** Every write is a `POST` with a JSON body, a same-origin `Origin` header and only the
  listed fields; anything else is refused. A write names its set, and the Worker checks that the
  proposal belongs to that set before it applies the role. Mutating writes carry the
  `expectedRev` (or base SHAs) the writer saw; a stale one refuses with `409` and the draft is
  preserved (§7). Text a member sends is stored verbatim and rendered only through the single
  Markdown component, never as raw HTML (§20).
  Text that could nest quotes or lists more than 32 deep is refused (400), both what a member sends and
  adopted text (seed, set or document import, restore). On a line, each leading quote mark, list marker
  or typed bullet counts as one level, and so does each two columns of indentation before or between
  them (a tab is four); indentation alone and a rule line such as `* * * *` do not count.
- **Little stored.** The Worker keeps no member data of its own. D1 holds the records; portable
  backup files hold fingerprints, never email addresses (§7, §20).
- **Secrets** (Worker secrets, set at setup, never in git): the
  key that fingerprints emails (Members and roles); the Access JWT settings; and a Cloudflare
  API token limited to **Access: Policies**. The Access team domain and audience tag
  (`TEAM_DOMAIN`, `POLICY_AUD`) are identifiers, not
  secrets.

Costs accepted with this design (§20): the Worker is security-critical server code; whoever
controls the Cloudflare account controls every write and every record. An instance keeps
portable Admin exports outside Cloudflare so its record does not depend on one account.

Proved on the deployed site (2026-11-11): the `Cf-Access-Jwt-Assertion` header reaches a
static-assets Worker's script on the `workers.dev` hostname, and `GET /api/whoami`
(now in `app/worker/read.ts`) returned the signed-in member's verified email. From outside, a request
with no sign-in, with a forged header or with a forged cookie is redirected to the Access login
before it reaches the Worker. Not proved: that no other hostname reaches the Worker (preview
URLs are off in `wrangler.toml`, and the validator refuses any token not issued for this
application's audience tag either way).

**Sign-in routes** (`app/worker/read.ts`; `GET`/`HEAD` only, `405` with `Allow: GET, HEAD` otherwise). They work
on every visibility, need only a verified Access token, and answer the caller alone, so every answer is
`Cache-Control: private, no-store` with no `ETag`. `/api/whoami` returns `{ email }` for any verified caller,
listed or not. `/api/session` looks the caller up by fingerprint in `members` and `member_roles`, fresh on
every request, and returns `{ name, admin, roles, activityOwner }`, with `founding` for a holder of a founding grant (below). The activity owner is the browser's
key for the verified caller: the SHA-256 of `activity:` and the member's keyed fingerprint, so an address cannot be tested against it
by anyone who reads the browser's storage; it is used only to scope local activity and suggestion
drafts. Keeping it in the session lets the browser clear the right account's data if Access refuses a passage
read after that session expires. The route can also return `403 not-on-list`, whose body is `{ error, activityOwner }`: the verified caller's own activity owner and nothing else, so their browser can show them what they had typed and not sent (§20). No other refusal carries it. It can also return `500 not-configured` (no fingerprint
key), `500 bad-member-name` (a stored name that fails `isSafeName`) or `503 unavailable` (D1 failed, never with
SQL). `/api/login` returns `303` to `/` for a verified caller; it exists so the app can send the browser
through the Access login on an open instance, where `/` itself is not gated (§8 Sign-in). An unverified caller
gets the validator's own refusal (`401` with its reason, `500 not-configured`, `503 signing-keys-unavailable`),
on write routes too. Every other `/api/*` path the Worker does not serve is `404 not-found`.

### Members and roles

The D1 `members` table lists each person: a numeric `id` (the browser's only handle on them), a display `name`, a unique fingerprint,
an optional instance-wide `admin` flag and an optional `founding` grant; `member_roles` holds their role per set.

- **No email address is ever stored in D1 or backups**, in any visibility mode. Cloudflare
  Access holds the emails (it must, as the sign-in list). The Worker hashes the verified email
  with its key (`FINGERPRINT_KEY`: HMAC-SHA-256 of the lower-cased email) and looks the entry up;
  without the key nobody can test a guessed address against the tables. Losing the key costs
  re-entering the members' emails, nothing else. Fingerprints never leave the Worker: the
  snapshot and exports carry names, never fingerprints. The one place a roster address is returned to someone else is `reveal` (below), read from Access for one row.
- **Names are assigned, not typed.** The name on a member's records is the `name` the chair or
  admin entered for them, looked up from their verified sign-in. A name is 1 to 100 characters
  with no leading or trailing space, no `<` or `>`, no control character (`\p{C}`), no line or
  paragraph separator (`\u2028`, `\u2029`), and no line break
  (`isSafeName`, `core/members.ts`): a name that could break rendering or exports is refused when
  the roster is written, makes the tables invalid when they are read (a bad row fails closed,
  §20), and is refused again wherever a name is recorded.
- **Roles, per set.**

  | Role | May |
  |---|---|
  | `alternate`, `nonvoting` | view and comment (on proposals, and on adopted text by a passage question or a suggested wording, §9), and supply a report explanation after the vote for the chair to accept (§5, #65). Two names, one set of permissions: an alternate, or a non-voting member. Neither counts toward a quorum or a vote (a vote cannot be transferred, RONR 45:70; the president, ex officio, is not counted for a quorum, 50:16) unless the organization's rules say otherwise |
  | `member` | also propose, amend, edit an unlocked draft, record the statuses whose `roles` name `member` (none unless the configuration says so, §5), declare and sign a minority report, withdraw their own signature or a declaration as declarer or proposal author (§5), and be listed in a roll call |
  | `chair` | also record formal consideration and its committee-authorized release, record every status whose `roles` name the chair (a status without `roles` is the chair's alone), publish an edition, and add, remove, rename and change the role of people in this set (alternate, nonvoting, member), set the report order (§5), and change the date of the set's convention, nothing else in Committee settings (§15) |
  | `admin` (instance-wide flag) | invite a founding chair (below), assign the chair and the admin flag, change any role in any set, import, change configuration, start a new term, export and restore; no committee rights unless also given a role |

- **The founding chair** (decided 2026-12-03). An admin invites someone to set up a document set without making them an admin:
  `add {email, name, founding: true}`, with no set, role or admin flag, sets `members.founding` to `""` (pending), also on
  a person already listed. A pending grant allows one `import-set` of a set that does not exist (`409 set-exists`); the same
  transaction makes the holder its `chair` and sets `founding` to that set id. While they chair it and it holds no filed
  proposal, they may also `import-set` it again to correct it (the same rules as an admin's import) and `seed` it
  (`409 not-empty` afterwards). Nothing else opens: no other admin route, no other set. Every such write re-asserts the
  grant, and that the set is still empty, inside the batch. An admin's change to that set (`import-set`, `committee-settings`,
  `import-document`, `new-term`) sets `founding` back to `NULL` in the same batch (decided 2026-12-03): the founder stays
  chair, and their next upload cannot undo it. So does their ceasing to chair it (`set-role`, `remove` from the set,
  `clear-set`): being made its chair again does not bring the right back. A pending grant keeps a person with no role and no
  admin flag on the list (removal from a set, `set-admin false`, `clear-set`); removing them from the instance ends it.
  Inviting someone who is already an admin is `409 already-admin` (re-asserted in the transaction), and inviting a holder of a used grant starts it
  over, ending their rights on the set it named. The roster marks pending rows (`founding: true`) for an admin only, never an admin's row. Backups carry the column and restore checks it.

  There is no reader role. On a `public` instance anyone views without signing in; on a
  `private` one only the people in these tables get in. The Worker checks the role for the set
  being written, so two committees in one instance are separated for writing (§15, Several sets).
- **Designated recorder (planned, #64; for committees using a separate secretary).** The chair
  may designate or revoke a member of the set to transcribe external questions, decisions and
  clerical corrections. Each entry is attributed to its actual recorder. This grant covers recording
  only. Roster management, publishing and changing motion wording keep their existing role checks.
  Where the committee supplies its seating rule, a seated alternate and the seat filled are recorded on
  that roll call. The seat counts once, the source is retained and the membership of the set
  is preserved across ballots. A later permanent appointment uses the ordinary roster change.
- **The sign-in list follows the tables.** Adding or removing a person must also change the
  Cloudflare Access policy, and a chair does that without touching Cloudflare: the Worker
  changes the instance's one committee policy (its id is a Worker setting) with its
  Access-policies token. The tables hold fingerprints, not emails, so the policy cannot be rebuilt
  from them. Instead the tables are authoritative, and the two writes are ordered so that a half-finished
  change can only leave the policy with an address too many, never one too few, which the next
  change removes:
  - **Add:** the chair or admin enters the email. The Worker adds it to the policy, then writes
    the entry and its fingerprint to the tables.
  - **Remove:** the Worker deletes the entry from the tables (writes are refused from that
    moment), then removes the address from the policy.
  - **Tidy, after an add or a removal:** the Worker reads the policy's addresses, fingerprints each (lower-cased,
    as for the tables) and removes every address whose fingerprint is not in the tables. The Admin screen's
    "Check sign-in list" runs the same step on demand and reports how many addresses it removed,
    never the addresses. The addresses are held in the Worker's memory for the request only, never
    logged or returned.
  - A table entry with no matching address (the policy was changed in the dashboard) cannot be
    repaired without the email: the chair re-enters the address, and an `add` of the same person puts it back.
    `POST /api/members {action: "unmatched", set?}` lists those names: the roster rows (member `id` and name only) whose address is not on the
    policy. An admin may ask for the whole roster or one set; a chair only for a set they chair (`set` required; another set, or none, is `403`);
    everyone else `403`. It is read-only and `private, no-store`, runs only on tables that read and validate (`409 tables-invalid`), holds the
    policy's addresses in memory for the request only, and returns neither an address nor a fingerprint.
    On Admin, **Find people who cannot sign in** (a chair or an admin, for the active set) asks for it and marks those rows of the roster table
    "Cannot sign in"; the row's **Add address again** fills Add person with the row's name and role and moves to the Email field, since the address
    cannot be recovered. The marks are cleared whenever the set or the record changes (a person added, say), so none outlives the answer it came from.
    The old row's address is not known: the same address puts that row back, a different one makes a second row beside it, so the notice after
    the repair tells the chair to use **Change address** on the old entry, since removing it would lose that person's history. **Change address** (below) is the fix when the address was mistyped or has changed.
  - **Re-address** (#31). `POST /api/members {action: "re-address", id, email}` gives a person already on the roster a new address and keeps
    the row: the same `id`, name, roles, admin flag and founding grant, and everything they wrote (authorship follows the person: every
    `*_fingerprint` column is rewritten in the same batch, §20). The authority is `rename`'s: an admin on anyone but themselves (`409 self`: their
    session would end mid-request); a chair only on a non-admin whose every role is a non-chair role in a set they chair. Under the sign-in
    lease the new address goes onto the policy first, one guarded batch then moves the tables (roles deleted and re-inserted, fingerprint and
    history rewritten, `data_version` bumped once), and a tidy takes the old address off. An address that already belongs to another row is
    `409 address-in-use`; the same address is a repair of the policy only. A person already counted or signed under the new address keeps one row
    (`review_usage` counts of the same hour add; `minority_signers` keeps the new address's row), and when the new address belonged to a removed former
    member, that member's remaining records become this person's. The old address is refused at once, and the person's activity owner (the draft
    key, above) changes with it: open drafts are not carried over, and the help tells people to save first. An admin's restore upload in progress
    is not carried over either: they start it again. A chair cannot re-address or reveal a person holding a founding grant (an admin hands that right
    on); a restore of an older backup undoes a re-address, and the row then shows Cannot sign in until it is re-addressed again.
    `POST /api/members {action: "reveal", id}` returns `{address}` for the same callers: the address on the policy whose fingerprint is that row's,
    or `null`. It is the only place a roster address is returned to another person. It is read from the policy for that one request and never from D1, `private, no-store`,
    re-asserts the caller's right after the read, writes and logs nothing, and returns only the one row's address, never the list. This is a
    convention-level guard, not a defence against the chair, who typed the address and can already read it in Cloudflare.
  - Everyone who signs in must be in the tables, admins included: tidying removes any other address
    (the first admin is written to both at setup, §15 Instance setup).
  - **Tidying never runs on doubtful tables.** It runs only when the membership reads and validates
    (empty tables, or tables with no admin, are invalid), and only in a request whose caller was
    found in those same tables by fingerprint. That proves the Worker's key matches the data, so a
    wrong or rotated key cannot pass this check and wipe the list. The caller's own address
    stays because the caller was found in those tables. A tidy that would remove more than half the addresses left
    once a just-removed person's own address is out is not applied: the Worker reports the count, and an admin
    confirms it (`confirm`) before it runs. The same check runs before the tidy that follows an add or a removal.
  - A failed step is reported (`The sign-in list could not be updated (tidy); run "Check sign-in list".`), never retried silently,
    and the out-of-step marker below keeps saying so across reloads. A leftover address can still pass Access sign-in, but the
    membership check refuses writes immediately and private reads at once.
  - **One policy edit at a time (#77).** Cloudflare's policy `PUT` has no version check, so two overlapping read-then-write edits
    would lose one. Every request that rewrites the policy (`add`, every `remove`, `clear-set`, `tidy`, when the Access settings are
    there) and every restore when they are there (§7) first takes a lease in D1 (`sign_in_state`), before anything is written, and
    holds it to the end of the tidy that follows; another
    request meanwhile is refused `409 sign-in-busy` before anything is written ("Another change to the sign-in list is still
    running. Try again in a minute."). The lease runs 60 seconds (four Access calls at 10 seconds each, plus D1) and is let go
    when the request ends, however it ends; a Worker that dies holding it is freed by the time running out. D1 calls have no
    timeout, so a hung D1 can outlive the lease and let a second request in: accepted. `unmatched` reads the policy but never rewrites
    it, and `set-role`, `set-admin` and `rename` never touch it: none takes the lease. Edits made by hand in the Cloudflare dashboard are outside it.
  - **Out of step, until a clean check (#77).** The tables and the policy can disagree after a failed step, an add whose tables
    refused it after its address went on the policy, a tidy held for an admin, a person on the tables with no address on the
    policy, or a restore (§7). Each of these sets a marker in D1
    (`sign_in_state`: the step and since when, never an address or a fingerprint), only on an instance with the Access settings,
    since only there can a check clear it. `GET /api/members` carries it to the chair
    or admin, so Admin shows "The sign-in list may have been out of step with the committee's list since <date>. Choose Check sign-in list."
    ("An admin must choose Check sign-in list and confirm the large removal." while a tidy is held; otherwise someone who is not an admin, who has no such button, reads "Ask an admin to choose Check sign-in list.", #111) across reloads. Every tidy reads the whole policy, so any
    tidy that holds nothing back and finds nobody missing clears it, including the one after an add or a removal. The marker is
    instance-wide: a chair sees it for drift in any set. It assumes the one committee policy is the only way in: a deployment
    that also admits members by another Access rule or policy would see `missing` that no check can clear. A marker that cannot be saved is logged with a fixed line and does not
    change the answer. Each tidy also reports `missing`, the number of people in the tables with no address on the policy
    (named by `unmatched`), and Admin says "N people on the list cannot sign in: choose Find people who cannot sign in.".
  Cloudflare offers no token scoped to a single policy, so this token
  could change any Access policy in its Cloudflare account (§20). An Access rule that asks the
  Worker at sign-in (External Evaluation) would need no token but was not chosen: the
  documentation does not say how it combines with emailed codes, and a person who signs in uses
  one of the plan's seats even when refused.

  - **`POST /api/members {action, ...}`** is the one endpoint (chair or admin; what the request alone decides is refused before anything is
    written, and an add that loses a race after its policy step leaves an address too many). A new person is named by `email`, which is lower-cased, fingerprinted and dropped: no address is stored or logged, none is returned except by `reveal`, and fingerprints never leave the Worker. A person already on the roster is named by that `email` or by their roster `id` (exactly one of the two; the roster is below). Actions: `add {email, name, set?, role?, admin?, founding?}`, `remove {email|id, set?}`,
    `set-role {email|id, set, role}`, `set-admin {email|id, admin}`, `rename {id, name}`, `re-address {id, email}`, `reveal {id}`, `tidy {confirm?}`. A **chair** acts in their own set only, on
    `alternate`, `nonvoting` and `member`; the chair role, the admin flag, a removal from the whole instance, another set and
    another chair are the **admin's**. `add` always makes sure the address is on the policy, so repeating an add is how an address
    is put back; a person already on the list gains a role in another set (their name is kept, whatever name is sent), the same
    role again changes nothing in the tables (`201`, no `dataVersion`), and a different role in the same set is `409 exists`
    (use `set-role`). Afterwards the add checks that a simultaneous change to the policy did not overwrite the address. `set-role` on a person already on the roster who has **no role in that set** inserts their first one (D1 only, no policy call, since their address is already on the sign-in list; `404` only for a person not on the roster or a set that is not there) and only an admin may do it, any role in any set (a chair gets the same `404` as for a stranger, so roster ids cannot be probed). The transaction asserts they still hold none, else `409`. The admin's roster shows such a row with a **Give a role** control. `remove` takes the role from one set; a person left with no role
    and no admin flag leaves the tables and the policy. Refused: removing the caller (`409 self`, which with "the caller is an
    admin" also means the instance always keeps one), and an admin removing their own admin flag; `set-admin false` on an admin with no role is `409 no-roles` (remove
    them instead), and `set-admin` to the value already held writes nothing. `tidy` on tables with no member or no admin is
    `409 tables-invalid`. The write is one `db.batch`
    that re-asserts the caller's authority and what was read (`409`, or `403` if the authority is gone). Responses report
    `signIn: { added, removed, tidied, held, missing, skipped?, failed? }`: counts only, `skipped` says the tables changed and there was no
    policy to tidy because Access is not set up, `failed` names the step (`remove`, `tidy`) that left the
    policy as it was; a failed policy step before an add writes anything is `502 sign-in-list-failed`; any failure after the tables
    changed (including one that is not Cloudflare's) is a `201` with `failed` set, never a failed request. A request that needs the policy when the settings are not there is `503 access-not-configured`; one that overlaps another policy edit is `409 sign-in-busy` and writes nothing.
  - **The policy** is one reusable Access policy (Worker settings `CF_ACCOUNT_ID`, `CF_ACCESS_POLICY_ID`, secret `CF_ACCESS_TOKEN`,
    token limited to Access policies): the Worker reads it, replaces only its email rules and writes the whole policy back
    (`/accounts/{id}/access/policies/{policy_id}`), keeping its non-email rules and every setting it was sent except the
    read-only ones (so a setting the Worker has never heard of is kept, never dropped, which would loosen the policy); a policy
    with no rule is never written; a call that does not answer in 10 seconds fails. The read-modify-write is not atomic at
    Cloudflare, so the Worker holds its own lease around it (above); a change made in the dashboard at the same moment can still be
    lost, and a lost add is put back by the add's own check afterwards or by repeating the add. Verified against a live policy (2026-12-02): a PUT of what a GET
    returns, less the read-only ones, is accepted (a refusal would be a safe `502`, and the field would belong in the client's read-only list).
  - An address is accepted as lower-cased text without a space, quote, bracket or control or invisible character. Whether
    Access compares non-ASCII addresses the way `toLowerCase` does is not verified. A chair's `add` shows (`signIn.added`) whether an
    address already belongs to anyone on the instance; accepted, since the chair is trusted with the roster of their set.
- **Roster by member id (built in #22).** `members` has `id INTEGER PRIMARY KEY AUTOINCREMENT`, so an id is never given to another
  person and a stale roster page cannot act on someone new; the backup carries it like every
  column (§7); the fingerprint stays unique
  and stays the key `member_roles` joins on. The id is the only handle the browser gets:
  fingerprints and emails still never leave the Worker. **`GET /api/members?set=<id>`** (the chair
  of that set, or an admin) returns `{ people: [{ id, name, admin, role, founding? }], drift: null | { since, step }, update: null | { notice, version, at } }` for the set's people (`drift` is
  the sign-in list's out-of-step marker, above; `update` is the updater's one `update_status` row, §15 Engine updates: `notice` is `reinstall`, `rolled back`, `failing` or `stopped` (table 25), and Admin words it for a chair or an admin, who are the only readers) (an admin may also list people with
  no role in the set, `role: null`; without `set` an admin gets everyone on the instance, all with `role: null`, and anyone else is refused; `400` for a malformed `set`, `404` for an admin naming a set that is not there), served as a read like the sign-in routes, `private,
  no-store`, never edge-cached and never in the snapshot, refused for everyone else whatever the
  visibility (§20). Decided 2026-12-09 (operator): **anyone else holding a role in that set** (member, alternate, non-voting) gets the
  reduced roster `{ people: [{ name, role }] }` of the people holding a role in it, and nothing more: no id, admin flag, founding grant,
  person without a role, `drift`, `update` or `newTerm`. `set` is required for them; a signed-in person with no role in that set is
  refused `403` (there is no instance-wide list but an admin's), and a signed-out reader gets nothing, whatever the visibility, `redacted`
  included. The caller's role is read again in the same batch as the list, so a person removed after the check is refused, not answered.
  The names `@` offers in a comment (§9) come from this same read; there is no other.
  The **People** screen (`#/<set>/people`, §8) and Help's line naming the chair read it. `set-role`, `set-admin` and `remove` accept `id` in place of `email`, and a
  new `rename {id, name}` (`isSafeName`) joins them, all under the authority rules above. A name is
  instance-wide, so a chair may rename only a person who is not an admin and whose every role is
  `member`, `alternate` or `nonvoting` in a set the chair chairs (never a chair, not even themself, and
  never someone who also sits in another set); anyone else is renamed by an admin. The rename is
  re-asserted in the transaction (`403` if the chair's reach is gone, `409` if the person is) and a
  name already held writes nothing. `add` still takes the email. A removal by id cannot name the policy address, so it deletes the rows
  and relies on the tidy step (the removed person's entry is one of those the tables no longer hold),
  with the same "more than half" hold (removing one of two, or the last person other than the caller, is not held); confirming a held removal is the
  admin's, and a chair is told an admin must confirm. A rename changes the
  roster and later records only; earlier records keep the name they were written with (Identity
  and attribution, below), and the rename control says so.
- **Changes during a term.** Membership and roles change whenever the committee does: a new
  chair, a resignation, an alternate promoted to member. Each change is one action by the chair
  (for their set) or an admin in the Admin screen; the Worker writes the new membership in the
  same D1 transaction and
  updates the sign-in list in the ordered steps above, reporting partial failure rather than
  claiming an atomic change. Writes use the current tables, never a role cached in the browser.
  Records are judged by the role held when they were made: a decision recorded by the chair
  stays valid after the chair changes. Revision and status-event history identify who recorded
  an act. Reconstructing the full roster on an arbitrary date would require membership history (§20).
  Removing someone from the instance refuses their writes at once and, on a `private` instance, their reads
  at once (the membership check). The Access session is set to 24 hours as a backstop; an
  admin can also revoke it in the Cloudflare dashboard.
- **Per-person write limit.** When the binding is configured, target about 20 writes a minute per member, counted by
  Cloudflare's rate-limiting binding keyed on the fingerprint (no storage of the Worker's own),
  so one person or a stuck client cannot spend the instance's write budget (§7). Over the limit is a
  plain refusal; the app never retries a write by itself. The meeting's item (`POST /api/meeting`) is counted apart from the chair's other writes, at the same rate, so stepping through an agenda does not use up the decisions' allowance; it is the one write the app retries, once (§5). A backup transfer is the exception (§7): its steps are
  safe to repeat, and the repeated ones are not counted for an admin, who can already replace the whole record. Confirm the binding is on the free plan;
  if not, accept the risk (only listed people reach the API, and an admin can remove one).
- **Roster.** The roster for roll calls and minority-report signers (§5) is the set's `member`
  and `chair` rows.

### Signing in

A signed-in person
listed in the D1 members tables acts within their role, and **Sign in** / write entry checks
`/api/whoami` through Cloudflare Access and returns in place. Write surfaces display the
permanent-record notice inline (acknowledged on the session's first write, or shown directly
above the submit action): "Your name, proposals and comments are permanent and visible to
everyone who can read this committee's proposals. Names in the change history stay after you
leave the committee's list." Under the comment box the notice is one short line (who can read it, and whether with the writer's name, by the site's visibility; then what withdrawing does, §9); the full wording is in Help (`docs/help/proposal.md`, What stays on the record). A posted comment's text is never deleted: its author can withdraw it (§9), which marks it "Withdrawn by author" and, on a public or redacted instance, stops serving its words; the database and backups keep them, so no notice offers deletion (decided 2026-11-30; withdraw added 2026-12-09, words withheld 2026-12-25). Minority-report signatures (§5) are part of that record once their signer leaves the roster. The wording holds for every `visibility` value.
A person who is signed in but not in the tables sees the standing not-on-list banner with **Sign out**
(§8, Sign-in; #21), never a Cloudflare error.

### Identity and attribution

Every record carries the name the Worker attested at write time, from the writer's verified
sign-in and assigned roster name. There is no markup to forge and no edit window that voids it.

- **Names come from the roster.** The Worker looks the verified email up in the D1 members
  tables and writes the assigned `name` (plus the fingerprint, server-side only) onto every
  proposal revision, comment and status event. Fingerprints never leave the Worker; readers see
  names only.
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
- **Authorship** (decided 2026-11-12). Edit is the author's, and withdraw and restore are the
  author's or the chair's (§5), so the Worker must know who the author is. A display name cannot
  say: the chair may rename a member, and names are not unique. Each proposal stores its author's
  fingerprint (server-side, never rendered), and the Worker treats as the author only a caller whose
  fingerprint equals it. A member whose email changes is **re-addressed** by a chair or admin (§10, #31, decided 2026-12-08): every
  fingerprint column (`proposals.proposer_fingerprint`, `proposal_revisions.editor_fingerprint`, comment, suggestion, status-event, rationale,
  minority-report and review-usage keys) moves to the new fingerprint in the same batch, so authorship and the former-member flag follow the person.
  A person removed and added again at another address is a new person with no history; at the same address they have the same fingerprint and are the author again; the chair may withdraw and restore any proposal of their set on the author's behalf.
  A re-address is itself a transfer: a chair who re-addresses a member of their set to an address they control holds that member's authorship
  (edit, withdraw, minority-report signature) until it is moved back, and no record names the re-address. The chair already holds the roster, the
  sign-in list and every proposal's withdraw and restore, so this is the same trust, written down, not a new power.

### General

- The browser calls only its own origin (`/api/*`, the snapshot). It never calls Cloudflare's API: the Worker maintains the sign-in
  list.
- CSP meta tag: `default-src 'self'; connect-src 'self';
  img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'`. No third-party
  scripts, CDNs or third-party font services at runtime; the two webfonts are served from the site's own origin (§8).
- No page may frame the app (clickjacking): every response the app itself serves carries the headers
  `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`, which a `<meta>` CSP cannot express. Static
  files get them from `app/public/_headers`; the Worker adds them to everything it answers (`/api/*`, `/data/*`). Pages
  Cloudflare itself generates (Access's login, a Worker exception's error page, a missing file's empty 404) carry neither
  and show no app UI.
- Proposal bodies and comments are untrusted: rendered by the single Markdown component, **no raw
  HTML** (no `{@html}`), links `rel="noopener noreferrer"` (§20).
- No secret or token value is ever logged or rendered, in the app or the Worker.

## 11. Committee lifecycle

- A set's config has `cycle: "2027"`. New proposals carry it; the Proposals list
  shows the current cycle by default. `cycle` is display text: `cycle_slug` is derived from it
  (lowercase, `[a-z0-9-]`, any run of other characters becomes `-`, none at either end), validated as unique within a
  set, and the first part of every edition's slug (§18). A cycle with no Latin letter or digit has an empty slug: its
  editions are named without a year, and a second such cycle is refused as already used. `convention: { name, date }` is shown to members
  and drives the reminders below; nothing expires on that date. `date` is a real calendar day,
  YYYY-MM-DD: `2027-02-30` is refused.
- **During a term** the chair manages the committee's list (§10) and the committee works.
- **New term** (Admin › New term, after the convention; §19), in order, each step opening when the one before it is done:
  1. download a restore point (the Admin export, §7);
  2. import the officially published text of each document as the new adopted text, or confirm that nothing changed;
  3. close the cycle (`POST /api/admin/new-term`, one transaction): every open filed proposal of the set is closed
     (`proposals.state = 'cycle-closed'`, recording a `'cycle-closed'` event whose note says what became of it, §19
     step 2); closed proposals are **not** marked `withdrawn`, so they stay out of the `Withdrawn` filter and remain
     visible in the past cycle's view (the Proposals list's **Cycle** picker) while all revisions, decisions, placement
     and editions stay intact in D1 (§5). The proposals the admin chooses are carried forward as new ones (§19 step 3).
     The same transaction sets the new cycle (its slug must be new to the set: `409 cycle-used`; Committee settings and Admin import refuse any change of cycle while a filed proposal sits under the held one, or to a slug a filed proposal already uses: New term is how a set moves on) and the next convention
     through the Committee settings validator, clears the chair's report order and deletes the set’s rankings, meeting item and machine reviews.
     It is bound to the `data_version` the list was read at, so any write landing after that (a status, a proposal, a
     second Close) refuses the whole close (`409`), and to the exact list of open proposals (`409 rows-changed`), at most 2,000 of them (`409 too-many-open`). The same transaction
     saves the set's latest close receipt, outgoing proposal identifiers and live report. If the frozen report would exceed the D1 row limit,
     it is written again without comments and says so; the close is refused (`409 cycle-report-too-large`) only if it is still too large.
     The comments themselves stay in D1 and in the Admin export. Admin can resume the archive by receipt
     after reload, a lost response or a cycle rename. A pending receipt prevents a second close. The admin export holds the
     report and handover inputs. The private roster read returns the receipt summary;
  4. build the **cycle archive** (below) with the 1-click Admin export, and store the file
     outside Cloudflare;
  5. clear the set's roles (`POST /api/members {action: "clear-set", set, expectedDataVersion?, transition?}`, admin only). Under the sign-in lease, D1 removes the
     set's roles and then removes roster entries with no other role, no instance admin flag and no pending founding grant. The Access list follows D1.
     New term supplies the close receipt ID and archive revision. The same transaction marks the receipt cleared so a retry cannot
     remove the incoming committee's roles (`409 term-advanced`). If the record changed before the first clear, download the archive
     again (`409 archive-changed`).
     The usual large-removal confirmation and policy-failure reporting apply (§10); the D1 changes stay in effect.
  6. confirm the engine is current (New term shows the running release, §15);
  7. re-confirm, in Committee settings (`amendment_rules` by a config-only import), the organization's rules that may have
     changed, each listed here read-only with its current value and basis (decided 2026-11-30: no second editor in New term):
     the minority-report minimum (§5), committee recommendation/quorum guidance (`committee_rules`) and convention adoption
     thresholds (`amendment_rules` / `default_rule`, §15). Then assign the new chair in People. The chair adds the members
     and seeds the set if there is an outside document (§12).

  An admin can do step 5 alone at any time to stop writing, for example at adjournment.
- **Cycle archive:** one `<set>-<cycle-slug>-archive.zip` per cycle. It contains `backup.json` (the whole Admin export
  in `librecanon-backup` format, including the outgoing roster and the text in force after import), `handover.md` (where
  each closed proposal stood, its outcome and any carried proposal), `report.md` (the live report at close),
  `proposals.md` (each proposal of the cycle, with final text, metadata, revisions, decision history and discussion as Markdown),
  and `editions/<slug>-<view>.md` (each edition's Report, Notice, and any included Composite or Supplement).
  Its `report.md` says it is the report as it stood when the cycle closed, omits 'On an earlier text', and gives times in UTC.
  It leaves comments out, and says so, when they would make it too large to store (step 3); `proposals.md` and `backup.json` still have them.
  Keep it private and outside Cloudflare.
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
- Where the rules require adoption at two successive conventions (LPO Art. XVIII, at odd-year conventions, is the example),
  an amendment adopted in 2027 is only at first passage and is re-voted in 2029. The 2029
  cycle starts with those items carried forward as proposals to ratify (§19). Whether the second
  convention may amend them beyond what the first adopted (scope of notice) is a question for the organization's
  judicial body or a parliamentarian, not the app.

## 12. Seeding

Seeding reads `seed/<set>-<year>.yml` and, for each proposal in order: writes one
`proposal_revisions` row (`reason: 'seed'`) with its `changes_json` across every document it
touches, its §5 metadata (working id, title, sections, blanks, alternatives, `parent:`), and its
default status. Idempotent: skip proposals whose id already exists in the set. Each
edit names its document with `doc:` (optional with one document). Run
the import: it refuses any `find` that does not occur exactly once in its
document, and any base or resulting text that breaks the blank-line rule (§4).

The seeder is **Admin › Seed** (in the app, by an admin): one atomic D1 transaction per seed
file, after the same exactly-once check; multi-document proposals and `parent:` amendments are
fully supported, and any validation failure rejects the whole batch before anything is written.
`POST /api/admin/seed {seed}` takes the file as text and the set it names (`set:`) must already be
imported (`POST /api/admin/import-set {config, files}`: `config.yml` as text and each document it
lists as `files[<file>]`, so the folder under `texts/<set>/` uploads as it is). A seed proposal's
`id` is a quoted string; its `parent:` names an earlier proposal of the same file (one already in the
instance is refused: add that amendment in the app); its body
sections come from the template headings (`justification:` answers to the rationale). Numbers
continue from the instance's highest (they are unique across sets); the author is `Seed import`
unless `proposer:` names a person, the revision's editor is the admin who ran it, and each starts
in the default status of its kind. Keys the file does not define are refused, except the
reference tools' own (`source_doc`, `rebases`, `combos`). Inside the transaction the caller must still
be an admin, the set's config unchanged, and each adopted text unchanged and kept by hash in
`base_texts`, so a seed that lost a race to an import writes nothing (`409`). Importing a set
(`import-set`) likewise refuses, before and inside its transaction, a config that drops a document,
or a status a proposal or recorded decision uses, or changes what a status in use means (whether it
decides, which kind it applies to, the default of its kind): each proposal's recorded events must
still give the status and lock it holds (§5). Both endpoints are for admins only and refuse anyone
else before reading the body.
`POST /api/admin/delete-set {set, expectedDataVersion}` (admin only, `403` before the body is read; **Admin › Delete a set** on `#/admin`, #157)
deletes a set and every row that carries its `set_id` (proposals and their revisions, comments, passage ideas and suggestions, status events,
report rationales, minority reports and signers, editions, rankings, the meeting's item, reviews, adopted and base texts, the stored snapshot's rows for it), then the set,
in one batch, children first. Guarded inside the transaction by the caller still being an admin, the set existing, `data_version` still
`expectedDataVersion` (the record the admin saw) and **no `member_roles` row left for the set**, then it adds one to `data_version` and ends a
founding grant for the set. Refusals: `403` (not an admin, or demoted meanwhile), `404 not-found` (no such set), `409 has-people` (someone still
holds a role in it), `409 conflict` (the record moved), `400 bad-request`. The endpoint never touches the roster, `member_roles` or the Access
list: the screen first sends `clear-set` (§10), held to the same `expectedDataVersion`, when the first attempt answers `has-people`, then the delete with the new
`dataVersion`. A moved record is answered `conflict` before `has-people`, so the people are never cleared against a record the admin did not see. The screen shows the
sign-in list's part of `clear-set`'s answer as New term does (a failed step, a large removal held for confirmation), reads the roster again, and says which step was
refused in plain words, including that the people were already removed when only the delete was refused; without a Cloudflare Access connection a set that still
has people cannot be deleted. The confirmation counts filed proposals and names drafts. Admins and people with a role in another set stay. The admin is reminded to download a backup first and
types the set's id to confirm; nothing else is asked, and a chair cannot delete a set.
`npm --prefix app run fixtures` writes the golden merge fixtures from the TypeScript (§6, §13).

`seed/birthday-party-2027.yml` is a fictional fixture with the shape of a real committee's work: the
same ids, links, alternatives, conflicts, compositions and rebase scenarios the tests need. #4.1's
`[[X]]` blank has candidate "10"; #4.3 and #4.4 are synthetic cases for overlap and composition on the
notice sentence. Every name, rule and argument in it is invented.

## 13. Testing and acceptance

- Browsers: the Playwright specs run in Chromium; `rotation.spec.ts` (turning a phone while reading
  or typing) also runs in WebKit.
- Redline order (§17): where a deletion and an insertion are adjacent, the deletion is rendered first, in
  the app and in each report format. A changed passage is rendered once, inline (decided 2026-11-12: not
  as an old block followed by a new block); a test asserts one block per changed passage.
- Decisions, locking and order (§5, decided 2026-11-12): a status event with `without_objection` and a tally
  reads as a tally; the outcome line for each form (tally, without objection, as amended); an author's edit
  and withdraw are accepted on an unlocked draft and refused under formal consideration or after a
  decision, in both app and Worker; a `reconsiders` record returns the item to its default status and to Under consideration on the reconsidered wording as it stood before the vote; a withdrawn
  proposal restores with its earlier status; `report_order` with listed, unlisted and unknown ids
  (unknown ids are ignored, unlisted follow in document order); two recommended alternatives are
  accepted; `condition` is displayed as text and never parsed; a set's `minority_report` overrides the
  organization's, and `allowed: false` hides filing and signing.
- Agreed wording and consensus (§5, #45): the chair records agreed wording on a draft, on an item under consideration and on a pending secondary amendment, each as a new `agree` revision with the replaced revision kept, the item's number, parent, status and lock unchanged; a chair can record agreement on their own item. An author without the set's chair role, an ordinary member, an alternate, another set's chair and an admin with no set role receive `403`; a stale revision, a decision, an author edit, a second agreement, an adopted-and-folded or newly considered amendment, a release or a moved base landing between the check and the commit write nothing; a duplicate submission writes once; a failed batch writes nothing; wording shown for comparison never enters the recorded `changes`; a suggestion used is marked recorded and never named in a snapshot; a decision by consensus is its own manner, and history, reports and restore carry both.
- Exact-wording decisions (§5): a multi-document decision resolves to its recorded `bound_rev`;
  an amendment uses its recorded parent `bound_rev`; subsequent edits, folds and rebases do not
  change the earlier decision's text. Blank definitions in the bound revision round-trip without
  taking another reader's exploratory choices. A missing reference is refused when recording;
  an existing unbound record is labelled as such, never attached to the current revision. Referenced
  wording remains readable after later edits, folds, rebases and a new term: every binding is an
  immutable revision row, and a decision is refused when its base SHAs cannot be verified. A signed-out viewer can open the
  decided wording from the snapshot alone; an unresolvable binding says so and shows no text.
- Formal consideration (§5, §9): informal discussion leaves a draft editable; only the set's chair
  may record its committee-authorized release. The chair, or a designated recorder for an
  external ballot once #64 (planned) ships, may freeze the confirmed revision. Release requires
  authorization, preserves the earlier wording, permits drafting again, and is refused after a
  substantive decision. A stale client cannot bypass the lock through Edit, Withdraw, blank changes
  or Update. Members may propose amendments without unlocking the parent; an authorized fold records
  the resulting revision and preserves the earlier pending wording. A renewed consideration freezes
  a new revision; returning a parent to drafting does not discard its children or their decisions.
- Voting guidance (§5): bodies with different recommendation denominators and quorum rules show
  their own configured guidance, not a national or engine default. Where none is configured, the
  RONR default shows labelled "Robert's Rules default, if your bylaws adopt it" (committee quorum: a
  majority of the members; recommendation: a majority of the votes cast), its paragraph numbers in a code comment only;
  a requirement RONR has no default for reads "Rule not configured". Convention requirements are
  labelled separately; a whole-plank deletion and an amendment show the applicable alternatives
  when their requirements differ. Entering a tally neither selects
  an outcome nor certifies quorum; the recorder's externally determined outcome is preserved.
- Amendment levels and ownership (§5, restated by #57): a reconsideration puts the item under
  consideration on the reconsidered decision's wording, not back to draft, and closing the vote
  releases it; a third-level amendment is refused (`400 third-degree`) and Amend is not offered on
  a second-level amendment; sibling amendments, and an amendment whose parent is a draft, may be
  under consideration at once; a proposal or amendment is not decided while an amendment to it is
  at any level below, under consideration (`409 amendment-pending`), and its author cannot change its wording then, though the
  title and explanation can still change; reconsidering an amendment reopens each decided
  level above it in one write, and so does putting an amendment under consideration below a decided
  level, which needs a note (`409 parent-decided` without one), each checked again at commit; both
  name the decisions above that the chair confirmed (`reopens`), and any other set refuses the whole
  write (`409 reopen-changed`); a chair who withdraws or restores another member's
  draft must give a note (`400 note-required`), the author needs none.
- Decision semantics (§5): a chair-only ordinary status neither creates a decision binding nor
  locks an otherwise editable draft. A `decided` status binds wording, shows the outcome and locks
  author editing whatever its `roles`; permissions remain checked separately.
  An ordinary status cannot clear a recorded decision or its lock, and readers never infer
  `decided` from role restrictions.
- Proposal entry (§9): a permitted member can begin from New proposal without a text selection,
  choose an existing section or add a section/plank at a chosen location, and use the same preview
  and save path as highlight-to-edit. The entry remains visible on an empty set; sign-in returns
  to the same set, and signed-in people without proposing rights cannot use it.
- Coordinated changes (§9): one proposal changes multiple separated passages and multiple documents,
  previews them together by document, and saves a single complete revision row. Concurrent change
  to any edited document or the expected revision refuses the save without partial visible changes
  or lost drafts. A new proposal is not created with only some requested changes; later-step failures
  after a revision save are reported accurately. Single-passage proposals use the same path.
- Editor disclosure (§9): required fields remain visible for each configured template; optional
  sections with existing content and blank controls for used blanks open automatically. Collapsing
  a section never drops its content on save, and validation reveals the field needing correction.
- Text context (§8): readers can distinguish adopted, proposed, hypothetical and published wording
  without relying on colour. Changing a what-if selection or blank choice does not record a
  decision, change committee recommendations or alter adopted text.
- Freshness (§7): a confirmed save returns the updated state at once — there is no rebuild delay
  and no separate read-back step. A stale `expectedRev` refuses with `409` and the complete draft
  is preserved; a failed or unconfirmed save is reported as such, with no instruction to resubmit
  a known-saved proposal. The live snapshot is the source after reload. Device-local activity
  history stores viewed revisions and item identifiers, without saving proposal wording or comment
  bodies. Responses carry the
  snapshot revision, and updates against different document SHAs never combine incompatible edit coordinates.

- `npm --prefix app run fixtures` writes the golden fixtures from the TypeScript merge for the three sets
  (`seed/birthday-party-2027.yml` → `fixtures/birthday-party-2027`, `seed/lp-national-2026-test.yml` →
  `fixtures/lp-national-2026`, `seed/lprc-test.yml` → `fixtures/lprc-2026`). There is no second implementation: after a rule change, the diff of
  those files is the review, read line by line, and they are never regenerated to make a test pass. Vitest loads them and asserts,
  for every combo and each of its documents: same status (a combo's own status is the worst
  across its documents); the same segment list (base ranges, applied edits with their
  `from` ids, and each conflict's range with every side's lines, which is what the conflict
  block renders); the same soft-conflict records; and merged text equal to the golden file's
  (none while a conflict remains). It also asserts that merging raw edits equals merging whole
  texts. The synthetic cases in `merge.test.ts` cover what the
  seed does not reach: chained overlaps, insertion-before-replacement order, identical edits,
  selection-order tie-breaks, ambiguous word alignment, and occurrence-specific blank ownership.
  Both #4.3 and #4.4 are synthetic cases for the notice sentence.
  The rebase scenarios (`rebase.json` and `rebase/<id>/<doc>/{old,new,proposal}.md`) are
  asserted for the same result and edits as the golden file: a typo fix far from #4.2's sentences
  (rebased, edits unchanged); a fix inside a sentence #4.2 rewrote (conflict); a base change
  identical to #7's edit (empty); a fix in sentence 1 of Article XI against #4.0 on sentence 2
  (rebased: adjacent edits, which git would reject); a stacked child whose parent was revised in
  another sentence (rebased, with the revision in the new base) and in the same sentence
  (conflict: a sentence is one line, §4).
  The blank-line rules (§4) are asserted on every base and proposal text and on every merged
  and rebased text (no doubled or leading blank, no lost paragraph break). `fixtures.gen.ts` checks the same when it writes them, and fails a scenario that misses its `expect`. Two national test proposals cover the cases that matter: `10 + 11` (#10 deletes
  Section 3 with its trailing blank, #11 adds Section 3A right after it: a false hard conflict
  before the sliding rule) and `8 + 9` (#8 deletes Section 4, #9 adds Section 5 after it: a
  doubled blank before the seam rule). The synthetic cases cover rotation, identity of one
  block at two positions of its class, soft conflicts after sliding, and a real conflict that
  must remain.
- Unit tests: sentence splitter (abbreviations, quotes, `(a)` items), proposal record
  round-trip (sections and blanks, including candidates), selection closure (child pulls in ancestors; ancestor dropped
  as redundant), depth/third-degree warning,
  working-letter assignment (next unused, never reused, `Z` then `AA`), roll call (tally computed from the roll, a disagreeing stored tally ignored,
  `absent` uncounted), minority-report threshold (below, at and above `min_signers`, and the default of 1 when unset; a signer who has since
  left the roster still counted, §5), format-version handling (a missing, older or newer `v` refused,
  an unreadable revision shown as unrecorded without failing the response), status-config validation (id
  charset, unique ids, one default per kind), attribution (every name comes from the verified
  members tables; a fingerprint missing from the roster shows its stored name flagged), `cycle_slug` derivation and uniqueness within a set.
- Worker tests use a real SQLite database, never SQL mocks (`worker/testdb.ts`): `npm test` runs them on in-process `node:sqlite` behind
  the D1 interface, `npm run test:workerd` on wrangler's local D1, and CI runs both.
- Invariant crawl (`npm run e2e:lived-in`, in CI): the real local Worker on a lived-in database (`fixtures/lived-in.sql`), every screen
  checked for the same invariants; a known defect is declared `test.fail` with its issue, never skipped. It visits the screens it names as
  each committee role, then walks the in-app links those screens show (one page for each screen and kind of parameter, and each view of
  a published edition), and opens the app as an instance admin, as someone not on the list and signed out. It reads the Word and
  plain-text files those screens offer to download, and the report inside the record's zip, for markup that belongs to Markdown, and
  compares the items each one heads with the screen it came from; Combined's Markdown file is not read. A page error, a logged error,
  a failed request or an unexpected refusal by the server fails it. CI runs it a second time with `CRAWL_STATE=larkspur-closed-2028`, on
  the second database in `fixtures/`: rules written for the lived-in round's own proposals are skipped there, and so is a rule the
  database holds no case for (it has no minority report). `CRAWL_ALL=1` lists the violations of every rule in one run instead of
  stopping at the first.
- Write broker (§10): the sign-in validator (every refusal: no token, wrong algorithm including
  `none`, unknown key, bad signature, altered payload, wrong issuer, wrong audience, expired, no
  email, missing configuration); role checks per operation and per set (an `alternate` may only
  comment; a `member` cannot record a status whose `roles` do not name `member` (a status without `roles` included); a status that does not apply to the proposal's kind, or
on a proposal that is withdrawn or closed, is refused; edit is refused to any caller whose
fingerprint is not the proposal's author fingerprint, and withdraw and restore are refused to any
caller who is neither the proposal's author fingerprint nor the set's chair;
a chair cannot change another set, assign
  a chair or grant admin); the email fingerprint (same email in any letter case matches, another
  key does not); a write naming a document outside the set is refused; a request without a
  same-origin `Origin`, without a JSON body, with an unknown field, or naming a
  proposal of another set than its role is for, is refused; a member name with `<`, `>`, a control
  character, a line break or a Unicode separator is refused in the D1 members tables; and the
  sign-in list (§10, Members and roles): an add writes the policy before the tables, a remove the tables
  before the policy, a failure at either step is reported, and the tidy step removes exactly the
  policy addresses whose fingerprints are not in the tables; tidy is refused on invalid or
  admin-less tables and for a caller not found in them, never removes the caller, and holds a removal
  of more than half the addresses for an admin's confirmation.
- Snapshot builder (§7, §10): visibility gating (private requires Access JWT plus current D1
  membership with `private, no-store`; public open; redacted strips structured names server-side
  including roll calls); the edge cache keyed as in §7, serving repeats
  with one D1 row read; atomic writes with `409` on stale `expectedRev`; `bound_rev` locks
  surviving edits, folds and rebases.
- Interim record (§18): the zip's manifest hashes match its files and its revision matches the snapshot revision;
  the approved package follows `in_package` and any carried placement vote (§5); a cut item is listed under other proposals;
  and the same snapshot always yields the same zip bytes except the timestamp.
- Snapshot parity (§7): the served snapshot's `edits` equal the seed builder's for every proposal
  of the seeded set: behind proposals (rebased, conflict, empty), changed and untouched documents,
  multi-document proposals, and the parent taken from `parent_id`.
- **Independent readiness before committee use** (decided 2026-11-14): develop and exercise as
  much functionality as practical without requiring committee participation. Use local scenarios,
  realistic bylaws/platform fixtures, browser checks and the dev instance's real sign-in,
  API and snapshot path; mocked/replayed writes alone do not prove that path.
  Before a committee starts using it, resolve known text-display consistency and required access/identity
  blockers, and demonstrate the workflows needed at the committee's current stage without
  retyping or losing its work. Further scope remains planned, not silently dropped or claimed built.
- Acceptance (manual, against a seeded dev instance):
  1. A viewer opens the site on desktop and a phone; the snapshot loads once and public reads
     repeat from the edge cache.
  2. Selecting 2 + 3 + 4.2 + 6 + 7 + 8 + 9 shows the merged text with one soft-conflict notice
     and an "exceptional procedure" badge (Art. II).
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
  9. Publish "Draft 1"; revise #4.2; publish "Draft 2". Report history lists both with the
     changelog line "#4.2 revised", the edition comparison shows only #4.2's change, and every
     page footer names its edition and date. Draft 1 and its page are unchanged.
  10. With a hard conflict or unresolved alternative choices, publish Report and Notice without
      a Composite: both retain all separately recommended items, and the frozen edition explains
      the omission without offering a nonexistent download. A requested conflict-free Composite
      renders, watermarked "Unofficial full text as amended", with any illustrative choices printed.
  11. New term: the admin imports an amended text in which one proposal was adopted as written,
      one was adopted with a changed word, and one was not reached. The first shows "already in"
      and is closed, the second shows a conflict, and the third is carried forward into the new
      cycle as a new proposal with `origin:` set, behind until Update. The closed ones keep their
      decisions, placement and number, with the outcome noted. The documents hold exactly the imported text, with the adoption
      recorded in its front matter (`adopted:`, from the import form's Adopted line).
  12. The chair adds a member by email: the person can sign in and propose within a minute, Admin
      shows their name and role, no email address is stored anywhere, and removing them refuses
      their next write.
  13. Two committees in one instance: a member of one cannot write in the other, and can read it.
  14. A two-convention rule (as LPO Art. XVIII): an item passed in 2027 is absent from the imported text and
      appears as a proposal to ratify in the 2029 cycle, decided and in the package, its first passage recorded. It prints
      in its own part of the Report and Notice before the new recommendations, Update brings it onto the 2029 text, and
      every wording change to it is refused (`409 passed-first`).
  15. A person signed in but not on the list sees the "not on this committee's list" message and
      can change nothing.
  16. Before clearing roles, New term downloads the §11 ZIP, including the outgoing roster, the readable proposal record and rendered editions.
  17. (Dropped 2026-12-10, #16: docs videos are not planned.)

**Added 2026-12-24 (#181):** `e2e/comment.spec.ts` (the box, the note's comments, `@`, lost answers) and `e2e/waiting.spec.ts` (the
waiting lines, the updated marks), unit tests for `core/mentions.ts` and `core/waiting.ts`, Worker tests for the reader's mention mark, and a
backend spec in which a named person finds the comment. `e2e/suggest.spec.ts` (what each person's button does, lost answers, a vote opening
under typed words, accept, decline, asking the committee, withdrawing, alternates and non-voting members), Worker tests for the offer's
states, races and credit, and a backend spec in which a member, the chair and a non-voting member each have a suggestion accepted and another
declined and then put to the committee.

**Added 2026-12-24 (#182):** `e2e/chair.spec.ts` (each kind of step in the note, the amendment's row and the full record; opening a vote and
recording a counted result, adopting an amendment and seeing it folded, holding over, closing, reopening, correcting a count; refusals, lost
answers and a record that moves under an open form), the Report's standing line and each blocker in `e2e/reports.spec.ts`, unit tests for
`core/chairStep.ts` and for `standingOf` in `core/report.ts`, and the same writes against the real Worker in `e2e/backend/backend.spec.ts`.
**Added 2026-12-25 (#184):** the final simulated round's fixes: Done on a mention, Take back and Reopen, the current item's own version at a contested sentence, the account menu closing on a link.

**Added 2026-12-25 (#183):** `e2e/meeting.spec.ts` (a whole agenda walked at desktop width and at 360 px and its list for the minutes, Undo, a refused fold, lost answers, unsent typing, two tabs, Resume meeting, what the bar must not cover), unit tests for `core/meeting.ts`, and a walk over two documents against the real Worker in `e2e/backend/backend.spec.ts`.

**Added 2026-11-19 (landed with their issues):** the roster read's gating by role, set and
visibility, with no fingerprint or email in any response; id-addressed role, admin, rename and
remove actions under every existing authority rule, the chair's cross-set rename refusal, ids
never reused, and the tidy hold on a removal by id (#22); roster entries with no sign-in address
reported by id and name only (#27); the not-on-list banner and sign-out clearing only the draft
and return keys (#21); the committee settings endpoint's role gate, field allowlist, required
`basis` and stale-read `409`, and config-only import keeping texts and report order (#24);
Reports reachable with no edition, and Combined's Export without Notice (#26).

### Hosted sample (#122)

The marketing page (`app/site/`, `npm --prefix app run site`) links a read-only sample at `demo/` beside it: the real app, built by
`npm --prefix app run sample` (`app/vite.sample.config.ts`, after `site`, which empties `dist-site`) with no Worker. Its data is
`fixtures/lived-in.sql`, a simulated round on the Birthday Party set, so a visitor sees decisions by consensus, by count, by roll call and
without objection, one reopened, an item held over, minority reports, an amendment out of date and a published edition.
`app/worker/sample.gen.ts` loads that file on a local D1, makes the instance `public`, takes out the round's test text, records the roll call
(#6) and the hold-over (#9) through the Worker's own routes, and saves the answers to what a signed-out visitor may read: the snapshot, each
published edition, and each proposal's revisions with the comparison of each to the one before. It refuses to write a member's fingerprint or
an address. The build never asks `/api/*`: `publicRead` (`app/core/sample.ts`) turns those reads into the saved files, and the `whoami` and
session lookups are skipped. What only a signed-in member may read (rankings, passage ideas, open wording suggestions) is not in it. A banner says the
sample is read-only; every Sign in control (`ensureWorkerSession`) only moves focus to it, so no tap goes to `/api/login`. `pages.yml` publishes
both to GitHub Pages on a push to `main` that touches them (#125); CI builds both and `e2e:site` covers them.

The page also shows three pictures of signed-in work (suggesting wording in place, a decision in a meeting, a member's ranking). They are not
kept in the repository: `npm --prefix app run site:shots` (`app/e2e/backend/site-shots.ts`, after `build`) takes them from the lived-in
instance into `app/site/shots/`, light and dark, and `pages.yml` runs it before `site` on every publish, so the pictures are always of the
app as published. Each stops before the button that would write. A control it can no longer find fails the publish. The people in them are
the fixture's fictional ones.

## 14. Not in v1

Logins for viewers on a `public` instance; simultaneous keystroke sharing and live cursors (local preview and shared revision refresh are in scope, §1); floor-procedure
ordering (secondary before primary, perfecting before substituting) for the convention
itself; docs videos (dropped 2026-12-10, #16).

## 15. Other organizations: engine and instances

### Split

| | Engine repo (one) | Instance (one per organization) |
|---|---|---|
| Owner | `LPOregon/librecanon` (decided 2026-11-12) | The organization (its Cloudflare account) |
| Holds | App source, Worker script, D1 schema (`app/worker/schema.sql`), tools, docs, test fixtures | One Worker + one D1 database + one Access application and policy (plus an application with a Bypass policy for the open read routes on a `public` or `redacted` instance), and optionally the updater Worker with its KV namespace; every adopted text, configuration value, member, proposal, comment, decision and edition lives in D1 |
| Publishes | Per version: the files of `feed/` as GitHub Release assets with build provenance (what an instance's updater reads), and the npm package `librecanon` (the setup command; no site or Worker code in it) | The organization's site, on Cloudflare behind Cloudflare Access |
| Proposals | none | rows in D1, as §5 |

GitHub hosts only the open-source engine. Committee members, chairs and admins sign in with
Cloudflare Access emailed codes, and the Worker writes to D1 for them (§10). Surviving work is tracked in GitHub Issues on the engine
repo, grouped by milestone; there is no planning backlog file.

An instance runs a released engine build, and only the updater deploys code: setup installs a placeholder Worker and the instance's own
updater takes the first release (at once) and every later one (after the waiting period); the updater checks every file's SHA-256 against
`release.json` before it uploads it.

**Engine updates** (decided 2026-11-14): administration stays within reach of a non-technical admin, and nothing any member
writes chooses the engine version.
- Every instance takes releases by itself (Unattended updates, below); the updater is not optional, because it also makes the
  first deploy. There is no operator-run update path for an organization: one deploy path. The setup command's `deploy --feed DIR`
  is for the engine's own dev instance and tests only (Dev/test instance, below); it applies the database steps the instance lacks
  before it deploys, and stops with the set-up-again message when the database does not start from what the steps assume. Before 1.0 `app/worker/schema.sql` is still edited in place, which sends an existing
  instance down that last resort (§20, Pre-release status).
- **Waiting period:** take a release 7 days after it was published; one that carries a
  data-format step (Format versions, below), 14 days; one the engine marks as a security fix,
  48 hours (decided 2026-12-08; it was "at once": whoever publishes a release sets that mark, so someone who took over
  publishing would set it too, and no wait would leave no control). The wait is the control that matters: it is the time in
  which a bad release can be withdrawn, and a withdrawn release is never taken.
- **Unattended updates** (decided 2026-12-08, built in #140): an instance takes releases by itself, without waiting for its
  operator. Setup always installs the updater; deleting the updater Worker is the only opt-out (`check` then warns that updates have stopped).
  - **The updater** is a second Worker in the organization's own account, `librecanon-<org>-updater`: no public address (no
    `workers.dev` route, no preview URLs), one daily Cron Trigger, a KV namespace for its few records, its own D1 binding and a
    service binding to the site Worker. It alone holds the deploy credential (`CF_DEPLOY_TOKEN`, an account token with the one
    permission *Workers Admin*, no expiry, minted by setup and written straight into the secret); the site Worker never does. The credential can change any Worker in the
    account, which is why §15 asks for an account used for nothing else. Each instance uses two Cron Triggers (the site's sweep and
    the updater) of the account's allowance (Workers Free: 5 per account).
  - **The feed.** A release publishes `feed/` as release assets: `release.json` (version, `security`, `reinstall`, the database
    base and steps, the site's files with their hashes, the Worker script and the updater script, each with its SHA-256) and the
    files it names. The updater reads GitHub's release downloads (`…/releases/latest/download/<file>`: no API, no rate-limited
    endpoint), refuses any file whose SHA-256 differs from the list, and never needs a repository, a token or a local folder of
    the engine's. The host is set at setup (`RELEASE_URL`, from the npm package's `engine.releases`), may redirect a
    download at most twice (GitHub's downloads do exactly that; each hop is a subrequest and a run has 50; the updater does not count hops, so a third one is not refused but can leave a run without the calls it needs, and the next run finishes it), and a release with
    more than 18 upload jobs of up to 10 site files each is refused before anything is written. These downloads need a public repository. **Withdrawing a release means deleting it there** (or marking it a
    pre-release): "latest" then names the previous one, which the updater never goes back to; there is no separate list of
    withdrawn releases.
  - **The wait is counted from when this updater first saw that exact `release.json`**, never from a date inside it: whoever
    publishes could write any date, and a changed list is a new digest that starts the wait again. Releases published less
    than a wait apart therefore keep restarting every instance's wait; a run of quick fixes is held and published as one release
    (a security fix waits 48 hours from its own publication). `security` is set by `release.yml` when the annotated tag's subject
    starts with `security:`. A release list republished unchanged after a withdrawal has the same digest and its wait already
    served: it is the same release.
  - **Forward only.** The updater acts only when the running engine (the `engine` in the site's `GET /api/health` answer, healthy
    or not) and the release are both `vN.N.N` and the release is higher. An instance deployed from a commit (the sandbox) is never
    touched, and a site whose health check names no engine is an error every day, never a deploy.
  - **Database changes** (decided 2026-12-08: a non-technical admin would be stranded otherwise). A change ships as a file
    `app/worker/steps/NNNN-<name>.sql`, and `release.json` lists every step since the base. The updater applies the ones the
    instance lacks, each as one all-or-nothing batch that also records its id in `schema_steps`, before it deploys anything; a
    step that fails changes nothing, deploys nothing, and is tried again the next day (of its error only the step id and SQLite's
    result code are recorded and logged, never D1's message, which can quote a row). It reaches the database through its own
    binding; the credential itself holds no D1 permission, though a token that can deploy any code with any binding reaches every database in the account through a Worker (§20). Steps only add: `CREATE TABLE`, `CREATE INDEX`,
    `ALTER TABLE … ADD COLUMN`, `INSERT`, `UPDATE`, one statement each, nothing that drops, renames, replaces or deletes rows; a
    test, the updater and `librecanon deploy` all refuse anything else. So the previous version still runs on the changed database and going back is
    safe; a rename or removal takes two releases. (This guards against mistakes, not against a hostile publisher, who could ship
    any Worker code after the wait.) A release with a step the instance lacks waits 14 days, a security one 48 hours.
  - **Base.** `schema_steps` also holds one row `base-<id>`: what the steps start from. Until the first public release there is no
    frozen base (the id is the first 16 hex characters of SHA-256 of `schema.sql`, and `schema.sql` is still edited in place, which
    gives every existing instance the last resort below). At the first public release `app/worker/steps/base.sql` is frozen as a
    copy of `schema.sql`, and from then on a test requires base plus steps to produce exactly `schema.sql`. A build from a commit (the
    operator's sandbox) applies no step: when its database holds another base, the deploy first rebuilds every `schema.sql` table in
    ONE query (so D1 applies all of it or none): the rows are copied aside, the tables dropped and made again from `schema.sql`, the
    rows copied back by the columns the old and new table share (a column `schema.sql` dropped or renamed loses its data; a new NOT NULL column needs a DEFAULT, or a table with rows refuses it), `sqlite_sequence` and `data_version` kept or advanced, and the base restamped. A row the new
    constraints refuse fails the query, the deploy stops with "cannot be rebuilt" and nothing changed. After the first release the base
    no longer follows `schema.sql`, so a commit build then needs the steps.
  - **Last resort: set up again.** When the instance's base differs from the release's, or the release says `reinstall` (a change no
    additive step can make), the updater deploys nothing. Once the release has waited as one with a step would (14 days, 48 hours
    if security), chairs and admins see a notice in Admin: download a backup, set the site up again from the new release, restore
    the backup. From the first public release a backup made by one release must restore into the next, or this path loses data
    (Format versions, below).
  - **Health check and going back.** `GET /api/health` is open without sign-in to the Worker (Access may still stand in front of it, §10) and names no record: `200 {"engine"}` when the
    database answers, `schema_steps` holds the base and every step this build was made with, and the site's page is served; else
    `503 {"error": "unhealthy", "failed": "database" | "steps" | "site", "engine"}`. The updater asks it on every run, before a
    deploy and after it (healthy after means the release's version, within 6 tries 5 s apart). Unhealthy after a deploy always goes
    back to the previous version. The release is given up when the site was healthy before it, or on its third
    rollback; an outage that was already there is not blamed on the release. A give-up lapses 7 days after it was recorded
    (48 hours for a security release), so one bad moment does not keep a release off the site for good: the release is then tried
    again with its count of rollbacks at zero, and given up again by the same rule. A failed database step is not a give-up
    (Database changes, above). A run that dies after the deployment is finished by
    the next one (the record `pending`), so a site is never left on an unverified release.
  - **Updating itself.** The updater updates last, from the same release, and only after the site is healthy. It is only replaced by a
    higher version than its own, and a later run that has to bring it along takes only a list it first saw at least 7 days earlier
    (48 hours for a security release; a fresh site's first list counts as waited). Nothing checks the
    new updater's health, so an updater release that cannot run leaves the instance at that release until the operator runs
    `librecanon setup` again (it installs the package's updater when the Worker's is older); `check` warns when it has not run for two days.
  - **Variables.** `[vars]` in the site Worker's `wrangler.toml` go into the release list as plain-text bindings. The updater
    adds each one the running version lacks; a name it already has keeps the instance's value, so a release cannot change or remove one.
    The updater Worker gets none (`setup` uploads it with its own bindings): a constant it needs goes in its code.
  - **Known limits.** A release cannot add a secret or a resource binding (D1, KV, R2, rate limit, service) to either Worker:
    the release build declares only the site's assets and variables, every binding the deployed version names is inherited
    (Cloudflare takes its value from the newest upload), and a release that needs more is marked `reinstall` or ships with a
    note to run the setup step again. D1 Time Travel (always on) stays an
    operator's tool: a restore discards every write made since.
    After a rollback any secret put on the site's Worker (`wrangler secret put`, and the REST call setup uses: 400, Cloudflare error
    10215, confirmed 2026-12-10) or change to its settings (400, 10214, seen 2026-12-24) is refused until the newest uploaded
    version is the live one again (the next release the updater takes). Setup puts a secret only when one is missing or a token is
    made again, and changes bindings only when one differs, and then says to run it again after that release.
    Cloudflare also refuses to delete the latest version (409, 10339, seen 2026-12-24). Copying the previous version through the
    beta Workers API was not pursued (pre-release; it adds a second automatic deployment after a failed one).
  - **The notice.** The updater records its last run in KV and one row in `update_status` (neither is part of a backup nor changed
    by a restore). Chairs and admins (never the snapshot) see in Admin when a release was installed and removed again, when the
    updater has failed three days running, when the site must be set up again, or when the updater has not reported for two days
    (`stopped`, #142); this replaces #16's planned "engine is behind" notice for an instance that runs the updater. An operator who
    removes the updater deletes the `update_status` row too (`DELETE FROM update_status`), or chairs see `stopped` from then on.
  - **A fresh site.** Setup uploads the site Worker as a placeholder (it answers `503 {"engine": "none"}`) carrying every binding the
    site needs, and installs the updater with a five-minute Cron Trigger and polls its KV `last` record. A site whose health check
    names the engine `none` is a fresh site: `decide()` deploys the release at once with every step not yet applied, with no
    wait (the list's first sight is recorded as already waited, so a failed first self-update is retried on the next run); the shared checks (a base row the database lacks, additive steps) still apply; a give-up recorded earlier
    (a reused namespace) and the release's `reinstall` flag do not, since the database was just made from the release's own base. When the first deploy has
    happened (or after 25 minutes), setup sets the updater's cron to its daily slot. Setup is one command with no archive and no
    local folder or state file; every resource is found by name. A Worker's version tag is that of the code it runs: a secret put or a
    settings change makes a newer version with no tag (a settings PATCH is even labelled `triggered_by: "upload"`) but the same script etag
    (confirmed against the live API), so setup takes the newest tagged version at or before the live one in `GET /workers/scripts/<name>/versions`
    and keeps its tag only when its `resources.script.etag` equals the live version's.
  Signing releases with a key held off GitHub is deferred (#141).
- No person approves an update inside the app, and there is no "upgrade" button: an admin has
  nothing to judge it by. Admin shows chairs and admins the
  software version and the date of its commit, so an old one is visible. There is no notice that a hand-deployed
  engine is behind the latest release (#16 closed without one); an instance that updates itself shows
  chairs and admins the updater's own notice instead (an update taken back, updates failing, the updater stopped, set up again).
- What this rests on: trust in whoever can publish a release in the engine repository. The hash
  shows only that the download was not altered on the way; it is published with the release, so
  it is no defence against a release that is itself bad. That is the waiting period's job.
- A dev instance (Dev/test instance, below) may run an unpinned engine build freely.

### Hosting

- The instance site deploys to **Cloudflare** as a single Worker serving static assets and
  `/api/*` against its D1 database (`app/wrangler.toml`), not Cloudflare Pages (whose dashboard
  now labels it "legacy"). On a `private` instance Access must cover every hostname
  that reaches the Worker: `workers.dev`, any custom domain, and preview URLs (which
  `wrangler.toml` turns off). The Worker also checks the sign-in itself before serving the
  snapshot or any API response (§7, §10), so a hostname Access misses exposes the app's code but
  not the committee's records. An organization sets its instance up with `npx librecanon@<version> setup` (the npm package a `v*` tag publishes through
  `.github/workflows/release.yml`; its first deploy comes from that release's attested `feed/`) from its own terminal and its own
  Cloudflare account: no GitHub account, repository or secret of the engine's is involved, and nobody approves it (§20). An instance that runs the updater (Engine updates,
  above) has a second Worker, `librecanon-<org>-updater`, in the same account; it takes later releases from the release's `feed/`
  and the operator's terminal is no longer needed for them.
  In this repository a `push` to `main` can deploy the **dev instance** the same way after CI passes
  (Dev/test instance below); there is no production deployment of the engine itself.
- Reads are live D1 queries with edge-cached public snapshots (§7), publishing renders
  in-app (§18), and backups are 1-click Admin downloads (§11). The engine repository's workflows are
  `ci.yml` (tests and the sandbox deployment gate), `release.yml` (a `v*` tag builds and publishes the feed and the npm package) and
  `deploy.yml` (called by CI after the checks pass on a `main` push); an instance runs none of them.

Provisioning (none of it in git): the account, Zero Trust, its workers.dev subdomain and the API tokens are made in the Cloudflare
dashboard, and so is one hand-made account token (the setup token); `librecanon setup` makes the rest through the Cloudflare API. That is: a Cloudflare account used for
nothing else (§20); the D1 database (with the package's `schema.sql`); the
site Worker's secrets (§10: `FINGERPRINT_KEY`, Access JWT settings); one Cloudflare Access
application and committee policy per instance, which the Worker keeps in step with the D1 members
tables (the Worker rewrites the whole email list of its policy, so a policy belongs to exactly one
instance that has the Access settings: two instances syncing one policy overwrite each other's
lists); the organization's own deploy credential (the setup token `CLOUDFLARE_API_TOKEN`, held by whoever runs `librecanon`); and, for every
instance, the updater Worker, its KV namespace and its own account token (`CF_DEPLOY_TOKEN`, permission *Workers
Admin* only, minted by setup and held as a secret of the updater Worker alone; Engine updates, above). Setup also mints the Worker's
`CF_ACCESS_TOKEN` (*Access: Policies Write* only), so the person running it makes one token by hand, not three.
There is no template repository: `SETUP.md` plus the npm package give an organization everything
(Instance setup, below).

### Instance configuration (in D1, edited in Admin)

There is no configuration file. Instance settings live in the `instance_settings` row and the
`sets` table, edited by an admin in the Admin screen and validated before saving (sentence and
blank-line invariants, id charsets, one default status per kind); a refused save names the
reason and keeps the previous state. An admin's change never touches secrets or engine code.

- `organization`: name, short name, public URL (e.g. Libertarian Party of Oregon, LPO).
- `branding` (optional): title, accent colour, logo — so another organization changes them in
  one place and nowhere else.
- **`POST /api/admin/settings`** (admin only; a non-admin gets `403` before the body is read) takes any
  subset of `{ visibility, confirmOpen, easterEggs, organization, branding, minorityReport }` (at least
  one; any other key is `400`) and validates every field sent before writing: `organization` is
  `{ name ≤ 100, short ≤ 20, url }` and `branding` is `{ title ≤ 100, accent: "#rrggbb", logo }`, and `minorityReport` is
  `{ allowed, minSigners 1–100, basis? ≤ 200 }`. Text fields are plain lines (trimmed; no control, invisible or bidi character,
  no `<` or `>`); `url` is an `http(s)` URL of printable ASCII (an internationalized domain is given as punycode) without
  credentials, ≤ 300 characters, stored in the normalized form a browser would navigate to; the accent reaches a stylesheet, so
  it is nothing but a colour; the logo is a path on this origin (the CSP allows images from `'self'` only) and not under `/api/`.
  One shared validator (`core/instanceSettings.ts`) serves this endpoint, restore (§7) and the snapshot: a stored value that fails
  it is not served, however it got into D1. A refusal is `400 invalid-settings` naming the field. An object is replaced whole (`{}` clears it); a field not sent keeps its value.
  The update is one statement that also adds one to `data_version`, guarded inside the transaction by the caller
  still being an admin (`403` if demoted) and, when `visibility` is sent, by the visibility the check was made
  against (`409`). **Making the instance more open** (`private` → `redacted` → `public`) is refused with
  `409 confirm-required` unless the body carries `confirmOpen: true`. Opening can be undone, but data already exposed stays
  exposed (mirrors, search caches, copies; Visibility, below), so the admin says so first. Closing or leaving it needs no
  confirmation (`confirmOpen: true` beside such a change is ignored), and `confirmOpen` without `visibility` is `400`. A restore (§7)
  follows the same rule for the archive's visibility. The response is
  `{ ok, settings, dataVersion }` with the stored values.
- **Machine review** (#70, §20; off by default). The endpoint is set in Cloudflare, not here, as two Worker secrets:
  `REVIEW_BASE_URL` (an `https:` URL of at most 500 characters, no user, password, query or fragment, with any path without `//`,
  a final slash dropped, since providers name their OpenAI-compatible base differently; a
  secret, not a plain variable, because a `wrangler deploy` replaces plain variables with `wrangler.toml`'s and would drop it) and
  `REVIEW_API_KEY` (1–1,000 printable ASCII characters, no space). Either missing or malformed means not set up,
  and review cannot be turned on. Changing the provider therefore needs Cloudflare-account access, not only an admin sign-in.
  `GET /api/admin/review` (admin only, private, uncached, not counted against the write limit) answers
  `{ config: { configured, endpointHost, enabled, confirmedHost, model, instructions, mode, hourlyLimit, personHourlyLimit }, visibility }`;
  nothing ever returns the key. `POST /api/admin/review-settings` (admin only; `403` before the body is read) takes any subset of
  `{ enabled, model, instructions, mode, hourlyLimit, personHourlyLimit, confirmThirdParty }`: `model` is one trimmed line of
  1–200 characters with no control, invisible or bidi character (`null` clears it while off), `instructions` at most 4,000
  characters (empty means none), `mode` `button | auto`, `hourlyLimit` 1–500, `personHourlyLimit` 1–100; a refusal is
  `400 invalid-settings`. Turning review on, or keeping it on after the operator pointed `REVIEW_BASE_URL` at another host, needs
  `confirmThirdParty: true` together with the host and visibility the admin was shown (`confirmHost`, `confirmVisibility`; else
  `409 confirm-third-party`, and Admin shows the current ones and asks again), and records that host as `confirmed_host`; the batch
  also holds the visibility the warning was given for. Closing an open (`public` or `redacted`) instance to `private` (by
  `POST /api/admin/settings` or a restore) turns machine review off and clears `confirmed_host`, so unpublished work
  never leaves Cloudflare under consent given when the instance was open. Without an endpoint it is
  `409 review-not-configured`. While the configured host differs from `confirmed_host`, every review is refused
  (`409 review-unconfirmed`) until an admin confirms again. The write is one guarded batch (still an admin, and the on/off,
  confirmed host and model it was judged against); it does not change `data_version`, since nothing here is in the snapshot.
- `visibility`: `private` (default) | `public` | `redacted` — who can read proposals and the
  site (Visibility, below).
- `easter_eggs`: on by default; `false` turns them off (§8).
- `minority_report`: the organization's rule for committee minority reports (§5): `allowed`
  (default `true`), `min_signers` (default 1: RONR sets no minimum), and `basis` (a bylaws
  citation or the parliamentary authority).
- Per set (`sets`): id, name, `cycle`, convention name and date, `statuses`, `template`,
  `committee_rules`, and `documents` (each with id, title, `kind`, `structure`,
  `amendment_rules`, `default_rule`).
- **Committee settings endpoint (built in #24, with its Admin form and the plain-words visibility choices).**
  `POST /api/admin/committee-settings {set, expected, cycle?, convention?, committee_rules?}` is for an admin, or the chair of that set for the date of the adopting meeting alone, and one transaction.
  A chair may send only `convention`, with `expected.convention` and `convention` both objects equal apart from `date`: they cannot rename, add or clear the convention, or touch the cycle or guidance. Anyone else, and anything else from a chair, is `403` (everyone but that set's chair and admins is refused before anything about the set is read). The chair's role is asserted again inside the batch, and a chair's change does not end a founding grant. In that transaction the stored three fields must equal `expected`, exactly as the form read them, and
  the stored `config_json` must be unchanged at commit, else `409`; the merged config goes through the shared validator (`400 invalid-config`
  with the problems; the form marks the field each names (`aria-invalid`, the reason in the field's description, focus on the first: `core/fieldProblems.ts`, DESIGN §7)); any other field is `400 bad-request`. A `null` clears an optional field (`convention`, `committee_rules`; the form sends it for `convention` when both its fields are blank, and for `committee_rules` when both rules are wholly blank; one blank rule is left out of the object), and the validator then judges what is left, so the cycle cannot be cleared. The response is `{ ok, config, dataVersion }`. A config-only `import-set`
  (`files: {}` for a set that exists) is built the same way: it must list the same document ids and file names, takes each text from
  the stored document, and writes no new base text.
- **Committee settings form (decided 2026-11-19; built in #24).** The cycle, the convention
  name and date, and the committee quorum and recommendation guidance (`committee_rules`) are
  edited in a form on Admin through a validated endpoint that changes only those fields of
  `sets.config_json`, guarded by the config it was read against (`409`), with the one validator
  import and restore use. `statuses` are shown there with their meaning but changed only by
  import, because a change mid-cycle affects proposals that already carry them; `import-set`
  accepts the config alone when it lists the same document ids and files: the stored texts are
  kept and the config's own metadata (titles, kinds, rules) updates; adding or dropping a document
  needs the files. An import keeps the stored `report_order` and report numbers unless the
  uploaded config sets `report_order`, so re-importing an offline `config.yml` does not erase the
  order the chair set in the app; the chair's `POST /api/report-order` (§5; #10) writes through
  the same validator and stale-read guard. **Admin only** (decided
  2026-11-19), except the date of the adopting meeting, which the set's chair may also change (decided 2026-12-27, §10 role table): where a convention is set,
  the chair's date field is editable, **Save the date** sends only that change, and a line says only an admin can change the rest; with no
  convention set the chair sees the form read-only with a line saying an admin can change it. The form records the governing rule and does not set it: quorum and
  recommendation guidance cannot be saved without its governing-rule basis, by the form, an import
  or a restore alike (the shared validator requires `basis` on each `committee_rules` rule) (§5, Voting and quorum
  guidance), since a committee's quorum comes from the bylaws or the parent body, not from the
  chair or the admin.

The snapshot carries the instance's `revision` (`data_version`); the app never hardcodes
instance values.

### Visibility

One question at setup, in plain language: **"Who can read the proposals?"**

- `public` — the site is open: anyone can read proposals, comments and history. Snapshot
  responses are served from the edge cache (§7).
- `private` (default) — the site sits behind Cloudflare Access: only the people in the D1
  members tables (§10) get in, and every snapshot and API response requires that membership
  with `private, no-store`.
- `redacted` — the site is open, but its snapshot is authorship-stripped. The Worker strips
  every structured name server-side — proposal authors,
  commenters, status recorders, minority-report signers, roll-call voters — to "Committee
  member" and drops claims that go empty (a roll call is only names, so it is dropped and the recorded
  tally stays). It does this at serve time, rebuilding every object from an allowlist of known fields so a
  field added later stays hidden until it is reviewed, and it applies to published editions as well,
  because visibility can change after publication. Free prose is left untouched, so a
  committee that wants this must keep names out of Justification and Notes
  bodies. The app needs no changes: it renders whatever the snapshot says.

Setup asks it once (`SETUP.md`) and writes the answer to `instance_settings`. On a
`private` instance the Access application covers the whole site. On a `public`
or `redacted` one, everything outside `/api/*` (the static app) and the four open read routes (`GET /api/snapshot`,
`GET /api/version`, `GET /api/editions/*`, `GET /api/proposal-wording`) must **not** be gated by Cloudflare
Access, and every other `/api/*` path must be. There is one rule, not a list of protected routes to keep in
step with `read.ts`: an Access application covers `/api/*` (so new committee routes such as
`/api/passage-ideas`, `/api/report-rationales`, `/api/rankings`, `/api/meeting` and `/api/review`, which refuse a request without a verified
`Cf-Access-Jwt-Assertion`, are covered without a setup change), and a second application with a Bypass
policy covers exactly those four paths and nothing else. Access matches paths, not methods: the Bypass lets
any method through, and the Worker refuses anything but `GET` and `HEAD` there. The Worker still enforces
visibility independently, so anonymous viewers load
the app and a member signs in via `/api/login` only when they act.

Direction matters, and setup says so verbatim: *"Start private — you can
open up later. The reverse is not true: once proposals are public, mirrors
and search caches keep them public."*
- A dev instance holds seed and fixture data only, never a real
  committee's proposals.
- Changing `public` → `private` later is allowed like any config change, but
  it does not retract what was already public.
- Changing visibility also changes the Access setup, in the dashboard, at the same time. Going `private`: delete the
  application with the Bypass policy and widen the Access application to the whole hostname; until then the Worker,
  which gets no Access token on a bypassed path, refuses members too (it fails closed, but the instance does not
  load). Going `public` or `redacted`: narrow the Access application to `/api/*` and add the application with a Bypass policy;
  until then anonymous viewers never reach the open routes.

Member management lives in the app, not the dashboard: the chair or an admin
changes the committee's list in the Admin screen, and the Worker updates the
D1 members tables and the Access policy together (§10). The dashboard keeps the
one-time jobs of setup: the account, the Access application and the secrets.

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
- **Procedure rules:** `amendment_rules` and `default_rule` remain per-document convention adoption
  guidance, with the denominator and `basis` (a governing-rule citation or link). They may target
  an article or section, but action-dependent requirements must also be explained (§5).
  The set's `committee_rules.recommendation` and `committee_rules.quorum` use the same `Rule`
  shape for the particular body's guidance. A quorum requirement may differ between organizations
  and between bodies in one organization; neither membership count nor a recorded tally supplies
  a default. Setup and each new term confirm these rules with their basis.
  The defaults shown come from RONR (an organization's bylaws usually adopt it): where an
  organization configures no rule, RONR's default is shown, labelled "Robert's Rules default, if your
  bylaws adopt it" (§5, Voting and quorum guidance). The app supports two levels of amendment (a product
  limit, the constant `MAX_AMENDMENT_DEPTH`; no setting is built).
- **Cycle:** config `cycle` is free text ("2027", "2026-27"); some bodies amend every year.
- **Import without local tools (#15):** Admin › New term accepts pasted text or a `.md`/`.txt` file for each document of the set
  and rebuilds it in the browser (`importDocument`, `core/admin.ts`) on the rules of `tools/bylaws2md.py`, tightened where a
  silent mistake was possible. Line breaks, invisible characters, odd spaces and runs of spaces are normalized; text that was not
  read as UTF-8 and control characters are refused. Page-number-only lines and the `###` end mark are dropped and listed. A
  Markdown source (a leading `# ` title, or two or more `##`/`###` headings) keeps its lines, each split one sentence per line,
  and lines that look broken mid-sentence are listed. Plain text, as copied from a PDF, is first joined into blocks: a block ends
  at a heading or list-item line (`(a)`, `a)`, `1.`, `a. Capitalised`), after a line holding only a heading, and at a blank line
  that follows the end of a sentence, so a sentence broken by a page break is joined again. A heading (`Article`, `Rule` or the
  stored text's own `##` word, in that capitalisation or all capitals; `Sec.`/`Section`; `Provisos`) or a `1.`/`a.` item counts
  only where one can start: first, after a blank line, after the end of a sentence, or after a heading or item line; a heading may
  also follow a short title or cover line. A heading also needs a name, title or nothing after its number, so "Article V shall
  not…" or a wrapped "Section 7 of Article IV…" stays a sentence. A section line that is a paragraph by itself, ends in no sentence punctuation and is not followed by a lowercase line is a heading whose whole rest is its title. Where the stored text's headings are decimal (`## 1. Title`, `### 1.1 Title`), a paragraph by itself of that form with no closing punctuation is a heading too, and a pasted first line equal to the stored title is kept as the `# ` title. Words broken at a line-end hyphen or soft hyphen are joined and
  listed, and lines that repeat three or more times (running headers and footers, not headings or items) are listed. Headings use
  the stored text's own words (`## Article N – Name` or `## Rule N – Name`; `### Sec. N. Title` or `### Section N – Title`). Lines
  before the first article (cover, title, contents) are left out and listed unless the stored text has a preamble there. A pasted
  file's own front matter is kept; otherwise the stored document's is, with its `adopted:` entry replaced by the form's Adopted
  line (one line, at most 500 characters), and the stored `# Title` line is added to a body that has none. The admin sees the
  text to store, a word-count check against the source (counted after joining, so it catches words lost or doubled by
  splitting), and the stored and new texts' words, headings and paragraphs. Import stays off while a check fails, and any change
  in the number of headings, or fewer than 90% of the stored words or paragraphs, needs an explicit confirmation of that exact
  text. `POST /api/admin/import-document {set, doc, expectedSha, text}` (admin only, the admin flag re-asserted inside the
  transaction) stores the text under the document rules of `import-set` (a front-matter value over 500 characters is refused,
  not dropped), keeps the new text in `base_texts` beside the old, and answers `409 conflict` when the stored text is no longer
  the one at `expectedSha` (the page then reads the record again, keeps what was pasted, and says when the stored text changed);
  the same text again writes nothing (`changed: false`). Footers such as "Page 3 of 12" are not recognised and stay in the text
  (listed when they repeat). PDF import in the browser (pdf.js) is a later version (§17 "v2"); `tools/bylaws2md.py` remains for CLI `pdftotext`
  imports (§4).
- **YAML aliases are refused** (`maxAliases: 0`) in every YAML the Worker parses: a few bytes of aliases expand to megabytes.
- **Seeding in the browser:** Admin › Seed accepts a seed YAML (§12) and writes the
  proposals to D1 for an admin — one atomic transaction per seed, with `parent:` amendments
  supported — after the same exactly-once check.
- **Versioned formats:** the snapshot, the set config JSON, the backup archive and the edition
  records each carry a `v` (see Format versions below).

### Format versions
These formats carry an integer `v` (each is 2 today; `app/core/snapshot.ts`): the snapshot, a set's config JSON, the
backup archive format, and the edition records (§18). The app reports the engine version and the `v` each format has in that release.

- **Reading.** A reader accepts only the `v` it knows and refuses any other. The set config
  JSON, the snapshot, backups and edition rows must all carry `v`.
- **Bump only for a breaking change:** a field's meaning changes, a field becomes required, or
  a field is removed. Adding an optional field is not a bump. Readers ignore unknown keys, and
  the Admin page lists them as warnings so typos get noticed (set import does this for the top level
  of a config: an unknown key there is dropped and listed; one inside a status, document or template
  entry is refused, because those entries are stored and acted on). Otherwise every new option would
  force an engine upgrade.
- **A snapshot in another format** means a stale tab met a newly deployed engine (the same
  release builds the site and serves its snapshot), so the admin has nothing to fix. The message is
  "A newer version of this site is available — reload."
- **Stale tabs do not write.** The app fetches `GET /api/version` (`Cache-Control: no-store`, with
  `data/version.json` as the static demo fallback; §7) when the tab regains focus and before every
  write. If the deployed engine version, or its snapshot or config `v`, differs from what the tab was built with, it
  shows the reload banner and blocks saving until the user reloads. Every write also carries its
  `expectedRev`, so a tab that missed a newer revision gets a `409` that preserves its draft (§7,
  §9).
- **A backup restores into the next release** (from the first public release; until then formats are edited in place). The set-up-again
  path of Engine updates is the last resort for a change no additive database step can make, and it works by downloading a backup,
  setting the site up from the new release and restoring: a backup made by one release must therefore restore into the next, or that
  path loses data. A change that would break it is a breaking change of the backup format (`v` bump, above) and ships with a reader for the
  old one.
- **Revisions are append-only.** A writer never rewrites a past revision; a new revision or event
  row supersedes, never edits. A stale `expectedRev` refuses with `409` ("Reload to edit this proposal"),
  never by silently dropping the other tab's fields.
- **One unreadable proposal must not break the site.** A proposal whose latest revision fails
  validation is shown as "Exact wording not recorded" with the reason, and is excluded from
  Combine until fixed. The rest of the site works.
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
  listed for either committee can read both.
- **Shared: admins and the database.** One Admin screen, one D1 database, one write budget (§7).
- **Removing a set.** An admin deletes a set from Admin › Delete a set (§7, §12): the set and all it owns go, the other sets are untouched,
  and its people leave first through `clear-set` (§10). The set id can be imported again afterwards.

Committees that need different readers run separate instances.

### Solo operator (an instance under one personal account)

An organization may run its instance from one person's Cloudflare account. The engine does not
care who owns the account, and members and the chair never need Cloudflare access of their own,
so nothing else in
the design changes. What is weaker, and `SETUP.md` must say so before the choice is made:

- **Succession.** §11 asks for two operators; a personal account has one. If that person leaves
  or is lost, the Worker, D1 and its secrets go with the account unless transferred first. The
  portable archive (§11) kept outside Cloudflare is then the organization's only copy, so a solo
  instance exports it at every edition, not only at a new term.
- **No second pair of eyes.** The one operator can change anything directly, including D1.

An instance never needs engine source: it deploys a release build (Split, above).

### Instance setup (`SETUP.md`, written for a non-developer admin)

The aim is a short setup: one command, then everything else happens in the Admin web
UI — importing texts, seeding, member management, new terms, and 1-click backup and restore.

Setup is one command, `npx librecanon@<version> setup --org <org> --admin-name "<name>"` (the package is `app/setup/`; it needs only Node and
the Cloudflare REST API, no engine source, no GitHub, no local state file: resources are found by name). It has parts, run in this order and
each safe to repeat: the database (`librecanon-<org>`, schema applied once, and every step id of its own release marked as applied), Access
(application and policy), the site Worker (a placeholder, see Engine updates, **A fresh site**), `FINGERPRINT_KEY` and the first admin, the
worker token, the updater (Worker, KV namespace, updater token) and the first deploy, then `check` (verifies the secrets, the `WRITE_LIMIT` binding,
that the sign-in policy belongs to this instance's application only, that emailed codes are enabled, that the Bypass application matches the
visibility, that an anonymous request is turned away, whether the updater holds the updater token, when it last ran and whether the site answered,
and a warning while the setup token is still active). `access` and `check` also run alone; `deploy --feed DIR` deploys a locally built feed
(the dev instance). The setup token is the one credential made by hand: it must hold *Account API Tokens Write* (setup mints the worker token and
the updater token), so it can mint a token with any permission and must expire (one day) and be deleted afterwards (§20). A minted token's
value goes straight into a Worker secret: never printed, logged or written to disk. A token found by name whose secret is missing is deleted
and minted again; one whose secret is set is left alone. None prints an address; `FINGERPRINT_KEY`
is generated once, shown once as soon as it is set, and never replaced by the command, and a stored copy supplied later must match
a member on the roster. A new instance takes a stored key only with `--restore-key BACKUP`, so that the backup restores there (§7): the key and the
address must match an admin in that backup before anything is installed, and on a new instance a `FINGERPRINT_KEY` set without the flag is refused. The package reports the release tag as its engine version; the feed's page and Worker are
built as that one version (a page of another version refuses every write), and `tools/check_release.py` refuses a release folder where they differ.

1. Cloudflare: an account used for nothing else (§20). The database part creates the database
   (`librecanon-<org>`) and applies the schema (`schema.sql`); the site part declares `WRITE_LIMIT` (§20).
2. The key part sets the Worker secret `FINGERPRINT_KEY` (§10) and records the first
   admin's fingerprint. A database with no admin refuses all writes;
   keep a copy of the fingerprint key where the organization controls it, since losing it means
   re-entering every member's email. Optional: to allow machine review (§15 Instance configuration, §20), set the
   `REVIEW_BASE_URL` secret (the provider's OpenAI-compatible `https://` base, the part before `/chat/completions`), as a secret in the dashboard so a deploy keeps
   it, and the `REVIEW_API_KEY` secret; an admin then turns it on in Admin.
3. The access part (`librecanon access`) creates the Access application for the site with emailed codes as the sign-in method (enabling One-time PIN if the account lacks it; the session length and methods set on an existing application by hand are kept), and the
   committee policy the Worker keeps in step with the members tables (one policy per instance; it refuses a policy another application uses). On a `public` or `redacted` instance,
   scope it to `/api/*` and add an application with a Bypass policy for the four open read routes (§15 Visibility;
   changing visibility later means running it again, and going back to `private` removes the Bypass application). A custom domain turns the `workers.dev` address off. Passkeys are optional: in Zero Trust,
   Integrations › Identity providers › Add › Passkeys (auto-prompt off), then enable it on the Access application beside One-time PIN.
   A passkey sign-in carries no identity-provider groups, so the policy stays an email rule. A lost passkey is
   recovered by signing in with the emailed code; a stolen device is dealt with by an admin removing the passkey in Zero Trust › Users.
   Sign out was verified to end a code session on the sandbox (§8); whether it also ends a passkey session is still unchecked (#30).
4. The admin signs in on the site and, in Admin: imports the document(s) and set config; sets
   the cycle and meeting date; sets the minority-report minimum (§5): the page searches the
   imported documents for "minority report" and shows each passage beside the field, so the
   admin reads the number off the bylaws; if nothing is found (or the instance holds no bylaws,
   as for a platform-only instance, where the admin enters it by hand), it proposes the
   parliamentary authority's rule, 1 for RONR. Either way the admin confirms it and its basis
   is recorded. Every later membership change is made in the app (§10).
5. The admin assigns the chair; the chair adds the members and shares the site link.
6. Write the handover page (§11 Succession); give the Cloudflare account a second operator.
7. After each convention: Admin › New term (§11, §19). Download the cycle archive before clearing roles and keep it private and outside Cloudflare;
   before abandoning the account, build the cycle archive.

### Dev/test instance

**Database.** A dev database (local Miniflare D1 in the loop, a separate Cloudflare D1 for the
shared dev site): the seeds are test fixtures, and the site sits behind Cloudflare
Access. Data: a `birthday-party` set seeded from `seed/birthday-party-2027.yml` and an `lp-national` set from the
national fixture. A dev database holds fixture data only, never a real committee's proposals.

**Throwaway instance.** A second test instance (slug `throwaway`: Worker `librecanon-throwaway`, its own D1 database and Access
application, and the updater and a test feed Worker) exists to exercise setup, updates and restore on a live account, which the
sandbox's deploy does not. `tools/throwaway.sh`, run by the operator, sets it up and updates it with the same `librecanon` command an
organization runs; `restore-test` backs it up, deletes it, rebuilds it, restores and compares; `setup-test` deletes it, sets it up
from a release package and waits for the updater's first deploy, an upgrade and a rollback (run live 2026-12-11, #140). It holds no
committee data.

**Deployment.** The shared dev site is an ordinary instance (slug `sandbox`: Worker
`librecanon-sandbox`, its own D1 database, Access application, sign-in policy and `FINGERPRINT_KEY`),
set up once with `librecanon setup`, exactly as an organization would. `app/wrangler.toml` holds no instance's ids.
Pushes confined to `app/site/`, the site and sample Vite configs, `.github/workflows/ci.yml`, or `.github/workflows/pages.yml` run CI but skip sandbox deployment.
For other pushes to `main`, once all CI checks pass, the deployment workflow builds the release folder from the tested commit and validates it with
`tools/check_release.py`. It checks the live `main` ref immediately before `npm/setup.js deploy --org sandbox --feed feed`
and skips deployment if `main` differs outside those files. Everything is found by name (`sandbox`), so there is no stored list of the instance's ids, and the deploy token serves this deployment alone.

**Dev-only allowances.**

- **Unpinned engine.** A dev instance may run any engine build freely. Production instances deploy a pinned release with a verified hash.
- **Local loop.** `npm run dev` against a local D1, with no deploy in the loop.
- **Seeding and scenarios.** Admin › Seed with the seed YAML (§12); the import validates it.
- **Reset.** There is no reset tool, and none is planned. The sandbox keeps a clean baseline backup and is reset on demand, not on a schedule:
  all of it by restoring that backup in Admin (§7), or one set by Admin › Delete a set (§12), importing it again and seeding it (a repeated
  seed import skips the proposals already there, §12). The throwaway instance is deleted and rebuilt by `tools/throwaway.sh`.
- **Local real-Worker end-to-end** (`npm --prefix app run e2e:backend`, built). A fresh local D1 and
  `wrangler dev --local` serve the built app behind a stub Access (`app/e2e/backend/`: a signing key at
  `/cdn-cgi/access/certs` and a token per email). It runs the real Worker for sign-in refusals, set import
  and seed, comment, propose, edit, a decision and a backup round trip. It never touches a Cloudflare
  account: the Access policy variables are blanked, so member changes answer `503 access-not-configured`.
- **Live verification.** There is no automated end-to-end run through a real Access sign-in, and none is planned: an emailed code
  cannot be scripted. The path is covered in parts: `e2e:backend` (above) runs the real Worker, role checks, writes and snapshot
  on a local D1 behind a stub Access; `tools/throwaway.sh setup-test` and `restore-test` run setup, the updater and a backup
  round trip on a live account; the sandbox, seeded with the 30 proposals of the two sets, is where the operator signs in for real.
  Adding a person on a live Access instance was verified by hand (#38); Sign out where Access covers only `/api/*` is not yet (#72).

### Licensing

The 0BSD license covers the engine code only — never the texts or seed
data, which remain under the control of their respective organizations. Each instance's data
and exports belong to that organization.

### Larger bodies (e.g. the LNC or the national Bylaws Committee)

- **Identity:** every member, chair and admin signs in through Cloudflare Access and is
  authorized from the D1 members tables (§10). A large body gets real identity and roles without
  anyone needing any other account. Work is tracked in GitHub Issues on the engine repo; the
  existence of an endpoint is not proof that its complete member workflow is verified.
- **Scale:** paginate every list API call; the snapshot stores edits, not full texts (§7);
  Proposals list virtualizes long lists and filters by article; Combined view renders
  collapsed sections lazily. Acceptance includes a synthetic test: a 60-page document with
  200 proposals loads and combines 30 of them in under 2 s on a mid-range laptop.
  Include a realistic comment and decision history. Record uncached snapshot assembly
  time, serialized snapshot bytes, and elapsed time from a confirmed write to display of
  the refreshed snapshot. Per-ruleset delivery was not pursued (dropped 2026-12-10, #16): it reduces payload,
  not CPU, and the 202-proposal snapshot is 281 KB.
  Measured 2026-12-01 (`worker/scale.test.ts`, local D1, node 24, #16): a 1,590-line text plus a 200-line second document, 202 proposals (every fifth amends both documents; two rivals rewrite one sentence and combine as a conflict), 1,000 comments (400 on one proposal), 300 events: assembly 300 ms, snapshot 281 KB, combining 30 proposals 2 ms. These are wall-clock times on a laptop, with D1 time and JavaScript time mixed: they show the interface is fast, not that the Workers Free plan's 10 ms CPU per invocation (D1 waits do not count), 50 queries per invocation, or D1's 5M reads and 100K writes per day are met. The deployed-sandbox figures are in the next item. Write-to-display time and the Cache API on a custom hostname were dropped as measurements on 2026-12-10 (#16): deployed reads already take 1–8 ms from the stored body.
- **Document size on Workers Free (decided 2026-12-04, #97):** keep each adopted document to about 600 lines (one sentence per
  line) and split a longer rulebook into several documents. Past that, the first write in a fresh isolate that has to diff the
  document goes over the plan's 10 ms of CPU. This is guidance: the app sets no limit and shows no warning.
  Measured 2026-12-04 with the stored snapshot (#97; local workerd process CPU including its D1 emulator, 202 proposals, 337- and 600-line documents, 0, 2 and 12 amendments under the edited proposal): full private read and first read after a write, warm medians 2.1–2.3 ms; warm medians for a comment 2.9–3.1 ms, a filing 4.4–4.8, a vote 5.2–5.5 and a parent edit 4.1–8.3, with 4 of 33 parent edits over 10 ms (the most 12.9) at 600 lines and 12 amendments and no other warm write over; the first edit in a fresh isolate 8.3–12.9 ms; a public or redacted edge miss served from the stored body 2.9–3.8 ms median; a rebuild when the body is stale 52–79 ms, as assembly cost before. A patched write writes about 8–11 D1 rows; a rebuild writes about two rows per proposal. Deployed sandbox (small public fixtures, 2026-12-04): full reads, including the first after a write, 1–8 ms (13–33 ms before), a rebuild 27 ms; writes 3–33 ms (comment 3, vote 9, filing 9–24, edit 9–33), 7 of 11 over 10 ms, all succeeded. Occasional write overruns are accepted; revisit if the Worker reports `exceededCpu`. Larger documents are unmeasured on deployed Workers.
- **Requests on Workers Free:** the plan allows 100,000 Worker requests a day. Only `/api/*` (and the refused `/data/*`) runs the Worker; static files are
  served without it (`run_worker_first`, §10), and an open editor costs about 360 requests an active hour (§9, #55), so ten people editing for three
  hours make about 11,000. On the sandbox the busiest day in the 30 days to 2026-12-11 was about 2,480 requests (2026-12-04, one
  person testing; Cloudflare's sampled analytics) and most days were under 500. No committee's real day has been counted.
- **Records:** decisions and comments live in D1 history; Reports › Report adds a
  per-proposal log (decisions with dates and recorders) for committees that must publish one.

### Order of work

**Development and adoption policy** (decided 2026-11-14): work independently as far as practical,
building confidence through the isolated checks of §13. An early committee pilot is not a gate
on any development milestone. Work is tracked in GitHub Issues on the engine repo.
Once there is reasonable demonstrated confidence that the required workflow is functional, bring
a first committee in at whatever stage its work has reached. Do not require a new cycle,
restart its deliberations or re-enter work unnecessarily: import the current adopted text,
proposals and recorded decisions from their actual sources, preserving known ids and provenance.
Historical decisions whose exact wording cannot be established remain explicitly unbound (§5);
never attach them to today's wording by assumption.
First committee use provides the real-user validation of navigation and efficiency; it is not
a prerequisite to taking development further in isolation. Broader affiliate rollout still follows
the setup and operator checks below. This changes adoption timing, not the application's scope.

**First committee release (#39, closed 2026-12-10 on simulated rounds and the operator's review; the rehearsal below is for whoever brings a first committee in).** Prepare one committee’s instance and agenda before the
meeting. The release owner rehearses live invites, deployed sign-in/sign-out, privacy, performance
on the actual materials and isolated backup/restore (#38, #32 as deployed, #52). Members returning
from sign-in resume their passage (#53). Keep short instructions at first use and correct misleading
user-facing text. Check keyboard use, recovery from failed saves and occlusion on the meeting screen
(#44). An independent person outside development must complete the §1 exercise unaided: take a real
overlapping pair, show what passes together, change a phrase, and retrieve the exact agreed wording
from the report. Use two sessions to check shared updates and a stale suggestion. Record the result
on #39 before inviting volunteers.

Protect #25, #45, #46, #47–#49 and #50’s same-sentence merge. Optional passkeys (#30) follow first use. Roster
re-addressing (#31), the #29 follow-ups and the #28 cleanup have landed (leftovers: #80). #40 remains post-1.0. Public release preparation
and self-service installation (#16) and unattended updates and one-command setup (#140) have landed, and the repository is public
(2026-12-10); updater follow-ups are #142 and #149. Structural numbering and citation review (#54, #51) have landed.

**Release checklist for the first public tag** (#140). `release.mjs` refuses a `vN.N.N` tag while `app/worker/steps/base.sql` is absent, so
a pipeline-test tag cannot publish an immutable npm version and a feed with no frozen base. At that tag, once:
`cp app/worker/schema.sql app/worker/steps/base.sql` (from then on a test requires base plus steps to produce `schema.sql`, and a schema
change within a release line is a step. The base was re-frozen for v0.10.0 with rankings, requiring fresh setup from v0.9.0, and again after v0.10.0 to let a minority report answer its own decision, requiring fresh setup from v0.10.0 (the same window added `meeting_now`), so the next tag starts a new release line (not v0.10.x)); the operator makes a personal npm account with WebAuthn two-factor sign-in, publishes a placeholder `librecanon@0.0.0` by hand,
and adds this repository's `release.yml` with environment `release` as the package's trusted publisher, allowing `npm stage publish` only. Each
release then stages its version, and the operator approves it with `npm stage approve` and two-factor sign-in (the OIDC identity cannot), a
second human gate after the `release` environment approval.
The GitHub release (the feed) goes live before the npm stage is approved, so for that interval new setups may use the older package while updaters
take the newer feed. That is safe only because `base.sql` is frozen: the database base never differs between two releases of the same line.
The committee-flexibility assessment’s remaining proposals have these dispositions for first use:

- A passage question and its replies serve both as a margin thread and a placeholder (#48).
  Required rationale is checked at publication (§5). A saved preparatory item is visible to the
  committee; show that audience before saving. Private subgroup spaces, shared edit ownership,
  automatic merging of concurrent author edits, and live cursors can follow first use. The shared
  proposal merge in #50 solves a different problem.
- #49 refreshes shared revisions. Members can read the same passage on their own devices while
  retaining their personal selections. Automatic navigation with the chair and broadcasting
  unshared typing are outside first release. Keep private working data out of public snapshots,
  notifications and shared caches; round-trip saved discussion and suggestions in the private backup.
- Defer automatic interpretation of pasted redlines and hard wraps. For structural insertions or
  deletions (#54), derive article, section and plank labels from the selected result using the
  document’s numbering convention. Show old and new labels in comparison and resulting labels in
  clean text. Keep each proposal attached to its original provision as labels shift. Preserve
  adopted and historical wording and proposal IDs. Detect ambiguity, including explicit numbering in
  older proposals, before offering a clean result. Report, Notice and Composite use the numbering
  for their own inputs (§18); the Notice states the consequential renumbering. Flag recognizable
  references whose original target moves or disappears, even if the old number still exists (#51). A plural list ("Articles II, III, and V") is one citation per listed number; a "through" range yields its endpoints only. Leading (`## Preamble`) and trailing (`## Provisos`) unnumbered headings sit outside the numbering sequence: they are neither counted nor renumbered.
  Members review conforming citation changes. For #39 and #52, insert a section before §4 while
  another proposal edits old §4 and a third passage cites it. Toggle the insertion and verify the
  edited provision, displayed number, reference warning and printed wording both ways. Repeat for
  deletion. Use a fixture when the first agenda contains no structural change.
- Member ranking shipped in #66. Authorized in-app ballots stay in §17’s v1.1 scope. The chair can order items
  and record an external ballot under the existing rules. Transport selection for live revision
  updates belongs to #49; keep existing D1, access, rendering and merge-parity guarantees.
- In #52, follow one actual handoff from email or the meeting agenda to the exact motion and back
  to the recorded decision. Try the link as its intended reader. Check who supplies the tally and
  rationale, how the package is ordered and what must be distributed next. On #39, bring forward
  #62–#66 when that committee’s next task depends on it. An existing
  worksheet, external ballot or printable packet can satisfy the rehearsal if it preserves the
  exact wording, attribution, audience and outcome. Archive and rollover landed in #15.

The milestones of the broader rollout; only M5 remains.

1. **M1, read-only (landed).** Snapshot served from D1 (`GET /api/snapshot`); Proposals, Combined,
   Proposal, Text and Present screens; both test sets; the D1 schema and a dev instance on
   local D1. Open defects and verification limits are tracked in GitHub Issues.
2. **M2, committee work (landed).** The `/api/*` editor, comments, statuses with tallies, fold-in,
   rebase/Update, import and seed; end-to-end working-letter/location support (§5), coordinated
   changes (§9), decision/consideration records and locks, roll calls and minority reports (§5).
   "Landed" means built; it does not claim each workflow passed first committee use.
   Acceptance 3–6, 12, 13 and 15.
3. **Interim record** (§18; landed with the Reports shell, #26, in M2): needs only the snapshot, so it comes before editions. It is offered
   from the Reports shell (#26), which lands in M2 with the live Report and Notice preview so the
   Combined / Reports split ships whole (decided 2026-11-19); editions, compare and publishing
   stay in M3.
4. **M3, publishing (landed).** Editions frozen in D1; Report and Notice with an optional Composite;
   history and compare. Acceptance 9 and 10.
5. **M4, a new term (landed)** (§19). Import the official text as the new adopted text; outcomes; carry
   forward; archive. Acceptance 11, 14 and 16.
6. **M5, 1.0.** Landed: `SETUP.md` with the scripted setup and docs (videos dropped 2026-12-10); public fixtures in place of the LPO
   paths (`texts/birthday-party`, 2026-12-02); `LPOregon/librecanon` public (2026-12-10). The operator decided on 2026-12-08 not to rewrite
   Git history: LPO's earlier committee working text stays in it and is published with the repository. No LPO instance is planned.
   The setup steps were checked by creating a second test instance (the throwaway instance, §15 Dev/test instance; `setup-test` run live
   2026-12-11, #140). Remaining: cut the first release (checklist above).


## 16. Open questions

None open. Closed 2026-12-11: who holds the instance admin flag at handover is each organization's choice, recorded on the handover
page (`SETUP.md`; §11 Succession); a committee's daily Worker requests are estimated in §15 Larger bodies.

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
  proposal links. Planned #62 covers finding the external question and sharing its exact revision. Planned #64
  would let the secretary record the result once for use in minutes and reports, including which seat
  an alternate filled when a named roll is needed.
  [Platform clarification](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/jd7eoZ5UzxA) · [Ballot wording](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/SNplclU6Fe0) · [Bylaws access problem](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/2r2Dlrgp2u8) · [Secretary’s results](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/cX12tAmAU3c)
- **Recommendation and priority.** Bylaws held a separate vote on cutting a recommendation and
  used a worksheet to reconcile working IDs and proposed combinations. Platform compared its
  committee ranking with a membership survey. Record the motion actually voted on (#63), use
  committee ranking to set the order (#66) and label lower-priority recommendations that delegates may hear if time
  permits (#13). A draft merger or advisory score changes neither underlying decision.
  [Bylaws removal ballot](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/M2q0e40jNes) · [Ordering worksheet](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/rA36aNqYxOY) · [Platform order and overlap](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/50MEPF38coY)
- **Preparing the packet.** Bylaws asked volunteers to draft rationales after passage. Platform
  reviewed rationales across successive PDFs, corrected a recorded vote and issued a single late
  proposal for printing and online distribution. #65 separates editorial work from the motion.
  #63 preserves the correction trail. #13 freezes what delegates saw, shows changes between
  packets and supplies the supplement on its own.
  [Bylaws rationale work](https://groups.google.com/a/lp.org/g/bylaws-committee-2024/c/eFry5J9XN1Y) · [Platform draft review](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/ohYQsrgAwUM) · [Corrected ballot](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/W4ERywSPFDM) · [Proposal 20 print handoff](https://groups.google.com/a/lp.org/g/platform-committee-2022/c/5UdCx6tvG6Y)
- **After convention.** The 2024 Bylaws report prioritized 15 items and linked a second tier.
  The convention ran out of time for both committee reports. The minutes preserve them as
  appendices. In #15, retain the recommendations and their report identities and let the next
  committee pick up unheard work using the organization’s officially published text.
  [Final convention minutes, p. 8 and Appendix A](https://lp.org/wp-content/uploads/2025/02/CONVENTION-MINUTES_2024-FINAL3.pdf#page=8)

### How that committee works

- Proposals arrive under working letters (A, B, … AA, P1), are discussed by email and in noticed,
  recorded meetings, and triaged: "red-line" = struck from the report, "yellow-line" = held
  (cut items go to an after-action report for the next committee).
- Members rank the surviving proposals; the secretary compiles mean/median rankings; the
  report numbers proposals **in the order the committee wants them considered**.
- Members decided questions in meetings and by numbered yes/no/abstain email ballot. The chair
  could initiate a ballot under the committee’s rules. Members also sought co-sponsors. The list
  records chair rulings, appeals and instances of alternate seating. Under RONR
  this is the national bylaws' own authorization, not the book's default: e-mail deliberation is
  not a meeting (9:34), a committee may act outside a meeting only as its bylaws or parent allow
  (9:30, 9:35), absentee and e-mail voting need express bylaw authority (45:56) and so do proxies, so a vote cannot be transferred to an alternate (45:70), and a report that was not
  agreed at a meeting may contain only what every member agreed to (51:2). The engine therefore
  records a ballot reference and an organization's own rule, and supplies neither as a default (§5).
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

`texts/lprc/platform.md` is the LPRC Platform as amended 2023-06-25 (about 15,800 words; source URL in its front matter), a public
text of the Libertarian Party Radical Caucus, converted from the published web page. The page states no license, so the text is
here as a test fixture only (the repository's 0BSD covers code, not data) and is not the caucus's current platform.
It has five numbered planks (`## 1. The Individual`, `### 1.1 Title`, decimal) with lettered lists inside, and unnumbered
`## Statement of Principles` and `## Preamble` before the first plank, and `## 6. Omissions` after the last.
Its `structure` is `Section`/`Plank`, decimal. The proposals in `seed/lprc-test.yml` are invented: #1 and #4 reword one
sentence of plank 1.5 differently (a conflict); #2 adds plank 2.16; #3 deletes plank 3.9, so 3.10 to 3.19 renumber; #5 inserts a
new section 4 before The State, so The State and Omissions renumber (the unnumbered Statement and Preamble ahead of section 1 stay
outside the sequence).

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
- Minority reports: a declaration (`minority_reports`, §5, §10; seed key `minority_report: { for }`) makes a proposal the
  minority report for the proposal `for`; once the organization's minimum number of signers is met (`min_signers`, §5),
  exports print it in the separate minority-report section after the package, with a pointer
  from the committee's proposal (§18), but for one on its own decision, which answers nothing above it (§5). The editor can declare one and its page shows the signers.
- Proposal template per instance (`template`, §5; e.g. Problem / Solution / Benefit / Proviso,
  or Justification / Problems / Notes) plus `origin:` (carried over from an earlier report).
- **Report export** (the Report edition, §18) in the national shape: formatting key, thresholds header, per proposal
  the computed (Amend)/(New)/(Delete) section tags, template sections, marked text, minority
  reports, and an **Interactions appendix** listing every pair of proposals that conflict,
  make identical changes, touch the same section, or renumber/delete sections another cites.
  Published as editions (§18): Draft, Final, Supplement; publishing freezes the edition in D1.
- **Cross-reference warnings:** when a proposal deletes or renumbers an article, section or
  rule, list every citation of it ("Article 8", "Rule 8 Section 2") in the merged documents
  and in other proposals.
- New term offers **Carry forward** (unconsidered or held proposals move to the next cycle
  with `origin:` set) as well as close (§19). Carried proposals are rebased onto the new cycle's adopted documents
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
  scoring items and the secretary averaging. → §5 `report_order` by hand; member ranking built in #66.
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
  which only items already noticed are in order. The engine imposes neither gate. Planned #62 allows the recorder to include the reported sponsors
  and closing time in the circulated notice. Revisit only when an organization asks.
- **Formal amendments** remain available (§5). Planned #64 covers recording an alternate seated on an
  external ballot. In-app voting remains v1.1.

v1.1:
- **Floor sequence** view: apply the package in report order and show, after each adoption,
  which later proposals still apply cleanly — what delegates face when an earlier proposal
  passes.
- An in-app ballot that permits alternates must honor the same seat-specific authority and
  single count as the external record (§10, #64).
- **In-app ballots** (needs the write broker, §10): the chair opens and closes a ballot on a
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
| **Committee Report** | delegates, members | Front matter (cover letter, committee members, process summary); formatting key; thresholds; the package in report order (§5), items to ratify first: when the package holds both, the passed-first items (§5, §19) come first under their status label (e.g. "To ratify") and the rest under "New proposals", each part in report order (decided 2026-11-30; the same parts in the Notice, the interim download and the Reports screen), each proposal with computed section tags, its `origin` line if it was carried over ("Proposal 10, 2024 report", §5), its `condition` line if any, template sections, proviso, three texts (current wording, proposed amendment, and how it will read if adopted, one set per changed paragraph however many edits it has; the proposed amendment shows only the changed sentences, with words struck and inserted on screen and in Word and the old sentence after "−" and the new after "+" in Markdown and plain text; an unfilled blank reads as its label; each proposal against the current text alone, with a standing note that it does not account for other proposals), marked text, committee vote (the recommendation decision as "Recommended 9 yes, 3 no, 1 abstain · date", "without objection" or "as amended", §5), and a pointer to its minority report if any (on the Reports screen each change is instead a redline against the current text, and a proposal on an earlier text keeps its current and proposed passages); then the minority reports in their own section, "Minority reports", each the views of its named signers who do not concur and **not a report of the committee** (a committee report holds only what the committee agreed, RONR 51:2), opening "The undersigned, a minority of the committee…" (51:66), with its signers one to a line and each reservation beside its author; the committee's own report is never called "the majority report" (51:64). On the Reports screen a minority report also shows its own result and count and its wording as a redline, and the Report then ends with **Not recommended**, a list of the decided proposals the committee left out of the package (number, title, result, count, date and reason, no wording), and **Held over**, the proposals put off, each with its date and reason (editions end with the same two lists, one line each with no wording, frozen as `declined` and `held`; the Notice has neither); a recommendation already in the adopted text is left out of the package, and a decision restated on a newer text prints its change once, as it reads now (§5); **Interactions** appendix (§17); **Removed from the report** appendix: each open recommendation a carried placement vote removed (§5), with the recommendation decision it removed and that vote (each with its count, roll and corrections) and the amendments that left with it, frozen with the edition (`cut` in `snapshot_json`; not in the Notice; no wording, since a cut item is not noticed). Carried-over items appear in the package with their `origin` line; unconsidered and held proposals are identified at New term (§19, #15). |
| **Notice** | the convention call | The package's formal text as §8 describes, with the scope-of-notice note. Each proposal opens with **the amendment stated formally**, one sentence of the kind RONR gives, "To amend Article IV, Section 2, by striking out 'March' and inserting 'April' after the words 'second Tuesday in'" (57:14); the current and proposed texts and the redline sit beneath it as parallel columns, which RONR accepts only when that exact statement is set out above them. The redline shows the item's changed passages with their headings, not the whole document (unchanged text between them opens on request). The printed live Notice shows each change once (2026-12-25): the statement, then the redline, without the current and proposed columns or the rows counting unchanged sections. It must fairly inform members of the changes contemplated (57:14). Built with the Reports shell (#26). Each statement is generated from the edit: insert, add, strike out, and strike out and insert are used for a single run of words (12:8, 12:26, 12:46, 12:56), with the place named when the words are ambiguous; when no words locate the change within its section, as in identical sentences, the sentence is also numbered within it ("in the second sentence"), and a whole sentence quoted for striking out or as the one an insertion follows is numbered when it repeats ("the third sentence"), so each statement names one occurrence. Wording for words or sentences that occur once is unchanged; anything else is struck out and inserted as whole sentences (12:47). Paragraph forms and "substitute" are not generated (Provisional). An amendment in the package with its parent also carries the parent's change (§5), so the two statements overlap; each is accurate against the current text. |
| **Composite (optional)** | delegates | Each document as it would read under the illustrated selection: clean text, change badges in the margin, "Unofficial full text as amended — not adopted text" on every page. On the live Reports screen it is the **Full text as amended (unofficial)** tab ("Each document in full, as it would read if every recommended change is adopted. For reading only: the Notice is what members vote on."), always offered and defaulting to the recommended package, with the chair's illustration from Combined replacing that default for the screen only (publishing freezes a selection only when the publisher chooses to use the illustration; decided 2026-12-06, #123). No Composite is produced while that selection has a hard conflict: the tab then opens to the reason, the proposals involved and the two ways out (choose an illustration in Combined, or publish without a Composite). A published edition names it the same way (its button, the publish dialog and the omission line); the stored key and the download file names keep "composite". Where recommendations are alternatives, the publisher may choose an illustration and print those choices in its header, or omit the Composite. This never removes recommendations from the Report or Notice. |

Front matter is edited in the app and frozen into the edition. A report rationale accepted after the
vote (#65) is frozen in the proposal's body, and the proposal carries `rationales` naming who accepted
each and when; a later correction reaches only a later edition, and a pending one reaches none. Label subsequent votes about
placement separately from the recommendation vote: each frozen proposal carries its `placementHistory`,
and `placement: "reserve"` when it is on the if-time-permits list (absent means the main report; a cut
item is never in a package; the edition's `cut` list names each one with its standing decision, the vote that removed it and the amendments that left with it, by id and title; the edition comparison reports each entry that is new or changed, and a Supplement shows only those). Use the effective, corrected count as of publication: a correction is
nested in the `statusHistory` it corrects, so an edition published before it keeps the count it
published and the next lists the item as "decision record changed". The report, its download and the appendix print each vote from that frozen record: the count that stands leads, marked "corrected, first recorded 7 yes, 2 no, 0 abstain" when a correction changed it; the roll call as corrected and as first recorded; then each correction from the count it replaced to the count it made ("kept the count" for a roll-only change), with the roll votes it changed, or that it added or dropped the roll call, the last marked "this count stands". Each carried placement vote says whether it applies to the standing recommendation ("in effect"), was replaced by a later placement vote, or targeted a reconsidered or earlier decision (named by date and count, and printed with the report) and no longer applies; a vote that did not carry names only its target when that is not the standing decision. `redacted` editions carry no rolls or names, so only counts print; a vote recorded only as a roll keeps the roll's own count. Freeze working IDs, report labels, priority tiers, placement and appendix
inputs along with the package. Prior editions must render from their own records.

### Editions

Non-technical readers track **named, dated editions**, never version numbers or commits.

- Names per cycle: `Draft 1`, `Draft 2`, … then `Final` (once), then `Supplement 1`, `2`, …
  for corrections after Final. The app suggests the next name; the slug is the cycle's slug (§11) and the name:
  `2027-draft-1`, `2027-final`, `2027-supplement-1`. An edition belongs to its year, and the slug is the only place that
  says which: the next name, the one Final, a supplement's Final and preceding edition, the automatic changelog and `latest`
  look only at editions of the same year, so a new year starts at Draft 1 and nothing in it is built from an old edition.
- **Circulation (#13).** A town-hall Draft gives readers the approved package as it stood on
  that date. Include the committee’s feedback route in the front matter. A later edition identifies
  what changed (a supplement lists as removed each recommendation of the preceding edition that is no longer in the package, also
  one it now prints as a minority report). A late addition after Final can be downloaded and printed as a stand-alone
  supplement with its edition, item ID, rationale, decision and markup visible in grayscale.
  Link it to the frozen Final and keep a complete current package available. The recipient can
  use the edition link at the instance’s normal visibility or receive the exported document
  through the committee’s existing distribution channel.
- One edition = Report + Notice, with an optional Composite, from the same frozen state
  (decided 2026-11-14). Separately recommended alternatives or overlapping changes may prevent a
  single Composite without preventing a valid Report or Notice. The publisher chooses whether to
  include it; if omitted, the edition preserves and displays the reason (for example, conflicting
  recommendations or unresolved alternative choices). No download is offered for an omitted file.
  Omitting the Composite never waives Report/Notice validation or committed-text requirements.
  Inclusion or omission is fixed at publication; later changes require a new edition.
- **Publish** (the chair, after a confirmation; the publisher's name comes from their sign-in,
  §10) freezes the edition into the D1 `editions` table (`designation` draft, final or
  supplement): name, date, published_by, notes, the package and its order, whether the Composite
  is included or its omission reason, any illustrative alternative choices for an included
  Composite, each proposal's current revision and each document's SHA, plus a frozen copy of every
  other publication input: each package proposal's body sections and its status record at publish
  time (status, date, recorder, tally, roll call, ballot). Rendering reads these frozen copies,
  never live proposals, so later edits cannot change a published edition. Refuses while any
  package proposal is behind (§5, committed text only), a package item's standing decision wording
  cannot be verified, or an included top-level recommendation
  lacks a required report heading. Run `publicationFieldProblems` against the same proposal revisions
  and configuration that the Worker freezes, resolving accepted rationales from the same snapshot.
  Include the affected proposal IDs and headings in the refusal. Composite omission leaves the Report and Notice checks in force.
  The publish dialog re-reads the record before it opens and can show the report as it will be published.
  If the record changes while it is open, or the day does (a hold ends, the meeting's date passes) and what would be published with it,
  the dialog says so beside its buttons with what changed and **Use the refreshed list**, and Confirm stays off until that is pressed,
  even if the record is put back; a change that leaves the edition as reviewed needs only Confirm again, and never both
  (a refusal because only the day had moved on says that the day changed).
  The request carries the publisher's own day as `today`: the Worker's day, the day before or the day after, else 400 `bad-date`;
  absent means the Worker's. It settles what is still held over and whether the meeting is ahead, and the dialog renews it when the
  record is reviewed again. An edition a restore would refuse is not stored (422 `publication-problems`).
- **Frozen record.** Edition format 2 preserves the package order, Composite selection or omission,
  proposal revisions and formal histories. It adds the organization, body, cycle, document titles
  and numbering, the packet's display date, and a SHA-keyed `baseTexts` map containing only the
  adopted and historical text referenced by the packet. Restore verifies each SHA against the
  saved text. The row's server publication timestamp controls chronology. Format 1 keeps its
  original field meanings. When historical text is unavailable, the reader says so.
  Placement votes and corrections extend the same frozen record and visibility projection
  (`redacted` strips their recorders and rolls); accepted rationales are frozen the same way (`redacted` strips the acceptor).
  The closing lists (`declined`, `held`) and the `meeting` are optional and hold only ids, titles, status labels, dates and the meeting's name, so `redacted` keeps them. A malformed one is left out of a read and refused in a restore.
- **Frozen output (`GET /api/editions/<set>/<slug>`):** the Worker serves the frozen edition JSON
  from `editions.snapshot_json` under the same visibility, `redacted` name-stripping and
  edge-cache rules as `GET /api/snapshot` (§7). The Report, Notice and
  any included Composite render in-app from that frozen edition, with a print stylesheet for browser
  print-to-PDF and Markdown / plain-text / Word (.docx) downloads built from the same frozen text. Editions are
  included in the portable Admin export archives (§11), so the record does not depend on one
  Cloudflare account surviving. An edition never changes even if proposals are later edited or
  rebased.
  The frozen decision inputs include each decision's `bound_rev` and blank data (§5),
  even when a later approved amendment means the report's current wording differs from the wording
  of an earlier vote. Publication and cycle archives retain the material those decisions reference.
  An edition prints no decision note: the chair's note stays in the record.
  The cover note (`notes`) prints after the "Committee Report" heading and masthead.
  A package item without a report number is numbered by its place in the frozen package order ("1. #J — Title"); minority reports and the closing lists are not numbered.
  Publishing freezes the upcoming meeting (`meeting`, from the set's `convention`), and the masthead names it ("for the Annual Members' Meeting, 20 Mar 2027").
  An earlier decision's wording is printed again only where it differs from what the item prints: the passages that differ, or all of
  them when the item has since gained one. Heading numbers the package assigns are no difference.
  A reconsidered decision prints as its one-line record only (status, count, date, who, "Reconsidered decision"), with no wording: the
  standing decision prints the wording.
  An edition's page heading carries its cycle ("Report 2028 · Draft 1"), and does not repeat one its title already contains. Dates in editions and in the Word report read as on screen
  ("18 Nov 2026"). A passage that only adds text reads "New: nothing is replaced." in place of current wording, and an illustrated
  full text is introduced by "Applied in the full text as amended: #…".
  Editions leave document front matter and the document's own title line out of the full text as amended.
- **Every PDF page** has a footer: "<organization> <body> Report <cycle> — <edition> —
  <date> — page x of y". Drafts also carry "DRAFT — not for adoption" in the header.
- **Interim record.** The record of everything approved so far, available to any member at any
  time from the Reports screen (once this year's Final is published, only the full record), built in the browser from the snapshot the page
  already holds (no publishing step), so it works at a meeting and still
  works if the site is unreachable the next hour. A member keeps the file; nothing about the
  committee's work then depends on the system staying up or staying honest. Most members only want
  to read it, so the primary download is the **report alone as a `.docx`** (`report.md` without
  its comments, since a Word file gets passed on, with real headings, bullets and monospace
  passages; Word does not render Markdown). It is titled "Interim report". The Reports screen says
  beside both buttons which of the two holds the comments.
  The **full record** is a zip:
  - `report.md` (and a print view to PDF): first the **approved package** (effective placement under §5,
    in report order), each with its id, title, status, the vote with its roll call and
    tally, who recorded it and when, the full text of its change against the current text, its
    justification, its comments, and a pointer to any minority report; then the minority reports in their own section, each with its signers and their reservations, and the proposals held over; then every other proposal
    and amendment briefly, with its status, so nothing is silently omitted. A proposal the committee
    did not recommend also gives its result and count there, and the reason when one is recorded.
  - `snapshot.json`: the exact data the report was made from.
  - `manifest.json`: when it was made, the instance, the snapshot `revision`, and for every
    proposal its number, id and current revision, plus the SHA-256 of
    every other file in the zip. Each revision can be looked up in the instance by anyone with
    access, and a portable Admin export (§11) holds the same history, so the record can be
    checked against the database, not just against this tool.
  - A header on `report.md` says it is **interim and unofficial**, names the moment and the
    snapshot's age, lists any proposal that was behind (and shown rebased), and says which names
    come from a verified sign-in (§10).
  What it does not claim: it is a record of what the system showed, not a signed document.
  An edition freezes its inputs, but neither a frozen row nor hashes stored alongside the files
  prevent a privileged operator from replacing them. Independently retained copies provide a
  comparison point; interim manifests must agree about revisions they share.
- **Report history** (`#/<set>/reports`): the current year's editions newest first, each with date, publisher,
  notes, PDF downloads, a permanent link, and an automatic plain-English changelog against
  the previous edition of its year: proposals added to or dropped from the package, status changes,
  items newly held over or not recommended, ones that left either list or were held over to a new date,
  "#4.2 revised" (text changed), renumbered (report number changed), front matter edited.
  **Compare** shows a redline between any two editions, per proposal and for the whole report.
  `latest` resolves to the newest edition of the current year; with none it says so and links to Reports.
  **Previous years** lists the editions of every other year under its year, newest first (one whose slug names no year is
  under "Earlier"). Such an edition opens, on screen, on paper and in a comparison, with a notice that it is an edition of the committee's
  report of that year and not what was adopted, with a link to the text in force. The notice is worked out from the
  live record; it is never in the frozen edition or a download. While nothing is recommended, Reports links to the edition
  last published, with its year when that is an earlier one.
- **Proposal pages** show "Revised <date>" and a history of its revisions (date and member name
  from the revision log, attested at write time, §10), independent of editions.

### End-user documentation

- `docs/help/` in the engine: one page per screen (Proposals, a proposal, the editor, the text, Combined, Reports,
  Admin; the picker and unknown routes open Proposals), written for non-technical members and covering viewing,
  signing in, proposing, amending, commenting, recording outcomes, publishing, the interim record, managing the
  committee's list, instance setup (§15) and starting a new term. Each screen's "?" opens its page; the editor
  has its own. The pages also state what the record keeps and who reads it (TP-01 to TP-03): names that outlast
  a roster removal, that a posted comment stays and removing a person recalls no copy already made, that the next committee
  reads this one's working record and whole-site backups hold it, that a roll call names each voter and the recorder, not the voter, enters it (a committee that does not publish named votes records a count), and that on `redacted` a name typed into prose
  stays visible (the editor and comment form say this last point too). The pages lead
  with what the interface cannot show; a proposal's page also gives the usual order of its actions.
- Publishing help is `docs/publishing.md`. It explains a clean package with all outputs, alternatives
  illustrated by a printed choice or left without a Composite, and overlapping recommendations
  published separately without a Composite. It states that the illustration is not a committee
  decision, that omitted-output reasons stay with the edition, and that all other validation remains.
- **Help renders in the app** (decided 2026-11-14): the "?" opens that screen's page inside the
  app, through the one Markdown component (no raw HTML, §10). A member is never sent to GitHub
  to read help. Every Help sheet also has a "First steps" button that shows `docs/help/first-steps.md`
  (for someone new to the site, and for the chair or admin who runs it) in the same sheet, with a way back.
- **Every task page says where the task happens** (decided 2026-11-14): what is done in the app,
  and what happens out of band, in the committee's meetings (debate, the vote itself, rulings),
  with the app only recording the result.
- **Help is available but should not be needed to operate the interface** (decided 2026-11-19;
  #14). Each screen, control, disabled state and stage explains itself in place; the "?" pages
  stay on every screen and lead with what the interface cannot show: the meeting and convention
  boundary above, scope-of-notice limits and publishing choices.
- **A line of help stays on the screen only when the person needs it to act** (decided 2026-12-25): it warns of what
  the action does (what it freezes, removes or cannot undo, and who will read what is typed), says what a field
  needs or why a control is off, or reports where things stand. A line that only says what a thing is, or how two
  controls differ, goes to that screen's "?" page; where a control's name is not enough, the control also carries
  the short version as a `title` tooltip. A tooltip is an extra and never the only place something is said: a
  phone shows none.
- **No videos** (decided 2026-12-10, #16): the screens still change, the "?" pages and the `/demo/` sample cover the
  need, and the Playwright suites are the end-to-end tests.

## 19. After the convention: a new term

The formal act happens at the convention, outside the app, and by the time the minutes are
published the committee has disbanded and a new one is forming. The organization already
produces the authoritative result, the amended text its secretary publishes, and the app adds no
authority to it. So there is no reconciliation, no certification and no minutes import. The
steps, in the order of §11:

**Text adopted during the year.** Admin, "Adopted text changed", runs step 1's import alone, after a backup: nothing closes, no role changes, and each proposal is then brought onto the new text with Update (§5). A finished import leaves the step ready for another, with no "Nothing changed" choice. While this form is open, a backup it shares with New term does not open New term's own import boxes until the admin asks for them there. After an import the page says how many open proposals Proposals marks "Earlier text" and how many it marks "No longer fits", with a link there; where Update all would bring fewer onto the new text than are marked (an open vote, for one), it says how many; the list of passages that would change starts open, so the difference is not confirmed unseen.

1. **Import the official text.** The admin imports the published amended document as the new
   adopted text of each document, with the same import and word-count check as at setup (§4, §15).
   The Worker writes it to the `documents` table in one atomic transaction, with the adoption
   (when and by whom) in the document's front matter `adopted:`; the previous text stays in
   `base_texts`, and the redline against it is the history. The box opens filled from Committee settings' convention only when that is dated today or earlier; the import waits until it says something, and the step says "Say when and by whom this text was adopted." when that is all that is missing. One person does this as one recorded Admin action; there is no
   certifier role and no second approval. If the convention adopted nothing, the admin confirms
   that and the adopted text stays. Before the import is sent, the step lists the passages it would change (the stored
   wording struck, the pasted wording added) beside the word counts. The Text page shows the document's `adopted:` line
   under its title and offers the stored text as a Markdown download, so the adopted text can be handed to members.
   A backup downloaded from the Backup section on the same page counts as this term's restore point while the record has not changed since, and each step
   says its own result or refusal at that step.
2. **Outcomes.** Closing the cycle notes, per proposal, what became of it: a preset phrase ("Not reached", "Adopted as
   recommended", "Adopted with changes", "Already in the published text", "Failed") or the admin's own words (at most 500 characters), as the
   note on its `cycle-closed` event. An outcome is never a status (decided 2026-11-30): the committee's decision, its
   placement (main report, if time permits, removed), the published order and the working id stay exactly as recorded,
   so a whole report that went unheard is closed "Not reached" row by row without touching what the committee voted.
   The minutes remain the record of what happened on the floor. **Mark every recommended proposal: Adopted as recommended**
   marks only those whose recommended wording is in the adopted text (each passage written stands there, a new section's
   added number aside, and each passage only struck is gone); the step names the rest ("The adopted text differs from
   what was recommended: #A, …") and leaves them to the admin. Where the recommended wording cannot be read (or the text it
   was restated on was not kept), nothing was compared: the row is left unmarked and named apart ("The recommended wording of #A
   cannot be read here; check it against the published text."). A closed proposal's page says in one line how it ended:
   "Closed with the <cycle> cycle: <note>.", or "… No outcome was recorded at the close." (adding that its wording is
   already in the adopted text when it is); a folded amendment says "Folded into #G, which ended: <the parent's outcome>".
   For one the close closed, it also says that the status shown is where the committee left it and not what the adopting
   meeting did (not by name: the one in Committee settings is by then the next one), and links the proposal it was carried forward as. Where the note
   is "Adopted as recommended" and the adopted text differs from the recommended wording, the page and the list say so;
   the note stays as written. No finished proposal (closed, folded, withdrawn or decided against) is called out of date.
   The closed cycle's list keeps each proposal under the place it was written for, shows the note, and has no tick boxes.
   **See it in the text today** (in place of **Read in context**) opens Text at its passage. Comments stay open; one written
   after the close is marked "added after the close". Wherever a person reads a carried-forward note or origin (history,
   origin line, editions, the interim record, the cycle archive) the proposal is named by its letter; the stored string
   keeps its number.
   A closed proposal shows the wording its decision was taken on, or that wording as an Update restated it on a newer text, where that text is kept.
   Where the outcome says it was adopted, or already in the text, and the adopted
   text does not hold that wording, both are shown: "The committee recommended" ("The proposal said" for one it did not recommend) and "The adopted text says now".
   Nothing says who wrote the later words, and nothing is compared when the restated text was not kept.
   While the cycle cannot be closed, the step says what is missing (the new cycle's name first). The close list groups the rows as the handover does:
   recommended, if time permits, removed from the report (with the recorded reason), held or undecided, amendments.
   Every recorded date the close writes (the `recorded_date` of its status events; a first passage is dated by the convention that passed it) is the admin's own calendar day, sent with the request (today's Worker day when absent; the day before and the day after are also taken, anything else is 400 `bad-date`); the closing report's held-over list is read by that day. Row timestamps (`created_at`) stay the Worker's instant.
3. **Carry forward.** Before closing, the list shows each proposal against the imported text (§5, behind): one adopted
   as written comes out "already in" and is suggested for closing; one adopted with floor changes, or colliding with
   something else that passed, shows as a conflict; the rest "will need Update". A top-level proposal the committee never decided (its status is not a `decided` one), or whose status carries forward (`carry_forward`), is suggested for carrying unless its change is already in the text; any top-level one may be carried, an amendment never
   (its wording is relative to an old revision of its parent). A no-change minority report is suggested for closing, and carrying it is refused `409 no-change-report`. A carried proposal becomes a **new** proposal of the new
   cycle, with the next number and working letter, the original proposer, the set's default status and a first revision
   (`reason: 'seed'`, edited by the admin) that copies the old current wording as it is, on the base it was written on,
   without its old report number or alternatives; its `origin` reads "Carried forward from #N (id), <cycle>[, report
   R][, passed-first <cycle>][: outcome]", and the old proposal's close note names the new number. The old proposal is
   closed, so each decision stays bound to the wording it decided; the new one is brought onto the new text with Update
   (§5) like any proposal that is behind.
   Editions stay with the year they were published in: the new year starts at Draft 1, and Reports lists the closed year's under "Previous years" (§18).

**What the import means.** The imported text is the text in force as the organization published
it. Two cases need a person's judgement, and the app models neither:

- **Two-convention rules** (LPO Art. XVIII). An item passed once is not yet in the published
  text. It belongs in the succeeding committee's report, not a separate track, in a part of its own before the new
  recommendations (§18): it changes the same text, so Combine, conflicts and renumbering see it with them, but the vote on it
  is a second passage of wording already passed, so its wording is locked (§5, passed first). It is carried forward as "Passed first", in a status the admin picks from the set's decided package statuses
  (`ratify` when the set has it), recorded as one status event dated the closing cycle's convention ("Passed first at
  <convention>") by the admin, with `passed-first <cycle>` in its origin.
- **Delayed effect** (a proviso, or LPO Art. XV's four-year delay). The secretary's published
  text decides whether the change appears yet; if it does not, the proposal is carried forward
  with a note of its effective date.

Given up, knowingly: floor changes traced inside the tool, and a two-person check on the adopted
text (§20).

## 20. Threat model

This is the **durable security and privacy design contract**, reviewed against the repository’s Worker, schema, browser and deployment workflow on 2026-11-19, and in part (the updater, the setup command, the health check and the release workflows) on 2026-12-25. Read it when developing or auditing LibreCanon. Requirements below are
not claims that controls are implemented or deployed. §5, §7, §10, §11, §15, §18 and §19 define
the detailed behavior; GitHub Issues track implementation progress.

The dated files under `threat-model/` are historical, local-only analysis, not the current
contract or a release approval. The last report from before the D1 pivot (the GitHub broker) is
`threat-model/2026-11-11-deep-web-2/report.md`; it is partial, and its selected STRIDE per element and LINDDUN PRO
methods did not run. The latest dated run is `threat-model/2026-12-25-change/`, a change review of the commits from 2026-12-07 to 2026-12-25 against `threat-model/2026-12-06-change/`; it is partial (it did not read the proposal, suggestion, voting or backup code changed in that range), and nothing in it is rated or tested. The planned assistant connection was analyzed from its design, before any code, in `threat-model/2026-12-09-quick-agentic-ai/` (MAESTRO and PHANTOM-B; partial, nothing rated or tested).
This source review covers the checked-in controls. Live Access coverage, account ownership,
credential scopes and expiry, MFA, deployed bindings, and independently retained backups
require operator verification.

The 2026-11-29 source check confirmed that the set’s chair can publish a frozen edition (§18)
and record agreed wording on any eligible item in the set (§5). Proposal history displays
the wording bound to a decision when the revision and its source text are available.
New term (§19, #15) includes document import, cycle close, a private admin archive and a role reset that commits to D1 before updating Access.

The 2026-12-25 source check read the updater, the setup command and the release workflows. It confirmed the waits, the per-file
SHA-256 check, the rollback, and that the updater's token is a secret of the updater alone. It found four things this section had not
said, now stated below: nothing checks a release's signature or attestation before it is installed, and the release itself says whether
it is a security fix; a database step may add or change rows in any table; `GET /api/health` answers without sign-in; and setup turns
on Cloudflare's Workers Logs for both Workers.

**Pre-release status (for reviewers).** The following guidance assumes no instance holds real data or supports committee business.
Operators must confirm both conditions for it to apply. Edit `schema.sql`, backup and
config formats in place; do not report missing migrations, compatibility with archives exported before a change, reads that tolerate a
table or column an older database lacks, or grandfathering of already-stored configs. Applying a schema change to the sandbox
database is an operator step tracked outside this change. Report anything that would still be wrong on a fresh database created
from the current `schema.sql`.

### Scope, assets and authority

- **Assets:** adopted text; proposals and their revision-bound decisions; attribution, roles and
  membership; frozen editions and portable archives; unpublished committee work; personal
  data; credentials; and enough read/write availability to conduct committee business.
- **Actors:** anonymous viewers; signed-in nonmembers and removed members; commenters, members,
  chairs and instance admins; Cloudflare operators; engine maintainers and release
  publishers; outsiders and compromised accounts. Cloudflare and
  the member's email provider are trusted dependencies, not authorities on committee decisions.
  Engine-repository access alone grants no D1 role. Authority to change code that an instance deploys, its workflow, or its deployment credential reaches that instance.
- **Authority:** LibreCanon records business conducted outside it. A verified recorder is not
  proof of a vote, quorum, consent, eligibility or adoption. The organization's published text,
  not a composite or recorded status, establishes the adopted text (§19).
- **Modes:** one access model — Cloudflare Access sign-in plus D1 role lookup (§10). There is no
  token mode and no direct member path around the Worker.
  Sets separate writes, not readers, admins or budgets. Different private audiences
  need separate instances (§15); separate instances in one Cloudflare account still share its
  operator and the account-wide Access-policy credential's blast radius.
- **Input trust:** all D1-stored strings, configuration values and imported
  documents remain data, never executable instructions. Valid syntax or Worker attribution does
  not make their text safe to render, interpolate into commands, or use as paths.
- **Machine review (#70).** This is an optional, off-by-default
  review (decisions of 2026-11-29). The Worker sends proposal wording to a language-model endpoint, and the reply is shown to the
  committee as advice. It adds three things to this model:
  - *Assets:* the provider's API key, which is spend authority on someone's account, and the provider bill.
  - *Actors:* the **review provider**. It receives committee text, may keep it under its own terms, and returns untrusted text. It is a recipient chosen by the operator, not a trusted dependency like Cloudflare.
  - *Flow:* browser → Worker (`POST /api/review`, or `waitUntil` after a filed draft save; admin `POST /api/admin/review-test`) → D1 read → provider → D1 `reviews` → `GET /api/review` → browser.

  The endpoint address (`REVIEW_BASE_URL`) and the key (`REVIEW_API_KEY`) are Cloudflare settings and are never stored in D1. Pointing
  committee text at a third party therefore needs Cloudflare-account access, the same authority that already reaches every secret
  (Tampering). An app admin only turns review on or off, after confirming the host by name. A stolen admin mailbox can still export the
  archive once (§7), but it cannot redirect future reviews. What is new is an automatic, continuing flow of committee text to a third
  party, which outlives the people who set it up until someone turns it off.
- **Assistant connection (planned, not built; decisions of 2026-12-09).** A member may connect the AI client they already use to the
  instance. It is offered only when setup answered yes (the default is no); there is no in-app switch. It adds three things to this model:
  - *Assets:* the OAuth grant the member's AI client holds, and wording held for a member (`prepared_drafts`).
  - *Actors:* the **member's AI client** and the model behind it. The member chooses it; neither the operator nor the engine does. It receives
    everything the member can read, may keep it under its own terms, and returns untrusted text. Its cost, retention, memory and other
    connectors are the member's affair and outside this contract.
  - *Flow:* AI client → Access (Managed OAuth, the usual emailed code) → Worker (`POST /mcp`) → the caller's redacted snapshot → AI client;
    and AI client → Worker → D1 `prepared_drafts` → member's browser (`GET /api/prepared`) → editor → the existing write route.

  The assistant reads and prepares; it never posts. Text returned to it (proposals, rationales, comments, imported documents) was written by
  other people and can carry instructions aimed at the model. No code can stop a model following them, so the contract bounds the effect
  instead: nothing the assistant produces reaches the record until the member loads it and sends it as their own. What is new is that
  member-readable text, including a private instance's unpublished work, flows to a third party each member picks for themselves.

### Trust boundaries and invariants

| Crossing | Required invariant |
|---|---|
| Browser → Access → Worker → D1 | Validate the token independently of edge routing, then D1 membership and operation-specific authority; a valid sign-in alone grants no write. Missing configuration or failed validation refuses access. The only routes that need a verified sign-in but not membership are `GET /api/whoami` and `GET /api/login` (they tell a signed-in nonmember who Access thinks they are, and send the browser through the Access login); both answer `private, no-store`. Only whoami returns the caller's own verified email, and `reveal` (§10) returns one roster row's address to the chair or admin who may re-address it. Login redirects to the fixed site root (§10). `GET /api/health` (§15) is answered before any sign-in check and returns only the engine version, or which of three checks failed; Access stands in front of it on every visibility (it is not one of the open reads), so it is open only on a hostname left outside Access. |
| Caller → API operation → D1 transaction | Bind the request to the configured instance, set, proposal number, allowed documents, actual base SHAs and current lock state. Never accept arbitrary operations. Browser controls are not authorization. D1 changes for a write commit atomically. Access-policy updates are separate external operations (§10); a stale `expectedRev` aborts with `409` and keeps the member's draft. |
| D1 members ↔ Access policy | The members tables govern authority (an admin restore replaces them and leaves the policy as it was, §7). Preserve §10's add/remove ordering, guarded tidy, explicit partial failures, the lease that serializes policy edits and the out-of-step marker (no address or fingerprint in it; #77); private snapshot and API reads require current membership and answer `private, no-store`. Passage-idea reads additionally require a current role in the requested set, even when the instance is public or redacted. |
| D1 records → snapshot → browser | Provenance comes from role-checked Worker writes (after an admin restore, from the archive the admin vouched for); safe rendering applies afterwards. Snapshot, live view, print and export must not disagree about trust or decision meaning. |
| D1 records → stored snapshot (#97) | The stored body is the full private record in the same database as its sources. It is served only after the same gate as an assembly, redacted with the allowlist for `redacted`, only while its revision, visibility and engine match, and never copied anywhere else: not into the archive, a log line or a shared cache (the open edge cache holds only the response already allowed). A restore empties it. A write never depends on it, and a write of unknown outcome is never repeated to get around it (§7). |
| Backup file → admin restore | Validate schema, row shapes the readers rely on, hashes, foreign keys and the §5 derivations before writing any live row, over private staging (§7 lists them); refuse an archive that does not leave the **caller** an admin (no self-lockout); replace state atomically, guarded by the caller still being an admin and by `data_version` unchanged. Provenance after a restore is what the admin's archive asserts, and the Access policy is not touched (§7). |
| D1 restore staging (#96) | A staged upload is a second copy of a record (names, unpublished work, committee-only replies, fingerprints; in a restore test, perhaps another instance's). Only its starting admin's restore steps use it; no read, snapshot or export does. It is emptied on finish or cancel and dropped by a new upload; an expired one stays until the next backup download or restore. |
| Instance records → site/publications/downloads | Apply visibility to every derived artifact (the admin export, §7, excepted: it is whole, for admins), not just the snapshot: `redacted` strips structured names server-side (proposal authors, commenters, status recorders, minority-report declarers and signers, roll calls, and any newly added identity field); free prose is untouched, and so is the wording an amendment was written on (`behind.written`, `behind.included`): its own lines, which `GET /api/proposal-wording` serves the same reader, on the parent's wording or an earlier adopted text. Public/redacted snapshot and edition cache entries are scoped by origin, resource, engine and format versions, visibility and data revision (§7). Redact using the visibility read with the data. Recheck current visibility before honoring an ETag or edge hit; an anonymous build that sees a switch to private fails closed. |
| Member browser → local storage/export/link | The editor keeps unsaved wording, the proposal title and justification typed with it, and which passages an edit removed, in localStorage under a document/revision/quote key in the shared browser profile, owned by the person signed in when that editor opened, even for a passage added after the session lapsed; an editor opened with no session reads and stores nothing, even once someone signs in, and says that the wording is not saved. Activity marks are kept per account and set, under the hash of the account's fingerprint, or as `public` when no listed session is found, a failed lookup included, which is decided only once the page's first session answer is in. Known gaps: a visit is marked `public`, though someone may be at the screen under a name, after a lapsed sign-in, after a failed first lookup, for a person not on the list, and in a sibling tab after a sign-out. At sign-out only these stay, or answered lines and old news would come back, a withdrawal since would never be told and the list of what was updated would be wrong: per proposal, the ids of comments pressed Done on, the suggestion ids, event ids and the literal `filed` mark pressed Done or Leave it on, the event ids of withdrawals and of assignments already told, and what the proposal looked like at the last look (`visit`: its revision number, status id, and how many comments it had and how many were withdrawn); for adopted text, idea ids with the time of the mention pressed Done on; and the highest proposal number at the first visit to the set (`newest`, which does not move afterwards). No names or wording. Someone reading the device's storage can still tell which ideas and suggestions that account wrote (`filed` says its idea became that proposal, and a declined suggestion's id in these marks says it made it), even in a set that redacts authors, and the hashed owner does not hide who used the browser. Another account on the browser reads only its own. Comment drafts, with the words they quote, stay in memory and in this tab's sessionStorage (`librecanon:comment-drafts`, keyed by account, set and proposal, or as the one open comment on adopted text with its random id; with no account known nothing is stored or restored), so a reload keeps them (not a reply, whose target the stored text would lose, and not an unconfirmed send, which waits for the record check); sign-out and closing the tab clear them. Sign-in return routes use sessionStorage, and the return stash may hold the selected quote and document (#9); sign out clears it with the drafts in the current and other open tabs (#21, #59), and a tab that was not running then (discarded, or away on another site) clears them when it next starts, by comparing the sign-out marker (`librecanon:sign-out`, a random value in localStorage) with the last one it cleared for (`librecanon/sign-out-seen` in its sessionStorage). A set-level passage or suggestion refusal clears that account’s saved suggestion drafts, suggestion activity markers and idea mentions for that set. The markers are those seen and, on a real refusal only (a 403, a 404 for one thread, or a read refused while the same session is still found), those pressed Done or Leave it: a sign-in that has only run out (401 or a redirect with no session found) keeps those. Shared links can disclose ruleset and proposal identifiers and illustrative blank choices; opening one still requires the destination’s read authority. Exports can contain the readable record. Keep credentials out of all three surfaces. Removal cannot retract a saved copy. A refused private read clears this storage only after asking `/api/session` who is signed in, and never when it names someone else; a missing one (`404`) waits for any check in flight (§8 Sign-in). The Text screen shows a proposal's comments from the held snapshot only (the same projection Proposal reads, so `redacted` and `private` apply unchanged; no new endpoint or storage); the Text URL may carry a proposal id (`note=`), never text or names. A meeting (§5) is kept in localStorage as `librecanon/meeting/<activityOwner>/<set>`: the proposal numbers on its agenda, the current one, and the event ids it began at, last recorded and ended at, with no names or wording; dismissing its list removes it. Sign-out leaves it, so a chair who signs out at a recess finds the meeting and its list on signing in again; it holds no name or wording, and another account on the browser is never shown it, and it changes nothing about who may record a decision. Wording being typed on Text is one of these local drafts: nothing is sent until **Propose**, **Save** or **Record as agreed wording**, another account on the browser is never shown it, and sign-out clears it. A person Access verifies but the list does not hold is given their own activity owner with the refusal (§10) and nothing else: no name, role, right or record. The browser uses it only to list the unsent wording kept under that owner, for copying, and to clear it on their sign-out; another address signing in on the same browser is given its own owner and is shown none of it. A new proposal's draft also holds its filing key, a random identifier (§7) stored only until the send is answered, which names nobody outside that writer's own lookup. It is sent only under its own writer's session (the write names that activity owner, which the Worker checks); once the text it was typed on has changed, or its proposal can no longer be changed, Text shows it back to that writer only, read-only. **Propose** publishes the wording, title and reason at once to everyone who can read the set, under the author's name; withdrawing takes it out of the text but not out of the record. |
| Operator/admin → configuration/import/restore | Administrative authority is distinct from committee rights. The exceptions are the date of the adopting meeting, which a chair may change (below), and the founding grant (§10): the grant imports one set that does not exist, then replaces or seeds that set only while its holder chairs it, it has no filed proposal and no admin has changed it (an admin's change, or losing the chair, ends the grant for good), re-asserted inside each batch, and must never reach another set or any instance-wide setting. Configuration can change identity trust and readers; imports and restores replace adopted text and history. Treat all three as privileged changes, not harmless styling. Opening the instance's visibility needs an explicit confirmation (`confirmOpen`), whether by the settings endpoint or by a restore; a free-text setting reaches the page only as a validated field (an accent as `#rrggbb`, a logo as a path on this origin) by every route into D1 (settings, restore, and the snapshot's own check); and the snapshot serves `organization` and `branding` only when they pass that validator. Committee settings (#24) change only the cycle, convention and `committee_rules` fields of a set's config, through the shared validator with a stale-read `409`; they are admin only, except that the set's chair may change `convention.date` and nothing else (role re-asserted inside the batch; New term may later record that date as when a carried proposal first passed, and shows it to the admin first); a config-only import keeps the stored document texts and the chair's report order. A New term document import (`import-document`, admin only, #15) replaces one adopted text only when the stored one is still the text the admin saw (`expectedSha`, re-checked inside the transaction). Closing the cycle (`new-term`, admin only) is one transaction bound to the `data_version` its list was read at: it closes every open filed proposal, creates the carried ones and changes the cycle, and writes nothing if anything changed since; it never changes an adopted text or a recorded decision. |
| Clipboard → rule-text field | Pasted rule text is read as `text/plain` only; pasted HTML is never read, and invisible format and text-direction characters are removed before it reaches the wording (§9 Paste). The fields are plain textareas, and `Markdown.svelte` stays the only renderer (zero `{@html}`). The Worker also refuses text-direction overrides, isolates, tag characters and half of a surrogate pair in wording and documents on every write route (proposals, comments, rationale, seed, import, restore), so a client that skips the paste step cannot store them. |
| Worker → review endpoint configured in Cloudflare (#70) | Off by default. An admin turns it on only after confirming the endpoint's host by name; a `private` instance also warns that its unpublished work leaves Cloudflare. The confirmed host is stored, and if `REVIEW_BASE_URL` later names another host, every review is refused until an admin confirms again. The call is made from the Worker (`connect-src 'self'` is unchanged). The address is an `https:` base with no userinfo, query or fragment, and the Worker posts to `<base>/chat/completions` with Bearer auth, `redirect: "manual"` (a redirect is an error, so the key never follows it), a timeout, unread stream cancellation on non-2xx responses, and a 1 MB streamed reply byte cap on 2xx. The prompt holds proposal ids, titles, structural relationships (parent id, declared alternatives, adoption condition), sections, blanks, changes and base/adopted text, and never the record's identity fields (proposer, editor, commenter or recorder names, fingerprints), comments, passage ideas, wording suggestions or status-event notes. A name someone typed into the proposal's own text or sections is part of that text and is sent with it. The key is a Worker secret: no `/api/*` read, archive, log line or error returns it (reads say only whether review is configured, and the host). The reply is stored as text, rendered only by `Markdown.svelte`, and never parsed into an action, a tool call or a status. Errors shown to people come from a fixed list (with the HTTP status on the admin connection test at most). A review never writes proposal data, never bumps `data_version`, never locks `writeRecovery` in the browser and never blocks a save. |
| Member's AI client → Access → Worker (`POST /mcp`; planned) | Under the instance's Access application on every visibility, never an open path. Setup registers a fixed list of AI-client redirect addresses, never a wildcard: a verified Access token for a person on the members list, looked up on every request, even where the site is `public`. A browser request from another origin is refused before the token is read. Tools are a fixed list written in the engine; none posts, changes a status, or does chair or admin work. Read tools answer only from the snapshot the caller's own `GET /api/snapshot` would return, never from tables. Read tools count against a per-person limit. Prepare tools accept listed keys and strings within the existing size limits, refuse a base or revision that is no longer current, count against the per-person write limit, and store one row per member per target in `prepared_drafts`, keyed by fingerprint: only its owner's browser lists, loads or discards it; it is in no snapshot, archive or log; a restore empties it; unclaimed rows are swept. Loading asks before replacing unsent local wording, fills the member's local draft, shows the wording as a redline against the current text before the send action can be reached, and sends nothing; the send is the ordinary write with every existing check (role, base, lock, `expectedRev`). Model output is data: it is stored as text and never parsed into an operation. The Worker calls nothing on the assistant's behalf, and no secret or other member's fingerprint appears in a tool result or error (errors come from a fixed list). |
| Updater → release host, Cloudflare API, site (#140) | Reads only `release.json` and the files it lists from the engine's release downloads, over HTTPS, and acts only on a release that parses, is higher than the running engine, has waited (counted from the updater's own first sight of that exact list), and whose every file matches its SHA-256. Applies only database steps in the additive forms (create a table or an index, add a column, insert or update rows), each in one transaction with its `schema_steps` row. Deploys through the Cloudflare API with `CF_DEPLOY_TOKEN`, asks `GET /api/health` before and after, and goes back to the previous version when the new one does not answer. It replaces itself only with a higher version than its own, and, outside the run that deploys a release, only from a list that has waited. Records its state in KV and one `update_status` row; its own code writes no member, proposal or secret (a release's database step can insert or update rows in any table, Tampering below), and it never logs or stores a credential. Its credential never reaches the site Worker, the browser, an archive or a log. |
| Cloudflare → archive/recovery | D1, backups and published files remain mutable by privileged operators. Retain independent archives and required decision inputs; document secret custody, expiry, revocation and handover (§11). |

The Worker is a shared-credential boundary: it can do more than any one member may.
Revalidate authority and the target revision for each state-changing operation; a stale tab,
concurrent update or changed base must not turn an authorized operation into another one.
The browser contract (§7) distinguishes an uncertain submission from a confirmed save followed
by a failed refresh. Recovery reads the record. Overlapping reads within the instance must
never replace a displayed revision with an older one. Selection belongs to the ruleset in the
route (§8); a URL or remembered selection conveys no write authority.
In particular, fold targets an eligible amendment's parent proposal, **never adopted text**.

Formal consideration and substantive decisions bind `bound_rev` plus blank data
(§5). Author edits, restoration, ordinary status changes, rebases and folds must preserve those
locks and earlier decisions; the chair's agreed wording (`/api/proposal/<n>/agree`) is the one path that replaces the wording under
consideration by the chair's choice (folding an adopted amendment also moves the current revision), and it keeps the earlier revision and its history; a vote never silently transfers to different wording. Publishing
freezes the actual inputs and illustrative choices (§18), not whatever live proposals contain later.
`expectedRev` concurrency guards (§7) make a stale writer lose loudly (`409`) instead of
overwriting.

### Personal data and lifecycle

Roster email addresses pass through the email provider, Access and Worker memory (for the request only, in a tidy, in the `unmatched` check and in `reveal`, which returns one row's address to the chair or admin allowed to re-address it, §10). Store only keyed fingerprints for roster identity in D1 and archives, and keep roster emails out of application logs. Free prose and imported documents can themselves contain an email address. `librecanon setup` turns on Cloudflare's Workers Logs for the site Worker and the updater. The application's own log lines hold only fixed text, a route label and an error's class name (the updater also logs its outcome and a Cloudflare or D1 error message); what Cloudflare records about each request beside them, and for how long, is the provider's and has not been inspected. Cloudflare operational logs, backups and retention are
separate provider/operator surfaces to inspect.
The roster's keyed fingerprints are stable **pseudonyms, not anonymization**: they link records
even without the key; key compromise enables testing guessed emails. Names, membership, named
votes and authored prose can reveal political association and opinions.

The permanent-record notice, optional tally-only recording and limited deletion promises in §10
apply across snapshots, editions, archives and browser copies. `redacted` is only
structured-identity stripping, including roll calls and any newly added identity fields; free prose,
links and contextual clues can still identify people. That includes a name typed by hand after `@` in a public comment (only the picker
withholds names there, §9). A withdrawn comment's text is not served there or on a public instance (§9); copies made before keep it. Audit every output's projection rather than
assuming a private instance makes a public export safe. Removal stops future authorized access within
the documented bounds; it cannot retract downloaded records or previously public data.

With the assistant connection (planned), a member's AI vendor receives what that member can read, names included, under terms the
organization did not choose. Held wording is stored against the member's fingerprint only and is deleted when loaded, discarded or swept.

### Development and future audit use

- For a change to identity, roles, write targets, decision state, rendering, data fields,
  publication, visibility, storage, dependencies, deployment or recovery, identify the affected
  boundary above and preserve its invariant. Update this section with intentional design changes
  in the same change; do not leave the durable decision only in a chat or dated audit.
- Verify the changed boundary's refusal and success paths at its enforcement point, including
  the applicable unauthorized, cross-set, stale/concurrent and partial-failure cases. Reuse
  existing checks; a hidden UI action is not evidence that a direct request is refused.
- An audit starts from this contract and the actual deployed revision, then traces each relevant
  boundary through code, Worker routes, D1 schema and instance settings. Distinguish specified, implemented,
  tested and deployed controls; retain evidence and unknowns rather than inheriting old verdicts.
  Include alternate hostnames, static downloads, publication outputs and direct console access.
- Keep dated findings, severity, remediation and verification status separate. An accepted risk
  applies only while its stated conditions hold; changes to operators, account
  contents, visibility or credential scope require renewed review, not automatic
  acceptance. A future audit may challenge those conditions without reopening settled product
  choices merely because a stronger design exists.

### Spoofing

- A member's identity is their Cloudflare Access sign-in, validated on protected API requests (§10). The Worker checks the RS256 signature with the configured Access issuer’s keys, expected issuer and application audience, expiry, the not-before window when supplied, and an email claim. Whoever controls a member's mailbox can sign in as them: the sign-in is an emailed code, or an optional
  passkey. A passkey speeds sign-in and does not raise its floor, because the code still works for the same address. The Worker is unchanged by it
  (the token and its email claim are what it checks; a passkey sign-in carries no identity-provider groups, so policies stay email rules).
- A name on a record is the name assigned in the D1 members table, attested by the Worker from
  the verified sign-in at write time; there is no markup a member can forge because there is no
  markup in the trust path at all (§10). Key people by fingerprint, not name: names are not unique
  and the chair may rename a member.
- A status record counts only when the Worker checked the recorder's role for the set at write
  time (§5).

### Tampering

- No ordinary member holds a credential beyond their Access session. The Worker checks the caller's role for the set, writes
  only where §10 allows, and never forwards an arbitrary request. It changes adopted documents
  only through an admin's import (`import-set`, or `import-document` at New term), removes a set only through an admin's
  `delete-set` (§12), and replaces instance state only through a validated admin restore.
- **Who can still change data directly:** whoever controls the Cloudflare account (dashboard,
  API tokens, `wrangler`) can read and write D1 and deploy Worker code. D1 keeps no
  member-visible history of its own. Normal proposal and status writes append revision and
  event rows. Independent archives (§11) preserve a copy outside those operators’ control
  when held by a separate custodian.
- **Deploy credentials reach the Worker itself.** Whoever can deploy the site Worker (via
  `wrangler deploy` or `.github/workflows/deploy.yml`, which CI calls for the dev instance after a
  `main` push passes its checks, using `CLOUDFLARE_API_TOKEN`, a secret of the `sandbox` deployment environment that only `main` may use) can run any code as it, and that code can read every Worker secret: the
  fingerprint key and the Access-policies token. Cloudflare's token permissions document no per-Worker scope, so the
  account holds only this instance. Give `CLOUDFLARE_API_TOKEN` an expiry (≤ 1 year), install from the lockfile (`npm ci`), and keep Cloudflare and
  GitHub write access restricted to the operators; committee people never get it. The admin's
  configuration change cannot alter secrets, and no API operation selects executable code.
- **The setup token (#140; §15 Instance setup).** The one token made by hand holds *Account API Tokens Write* so setup can mint the
  worker token and the updater token, which means it can mint a token with any permission: it is in effect account administration. It
  must be made with a one-day expiry and deleted when setup has finished (setup's last line says so, and `check` warns while an active
  `librecanon-<org>-setup` token exists). A minted token's value goes straight into a Worker secret and is never printed, logged or written
  to disk; the hand-made token is read from the environment and never put on a command line.
  The command is the npm package `librecanon`: whoever can publish a version of that package (§15, Release checklist) runs code on the
  operator's machine with this token in its environment. `SETUP.md` therefore gives the command with a version,
  `npx librecanon@<version> setup`, taken from the engine's releases page: a published version cannot be changed, and without one
  `npx` runs whatever was published last. Nothing enforces this, and it does not help if the chosen version is itself bad.
- **The updater and its credential (#140; §15 Engine updates).** Every instance holds a second credential,
  `CF_DEPLOY_TOKEN` (an account token with the one permission *Workers Admin*, no expiry, minted by setup), as a secret of the updater Worker alone;
  the site Worker never holds it. It can change any Worker in the account, so it is as strong as `CLOUDFLARE_API_TOKEN` above and the
  account is used for nothing else; it holds no D1 permission of its own (the updater has its own D1 binding for database steps), but because it can deploy any code with any binding it reaches every database in the account through a Worker. The updater has no
  public address, no `workers.dev` route and no preview URL: it runs on a daily schedule and calls its own entrypoint, which answers only Workers of the same account that bind it, and whoever can do that already holds deploy rights. Whoever can publish a release in the engine repository can ship any Worker code to every instance that updates itself;
  the waiting period is the only control (7 days, 14 with a database step, 48 hours for a release marked as a security fix), so
  publishing authority is as sensitive as the credential it reaches. That authority belongs to every owner of the engine
  repository's GitHub organization, not only to the maintainer who releases: an owner sits above the `release` environment's required
  reviewer and the tag rules, so an owner kept for continuity, who does not maintain the engine, holds it too (accepted 2026-12-12).
  Every owner account must use two-factor authentication; a signature from a key held off GitHub (#141) would take those accounts
  out of this trust. During the wait the publisher can withdraw the release (delete it
  or mark it a pre-release); after it, a bad release is caught only by the health check and the rollback, which see a Worker that fails
  to answer, not one that answers wrongly. The updater never trusts a date in a release; it counts the wait from its own first sight.
  A file whose SHA-256 differs from the list is refused; the hash proves only that the download was not altered on the way. Nothing
  checks a signature or the release's build attestation before installing, in the updater or in `librecanon setup`: the attestation is
  there for a person to check (#141). The release says of itself whether it is a security fix, so its publisher chooses the 48-hour wait,
  and a new instance installs the current release at once. Database
  steps are limited to five forms (create a table, create an index, add a column, insert rows, update rows) and refused otherwise by the
  updater itself, a guard against mistakes: a step can still add or change rows in any table, the roster included. A release can add a
  binding of any type under a name the Worker does not have yet (the release build declares only assets and variables, §15, but the updater
  does not refuse another type); it cannot change or remove one the instance holds. An update never reads or writes a
  secret value: bindings, secrets included, are inherited by the new version, and nothing the updater logs or records holds a token,
  an upload session or an address.
- A chair can add or remove members of their own set and record decisions; status history records decisions. The membership tables describe current authority. The schema has no membership-change history.
- Editions freeze their inputs at publish time (§18); normal app operations never rewrite one.
  This is not immutability against privileged operators. Independently retained copies provide
  a record the system cannot subsequently alter.

### Repudiation

- Removing a person from the roster never removes their minority-report signatures, so a removal cannot defeat a filed report (§5).
- Writes leave D1 records, but D1 is not an append-only independent audit log:
  privileged operators can alter it. Attribution
  rests on the Worker having checked the role and written the attested name at the time, plus the
  append-only revision and status-event log. Editor-name fields are claims; a name does not prove human intent.
- An admin's delete-set (§12) or restore (§7) removes records, including a set's revisions, comments, status events and minority-report
  signatures; the app's "permanent" wording describes what members and chairs can do, not an admin. A backup downloaded beforehand is the
  only copy.
- Looking up a person's address (`reveal`) and changing it (`re-address`, §10) write no record of who did it or when, and the person is
  not told; the same is true of every other membership change (Tampering). The updater keeps only its latest outcome (`update_status` and
  its KV state), not a history of what it installed.

### Information disclosure

- A wording suggestion's id and author stay committee-only when the chair records it as agreed: the `agree` event, snapshot, editions and interim report name the recorder, never the suggestion or its author.
- Member rankings (`rankings`) are keyed by set and fingerprint. Only current set roles and admins read names and rankings. Rankings stay out of snapshots, editions, logs and archives. Restore clears all rows. New term, roster clearing and set deletion clear the set. Losing voting rights clears that member’s ranking in the set.
- Which item the chair's meeting is on (`meeting_now`, §5 Members' line) crosses from the chair's browser to the set's committee and admins only, verified and role-checked on every read, on every visibility; the public learns neither the item nor that a meeting is on. It holds a proposal id and a time, no name.
- A report rationale supplied after the vote (#65) stays committee-only until the chair accepts it, and its submitter stays committee-only after: the snapshot, interim report and ordinary downloads carry only the accepted text the Report uses, editions the text accepted when they were published, each with the acceptor's name and time only (`redacted` hides the name). Pending and superseded text and every submitter are read through `GET /api/report-rationales` (a current role in the set, every visibility, `private, no-store`, no fingerprint) and travel only in the admin backup.
- An unfiled passage idea's wording reaches a browser only through the committee-only `GET /api/passage-ideas?doc=` read (`changes`, for a caller with a role in the set), and the idea card that draws it is local state: its id and wording are never in the Text URL, a remembered view, print, the snapshot, editions or exports (§9, #119 S8). Filing an idea is the author's or the chair's; the Worker re-checks the role, the revision and the visibility at the write.
- Naming someone with `@` (§9, #181) is text in the comment and nothing else: no address, id, notification or server-side mark is stored. For a comment on adopted text the Worker works out, from committee-only bodies, whether one by someone else names the caller, and the `GET /api/passage-ideas?doc=` read carries the time and the writer's name (`mentionedAt`, `mentionedBy`) and the thread's selected words (`quote`), never a comment's body; the same current-role check covers it on every visibility. That read also marks, to its writer alone, an idea someone else filed (`filedForYou`, worked out from the revisions' fingerprints), so it holds on `redacted` and after a rename, and names nobody. For a comment on a proposal the browser works it out from the snapshot it already holds. Accepted limits: a mention matches the name as it is on the list now, so two people with one name are both named and a rename loses earlier mentions; and on `redacted`, where the snapshot hides who wrote a comment, a person's own comment naming themselves can show as waiting in another browser, and their answer clears a mention only in the browser they answered from (elsewhere they press Done). Two people of one name answer for each other. The lines matched by name in **Waiting for you** and **Since your last visit** (your amendment or suggestion going with a withdrawal, a withdrawal of your own proposal by someone else) are missed after a rename, shared by two people of one name, and absent on `redacted`.
- On private instances, operators must cover the static site with Access. The Worker
  independently gates snapshot, version and edition reads on a verified identity and current
  D1 membership. The filed-wording comparison read uses the same visibility gate and serves only
  formal revisions; its `revisions=1` form lists them (number, date, editor) from filing on and never an earlier one, and on `redacted` names no editor.
  `behind.written` of a top-level proposal carries only its current filed wording and the adopted text it was written on, never a revision from before filing. The suggestion activity read additionally requires a current role in the set
  and answers `private, no-store`. Its rows say whether a suggestion is the reader's own (`mine`), how it stands and whether it was put to the
  committee (`offered`); the suggester's name (`author`) goes only to whoever reviews that proposal. On the reader's own declined suggestion, not
  yet offered, it also carries what they suggested (`words`: the place, the words there and the replacement), so their page can tell whether it has
  been typed in since (§9). The record read says whether the reader proposed
  the item (`proposer`: `self`, `other`, or null when the chair answers for it: no signed-in author, or one who is not a member or the chair), never whose fingerprint it is (#181).
  Accepted limit: on `redacted`, someone with a role who knows that one person has just left the committee can infer from the change to null that the item is theirs.
- A suggester's name reaches the public only as an amendment's or proposal's origin, “Suggested by” and the name. The Worker writes none on
  `redacted`, checked again inside the write, and redaction drops every origin that begins that way, for rows written before the instance was
  redacted. Accepted limit: an imported origin that begins with the same words is dropped too, the safe side. Static assets must contain no committee records.
  The Worker refuses `/data/*` fixture requests. Review every serving hostname (§15).
- Earlier committee working text remains in the repository's Git history, which the operator
  accepted on 2026-12-08 as not sensitive (§15). Worker access checks cannot protect Git history,
  build artifacts or copies already downloaded. Before public release, verify the release
  artifacts as required by §15; credentials, tokens, the fingerprint key and raw member
  addresses must never appear in history. Only a tested `main` push can deploy the sandbox; no workflow deploys anything
  else, and an organization's instance is deployed from its own account, never by the engine repository.
- Public and redacted visibility open the snapshot, version and edition read routes.
  Session, writes, roster administration and full export retain their own gates. Redaction
  projects allowed fields server-side for both snapshots and editions; documents and prose
  may still identify people. Public attribution does not publish the D1 membership tables.
- **The admin export (§7) is the one output that ignores visibility**: it holds every table whole,
  including names, rolls, comments and unpublished work, even on a `redacted` instance, so it is admin
  only, `private, no-store`, and carries roster fingerprints; user-authored data may include emails. A saved copy cannot be revoked
  (§10). A restore is a privileged change of identity trust: it replaces `members`, roles and admin flags
  with the archive's, which is why it refuses an archive that leaves its caller without admin.
- **The roster read (built in #22)** is a new disclosure surface: names,
  roles and admin flags of one set, to that set's chair or an admin (an admin may also read the whole list, and alone sees which rows hold an unused founding grant), by a member id that is
  not the fingerprint, uncached and outside the snapshot, closed to anonymous readers on every visibility. Loosened 2026-12-09 (operator):
  a signed-in person holding a role in the set reads its names and roles only, even on a `redacted` instance, where the committee knowing
  its own members is not the disclosure `redacted` guards against (outsiders); still no id, admin flag or grant, nothing for a person
  with no role in that set, never in the snapshot, editions, downloads or reports, and authority is re-read in the same batch as the list. For a
  designated recorder (planned, #64), expose only the set-scoped seat and member choices needed to
  transcribe the roll. Recheck the grant on read and write. Keep administrative roster fields
  private and redact structured sponsor, voter and substitute identities in published records.
- **Drafts on a shared device.** Explicit sign-out clears unsaved wording (not a kept meeting, which holds no wording: see the local storage row above) from the browser and open sibling tabs
  (#21, #59), and from a tab that was not running at the time when it next starts. Editor wording in localStorage survives confirmed expiry, a temporary connection failure, and
  closing and reopening the browser, so it can be recovered after signing in again (#74). Anyone with access
  to the same browser profile can inspect wording left there. Sign out before leaving a shared device.
  A set-level passage or suggestion refusal clears the affected account’s suggestion drafts and suggestion activity
  markers for that set. Public activity and other sets are retained. The Done and Leave it marks go only on a real
  refusal (a 403, or a read refused while the same session is still found), never because the sign-in ran out.
- Worker secrets (the fingerprint key, the Access-policies token) are never in git,
  never logged and never sent to the browser.
- Errors shown to people never include raw Cloudflare or provider output.
- Sign-in routes (§10) accept GET and HEAD, verify Access, and return private, uncached
  responses. They expose the caller’s own identity or session, or a fixed redirect to
  `/`. Session additionally requires current membership. These reads have no per-person
  write limit or Fetch Metadata gate. Session looks up the member and roles in one D1 batch.
- Browser API fetches use manual redirect handling (#73, #74). An opaque redirect from Access to sign-in counts as
  a confirmed refusal. A snapshot refusal drops the held record and shows that access ended;
  with no record held yet, it discards any read still in flight. A refused version check before
  Save sends nothing and reads the record. An opaque redirect on the write itself is a signed-out refusal.
  A connection failure after sending a write leaves its result uncertain and requires checking the record before retrying.
  The browser still follows redirects on top-level navigation for sign-in and sign-out.
- **Separate motion recovery (#46).** The owner’s local draft holds the filing key and a hash of
  any request awaiting confirmation. The browser checkpoints those before sending. A private,
  uncached `GET /api/filing?set=…` takes the filing key and activity owner in headers, verifies
  Access, and checks the current set role and author in the same query. It returns the original
  ID, number and request hash to that author. A missing receipt allows explicit retry of the
  same request after the record check. Keep unfiled drafts through refusal and expiry. Explicit
  sign-out clears the group with other drafts for that owner.
- Access's login page does not reveal whether an address is on the list (it says a code was sent
  either way), which protects a private committee's membership and can confuse a person who is
  not listed; the onboarding text says so.
- **Machine review (#70)** discloses committee text to the provider by design. Once it is on, every review sends that text out
  of Cloudflare under the provider's retention terms. Removal, redaction and visibility cannot retract what was sent. The admin's
  confirmation names the host and says the service's own terms decide what it keeps; on a `private` instance it also says that
  unpublished work will leave Cloudflare. A `private` instance may then use automatic mode like any other (§9).
  - *What is reviewed:* only open, filed proposals (`state = 'open'` and `number` set, amendments included). Unfiled `~` drafts, withdrawn, folded and cycle-closed items are never sent.
  - *Who reads reviews:* anyone with a role in the set (chair, member, alternate, nonvoting) or an instance admin, `private, no-store`, on every visibility (`GET /api/review`, a read route not counted against `WRITE_LIMIT`; `GET /api/admin/review` is the admin settings read). Browser review calls use `redirect: "manual"` (#74).
  - *Reviews are never published.* They stay out of the snapshot, editions, the interim report, downloads and the admin archive, so `redacted` has nothing to strip.
  - *Restore:* it deletes every review and per-person usage counter, and leaves the review settings as they are (unless the restore closes an open instance to `private`, which turns review off and clears `confirmed_host`). Those settings belong to the deployment, like the endpoint secret, and are not in the archive either.
  - *Personal data:* the per-person counter keys a fingerprint to an hour's count, a pseudonym like every other `*_fingerprint` column.

### Denial of service

- A public/redacted cache hit or successful conditional read costs one settings-row lookup.
  A successful private conditional read adds identity verification and a current membership
  lookup. Cache misses and unconditional or changed private snapshot reads cost one stored-body
  row while it is current (§7), and otherwise assemble the full snapshot. Measure assembly, payload and refresh cost (§15).
- An unfiled idea's wording is held to the adopted text plus 100,000 bytes per document, and each person to 20 open ideas per
  document (§9), because the document's idea list returns that wording whole.
  The total still grows with the number of members.
- Write routes enforce method, allowed fields and route-specific body limits. The optional
  `WRITE_LIMIT` binding applies per fingerprint to writes and admin export, except an admin's repeated backup-transfer steps (§7), each bounded in size and queries; the roster read (`GET /api/members`, #22) is a read and is not counted. Exhaustion
  gives 429; limiter failure gives 503. The site Worker that `librecanon setup` creates binds it
  (20 writes a minute per fingerprint, and as many again for the meeting's item) and `librecanon check` reports it; the engine's own `app/wrangler.toml` (local development)
  does not. Where it is absent, request-size and authorization checks still apply, but there is no
  application per-person rate limit: the release owner records that exposure and the accepted control (SETUP.md handover). Reads consume a separate workload.
- The decision-history view (§5) shows “Exact wording not recorded” when the decision has no
  bound revision and “Exact wording unavailable” when the bound wording cannot be reconstructed.
  A snapshot assembly failure returns an unavailable
  response. Validate configuration and imports before committing their changes.
- **Machine review (#70)** spends the provider account's money and the Worker's time. Bounds:
  - one review in flight per proposal, where a run past its deadline stops blocking and reads back as a timed-out failure so the UI never stays stuck;
  - one instance-wide hourly pool and a per-person hourly cap, both set by the admin, which every review counts against (the admin's `review-test` is not counted: it sends a one-line prompt and, like a review, no token limit, since providers name that setting differently and some refuse the other name; it uses a 15 s timeout, and is rate-limited only where the `WRITE_LIMIT` binding exists);
  - a fixed handful of D1 queries per review (Workers Free allows 50 per request), whatever the size of the set;
  - a prompt-size cap (refused, never truncated);
  - the generic `WRITE_LIMIT` on `POST` routes when that binding exists (never on `GET /api/review` or `GET /api/admin/review`).

  Members and chairs of a set may run, and re-run, a review of one proposal. The limits cap runs, not cost: the worst case is runs × the prompt cap per hour. Members together
  can use up the instance pool for the hour. A slow or failing endpoint never delays a save, because automatic reviews run after the
  response (`waitUntil`, at most 30 s, so they time out at 25 s).

### Elevation of privilege

- Placement votes and count corrections (`/api/proposal/<n>/placement`, `/correction`) are the set's chair's alone, checked before any read and re-asserted inside the write; they append rows and never change status, lock, the original event or a published edition. `redacted` strips their recorders and roll calls everywhere (snapshot, editions, interim record); counts, questions, reasons and sources stay.
- Accepting or dismissing a wording suggestion is the proposal author's alone, matched by fingerprint. Only where a proposal has no author fingerprint (an import), or its author is no longer a member or the chair, may the set's chair do it; the chair's role and the author's absence are checked before the write and again inside it, and no other member, alternate, other set's chair or admin may. Accepting appends an `edit` revision naming the chair, or the author. Restore checks that its editor and time match the suggestion's review, not that the editor is the author: the author may have left since, or returned.
- `/api/proposal/<n>/agree` is the only path that lets a chair write wording of their own choosing into another member's item (a rebase or a fold appends only what the engine computes). Only the set's chair can record agreed wording, including on their own item. Authorship or instance-admin status alone grants no authority. The write is bound to the confirmed revision (`expectedRev`), preserves the replaced wording, and neither decides the item nor creates an amendment.
- For protected mutations the Worker checks current D1 authority for the operation and target set;
  nothing in the browser decides a permission. A chair cannot assign a chair or an admin;
  an instance admin has no committee rights without a role in that set (§10).
- A minority-report signature and declaration are the caller's own: `declare`, `sign` and `unsign` take no name or id, so no one can
  add or remove another person's individual signature (the signer and declarer are the verified fingerprint, the name the roster's).
  Undeclare checks the declaration again in the batch. For the declarer it checks that no one else has signed, and for the author
  withdrawing someone else's declaration it checks that the proposer fingerprint still matches the caller (§5). The chair has
  no special power over it (RONR 51:64–71). An alternate, another set's chair and an
  admin with no role in the set are refused before anything is read, except that an alternate who signed as a member may still withdraw
  their own signature (§5). The declarer's and signers' names are structured identity
  (`redacted` replaces them); a signer's reservation is free prose and stays. The report order is the chair
  of the set's or an admin's, and only that field of the config changes (§5, §15). Both re-assert the caller's role inside the batch.
- The Worker requires a JSON POST and a same-origin `Origin` for writes and the admin archive download.
  A supplied `Sec-Fetch-Site` must be `same-origin` or `none`. The Worker checks the method and origin
  before Access and D1 membership checks. The admin flag (or, on `import-set` and `seed`, a founding grant, §10) is checked before the body on admin routes, except
  `committee-settings`, whose handler checks for an admin or that set's chair before it reads anything about the set.
  Set and proposal authorization follows body validation on routes that take those targets in JSON.
- The renderer is the boundary against script injection: untrusted Markdown must not execute
  script, which could act as the signed-in member through `/api/*`.
  - One Markdown component owns the no-raw-HTML rule: no `{@html}`; `html` nodes render as
    escaped text, unknown nodes render children only.
  - `href` allowlist: `http(s)` (new tab, `rel="noopener noreferrer"`) and relative or hash
    links only; anything else (`javascript:`, `data:`, `vbscript:`) renders as text with no
    `href` (`core/markdown.ts` `isSafeHref`). A bare `https://` address in prose is drawn as a link to itself through the same
    `isSafeHref`; code, HTML and written links are left as they are. It is left as plain text when Markdown split it, or it holds a
    user name before the host or a hidden character. Markdown nested past 100 levels is drawn as plain text.
    The Worker refuses (400) a member's text, and adopted text, over the nesting limit of §10, since thousands of nested
    markers cost the parser seconds. The parser is also quadratic in the marks of a paragraph and in the number of blocks:
    the renderer does not parse a text over the nesting limit, with more than 1,000 `*`, `_` or `[` characters in one
    paragraph, or with more than 2,000 lines and container markers, and draws it as plain text (those two limits are not
    refused on save). A text that fails to draw also shows as plain text without taking the screen with it.
  - The CSP of §10 ships with the app and is asserted in the rendering Playwright spec.
- No page, on this or any other origin, may frame the app, so a signed-in member cannot be tricked into clicking a hidden
  write (§10: `frame-ancestors 'none'` and `X-Frame-Options: DENY` on static and Worker responses alike, asserted in
  `worker/index.test.ts` and the backend e2e).

### Accepted risks and decisions (2026-11-11; D1 update 2026-11-15)

- **A server and a database, after all.** The founding rule "no backend, no server" became "no
  database; one write-brokering Worker" (§10), and is now "one Worker plus one D1 database",
  for real identity, roles, atomic writes and instant reads. The Worker is security-critical
  code, and whoever controls the Cloudflare account controls every write and every record:
  keep portable Admin exports outside Cloudflare (§11).
- **One model.** The shared-passphrase mode was removed. An affiliate that wants every member
  editing must use Cloudflare. A hosted option, where one trusted body runs instances for
  affiliates that ask, is a possible later "easy mode" and is not designed.
- **No reconciliation, no certification** (§19). One person, not two, changes the adopted text in
  the instance, and floor changes are not traced in the tool.
- **A member's AI client is outside the boundary** (decided 2026-12-09; planned feature). What a connected assistant does with what the
  member can read, at its vendor or through its other connectors, is not controlled here, any more than a member pasting text into
  one. Instructions hidden in member-written text cannot be filtered out; they are contained by the rule that the assistant never posts.
  Sent wording carries no mark saying an assistant drafted it: the member who sends it is its author and answers for it, and a mark
  could not be made honest while a member can paste.
- **The next committee reads the last one's working record** (decided 2026-11-30, TP-02). After a new term, anyone with a
  current role in the set reads the earlier cycle's unfiled ideas, pre-filing revisions, committee-only replies, wording
  suggestions and pending or superseded report rationales, exactly as a role holder did before: these reads follow the
  current role, never the cycle, so an outgoing member whose role is cleared loses them and an incoming one gains them.
  They are committee-wide records, not one author's private notes, and the next committee is expected to pick up the
  work (§17); scoping them by cycle would add a redaction boundary to four reads. The outgoing admin's archive keeps
  all of it. The help is to say so (#14).
- **The Worker holds a Cloudflare token for Access policies**, so that a chair can add and remove
  members. It reaches every Access policy in its Cloudflare account. Accepted because the account
  in use holds nothing but this project (the site and its dev instance); keep the account for
  LibreCanon alone.
- **The Cloudflare account is personal, single-owner.** The first deployment runs on the
  operator's own Cloudflare account, which breaks the succession rule of §11 for the hosting
  layer. Accepted until people exist to share the burden; then migrate to an
  organization-controlled account (no one else is added to the personal account). What moves: the
  site Worker and its secrets (the fingerprint key, the Access-policies token), the D1 database,
  the Access application and policy, and the deploy credential. The fingerprint key must move unchanged, or the members' emails are
  re-entered (§10).
- **Deploy access controls the Worker** (Tampering, above). When automated `push`-to-`main`
  deployment via `.github/workflows/deploy.yml` (`CLOUDFLARE_API_TOKEN`) is used, GitHub write
  access on that repository also reaches the Worker. Accepted because `CLOUDFLARE_API_TOKEN` is held in a
  `main`-only Deployment Environment and GitHub write access stays restricted to the operators, who can already rewrite D1; committee people never get
  it. Deploy credentials are account-wide (Cloudflare's token permissions document no per-Worker scope), so the account holds only this instance, and they expire within a year. Revisit if
  anyone who is not an operator gains write access.
- **The operator is required to protect the Cloudflare account with a phishing-resistant second factor** (passkey or hardware
  key): it controls everything, so this is the cheapest real protection here.
- **The emailed code is always a way in** (Spoofing, above): a passkey is optional and does not replace it, so a committee's sign-in is
  never stronger than its members' mailboxes. Accepted, since members are volunteers and a mandatory stronger method would cost participation.
- **Machine review steering (#70; accepted).** Proposal text is the model's input, so a proposal can
  instruct the model. It can produce a false "No problems found", or a link like any link in a proposal body. Accepted because the
  reply is labelled machine-generated advice with its model and revision, rendered escaped with the same `isSafeHref` rule, and
  never acted on. Nothing depends on a review having run or passed.
- **Whoever can publish a release reaches every instance that updates itself** (decided 2026-12-25). A committee with no technical person
  runs code the publisher chose, unread, so trust in the publisher stays. The wait before an update (§15) helps only if somebody notices a
  bad release in that time, and nobody is assigned to watch yet. Before 1.0 (#141): releases signed with a key held off GitHub, a new
  instance that also honours the wait, and no shorter wait that a release can give itself. A committee that cannot accept this removes
  the updater or runs its own fork.
- **Smaller risks accepted 2026-12-25**, each because the remedy would cost more than the harm:
  - A dependency update merged automatically reaches the operator's sandbox, which holds no real data; a release still needs approval.
  - The Worker answers `GET /api/health` without a sign-in check, with the version and, when unhealthy, which part failed (§10), because the updater has to read it.
  - A signed-in member can write a great deal. The rate limiter slows this; there is **no quota on what one person stores**, and an admin
    removes the person's role.
  - A public instance shows recorded roll calls by name; a redacted one does not.
  - Unsent words stay in the browser of a shared computer until they are sent, discarded or cleared by signing out.
  - An Admin export is not encrypted; the backup screen says so.
  - A redacted instance cannot remove a name somebody typed into ordinary text. (The note of an `assigned` event names two people, so it is dropped whole.)
- **Several sets in one instance** share readers, admins and the database, but not write access
  (§15).
