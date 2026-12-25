import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

// A turned phone keeps its place. Chromium and WebKit both run this: Safari has no scroll anchoring of its own.

/** Two frames: the scroll and resize events have fired, and anything they scheduled has run. */
const settle = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
/** How far the marked paragraph starts below the top of the reading area (the sticky bar's lower edge; on a phone the bar scrolls away). */
const offset = (page: Page) =>
  page.evaluate(
    () =>
      document.querySelector("[data-test-anchor]")!.getBoundingClientRect().top -
      Math.max(0, document.querySelector(".app-bar")!.getBoundingClientRect().bottom),
  );

test("turning the phone and back keeps the same paragraph at the top", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/birthday-party/text");
  await expect(page.getByRole("heading", { name: /^Article VIII / })).toBeVisible();
  await page.evaluate(() => {
    const all = [...document.querySelectorAll(".doc :is([data-para], h2, h3)")];
    const heading = all.findIndex((el) => el.textContent!.startsWith("Article VIII "));
    const para = all.slice(heading).find((el) => el.matches("[data-para]"))!;
    para.setAttribute("data-test-anchor", "");
    window.scrollBy(0, para.getBoundingClientRect().top);
  });
  await settle(page);
  expect(Math.abs(await offset(page))).toBeLessThanOrEqual(8);

  for (const [width, height] of [
    [844, 390],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await settle(page);
    expect(Math.abs(await offset(page)), `at ${width}x${height}`).toBeLessThanOrEqual(8);
  }
});

test("turning the phone while typing keeps the field in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await page.locator(".doc p[data-para]", { hasText: "commit the Party to a debt above" }).click();
  // A mouse or keyboard types at once; a touch screen is offered "Change" first.
  await expect(field).toBeFocused();
  await page.keyboard.type("Ha");
  for (const [width, height] of [
    [844, 390],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await settle(page);
    await expect(field, `at ${width}x${height}`).toBeInViewport();
  }
});

test("beside long notes a paragraph stays in view, a tall one with its last lines, and a resize keeps the place in the notes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1360, height: 800 });
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc .notes > *").first()).toBeVisible();
  // The fixture has no notes this long and no paragraph this tall: stretch one of each.
  const stretch = (tall: string) =>
    page.evaluate((minHeight) => {
      const notes = document.querySelector<HTMLElement>(".doc .text-row > .notes:has(> *)")!;
      const cell = notes.parentElement!.querySelector<HTMLElement>(".text-cell")!;
      notes.style.minHeight = "4000px";
      cell.style.minHeight = minHeight;
      cell.setAttribute("data-test-cell", "");
    }, tall);
  const cell = () =>
    page.evaluate(() => {
      const el = document.querySelector("[data-test-cell]")!;
      const rect = el.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, row: el.parentElement!.getBoundingClientRect().top };
    });
  const into = (px: number) =>
    page.evaluate(
      (by) => window.scrollBy(0, document.querySelector("[data-test-cell]")!.parentElement!.getBoundingClientRect().top + by),
      px,
    );

  await stretch("");
  await into(1500);
  await settle(page);
  const short = await cell();
  expect(short.top).toBeGreaterThan(0);
  expect(short.bottom).toBeLessThanOrEqual(800);
  await page.setViewportSize({ width: 1300, height: 800 });
  await settle(page);
  expect(Math.abs((await cell()).row - short.row)).toBeLessThanOrEqual(8);

  await stretch("1200px");
  await settle(page);
  await into(2000);
  await settle(page);
  const tall = await cell();
  expect(tall.top).toBeLessThan(0);
  expect(tall.bottom).toBeLessThanOrEqual(800);
  expect(tall.bottom).toBeGreaterThan(700);
});
