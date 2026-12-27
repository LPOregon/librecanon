// The People page (SPEC §8, §10): anyone with a role in a set sees who holds a role there, as names and plain role labels, the chair first.
import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

const reduced = {
  people: [
    { name: "Pat Member", role: "member" },
    { name: "Nia Nonvoting", role: "nonvoting" },
    { name: "Chris Chair", role: "chair" },
  ],
};

test("a non-voting member opens People from the account menu and sees names and roles, the chair first", async ({ page }) => {
  await signIn(page, { name: "Nia Nonvoting", roles: { "birthday-party": "nonvoting" } });
  await page.route(/\/api\/members\?set=birthday-party$/, (route) => route.fulfill({ json: reduced }));
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: /Open account menu/ }).click();
  await page.getByRole("link", { name: /^People in / }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/people$/);
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  const rows = page.getByRole("row");
  await expect(rows.nth(1)).toContainText("Chris Chair");
  await expect(rows.nth(1)).toContainText("Chair");
  await expect(page.getByRole("row", { name: /Nia Nonvoting/ })).toContainText("Non-voting");
  await expect(page.getByText("nonvoting", { exact: true })).toHaveCount(0);
});

test("the typed address #/<set>/people is the page, not the Proposals list", async ({ page }) => {
  await page.goto("/#/birthday-party/people");
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await expect(page.getByText(/Sign in to see who holds a role/)).toBeVisible();
});

test("a signed-in person with no role in the set is told so and nothing is read", async ({ page }) => {
  let asked = false;
  await signIn(page, { name: "Olive Other", roles: { other: "chair" } });
  await page.route(/\/api\/members/, (route) => {
    asked = true;
    return route.fulfill({ status: 403, json: { error: "forbidden" } });
  });
  await page.goto("/#/birthday-party/people");
  await expect(page.getByText(/Only people with a role in .* can see who else has one/)).toBeVisible();
  expect(asked).toBe(false);
});

test("Help names the chair for a signed-in member", async ({ page }) => {
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.route(/\/api\/members\?set=birthday-party$/, (route) => route.fulfill({ json: reduced }));
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "Help" }).click();
  await expect(page.getByText(/ask the chair: Chris Chair\./)).toBeVisible();
});

test("a non-voting member who types the Admin address is told it is for the chair and admins", async ({ page }) => {
  await signIn(page, { name: "Nia Nonvoting", roles: { "birthday-party": "nonvoting" } });
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByText(/This page is for the chair of .* and admins/)).toBeVisible();
  await expect(page.getByRole("link", { name: /See who holds a role in/ })).toHaveAttribute("href", "#/birthday-party/people");
  await expect(page.getByRole("heading", { name: "Configuration check" })).toHaveCount(0);
});
