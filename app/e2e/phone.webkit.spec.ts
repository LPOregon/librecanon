import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "./helpers";

// Faults of the simulated round of 2026-12-31 that were seen on a phone, in WebKit. A `*.webkit.spec.ts` runs in that project alone
// (playwright.config.ts), which CI runs where WebKit is installed.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const AUTHOR = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const box = async (at: Locator) => (await at.boundingBox())!;
const open = async (page: Page, path: string) => {
  await page.goto(`/#/birthday-party${path}`);
  await expect(page.locator("main h1, .doc .line").first()).toBeVisible();
};

test("the account menu opens under its button", async ({ page }) => {
  await signIn(page, AUTHOR);
  await open(page, "/text");
  const button = page.getByRole("button", { name: /Open account menu/ });
  await button.click();
  await expect(async () => {
    const [at, menu] = [await box(button), await box(page.locator("#person-menu"))];
    expect(menu.y - (at.y + at.height)).toBeGreaterThanOrEqual(0);
    expect(menu.y - (at.y + at.height)).toBeLessThanOrEqual(16);
  }).toPass({ timeout: 5000 });
});

test("the Theme menu opens under its button", async ({ page }) => {
  await page.goto("/#/");
  const button = page.getByRole("button", { name: "Theme", exact: true });
  await button.click();
  await expect(async () => {
    const [at, menu] = [await box(button), await box(page.locator("#theme-menu"))];
    expect(Math.abs(menu.y - (at.y + at.height))).toBeLessThanOrEqual(16);
  }).toPass({ timeout: 5000 });
});

test("while the comment box is in use, no part of the action bar lies under the tabs", async ({ page }) => {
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
});
