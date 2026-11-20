import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("worker Sign in stays on the route and shows the name", async ({ page }) => {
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

test("an old join link is just the set: there is no Join screen", async ({ page }) => {
  await page.goto("/#/lpo/join");
  await expect(page.getByLabel("Personal access token", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon", exact: true })).toBeVisible();
});

test("Sign in for someone Access has not signed in goes to /api/login, keeping the route to come back to", async ({ page }) => {
  let login = 0;
  await page.route("**/api/whoami", (route) => route.fulfill({ status: 401, json: { error: "missing" } }));
  await page.route("**/api/session", (route) => route.fulfill({ status: 401, json: { error: "missing" } }));
  await page.route("**/api/login", (route) => { login += 1; return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Access</title>login" }); });
  await page.goto("/#/lpo/p/1");
  await page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true }).click();
  // The browser leaves for /api/login; the stash it wrote first is still there on the other side (same origin).
  await page.waitForURL("**/api/login");
  expect(login).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem("librecanon/return"))).toBe(JSON.stringify({ hash: "#/lpo/p/1" }));
});

test("the route stashed before sign-in is restored when the app returns without it", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Choose a body of rules" })).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("librecanon/return", JSON.stringify({ hash: "#/lpo/p/2" })));
  await page.reload();
  await expect(page).toHaveURL(/#\/lpo\/p\/2$/);
});

test("signed-in non-member sees the list message, not a join link", async ({ page }) => {
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "friend@example.org" } }));
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Friend", admin: false, roles: {} } }));
  await page.goto("/#/lpo/p/1");
  await expect(page.getByText("You are not on this committee's list for this set; ask the chair")).toBeVisible();
  await expect(page.getByRole("button", { name: "Post comment" })).toHaveCount(0);
});

test("expired session clears rights but keeps the draft", async ({ page }) => {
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
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "member@example.org" } }));
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Member", admin: false, roles: { lpo: "member" } } }));
  await page.goto("/#/lp-national/p/4");
  await expect(page.getByText("You are not on this committee's list for this set; ask the chair")).toBeVisible();
});

test("tray sign-in stays on the proposal and shows the name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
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

