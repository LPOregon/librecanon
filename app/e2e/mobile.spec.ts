import { expect, test } from "@playwright/test";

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

test("the Proposals toolbar fits without sideways page scroll", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("searchbox", { name: "Find a proposal" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const filter = (await page.getByRole("button", { name: /^Filter by article/ }).boundingBox())!;
  const pkg = (await page.getByRole("button", { name: /^Select package/ }).boundingBox())!;
  expect(Math.abs(filter.y - pkg.y)).toBeLessThan(filter.height); // they share a row
});

test("selecting text by touch alone opens the popover, above the selection", async ({ page }) => {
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
