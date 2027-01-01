import { expect, test } from "@playwright/test";
import { mockRoster, mockWrites, patch, signIn } from "./helpers";

const empty = (json: any) => {
  json.sets = [];
};

test("an admin on an empty instance is led to import the first set, and the instance page needs no set", async ({ page }) => {
  await signIn(page, { admin: true, roles: {} });
  await patch(page, empty);
  const sent = await mockWrites(page);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "No documents yet" })).toBeVisible();
  await page.getByRole("link", { name: "Invite people or import documents" }).click();
  await expect(page).toHaveURL(/#\/admin$/);
  await expect(page.getByRole("heading", { name: "Import a set" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Committee", exact: true })).toHaveCount(0);
  await page.locator('input[type="file"][multiple]').setInputFiles([
    { name: "config.yml", mimeType: "text/yaml", buffer: Buffer.from("v: 2\nid: demo\n") },
    { name: "bylaws.md", mimeType: "text/markdown", buffer: Buffer.from("# Bylaws\n") },
  ]);
  await page.getByRole("button", { name: "Check and import" }).click();
  await expect(page.getByRole("status")).toContainText("Set imported.");
  // The sent selection is gone, so the field is ready for the next set.
  await expect(page.locator('input[type="file"][multiple]')).toHaveValue("");
  await expect(page.getByRole("button", { name: "Check and import" })).toBeDisabled();
  const seedFile = page.getByLabel("…or choose a file");
  await seedFile.setInputFiles({ name: "seed.yml", mimeType: "text/yaml", buffer: Buffer.from("set: demo\n") });
  await page.getByRole("button", { name: "Check and seed" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Seeded" })).toBeVisible();
  await expect(seedFile).toHaveValue("");
  expect(sent.find((s) => s.path === "/api/admin/import-set")?.body).toMatchObject({
    config: "v: 2\nid: demo\n",
    files: { "bylaws.md": "# Bylaws\n" },
  });
});

test("a member on an empty instance sees a plain empty state and no import path", async ({ page }) => {
  await signIn(page, { admin: false, roles: { "birthday-party": "member" } });
  await patch(page, empty);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "No documents yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Invite people or import documents" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Set up from a PDF" })).toHaveCount(0);
  await page.goto("/#/admin");
  await expect(page.getByText("Only an admin can use this page.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Import a set" })).toHaveCount(0);
});

test("before any set exists, an admin invites a founding chair or another admin and manages the instance's list", async ({ page }) => {
  await signIn(page, { admin: true, roles: {} });
  await patch(page, empty);
  await mockRoster(page, [
    { id: 1, name: "Ada Admin", role: null, admin: true },
    { id: 2, name: "Bea Member", role: null },
    { id: 3, name: "Fran Founder", role: null, founding: true },
  ]);
  const sent = await mockWrites(page, [
    { path: "/api/members", times: 1, json: { ok: true, signIn: { added: true } } },
    { path: "/api/members", times: 1, json: { ok: true, signIn: { added: false } } },
    {
      path: "/api/members",
      times: 1,
      json: {
        ok: true,
        unmatched: [
          { id: 1, name: "Ada Admin" },
          { id: 2, name: "Bea Member" },
          { id: 3, name: "Fran Founder" },
        ],
        dataVersion: null,
      },
    },
    { path: "/api/members", times: 1, status: 409, json: { error: "no-roles" } },
  ]);
  await page.goto("/#/admin");
  await expect(page.getByRole("columnheader")).toHaveText(["Name", "Actions"]);
  await expect(page.getByRole("button", { name: /role (to|of) Bea Member/ })).toHaveCount(0);
  await expect(page.getByLabel(/^Role in/)).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Fran Founder/ })).toContainText("Founding chair, invited");

  // The narrow invitation is the starting choice; full admin is a deliberate one.
  await expect(page.getByRole("radio", { name: "Founding chair" })).toBeChecked();
  await page.getByLabel("Email").fill("chair@example.org");
  await page.getByLabel("Name", { exact: true }).fill("Chris Chair");
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Added.");
  expect(sent[0]!.body).toEqual({ action: "add", email: "chair@example.org", name: "Chris Chair", founding: true });
  await page.getByRole("radio", { name: "Instance admin" }).check();
  await page.getByLabel("Email").fill("bea@example.org");
  await page.getByLabel("Name", { exact: true }).fill("Bea Member");
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("already on the sign-in list; they are now an instance admin.");
  await expect(page.getByRole("radio", { name: "Founding chair" })).toBeChecked();
  expect(sent[1]!.body).toEqual({ action: "add", email: "bea@example.org", name: "Bea Member", admin: true });

  await page.getByRole("button", { name: "Find people who cannot sign in" }).click();
  await expect(page.getByRole("status")).toContainText("3 people cannot sign in.");
  expect(sent[2]!.body).toEqual({ action: "unmatched" });
  // An address added again here repeats the row's grant, so only a row with one offers it.
  await expect(page.getByRole("button", { name: "Add the address of Ada Admin again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add the address of Bea Member again" })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Bea Member/ })).toContainText("Add it again on the Admin page of a set they belong to.");
  await page.getByRole("button", { name: "Add the address of Fran Founder again" }).click();
  await expect(page.getByRole("radio", { name: "Founding chair" })).toBeChecked();

  await page.getByLabel("More actions for Ada Admin").click();
  await page.getByRole("button", { name: "Remove admin from Ada Admin" }).click();
  await page.getByRole("dialog", { name: "Stop Ada Admin being an admin?" }).getByRole("button", { name: "Remove admin" }).click();
  await expect(page.getByRole("alert")).toContainText("Give them a role on a set's Admin page first");

  await page.getByLabel("More actions for Bea Member").click();
  await page.getByRole("button", { name: "Remove Bea Member" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove Bea Member?" });
  await expect(dialog.getByRole("button", { name: "Remove from this set" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Remove entirely" }).click();
  await expect.poll(() => sent.at(-1)!.body).toEqual({ action: "remove", id: 2 });
});

test("a founding chair is led to import documents, and sees nothing else of the instance", async ({ page }) => {
  await signIn(page, { name: "Fran Founder", roles: {}, founding: "" });
  await patch(page, empty);
  await page.goto("/#/");
  await expect(page.getByRole("link", { name: "Set up from a PDF" })).toHaveAttribute("href", "#/admin/setup");
  await page.getByRole("link", { name: "Import documents" }).click();
  await expect(page.getByRole("heading", { name: "Set up your document set" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Import a set" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^(People|Everyone)/ })).toHaveCount(0);
  for (const name of ["Instance settings", "Backup", "Seed proposals"])
    await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  await expect(page.getByText("Only an admin can use this page.")).toHaveCount(0);
});

test("the founding chair may re-import or seed their set while it has no proposals, and not after", async ({ page }) => {
  await signIn(page, { name: "Fran Founder", roles: { "birthday-party": "chair" }, founding: "birthday-party" });
  let none = true;
  await patch(page, (json) => {
    if (none) json.sets.find((s: any) => s.id === "birthday-party").proposals = [];
  });
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByRole("heading", { name: "Seed proposals" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Import a set" })).toBeVisible();
  await expect(page.getByLabel("Files")).toHaveAttribute("title", /with the id birthday-party/);
  await page.getByLabel("Seed file (YAML)").fill("set: birthday-party");
  none = false; // the record read after the seed holds its proposals
  await page.getByRole("button", { name: "Check and seed" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Seeded" }).first()).toBeVisible();
  expect(sent[0]!.path).toBe("/api/admin/seed");
  // The pressed button went with its section: the focus does not fall to the top of the page.
  await expect(page.getByRole("heading", { name: "Set up your document set" })).toBeFocused();
  await page.reload();
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Seed proposals" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Import a set" })).toHaveCount(0);
});

test("a founding chair whose right an admin has ended is told so, and the controls go", async ({ page }) => {
  await signIn(page, { name: "Fran Founder", roles: { "birthday-party": "chair" }, founding: "birthday-party" });
  await patch(page, (json) => {
    json.sets.find((s: any) => s.id === "birthday-party").proposals = [];
  });
  await mockWrites(page, [{ path: "/api/admin/seed", status: 403, json: { error: "forbidden" } }]);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Seed file (YAML)").fill("set: birthday-party");
  await signIn(page, { name: "Fran Founder", roles: { "birthday-party": "chair" } });
  await page.getByRole("button", { name: "Check and seed" }).click();
  await expect(page.getByRole("alert")).toContainText("You can no longer import or seed this set");
  await expect(page.getByRole("heading", { name: "Seed proposals" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.locator("#admin-top")).toBeFocused();
});
