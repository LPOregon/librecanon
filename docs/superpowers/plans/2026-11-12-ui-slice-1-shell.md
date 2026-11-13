# UI Slice 1: Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert `App.svelte` to the DESIGN.md §6 shell (app bar, phone nav, skip link, skeletons, failure/offline/rate-limit blocks, set picker, restyled Nolan-tribute NotFound, SVG favicon, view transitions) with zero behavior change to any screen.

**Architecture:** Markup-only slice. All shell visuals already exist in `ui.css` (`.app-bar`, `.nav`, `.count`, `.skip`, `.skeleton`, `.empty`, `.menu`, print rules); this slice wires them up in `App.svelte`, adds one 6-line route helper in `core/state.ts` (the DESIGN §9-blessed exception to "core untouched"; sync-callback deviation approved 2026-11-12), and keeps the Nolan tribute untouched in copy (restyled to `.empty` only). No screen, core-logic, or snapshot change.

**Tech Stack:** Svelte 5 (`$derived`, `<svelte:window>`), nanostores atoms, native `popover` + `document.startViewTransition` (progressive enhancement), Playwright e2e, `vite build` + `gzip` for sizes.

**Spec:** `docs/design/DESIGN.md` §6 (shell), §8 (Not found keeps the Nolan tribute as `.empty`, Join — shell-excluded), §9 (route transitions), §11–§12 (never-list, builder method); `SPEC.md` §8 (screens; DESIGN wins on appearance); brief in `HANDOFF.md` "UI overhaul" slice 1.

## Global Constraints

- Tokens only: every colour/size/space/radius/duration is a `var(--*)`; scoped `<style>` covers layout only. No literal colours, sizes, or durations.
- `core/` logic untouched except `setRoute` beside the `hashchange` listener (approved deviation, 2026-11-12). No Svelte imports in core, ever.
- No raw HTML from any source; no new dependency; CSP in `app/index.html` unchanged (favicon is same-origin, needs no CSP entry).
- Hash routing preserved exactly; every existing route still renders its existing screen.
- e2e selectors stay role/label-based; no existing test changes (Nolan copy kept).
- NEVER `git add` or `git commit` (operator commits). NEVER log a token or secret.
- Run checks with `set -o pipefail` semantics: `npm run typecheck | tail` masks failures — check the real exit code.

---

### Task 1: Shell e2e (red first)

**Files:**
- Create: `app/e2e/shell.spec.ts`

**Interfaces:**
- Consumes: existing preview server (`npm --prefix app run build` first, then `vite preview --port 4173`); local snapshot has sets `lpo` (15 proposals) and `lp-national`.
- Produces: failing tests that Tasks 2–4 turn green. No production code.

- [ ] **Step 1: Write the new spec**

```ts
import { expect, test } from "@playwright/test";

test("shell has skip link, wordmark and nav with current page marked", async ({ page }) => {
  await page.goto("/#/lpo");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await skip.focus();
  await expect(skip).toBeFocused();
  await expect(page.getByRole("banner").getByRole("link", { name: /LibreCanon/ })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Proposals" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Combined" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Text" })).toBeVisible();
});

test("combined nav carries the selection and badges its count", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2,3");
  const nav = page.getByRole("navigation", { name: "Main" });
  const combined = nav.getByRole("link", { name: /Combined 2/ });
  await expect(combined).toBeVisible();
  expect(await combined.getAttribute("href")).toContain("sel=2,3");
  await expect(combined).toHaveAttribute("aria-current", "page");
});

test("set picker lists every set with counts", async ({ page }) => {
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Choose a body of rules" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Libertarian Party of Oregon.*proposals/ })).toBeVisible();
});

test("unknown route keeps the Nolan tribute in an empty block", async ({ page }) => {
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByText(/David Nolan \(1943–2010\)/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});
```

`Text` label note: the lpo set has one document and no `kind`, so the nav falls back to `Text` per the Task 3 rule. (A set with a single `kind`-carrying document shows that kind instead.)

- [ ] **Step 2: Confirm `rendering.spec.ts` needs no change**

It asserts heading "Page not found" + /David Nolan \(1943–2010\)/ — both kept by the Task 4 restyle. Read it and verify the assertions still match; do not edit the file.

- [ ] **Step 3: Run the new spec, confirm red**

Run: `npm --prefix app run build && (npx --prefix app vite preview --port 4173 --strictPort --host 127.0.0.1 & sleep 2; npx --prefix app playwright test e2e/shell.spec.ts; pkill -f "vite preview")`
Expected: FAIL — no `banner`, no `navigation`, picker heading missing, NotFound not an `.empty` block yet.

---

### Task 2: `setRoute` helper in `core/state.ts`

**Files:**
- Modify: `app/src/core/state.ts` (add `setRoute`, use it in the `hashchange` listener only)

**Interfaces:**
- Consumes: existing `route` atom, `Route` type from `./route`.
- Produces: `setRoute(next: Route): void` — Task 3's shell needs no direct use (all changes flow through the listener), but the export is the seam tests and later slices use.

- [ ] **Step 1: Add the helper and wire the listener**

```ts
/** Set the route inside a same-document view transition when the browser
 *  supports it; otherwise a plain set. Reduced motion is handled in CSS
 *  (ui.css disables view-transition animation), so no JS check is needed.
 *  No tick() here: core never imports Svelte; the transition captures the
 *  microtask-flushed DOM update on its next frame. */
export function setRoute(next: Route): void {
  type Doc = Document & { startViewTransition?: (cb: () => void) => void };
  const d = globalThis.document as Doc | undefined;
  if (typeof d?.startViewTransition === "function") d.startViewTransition(() => route.set(next));
  else route.set(next);
}
```

In `init()`, change only the listener line to:

```ts
window.addEventListener("hashchange", () => setRoute(parseHash(window.location.hash || "#/")));
```

Nothing else in the file changes. `init()`'s initial `route.set` stays a plain set (first paint, nothing to transition from).

- [ ] **Step 2: Typecheck**

Run: `npm --prefix app run typecheck`
Expected: exit 0. (In vitest/node `document` is undefined → plain `route.set`; existing suites cover that path.)

---

### Task 3: `App.svelte` shell

**Files:**
- Modify: `app/src/App.svelte` (full rewrite below; script keeps all existing imports/behavior plus the new ones)

**Interfaces:**
- Consumes: `setRoute` (Task 2, already live in listener — no import needed in App), `hashFor` from `./route`, `loadAccess`/`forgetAccess` from `./access`, `selection`/`rateLimit`/`joined` atoms from `./state`, `DocDef.kind` for the Text label.
- Produces: the §6 shell every later slice builds inside. Behavior contract: identical routes, identical screens, identical snapshot/join flow.

- [ ] **Step 1: Write the new script section**

Keep all existing screen imports. Replace the `core/state` import line with:

```ts
import { joined, rateLimit, route, selection, snapshot } from "./core/state";
import { init } from "./core/state";
import { hashFor, joinSet } from "./core/route";
import { forgetAccess, loadAccess } from "./core/access";
```

Keep `failed`, `snap`, `r`, `j`, `js` exactly as-is. Add after them:

```ts
let online = $state(typeof navigator !== "undefined" ? navigator.onLine : true);

// The set for set-scoped routes; undefined on the picker and unknown routes.
const set = $derived(
  snap && (r.kind === "set" || r.kind === "combine" || r.kind === "proposal" || r.kind === "text" || r.kind === "admin")
    ? (snap.sets.find((s) => s.id === r.set) ?? null)
    : null,
);
// Which nav tab the current route belongs to.
const tab = $derived(
  r.kind === "combine" ? "combine" : r.kind === "text" ? "text" : r.kind === "admin" ? "admin" : "proposals",
);
// Combined keeps the selection while moving between screens.
const selForNav = $derived(r.kind === "combine" ? r.sel : $selection);
// Document-kind label for the Text tab (SPEC §8, DESIGN §6).
const textLabel = $derived(
  set && set.config.documents.length === 1 && set.config.documents[0].kind
    ? set.config.documents[0].kind!
    : "Text",
);
// Person menu state. Roles live server-side (members.yml); the bar only knows
// joined vs not. Full role gating arrives with slice 9 (Join and Admin).
const storedName = $derived(($joined, set ? (loadAccess(set.id)?.name ?? null) : null));
const initials = $derived(
  (storedName ?? "").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase(),
);
const joinHref = $derived(set ? `#/${set.id}/join` : "#/");

function leave() {
  if (!set) return;
  forgetAccess(set.id);
  joined.update((n) => n + 1);
}
```

`onMount` stays exactly as-is (`void init().catch(...)`).

- [ ] **Step 2: Write the new markup**

```svelte
<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />
<a class="skip" href="#content">Skip to content</a>
{#if js}
  <!-- Join deliberately renders with no shell navigation (DESIGN §8). Unchanged. -->
  {#key `${js}:${j}`}
    <Join
      set={js}
      mode={snap!.access}
      onDone={() => {
        joined.set(j + 1);
        window.location.hash = `#/${js}`;
      }}
    />
  {/key}
{:else}
  <header class="app-bar">
    <a class="wordmark" href="#/"><span><i>Libre</i>Canon</span></a>
    {#if set}
      {#if snap!.sets.length > 1}
        <a class="set-name" href="#/">{set.config.name}</a>
      {:else}
        <span class="set-name">{set.config.name}</span>
      {/if}
      <nav class="nav" aria-label="Main">
        <a href={`#/${set.id}`} aria-current={tab === "proposals" ? "page" : undefined}>
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5h12M4 10h12M4 15h8" /></svg>
          Proposals
        </a>
        <a
          href={hashFor({ kind: "combine", set: set.id, sel: selForNav })}
          aria-current={tab === "combine" ? "page" : undefined}
        >
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3v5a5 5 0 0 0 5 5v4M15 3v5a5 5 0 0 1-5 5" /></svg>
          Combined{#if selForNav.ids.length > 0} <span class="count">{selForNav.ids.length}</span>{/if}
        </a>
        <a href={`#/${set.id}/text`} aria-current={tab === "text" ? "page" : undefined}>
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3h10v14H5zM8 7h4M8 10h4" /></svg>
          {textLabel}
        </a>
        {#if storedName}
          <a href={`#/${set.id}/admin`} aria-current={tab === "admin" ? "page" : undefined}>
            <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="3" /><path d="M4 17a6 6 0 0 1 12 0" /></svg>
            Admin
          </a>
        {/if}
      </nav>
      {#if storedName}
        <button class="avatar" popovertarget="person-menu" aria-label={`Signed in as ${storedName}. Open account menu.`}>
          {initials}
        </button>
        <div id="person-menu" class="menu" popover>
          <span class="meta">{storedName}</span>
          <button onclick={leave}>Leave</button>
        </div>
      {:else}
        <a class="btn is-plain" href={joinHref}>Sign in</a>
      {/if}
    {/if}
  </header>
  <div id="content">
    {#if failed}
      {@const limited = $rateLimit.blockedUntil > Date.now()}
      <main>
        <div class="empty" role="alert">
          {#if !online}
            <h1 class="lead">You’re offline.</h1>
            <p>Connect to load the committee’s record, then try again.</p>
          {:else if limited}
            <h1 class="lead">Slowing down for a minute.</h1>
            <p>GitHub asked us to wait before asking for more. Try again shortly.</p>
          {:else}
            <h1 class="lead">Couldn’t read the record.</h1>
            <p>The snapshot didn’t load. Check your connection and try again.</p>
          {/if}
          <button class="btn" onclick={() => window.location.reload()}>Retry</button>
        </div>
      </main>
    {:else if !snap}
      <main role="status" aria-label="Loading">
        <span class="visually-hidden">Loading…</span>
        <span class="skeleton is-title" aria-hidden="true"></span>
        <span class="skeleton is-row" aria-hidden="true"></span>
        <span class="skeleton is-row" aria-hidden="true"></span>
        <span class="skeleton is-row" aria-hidden="true"></span>
        <span class="skeleton is-row" aria-hidden="true"></span>
      </main>
    {:else if r.kind === "picker"}
      <main>
        <h1>Choose a body of rules</h1>
        <ul class="picker">
          {#each snap.sets as s (s.id)}
            {@const open = s.proposals.filter((p) => p.state === "open").length}
            <li>
              <a href={`#/${s.id}`}>
                <span class="picker-name">{s.config.name}</span>
                <span class="meta">
                  {s.config.documents.length}
                  {s.config.documents.length === 1 ? "document" : "documents"} · {open}
                  {open === 1 ? "proposal" : "proposals"}
                </span>
              </a>
            </li>
          {/each}
        </ul>
      </main>
    {:else if !set}
      <NotFound />
    {:else}
      <!-- A screen is remounted when the set changes, so state seeded from `set` never outlives it. -->
      {#key set.id}
        {#if r.kind === "set"}
          <Proposals {set} />
        {:else if r.kind === "combine"}
          <Combine {set} sel={r.sel} />
        {:else if r.kind === "proposal"}
          {#key r.id}
            <Proposal {set} id={r.id} />
          {/key}
        {:else if r.kind === "text"}
          <Bylaws {set} doc={r.doc} />
        {:else if r.kind === "admin"}
          <Admin {set} />
        {:else}
          <Proposals {set} />
        {/if}
      {/key}
    {/if}
  </div>
{/if}
```

Notes the implementer must honor: `snap!` is safe — the header-with-set branch only renders when `snap` is non-null (the `!snap` branch returns earlier; `js` branch has `snap` via existing `snap.access` usage). `aria-current={... ? "page" : undefined}` removes the attribute when inactive. Icon paths are copied verbatim from `design.html` (reference, not new art). `set-name` is an `<a>` only when several sets exist (it opens the picker), else a `<span>` — both classes already exist in `ui.css`.

- [ ] **Step 3: Add the scoped styles**

Only two classes are new (everything else is `ui.css`). Tokens only:

```css
<style>
  .avatar {
    width: 2rem;
    height: 2rem;
    margin-left: auto;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-pill);
    background: transparent;
    color: var(--ink);
    font: 600 var(--t-small) / 1 var(--sans);
    cursor: pointer;
  }
  .picker {
    list-style: none;
    margin: var(--s-6) 0 0;
    padding: 0;
    display: grid;
    gap: var(--s-4);
    max-width: 40rem;
  }
  .picker a {
    display: block;
    padding: var(--s-5);
    background: var(--surface);
    border-radius: var(--r-2);
    text-decoration: none;
  }
  .picker a:hover {
    outline: 2px solid var(--line-strong);
  }
  .picker-name {
    display: block;
    margin-bottom: var(--s-1);
    font: 600 var(--t-title) / 1.3 var(--serif);
    color: var(--ink);
  }
</style>
```

`.nav` already pushes itself right (`margin-inline: auto 0`); the person menu / Sign in follows it. On phones the bar uses `justify-content: space-between` — wordmark, set name, avatar flow correctly with no extra rule.

- [ ] **Step 4: Typecheck + unit tests**

Run: `npm --prefix app run typecheck && npm --prefix app test`
Expected: exit 0, all suites green (no screen changed, so no unit-test change).

---

### Task 4: NotFound tribute restyle, favicon, host page

**Files:**
- Modify: `app/src/screens/NotFound.svelte` (restyle to `.empty`, keep all content)
- Create: `app/public/favicon.svg`
- Modify: `app/index.html` (one `<link>` line; CSP untouched)

**Interfaces:**
- Consumes: `.empty` / `.lead` / `.meta` from `ui.css` (exist); `nolan.jpg` stays.
- Produces: DESIGN §8 "Not found" (tribute in an `.empty` block). `h1.lead` keeps an `h1` on the route (the 360-scroll specs require a visible heading).

- [ ] **Step 1: Rewrite `NotFound.svelte`**

```svelte
<script lang="ts">
  // Unknown routes land here: David Nolan (1943–2010), who founded the
  // Libertarian Party in 1971. Photo via Wikimedia Commons (CC BY-SA).
</script>

<main>
  <div class="empty">
    <h1 class="lead">Page not found</h1>
    <img src="./nolan.jpg" alt="David Nolan" width="198" height="254" />
    <p class="memorial">In memory of David Nolan (1943–2010), who founded the Libertarian Party in 1971.</p>
    <p class="meta">
      Photograph via <a href="https://commons.wikimedia.org/wiki/File:David_Nolan.jpg" target="_blank" rel="noopener noreferrer">Wikimedia Commons</a>,
      CC&nbsp;BY-SA.
    </p>
    <p><a href="#/">Back to the start</a></p>
  </div>
</main>

<style>
  img {
    border: 1px solid var(--line);
  }
  .memorial {
    font: 400 var(--t-read) / 1.65 var(--serif);
  }
</style>
```

Same copy, same photo, same attribution, same link text as before — only the layout changes (`.empty` block, hairline border instead of radius). The old `max-width`/`radius` rule goes with the old style.

- [ ] **Step 2: Create `app/public/favicon.svg`**

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#fed000"/><text x="16" y="23" font-family="Georgia,serif" font-size="20" font-weight="bold" text-anchor="middle" fill="#231f20">§</text></svg>
```

Gold square + black § = the §6 wordmark mark. No emoji, no new dependency.

- [ ] **Step 3: Link it in `app/index.html`**

Insert inside `<head>`, after the viewport meta:

```html
<link rel="icon" type="image/svg+xml" href="./favicon.svg" />
```

- [ ] **Step 4: Run checks, confirm tribute references intact**

Run: `npm --prefix app run typecheck && npm --prefix app test`
Expected: exit 0. Confirm nothing lost: `rg -i nolan app/src/screens/NotFound.svelte app/public/nolan.jpg app/e2e/rendering.spec.ts` returns all three.

---

### Task 5: Screenshots, full verification, report

**Files:** none (read-only). Screenshots go to `app/test-results/slice-1/` (gitignored scratchpad, never committed).

**Interfaces:**
- Consumes: Tasks 1–4 complete, `npm --prefix app run build` output, preview server.
- Produces: the DESIGN §12 report (files changed, test changes + why, gz sizes, screenshot paths, open questions).

- [ ] **Step 1: Write the screenshot script**

Create `app/test-results/slice-1/shots.mjs` (throwaway; deleted after the report):

```js
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

mkdirSync("app/test-results/slice-1", { recursive: true });
const browser = await chromium.launch();
for (const theme of ["light", "dark"]) {
  const ctx = await browser.newContext({ colorScheme: theme });
  // Normal states.
  for (const [w, h] of [[390, 844], [820, 1180], [1440, 900]]) {
    const page = await ctx.newPage({ viewport: { width: w, height: h } });
    for (const [route, name] of [["/#/lpo", "set"], ["/#/", "picker"], ["/#/nope", "notfound"], ["/#/lpo/combine?sel=2,3", "combine"]]) {
      await page.goto(`http://127.0.0.1:4173/${route}`);
      await page.waitForSelector("h1");
      await page.screenshot({ path: `app/test-results/slice-1/${name}-${w}-${theme}.png` });
    }
    await page.close();
  }
  // Loading skeleton: hold the snapshot, shoot mid-flight.
  {
    const page = await ctx.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/data/snapshot.json", async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await page.goto("http://127.0.0.1:4173/#/lpo");
    await page.waitForSelector(".skeleton.is-title");
    await page.screenshot({ path: `app/test-results/slice-1/skeleton-1440-${theme}.png` });
    await page.close();
  }
  // Failure block: refuse the snapshot.
  {
    const page = await ctx.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/data/snapshot.json", (route) => route.abort("failed"));
    await page.goto("http://127.0.0.1:4173/#/lpo");
    await page.waitForSelector(".empty[role=alert]");
    await page.screenshot({ path: `app/test-results/slice-1/failure-1440-${theme}.png` });
    await page.close();
  }
  await ctx.close();
}
await browser.close();
```

- [ ] **Step 2: Build, serve, shoot, look**

Run:
```bash
npm --prefix app run build
(npx --prefix app vite preview --port 4173 --strictPort --host 127.0.0.1 & sleep 2; node app/test-results/slice-1/shots.mjs; pkill -f "vite preview")
```

Open every PNG in `app/test-results/slice-1/` (28 files) and check against the DESIGN §12 list: squint test (one text column, at most one gold thing — the shell itself has no gold button; Combined badge is a count, not a button); tokens only; serif/sans split (screens are still unconverted — interface serif/sans violations in *screen* content belong to later slices, but the *shell* must already be correct); one `h1`, heading order; ids/titles alignment n/a (slice 3); 390px no h-scroll, targets ≥ 44px, bottom nav clear of content; dark theme contrast; tab order + visible focus + Esc (popover) + focus return; skeleton/failure/empty states present; reduced-motion (emulate in one pass: transitions off); nothing from §11 (no second gold button — Sign in is `is-plain`; gold text on light — none; boxes-in-boxes — picker row is a single ground, no border).

- [ ] **Step 3: Full suite + sizes**

Run (rebuild first — e2e runs against the built app):
```bash
npm --prefix app test
npm --prefix app run build
npm --prefix app run e2e
gzip -c app/dist/assets/*.js | wc -c
gzip -c app/dist/assets/*.css | wc -c
find app/dist -name "*.woff2" -exec cat {} + | wc -c
```

Expected: typecheck 0, vitest green, Playwright green (slice-0 baseline plus 4 new shell tests, zero modified). Record the three byte counts against the slice-0 baseline (JS 80.8 KB gz, CSS 6.6 KB gz, woff2 149 KB): shell adds markup only, JS delta should be near zero.

- [ ] **Step 4: Report (no commit)**

Report: files changed; test changes (4 added, 0 modified) and why; the three sizes; screenshot paths; anything unsure. Open question for the reviewer: Reports has no screen and no nav entry — which slice builds it?
