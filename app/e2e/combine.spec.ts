import { expect, test } from "@playwright/test";

test("hard conflict names the conflict", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=4.0,4.2");
  await expect(page.getByText("These proposals change the same text")).toBeVisible();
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

test("conflict block versions and drop", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=4.0,4.2");
  const block = page.locator(".doc .conflict");
  await expect(block.getByText("These proposals change the same text")).toBeVisible();
  await expect(block.locator(".version")).toHaveCount(2);
  await expect(block.locator(".version .text").first()).toContainText("registered in attendance");
  await expect(block.locator(".version .text").nth(1)).toContainText("forty-five days");
  await page.getByRole("button", { name: /^Drop #/ }).first().click();
  await expect(page).toHaveURL(/sel=(4\.0|4\.2)$/);
});

test("gap button collapses and expands unchanged sections", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2,3");
  await page.getByLabel("View").selectOption("changes-only");
  const gap = page.locator(".doc button.gap");
  await expect(gap).toHaveCount(1);
  await expect(gap).toContainText(/\d+ unchanged sections?|unchanged text/);
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toHaveCount(0);
  await gap.click();
  await expect(page.locator(".doc button.gap")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toBeVisible();
});

test("gap stays expanded when the selection changes", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2,3");
  await page.getByLabel("View").selectOption("changes-only");
  await page.locator(".doc button.gap").click();
  await page.goto("/#/lpo/combine?sel=2,3,4.1");
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toBeVisible();
});

test("base headings render as headings in redline view", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2");
  const doc = page.locator(".doc").first();
  await expect(doc.getByRole("heading", { level: 2, name: /^Article/ }).first()).toBeVisible();
  await expect(doc.getByText(/^#{2,3} /)).toHaveCount(0);
  await expect(doc.getByText("title: Libertarian Party of Oregon Bylaws")).toHaveCount(0);
  await expect(doc.getByText("---", { exact: true })).toHaveCount(0);
});
