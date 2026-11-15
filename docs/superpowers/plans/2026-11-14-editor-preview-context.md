# Editor Preview Context Implementation Plan

> **For agentic workers:** Use `superpowers:executing-plans` in one Terra implementation session. The operator already authorized implementation after this plan; no approval checkpoint. Do not stage, commit, or push.

**Goal:** Keep drafting and its live preview readable while showing the selected passage in its document context.

**Architecture:** Keep `Editor` props, draft/save path, and `editedDocLines` behavior. A pure helper derives section and article display ranges from base headings and the actual edit range. Add optional range/focus props to the existing `Redline` renderer; no second renderer or editing target. The preview pane owns its scroll position.

**Tech Stack:** Svelte 5, TypeScript, existing CSS tokens, Vitest, Playwright.

**Spec:** Accepted operator UX decisions in this handoff; `docs/design/DESIGN.md` §8; `HANDOFF.md` UI slice 8 and “Specified, not built”; prior `docs/superpowers/plans/2026-11-14-ui-slice-8-editor.md`.

## Global constraints

- Work on main. Preserve unrelated work. No staging, commits, pushes, dependencies, save/API semantics, or multi-document editing.
- Preserve new, Edit, Amend, and comment-only modes; existing `Editor` props/callbacks, draft storage, action payloads, and `Redline` behavior for callers without new props.
- Scope controls change preview breadth only. No change to `open.quote`, `para`, `built.lines`, or save target.
- Use labels **Your wording** and **Preview of change**. Keep **No changes yet.** as quiet secondary copy while displaying unchanged context.
- Use parsed `## ` article and `### ` section headings only. Do not invent a section label from an uncertain match or from unparsed document formats.
- Respect existing `--measure`, serif rule text, sheet body/footer scrolling, 360 px page width, keyboard focus, and reduced motion.
- Playwright uses built app: stop existing `vite preview`, build, then run. Record command exit codes. Screenshots/logs go to `/tmp`, not repo.

## File map

- Create `app/src/core/edit/context.ts` and `context.test.ts`: pure preview range/location selection; no edit transformation.
- Modify `app/src/Redline.svelte`: optional visible ranges and focus marker, preserving all default rendering.
- Modify `app/src/screens/Editor.svelte`: labels, scope controls, preview scroll behavior, textarea sizing hook only if CSS needs it.
- Modify `app/src/ui.css`: editor-local pane/textarea sizing and responsive controls.
- Modify `app/e2e/editor.spec.ts`: interaction, geometry, scroll and mode regressions.
- Modify `app/design.html` only for the editor specimen so visual reference matches the new controls and labels.

## Review focus

- Duplicate first quote line: show actual changed location with a review notice; never assert a unique selected section.
- Quote absent from base: preview appended edit in full document, with notice; keep current save behavior.
- Selection crosses a section or article boundary: include every touched section and its heading; never silently omit changed content.
- New-section insertion at a boundary: include the insertion hunk and adjacent heading/context in default scope.
- No headings or front matter only: fall back to full document without an invented article/section.

---

### Task 1: Derive conservative preview scopes

**Files:** Create `app/src/core/edit/context.ts`, `app/src/core/edit/context.test.ts`.

**Interfaces:** Export `type PreviewScope = "section" | "article" | "document"`; `type PreviewContext = { section: Array<[number, number]>; article: Array<[number, number]>; document: Array<[number, number]>; initial: PreviewScope; focusLine: number; uncertain: boolean }`; `editorPreviewContext(base: string[], quote: string, range: [number, number]): PreviewContext`. Ranges are half-open base-line indices. `document` begins at `bodyStart(base)`. `focusLine` points to the actual replacement/insertion boundary, clamped to body length.

- [ ] Write tests for a unique quote in a long section: `section` contains the article heading line plus the complete containing `### ` section; `article` contains the complete `## ` article; `document` contains the body; `initial === "section"`.
- [ ] Write tests for a range spanning two sections or articles: default ranges contain each intersected section, each parent article heading, and the whole edit span. A heading replacement/deletion includes that heading's scope. An insertion at a section boundary retains its hunk.
- [ ] Write tests for duplicate first-line matches, missing quote, empty quote, and unparsed/no headings: `uncertain` and `initial === "document"` where location cannot be established; no fabricated hierarchy. Count matches using the same first-line `includes` criterion as `editedDocLines`, without changing that function. Empty quote uses the actual append boundary.
- [ ] Run `npm --prefix app test -- src/core/edit/context.test.ts`; confirm new tests fail for the missing helper.
- [ ] Implement helper with `bodyStart` and heading boundaries. Derive ranges from the actual `built.range`, not from a second guessed target. Union touching/overlapping ranges. Keep syntax-specific parsing limited to existing `## `/`### ` convention.
- [ ] Run targeted test; confirm pass.

### Task 2: Render scoped existing redline

**Files:** Modify `app/src/Redline.svelte`; test through `app/e2e/editor.spec.ts` and existing redline tests.

**Interfaces:** Add optional `visibleRanges?: Array<[number, number]>` and `focusBaseLine?: number` props. With neither supplied, output remains as before. With ranges, clip base runs to them and retain complete hunks intersecting a range, including zero-width insertion at its boundary. Mark the hunk containing `focusBaseLine`, or the unchanged base line at that index, with `data-editor-preview-focus`; only the editor passes this prop. Preserve heading rendering, inline diff, blank handling, and other modes.

- [ ] Add editor browser assertions: initial preview contains relevant article/section headings and selected wording, omits a distant article; a change spanning sections displays both headings and all inserted/deleted text; no-change preview still displays selected base text.
- [ ] Run targeted e2e against a fresh build; verify the new assertions fail while existing Redline screens pass.
- [ ] Implement optional clipping/focus in `Redline`. Keep source indices absolute; do not slice `base` or rebase `Segment.base` values. Use the same snippets for scoped and full views.
- [ ] Run existing redline unit/component tests and targeted e2e; confirm pass.

### Task 3: Editor sizing, scopes, and stable preview navigation

**Files:** Modify `app/src/screens/Editor.svelte`, `app/src/ui.css`, `app/design.html`, `app/e2e/editor.spec.ts`.

**Interfaces:** `Editor` derives `editorPreviewContext(splitlines(baseText), open.quote, built.range)`. Local `scope: PreviewScope` starts at `context.initial`; the visible ranges come from that scope. `Redline` gets the same merged segments as now when changed, or one full-base segment when unchanged. The preview pane is an independently scrollable region. `Back to change` moves only that pane to `[data-editor-preview-focus]` and appears after the focus marker leaves its viewport. Scope buttons `Show full article` and `Show full document` expand the current view; the section/default control may be labeled `Show affected section` to return. If no parsed article exists, omit article control. For multi-section edits, the section control shows all affected sections.

- [ ] Add Playwright tests: at 390×844, 820×1180, and 1440×900, textarea starts around four rule-text lines, grows with entered lines until at most about half the available viewport, then scrolls internally; sibling column width stays stable. Long draft leaves sheet footer reachable and no page horizontal overflow. Use measured bounds and scroll metrics, not screenshots alone.
- [ ] Add tests: labels read **Your wording** and **Preview of change**; initial no-change context includes heading and selected passage plus quiet **No changes yet.**; typing updates diff in place without moving preview scroll to the top or forcing page/dialog scroll; `Back to change` appears only when reading away from focus and returns there; scope controls expand to article/document and back without changing textarea content or outgoing save payload.
- [ ] Add regressions for Edit/Amend with empty quote and for comment-only mode. Duplicate/unmatched quote shows a plain notice that the selection could not be located uniquely and defaults to full document; changed hunk still reflects actual edit. Do not call the actual first match “the selected section.”
- [ ] Run targeted e2e against fresh build; confirm failures are the intended UI gaps.
- [ ] Implement editor-local CSS: `field-sizing: content`, four-line minimum, cap near half the usable screen (`~45dvh`), `overflow-y: auto`, and `min-width: 0` in both grid cells. Verify browser support in the tested target; add a small textarea resize action only if measured behavior fails. Give preview its own bounded scroll area; avoid reactive scroll reset. Initial mount/scope change can position focus once, without scrolling sheet body. On text input, preserve the user's preview scroll position. Keep controls keyboard operable and reduce-motion behavior instant.
- [ ] Update editor design specimen with new labels, contextual preview, scope controls, and no-change state.
- [ ] Run targeted e2e, `npm --prefix app run typecheck`, and `npm --prefix app run build`; confirm exit code 0.

### Task 4: Visual and full regression gate

**Files:** Tests only if a concrete regression is found; otherwise no code change.

- [ ] Build, serve built app, and run `npm --prefix app test` plus `npm --prefix app run e2e`; record exit codes and totals. Do not mask failures with a pipe.
- [ ] Capture and inspect editor at 390×844, 820×1180, and 1440×900 in light/dark. Include initial context, expanded scope, long wording, and scrolled-away `Back to change`. Compare against `app/design.html` specimen where applicable; fix concrete visual defects.
- [ ] Verify keyboard tab order, focus return on dialog close, preview pane scrolling, footer reachability, dark contrast, reduced motion, and 360 px horizontal fit. Confirm other Redline callers still show full text.
- [ ] Report changes, test totals, screenshot paths, and any remaining browser-support or ambiguous-quote limits to operator. Do not stage, commit, or push.
