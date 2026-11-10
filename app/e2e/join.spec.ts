import { expect, test } from "@playwright/test";
import { join, mockApi, PASSPHRASE } from "./helpers";

test("join with the passphrase", async ({ page }) => {
  await mockApi(page);
  await join(page);
});

test("wrong passphrase is rejected", async ({ page }) => {
  await mockApi(page);
  await page.goto("/#/lpo/join");
  await page.getByLabel("Your name", { exact: true }).fill("E2E Member");
  await page.getByLabel("Committee passphrase", { exact: true }).fill(`wrong ${PASSPHRASE}`);
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "Leave" })).toBeHidden();
});
