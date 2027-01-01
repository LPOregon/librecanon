import { expect, test, type Page } from "@playwright/test";
import { mockRoster, patch, proposal, signIn } from "./helpers";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const lastBottom = async (page: import("@playwright/test").Page, sel: string) =>
  page.evaluate((s) => {
    const nodes = [...document.querySelectorAll(s)].filter((n) => (n as HTMLElement).getClientRects().length > 0);
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    return nodes.length ? nodes[nodes.length - 1]!.getBoundingClientRect().bottom : 0;
  }, sel);

test("the last lines of Text and Combined scroll clear of the floating controls", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  const textEnd = await lastBottom(page, ".doc > *");
  const navTop = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!.y;
  expect(textEnd).toBeLessThanOrEqual(navTop);
  await page.goto("/#/birthday-party/combine?sel=2,4.2");
  await expect(page.locator(".sel-btn")).toBeVisible();
  await expect(page.locator(".jumper")).toBeVisible();
  const combEnd = await lastBottom(page, ".doc > *");
  const floating = [(await page.locator(".sel-btn").boundingBox())!.y, (await page.locator(".jumper").boundingBox())!.y];
  expect(combEnd).toBeLessThanOrEqual(Math.min(...floating));
});

// The what-if notice follows the text on a phone: above it, it pushed the first change down towards the floating controls.
test("Combined opens with its first change above the floating controls, the what-if notice after the text", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.4");
  const change = (await page.locator(".doc ins, .doc del").first().boundingBox())!;
  const floating = [(await page.locator(".sel-btn").boundingBox())!.y, (await page.locator(".jumper").boundingBox())!.y];
  expect(change.y + change.height).toBeLessThanOrEqual(Math.min(...floating));
  const text = (await page.locator(".doc").last().boundingBox())!;
  expect((await page.locator(".what-if").boundingBox())!.y).toBeGreaterThanOrEqual(text.y + text.height);
});

test("the closed Contents line in the Selection sheet is a full-size touch target", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,4.2");
  await page.locator(".sel-btn").click();
  const contents = page.getByRole("dialog", { name: "Selection" }).locator(".rail-contents > summary");
  await expect(contents).toBeVisible();
  // The laid-out height: the sheet is still sliding up, and a box measured mid-slide can come out as 43.99998.
  expect(await contents.evaluate((el: HTMLElement) => el.offsetHeight)).toBeGreaterThanOrEqual(44);
});

test("the Proposals toolbar fits without sideways page scroll", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("searchbox", { name: "Find a proposal" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const filter = (await page.getByRole("button", { name: /^Filter by article/ }).boundingBox())!;
  const pkg = (await page.getByRole("button", { name: /^Select recommended/ }).boundingBox())!;
  expect(pkg.y).toBeGreaterThanOrEqual(filter.y + filter.height); // the chair's action group is wider than the space beside the filter, so it wraps whole below it, never among the filters
});

/** A member whose list has more status filters than a phone's row holds: their own, one decided, and one withdrawn. */
async function manyFilters(page: Page) {
  await patch(page, (json) => {
    proposal(json, "2").state = "withdrawn";
    Object.assign(proposal(json, "7"), {
      status: "recommended",
      locked: true,
      statusHistory: [{ id: "902", status: "recommended", date: "2026-11-15", by: "Chair" }],
    });
  });
  await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "member" } });
}

// The filter's value is readable without opening it, and no status chip is out of reach.
for (const width of [390, 360])
  test(`the article filter shows its whole value and every status chip can be reached at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await manyFilters(page);
    await page.goto("/#/birthday-party");
    const filter = page.getByRole("button", { name: /^Filter by article/ });
    const whole = () => filter.locator("span").evaluate((n) => n.scrollWidth <= n.clientWidth);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await expect(filter).toHaveText("All articles");
    expect(await whole()).toBe(true);
    await filter.click();
    await page
      .getByRole("dialog", { name: "Filter by article" })
      .getByRole("button", { name: "Article XI · Nominating Conventions" })
      .click();
    await expect(filter).toHaveText("Article XI · Nominating Conventions");
    expect(await whole()).toBe(true);
    expect(await fits()).toBe(true);
    const chips = page.getByRole("group", { name: "Filter by status" });
    await expect(chips.getByRole("button", { name: /^Mine \d+$/ })).toBeAttached();
    expect(await chips.evaluate((n) => n.scrollWidth > n.clientWidth)).toBe(true);
    const buttons = await chips.getByRole("button").all();
    // By scrolling the row, to either end.
    await chips.evaluate((n) => (n.scrollLeft = n.scrollWidth));
    await expect(buttons.at(-1)!).toBeInViewport({ ratio: 1 });
    await chips.evaluate((n) => (n.scrollLeft = 0));
    await expect(buttons[0]!).toBeInViewport({ ratio: 1 });
    // By the keyboard, whose focus brings each one into view. Over every article: a filter with nothing in it is off, and Tab passes it.
    await page.getByRole("button", { name: "Clear filters" }).click();
    await buttons[0]!.focus();
    for (const [i, chip] of buttons.entries()) {
      if (i) await page.keyboard.press("Tab");
      await expect(chip).toBeFocused();
      await expect(chip).toBeInViewport({ ratio: 1 });
    }
    expect(await fits()).toBe(true);
  });

test("a strip that still scrolls sideways fades at the edge", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/birthday-party/text");
  await page.getByRole("button", { name: "Help", exact: true }).click();
  // The names of the help pages: the document switch wraps its names on a phone, and is in the contents panel on anything wider.
  const row = page.getByRole("navigation", { name: "Help pages" }).locator(".scroll-x");
  await expect(row).toBeVisible();
  expect(await row.evaluate((n) => n.scrollWidth > n.clientWidth)).toBe(true);
  expect(await row.evaluate((n) => getComputedStyle(n).maskImage)).not.toBe("none");
});

test("selecting text by touch alone opens the popover, above the selection", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/birthday-party/text");
  const line = page.getByText("A quorum of the Executive Committee is one-fourth of its members.", { exact: true });
  await line.scrollIntoViewIfNeeded();
  await line.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const s = getSelection()!;
    s.removeAllRanges();
    s.addRange(range); // no mouseup: only selectionchange fires
  });
  const menu = page.locator("[popover].selection-menu");
  await expect(menu).toBeVisible();
  const m = (await menu.boundingBox())!;
  const l = (await line.boundingBox())!;
  expect(m.y + m.height).toBeLessThanOrEqual(l.y + 1);
});

test("a member's selection on a phone opens the field on that paragraph", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  const line = page.locator(".doc .line").filter({ hasText: "A quorum of the Executive Committee is one-fourth" });
  await line.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Change this", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

// The floating button is whole at the top of the page: tucked off the left edge is for scrolling and typing only.
for (const width of [360, 390])
  test(`the Contents button is whole at the top of the page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await signIn(page, { roles: { "birthday-party": "member" } });
    await page.goto("/#/birthday-party/text");
    await expect(page.locator(".doc .line").first()).toBeVisible();
    const button = page.locator(".sel-btn");
    await expect(button).toBeVisible();
    await expect(button).not.toHaveClass(/is-tucked/);
    expect((await button.boundingBox())!.x).toBeGreaterThanOrEqual(0);
  });

// DESIGN §7: a row of "Yours" is a link like the rows above it: underlined, 44px for a finger, every row starting on one edge.
test("the rows of Yours are underlined links on one edge, tall enough for a finger", async ({ page }) => {
  await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  const links = page.getByRole("group", { name: "Yours" }).getByRole("link");
  await expect(links.nth(1)).toBeVisible();
  const rows = await links.evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect();
      return { x: Math.round(box.x), height: box.height, line: getComputedStyle(el).textDecorationLine };
    }),
  );
  expect(new Set(rows.map((r) => r.x)).size).toBe(1);
  for (const row of rows) {
    expect(row.height).toBeGreaterThanOrEqual(44);
    expect(row.line).toBe("underline");
  }
});

test("Combined's first screen on a phone holds an insertion and a deletion, with no empty band above the view switch", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.4");
  await expect(page.locator(".jumper")).toBeVisible();
  for (const mark of ["ins", "del"]) await expect(page.locator(`.doc ${mark}`).filter({ visible: true }).first()).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const bar = (await page.locator(".app-bar").boundingBox())!;
  const views = (await page.getByRole("group", { name: "View" }).boundingBox())!;
  // The page's space and the strip's together are what stands above another screen's first line, no more.
  expect(views.y - (bar.y + bar.height)).toBeLessThanOrEqual(28);
});

test("a change's note follows its wording on a phone, in the page as on screen, and stays above it on paper", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.4");
  const hunk = page.locator(".doc .hunk").first();
  await expect(hunk.locator(":scope > :last-child")).toHaveClass(/\bnote\b/);
  const wording = (await hunk.locator("p").first().boundingBox())!;
  expect((await hunk.locator(":scope > .note").boundingBox())!.y).toBeGreaterThanOrEqual(wording.y + wording.height);
  await page.emulateMedia({ media: "print" });
  await expect(hunk.locator(":scope > :first-child")).toHaveClass(/\bnote\b/);
  // A real print says so first, and the page is laid out for paper as soon as that is answered.
  await page.emulateMedia({ media: "screen" });
  await expect(hunk.locator(":scope > :last-child")).toHaveClass(/\bnote\b/);
  const atOnce = await hunk.evaluate((el) => {
    window.dispatchEvent(new Event("beforeprint"));
    return el.firstElementChild!.classList.contains("note");
  });
  expect(atOnce).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(hunk.locator(":scope > :last-child")).toHaveClass(/\bnote\b/);
});

test("the status filters are one row with the current one in view, and the first proposal stands high", async ({ page }) => {
  await manyFilters(page);
  await page.goto("/#/birthday-party");
  const chips = page.getByRole("group", { name: "Filter by status" });
  await expect(chips.getByRole("button", { name: /^Mine \d+$/ })).toBeAttached();
  expect((await chips.boundingBox())!.height).toBeLessThan(60);
  expect((await page.locator("ul.rows > li").first().boundingBox())!.y).toBeLessThan(620);
  // The last filter, kept while the reader is on a proposal: on coming back the row stands where it shows.
  await chips.getByRole("button", { name: /^Withdrawn \d+$/ }).click();
  await page.locator("#proposal-row-2").click();
  await expect(chips).toHaveCount(0);
  await page.goBack();
  await expect(chips.getByRole("button", { name: /^Withdrawn \d+$/ })).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() =>
      chips.evaluate((row) => {
        const [box, chip] = [row, row.querySelector('[aria-pressed="true"]')!].map((e) => e.getBoundingClientRect());
        return row.scrollLeft > 0 && chip!.left >= box!.left && chip!.right <= box!.right;
      }),
    )
    .toBe(true);
});

test("a filter tapped while half in view is brought whole into its row", async ({ page }) => {
  await manyFilters(page);
  await page.goto("/#/birthday-party");
  const chips = page.getByRole("group", { name: "Filter by status" });
  const next = chips.getByRole("button", { name: /^Next meeting \d+$/ });
  await expect(next).toBeVisible();
  const at = (await next.boundingBox())!;
  expect(at.x + at.width).toBeGreaterThan(390); // cut by the edge, or this tests nothing
  await page.touchscreen.tap(at.x + 12, at.y + at.height / 2);
  await expect(next).toHaveAttribute("aria-pressed", "true");
  await expect(next).toBeInViewport({ ratio: 1 });
});

test("Text with something waiting shows one Contents button at the top, and the floating one further down", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments = [{ id: 70, by: "Wren Ashby", body: "Would this work, @Jon Bell?", createdAt: "2026-11-15T20:00:00Z" }];
  });
  await signIn(page, { name: "Jon Bell", roles: { "birthday-party": "member" } });
  await mockRoster(page, [
    { id: 2, name: "Wren Ashby", role: "member" },
    { id: 3, name: "Jon Bell", role: "member" },
  ]);
  await page.goto("/#/birthday-party/text");
  await expect(page.getByRole("group", { name: "Waiting for you" }).getByRole("link")).toBeVisible();
  const inline = page.locator(".contents-inline");
  const floating = page.locator(".sel-btn");
  await expect(page.getByRole("button", { name: "Contents", exact: true })).toHaveCount(1);
  await expect(inline).toBeInViewport();
  await expect(floating).toBeHidden();
  // Down to the end and a little back up: scrolling down alone tucks the button away.
  await page.evaluate(async () => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    window.scrollBy({ top: -40, behavior: "instant" });
  });
  await expect(inline).not.toBeInViewport();
  await expect(floating).toBeInViewport({ ratio: 1 });
});
