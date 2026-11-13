import { expect, test } from "@playwright/test";

test("shell has skip link, wordmark and nav with current page marked", async ({ page }) => {
  await page.goto("/#/lpo");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await skip.focus();
  await expect(skip).toBeFocused();
  await expect(page.getByRole("banner").getByRole("link", { name: /LibreCanon/ })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Proposals" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Combined" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Text" })).toBeVisible();
});

test("combined nav carries the selection and badges its count", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=2,3");
  const nav = page.getByRole("navigation", { name: "Main" });
  const combined = nav.getByRole("link", { name: /Combined 2/ });
  await expect(combined).toBeVisible();
  expect(await combined.getAttribute("href")).toContain("sel=2,3");
  await expect(combined).toHaveAttribute("aria-current", "page");
});

test("set picker lists every set with counts", async ({ page }) => {
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Choose a body of rules" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Libertarian Party of Oregon.*proposals/ })).toBeVisible();
});

test("unknown route keeps the Nolan tribute in an empty block", async ({ page }) => {
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByText(/David Nolan \(1943–2010\)/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});
