# Plan: migrate the app from React to Svelte

Status: draft, 2026-11-09. Target: Svelte 5 (runes), at the current stable version when installed.

## 1. Inventory

**React lives in 2,300 lines across 11 files.** The other 3,300 lines are pure TypeScript, and none of them changes.

| File | Lines | Hook calls | Notes |
|---|---|---|---|
| `main.tsx` | 104 | 8 | Shell, hash routing, generation check on load and focus, `joinSet()` (pure) |
| `ui.tsx` | 29 | 0 | 4 chips/badges |
| `Markdown.tsx` | 26 | 0 | Wraps `react-markdown`; `isExternalHref()` (pure) |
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

The M2 work in the working tree is also uncommitted: about 20 files, modified and new.

## 2. Gate: should we migrate now?

Pushback: neither the request nor SPEC gives a reason to migrate. SPEC.md:50 still says React 19. React is working, and the screens are small. Write down the reason (bundle size, contributor preference, or something else) before spending a milestone on this.

If the answer is "later", still do steps 0–3 below. CLAUDE.md requires them anyway, and they make the eventual swap mechanical.

## 3. Steps

Each step is one commit on branch `svelte-migration`. Steps 0–3 keep React and change no behavior.

### Step 0: Commit M2

The migration starts from a clean tree. Never mix the two diffs.

### Step 1: Move pure code into `app/src/core/`

- Move these, with their tests: `merge/`, `edit/`, `compute.ts`, `select.ts`, `snapshot.ts`, `api.ts`, `access.ts`, `admin.ts`, `harness.ts`.
- Split the pure functions out of `.tsx` files:
  - `redline.tsx`: `fillBlanks`, `groupHunks` and the types go to `core/redline.ts`.
  - `Markdown.tsx`: `isExternalHref` goes to `core/markdown.ts`.
  - `main.tsx`: `joinSet` goes to `core/route.ts`, next to `parseHash` and `hashFor`.
- Fix the imports.

Check: `grep -r "react" src/core` returns nothing, and `npm test` plus `npm run typecheck` pass.

### Step 2: Move state out of React

- Add `nanostores`. CLAUDE.md names it, and its atoms already satisfy Svelte's store contract, so `$route` works in Svelte with no glue.
- Create `core/state.ts` with these atoms:
  - `route`, synced from `hashchange`
  - `selection` (the `Selection` type in `select.ts`)
  - `joined`
  - `rateLimit`
  - `snapshot`
- Move the `checkGenerations` and focus listener from `Shell`'s `useEffect` into an `init()` in core.
- React reads the atoms through `useStore` from `@nanostores/react`. This is a temporary dev dependency, deleted in step 5.
- Screen-local UI state, such as form fields and open/closed toggles, stays local. Only the four kinds of state CLAUDE.md names move.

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
- Add one spec for the no-raw-HTML rule: a PR body containing `<img onerror>` renders as text.
- Select elements by role and text, never by component structure, so the specs pass on both frameworks.
- Make these specs double as the docs-video scripts where possible, since SPEC §18 already wants those.

Check: everything is green on React. Commit.

### Step 4: Swap the toolchain

- Add `svelte`, `@sveltejs/vite-plugin-svelte` and `svelte-check`.
- Remove all six React dependencies (and `@nanostores/react` in step 5).
- `vite.config.ts`: use the svelte plugin.
- `tsconfig`: drop the `jsx` settings.
- `typecheck` script: run `svelte-check` in addition to `tsc`.
- Vitest: core tests need nothing. Component tests use `svelte/server`'s `render`.

### Step 5: Port the components, leaves first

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
- Render the tree with a recursive `Markdown.svelte` covering paragraph, heading, text, emphasis, strong, delete, inlineCode, code, link (through `isExternalHref`: `rel="noopener noreferrer" target="_blank"` on external links), list/listItem, blockquote, break and thematicBreak.
- Any `html` node renders as escaped text. Unknown nodes render their children.
- Port the `Markdown.test.ts` cases to `svelte/server`. Add a test that raw `<script>` comes out as text.
- `shortcut:` no GFM tables unless SPEC needs them. Add `mdast-util-gfm` if PR bodies use tables.

### Step 6: Clean up

- Delete the `.tsx` files and `@nanostores/react`.
- Update SPEC.md:50 (Stack) and CLAUDE.md (the React wording becomes Svelte).
- Note the move in HANDOFF.

## 4. Verification (before merge)

- [ ] `npm --prefix app test` passes, and all core tests are unchanged.
- [ ] `npm --prefix app run typecheck` passes, including `svelte-check` with 0 errors.
- [ ] The Playwright suite passes. It's the same specs that passed on React in step 3.
- [ ] `uv run tools/check_seed.py …` matches both fixture sets. Merge output must be unchanged.
- [ ] `grep -rn "{@html" app/src` finds nothing.
- [ ] `grep -rn "react" app/src app/package.json` finds nothing.
- [ ] Bundle size from `vite build` is recorded before and after.
- [ ] The Pages workflow still builds, and it still never checks out PR code.

## Risks

- **Combine (529 lines, 21 hooks)** is where `useEffect` → `$effect` timing differences will show up. Port it last, and lean on its Playwright spec.
- **The custom Markdown renderer** is new security-relevant code. It needs the escape test before merge.
- **Uncommitted M2 work:** don't start until it's committed.
