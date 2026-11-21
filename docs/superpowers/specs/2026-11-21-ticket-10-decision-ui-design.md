# Ticket #10: decision and consideration UI (design)

Issue: `LPOregon/librecanon#10`. Read the issue body and its three updates alongside this; this
document records what is still to build, the decisions taken on 2026-11-21, and the order.

## Intent

A committee has to be able to run its whole decision process in the app and leave a record a
reader can trust. Today a chair can freeze wording and record a bare status, but cannot record how
the committee decided (roll call, without objection, as amended), cannot reconsider, cannot show
the exact wording that was decided, cannot set the order the report presents proposals in, and
dissenters cannot file a minority report. A member reading a proposal cannot tell at a glance what
stage it is at or what they may do. #10 closes those gaps.

## Goals

- The Proposal page states the stage in plain words and offers each person only the next steps
  their role may record (SPEC §8 item 3, two zones).
- A decision records its manner: tally or roll call, without objection, as amended; a standing
  decision can be reconsidered by the chair.
- Any reader (signed in or not; redacted instances included) can open the exact wording a decision
  or consideration bound, even after later folds and revisions.
- Recommendation, quorum and convention-adoption guidance are shown separately, from configuration,
  with "Rule not configured" when absent.
- The chair can set report order on Proposals; Proposals shows conflict counts.
- Any dissenting committee member can declare a proposal as a minority report and others can sign.

## Non-goals

- No computed passage, quorum check, or attendance (SPEC §5 Voting and quorum guidance).
- No Report/Notice rendering of minority reports (#13, #26); this ticket stores and shows them on
  the Proposal page only.
- No drag-and-drop for report order; move up/down buttons only (accessible, small).
- No in-place wording edits (#25), no Combined rework (#23).

## Anti-goals

- Inferring an outcome from a tally, or defaulting a majority/quorum rule.
- Showing today's wording where the bound wording is unavailable ("Exact wording unavailable",
  "Exact wording not recorded" instead; SPEC §5).
- Any organization-specific text in engine code; stage words come from configured statuses.
- A new revision row for metadata (it would make bound wording look non-current).

## Constraints

From CLAUDE.md and SPEC: D1 only, Worker only; no raw HTML; token-only styling and DESIGN.md
review checklist; `core/` stays framework-neutral; `redact.ts` is an explicit allowlist and must
carry every new field; pre-release, so `schema.sql` and formats are edited in place; every write
goes through `saveWrite` and the Worker's stale-read guards; Playwright specs against the built app.

## Approaches considered

1. **One design, four plans run in order (chosen).** The Proposal aside is designed once (as the
   2026-11-19 update asks); each slice gets its own plan, verification and Opus review, and the
   operator commits after each.
2. One design, one plan: fewer handoffs, but one diff across Worker, snapshot, redaction and three
   screens is too large to review well, and one failure stalls everything.
3. Split #10 into four issues: tidier tracking, but scatters the decisions recorded in #10.

Minority-report filing, two options weighed: (a) declare an existing proposal as the minority
report for #N (chosen by the operator), or (b) a "File a minority report" button that opens the
editor for a new substitute. (a) reuses a losing alternative with its history and comments; a fresh
substitute is an ordinary proposal declared afterwards.

## Slices, in order

### Slice 1: Proposal page, two zones and the decision dialog (UI; Worker already accepts it)

**Zone 1, Stage and decision** (a card at the top of the aside):
- Stage line from lock state and configured status: draft ("Draft: the author may still revise"),
  considering ("Under consideration: the wording is frozen; propose an amendment to change it"),
  decided ("<status label> <tally or 'without objection'> · View decided wording", the link inert
  until slice 2). Generic sentences are engine text; the status label is configuration.
- Holds only lifecycle steps, each shown to whoever may record it: Mark under consideration and
  Return to drafting (chair), Record the committee's decision (for `decided` statuses) or Set
  status (ordinary statuses), Reconsider (chair, on the standing decision), Fold into #parent.
- **Record the committee's decision** sheet: status (decided statuses the role may record), date,
  note, ballot; manner as one choice of *Count* (yes/no/abstain fields), *Roll call* (chair only),
  or *Without objection* (no count; the Worker refuses a count with it); *As amended* checkbox,
  pre-ticked when an amendment was folded (the Worker's default). Guidance block above the fields:
  committee recommendation and committee quorum from `committee_rules`, each with label, detail
  and basis, or "Rule not configured". The recorder's chosen outcome is sent as chosen.
- **Roll call** lists the set's `member` and `chair` people from `GET /api/members?set=` with a
  yes/no/abstain/absent choice each; the tally shown is computed from it (core helper). *My call:*
  roll call is chair-only in the UI because that roster read is the chair's or an admin's (SPEC
  §10); a member may still record an unreserved decision with a tally. Status writes are
  unchanged. Controls follow the Worker exactly: consider, release and reconsider are the set's
  `chair` role only (an admin who is not chair does not see them); report order is chair or admin.
- **Reconsider** (chair): a sheet with a required note; sends `reconsidersEventId`. This needs the
  status event id in the snapshot: add `id` (stringified `status_events.id`) to `StatusEntry`,
  carried through `redact.ts`. Shown only on the standing decision.
- Set status stays for ordinary statuses, without the manner block.

**Zone 2, Take part and read:** Read in context (`#/<set>/combine?sel=<id>`, or Add to
combination when the set has a remembered selection), Amend, Comment, the author's Edit when
unlocked, Withdraw/Restore. The mobile action bar keeps one primary and a More menu; its order
follows the zones.

**Metadata and body:** "Revised <date>" in `.meta` when the wording has changed since creation
(my call: `revisedAt` is the `created_at` of the newest revision whose reason changed the wording,
`edit` or `fold`, not `rebase`; added to `SnapProposal` by the Worker snapshot and carried through
redaction, so slice 1 does touch the Worker's snapshot, along with the event `id` below); `condition:` line on an alternative; `origin:` under the title. History entries show
roll counts without names on the chip, the full roll in history (signed-in or open instances; the
redactor already drops names), and "without objection" / "as amended" suffixes on `StatusChip`
(DESIGN §3).

### Slice 2: exact wording

- Worker: `assembleSnapshot` adds one statement to its batch reading the `proposal_revisions`
  rows named by distinct `status_events.bound_rev` (excluding current revisions) and the
  `base_texts` they reference; each `StatusEntry` with `boundRev` and each `ConsiderationEntry`
  gets `wording` (shape in SPEC §7: `boundRev`, `baseShas`, `blanks`, `edits` as `"current" |
  Record<docId, {baseSha, edits}> | null`), and the set gets `baseTexts` (only shas not already
  current documents).
- `redact.ts`: `status()`, `consideration()`, `frozen()`, `set()` carry `wording` and `baseTexts`;
  sentinel tests.
- UI: View decided wording on each history entry with a binding opens a sheet with the redline
  against the bound base and the frozen blanks; "Exact wording not recorded" for entries with no
  `boundRev`; "Exact wording unavailable" when `edits` is null.

### Slice 3: Proposals list

- **Set report order** (chair of the set or admin): a Proposals toolbar action opening an ordering
  view of the set's open top-level proposals with move up/down, Save posts `POST /api/report-order`
  with the config it read (`409` stale handled as elsewhere). Proposals not in `report_order` list
  after it, by number. Never inferred from kind, size or id.
- **Conflict counts:** a core helper counts, per open proposal, the other open proposals whose
  pairwise merge with it is a hard conflict, and marks unselected rows that conflict with the
  current selection. Pairwise merges are O(n²); compute once per snapshot revision and selection,
  and measure against the largest fixture. *shortcut if needed:* note the limit in code and upgrade
  in #16's scale check.

### Slice 4: minority reports (operator decisions 2026-11-21, from RONR 51:64-71 as reported by
secondary sources; the book itself was not checked)

- **Where it lives (my call):** a new D1 table `minority_reports` (`set_id`, `proposal_id` primary
  key, `for_id`, declarer fingerprint and name, `created_at`) is the single home; `proposal_revisions.
  minority_report_json` goes (pre-release, edited in place) and import, seed, backup, restore and
  `tools/build_snapshot_local.py` write and read the table instead. Reason: a declaration is not a
  wording change and must not create a revision. Signatures stay in `minority_signers`.
- **Declare** (`POST /api/proposal/<n>/minority-report {action: "declare", for}`): any `member` or
  `chair` of the set; declaring signs the declarer. The target must be in the same set, not the
  proposal itself, and carry a standing decision (`decided: true`). A proposal is the minority
  report for one target at most; a target may have several. Allowed on any proposal, including
  another person's (RONR is silent; an alternative's text is often what the dissenters want, and
  its author can still withdraw it). Refused when the effective rule disallows minority reports.
- **Undeclare** (`action: "undeclare"`): the chair, or the declarer while they are the only signer.
- **When things change (operator, 2026-11-21):** if the target's decision is reconsidered, the
  declaration and signatures stay, the section notes "The decision it answered was reconsidered",
  signing stays open, and it answers whatever decision is next recorded. If the substitute is
  withdrawn or folded, new signatures stop (as today, `state = 'open'`), existing ones stay shown,
  and unsign and the chair's remove still work.
- **`for` is the target proposal's id** (SPEC §17: "a substitute for the proposal `for`"); the
  prose value in `redact.test.ts` is only a sentinel. No seed or fixture carries a minority report.
- **Imports and restores (my call):** a seed or import may declare (`minority_report: {for}`) with a
  null declarer; filed-with names are dropped, so every signature is a `minority_signers` row made
  in the app. Backup carries `minorityReports` beside `minoritySigners`.
- **Editions (my call):** publishing copies the declaration and signers into `FrozenProposal`, as
  it freezes everything else; an edition never reads the live table.
- **Flagged, not refused:** a declarer or signer whose name appears on the target's roll call as
  other than `no`. Matched by name in the browser (roll entries hold names only; a false flag is
  acceptable for a flag). A redacted snapshot drops rolls, so no flag shows there.
- **UI:** on the substitute, a "Minority report for #N" section with signers, "Needs N more
  signers" below `minSigners`, Sign / Withdraw my signature / (chair) Remove; on the target, a
  "Minority reports" list. Zone 2 holds Declare as minority report (a picker of decided proposals)
  and Sign. When not allowed, the note "Minority reports are not permitted (basis)" and no controls.
- SPEC §5, §7, §10 (role table), §17 and §20 updated in the slice.

## Tests

Per slice, unit tests for new core helpers (stage text, roll tally, guidance projection, conflict
counting, report-order list) and Worker tests for new statements and actions; red-first for the
minority-report authorization and the redaction allowlist (auth and redaction scope). Playwright as
listed in the issue's Acceptance and the 2026-11-19 update, split across the slices.

## Left to the builder

Exact component split of the aside; sheet layouts within DESIGN.md; helper names; whether the
ordering view is a sheet or an inline mode of Proposals; query shape of the wording statement.
