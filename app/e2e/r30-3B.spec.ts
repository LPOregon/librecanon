// What only a browser shows of the Proposals list and Combined (SPEC §8).
import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, patch, proposal, signIn } from "./helpers";

const LIST = "/#/birthday-party";
const searchBox = (page: Page) => page.getByRole("searchbox", { name: "Find a proposal" });
const tab = (page: Page, name: RegExp) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name });

/** Three recommended proposals, for the ranking. */
const recommended = (page: Page) =>
  patch(page, (json) => {
    for (const p of birthdayParty(json).proposals) if (["1", "2", "3"].includes(p.id)) p.status = "recommended";
  });

/** One proposal closed with 2027 and the rest current in 2029. */
const twoYears = (page: Page) =>
  patch(page, (json) => {
    const set = birthdayParty(json);
    set.config.cycle = "2029";
    for (const p of set.proposals) p.cycle = "2029";
    Object.assign(proposal(json, "1"), {
      cycle: "2027",
      state: "closed",
      stateHistory: [{ id: "900", event: "cycle-closed", by: "E2E Chair", date: "2027-10-01" }],
    });
  });

test('"/" goes to the search box from the page, not from a field or a dialog', async ({ page }) => {
  await page.goto(LIST);
  await expect(page.locator("a.title").first()).toBeVisible();
  await page.keyboard.press("/");
  await expect(searchBox(page)).toBeFocused();
  await expect(searchBox(page)).toHaveValue("");
  await page.keyboard.press("/");
  await expect(searchBox(page)).toHaveValue("/");
  await searchBox(page).clear();
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await page.keyboard.press("/");
  await expect(searchBox(page)).not.toBeFocused();
});

test("Skip to search comes right after Skip to content", async ({ page }) => {
  await page.goto(LIST);
  await expect(page.locator("a.title").first()).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to search" })).toBeFocused();
});

test("Copy list copies one line an item of the next meeting", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(LIST);
  await page.getByRole("button", { name: /^Next meeting \d+$/ }).click();
  const items = await page.locator("a.title").count();
  await page.getByRole("button", { name: "Copy list" }).click();
  await expect(page.getByText("Copied the list.")).toBeVisible();
  const lines = (await page.evaluate(() => navigator.clipboard.readText())).split("\n");
  expect(lines).toHaveLength(items);
  for (const line of lines) expect(line).toMatch(/^#[0-9a-z.-]+ · /i);
});

test("the selection bar says what left the selection, until the selection is changed", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "6"), { status: "not-recommended", locked: true }));
  await page.goto(`${LIST}?sel=2,6`);
  const bar = page.getByRole("region", { name: "Selection" });
  await expect(bar).toContainText("#6 left the selection: it is no longer recommended.");
  await expect(bar).toContainText("1 selected");
  await bar.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByText("left the selection")).toHaveCount(0);
});

test("a past year is visited: leaving the list and coming back shows the current cycle", async ({ page }) => {
  await twoYears(page);
  await page.goto(LIST);
  const cycle = page.getByLabel("Cycle", { exact: true });
  await cycle.selectOption("2027");
  await expect(page.getByRole("heading", { name: /^2027, closed/ })).toBeVisible();
  await page.locator("a.title").first().click();
  await page.getByRole("link", { name: "Proposals", exact: true }).first().click();
  await expect(page.getByLabel("Cycle", { exact: true })).toHaveValue("2029");
  await cycle.selectOption("2027");
  await tab(page, /^Combined/).click();
  await tab(page, /^Proposals$/).click();
  await expect(cycle).toHaveValue("2029");
});

// The select's own list (base-select, ui.css) is chosen from with the pointer and stays on a phone's screen.
test("the cycle list opens on the page, fits a phone and takes a click", async ({ page }) => {
  await twoYears(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(LIST);
  const cycle = page.getByLabel("Cycle", { exact: true });
  expect(await cycle.evaluate((el) => getComputedStyle(el).appearance)).toBe("base-select");
  await cycle.click();
  const option = cycle.locator('option[value="2027"]');
  const box = (await option.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.height).toBeGreaterThanOrEqual(36);
  await option.click();
  await expect(page.getByRole("heading", { name: /^2027, closed/ })).toBeVisible();
});

test("the top bar's Proposals opens the list at its top; Back returns to the row", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto(LIST);
  const last = page.locator("a.title").last();
  await last.click();
  await expect(page).toHaveURL(/\/p\//);
  await page.goBack();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await last.click();
  await expect(page).toHaveURL(/\/p\//);
  await tab(page, /^Proposals$/).click();
  await expect(page.locator("a.title").first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test('a filter by article that finds nothing does not offer "All articles" beside "No matches."', async ({ page }) => {
  await page.goto(LIST);
  await page.getByRole("button", { name: /^Filter by article/ }).click();
  const picker = page.getByRole("dialog", { name: "Filter by article" });
  await picker.getByRole("searchbox", { name: "Find an article" }).fill("zzzz");
  await expect(picker.getByText("No matches.")).toBeVisible();
  await expect(picker.getByRole("button", { name: "All articles" })).toHaveCount(0);
});

test("Leave out puts an item last, keeps focus on its row, and the last ranked item has no way down", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await recommended(page);
  await page.route("**/api/rankings*", (route) => route.fulfill({ json: { rankings: [], mine: null } }));
  await page.goto(LIST);
  await page.getByRole("button", { name: "Committee ranking" }).click();
  const sheet = page.getByRole("dialog", { name: "Committee ranking" });
  await expect(sheet.getByRole("button", { name: "Move #3 down" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Leave out #1" }).click();
  await expect(sheet.getByRole("listitem").last()).toContainText("#1");
  await expect(sheet.getByRole("button", { name: "Leave out #1" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Move #1 up" })).toBeFocused();
});

test("the chair starts a meeting from the list, and Text opens with the bar up", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await page.goto(LIST);
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/text/);
  await expect(page.getByRole("button", { name: "Start meeting", exact: true })).toHaveCount(0);
});

test("Present shows large type without the top bar", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  const size = () =>
    page
      .locator(".doc")
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  await expect(page.locator(".doc").first()).toBeVisible();
  const before = await size();
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page.locator("header.app-bar")).toBeHidden();
  expect(await size()).toBeGreaterThan(before * 1.3);
  // The text uses the width.
  expect((await page.locator(".doc :is(h2, h3)").first().boundingBox())!.width).toBeGreaterThan(700);
  await page.getByRole("button", { name: "Stop presenting" }).click();
  await expect(page.locator("header.app-bar")).toBeVisible();
});

test("Present enlarges the versions of a conflict too, at full width", async ({ page }) => {
  await patch(page, (json) => {
    const range = proposal(json, "4.0").edits.bylaws[0].slice(0, 2);
    proposal(json, "4.0").edits.bylaws = [[...range, ["Members sign in at the door."]]];
    proposal(json, "4.2").edits.bylaws = [[...range, ["Members register forty-five days before."]]];
  });
  await page.goto("/#/birthday-party/combine?sel=4.0,4.2&present=1");
  const conflict = page.locator(".doc .conflict").first();
  await expect(conflict).toBeVisible();
  expect((await conflict.boundingBox())!.width).toBeGreaterThan(700);
  const text = conflict.locator(".version > .text").first();
  const body = page.locator(".doc").first();
  const size = (el: Element) => getComputedStyle(el).fontSize;
  expect(await text.evaluate(size)).toBe(await body.evaluate(size));
});

test("Read in context on a proposal that no longer fits does not say it is showing", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "4.2"), { edits: {}, behind: { onto: "adopted", result: "conflict" } }));
  await page.goto(`${LIST}/p/4.2`);
  await page.getByRole("link", { name: "Read in context" }).first().click();
  await expect(page.locator('p[aria-live="polite"]')).toContainText("#4.2 no longer fits the adopted text.");
  await expect(page.getByText("Showing #4.2 in the combined text")).toHaveCount(0);
});

test("the rail's long button is whole at a desktop width", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await recommended(page);
  await page.goto("/#/birthday-party/combine?sel=2");
  const button = page.getByRole("button", { name: "Replace with the recommended proposals" });
  await expect(button).toBeVisible();
  expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
