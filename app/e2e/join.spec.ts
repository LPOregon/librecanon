import { expect, test } from "@playwright/test";
import { join, mockApi } from "./helpers";

test("join with a personal token", async ({ page }) => {
  await mockApi(page);
  await join(page);
});

test("join without a name is rejected", async ({ page }) => {
  await mockApi(page);
  await page.goto("/#/lpo/join");
  await page.getByLabel("Personal access token", { exact: true }).fill("ghp_e2e_token");
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "Leave" })).toBeHidden();
});
