# Combined Selection and Conflict Heading Fix Plan

**Status:** Implemented and independently reviewed, 2026-11-14. Build passed and all 35 covering e2e tests passed; desktop/tablet/phone captures in both themes reported no page errors or horizontal overflow. Both local slice-7 prerequisite gates are cleared. Slice 7 itself was not started; no commits or pushes were made. Evidence and review artifacts: `/tmp/librecanon-combined-E6dH4s/`.

**Goal:** Preserve a correct redline through same-page selection changes and render headings inside conflict versions without raw Markdown markers.

**Spec:** SPEC.md §6, §8, §13; docs/design/DESIGN.md §7–8; HANDOFF.md Combined prerequisite reports.

## Evidence and decisions

- The reported change from `sel=4.0,4.1` to `sel=4.0,4.2` changes an edit segment into a conflict at the same position. Conflicts have `sides`, not `lines`. `passageBlocks` receives undefined replacement lines during the reported failure.
- Static and compiled inspection of `Redline.svelte` establishes that indexed `pieces` and `h.segments` reuse reactive item cells across discriminated-union variants. The live `editPara` snippet receives a getter for that cell, and its derived `passageBlocks(old, s().lines)` depends on it separately from the conditional choosing the snippet. The compiler output is retained at `/tmp/librecanon-combined-E6dH4s/Redline.compiled.js`. The exact scheduler ordering is not claimed; the type-unstable item identity is the boundary to fix.
- Include the variant in each keyed list's item identity. This prevents an existing variant-specific subtree from receiving another variant's shape. Do not key/remount the whole renderer or page, alter routing, or guard missing `lines` with an empty fallback. Apply the same rule to both `pieces` loops and the hunk segment loop: `(piece.kind + ":" + i)` and `(s.kind + ":" + j)` respectively. Preserve gap expansion keyed by base line.
- Conflict-side lines bypass the existing `baseLine` heading/blank renderer. Reuse that snippet, with an optional `conflict = false` parameter. For ordinary paragraphs use `class:text={conflict}`; preserve empty conflict lines with `l.trim() !== "" || conflict`. Heading elements keep their existing heading typography and marker stripping; do not give headings the paragraph-only `.text` class. Call `baseLine(l, true)` from conflict versions. Preserve IDs, links, blank rendering/pickers, drop controls and clean-mode behavior. No core change is required.

## Constraints

- User selected this checkout on main, in place, preserving all existing edits. Never stage, commit, push, reset or create a worktree. No nested subagents.
- Production scope: `app/src/Redline.svelte` only. Test scope: `app/e2e/combine.spec.ts`, `app/e2e/rendering.spec.ts`. Do not touch slice 7 or documentation during implementation; the coordinator updates status after verification.
- No dependencies, new abstractions, CSS changes, raw HTML, timers, sleeps, retries, forced actions, suppressed errors or weakened assertions.
- Read the design guide and open the existing rendered reference before changing the component. Existing user reports are the repro, not a reason to rerun old checks to confirm them.
- Skip build/lint/tests/formatters mid-flight. Write the regression assertions before implementation; execute the covering checks once after the complete edit. The observed user failure is the red evidence. Do not claim an automated red run that did not happen.
- Artifacts and screenshots belong in `/tmp/librecanon-combined-E6dH4s`, not the repository. Baselines of all three allowed files are in its `before/` directory.

## Task 1: Same-page selection regression and stable variant identity

1. Add a regression in `combine.spec.ts` that initially navigates once to `/#/lpo/combine?sel=4.0,4.1`.
2. Capture `pageerror` events. Change the real Selection rail checkboxes to select #4.2 and deselect #4.1 without any later `page.goto`, reload, or artificial document replacement. Assert URL and selected controls match, then assert the conflict contains #4.0's “registered in attendance” and #4.2's “forty-five days” text. Assert the #4.1 blank picker is gone and no page errors occurred.
3. Drop #4.2 using the rendered conflict control, assert the conflict disappears and the remaining edit is shown. Exercise edit→conflict→edit in Redline and Changes only. Also preserve the existing expanded-gap regression but replace its second navigation with real rail selection so it proves an in-place change rather than a reload.
4. Update the three keyed loops as specified above. These are type-bearing item identities, not whole-component remount workarounds.

## Task 2: Conflict version heading regression and shared renderer

1. In `rendering.spec.ts`, use the existing snapshot patch helper to give #4.0 and #4.2 different replacements over one identical nonempty base range. Include level-2 and level-3 headings and ordinary body text in each version, and a blank marker with a defined candidate in one version. Keep fixture edits valid and deterministic.
2. In Redline and Changes only, assert the conflict versions contain the expected semantic h2/h3 headings and body text, and no literal leading `## ` or `### `. Verify the unpicked blank label and chosen value render through the same path, proposal links have the expected destinations, and a real Drop control removes the conflict.
3. Check Present renders those conflict headings, and Clean displays the conflict's base wording rather than either competing replacement. Do not pin incidental empty DOM nodes; preserve their behavior in the implementation without a structural-only test.
4. Apply the shared `baseLine` change specified above; do not introduce a second heading parser or change merge output.

## Acceptance and verification

- Run `npm --prefix app run build`, then `npm --prefix app run e2e -- e2e/combine.spec.ts e2e/rendering.spec.ts`, with exit codes visible. Ensure no stale preview owns the Playwright port; do not kill unrelated dev servers. Use the existing Playwright-managed preview if available, otherwise start its configured fresh preview. Record actual commands/results and any failures without hiding them.
- No new core behavior: do not run fixture regeneration or an unrelated whole suite merely for this patch.
- Inspect the actual built Combined surface at desktop and phone widths. Take and open screenshots showing a conflict-side heading and the result after an in-place selection change. Existing design reference remains unchanged; these restore its semantic heading treatment, not a redesign.
- Report all changed files, exact root-cause fix, regression commands/results, screenshot paths, and concerns to `/tmp/librecanon-combined-E6dH4s/implementation-report.md`. Return a concise status to the coordinator. No commits.
- The coordinator performs independent spec/quality review, resolves findings, and only then records whether the two slice-7 gates are cleared. This plan does not authorize starting slice 7.

## Preflight consistency review

| Scope | Produces / consumes | Review |
|---|---|---|
| Task 1 | Same mounted renderer receives changing union variants | Variant-bearing keys preserve type boundaries; no routing or merge changes |
| Task 2 | Conflict lines use existing heading/blank renderer | Paragraph class and empty conflict lines preserved; no core changes |
| Tasks 1 + 2 | Shared `Redline.svelte`; separate e2e files | One implementation owner, sequential edits and one final covering run |
| Verification | Fresh build and real browser state | No navigation-based substitute for selection updates; page errors fail assertions |

**Rulings:** Work in place on main at the user's explicit choice; no commits. Use configured subagent routing because `task.perCallModel` is off; do not change harness settings or claim the worker is Terra. User reports supply red evidence, and covering checks run after edits to honor the no-mid-flight-check constraint. If an identity key fails to remove the actual type/lifecycle error, report the evidence and investigate the renderer boundary rather than stacking guards or remount workarounds.
