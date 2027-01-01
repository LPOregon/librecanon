import { expect, test, webkit, type Browser, type Locator, type Page } from "@playwright/test";
import { birthdayParty, mockRoster, mockWrites, patch, proposal, signIn } from "./helpers";

// The shell faults of the simulated round of 2026-12-31: menus, the phone's action bar, toasts, small layout.
const AUTHOR = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const CHAIR = { name: "Jeanne Sato", roles: { "birthday-party": "chair" } };
const box = async (at: Locator) => (await at.boundingBox())!;
const open = async (page: Page, path: string) => {
  await page.goto(`/#/birthday-party${path}`);
  await expect(page.locator("main h1, .doc .line").first()).toBeVisible();
};

// The faults on a phone were seen in WebKit, which the config runs only for rotation.
test.describe("phone, in WebKit", () => {
  let browser: Browser;
  test.beforeAll(async () => (browser = await webkit.launch()));
  test.afterAll(() => browser.close());
  const phone = async (baseURL: string | undefined) =>
    (await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();

  test("the account menu opens under its button", async ({ baseURL }) => {
    const page = await phone(baseURL);
    await signIn(page, AUTHOR);
    await open(page, "/text");
    const button = page.getByRole("button", { name: /Open account menu/ });
    await button.click();
    await expect(async () => {
      const [at, menu] = [await box(button), await box(page.locator("#person-menu"))];
      expect(menu.y - (at.y + at.height)).toBeGreaterThanOrEqual(0);
      expect(menu.y - (at.y + at.height)).toBeLessThanOrEqual(16);
    }).toPass({ timeout: 5000 });
    await page.context().close();
  });

  test("the Theme menu opens under its button", async ({ baseURL }) => {
    const page = await phone(baseURL);
    await page.goto("/#/");
    const button = page.getByRole("button", { name: "Theme", exact: true });
    await button.click();
    await expect(async () => {
      const [at, menu] = [await box(button), await box(page.locator("#theme-menu"))];
      expect(Math.abs(menu.y - (at.y + at.height))).toBeLessThanOrEqual(16);
    }).toPass({ timeout: 5000 });
    await page.context().close();
  });

  test("while the comment box is in use, no part of the action bar lies under the tabs", async ({ baseURL }) => {
    const page = await phone(baseURL);
    await signIn(page, AUTHOR);
    await open(page, "/p/1");
    const bar = page.locator(".action-bar");
    const field = page.locator("#comment-field");
    await field.fill("A thought.\nA second line.");
    await expect(bar).toBeHidden();
    await field.blur();
    // With words in the box it stands in the page, after "Post comment".
    await expect(bar).toBeVisible();
    await expect(bar).toHaveCSS("position", "static");
    await page.context().close();
  });
});

test("the comment box grows with what is typed", async ({ page }) => {
  await signIn(page, AUTHOR);
  await open(page, "/p/1");
  const field = page.locator("#comment-field");
  const empty = (await box(field)).height;
  await field.fill(Array.from({ length: 8 }, (_, i) => `Line ${i + 1}.`).join("\n"));
  expect((await box(field)).height).toBeGreaterThan(empty * 1.8);
  expect(await field.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
});

test("on a proposal page the toast keeps to the side column", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write"]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, AUTHOR);
  await open(page, "/p/1");
  await page.getByRole("button", { name: "More actions" }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Copy link", exact: true }).filter({ visible: true }).click();
  const toast = page.locator(".toast");
  await expect(toast).toHaveText("Link copied.");
  const wording = await box(page.locator(".proposal > div").first());
  await expect.poll(async () => (await box(toast)).x).toBeGreaterThanOrEqual(wording.x + wording.width);
});

test("a toast from before the meeting moved on goes with the move @timing", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write"]);
  await signIn(page, CHAIR);
  await open(page, "/text");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  const meeting = page.getByRole("region", { name: "Meeting", exact: true });
  await expect(meeting).toBeVisible();
  const next = meeting.getByRole("button", { name: /^Next: #/ });
  await next.click();
  await page
    .getByRole("button", { name: /^More about/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  const toast = page.locator(".toast");
  await expect(toast).toHaveText("Link copied.");
  await page.waitForTimeout(1500);
  await next.click();
  // Well inside the six seconds it would otherwise stand.
  await expect(toast).toHaveCount(0, { timeout: 2000 });
});

test("the Depends on line is upright, in the body ink", async ({ page }) => {
  await patch(page, (json) => (proposal(json, "1").condition = "Only if #2 does not pass."));
  await open(page, "/p/1");
  const line = page.locator(".head .depends");
  await expect(line).toHaveCSS("font-style", "normal");
  expect(await line.evaluate((e) => getComputedStyle(e).color)).toBe(await page.locator("h1").evaluate((e) => getComputedStyle(e).color));
});

test("a typed search does not list the fixed entries it does not name", async ({ page }) => {
  await open(page, "");
  await page.getByRole("button", { name: /^Filter by article/ }).click();
  const picker = page.getByRole("dialog", { name: "Filter by article" });
  await picker.getByRole("searchbox", { name: "Find an article" }).fill("II");
  await expect(picker.getByRole("button", { name: "All articles" })).toBeHidden();
  await expect(picker.locator(".choice.is-first")).toBeVisible();
});

test("the words after a row's link in Yours run on from it, and no line starts with their dot", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await patch(page, (json) => {
    for (const p of birthdayParty(json).proposals.filter((p: { author: string }) => p.author === AUTHOR.name))
      Object.assign(p, { body: [], title: "Let the Board spend up to fourteen thousand dollars without asking" });
  });
  await signIn(page, AUTHOR);
  await open(page, "/text");
  const rows = page.getByRole("group", { name: "Yours" }).locator("li:not([hidden]) > span:has(> .meta .yours-tag)");
  await expect(rows.first()).toBeVisible();
  const apart = await rows.evaluateAll((all) =>
    all.map((row) => {
      const lines = [...row.querySelector("a")!.getClientRects()];
      const words = row.querySelector(".meta")!.getClientRects()[0]!;
      const last = lines.at(-1)!;
      return Math.abs(words.top + words.height / 2 - (last.top + last.height / 2));
    }),
  );
  for (const off of apart) expect(off).toBeLessThan(8);
});

test("the facts under a title stand apart, each dot in the gap or clipped away", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/p/1");
  const gaps = await page.locator(".head .facts").evaluate((row) => {
    const left = row.getBoundingClientRect().left;
    const items = [...row.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
    // Each fact either starts its line, at the row's own edge, or leaves room for its dot after the one before.
    return items.map((r, i) => (Math.abs(r.left - left) < 1 ? 16 : r.left - items[i - 1]!.right));
  });
  expect(gaps.length).toBeGreaterThan(1);
  for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(10);
});

test("a rename shows the whole name and is said once", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockRoster(page, [
    { id: 3, name: "Chris Chair", role: "chair" },
    { id: 7, name: "Beatrice Alexandra Featherstonehaugh", role: "member" },
  ]);
  await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("More actions for Beatrice Alexandra Featherstonehaugh").click();
  await page.getByRole("button", { name: /^Rename Beatrice/ }).click();
  const field = page.getByLabel("New name");
  expect(await field.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await field.fill("Beatrice Featherstonehaugh");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Renamed." })).toHaveCount(1);
  await expect(page.locator(".toast")).toHaveCount(0);
});
