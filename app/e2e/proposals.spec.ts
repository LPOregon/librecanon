import { expect, test } from "@playwright/test";

test("filter and select", async ({ page }) => {
  await page.goto("/#/lpo");
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon" })).toBeVisible();
  await page.getByLabel("Status").selectOption("discussing");
  const row = page.locator("li", { has: page.locator('a[href="#/lpo/p/4.2"]') });
  await expect(row).toBeVisible();
  await row.getByRole("checkbox").check();
  await expect(page.getByRole("link", { name: /Combine \(1\)/ })).toBeVisible();
});
