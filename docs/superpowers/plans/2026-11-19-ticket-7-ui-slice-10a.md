# Ticket 7 UI Slice 10a Implementation Plan

> **For agentic workers:** execute inline (project ticket workflow), task by task. Steps use checkbox syntax.

**Goal** Deliver [Ticket 7](https://github.com/LPOregon/librecanon/issues/7): route-owned, ruleset-scoped selection, then the chrome, citation, TOC, theme, tray, `.is-primary` and mobile refinements.

**Spec** `SPEC.md` §8 (route owns selection; screens), §6 (soft-conflict order), `docs/design/DESIGN.md` §6–§8, §10. Read DESIGN before any CSS.

Run app commands from `app/`. The issue's file paths are stale: screens are in `app/src/screens/`, shared components in `app/src/`. Locate by symbol.

## Global Constraints

- Token-only styling (`tokens.css`, `ui.css`), no literal colours/sizes/durations in components; no component libraries; zero `{@html}`.
- Pure logic in `app/src/core/` (no Svelte imports). State in nanostores atoms.
- `localStorage` keys under `librecanon/*` (theme: `librecanon/theme`). Wrap storage access in try/catch.
- CSP unchanged (`connect-src 'self'`). Changing a shared `ui.css` selector means checking every screen and `app/design.html`.
- Pre-release: edit in place, no migrations or compat shims.
- Svelte 5: read stores at top level with `$derived($store)`, never in `{@const}`.

## Review Focus

- Empty `?sel=` link after a populated one must clear the selection, not keep the old one.
- Two rulesets both containing proposal `#2`: selecting in one must never show in the other's tray, badge or Combined.
- Back/Forward between Proposals and Combined entries restores each entry's own selection (incl. empty).
- A withdrawn id in a link is dropped with a notice and the URL is cleaned without adding a history entry.
- `Swap order` toggles back to `order: undefined` and the URL loses `order=`.
- `articleToken("## Rule 8 – Voting")` is `"Rule 8"`; a heading with no number (`"## Preamble"`) stays whole.
- `localStorage` throwing (private window) must not break theme switching or boot.

---

### Task 1: Route-owned, ruleset-scoped selection (SPEC §8) — DONE (unit + E2E green, uncommitted)

**Files:** `app/src/core/select.ts` (+`select.test.ts`), `core/state.ts`, `core/route.ts` (+`route.test.ts`), `App.svelte`, `screens/Proposals.svelte`, `screens/Combine.svelte`, `e2e/proposals.spec.ts`, `e2e/combine.spec.ts`.

**Interfaces**
- `route.ts`: the `set` route gains `sel: Selection` (parsed from `#/<set>?sel=…`; `hashFor` writes it back). Parsing and writing for Proposals and Combined share one `parseQuery`/`queryFor`.
- `state.ts`: replace the global `selection` atom with `remembered = atom<Record<string, Selection>>({})` (keyed by set id) and `navigate(next: Route, mode?: "push" | "replace"): void` — the single operation that updates the URL (`history.pushState` / `replaceState`) and `route` together. Export `selectionFor(r: Route, setId: string, mem: Record<string, Selection>): Selection` (route's own `sel` for `set`/`combine`, else `mem[setId]` or empty). `hashchange` and `popstate` re-parse the URL into `route`; an accepted route with `sel` writes `remembered[set]`.

- [ ] Failing tests first (selection is state/URL code): `route.test.ts` — `parseHash("#/lpo?sel=2,3")` is a `set` route with ids `["2","3"]`, `parseHash("#/lpo")` has empty ids, `hashFor` round-trips `order`, `blank.*`, `present`. `state.test.ts` — two sets both selecting `"2"` stay independent; `selectionFor` on a `text` route returns that set's remembered selection only; navigating to an empty link clears it.
- [ ] Implement the above; delete `selection` atom, `selFromUrl`, `publish`, and every `history.replaceState` in Proposals/Combine in favour of `navigate(..., "replace")`.
- [ ] `Proposals.svelte`: `ids` derives from the route (`$derived($route…sel.ids)`), `toggle`/`selectPackage`/`clearSelection` call `navigate`. This also clears the two `state_referenced_locally` warnings at the old lines 47–59 (ticket §2).
- [ ] `Combine.svelte`: `sel` prop is the accepted route's selection; `write()` calls `navigate`; drop the withdrawn sync `$effect` for a pure derive plus a `navigate(clean, "replace")` only when ids were dropped.
- [ ] `App.svelte`: `selForNav` becomes `selectionFor($route, set.id, $remembered)`; the badge, tray and Combined all read it.
- [ ] E2E (`proposals.spec.ts`, `combine.spec.ts`): shared link restores rows and badge; reload keeps them; `#/lpo` after `#/lpo?sel=2` shows none; Back/Forward steps through both; `lpo` and `lp-national` selection of `#2`/`#4` stay separate; `order`, a blank choice and `present=1` survive a reload on Combined; a withdrawn id is dropped with its notice.

### Task 2: `articleToken` and short citations (`core/compute.ts`)

- [ ] Tests in `compute.test.ts`: `articleToken("## Article VII – Executive Committee") === "VII"`, `articleToken("## Rule 8 – Voting") === "Rule 8"`, `articleToken("## Preamble") === "Preamble"`. `shortCite({article:"VII",section:"Sec. 4"})` → `"Art. VII §4"`; `shortCite({article:"Rule 8",section:"1"})` → `"Rule 8 §1"`; no section → article alone.
- [ ] `articleToken`: if the heading starts `## Article ` return the next token (current behaviour); otherwise match `/^##\s+(\S+\s+(?:\d+|[IVXLC]+))\b/` and return it, else the text after `## ` up to the first dash. Add `shortCite(t: Touched): string` and use it for the Proposals row location (currently `` `${t.article} ${t.section}` ``).
- [ ] Check `procedureFor` still matches rule `articles: [II, III, …]` (Roman tokens unchanged).

### Task 3: Shell, title, theme (`App.svelte`, `ui.css`, `texts/lpo/config.yml`)

- [ ] `texts/lpo/config.yml`: `kind: Bylaws` on the bylaws document. Check `uv run tools/check_seed.py …` and `uv run tools/test_merge.py` still pass, and regenerate the snapshot (`npm run snapshot`) so the nav reads `Bylaws`.
- [ ] `ui.css`: no resting underline on `.set-name` (the link form) and `a.meta` back links; underline on `:hover`/`:focus-visible` only.
- [ ] `App.svelte`: `$effect` sets `document.title` to `"<Page or #id Title> · <Set> — LibreCanon"` per route (picker: `LibreCanon`; page names Proposals / Combined / Bylaws-kind label / Admin; proposal: `#<id> <title>`).
- [ ] Theme: new `core/theme.ts` — `type Theme = "system" | "light" | "dark"`, `readTheme(storage)`, `applyTheme(theme, root, storage)` (sets/removes `data-theme`, persists `librecanon/theme`, swallows storage errors). Unit test it with a throwing storage. Boot applies it before first paint (`main.ts`). UI: a `Theme` `Seg` in the person-menu popover and, signed out, in a small Popover next to Sign in.
- [ ] E2E (`shell.spec.ts`): choose Dark → `html[data-theme=dark]` and `localStorage["librecanon/theme"]==="dark"`, persists on reload; System removes the attribute; the document title changes per route.

### Task 4: Proposals list, tray, disabled package

- [ ] `IdChip.svelte`: add optional `href`; Proposals rows pass `#/<set>/p/<id>` (renders `<a class="id">`, else the current `<span>`). Check `design.html` and other `IdChip` callers.
- [ ] Tray button: `Read in context` when one id is selected (links to Combined), `Combine N proposals` for 2+.
- [ ] `Select package`: `disabled` with `title` and a visually-hidden reason when no open, non-withdrawn proposal is in a package status for the current filter ("No open proposals are in a package status.").
- [ ] E2E (`proposals.spec.ts`): `#id` link navigates to the proposal; tray label for 1 vs 2; package control disabled on a set with no package statuses (use `lp-national` or a filter that empties it); no Svelte warnings in `npm run build`.

### Task 5: Layer-scoped `.is-primary`

- [ ] `Proposal.svelte`: aside `Comment` jump button keeps `.is-primary` only while `#comment-field` is empty (`!commentBody.trim()`); `Post comment` carries it when non-empty. The status `<dialog>` submit button carries `.is-primary` and the page layer's gold button is suppressed while a dialog is open (scope in `ui.css`: `dialog[open] ~ … .btn.is-primary` is not needed if the action bar/aside buttons drop the class while `statusOpen || releaseOpen`).
- [ ] `DESIGN.md` §6: one sentence stating the per-layer rule if not already present.
- [ ] E2E (`proposal.spec.ts`): exactly one `.is-primary` in the page layer before typing (aside Comment), exactly one after typing (Post comment), exactly one inside the open Set-status dialog.

### Task 6: Bylaws TOC `<details>` and jumper hints

- [ ] `Bylaws.svelte` `contents` snippet: each article with sections becomes `<details open={a.line === openArticle}>` with the article button inside `<summary>`; the current article opens automatically on scroll/load (set `open` when it becomes current) and a manual toggle by the reader is respected until the current article changes. Jump buttons stay one click.
- [ ] `Combine.svelte` jumper: tooltips `Previous change (p)` / `Next change (n)` (`title` + keep `aria-label`).
- [ ] E2E (`bylaws.spec.ts`): current article's `<details>` is open after load/scroll, another can be opened manually and stays open, section jump is one click; `combine.spec.ts`: jumper `title`s.

### Task 7: Combine wording, reversible swap, single-doc badge

- [ ] `core/compute.ts`: orderSwaps keep `{doc,a,b}`; warning text becomes `` `Changes #${a} and #${b} both add text after the same line of ${title}; #${a} comes first.` `` (needs the document title: pass `set.config.documents` titles in). Update tests and any e2e that match `Soft conflict`.
- [ ] Offer `Swap order` only when selection order actually breaks the tie. Check `core/merge/merge.ts`: plain text before headings is fixed, so such pairs get the explanation but no button. Add a flag `swappable` to `OrderSwap`, computed by re-merging with the pair swapped and comparing output (unit test both cases).
- [ ] Clicking again clears the override: `order: undefined` when `cur.order` already equals `[s.a, s.b]`; the button label reads `Restore order` then. URL loses `order=`.
- [ ] `Combine.svelte` `documents` snippet: omit the per-document `<ProcBadge>` header when `set.documents.length === 1` (the rail foot already shows the worst procedure).
- [ ] E2E (`combine.spec.ts`): plain wording with the title; swap then swap back restores the original output and URL; no per-doc badge on a single-document set.

### Task 8: Mobile (< 48rem) and touch

- [ ] `ui.css`: bottom padding on `main` content below 48rem equal to the floating control stack (`.sel-btn` + `.jumper`) so the last lines clear them, using tokens; compact `.toolbar` on Proposals (search takes its own row; article select and Select package share one) and give `.scroll-x` a fade/edge cue (mask gradient) when it overflows.
- [ ] `EditPopover.svelte`: add `document.addEventListener("selectionchange", …)` with a short debounce that calls `capture`; place the menu above the selection when below would cover the next sentence (use `rect.top - box.height - gap` first on coarse pointers, `@media (pointer: coarse)` via `matchMedia`).
- [ ] E2E (390×844, `shell.spec.ts` or new `mobile.spec.ts`): last paragraph of Text and Combined scrolls fully clear of `.sel-btn`/`.jumper`; Proposals toolbar fits without horizontal page scroll; `selectionchange` alone (no mouseup) opens the popover.

### Task 9: Docs, verification, review

- [ ] `SPEC.md` §8 and `DESIGN.md` §6/§10 updated where behaviour changed; add the `articleToken` / short-citation rule to SPEC §8 Proposals row text. Check `app/design.html` renders tray/IdChip/Theme.
- [ ] Verify (kill stale `vite preview`/`workerd` first): `uv run tools/check_seed.py` ×2, `uv run tools/test_merge.py`, `npm test`, `npm run typecheck`, `npm run build` (zero Svelte warnings in Proposals), `npm run e2e`, `npm run e2e:backend`.
- [ ] Opus read-only review of the diff per the ticket workflow; fix all findings including nits; re-run verification; file deferred items as issues.
