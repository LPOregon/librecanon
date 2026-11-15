import { expect, test } from "@playwright/test";

test("a stale tab shows the reload message when focus returns", async ({ page }) => {
  await page.route("**/data/version.json", (route) => route.fulfill({ json: { engine: "new-engine", formats: { snapshot: 2, config: 2 } } }));
  await page.goto("/#/lpo");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText(/newer version.*reload/i)).toBeVisible();
});

test("a Worker alternate can post a comment and is prompted to refresh", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.access = "worker";
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Alex", admin: false, roles: { lpo: "alternate" } } }));
  let posted = 0;
  await page.route("**/api/comment", async (route) => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ set: "lpo", body: "I agree." });
    posted++;
    await route.fulfill({ status: 201, json: { ok: true } });
  });
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill("I agree.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText(/comment saved.*refresh/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Post comment" })).toBeDisabled();
  await page.getByRole("button", { name: "Refresh shared record" }).click();
  await expect(page.getByRole("button", { name: "Post comment" })).toBeDisabled();
  await expect(page.getByLabel("Add a comment")).toHaveValue("I agree.");
  expect(posted).toBe(1);
  await expect(page.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
});

test("worker identity shows only the signed-in caller and gates Admin", async ({ page }) => {
  let admin = false;
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.access = "worker";
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/session", async (route) => {
    await route.fulfill({ json: { name: "Jane Doe", admin, roles: { lpo: "member" } } });
  });
  await page.goto("/#/lpo");
  await expect(page.getByRole("button", { name: /signed in as Jane Doe/i })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" })).toHaveCount(0);
  admin = true;
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" })).toBeVisible();
});

test("status appearance follows explicit decision meaning and leaves legacy meaning unknown", async ({ page }) => {
  let legacy = false;
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    if (legacy) json.v = 1;
    const set = json.sets.find((s: { id: string }) => s.id === "lpo");
    set.config.statuses.push(
      { id: "ordinary-reserved", label: "Reserved workflow", applies_to: ["proposal"], roles: ["chair"], in_package: true },
      { id: "decision-open", label: "Open decision", applies_to: ["proposal"], decided: true },
    );
    set.proposals[0].status = "ordinary-reserved";
    set.proposals[1].status = "decision-open";
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/lpo");
  const ordinary = page.locator("main span.chip", { hasText: "Reserved workflow" }).first();
  const decision = page.locator("main span.chip", { hasText: "Open decision" }).first();
  await expect(ordinary).not.toHaveClass(/is-gold|is-decided/);
  await expect(decision).toHaveClass(/is-decided/);
  legacy = true;
  await page.reload();
  await expect(decision).not.toHaveClass(/is-gold|is-decided/);
});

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
