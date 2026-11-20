import { expect, test } from "@playwright/test";
import { mockWrites, patch, proposal, signIn } from "./helpers";

test("a stale tab shows the reload message when focus returns", async ({ page }) => {
  await page.route("**/data/version.json", (route) => route.fulfill({ json: { engine: "new-engine", formats: { snapshot: 2, config: 2, backup: 1, edition: 1 } } }));
  await page.goto("/#/lpo");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText(/newer version.*reload/i)).toBeVisible();
});

test("a stale tab refuses to write and keeps what was typed", async ({ page }) => {
  await signIn(page, { roles: { lpo: "member" } });
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill("Keep me.");
  await page.route("**/data/version.json", (route) => route.fulfill({ json: { engine: "new-engine", formats: { snapshot: 2, config: 2, backup: 1, edition: 1 } } }));
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("alert")).toContainText("newer version");
  await expect(page.getByLabel("Add a comment")).toHaveValue("Keep me.");
  expect(sent).toHaveLength(0);
});

test("a posted comment is read back from the Worker and shows in the discussion", async ({ page }) => {
  const BODY = "The record shows me.";
  let loads = 0;
  // The first load boots the page; the one after the write is the Worker's answer, which now holds the comment.
  await page.route("**/data/snapshot.json", async (route) => {
    loads += 1;
    const res = await route.fetch();
    const json = await res.json();
    if (loads > 1) proposal(json, "1").comments = [{ by: "Alex", createdAt: "2026-11-15T20:00:00Z", body: BODY }];
    await route.fulfill({ response: res, json });
  });
  await signIn(page, { name: "Alex", roles: { lpo: "alternate" } });
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill(BODY);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.locator("article.comment", { hasText: BODY })).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toEqual({ set: "lpo", number: 1, body: BODY });
  expect(loads).toBe(2);
});

test("an alternate cannot amend or set a status, but can comment", async ({ page }) => {
  await signIn(page, { name: "Alex", roles: { lpo: "alternate" } });
  await page.goto("/#/lpo/p/1");
  await expect(page.getByRole("button", { name: "Post comment" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
});

test("an unconfirmed comment keeps its draft, is not sent again, and is not confirmed by matching its text", async ({ page }) => {
  await signIn(page, { name: "Alex", roles: { lpo: "alternate" } });
  const sent = await mockWrites(page, [{ path: "/api/comment", status: 503, json: { error: "unavailable" } }]);
  await patch(page, (json) => { proposal(json, "1").comments = [{ by: "Alex", createdAt: "2026-11-15T20:00:00Z", body: "Same words." }]; });
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill("Same words.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("alert")).toContainText("could not be confirmed");
  await expect(page.getByLabel("Add a comment")).toHaveValue("Same words.");
  await expect(page.getByRole("button", { name: "Post comment" })).toBeDisabled();
  expect(sent).toHaveLength(1);
  // Refreshing shows the record; it never decides for the person that their send landed.
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByLabel("Add a comment")).toHaveValue("Same words.");
  await expect(page.getByRole("button", { name: "Post comment" })).toBeEnabled();
  expect(sent).toHaveLength(1);
});

test("a refused comment says why and keeps the draft", async ({ page }) => {
  await signIn(page, { name: "Alex", roles: { lpo: "alternate" } });
  await mockWrites(page, [{ path: "/api/comment", status: 403, json: { error: "forbidden" } }]);
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill("Not allowed.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("alert")).toContainText("Your role does not allow that");
  await expect(page.getByLabel("Add a comment")).toHaveValue("Not allowed.");
  await expect(page.getByRole("button", { name: "Post comment" })).toBeEnabled();
});

test("comment drafts stay with their proposal", async ({ page }) => {
  await signIn(page, { name: "Alex", roles: { lpo: "alternate" } });
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill("About one.");
  await page.goto("/#/lpo/p/2");
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
  await page.getByLabel("Add a comment").fill("About two.");
  await page.goto("/#/lpo/p/1");
  await expect(page.getByLabel("Add a comment")).toHaveValue("About one.");
});

test("an unreadable snapshot shows the failure block, and Retry reads again", async ({ page }) => {
  let fail = true;
  await page.route("**/api/snapshot", (route) => (fail ? route.fulfill({ status: 500, json: { error: "boom" } }) : route.fallback()));
  await page.goto("/#/lpo");
  const block = page.getByRole("alert");
  await expect(block).toContainText("Couldn’t read the record.");
  await expect(block).not.toContainText("offline");
  fail = false;
  await block.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("an offline load says so", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { get: () => false }));
  await page.route("**/api/snapshot", (route) => route.abort());
  await page.goto("/#/lpo");
  await expect(page.getByRole("alert")).toContainText("You’re offline.");
  // Retry itself is exercised by the failure test above.
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("older data formats on the current engine ask for a migration, not a reload", async ({ page }) => {
  const real = await (await page.request.get("/data/version.json")).json();
  const old = { engine: real.engine, formats: { snapshot: 1, config: 1, backup: 1, edition: 1 } };
  await page.route(/\/(data\/version\.json|api\/version)$/, (route) => route.fulfill({ json: old }));
  await page.goto("/#/lpo");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("This data requires migration before saving.")).toBeVisible();
});

test("the Access return trip restores where the person was", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("librecanon/return", JSON.stringify({ hash: "#/lpo/p/1" })));
  await page.goto("/");
  await expect(page).toHaveURL(/#\/lpo\/p\/1$/);
  expect(await page.evaluate(() => sessionStorage.getItem("librecanon/return"))).toBeNull();
});

test("the Access return trip never overwrites a fragment that survived", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("librecanon/return", JSON.stringify({ hash: "#/lpo/p/1" })));
  await page.goto("/#/lpo/text");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page).toHaveURL(/#\/lpo\/text$/);
});
