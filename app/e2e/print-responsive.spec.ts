// The print stylesheet and the 390/820/1440 x light/dark overflow sweep (DESIGN §12).
import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

const SCREENS = [
  "/#/birthday-party",
  "/#/birthday-party/text",
  "/#/birthday-party/combine?sel=2,4.2",
  "/#/birthday-party/p/4.2",
  "/#/birthday-party/reports",
  "/#/birthday-party/admin",
  "/#/nope/nothing",
  "/design.html",
];
const SIZES = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1440, height: 900 },
];

for (const viewport of SIZES) {
  test(`the Editor dialog has no sideways scroll at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "chair" } });
    await page.goto("/#/birthday-party/p/4.2");
    await page
      .getByRole("button", { name: /^(Amend|More actions)$/ })
      .first()
      .waitFor();
    const amend = page.getByRole("button", { name: "Amend", exact: true }).first();
    // Narrow screens keep Amend in the menu.
    if (!(await amend.isVisible())) await page.getByRole("button", { name: "More actions" }).click();
    await amend.click();
    const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await dialog.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  });
  for (const colorScheme of ["light", "dark"] as const) {
    test(`no sideways scroll at ${viewport.width}px, ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme });
      await signIn(page);
      for (const url of SCREENS) {
        await page.goto(url);
        await page.waitForLoadState("networkidle");
        await page.locator("main, #content").first().waitFor();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${url} overflows`).toBe(true);
      }
    });
  }
}

// Which screens must carry redline marks (so the ins/del checks cannot pass by finding none).
const PRINTED: Array<[string, boolean]> = [
  ["/#/birthday-party/text", false],
  ["/#/birthday-party/combine?sel=2,4.2", true],
  ["/#/birthday-party/p/4.2", false],
  ["/#/birthday-party/reports", false],
];
for (const [url, marks] of PRINTED) {
  test(`printing ${url} from dark mode: no chrome, black on white, marks readable without colour`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    await page.locator("main, #content").first().waitFor();
    await page.emulateMedia({ media: "print", colorScheme: "dark" });
    for (const sel of [".app-bar", ".nav", ".tray", ".toolbar", ".sel-btn", ".jumper"]) {
      for (const el of await page.locator(sel).all()) await expect(el).toBeHidden();
    }
    const body = await page.evaluate(() => {
      const s = getComputedStyle(document.body);
      return { bg: s.backgroundColor, fg: s.color };
    });
    expect(body).toEqual({ bg: "rgb(255, 255, 255)", fg: "rgb(0, 0, 0)" });
    for (const sel of [".meta:visible", "h1:visible", "h2:visible", "a:visible"]) {
      for (const el of await page.locator(sel).all())
        expect(
          await el.evaluate((n) => Math.max(...getComputedStyle(n).color.match(/\d+/g)!.slice(0, 3).map(Number))),
          `${sel} is dark ink`,
        ).toBeLessThan(80);
    }
    for (const [tag, deco] of [
      ["ins", "underline"],
      ["del", "line-through"],
    ] as const) {
      const el = page.locator(`.doc ${tag}, main ${tag}`).first();
      if (marks) expect(await el.count(), `${url} should show ${tag}`).toBeGreaterThan(0);
      if (await el.count()) {
        const m = await el.evaluate((n) => {
          const c = getComputedStyle(n);
          return { d: c.textDecorationLine, fg: c.color, bg: c.backgroundColor };
        });
        expect(m.d).toContain(deco);
        expect(m.fg).toBe("rgb(0, 0, 0)");
        expect(["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"]).toContain(m.bg);
      }
    }
  });
}

test("the set name stays on one line in the app bar at 820px", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/#/birthday-party/combine?sel=2,4.2");
  const name = page.locator(".app-bar .set-name").first();
  await expect(name).toBeVisible();
  const box = (await name.boundingBox())!;
  expect(box.height).toBeLessThan(30);
  expect(box.width).toBeGreaterThan(40); // ellipsized, not collapsed to nothing
});

test("printing an empty Reports screen leaves no button on the page", async ({ page }) => {
  await page.goto("/#/birthday-party/reports");
  await page.locator("main, #content").first().waitFor();
  await expect(page.locator(".empty > .btn")).toHaveCount(1); // the fixture has no package: the button is really there
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".empty > .btn")).toBeHidden();
});

// App-bar chrome meets the 44 px touch rule without growing the bar (DESIGN §2).
for (const viewport of [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
]) {
  test.describe(`touch at ${viewport.width}px`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });
    test("wordmark, set-name link and avatar are at least 44 px tall", async ({ page }) => {
      await signIn(page);
      await page.goto("/#/birthday-party");
      const bar = (await page.locator(".app-bar").boundingBox())!;
      expect(bar.height).toBeLessThanOrEqual(56);
      for (const sel of [".app-bar .wordmark", ".app-bar a.set-name", ".app-bar .avatar"]) {
        const box = (await page.locator(sel).first().boundingBox())!;
        expect(box.height, sel).toBeGreaterThanOrEqual(44);
        if (sel.endsWith("avatar")) expect(box.width, sel).toBeGreaterThanOrEqual(44);
      }
    });
  });
}

test.describe("phone floating layers (sweep C1-C3)", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("text fades out above the nav, behind the floating controls, and never blocks a tap", async ({ page }) => {
    await page.goto("/#/birthday-party/text");
    await expect(page.locator(".sel-btn")).toBeVisible();
    const scrim = await page.evaluate(() => {
      const s = getComputedStyle(document.body, "::after");
      return { position: s.position, events: s.pointerEvents, height: parseFloat(s.height) };
    });
    expect(scrim).toMatchObject({ position: "fixed", events: "none" });
    expect(scrim.height).toBeGreaterThan(0);
    await page.locator(".sel-btn").click(); // opens the Contents sheet through the scrim
    await expect(page.getByRole("dialog", { name: "Contents" })).toBeVisible();
  });
});

for (const id of ["4.2", "2", "7"]) {
  test(`printing proposal ${id} as chair leaves no control, and says whose record and when`, async ({ page }) => {
    await signIn(page);
    await page.goto(`/#/birthday-party/p/${id}`);
    await page.locator("main h1").waitFor();
    await page.emulateMedia({ media: "print" });
    await expect(page.getByText(/^The Birthday Party · Printed /)).toBeVisible();
    for (const control of ["button", "textarea", "input", "select"]) await expect(page.locator(`main ${control}:visible`)).toHaveCount(0);
  });
}
