// Help's sheet (remediation of 2026-12-30, lane 4C; F6-7, F8-22): it names the page it shows, links to the other pages, and can be read to
// its last line.
import { expect, test, type Page } from "@playwright/test";

/** Opens Help and returns the sheet and its line of page links. */
async function openHelp(page: Page, path: string) {
  await page.goto(path);
  await page.getByRole("banner").getByRole("button", { name: "Help", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Help", exact: true });
  return { sheet, nav: sheet.getByRole("navigation", { name: "Help pages" }) };
}

test("the sheet names its page, and the links open the other pages from their tops", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  const { sheet, nav } = await openHelp(page, "/#/birthday-party/text");
  // The text's page goes by its tab's name.
  const tab = (await page.getByRole("banner", { includeHidden: true }).locator('a[href^="#/birthday-party/text"]').innerText()).trim();
  await expect(nav.getByText(`Help for: ${tab}`)).toBeVisible();
  await expect(nav.getByRole("button", { name: tab, exact: true })).toHaveCount(0);
  const body = sheet.locator(".body");
  await expect(sheet.getByRole("heading", { name: "The adopted text", level: 3 })).toBeVisible();

  for (const [link, heading, publishing] of [
    ["Proposals", "Proposals", false],
    ["A proposal", "A proposal", false],
    ["Proposing a change", "Proposing a change", false],
    ["Combined", "Combined", true],
    ["Reports", "Reports", true],
    ["Admin", "Admin", false],
    [tab, "The adopted text", false],
  ] as const) {
    await body.evaluate((e) => (e.scrollTop = e.scrollHeight));
    await nav.getByRole("button", { name: link, exact: true }).click();
    await expect(nav.getByText(`Help for: ${link}`)).toBeVisible();
    await expect(sheet.getByRole("heading", { name: heading, exact: true, level: 3 })).toBeVisible();
    await expect(sheet.getByRole("heading", { name: "Publishing a committee report" })).toHaveCount(publishing ? 1 : 0);
    // The pressed link is gone: the text has the focus, at its top, so the keys read on from there.
    await expect(body).toBeFocused();
    expect(await body.evaluate((e) => e.scrollTop)).toBe(0);
  }
  expect(page.url()).toContain("#/birthday-party/text");

  // From First steps every page is a link, the screen's own too.
  await nav.getByRole("button", { name: "Reports", exact: true }).click();
  await nav.getByRole("button", { name: "First steps" }).click();
  await expect(sheet.getByRole("heading", { name: "If you are new to the committee's site" })).toBeVisible();
  await expect(nav.getByText("Help for:")).toHaveCount(0);
  await nav.getByRole("button", { name: "Reports", exact: true }).click();
  await expect(sheet.getByRole("heading", { name: "Reports", exact: true, level: 3 })).toBeVisible();
  // "Back to this screen's help" is that, whichever page was open before.
  await nav.getByRole("button", { name: "First steps" }).click();
  await nav.getByRole("button", { name: "Back to this screen’s help" }).click();
  await expect(nav.getByText(`Help for: ${tab}`)).toBeVisible();
  await nav.getByRole("button", { name: "Reports", exact: true }).click();

  // Closed and opened again, it is the screen's own page.
  await sheet.getByRole("button", { name: "Close" }).click();
  await page.getByRole("banner").getByRole("button", { name: "Help", exact: true }).click();
  await expect(nav.getByText(`Help for: ${tab}`)).toBeVisible();
});

for (const [width, height] of [
  [1600, 900],
  [390, 700],
] as const) {
  test(`at ${width}px the text is cut inside the sheet, and its last line is in view at the end`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const { sheet } = await openHelp(page, "/#/birthday-party/text");
    const body = sheet.locator(".body");
    await expect(sheet.getByRole("heading", { name: "The adopted text", level: 3 })).toBeVisible();

    // The text ends above the sheet's edge, so a half line never runs into the page behind.
    const gap = await body.evaluate((e) => e.closest("dialog")!.getBoundingClientRect().bottom - e.getBoundingClientRect().bottom);
    expect(gap).toBeGreaterThanOrEqual(8);

    await body.evaluate((e) => (e.scrollTop = e.scrollHeight));
    const room = await body.evaluate((e) => {
      const last = [...e.querySelectorAll("p, li")].at(-1)!;
      return e.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
    });
    expect(room).toBeGreaterThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}
