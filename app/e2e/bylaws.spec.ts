import { expect, test } from "@playwright/test";

test("view the bylaws text", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon", exact: true })).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toBeVisible();
});
