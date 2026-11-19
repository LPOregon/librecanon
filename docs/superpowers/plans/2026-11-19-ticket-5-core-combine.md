# Ticket 5 Core and Combine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal** Fix proposal blank isolation, conflict exports, adoption thresholds, selection closure, committed Notice text, and Markdown link handling.

**Architecture** Keep the URL format and merge engine. Use segment provenance to render and export Combined text, and compute display and merge selections independently.

**Tech stack** Svelte 5, TypeScript, Vitest, Playwright.

**Spec** [Ticket 5](https://github.com/LPOregon/librecanon/issues/5), [repository review](../../reviews/2026-11-15-repository-review.md), and SPEC.md §§5–6.

Run commands from `app/`. Preserve insertion-boundary behavior, configured rule priority, and the existing explicit-parent redundancy rule. Keep Print available for conflict redlines. The file list includes `src/Redline.svelte` because it renders the pickers and calls `groupHunks`.

### Task 1 — Selection for display and merge

- [ ] In `src/core/select.test.ts`, keep the existing child-only and parent-plus-child display assertions. Add assertions that both selections produce only the child in the merge set, an unrelated explicitly selected proposal remains mergeable, and a withdrawn grandparent excludes both its child and grandchild.
- [ ] Run `npx vitest run src/core/select.test.ts`. Expect the new merge-selection and withdrawn-lineage cases to fail until implemented.
- [ ] In `src/core/select.ts`, extend `dropWithdrawn(byId, ids)` to reject any selected ID with a withdrawn ancestor. Apply that eligibility filter inside `closeSelection(byId, ids): string[]` before walking the display chain. Add `selectionForMerge(byId: Map<string, SnapProposal>, ids: string[]): string[]` to return eligible explicit IDs minus any ancestor of another eligible explicit ID. Reuse the ancestry check in the display and merge paths. Filter eligibility before testing redundancy so an ineligible descendant cannot suppress an eligible ancestor.
- [ ] In `src/screens/Combine.svelte`, retain `effIds` for display and “included via” labels. Derive `mergeIds` from `selectionForMerge(byId, cur.ids)` followed by the existing behind-conflict filter. Keep the behind warning aligned with the explicit merge candidates. Extend `e2e/combine.spec.ts` to show a child and its inherited parent label with zero merge conflicts when only the child's cumulative edit should apply.
- [ ] Rerun the focused unit tests and Combine E2E spec. Commit the selection change after both pass.

### Task 2 — Proposal-scoped blanks and committed Notice

- [ ] In `src/core/redline.test.ts`, assert `fillBlanks(["[[toString]]", "[[constructor]]"], {})` returns both markers unchanged. Add a merged-segment test with base, proposal A and proposal B all containing `[[X]]`. With A picked as `10` and B as `20`, expect base `[[X]]`, A `10` and B `20`. With B unpicked, expect its marker unchanged. Cover identical edits with multiple owners and differing picks.
- [ ] In `src/core/route.test.ts`, parse dotted proposal IDs and confirm distinct picks survive serialize/parse. Test each of `__proto__`, `constructor`, and `prototype` as both proposal ID and blank name. Assert those entries are absent, ordinary entries survive, and both dictionary levels have null prototypes.
- [ ] In `e2e/combine.spec.ts`, use existing snapshot interception to give independently mergeable proposals the same marker with different labels and choices. Verify picker labels, independent selection and URL updates, preview across documents, and clean Markdown output. Open Notice with a URL pick for a proposal in the committed package. Assert literal `[[X]]`, the authored candidate list, and no interactive selector in Notice. Return to Combined and verify the URL pick still applies there.
- [ ] Run `npx vitest run src/core/redline.test.ts src/core/route.test.ts` and the new E2E cases. Expect current inherited-property behavior, flattened picks, and interactive Notice rendering to fail.
- [ ] In `src/core/route.ts`, create null-prototype outer and inner dictionaries in `parseQuery`. Reject empty components and the three reserved keys at either level before allocating or assigning entries. Preserve the last-dot split for dotted proposal IDs.
- [ ] In `src/core/redline.ts`, change `fillBlanks` to use `Object.hasOwn`. Add `fillMergedBlanks(base: string[], segments: Segment[], picks: Selection["blanks"], blanks: Record<string, Record<string, BlankDef>>): string[]` for conflict-free segments. Base slices pass through literally. For edits, resolve each marker against its declaring owners in `segment.from`. Apply a pick when all declaring owners have the same own pick, including the single-owner case. Leave ambiguous or unpicked markers literal. Use a shared marker resolver for rendering and clean export.
- [ ] In `src/Redline.svelte`, pass proposal-keyed definitions and picks through the Combined path. Scope each conflict side to its `id`; render each edit with its `from` provenance and each base line literally. Deduplicate picker controls by proposal and blank name within a hunk. Pass `onPick(proposalId, name, value)` to update only that URL entry. Carry provenance through the Clean view before flattening lines. Keep existing single-proposal callers working.
- [ ] In `src/screens/Combine.svelte`, remove bare-name aggregation. Use the shared segment-based resolver for clean Markdown and plain text, retaining each export's current document assembly. Render the committed Notice diff with literal markers and use the existing authored candidate list without “picked” annotations or picker callbacks.
- [ ] Change `groupHunks(segments: Segment[]): Hunk[]` in `src/core/redline.ts` and update every caller in `src/Redline.svelte`, `src/screens/Combine.svelte`, and `src/core/redline.test.ts`. Remove fixtures used solely as the discarded argument.
- [ ] Rerun the focused unit tests and Combine E2E spec. Commit the blank and Notice changes after both pass.

### Task 3 — Conflict export controls

- [ ] In `e2e/combine.spec.ts`, reuse the hard-conflict fixture in desktop and mobile layouts. Open Export or More and assert Markdown and Copy as plain text are disabled and Print is enabled. Resolve the conflict and assert both clean actions are enabled again.
- [ ] Run `npm run e2e -- e2e/combine.spec.ts -g "conflict export"`. Expect enabled clean actions to fail the assertions before the fix.
- [ ] In `src/screens/Combine.svelte`, set `disabled={nConflicts > 0}` on both clean actions in the shared `exportItems` snippet. Return immediately from `downloadMd` and `copyText` when `nConflicts > 0`, before any export or clipboard side effect.
- [ ] Rerun the focused E2E cases and commit after they pass.

### Task 4 — Spanning edits and rebase coverage

- [ ] In `src/core/compute.test.ts`, use a replacement and a deletion that start in Article I and consume the Article II heading. Assert `articlesTouched` includes both and `procedureFor` chooses the configured heightened Article II rule. Add a range ending exactly at that heading and an insertion at that boundary. Assert both retain Article I only. Include a consumed `### ` heading and assert the corresponding section is reported.
- [ ] Cover `rebaseProposal("a\nb", "A\nb", "a\nB\n").text === "A\nB\n"` and the equivalent inputs without any terminal newline yielding `"A\nB"`. Existing behavior should pass these tests.
- [ ] Run `npx vitest run src/core/compute.test.ts`. Expect the spanning cases to fail before the fix.
- [ ] In `src/core/compute.ts`, keep `articlesTouched(baseLines: string[], edits: Edit[]): Touched[]`. Seed each edit with its existing preceding article and section, then scan `[i1, i2)` as in `touchedHeadings`. On an article heading update the article token and reset section, and on a section heading update section. Emit each distinct article/section pair in encounter order. Keep existing rebase behavior if the regression tests pass.
- [ ] Rerun the focused tests and commit after they pass.

### Task 5 — Markdown link policy

- [ ] Create `src/core/markdown.test.ts`. Assert both `isExternalHref(href) === true` and `isSafeHref(href) === false` for `//evil.example`, `` String.raw`/\evil.example` ``, and `` String.raw`\\evil.example` ``. Cover whitespace and embedded tab normalization. Assert explicit HTTPS remains external and safe, ordinary relative paths and anchors remain safe, and disallowed schemes remain unsafe.
- [ ] Run `npx vitest run src/core/markdown.test.ts`. Expect network-path cases to fail before the fix.
- [ ] In `src/core/markdown.ts`, share normalization between both public predicates. Strip tabs, newlines, and carriage returns throughout and trim surrounding ASCII C0 controls and spaces. Recognize any leading pair of slashes or backslashes as an ambiguous network path, classify it as external, and reject it in `isSafeHref` before allowing explicit HTTP(S). Keep the relative URL and scheme rules. `src/Markdown.svelte` already renders unsafe links as text.
- [ ] Rerun the focused tests and commit after they pass.

### Final verification

- [ ] Run `npm test`, `npm run build`, and `npm run e2e -- e2e/combine.spec.ts`. Require zero failures.
- [ ] Check the final diff for consistent provenance in Combined preview and both text exports, committed Notice isolation, and proposal-specific URL round trips. Report each verification result.
