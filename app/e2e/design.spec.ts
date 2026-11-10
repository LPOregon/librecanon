import { expect, test } from "@playwright/test";

// Step 7 checks: dark theme stays legible, phone width doesn't scroll sideways.
test("dark mode keeps text legible", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/#/lpo");
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon", exact: true })).toBeVisible();
  const [fg, bg] = await page.evaluate(() => {
    const s = getComputedStyle(document.body);
    return [s.color, s.backgroundColor];
  });
  expect(fg).not.toBe(bg);
});

test("360px wide has no horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/#/lpo/combine?sel=4.0,4.2");
  await expect(page.getByText(/Conflict over base lines/)).toBeVisible();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
});
