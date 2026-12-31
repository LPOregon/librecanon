import { expect, test, type Page } from "@playwright/test";
import { BACKUP_TABLES } from "../core/backupFile";
import { birthdayParty, mockWrites, patch, proposal, signIn } from "./helpers";

// Admin (SPEC §15, §19): the run after "Adopted text changed", forms that follow the record, and what a set's files hold before they are sent.
const admin = { name: "Ruth Root", admin: true, roles: {} };
const DOC = "The Birthday Party Bylaws";

async function mockExport(page: Page) {
  await page.route("**/api/admin/export/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/start"))
      return route.fulfill({
        json: {
          version: 0,
          exportedAt: "2026-12-05T00:00:00Z",
          instanceSettings: { visibility: "private", data_version: 0 },
          tables: BACKUP_TABLES,
        },
      });
    return route.fulfill({ json: path.endsWith("/end") ? { done: true } : { rows: [], next: null } });
  });
}

test("a text adopted during the year brings the proposals onto it at once, without a press", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page, [
    { path: "/api/admin/import-document", json: { ok: true, set: "birthday-party", doc: "bylaws", changed: true, dataVersion: 2 } },
  ]);
  await mockExport(page);
  const done = (path: string) => sent.some((s) => s.path === path);
  await patch(page, (json) => {
    const two = proposal(json, "2");
    if (done("/api/admin/import-document") && !done(`/api/proposal/${two.number}/rebase`))
      two.behind = { onto: "adopted", result: "rebased" };
  });
  await page.goto("/#/birthday-party/admin");
  const section = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Adopted text changed" }) })
    .last();
  await section.getByRole("button", { name: "Import changed text…" }).click();
  const download = page.waitForEvent("download");
  await section.getByRole("button", { name: "Download a backup" }).click();
  await download;
  await section.getByLabel(`Published text, ${DOC}`).fill("ARTICLE I – NAME\nThe chair shall preside.\n");
  await section.getByLabel(`Adopted (when and by whom), ${DOC}`).fill("2026-12-12 (Special meeting)");
  await section.getByLabel("I checked the difference; import this text.").check();
  await section.getByRole("button", { name: `Import ${DOC}` }).click();
  await expect(section.getByRole("heading", { name: `Proposals after the import of ${DOC}` })).toBeVisible();
  await expect(section.getByRole("listitem").filter({ hasText: /#2.*Updated/ })).toBeVisible();
  expect(sent.map((s) => s.path)).toEqual(["/api/admin/import-document", expect.stringMatching(/^\/api\/proposal\/\d+\/rebase$/)]);
  await expect(section.getByRole("button", { name: `Import ${DOC}` })).toBeVisible();
});

test("committee settings follow a closed year while nobody has typed in them, and keep what was typed", async ({ page }) => {
  await signIn(page, admin);
  let cycle = "2027";
  await patch(page, (json) => {
    birthdayParty(json).config.cycle = cycle;
  });
  await mockWrites(page);
  await page.goto("/#/birthday-party/admin");
  const field = page.getByLabel("Cycle", { exact: true });
  await expect(field).toHaveValue("2027");
  cycle = "2028";
  const check = page.getByRole("button", { name: "Check sign-in list" });
  await check.click();
  await expect(field).toHaveValue("2028");
  await field.fill("2028 and on");
  cycle = "2029";
  const read = page.waitForResponse("**/data/snapshot.json");
  await check.click();
  await read;
  await expect(check).toBeEnabled();
  await expect(field).toHaveValue("2028 and on");
});

test("instance settings say what they were filled from, and what opening a private site shows", async ({ page }) => {
  await signIn(page, admin);
  await patch(page, (json) => {
    json.visibility = "private";
  });
  const sent = await mockWrites(page);
  await page.goto("/#/admin");
  await page.getByRole("radio", { name: "Redacted" }).check();
  await page
    .getByLabel(/Everything already written here becomes readable by anyone: proposals, comments on them, decision notes\./)
    .check();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toContainText("Settings saved.");
  expect(sent[0]!.body).toMatchObject({ visibility: "redacted", confirmOpen: true, shown: { visibility: "private" } });
});

test("a set's files show their headings before they are sent, and its id is read as YAML", async ({ page }) => {
  await signIn(page, admin);
  const sent = await mockWrites(page);
  await page.goto("/#/admin");
  const choose = (text: string) =>
    page.getByLabel("Files").setInputFiles([
      { name: "config.yml", mimeType: "text/yaml", buffer: Buffer.from('"id": birthday-party\nv: 2\n') },
      { name: "rules.txt", mimeType: "text/plain", buffer: Buffer.from(text) },
    ]);
  await choose("1.1 Plots\n\nEach plot has a number.\n");
  await expect(page.getByText(/rules\.txt: no headings, 2 paragraphs\./)).toBeVisible();
  await choose("# Rules\n\n## 1. Plots\n\nEach plot has a number.\n");
  await expect(page.getByText("rules.txt: 2 headings, 1 paragraph")).toBeVisible();
  await page.getByRole("button", { name: "Check and import" }).click();
  expect(sent).toHaveLength(0);
  await page.getByRole("button", { name: "Replace birthday-party and import" }).click();
  await expect(page.getByRole("status")).toContainText("Set imported.");
});
