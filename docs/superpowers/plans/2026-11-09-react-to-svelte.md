# Plan: migrate the app from React to Svelte

Status: draft, 2026-11-09. Target: Svelte 5 (runes), at the current stable version when installed.

## 1. Inventory

**React lives in ~2,600 lines across 11 files.** The other ~3,700 lines are pure TypeScript (tests included), and none of them changes.

| File | Lines | Hook calls | Notes |
|---|---|---|---|
| `main.tsx` | 104 | 8 | Shell, hash routing, generation check on load and focus, `joinSet()` (pure) |
| `ui.tsx` | 29 | 0 | 4 chips/badges |
| `Markdown.tsx` | 33 | 0 | Wraps `react-markdown`; `isExternalHref()`/`isSafeHref()` (pure) |
| `redline.tsx` | 302 | 0 | `fillBlanks`, `groupHunks` (pure) + `Redline` component |
| `screens/Bylaws.tsx` | 145 | 5 | |
| `screens/Join.tsx` | 125 | 11 | |
| `screens/Proposals.tsx` | 215 | 11 | |
| `screens/Proposal.tsx` | 349 | 16 | |
| `screens/Editor.tsx` | 371 | 16 | |
| `screens/Admin.tsx` | 372 | 12 | |
| `screens/Combine.tsx` | 529 | 21 | |

React dependencies to remove: `react`, `react-dom`, `react-markdown`, `@types/react`, `@types/react-dom`, `@vitejs/plugin-react`.

Only one test touches React: `Markdown.test.ts`, through `renderToStaticMarkup`.

**The repo is not ready yet.** CLAUDE.md lists three things a framework migration depends on, and none of them exists:
- `app/src/core/` has not been created. The pure modules sit loose in `src/`.
- State lives in React `useState` (`main.tsx`, the screens). There is no framework-neutral store.
- There are no Playwright tests. The only mention is SPEC §18 docs videos, which are not written.

## 2. Why: cheap phones on bad connections

This is in SPEC §2, under "Slow devices": the target is ≤ 100 KB of gzipped JS on first load — a target, not a veto, balanced against UI quality on the Slow-4G first-paint test.

Measured on 2026-11-08, from the M1 build:

| Asset | Raw | Gzipped |
|---|---|---|
| `index.js` | 377 KB | 116 KB |
| `snapshot.json` | 60 KB | 13 KB |

The JS is the problem, not the data. These sizes are estimates: `react-dom` is about 60 KB gzipped, and `react-markdown` with its unified/remark stack is roughly 30–40 KB more. The Svelte runtime is a few KB. Most of the 116 KB should go.

Record the before and after numbers in step 6. If the result is over budget, look next at `js-yaml` (is it needed in the browser?) and `diff`.

The plan can be executed now. Steps 1–3 are its first steps, not blockers.

## 3. Steps

Each step is one commit on branch `svelte-migration`. Steps 0–3 keep React and change no behavior.

### Step 0: Commit M2 (done)

M2 is in commits `81b2384` and `b346b81`.

### Step 1: Move pure code into `app/src/core/`

- Move these, with their tests: `merge/`, `edit/`, `compute.ts`, `select.ts`, `snapshot.ts`, `api.ts`, `access.ts`, `admin.ts`, `harness.ts`.
- Split the pure functions out of `.tsx` files:
  - `redline.tsx`: `fillBlanks`, `groupHunks` and the types go to `core/redline.ts`.
  - `Markdown.tsx`: `isExternalHref` and `isSafeHref` go to `core/markdown.ts`.
  - Route helpers go to `core/route.ts`: `parseHash`/`hashFor` out of `select.ts`, `joinSet` out of `main.tsx`.
- Fix the imports.

Check: `grep -rn "from ['\"]react" src/core` returns nothing, and `npm test` plus `npm run typecheck` pass.

### Step 2: Move state out of React

- Add `nanostores`. CLAUDE.md names it, and its atoms already satisfy Svelte's store contract, so `$route` works in Svelte with no glue.
- Create `core/state.ts` with these atoms:
  - `route`, synced from `hashchange`
  - `selection` (the `Selection` type in `select.ts`)
  - `joined`
  - `rateLimit`
  - `snapshot`
- Move the `checkGenerations` and focus listener from `Shell`'s `useEffect` into an `init()` in core.
- React reads the atoms through `useStore` from `@nanostores/react`. This is a temporary dev dependency, deleted in step 6 with the last `.tsx` file.
- Screen-local UI state, such as form fields and open/closed toggles, stays local. Only shared state moves: `route`, `selection`, `joined`, `rateLimit`, `snapshot`.

### Step 3: Playwright safety net (SPEC §18)

- Add `@playwright/test`. The tests run against `vite preview` with the local snapshot that `npm run snapshot` builds.
- Write one spec per screen covering its core flow:
  - Bylaws: view the text.
  - Proposals: filter, select.
  - Proposal: open one, see the redline.
  - Combine: select 2 overlapping proposals, see the conflict, swap the order, pick a blank.
  - Join: enter the passphrase. Mock the API with `page.route`.
  - Editor: edit and save, with the API mocked.
  - Admin: the main action, with the API mocked.
- Add one spec for the no-raw-HTML rule: a PR body containing `<img onerror>` renders as text; `javascript:` links render with no `href`; the §10 CSP meta is present.
- Select elements by role and text, never by component structure, so the specs pass on both frameworks.
- Make these specs double as the docs-video scripts where possible, since SPEC §18 already wants those.

Check: everything is green on React. Commit.

### Step 4: Swap the toolchain

- Add `svelte` and `@sveltejs/vite-plugin-svelte`. No `svelte-check`: it hard-requires TS ≤ 6 and the repo runs TS 7, so `vite build` + Playwright gate `.svelte` instead.
- Remove all six React dependencies (and `@nanostores/react` in step 6, with the last `.tsx` file).
- `vite.config.ts`: use the svelte plugin.
- `tsconfig`: drop the `jsx` settings and exclude `src/**/*.tsx` until step 5 ports them.
- Vitest: core tests need nothing; `Markdown.test.ts` is excluded until step 5 ports it to `svelte/server`'s `render`.
- Pure helpers found in screens during the swap (`commitViaPr`/`paceSeedBranch`/`PrResponseError`, `editedDocLines`, `withdrawnNoteFor`) move to core with their tests.

### Step 5: Port the components, leaves first

Gate: do not start step 5 until the SPEC §20 renderer and CSP decisions are in (href allowlist, no `{@html}`, CSP meta shipped + Playwright escape test).

The order is `ui` → `Markdown` → `Redline` → Bylaws → Join → Proposals → Proposal → Editor → Admin → Combine → `App.svelte` + `main.ts`.

Mechanical mapping:

| React | Svelte 5 |
|---|---|
| props | `let { a, b } = $props()` |
| `useState` | `$state` |
| `useMemo` | `$derived` / `$derived.by` |
| `useEffect` (load / listeners) | `onMount` (returns cleanup) |
| `useEffect` (reactive sync) | `$effect`, but prefer `$derived` |
| `useRef` (DOM) | `bind:this` |
| `useCallback` | delete it |
| `cond && <X/>` / ternary | `{#if}` / `{:else}` |
| `.map(x => <X key=…/>)` | `{#each xs as x (x.id)}` |
| `onClick` | `onclick` |
| `className` | `class` |
| `useStore(atom)` | `$atom` |

The branch does not run between the first screen and `App.svelte`. That's acceptable: `svelte-check` gates each commit, and Playwright gates the end. Mounting Svelte inside React to keep it runnable means glue code nobody keeps, so skip that.

**Markdown (the one design decision):**
- No `{@html}` anywhere. `marked` + `DOMPurify` + `{@html}` would bring raw HTML back in through the one door CLAUDE.md closes.
- Instead, parse with `mdast-util-from-markdown`. It's already in `node_modules` as a dependency of `react-markdown`, so promote it to a direct dependency.
- Render the tree with a recursive `Markdown.svelte` covering paragraph, heading, text, emphasis, strong, delete, inlineCode, code, link (through `isExternalHref`/`isSafeHref`: `rel="noopener noreferrer" target="_blank"` on external links, unsafe schemes render as text with no `href`), list/listItem, blockquote, break and thematicBreak.
- Any `html` node renders as escaped text. Unknown nodes render their children.
- Port the `Markdown.test.ts` cases to `svelte/server`. Add a test that raw `<script>` comes out as text.
- `shortcut:` no GFM tables unless SPEC needs them. Add `mdast-util-gfm` if PR bodies use tables.

### Step 6: Clean up

- Delete the `.tsx` files and `@nanostores/react`.
- Update SPEC.md:50 (Stack) and CLAUDE.md (the React wording becomes Svelte).
- Note the move in HANDOFF.

### Step 7: Design pass, after merge (SPEC §8 "Visual design")

The app has no stylesheet today: no CSS files, plus 10 inline `style=` attributes, mostly in `redline.tsx`. Do it after the migration merges, so the port stays behavior-preserving.

- Grow `src/tokens.css` from the Proposals screen: start with the palette and type/scale tokens it needs (`oklch()`, `light-dark()`, `clamp()`), add space and radius tokens when a later screen needs them. Import it once in `main.ts`.
- Style each screen with its scoped `<style>`, replacing the inline `style=` attributes with classes.
- Design one screen fully first: Proposals, the most-used screen. Review it on a real low-end Android phone and on a projector before doing the rest.
- Add a Playwright check for `prefers-color-scheme: dark` and for 360 px width with no horizontal scroll.

## 4. Verification (before merge)

- [ ] `npm --prefix app test` passes, and all core tests are unchanged.
- [ ] `npm --prefix app run typecheck` passes with 0 errors. (svelte-check dropped: it hard-requires TS ≤ 6 and the repo runs TS 7; `vite build` + Playwright gate `.svelte` instead.)
- [ ] The Playwright suite passes. It's the same specs that passed on React in step 3.
- [ ] `uv run tools/check_seed.py …` matches both fixture sets. Merge output must be unchanged.
- [ ] `grep -rn "{@html" app/src` finds nothing.
- [ ] `grep -rn "from ['\"]react\|react-markdown\|@nanostores/react" app/src app/package.json` finds nothing.
- [ ] Bundle size from `vite build` is recorded before and after. JS target ≤ 100 KB gzipped (SPEC §2: target, not veto — judge on Slow 4G first paint).
- [ ] The Cloudflare deploy still builds from the pinned release, and the snapshot build still never checks out PR code.

## Risks

- **Combine (529 lines, 21 hooks)** is where `useEffect` → `$effect` timing differences will show up. Port it last, and lean on its Playwright spec.
- **The custom Markdown renderer** is new security-relevant code. It needs the escape test before merge.
- **The size estimate is unverified.** Rebuild the React bundle before step 1 to get a current baseline. The 116 KB number is from M1, and M2 added code.
