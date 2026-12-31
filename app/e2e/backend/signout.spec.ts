// Not-on-list banner and Sign out against the real Worker behind the stub Access (SPEC §8 Sign-in; §20): an unlisted address is told so
// and can leave; a listed person who signs out loses their unsent wording. Independent of backend.spec.ts: it imports its own small set.
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { ADMIN_EMAIL, KEY, STATE } from "./constants.mjs";

const fingerprint = (email: string) => createHmac("sha256", KEY).update(email.trim().toLowerCase()).digest("hex");
/** The roster is changed in D1 directly: changing it through the Worker needs the Access policy token, which a local run does not have. */
const sql = (command: string) =>
  void execFileSync("npx", ["wrangler", "d1", "execute", "librecanon", "--local", "--persist-to", STATE, "--command", command], {
    stdio: "pipe",
  });

const tokenFor = async (request: APIRequestContext, email: string) =>
  (await (await request.get(`http://127.0.0.1:8791/token?email=${encodeURIComponent(email)}`)).text()).trim();
const as = async (page: Page, email: string) =>
  page.context().setExtraHTTPHeaders({ "cf-access-jwt-assertion": await tokenFor(page.request, email) });

const CONFIG = `v: 2
id: signout
name: Sign-out committee
short: signout
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template: []
`;

test.beforeAll(async ({ request }) => {
  // backend.spec.ts, which runs first, leaves the site open; what these tests read is the private site.
  sql("UPDATE instance_settings SET visibility = 'private', data_version = data_version + 1 WHERE id = 1");
  const res = await request.post("/api/admin/import-set", {
    data: { config: CONFIG, files: { "bylaws.md": "# Bylaws\n\nOne.\n" } },
    headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL), origin: "http://127.0.0.1:8788" },
  });
  expect(res.status(), await res.text()).toBe(201);
});

test("an address Access let in but the roster does not hold sees the banner and can sign out", async ({ page }) => {
  await as(page, "stranger@e2e.example");
  await page.goto("/");
  await expect(page.getByRole("main")).toContainText("is not on this site’s list");
  await expect(page.getByText("Couldn’t read the record")).toHaveCount(0);
  const logout = page.waitForRequest((r) => new URL(r.url()).pathname === "/cdn-cgi/access/logout");
  await page.getByRole("button", { name: "Sign out" }).click();
  await logout;
});

test("a listed person who signs out loses their unsent wording, after one warning, and reaches Access's logout", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/signout");
  await expect(page.getByRole("button", { name: /signed in as e2e admin/i })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: /signed in as e2e admin/i }).click();
  await expect(page.locator("#person-menu")).toContainText("E2E Admin · Admin"); // the name, with the admin flag named apart from the set role
  await expect(page.locator("#person-menu")).toContainText("No role in Sign-out committee.");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    localStorage.setItem("librecanon/draft/signout/bylaws/adopted/new/3-4/abc", "my words");
    localStorage.setItem("librecanon/theme", "dark");
  });
  const sibling = await page.context().newPage();
  await sibling.goto("/#/signout");
  await expect(sibling.getByRole("button", { name: /signed in as e2e admin/i })).toBeVisible();
  await sibling.evaluate(() => sessionStorage.setItem("librecanon:suggestion-drafts", '{"draft":{}}'));

  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.message());
    void d.accept();
  });
  await page.getByRole("button", { name: /signed in as e2e admin/i }).click();
  const logout = page.waitForRequest((r) => new URL(r.url()).pathname === "/cdn-cgi/access/logout");
  await page.getByRole("button", { name: "Sign out" }).click();
  await logout;
  expect(asked).toEqual(["Signing out discards your unsaved wording."]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")))).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("librecanon/theme"))).toBe("dark");
  await expect(sibling.getByRole("button", { name: /signed in as e2e admin/i })).toHaveCount(0);
  expect(await sibling.evaluate(() => sessionStorage.getItem("librecanon:suggestion-drafts"))).toBeNull();
  await sibling.close();
});

test("a listed person on a screen with no ruleset (the picker, an unknown route) can still sign out", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/nowhere"); // a one-set instance skips the picker; an unknown route has no ruleset either
  await expect(page.getByRole("button", { name: /signed in as/i })).toHaveCount(0); // no person menu here: Theme is the only menu
  await page.getByRole("button", { name: "Theme" }).click();
  await expect(page.locator("#theme-menu")).toContainText("E2E Admin · Admin");
  await expect(page.locator("#theme-menu")).not.toContainText("No role");
  const logout = page.waitForRequest((r) => new URL(r.url()).pathname === "/cdn-cgi/access/logout");
  await page.getByRole("button", { name: "Sign out" }).click();
  await logout;
});

test("a removed member is told once, can copy their unsent wording, and nobody else sees it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const gone = "gone@e2e.example";
  sql(
    `INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(gone)}', 'Gone Person', 0, '2026-12-27T00:00:00Z'); INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(gone)}', 'signout', 'member')`,
  );
  await as(page, gone);
  await page.goto("/#/signout/text");
  await page.locator(".doc p[data-para]", { hasText: "One." }).click();
  await page.getByRole("textbox", { name: "Wording of this paragraph" }).fill("One hedgehog.");
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("librecanon/draft/")))).toBe(true);
  sql(
    `DELETE FROM member_roles WHERE fingerprint = '${fingerprint(gone)}'; DELETE FROM members WHERE fingerprint = '${fingerprint(gone)}'`,
  );

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const banner = page.getByRole("main");
  await expect(banner).toContainText("is not on this site’s list");
  await expect(page.getByRole("heading", { name: /cannot read/ })).toHaveCount(0);
  // The open change card offers no Sign in either: the banner is the only word on it.
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);
  await page.reload();
  const unsent = page.getByRole("region", { name: "Unsent wording" });
  await unsent.getByRole("button", { name: /^Copy / }).click();
  await expect(page.locator(".toast")).toHaveText("Wording copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("One hedgehog.");

  await as(page, "other@e2e.example");
  await page.reload();
  await expect(banner).toContainText("is not on this site’s list");
  await expect(unsent).toHaveCount(0);
  await expect(page.getByText("One hedgehog.")).toHaveCount(0);
});
