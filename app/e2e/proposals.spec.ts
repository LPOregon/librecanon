import { expect, test } from "@playwright/test";

test("filter and select", async ({ page }) => {
  await page.goto("/#/lpo");
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon" })).toBeVisible();
  await page.getByLabel("Status").selectOption("discussing");
  const row = page.locator("li", { has: page.locator('a[href="#/lpo/p/4.2"]') });
  await expect(row).toBeVisible();
  await row.getByRole("checkbox").check();
  await expect(page.getByRole("link", { name: /Combine \(1\)/ })).toBeVisible();
});

// A proposal that is behind its base must say so in the list: a conflict is not "no changes" (SPEC.md §5, §8).
test("list rows show behind results and never call a conflict 'no changes'", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const byId = (id: string) => json.sets[0].proposals.find((x: { id: string }) => x.id === id);
    Object.assign(byId("4.2"), { edits: {}, behind: { onto: "main", result: "conflict" } });
    Object.assign(byId("6"), { edits: {}, behind: { onto: "main", result: "empty" } });
    Object.assign(byId("7"), { behind: { onto: "main", result: "rebased" } });
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/lpo");
  const row = (id: string) => page.locator("li", { has: page.locator(`a[href="#/lpo/p/${id}"]`) }).first();
  await expect(row("4.2")).toContainText("Conflicts with newer current main");
  await expect(row("4.2")).not.toContainText("no changes");
  await expect(row("6")).toContainText("Already in main");
  await expect(row("7")).toContainText("Shown rebased onto current main");
  await expect(row("7")).toContainText("VII Sec. 5"); // its changes are still listed
  await expect(row("4.0")).not.toContainText("main"); // an ordinary row stays quiet
});

// Going straight from one set to another reuses the screen, so nothing may be computed once from `set`.
test("switching sets in place shows the other set's data", async ({ page }) => {
  await page.goto("/#/lpo");
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toBeVisible();
  await page.evaluate(() => { window.location.hash = "#/lp-national"; });
  await expect(page.locator('a[href="#/lp-national/p/4"]')).toBeVisible();
  await expect(page.locator('a[href="#/lpo/p/4.2"]')).toHaveCount(0);
  // The checkbox state must belong to the new set: selecting there builds a link for that set.
  await page.locator("li", { has: page.locator('a[href="#/lp-national/p/4"]') }).getByRole("checkbox").check();
  await expect(page.getByRole("link", { name: /Combine \(1\)/ })).toHaveAttribute("href", /lp-national\/combine/);
});

test("switching sets in place on a proposal page shows the other set's proposal", async ({ page }) => {
  await page.goto("/#/lpo/p/1");
  await expect(page.getByRole("heading", { name: /#1 / })).toContainText("ExComm");
  await page.evaluate(() => { window.location.hash = "#/lp-national/p/1"; });
  await expect(page.getByRole("heading", { name: /#1 / })).not.toContainText("ExComm");
  await expect(page.getByRole("heading", { name: /#1 / })).toBeVisible();
});

test("switching sets in place on the combine and text screens shows the other set", async ({ page }) => {
  await page.goto("/#/lpo/combine?sel=4.2");
  await expect(page.getByText(/#4\.2/).first()).toBeVisible();
  await page.evaluate(() => { window.location.hash = "#/lp-national/combine?sel=4"; });
  await expect(page.getByText(/#4(?![.\w])/).first()).toBeVisible();
  await expect(page.getByText(/#4\.2/)).toHaveCount(0);
  await page.evaluate(() => { window.location.hash = "#/lpo/text"; });
  await expect(page.getByText(/Executive Committee/).first()).toBeVisible();
  await page.evaluate(() => { window.location.hash = "#/lp-national/text"; });
  await expect(page.getByText(/Executive Committee/)).toHaveCount(0);
  await expect(page.getByText(/Article 15|ARTICLE 15/).first()).toBeVisible();
});
