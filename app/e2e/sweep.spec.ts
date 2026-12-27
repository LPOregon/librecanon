// The DESIGN §12 states the sweep could not cover: error screens, the loading skeleton under Slow 4G,
// long-content stress, and controls covered by the nav, tray, scrim, sheets or popovers.
import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockWrites, patch, proposal, selectSentence, signIn } from "./helpers";

const SIZES = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1440, height: 900 },
];
const SCREENS = [
  "/#/birthday-party",
  "/#/birthday-party/p/4.2",
  "/#/birthday-party/text",
  "/#/birthday-party/combine?sel=2,4.2",
  "/#/birthday-party/reports",
];

const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/**
 * Every visible control inside `root` can be brought clear and tapped: scroll it to the centre, then the topmost element at its
 * centre must be the control or inside it. Floating layers may sit over content by design, so only a control that stays covered
 * after scrolling is a defect. With a modal sheet or a popover open, pass its selector (what lies behind it is inert on purpose),
 * and `scroll: false` for a popover anchored to a selection, which scrolling would move away from.
 */
async function coverage(page: Page, root = "body", scroll = true) {
  // Scroll-driven (the edge fade) and endless animations never finish; wait only for sheets and menus that are still opening.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== "running" || a.timeline !== document.timeline || a.effect?.getTiming().iterations === Infinity),
  );
  return page.evaluate(
    ([root, scroll]) => {
      const scope = document.querySelector(root)!;
      const controls = [...scope.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, [role=button]")];
      const out: string[] = [];
      let checked = 0;
      const describe = (el: Element) =>
        `${el.tagName.toLowerCase()}.${el.className} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
      for (const el of controls) {
        // checkVisibility also sees the sections of a collapsed <details>; the skip link and a paragraph's buttons show only on focus.
        if (!el.checkVisibility({ visibilityProperty: true }) || el.closest("[inert]") || el.matches(".skip")) continue;
        if (el.closest(".para-tools:not(.is-open, :focus-within)")) continue;
        if (el.getBoundingClientRect().width === 0) continue;
        if ((el as HTMLInputElement).type === "hidden") continue;
        if (el.closest("[aria-hidden=true]")) {
          if (el.tabIndex >= 0) out.push(`${describe(el)} is focusable inside aria-hidden`);
          continue;
        }
        checked += 1;
        if (scroll) el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const r = el.getClientRects()[0]; // a link wrapped over two lines has nothing at the centre of its bounding box
        const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
        const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
        const hit = document.elementFromPoint(x, y);
        const label = (el as HTMLInputElement).labels?.[0];
        if (hit && (el.contains(hit) || label?.contains(hit))) continue;
        out.push(`${describe(el)} under ${hit?.tagName.toLowerCase()}.${hit?.className}`);
      }
      return { checked, out };
    },
    [root, scroll] as const,
  );
}

/** The covered controls in `root`, after checking that the scope held any control at all (an empty scope proves nothing). */
async function covered(page: Page, root = "body", scroll = true) {
  const { checked, out } = await coverage(page, root, scroll);
  expect(checked, `${root} holds no visible control`).toBeGreaterThan(0);
  return out;
}

async function settle(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  await page.locator("main").first().waitFor();
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition")); // the old screen lingers until it ends
}

test.describe("error screens", () => {
  test("a screen that fails to load can be retried at the same address", async ({ page }) => {
    let fail = true;
    await page.route("**/assets/Reports-*.js", (route) => (fail ? route.abort() : route.continue()));
    await page.goto("/#/birthday-party");
    const reports = page.getByRole("link", { name: "Reports", exact: true });
    await reports.click();
    const error = page.getByRole("heading", { name: "Couldn’t load this screen." });
    await expect(error).toBeFocused();
    await expect(reports).toBeVisible();

    fail = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();
    await expect(page).toHaveURL(/#\/birthday-party\/reports$/);
  });

  for (const viewport of SIZES) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`an unreadable record is visible, uncovered and recoverable at ${viewport.width}px, ${colorScheme}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.route("**/api/snapshot", (route) => route.fulfill({ status: 500, json: { error: "boom" } }));
        await page.goto("/#/birthday-party");
        const alert = page.getByRole("alert");
        await expect(alert).toContainText("Couldn’t read the record.");
        await expect(alert).toBeInViewport();
        await expect(alert.getByRole("button", { name: "Retry" })).toBeEnabled();
        expect(await noSidewaysScroll(page)).toBe(true);
        expect(await covered(page)).toEqual([]);
      });

      test(`a failed save is visible, uncovered and recoverable at ${viewport.width}px, ${colorScheme}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await signIn(page, { name: "Alex", roles: { "birthday-party": "alternate" } });
        await mockWrites(page, [{ path: "/api/comment", status: 503, json: { error: "unavailable" } }]);
        await settle(page, "/#/birthday-party/p/1");
        await page.getByLabel("Add a comment").fill("A comment.");
        await page.getByRole("button", { name: "Post comment" }).click();
        await expect(page.getByRole("alert")).toContainText("could not be confirmed");
        // Focus moves to the record check at the top (the alert says "Check the record above"): it is what the person sees, unscrolled.
        const check = page.getByRole("button", { name: "Check the record" });
        await expect(check).toBeFocused();
        await expect(check).toBeEnabled();
        await expect(check).toBeInViewport();
        expect(await noSidewaysScroll(page)).toBe(true);
        expect(await covered(page)).toEqual([]);
      });
    }
  }
});

test.describe("loading skeleton", () => {
  test("on Slow 4G the shell paints first with a skeleton, and nothing shifts when the record arrives", async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      (window as any).__shift = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as any[]) if (!e.hadRecentInput) (window as any).__shift += e.value;
      }).observe({ type: "layout-shift", buffered: true });
    });
    // DevTools' Slow 4G preset.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 562.5,
      downloadThroughput: 180_000,
      uploadThroughput: 84_375,
    });
    // Hold the record until the skeleton has been captured, so the capture cannot race the load.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/data/snapshot.json", async (route) => {
      await held;
      await route.fallback();
    });
    const scripts: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "script") scripts.push(new URL(request.url()).pathname);
    });
    await page.goto("/#/birthday-party");
    const loading = page.getByRole("status", { name: "Loading" });
    await expect(loading).toBeVisible();
    await expect(loading.locator(".skeleton").first()).toBeVisible();
    await expect(page.locator(".app-bar")).toBeVisible();
    await expect(page.locator(".visually-hidden", { hasText: "Loading…" })).toHaveCount(1); // the word only for screen readers (DESIGN §6)
    await info.attach("skeleton-390-slow4g", { body: await page.screenshot(), contentType: "image/png" });
    // CLS cannot see the skeleton being replaced (removed and inserted nodes are not shifts), so compare boxes across the swap.
    const boxes = () =>
      page.evaluate(() => {
        const top = (sel: string) => document.querySelector(sel)!.getBoundingClientRect().top;
        return {
          bar: document.querySelector(".app-bar")!.getBoundingClientRect().height,
          main: top("main"),
          heading: top("main .skeleton.is-title, main h1"),
        };
      });
    const before = await boxes();
    expect(scripts.some((path) => /\/Proposals-.*\.js$/.test(path))).toBe(false);
    // The throttle is real: even the shell's scripts incur the emulated network latency.
    const js = await page.evaluate(() =>
      Math.max(
        ...performance
          .getEntriesByType("resource")
          .filter((e) => e.name.endsWith(".js"))
          .map((e) => e.duration),
      ),
    );
    expect(js).toBeGreaterThan(500);
    release();
    await expect(page.getByRole("heading", { name: "The Birthday Party", exact: true })).toBeVisible();
    expect(scripts.some((path) => /\/Proposals-.*\.js$/.test(path))).toBe(true);
    await page.waitForLoadState("networkidle");
    await info.attach("loaded-390-slow4g", { body: await page.screenshot(), contentType: "image/png" });
    const after = await boxes();
    expect(after, "the skeleton is shaped like the screen that replaces it").toEqual(before);
    const shift = await page.evaluate(() => (window as any).__shift as number);
    expect(shift).toBeLessThan(0.001); // DESIGN §6 asks for none; measured 0.00007 (sub-pixel), where 0.1 is merely "good" CLS
    await page.getByRole("searchbox", { name: "Find a proposal" }).fill("4.0");
    await expect(page.locator("a.title")).toHaveAttribute("href", "#/birthday-party/p/4.0");
  });
});

test.describe("long content", () => {
  const long = (words: string) => `${words.repeat(20).slice(0, 139).trimEnd()}`.padEnd(139, "x") + ".";
  const LONG = long("A long proposal title ");
  const SET_NAME = long("Official Name of a Body of Rules ");

  // Sixty proposals (the fixture's eighteen plus clones with no edits), all recommended so Reports lists them, one with a 140-character title.
  async function stress(page: Page) {
    await patch(page, (json) => {
      const set = birthdayParty(json);
      set.config.name = SET_NAME;
      proposal(json, "1").title = LONG;
      const template = proposal(json, "1");
      for (let n = set.proposals.length + 1; n <= 60; n++) {
        set.proposals.push({
          ...template,
          id: `S${n}`,
          number: n,
          title: `Stress proposal ${n}`,
          edits: {},
          comments: [],
          statusHistory: [],
          considerationHistory: [],
          stateHistory: [],
        });
      }
      for (const p of set.proposals) p.status = "recommended";
    });
  }

  for (const viewport of SIZES) {
    test(`a 140-character title and set name and sixty proposals hold at ${viewport.width}px`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize(viewport);
      await signIn(page);
      await stress(page);
      for (const url of ["/#/birthday-party", "/#/birthday-party/combine?sel=1,2", "/#/birthday-party/reports"]) {
        await settle(page, url);
        expect(await noSidewaysScroll(page), `${url} overflows`).toBe(true);
        // The app bar stays one row: the set name truncates instead of wrapping or pushing the nav and avatar off screen.
        await expect(page.locator(".set-name"), url).toBeVisible();
        const bar = await page.evaluate(() => {
          const name = document.querySelector<HTMLElement>(".set-name")!;
          const style = getComputedStyle(name);
          const avatar = document.querySelector<HTMLElement>(".avatar")!.getBoundingClientRect();
          return {
            nameOneLine: name.getBoundingClientRect().height < 2 * parseFloat(style.lineHeight),
            nameEllipsis: name.scrollWidth <= name.clientWidth || style.textOverflow === "ellipsis",
            nameReadable: name.scrollWidth <= name.clientWidth || name.title === name.textContent!.trim(),
            avatarOnScreen: avatar.right <= innerWidth && avatar.left >= 0,
          };
        });
        expect(bar, url).toEqual({ nameOneLine: true, nameEllipsis: true, nameReadable: true, avatarOnScreen: true });
        // A clipped long title still reads in full (DESIGN §12: nothing truncated without a way to read it). Titles clamp to lines, so check height too.
        // Phones keep Combine's selected titles in the closed selection sheet.
        if (url.includes("combine") && viewport.width < 768) continue;
        const title = page.getByText(LONG).first();
        await expect(title, url).toBeVisible();
        const cut = await title.evaluate((n) => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth);
        if (cut) expect(await title.evaluate((n) => n.closest("[title]")?.getAttribute("title") ?? ""), url).toContain(LONG);
      }
      // The last of sixty can be reached and opened from the list.
      await settle(page, "/#/birthday-party");
      const last = page.getByRole("link", { name: /Stress proposal 60/ }).first();
      await last.scrollIntoViewIfNeeded();
      await last.click();
      await expect(page.getByRole("heading", { name: /Stress proposal 60/ })).toBeVisible();
    });
  }
});

test.describe("covered controls", () => {
  for (const viewport of SIZES) {
    test(`no control stays covered on any screen at ${viewport.width}px`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "chair" } });
      for (const url of SCREENS) {
        await settle(page, url);
        expect(await covered(page), url).toEqual([]);
      }
    });

    test(`controls in an open sheet, menu or selection popover are uncovered at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "chair" } });

      await settle(page, "/#/birthday-party");
      await page.locator(".avatar").click();
      await expect(page.locator("#person-menu")).toBeVisible();
      expect(await covered(page, "#person-menu"), "person menu").toEqual([]);
      await page.keyboard.press("Escape");

      await settle(page, "/#/birthday-party/p/4.2");
      // The proposal's other actions fold into More: in the sidebar from 64rem, in the bottom bar below it.
      const menu = viewport.width >= 1024 ? "#proposal-more" : "#proposal-actions";
      await page.getByRole("button", { name: "More actions" }).click();
      await expect(page.locator(menu)).toBeVisible();
      expect(await covered(page, menu), "proposal actions").toEqual([]);
      await page.keyboard.press("Escape");

      await settle(page, "/#/birthday-party/text");
      // The floating button, or the toolbar's while a list above the text would lie under the floating one.
      const contents = page.getByRole("button", { name: "Contents", exact: true }).first();
      // The Contents sheet is phone-only (< 48rem); wider screens keep Contents in the rail.
      if (viewport.width < 768) {
        await expect(contents).toBeVisible();
        await contents.click();
        await expect(page.getByRole("dialog", { name: "Contents" })).toBeVisible();
        expect(await covered(page, "dialog[open]"), "Contents sheet").toEqual([]);
        await page.keyboard.press("Escape");
      }

      await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
      await expect(page.locator(".selection-menu")).toBeVisible();
      expect(await covered(page, ".selection-menu", false), "selection menu").toEqual([]);
    });
  }
});

test("the coverage check catches a control under a fixed layer", async ({ page }) => {
  await settle(page, "/#/birthday-party");
  await page.evaluate(() => {
    const cover = document.createElement("div");
    cover.style.cssText = "position: fixed; inset: 0; z-index: 9999";
    document.body.append(cover);
  });
  expect((await covered(page)).length).toBeGreaterThan(10);
});

test("the coverage check catches a covered control inside an open menu, and refuses an empty scope", async ({ page }) => {
  await signIn(page);
  await settle(page, "/#/birthday-party");
  await page.locator(".avatar").click();
  await expect(page.locator("#person-menu")).toBeVisible();
  await page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>("#person-menu")!;
    const cover = document.createElement("div");
    cover.style.cssText = "position: absolute; inset: 0; z-index: 9999";
    menu.style.position ||= "fixed";
    menu.append(cover);
  });
  expect((await covered(page, "#person-menu")).length).toBeGreaterThan(0);
  expect((await coverage(page, ".app-bar .wordmark span")).checked).toBe(0);
});
