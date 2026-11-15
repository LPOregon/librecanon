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

test("unknown route shows the Nolan Chart", async ({ page }) => {
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "You’re off the chart." })).toBeVisible();
  await expect(page.getByRole("img", { name: "The Nolan Chart, with a point outside it" })).toBeVisible();
  await expect(page.getByText(/after David Nolan \(1943–2010\)/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});

test("unknown route is plain with easter eggs off", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.easterEggs = false;
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("img", { name: "The Nolan Chart, with a point outside it" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});

test("skip link focuses content without changing the route", async ({ page }) => {
  await page.goto("/#/lpo");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
  await expect(page).toHaveURL(/#\/lpo$/);
});
