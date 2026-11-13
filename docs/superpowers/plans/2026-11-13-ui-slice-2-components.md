# UI Slice 2: Shared Components Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert the five shared components to the DESIGN.md system (`Icon`, `StatusChip`, `IdChip`, `ProcBadge`, `BehindBadge`), add the four overlay/view helpers (`Seg`, `Toast`, `Sheet`, `Popover`), turn Not found into the Nolan Chart easter egg, and fix the phone set-name ellipsis — with zero behavior change to any screen.

**Architecture:** Components slice. `ui.css` already holds every class this slice needs (`.chip` + variants, `.id`, `.seg`, `.toast`, `dialog.sheet`, `[popover].menu`); this slice wires Svelte components to those classes, updates the four existing call sites' props, and makes one minimal core touch (the `easterEggs` flag following the exact `minorityReport` precedent) so Not found can obey the instance setting. No screen layout, core-logic, or seed change.

**Tech Stack:** Svelte 5 (`$props`, `$derived`, snippets, `use:` actions), nanostores atoms, native `popover` + `<dialog>`, Vitest reader tests, Playwright e2e with snapshot interception.

**Spec:** `docs/design/DESIGN.md` §3 (chip mapping), §5 (space/shape/icons), §6 (shell icons, person menu), §7 (row/chip/seg/sheet/popover/toast), §8 (Not found = Nolan Chart; Text/Easter eggs), §11–§12; `SPEC.md` §5 (statuses), §8 (easter eggs, `easter_eggs: false`); brief in `HANDOFF.md` "UI overhaul" slice 2.

## Global Constraints

- Tokens only: every colour/size/space/radius/duration is a `var(--*)`; scoped `<style>` covers layout only. No literal colours, sizes, or durations.
- `core/` logic untouched except the `easterEggs` flag (same path as `minorityReport`: `parseInstanceYml` → reader emit → `Snapshot` type). No Svelte imports in core, ever.
- No raw HTML from any source; the chart SVG is static hand-written markup. No new dependency. CSP unchanged.
- Hash routing and every screen's behavior preserved exactly. `old-row` stays (slice 3 renames it back).
- e2e selectors stay role/label-based. Test-results and screenshots go to the temp session scratchpad (`$SCRATCH`, `mktemp -d` per session, purged after close) — never the repo, never `/tmp/slice-N`.
- NEVER `git add` or `git commit` (operator commits). NEVER log a token or secret.
- Run checks with `set -o pipefail` semantics; check real exit codes.

---

### Task 1: E2E red-first (chart, flag-off, chip mapping, set-name)

**Files:**
- Modify: `app/e2e/shell.spec.ts` (replace tribute test with chart test; add flag-off test)
- Modify: `app/e2e/rendering.spec.ts` (replace Nolan test with chart test)
- Create: `app/e2e/components.spec.ts` (chip mapping + vote via interception; set-name truncation)

**Interfaces:**
- Consumes: preview server (`npm --prefix app run build` first; Playwright starts its own preview). Local snapshot: lpo set, `recommended` status has `in_package: true`.
- Produces: failing tests that Tasks 3–5 turn green. No production code.

- [ ] **Step 1: Replace the tribute tests with chart tests**

In `shell.spec.ts`, replace the whole `"unknown route keeps the Nolan tribute in an empty block"` test with:

```ts
test("unknown route shows the Nolan Chart", async ({ page }) => {
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "You’re off the chart." })).toBeVisible();
  await expect(page.getByRole("img", { name: "The Nolan Chart, with a point outside it" })).toBeVisible();
  await expect(page.getByText(/after David Nolan \(1943–2010\)/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});

test("unknown route is plain with easter eggs off", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.easterEggs = false;
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("img", { name: "The Nolan Chart, with a point outside it" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});
```

In `rendering.spec.ts`, replace the whole `"unknown set shows the Nolan tribute"` test with the first test above (chart variant only, same body).

- [ ] **Step 2: Write `app/e2e/components.spec.ts`**

```ts
import { expect, test } from "@playwright/test";

test("decided chip carries its vote", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const set = json.sets.find((s: { id: string }) => s.id === "lpo");
    const p = set.proposals[0];
    p.status = "recommended";
    p.statusHistory = [{ status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } }];
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/lpo");
  const chip = page.locator("main .chip.is-gold").first();
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("Recommended");
  await expect(chip).toContainText("9–3–1");
});

test("phone set name truncates to one line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/lpo");
  const name = page.getByRole("banner").locator(".set-name");
  await expect(name).toBeVisible();
  const flat = await name.evaluate((e) => ({
    wrap: getComputedStyle(e).whiteSpace,
    fits: e.scrollWidth <= e.clientWidth + 1,
  }));
  expect(flat.wrap).toBe("nowrap");
  expect(flat.fits).toBe(true);
});
```

- [ ] **Step 3: Run the new specs, confirm red**

Run (from `/Users/mls/src/bylaws/app`; replace `$SCRATCH` with the session's `mktemp -d` dir):
`npx playwright test e2e/shell.spec.ts e2e/rendering.spec.ts e2e/components.spec.ts --output=$SCRATCH/e2e-slice-2`
Expected: FAIL — no chart (photo tribute still there), no `easterEggs` handling, chips are old `.status-chip`, set name wraps.

---

### Task 2: `easterEggs` flag (the one core touch)

**Files:**
- Modify: `app/src/core/snapshot.ts` (`Snapshot` type)
- Modify: `app/src/core/read.ts` (`Instance` type, `parseInstanceYml`, reader emit)
- Modify: `app/src/core/read.test.ts` (parse + emit cases)

**Interfaces:**
- Consumes: `parseInstanceYml` (exported), `read()` test helper accepting `{ instance }` (string|null; precedent: `read({ instance: null })`).
- Produces: `Snapshot.easterEggs?: boolean` (absent = on, so seed snapshots need no change); `Instance.easterEggs: boolean`. Worker safety: `app/worker/proposals.ts` destructures only `{ sets }` — additive field, no change needed.

- [ ] **Step 1: Add the type field**

In `snapshot.ts`, after the `minorityReport` line of `Snapshot`:

```ts
  /** From librecanon.yml (SPEC.md §8); absent in a seed-built snapshot, which means on. */
  easterEggs?: boolean;
```

- [ ] **Step 2: Parse, validate, emit in `read.ts`**

`Instance` type (after `bots: string[];`):

```ts
  easterEggs: boolean;
```

In `parseInstanceYml`, after the `bots` validation, before the `mr` lines:

```ts
  const ee = y["easter_eggs"] === undefined ? true : y["easter_eggs"];
  if (typeof ee !== "boolean") throw new Error("librecanon.yml: `easter_eggs` must be true or false");
```

Add `easterEggs: ee` to the returned object. In the reader emit (beside `access: instance.access,`):

```ts
    easterEggs: instance.easterEggs,
```

- [ ] **Step 3: Extend `read.test.ts`**

Append a new describe block (do not touch the shared `INSTANCE_YML` fixture):

```ts
describe("readSnapshot: easter eggs flag", () => {
  it("defaults on when librecanon.yml has no easter_eggs", () => {
    expect(parseInstanceYml("v: 1\nsets: [lpo]\n").easterEggs).toBe(true);
  });

  it("passes false through to the snapshot", async () => {
    const { snap } = read({
      instance: "v: 1\nsets: [lpo]\neaster_eggs: false\n",
      pulls: [],
      files: {},
      compares: {},
    });
    expect((await snap).easterEggs).toBe(false);
  });

  it("refuses a non-boolean easter_eggs", () => {
    expect(() => parseInstanceYml("v: 1\nsets: [lpo]\neaster_eggs: 2\n")).toThrow(/easter_eggs/);
  });
});
```

`parseInstanceYml` needs importing in the test file (it is exported from `./read`; check the current import block and extend it — the file imports from `./harness`, `./merge/difflib`, `./merge/merge` today).

- [ ] **Step 4: Run core checks**

Run: `npm --prefix app run typecheck && npm --prefix app test`
Expected: exit 0; existing happy-path assertions use field checks (`toBe`/`toEqual` on fields, one `toMatchObject` on a proposal), so the additive snapshot field breaks nothing. If any `toEqual` on the whole snapshot surfaces, update that assertion to the new field (list it in the report).

---

### Task 3: `Icon` + the four chips (with caller updates)

**Files:**
- Create: `app/src/Icon.svelte`
- Modify: `app/src/StatusChip.svelte` (new API), `app/src/IdChip.svelte`, `app/src/ProcBadge.svelte`, `app/src/BehindBadge.svelte`
- Modify callers: `app/src/App.svelte` (nav icons → `Icon`), `app/src/screens/Proposals.svelte` (StatusChip + warn), `app/src/screens/Proposal.svelte` (StatusChip), `app/src/screens/Bylaws.svelte` (StatusChip ×2)
- Leave for their slices: `Combine.svelte` ProcBadge/BehindBadge/IdChip call sites (props stay compatible: `warn` defaults false, classes change neutral → neutral).

**Interfaces:**
- Consumes: `StatusDef`, `StatusEntry` types from `core/snapshot`; `procedureFor` return `{ label, detail }` (unchanged); `set.config.statuses`, `set.config.documents[].default_rule` (both already in every caller via `set`).
- Produces: `<Icon name="proposals"|"combine"|"text"|"admin"|"close" />`; `<StatusChip def entry withdrawn />`; `<IdChip id />` (span.id); `<ProcBadge label detail warn? />`; `<BehindBadge onto result />` (chip classes, same text).

- [ ] **Step 1: Write `Icon.svelte`**

```svelte
<script lang="ts">
  const PATHS = {
    proposals: "M4 5h12M4 10h12M4 15h8",
    combine: "M5 3v5a5 5 0 0 0 5 5v4M15 3v5a5 5 0 0 1-5 5",
    text: "M5 3h10v14H5zM8 7h4M8 10h4",
    close: "M5 5l10 10M15 5L5 15",
  } as const;
  let { name }: { name: keyof typeof PATHS | "admin" } = $props();
</script>

<svg class="icon" viewBox="0 0 20 20" aria-hidden="true">
  {#if name === "admin"}
    <circle cx="10" cy="7" r="3" /><path d="M4 17a6 6 0 0 1 12 0" />
  {:else}
    <path d={PATHS[name]} />
  {/if}
</svg>
```

Path data copied verbatim from `design.html` and the slice-1 nav (the reference, not new art).

- [ ] **Step 2: Rewrite the four chips**

`StatusChip.svelte` (replaces the `label`-only API; no scoped style — `.chip` lives in `ui.css`):

```svelte
<script lang="ts">
  import type { StatusDef, StatusEntry } from "./core/snapshot";

  let { def, entry = null, withdrawn = false }: { def: StatusDef | null; entry?: StatusEntry | null; withdrawn?: boolean } = $props();

  const vote = $derived(entry?.tally ? `${entry.tally.yes}–${entry.tally.no}–${entry.tally.abstain}` : null);
  const cls = $derived(
    withdrawn ? "chip is-off" : !def ? "chip" : def.in_package || def.enables_fold ? "chip is-gold" : def.roles?.length ? "chip is-decided" : "chip",
  );
  const label = $derived(withdrawn ? "Withdrawn" : (def?.label ?? "Unknown"));
</script>

<span class={cls} title={vote ? `${label} ${vote}` : label}>
  {label}{#if vote} <span class="vote">{vote}</span>{/if}
</span>
```

Mapping is DESIGN §3 verbatim. `without_objection` / `as_amended` suffixes need unbuilt core fields — the chip shows label + tally only (stated boundary, not a placeholder: later slices extend `vote`, nothing here changes).

`IdChip.svelte`:

```svelte
<script lang="ts">
  let { id }: { id: string } = $props();
</script>

<span class="id">#{id}</span>
```

No scoped style (`.id` is in `ui.css`; wrapping link stays with the caller).

`ProcBadge.svelte` (same props + optional `warn`; neutral look unchanged when absent):

```svelte
<script lang="ts">
  let { label, detail, warn = false }: { label: string; detail?: string; warn?: boolean } = $props();
</script>

{#if label}
  <span class={warn ? "chip is-warn" : "chip"} title={detail}>{label}</span>
{/if}
```

`BehindBadge.svelte` (same props and text, chip classes; `.is-warn` only when it needs attention):

```svelte
<script lang="ts">
  let { onto, result }: { onto: string; result: "rebased" | "conflict" | "empty" } = $props();
  const where = $derived(onto === "main" ? "current main" : `#${onto}`);
  const text = $derived(
    result === "rebased"
      ? `Shown rebased onto ${where}. Update to make this permanent.`
      : result === "empty"
        ? "Already in main."
        : `Conflicts with newer ${where}: update needed.`,
  );
</script>

<span class={result === "empty" ? "chip" : "chip is-warn"} title={text}>{text}</span>
```

- [ ] **Step 3: Update the callers**

`App.svelte` nav: replace the four inline `<svg class="icon" …>…</svg>` blocks with `<Icon name="proposals" />`, `<Icon name="combine" />`, `<Icon name="text" />`, `<Icon name="admin" />`; add `import Icon from "./Icon.svelte";`. Nothing else in the file changes.

`Proposals.svelte` row snippet: replace

```svelte
<StatusChip label={isWithdrawn(p) ? "Withdrawn" : labelById(p.status)} />
```

with

```svelte
{@const def = set.config.statuses.find((s) => s.id === p.status) ?? null}
{@const entry = p.statusHistory.filter((h) => h.status === p.status).at(-1) ?? null}
<StatusChip {def} {entry} withdrawn={isWithdrawn(p)} />
```

and replace `<ProcBadge label={proc.label} detail={proc.detail} />` with

```svelte
{@const defRule = first ? set.config.documents.find((d) => d.id === first.docId)?.default_rule : undefined}
<ProcBadge label={proc.label} detail={proc.detail} warn={!!proc.label && proc.label !== defRule?.label} />
```

If `labelById` loses its last use in the file, delete the helper (dead code is not kept for later slices).

`Proposal.svelte` (line ~92): same `def`/`entry` pattern for its `proposal`:

```svelte
{@const def = set.config.statuses.find((s) => s.id === proposal.status) ?? null}
{@const entry = proposal.statusHistory.filter((h) => h.status === proposal.status).at(-1) ?? null}
<StatusChip {def} {entry} withdrawn={isWithdrawn(proposal)} />
```

Check the file's `isWithdrawn` import/usage and keep it.

`Bylaws.svelte` (two `StatusChip label={statuses.get(...)!}` sites): replace the label map with a def map (`set.config.statuses.find(...)`), pass `{def}` with no entry (table-of-contents rows show the label alone per DESIGN §8 Text — margin ids, not votes). Keep the surrounding markup identical.

- [ ] **Step 4: Typecheck + unit tests**

Run: `npm --prefix app run typecheck && npm --prefix app test`
Expected: exit 0, 268+ green (plus any Task 2 additions).

---

### Task 4: `Seg`, `Toast`, `Sheet`, `Popover` (+ person-menu adoption)

**Files:**
- Create: `app/src/Seg.svelte`, `app/src/Toast.svelte`, `app/src/Sheet.svelte`, `app/src/Popover.svelte`
- Modify: `app/src/App.svelte` (person menu panel → `Popover`; button and behavior unchanged)

**Interfaces:**
- Consumes: `Icon` (Task 3, for the Sheet close button); Svelte `Snippet` type; existing `.seg`/`.toast`/`dialog.sheet`/`[popover].menu` classes.
- Produces: `<Seg name options value onchange />`; `<Toast message />`; `<Sheet bind:dialog title footer?>` + `dialog?.showModal()` pattern for slices 5/8; `<Popover id>` + exported `place` action. `Seg`/`Toast`/`Sheet` land with no callers yet (adopted slices 3/5/8 — stated here so no later slice invents a second convention).

- [ ] **Step 1: Write the four helpers**

`Seg.svelte` (structure mirrors `design.html` lines 163–168):

```svelte
<script lang="ts">
  let {
    name,
    options,
    value,
    onchange,
  }: { name: string; options: { value: string; label: string }[]; value: string; onchange: (value: string) => void } = $props();
</script>

<fieldset class="seg">
  <legend class="visually-hidden">{name}</legend>
  {#each options as o (o.value)}
    <label><input type="radio" name={name} value={o.value} checked={o.value === value} onchange={() => onchange(o.value)} />{o.label}</label>
  {/each}
</fieldset>
```

`Toast.svelte` (caller owns the 6 s timer; precedent: Combine's tanstaafl block):

```svelte
<script lang="ts">
  let { message }: { message: string | null } = $props();
</script>

{#if message}
  <div class="toast" role="status">{message}</div>
{/if}
```

`Sheet.svelte` (structure mirrors the `design.html` dialog demo):

```svelte
<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let {
    title,
    children,
    footer = null,
    onclose,
    dialog = $bindable<HTMLDialogElement | undefined>(undefined),
  }: {
    title: string;
    children: Snippet;
    footer?: Snippet | null;
    onclose?: () => void;
    dialog?: HTMLDialogElement | undefined;
  } = $props();
</script>

<dialog class="sheet" bind:this={dialog} onclose={() => onclose?.()}>
  <header>
    <h2>{title}</h2>
    <button class="btn is-plain is-icon" aria-label="Close" onclick={() => dialog?.close()}><Icon name="close" /></button>
  </header>
  <div class="body">{@render children()}</div>
  {#if footer}<footer>{@render footer()}</footer>{/if}
</dialog>
```

Caller pattern (for slices 5/8, no caller yet): `let dlg: HTMLDialogElement | undefined = $state();` + `<Sheet bind:dialog={dlg} title="…">…</Sheet>` + `dlg?.showModal()`.

`Popover.svelte` (panel + positioning action; caller keeps its own invoker button):

```svelte
<script module lang="ts">
  /** Pin a native popover under its invoker (DESIGN §7: rect math, no library). */
  export function place(node: HTMLElement): void {
    const btn = document.querySelector(`[popovertarget="${node.id}"]`);
    const r = (btn as HTMLElement | null)?.getBoundingClientRect();
    if (!r) return;
    node.style.position = "fixed";
    node.style.inset = "auto";
    node.style.top = `${r.bottom + 8}px`;
    node.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - node.offsetWidth - 8))}px`;
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  let { id, children }: { id: string; children: Snippet } = $props();
</script>

<div {id} class="menu" popover use:place>{@render children()}</div>
```

- [ ] **Step 2: Adopt `Popover` in the App person menu**

Replace

```svelte
<div id="person-menu" class="menu" popover>
  <span class="meta">{storedName}</span>
  <button onclick={leave}>Leave</button>
</div>
```

with

```svelte
<Popover id="person-menu">
  <span class="meta">{storedName}</span>
  <button onclick={leave}>Leave</button>
</Popover>
```

plus `import Popover from "./Popover.svelte";`. The avatar button, `aria-label`, and `Leave` behavior are untouched.

- [ ] **Step 3: Typecheck**

Run: `npm --prefix app run typecheck`
Expected: exit 0.

---

### Task 5: Not found → Nolan Chart, phone set-name fix, `nolan.jpg` deletion

**Files:**
- Modify: `app/src/screens/NotFound.svelte` (chart + flag-off branch)
- Modify: `app/src/ui.css` (phone `.set-name` rule only)
- Delete: `app/public/nolan.jpg`

**Interfaces:**
- Consumes: `$snapshot.easterEggs` (Task 2; absent = on); `.empty`/`.lead`/`.meta` classes (exist).
- Produces: DESIGN §8 Not found verbatim (lead, 160 px chart, meta credit, link; off-variant lead + link only).

- [ ] **Step 1: Rewrite `NotFound.svelte`**

```svelte
<script lang="ts">
  import { snapshot } from "../core/state";

  // With easter_eggs: false this page is a plain lead + link (SPEC §8).
  const off = $derived(($snapshot?.easterEggs ?? true) === false);
</script>

<main>
  {#if off}
    <div class="empty">
      <h1 class="lead">Page not found</h1>
      <p><a href="#/">Back to the start</a></p>
    </div>
  {:else}
    <div class="empty">
      <h1 class="lead">You’re off the chart.</h1>
      <svg class="chart" width="160" height="160" viewBox="0 0 160 160" role="img" aria-label="The Nolan Chart, with a point outside it">
        <line class="axis" x1="80" y1="10" x2="80" y2="150" />
        <line class="axis" x1="10" y1="80" x2="150" y2="80" />
        <polygon class="diamond" points="80,10 150,80 80,150 10,80" />
        <circle class="dot" cx="128" cy="32" r="5" />
      </svg>
      <p class="meta">The Nolan Chart, after David Nolan (1943–2010), who founded the Libertarian Party in 1971.</p>
      <p><a href="#/">Back to the start</a></p>
    </div>
  {/if}
</main>

<style>
  .chart .diamond {
    fill: none;
    stroke: var(--ink);
    stroke-width: 1.5px;
  }
  .chart .axis {
    stroke: var(--ink);
    stroke-width: 1px;
  }
  .chart .dot {
    fill: var(--gold);
  }
</style>
```

Geometry check (in the report, not the file): at x=128 the diamond edge runs y 58–102; the dot at (128, 32) sits clearly outside it. No labels on the chart. `h1.lead` keeps an `h1` on the route (360-scroll specs).

- [ ] **Step 2: Fix the phone set-name (one line, ellipsis, no underline)**

In `app/src/ui.css`, inside `@media (width < 48rem)`, replace

```css
  .set-name {
    border: 0;
    padding: 0;
  }
```

with

```css
  .set-name {
    border: 0;
    padding: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-decoration: none;
  }
```

(`min-width: 0` lets the flex child shrink; the global link underline is removed for this one element per the brief. This is the user-ordered exception to "gold underline on links" — links elsewhere keep it.)

- [ ] **Step 3: Delete the photo, verify zero references**

Run: `rm app/public/nolan.jpg && rg -i nolan app/ docs/design/DESIGN.md SPEC.md HANDOFF.md`
Expected: matches only in DESIGN §8, SPEC §8, HANDOFF slice-2 brief, and the new `NotFound.svelte` credit line + tests. Then: `npm --prefix app run typecheck && npm --prefix app test` → exit 0.

---

### Task 6: Screenshots, full verification, report

**Files:** none (read-only). Screenshots + e2e `--output` go to `$SCRATCH` (temp session scratchpad, purged after close — open and review everything before the session ends).

**Interfaces:**
- Consumes: Tasks 1–5 complete, `npm --prefix app run build` output, preview server.
- Produces: the DESIGN §12 report (files changed, test changes + why, gz sizes, screenshot paths, open questions).

- [ ] **Step 1: Write the screenshot script**

Create `$SCRATCH/shots-slice-2.mjs` (throwaway; scratchpad purges itself):

```js
import { chromium } from "@playwright/test";

const OUT = process.env.SCRATCH;
const browser = await chromium.launch();
for (const theme of ["light", "dark"]) {
  for (const [w, h] of [[390, 844], [820, 1180], [1440, 900]]) {
    const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    for (const [route, name, sel] of [
      ["/#/lpo", "set", 'h1:has-text("Libertarian Party of Oregon")'],
      ["/#/lpo/combine?sel=2,3", "combine", "h1"],
      ["/#/lpo/p/1", "proposal", "h1"],
      ["/#/lpo/text", "text", "h1"],
      ["/#/nope", "notfound", '.empty h1:has-text("You’re off the chart.")'],
    ]) {
      await page.goto(`http://127.0.0.1:4173/${route}`);
      await page.waitForSelector(sel);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/slice-2/${name}-${w}-${theme}.png` });
    }
    await ctx.close();
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.route("**/data/snapshot.json", async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      json.easterEggs = false;
      await route.fulfill({ response: res, json });
    });
    await page.goto("http://127.0.0.1:4173/#/nope");
    await page.waitForSelector('.empty h1:has-text("Page not found")');
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/slice-2/notfound-off-1440-light.png` });
    await ctx.close();
  }
}
await browser.close();
```

(40 files. The `waitForTimeout(400)` settles same-document hash routing — lesson from slice 1, where bare `waitForSelector("h1")` captured the previous screen.)

- [ ] **Step 2: Build, serve, shoot, look**

Run (from `/Users/mls/src/bylaws/app`):

```bash
npm run build
(npx vite preview --port 4173 --strictPort --host 127.0.0.1 & sleep 3; node $SCRATCH/shots-slice-2.mjs; pkill -f "vite preview")
```

Open every PNG under `$SCRATCH/slice-2/` and check against the DESIGN §12 list, with slice-2 eyes: chips use `.chip` variants only (no `.status-chip`/`.proc-badge`/`<code>`/`<small>` remnants — view-source spot check one row); decided chips carry votes where seeded tallies exist (seed histories are empty, so expect label-only chips — the vote path is covered by the interception test, say so); phone set name is one line with ellipsis and no underline; chart matches §8 (diamond, hairlines, gold dot outside, no labels); dark theme: gold dot not garish, chip washes visible; 390px: no h-scroll, bottom nav clear; keyboard: tab order, focus ring, Esc closes the person-menu popover; nothing from §11.

- [ ] **Step 3: Full suite + sizes (results to scratchpad)**

Run (rebuild first — e2e runs against the built app):

```bash
npm run test
npm run build
npx playwright test --output=$SCRATCH/e2e-slice-2
gzip -c dist/assets/*.js | wc -c
gzip -c dist/assets/*.css | wc -c
find dist -name "*.woff2" -exec cat {} + | wc -c
```

Expected: typecheck 0, vitest green, Playwright green (30 slice-1 tests + new/rewritten Task 1 tests, zero other modifications). Record the three byte counts against the slice-1 baseline (JS 81,579 B gz, CSS 6,749 B gz, woff2 149,264 B).

- [ ] **Step 4: Report (no commit)**

Report: files changed; each test changed and why (rendering + shell tribute → chart; new components/off-variant/mapping/set-name tests); the three sizes; screenshot paths under `$SCRATCH`; anything unsure. Open question for the reviewer: none expected — flag only what the screenshots show.
