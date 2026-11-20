import { expect, test } from "@playwright/test";
import { failSnapshot, mockRoster, mockWrites, patch, signIn } from "./helpers";

const admin = { name: "Ruth Root", admin: true, roles: {} };

test("Admin shows validation beside the configuration and accepts versioned config", async ({ page }) => {
  await patch(page, (snapshot) => { snapshot.sets.find((set: { id: string }) => set.id === "lpo").config.v = 1; });
  await page.goto("/#/lpo/admin");
  await expect(page.getByText("Unknown config key (warning): v", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Config OK.")).toBeVisible();
});

test("nobody signed in sees only the sign-in prompt and the configuration check", async ({ page }) => {
  await page.goto("/#/lpo/admin");
  await expect(page.getByRole("heading", { name: "Instance settings" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "People" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Backup" })).toHaveCount(0);
});

test("a chair manages people for their set and sees nothing instance-wide", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { lpo: "chair" } });
  await mockRoster(page, []);
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/admin");
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Instance settings" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Backup" })).toHaveCount(0);
  await expect(page.getByLabel("Role in Libertarian Party of Oregon").locator("option")).toHaveText(["Member", "Alternate", "Non-voting"]);
  await page.getByLabel("Email").fill("New.Person@Example.org");
  await page.getByLabel("Name", { exact: true }).fill("New Person");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("status")).toContainText("Added.");
  expect(sent).toHaveLength(1);
  expect(sent[0]!.path).toBe("/api/members");
  expect(sent[0]!.body).toEqual({ action: "add", email: "New.Person@Example.org", name: "New Person", set: "lpo", role: "member" });
});

test("an admin can also make chairs and admins, and is told when the sign-in list could not follow", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }]);
  const sent = await mockWrites(page, [{ path: "/api/members", json: { ok: true, signIn: { failed: "add", added: false, removed: false, tidied: 0, held: 0 } } }]);
  await page.goto("/#/lpo/admin");
  await expect(page.getByLabel("Role in Libertarian Party of Oregon").locator("option")).toHaveText(["Chair", "Member", "Alternate", "Non-voting"]);
  await page.getByLabel("Email").fill("a@example.org");
  await page.getByLabel("Name", { exact: true }).fill("A Person");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("status")).toContainText("could not be updated");
  await page.getByRole("button", { name: "Make admin Bea Member" }).click();
  await expect.poll(() => sent.map((s) => s.body["action"])).toEqual(["add", "set-admin"]);
  expect(sent[1]!.body).toEqual({ action: "set-admin", id: 7, admin: true });
});

test("a chair changes a role, renames and removes a person from the table without typing an email", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { lpo: "chair" } });
  await mockRoster(page, [{ id: 3, name: "Chris Chair", role: "chair" }, { id: 7, name: "Bea Member", role: "member" }, { id: 9, name: "Ada Admin", role: "member", admin: true }]);
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/admin");
  const table = page.getByRole("table");
  // The role is in words, never the bare token, and says what it permits; an admin is named separately.
  await expect(table.getByRole("row", { name: /Bea Member/ })).toContainText("Member");
  await expect(table.getByRole("row", { name: /Bea Member/ })).toContainText("Proposes and amends wording");
  await expect(table.getByRole("row", { name: /Ada Admin/ })).toContainText("Instance admin");
  // A chair does not act on a chair or an admin, and the table has no raw tokens.
  await expect(table.getByRole("button", { name: /Chris Chair/ })).toHaveCount(0);
  await expect(table.getByRole("button", { name: /Ada Admin/ })).toHaveCount(0);
  await expect(table).not.toContainText(/\b(nonvoting|alternate)\b/);
  await expect(page.getByLabel("Email")).toHaveValue("");

  await page.getByRole("button", { name: "Change role of Bea Member" }).click();
  await page.getByLabel("Role for Bea Member").selectOption("alternate");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Role changed.");

  await page.getByRole("button", { name: "Rename Bea Member" }).click();
  await expect(page.getByText("Earlier records keep the name they were written with.").first()).toBeVisible();
  await page.getByLabel("New name").fill("Beatrice Member");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Renamed.");

  await page.getByRole("button", { name: "Remove Bea Member" }).click();
  const sheet = page.getByRole("dialog", { name: "Remove Bea Member?" });
  await expect(sheet).toContainText("takes away Bea Member's role in");
  await expect(sheet.getByRole("button", { name: "Remove entirely" })).toHaveCount(0); // the whole-instance removal is the admin's
  await sheet.getByRole("button", { name: "Remove from this set" }).click();
  await expect(page.getByRole("status")).toContainText("removed from this set");

  expect(sent.map((s) => s.body)).toEqual([
    { action: "set-role", id: 7, set: "lpo", role: "alternate" },
    { action: "rename", id: 7, name: "Beatrice Member" },
    { action: "remove", id: 7, set: "lpo" },
  ]);
});

test("an admin removes a person from the whole instance from the confirmation, and a held tidy is theirs to confirm", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }, { id: 8, name: "No Role", role: null }]);
  const sent = await mockWrites(page, [{ path: "/api/members", times: 1, json: { ok: true, signIn: { added: false, removed: false, tidied: 0, held: 5 } } }]);
  await page.goto("/#/lpo/admin");
  await expect(page.getByRole("table").getByRole("row", { name: /No Role/ })).toContainText("No role in");
  await expect(page.getByLabel("Confirm a large removal")).toHaveCount(0);
  await page.getByRole("button", { name: "Remove Bea Member" }).click();
  await page.getByRole("dialog", { name: "Remove Bea Member?" }).getByRole("button", { name: "Remove entirely" }).click();
  await expect(page.getByRole("status")).toContainText("5 sign-in address(es) are held");
  await page.getByLabel("Confirm a large removal").check();
  await page.getByRole("button", { name: "Check sign-in list" }).click();
  await expect.poll(() => sent.map((s) => s.body)).toEqual([{ action: "remove", id: 7 }, { action: "tidy", confirm: true }]);
});

test("a chair is told an admin must confirm a held removal, and is not offered the confirmation", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { lpo: "chair" } });
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }]);
  await mockWrites(page, [{ path: "/api/members", json: { ok: true, signIn: { added: false, removed: false, tidied: 0, held: 5 } } }]);
  await page.goto("/#/lpo/admin");
  await page.getByRole("button", { name: "Remove Bea Member" }).click();
  await page.getByRole("dialog", { name: "Remove Bea Member?" }).getByRole("button", { name: "Remove from this set" }).click();
  await expect(page.getByRole("status")).toContainText("until an admin confirms");
  await expect(page.getByLabel("Confirm a large removal")).toHaveCount(0);
});

test("the people table says so when the roster cannot be read", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { lpo: "chair" } });
  await page.route(/\/api\/members\?/, (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }));
  await page.goto("/#/lpo/admin");
  await expect(page.getByRole("alert")).toContainText("could not be loaded");
});

test("a refusal says why, lists the problems, and keeps what was typed", async ({ page }) => {
  await signIn(page, admin);
  await mockWrites(page, [{ path: "/api/admin/seed", status: 400, json: { error: "invalid-seed", problems: ["proposal 3: find occurs twice"] } }]);
  await page.goto("/#/lpo/admin");
  await page.getByLabel("Seed file (YAML)").fill("set: lpo\nproposals: []\n");
  await page.getByRole("button", { name: "Check and seed" }).click();
  await expect(page.getByRole("alert")).toContainText("refused");
  await expect(page.getByText("proposal 3: find occurs twice")).toBeVisible();
  await expect(page.getByLabel("Seed file (YAML)")).toHaveValue("set: lpo\nproposals: []\n");
});

test("opening the instance needs the admin's explicit word, and saves with it", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/admin");
  const save = page.getByRole("button", { name: "Save settings" });
  await page.getByLabel("Who can read").selectOption("public");
  await expect(save).toBeDisabled();
  await page.getByLabel(/I understand that opening this instance/).check();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  expect(sent[0]!.path).toBe("/api/admin/settings");
  expect(sent[0]!.body["visibility"]).toBe("public");
  expect(sent[0]!.body["confirmOpen"]).toBe(true);
});

test("closing the instance needs no confirmation and sends none", async ({ page }) => {
  await signIn(page, admin);
  await patch(page, (json) => { json.visibility = "public"; });
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/admin");
  await page.getByLabel("Who can read").selectOption("private");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  expect(sent[0]!.body).not.toHaveProperty("confirmOpen");
});

test("import needs the set's config.yml and sends it with the document files", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/admin");
  const button = page.getByRole("button", { name: "Check and import" });
  await expect(button).toBeDisabled();
  await page.getByLabel("Files").setInputFiles([
    { name: "config.yml", mimeType: "text/yaml", buffer: Buffer.from("v: 2\nid: lpo\n") },
    { name: "bylaws.md", mimeType: "text/markdown", buffer: Buffer.from("# Bylaws\nOne.\n") },
  ]);
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByRole("status")).toContainText("Set imported.");
  expect(sent[0]!.path).toBe("/api/admin/import-set");
  expect(sent[0]!.body).toEqual({ config: "v: 2\nid: lpo\n", files: { "bylaws.md": "# Bylaws\nOne.\n" } });
});

test("restore is guarded by an explicit tick and by the file being a backup", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/admin");
  const restore = page.getByRole("button", { name: "Restore", exact: true });
  await expect(restore).toBeDisabled();
  await page.getByLabel("Restore from a backup").setInputFiles({ name: "not.json", mimeType: "application/json", buffer: Buffer.from("nonsense") });
  await page.getByLabel(/replaces the whole instance/).check();
  await restore.click();
  await expect(page.getByRole("alert")).toContainText("not a backup");
  expect(sent).toHaveLength(0);
  await page.getByLabel("Restore from a backup").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ format: "librecanon-backup", v: 1 })) });
  await restore.click();
  await expect(page.getByRole("status")).toContainText("Restored.");
  expect(sent[0]!.path).toBe("/api/admin/restore");
  expect(sent[0]!.body).toEqual({ format: "librecanon-backup", v: 1 });
});

test("export downloads the backup file and says where to keep it", async ({ page }) => {
  await signIn(page, admin);
  await page.route("**/api/admin/export", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ format: "librecanon-backup", v: 1 }) }));
  await page.goto("/#/lpo/admin");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup (.json)" }).click();
  expect((await download).suggestedFilename()).toMatch(/^librecanon-backup-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(page.getByRole("status")).toContainText("outside Cloudflare");
});

test("the settings form shows what the record says after a save, so an old value is never saved back", async ({ page }) => {
  await signIn(page, admin);
  await mockWrites(page);
  await page.goto("/#/lpo/admin");
  await page.getByLabel("Organization name").fill("Typed but not the record");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  // The mock Worker changed nothing, so the record still has no organization name: the form follows the record.
  await expect(page.getByLabel("Organization name")).toHaveValue("");
});

test("a backup file cannot confirm opening the instance on the admin's behalf", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/admin");
  await page.getByLabel("Restore from a backup").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ format: "librecanon-backup", v: 1, confirmOpen: true })) });
  await page.getByLabel(/replaces the whole instance/).check();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).not.toHaveProperty("confirmOpen");
});

test("a saved setting whose read fails offers only Retry refresh, then shows the record", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/admin");
  const save = page.getByRole("button", { name: "Save settings" });
  await expect(save).toBeVisible();
  await failSnapshot(page, 2);
  await page.getByLabel("Organization name").fill("Typed");
  await save.click();
  await expect(page.getByRole("button", { name: "Retry refresh" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(page.getByText("Couldn't read the record")).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(save).toBeEnabled();
  await expect(page.getByLabel("Organization name")).toHaveValue("");
  expect(sent).toHaveLength(1);
});

test("an uncertain admin write is not repeated, and a failed check leaves it off", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page, [{ path: "/api/admin/settings", status: 503, json: { error: "unavailable" } }]);
  await page.goto("/#/lpo/admin");
  const save = page.getByRole("button", { name: "Save settings" });
  await expect(save).toBeVisible();
  await failSnapshot(page, 1);
  await save.click();
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByText("Couldn't read the record")).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(save).toBeEnabled();
  expect(sent).toHaveLength(1);
});

test("leaving Admin after a saved setting whose read failed, then retrying, shows the record before Save is possible again", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/lpo/admin");
  const save = page.getByRole("button", { name: "Save settings" });
  await expect(save).toBeVisible();
  await failSnapshot(page, 1);
  await page.getByLabel("Organization name").fill("Typed");
  await save.click();
  await expect(page.getByRole("button", { name: "Retry refresh" })).toBeVisible();
  await page.goto("/#/lpo");
  await page.goto("/#/lpo/admin");
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(save).toBeEnabled();
  await expect(page.getByLabel("Organization name")).toHaveValue("");
  expect(sent).toHaveLength(1);
});
