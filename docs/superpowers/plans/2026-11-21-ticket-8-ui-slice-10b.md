# Ticket 8: UI slice 10b implementation plan

**Goal:** Make proposal wording and conflicts understandable in context.

**Architecture:** Reuse the existing merge segments, outline and blank-aware diff helpers. Extend shared redline rendering only where needed; keep selection and decision state unchanged.

**Scope:** GitHub issue #8, SPEC §§6, 8, 9, 13 and DESIGN §§7–8. Svelte, TypeScript and existing Playwright/Vitest infrastructure.

1. Extend `core/redline.ts` and its tests for governing article/section context, including insertion boundaries and changed headings. Reuse `diffWithBlanks` and `passageBlocks` for each conflict side against its base range; preserve blank ownership and remove the outer gutter for conflict-only hunks.
2. In `Proposal.svelte` and `Redline.svelte`, put Proposed wording immediately after metadata, with Redline one action away. Show affected passages and headings, identify whole-passage deletion, retain unresolved blanks and amendment comparisons. Suppress self-attribution and only remove the separate blanks list when all declared blanks are represented beside a hunk. Keep historical wording and existing controls working.
3. In `Combine.svelte`, replace the conflict status/count with one button naming the first conflict's governing heading, falling back to its document title, and include the total when plural. Reveal the conflict in any view, scroll clear of the sticky toolbar and focus it. Keep the clean summary. Add the persistent what-if explanation and human-readable blank placeholder with full accessible name and title.
4. Add focused unit and browser coverage for context, diffs, blank ownership, deletion, multi-document and multiple-conflict cases, heading fallback, keyboard focus, phone and desktop widths. Update existing selectors only where behavior intentionally changes.
5. Run unit tests, typecheck, build and Playwright; inspect light/dark screenshots of both screens at 390, 820 and 1440 widths against matching reference images as DESIGN requires. Review the diff and address findings; report test results, screenshot paths and bundle sizes. Leave changes uncommitted for the operator.
