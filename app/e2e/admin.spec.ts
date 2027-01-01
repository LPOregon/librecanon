import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { BACKUP_FORMAT, BACKUP_TABLES } from "../core/backupFile";
import { BACKUP_FORMAT_V } from "../core/snapshot";
import { expect, test } from "@playwright/test";
import { failSnapshot, birthdayParty, mockRoster, mockWrites, patch, signIn } from "./helpers";

const admin = { name: "Ruth Root", admin: true, roles: {} };
/** A row keeps its rarer actions under "More"; open it, unless closing an edit already has. */
const more = async (page: import("@playwright/test").Page, name: string) => {
  await expect(page.getByRole("table").getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  const summary = page.getByRole("table").getByLabel(`More actions for ${name}`);
  if (!(await summary.evaluate((el) => (el.parentElement as HTMLDetailsElement).open))) await summary.click();
};

const backupFile = (visibility = "private", extra = {}) => ({
  format: BACKUP_FORMAT,
  v: BACKUP_FORMAT_V,
  exportedAt: "2026-12-05T00:00:00Z",
  instanceSettings: { visibility, data_version: 0 },
  ...Object.fromEntries(BACKUP_TABLES.map((table) => [table, []])),
  ...extra,
});

async function mockExport(page: import("@playwright/test").Page, state: () => ReturnType<typeof backupFile> = backupFile) {
  await page.route("**/api/admin/export/*", async (route) => {
    const archive = state();
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/start"))
      return route.fulfill({
        json: {
          version: archive.instanceSettings.data_version,
          exportedAt: archive.exportedAt,
          instanceSettings: archive.instanceSettings,
          tables: BACKUP_TABLES,
        },
      });
    if (path.endsWith("/end")) return route.fulfill({ json: { done: true } });
    const table = route.request().postDataJSON().table as keyof typeof archive;
    return route.fulfill({ json: { rows: archive[table] ?? [], next: null } });
  });
}

async function mockRestore(page: import("@playwright/test").Page) {
  const finished: Record<string, unknown>[] = [];
  await page.route("**/api/admin/restore/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON();
    if (path.endsWith("/start")) return route.fulfill({ json: { session: body.requestId, nextSeq: 0 } });
    if (path.endsWith("/chunk")) return route.fulfill({ json: { nextSeq: body.seq + 1 } });
    if (path.endsWith("/finish")) {
      finished.push(body);
      return route.fulfill({ status: 201, json: { ok: true } });
    }
    return route.fulfill({ json: { done: true } });
  });
  return finished;
}

test("Admin shows validation beside the configuration and accepts versioned config", async ({ page }) => {
  await signIn(page, admin);
  await patch(page, (snapshot) => {
    snapshot.sets.find((set: { id: string }) => set.id === "birthday-party").config.v = 1;
  });
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByText("Note: No committee quorum rule is set")).toBeVisible();
  await expect(page.getByText("Warning: config.yml has a setting this version does not recognize: v", { exact: true })).toHaveCount(0);
  // The fixture sets neither committee rule: valid, but said.
  await expect(page.getByText("Warning: No committee recommendation rule is set")).toBeVisible();
  await expect(page.getByText("No configuration problems found.")).toHaveCount(0);
});

test("a chair is told to ask an admin for the committee rules instead of shown their warnings", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByText("Ask an admin to set the committee's quorum and recommendation rules.")).toBeVisible();
  await expect(page.getByText("Note: No committee quorum rule is set")).toHaveCount(0);
  await expect(page.getByText("No configuration problems found.")).toHaveCount(0);
});

test("the configuration check passes once both committee rules are set", async ({ page }) => {
  const rule = { label: "A majority", basis: "Bylaws Art. IV" };
  await patch(page, (snapshot) => {
    snapshot.sets.find((set: { id: string }) => set.id === "birthday-party").config.committee_rules = {
      quorum: rule,
      recommendation: rule,
    };
  });
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByText("No configuration problems found.")).toBeVisible();
});

test("nobody signed in sees only the sign-in prompt and the configuration check", async ({ page }) => {
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByRole("heading", { name: "Configuration check" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Instance settings" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^(People|Everyone)/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Backup" })).toHaveCount(0);
});

test("a chair manages people for their set and sees nothing instance-wide", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockRoster(page, []);
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Instance settings" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Backup" })).toHaveCount(0);
  await expect(page.getByLabel("Role in The Birthday Party").locator("option")).toHaveText(["Member", "Alternate", "Non-voting"]);
  await page.getByLabel("Email").fill("New.Person@Example.org");
  await page.getByLabel("Name", { exact: true }).fill("New Person");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("status")).toContainText("Added.");
  expect(sent).toHaveLength(1);
  expect(sent[0]!.path).toBe("/api/members");
  expect(sent[0]!.body).toEqual({
    action: "add",
    email: "New.Person@Example.org",
    name: "New Person",
    set: "birthday-party",
    role: "member",
  });
});

test("a refused address is called an address, not a hidden-character problem in general", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  await mockWrites(page, [{ path: "/api/members", status: 400, json: { error: "bad-request" } }]);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Email").fill("not an address");
  await page.getByLabel("Name", { exact: true }).fill("A Person");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("alert")).toContainText("not an email address the sign-in list accepts");
});

test("a refused name is not blamed on the address", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  await mockWrites(page, [{ path: "/api/members", status: 400, json: { error: "bad-request" } }]);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Email").fill("a.person@example.org");
  await page.getByLabel("Name", { exact: true }).fill("Ann <Treasurer>");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("alert")).not.toContainText("not an email address");
});

test("an admin can also make chairs and admins, and is told when the sign-in list could not follow", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }]);
  const sent = await mockWrites(page, [
    { path: "/api/members", json: { ok: true, signIn: { failed: "add", added: false, removed: false, tidied: 0, held: 0 } } },
  ]);
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByLabel("Role in The Birthday Party").locator("option")).toHaveText(["Chair", "Member", "Alternate", "Non-voting"]);
  await page.getByLabel("Email").fill("a@example.org");
  await page.getByLabel("Name", { exact: true }).fill("A Person");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("status")).toContainText("could not be updated");
  await more(page, "Bea Member");
  await page.getByRole("button", { name: "Make admin Bea Member" }).click();
  await page.getByRole("dialog", { name: "Make Bea Member an admin?" }).getByRole("button", { name: "Make admin" }).click();
  await expect.poll(() => sent.map((s) => s.body["action"])).toEqual(["add", "set-admin"]);
  expect(sent[1]!.body).toEqual({ action: "set-admin", id: 7, admin: true });
});

test("a people editor takes focus on open and gives it back to its button on Escape, Cancel and Save", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockRoster(page, [
    { id: 3, name: "Chris Chair", role: "chair" },
    { id: 7, name: "Bea Member", role: "member" },
  ]);
  await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  const rename = page.getByRole("button", { name: "Rename Bea Member" });
  await more(page, "Bea Member");
  await rename.click();
  await expect(page.getByLabel("New name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("New name")).toHaveCount(0);
  await expect(rename).toBeFocused();

  const role = page.getByRole("button", { name: "Change role of Bea Member" });
  await role.click();
  await expect(page.getByLabel("Role for Bea Member")).toBeFocused();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(role).toBeFocused();

  await more(page, "Bea Member");
  await rename.click();
  await page.getByLabel("New name").fill("Beatrice Member");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Renamed.");
  await expect(page.getByRole("button", { name: /^Rename Bea/ })).toBeFocused();
});

test("a chair changes a role, renames and removes a person from the table without typing an email", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockRoster(page, [
    { id: 3, name: "Chris Chair", role: "chair" },
    { id: 7, name: "Bea Member", role: "member" },
    { id: 9, name: "Ada Admin", role: "member", admin: true },
  ]);
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  const table = page.getByRole("table");
  // The role is in words, never the bare token, and says what it permits; an admin is named separately.
  await expect(table.getByRole("row", { name: /Bea Member/ })).toContainText("Member");
  await expect(table.getByRole("row", { name: /Bea Member/ }).locator("strong")).toHaveAttribute("title", /Proposes and amends wording/);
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

  await more(page, "Bea Member");
  await page.getByRole("button", { name: "Rename Bea Member" }).click();
  await expect(page.getByLabel("New name")).toHaveAttribute("title", "Earlier records keep the name they were written with.");
  await page.getByLabel("New name").fill("Beatrice Member");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Renamed.");

  await more(page, "Bea Member");
  await page.getByRole("button", { name: "Remove Bea Member" }).click();
  const sheet = page.getByRole("dialog", { name: "Remove Bea Member?" });
  await expect(sheet).toContainText("takes away Bea Member's role in");
  await expect(sheet).toContainText("no role, admin right or unused invitation");
  await expect(sheet.getByRole("button", { name: "Remove entirely" })).toHaveCount(0); // the whole-instance removal is the admin's
  await sheet.getByRole("button", { name: "Remove from this set" }).click();
  await expect(page.getByRole("status")).toContainText("removed from this set");

  expect(sent.map((s) => s.body)).toEqual([
    { action: "set-role", id: 7, set: "birthday-party", role: "alternate" },
    { action: "rename", id: 7, name: "Beatrice Member" },
    { action: "remove", id: 7, set: "birthday-party" },
  ]);
});

test("an admin removes a person from the whole instance from the confirmation, and a held tidy is theirs to confirm", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, [
    { id: 7, name: "Bea Member", role: "member" },
    { id: 8, name: "No Role", role: null },
  ]);
  const sent = await mockWrites(page, [
    { path: "/api/members", times: 1, json: { ok: true, signIn: { added: false, removed: false, tidied: 0, held: 5 } } },
  ]);
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByRole("table").getByRole("row", { name: /No Role/ })).toContainText("No role in");
  await expect(page.getByLabel("Confirm a large removal")).toHaveCount(0);
  await more(page, "Bea Member");
  await page.getByRole("button", { name: "Remove Bea Member" }).click();
  await page.getByRole("dialog", { name: "Remove Bea Member?" }).getByRole("button", { name: "Remove entirely" }).click();
  await expect(page.getByRole("status")).toContainText("5 addresses are still on the sign-in list");
  await page.getByLabel("Confirm a large removal").check();
  await page.getByRole("button", { name: "Check sign-in list" }).click();
  await expect
    .poll(() => sent.map((s) => s.body))
    .toEqual([
      { action: "remove", id: 7 },
      { action: "tidy", confirm: true },
    ]);
});

test("a chair is told an admin must confirm a held removal, and is not offered the confirmation", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }]);
  await mockWrites(page, [{ path: "/api/members", json: { ok: true, signIn: { added: false, removed: false, tidied: 0, held: 5 } } }]);
  await page.goto("/#/birthday-party/admin");
  await more(page, "Bea Member");
  await page.getByRole("button", { name: "Remove Bea Member" }).click();
  await page.getByRole("dialog", { name: "Remove Bea Member?" }).getByRole("button", { name: "Remove from this set" }).click();
  await expect(page.getByRole("status")).toContainText("until an admin confirms");
  await expect(page.getByLabel("Confirm a large removal")).toHaveCount(0);
});

test("the people table says so when the roster cannot be read", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await page.route(/\/api\/members\?/, (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }));
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByRole("alert")).toContainText("could not be loaded");
});

test("the roster keeps people on connection loss and clears them on a confirmed refusal", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, [{ id: 7, name: "Private Roster Name", role: "member" }]);
  await mockWrites(page);
  let revision = 1;
  await patch(page, (snapshot) => {
    snapshot.revision = revision;
  });
  let outcome: "success" | "network" | "forbidden" | "expired" = "success";
  await page.route(/\/api\/members\?/, (route) => {
    if (outcome === "network") return route.abort();
    if (outcome === "forbidden") return route.fulfill({ status: 403, contentType: "text/html", body: "<p>Access denied</p>" });
    if (outcome === "expired")
      return route.fulfill({ status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/example" } });
    return route.fallback();
  });
  await page.goto("/#/birthday-party/admin");
  const held = page.getByRole("row", { name: /Private Roster Name/ });
  await expect(held).toBeVisible();

  const refresh = async () => {
    revision++;
    await page.getByLabel("Cycle", { exact: true }).fill(`${2000 + revision}`);
    await page.getByRole("button", { name: "Save committee settings" }).click();
  };
  outcome = "network";
  await refresh();
  await expect(page.getByText("The list of people could not be loaded. Reload to try again.")).toBeVisible();
  await expect(held).toBeVisible();

  outcome = "forbidden";
  await refresh();
  await expect(held).toHaveCount(0);
  outcome = "success";
  await refresh();
  await expect(held).toBeVisible();

  outcome = "expired";
  await refresh();
  await expect(page.getByText("You are signed out. Sign in again to see the people.")).toBeVisible();
  await expect(held).toHaveCount(0);
  await expect(page.getByRole("banner").getByRole("button", { name: "Sign in to take part", exact: true })).toBeVisible();
});

test("a refusal says why, lists the problems, and keeps what was typed", async ({ page }) => {
  await signIn(page, admin);
  await mockWrites(page, [
    { path: "/api/admin/seed", status: 400, json: { error: "invalid-seed", problems: ["proposal 3: find occurs twice"] } },
  ]);
  await page.goto("/#/admin");
  await page.getByLabel("Seed file (YAML)").fill("set: birthday-party\nproposals: []\n");
  await page.getByRole("button", { name: "Check and seed" }).click();
  await expect(page.getByRole("alert")).toContainText("refused");
  await expect(page.getByText("proposal 3: find occurs twice")).toBeVisible();
  await expect(page.getByLabel("Seed file (YAML)")).toHaveValue("set: birthday-party\nproposals: []\n");
});

test("opening the instance needs the admin's explicit word, and saves with it", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/admin");
  const save = page.getByRole("button", { name: "Save settings" });
  await page.getByRole("radio", { name: "Public" }).check();
  await expect(save).toBeDisabled();
  await page.getByLabel(/Everything already written here becomes readable by anyone/).check();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  expect(sent[0]!.path).toBe("/api/admin/settings");
  expect(sent[0]!.body["visibility"]).toBe("public");
  expect(sent[0]!.body["confirmOpen"]).toBe(true);
});

test("each visibility choice says in plain words what it does, and redacted says what stays visible", async ({ page }) => {
  await signIn(page, admin);
  await page.goto("/#/admin");
  await expect(page.getByRole("radio", { name: "Private" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Private" })).toHaveAccessibleDescription(/committee.s list/);
  await expect(page.getByRole("radio", { name: "Redacted" })).toHaveAccessibleDescription(/Names are hidden.*keeps its names/);
  await expect(page.getByRole("radio", { name: "Public" })).toHaveAccessibleDescription(/names included/);
});

// A radio left free to shrink is narrowed by however long its own words are.
test("the three visibility radios are one size and one column", async ({ page }) => {
  await signIn(page, admin);
  await page.goto("/#/admin");
  await expect(page.getByRole("radio", { name: "Private" })).toBeChecked();
  const boxes = await Promise.all(["private", "redacted", "public"].map(async (v) => (await page.locator(`#vis-${v}`).boundingBox())!));
  for (const box of boxes.slice(1)) {
    expect(Math.abs(box.width - boxes[0]!.width)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(box.x - boxes[0]!.x)).toBeLessThanOrEqual(0.5);
  }
});

test("closing the instance needs no confirmation and sends none", async ({ page }) => {
  await signIn(page, admin);
  await patch(page, (json) => {
    json.visibility = "public";
  });
  const sent = await mockWrites(page);
  await page.goto("/#/admin");
  await page.getByRole("radio", { name: "Private" }).check();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  expect(sent[0]!.body).not.toHaveProperty("confirmOpen");
});

test("import needs the set's config.yml and sends it with the document files", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/admin");
  const button = page.getByRole("button", { name: "Check and import" });
  await expect(button).toBeDisabled();
  await page.getByLabel("Files").setInputFiles([
    { name: "config.yml", mimeType: "text/yaml", buffer: Buffer.from("v: 2\nid: birthday-party\n") },
    { name: "bylaws.md", mimeType: "text/markdown", buffer: Buffer.from("# Bylaws\nOne.\n") },
  ]);
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByRole("status")).toContainText("birthday-party already exists.");
  expect(sent).toHaveLength(0);
  await page.getByRole("button", { name: "Replace birthday-party and import" }).click();
  await expect(page.getByRole("status")).toContainText("Set imported.");
  expect(sent[0]!.path).toBe("/api/admin/import-set");
  expect(sent[0]!.body).toEqual({ config: "v: 2\nid: birthday-party\n", files: { "bylaws.md": "# Bylaws\nOne.\n" } });
});

test.describe("delete a set", () => {
  const open = async (page: import("@playwright/test").Page) => {
    await page.goto("/#/admin");
    await page.getByLabel("Set to delete").selectOption("birthday-party");
    await page.getByRole("button", { name: "Delete…" }).click();
    return page.getByRole("dialog", { name: "Delete birthday-party?" });
  };
  const confirm = async (sheet: import("@playwright/test").Locator) => {
    await sheet.getByLabel("Type birthday-party to confirm").fill("birthday-party");
    await sheet.getByRole("button", { name: "Delete birthday-party" }).click();
  };

  test("needs the set chosen and its id typed, reminds of a backup, and sends the record version it was shown", async ({ page }) => {
    await signIn(page, admin);
    const sent = await mockWrites(page);
    await page.goto("/#/admin");
    await expect(page.getByText("download one under Backup first")).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete…" })).toBeDisabled();
    const sheet = await open(page);
    const go = sheet.getByRole("button", { name: "Delete birthday-party" });
    await expect(go).toBeDisabled();
    await sheet.getByLabel("Type birthday-party to confirm").fill("birthday");
    await expect(go).toBeDisabled();
    await sheet.getByLabel("Type birthday-party to confirm").fill("birthday-party");
    await expect(go).toBeEnabled();
    await go.click();
    await expect(page.getByRole("status").filter({ hasText: "Deleted birthday-party." })).toBeVisible();
    expect(sent.map((s) => s.path)).toEqual(["/api/admin/delete-set"]);
    expect(sent[0]!.body).toEqual({ set: "birthday-party", expectedDataVersion: expect.any(Number) });
    await expect(page.getByLabel("Set to delete")).toHaveValue("");
  });

  test("a set that still has people clears them first, then deletes", async ({ page }) => {
    await signIn(page, admin);
    const sent = await mockWrites(page, [
      { path: "/api/admin/delete-set", status: 409, json: { error: "has-people" }, times: 1 },
      { path: "/api/members", json: { ok: true, dataVersion: 7 } },
    ]);
    await confirm(await open(page));
    await expect(page.getByRole("status").filter({ hasText: "Its people were removed first" })).toBeVisible();
    expect(sent.map((s) => s.path)).toEqual(["/api/admin/delete-set", "/api/members", "/api/admin/delete-set"]);
    // The people are cleared against the record the admin was shown, so a record that moved meanwhile stops before anyone is removed.
    expect(sent[1]!.body).toEqual({
      action: "clear-set",
      set: "birthday-party",
      expectedDataVersion: (sent[0]!.body as { expectedDataVersion: number }).expectedDataVersion,
    });
    expect(sent[2]!.body).toEqual({ set: "birthday-party", expectedDataVersion: 7 });
  });

  test("a refusal says why in plain words and keeps the set", async ({ page }) => {
    await signIn(page, admin);
    const sent = await mockWrites(page, [
      { path: "/api/admin/delete-set", status: 409, json: { error: "conflict" }, times: 1 },
      { path: "/api/admin/delete-set", status: 409, json: { error: "has-people" }, times: 1 },
      { path: "/api/members", status: 503, json: { error: "access-not-configured" } },
    ]);
    await confirm(await open(page));
    await expect(page.getByRole("alert")).toContainText("Another change landed first.");
    await confirm(await open(page));
    await expect(page.getByRole("alert")).toContainText("The set was not deleted");
    await expect(page.getByRole("alert")).toContainText("Cloudflare Access");
    expect(sent.map((s) => s.path)).toEqual(["/api/admin/delete-set", "/api/admin/delete-set", "/api/members"]);
    await expect(page.getByLabel("Set to delete")).toHaveValue("birthday-party");
  });

  test("people removed but the delete refused: says which step was refused and that the people are gone", async ({ page }) => {
    await signIn(page, admin);
    const sent = await mockWrites(page, [
      { path: "/api/admin/delete-set", status: 409, json: { error: "has-people" }, times: 1 },
      { path: "/api/members", json: { ok: true, dataVersion: 7 } },
      { path: "/api/admin/delete-set", status: 409, json: { error: "conflict" }, times: 1 },
    ]);
    await confirm(await open(page));
    await expect(page.getByRole("alert")).toContainText("Its people were removed, but birthday-party was not deleted.");
    await expect(page.getByRole("alert")).toContainText("Another change landed first.");
    expect(sent.map((s) => s.path)).toEqual(["/api/admin/delete-set", "/api/members", "/api/admin/delete-set"]);
    await expect(page.getByLabel("Set to delete")).toHaveValue("birthday-party");
  });

  test("is on the instance page only: a set's Admin page points there", async ({ page }) => {
    await signIn(page, admin);
    await page.goto("/#/birthday-party/admin");
    await expect(page.getByText("deleting a set are on")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Delete a set" })).toHaveCount(0);
  });

  test("a chair is not offered it", async ({ page }) => {
    await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
    await page.goto("/#/admin");
    await expect(page.getByText("Only an admin can use this page.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Delete a set" })).toHaveCount(0);
  });
});

test("restore is guarded by an explicit tick and by the file being a backup", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockRestore(page);
  await page.goto("/#/birthday-party/admin");
  const restore = page.getByRole("button", { name: "Restore", exact: true });
  await expect(restore).toBeDisabled();
  await page
    .getByLabel("Restore from a backup")
    .setInputFiles({ name: "not.json", mimeType: "application/json", buffer: Buffer.from("nonsense") });
  await page.getByLabel(/replaces every record here/).check();
  await restore.click();
  await expect(page.getByRole("alert")).toContainText("not a backup");
  expect(sent).toHaveLength(0);
  await page
    .getByLabel("Restore from a backup")
    .setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backupFile())) });
  await expect(restore).toBeDisabled(); // a different file needs the tick again
  await page.getByLabel(/replaces every record here/).check();
  await restore.click();
  await expect(page.getByRole("status")).toContainText("Restored.");
  expect(sent[0]).toEqual({ session: expect.any(String) });
});

test("a backup made by v0.11.0 can be chosen, and says who has an email address as their name", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockRestore(page);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Restore from a backup").setInputFiles("../fixtures/backup-v0.11.0.json");
  const warning = page.getByText("1 person in this backup has an email address as their name. Rename them in People after the restore");
  await expect(warning).toBeVisible();
  await page.getByLabel(/replaces every record here/).check();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Restored.");
  expect(sent).toHaveLength(1);
  await expect(warning).toHaveCount(0);
  await page.getByLabel("Restore from a backup").setInputFiles("../fixtures/backup-v0.11.0-lived-in.json.gz");
  await expect(page.getByText(/^Backup of .* proposals, /)).toBeVisible();
  await expect(warning).toHaveCount(0);
});

async function startRestore(page: import("@playwright/test").Page, buffer: Buffer, name = "b.json.gz") {
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Restore from a backup").setInputFiles({ name, mimeType: "application/gzip", buffer });
  await page.getByLabel(/replaces every record here/).check();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
}

test("a gzip backup whose checksum fails is never sealed or installed", async ({ page }) => {
  await signIn(page, admin);
  const finished = await mockRestore(page);
  const sealed: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/admin/restore/seal")) sealed.push(request.url());
  });
  const bytes = gzipSync(JSON.stringify(backupFile()));
  bytes[bytes.length - 8] = bytes[bytes.length - 8]! ^ 1;
  await startRestore(page, bytes);
  await expect(page.getByRole("alert")).toContainText("not a backup, or it is incomplete");
  expect(sealed).toHaveLength(0);
  expect(finished).toHaveLength(0);
});

test("a restore waits out the rate limit and carries on", async ({ page }) => {
  await signIn(page, admin);
  const finished = await mockRestore(page);
  let limited = 0;
  await page.route("**/api/admin/restore/seal", (route) =>
    limited++ === 0
      ? route.fulfill({ status: 429, headers: { "retry-after": "1" }, json: { error: "rate-limited" } })
      : route.fulfill({ json: { sealed: true } }),
  );
  await startRestore(page, gzipSync(JSON.stringify(backupFile())));
  await expect(page.getByRole("status")).toContainText("Restored.");
  expect(limited).toBe(2);
  expect(finished).toHaveLength(1);
});

test("an expired restore says to start again and installs nothing", async ({ page }) => {
  await signIn(page, admin);
  const finished = await mockRestore(page);
  await page.route("**/api/admin/restore/validate", (route) => route.fulfill({ status: 409, json: { error: "restore-expired" } }));
  await startRestore(page, gzipSync(JSON.stringify(backupFile())));
  await expect(page.getByRole("alert")).toContainText("The restore session expired. Start the restore again.");
  await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeEnabled();
  expect(finished).toHaveLength(0);
});

test("a refusal while the export pages are read says why", async ({ page }) => {
  await signIn(page, admin);
  await mockExport(page);
  await page.route("**/api/admin/export/page", (route) => route.fulfill({ status: 409, json: { error: "backup-version-changed" } }));
  await page.goto("/#/birthday-party/admin");
  await page.getByRole("button", { name: "Export backup (.json.gz)" }).click();
  await expect(page.getByRole("alert")).toContainText("The records changed during export");
});

test("export posts and downloads the backup file and says where to keep it", async ({ page }) => {
  await signIn(page, admin);
  await mockExport(page);
  await page.goto("/#/birthday-party/admin");
  const download = page.waitForEvent("download");
  const requested = page.waitForRequest("**/api/admin/export/start");
  await page.getByRole("button", { name: "Export backup (.json.gz)" }).click();
  const request = await requested;
  expect(request.method()).toBe("POST");
  expect(request.postDataJSON()).toEqual({});
  const saved = await download;
  expect(saved.suggestedFilename()).toMatch(/^librecanon-backup-\d{4}-\d{2}-\d{2}\.json\.gz$/);
  const payload = readFileSync((await saved.path())!);
  expect(payload.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
  expect(JSON.parse(gunzipSync(payload).toString())).toEqual(backupFile());
  await expect(page.getByRole("status").filter({ hasText: "Backup downloaded." })).toContainText("outside Cloudflare");
  // The same backup is New term's restore point: it is not asked for a second time.
  await expect(page.getByText("Done: backup downloaded.")).toBeVisible();
  await expect(page.getByLabel("Published text, The Birthday Party Bylaws")).toBeVisible();
});

test("an Access redirect on backup export gives a failure and no download", async ({ page }) => {
  await signIn(page, admin);
  await page.route("**/api/admin/export/start", (route) =>
    route.fulfill({
      status: 302,
      headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/example" },
    }),
  );
  await page.goto("/#/birthday-party/admin");
  let downloaded = false;
  page.on("download", () => {
    downloaded = true;
  });
  await page.getByRole("button", { name: "Export backup (.json.gz)" }).click();
  await expect(page.getByRole("button", { name: "Export backup (.json.gz)" })).toHaveCount(0);
  expect(downloaded).toBe(false);
});

test("a backup still pending when another tab signs out is discarded", async ({ page, context }) => {
  const sibling = await context.newPage();
  await signIn(sibling, admin);
  await sibling.route("**/cdn-cgi/access/logout", (route) => route.fulfill({ body: "Signed out" }));
  await sibling.goto("/#/birthday-party");

  await signIn(page, admin);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/admin/export/start", async (route) => {
    await pending;
    await route.fulfill({ json: { format: "librecanon-backup", v: 2 } });
  });
  await page.goto("/#/birthday-party/admin");
  const requested = page.waitForRequest("**/api/admin/export/start");
  await page.getByRole("button", { name: "Export backup (.json.gz)" }).click();
  await requested;
  try {
    await sibling.getByRole("button", { name: /signed in as/i }).click();
    await sibling.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("button", { name: /signed in as/i })).toHaveCount(0);
    const download = page.waitForEvent("download", { timeout: 750 }).catch(() => null);
    release();
    expect(await download).toBeNull();
  } finally {
    release();
    await sibling.close();
  }
});

test("the settings form shows what the record says after a save, so an old value is never saved back", async ({ page }) => {
  await signIn(page, admin);
  await mockWrites(page);
  await page.goto("/#/admin");
  await page.getByLabel("Organization name").fill("Typed but not the record");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  // The mock Worker changed nothing, so the record still has no organization name: the form follows the record.
  await expect(page.getByLabel("Organization name")).toHaveValue("");
});

test("the instance's time zone is chosen, saved, kept over a reload and cleared", async ({ page }) => {
  await signIn(page, admin);
  // The record keeps what was last sent, as the Worker would: the whole organization object.
  let organization: { timeZone?: string } | undefined;
  await patch(page, (snapshot) => {
    if (organization) snapshot.organization = organization;
  });
  const sent: Array<{ organization: { timeZone?: string }; shown: { organization: { timeZone?: string } } }> = [];
  await page.route("**/api/admin/settings", async (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    organization = body.organization;
    await route.fulfill({ status: 201, json: { ok: true, dataVersion: 2 } });
  });
  await page.goto("/#/admin");
  const picker = page.getByRole("button", { name: /^Time zone/ });
  const dialog = page.getByRole("dialog", { name: "Time zone" });
  const save = page.getByRole("button", { name: "Save settings" });
  await expect(picker).toHaveAccessibleName("Time zone Each reader's own");

  await picker.click();
  await dialog.getByLabel("Find a time zone").fill("los angeles");
  await dialog.getByRole("button", { name: "America/Los_Angeles", exact: true }).click();
  await expect(picker).toHaveAccessibleName("Time zone America/Los_Angeles");
  await save.click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  expect(sent[0]!.organization.timeZone).toBe("America/Los_Angeles");

  await page.reload();
  await expect(picker).toHaveAccessibleName("Time zone America/Los_Angeles");
  await save.click();
  await expect.poll(() => sent.length).toBe(2);
  // A save that never touched the zone keeps it, and says it was filled from it.
  expect(sent[1]!.organization.timeZone).toBe("America/Los_Angeles");
  expect(sent[1]!.shown.organization.timeZone).toBe("America/Los_Angeles");
  await expect(page.getByRole("status")).toContainText("Settings saved.");

  await picker.click();
  await dialog.getByRole("button", { name: "Each reader's own" }).click();
  await expect(picker).toHaveAccessibleName("Time zone Each reader's own");
  await save.click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]!.organization).not.toHaveProperty("timeZone");
  expect(sent[2]!.shown.organization.timeZone).toBe("America/Los_Angeles");
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  await page.reload();
  await expect(picker).toHaveAccessibleName("Time zone Each reader's own");
});

test("Admin opens in a browser that has no list of time zones", async ({ page }) => {
  await page.addInitScript(() => delete (Intl as any).supportedValuesOf);
  await signIn(page, admin);
  await page.goto("/#/admin");
  await page.getByRole("button", { name: /^Time zone/ }).click();
  await expect(page.getByRole("dialog", { name: "Time zone" }).getByRole("button", { name: "UTC", exact: true })).toBeVisible();
});

test("a refused time zone marks the picker, says why, takes focus, and clears when another is chosen", async ({ page }) => {
  await signIn(page, admin);
  await mockWrites(page, [
    { path: "/api/admin/settings", status: 400, json: { error: "invalid-settings", problems: ["organization.timeZone is not valid"] } },
  ]);
  await page.goto("/#/admin");
  const picker = page.getByRole("button", { name: /^Time zone/ });
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(picker).toHaveAttribute("aria-invalid", "true");
  await expect(picker).toBeFocused();
  await expect(picker).toHaveAccessibleDescription("Choose a time zone from the list.");
  await picker.click();
  await page.getByRole("dialog", { name: "Time zone" }).getByRole("button", { name: "UTC", exact: true }).click();
  await expect(picker).not.toHaveAttribute("aria-invalid", "true");
});

test("a backup file cannot confirm opening the instance on the admin's behalf", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockRestore(page);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Restore from a backup").setInputFiles({
    name: "b.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backupFile("private", { confirmOpen: true }))),
  });
  await page.getByLabel(/replaces every record here/).check();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).not.toHaveProperty("confirmOpen");
});

test("a saved setting whose read fails offers only Retry refresh, then shows the record", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/admin");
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
  // The recovery button is gone: focus lands on the heading of the section that was saved, not the body.
  await expect(page.getByRole("heading", { name: "Instance settings" })).toBeFocused();
  await expect(page.getByLabel("Organization name")).toHaveValue("");
  expect(sent).toHaveLength(1);
});

test("Save on a session Access now redirects to its login sends nothing and says access ended", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/admin");
  const save = page.getByRole("button", { name: "Save settings" });
  await expect(save).toBeVisible();
  const login = { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/example" } };
  await page.route("**/api/version", (route) => route.fulfill(login));
  await page.route("**/api/snapshot", (route) => route.fulfill(login));
  await save.click();
  await expect(page.getByRole("heading", { name: "You cannot read this committee’s record right now." })).toBeFocused();
  expect(sent).toHaveLength(0);
});

test("returning to the tab on a session Access now redirects says access ended at once", async ({ page }) => {
  await signIn(page, admin);
  await page.goto("/#/admin");
  await expect(page.getByRole("button", { name: "Save settings" })).toBeVisible();
  const login = { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/example" } };
  await page.route("**/api/version", (route) => route.fulfill(login));
  await page.route("**/api/snapshot", (route) => route.fulfill(login));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("heading", { name: "You cannot read this committee’s record right now." })).toBeFocused();
});

test("an uncertain admin write is not repeated, and a failed check leaves it off", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page, [{ path: "/api/admin/settings", status: 503, json: { error: "unavailable" } }]);
  await page.goto("/#/admin");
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
  await expect(page.getByRole("heading", { name: "Instance settings" })).toBeFocused();
  expect(sent).toHaveLength(1);
});

test("leaving Admin after a saved setting whose read failed, then retrying, shows the record before Save is possible again", async ({
  page,
}) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/admin");
  const save = page.getByRole("button", { name: "Save settings" });
  await expect(save).toBeVisible();
  await failSnapshot(page, 1);
  await page.getByLabel("Organization name").fill("Typed");
  await save.click();
  await expect(page.getByRole("button", { name: "Retry refresh" })).toBeVisible();
  await page.goto("/#/birthday-party");
  await page.goto("/#/admin");
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(save).toBeEnabled();
  // A remount lost which section was saved: focus lands on the page heading.
  await expect(page.getByRole("heading", { name: "Admin", level: 1 })).toBeFocused();
  await expect(page.getByLabel("Organization name")).toHaveValue("");
  expect(sent).toHaveLength(1);
});

test("a chair sees Committee only, and the committee settings read-only with a line saying an admin changes them", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByRole("heading", { name: "Committee", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Instance", exact: true })).toHaveCount(0);
  await expect(page.getByText("Only an admin can change these; ask one if they need to change.")).toBeVisible();
  await expect(page.getByLabel("Cycle", { exact: true })).not.toBeEditable();
  await expect(page.getByLabel("Cycle", { exact: true })).toBeEnabled(); // read-only, not disabled: it stays readable and reachable by keyboard
  await expect(page.getByRole("button", { name: "Save committee settings" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Statuses" })).toBeVisible();
});

test("a chair changes the meeting date and nothing else", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await patch(page, (json) => {
    birthdayParty(json).config.convention = { name: "Spring Convention", date: "2027-04-17" };
  });
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByText("You can change the date of the adopting meeting. Only an admin can change the rest.")).toBeVisible();
  await expect(page.getByLabel("Cycle", { exact: true })).not.toBeEditable();
  await expect(page.getByLabel("Adopting meeting: name")).not.toBeEditable();
  await page.getByLabel("Adopting meeting: date").fill("");
  await page.getByRole("button", { name: "Save the date" }).click();
  await expect(page.getByText("Choose the meeting's date.")).toBeVisible();
  expect(sent).toHaveLength(0);
  await page.getByLabel("Adopting meeting: date").fill("2027-05-01");
  await page.getByRole("button", { name: "Save the date" }).click();
  await expect(page.getByRole("status")).toContainText("Committee settings saved.");
  expect(Object.keys(sent[0]!.body).sort()).toEqual(["convention", "expected", "set"]);
  expect(sent[0]!.body["convention"]).toEqual({ name: "Spring Convention", date: "2027-05-01" });
});

test("a chair refused over a stale date loads the current settings, and one no longer chair loses the button", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await patch(page, (json) => {
    birthdayParty(json).config.convention = { name: "Spring Convention", date: "2027-04-17" };
  });
  await mockWrites(page, [
    { path: "/api/admin/committee-settings", status: 409, json: { error: "conflict" }, times: 1 },
    { path: "/api/admin/committee-settings", status: 403, json: { error: "forbidden" } },
  ]);
  await page.goto("/#/birthday-party/admin");
  const date = page.getByLabel("Adopting meeting: date");
  const save = page.getByRole("button", { name: "Save the date" });
  await date.fill("2027-05-01");
  await save.click();
  await page.getByRole("button", { name: "Load the current settings" }).click();
  await expect(date).toHaveValue("2027-04-17");
  await date.fill("2027-05-01");
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "member" } });
  await save.click();
  await expect(page.getByText("You can no longer change the date of the adopting meeting")).toBeVisible();
  await expect(save).toHaveCount(0);
});

test("an admin sees both parts and edits the convention date without uploading a file", async ({ page }) => {
  await signIn(page, admin);
  await patch(page, (json) => {
    birthdayParty(json).config.convention = { name: "Spring Convention", date: "2027-04-17" };
  });
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByRole("heading", { name: "Instance", exact: true })).toBeVisible();
  await expect(page.getByLabel("Adopting meeting: date")).toHaveValue("2027-04-17");
  await page.getByLabel("Adopting meeting: date").fill("2027-05-01");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByRole("status")).toContainText("Committee settings saved.");
  expect(sent[0]!.path).toBe("/api/admin/committee-settings");
  expect(sent[0]!.body["set"]).toBe("birthday-party");
  expect(sent[0]!.body["expected"]).toMatchObject({ convention: { name: "Spring Convention", date: "2027-04-17" } });
  expect(sent[0]!.body["convention"]).toEqual({ name: "Spring Convention", date: "2027-05-01" });
  expect(sent[0]!.body["committee_rules"]).toBeNull();
});

test("clearing the convention sends null, and a rule without a basis is refused with the Worker's reason", async ({ page }) => {
  await signIn(page, admin);
  await patch(page, (json) => {
    birthdayParty(json).config.convention = { name: "Spring Convention", date: "2027-04-17" };
  });
  const sent = await mockWrites(page, [
    {
      path: "/api/admin/committee-settings",
      status: 400,
      times: 1,
      json: { error: "invalid-config", problems: ["committee_rules.quorum.basis is required: cite the bylaws"] },
    },
  ]);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Adopting meeting: name").fill("");
  await page.getByLabel("Adopting meeting: date").fill("");
  await page.getByRole("group", { name: "Committee quorum" }).getByLabel("Rule").fill("A majority");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByText("committee_rules.quorum.basis is required")).toBeVisible();
  expect(sent[0]!.body["convention"]).toBeNull();
  expect(sent[0]!.body["committee_rules"]).toEqual({ quorum: { label: "A majority" } });
});

test("people who cannot sign in are marked in the roster, and the repair is Add person with their name and role filled in", async ({
  page,
}) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockRoster(page, [
    { id: 7, name: "Bea Member", role: "member" },
    { id: 8, name: "Cy Alternate", role: "alternate" },
  ]);
  const sent = await mockWrites(page, [
    { path: "/api/members", json: { ok: true, unmatched: [{ id: 7, name: "Bea Member" }], dataVersion: null } },
  ]);
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByRole("table")).toContainText("Bea Member");
  await expect(page.getByText(/^Cannot sign in:/)).toHaveCount(0);
  await page.getByRole("button", { name: "Find people who cannot sign in" }).click();
  await expect(page.getByRole("status")).toContainText("1 person cannot sign in");
  expect(sent[0]!.body).toEqual({ action: "unmatched", set: "birthday-party" });
  const rows = page.getByRole("table").getByRole("row");
  await expect(rows.filter({ hasText: "Bea Member" })).toContainText("Cannot sign in");
  await expect(rows.filter({ hasText: "Cy Alternate" })).not.toContainText("Cannot sign in");
  await page.getByRole("button", { name: "Add the address of Bea Member again" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Bea Member");
  await expect(page.getByLabel("Role in The Birthday Party")).toHaveValue("member");
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByRole("status")).toContainText("Type Bea Member's address and choose Add person.");
  await page.getByLabel("Email").fill("bea@example.org");
  await page.getByRole("button", { name: "Add person", exact: true }).click();
  await expect
    .poll(() => sent[1]?.body)
    .toEqual({ action: "add", email: "bea@example.org", name: "Bea Member", set: "birthday-party", role: "member" });
  await expect(page.getByRole("status")).toContainText("use Change address on the old entry for Bea Member");
  await expect(page.getByText(/^Cannot sign in:/)).toHaveCount(0);
});

test("a chair changes a person's address: the current one is shown, the new one is typed, and a taken address is said plainly", async ({
  page,
}) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }]);
  const sent = await mockWrites(page, [
    { path: "/api/members", times: 1, json: { ok: true, address: "bea.old@example.org", dataVersion: null } },
    { path: "/api/members", times: 1, status: 409, json: { error: "address-in-use" } },
    { path: "/api/members", times: 1, json: { ok: true, dataVersion: 3, signIn: { added: true, removed: true } } },
  ]);
  await page.goto("/#/birthday-party/admin");
  const change = page.getByRole("button", { name: "Change the address of Bea Member" });
  await more(page, "Bea Member");
  await change.click();
  await expect(page.getByText("Signs in now as bea.old@example.org.")).toBeVisible();
  await expect(page.getByLabel("New address")).toBeFocused(); // still there once the read finishes
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.getByLabel("New address").fill("taken@example.org");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("already belongs to someone");
  await expect(page.getByLabel("New address")).toBeFocused(); // a refused save keeps the keyboard in the editor
  await page.getByLabel("New address").fill("bea.new@example.org");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Bea Member now signs in with the new address.");
  await expect(page.getByText("bea.old@example.org")).toHaveCount(0); // gone with the editor
  await expect(change).toBeFocused();
  expect(sent.map((s) => s.body)).toEqual([
    { action: "reveal", id: 7 },
    { action: "re-address", id: 7, email: "taken@example.org" },
    { action: "re-address", id: 7, email: "bea.new@example.org" },
  ]);
});

test("everyone listed can sign in is said when nobody is unmatched; an unconfigured sign-in list is a plain refusal", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockWrites(page, [
    { path: "/api/members", times: 1, json: { ok: true, unmatched: [], dataVersion: null } },
    { path: "/api/members", status: 503, json: { error: "access-not-configured" } },
  ]);
  await page.goto("/#/birthday-party/admin");
  await page.getByRole("button", { name: "Find people who cannot sign in" }).click();
  await expect(page.getByRole("status")).toContainText("Everyone listed can sign in.");
  await page.getByRole("button", { name: "Find people who cannot sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("The sign-in list cannot be checked because Cloudflare Access is not set up.");
});

test("a failed sign-in list read is said plainly, clears the earlier marks, and never blocks a write", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }]);
  await mockWrites(page, [
    { path: "/api/members", times: 1, json: { ok: true, unmatched: [{ id: 7, name: "Bea Member" }], dataVersion: null } },
    { path: "/api/members", times: 1, status: 409, json: { error: "tables-invalid" } },
    { path: "/api/members", times: 1, status: 503, json: { error: "unavailable" } },
  ]);
  await page.goto("/#/birthday-party/admin");
  const find = page.getByRole("button", { name: "Find people who cannot sign in" });
  await find.click();
  await expect(page.getByText(/^Cannot sign in:/)).toHaveCount(1);
  await find.click();
  await expect(page.getByRole("alert")).toContainText("not in a state that is safe to change");
  await expect(page.getByText(/^Cannot sign in:/)).toHaveCount(0);
  // An answer that cannot be had is not a write that might have happened: no "Check the record", and Add person stays available.
  await find.click();
  await expect(page.getByRole("alert")).toContainText("could not be read");
  await expect(page.getByRole("button", { name: "Check the record" })).toHaveCount(0);
  await page.getByLabel("Email").fill("a@example.org");
  await page.getByLabel("Name", { exact: true }).fill("A Person");
  await expect(page.getByRole("button", { name: "Add person", exact: true })).toBeEnabled();
});

test("a committee save over a config someone else changed is refused, and the typing is kept", async ({ page }) => {
  await signIn(page, admin);
  await mockWrites(page, [{ path: "/api/admin/committee-settings", status: 409, json: { error: "conflict" } }]);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Cycle", { exact: true }).fill("2099");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Cycle", { exact: true })).toHaveValue("2099");
  // The way back is to read the current settings, which replaces the typing only when the admin asks.
  await page.getByRole("button", { name: "Load the current settings" }).click();
  await expect(page.getByLabel("Cycle", { exact: true })).not.toHaveValue("2099");
  await expect(page.getByRole("button", { name: "Load the current settings" })).toHaveCount(0);
});

test("a committee save whose read fails refills the committee form on Retry refresh", async ({ page }) => {
  await signIn(page, admin);
  await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  const original = await page.getByLabel("Cycle", { exact: true }).inputValue();
  await failSnapshot(page, 1);
  await page.getByLabel("Cycle", { exact: true }).fill("2099");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByRole("button", { name: "Retry refresh" })).toBeVisible();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(page.getByRole("button", { name: "Retry refresh" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Committee settings" })).toBeFocused();
  await expect(page.getByLabel("Cycle", { exact: true })).toHaveValue(original);
});

test("typed settings survive a roster action: only a save or a recovery refills the forms", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }]);
  const sent = await mockWrites(page);
  await page.goto("/#/admin");
  await page.getByLabel("Organization name").fill("Typed, not saved");
  await more(page, "Bea Member");
  await page.getByRole("button", { name: "Make admin Bea Member" }).click();
  await page.getByRole("dialog", { name: "Make Bea Member an admin?" }).getByRole("button", { name: "Make admin" }).click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(page.getByRole("status")).toContainText("Made an admin.");
  await expect(page.getByLabel("Organization name")).toHaveValue("Typed, not saved");
});

// A refusal that names a field marks that field, says why beside it, and moves focus to the first.
test("a settings refusal marks the field it names, says why, takes focus, and clears when the person types", async ({ page }) => {
  await signIn(page, admin);
  await mockWrites(page, [
    { path: "/api/admin/settings", status: 400, json: { error: "invalid-settings", problems: ["organization.url is not valid"] } },
  ]);
  await page.goto("/#/admin");
  const website = page.getByLabel("Website");
  await website.fill("not a web address");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(website).toHaveAttribute("aria-invalid", "true");
  await expect(website).toBeFocused();
  await expect(website).toHaveAccessibleDescription(/full web address starting with https/);
  await expect(page.getByLabel("Short name")).not.toHaveAttribute("aria-invalid", "true");
  await website.fill("https://example.org");
  await expect(website).not.toHaveAttribute("aria-invalid", "true");
});

test("a committee refusal marks the rule field it names, among two rules of the same labels", async ({ page }) => {
  await signIn(page, admin);
  await mockWrites(page, [
    {
      path: "/api/admin/committee-settings",
      status: 400,
      json: {
        error: "invalid-config",
        problems: ["committee_rules.quorum.basis is required: cite the bylaws or the parliamentary authority the rule comes from"],
      },
    },
  ]);
  await page.goto("/#/birthday-party/admin");
  const quorum = page.getByRole("group", { name: "Committee quorum" });
  await quorum.getByLabel("Rule", { exact: true }).fill("A majority");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  const basis = quorum.getByLabel(/^Basis/);
  await expect(basis).toHaveAttribute("aria-invalid", "true");
  await expect(basis).toBeFocused();
  await expect(basis).toHaveAccessibleDescription(/where the rule comes from/);
  await expect(page.getByRole("group", { name: "Recommendation" }).getByLabel(/^Basis/)).not.toHaveAttribute("aria-invalid", "true");
});

test("restore asks to open the record only when the backup is more open, and names both", async ({ page }) => {
  await signIn(page, admin);
  await patch(page, (json) => {
    json.visibility = "private";
  });
  const sent = await mockRestore(page);
  await page.goto("/#/birthday-party/admin");
  const backup = (visibility: string) => ({
    name: "b.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backupFile(visibility))),
  });
  const restore = page.getByRole("button", { name: "Restore", exact: true });
  await page.getByLabel("Restore from a backup").setInputFiles(backup("private"));
  await expect(page.getByLabel(/Restore it and open the record/)).toHaveCount(0);
  await page.getByLabel("Restore from a backup").setInputFiles(backup("redacted"));
  await expect(page.getByLabel(/redacted \(anyone can read it, names hidden\); it is private now/)).toBeVisible();
  await page.getByLabel("Restore from a backup").setInputFiles(backup("public"));
  const open = page.getByLabel(/public \(anyone can read it, names included\); it is private now\. Restore it and open the record/);
  await expect(open).toBeVisible();
  await page.getByLabel(/replaces every record here/).check();
  await expect(restore).toBeDisabled();
  await open.check();
  await restore.click();
  await expect(page.getByRole("status")).toContainText("Restored.");
  expect(sent[0]).toMatchObject({ confirmOpen: true });
});

test("a missing Access policy is explained to an admin with what to set, and to a chair as a matter for an admin", async ({
  page,
  browser,
}) => {
  const refuse = [{ path: "/api/members", status: 503, json: { error: "access-not-configured" } }];
  const add = async (p: typeof page) => {
    await p.goto("/#/birthday-party/admin");
    await p.getByLabel("Email").fill("a@example.org");
    await p.getByLabel("Name", { exact: true }).fill("A Person");
    await p.getByRole("button", { name: "Add person" }).click();
  };
  await signIn(page, admin);
  await mockWrites(page, refuse);
  await add(page);
  await expect(page.getByRole("alert")).toContainText("CF_ACCOUNT_ID");
  await expect(page.getByRole("alert")).toContainText("CF_ACCESS_TOKEN");
  await expect(page.getByRole("alert")).toContainText("role of someone already on the list still works");
  await expect(page.getByRole("alert")).not.toContainText("Ask an admin");
  const chair = await browser.newPage();
  await signIn(chair, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockWrites(chair, refuse);
  await add(chair);
  await expect(chair.getByRole("alert")).toContainText("Ask an admin");
  await expect(chair.getByRole("alert")).not.toContainText("CF_ACCOUNT_ID");
  await chair.close();
});

test("an open Admin page follows the record: settings nobody typed in are today's, typing is kept", async ({ page }) => {
  await signIn(page, admin);
  let cycleNow: string | undefined;
  let reads = 0;
  const text = await (await page.request.get("/data/snapshot.json")).text();
  await page.route("**/api/snapshot", (route) => {
    const json = JSON.parse(text);
    if (cycleNow) {
      json.revision += ++reads;
      Object.assign(json.sets.find((s: { id: string }) => s.id === "birthday-party").config, {
        cycle: cycleNow,
        name: `Party of ${cycleNow}`,
      });
    }
    return route.fulfill({ json });
  });
  await page.goto("/#/birthday-party/admin");
  const cycle = page.getByRole("textbox", { name: "Cycle", exact: true });
  await expect(cycle).not.toHaveValue("2031");
  cycleNow = "2031";
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(cycle).toHaveValue("2031");
  await cycle.fill("2032");
  cycleNow = "2033";
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("banner")).toContainText("Party of 2033"); // read and drawn
  await expect(cycle).toHaveValue("2032");
});

test("a change of one's own role shows in the top bar at once", async ({ page }) => {
  await signIn(page, { ...admin, name: "Marta Quinn", roles: { "birthday-party": "member" } });
  await mockRoster(page, [{ id: 8, name: "Marta Quinn", role: "member" }]);
  await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByRole("banner")).toContainText("Member");
  await signIn(page, { ...admin, name: "Marta Quinn", roles: { "birthday-party": "alternate" } });
  await mockRoster(page, [{ id: 8, name: "Marta Quinn", role: "alternate" }]); // signIn brings an empty one
  await page
    .getByRole("button", { name: /role (of|for) Marta Quinn/i })
    .first()
    .click();
  await page.getByLabel("Role for Marta Quinn").selectOption("alternate");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("banner")).toContainText("Alternate");
  await expect(page.getByRole("row", { name: /Marta Quinn/ })).toContainText("Alternate");
});

test("an admin gives a role in this set to someone on the roster who has none", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, [{ id: 8, name: "No Role", role: null }]);
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  await page.getByRole("button", { name: "Give a role to No Role" }).click();
  await page.getByLabel("Role for No Role").selectOption("alternate");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Role given.");
  expect(sent[0]!.body).toEqual({ action: "set-role", id: 8, set: "birthday-party", role: "alternate" });
});

test.describe("machine review settings", () => {
  const config = (over: Record<string, unknown> = {}) => ({
    configured: true,
    endpointHost: "llm.example.com",
    enabled: false,
    confirmedHost: null,
    model: null,
    instructions: null,
    mode: "button",
    hourlyLimit: 20,
    personHourlyLimit: 5,
    ...over,
  });
  const serve = async (page: import("@playwright/test").Page, c: Record<string, unknown>, visibility = "private") =>
    page.route("**/api/admin/review", (route) => route.fulfill({ json: { config: c, visibility } }));
  const section = (page: import("@playwright/test").Page) =>
    page.locator("section", { has: page.getByRole("heading", { name: "Machine review" }) });

  test("not set up: says what the Cloudflare account holder sets, and every control is off", async ({ page }) => {
    await signIn(page, admin);
    await serve(page, config({ configured: false, endpointHost: null }));
    await page.goto("/#/admin");
    const s = section(page);
    await expect(
      s.getByText("Not set up. The Cloudflare account holder sets the REVIEW_BASE_URL and REVIEW_API_KEY secrets for this site."),
    ).toBeVisible();
    await expect(s.getByLabel("Enable machine review")).toBeDisabled();
    await expect(s.getByLabel("Model")).toBeDisabled();
    await expect(s.getByRole("button", { name: "Save review settings" })).toBeDisabled();
    await expect(s.getByRole("button", { name: "Test connection" })).toBeDisabled();
  });

  test("turning it on, on a private instance, asks to send text to the named host and needs a model first", async ({ page }) => {
    await signIn(page, admin);
    await serve(page, config());
    const sent = await mockWrites(page, [
      {
        path: "/api/admin/review-settings",
        json: { ok: true, config: config({ enabled: true, confirmedHost: "llm.example.com", model: "gpt-test" }) },
      },
    ]);
    await page.goto("/#/admin");
    const s = section(page);
    await expect(s.getByText("Service: llm.example.com")).toBeVisible();
    await s.getByLabel("Enable machine review").check();
    const confirm = s.getByLabel(
      /This instance is private: its unpublished work will leave Cloudflare\. Proposal and adopted text will be sent to llm\.example\.com\./,
    );
    await expect(confirm).toBeVisible();
    const save = s.getByRole("button", { name: "Save review settings" });
    await expect(save).toBeDisabled();
    await s.getByLabel("Model").fill("gpt-test");
    await expect(save).toBeDisabled();
    await confirm.check();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(s.getByRole("status")).toContainText("Machine review settings saved.");
    expect(sent[0]!.path).toBe("/api/admin/review-settings");
    expect(sent[0]!.body).toEqual({
      enabled: true,
      model: "gpt-test",
      instructions: "",
      mode: "button",
      hourlyLimit: 20,
      personHourlyLimit: 5,
      confirmThirdParty: true,
      confirmHost: "llm.example.com",
      confirmVisibility: "private",
    });
  });

  test("on an open instance the confirmation does not speak of a private instance", async ({ page }) => {
    await signIn(page, admin);
    await serve(page, config(), "public");
    await page.goto("/#/admin");
    await section(page).getByLabel("Enable machine review").check();
    await expect(
      section(page).getByText("Proposal and adopted text will be sent to llm.example.com. That service’s own terms decide what it keeps."),
    ).toBeVisible();
    await expect(section(page).getByText(/This instance is private/)).toHaveCount(0);
  });

  test("a changed host pauses reviews and asks again before saving", async ({ page }) => {
    await signIn(page, admin);
    await serve(page, config({ enabled: true, confirmedHost: "old.example", endpointHost: "new.example", model: "gpt-test" }));
    await page.goto("/#/admin");
    const s = section(page);
    await expect(s.getByText("The service changed to new.example. Reviews are paused until you confirm it.")).toBeVisible();
    await expect(s.getByLabel(/will be sent to new\.example/)).toBeVisible();
    await expect(s.getByRole("button", { name: "Save review settings" })).toBeDisabled();
    await s.getByLabel(/will be sent to new\.example/).check();
    await expect(s.getByRole("button", { name: "Save review settings" })).toBeEnabled();
  });

  test("an uncertain review-settings save is checked once and clears, with focus back on the section", async ({ page }) => {
    await signIn(page, admin);
    let reads = 0;
    await page.route(
      "**/api/admin/review",
      (route) => (
        reads++,
        route.fulfill({
          json: { config: config({ enabled: true, confirmedHost: "llm.example.com", model: "gpt-test" }), visibility: "private" },
        })
      ),
    );
    const sent = await mockWrites(page, [{ path: "/api/admin/review-settings", status: 503, json: { error: "unavailable" } }]);
    await page.goto("/#/admin");
    const save = section(page).getByRole("button", { name: "Save review settings" });
    await section(page).getByLabel("Reviews per hour, each person").fill("3");
    await save.click();
    await expect(save).toBeDisabled();
    expect(reads).toBe(1); // no background read before the admin checks the record
    await page.getByRole("button", { name: "Check the record" }).click();
    await expect(save).toBeEnabled();
    await expect(page.getByRole("heading", { name: "Machine review", exact: true })).toBeFocused();
    expect(reads).toBe(2);
    expect(sent).toHaveLength(1);
  });

  test("a consent refused because the host changed shows the new host, asks again and keeps the typing", async ({ page }) => {
    await signIn(page, admin);
    let host = "llm.example.com";
    await page.route("**/api/admin/review", (route) =>
      route.fulfill({ json: { config: config({ endpointHost: host }), visibility: "private" } }),
    );
    await mockWrites(page, [{ path: "/api/admin/review-settings", status: 409, json: { error: "confirm-third-party" } }]);
    await page.goto("/#/admin");
    const s = section(page);
    await s.getByLabel("Enable machine review").check();
    await s.getByLabel("Model").fill("gpt-typed");
    await s.getByLabel(/will be sent to llm\.example\.com/).check();
    host = "moved.example.net";
    await s.getByRole("button", { name: "Save review settings" }).click();
    await expect(s.getByRole("alert")).toBeVisible();
    await expect(s.getByLabel(/will be sent to moved\.example\.net/)).not.toBeChecked();
    await expect(s.getByLabel("Model")).toHaveValue("gpt-typed");
    await expect(s.getByRole("button", { name: "Save review settings" })).toBeDisabled();
  });

  test("Test connection sends the typed model before review is on, and reports only fixed words", async ({ page }) => {
    await signIn(page, admin);
    await serve(page, config());
    const sent = await mockWrites(page, [
      { path: "/api/admin/review-test", json: { ok: true, connected: true, model: "try-me" }, times: 1 },
      { path: "/api/admin/review-test", json: { ok: true, connected: false, reason: "refused-key", status: 401, body: "sk-LEAKED-key" } },
    ]);
    await page.goto("/#/admin");
    const s = section(page);
    await s.getByLabel("Model").fill("try-me");
    await s.getByRole("button", { name: "Test connection" }).click();
    await expect(s.getByRole("status")).toHaveText("Connected to try-me.");
    expect(sent[0]!.body).toEqual({ model: "try-me" });
    await s.getByRole("button", { name: "Test connection" }).click();
    await expect(s.getByRole("status")).toHaveText("The review service refused the API key. (HTTP 401)");
    await expect(page.getByText("sk-LEAKED-key")).toHaveCount(0);
  });
});

test("a chair, who has no Check sign-in list button, is told to ask an admin", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await page.route(/\/api\/members\?/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { people: [], drift: { since: "2026-11-20T12:00:00.000Z", step: "tidy" } } })
      : route.fallback(),
  );
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByText("The sign-in list may have been out of step")).toContainText("Ask an admin to choose Check sign-in list.");
  await expect(page.getByRole("button", { name: "Check sign-in list" })).toHaveCount(0);
});

test("a sign-in list out of step with the committee list stays flagged until a clean check", async ({ page }) => {
  await signIn(page, admin);
  let drift: { since: string; step: string } | null = { since: "2026-11-20T12:00:00.000Z", step: "tidy" };
  let reads = 0;
  await page.route(/\/api\/members\?/, (route) =>
    route.request().method() === "GET"
      ? (reads++, route.fulfill({ json: { people: [{ id: 7, name: "Bea Member", role: "member", admin: false }], drift } }))
      : route.fallback(),
  );
  await mockWrites(page, [
    { path: "/api/members", json: { ok: true, signIn: { added: false, removed: false, tidied: 0, held: 0, missing: 1 } } },
  ]);
  await page.goto("/#/birthday-party/admin");
  const banner = page.getByText("The sign-in list may have been out of step with the committee's list since");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Choose Check sign-in list.");
  const before = reads;
  drift = null;
  // The button the notice names is in the notice, not below the form.
  await page.locator(".notice").getByRole("button", { name: "Check sign-in list" }).click();
  await expect(page.getByRole("status")).toContainText("1 person on the list cannot sign in: choose Find people who cannot sign in.");
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(banner).toHaveCount(0);
});

test("shows a chair and an admin what the updater reported, in words that say what to do", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  let update: Record<string, unknown> | null = { notice: "rolled back", version: "v1.2.0", at: "2026-12-08T04:00:00.000Z" };
  await page.route(/\/api\/members\?/, (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: { people: [], drift: null, update } }) : route.fallback(),
  );
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByText("Version v1.2.0 was installed and removed again because the site did not answer.")).toContainText(
    "The site is running the earlier version; nothing was lost.",
  );
  update = { notice: "failing", version: null, at: "2026-12-08T04:00:00.000Z" };
  await page.reload();
  await expect(page.getByText("This site has not been able to update itself for three days.")).toContainText(
    "npx librecanon@<version> check",
  );
  update = { notice: "stopped", version: "v1.2.0", at: "2026-12-08T04:00:00.000Z" };
  await page.reload();
  await expect(page.getByText("This site's updater has not reported for two days")).toContainText("npx librecanon@<version> check");
  update = { notice: "reinstall", version: "v2.0.0", at: "2026-12-08T04:00:00.000Z" };
  await page.reload();
  await expect(page.getByText("Version v2.0.0 cannot be installed over this site's database.")).toContainText("SETUP.md has the steps.");
  update = { notice: "reinstall", version: null, at: "2026-12-08T04:00:00.000Z" };
  await page.reload();
  await expect(page.getByText("Newer versions cannot be installed over this site's database.")).toBeVisible();
  update = null;
  await page.reload();
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.getByText("cannot be installed over")).toHaveCount(0);
});

test("a held check tells a chair that an admin must confirm it", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await page.route(/\/api\/members\?/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { people: [], drift: { since: "2026-11-20T12:00:00.000Z", step: "held" } } })
      : route.fallback(),
  );
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByText("An admin must choose Check sign-in list and confirm the large removal.")).toBeVisible();
});

test("a check from the notice, refused because Access is not set up, says the list cannot be checked", async ({ page }) => {
  await signIn(page, admin);
  await page.route(/\/api\/members\?/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { people: [], drift: { since: "2026-12-01T00:00:00.000Z", step: "tidy" } } })
      : route.fallback(),
  );
  await mockWrites(page, [{ path: "/api/members", status: 503, json: { error: "access-not-configured" } }]);
  await page.goto("/#/birthday-party/admin");
  await page.locator(".notice").getByRole("button", { name: "Check sign-in list" }).click();
  await expect(page.getByRole("alert")).toContainText("The sign-in list cannot be checked because Cloudflare Access is not set up.");
});

test("a change refused because another is still running says to try again", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  await mockWrites(page, [{ path: "/api/members", status: 409, json: { error: "sign-in-busy" } }]);
  await page.goto("/#/birthday-party/admin");
  await page.getByRole("button", { name: "Check sign-in list" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Another change to the sign-in list is still running. Try again in a minute." }),
  ).toBeVisible();
});

test.describe("New term", () => {
  const DOC = "The Birthday Party Bylaws";
  const setUp = async (
    page: import("@playwright/test").Page,
    answers: Parameters<typeof mockWrites>[1] = [],
    moveAfter = Infinity,
    inText = false,
    earlier: boolean | "voting" = false,
  ) => {
    await signIn(page, admin);
    let reads = 0;
    await patch(page, (snapshot) => {
      const birthdayPartySet = snapshot.sets.find((set: { id: string }) => set.id === "birthday-party");
      birthdayPartySet.config.convention = { name: "2027 Convention", date: "2026-04-17" };
      // The fixture has no proposal in a package status. Mark #5 (id 2) as recommended so the close list has a Recommended group.
      const two = birthdayPartySet.proposals.find((p: { id: string }) => p.id === "2");
      Object.assign(two, {
        status: "recommended",
        locked: true,
        statusHistory: [
          {
            id: "9001",
            status: "recommended",
            tally: { yes: 5, no: 1, abstain: 0 },
            date: "2027-03-01",
            by: "Chair",
            boundRev: two.revision,
          },
        ],
      });
      // The meeting adopted it as recommended: the adopted text holds its wording.
      if (inText) two.behind = { onto: "adopted", result: "empty" };
      const three = birthdayPartySet.proposals.find((p: { id: string }) => p.id === "3");
      if (earlier) Object.assign(three, { behind: { onto: "adopted", result: "rebased" }, locked: earlier === "voting" });
      // From the read after `moveAfter`, the stored text is another one (an import by someone else).
      if (++reads > moveAfter) birthdayPartySet.documents[0].base.sha = "f".repeat(64);
    });
    const sent = await mockWrites(page, answers);
    await mockExport(page);
    await page.goto("/#/birthday-party/admin");
    await expect(page.getByRole("button", { name: "Download a backup" })).toBeVisible();
    await expect(page.getByLabel(`Published text, ${DOC}`)).toHaveCount(0);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download a backup" }).click();
    await download;
    await expect(page.getByText("Done: backup downloaded.")).toBeVisible();
    return sent;
  };
  const newTerm = (page: import("@playwright/test").Page) =>
    page.locator("section", { has: page.getByRole("heading", { name: "New term" }) });
  const PDF = "ARTICLE I – NAME\nThe chair shall\n12\n\npreside.\n";

  test("rebuilds a PDF copy, compares it with the stored text, and imports it after the shorter-text confirmation", async ({ page }) => {
    const sent = await setUp(page, [], Infinity, false, true);
    await page.getByLabel(`Published text, ${DOC}`).fill(PDF);
    await expect(newTerm(page).getByText("Taken out: 12 (line 3).")).toBeVisible();
    await expect(page.getByLabel(`Text to import, one sentence per line, ${DOC}`)).toHaveValue(
      /# The Birthday Party Bylaws\n\n## Article I – NAME\n\nThe chair shall preside.\n$/,
    );
    await expect(page.getByLabel(`Adopted (when and by whom), ${DOC}`)).toHaveValue("2026-04-17 (2027 Convention)");
    // What the import would change is listed before it is sent: the stored wording struck, the pasted wording added.
    const changes = newTerm(page).locator("details", { hasText: /passages? would change/ });
    await expect(changes.locator("ins")).toContainText(["The chair shall preside."]);
    await expect(changes.locator("del").first()).toBeVisible();
    // Each passage says where it stands, once for those under the same headings.
    await expect(changes.locator(".doc .meta").first()).toContainText(/^Article I\b/);
    const importButton = page.getByRole("button", { name: `Import ${DOC}` });
    await expect(importButton).toBeDisabled();
    await page.getByLabel("I checked the difference; import this text.").check();
    await importButton.click();
    await expect(page.getByText("Done: the published text is imported.")).toBeVisible();
    await expect(newTerm(page).getByText("1 open proposal is now on an earlier text. See them in Proposals.")).toBeVisible();
    await expect(page.getByText("Done: every document is imported or unchanged.")).toBeVisible();
    const req = sent.find((s) => s.path === "/api/admin/import-document")!;
    expect(req.body).toMatchObject({ set: "birthday-party", doc: "bylaws" });
    expect(req.body["expectedSha"]).toMatch(/^[0-9a-f]{64}$/);
    expect(req.body["text"]).toMatch(
      /^---\ntitle: The Birthday Party Bylaws\nsource: https:\/\/\S+\nadopted: "2026-04-17 \(2027 Convention\)"\n---\n\n# The Birthday Party Bylaws\n\n## Article I – NAME\n\nThe chair shall preside\.\n$/,
    );
  });

  test("counts a proposal on an earlier text whose vote is open, and says Update all does not bring it", async ({ page }) => {
    await setUp(page, [], Infinity, false, "voting");
    await page.getByLabel(`Published text, ${DOC}`).fill(PDF);
    await page.getByLabel("I checked the difference; import this text.").check();
    await page.getByRole("button", { name: `Import ${DOC}` }).click();
    await expect(
      newTerm(page).getByText(
        "1 open proposal is now on an earlier text. Update all does not bring it onto the new text. See them in Proposals.",
      ),
    ).toBeVisible();
  });

  test("text that was not read as UTF-8 marks the field and keeps Import off; Nothing changed sends nothing", async ({ page }) => {
    const sent = await setUp(page);
    const field = page.getByLabel(`Published text, ${DOC}`);
    await field.fill("Caf\uFFFD.\n");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(newTerm(page).getByText(/not UTF-8/)).toBeVisible();
    await expect(page.getByRole("button", { name: `Import ${DOC}` })).toBeDisabled();
    await page.getByRole("button", { name: `This document did not change, ${DOC}` }).click();
    await expect(page.getByText("Done: marked unchanged.")).toBeVisible();
    expect(sent.filter((s) => s.path === "/api/admin/import-document")).toHaveLength(0);
  });

  test("a refused import reads the record again and keeps the pasted text", async ({ page }) => {
    await setUp(page, [{ path: "/api/admin/import-document", status: 409, json: { error: "conflict" } }]);
    await page.getByLabel(`Published text, ${DOC}`).fill(PDF);
    await page.getByLabel("I checked the difference; import this text.").check();
    const reread = page.waitForRequest("**/data/snapshot.json");
    await page.getByRole("button", { name: `Import ${DOC}` }).click();
    await reread;
    await expect(newTerm(page).getByRole("alert")).toBeVisible();
    await expect(page.getByLabel(`Published text, ${DOC}`)).toHaveValue(PDF);
    await expect(page.getByRole("button", { name: `Import ${DOC}` })).toBeEnabled();
  });

  test("a refused import whose stored text changed says so, and a new paste needs its own confirmation", async ({ page }) => {
    await setUp(page, [{ path: "/api/admin/import-document", status: 409, json: { error: "conflict" } }], 1);
    await page.getByLabel(`Published text, ${DOC}`).fill(PDF);
    const confirm = page.getByLabel("I checked the difference; import this text.");
    await confirm.check();
    await page.getByRole("button", { name: `Import ${DOC}` }).click();
    await expect(newTerm(page).getByRole("status").filter({ hasText: "The stored text changed since this page was loaded" })).toBeVisible();
    await page.getByLabel(`Published text, ${DOC}`).fill(PDF.replace("preside", "preside today"));
    await expect(confirm).not.toBeChecked();
    await expect(page.getByRole("button", { name: `Import ${DOC}` })).toBeDisabled();
  });

  const closeReady = async (page: import("@playwright/test").Page) => {
    await page.getByRole("button", { name: `This document did not change, ${DOC}` }).click();
    await expect(page.getByText("Done: every document is imported or unchanged.")).toBeVisible();
  };
  const RECEIPT = {
    id: "11111111-1111-4111-8111-111111111111",
    cycle: "2029",
    previous: "2027",
    carried: [{ from: 1, number: 19, id: "Z" }],
    closed: 18,
    cleared: false,
  };
  const CLOSED = {
    ok: true,
    set: "birthday-party",
    cycle: "2029",
    carried: RECEIPT.carried,
    closed: 18,
    receipt: RECEIPT,
    dataVersion: null,
  };

  test("closes the cycle: every open proposal is sent with its choice, one carried to be ratified", async ({ page }) => {
    const sent = await setUp(page, [{ path: "/api/admin/new-term", json: CLOSED }]);
    await expect(page.getByRole("button", { name: "Close the cycle…" })).toHaveCount(0);
    await closeReady(page);
    const close = page.getByRole("button", { name: "Close the cycle…" });
    await expect(close).toBeDisabled();
    await expect(newTerm(page).getByText("Name the new cycle above to close this one.")).toBeVisible();
    await expect(newTerm(page).getByRole("heading", { name: "Recommended" })).toBeVisible();
    await expect(newTerm(page).getByText("Recommended · 5 yes, 1 no, 0 abstain · 1 Mar 2027")).toBeVisible();
    // A cycle name the set has used is refused before anything is sent.
    await newTerm(page).getByLabel("New cycle").fill("2027");
    await expect(newTerm(page).getByText("This set has used that cycle name before.")).toBeVisible();
    await expect(close).toBeDisabled();
    await newTerm(page).getByLabel("New cycle").fill("2029");
    const choices = newTerm(page).getByRole("group", { name: /^Carry or close #/ });
    await expect(choices.first()).toBeVisible();
    for (const r of await choices.all()) await r.getByText("Close", { exact: true }).click();
    await newTerm(page).getByRole("group", { name: "Carry or close #1", exact: true }).getByText("Carry", { exact: true }).click();
    await newTerm(page).getByLabel("It passed the first of the two votes it needs: carry it to be ratified").check();
    await expect(newTerm(page).getByLabel("Status to carry #1 in", { exact: true })).toHaveValue("ratify");
    await newTerm(page).getByLabel("What became of #2", { exact: true }).fill("Not reached");
    await close.click();
    const dialog = page.getByRole("dialog", { name: "Close the cycle?" });
    await expect(dialog).toContainText("Close 18 proposals and carry 1 into 2029: #1.");
    await dialog.getByRole("button", { name: "Close the cycle" }).click();
    await expect(newTerm(page).getByText("Done: 18 proposals closed; the cycle is now 2029. Carried forward: #1 as #Z.")).toBeVisible();
    const req = sent.find((x) => x.path === "/api/admin/new-term")!;
    expect(req.body).toMatchObject({
      set: "birthday-party",
      expected: { cycle: "2027", convention: { name: "2027 Convention", date: "2026-04-17" } },
      cycle: "2029",
      convention: null,
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    expect(typeof req.body["expectedDataVersion"]).toBe("number");
    const rows = req.body["rows"] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(18);
    expect(rows.find((r) => r["number"] === 1)).toEqual({ number: 1, outcome: "carry", ratifyStatus: "ratify" });
    expect(rows.find((r) => r["number"] === 5)).toEqual({ number: 5, outcome: "close", note: "Not reached" });
    expect(rows.filter((r) => r["outcome"] === "close")).toHaveLength(17);
  });

  test("keeps a fresh rollover blocked until the receipt read succeeds", async ({ page }) => {
    await signIn(page, admin);
    let retry = false;
    await page.route("**/api/members?set=birthday-party", (route) =>
      retry ? route.fulfill({ json: { newTerm: RECEIPT, people: [] } }) : route.fulfill({ status: 503, json: { error: "unavailable" } }),
    );
    await page.goto("/#/birthday-party/admin");
    const scope = newTerm(page);
    await expect(scope.getByText("The new-term record could not be read.")).toBeVisible();
    await expect(scope.getByRole("button", { name: "Download a backup", exact: true })).toBeDisabled();
    retry = true;
    await scope.getByRole("button", { name: "Try again" }).click();
    await expect(scope.getByRole("button", { name: "Download cycle archive" })).toBeEnabled();
    await expect(scope.getByRole("button", { name: "Download a backup", exact: true })).toHaveCount(0);
  });

  test("the rules to re-confirm name the document's own headings", async ({ page }) => {
    await setUp(page);
    await patch(page, (snap) => {
      const config = birthdayParty(snap).config;
      config.cycle = "2029";
      Object.assign(config.documents[0].structure ?? (config.documents[0].structure = {}), { level1: "Section", level2: "Plank" });
      config.documents[0].amendment_rules = [{ label: "Exceptional procedure" }];
    });
    await page.route("**/api/members?set=birthday-party", (route) =>
      route.fulfill({ json: { newTerm: { ...RECEIPT, cleared: true }, people: [{ id: 9, name: "Ada Admin", role: null, admin: true }] } }),
    );
    await page.reload();
    await expect(newTerm(page).getByText("All sections: Exceptional procedure")).toBeVisible();
  });

  test("downloads both archives, clears roles and opens the rules and chair handover", async ({ page }) => {
    const receipt = { ...RECEIPT, closed: 0, carried: [] };
    let rolled = false;
    let cleared = false;
    let newWrite = true;
    let revision = 0;
    await setUp(page);
    const scope = newTerm(page);
    await patch(page, (snap) => {
      revision = snap.revision;
      if (!rolled) return;
      const set = birthdayParty(snap);
      set.config.cycle = "2029";
      for (const p of set.proposals) {
        if (p.state !== "open") continue;
        p.state = "closed";
        p.stateHistory.push({ event: "cycle-closed", by: "Admin", date: "2026-11-30", note: "Not reached" });
      }
    });
    await page.route("**/api/admin/new-term", (route) => {
      rolled = true;
      return route.abort("failed");
    });
    await mockExport(page, () =>
      backupFile("private", {
        instanceSettings: { visibility: "private", data_version: revision },
        sets: [
          {
            id: "birthday-party",
            new_term_json: JSON.stringify({
              ...receipt,
              name: "Committee",
              cutoff: 0,
              included: [],
              rows: [],
              statuses: [],
              report: "Frozen report",
            }),
          },
        ],
      }),
    );
    await page.route("**/api/members", (route) => {
      expect(route.request().postDataJSON()).toEqual({
        action: "clear-set",
        set: "birthday-party",
        expectedDataVersion: revision,
        transition: receipt.id,
      });
      if (newWrite) {
        newWrite = false;
        return route.fulfill({ status: 409, json: { error: "archive-changed" } });
      }
      cleared = true;
      return route.abort("failed");
    });
    await page.route("**/api/members?set=birthday-party", (route) =>
      route.fulfill({
        json: {
          ...(rolled && { newTerm: { ...receipt, cleared } }),
          people: [
            { id: 9, name: "Ada Admin", role: null, admin: true },
            ...(!cleared ? [{ id: 7, name: "Bea Member", role: "member", admin: false }] : []),
          ],
        },
      }),
    );
    await page.reload();
    const restore = page.waitForEvent("download");
    await scope.getByRole("button", { name: "Download a backup", exact: true }).click();
    await restore;
    await closeReady(page);
    await scope.getByLabel("New cycle", { exact: true }).fill("2029");
    await scope.getByRole("button", { name: "Close the cycle…" }).click();
    await page.getByRole("dialog", { name: "Close the cycle?" }).getByRole("button", { name: "Close the cycle", exact: true }).click();
    await expect(page.getByRole("button", { name: "Check the record" })).toBeVisible();
    await page.reload();
    await expect(scope.getByRole("button", { name: "Download cycle archive" })).toBeVisible();
    await expect(scope.getByRole("button", { name: "Clear this committee's roles…" })).toHaveCount(0);
    const archive = page.waitForEvent("download");
    await scope.getByRole("button", { name: "Download cycle archive" }).click();
    expect((await archive).suggestedFilename()).toBe("birthday-party-2027-archive.zip");
    await expect(page.getByRole("row", { name: /Bea Member/ })).toBeVisible();
    const confirmClear = async () => {
      await scope.getByRole("button", { name: "Clear this committee's roles…" }).click();
      await expect(page.getByRole("dialog", { name: "Clear this committee's roles?" })).toContainText("Bea Member: Member");
      await expect(page.getByRole("dialog", { name: "Clear this committee's roles?" })).toContainText("you will need their email address");
      await page
        .getByRole("dialog", { name: "Clear this committee's roles?" })
        .getByRole("button", { name: "Clear this committee's roles", exact: true })
        .click();
    };
    await confirmClear();
    await expect(scope.getByRole("alert").filter({ hasText: "The record changed after the archive was downloaded." })).toBeVisible();
    await expect(page.getByRole("row", { name: /Bea Member/ })).toBeVisible();
    const replacement = page.waitForEvent("download");
    await scope.getByRole("button", { name: "Download cycle archive" }).click();
    await replacement;
    await confirmClear();
    await expect(page.getByRole("button", { name: "Check the record" })).toBeVisible();
    await page.reload();
    await expect(scope.getByText("Done: committee roles cleared.")).toBeVisible();
    await expect(page.getByRole("row", { name: /Bea Member/ })).toHaveCount(0);
    await expect(page.getByRole("row", { name: /Ada Admin/ })).toBeVisible();
    await expect(scope.getByText("Minority-report minimum", { exact: true })).toBeVisible();
    await expect(scope.getByText(/Basis: Three-fourths vote/)).toBeVisible();
    await scope.getByRole("button", { name: "Confirm the rules again" }).click();
    await page.reload();
    await scope.getByRole("link", { name: "Add the incoming chair in People" }).click();
    await expect(page.getByRole("heading", { name: "People of The Birthday Party", exact: true })).toBeFocused();
  });

  test("a refused close reads the record again and says why", async ({ page }) => {
    await setUp(page, [{ path: "/api/admin/new-term", status: 409, json: { error: "rows-changed" } }]);
    await closeReady(page);
    await newTerm(page).getByLabel("New cycle").fill("2029");
    await page.getByRole("button", { name: "Close the cycle…" }).click();
    const reread = page.waitForRequest("**/data/snapshot.json");
    await page.getByRole("dialog", { name: "Close the cycle?" }).getByRole("button", { name: "Close the cycle" }).click();
    await reread;
    // Said at the step that was refused, not under the last one.
    await expect(
      newTerm(page)
        .getByRole("listitem")
        .filter({ has: page.getByRole("heading", { name: "Close the cycle" }) })
        .getByRole("alert"),
    ).toContainText("The open proposals changed since this list was read. Check the list again.");
    await expect(page.getByRole("button", { name: "Close the cycle…" })).toBeEnabled();
  });

  test("the import keeps one line per stored line, says its result under its document, and opens no future date", async ({ page }) => {
    await setUp(page);
    await patch(page, (snap) => {
      birthdayParty(snap).config.convention = { name: "Annual Meeting", date: "2999-03-20" };
    });
    await page.reload();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download a backup" }).click();
    await download;
    await page.getByLabel(`Published text, ${DOC}`).fill(PDF);
    await expect(page.getByLabel(`Adopted (when and by whom), ${DOC}`)).toHaveValue("");
    await page.getByLabel("I checked the difference; import this text.").check();
    const go = page.getByRole("button", { name: `Import ${DOC}` });
    await expect(go).toBeDisabled();
    const changes = newTerm(page).locator("details", { hasText: /passages? would change/ });
    await expect(changes.locator("del").nth(1)).toBeVisible();
    await expect(newTerm(page).locator("p.notice.is-info", { hasText: "Check before importing: this text has" })).toBeVisible();
    await page.getByLabel(`Adopted (when and by whom), ${DOC}`).fill("2026-12-01 (Special meeting)");
    await go.click();
    await expect(page.getByRole("region", { name: DOC }).getByText(`${DOC}: import finished.`)).toBeVisible();
  });

  test("an empty Adopted box is the only thing missing, and says so", async ({ page }) => {
    await setUp(page);
    await patch(page, (snap) => {
      birthdayParty(snap).config.convention = { name: "Annual Meeting", date: "2999-03-20" };
    });
    await page.reload();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download a backup" }).click();
    await download;
    const why = newTerm(page).getByText("Say when and by whom this text was adopted.");
    await page.getByLabel(`Published text, ${DOC}`).fill(PDF);
    await expect(page.getByLabel("I checked the difference; import this text.")).toBeVisible();
    await expect(why).toHaveCount(0); // the difference is still unticked
    await page.getByLabel("I checked the difference; import this text.").check();
    await expect(why).toBeVisible();
    await page.getByLabel(`Adopted (when and by whom), ${DOC}`).fill("2026-12-01 (Special meeting)");
    await expect(why).toHaveCount(0);
  });

  test("every recommended row without an outcome is marked adopted at once, and the close carries the local day", async ({ page }) => {
    const sent = await setUp(page, [{ path: "/api/admin/new-term", json: CLOSED }], Infinity, true);
    await closeReady(page);
    await newTerm(page).getByRole("button", { name: "Mark every recommended proposal: Adopted as recommended" }).click();
    await expect(newTerm(page).getByLabel("What became of #2", { exact: true })).toHaveValue("Adopted as recommended");
    await expect(
      newTerm(page)
        .getByRole("status")
        .filter({ hasText: /^Marked \d+\./ }),
    ).toBeVisible();
    await newTerm(page).getByLabel("New cycle").fill("2029");
    await newTerm(page).getByRole("button", { name: "Close the cycle…" }).click();
    await page.getByRole("dialog", { name: "Close the cycle?" }).getByRole("button", { name: "Close the cycle" }).click();
    const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
    await expect.poll(() => sent.find((x) => x.path === "/api/admin/new-term")?.body["date"]).toBe(today);
  });

  test("the same text again is reported as nothing changed", async ({ page }) => {
    await setUp(page, [{ path: "/api/admin/import-document", json: { ok: true, changed: false, dataVersion: null } }]);
    await page.getByLabel(`Published text, ${DOC}`).fill(PDF);
    await page.getByLabel("I checked the difference; import this text.").check();
    await page.getByRole("button", { name: `Import ${DOC}` }).click();
    await expect(page.getByText("Done: the published text is the one already stored; nothing changed.")).toBeVisible();
  });
});

test("Admin has a section nav that jumps to a section and focuses its heading", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  await page.goto("/#/birthday-party/admin");
  const nav = page.getByRole("navigation", { name: "Admin sections" });
  await expect(nav.getByRole("button")).toHaveText([
    "People",
    "Committee settings",
    "Configuration check",
    "Backup",
    "Adopted text changed",
    "New term",
    "Admin log",
  ]);
  await nav.getByRole("button", { name: "Backup" }).click();
  await expect(page.getByRole("heading", { name: "Backup", exact: true })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Backup", exact: true })).toBeInViewport();
});

test("a chair's section nav holds only the committee's sections, and a phone opens it from a button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await mockRoster(page, []);
  await page.goto("/#/birthday-party/admin");
  await expect(page.getByText(/Software version: \S+, dated \d{1,2} \w{3} \d{4}/)).toBeVisible(); // a chair sees it too, not only an admin
  await page.getByRole("button", { name: "Sections", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Sections" });
  await expect(sheet.getByRole("button", { name: /settings|People|check/ })).toHaveText([
    "People",
    "Committee settings",
    "Configuration check",
  ]);
  await sheet.getByRole("button", { name: "Configuration check" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("heading", { name: "Configuration check" })).toBeFocused();
});

test("a refused import is a notice brought into view, and a good one is announced in a toast", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  await mockWrites(page, [{ path: "/api/admin/import-set", status: 400, json: { error: "bad-yaml" }, times: 1 }]);
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/#/admin");
  await page
    .locator('input[type="file"][multiple]')
    .setInputFiles({ name: "config.yml", mimeType: "text/yaml", buffer: Buffer.from("v: 2\n") });
  const button = page.getByRole("button", { name: "Check and import" });
  await button.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await button.click();
  const refusal = page.locator("main.admin .notice[role=alert]");
  await expect(refusal).toBeInViewport({ ratio: 1 });
  await button.click();
  await expect(page.locator(".toast")).toHaveText("Set imported.");
});

test("an answer that changes nothing is written in its section and never toasted", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }]);
  await mockWrites(page, [{ path: "/api/members", status: 200, json: { unmatched: [{ id: 7, name: "Bea Member" }] } }]);
  await page.goto("/#/birthday-party/admin");
  await page.getByRole("button", { name: "Find people who cannot sign in" }).click();
  await expect(page.getByText("1 person cannot sign in. Add each one's address again.")).toBeInViewport();
  await expect(page.locator(".toast")).toHaveCount(0);
});

// A file picker closing focuses the window: the session check it starts must not tear down the form the file is going into.
test("returning from the file picker keeps the Import form, its scroll place and the chosen file while the session is checked", async ({
  page,
}) => {
  await signIn(page, admin);
  await mockRoster(page, [{ id: 7, name: "Bea Member", role: "member" }]);
  await page.goto("/#/admin");
  await expect(page.getByRole("rowheader", { name: "Bea Member" })).toBeVisible(); // the roster arrives after the page: measure once it has
  const input = page.locator('input[type="file"][multiple]');
  await input.scrollIntoViewIfNeeded();
  const field = (await input.elementHandle())!;
  const at = await page.evaluate(() => window.scrollY);
  const release = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  await page.route(
    "**/api/session",
    async (route) => {
      asked.resolve();
      await release.promise;
      await route.fallback();
    },
    { times: 1 },
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await asked.promise;
  expect(await field.evaluate((el) => el.isConnected)).toBe(true);
  await field.setInputFiles({ name: "config.yml", mimeType: "text/yaml", buffer: Buffer.from("v: 2\n") });
  const answered = page.waitForResponse("**/api/session");
  release.resolve();
  await answered;
  await expect(page.getByRole("button", { name: "Check and import" })).toBeVisible();
  expect(await field.evaluate((el: HTMLInputElement) => [el.isConnected, el.files?.length])).toEqual([true, 1]);
  expect(await page.evaluate(() => window.scrollY)).toBe(at);
});

// DESIGN §8: a row shows the two common actions; the rarer ones are under its "More", and closing an edit leaves focus on a button in sight.
test("a person's rarer actions are under More on their row", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, [{ id: 2, name: "Bea Member", role: "member" }]);
  await page.goto("/#/birthday-party/admin");
  const row = page.getByRole("table").getByRole("row", { name: /Bea Member/ });
  await expect(row.getByRole("button", { name: "Change role of Bea Member" })).toBeVisible();
  for (const name of ["Rename Bea Member", "Change the address of Bea Member", "Make admin Bea Member", "Remove Bea Member"])
    await expect(page.getByRole("button", { name })).toBeHidden();
  await more(page, "Bea Member");
  await page.getByRole("button", { name: "Rename Bea Member" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Rename Bea Member" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Rename Bea Member" })).toBeVisible();
});

test("people who cannot sign in are named where the answer reports them", async ({ page }) => {
  await signIn(page, admin);
  await page.route(/\/api\/members(\?|$)/, (route) =>
    route.fulfill({
      json:
        route.request().method() === "GET"
          ? {
              people: [{ id: 7, name: "Bea Member", role: "member", admin: false }],
              drift: { since: "2026-11-20T12:00:00.000Z", step: "tidy" },
            }
          : route.request().postDataJSON().action === "unmatched"
            ? { unmatched: [{ id: 7, name: "Bea Member" }] }
            : { ok: true, signIn: { tidied: 0, held: 0, missing: 1 } },
    }),
  );
  await page.goto("/#/birthday-party/admin");
  await page.locator(".notice").getByRole("button", { name: "Check sign-in list" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Bea Member cannot sign in: add their address again." })).toBeVisible();
});

test("an export cancelled once by another write is run again by itself", async ({ page }) => {
  await signIn(page, admin);
  await mockExport(page);
  let refused = false;
  await page.route("**/api/admin/export/page", (route) => {
    if (refused) return route.fallback();
    refused = true;
    return route.fulfill({ status: 409, json: { error: "backup-version-changed" } });
  });
  await page.goto("/#/birthday-party/admin");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup (.json.gz)" }).click();
  await download;
  await expect(page.getByRole("alert")).toHaveCount(0);
});

const logged = (n: number) => ({ uid: `u${n}`, at: "2026-12-05T10:00:00Z", actor: "Ruth Root", action: "reveal", target: `Person ${n}` });
const LOG = "Changes to people, settings and sets";

test("the Admin log reads a page at a time, keeps the keyboard's place, and says when it cannot be read", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  let failing = true;
  await page.route(/\/api\/admin\/log/, (route) => {
    if (failing) return route.fulfill({ status: 503, json: { error: "unavailable" } });
    const older = new URL(route.request().url()).searchParams.get("before") === "u1";
    return route.fulfill({ json: older ? { rows: [logged(2)], more: false } : { rows: [logged(1)], more: true } });
  });
  await page.goto("/#/birthday-party/admin");
  const log = page.locator("details", { has: page.getByText(LOG) });
  await page.getByText(LOG).click();
  await expect(log.getByRole("alert")).toContainText("could not be read");
  failing = false;
  await log.getByRole("button", { name: "Try again" }).click();
  await expect(log.locator("tbody tr", { hasText: "Person 1" })).toBeFocused();
  await log.getByRole("button", { name: "Show earlier" }).press("Enter");
  await expect(log.locator("tbody tr", { hasText: "Person 2" })).toBeFocused();
  await expect(log.locator("tbody tr")).toHaveCount(2);
  await expect(log.getByRole("button", { name: "Show earlier" })).toHaveCount(0);
});

test("the Admin log starts again at the newest rows when the one it read back from has been swept", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  let swept = false;
  await page.route(/\/api\/admin\/log/, (route) => {
    if (new URL(route.request().url()).searchParams.get("before") === null)
      return route.fulfill({ json: swept ? { rows: [logged(3)], more: false } : { rows: [logged(1)], more: true } });
    swept = true;
    return route.fulfill({ status: 400, json: { error: "bad-request" } });
  });
  await page.goto("/#/birthday-party/admin");
  const log = page.locator("details", { has: page.getByText(LOG) });
  await page.getByText(LOG).click();
  await log.getByRole("button", { name: "Show earlier" }).press("Enter");
  await expect(log.locator("tbody tr", { hasText: "Person 3" })).toBeFocused();
  await expect(log.locator("tbody tr")).toHaveCount(1);
});

test("the Admin log keeps the keyboard's place when nothing earlier is left to show", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  await page.route(/\/api\/admin\/log/, (route) => {
    const older = new URL(route.request().url()).searchParams.has("before");
    return route.fulfill({ json: older ? { rows: [], more: false } : { rows: [logged(1)], more: true } });
  });
  await page.goto("/#/birthday-party/admin");
  const log = page.locator("details", { has: page.getByText(LOG) });
  await page.getByText(LOG).click();
  await log.getByRole("button", { name: "Show earlier" }).press("Enter");
  await expect(log.locator("tbody tr", { hasText: "Person 1" })).toBeFocused();
  await expect(log.getByRole("button", { name: "Show earlier" })).toHaveCount(0);
});

test("the Admin log keeps the keyboard's place when reading again fails or is refused", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  let status = 503;
  await page.route(/\/api\/admin\/log/, (route) => route.fulfill({ status, json: { error: "unavailable" } }));
  await page.goto("/#/birthday-party/admin");
  const log = page.locator("details", { has: page.getByText(LOG) });
  await page.getByText(LOG).click();
  const again = log.getByRole("button", { name: "Try again" });
  await again.press("Enter");
  await expect(log.getByRole("alert")).toContainText("could not be read");
  await expect(again).toBeFocused();
  status = 403;
  await again.press("Enter");
  await expect(log.getByRole("alert")).toContainText("no longer an admin");
  await expect(log.getByRole("alert")).toBeFocused();
  await expect(log.getByRole("button")).toHaveCount(0);
});

test("the Admin log that is empty when read again takes the focus to the line saying so", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  let failing = true;
  await page.route(/\/api\/admin\/log/, (route) =>
    route.fulfill(failing ? { status: 503, json: { error: "unavailable" } } : { json: { rows: [], more: false } }),
  );
  await page.goto("/#/birthday-party/admin");
  const log = page.locator("details", { has: page.getByText(LOG) });
  await page.getByText(LOG).click();
  await expect(log.getByRole("alert")).toContainText("could not be read");
  failing = false;
  await log.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(log.getByText("Nothing is logged.")).toBeFocused();
});

test("the Admin log takes its rows off the page for someone no longer an admin", async ({ page }) => {
  await signIn(page, admin);
  await mockRoster(page, []);
  let refused = false;
  await page.route(/\/api\/admin\/log/, (route) =>
    route.fulfill(refused ? { status: 403, json: { error: "forbidden" } } : { json: { rows: [logged(1)], more: false } }),
  );
  await page.goto("/#/birthday-party/admin");
  const log = page.locator("details", { has: page.getByText(LOG) });
  await page.getByText(LOG).click();
  await expect(log.locator("tbody tr")).toHaveCount(1);
  await page.getByText(LOG).click(); // closed
  refused = true;
  await page.getByText(LOG).click();
  await expect(log.getByRole("alert")).toContainText("no longer an admin");
  await expect(log.locator("tbody tr")).toHaveCount(0);
});
