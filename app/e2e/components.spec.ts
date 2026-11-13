import { expect, test } from "@playwright/test";

test("decided chip carries its vote", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const set = json.sets.find((s: { id: string }) => s.id === "lpo");
    const p = set.proposals[0];
    p.status = "recommended";
    p.statusHistory = [{ status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } }];
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/lpo");
  const chip = page.locator("main .chip.is-gold").first();
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("Recommended");
  await expect(chip).toContainText("9–3–1");
});

test("phone chip drops the vote and keeps the label", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const p = json.sets.find((s: { id: string }) => s.id === "lpo").proposals[0];
    p.status = "recommended";
    p.statusHistory = [{ status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } }];
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/lpo");
  const chip = page.locator("main .chip.is-gold").first();
  await expect(chip).toContainText("Recommended");
  await expect(chip.locator(".vote")).toBeHidden();
});

test("phone set name truncates to one line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/lpo");
  const name = page.getByRole("banner").locator(".set-name");
  await expect(name).toBeVisible();
  const flat = await name.evaluate((e) => {
    const bar = e.closest("header")!;
    return {
      wrap: getComputedStyle(e).whiteSpace,
      clipped: getComputedStyle(e).textOverflow,
      barFits: bar.scrollWidth <= bar.clientWidth + 1,
    };
  });
  expect(flat.wrap).toBe("nowrap");
  expect(flat.clipped).toBe("ellipsis");
  expect(flat.barFits).toBe(true);
});

test("row vote follows the list's width, not the viewport", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const p = json.sets.find((s: { id: string }) => s.id === "lpo").proposals[0];
    p.status = "recommended";
    p.statusHistory = [{ status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } }];
    await route.fulfill({ response: res, json });
  });
  // 660px viewport: wider than 40rem, but the list inside it is narrower than 40rem.
  await page.setViewportSize({ width: 660, height: 900 });
  await page.goto("/#/lpo");
  const chip = page.locator("main .chip.is-gold").first();
  await expect(chip).toContainText("Recommended");
  const listWidth = await page.locator("ul.rows").first().evaluate((e) => e.getBoundingClientRect().width);
  expect(listWidth).toBeLessThan(640);
  await expect(chip.locator(".vote")).toBeHidden();
  // 720px viewport: the list is at least 40rem wide, so the vote shows.
  await page.setViewportSize({ width: 720, height: 900 });
  await expect(chip.locator(".vote")).toBeVisible();
  await expect(chip).toContainText("9–3–1");
});
