# Issue 59 — Find, suggest and review exact wording

**Goal.** A member can change a particular occurrence of a phrase, see the effect before saving, and find it again. A reviewer can apply it without undoing someone else’s work. [Issue #59](https://github.com/LPOregon/librecanon/issues/59) · [Committee workflow and privacy requirements](../../../SPEC.md)

**Design.** Start in the proposal or passage discussion. A highlight opens one composer on the selected wording. Manual entry opens a document outline with search. The composer shows the document, section, revision, original phrase with surrounding context, editable replacement and live redline. Save records a private suggestion. Acceptance, offering an amendment and recording agreement retain their existing roles and meanings. Implement in Svelte, TypeScript and D1 using the existing discussion, write-recovery and editor paths.

## Friction found in the current implementation

| Where | What the member experiences | Design decision |
| --- | --- | --- |
| EditPopover capture | A one- or two-character highlight is ignored. A quote and paragraph boundaries cannot distinguish identical words in the same paragraph. | Support short selections such as a vote count. Carry exact boundaries from the rendered wording. |
| PassageSuggestions composer | Changing documents clears the passage but keeps the replacement. The form initially has an empty replacement and permits Save once a passage is picked. | Begin with the selected wording. Disable unchanged saves. Make deletion deliberate. Show the new context and require review when changing a drafted target. |
| Passage picker | Headings and paragraph prefixes share one flat list. Two entries can have identical visible prefixes. | Browse by article and section or search any words in the passage. Show the matching occurrence in context. |
| Proposal discussion load | An initial read error is swallowed. A public/private revision mismatch removes the entire suggestion component, including its local form. | Give eligible members loading, retry and updating states. Keep their draft through refreshes. |
| Save and review | Confirmed Save closes the form without success text. Review, offer and chair preview use similar sheets. A revision race can make an editor callback return while its caller closes the sheet. | Identify what was saved and where. Open the destination successfully before dismissing its source. Recover in place on a race. |
| Navigation | The proposal links to the list and the idea links back to adopted text. Closing a sheet or returning to a route does not identify the exact originating phrase. | Preserve the reading position and focus. Provide a named return destination and a way to resume a draft. |

## Implementation sequence

Use slices 1–5 for authoring, slice 6 for the two-session rehearsal, then slice 7 for activity discovery. Each slice owns a failing test first. Run its focused checks before moving on. Run final checks and obtain the code review after slice 7. The interfaces below specify proposed changes.

| Slice | Main implementation entry points under app/ | Observable result before proceeding |
| --- | --- | --- |
| 1 · Exact targets | src/core/passageIdeas.ts, new src/core/edit/suggestionTarget.ts, worker/wordingSuggestions.ts (creation, acceptance **and** offer validation), worker/passageIdeas.ts (read projection), worker/schema.sql, worker/backup.ts | The same duplicate-phrase fixture produces byte-identical wording through accept and offer. An old archive round-trips as a whole-line suggestion. |
| 2 · Highlight | src/screens/EditPopover.svelte capture, src/popoverActions.ts, src/screens/Proposal.svelte | Selecting the second occurrence opens the composer on that occurrence, including a one-character selection. |
| 3 · Finder | src/screens/PassageSuggestions.svelte, new src/screens/PassageFinder.svelte, src/core/edit/sections.ts | Keyboard-only search reaches the last matching phrase in a 30-section fixture. |
| 4 · Compose and save | src/screens/PassageSuggestions.svelte, src/core/passageClient.ts, src/screens/Editor.svelte makePassage | Preview matches the submitted replacement. An existing editor draft cannot take precedence over the suggestion in either offer or chair preview, or be erased by cancel. |
| 5 · Resume and review | src/screens/Proposal.svelte readDiscussion, previewSuggestion and offerWording, src/screens/PassageIdea.svelte, src/screens/PassageSuggestions.svelte | Simulate a revision arriving between selection and handoff. Draft stays visible. Cancel returns focus to the originating passage. |
| 6 · Rehearsal | e2e/backend/backend.spec.ts, alongside the passage-idea and chair-agreement scenarios | Separate author and reviewer sessions see and apply the same phrase edit. |
| 7 · Activity | src/screens/Proposals.svelte row snippet, src/screens/Proposal.svelte, src/Icon.svelte, src/core/snapshot.ts, worker/snapshot.ts, worker/read.ts and its GET route registration | List labels, section links and seen state pass the activity fixture below, including a public-reader session. |

### 1. Establish the exact-target contract

- [ ] Extend wording suggestion targets in app/src/core/passageIdeas.ts with optional start/end columns inside the existing half-open line envelope. Use zero-based UTF-16 offsets into the first and last included lines, with the end column exclusive. Both columns absent means the existing whole-line behavior. Keep generic passage anchors compatible. Bind each selection to document, source hash and proposal revision.
- [ ] Add shared pure extraction and replacement functions. Preserve every source character outside the target, including surrounding punctuation and document-ending newline. Validate both columns together, bounds, ordering, nonempty selection, safe character boundaries and matching source. Keep phrase replacements separate from whole-line normalization.
- [ ] Extend suggestion storage, read/write, idempotency comparison, database upgrade and backup/restore in app/worker. Carry the target through reviewedRange, amendment offers and chair previews. Where the editor requires line edits, construct the complete edited lines from the verified source at that boundary. Preserve the chair’s ability to edit agreed wording independently and existing committee-only attribution.
- [ ] Verify using core tests and worker passageIdeas, agree, schema and backup coverage. Include legacy rows and exports, two identical occurrences, partial multiline deletion, Unicode, invalid coordinates and concurrent revisions. Assert full resulting document text for accept, offer and preview.

**Shared contract and first regression.** Add a suggestion-specific parser alongside the existing whole-passage parser. A malformed partial target must fail validation rather than falling through to the legacy whole-line path.

```ts
type SuggestionRange = PassageRange & (
  | { startColumn: number; endColumn: number }
  | { startColumn?: never; endColumn?: never }
);
// After checking the source hash, return undefined for invalid bounds.
function applySuggestion(source: string, range: SuggestionRange, replacement: string):
  { excerpt: string; nextText: string } | undefined;
```

```ts
// src/core/edit/suggestionTarget.test.ts
const source = "Notice: 30 days or 30 days. Keep quorum.\n";
const range = { docId: "bylaws", sha: await sha256Hex(source),
  start: 0, end: 1, startColumn: 19, endColumn: 26 };
expect(applySuggestion(source, range, "45 days")).toEqual({
  excerpt: "30 days", nextText: "Notice: 30 days or 45 days. Keep quorum.\n",
});
expect(applySuggestion(source, { ...range, endColumn: 99 }, "")).toBeUndefined();
```

Use nullable integer columns start_column and end_column. Update the explicit SELECT in worker/passageIdeas.ts and the archive column map. Prove the upgrade on a populated copy of the previous schema before using the fresh-schema tests. Keep the old restore fixture as input. In worker/passageIdeas.test.ts send the same suggestion ID with different columns and assert conflict. In Editor.svelte seed makePassage from the edited line envelope produced by the shared calculation. Verify unchanged neighboring sentences even when the editor renders source sentence breaks as spaces.

### 2. Bring the highlight into the composer

- [ ] In app/src/screens/EditPopover.svelte, app/src/popoverActions.ts and Proposal.svelte capture the DOM range before focus moves. Map visible wording to the exact source used for suggestions, including proposal-owned changes and any private pending draft. Offer Suggest wording according to current access. Keep existing selection actions working.
- [ ] Normalize backward selections. Exclude struck text and controls from selectable proposal wording. If formatting, mixed revisions or ambiguous rendering prevents exact mapping, open on the relevant section with a visible explanation and a selection to refine. An expanded target requires explicit confirmation. Never guess which duplicate was highlighted.
- [ ] Test pointer, keyboard and touch entry, a single digit, the second identical phrase, selection across inline formatting and selection crossing removed wording. Opening an exact highlight should land directly in Replacement wording with its scope visible.

### 3. Make unhighlighted entry usable

- [ ] Replace the suggestion sheet’s flat select with a passage finder shared by new suggestions and stale review. Reuse heading hierarchy from app/src/core/edit/sections.ts and the document selection pattern in Chooser.svelte. Default to the current document and section when known.
- [ ] Offer section browsing and text search. Group results under their article and section, show a snippet around each match, and distinguish repeated occurrences. Handle preamble, untitled passages, empty sections and documents without headings. A no-results state offers clear search and browse actions.
- [ ] After choosing a section, allow keyboard-only phrase selection within its full text using a native selectable text field or equivalent accessible control. Offer an explicit whole-passage choice. Preserve the query and expanded section when going back. If a drafted target changes, keep the replacement available and preview it against the new target before allowing Save.
- [ ] Test a document with 30+ passages, identical paragraph prefixes and a match near the paragraph end. Complete phrase selection and return using keyboard alone and at 360 px viewport width.

### 4. Make editing, deletion and save outcomes legible

- [ ] In PassageSuggestions.svelte, prefill the replacement with the exact selected text. Keep unchanged saves disabled. Show a live, phrase-level redline in sentence context using the same replacement calculation as the worker. Use semantic insertion/deletion markup and accessible change labels. Make removal explicit, including when the user clears the field. Show a full-deletion preview before enabling that save.
- [ ] Display a compact location and revision above the editor. Keep the edit control and primary action reachable on small screens. Use outcome-specific labels for saving a suggestion, preparing an amendment and recording wording. Opening a preview must perform no write.
- [ ] Expose typed save outcomes through app/src/core/passageClient.ts where needed. Indicate pending submission, prevent double submits, retain the suggestion ID for an uncertain retry, and reuse Check the record. After confirmed save, announce success and offer View in passage. If refreshing fails after a confirmed write, offer retry of the read.
- [ ] Test unchanged text, explicit deletion, double activation, refused write, lost response and confirmed save followed by refresh failure. Verify screen-reader status and focus on success and error.

### 5. Preserve place and recover from stale wording

- [ ] Keep the composer draft outside the conditionally mounted suggestion section. Scope it to the signed-in member, set, proposal or idea, and tab. Keep the source target, replacement and origin through close, refresh and in-app navigation. Clear on successful save, explicit discard or sign-out. Returning to a draft restores its state. Opening another passage must not silently overwrite it.
- [ ] In Proposal.svelte and PassageIdea.svelte carry the originating document, passage and view through the suggestion, discussion and editor paths. Return to passage restores the reading position and keyboard focus. Returning from an amendment preview restores the originating suggestion. A direct link gets a meaningful parent destination without browser history. Keep private suggestion text and identity out of URLs and public snapshots.
- [ ] Handle staleness from local refresh, server refusal and editor handoff uniformly. Keep the member’s draft visible, identify the old and current revisions, and show the original and current wording in context. Offer a candidate only when it can be identified reliably. Require explicit review on the current revision, with reselect available. If the passage disappeared, return to the finder with the draft intact. If access is lost, clear private content.
- [ ] Give authorized members a recoverable discussion-read error and an updating state while revisions converge. Change preview/offer callbacks to report whether the destination opened. Test failed initial read, refresh unmount, race during handoff, direct entry, close/resume, account switch, and deleted or ambiguous stale targets.

**Composer transitions to test in Playwright.** Drive the production buttons. Count requests to POST /api/wording-suggestions and assert the final focus target.

| Start and event | Result | POST count |
| --- | --- | --- |
| Highlight → open → leave replacement unchanged | Save disabled, replacement focused | 0 |
| Edit → Return to passage → Resume draft | Same occurrence, text and revision restored | 0 |
| Save → Worker returns 409 stale-suggestion | Keep typed replacement, show old and current wording, require review | 1 |
| Explicitly select a current occurrence → confirm review → Save | Request uses current hash, revision and reviewed columns | 2 cumulative |
| Server commits → response lost → Check the record | Resolve by suggestion ID, focus saved item, one stored suggestion | 1 |
| Offer or chair preview → revision advances before editor opens | Source sheet stays open with recoverable review action | 0 |

### 6. Verify the member journey

- [ ] Extend app/e2e/backend/backend.spec.ts with two independent sessions. Highlight the second identical phrase midway through a long proposal, edit it, leave, return, and save. Confirm the second session sees the exact suggestion. Change a neighboring sentence in that session, review against current wording and apply. Compare the entire document, including the first occurrence and the neighboring edit.
- [ ] Run the same critical path for stale input before save and for a stale server response during save. Exercise intentional deletion and keyboard-only manual selection. Verify open preview, cancel, navigation, reload and uncertain retry never accidentally apply or duplicate a suggestion.
- [ ] Run npm --prefix app test, npm --prefix app run build, npm --prefix app run e2e and npm --prefix app run e2e:backend. Walk the flow on a narrow screen, with touch and with a screen reader. Check contextual return, readable redlines and focus after every exit.
- [ ] After deployment to the rehearsal environment, repeat the Article XI scenario on a rehearsal proposal and record whether both sessions see the intended result before continuing #52.

### 7. Surface activity where members choose what to read

- [ ] In Proposals.svelte keep the procedural status in its current position. Directly beneath the title, show a separate activity line. Example for a returning member: **Wording changed · rev 4** followed by **2 new comments · 1 new suggestion · 1 new amendment**. Each label links to its own destination. On narrow screens allow wrapping. Use a document icon for wording, speech bubble for comments, pencil for suggestions and branch for amendments, all paired with visible words. Keep links clear of the comparison checkbox. Use totals on first visit and reserve “new” for activity after an established baseline.
- [ ] In Proposal.svelte put the same destinations near the title. Keep section totals visible even when all items have been read, e.g. **Comments (8) · 2 new**. Open the first unseen item, expanding the containing section and moving focus there. Link the wording indicator to a comparison between the last wording viewed and the current wording, with revision labels. Distinguish a substantive proposal edit from a status or base update. Filing a suggestion or child amendment alone leaves the parent wording indicator untouched. If an earlier comparison is unavailable, identify the available revisions and show the current wording explicitly.
- [ ] Keep member-specific seen positions independently for wording, comments, amendments and suggestions. Establish the baseline on the first successful read. Advance a position only through items actually shown in the destination, up to that read’s version. Opening a list, failed reads, background refresh and unrelated section visits must preserve outstanding activity. Suppress “new” on the member’s own confirmed actions. Start with account- and committee-scoped browser storage and describe the baseline as “since you last viewed this on this device.” Never transfer seen state between accounts.
- [ ] Derive public activity from authorized proposal records. Provide private suggestion summaries to eligible members through one batched, access-checked read for the visible proposals. Avoid a per-row fetch. Do not expose even the existence of private activity through public counts, indicators, accessible labels, exports or cached rows after sign-out. During an update, offer a stable link to new items without moving scroll or focus.
- [ ] In two sessions exercise comment-only, suggestion-only, filed amendment, folded amendment, substantive edit, and status-only activity. Assert the parent row’s exact labels and destinations, read one category and return, then confirm the others still show new activity. Include first visit, new activity arriving mid-read, keyboard activation, mobile wrapping, accessible names and a public reader viewing the same proposal.

**Activity contract.** Add a stable public comment identifier to SnapComment from comments.id (support older snapshots which lack it). Use proposal number for a filed child and suggestion ID for private items. Do not key seen state on count, array index, author display name or timestamp alone. Persist the last viewed wording revision and seen item IDs per category. For public readers use device-local public state. Keep private markers in the member namespace and purge on sign-out. For legacy snapshots with no stable ID, display the total until stable identifiers become available. Derive a wording comparison from the revisions the reader may access, with the unavailable-history fallback above.

For private summaries, add a bounded batch GET under /api/passage-ideas/activity scoped to one set and the requested proposal numbers. Reuse the discussion authorization check, private no-store responses and request cancellation when identity changes. Return only proposal number and suggestion IDs needed for counts and navigation. Chunk at 50 proposal numbers. Test denied reads, mixed sets, empty results and permission loss during a pending request. Use the confirmed write response identifier to mark a reader’s own new item seen without advancing over a peer’s item.

**Activity fixture.** In a seeded proposal, establish a baseline through revision 3, comment 10 and amendment 2. In a second session add comments 11 and 12, create suggestion S, and file child 3. The parent row must show “2 new comments”, “1 new suggestion”, “1 new amendment” and no wording-change label. Open comments from that row. Focus comment 11. After reading both, return to the same proposal row with suggestion and amendment counts still new. Apply S in revision 4. The wording link must open a revision 3 → 4 comparison. A public reader sees no count, label or destination for S.

**Verification commands.** From app/, run the focused tests for each slice. The full-suite gate follows the activity work.

```sh
npx vitest run src/core/edit/suggestionTarget.test.ts worker/passageIdeas.test.ts worker/backup.test.ts worker/schema.test.ts worker/agree.test.ts
npm run e2e:backend -- -g 'exact wording suggestion|proposal activity'
npm test
npm run build
npm run e2e
npm run e2e:backend
```

Name the new real-worker scenarios with the matching phrases in the focused command. Confirm that it runs both scenarios. After all checks pass, obtain one read-only higher-tier code review, fix findings and re-run affected checks. Leave committing to the user.

**Existing rehearsal database.** Before the Worker with #59 serves the rehearsal database, add
the two nullable columns to its existing table. Fresh databases get them from
[app/worker/schema.sql](../../../app/worker/schema.sql). Existing rows retain the whole-line
meaning via NULL in both columns.

```sql
ALTER TABLE passage_suggestions ADD COLUMN start_column INTEGER CHECK (start_column >= 0);
ALTER TABLE passage_suggestions ADD COLUMN end_column INTEGER
  CHECK (end_column >= 0)
  CHECK ((start_column IS NULL) = (end_column IS NULL));
```

Check the existing table's columns before applying the statements. Take an admin archive before
the upgrade. Afterward, read a pre-existing suggestion and open a new phrase suggestion against
the same proposal before repeating the #52 rehearsal.
