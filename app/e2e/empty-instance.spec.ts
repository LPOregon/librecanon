import { expect, test } from "@playwright/test";
import { mockWrites, patch, signIn } from "./helpers";

const empty = (json: any) => { json.sets = []; };

test("an admin on an empty instance is led to import the first set, and the instance page needs no set", async ({ page }) => {
  await signIn(page, { admin: true, roles: {} });
  await patch(page, empty);
  const sent = await mockWrites(page);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "No body of rules yet" })).toBeVisible();
  await page.getByRole("link", { name: "Import a body of rules" }).click();
  await expect(page).toHaveURL(/#\/admin$/);
  await expect(page.getByRole("heading", { name: "Import a set" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Committee", exact: true })).toHaveCount(0);
  await page.locator('input[type="file"][multiple]').setInputFiles([
    { name: "config.yml", mimeType: "text/yaml", buffer: Buffer.from("v: 2\nid: demo\n") },
    { name: "bylaws.md", mimeType: "text/markdown", buffer: Buffer.from("# Bylaws\n") },
  ]);
  await page.getByRole("button", { name: "Check and import" }).click();
  await expect(page.getByRole("status")).toContainText("Set imported.");
  expect(sent.find((s) => s.path === "/api/admin/import-set")?.body).toMatchObject({ config: "v: 2\nid: demo\n", files: { "bylaws.md": "# Bylaws\n" } });
});

test("a member on an empty instance sees a plain empty state and no import path", async ({ page }) => {
  await signIn(page, { admin: false, roles: { "birthday-party": "member" } });
  await patch(page, empty);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "No body of rules yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Import a body of rules" })).toHaveCount(0);
  await page.goto("/#/admin");
  await expect(page.getByText("Only an admin can use this page.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Import a set" })).toHaveCount(0);
});
