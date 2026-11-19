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
