# Ticket 43 Implementation Plan: working passage in the Editor

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the one existing Editor, a member selects proposed changes to the passage, reconciles conflicts, edits the combined wording,
chooses which changes go in the motion, files it, and can continue from the same passage.

**Architecture:** Pure logic in `app/src/core/edit/workbench.ts` (sources, spans, passage view) and `app/src/core/edit/changes.ts` (word
changes). It reuses Combined's merge through a `mergeDocument` split out of `combineSet`. `Editor.svelte` holds the local selection,
choices and typing. `Redline.svelte` gains two optional conflict props. Two small components, `EditorSources.svelte` and
`EditorReview.svelte`, keep the Editor from growing past reading.

**Tech Stack:** Svelte 5, TypeScript, Vitest, Playwright, `diff` (`diffWordsWithSpace`, already a dependency).

**Spec:** `docs/superpowers/specs/2026-11-21-ticket-43-working-passage-design.md` (decisions D1 to D12), and issue #43. Read both.

## Global Constraints

- The merge does not change: `tools/check_seed.py`, `core/merge/*`, `fixtures/*/combos.json`. `combineSet` keeps its output exactly.
- No Worker, schema or request-format change. Draft keys stay as `draftKey` builds them; only the member's typing is stored (SPEC §20).
- Selecting, clearing, picking, swapping order, choosing a side and typing make no request. They do not change `location.hash`, call
  `navigate`, or write `remembered` (D5).
- Core modules import no Svelte or CSS. Styling uses tokens and `ui.css` classes only, with no literal sizes or colours (CLAUDE.md).
  Check every screen before changing a shared `ui.css` selector (Trap 1).
- `Markdown.svelte` stays the only Markdown renderer, with zero `{@html}`. The CSP is unchanged.
- In templates, read stores through top-level `$derived`, never `{@const x = $store}` (Trap 2).
- Copy uses the codebase's typographic apostrophe (’) and plain words. Touch targets are at least 44 px, and the screen works at 360 px.
- The third-degree rule (`thirdDegreeWarning`, RONR 12:12) and every existing save guard (behind, stale, role, revision) stay as they are.
- Pre-release: edit in place, with no compatibility shims. Leave every change uncommitted; the operator commits.

## Review Focus

- A selection change that reshapes a conflict after the member chose a side. The old choice must not apply to the new conflict; the new
  one starts unreconciled, and the status line announces it once. Tested in Task 2.
- Two passages in one document whose spans grow into each other. Save is off, and an alert names the changes. Tested in Tasks 2 and 4.
- Edit on a behind, rebased proposal. The editor maps spans with the same edits `effectiveText` applied, so the field opens on the right
  lines. Tested in Task 1 (the edits change line counts).
- A restored draft opened from Combined with a selection. The typing is kept and the notice is offered; it is never silently replaced.
  Tested in Task 6.
- A borrowed blank with no value, from a proposal outside the target's line. Save refuses it with a named problem while `[[name]]` is
  still in the wording. Tested in Tasks 2 and 6.

---

### Task 1: Merge helpers and passage mapping

**Files:**
- Modify: `app/src/core/compute.ts` (split `combineSet`)
- Create: `app/src/core/edit/workbench.ts`
- Test: `app/src/core/compute.test.ts`, `app/src/core/edit/workbench.test.ts`

**Interfaces:**
- Produces, in `compute.ts`:
  - `orderIds(ids: readonly string[], order?: [string, string]): string[]`: the pair swap `combineSet` does today.
  - `mergeDocument(set: SetSnapshot, docId: string, ids: readonly string[]): MergeResult`: `ids` are already ordered.
  - `isSwappable(set: SetSnapshot, docId: string, ids: readonly string[], soft: SoftConflict, segments: Segment[]): boolean`.
  - `combineSet` is rebuilt on these three, with the same output.
- Produces, in `workbench.ts`:
  - `type Sources = Pick<Selection, "ids" | "blanks" | "order">`, and `NO_SOURCES: Sources = { ids: [], blanks: {} }`.
  - `touchesRange(e: Edit, range: readonly [number, number]): boolean`. True when the replaced ranges overlap, or when an insertion lies
    inside or at either edge and does not start with a heading (first non-blank line starts with `#`, D4).
  - `adoptedRange(edits: readonly Edit[], range: readonly [number, number]): [number, number]`: target lines to adopted lines, with
    touched edits taken whole.
  - `targetRange(edits: readonly Edit[], range: readonly [number, number]): [number, number]`: the inverse, with touched edits taken
    whole.
  - `lineageOf(set: SetSnapshot, target?: SnapProposal): Set<string>`: the target and its ancestors.
  - `mergeIdsFor(set: SetSnapshot, target: SnapProposal | undefined, sources: Sources): string[]`. Build `ids`, plus the target when it
    is absent (then re-sorted into `set.proposals` order). Apply `selectionForMerge`, drop proposals behind with a conflict, then apply
    `orderIds(…, sources.order)`.
  - `type Offer = { id: string; state: "selectable" | "included" | "left-out"; via?: string }`.
  - `offersFor(set, target, ranges: ReadonlyArray<{ docId: string; range: readonly [number, number] }>, sources: Sources): Offer[]`.
    Ranges are adopted lines. The result is in `set.proposals` order and holds every proposal with an edit touching a range, once.
    Withdrawn lineages are dropped. `included` covers the target and its ancestors (`via` is the target's id) and an unselected ancestor
    of a selected source (`via` is that source). `left-out` means behind with a conflict.

- [ ] **Step 1: Write the failing tests**
  - `compute.test.ts`, "mergeDocument and isSwappable rebuild combineSet". For lpo `["2","7","9"]` with and without `order: ["2","9"]`,
    `combineSet` equals `{ perDoc: { bylaws: mergeDocument(set, "bylaws", orderIds(ids, order)) }, … }`. The `orderSwaps` entries equal
    `isSwappable` per soft conflict (2+9: `swappable: false`, plain text before a heading).
  - `workbench.test.ts`, "touchesRange":
    - `[3,3,["x"]]` touches `[3,5]` and `[1,3]`.
    - `[3,3,["","### S","","t"]]` touches neither edge but does touch `[2,5]`.
    - `[5,6,["y"]]` does not touch `[3,5]`.
  - "adoptedRange and targetRange", with edits `[[2,4,["a"]], [6,6,["b","c"]], [8,9,[]]]` over 12 adopted lines (the target also has
    12 lines). Both functions take an edit whole when it touches by `touchesRange`'s rule, applied in their own coordinates. A
    deletion, which has no target lines, is taken by `adoptedRange` only when strictly inside. Assert:

    | Call | Result |
    |---|---|
    | `adoptedRange(E,[2,3])` | `[2,4]` |
    | `targetRange(E,[2,4])` | `[2,3]` |
    | `adoptedRange(E,[5,7])` | `[6,6]` |
    | `targetRange(E,[6,6])` | `[5,7]` |
    | `adoptedRange(E,[3,5])` | `[4,6]` |
    | `targetRange(E,[4,6])` | `[3,7]` (the edge insertion is taken, as span growth takes it) |
    | `targetRange(E,[8,9])` | `[9,9]` |
    | `adoptedRange(E,[8,10])` | `[7,10]` |
    | `targetRange(E,[7,10])` | `[8,10]` |
    | `adoptedRange(E,[9,11])` | `[9,11]` |
    | `targetRange(E,[9,11])` | `[9,11]` |
  - "mergeIdsFor", on a fake set A, A.1 (parent A), B, plus C behind with a conflict:
    - `(A, {ids:["A.1"]})` gives `["A.1"]`.
    - `(undefined, {ids:["B","A"]})` gives `["B","A"]`, keeping the given order.
    - `(A, {ids:["B"]})` gives `["A","B"]`, in proposal order.
    - C is never returned.
    - `order: ["B","A"]` swaps them.
  - "offersFor on lpo Art XI": `ranges [{docId:"bylaws", range:[244,249]}]` with no target gives ids `["3","4.0","4.1","4.2","6"]`, all
    `selectable`. On the Art VII §5 paragraph `[152,156]`, #2 is offered and #9 is not (its insertion starts with a heading). With
    target 4.2, #4.2 is `included` with `via: "4.2"`, and #4.0 is `selectable`.

- [ ] **Step 2: Run** `cd app && npx vitest run src/core/compute.test.ts src/core/edit/workbench.test.ts`. Expected: the new cases fail
  (missing exports).
- [ ] **Step 3: Implement** the signatures above. `combineSet` calls `orderIds`, `mergeDocument` and `isSwappable` and keeps its comments.
- [ ] **Step 4: Run** the same command and `uv run tools/test_merge.py`. Expected: all pass, and the Python suite is unchanged.

### Task 2: Passage view

**Files:**
- Modify: `app/src/core/edit/workbench.ts`
- Test: `app/src/core/edit/workbench.test.ts`

**Interfaces:**
- Consumes: Task 1, `wordingOf`/`linesOfWording` (`split.ts`), `mergedBlankValue`/`BlankDef`/`headingContext` (`redline.ts`), `editsOf`.
- Produces:
  - `type Choice = string | "current"`: a side's proposal id, or the target's current wording.
  - `type PassageConflict = { key: string; base: [number, number]; target: [number, number]; sides: Array<{ id: string; lines: string[]; current: boolean }>; current: string[]; heading: string; choice?: Choice }`.
    `key` is `` `${docId}:${base[0]}-${base[1]}:${sideIds.join(",")}` ``. `heading` is the nearest heading text without its `#`s, or `""`.
  - `type PassageView = { span: [number, number]; targetSpan: [number, number]; segments: Segment[]; contributes: boolean; conflicts: PassageConflict[]; soft: SoftConflict[]; current: string; wording: string; borrowed: Array<{ owner: string; name: string; label: string }> }`.
    - `segments` tiles the base. Only segments inside `span` keep their kind; the rest become `base`.
    - `contributes` is true when a changed segment in span names an id outside the lineage.
    - `soft` holds the soft conflicts whose two insertions are both in span.
    - `current` is `wordingOf(target, ...targetSpan)`.
    - `wording` is the span's lines with picks filled (as `fillMergedBlanks` does), each conflict replaced by its chosen side or by
      `current` lines when unchosen, then `wordingOf`.
    - `borrowed` lists unpicked `[[name]]` markers from segments whose owners are all outside the lineage. `owner` is the first owner
      that declares the name, and `label` is that owner's label (falling back to the name).
  - `passageView(o: { docId: string; base: string[]; target: string[]; targetEdits: readonly Edit[]; range: readonly [number, number]; merged: MergeResult; lineage: ReadonlySet<string>; choices: Readonly<Record<string, Choice>>; picks: Sources["blanks"]; blanks: Record<string, Record<string, BlankDef>> }): PassageView`.
    `range` is in target lines. Span: `adoptedRange`, then grow over changed segments that `touchesRange` the span until stable, then
    `targetRange`.
  - `conflictStates(view: PassageView, target: readonly string[], typed?: { text: string; targetSpan: readonly [number, number] }): Record<string, "chosen" | "reworded" | "open" | "outside">`.
    - `outside` means the conflict's `target` range is not inside `typed.targetSpan`.
    - `reworded` means `editsOf(currentLines, linesOfWording(typed.text))` has an edit touching the conflict's lines, relative to the span.
    - `chosen` means `choice` is set.
    - Otherwise the state is `open`.
  - `overlappingSpans(spans: ReadonlyArray<{ key: number; docId: string; span: readonly [number, number] }>): Array<[number, number]>`:
    pairs of passage keys whose spans overlap in one document.

- [ ] **Step 1: Write the failing tests** (`describe("passageView")`):
  - **"agrees with Combined segment for segment".** On lpo with no target and `range [244,249]`:
    - With merge ids `["4.0","4.2"]`, `segments` equals `combineSet(set,["4.0","4.2"]).perDoc.bylaws.segments` with segments outside span
      turned to base. There is one conflict over `[245,246]` with sides `4.0` and `4.2`, `heading` "Article XI – Nominating Conventions",
      and `wording` equal to `current` (unchosen means current).
    - With ids `["2","7","9"]` and `range [152,156]`: span `[152,156]`, 2's insertion is in span, 9's is not, and `soft` is `[]`.
  - **"a choice applies to its own conflict only".** `choices[key] = "4.2"` puts 4.2's line in `wording`. Re-run with ids
    `["4.0","4.2","3"]` (same key) and with a reshaped conflict (a fake set where a third side joins). The old key is ignored there,
    and the conflict is unchosen.
  - **"target in the merge".** With target 4.2, `targetEdits` = 4.2's edits and `range` = 4.2's changed seed `[245,246]`: `current` is
    4.2's line. A side `4.2` has `current: true`, and `contributes` is false with no other ids.
  - **"a soft tie inside the span".** Fake set: P and Q each insert a plain sentence at the end edge of a paragraph. `soft` has one
    entry, `isSwappable` is true for it, and `order: ["P","Q"]` swaps the two sentences in `wording`.
  - **"span grows over a crossing edit and maps back through the target".** Fake target T with edit `[[2,4,["t"]]]`, and a source S
    replacing adopted `[3,6]`. `range [2,3]` gives `span [2,6]`, and `targetSpan` from `targetRange`.
  - **"picks fill and borrowed blanks are listed".** lpo ids `["4.1"]`, `range [244,249]`. With `picks {"4.1":{X:"10"}}`, `wording`
    contains "no fewer than 10 registered members" and `borrowed` is `[]`. Without picks, `borrowed` is
    `[{owner:"4.1", name:"X", label:"Minimum registered members to nominate a non-Libertarian candidate"}]`. With target 4.1 there is
    no borrowed entry, because the blank is in the target's line.
  - **"conflictStates":**
    - Unchosen and untyped gives `open`.
    - Typed text that changes the conflict's sentence gives `reworded`.
    - Typed text that changes only another sentence gives `open`.
    - A typed span that excludes the conflict gives `outside`.
  - **"overlappingSpans":** `[{1,"bylaws",[0,4]},{2,"bylaws",[3,6]},{3,"rules",[0,9]}]` gives `[[1,2]]`.
  - **"scale".** A generated 60-page document: 3000 lines, `## Article` every 300 lines, `### Sec.` every 30, a blank line every 5.
    Add 200 one-line proposals, 30 of them selected, with 20 touching one paragraph. `mergeIdsFor` + `mergeDocument` + `offersFor` +
    `passageView` take under 2000 ms (`performance.now()`).
- [ ] **Step 2: Run** `cd app && npx vitest run src/core/edit/workbench.test.ts`. Expected: the new cases fail.
- [ ] **Step 3: Implement** the signatures above in `workbench.ts`.
- [ ] **Step 4: Run** the same command. Expected: pass.

### Task 3: Word changes for the motion review

**Files:**
- Create: `app/src/core/edit/changes.ts`
- Test: `app/src/core/edit/changes.test.ts`

**Interfaces:**
- Produces:
  - `type WordChange = { key: string; before: string; after: string; lead: string; tail: string }`. `key` is
    `` `${before}\u0000${after}\u0000${n}` ``, where `n` counts earlier changes with the same pair. `lead` and `tail` are up to three
    words of unchanged context.
  - `wordChanges(current: string, working: string): WordChange[]`. Built from `diffWordsWithSpace(current, working)`, grouping
    consecutive added and removed parts, with runs separated only by whitespace merged into one.
  - `applyChanges(current: string, working: string, include: (c: WordChange) => boolean): string`.

- [ ] **Step 1: Write the failing tests:**
  - `wordChanges("Members shall receive 30 days’ notice by mail.", "Members shall receive 50 days’ notice by email.")` gives two
    changes, `before/after` = `30/50` and `mail/email`.
  - `applyChanges` with only the first change gives "…50 days’ notice by mail.". Only the second gives "…30 days’ notice by email.".
    Both give `working`; none gives `current`.
  - `"foo bar"` to `"baz qux"` is one change.
  - `"A. B."` to `"A. New. B."` is one change, and excluding it returns `"A. B."` exactly.
  - Editing an unrelated word keeps the key of an untouched change.
  - Identical texts give `[]`.
- [ ] **Step 2: Run** `cd app && npx vitest run src/core/edit/changes.test.ts`. Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: pass.

### Task 4: The working passage in the Editor

**Files:**
- Modify: `app/src/Redline.svelte`, `app/src/screens/Editor.svelte`, `docs/design/DESIGN.md` (Editor), `app/design.html` (demo editor),
  `SPEC.md` §9
- Create: `app/src/screens/EditorSources.svelte`, `app/e2e/passage.spec.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - In `Redline.svelte`, two optional props. Without them every current screen renders exactly as today.
    - `conflictLabel?: (s: Extract<Changed, { kind: "conflict" }>) => string` replaces the heading text "These proposals change the same
      text".
    - `conflictActions?: Snippet<[Extract<Changed, { kind: "conflict" }>]>` renders at the end of the conflict block.
  - In `Editor.svelte`, `EditOpen` becomes `{ passages: Seed[]; sources?: Sources }`.
  - `EditorSources.svelte` takes props `{ set: SetSnapshot; offers: Offer[]; sources: Sources; many: boolean; onChange: (next: Sources) => void }`.
    - It is a fieldset with the legend "Proposed changes to this passage" ("…these passages" when `many`).
    - Each row is a checkbox labelled `#id title` with the status meta. Included rows show "Included with #x" and have no checkbox.
      Left-out rows are disabled, with "Behind the current text and in conflict with it. Update it first.".
    - **Select all** and **Clear** sit in the legend row.
    - With no offers it shows "No other proposal changes this passage." and nothing else.
    - Toggling keeps `set.proposals` order, as Combined's `toggle` does. Clear and toggle use `restrictTo`.

- [ ] **Step 1: Write the failing e2e tests** in `passage.spec.ts`. Read exact sentence strings from `app/public/data/snapshot.json`
  (`lpo` bylaws lines 245, 246 and 161) into constants.
  - **"offers the proposals that change a passage; an untouched passage drafts as before".** Select the line 245 sentence in Text and
    choose Propose a change. The fieldset lists #3, #4.0, #4.1, #4.2 and #6, unchecked, and the field equals the adopted paragraph. On
    line 161 the editor shows "No other proposal changes this passage." and a typed change saves as today.
  - **"a conflict stays highlighted, reads as the current wording and blocks Save".**
    - Tick #4.0 and #4.2. The conflict block heading reads "Choose a version or reword it", with radios "Use #4.0’s wording", "Use #4.2’s
      wording" and "Keep the current wording". The status reads "1 conflict to reconcile" and the field contains the adopted line 245.
    - Fill Justification and click Propose. A problem link reads "Choose a version at the conflict in Article XI – Nominating
      Conventions, or reword it.", and there are 0 writes. Clicking the link focuses the first radio.
    - Choose #4.2. The field contains 4.2's line and the status reads "All conflicts reconciled.". Propose sends 1 write containing it.
  - **"rewording the conflicting sentence reconciles it".** With both ticked, type over the line 245 sentence. The heading reads
    "Reconciled in your wording", and Propose sends.
  - **"typing is kept when the selection changes; replacing it is a choice".**
    - Choose #4.2, then type an extra sentence. Untick #4.2: the field keeps the typing, and "The selected changes now read differently
      here" shows.
    - **Keep my wording** hides the notice and leaves the text unchanged. Tick #4.2 again and the notice returns.
    - **Use the selected changes’ wording** sets the field to the source wording, and no `librecanon/draft/` key remains.
  - **"selection, choices and typing make no request and leave the hash alone".** After the editor opens, record `page.on("request")`.
    Use Select all, Clear, a toggle, a choice, typing and Go to. Expect no requests and the same `location.hash`.
  - **"Amend names the target as included and marks the current side".** On `/#/lpo/p/4.2`, click Amend. #4.2 reads "Included with
    #4.2"; tick #4.0. The radios are "Use #4.0’s wording" and "Use #4.2’s wording (current wording)", with no "Keep the current
    wording".
  - **"two changes that grow into each other stop Save".**
    - Patch in proposal `X` (cloned from `7`) replacing adopted lines `[152,162]` with one line.
    - Open the Art VII §5 paragraph, then use Add another change for the Art VIII §1 paragraph (line 161), and tick #X.
    - The alert "Changes 1 and 2 now cover the same wording. Remove one of them." shows, and Propose is disabled.
  - **"works at 360 px".** At viewport 360×740, open, tick and choose by keyboard. `document.documentElement.scrollWidth <= 360`.
- [ ] **Step 2: Run** `npm --prefix app test && npm --prefix app run build && npm --prefix app run e2e -- e2e/passage.spec.ts` (kill any
  stale `vite preview` first). Expected: the new tests fail.
- [ ] **Step 3: Implement the Redline props.** Then build and run `npm --prefix app run e2e -- e2e/combine.spec.ts e2e/proposal.spec.ts`,
  which must stay green.
- [ ] **Step 4: Implement the Editor model** (D3 to D8, D10):
  - The target text is captured as today. Also capture the target's edits per document at the same moment (`proposal ?? parent`, else
    `[]`).
  - Add `sources` and `choices` as `$state` (`open.sources ?? NO_SOURCES`).
  - Derive `lineage`, `mergeIds`, `merged` per passage document (`mergeDocument`), `offers` (`offersFor` over the wording passages'
    `adoptedRange`s) and one `PassageView` per wording passage. Typing must not invalidate any of these.
  - A wording `Passage` holds `typed: { text: string; from: string; targetSpan: [number, number] } | null` in place of `text`. The
    field shows `typed?.text ?? view.wording`. The first `oninput` sets `typed` with `from = view.wording` and
    `targetSpan = view.targetSpan`. A restored draft sets `typed` with `from` = the seed's current wording and `targetSpan` = the seed.
  - Persist only `typed`. Forget the draft on **Use the selected changes’ wording**. **Keep my wording** sets `typed.from = view.wording`.
    The notice shows while `typed && typed.from !== view.wording`.
  - The blockquote shows `view.current`. `dirty` compares the field to `current` of the filed span. `built` splices
    `typed?.targetSpan ?? view.targetSpan`.
  - **Selected changes** (`<details open>`, shown when `view.contributes`) holds `Redline` with `visibleRanges={[view.span]}`,
    `scopedBlanks`/`scopedPicks`/`onScopedPick` writing `sources.blanks`, `conflictLabel` and `conflictActions`.
    - `conflictLabel` returns "Choose a version or reword it", "Reconciled here: #x’s wording" ("…the current wording") or "Reconciled in
      your wording", from `conflictStates`.
    - `conflictActions` is a radio fieldset (legend "Wording for this passage").
  - Soft conflicts in `view.soft` show `softText` and **Swap order** when `isSwappable`; it writes `sources.order`.
  - Above the passages, a conflict summary lists every conflict as a **Go to** button with its heading and state, plus
    `<p role="status">`. The status text is "N conflict(s) to reconcile", "All conflicts reconciled.", or empty when there are none.
  - Save problems: one per `open` conflict (link to its first radio) and one per `borrowed` blank still in the field. The borrowed copy
    is "The wording uses #x’s blank “label” without a value. Choose its value under Selected changes, or reword it.".
  - `overlappingSpans` non-empty gives an alert, "Changes N and M now cover the same wording. Remove one of them.", and Save is off.
  - `blankName` reads the field values.
- [ ] **Step 5: Write the docs.**
  - Add a SPEC §9 subsection, "Working passage", built in #43. In plain words: D2 to D8 and D10, the target fixed by entry, and the
    local selection.
  - DESIGN.md Editor: the sources fieldset, Selected changes, conflict choice groups and their headings, the conflict summary and
    status, and the typing notice.
  - `design.html`: add the sources fieldset and one conflict block with its choice group to the demo editor.
- [ ] **Step 6: Run** `npm --prefix app test && npm --prefix app run typecheck && npm --prefix app run build && npm --prefix app run e2e -- e2e/passage.spec.ts e2e/editor.spec.ts e2e/combine.spec.ts`.
  Expected: pass.

### Task 5: The motion review and filing more than once

**Files:**
- Create: `app/src/screens/EditorReview.svelte`
- Modify: `app/src/screens/Editor.svelte`, `SPEC.md` §9 (Working passage), `docs/design/DESIGN.md` (Editor)
- Test: `app/e2e/passage.spec.ts`

**Interfaces:**
- Consumes: Task 3 and the Task 4 model.
- Produces:
  - `EditorReview.svelte` takes props `{ target: string; passages: Array<{ key: number; label: string; changes: Array<WordChange & { included: boolean; filedAs?: string }> }>; onToggle: (passage: number, change: string, included: boolean) => void }`.
    It is a group labelled "In this motion": the target sentence, then per wording passage one checkbox per change, labelled **Include
    in this motion**. Each change is shown as `lead <del>before</del> <ins>after</ins> tail`, with "Filed as #N" when filed.
  - The target sentence is "This motion proposes a change to the adopted text.", "This motion amends #x." or "This revises #x.".

- [ ] **Step 1: Write the failing e2e tests.** Add a `notice(json)` helper in the spec. It sets lpo bylaws line 155 to "Members shall
  receive 30 days’ notice by mail.". It then adds proposals `10` "Forty-five days", `11` "Sixty days" and `12` "Email notice", cloned
  from proposal `7` with numbers 110 to 112. Each has the one edit `[155,156,[…45…]]`, `[…60…]` or `[…30 days’ notice by email.]`.
  - **"50 days’ notice: reword the conflict, file timing alone, then email alone":**
    - Select the line 155 sentence in Text and choose Propose a change. Tick #10, #11 and #12; one conflict shows three version radios.
    - Fill the field with "Members shall receive 50 days’ notice by email." The conflict reads "Reconciled in your wording". The review
      lists 30→50 and mail→email, both ticked.
    - Untick mail→email. The preview pane shows "50" and no "email". Fill Justification, then Propose. `sent[0]` has no `parent`, and its
      text contains "Members shall receive 50 days’ notice by mail."
    - The editor stays open with "Filed as #A." and **Go to #A**. 30→50 is unticked and labelled "Filed as #A". The field still reads
      "…50 days’ notice by email.", and Justification is empty.
    - Fill Justification and Propose. `sent[1]` text contains "Members shall receive 30 days’ notice by email." The page goes to
      `#/lpo/p/A`. No write names proposals 10, 11 or 12.
  - **"a refused save keeps the working passage".** With `mockWrites([{ path: "/api/propose", status: 409, json: { error: "stale-base" } }])`,
    the refusal shows. Field, choices, ticks and selection are unchanged, and Propose is enabled.
  - **"borrow from two primary amendments and amend their proposal".** Patch in `A1` and `A2`: `parentId "4.2"`, depth 1, edits = 4.2's
    edits plus a one-line insertion at 246 (A1) and at 248 (A2). Also patch in `A1.1`: `parentId "A1"`, depth 2, A1's edits plus an
    insertion at 244.
    - On `/#/lpo/p/4.2`, click Amend and tick A1, A2 and A1.1. Propose sends `parent: 9`, and both passages' texts contain the
      inserted sentences.
    - No third-degree warning shows at any point.
- [ ] **Step 2: Run** `npm --prefix app run build && npm --prefix app run e2e -- e2e/passage.spec.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement the review and filing in `Editor.svelte`** (D9, D11):
  - Add `included` and `filed` as `$state<Record<number, Record<string, …>>>`. A change counts as included when `included[p][c]` is
    true, or when it is unset and not filed.
  - The motion wording is `applyChanges(current, field, included)`; it feeds `built` and the preview. Label the preview "Preview of this
    motion". Place the review directly above the preview.
  - Decide `stay` before the POST: new or amend mode, with a change left out that is neither included nor filed. `onAccepted` forgets
    drafts and sets `accepted` only when not `stay`.
  - On `saved` with `stay`, record `filed` from this motion's included changes and show "Filed as #N." with **Go to #N**. Clear
    `included`, title and section texts, and reset `submitted`. On `saved-refresh-failed`, `after` carries `stay`, and `checkRecord`
    enters the same state. Otherwise `finish(goTo)` as today.
  - Edit mode always closes.
- [ ] **Step 4: Write the docs.** Add D9 and D11 to SPEC §9 Working passage, and the review group and the filed state to DESIGN.md
  Editor.
- [ ] **Step 5: Run** `npm --prefix app test && npm --prefix app run build && npm --prefix app run e2e -- e2e/passage.spec.ts e2e/editor.spec.ts`.
  Expected: pass.

### Task 6: Opening from Combined

**Files:**
- Modify: `app/src/screens/Combine.svelte`, `SPEC.md` §6 (Conflict view), `SPEC.md` §8 (Combined)
- Test: `app/e2e/passage.spec.ts`

**Interfaces:**
- Consumes: `EditOpen.sources` (Task 4).
- Produces: Combined's popover `propose` and `amend` open the editor with
  `sources: { ids: [...cur.ids], blanks: structuredClone(cur.blanks), order: cur.order }`. The sign-in resume path passes none (#29).

- [ ] **Step 1: Write the failing e2e tests:**
  - **"Amend from Combined carries the selection and leaves Combined alone".**
    - On `/#/lpo/combine?sel=4.0,4.2`, select text in the conflict and choose Amend #4.0.
    - #4.2 is ticked, and #4.0 reads "Included with #4.0". The editor's conflict block has `data-owners="4.0 4.2"`, as Combined's does.
    - Choose, type and untick, with 0 requests and the hash unchanged.
    - Cancel, then Discard. Combined still shows "Selected 2" and its conflict.
  - **"Propose from Combined carries blank picks".** On `/#/lpo/combine?sel=4.1&blank.4.1.X=10`, select the line 246 sentence and
    choose Propose a change. #4.1 is ticked, and the field contains "no fewer than 10 registered members" and no "[[X]]".
  - **"an unpicked borrowed blank blocks Save".** Repeat on `sel=4.1` with no pick and fill Justification. Propose shows "The wording
    uses #4.1’s blank “Minimum registered members to nominate a non-Libertarian candidate” without a value. Choose its value under
    Selected changes, or reword it.", with 0 writes.
  - **"a restored draft from Combined keeps the typing and offers the selection".** Open as in the first test and type. Reload, then
    select and Amend #4.0 again. The field holds the typing and the notice "The selected changes now read differently here" shows.
- [ ] **Step 2: Run** `npm --prefix app run build && npm --prefix app run e2e -- e2e/passage.spec.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement** the two popover callbacks.
- [ ] **Step 4: Write the docs.**
  - SPEC §8, Combined item: Propose a change and Amend open the editor with a local copy of the selection, picks and order (§9 Working
    passage).
  - SPEC §6, Conflict view: replace the "Write a reconciling amendment" bullet with "Amend #x on a conflict's text opens the working
    passage with the selection and the conflict to reconcile (§9; #43)".
- [ ] **Step 5: Run** the same e2e command and `e2e/combine.spec.ts`. Expected: pass.

### Task 7: Verify and review (CLAUDE.md ticket workflow)

- [ ] **Step 1: Run the full suite.** Run `uv run tools/check_seed.py seed/lpo-2027.yml texts/lpo --fixtures fixtures/lpo-2027`, the
  `lp-national` check and `uv run tools/test_merge.py`. Expected: unchanged and passing. Then run `npm --prefix app test`,
  `npm --prefix app run typecheck`, `npm --prefix app run build`, `npm --prefix app run e2e` and `npm --prefix app run e2e:backend`,
  with `set -o pipefail` and stale servers killed. Expected: all green.
- [ ] **Step 2: Get an Opus review.** Send the uncommitted diff to a read-only Opus review: every finding including nits, ranked, with
  file:line, scenario, fix and any unmet plan item. Fix all of them, re-run Step 1, and repeat the review if the fixes changed structure.
- [ ] **Step 3: File the deferred work.** Open one GitHub issue for Combined's declared-alternatives warning in the editor. Open a
  second for a word-level merge of conflict sides only if the operator asks (D1). Then give the operator a one-line commit summary and
  leave everything uncommitted.
