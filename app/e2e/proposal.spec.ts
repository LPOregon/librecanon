import { expect, test } from "@playwright/test";

test("open one, see the redline", async ({ page }) => {
  await page.goto("/#/lpo/p/4.2");
  await expect(page.getByRole("heading", { name: /#4\.2/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Redline:/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend #4.2" }).first()).toBeVisible();
});
