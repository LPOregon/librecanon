// The real Worker and a real local D1 (see playwright.backend.config.ts): sign-in, a set imported and seeded, a comment, a proposal, a
// decision, and a backup round trip. Access is a stub that signs tokens; everything behind it is the code that deploys.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { ADMIN_EMAIL, KEY, STATE } from "./constants.mjs";

test.describe.configure({ mode: "serial" });

const MEMBER_EMAIL = "member@e2e.example";
const root = resolve(import.meta.dirname, "../../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

const fingerprint = (email: string) => createHmac("sha256", KEY).update(email.trim().toLowerCase()).digest("hex");
/** The roster is changed in D1 directly: changing it through the Worker needs the Access policy token, which a local run does not have. */
const sql = (command: string) => void execFileSync("npx", ["wrangler", "d1", "execute", "librecanon", "--local", "--persist-to", STATE, "--command", command], { stdio: "pipe" });

const tokenFor = async (request: APIRequestContext, email: string) => (await (await request.get(`http://127.0.0.1:8791/token?email=${encodeURIComponent(email)}`)).text()).trim();

/** Every request the page makes carries this person's Access token, as it would behind Access. */
async function as(page: Page, email: string) {
  await page.context().setExtraHTTPHeaders({ "cf-access-jwt-assertion": await tokenFor(page.request, email) });
}

async function post(request: APIRequestContext, email: string, path: string, data: Record<string, unknown>) {
  return request.post(path, { data, headers: { "cf-access-jwt-assertion": await tokenFor(request, email), origin: "http://127.0.0.1:8788" } });
}

test("a person who is not on the list is refused by the Worker, not by the page", async ({ request }) => {
  const token = await tokenFor(request, "stranger@e2e.example");
  const session = await request.get("/api/session", { headers: { "cf-access-jwt-assertion": token } });
  expect(session.status()).toBe(403);
  expect((await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": token } })).status()).toBe(403);
  expect((await request.get("/api/session")).status()).toBe(401);
  expect((await request.get("/api/session", { headers: { "cf-access-jwt-assertion": "forged.token.here" } })).status()).toBe(401);
});

test("an admin on an empty instance imports the first set from the app", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "No body of rules yet" })).toBeVisible();
  await page.getByRole("link", { name: "Import a body of rules" }).click();
  await page.locator('input[type="file"][multiple]').setInputFiles([resolve(root, "texts/lpo/config.yml"), resolve(root, "texts/lpo/bylaws.md")]);
  await page.getByRole("button", { name: "Check and import" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Set imported." })).toBeVisible();
  await page.goto("/#/");
  await expect(page.getByRole("link", { name: /Libertarian Party of Oregon/ })).toBeVisible();
});

test("an admin imports a set and seeds it, and the app shows its proposals", async ({ page, request }) => {
  const config = read("texts/lpo/config.yml");
  const files = { "bylaws.md": read("texts/lpo/bylaws.md") };
  const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files });
  expect(imported.status(), await imported.text()).toBe(201);
  const seeded = await post(request, ADMIN_EMAIL, "/api/admin/seed", { seed: read("seed/lpo-2027.yml") });
  expect(seeded.status(), await seeded.text()).toBe(201);
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/lpo");
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /signed in as e2e admin/i })).toBeVisible();
  await expect(page.locator(".rows > li").first()).toBeVisible();
});

test("changing the committee's list says plainly when the instance has no Access policy settings", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/lpo/admin");
  await page.getByLabel("Email").fill(MEMBER_EMAIL);
  await page.getByLabel("Name", { exact: true }).fill("E2E Member");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("alert")).toContainText("CF_ACCESS_TOKEN");
  // Nothing was written: the person is still not on the list.
  const session = await page.request.get("/api/session", { headers: { "cf-access-jwt-assertion": await tokenFor(page.request, MEMBER_EMAIL) } });
  expect(session.status()).toBe(403);
});

test("an admin edits the committee settings in the form: the Worker validates and stores them, and a cleared convention stays cleared", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/lpo/admin");
  await page.getByLabel("Convention name").fill("Spring Convention");
  await page.getByLabel("Convention date").fill("2027-04-17");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByRole("status")).toContainText("Committee settings saved.");
  await page.reload();
  await expect(page.getByLabel("Convention date")).toHaveValue("2027-04-17");
  // A rule needs the bylaws or authority it comes from: the Worker's validator says so, and nothing is stored.
  await page.getByRole("group", { name: "Committee quorum" }).getByLabel("Rule").fill("A majority");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByText(/quorum\.basis is required/)).toBeVisible();
  await page.getByRole("group", { name: "Committee quorum" }).getByLabel("Rule", { exact: true }).fill("");
  await page.getByLabel("Convention name").fill("");
  await page.getByLabel("Convention date").fill("");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByRole("status")).toContainText("Committee settings saved.");
  await page.reload();
  await expect(page.getByLabel("Convention date")).toHaveValue("");
});

test("the roster, seeded in D1, is what the Worker reads at sign-in", async ({ request }) => {
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(MEMBER_EMAIL)}', 'E2E Member', 0, '2026-11-18T00:00:00Z')`);
  sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(MEMBER_EMAIL)}', 'lpo', 'member'), ('${fingerprint(ADMIN_EMAIL)}', 'lpo', 'chair')`);
  const session = await request.get("/api/session", { headers: { "cf-access-jwt-assertion": await tokenFor(request, MEMBER_EMAIL) } });
  expect(await session.json()).toEqual({ name: "E2E Member", admin: false, roles: { lpo: "member" } });
  const admin = await request.get("/api/session", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } });
  expect(await admin.json()).toEqual({ name: "E2E Admin", admin: true, roles: { lpo: "chair" } });
});

test("a member's comment is kept by the Worker and is there after a reload", async ({ page }) => {
  await as(page, MEMBER_EMAIL);
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill("A comment that reaches D1.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.locator("article.comment", { hasText: "A comment that reaches D1." })).toBeVisible();
  await page.reload();
  await expect(page.locator("article.comment", { hasText: "A comment that reaches D1." })).toBeVisible();
  await expect(page.locator("article.comment .name", { hasText: "E2E Member" })).toBeVisible();
});

test("a member's amendment is allocated an id by the Worker, and the page goes to it", async ({ page }) => {
  await as(page, MEMBER_EMAIL);
  await page.goto("/#/lpo/p/1");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: /^Amend #1/ });
  await dialog.getByLabel("Your wording").fill("Reworded by the backend test.");
  await dialog.getByLabel("Title").fill("A backend amendment");
  await dialog.getByLabel("Justification").fill("Proves the whole path.");
  await dialog.getByRole("button", { name: /^Amend #1/ }).click();
  await expect(page).toHaveURL(/#\/lpo\/p\/1\.a1$/);
  await expect(page.getByRole("heading", { level: 1, name: "A backend amendment" })).toBeVisible();
  await expect(page.getByRole("main").getByText("E2E Member").first()).toBeVisible();
});

test("a member edits their own amendment, which has no blanks, and the Worker accepts it", async ({ page }) => {
  await as(page, MEMBER_EMAIL);
  await page.goto("/#/lpo/p/1.a1");
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Edit #1.a1" });
  await dialog.getByLabel("Your wording").fill("Edited through the real Worker.");
  await dialog.getByLabel("Justification").fill("Proves edit end to end.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("main").getByText(/^Edited through the real Worker\./)).toBeVisible();
});

test("a fixture left in dist/data is never served by the Worker", async ({ request }) => {
  expect((await request.get("/data/snapshot.json")).status()).toBe(404);
});

test("an alternate or an outsider cannot write, whatever the page shows", async ({ request }) => {
  const stranger = await post(request, "stranger@e2e.example", "/api/comment", { set: "lpo", number: 1, body: "no" });
  expect(stranger.status()).toBe(403);
  const asMember = await post(request, MEMBER_EMAIL, "/api/admin/seed", { seed: "set: lpo\nproposals: []\n" });
  expect(asMember.status()).toBe(403);
});

test("the chair records a decision, bound to the revision on screen", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/lpo/p/1.a1");
  await page.getByRole("button", { name: "Record the committee's decision", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Record the committee's decision" });
  await dialog.getByLabel("Status").selectOption("adopted");
  await dialog.getByLabel(/^Note \(optional\)/).fill("Carried in the backend test.");
  // A bare outcome is not a decision: the sheet wants how it was decided (the Worker's own refusal is in status.test.ts).
  await expect(dialog.getByRole("button", { name: "Record decision" })).toBeDisabled();
  await dialog.getByLabel(/^Yes\b/).fill("3");
  await dialog.getByLabel(/^No\b/).fill("1");
  await dialog.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("status")).toContainText("Decision recorded.");
  await expect(page.locator(".timeline")).toContainText("Adopted");
  await expect(page.locator(".timeline")).toContainText("3 yes, 1 no, 0 abstaining");
  // It is locked now: wording cannot change.
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("the chair reconsiders a decision, and the Worker puts it back under consideration, not to draft (RONR 37:7)", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/lpo/p/1.a1");
  await page.getByRole("button", { name: "Reconsider", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Reconsider #1.a1?" });
  await dialog.getByLabel("Note").fill("Motion to reconsider carried.");
  await dialog.getByRole("button", { name: "Reconsider", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Reconsidered.");
  await expect(page.getByRole("region", { name: "Stage and decision" })).toContainText("Under consideration");
  await expect(page.getByRole("button", { name: "Reconsider", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("a roll call is checked by the Worker against the real roster, and shows in the history", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/lpo/p/1.a1");
  await page.getByRole("button", { name: "Record the committee's decision", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Record the committee's decision" });
  await dialog.getByLabel("Status").selectOption("adopted");
  await dialog.getByText("Roll call", { exact: true }).click();
  await dialog.getByLabel("E2E Member").selectOption("yes");
  await dialog.getByLabel("E2E Admin").selectOption("no");
  await expect(dialog).toContainText("Counted from the roll: 1 yes, 1 no, 0 abstaining.");
  await dialog.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("status")).toContainText("Decision recorded.");
  await expect(page.getByRole("region", { name: "Stage and decision" })).toContainText("Adopted 1–1–0");
  await page.locator(".timeline summary", { hasText: "Roll call" }).last().click();
  await expect(page.locator(".timeline")).toContainText("E2E Member: yes");
});

test("an earlier decision still opens the wording it bound after a reconsideration and a later edit", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/lpo/p/1.a1");
  await page.getByRole("button", { name: "Reconsider", exact: true }).click();
  await page.getByRole("dialog", { name: "Reconsider #1.a1?" }).getByLabel("Note").fill("Reopened to reword.");
  await page.getByRole("dialog", { name: "Reconsider #1.a1?" }).getByRole("button", { name: "Reconsider", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Reconsidered.");
  // Reconsidered is not a draft: the committee's permission releases it (RONR 33:13).
  await page.getByRole("button", { name: "Return to drafting", exact: true }).click();
  const release = page.getByRole("dialog", { name: "Return #1.a1 to drafting?" });
  await release.getByLabel("Committee's permission").fill("Consent of the committee");
  await release.getByRole("button", { name: "Return to drafting", exact: true }).click();
  await expect(page.getByRole("region", { name: "Stage and decision" })).toContainText("Draft: the author may still revise");
  // A hash-only navigation keeps the page, and with it the session: reload to become someone else.
  await as(page, MEMBER_EMAIL);
  await page.reload();
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const editor = page.getByRole("dialog", { name: "Edit #1.a1" });
  await editor.getByLabel("Your wording").fill("Edited after the decision.");
  await editor.getByLabel("Justification").fill("Reworded after reconsideration.");
  await editor.getByRole("button", { name: "Save edit" }).click();
  await expect(editor).toBeHidden();
  await as(page, ADMIN_EMAIL);
  await page.reload();
  await expect(page.getByRole("main")).toContainText("decision.");
  await page.locator(".timeline").getByRole("button", { name: /^View (wording decided|decided wording)/ }).first().click();
  const wording = page.getByRole("dialog", { name: /^Wording decided/ });
  // The redline interleaves words with the base line, so the two wordings are told apart by words only one of them has.
  await expect(wording).toContainText("through");
  await expect(wording).toContainText("Worker.");
  await expect(wording).not.toContainText("decision.");
});

test("a decision without objection is recorded by the Worker with no count", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/lpo/p/2");
  await page.getByRole("button", { name: "Record the committee's decision", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Record the committee's decision" });
  await dialog.getByText("Without objection", { exact: true }).click();
  await dialog.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("status")).toContainText("Decision recorded.");
  await expect(page.getByRole("region", { name: "Stage and decision" })).toContainText("without objection");
});

test("a member declares a minority report, the chair signs it with a note, and the declarer withdraws it once alone, against the real Worker", async ({ page }) => {
  await as(page, MEMBER_EMAIL);
  await page.goto("/#/lpo/p/3");
  await page.getByRole("button", { name: "Declare as minority report", exact: true }).click();
  const declare = page.getByRole("dialog", { name: "Declare #3 a minority report" });
  await expect(declare.getByLabel("The committee's decision on").locator("option")).toHaveText([/^#2 /]); // the one decided top-level proposal
  await declare.getByRole("button", { name: "Declare", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Declared the minority report for #2.");
  await expect(page.locator(".head")).toContainText("Minority report on #2");
  await expect(page.getByRole("region", { name: "Signers" })).toContainText("E2E Member");
  // A hash-only navigation keeps the page, and with it the session: reload to become someone else.
  await as(page, ADMIN_EMAIL);
  await page.reload();
  await page.getByRole("button", { name: "Sign", exact: true }).click();
  const sign = page.getByRole("dialog", { name: "Sign the minority report on #2" });
  await sign.getByLabel(/What you do not agree with/).fill("Except the effective date");
  await sign.getByRole("button", { name: "Sign", exact: true }).click();
  await expect(page.getByRole("region", { name: "Signers" })).toContainText("Does not agree with: Except the effective date");
  await expect(page.getByRole("button", { name: "Withdraw the declaration" })).toHaveCount(0); // the chair has no say over it
  await as(page, MEMBER_EMAIL);
  await page.reload();
  await expect(page.getByRole("button", { name: "Withdraw the declaration" })).toHaveCount(0); // someone else has signed
  await as(page, ADMIN_EMAIL);
  await page.reload();
  await page.getByRole("button", { name: "Withdraw my signature", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Signature withdrawn.");
  await as(page, MEMBER_EMAIL);
  await page.reload();
  await page.getByRole("button", { name: "Withdraw the declaration", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Declaration withdrawn.");
  await expect(page.locator(".head")).not.toContainText("Minority report on");
  await page.goto("/#/lpo/p/2");
  await expect(page.locator(".head")).not.toContainText("minority report has been filed");
});

test("a backup exported by the admin restores the whole record", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/lpo/admin");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup (.json)" }).click();
  const file = await (await download).path();
  const archive = JSON.parse(readFileSync(file!, "utf8"));
  expect(JSON.stringify(archive)).not.toContain("@e2e.example");
  await page.getByLabel("Restore from a backup").setInputFiles(file!);
  await page.getByLabel(/replaces the whole instance/).check();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Restored.");
  await page.goto("/#/lpo/p/1.a1");
  await expect(page.getByRole("heading", { level: 1, name: "A backend amendment" })).toBeVisible();
  await expect(page.locator(".timeline")).toContainText("Adopted");
});

test("a chair renames and re-roles a person from the roster without typing an email; a member cannot read the roster", async ({ page, request }) => {
  const CHAIR_EMAIL = "chair@e2e.example";
  const RAVI = "ravi@e2e.example";
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(CHAIR_EMAIL)}', 'Cleo Chair', 0, '2026-11-19T00:00:00Z'), ('${fingerprint(RAVI)}', 'Ravi Roster', 0, '2026-11-19T00:00:00Z')`);
  sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(CHAIR_EMAIL)}', 'lpo', 'chair'), ('${fingerprint(RAVI)}', 'lpo', 'member')`);

  // The roster is the chair's (or an admin's): a member is refused by the Worker, and nothing in it is an address or a fingerprint.
  const asMember = await request.get("/api/members?set=lpo", { headers: { "cf-access-jwt-assertion": await tokenFor(request, MEMBER_EMAIL) } });
  expect(asMember.status()).toBe(403);
  const asChair = await request.get("/api/members?set=lpo", { headers: { "cf-access-jwt-assertion": await tokenFor(request, CHAIR_EMAIL) } });
  expect(asChair.status()).toBe(200);
  const text = await asChair.text();
  for (const secret of [RAVI, CHAIR_EMAIL, fingerprint(RAVI), fingerprint(CHAIR_EMAIL)]) expect(text).not.toContain(secret);

  await as(page, CHAIR_EMAIL);
  await page.goto("/#/lpo/admin");
  await page.getByRole("button", { name: /signed in as cleo chair/i }).click();
  await expect(page.locator("#person-menu")).toContainText("Cleo Chair");
  await expect(page.locator("#person-menu")).toContainText(/Chair in .+\./);
  await expect(page.locator("#person-menu")).toContainText("Runs the committee");
  await page.keyboard.press("Escape");
  const row = (name: string) => page.getByRole("table").getByRole("row", { name: new RegExp(name) });
  await expect(row("Ravi Roster")).toContainText("Member");
  await page.getByRole("button", { name: "Rename Ravi Roster" }).click();
  await page.getByLabel("New name").fill("Ravi Renamed");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Renamed.");
  await expect(row("Ravi Renamed")).toBeVisible();
  await page.getByRole("button", { name: "Change role of Ravi Renamed" }).click();
  await page.getByLabel("Role for Ravi Renamed").selectOption("alternate");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Role changed.");
  await page.reload();
  await expect(row("Ravi Renamed")).toContainText("Alternate");
  await expect(page.getByLabel("Email")).toHaveValue("");

  // Removing the last role takes the address off the sign-in list, which this local run cannot reach: said plainly, and nothing was removed.
  await page.getByRole("button", { name: "Remove Ravi Renamed" }).click();
  await page.getByRole("dialog", { name: "Remove Ravi Renamed?" }).getByRole("button", { name: "Remove from this set" }).click();
  await expect(page.getByRole("alert")).toContainText("not set up on this instance");
  await page.reload();
  await expect(row("Ravi Renamed")).toBeVisible();
});
