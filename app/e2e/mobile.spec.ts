import { expect, test } from "@playwright/test";
import { patch, signIn } from "./helpers";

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

// The what-if notice follows the text on a phone: above it, its four lines opened the page with the first change under the floating controls.
test("Combined opens with its first change above the floating controls, the what-if notice after the text", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.4");
  const change = (await page.locator(".doc ins, .doc del").first().boundingBox())!;
  const floating = [(await page.locator(".sel-btn").boundingBox())!.y, (await page.locator(".jumper").boundingBox())!.y];
  expect(change.y + change.height).toBeLessThanOrEqual(Math.min(...floating));
  const text = (await page.locator(".doc").last().boundingBox())!;
  expect((await page.getByText(/unofficial what-if illustration/).boundingBox())!.y).toBeGreaterThanOrEqual(text.y + text.height);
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

// The filter's value is readable without opening it, and no status chip is cut off.
test("the article filter shows its whole value and the status chips wrap", async ({ page }) => {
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
  expect(await chips.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  for (const chip of await chips.getByRole("button").all()) await expect(chip).toBeInViewport({ ratio: 1 });
});

test("a strip that still scrolls sideways fades at the edge", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 }); // phones wrap the document names instead
  await patch(page, (json) => {
    const set = json.sets.find((s: { id: string }) => s.id === "birthday-party");
    const [config, doc] = [set.config.documents[0], set.documents[0]];
    const titles = ["Standing Rules of the Convention", "Judicial Committee Rules of Procedure", "Platform and Statement of Principles"];
    titles.forEach((title, i) => {
      set.config.documents.push({ ...config, id: `extra${i}`, title });
      set.documents.push({ ...doc, id: `extra${i}` });
    });
  });
  await page.goto("/#/birthday-party/text");
  const row = page.locator(".scroll-x").first();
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
