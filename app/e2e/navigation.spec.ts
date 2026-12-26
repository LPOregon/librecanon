// Moving between screens: the list is as it was left, a new screen opens at its top with its heading focused,
// and the bar holds enlarged text.
import { chromium, expect, test, type Page } from "@playwright/test";
import { mockWrites, signIn } from "./helpers";

const search = (page: Page) => page.getByRole("searchbox", { name: "Find a proposal" });
const title = (page: Page, id: string) => page.locator(`[id="proposal-row-${id}"]`);
const navLink = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name });
const backLink = (page: Page) => page.getByRole("link", { name: "← Proposals" });
const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const returns = [
  {
    by: "browser Back",
    go: async (page: Page) => {
      await page.goBack();
    },
  },
  {
    by: "the return link",
    go: async (page: Page) => {
      await backLink(page).click();
    },
  },
];

for (const { by, go } of returns) {
  test(`${by} restores the search, status and row`, async ({ page }) => {
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: /^Awaiting decision \d+$/ }).click();
    await search(page).fill("minutes");
    await title(page, "2").click();
    await expect(h1(page)).toBeFocused();
    await go(page);
    await expect(search(page)).toHaveValue("minutes");
    await expect(page.getByRole("button", { name: /^Awaiting decision \d+$/ })).toHaveAttribute("aria-pressed", "true");
    await expect(title(page, "2")).toBeFocused();
    await expect(title(page, "2")).toBeInViewport();
  });

  test(`${by} returns a long unfiltered list to the row left by`, async ({ page }) => {
    await page.goto("/#/birthday-party");
    await title(page, "8").click();
    await expect(h1(page)).toContainText("Widen the purposes clause");
    await go(page);
    await expect(title(page, "8")).toBeFocused();
    await expect(title(page, "8")).toBeInViewport({ ratio: 1 });
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    test(`${by} restores the article filter and row`, async ({ page }) => {
      await page.goto("/#/birthday-party");
      const filter = page.getByRole("button", { name: /^Filter by article/ });
      await filter.click();
      await page
        .getByRole("dialog", { name: "Filter by article" })
        .getByRole("button", { name: "Article XI · Nominating Conventions" })
        .click();
      await expect(page.locator("li.row")).not.toHaveCount(18);
      const rows = await page.locator("li.row").count();
      await title(page, "4.0").click();
      await expect(h1(page)).toBeFocused();
      await go(page);
      await expect(filter).toContainText("Article XI · Nominating Conventions");
      await expect(page.locator("li.row")).toHaveCount(rows);
      await expect(title(page, "4.0")).toBeFocused();
      await expect(title(page, "4.0")).toBeInViewport();
    });
  });
}

test("a proposal opened from a scrolled list starts at its top", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/#/birthday-party");
  await expect(title(page, "5")).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await title(page, "5").click();
  await expect(h1(page)).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("the first load takes no focus; each screen reached afterwards focuses its heading, and Tab goes on from there", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await expect(h1(page)).toBeVisible();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await navLink(page, "Bylaws").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "The Birthday Party Bylaws" })).toBeFocused();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("main"))).toBe(true);
  for (const [name, heading] of [
    ["Reports", "Reports"],
    ["Combined", "Combined text"],
    ["Proposals", "The Birthday Party"],
  ] as const) {
    await navLink(page, name).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeFocused();
  }
  await title(page, "2").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Circulate minutes within two weeks" })).toBeFocused();
});

test("a link to a line keeps its own focus", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await expect(h1(page)).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/birthday-party/text?line=40";
  });
  await expect(page.locator("#h-40")).toBeFocused();
});

test("a link to a line is followed once: a reload of the record leaves the reader where they are", async ({ page }) => {
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await mockWrites(page);
  await page.goto("/#/birthday-party/text?line=40");
  await expect(page.locator("#h-40")).toBeFocused();
  const note = page.locator('.margin-card[data-proposal-id="7"]').first();
  await note.locator(".note-head").click();
  await note.getByRole("button", { name: "Comment on #7" }).click();
  await note.getByLabel("Add a comment").fill("From the text.");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const read = page.waitForResponse("**/data/snapshot.json"); // a write is followed by a read of the record
  await note.getByRole("button", { name: "Post comment" }).dispatchEvent("click"); // pressed without scrolling back to it
  await read;
  await page.waitForTimeout(500); // nothing to wait for: the page must stay put
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("pressing the current tab goes to its top", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.getByRole("navigation", { name: "Main" }).locator('a[aria-current="page"]').click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("a link to a line focuses the error if Text fails to load", async ({ page }) => {
  await page.route("**/assets/Bylaws-*.js", (route) => route.abort());
  await page.goto("/#/birthday-party");
  await expect(h1(page)).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/birthday-party/text?line=40";
  });
  await expect(page.getByRole("heading", { name: "Couldn’t load this screen." })).toBeFocused();
});

for (const signedIn of [false, true]) {
  for (const size of [16, 32]) {
    test(`${signedIn ? "signed in" : "signed out"}, root text ${size}px: no sideways scroll, and Theme and Help are reachable`, async ({
      page,
    }) => {
      if (signedIn) await signIn(page, { admin: true });
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto("/#/birthday-party/p/8");
      await expect(h1(page)).toBeVisible();
      await page.evaluate((px) => {
        document.documentElement.style.fontSize = `${px}px`;
      }, size);
      const banner = page.getByRole("banner");
      const menu = banner.getByRole("button", { name: signedIn ? /Open account menu/ : "Theme" });
      for (const control of [menu, banner.getByRole("button", { name: "Help", exact: true })]) {
        await control.focus();
        await expect(control).toBeFocused();
        await expect(control).toBeInViewport({ ratio: 1 });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      // Sticky headings and jumps follow a bar that has wrapped.
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bar-h")) -
              document.querySelector<HTMLElement>(".app-bar")!.offsetHeight,
          ),
        )
        .toBe(0);
    });
  }
}

// At 200% text these screens used to scroll sideways on narrow windows. The Text screen is tested below with a real browser text size: its rail breakpoint is in rem, which the style.fontSize stand-in cannot move.
for (const [name, width, hash, admin] of [
  ["the set picker", 360, "/#/", false],
  ["the proposal list", 390, "/#/birthday-party/proposals", false],
  ["a proposal page", 390, "/#/birthday-party/p/8", false],
  ["Combined", 360, "/#/birthday-party/combine?sel=4.2", false],
  ["Reports", 390, "/#/birthday-party/reports", true],
] as const) {
  test(`${name} at root text 32px and ${width}px wide has no sideways scroll`, async ({ page }) => {
    if (admin) await signIn(page, { admin: true });
    await page.setViewportSize({ width, height: 800 });
    await page.goto(hash);
    await expect(h1(page).first()).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "32px";
    });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(0);
  });
}

// The stand-in above leaves the rem breakpoint at 768px, so the Text screen needs the browser's own default text size.
test("Text screen at the browser's own 200% text size moves the rail into the sheet and has no sideways scroll", async ({ baseURL }) => {
  const browser = await chromium.launch({ args: ["--blink-settings=defaultFontSize=32"] });
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 800, height: 800 } });
    await page.goto("/#/birthday-party/text");
    await expect(h1(page).first()).toBeVisible();
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe("32px");
    await expect(page.locator(".workspace > .rail")).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  } finally {
    await browser.close();
  }
});
