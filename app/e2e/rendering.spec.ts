import { expect, test } from "@playwright/test";

// A PR body carrying raw HTML and a dangerous-scheme link must render as
// inert text: no elements, no href, nothing executed (§10, §20).
test("untrusted markup renders as text", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const p = json.sets[0].proposals.find((x: { id: string }) => x.id === "4.2");
    p.body[0].text += '\n\n<img src="x" onerror="window.__pwned=1">\n\n[evil](javascript:window.__pwned=1)';
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/lpo/p/4.2");
  await expect(page.getByRole("heading", { level: 1, name: "Voting members seasoning requirement" })).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  expect(await page.evaluate(() => ("__pwned" in window ? window.__pwned : undefined))).toBeUndefined();
  const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content"));
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("https://api.github.com");
  expect(csp).not.toContain("cloudflare");
});

test("unknown set shows the Nolan Chart", async ({ page }) => {
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "You’re off the chart." })).toBeVisible();
  await expect(page.getByRole("img", { name: "The Nolan Chart, with a point outside it" })).toBeVisible();
  await expect(page.getByText(/after David Nolan \(1943–2010\)/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});
