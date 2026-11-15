import { expect, test } from "@playwright/test";
import { join, mockApi } from "./helpers";

test("join with a personal token", async ({ page }) => {
  await mockApi(page);
  await join(page);
});

test("join without a name is rejected", async ({ page }) => {
  await mockApi(page);
  await page.goto("/#/lpo/join");
  await page.getByLabel("Personal access token", { exact: true }).fill("ghp_e2e_token");
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "Leave" })).toBeHidden();
});

test("join offers a way back to the start", async ({ page }) => {
  await page.goto("/#/lpo/join");
  await expect(page.getByRole("link", { name: "LibreCanon" })).toHaveAttribute("href", "#/");
});

test("join retains input after rejected credentials and permits retry", async ({ page }) => {
  await mockApi(page);
  await page.route("https://api.github.com/**", route => route.fulfill({ json: { permissions: { push: false } } }), { times: 1 });
  await page.goto("/#/lpo/join");
  await page.getByLabel("Your name", { exact: true }).fill("Member");
  await page.getByLabel("Personal access token", { exact: true }).fill("bad-token");
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("alert")).toContainText("Tick");
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("alert")).toContainText("rejected");
  await expect(page.getByLabel("Your name", { exact: true })).toHaveValue("Member");
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon", exact: true })).toBeVisible();
});

test("worker Join never displays stored personal-token identity", async ({ page }) => {
  const { patch } = await import("./helpers");
  await patch(page, snapshot => { snapshot.access = "worker"; });
  await page.goto("/#/lpo");
  await page.evaluate(() => localStorage.setItem("librecanon/access/lpo", JSON.stringify({mode:"personal-token", name:"Old Member", token:"token"})));
  await page.goto("/#/lpo/join");
  await expect(page.getByText("Joined as Old Member")).toHaveCount(0);
});

test("skip link focuses Join content without leaving the screen", async ({ page }) => {
  await page.goto("/#/lpo/join");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
  await expect(page).toHaveURL(/#\/lpo\/join$/);
});
