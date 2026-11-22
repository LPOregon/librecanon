# Ticket 43 design: a working passage in the Editor

Issue #43. A member opens a passage, selects proposed changes to it, reads the result, edits it and files one motion. This
document records the decisions the issue leaves open. The plan is `docs/superpowers/plans/2026-11-21-ticket-43-working-passage.md`.

## What stays as it is

- The merge (`core/merge/merge.ts`, `tools/check_seed.py`), both fixture suites and `combos.json`. The merge works one line (one
  sentence) at a time, and two different changes to the same sentence are a hard conflict (SPEC §6).
- The Worker, `/api/propose`, `/api/proposal/<n>/edit`, the draft key format and SPEC §20's draft rule (only the person's own typing
  is stored).
- One editor (SPEC §9). This work extends `Editor.svelte`. It does not add a second editor, a route or a stored format.

## Decisions

**D1. Same-sentence changes conflict; the member reconciles them.** The issue's first example ("30 days" to 45 or 60, "mail" to
"email", all in one sentence) gives one three-way conflict, not a clean merge. The member either rewords the highlighted sentence in
the field ("50 days’ notice by email"), or picks the email version and changes 30 to 50 (D7). Word-level work happens in one place
only, the motion review (D9). It
runs on the member's own wording against the target, inside the editor, and never feeds Combined. A word-level merge of conflict sides
is a possible follow-up issue, not part of #43.

**D2. Same coordinates as Combined.** The merge runs over the adopted text with Combined's own function (`mergeDocument`, split out of
`combineSet`), the same ids and the same order. A passage's extent is held in adopted coordinates (its *span*) and mapped to the
target's text through the target's edits. So before any local choice, the passage's segments equal Combined's segments over that
span, one for one.

**D3. The target is fixed by how the editor was opened.** Opening a passage in Text or Combined targets the adopted text. **Amend #x**
targets #x, and **Edit** targets the proposal being edited. The target is always in the merge, and selecting sources never changes it.
So borrowing a secondary amendment's words never makes that secondary a parent, and the third-degree rule stays as it is. Changing the
target means cancelling and choosing Amend elsewhere. The editor names the target in words above Save: "Proposes a change to the
adopted text", "Amends #12" or "Revises #12".

**D4. Which proposals are offered.** A proposal is offered when it is not withdrawn and has no withdrawn ancestor (`dropWithdrawn`),
and one of its edits touches a wording passage's adopted range. Touching means the replaced ranges overlap, or an insertion falls inside
the range or at either edge, unless the insertion starts with a heading (a new section is not part of the paragraph before it). A
proposal behind with a conflict is listed and disabled, with Combined's reason. The target and its ancestors are listed as "included"
with no checkbox. A selected descendant of the target is offered like any other proposal. New-section passages take no sources.

**D5. The selection is local.** It is `{ ids, blanks, order }`, Combined's `Selection` without `present`. When the editor is opened from
Combined it starts as a copy of Combined's `cur`, including ids that do not touch the passage (they have no effect on it). Otherwise it
starts empty. Toggling, Select all, Clear, picking, swapping order, choosing a conflict side and typing make no request. They also leave
the hash and `remembered` unchanged and never call `navigate`.

**D6. Span.** A seed's range (in target lines) maps to adopted lines, and an edit it touches counts whole. Then the span grows to cover
every changed segment of the merge that touches it, until nothing more touches. It is recomputed whenever the selection changes. It is
frozen at the moment the member first types, so their wording keeps the place it was written for. If two passages' spans overlap, Save
is off and an alert says which.

**D7. A conflict may stay in the preview, but it cannot be filed** (operator, 2026-11-21). When a source other than the target
contributes to a passage, the passage shows **Selected changes**: the passage as Combined renders it, with the Redline over the adopted
base, attributions and blank pickers. An unresolved conflict stays highlighted there as Combined's conflict block. In the wording field it
reads as the current wording, the way Combined's Clean view shows it. The field is always available.

A conflict is *reconciled* in either of two ways. The member chooses a version in the block's choice group: one radio per side ("Use
#4.0’s wording") and "Keep the current wording". The current-wording radio is left out when a side's lines are the current wording, and
that side's label then ends "(current wording)". Or the member's own wording changes any of the conflict's lines ("Reconciled in your
wording"). The block's heading states the state in words: "Choose a version or reword it", "Reconciled here: #4.2’s wording" or
"Reconciled in your wording".

While any conflict inside a passage's filed span is unreconciled, Save shows a linked problem and files nothing. A summary above the
passages lists every conflict with its heading and state as **Go to** buttons, which focus the conflict's first radio. A polite status
line states the unreconciled count and changes only when that count does. Soft conflicts inside a span show Combined's sentence and
**Swap order**. Swappability is worked out only for those soft conflicts.

**D8. Typing wins, and replacing it is a choice.** While the member has not typed, the field shows the *source wording* (the span's
merged lines with choices and picks applied) and follows the selection. The first keystroke makes the text the member's: it is stored as
a draft (as today) and no longer follows the selection. If the source wording later differs from the one the member began from, a notice
says "The selected changes now read differently here" and offers **Use the selected changes’ wording** (discards the typing for that
passage) and **Keep my wording** (dismisses the notice until it differs again). A restored draft counts as typing, begun from the
target's current wording.

**D9. Which wording goes in this motion.** For each wording passage the editor lists the changes between the target's current wording
and the member's wording. These are word-level runs (`diffWordsWithSpace`); runs separated only by whitespace count as one. Each change
has an **Include in this motion** checkbox, ticked by default. The preview and the filed text use only the ticked changes, so
"timing alone" files "50 days’ notice by mail" while the field keeps "by email". A new-section passage is one change that cannot be
unticked. Unticking everything gives the existing "text is unchanged" refusal.

**D10. Blanks.** Picks fill blanks in the source wording as Combined fills them (`mergedBlankValue`). An unpicked blank from a proposal
outside the target's line (not the target or one of its ancestors) cannot be filed, because the motion would not define it. Save shows
a problem naming the blank and its proposal while that `[[name]]` is still in the passage's wording.

**D11. After filing.** On a confirmed save of a new proposal or an amendment where a change was left out of the motion, the editor stays
open. It shows "Filed as #N." with **Go to #N**. The changes it filed are unticked and labelled "Filed as #N". Title, explanation and
`submitted` reset, and the passages, typing, choices and selection stay. Drafts are not deleted, because unfiled wording is still the
person's. When every change was filed, and on every Edit, the editor closes and goes to the proposal, as today. A failed or uncertain
save keeps everything, as today.

**D12. Speed.** The merge and passage views recompute only when the selection, order, picks or choices change. Typing recomputes the
passage's word changes and the existing single-change preview. A scale test covers a 60-page document, 200 proposals and 30 selected:
building every passage view finishes under 2 s.

## Not in #43

Changing target inside the editor. Combined's declared-alternatives warning. Resuming the selection after sign-in (#29). Several
motions at once (#46). Recording consent (#45). Editing in the rendered document (#25). A word-level merge of conflict sides (D1).

## Acceptance mapping

| Issue example | Covered by |
|---|---|
| 30 to 45 / 60 plus mail to email reads "50 days’ notice by email" | D1, D7, D8 (e2e) |
| Timing alone reads "50 days’ notice by mail", then email alone keeps "30 days" | D9, D11 (e2e) |
| Borrow from two primary amendments to A, file a primary amendment to A | D3, D4 (unit and e2e) |
| Open from Text, Amend, Combined; empty selection; multi-passage; select or remove after typing; stale target | D3 to D8 (e2e) |
| Preview agrees with Combined segment for segment | D2 (unit) |
| Zero requests, Combined unchanged, unfiled work kept | D5, D11 (e2e) |
