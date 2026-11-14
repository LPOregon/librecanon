# UI Slice 8: Editor and EditPopover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement task-by-task in one sustained implementer session. Operator explicitly permits delegating the whole slice to a `gpt-6.1-terra` implementer; do not spawn a subagent per task. This is a proposed plan; wait for operator approval before implementation.

**Goal:** Present existing editor operations in an accessible sheet and make the highlight popover usable across screen sizes and input methods.

**Architecture:** Reuse `Sheet.svelte` for modal lifecycle and existing sheet/menu/field/button styles. Keep Editor's public props, draft key, preview computation and API operations; move markup into the sheet. EditPopover uses a native auto popover anchored to the saved selection rectangle, rather than the shared button-anchored Popover component.

**Tech Stack:** Svelte 5, TypeScript, native dialog/popover APIs, existing CSS tokens, Playwright.

**Spec:** `docs/design/DESIGN.md` §§7–8, 11–12; `HANDOFF.md` “UI overhaul”, slice 8 and “Specified, not built”; `SPEC.md` §§8–9. HANDOFF's built-feature boundary takes precedence over future editor capabilities described in SPEC.

## Global constraints

- No dependencies, core/Worker changes, staging, commits or pushes.
- Execute one slice in one sustained implementer session (a single Terra delegate is authorized); stop for review after completion.
- Preserve all existing controls and all Editor props/callbacks. Any removal needs explicit approval.
- Do not implement New proposal, document/section chooser, Add another change, coordinated saves, automatic working letters, disclosures, role gates, consideration locks or new draft formats. HANDOFF marks these unbuilt.
- Keep Text's sentence-per-line rendering and `editedDocLines` unchanged. Cross-paragraph/heading selection, substring matching, provenance-aware amendments and document switching while an editor remains open are separate work.
- Tokens for appearance; serif rule text at `--t-read`, bounded by `--measure`; sans labels. One primary gold action.
- Role/label selectors; no sleeps, retries, force clicks or weakened assertions to hide failures.
- Screenshots and logs in session scratchpad, never repo. Leave unrelated edits alone. Do not modify SPEC, DESIGN or HANDOFF.
- Before each Playwright run: stop existing `vite preview`, build app, then run tests against built app. Record exit codes.

## Proposed design and approaches

Use the existing Sheet rather than a second dialog implementation. Add one optional `wide?: boolean` prop, default false, applying existing `is-wide` class; other sheets retain their current dimensions. A wholly custom editor dialog would duplicate focus, dismissal and responsive behavior. Widening all sheets would alter unrelated screens.

Editor opens immediately. Preserve its `section[aria-label="Proposal editor"]` inside the sheet for existing selectors. Dialog title remains `Edit #id`, `Amend #id`, or `Propose a change`; comment-only title is `Comment`. Show configured document title as context rather than inventing an article/section label from an unreliable quote match.

Order: warnings/join notice/error summary/upstream state; selected quotation if nonempty; editing grid; metadata/template fields; existing comment field. Grid contains `Paragraph` textarea and live `Preview`, side by side at ≥56rem, stacked below. Empty preview says `No changes yet.` Quotation and editable wording use serif; quotation uses surface wash without a border. Keep preview's current props and blank behavior.

Keep Title and Id for new/amend modes, all configured explanation sections, Add a new section after this one, Insert blank, and each blank's label/candidates. Their later replacements are outside this slice. Keep existing proposal-edit title/body behavior; do not silently initialize or expose new editable metadata.

Footer contains `Comments and proposals are part of the permanent record.` and Cancel plus existing mode actions. New primary label becomes `Propose`; amendment remains `Amend #id`; edit remains `Save edit`; comment-only uses `Comment` when a PR number exists. `Save title/body` and non-comment-only `Comment` remain plain secondary actions. Comment-only without PR retains explanatory message and no save button. Close button, Escape and Cancel all call parent `onClose`; no duplicate callback or mounted empty editor after dismissal.

Keep present validation semantics: missing required sections remain advisory, since current save does not enforce them. Show advisory beside each empty required field and link those fields from an advisory summary. Existing caught save errors use an alert summary; known empty-comment error also appears beside Comment with `aria-invalid` and `aria-describedby`. Do not invent required-title validation or reinterpret backend errors. Failed saves preserve typed values, preview and upstream text; no success close on failure.

EditPopover retains both callbacks and minimum three non-whitespace characters. Restrict capture to document rule text on Text/Combined; exclude editor/dialog, input, textarea and unrelated interface selection. Native auto popover supplies Escape/light dismissal. Capture quote before focus changes; callback receives the captured string exactly. Desktop placement uses selection bounding rectangle, clamps horizontally and flips above when needed; phone uses existing bottom-centred menu treatment. Pointer selection and keyboard selection completion both work; do not steal focus merely because selection changes. Dismissal and action clear stored quote; selecting text inside the menu must not replace it. Scroll/resize dismisses stale placement. No change to callers or provenance interpretation.

## Files

- Modify `app/src/screens/Editor.svelte`: sheet lifecycle, layout, field associations, existing errors and actions.
- Modify `app/src/screens/EditPopover.svelte`: native selection popover and event cleanup.
- Modify `app/src/Sheet.svelte`: optional wide prop only.
- Modify `app/src/ui.css`: editor-specific layout and rule-text styles shared with reference.
- Modify `app/design.html`: editor sheet and selection-menu specimens with invented wording.
- Modify `app/e2e/editor.spec.ts`, `app/e2e/bylaws.spec.ts`, `app/e2e/combine.spec.ts`, `app/e2e/components.spec.ts`, `app/e2e/design.spec.ts` only where owning tests require it.
- No other screens, shared Popover, core modules or save helpers change. If capture needs a new caller contract, stop and propose that exception.

## Review focus

- Selection disappears when clicking menu: exact saved quote must reach Paragraph.
- Dialog dismissal: parent state clears, reopen works, focus returns to opener where one exists.
- Save errors/401/upstream conflict: draft remains visible; existing access invalidation remains intact.
- Long selected text, template headings and upstream text: scroll inside sheet, footer reachable, no page overflow.
- New/amend/edit/comment-only: preserve mode-specific actions and request payloads, especially `prNumber` and document path.

---

### Task 1: Editor sheet and preserved operations

**Files:** `app/src/Sheet.svelte`, `app/src/screens/Editor.svelte`, `app/src/ui.css`, `app/design.html`, `app/e2e/editor.spec.ts`, `app/e2e/components.spec.ts`.

**Interfaces:** Sheet gains `wide?: boolean` default false. Editor props and exported `EditOpen` unchanged. Internal sheet-open state starts true; closing invokes `onClose` once. Save implementations and draft key remain unchanged.

- [ ] Extend existing `amend and save` test: find named dialog `Amend #4.2`, fill Paragraph, observe live insertion, assert request still targets amendment path, then dialog and editor disappear after successful save.
- [ ] Add mode regressions through existing routes and snapshot/API mocks: new proposal shows Title/Id/all template headings; Edit retains both save controls; comment-only without PR explains unavailable posting; retained PR-comment operation sends exact number/quote/body. Where no production route opens PR-comment mode, exercise through existing component-test fixture rather than adding production entry points.
- [ ] Add dismissal tests for Close, Cancel and Escape: each closes, reopening works, button-opened editor returns focus. Add shared-sheet regression: normal width unchanged; editor uses wide class. Assert textarea/preview are side by side at desktop and stacked on phone by bounding boxes.
- [ ] Add failures: no-op rejects without closing; mocked write failure retains paragraph/title/sections; 401 keeps existing access-discard behavior; conflict response shows fresh text and keeps draft. Use actual `save.ts` request/response contract to construct mocks; do not claim stale-conflict coverage from generic HTTP failure.
- [ ] Add required-field advisory and empty-comment association assertions; advisory must not introduce a save blocker. Long quote/template/upstream fixture fits 390px and keeps footer reachable by scrolling.
- [ ] Run targeted tests against baseline build; confirm failures concern missing dialog/layout/associations rather than broken mocks.
- [ ] Implement sheet wrapper, preserved controls, layout and associations described above. Replace document-wide textarea query for Insert blank with a local bound textarea reference; preserve selected-word/name/candidate semantics.
- [ ] Update design reference with matching wide sheet, quotation, edit/preview columns, metadata, warning/error examples and footer. Keep reference independently openable for screenshots.
- [ ] Run targeted editor/components tests; inspect outgoing request assertions. Any existing selector change must target the same operation and be listed in completion report.

### Task 2: Selection popover

**Files:** `app/src/screens/EditPopover.svelte`, `app/src/ui.css`, `app/design.html`, `app/e2e/bylaws.spec.ts`, `app/e2e/combine.spec.ts`.

**Interfaces:** Keep `onPropose: (quote: string) => void`, `onComment: (quote: string) => void`. Reuse `.doc` rule-text boundary in current callers; do not change selection-to-document matching.

- [ ] Add pointer-selection tests on Text and Combined. Select known rule text with a DOM Range, trigger the real selection-completion event, activate Propose, assert exact captured text in Paragraph. Retain Text's multi-source-line test.
- [ ] Add Comment test: selected quote displayed in comment-only dialog; without PR, existing unavailable-posting message remains.
- [ ] Add keyboard-selection test completing with Shift+Arrow keyup; menu appears, can be reached by keyboard, action opens editor with captured quote. Escape and outside click dismiss; selecting fewer than three characters or selecting interface/input/editor text does not open it.
- [ ] Add viewport-edge selection at desktop and 390px: menu rectangle stays within viewport and targets meet 44px. Scroll/resize dismiss stale menu. Repeated mount/unmount does not leave duplicate menus or callbacks.
- [ ] Run focused tests to establish failures, then implement native auto popover, selection capture, event cleanup and positioning. Use current CSS spacing/breakpoint conventions; dynamic rectangle coordinates are runtime geometry, not design constants.
- [ ] Add selection-menu reference specimen; rerun focused tests and existing Text/Combined regressions.

### Task 3: Whole-slice verification and visual review

**Files:** `app/e2e/design.spec.ts` if editor fixtures need explicit narrow-screen coverage; otherwise no product edits.

- [ ] Run `npm --prefix app test`, `npm --prefix app run build`, then `npm --prefix app run e2e` with exit codes recorded. Investigate failures before further changes. Record gzipped JS/CSS sizes from build artifacts and flag new warnings.
- [ ] Serve built app and dev-only reference separately. Capture and open Editor and EditPopover at 390×844, 820×1180 and 1440×900, light/dark: six app images plus six matching reference images per surface. Compare each pair, record every difference, fix or explain deliberate fixture differences.
- [ ] Inspect additional edit/amend/comment-only, signed-out, empty preview, long-content, save-failure and upstream states. Check keyboard focus/trap/return, reduced motion, reachable actions, serif rule text, primary-action count, dark contrast and no 360px overflow.
- [ ] Review diff for control/prop/callback preservation and no core/Worker changes. Report changed files, selector changes and reasons, checks with results, sizes, screenshots and remaining limitations. Stop for operator browser review; do not stage or commit.

## Approval boundary

This plan proposes UI-only behavior changes: modal presentation, dismissal, field/error associations, selection scoping and keyboard capture. Core selection matching, partial-selection replacement, full proposal draft persistence and metadata hydration remain existing limitations. Broader draft safety and future coordinated saves require their own reviewed plan. Approval of this document authorizes only this slice.
