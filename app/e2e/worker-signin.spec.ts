import { expect, test, type Page } from "@playwright/test";
import { patch } from "./helpers";

const worker = async (page: Page) => {
  await patch(page, (snapshot) => { snapshot.access = "worker"; });
};

test("worker Sign in stays on the route and shows the name", async ({ page }) => {
  await worker(page);
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "chair@example.org" } }));
  let sessionStatus = 403;
  await page.route("**/api/session", (route) => route.fulfill({ status: sessionStatus, json: { name: "Chair", admin: false, roles: { lpo: "chair" } } }));
  await page.goto("/#/lpo/combine?sel=2,3");
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  sessionStatus = 200;
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/#\/lpo\/combine\?sel=2,3/);
  await expect(page.getByRole("button", { name: /signed in as chair/i })).toBeVisible();
});

test("worker mode has no Join screen", async ({ page }) => {
  await worker(page);
  await page.goto("/#/lpo/join");
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon", exact: true })).toBeVisible();
  await expect(page.getByLabel("Personal access token", { exact: true })).toHaveCount(0);
});

test("signed-in non-member sees the list message, not a join link", async ({ page }) => {
  await worker(page);
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "friend@example.org" } }));
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Friend", admin: false, roles: {} } }));
  await page.goto("/#/lpo/p/1");
  await expect(page.getByText("You are not on this committee's list; ask the chair")).toBeVisible();
  await expect(page.getByRole("button", { name: "Post comment" })).toHaveCount(0);
});

test("expired session clears rights but keeps the draft", async ({ page }) => {
  await worker(page);
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "chair@example.org" } }));
  let sessionStatus = 200;
  await page.route("**/api/session", (route) => route.fulfill({ status: sessionStatus, json: { name: "Chair", admin: false, roles: { lpo: "chair" } } }));
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill("keep me");
  sessionStatus = 403;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveCount(0);
  sessionStatus = 200;
  await page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Add a comment")).toHaveValue("keep me");
});

test("member of one set sees the list message on another set", async ({ page }) => {
  await worker(page);
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "member@example.org" } }));
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Member", admin: false, roles: { lpo: "member" } } }));
  await page.goto("/#/lp-national/p/4");
  await expect(page.getByText("You are not on this committee's list; ask the chair")).toBeVisible();
});

test("tray sign-in stays on the proposal and shows the name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await worker(page);
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "chair@example.org" } }));
  let sessionStatus = 403;
  await page.route("**/api/session", (route) => route.fulfill({ status: sessionStatus, json: { name: "Chair", admin: false, roles: { lpo: "chair" } } }));
  await page.goto("/#/lpo/p/1");
  const trayButton = page.locator(".tray").getByRole("button", { name: "Sign in to take part" });
  await expect(trayButton).toBeVisible();
  sessionStatus = 200;
  await trayButton.click();
  await expect(page).toHaveURL(/#\/lpo\/p\/1$/);
  await expect(page.getByRole("button", { name: /signed in as chair/i })).toBeVisible();
});

