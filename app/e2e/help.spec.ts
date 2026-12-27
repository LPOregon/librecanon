import { expect, test, type Locator, type Page } from "@playwright/test";
import { patch, selectSentence, signIn, fullEditor } from "./helpers";

const MEMBER = { name: "Member", roles: { "birthday-party": "member" } };

/** Opens Help from `scope`, checks the page renders inside the app and nothing navigated away, then closes it with Escape. */
async function opensHelp(page: Page, scope: Locator, heading: string, publishing = false) {
  const before = page.url();
  await scope.getByRole("button", { name: "Help", exact: true }).click();
  const help = page.getByRole("dialog", { name: "Help", exact: true });
  await expect(help.getByRole("heading", { name: heading, exact: true, level: 3 })).toBeVisible();
  await expect(help.getByRole("heading", { name: "Publishing a committee report" })).toHaveCount(publishing ? 1 : 0);
  await expect(help.locator("a[href^='http']")).toHaveCount(0);
  expect(page.url()).toBe(before);
  expect(page.context().pages()).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
}

for (const [path, heading, publishing] of [
  ["/#/birthday-party", "Proposals", false],
  ["/#/birthday-party/combine?sel=2,3", "Combined", true],
  ["/#/birthday-party/text", "The adopted text", false],
  ["/#/birthday-party/reports", "Reports", true],
  ["/#/birthday-party/p/2", "A proposal", false],
  ["/#/birthday-party/admin", "Admin", false],
  ["/#/", "Proposals", false],
  ["/#/admin", "Admin", false],
  ["/#/birthday-party/idea/0b7e1c2a-4d5f-4a6b-8c9d-0e1f2a3b4c5d", "The adopted text", false],
] as const) {
  test(`Help on ${path} opens its page in the app`, async ({ page }) => {
    await signIn(page, { name: "Chair", roles: { "birthday-party": "chair" } });
    await page.goto(path);
    await opensHelp(page, page.getByRole("banner"), heading, publishing);
  });
}

test("First steps is a page of its own in any Help sheet, and closing starts over at the screen's page", async ({ page }) => {
  await page.goto("/#/birthday-party/reports");
  const button = page.getByRole("banner").getByRole("button", { name: "Help", exact: true });
  await button.click();
  const help = page.getByRole("dialog", { name: "Help", exact: true });
  const own = help.getByRole("heading", { name: "Reports", exact: true, level: 3 });
  const member = help.getByRole("heading", { name: "If you are new to the committee's site" });
  await expect(own).toBeVisible();
  await expect(member).toHaveCount(0);
  await help.getByRole("button", { name: "First steps" }).click();
  await expect(member).toBeVisible();
  await expect(help.getByRole("heading", { name: "If you run the site (chair or admin)" })).toBeVisible();
  await expect(own).toHaveCount(0);
  await help.getByRole("button", { name: "Back to this screen’s help" }).click();
  await expect(own).toBeVisible();
  await help.getByRole("button", { name: "First steps" }).click();
  await help.getByRole("button", { name: "Close" }).click();
  await expect(help).toBeHidden();
  await button.click();
  await expect(own).toBeVisible();
  await expect(member).toHaveCount(0);
});

test("the editor has its own Help, in place and in the sheet, and closing Help leaves the editor open", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const inPlace = page.getByRole("region", { name: "Propose a change" });
  await opensHelp(page, inPlace, "Proposing a change");
  await expect(inPlace).toBeVisible();

  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "Amend #4.2" });
  await opensHelp(page, sheet, "Proposing a change");
  await expect(sheet).toBeVisible();
});

test("on a site that hides names, the editor and comment form say typed names stay visible", async ({ page }) => {
  await signIn(page, MEMBER);
  await patch(page, (json) => {
    json.visibility = "redacted";
  });
  await page.goto("/#/birthday-party/p/2");
  await expect(page.getByText(/A name or email address you type here stays visible/).first()).toBeVisible();
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  await expect(page.getByRole("dialog", { name: "Amend #2" }).getByText(/you type here stays visible/)).toBeVisible();
});

test("Close returns focus to the Help button, and leaving the screen closes Help", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const button = page.getByRole("banner").getByRole("button", { name: "Help", exact: true });
  await button.click();
  const help = page.getByRole("dialog", { name: "Help", exact: true });
  await expect(help.getByRole("heading", { name: "Proposals", level: 3 })).toBeVisible();
  await help.getByRole("button", { name: "Close" }).click();
  await expect(help).toBeHidden();
  await expect(button).toBeFocused();

  await button.click();
  await expect(help).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/birthday-party/reports";
  });
  await expect(help).toBeHidden();
  await button.click();
  await expect(help.getByRole("heading", { name: "Reports", exact: true, level: 3 })).toBeVisible();
});

for (const width of [360, 820, 1440]) {
  test(`at ${width}px signed out, Help sits beside the control before it without overlapping`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/#/birthday-party");
    const help = await page.getByRole("banner").getByRole("button", { name: "Help", exact: true }).boundingBox();
    const theme = await page.getByRole("banner").getByRole("button", { name: "Theme", exact: true }).boundingBox();
    expect(help!.width).toBeGreaterThanOrEqual(32);
    expect(help!.x).toBeGreaterThanOrEqual(theme!.x + theme!.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}

test("Help scrolls by keyboard as soon as it opens", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/#/birthday-party/text");
  const opener = page.getByRole("button", { name: "Help", exact: true });
  await opener.focus();
  await page.keyboard.press("Enter");
  const body = page.getByRole("dialog", { name: "Help", exact: true }).locator(".body");
  await expect(body.getByRole("heading").first()).toBeVisible();
  await expect(body).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect.poll(() => body.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});
