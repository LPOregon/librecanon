import { expect, test } from "@playwright/test";
import { GOLDEN, mockApi } from "./helpers";

test("committee access create", async ({ page }) => {
  await mockApi(page);
  await page.goto("/#/lpo/admin");
  await expect(page.getByRole("heading", { name: /Admin —/ })).toBeVisible();
  await page.getByLabel("Personal token (memory only, never stored)").fill("ghp_admin");
  await page.getByLabel("New bot token").fill("ghp_bot");
  await page.getByLabel("Passphrase (5+ words)").fill("correct horse battery staple extra words");
  await page.getByLabel("Expires (YYYY-MM-DD)").fill(GOLDEN.expires);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("alert")).toBeHidden();
  await expect(page.locator("main p", { hasNot: page.locator("a, button") }).first()).toBeVisible();
});
