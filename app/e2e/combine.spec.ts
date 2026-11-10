import { expect, test } from "@playwright/test";

test("hard conflict names the conflict", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=4.0,4.2");
  await expect(page.getByText(/Conflict over base lines/)).toBeVisible();
});

test("soft conflict swaps order", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2,3,4.2,6,7,8,9");
  await expect(page.getByText(/Soft conflict in/)).toBeVisible();
  await page.getByRole("button", { name: "Swap order" }).first().click();
  await expect(page).toHaveURL(/order=/);
});

test("blank pick fills the clean view", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=4.1");
  await page.getByRole("combobox", { name: /Minimum registered members/ }).selectOption("10");
  await expect(page).toHaveURL(/blank\.4\.1\.X=10/);
});
