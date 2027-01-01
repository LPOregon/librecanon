import { gunzipSync } from "node:zlib";
// The real Worker and a real local D1 (see playwright.backend.config.ts): sign-in, a set imported and seeded, a comment, a proposal, a
// decision, and a backup round trip. Access is a stub that signs tokens; everything behind it is the code that deploys.
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { selectSentence, fullEditor, openFullEditor, recordAction, railAction, noteRow } from "../helpers";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { pdfOf } from "../pdf";
import { ADMIN_EMAIL, KEY, STATE } from "./constants.mjs";
import { combineSet } from "../../core/compute";
import { combinedStatus, mergedLines, splitlines, type Segment, type SoftConflict } from "../../core/merge/merge";
import type { SetSnapshot } from "../../core/snapshot";
import { openBackupDownload, restoreBackup } from "../../core/backupTransfer";

test.describe.configure({ mode: "serial" });

const MEMBER_EMAIL = "member@e2e.example";
const root = resolve(import.meta.dirname, "../../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

const fingerprint = (email: string) => createHmac("sha256", KEY).update(email.trim().toLowerCase()).digest("hex");
/** The roster is changed in D1 directly: changing it through the Worker needs the Access policy token, which a local run does not have. */
const sql = (command: string) =>
  void execFileSync("npx", ["wrangler", "d1", "execute", "librecanon", "--local", "--persist-to", STATE, "--command", command], {
    stdio: "pipe",
  });

const tokenFor = async (request: APIRequestContext, email: string) =>
  (await (await request.get(`http://127.0.0.1:8791/token?email=${encodeURIComponent(email)}`)).text()).trim();

/** Every request the page makes carries this person's Access token, as it would behind Access. */
async function as(page: Page, email: string) {
  await page.context().setExtraHTTPHeaders({ "cf-access-jwt-assertion": await tokenFor(page.request, email) });
}

async function post(request: APIRequestContext, email: string, path: string, data: Record<string, unknown>) {
  return request.post(path, {
    data,
    headers: { "cf-access-jwt-assertion": await tokenFor(request, email), origin: "http://127.0.0.1:8788" },
  });
}

/** The app's own paged backup, run as `email` against the real Worker. */
const asFetch =
  (request: APIRequestContext, email: string): typeof fetch =>
  async (input, init) => {
    const res = await post(request, email, String(input), JSON.parse(String(init?.body)));
    return new Response(await res.body(), { status: res.status(), headers: res.headers() });
  };
async function exportRecord(request: APIRequestContext, email: string): Promise<Record<string, any>> {
  const download = await openBackupDownload(new AbortController().signal, asFetch(request, email));
  const out: Record<string, any> = {};
  let table = "";
  for await (const item of download.items) {
    if (item.kind === "field") out[item.key] = item.value;
    else if (item.kind === "start") out[(table = item.table)] = [];
    else if (item.kind === "row") out[table].push(item.row);
  }
  await download.verify();
  return out;
}

test("no other site may frame the app: the static shell, its assets and the Worker's answers all say so", async ({ page, request }) => {
  const shell = await request.get("/");
  const script = (await shell.text()).match(/src="\.?(\/assets\/[^"]+\.js)"/)?.[1];
  expect(script).toBeTruthy();
  for (const res of [shell, await request.get(script!), await request.get("/api/snapshot"), await request.get("/data/snapshot.json")]) {
    expect(res.headers()["content-security-policy"]).toBe("frame-ancestors 'none'");
    expect(res.headers()["x-frame-options"]).toBe("DENY");
  }
  expect((await request.get("/_headers")).status()).toBe(404); // the rules file is configuration, not a served file
  // Opened directly, the app still loads.
  await page.goto("/");
  await expect(page.locator("#root")).not.toBeEmpty();
});

test("the worker that reads a PDF does its work with no network: neither this site nor another can be reached from it", async ({
  page,
  browser,
}) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/admin/setup");
  const served = page.waitForResponse(/\/assets\/pdfWorker-[^/]+\.js$/);
  await page
    .getByLabel("Choose a PDF")
    .setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: await pdfOf(browser, "<p>Cake is for all.</p>") });
  const script = await served;
  expect(script.headers()["content-security-policy"]).toContain("default-src 'none'");
  await expect(page.getByLabel("Short name")).toBeVisible();

  const started = page.waitForEvent("worker");
  await page.evaluate((url) => void new Worker(url, { type: "module" }), script.url());
  const reader = await started;
  const reached = (url: string) =>
    reader.evaluate(
      (to) =>
        fetch(to, { mode: "no-cors" }).then(
          () => true,
          () => false,
        ),
      url,
    );
  // The page reaches this site, so the worker's refusal is its policy and not a server that is down.
  expect(await page.evaluate(() => fetch("/api/session").then(() => true))).toBe(true);
  expect(await reached(new URL("/api/session", page.url()).href)).toBe(false);
  expect(await reached("http://127.0.0.1:8791/cdn-cgi/access/certs")).toBe(false);
});

test("a person who is not on the list is refused by the Worker, not by the page", async ({ request }) => {
  const token = await tokenFor(request, "stranger@e2e.example");
  const session = await request.get("/api/session", { headers: { "cf-access-jwt-assertion": token } });
  expect(session.status()).toBe(403);
  expect((await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": token } })).status()).toBe(403);
  expect((await request.get("/api/session")).status()).toBe(401);
  expect((await request.get("/api/session", { headers: { "cf-access-jwt-assertion": "forged.token.here" } })).status()).toBe(401);
});

test("an admin on an empty instance makes a set from a PDF, and its words are the PDF's", async ({ page, browser, request }) => {
  const source = read("texts/birthday-party/bylaws.md").replace(/^---\n[\s\S]*?\n---\n/, "");
  const html = source
    .trim()
    .split(/\n{2,}|(?<=^#.*)\n/m)
    .map((block) => {
      const level = /^(#{1,3}) /.exec(block)?.[1]!.length;
      const words = block.replace(/^#+ /, "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
      return level ? `<h${level}>${words}</h${level}>` : `<p>${words}</p>`;
    })
    .join("\n");
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/");
  await page.getByRole("link", { name: "Set up from a PDF" }).click();
  const buffer = await pdfOf(browser, html, { footer: "The Birthday Party" });
  await page.getByLabel("Choose a PDF").setInputFiles({ name: "bylaws.pdf", mimeType: "application/pdf", buffer });
  await page.getByLabel("Name", { exact: true }).fill("PDF Check");
  await page.getByLabel("Short name").fill("Check");
  await page.getByLabel("Vote to amend").fill("Two-thirds vote at a convention");
  await expect(page.getByLabel("Address")).toHaveValue("pdf-check");
  // Where the lines break depends on this machine's fonts, and so does whether a word is broken.
  for (const word of await page.locator("main .broken .seg").all()) await word.getByRole("button").last().click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/#\/pdf-check\/text/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const headers = { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) };
  const record = await (await request.get("/api/snapshot", { headers })).json();
  const [set] = record.sets;
  expect(set.config.documents).toMatchObject([{ default_rule: { label: "Two-thirds vote at a convention" } }]);
  const words = (text: string) => text.replace(/^#+ /gm, "").split(/\s+/).filter(Boolean);
  expect(words(set.documents[0].base.text)).toEqual(words(source));

  // The same address again is refused, and the set is as it was.
  const again = {
    config: JSON.stringify({ ...set.config, name: "Another" }),
    files: { [set.config.documents[0].file]: "# Another\n" },
    create: true,
  };
  const refused = await post(request, ADMIN_EMAIL, "/api/admin/import-set", again);
  expect([refused.status(), await refused.json()]).toEqual([409, { error: "set-exists" }]);
  // The next test needs the instance empty.
  const gone = await post(request, ADMIN_EMAIL, "/api/admin/delete-set", { set: "pdf-check", expectedDataVersion: record.revision });
  expect(gone.status(), await gone.text()).toBe(201);
});

test("an admin on an empty instance imports the first set from the app", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "No documents yet" })).toBeVisible();
  await page.getByRole("link", { name: "Invite people or import documents" }).click();
  // The instance's list is read without a set.
  await expect(page.getByRole("row", { name: /E2E Admin/ })).toBeVisible();
  await page
    .locator('input[type="file"][multiple]')
    .setInputFiles([resolve(root, "texts/birthday-party/config.yml"), resolve(root, "texts/birthday-party/bylaws.md")]);
  await page.getByRole("button", { name: "Check and import" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Set imported." })).toContainText("Set imported.");
  // One set: the picker has nothing to choose, so `#/` opens its text.
  await page.goto("/#/");
  await expect(page).toHaveURL(/#\/birthday-party\/text$/);
  await expect(page.getByRole("heading", { level: 1, name: "The Birthday Party Bylaws" })).toBeVisible();
});

test("an admin imports a set and seeds it, and the app shows its proposals", async ({ page, request }) => {
  const config = read("texts/birthday-party/config.yml");
  const files = { "bylaws.md": read("texts/birthday-party/bylaws.md") };
  const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files });
  expect(imported.status(), await imported.text()).toBe(201);
  const seeded = await post(request, ADMIN_EMAIL, "/api/admin/seed", { seed: read("seed/birthday-party-2027.yml") });
  expect(seeded.status(), await seeded.text()).toBe(201);
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("heading", { name: "The Birthday Party", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /signed in as e2e admin/i })).toBeVisible();
  await expect(page.locator(".rows > li").first()).toBeVisible();
});

test("changing the committee's list says plainly when the instance has no Access policy settings", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Email").fill(MEMBER_EMAIL);
  await page.getByLabel("Name", { exact: true }).fill("E2E Member");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("alert")).toContainText("CF_ACCESS_TOKEN");
  // Nothing was written: the person is still not on the list.
  const session = await page.request.get("/api/session", {
    headers: { "cf-access-jwt-assertion": await tokenFor(page.request, MEMBER_EMAIL) },
  });
  expect(session.status()).toBe(403);
});

test("an admin edits the committee settings in the form: the Worker validates and stores them, and a cleared convention stays cleared", async ({
  page,
}) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/admin");
  await page.getByLabel("Adopting meeting: name").fill("Spring Convention");
  await page.getByLabel("Adopting meeting: date").fill("2027-04-17");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Committee settings saved." })).toHaveCount(1);
  await page.reload();
  await expect(page.getByLabel("Adopting meeting: date")).toHaveValue("2027-04-17");
  // A rule needs the bylaws or authority it comes from: the Worker's validator says so, and nothing is stored.
  await page.getByRole("group", { name: "Committee quorum" }).getByLabel("Rule").fill("A majority");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByText(/quorum\.basis is required/)).toBeVisible();
  await page.getByRole("group", { name: "Committee quorum" }).getByLabel("Rule", { exact: true }).fill("");
  await page.getByLabel("Adopting meeting: name").fill("");
  await page.getByLabel("Adopting meeting: date").fill("");
  await page.getByRole("button", { name: "Save committee settings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Committee settings saved." })).toHaveCount(1);
  await page.reload();
  await expect(page.getByLabel("Adopting meeting: date")).toHaveValue("");
});

test("the roster, seeded in D1, is what the Worker reads at sign-in", async ({ request }) => {
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(MEMBER_EMAIL)}', 'E2E Member', 0, '2026-11-18T00:00:00Z');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(MEMBER_EMAIL)}', 'birthday-party', 'member'), ('${fingerprint(ADMIN_EMAIL)}', 'birthday-party', 'chair')`);
  const session = await request.get("/api/session", { headers: { "cf-access-jwt-assertion": await tokenFor(request, MEMBER_EMAIL) } });
  expect(await session.json()).toEqual({
    name: "E2E Member",
    admin: false,
    roles: { "birthday-party": "member" },
    activityOwner: createHash("sha256")
      .update("activity:" + fingerprint(MEMBER_EMAIL))
      .digest("hex"),
  });
  const admin = await request.get("/api/session", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } });
  expect(await admin.json()).toEqual({
    name: "E2E Admin",
    admin: true,
    roles: { "birthday-party": "chair" },
    activityOwner: createHash("sha256")
      .update("activity:" + fingerprint(ADMIN_EMAIL))
      .digest("hex"),
  });
});

test("a member's comment is kept by the Worker and is there after a reload", async ({ page }) => {
  await as(page, MEMBER_EMAIL);
  await page.goto("/#/birthday-party/p/1");
  await page.getByLabel("Add a comment").fill("A comment that reaches D1.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.locator("article.comment", { hasText: "A comment that reaches D1." })).toBeVisible();
  await page.reload();
  await expect(page.locator("article.comment", { hasText: "A comment that reaches D1." })).toBeVisible();
  await expect(page.locator("article.comment .name", { hasText: "E2E Member" })).toBeVisible();
});

test("a member's amendment is allocated an id by the Worker, and the page goes to it", async ({ page }) => {
  await as(page, MEMBER_EMAIL);
  await page.goto("/#/birthday-party/p/1");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: /^Amend #1/ });
  await dialog.getByLabel("Your wording").fill("Reworded by the backend test.");
  await dialog.getByLabel("Title").fill("A backend amendment");
  await dialog.getByLabel("Why?").fill("Proves the whole path.");
  await dialog.getByRole("button", { name: /^Amend #1/ }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/1\.a1$/);
  await expect(page.getByRole("heading", { level: 1, name: "A backend amendment" })).toBeVisible();
  await expect(page.getByRole("main").getByText("E2E Member").first()).toBeVisible();
});

test("a member edits their own amendment, which has no blanks, and the Worker accepts it", async ({ page }) => {
  await as(page, MEMBER_EMAIL);
  await page.goto("/#/birthday-party/p/1.a1");
  await (await railAction(page, "Edit")).click();
  const dialog = page.getByRole("dialog", { name: "Edit #1.a1" });
  await dialog.getByLabel("Your wording").fill("Edited through the real Worker.");
  await dialog.getByLabel("Why?").fill("Proves edit end to end.");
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
  const stranger = await post(request, "stranger@e2e.example", "/api/comment", { set: "birthday-party", number: 1, body: "no" });
  expect(stranger.status()).toBe(403);
  const asMember = await post(request, MEMBER_EMAIL, "/api/admin/seed", { seed: "set: birthday-party\nproposals: []\n" });
  expect(asMember.status()).toBe(403);
});

/** The chair's step on a proposal's full record: it opens the vote and records the result there. */
const stepOn = (page: Page, id: string) => page.locator(`[data-step="${id}"]`);

async function openVote(page: Page, id: string) {
  await stepOn(page, id).getByRole("button", { name: "Open the vote", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: `The vote on #${id} is open.` })).toHaveCount(1);
}

test("the chair opens the vote and records a counted result, and both survive a reload", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/p/1.a1");
  await openVote(page, "1.a1");
  const step = stepOn(page, "1.a1");
  await step.getByRole("button", { name: "Rejected", exact: true }).click();
  await step.getByRole("textbox", { name: "Yes" }).fill("1");
  await step.getByRole("textbox", { name: "No", exact: true }).fill("3");
  await step.getByRole("button", { name: "Record count" }).click();
  await expect(page.getByRole("status").filter({ hasText: "#1.a1 recorded as Rejected" })).toHaveCount(1);
  await page.reload();
  await expect(page.locator(".timeline").first()).toContainText("Rejected");
  await expect(page.locator(".timeline").first()).toContainText("1 yes, 3 no, 0 abstain");
  // It is locked now: wording cannot change.
  await expect(page.getByRole("button", { name: "Edit", exact: true, includeHidden: true })).toHaveCount(0);
});

test("reopening puts the vote back, not a draft; closing the vote frees the wording, and the earlier decision still opens the wording it bound", async ({
  page,
}) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/p/1.a1");
  const step = stepOn(page, "1.a1");
  await step.getByRole("button", { name: "Reopen", exact: true }).click();
  await step.getByLabel("Why reopen it?").fill("Motion to reconsider carried.");
  await step.getByRole("button", { name: "Reopen", exact: true }).click();
  const stage = page.getByRole("region", { name: "Stage and decision" });
  await expect(stage).toContainText("Vote open");
  await expect(page.getByRole("button", { name: "Edit", exact: true, includeHidden: true })).toHaveCount(0);
  await step.getByRole("button", { name: "Close the vote", exact: true }).click();
  await step.getByLabel("Why close the vote without a result?").fill("Agreed at the meeting to reword it");
  await step.getByRole("button", { name: "Close the vote", exact: true }).click();
  await expect(stage).toContainText("Open. Its author can still change it.");
  // A hash-only navigation keeps the page, and with it the session: reload to become someone else.
  await as(page, MEMBER_EMAIL);
  await page.reload();
  await (await railAction(page, "Edit")).click();
  const editor = page.getByRole("dialog", { name: "Edit #1.a1" });
  await editor.getByLabel("Your wording").fill("Edited after the decision.");
  await editor.getByLabel("Why?").fill("Reworded after it was reopened.");
  await editor.getByRole("button", { name: "Save edit" }).click();
  await expect(editor).toBeHidden();
  await as(page, ADMIN_EMAIL);
  await page.reload();
  await expect(page.getByRole("main")).toContainText("decision.");
  await page
    .locator(".timeline")
    .getByRole("button", { name: /^View (wording decided|decided wording)/ })
    .first()
    .click();
  const wording = page.getByRole("dialog", { name: /^Wording decided/ });
  // The redline interleaves words with the base line, so the two wordings are told apart by words only one of them has.
  await expect(wording).toContainText("through");
  await expect(wording).toContainText("Worker.");
  await expect(wording).not.toContainText("decision.");
});

test("a decision without objection is recorded by the Worker with no count", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/p/2");
  await openVote(page, "2");
  const step = stepOn(page, "2");
  await step.getByRole("button", { name: "Recommended", exact: true }).click();
  await step.getByRole("button", { name: "Without objection", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "#2 recorded as Recommended, without objection." })).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Stage and decision" })).toContainText("without objection");
});

test("a roll call is checked by the Worker against the real roster, and shows in the history", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Record a placement vote");
  const place = page.getByRole("dialog", { name: "Record a placement vote" });
  await place.getByLabel("Question as put").fill("Remove #2 from the report");
  await place.getByRole("group", { name: "If it carried, the item goes to" }).getByText("Removed from the report", { exact: true }).click();
  await place.getByRole("group", { name: "Result" }).getByText("Did not carry", { exact: true }).click(); // #2 stays recommended for the tests below
  await place.getByRole("group", { name: "How it was decided" }).getByText("Roll call", { exact: true }).click();
  await place.getByLabel("E2E Member").selectOption("yes");
  await place.getByLabel("E2E Admin").selectOption("no");
  await expect(place).toContainText("Counted from the roll: 1 yes, 1 no, 0 abstain.");
  await place.getByRole("button", { name: "Record placement vote" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Placement vote recorded." })).toHaveCount(1);
  const placement = page.getByRole("list", { name: "Placement" });
  await placement.locator("summary", { hasText: "Roll call" }).click();
  await expect(placement).toContainText("E2E Member: yes");
});

test("a member declares a minority report, the chair signs it with a note, and the declarer withdraws it once alone, against the real Worker", async ({
  page,
}) => {
  await as(page, MEMBER_EMAIL);
  await page.goto("/#/birthday-party/p/3");
  await (await railAction(page, "Declare as minority report")).click();
  const declare = page.getByRole("dialog", { name: "Declare #3 a minority report" });
  await declare.getByRole("button", { name: /^Decision answered/ }).click();
  const picker = page.getByRole("dialog", { name: "Decision answered" });
  await expect(picker.getByRole("button", { name: /^#\d+/ })).toHaveText([/^#2 /]);
  await picker.getByRole("button", { name: /^#2 / }).click();
  await declare.getByRole("button", { name: "Declare", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Minority report for #2 declared." })).toContainText(
    "Minority report for #2 declared.",
  );
  await expect(page.locator(".head")).toContainText("Minority report on #2");
  await expect(page.getByRole("region", { name: "Signers" })).toContainText("E2E Member");
  // A hash-only navigation keeps the page, and with it the session: reload to become someone else.
  await as(page, ADMIN_EMAIL);
  await page.reload();
  await page.getByRole("button", { name: "Add my name", exact: true }).click();
  const sign = page.getByRole("dialog", { name: "Add your name to the minority report on #2" });
  await sign.getByLabel(/Anything you want to add, or do not agree with/).fill("Except the effective date");
  await sign.getByRole("button", { name: "Add my name", exact: true }).click();
  await expect(page.getByRole("region", { name: "Signers" })).toContainText("Except the effective date");
  await expect(page.getByRole("button", { name: "Withdraw the declaration", includeHidden: true })).toHaveCount(0); // the chair has no say over it
  await as(page, MEMBER_EMAIL);
  await page.reload();
  await expect(page.getByRole("region", { name: "Signers" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw the declaration", includeHidden: true })).toHaveCount(0); // someone else has signed
  await as(page, ADMIN_EMAIL);
  await page.reload();
  await (await railAction(page, "Take my name off")).click();
  await expect(page.getByRole("status").filter({ hasText: "Your name is taken off." })).toContainText("Your name is taken off.");
  await as(page, MEMBER_EMAIL);
  await page.reload();
  await (await railAction(page, "Withdraw the declaration")).click();
  await expect(page.getByRole("status").filter({ hasText: "Declaration withdrawn." })).toContainText("Declaration withdrawn.");
  await expect(page.locator(".head")).not.toContainText("Minority report on");
  await page.goto("/#/birthday-party/p/2");
  await expect(page.locator(".head")).not.toContainText("minority report has been filed");
});

test("a backup exported by the admin restores the whole record", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/admin");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup (.json.gz)" }).click();
  const file = await (await download).path();
  const archive = JSON.parse(gunzipSync(readFileSync(file!)).toString("utf8"));
  expect(JSON.stringify(archive)).not.toContain("@e2e.example");
  await page.getByLabel("Restore from a backup").setInputFiles(file!);
  await page.getByLabel(/replaces every record here/).check();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored." })).toHaveCount(1);
  await page.goto("/#/birthday-party/p/1.a1");
  await expect(page.getByRole("heading", { level: 1, name: "A backend amendment" })).toBeVisible();
  await expect(page.locator(".timeline").first()).toContainText("Rejected");
});

test("a chair renames and re-roles a person from the roster without typing an email; a member reads only names and roles", async ({
  page,
  request,
}) => {
  const CHAIR_EMAIL = "chair@e2e.example";
  const RAVI = "ravi@e2e.example";
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(CHAIR_EMAIL)}', 'Cleo Chair', 0, '2026-11-19T00:00:00Z'), ('${fingerprint(RAVI)}', 'Ravi Roster', 0, '2026-11-19T00:00:00Z');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(CHAIR_EMAIL)}', 'birthday-party', 'chair'), ('${fingerprint(RAVI)}', 'birthday-party', 'member')`);

  // The full roster is the chair's (or an admin's): a member gets only names and roles, and nothing in either is an address or a fingerprint.
  const asMember = await request.get("/api/members?set=birthday-party", {
    headers: { "cf-access-jwt-assertion": await tokenFor(request, MEMBER_EMAIL) },
  });
  expect(asMember.status()).toBe(200);
  const reduced = (await asMember.json()) as { people: Array<Record<string, unknown>> };
  expect(Object.keys(reduced)).toEqual(["people"]);
  expect(reduced.people).toContainEqual({ name: "Ravi Roster", role: "member" });
  for (const person of reduced.people) expect(Object.keys(person).sort()).toEqual(["name", "role"]);
  for (const secret of [RAVI, CHAIR_EMAIL, fingerprint(RAVI), fingerprint(CHAIR_EMAIL)])
    expect(JSON.stringify(reduced)).not.toContain(secret);
  const asChair = await request.get("/api/members?set=birthday-party", {
    headers: { "cf-access-jwt-assertion": await tokenFor(request, CHAIR_EMAIL) },
  });
  expect(asChair.status()).toBe(200);
  const text = await asChair.text();
  for (const secret of [RAVI, CHAIR_EMAIL, fingerprint(RAVI), fingerprint(CHAIR_EMAIL)]) expect(text).not.toContain(secret);

  await as(page, CHAIR_EMAIL);
  await page.goto("/#/birthday-party/admin");
  await page.getByRole("button", { name: /signed in as cleo chair/i }).click();
  await expect(page.locator("#person-menu")).toContainText("Cleo Chair");
  await expect(page.locator("#person-menu")).toContainText(/Chair in .+\./);
  await page.keyboard.press("Escape");
  const row = (name: string) => page.getByRole("table").getByRole("row", { name: new RegExp(name) });
  await expect(row("Ravi Roster")).toContainText("Member");
  await page.getByLabel("More actions for Ravi Roster").click();
  await page.getByRole("button", { name: "Rename Ravi Roster" }).click();
  await page.getByLabel("New name").fill("Ravi Renamed");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Renamed." })).toHaveCount(1);
  await expect(row("Ravi Renamed")).toBeVisible();
  await page.getByRole("button", { name: "Change role of Ravi Renamed" }).click();
  await page.getByLabel("Role for Ravi Renamed").selectOption("alternate");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Role changed." })).toHaveCount(1);
  await page.reload();
  await expect(row("Ravi Renamed")).toContainText("Alternate");
  await expect(page.getByLabel("Email")).toHaveValue("");

  // Removing the last role takes the address off the sign-in list, which this local run cannot reach: said plainly, and nothing was removed.
  await page.getByLabel("More actions for Ravi Renamed").click();
  await page.getByRole("button", { name: "Remove Ravi Renamed" }).click();
  await page.getByRole("dialog", { name: "Remove Ravi Renamed?" }).getByRole("button", { name: "Remove from this set" }).click();
  await expect(page.getByRole("alert")).toContainText("not set up on this site");
  await page.reload();
  await expect(row("Ravi Renamed")).toBeVisible();
});

test("an admin finds and fixes a mistyped address: reveal shows it, re-address moves the person, the old address stops working", async ({
  request,
}) => {
  const TYPO = "wren.typo@e2e.example";
  const FIXED = "wren@e2e.example";
  const policyUrl = "http://127.0.0.1:8791/policy";
  const {
    result: { include },
  } = await (await request.get(policyUrl)).json();
  await request.put(policyUrl, { data: { include: [...include, { email: { email: TYPO } }] } });
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(TYPO)}', 'Wren Typo', 0, '2026-11-19T00:00:00Z');
    INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(TYPO)}', 'birthday-party', 'member')`);
  const headers = async (email: string) => ({
    "cf-access-jwt-assertion": await tokenFor(request, email),
    "x-e2e-policy": "on",
    origin: "http://127.0.0.1:8788",
  });
  const roster = (await (await request.get("/api/members?set=birthday-party", { headers: await headers(ADMIN_EMAIL) })).json())
    .people as Array<{ id: number; name: string }>;
  const id = roster.find((p) => p.name === "Wren Typo")!.id;

  const shown = await request.post("/api/members", { data: { action: "reveal", id }, headers: await headers(ADMIN_EMAIL) });
  expect([shown.status(), await shown.json()]).toEqual([201, { ok: true, address: TYPO, dataVersion: null }]);
  const moved = await request.post("/api/members", {
    data: { action: "re-address", id, email: FIXED },
    headers: await headers(ADMIN_EMAIL),
  });
  expect(moved.status(), await moved.text()).toBe(201);
  expect(await moved.text()).not.toContain("e2e.example");

  expect((await request.get("/api/session", { headers: await headers(FIXED) })).status()).toBe(200);
  expect((await request.get("/api/session", { headers: await headers(TYPO) })).status()).toBe(403);
  const policy = (await (await request.get(policyUrl)).json()).result.include;
  expect(policy).toContainEqual({ email: { email: FIXED } });
  expect(policy).not.toContainEqual({ email: { email: TYPO } });
  const again = await request.get("/api/members?set=birthday-party", { headers: await headers(ADMIN_EMAIL) });
  expect(((await again.json()).people as Array<{ id: number; name: string }>).filter((p) => p.name === "Wren Typo")).toEqual([
    expect.objectContaining({ id }),
  ]);
  // Put the shared stub back as it was: a leftover address would make a later test's tidy look like a large removal.
  sql(
    `DELETE FROM member_roles WHERE fingerprint = '${fingerprint(FIXED)}'; DELETE FROM members WHERE fingerprint = '${fingerprint(FIXED)}'`,
  );
  await request.put(policyUrl, { data: { include } });
});

test("an admin reads in the Admin log what was changed, and a chair is shown no log", async ({ page, request }) => {
  const run = test.info().repeatEachIndex;
  const [person, chair] = [`logan${run}@e2e.example`, `chip${run}@e2e.example`];
  // Run alone, the set the first tests import is not there yet.
  const sets = (
    await (await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } })).json()
  ).sets;
  if (!sets.length) {
    const files = { "bylaws.md": read("texts/birthday-party/bylaws.md") };
    const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config: read("texts/birthday-party/config.yml"), files });
    expect(imported.status(), await imported.text()).toBe(201);
  }
  sql(
    `INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(person)}', 'Logan ${run}', 0, '2026-11-19T00:00:00Z'), ('${fingerprint(chair)}', 'Chip ${run}', 0, '2026-11-19T00:00:00Z');
    INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(person)}', 'birthday-party', 'member'), ('${fingerprint(chair)}', 'birthday-party', 'chair')`,
  );
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/admin");
  await page.getByRole("button", { name: `Change role of Logan ${run}`, exact: true }).click();
  await page.getByRole("combobox", { name: `Role for Logan ${run}`, exact: true }).selectOption("alternate");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Role changed." })).toHaveCount(1);
  const summary = page.getByText("Changes to people, settings and sets");
  await summary.click();
  const newest = page.locator("details", { has: summary }).getByRole("row").nth(1);
  for (const words of ["E2E Admin", "changed the role of", `Logan ${run}`, "The Birthday Party", "Member to Alternate"])
    await expect(newest).toContainText(words);
  const refused = await request.get("/api/admin/log", { headers: { "cf-access-jwt-assertion": await tokenFor(request, chair) } });
  expect(refused.status()).toBe(403);
  await as(page, chair);
  await page.reload();
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Admin log" })).toHaveCount(0);
});

// ---- live passage comparison between two members ----
/** Select the rendered sentences from `first` to `last` (inclusive), as a reader dragging across them would, and let the selection menu see it. */
async function selectRun(page: Page, first: string, last: string) {
  await page.waitForFunction((t) => [...document.querySelectorAll(".doc .line")].some((l) => l.textContent!.trim() === t), last);
  await page.evaluate(
    ([a, b]) => {
      const lines = [...document.querySelectorAll(".doc .line")];
      const from = lines.find((l) => l.textContent!.trim() === a)!;
      const to = lines.find((l) => l.textContent!.trim() === b)!;
      const range = document.createRange();
      range.setStartBefore(from);
      range.setEndAfter(to);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      to.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    },
    [first, last],
  );
}
const occurrences = (text: string, part: string) => text.split(part).length - 1;

test("Rule 8 live passage comparison", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const ALICE = "alice@e2e.example";
  const BOB = "bob@e2e.example";
  const national = read("texts/lp-national/config.yml");
  const files = {
    "bylaws-2024-excerpt.md": read("texts/lp-national/bylaws-2024-excerpt.md"),
    "special-rules-2024-excerpt.md": read("texts/lp-national/special-rules-2024-excerpt.md"),
  };
  const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config: national, files });
  expect(imported.status(), await imported.text()).toBe(201);
  const seeded = await post(request, ADMIN_EMAIL, "/api/admin/seed", { seed: read("seed/lp-national-2026-test.yml") });
  expect(seeded.status(), await seeded.text()).toBe(201);
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(ALICE)}', 'Alice Member', 0, '2026-11-22T00:00:00Z'), ('${fingerprint(BOB)}', 'Bob Member', 0, '2026-11-22T00:00:00Z');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ALICE)}', 'lp-national', 'member'), ('${fingerprint(BOB)}', 'lp-national', 'member')`);

  // The golden merge (`npm run fixtures` writes combos.json): the record the Worker serves from D1 must combine to it exactly.
  // It runs on the record exactly as this test's own import and seed left it, before anyone here revises a proposal.
  type DocResult = { status: string; soft: SoftConflict[]; segments: Segment[]; merged: string | null };
  const fixture = JSON.parse(read("fixtures/lp-national-2026/combos.json")) as {
    combos: Array<{ combo: string[]; status: string; documents: Record<string, DocResult> }>;
  };
  const servedRes = await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ALICE) } });
  expect(servedRes.ok(), await servedRes.text()).toBe(true);
  const nationalSet = ((await servedRes.json()) as { sets: SetSnapshot[] }).sets.find((s) => s.id === "lp-national");
  if (!nationalSet) throw new Error("the served snapshot has no lp-national set");
  for (const want of fixture.combos) {
    const label = want.combo.join(" + ");
    // A missing proposal would merge as no change at all, so each one must be in the record.
    expect(
      want.combo.filter((id) => !nationalSet.proposals.some((p) => p.id === id)),
      label,
    ).toEqual([]);
    const got = combineSet(nationalSet, want.combo);
    for (const [doc, exp] of Object.entries(want.documents)) {
      const r = got.perDoc[doc];
      expect(r, `${label} ${doc}`).toBeDefined();
      expect(r!.segments, `${label} ${doc}`).toStrictEqual(exp.segments);
      expect(r!.soft, `${label} ${doc}`).toEqual(exp.soft);
      const text = mergedLines(splitlines(nationalSet.documents.find((d) => d.id === doc)!.base.text), r!);
      expect(text === null ? null : text.join("\n") + "\n", `${label} ${doc}`).toBe(exp.merged);
    }
    expect(combinedStatus(Object.values(got.perDoc)), label).toBe(want.status);
  }
  // The Rule 8 §2 conflict (adopted lines 19-30, opened below from FLOOR = rules[18]).
  const conflict48 = fixture.combos
    .find((c) => c.combo.join() === "4,8")
    ?.documents["special-rules"]?.segments.find(
      (s): s is Extract<Segment, { kind: "conflict" }> => s.kind === "conflict" && s.base[0] === 19,
    );
  if (!conflict48) throw new Error("combos.json: #4 + #8 should conflict at Rule 8 §2 (line 19)");
  /** A version's wording as the reader takes it: struck words, the #id and buttons left out, whitespace as one space. */
  const readWording = (version: Locator) =>
    version.evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("del, .id, button").forEach((n) => n.remove());
      return copy.textContent!.replace(/\s+/g, " ").trim();
    });

  const rules = files["special-rules-2024-excerpt.md"].split("\n");
  const FLOOR = rules[18]!; // the nominations sentence of Rule 8 §2
  const TIE = rules[29]!; // its last sentence
  const ARTICLE = files["bylaws-2024-excerpt.md"].split("\n")[6]!;
  // One distinctive word: the comparison marks words inside a replaced sentence, so a whole sentence is not one run of text.
  const COMPROMISE = "Zebracorn ballots decide the election.";
  const WORD = "Zebracorn";
  const tick = (group: Locator, id: string) => group.getByRole("checkbox", { name: `Select #${id}`, exact: true });
  const as_ = async (email: string) => {
    const context = await browser.newContext({ baseURL: "http://127.0.0.1:8788" });
    await context.setExtraHTTPHeaders({ "cf-access-jwt-assertion": await tokenFor(request, email) });
    return { context, page: await context.newPage() };
  };
  const a = await as_(ALICE);
  const b = await as_(BOB);
  await a.page.clock.install();
  const dialogOf = (page: Page) => page.getByRole("region", { name: "Propose a change" });
  const sourcesOf = (page: Page) => dialogOf(page).getByRole("group", { name: "Proposed changes to this passage" });
  const resultOf = (page: Page) => dialogOf(page).getByRole("region", { name: "With selected proposals" });
  const fieldOf = (page: Page) =>
    dialogOf(page)
      .getByRole("textbox", { name: /^Your wording/ })
      .first();
  // The menu is built when the selection is made: made before /api/session answers, it only ever offers "Sign in to propose".
  const signedIn = (page: Page) => expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  const openRun = async (page: Page, doc: string, first: string, last: string) => {
    // "Adopted text only": the sentences selected here are redrawn with their proposed changes in the default view.
    await page.goto(`/#/lp-national/text/${doc}?view=adopted`);
    await signedIn(page);
    await selectRun(page, first, last);
    await fullEditor(page);
    await expect(dialogOf(page)).toBeVisible();
  };

  // A: Article 15, where #4 and #8 make the same change.
  await a.page.goto("/#/lp-national/text/bylaws?view=adopted");
  await signedIn(a.page);
  await selectSentence(a.page, ARTICLE);
  await fullEditor(a.page);
  await tick(sourcesOf(a.page), "4").check();
  await tick(sourcesOf(a.page), "8").check();
  await expect(resultOf(a.page)).toContainText("Changes from #4, #8.");
  expect(occurrences(await resultOf(a.page).innerText(), "or cumulative voting")).toBe(1);
  await dialogOf(a.page).getByRole("button", { name: "Cancel" }).click();
  await dialogOf(a.page).getByRole("button", { name: "Discard wording" }).click();

  // A: Rule 8 §2, where they conflict. Each version alone is clean; together they are in conflict and each can be read.
  await openRun(a.page, "special-rules", FLOOR, TIE);
  const group = sourcesOf(a.page);
  const result = resultOf(a.page);
  await tick(group, "4").check();
  await expect(result).toContainText("Changes from #4.");
  await expect(result.locator(".conflict")).toHaveCount(0);
  await tick(group, "4").uncheck();
  await tick(group, "8").check();
  await expect(result).toContainText("Changes from #8.");
  await expect(result.locator(".conflict")).toHaveCount(0);
  await tick(group, "4").check();
  await expect(result.locator(".conflict .heading")).toHaveText("Choose a version or reword it");
  await expect(result.locator(".conflict .version")).toHaveCount(2);
  await expect(result.locator(".conflict .version .id")).toHaveText(["#4", "#8"]);
  // Each version reads as the golden merge's side, word for word.
  for (const [i, side] of conflict48.sides.entries()) {
    expect(await readWording(result.locator(".conflict .version").nth(i)), `#${side.id}`).toBe(
      side.lines
        .filter((l) => l.trim())
        .join(" ")
        .replace(/\s+/g, " "),
    );
  }
  await expect(result).toContainText("no clean wording yet");

  // A reconciles the procedure in their own wording, leaving the nominations sentence to the next member's edit.
  const typed = `${FLOOR}\n${COMPROMISE}`;
  await fieldOf(a.page).fill(typed);
  await expect(result.locator(".conflict")).toHaveCount(0);
  await expect(result).toContainText(WORD);
  await fieldOf(a.page).focus();
  await fieldOf(a.page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));
  const caret = () => fieldOf(a.page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]);

  // B starts from nothing of A's: their own selection, none of A's unsaved words, in the field or on the Worker.
  await openRun(b.page, "special-rules", FLOOR, TIE);
  await expect(tick(sourcesOf(b.page), "4")).not.toBeChecked();
  await expect(tick(sourcesOf(b.page), "8")).not.toBeChecked();
  await expect(fieldOf(b.page)).not.toHaveValue(new RegExp(COMPROMISE));
  const snapshot = await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, BOB) } });
  expect(await snapshot.text()).not.toContain(WORD);

  // B shares a change to the nominations sentence.
  await fieldOf(b.page).fill((await fieldOf(b.page).inputValue()).replace(" from the floor.", " from the floor or by petition."));
  await dialogOf(b.page).getByLabel("Title").fill("Petition nominations");
  await dialogOf(b.page).getByLabel("Why?").fill("Nominations should be possible by petition.");
  await dialogOf(b.page).getByRole("button", { name: "Propose", exact: true }).click();
  await b.page.waitForURL(/#\/lp-national\/p\//);
  const id = new URL(b.page.url()).hash.split("/").at(-1)!;

  // A discovers it without reloading; it starts unchecked and nothing A typed moved.
  await a.page.clock.runFor(10_000);
  await expect(tick(group, id)).toBeVisible();
  await expect(tick(group, id)).not.toBeChecked();
  await expect(fieldOf(a.page)).toHaveValue(typed);
  await tick(group, id).check();
  expect(occurrences(await result.innerText(), "petition")).toBe(1);
  expect(occurrences(await result.innerText(), WORD)).toBe(1);
  await fieldOf(a.page).focus();
  await fieldOf(a.page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));

  // A goes offline; B revises the same proposal; A comes back and is told, but nothing under A has moved.
  await a.context.setOffline(true);
  await b.page.goto(`/#/lp-national/p/${id}`);
  await (await railAction(b.page, "Edit")).click();
  const edit = b.page.getByRole("dialog", { name: `Edit #${id}` });
  const second = (
    await edit
      .getByRole("textbox", { name: /^Your wording/ })
      .first()
      .inputValue()
  ).replace("or by petition", "or by signed petition");
  await edit
    .getByRole("textbox", { name: /^Your wording/ })
    .first()
    .fill(second);
  const written = b.page.waitForResponse("**/api/proposal/*/edit");
  await edit.getByRole("button", { name: "Save edit" }).click();
  const saved = await written;
  expect(saved.status(), await saved.text()).toBe(201);
  expect(await saved.json()).toMatchObject({ id, revision: 2 });
  await expect(edit).toBeHidden();
  await a.context.setOffline(false);
  await expect(group.getByText(`Using revision 1 of #${id}. Revision 2 is available.`)).toBeVisible();
  await expect(result).toContainText("petition");
  await expect(result).not.toContainText("signed");
  await expect(fieldOf(a.page)).toHaveValue(typed);
  await expect(fieldOf(a.page)).toBeFocused();
  expect(await caret()).toEqual([7, 7]);

  // A inspects both versions and keeps the old one, then takes the new one: all by keyboard.
  const review = group.getByRole("button", { name: `Review the new wording of #${id}` });
  await review.focus();
  await a.page.keyboard.press("Enter");
  const panel = group.getByRole("group", { name: `Review revision 2 of #${id}` });
  await expect(panel).toContainText("or by petition");
  await expect(panel).toContainText("or by signed petition");
  await panel.getByRole("button", { name: "Keep using revision 1" }).focus();
  await a.page.keyboard.press("Enter");
  await expect(panel).toHaveCount(0);
  await expect(result).not.toContainText("signed");
  await review.focus();
  await a.page.keyboard.press("Enter");
  await panel.getByRole("button", { name: "Use revision 2" }).focus();
  await a.page.keyboard.press("Enter");
  await expect(result).toContainText("signed");
  expect(occurrences(await result.innerText(), "petition")).toBe(1);
  expect(occurrences(await result.innerText(), WORD)).toBe(1);
  await expect(fieldOf(a.page)).toHaveValue(typed);
  await expect(tick(group, id)).toBeChecked();
  await expect(tick(group, "4")).toBeChecked();
  await expect(tick(group, "8")).toBeChecked();
  expect(await caret()).toEqual([7, 7]);

  // B's own selection never moved with A's.
  await openRun(b.page, "special-rules", FLOOR, TIE);
  await expect(tick(sourcesOf(b.page), "4")).not.toBeChecked();
  await expect(tick(sourcesOf(b.page), id)).not.toBeChecked();
  await a.context.close();
  await b.context.close();
});

test("carries one passage idea from question to filing", async ({ browser, request }) => {
  test.setTimeout(90_000);
  const AUTHOR = "idea-author@e2e.example";
  const PEER = "idea-peer@e2e.example";
  const config = read("texts/lp-national/config.yml");
  const files = {
    "bylaws-2024-excerpt.md": read("texts/lp-national/bylaws-2024-excerpt.md"),
    "special-rules-2024-excerpt.md": read("texts/lp-national/special-rules-2024-excerpt.md"),
  };
  expect((await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files })).status()).toBe(201);
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(AUTHOR)}', 'Idea Author', 0, '2026-11-22T00:00:00Z'), ('${fingerprint(PEER)}', 'Idea Peer', 0, '2026-11-22T00:00:00Z');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(AUTHOR)}', 'lp-national', 'member'), ('${fingerprint(PEER)}', 'lp-national', 'member')`);
  const author = await browser.newPage({ baseURL: "http://127.0.0.1:8788" });
  const peer = await browser.newPage({ baseURL: "http://127.0.0.1:8788", viewport: { width: 360, height: 800 } });
  try {
    await as(author, AUTHOR);
    await as(peer, PEER);
    // "Adopted text only": the sentence selected here is redrawn with its proposed changes in the default view.
    await author.goto("/#/lp-national/text/bylaws?view=adopted");
    await expect(author.getByRole("button", { name: /signed in as idea author/i })).toBeVisible();
    await selectSentence(author, files["bylaws-2024-excerpt.md"].split("\n")[6]!);
    await author.getByRole("button", { name: "Comment", exact: true }).click();
    const box = author.getByRole("region", { name: "Your comment" });
    await expect(box.getByText(/Only people on the committee will see this/)).toBeVisible();
    // The first line is the title.
    await box.getByRole("textbox", { name: "Comment" }).fill("Notice timing\nShould this rule change?");
    await box.getByRole("button", { name: "Post", exact: true }).click();
    const card = author.locator(".margin-card", { hasText: "Notice timing" });
    await expect(card.getByText("Should this rule change?")).toBeVisible();
    await card.getByRole("link", { name: "Reply on the full record" }).click();
    // A comment with no wording is headed "Comment": its first line is read once, in the comment itself.
    await expect(author.getByRole("heading", { level: 1, name: "Comment", exact: true })).toBeVisible();
    await expect(author.getByRole("region", { name: "Passage comment" })).toContainText("Notice timing");
    const ideaUrl = author.url();
    // Wording for the same passage opens in place over the paragraph; the question's card stays beside it.
    // "Adopted text only": the sentence selected here is redrawn with its proposed changes in the default view.
    await author.goto("/#/lp-national/text/bylaws?view=adopted");
    await expect(card).toBeVisible();
    const asked = files["bylaws-2024-excerpt.md"].split("\n")[6]!;
    await selectSentence(author, asked);
    await fullEditor(author);
    const inPlace = author.getByRole("region", { name: "Propose a change" });
    await expect(inPlace).toBeVisible();
    await expect(card).toHaveCount(1);
    await inPlace.getByRole("button", { name: "Cancel" }).click();
    // The helper typed a title and a reason, which are asked about like wording.
    await inPlace.getByRole("button", { name: "Discard wording" }).click();
    await expect(card).toBeVisible();
    await expect(author.locator("article.doc[data-doc-id] p[data-para]:visible").filter({ hasText: asked })).toBeFocused();
    await author.goto(ideaUrl);
    await peer.goto(ideaUrl);
    await expect(peer.getByText("Should this rule change?")).toBeVisible();
    await peer.getByLabel("Reply").fill("Peer reply stays internal.");
    await peer.getByRole("button", { name: "Post reply" }).click();
    await expect(peer.getByText("Peer reply stays internal.")).toBeVisible();
    await author.reload();
    await author.getByRole("button", { name: "Mark resolved" }).click();
    await expect(author.getByText(/Resolved by Idea Author/)).toBeVisible();
    await author.goto("/#/lp-national/text/bylaws");
    await expect(author.getByRole("button", { name: "Show resolved" })).toBeVisible();
    await expect(card).toHaveCount(0);
    await author.getByRole("button", { name: "Show resolved" }).click();
    await card.locator(".note-head").click();
    await card.getByRole("link", { name: "Reply on the full record" }).click();
    await expect(author.getByText(/Resolved by Idea Author/)).toBeVisible();
    await author.getByRole("button", { name: "Write the wording" }).click();
    const editor = author.getByRole("dialog", { name: "Write the wording" });
    await expect(editor.getByRole("group", { name: "Proposed changes to this passage" })).not.toContainText(ideaUrl.split("/").at(-1)!);
    await editor
      .getByLabel(/^Your wording/)
      .first()
      .fill("Give notice at least 45 days before the meeting.");
    const editPath = "**/api/passage-ideas/*/edit";
    await author.route(editPath, async (route) => {
      const response = await route.fetch();
      expect(response.status(), await response.text()).toBe(201);
      await route.abort();
    });
    await editor.getByRole("button", { name: "Save wording" }).click();
    await editor.getByRole("button", { name: "Check the record" }).click();
    await expect(editor).toBeHidden();
    await author.unroute(editPath);
    await author.getByRole("button", { name: "Write the wording" }).click();
    await expect(editor.getByRole("group", { name: "Proposed changes to this passage" })).not.toContainText(ideaUrl.split("/").at(-1)!);
    await editor.getByRole("button", { name: "Close" }).click();
    await peer.reload();
    for (const replacement of ["Give notice 50 days before the meeting.", "Give notice 60 days before the meeting."]) {
      await peer.getByRole("button", { name: "Suggest wording" }).click();
      await peer.getByLabel("Replacement wording").fill(replacement);
      await peer.getByRole("button", { name: "Save suggested wording" }).click();
      await expect(peer.getByLabel("Replacement wording")).toBeHidden();
    }
    expect(await peer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await author.reload();
    await author.getByRole("button", { name: "Accept this wording" }).first().click();
    await author.getByRole("button", { name: "Accept and change the wording" }).click();
    await expect(author.getByText("Accepted by Idea Author in revision 3", { exact: false })).toBeVisible();
    const review = author.getByRole("button", { name: "Review against current wording" });
    await expect(review).toHaveCount(1);
    await review.click();
    const comparison = author.getByRole("dialog", { name: "Review against current wording" });
    await expect(comparison.getByText("As suggested · revision 2")).toBeVisible();
    await comparison.getByRole("searchbox", { name: "Find a passage" }).fill("Give notice 50 days");
    await comparison.getByRole("button", { name: /Give notice 50 days/ }).click();
    await comparison.getByRole("button", { name: "Use whole passage" }).click();
    await expect(comparison.getByText("On revision 3")).toBeVisible();
    await comparison.getByRole("button", { name: "Close" }).click();
    await expect(author.getByRole("button", { name: "File proposal", exact: true })).toHaveCount(0);
    await author.getByRole("button", { name: "Reopen", exact: true }).click();
    await author.getByRole("button", { name: "File proposal", exact: true }).click();
    const filing = author.getByRole("dialog", { name: "File proposal" });
    let filings = 0;
    await author.route("**/api/passage-ideas/*/file", async (route) => {
      filings++;
      const response = await route.fetch();
      expect(response.status(), await response.text()).toBe(201);
      await route.abort();
    });
    await expect(filing.getByRole("button", { name: "File proposal" })).toBeDisabled();
    await filing.getByLabel("Why?").fill("Clarifies the wording.");
    await expect(filing.getByRole("button", { name: "File proposal" })).toBeDisabled();
    await filing.getByLabel("Title").fill("Notice timing");
    await filing.getByRole("button", { name: "File proposal" }).click();
    await filing.getByRole("button", { name: "Check the record" }).click();
    await expect(author.getByRole("link", { name: /Open proposal/ })).toBeVisible();
    expect(filings).toBe(1);
    await expect(author.getByText("Peer reply stays internal.")).toBeVisible();
    expect(author.url()).toBe(ideaUrl);
    await expect(author.getByRole("link", { name: /Back to proposal/ })).toHaveAttribute("href", /\?activity=suggestions$/);

    const restored = await restoreBackup(
      new File([JSON.stringify(await exportRecord(request, ADMIN_EMAIL))], "backup.json"),
      false,
      new AbortController().signal,
      asFetch(request, ADMIN_EMAIL),
      null,
    );
    expect(restored.ok, JSON.stringify(restored)).toBe(true);
    await peer.reload();
    await expect(peer.getByText("Peer reply stays internal.")).toBeVisible();
    await expect(peer.getByRole("link", { name: /Open proposal/ })).toBeVisible();

    for (const visibility of ["public", "redacted"]) {
      const setting = await post(request, ADMIN_EMAIL, "/api/admin/settings", { visibility, confirmOpen: true });
      expect(setting.status()).toBe(201);
      const shared = await request.get("/api/snapshot");
      expect(shared.status()).toBe(200);
      const body = await shared.text();
      expect(body).toContain("Notice timing");
      expect(body).not.toContain("Peer reply stays internal.");
      expect(body).not.toContain("Should this rule change?");
      expect(body.includes("Idea Author")).toBe(visibility === "public");
      const denied = await request.get(`/api/passage-ideas?set=lp-national&idea=${ideaUrl.split("/").at(-1)}`);
      expect(denied.status()).toBe(401);
    }

    sql(`DELETE FROM member_roles WHERE set_id = 'lp-national' AND fingerprint = '${fingerprint(PEER)}'`);
    await peer.bringToFront();
    await peer.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(peer.getByRole("heading", { name: "Passage comment unavailable" })).toBeVisible();
    await expect(peer.getByText("Peer reply stays internal.")).toHaveCount(0);
  } finally {
    await author.close();
    await peer.close();
  }
});

test("the chair records agreed wording on a pending secondary amendment from a suggestion, then an outcome by consensus", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const AUTHOR = "agree-author@e2e.example";
  const PEER = "agree-peer@e2e.example";
  const CHAIR = "agree-chair@e2e.example";
  const SET = "lp-national";
  const config = read("texts/lp-national/config.yml");
  const files = {
    "bylaws-2024-excerpt.md": read("texts/lp-national/bylaws-2024-excerpt.md"),
    "special-rules-2024-excerpt.md": read("texts/lp-national/special-rules-2024-excerpt.md"),
  };
  expect((await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files })).status()).toBe(201);
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(AUTHOR)}', 'Agree Author', 0, '2026-11-22T00:00:00Z'), ('${fingerprint(PEER)}', 'Agree Peer', 0, '2026-11-22T00:00:00Z'), ('${fingerprint(CHAIR)}', 'Agree Chair', 0, '2026-11-22T00:00:00Z');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(AUTHOR)}', '${SET}', 'member'), ('${fingerprint(PEER)}', '${SET}', 'member'), ('${fingerprint(CHAIR)}', '${SET}', 'chair')`);
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const snapshot = async () =>
    (await (await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, CHAIR) } })).json()) as {
      sets: Array<{
        id: string;
        documents: Array<{ id: string; base: { sha: string; text: string } }>;
        proposals: Array<Record<string, any>>;
      }>;
    };
  const doc = (await snapshot()).sets
    .find((s) => s.id === SET)!
    .documents.find((d) => d.id === "bylaws-2024-excerpt" || d.id.startsWith("bylaws"))!;
  const lines = doc.base.text.split("\n");
  const at = 6; // the line each amendment in the chain changes
  const written = (n: number, word: string) => lines.map((l, i) => (i === at ? `${l} ${word}${n}` : l)).join("\n");
  const P = written(1, "Alpha");
  const A1 = written(2, "Alpha Beta");
  const A2 = written(3, "Alpha Beta Gamma");
  const propose = async (email: string, text: string, base: string, parent?: number) => {
    const res = await post(request, email, "/api/propose", {
      set: SET,
      title: "Chain",
      sections: [],
      ...(parent !== undefined && { parent }),
      changes: [{ doc: doc.id, baseSha: sha(base), text }],
    });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()) as { id: string; number: number };
  };
  const primary = await propose(AUTHOR, P, doc.base.text);
  const first = await propose(AUTHOR, A1, P, primary.number);
  const second = await propose(AUTHOR, A2, A1, first.number);
  for (const n of [primary.number, first.number, second.number]) {
    const res = await post(request, CHAIR, "/api/status", { set: SET, number: n, event: "consider", expectedRev: 1 });
    expect(res.status(), await res.text()).toBe(201);
  }
  const SUGGESTION = "82468298-f890-4fd7-9b51-52c97dab8ac1";
  const suggested = await post(request, PEER, "/api/wording-suggestions", {
    set: SET,
    target: { number: second.number },
    suggestionId: SUGGESTION,
    sourceRev: 1,
    range: { docId: doc.id, sha: sha(A2), start: at, end: at + 1 },
    replacement: `${lines[at]} Alpha Beta Gamma agreed`,
  });
  expect(suggested.status(), await suggested.text()).toBe(201);

  const page = await browser.newPage({ baseURL: "http://127.0.0.1:8788" });
  try {
    await as(page, CHAIR);
    await page.goto(`/#/${SET}/p/${second.id}`);
    await page.getByRole("button", { name: "Open in preview" }).click();
    await page.getByRole("dialog", { name: "Review suggested wording" }).getByRole("button", { name: "Open chair preview" }).click();
    const preview = page.getByRole("dialog", { name: `Record agreed wording · #${second.id}`, exact: true });
    await expect(preview.getByText("Suggested by Agree Peer.")).toBeVisible();
    await expect(preview.getByLabel("Your wording").first()).toHaveValue(/Alpha Beta Gamma agreed/);
    await preview.getByLabel(/^Note \(optional\)/).fill("Agreed in the meeting.");
    await preview.getByRole("button", { name: "Record as agreed wording" }).click();
    await expect(preview).toBeHidden();
    const history = page.getByRole("list", { name: "Wording" });
    await expect(history.getByText("Wording agreed · revision 1 → 2")).toBeVisible();
    await page.reload();
    await expect(history.getByText("Wording agreed · revision 1 → 2")).toBeVisible();
    await history.getByRole("button", { name: "View earlier wording, revision 1" }).click();
    const earlier = page.getByRole("dialog", { name: "Earlier wording · revision 1" });
    // The wording of revision 1, read from the record, not the agreed revision 2.
    await expect(earlier).toContainText("Gamma3");
    await expect(earlier).not.toContainText("agreed");
    await earlier.getByRole("button", { name: "Close" }).last().click();
    await expect(page.getByText("Used in the wording Agree Chair recorded as revision 2")).toBeVisible();

    const after = (await snapshot()).sets.find((s) => s.id === SET)!.proposals;
    const byId = (id: string) => after.find((p) => p.id === id)!;
    expect([
      byId(second.id).number,
      byId(second.id).parentId,
      byId(second.id).revision,
      byId(second.id).status,
      byId(second.id).locked,
    ]).toEqual([second.number, first.id, 2, "pending", true]);
    expect([byId(primary.id).revision, byId(first.id).revision]).toEqual([1, 1]);
    // The author cannot record the committee's agreement.
    const refused = await post(request, AUTHOR, `/api/proposal/${second.number}/agree`, {
      set: SET,
      expectedRev: 2,
      changes: [{ doc: doc.id, baseSha: sha(A1), text: written(3, "Alpha Beta Delta") }],
    });
    expect(refused.status()).toBe(403);

    // Adopting it writes its wording into the wording it amends, in the same press.
    const step = stepOn(page, second.id);
    await step.getByRole("button", { name: "Adopted", exact: true }).click();
    await step.getByRole("button", { name: "By consensus", exact: true }).click();
    const said = `#${second.id} recorded as Adopted, by consensus. #${first.id} now reads as amended.`;
    await expect(page.getByRole("status").filter({ hasText: said })).toHaveCount(1);
    await expect(page.locator(".timeline").first()).toContainText("by consensus");
    const folded = (await snapshot()).sets.find((s) => s.id === SET)!.proposals;
    expect(folded.find((p) => p.id === second.id)!.folded).toBeTruthy();
    // The parent's vote was open; it takes the wording and stays open.
    expect(folded.find((p) => p.id === first.id)).toMatchObject({ revision: 2, locked: true, status: "pending" });
    await page.goto(`/#/${SET}/p/${first.id}`);
    await expect(page.getByRole("main")).toContainText("agreed");
  } finally {
    await page.close();
  }
});

test("exact wording suggestion and proposal activity across two sessions", async ({ browser, request }) => {
  test.setTimeout(90_000);
  const authorEmail = "wording-author@e2e.example";
  const peerEmail = "wording-peer@e2e.example";
  const set = "lp-national";
  const config = read("texts/lp-national/config.yml");
  const files = {
    "bylaws-2024-excerpt.md": read("texts/lp-national/bylaws-2024-excerpt.md"),
    "special-rules-2024-excerpt.md": read("texts/lp-national/special-rules-2024-excerpt.md"),
  };
  expect((await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files })).status()).toBe(201);
  for (const [email, name] of [
    [authorEmail, "Wording Author"],
    [peerEmail, "Wording Peer"],
  ]) {
    sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(email!)}', '${name}', 0, '2026-11-22T00:00:00Z');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(email!)}', '${set}', 'member')`);
  }
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const snap = await (
    await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, authorEmail) } })
  ).json();
  const doc = snap.sets.find((entry: { id: string }) => entry.id === set).documents.find((entry: { id: string }) => entry.id === "bylaws");
  const line = "Allow 30 days or 30 days. Preserve quorum.";
  const text = doc.base.text
    .split("\n")
    .map((value: string, i: number) => (i === 6 ? line : value))
    .join("\n");
  const draft = { set, title: "Exact notice wording", sections: [], changes: [{ doc: doc.id, baseSha: doc.base.sha, text }] };
  const filed = await post(request, authorEmail, "/api/propose", draft);
  expect(filed.status(), await filed.text()).toBe(201);
  const { id, number } = await filed.json();
  const href = `/#/${set}/p/${id}`;
  const author = await browser.newPage({ baseURL: "http://127.0.0.1:8788" });
  const peer = await browser.newPage({ baseURL: "http://127.0.0.1:8788", viewport: { width: 360, height: 800 } });
  try {
    await as(author, authorEmail);
    await as(peer, peerEmail);
    await author.goto(href);
    await expect(author.getByRole("heading", { name: "Suggested wording", exact: true })).toBeVisible();
    await expect
      .poll(() =>
        author.evaluate(() =>
          Object.keys(localStorage).some(
            (key) => key.startsWith("librecanon:activity:") && JSON.parse(localStorage.getItem(key)!).suggestions !== undefined,
          ),
        ),
      )
      .toBe(true);

    await peer.goto(href);
    await expect(peer.getByRole("heading", { name: "Suggested wording", exact: true })).toBeVisible();
    const rendered = peer.locator("[data-suggestion-line]").filter({ hasText: line });
    await rendered.scrollIntoViewIfNeeded();
    await rendered.evaluate((element) => {
      const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!;
      const at = text.textContent!.lastIndexOf("30 days");
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + "30 days".length);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await peer.locator(".selection-menu").getByRole("button", { name: "Suggest wording" }).click();
    const composer = peer.getByRole("dialog", { name: "Suggest wording" });
    await expect(composer.getByLabel("Replacement wording")).toHaveValue("30 days");
    await expect(composer.getByRole("button", { name: "Save suggested wording" })).toHaveAttribute(
      "title",
      "Save a suggestion only. The proposal does not change, and no amendment is filed.",
    );
    await expect(composer.getByRole("button", { name: "Save suggested wording" })).toBeDisabled();
    await composer.getByLabel("Replacement wording").fill("45 days");
    await composer.getByRole("button", { name: "Return to passage" }).click();
    await expect(rendered.locator("..")).toBeFocused();
    await peer.getByRole("button", { name: "Resume your draft" }).click();
    await expect(composer.getByLabel("Replacement wording")).toHaveValue("45 days");
    await composer.getByRole("button", { name: "Save suggested wording" }).click();
    await expect(peer.getByText(/^Suggested wording saved\. Only people on the committee can see it\.$/)).toBeVisible();

    expect((await post(request, peerEmail, "/api/comment", { set, number, body: "One peer comment." })).status()).toBe(201);
    const child = await post(request, peerEmail, "/api/propose", {
      ...draft,
      title: "Peer amendment",
      parent: number,
      changes: [{ doc: doc.id, baseSha: sha(text), text: text.replace("quorum", "the quorum") }],
    });
    expect(child.status(), await child.text()).toBe(201);
    await author.goto(`/#/${set}`);
    const row = author.locator(`#proposal-row-${id}`).locator("../..");
    await expect(row.getByRole("link", { name: "1 new suggested wording" })).toBeVisible();
    await expect(row.getByRole("link", { name: "1 new amendment" })).toBeVisible();
    await expect(row.getByRole("link", { name: "1 new comment" })).toBeVisible();
    await expect(row.getByText("Wording changed", { exact: false })).toHaveCount(0);
    await row.getByRole("link", { name: "1 new comment" }).click();
    await expect(author.locator("article.comment").filter({ hasText: "One peer comment." })).toBeFocused();
    await author.getByRole("button", { name: "Mark comments read" }).click();
    await author.getByRole("link", { name: "← Proposals" }).click();
    await expect(row.getByRole("link", { name: "1 comment" })).toBeVisible();
    await expect(row.getByRole("link", { name: "1 new amendment" })).toBeVisible();
    await row.getByRole("link", { name: "1 new suggested wording" }).focus();
    await author.keyboard.press("Enter");
    await expect(author.locator("article[id^='wording-']")).toBeFocused();
    await expect(author.locator("article[id^='wording-']")).toContainText("45 days");
    // A pasted link in a fresh browser has no viewing baseline, so it lands on the section heading.
    const direct = await browser.newPage({ baseURL: "http://127.0.0.1:8788" });
    try {
      await as(direct, authorEmail);
      await direct.goto(author.url());
      await expect(direct).toHaveURL(/\?activity=suggestions$/);
      await expect(direct.getByRole("heading", { name: "Suggested wording (1)" })).toBeFocused();
    } finally {
      await direct.close();
    }
    await author.goto(`/#/${set}`);

    const revised = text.replace("Preserve quorum", "Preserve the quorum");
    const edit = await post(request, authorEmail, `/api/proposal/${number}/edit`, {
      ...draft,
      expectedRev: 1,
      changes: [{ ...draft.changes[0], text: revised }],
    });
    expect(edit.status(), await edit.text()).toBe(201);
    await author.reload();
    await row.getByRole("link", { name: "Wording changed" }).click();
    const comparison = author.getByRole("dialog", { name: /Wording changes/ });
    await expect(comparison.locator("ins")).toContainText("the");
    await comparison.getByRole("button", { name: "Close", exact: true }).click();

    await author.getByRole("button", { name: "Review against current wording" }).click();
    const review = author.getByRole("dialog", { name: "Review against current wording" });
    await review.getByRole("searchbox", { name: "Find a passage" }).fill("30 days");
    await review
      .getByRole("button", { name: /30 days/ })
      .last()
      .click();
    await review.getByRole("button", { name: "Use selected wording" }).click();
    await review.getByRole("checkbox", { name: /I reviewed this replacement/ }).check();
    await review.getByRole("button", { name: "Accept reviewed wording" }).click();
    await expect(author.getByText(/Accepted by Wording Author in revision 3/)).toBeVisible();
    const record = await exportRecord(request, ADMIN_EMAIL);
    const stored = record.proposalRevisions.find(
      (entry: Record<string, unknown>) => entry["proposal_id"] === id && entry["set_id"] === set && entry["rev"] === 3,
    );
    expect(JSON.parse(stored.changes_json)[0].text).toBe(revised.replace("or 30 days", "or 45 days"));
    const denied = await request.get(`/api/passage-ideas/activity?set=${set}&numbers=${number}`, {
      headers: { "cf-access-jwt-assertion": await tokenFor(request, "unlisted@e2e.example") },
    });
    expect(denied.status()).toBe(403);
    expect(await denied.text()).not.toContain("suggestionId");

    await peer.reload();
    await peer.getByRole("button", { name: "Suggest wording", exact: true }).click();
    await expect(composer.getByLabel("Replacement wording")).toHaveValue(/Preserve the quorum/);
    await composer.getByRole("button", { name: "Change target" }).click();
    await composer.getByRole("searchbox", { name: "Find a passage" }).fill("quorum");
    await composer.getByRole("button", { name: /Preserve the quorum/ }).click();
    await composer.getByRole("button", { name: "Use selected wording" }).click();
    await composer.getByLabel("Replacement wording").clear();
    await expect(composer.getByRole("button", { name: "Save suggested wording" })).toBeDisabled();
    await expect(composer.locator("del")).toContainText("quorum");
    await composer.getByRole("checkbox", { name: "Remove the selected wording" }).check();
    await expect(composer.getByRole("button", { name: "Save suggested wording" })).toBeEnabled();
    await composer.getByLabel("Replacement wording").fill("attendance");
    const nextText = revised.replace("or 30 days", "or 45 days").replace("Preserve the quorum", "Confirm the quorum");
    await peer.route(
      "**/api/wording-suggestions",
      async (route) => {
        expect(await composer.getByLabel("Replacement wording").isDisabled()).toBe(true);
        const edit = await post(request, authorEmail, `/api/proposal/${number}/edit`, {
          ...draft,
          expectedRev: 3,
          changes: [{ ...draft.changes[0], text: nextText }],
        });
        expect(edit.status(), await edit.text()).toBe(201);
        await route.continue();
      },
      { times: 1 },
    );
    await composer.getByRole("button", { name: "Save suggested wording" }).click();
    await composer.getByRole("searchbox", { name: "Find a passage" }).fill("quorum");
    await composer.getByRole("button", { name: /Confirm the quorum/ }).click();
    await composer.getByRole("button", { name: "Use selected wording" }).click();
    await expect(composer.getByLabel("Replacement wording")).toHaveValue("attendance");
    await expect(composer.getByRole("button", { name: "Save suggested wording" })).toBeDisabled();
    await composer.getByRole("checkbox", { name: /I reviewed this replacement/ }).check();
    await composer.getByRole("button", { name: "Save suggested wording" }).click();
    await expect(peer.getByText(/^Suggested wording saved\. Only people on the committee can see it\.$/)).toBeVisible();

    await author.goto(`/#/${set}`);
    await expect(row.getByRole("link", { name: /suggested wordings?$/ })).toBeVisible();
    sql(`DELETE FROM member_roles WHERE set_id = '${set}' AND fingerprint = '${fingerprint(authorEmail)}'`);
    await author.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(row.getByRole("link", { name: /suggested wordings?$/ })).toHaveCount(0);
    await expect(row.getByRole("link", { name: "1 comment" })).toBeVisible();
    await expect(author.getByText("Couldn’t load suggested wording activity.")).toHaveCount(0);
  } finally {
    await author.close();
    await peer.close();
  }
});

test("words typed on a proposal are still taken after the chair relates a competing version meanwhile", async ({
  browser,
  request,
}, info) => {
  test.setTimeout(90_000);
  const [AUTHOR, PEER, CHAIR] = ["author", "peer", "chair"].map((who) => `relate-${who}-${info.repeatEachIndex}@e2e.example`) as [
    string,
    string,
    string,
  ];
  // A set of its own: in the shared one other tests' proposals change the same lines, and the Text screen then draws neither in line.
  const set = `relate-national-${info.repeatEachIndex}`;
  const config = read("texts/lp-national/config.yml").replace(/^id: .*$/m, `id: ${set}`);
  const files = {
    "bylaws-2024-excerpt.md": read("texts/lp-national/bylaws-2024-excerpt.md"),
    "special-rules-2024-excerpt.md": read("texts/lp-national/special-rules-2024-excerpt.md"),
  };
  expect((await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files })).status()).toBe(201);
  for (const [email, name, role] of [
    [AUTHOR, "Relate Author", "member"],
    [PEER, "Relate Peer", "member"],
    [CHAIR, "Relate Chair", "chair"],
  ] as const) {
    sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(email)}', '${name}', 0, '2026-11-22T00:00:00Z');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(email)}', '${set}', '${role}')`);
  }
  const headers = { "cf-access-jwt-assertion": await tokenFor(request, AUTHOR) };
  const snap = await (await request.get("/api/snapshot", { headers })).json();
  const doc = snap.sets.find((s: { id: string }) => s.id === set).documents.find((d: { id: string }) => d.id === "bylaws");
  // Two places, so that the Text screen shows both changes in line; the chair may relate any two.
  const filed = async (word: string, at: number) => {
    const text = doc.base.text
      .split("\n")
      .map((line: string, i: number) => (i === at ? `Meet within ${word} days.` : line))
      .join("\n");
    const changes = [{ doc: doc.id, baseSha: doc.base.sha, text }];
    const res = await post(request, AUTHOR, "/api/propose", { set, title: `Within ${word}`, sections: [], changes });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()) as { id: string; number: number };
  };
  const [first, second] = [await filed("thirty", 6), await filed("sixty", 10)];
  const onPage = await browser.newPage({ baseURL: "http://127.0.0.1:8788" });
  const onText = await browser.newPage({ baseURL: "http://127.0.0.1:8788" });
  const onFull = await browser.newPage({ baseURL: "http://127.0.0.1:8788" });
  const [ownText, ownFull] = [
    await browser.newPage({ baseURL: "http://127.0.0.1:8788" }),
    await browser.newPage({ baseURL: "http://127.0.0.1:8788" }),
  ];
  try {
    await as(onPage, PEER);
    await onPage.goto(`/#/${set}/p/${first.id}`);
    await onPage.getByRole("button", { name: "Suggest wording", exact: true }).first().click();
    const sheet = onPage.getByRole("dialog", { name: "Suggest wording" });
    await sheet.getByLabel("Replacement wording").fill("Meet within forty days.");

    // The author's own edits: in the full editor, and on the Text screen, once on a page that will not have read the chair's change.
    await as(ownFull, AUTHOR);
    await ownFull.goto(`/#/${set}/p/${second.id}`);
    await recordAction(ownFull, "Edit");
    const editor = ownFull.getByRole("dialog", { name: `Edit #${second.id}` });
    await editor.getByLabel("Your wording").first().fill("Meet within seventy days.");

    for (const page of [onText, onFull, ownText]) {
      await as(page, page === onText ? PEER : AUTHOR);
      await page.goto(`/#/${set}/text`);
      // Before the session arrives the click opens the note, not the editor.
      await expect(page.getByRole("button", { name: /^Signed in as/ })).toBeVisible();
      await page.locator(`.doc ins[data-owners="${first.id}"]`).first().click();
      await page.getByRole("textbox", { name: "Wording of this paragraph" }).fill("Meet within fifty days.");
    }

    // Each page has read the new revision before its words are sent; listened for first, or a read made at once would be missed.
    const rereads = [onPage, onText, onFull, ownFull].map((page) =>
      page.waitForResponse(async (r) => {
        if (!r.url().includes("/api/snapshot") || r.status() !== 200) return false;
        const fresh = (await r.json()).sets.find((s: { id: string }) => s.id === set);
        return fresh.proposals.find((p: { id: string }) => p.id === first.id).revision === 2;
      }),
    );
    for (const [of, to] of [
      [second, first],
      [first, second],
    ] as const) {
      const related = await post(request, CHAIR, `/api/proposal/${of.number}/alternatives`, { set, expectedRev: 1, alternatives: [to.id] });
      expect(related.status(), await related.text()).toBe(201);
    }
    // A read that is not yet due is skipped, so the focus comes again until one is made.
    const nudge = setInterval(() => {
      for (const page of [onPage, onText, onFull, ownFull])
        void page.evaluate(() => window.dispatchEvent(new Event("focus"))).catch(() => {});
    }, 500);
    await Promise.all(rereads).finally(() => clearInterval(nudge));

    await sheet.getByRole("button", { name: "Save suggested wording" }).click();
    await expect(onPage.getByText("Suggested wording saved. Only people on the committee can see it.")).toBeVisible();
    const card = onText.getByRole("region", { name: "Your change" });
    await expect(card.getByText("changed while you were typing")).toHaveCount(0);
    // Without the author's name where an earlier test left the instance redacted.
    await card.getByRole("button", { name: /^Suggest( to .+)?$/ }).click();
    await expect(onText.getByText(/^Sent( to .+)?\.$/)).toBeVisible();
    // The full editor carries the same words on.
    await onFull.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Open in the full editor" }).click();
    await expect(onFull.getByRole("textbox", { name: /^Your wording/ }).first()).toHaveValue("Meet within fifty days.");

    // An author's save writes the competing versions back: the chair's stay.
    await editor.getByRole("button", { name: "Save edit" }).click();
    await expect(editor).toHaveCount(0);
    const own = ownText.getByRole("region", { name: "Your change" });
    await own.getByRole("button", { name: "Save", exact: true }).click();
    await expect(own.getByRole("alert")).toContainText(`#${first.id} was changed meanwhile, but not its wording.`);
    await own.getByRole("button", { name: "Save", exact: true }).click();
    await expect(own).toHaveCount(0);
    const after = (await (await request.get("/api/snapshot", { headers })).json()).sets.find((s: { id: string }) => s.id === set);
    const now = (id: string) => after.proposals.find((p: { id: string }) => p.id === id);
    expect(now(first.id)).toMatchObject({ revision: 3, alternatives: [second.id] });
    expect(now(second.id)).toMatchObject({ revision: 3, alternatives: [first.id] });
    expect(JSON.stringify([now(first.id).edits, now(second.id).edits])).toMatch(/fifty.*seventy/);
  } finally {
    await onPage.close();
    await onText.close();
    await onFull.close();
    await ownText.close();
    await ownFull.close();
  }
});

test("publishes and compares a Draft, Final and Supplement on the real Worker", async ({ page, browser, request }, testInfo) => {
  test.setTimeout(90_000);
  const set = "publication";
  const readerEmail = "edition-reader@e2e.example";
  const config = `v: 2
id: publication
name: Publication Committee
short: Publications
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true, decided: true, roles: [chair] }
template:
  - { heading: Justification, role: rationale, required: true }
`;
  const original = "# Bylaws\n\n## Article I. Meetings\n\nThe deadline is ten days.\n";
  const response = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": original } });
  expect(response.status(), await response.text()).toBe(201);
  sql(`INSERT INTO members (fingerprint, name, created_at) VALUES ('${fingerprint(readerEmail)}', 'Edition Reader', '2026-11-28');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', '${set}', 'chair'), ('${fingerprint(readerEmail)}', '${set}', 'member')`);
  const long = Array.from(
    { length: 48 },
    (_, i) => `Paragraph ${i + 1}. The committee considered the available dates and gave members time to respond.`,
  ).join("\n\n");
  const recommend = async (title: string, word: string, explain: string) => {
    const filed = await post(request, ADMIN_EMAIL, "/api/propose", {
      set,
      title,
      sections: [{ heading: "Justification", text: explain }],
      changes: [{ doc: "bylaws", baseSha: createHash("sha256").update(original).digest("hex"), text: original.replace("ten", word) }],
    });
    expect(filed.status(), await filed.text()).toBe(201);
    const { number, id } = await filed.json();
    const considering = await post(request, ADMIN_EMAIL, "/api/status", { set, number, event: "consider", expectedRev: 1 });
    expect(considering.status(), await considering.text()).toBe(201);
    const vote = await post(request, ADMIN_EMAIL, "/api/status", {
      set,
      number,
      event: "status",
      status: "recommended",
      tally: { yes: 9, no: 3, abstain: 1 },
      expectedRev: 1,
    });
    expect(vote.status(), await vote.text()).toBe(201);
    return id as string;
  };
  const a = await recommend("Extend the deadline", "twenty", long);
  await as(page, ADMIN_EMAIL);
  const live = `/#/${set}/reports`;
  const publish = async (slug: string, name: string, designation?: string) => {
    await page.goto(live);
    await page.reload();
    await page.getByRole("button", { name: "Publish edition…" }).click();
    const dialog = page.getByRole("dialog", { name: "Publish edition" });
    if (designation) await dialog.getByLabel("Designation").selectOption(designation);
    await dialog.getByLabel("Title").fill(name);
    await dialog.getByLabel("Date").fill("2026-11-24");
    const written = page.waitForResponse((res) => res.url().endsWith("/api/editions") && res.request().method() === "POST");
    await dialog.getByRole("button", { name: "Confirm publication" }).click();
    const published = await written;
    expect(published.status(), await published.text()).toBe(201);
    await expect(page).toHaveURL(new RegExp(`reports/${slug}$`));
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  };
  await publish("2027-draft-1", "Town hall packet");
  await expect(page.getByRole("radio", { name: "Full text as amended", exact: true })).toBeVisible();
  await expect(page.locator(".published-edition")).toContainText("twenty days");
  await page.pdf({ path: testInfo.outputPath("draft.pdf"), displayHeaderFooter: false, preferCSSPageSize: true });

  const b = await recommend("Choose a different deadline", "thirty", "Alternative deadline rationale.");
  const proposals = "/#/" + set + "/proposals";
  const ranking = page.getByRole("button", { name: "Committee ranking" });
  await as(page, MEMBER_EMAIL);
  await page.goto(proposals);
  await page.reload();
  await expect(page.getByRole("button", { name: "New proposal" })).toHaveCount(0);
  await expect(ranking).toHaveCount(0);
  expect(
    (
      await request.get("/api/rankings?set=" + set, { headers: { "cf-access-jwt-assertion": await tokenFor(request, MEMBER_EMAIL) } })
    ).status(),
  ).toBe(403);
  await as(page, ADMIN_EMAIL);
  await page.reload();
  await page.getByRole("button", { name: "Set report order" }).click();
  await expect(page.getByRole("button", { name: "Sort by committee ranking" })).toBeDisabled();
  await expect(page.getByText("No member has ranked the package yet.")).toBeVisible();
  await page.keyboard.press("Escape");
  await as(page, readerEmail);
  await page.reload();
  await ranking.click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Move #" + a + " down").click();
  await sheet
    .getByRole("listitem")
    .filter({ hasText: "#" + a })
    .getByRole("button", { name: /^Leave/ })
    .click();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden();
  expect((await post(request, ADMIN_EMAIL, "/api/rankings", { set, order: [b, a], out: [] })).status()).toBe(201);
  await as(page, ADMIN_EMAIL);
  await page.reload();
  await ranking.click();
  await expect(sheet.getByRole("columnheader")).toHaveCount(6);
  await expect(sheet.locator("tbody tr").first()).toContainText("Choose a different deadline");
  await expect(sheet.locator("tbody tr").last().locator("td").last()).toHaveText("1");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Set report order" }).click();
  await sheet.getByRole("button", { name: "Sort by committee ranking" }).click();
  await expect(sheet.locator("li").first()).toContainText("Choose a different deadline");
  const served = await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } });
  expect((await served.json()).sets.find((s: SetSnapshot) => s.id === set).config.report_order).toBeUndefined();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Set report order" }).click();
  await expect(sheet.locator("li").first()).toContainText("Extend the deadline");
  await page.keyboard.press("Escape");
  await publish("2027-final", "Convention packet", "final");
  await expect(page.getByRole("radio", { name: "Full text as amended", exact: true })).toHaveCount(0);
  await expect(page.getByText(/Full text as amended omitted.*conflict with each other/)).toBeVisible();
  const c = await recommend("Offer a late substitute", "forty", "Late recommendation rationale.");
  await publish("2027-supplement-1", "Late supplement");
  await expect(page.getByRole("link", { name: "Final edition" })).toHaveAttribute("href", new RegExp(`#/${set}/reports/2027-final$`));
  await expect(page.getByRole("heading", { name: `#${c} — Offer a late substitute` })).toBeVisible();
  await expect(page.getByRole("heading", { name: `#${a} — Extend the deadline` })).toHaveCount(0);
  await expect(page.getByText("Late recommendation rationale.")).toBeVisible();
  await expect(page.locator("del").first()).toHaveText("ten");
  await expect(page.locator("ins").first()).toHaveText("forty");
  await page.pdf({ path: testInfo.outputPath("supplement.pdf"), displayHeaderFooter: false, preferCSSPageSize: true });
  await page.getByRole("radio", { name: "Complete report" }).check({ force: true });
  await expect(page.getByRole("heading", { name: `#${b} — Choose a different deadline` })).toBeVisible();

  const reader = await browser.newPage({ baseURL: "http://127.0.0.1:8788", viewport: { width: 390, height: 844 } });
  try {
    await as(reader, readerEmail);
    await reader.goto(`${live}/2027-draft-1`);
    await expect(reader.getByRole("heading", { level: 1, name: "Town hall packet" })).toBeVisible();
    await expect(reader.locator(".published-edition")).toContainText("twenty days");
    await expect(reader.locator(".published-edition")).not.toContainText("thirty days");
    await reader.goto(`${live}/compare/2027-final/2027-supplement-1`);
    await expect(reader.getByRole("heading", { name: "Compare editions" })).toBeVisible();
    await expect(reader.getByText(new RegExp(`^#${c} — .*: added$`))).toBeVisible();
    expect(await reader.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await reader.goto(`${live}/latest`);
    await expect(reader.getByRole("heading", { level: 1, name: "Late supplement" })).toBeVisible();
  } finally {
    await reader.close();
  }
});

test("Publish re-reads the record before the first Confirm", async ({ page, request }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/reports");
  await expect(page.getByRole("button", { name: "Publish edition…" })).toBeVisible();
  // Another session writes after this tab loaded.
  const written = await post(request, ADMIN_EMAIL, "/api/comment", { set: "birthday-party", number: 1, body: "While you were away." });
  expect(written.status()).toBe(201);
  const headers = { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) };
  const { revision } = await (await request.get("/api/snapshot", { headers })).json();
  let sent: number | undefined;
  await page.route("**/api/editions", (route) => {
    sent = route.request().postDataJSON().expectedRevision;
    return route.abort();
  });
  await page.getByRole("button", { name: "Publish edition…" }).click();
  await page.getByRole("dialog", { name: "Publish edition" }).getByRole("button", { name: "Confirm publication" }).click();
  await expect.poll(() => sent).toBe(revision);
});

test("the chair records a carried cut and corrects a count; a member sees neither control, and both survive a reload", async ({ page }) => {
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/birthday-party/p/6");
  await openVote(page, "6");
  const step = stepOn(page, "6");
  await step.getByRole("button", { name: "Recommended", exact: true }).click();
  await step.getByRole("textbox", { name: "Yes" }).fill("9");
  await step.getByRole("textbox", { name: "No", exact: true }).fill("2");
  await step.getByRole("textbox", { name: "Abstain" }).fill("1");
  await step.getByRole("button", { name: "Record count" }).click();
  await expect(page.getByRole("status").filter({ hasText: "#6 recorded as Recommended" })).toHaveCount(1);

  await recordAction(page, "Record a placement vote");
  const place = page.getByRole("dialog", { name: "Record a placement vote" });
  await place.getByLabel("Question as put").fill("Remove #6 from the report");
  await place.getByRole("group", { name: "If it carried, the item goes to" }).getByText("Removed from the report", { exact: true }).click();
  await expect(place.getByRole("button", { name: "Record placement vote" })).toBeDisabled(); // the result is stated, never assumed
  await place.getByRole("group", { name: "Result" }).getByText("Carried", { exact: true }).click();
  await place.getByRole("group", { name: "How it was decided" }).getByText("Count", { exact: true }).click();
  await place.getByLabel(/^Yes\b/).fill("7");
  await place.getByLabel(/^No\b/).fill("2");
  await place.getByRole("button", { name: "Record placement vote" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Placement vote recorded." })).toHaveCount(1);
  await expect(page.locator(".head .chip", { hasText: "Recommended" })).toContainText("removed from report");

  await step.getByRole("button", { name: "Correct the record", exact: true }).click();
  await step.getByRole("textbox", { name: "Yes" }).fill("8");
  await step.getByRole("textbox", { name: "No", exact: true }).fill("3");
  await step.getByLabel("Why?").fill("Miscopied from the minutes");
  await step.getByLabel("Where the right count is recorded").fill("Minutes p. 2");
  await step.getByRole("button", { name: "Save the correction" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Count on #6 corrected. The decision is unchanged." })).toHaveCount(1);

  await as(page, MEMBER_EMAIL);
  await page.reload();
  await expect(page.getByRole("list", { name: "Placement" })).toContainText(
    "Remove #6 from the report · removed from the report · carried · 7 yes, 2 no, 0 abstain",
  );
  await expect(page.getByText(/Count corrected to 8 yes, 3 no, 1 abstain · Miscopied from the minutes/)).toBeVisible();
  await expect(page.getByText("9 yes, 2 no, 1 abstain")).toBeVisible();
  await expect(page.getByRole("button", { name: "Record a placement vote", includeHidden: true })).toHaveCount(0);
  await expect(step).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Correct the count/ })).toHaveCount(0);
});

test("a member supplies a blank report explanation after the vote, the chair accepts it, and the Report and frozen edition print it", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const set = "rationale";
  const writerEmail = "rationale-writer@e2e.example";
  const config = `v: 2
id: rationale
name: Rationale Committee
short: Rationale
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true, decided: true, roles: [chair] }
template:
  - { heading: Justification, role: rationale, required: true }
`;
  const original = "# Bylaws\n\n## Article I. Meetings\n\nThe deadline is ten days.\n";
  // Names shown first; redaction is checked at the end.
  sql("UPDATE instance_settings SET visibility = 'public', data_version = data_version + 1 WHERE id = 1");
  const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": original } });
  expect(imported.status(), await imported.text()).toBe(201);
  sql(`INSERT INTO members (fingerprint, name, created_at) VALUES ('${fingerprint(writerEmail)}', 'Rationale Writer', '2026-11-28');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', '${set}', 'chair'), ('${fingerprint(writerEmail)}', '${set}', 'member')`);
  // Filed by the writer: only a proposal's author and the chair are offered the "Suggest report text" box.
  const filed = await post(request, writerEmail, "/api/propose", {
    set,
    title: "Extend the deadline",
    sections: [],
    changes: [{ doc: "bylaws", baseSha: createHash("sha256").update(original).digest("hex"), text: original.replace("ten", "twenty") }],
  });
  expect(filed.status(), await filed.text()).toBe(201);
  const { number, id } = await filed.json();
  const recommend = async () => {
    const vote = await post(request, ADMIN_EMAIL, "/api/status", {
      set,
      number,
      event: "status",
      status: "recommended",
      tally: { yes: 9, no: 3, abstain: 1 },
      expectedRev: 1,
    });
    expect(vote.status(), await vote.text()).toBe(201);
    return (await vote.json()).event as number;
  };
  expect((await post(request, ADMIN_EMAIL, "/api/status", { set, number, event: "consider", expectedRev: 1 })).status()).toBe(201);
  const decision = await recommend();
  const revision = async () =>
    (await (await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } })).json())
      .revision as number;
  const publish = async (slug: string) =>
    post(request, ADMIN_EMAIL, "/api/editions", {
      set,
      expectedRevision: await revision(),
      slug,
      title: slug,
      designation: "draft",
      date: "2026-11-28",
      composite: { included: true },
    });

  // Blank: publication refuses, naming the heading.
  const refused = await publish("2027-draft-1");
  expect(refused.status()).toBe(422);
  expect(await refused.text()).toContain("Justification");

  // A second member supplies the explanation from the proposal page.
  await as(page, writerEmail);
  await page.goto(`/#/${set}/p/${id}`);
  const section = page.getByRole("region", { name: "Report explanation" });
  await expect(section).toContainText("Blank in the voted wording");
  await section.getByLabel("Report text for Justification").fill("PENDING-SENTINEL: twenty days gives members time to respond.");
  await section.getByRole("button", { name: /^Send to the committee/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sent to the committee." })).toContainText("Sent to the committee.");
  await expect(section.getByRole("list", { name: "Proposed text for Justification" })).toContainText(
    /Rationale Writer[\s\S]*Waiting for the chair/,
  );

  // Pending text is committee-only: someone with no role in this set reads neither it nor its author.
  const outsider = await tokenFor(request, MEMBER_EMAIL);
  const snapshot = await (await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": outsider } })).text();
  expect(snapshot).not.toContain("PENDING-SENTINEL");
  expect(
    (
      await request.get(`/api/report-rationales?set=${set}&number=${number}`, { headers: { "cf-access-jwt-assertion": outsider } })
    ).status(),
  ).toBe(403);
  expect((await publish("2027-draft-1")).status()).toBe(422); // pending text does not make it publishable

  // The chair accepts it, by keyboard.
  await as(page, ADMIN_EMAIL);
  await page.reload();
  const accept = section.getByRole("button", { name: /^Use in the Report in place of Justification \(from Rationale Writer\)/ });
  await accept.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Accepted for the Report." })).toContainText("Accepted for the Report.");
  await expect(section).toContainText("Accepted after the vote by E2E Admin");
  await expect(section.getByRole("list", { name: "Proposed text for Justification" })).toContainText("In the Report · for revision 1");
  await expect(section.getByRole("list", { name: "Proposed text for Justification" })).toContainText("accepted by E2E Admin");

  // The check clears, and the frozen edition prints the same words; the voted revision stays blank.
  const published = await publish("2027-draft-1");
  expect(published.status(), await published.text()).toBe(201);
  const edition = await (
    await request.get(`/api/editions/${set}/2027-draft-1`, { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } })
  ).json();
  expect(edition.proposals[0].body).toEqual([
    { heading: "Justification", text: "PENDING-SENTINEL: twenty days gives members time to respond." },
  ]);
  expect(edition.proposals[0].rationales[0].acceptedBy).toBe("E2E Admin");
  await page.goto(`/#/${set}/reports/2027-draft-1`);
  await expect(page.locator(".published-edition")).toContainText("twenty days gives members time to respond.");
  await expect(page.locator(".published-edition")).toContainText("Explanation accepted after the vote by E2E Admin");
  const live = await (
    await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } })
  ).json();
  expect(live.sets.find((s: { id: string }) => s.id === set).proposals[0].body).toEqual([]);

  // A correction pending at a reconsideration goes out of date: the new decision needs its own explanation.
  const writer = await browser.newPage({ baseURL: "http://127.0.0.1:8788" });
  try {
    await as(writer, writerEmail);
    await writer.goto(`/#/${set}/p/${id}`);
    const mine = writer.getByRole("region", { name: "Report explanation" });
    await mine
      .getByLabel("Report text for Justification (replaces the text above in the Report)")
      .fill("A correction written before the reconsideration.");
    await mine.getByRole("button", { name: /^Send to the committee/ }).click();
    await expect(writer.getByRole("status").filter({ hasText: "Sent to the committee." })).toContainText("Sent to the committee.");
  } finally {
    await writer.close();
  }
  expect(
    (
      await post(request, ADMIN_EMAIL, "/api/status", {
        set,
        number,
        event: "status",
        reconsidersEventId: decision,
        note: "Moved and carried",
      })
    ).status(),
  ).toBe(201);
  await recommend();
  await page.goto(`/#/${set}/p/${id}`);
  await page.reload();
  await expect(section.getByRole("list", { name: "Proposed text for Justification" })).toContainText("Out of date");
  await expect(section.getByRole("list", { name: "Proposed text for Justification" })).toContainText("No longer in the Report");
  await expect(section.getByRole("button", { name: /^Use in the Report in place of/ })).toHaveCount(0);
  await expect(section).toContainText("Blank in the voted wording");

  // Redacted: the snapshot and the edition name nobody; the committee's own read still does.
  sql("UPDATE instance_settings SET visibility = 'redacted', data_version = data_version + 1 WHERE id = 1");
  const admin = { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) };
  const redacted = await (await request.get(`/api/editions/${set}/2027-draft-1`, { headers: admin })).text();
  expect(redacted).not.toContain("E2E Admin");
  expect(redacted).toContain("Committee member");
  const publicRecord = await (await request.get("/api/snapshot", { headers: admin })).text();
  expect(publicRecord).not.toContain("Rationale Writer");
  expect(publicRecord).not.toContain("E2E Admin");
});

test("a placement vote or an opened vote whose decision above changed meanwhile is refused whole, and opening asks again on the decision that stands now", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const set = "stale";
  const config = `v: 2
id: stale
name: Stale Sheet Committee
short: Stale
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true, decided: true, roles: [chair] }
`;
  const original = "# Bylaws\n\n## Article I. Meetings\n\nThe deadline is ten days.\n";
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": original } });
  expect(imported.status(), await imported.text()).toBe(201);
  sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', '${set}', 'chair')`);
  const proposed = original.replace("ten", "twenty");
  const filed = await post(request, ADMIN_EMAIL, "/api/propose", {
    set,
    title: "Extend the deadline",
    sections: [],
    changes: [{ doc: "bylaws", baseSha: sha(original), text: proposed }],
  });
  expect(filed.status(), await filed.text()).toBe(201);
  const { number, id } = await filed.json();
  const amended = await post(request, ADMIN_EMAIL, "/api/propose", {
    set,
    parent: number,
    title: "Thirty instead",
    sections: [],
    changes: [{ doc: "bylaws", baseSha: sha(proposed), text: proposed.replace("twenty", "thirty") }],
  });
  expect(amended.status(), await amended.text()).toBe(201);
  const amendment = (await amended.json()).id as string;
  const recommend = async () => {
    const vote = await post(request, ADMIN_EMAIL, "/api/status", {
      set,
      number,
      event: "status",
      status: "recommended",
      tally: { yes: 9, no: 3, abstain: 1 },
      expectedRev: 1,
    });
    expect(vote.status(), await vote.text()).toBe(201);
    return (await vote.json()).event as number;
  };
  /** Another chair, in another tab: reconsider the standing recommendation and recommend it again on the same wording. */
  const replace = async (decision: number) => {
    expect(
      (
        await post(request, ADMIN_EMAIL, "/api/status", {
          set,
          number,
          event: "status",
          reconsidersEventId: decision,
          note: "Moved and carried",
        })
      ).status(),
    ).toBe(201);
    return recommend();
  };
  let decision = await recommend();
  await as(page, ADMIN_EMAIL);

  // A cut vote opened on one recommendation is refused after it was replaced by an identical one; the new one stays in the report.
  await page.goto(`/#/${set}/p/${id}`);
  await recordAction(page, "Record a placement vote");
  const place = page.getByRole("dialog", { name: "Record a placement vote" });
  await place.getByLabel("Question as put").fill(`Remove #${id} from the report`);
  await place.getByRole("group", { name: "If it carried, the item goes to" }).getByText("Removed from the report", { exact: true }).click();
  await place.getByRole("group", { name: "Result" }).getByText("Carried", { exact: true }).click();
  await place.getByRole("group", { name: "How it was decided" }).getByText("By consensus", { exact: true }).click();
  decision = await replace(decision);
  await place.getByRole("button", { name: "Record placement vote" }).click();
  await expect(page.getByRole("alert")).toContainText("The committee's decision changed since you started this.");
  await page.reload();
  await expect(page.locator(".head .chip", { hasText: "Recommended" })).not.toContainText("removed from report");
  await expect(page.getByRole("list", { name: "Placement" })).toHaveCount(0);

  // The step said which decision opening this vote reopens; that decision is replaced after the click, before its write arrives. Replacing it
  // before the click races the page's own reads: one still in flight would bring the new decision, and the vote would rightly open.
  await page.goto(`/#/${set}/p/${amendment}`);
  const step = stepOn(page, amendment);
  await expect(step).toContainText(`Taking this up reopens #${id}, which is decided.`);
  await page.route(
    "**/api/status",
    async (route) => {
      decision = await replace(decision);
      await route.continue();
    },
    { times: 1 },
  );
  await step.getByRole("button", { name: "Open the vote", exact: true }).click();
  await expect(step.getByRole("alert")).toContainText("What opening this vote reopens has changed. Check it, then open the vote again.");
  await expect(step).toContainText(`Taking this up reopens #${id}, which is decided.`);
  const snapshot = await (
    await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } })
  ).json();
  const parent = snapshot.sets.find((s: { id: string }) => s.id === set).proposals.find((p: { id: string }) => p.id === id);
  expect(parent.locked).toBe(true); // nothing was reopened
  expect(parent.statusHistory.at(-1).id).toBe(String(decision));
  await openVote(page, amendment);
  await page.goto(`/#/${set}/p/${id}`);
  await expect(page.getByRole("region", { name: "Stage and decision" })).toContainText("Vote open");

  // The amendment is held over; a member who opens it later reads the date and the reason.
  await page.goto(`/#/${set}/p/${amendment}`);
  await step.getByRole("button", { name: "Hold over", exact: true }).click();
  await step.getByLabel("Hold over until").fill("2099-01-07");
  await step.getByLabel("Why?").fill("The bylaws counsel is away");
  await step.getByRole("button", { name: "Hold over", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: `#${amendment} held over until 7 Jan 2099` })).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("complementary", { name: "Actions and history" })).toContainText("The bylaws counsel is away");
});

// New term against the real Worker, on its own set so the rest of this file is untouched. The published text changes another line, so the
// item carried to be ratified is behind; Update all brings it onto the new text (a passed-first item is decided yet updated) and the Report prints.
test("New term imports the published text, closes the cycle carrying one item to ratify, and Update all lets the Report print it", async ({
  page,
  request,
}) => {
  const TEXT = "# NT Bylaws\n\n## Article I – Name\n\nOne.\nTwo.\nThree.\nFour.\nFive.\n";
  const config = `v: 2
id: nt
name: New Term Committee
short: NT
cycle: "2027"
convention: { name: "Spring Convention", date: "2027-04-15" }
documents:
  - { id: bylaws, file: bylaws.md, title: NT Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: ratify, label: To ratify, applies_to: [proposal], decided: true, in_package: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
`;
  expect((await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": TEXT } })).status()).toBe(201);
  sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', 'nt', 'chair')`);
  const baseSha = createHash("sha256").update(TEXT).digest("hex");
  const filed = await post(request, ADMIN_EMAIL, "/api/propose", {
    set: "nt",
    title: "Spanish one",
    sections: [],
    changes: [{ doc: "bylaws", baseSha, text: TEXT.replace("One.", "Uno.") }],
  });
  expect(filed.status()).toBe(201);
  const { number, id: oldId } = (await filed.json()) as { number: number; id: string };
  // The closing year has its Final: the new year must start at Draft 1 all the same.
  const vote = await post(request, ADMIN_EMAIL, "/api/status", {
    set: "nt",
    number,
    event: "status",
    status: "ratify",
    expectedRev: 1,
    withoutObjection: true,
  });
  expect(vote.status(), await vote.text()).toBe(201);
  const { revision } = await (
    await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } })
  ).json();
  const final = await post(request, ADMIN_EMAIL, "/api/editions", {
    set: "nt",
    expectedRevision: revision,
    slug: "2027-final",
    title: "Convention packet",
    designation: "final",
    date: "2026-11-30",
    composite: { included: true },
  });
  expect(final.status(), await final.text()).toBe(201);

  await as(page, ADMIN_EMAIL);
  await page.goto("/#/nt/admin");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download a backup" }).click();
  await download;
  await page.getByLabel("Published text, NT Bylaws").fill(TEXT.replace("Four.", "Vier."));
  await page.getByLabel("Adopted (when and by whom), NT Bylaws").fill("2026-12-01 (Special meeting)");
  const confirm = page.getByLabel("I checked the difference; import this text.");
  if (await confirm.isVisible()) await confirm.check();
  await page.getByRole("button", { name: "Import NT Bylaws" }).click();
  await expect(page.getByText("Done: the published text is imported.")).toBeVisible();

  await page.getByLabel("New cycle").fill("2029");
  await page
    .getByRole("group", { name: `Carry or close #${oldId}`, exact: true })
    .getByText("Carry", { exact: true })
    .click();
  await page.getByLabel("It passed the first of the two votes it needs: carry it to be ratified").check();
  await page.getByRole("button", { name: "Close the cycle…" }).click();
  await page.getByRole("dialog", { name: "Close the cycle?" }).getByRole("button", { name: "Close the cycle" }).click();
  const done = page.getByText(/^Done: 1 proposal closed; the cycle is now 2029\. Carried forward: #\w+ as #\w+\.$/);
  await expect(done).toBeVisible();
  await expect(page.getByText("Finished checking for updates.")).toBeVisible();
  const id = /as #(\w+)\.$/.exec((await done.textContent()) ?? "")![1]!;

  await page.goto(`/#/nt/p/${id}`);
  // The old proposal is in the record, so the line links it; that it passed first is the next line's to say.
  const origin = page.locator("p.meta").filter({ hasText: /^\s*Carried forward from #A\s+\(2027\)/ });
  await expect(origin.getByRole("link", { name: "#A", exact: true })).toBeVisible();
  await expect(page.getByText("Passed first in 2027: up for ratification as it stands")).toBeVisible();
  for (const name of ["Edit", "Amend", "Try out a wording", "Record as agreed wording"])
    await expect(page.getByRole("button", { name, exact: true, includeHidden: true })).toHaveCount(0);

  await page.goto("/#/nt/reports");
  await expect(page.getByRole("heading", { name: "On an earlier text" })).toHaveCount(0);
  const report = page.locator("article", { has: page.getByRole("heading", { name: `#${id} — Spanish one` }) });
  await expect(report).toContainText("Uno.");
  await expect(page.getByRole("button", { name: "Print" })).toBeVisible();

  await expect(page.getByRole("region", { name: "Previous years" }).getByRole("link", { name: "Convention packet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Latest edition" })).toHaveCount(0);
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  await expect(dialog.getByLabel("Designation").getByRole("option")).toHaveText(["Draft", "Final"]);
  await dialog.getByRole("button", { name: "Confirm publication" }).click();
  await expect(page).toHaveURL(/#\/nt\/reports\/2029-draft-1$/);
  await expect(page.getByRole("heading", { level: 1, name: "Draft 1" })).toBeVisible();
  await expect(page.getByText("It does not say what was adopted.")).toHaveCount(0);
  await page.goto("/#/nt/reports/2027-final");
  await expect(page.getByText(/^This is an edition of the committee’s 2027 report\. It does not say what was adopted\./)).toBeVisible();
});

test("New term archives the outgoing roster and proposal history after reload, then clears roles and Access", async ({ page, request }) => {
  const set = "nt-archive";
  const outgoing = "outgoing@e2e.example";
  const original = "# Archive Bylaws\n\n## Article I – Name\n\nOne.\nTwo.\nThree.\nFour.\nFive.\n";
  const config = `v: 2
id: ${set}
name: Archive Committee
short: Archive
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Archive Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], decided: true, in_package: true }
`;
  expect((await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": original } })).status()).toBe(201);
  sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', '${set}', 'chair')`);
  const policyUrl = "http://127.0.0.1:8791/policy";
  const {
    result: { include },
  } = await (await request.get(policyUrl)).json();
  await request.put(policyUrl, { data: { include: [...include, { email: { email: outgoing } }] } });
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(outgoing)}', 'Outgoing Member', 0, '2026-11-18T00:00:00Z');
    INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(outgoing)}', '${set}', 'chair')`);
  const filed = await post(request, ADMIN_EMAIL, "/api/propose", {
    set,
    title: "Spanish one",
    sections: [],
    changes: [{ doc: "bylaws", baseSha: createHash("sha256").update(original).digest("hex"), text: original.replace("One.", "Uno.") }],
  });
  expect(filed.status()).toBe(201);
  const { number, id } = await filed.json();
  const recommendation = await post(request, ADMIN_EMAIL, "/api/status", {
    set,
    number,
    event: "status",
    status: "recommended",
    expectedRev: 1,
    withoutObjection: true,
  });
  expect(recommendation.status(), await recommendation.text()).toBe(201);

  const revision = (
    await (await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } })).json()
  ).revision;
  const edition = await post(request, ADMIN_EMAIL, "/api/editions", {
    set,
    expectedRevision: revision,
    slug: "2027-draft-1",
    title: "Convention packet",
    designation: "draft",
    date: "2026-11-30",
    composite: { included: true },
  });
  expect(edition.status(), await edition.text()).toBe(201);

  await page.context().setExtraHTTPHeaders({ "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL), "x-e2e-policy": "on" });
  await page.goto(`/#/${set}/admin`);
  const restore = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download a backup", exact: true }).click();
  await restore;
  await page.getByLabel("Published text, Archive Bylaws").fill(original.replace("Four.", "Vier."));
  await page.getByLabel("Adopted (when and by whom), Archive Bylaws").fill("2026-12-01 (Special meeting)");
  await page.getByRole("button", { name: "Import Archive Bylaws" }).click();
  await expect(page.getByText("Done: the published text is imported.")).toBeVisible();
  await page.getByLabel("New cycle", { exact: true }).fill("2029");
  await page
    .getByRole("group", { name: `Carry or close #${id}`, exact: true })
    .getByText("Carry", { exact: true })
    .click();
  await page.getByLabel(`What became of #${id}`, { exact: true }).fill("Not reached");
  await page.getByRole("button", { name: "Close the cycle…" }).click();
  await page.getByRole("dialog", { name: "Close the cycle?" }).getByRole("button", { name: "Close the cycle", exact: true }).click();
  await expect(page.getByText(/^Done: 1 proposal closed; the cycle is now 2029/)).toBeVisible();
  // The close-time archive must use the old recommendation wording, even after another tab edits the label.
  sql(`UPDATE sets SET config_json = json_set(config_json, '$.statuses[2].label', 'Renamed recommendation') WHERE id = '${set}';
    UPDATE sets SET config_json = json_set(config_json, '$.cycle', '2029 revised') WHERE id = '${set}';
    UPDATE instance_settings SET data_version = data_version + 1 WHERE id = 1`);
  const asOutgoing = { "cf-access-jwt-assertion": await tokenFor(request, outgoing) };
  expect(await (await request.get(`/api/members?set=${set}`, { headers: asOutgoing })).json()).not.toHaveProperty("newTerm");
  const privilegedRead = await page.request.get(`/api/members?set=${set}`);
  const recovered = (await privilegedRead.json()).newTerm;
  expect(recovered).toMatchObject({ cycle: "2029", cleared: false });
  expect(recovered).not.toHaveProperty("report");
  await page.reload();

  const archive = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download cycle archive" }).click();
  const file = await archive;
  expect(file.suggestedFilename()).toBe("nt-archive-2027-archive.zip");
  const entry = (name: string) => execFileSync("unzip", ["-p", archivePath, name], { encoding: "utf8" });
  const archivePath = (await file.path())!;
  expect(entry("handover.md")).toContain("Not reached");
  expect(entry("handover.md")).toContain("Carried forward as");
  expect(entry("report.md")).not.toContain("Renamed recommendation");
  expect(entry("report.md")).toMatch(/## Recommended proposals[\s\S]*### #A — Spanish one/);
  expect(entry("editions/2027-draft-1-notice.md")).toContain("Spanish one");
  expect(entry("editions/2027-draft-1-composite.md")).toContain("Uno.");
  expect(entry("proposals.md")).toContain("Note: Not reached");
  expect(entry("proposals.md")).toContain("    Uno.");
  const backup = JSON.parse(entry("backup.json"));
  expect(backup.members.some((p: { name: string }) => p.name === "Outgoing Member")).toBe(true);
  expect(entry("backup.json")).not.toContain(outgoing);

  await page.getByRole("button", { name: "Clear this committee's roles…" }).click();
  await page
    .getByRole("dialog", { name: "Clear this committee's roles?" })
    .getByRole("button", { name: "Clear this committee's roles", exact: true })
    .click();
  await expect(page.getByText(/Done: committee roles cleared/)).toBeVisible();
  await expect(page.getByRole("row", { name: /Outgoing Member/ })).toHaveCount(0);
  const policy = await (await request.get(policyUrl)).json();
  expect(policy.result.include).toContainEqual({ email: { email: ADMIN_EMAIL } });
  expect(policy.result.include).not.toContainEqual({ email: { email: outgoing } });
  expect((await request.get("/api/session", { headers: { "cf-access-jwt-assertion": await tokenFor(request, outgoing) } })).status()).toBe(
    403,
  );
  await page.getByLabel("Email", { exact: true }).fill("incoming@e2e.example");
  await page.getByLabel("Name", { exact: true }).fill("Incoming Chair");
  await page.getByRole("combobox", { name: "Role in Archive Committee", exact: true }).selectOption("chair");
  await page.getByRole("button", { name: "Add person", exact: true }).click();
  await expect(page.getByRole("row", { name: /Incoming Chair/ })).toBeVisible();
  const handoff = await page.context().newPage();
  await handoff.goto(`/#/${set}/admin`);
  await handoff.getByRole("button", { name: "Confirm the rules again", exact: true }).click();
  await expect(handoff.getByText("Done: rules re-confirmed and incoming chair assigned.")).toBeVisible();
  await handoff.getByRole("button", { name: "Start another new term" }).click();
  await handoff.reload();
  await expect(handoff.getByRole("button", { name: "Download a backup", exact: true })).toBeEnabled();
  await handoff.close();
  const transition = backup.sets.find((row: { id: string }) => row.id === set);
  const retried = await request.post("/api/members", {
    data: {
      action: "clear-set",
      set,
      expectedDataVersion: backup.instanceSettings.data_version,
      transition: JSON.parse(transition.new_term_json).id,
    },
    headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL), "x-e2e-policy": "on", origin: "http://127.0.0.1:8788" },
  });
  expect([retried.status(), await retried.json()]).toEqual([409, { error: "term-advanced" }]);
  expect((await (await request.get(policyUrl)).json()).result.include).toContainEqual({ email: { email: "incoming@e2e.example" } });
  await page.goto(`/#/${set}/text/bylaws`);
  await expect(page.getByText("Vier.", { exact: true })).toBeVisible();
});

// ---- the founding chair: one new set, its chair, and its first seed, and nothing else on the instance ----
test("a founding chair imports a new set from the app, becomes its chair and seeds it", async ({ page, request }) => {
  const FOUNDER = "founder@e2e.example";
  sql(
    `INSERT INTO members (fingerprint, name, admin, founding, created_at) VALUES ('${fingerprint(FOUNDER)}', 'Fran Founder', 0, '', '2026-12-03T00:00:00Z')`,
  );
  const config = `v: 2
id: founded
name: Founded Committee
short: FC
cycle: "2027"
documents:
  - { id: platform, file: platform.md, title: Platform, kind: Platform }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template:
  - { heading: Justification, role: rationale, required: true }
`;
  await as(page, FOUNDER);
  await page.goto("/#/admin");
  await expect(page.getByRole("button", { name: "Check and import" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Instance settings" })).toHaveCount(0);
  await page.locator('input[type="file"][multiple]').setInputFiles([
    { name: "config.yml", mimeType: "text/yaml", buffer: Buffer.from(config) },
    { name: "platform.md", mimeType: "text/markdown", buffer: Buffer.from("# Platform\n\nWe like cake.\n") },
  ]);
  await page.getByRole("button", { name: "Check and import" }).click();
  await expect(page.getByRole("link", { name: "Founded Committee" })).toBeVisible();
  // The wrong file went up: the founding chair corrects it themselves while nothing rests on it.
  await page.locator('input[type="file"][multiple]').setInputFiles([
    { name: "config.yml", mimeType: "text/yaml", buffer: Buffer.from(config) },
    { name: "platform.md", mimeType: "text/markdown", buffer: Buffer.from("# Platform\n\nWe love cake.\n") },
  ]);
  await page.getByRole("button", { name: "Check and import" }).click();
  await expect
    .poll(
      async () =>
        (
          await (await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, FOUNDER) } })).json()
        ).sets.find((s: { id: string }) => s.id === "founded").documents[0].base.text,
    )
    .toContain("We love cake.");
  await page.getByLabel("Seed file (YAML)").fill(`set: founded
proposals:
  - id: "F1"
    title: Pie too
    justification: Cake alone is not enough.
    edits:
      - { find: "We love cake.", replace: "We love cake and pie." }
`);
  await page.getByRole("button", { name: "Check and seed" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Seeded 1 proposal(s)." }).first()).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Seed proposals" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Import a set" })).toHaveCount(0);
  expect(
    await (await request.get("/api/session", { headers: { "cf-access-jwt-assertion": await tokenFor(request, FOUNDER) } })).json(),
  ).toMatchObject({ admin: false, roles: { founded: "chair" }, founding: "founded" });
  expect((await post(request, FOUNDER, "/api/admin/export/start", {})).status()).toBe(403);
});

for (const winner of ["Timing", "Delivery"] as const) {
  test("separate proposals can be decided independently with " + winner + " recommended", async ({ page, request }) => {
    const set = "motion-" + winner.toLowerCase();
    const author = set + "@e2e.example";
    const notice = "Members shall receive 30 days’ notice by mail.";
    const working = "Members shall receive 50 days’ notice by email.";
    const timing = "Members shall receive 50 days’ notice by mail.";
    const delivery = "Members shall receive 30 days’ notice by email.";
    const config = [
      "v: 2",
      "id: " + set,
      "name: Filing Committee " + winner,
      "short: Filing",
      'cycle: "2027"',
      "documents:",
      "  - { id: bylaws, file: bylaws.md, title: Bylaws }",
      "statuses:",
      "  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }",
      "  - { id: pending, label: Pending, applies_to: [amendment], default: true }",
      "  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true, decided: true, roles: [chair] }",
      "  - { id: rejected, label: Rejected, applies_to: [proposal], decided: true, roles: [chair] }",
      "template:",
      "  - { heading: Justification, role: rationale, required: true }",
      "",
    ].join("\n");
    const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", {
      config,
      files: { "bylaws.md": "# Bylaws\n\n## Article I. Notice\n\n" + notice + "\n" },
    });
    expect(imported.status(), await imported.text()).toBe(201);
    sql(
      "INSERT INTO members (fingerprint, name, created_at) VALUES ('" +
        fingerprint(author) +
        "', 'Motion Author', '2026-12-11'); INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('" +
        fingerprint(author) +
        "', '" +
        set +
        "', 'member'), ('" +
        fingerprint(ADMIN_EMAIL) +
        "', '" +
        set +
        "', 'chair')",
    );
    const readSet = async (): Promise<SetSnapshot> => {
      const res = await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, author) } });
      expect(res.status()).toBe(200);
      return (await res.json()).sets.find((s: SetSnapshot) => s.id === set);
    };
    await as(page, author);
    // "Adopted text only": the sentence selected here is redrawn with its proposed changes in the default view.
    await page.goto("/#/" + set + "/text/bylaws?view=adopted");
    const open = async () => {
      await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
      await selectSentence(page, notice);
      await openFullEditor(page);
    };
    await open();
    const editor = page.getByRole("region", { name: "Propose a change" });
    await editor.getByLabel("Title").fill("Filed from the text");
    await editor.getByRole("textbox", { name: "Why?" }).fill("Fixes a typo.");
    await editor
      .getByRole("textbox", { name: /^Your wording/ })
      .first()
      .fill(working);
    await editor.getByRole("checkbox", { name: /mail.*email/ }).uncheck();
    await editor.getByLabel("Title").fill("Timing");
    await editor.getByLabel("Why?").fill("Review time.");
    await editor.getByRole("button", { name: "Prepare separate proposals" }).click();
    const first = editor.getByRole("group", { name: "Draft 1", exact: true });
    const second = editor.getByRole("group", { name: "Draft 2", exact: true });
    await second.getByLabel("Title").fill("Delivery");
    await second.getByLabel("Why?").fill("Reliable delivery.");

    if (winner === "Timing") {
      await page.route(
        "**/api/propose",
        async (route) => {
          const committed = await route.fetch();
          expect(committed.status(), await committed.text()).toBe(201);
          await route.abort("failed");
        },
        { times: 1 },
      );
    }
    await editor.getByRole("button", { name: "File 2 proposals" }).click();
    if (winner === "Timing") {
      await expect(editor.getByRole("button", { name: "Check the record" })).toBeFocused();
      expect((await readSet()).proposals).toHaveLength(1);
      await page.reload();
      await open();
      await editor.getByRole("button", { name: "Check the record" }).click();
      await expect(first.getByRole("link", { name: "Go to #A" })).toBeVisible();
      expect((await readSet()).proposals).toHaveLength(1);
      await expect(second.getByLabel("Why?")).toHaveValue("Reliable delivery.");
      await editor.getByRole("button", { name: "File remaining" }).click();
    }
    await expect(first.getByRole("link", { name: "Go to #A" })).toBeVisible();
    await expect(second.getByRole("link", { name: "Go to #B" })).toBeVisible();
    const filed = (await readSet()).proposals;
    expect(filed).toHaveLength(2);
    expect(new Set(filed.map((p) => p.number)).size).toBe(2);
    expect(filed.every((p) => p.parentId === undefined)).toBe(true);
    const kept = filed.find((p) => p.title === winner)!;
    const other = filed.find((p) => p.number !== kept.number)!;
    for (const [proposal, status] of [
      [other, "rejected"],
      [kept, "recommended"],
    ] as const) {
      const result = await post(request, ADMIN_EMAIL, "/api/status", {
        set,
        number: proposal.number,
        event: "status",
        status,
        expectedRev: 1,
        tally: status === "recommended" ? { yes: 4, no: 0, abstain: 0 } : { yes: 0, no: 4, abstain: 0 },
      });
      expect(result.status(), await result.text()).toBe(201);
      if (status === "rejected") expect((await readSet()).proposals.find((p) => p.id === kept.id)?.status).toBe("discussing");
    }
    const decided = await readSet();
    expect(decided.proposals.map((p) => p.status).sort()).toEqual(["recommended", "rejected"]);
    const recommended = decided.proposals.filter((p) => p.status === "recommended").map((p) => p.id);
    expect(mergedLines(splitlines(decided.documents[0]!.base.text), combineSet(decided, recommended).perDoc.bylaws!)).toContain(
      winner === "Timing" ? timing : delivery,
    );
  });
}

test("an admin deletes a set from the app: the Worker removes it with everything it owns, and another set stays", async ({
  page,
  request,
}) => {
  const setUp = async (id: string) => {
    const config = `v: 2
id: ${id}
name: ${id} Committee
short: ${id}
cycle: "2027"
documents:
  - { id: platform, file: platform.md, title: Platform, kind: Platform }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template:
  - { heading: Justification, role: rationale, required: true }
`;
    const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", {
      config,
      files: { "platform.md": "# Platform\n\nWe like cake.\n" },
    });
    expect(imported.status(), await imported.text()).toBe(201);
    const seeded = await post(request, ADMIN_EMAIL, "/api/admin/seed", {
      seed: `set: ${id}\nproposals:\n  - id: "P1"\n    title: Pie\n    justification: Cake alone is not enough.\n    edits:\n      - { find: "We like cake.", replace: "We like cake and pie." }\n`,
    });
    expect(seeded.status(), await seeded.text()).toBe(201);
  };
  await setUp("doomed");
  await setUp("kept");
  const sets = async () =>
    (
      (await (
        await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } })
      ).json()) as {
        sets: Array<{ id: string }>;
      }
    ).sets.map((s) => s.id);
  expect(await sets()).toEqual(expect.arrayContaining(["doomed", "kept"]));
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/admin");
  await page.getByLabel("Set to delete").selectOption("doomed");
  await page.getByRole("button", { name: "Delete…" }).click();
  const sheet = page.getByRole("dialog", { name: "Delete doomed?" });
  await sheet.getByLabel("Type doomed to confirm").fill("doomed");
  await sheet.getByRole("button", { name: "Delete doomed" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Deleted doomed." })).toHaveCount(1);
  const left = await sets();
  expect(left).not.toContain("doomed");
  expect(left).toContain("kept");
  // Gone for the Worker too, not only from the page: a second delete finds nothing.
  const again = await post(request, ADMIN_EMAIL, "/api/admin/delete-set", { set: "doomed", expectedDataVersion: 1 });
  expect(again.status()).toBe(404);
});

test("a member proposes by typing, another sees it, its author withdraws and restores it, and the chair records agreed wording", async ({
  browser,
  request,
}) => {
  // An earlier test leaves names withheld, and then nobody's proposal can be told from anyone else's.
  sql("UPDATE instance_settings SET visibility = 'public', data_version = data_version + 1 WHERE id = 1");
  const session = async (email: string) => {
    const page = await (
      await browser.newContext({ extraHTTPHeaders: { "cf-access-jwt-assertion": await tokenFor(request, email) } })
    ).newPage();
    await page.goto("/#/birthday-party/text");
    await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
    return page;
  };
  const field = (page: Page) => page.getByRole("textbox", { name: "Wording of this paragraph" });
  const note = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
  const author = await session(MEMBER_EMAIL);
  await author.locator(".doc p[data-para]", { hasText: "commit the Party to a debt above" }).click();
  await field(author).fill((await field(author).inputValue()).replace("one thousand", "two thousand"));
  await author.getByRole("button", { name: "Propose", exact: true }).click();
  const toast = author.getByText(/^Proposed as #/);
  await expect(toast).toBeVisible();
  const id = (await toast.innerText()).match(/#([\w.-]+?)\./)![1]!;

  const chair = await session(ADMIN_EMAIL);
  await expect(chair.locator(`.doc ins[data-owners~="${id}"]`).first()).toContainText("two");

  // Propose leaves the new note open.
  await expect(note(author, id).locator(".note-head")).toHaveAttribute("aria-expanded", "true");
  await (await noteRow(note(author, id), "Withdraw proposal")).click();
  await expect(author.getByText(`#${id} withdrawn.`)).toBeVisible();
  await expect(author.locator(`.doc ins[data-owners~="${id}"]`)).toHaveCount(0);
  await author
    .getByRole("group", { name: "Yours" })
    .locator("li", { hasText: `#${id} ` })
    .getByRole("button", { name: "Restore" })
    .click();
  await expect(author.locator(`.doc ins[data-owners~="${id}"]`).first()).toBeVisible();

  await chair.reload();
  await note(chair, id).locator(".note-head").click();
  await note(chair, id).getByRole("button", { name: "Change the wording" }).click();
  await field(chair).fill((await field(chair).inputValue()).replace("two thousand", "three thousand"));
  await chair.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect(chair.getByText(`Recorded: #${id} now reads as the committee agreed.`)).toBeVisible();
  await expect(chair.locator(`.doc ins[data-owners~="${id}"]`).first()).toContainText("three");

  // Its author leaves the committee: the chair gives it to someone who is on it.
  const role = `fingerprint = '${fingerprint(MEMBER_EMAIL)}' AND set_id = 'birthday-party'`;
  sql(`DELETE FROM member_roles WHERE ${role}`);
  try {
    await chair.goto(`/#/birthday-party/p/${id}`);
    await chair.reload();
    await expect(chair.getByText("No one on the committee is its author.")).toBeVisible();
    await recordAction(chair, "Assign to…");
    const sheet = chair.getByRole("dialog", { name: `Assign #${id}` });
    await sheet.getByRole("button", { name: /^New author/ }).click();
    const people = chair.getByRole("dialog", { name: "New author" }).getByRole("button", { name: /Cleo Chair/ });
    await people.click();
    await sheet.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(chair.getByRole("status").filter({ hasText: "Assigned to Cleo Chair." })).toHaveCount(1);
    await chair.reload();
    await expect(chair.locator(".head .facts")).toContainText("Cleo Chair");
    await expect(chair.getByText("No one on the committee is its author.")).toHaveCount(0);
  } finally {
    sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(MEMBER_EMAIL)}', 'birthday-party', 'member')`);
  }
});

test("someone named in a comment finds it waiting, on a proposal and on the adopted text, and nobody without a role can read either list", async ({
  browser,
  request,
}) => {
  sql("UPDATE instance_settings SET visibility = 'public', data_version = data_version + 1 WHERE id = 1");
  const QUORUM = "A quorum of the Executive Committee is one-fourth of its members.";
  const [LISTENER, OUTSIDER] = ["listener@e2e.example", "roleless@e2e.example"];
  sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(LISTENER)}', 'Lena Listener', 0, '2026-12-24T00:00:00Z'), ('${fingerprint(OUTSIDER)}', 'Omar Roleless', 0, '2026-12-24T00:00:00Z');
    INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(LISTENER)}', 'birthday-party', 'nonvoting')`);
  const session = async (email: string) => {
    const page = await (
      await browser.newContext({ extraHTTPHeaders: { "cf-access-jwt-assertion": await tokenFor(request, email) } })
    ).newPage();
    await page.goto("/#/birthday-party/text");
    await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
    return page;
  };
  const waiting = (page: Page) => page.getByRole("group", { name: "Waiting for you" });

  const author = await session(MEMBER_EMAIL);
  const id = (await author.locator(".notes .margin-card[data-proposal-id]").first().getAttribute("data-proposal-id"))!;
  const note = author.locator(`.notes .margin-card[data-proposal-id="${id}"]`).first();
  await note.locator(".note-head").click();
  await note.getByRole("button", { name: `Comment on #${id}` }).click();
  const field = author.locator("#comment-field");
  await field.pressSequentially("Can you live with this, @Len");
  await author.getByRole("group", { name: "Name someone" }).getByRole("button", { name: "Mention Lena Listener" }).click();
  await field.pressSequentially("and @chair ?");
  await author.getByRole("button", { name: "Post comment" }).click();
  await expect(author.getByText(/Lena Listener.* will find this under Waiting for you/)).toBeVisible();

  // The note is far below the sentence: the posted comment is drawn first, and the sentence is on screen, as for a reader. A page that
  // still moves closes the menu.
  await expect(note.getByText(/Can you live with this/)).toBeVisible();
  await author.locator(".doc .line", { hasText: QUORUM }).first().scrollIntoViewIfNeeded();
  await selectSentence(author, QUORUM);
  await author.locator(".selection-menu").getByRole("button", { name: "Comment", exact: true }).click();
  const box = author.getByRole("region", { name: "Your comment" });
  await box.getByRole("textbox", { name: "Comment" }).fill("Is this enough, @Lena Listener?");
  await box.getByRole("button", { name: "Post", exact: true }).click();
  await expect(box).toHaveCount(0);
  await expect(author.locator(".margin-card", { hasText: "Is this enough, @Lena Listener?" })).toBeVisible();

  const listener = await session(LISTENER);
  const onProposal = waiting(listener).getByRole("link", { name: `E2E Member named you in a comment on #${id}`, exact: true });
  const onText = waiting(listener).getByRole("link", { name: "E2E Member named you in a comment on “Is this enough, @Lena Listener?”" });
  await expect(onProposal).toBeVisible();
  await expect(onText).toBeVisible();
  // Reading it does not clear it; Done does.
  await onText.click();
  await expect(onText).toBeVisible();
  await waiting(listener)
    .getByRole("button", { name: /^Done: .*Is this enough/ })
    .click();
  await expect(onText).toHaveCount(0);
  await expect(onProposal).toBeVisible();

  const chair = await session(ADMIN_EMAIL);
  await expect(waiting(chair).getByRole("link", { name: `E2E Member named you in a comment on #${id}`, exact: true })).toBeVisible();
  // The writer named nobody but others, so nothing waits for them.
  await author.reload();
  // The list is drawn only when something waits; either way it has been read by now.
  const checked = author.locator('.above:is([data-nothing-waiting], :has([aria-label="Waiting for you"]))');
  await expect(checked).toHaveCount(1);
  await expect(checked).not.toContainText("named you");

  const headers = { "cf-access-jwt-assertion": await tokenFor(request, OUTSIDER) };
  for (const path of ["/api/members?set=birthday-party", "/api/passage-ideas?set=birthday-party&doc=bylaws"])
    expect((await request.get(path, { headers })).status(), path).toBe(403);
});

test("a member, the chair and a non-voting member each have a suggestion accepted, and another declined and put to the committee", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  sql("UPDATE instance_settings SET visibility = 'public', data_version = data_version + 1 WHERE id = 1");
  const [VOTER, QUIET] = ["voter@e2e.example", "quiet@e2e.example"];
  for (const [email, name, role] of [
    [VOTER, "Vera Voter", "member"],
    [QUIET, "Quinn Quiet", "nonvoting"],
  ]) {
    sql(`INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(email!)}', '${name}', 0, '2026-12-24T00:00:00Z');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(email!)}', 'birthday-party', '${role}')`);
  }
  const session = async (email: string) => {
    const page = await (
      await browser.newContext({ extraHTTPHeaders: { "cf-access-jwt-assertion": await tokenFor(request, email) } })
    ).newPage();
    await page.goto("/#/birthday-party/text");
    await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
    return page;
  };
  const field = (page: Page) => page.getByRole("textbox", { name: "Wording of this paragraph" });
  const waiting = (page: Page) => page.getByRole("group", { name: "Waiting for you" });

  // The author's own proposal, typed and filed by a signed-in person: every seeded one has nobody to suggest to.
  const author = await session(MEMBER_EMAIL);
  await author.locator(".doc p[data-para]", { hasText: "Sustaining dues are forty dollars a year." }).click();
  await field(author).fill((await field(author).inputValue()).replace("forty dollars", "50 dollars"));
  await author.getByRole("button", { name: "Propose", exact: true }).click();
  const toast = author.getByText(/^Proposed as #/);
  await expect(toast).toBeVisible();
  const id = (await toast.innerText()).match(/#([\w.-]+?)\./)![1]!;

  const note = (page: Page) => page.locator(`.notes .margin-card[data-proposal-id="${id}"]`).first();
  const part = (page: Page) => page.getByRole("region", { name: `Suggested wording for #${id}` });
  async function openNote(page: Page) {
    await page.reload();
    const head = note(page).locator(".note-head");
    if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
  }
  async function suggest(page: Page, from: string, to: string) {
    await openNote(page);
    await note(page)
      .getByRole("button", { name: /^(Suggest|Change the) wording$/ })
      .click(); // the second for who may amend or record
    const was = await field(page).inputValue();
    expect(was).toContain(from);
    await field(page).fill(was.replace(from, to));
    await page.getByRole("button", { name: "Suggest to E2E Member" }).click();
    await expect(page.getByText("Sent to E2E Member.")).toBeVisible();
    await expect(part(page).getByText("Your suggestion to E2E Member is waiting.")).toBeVisible();
  }

  const people = [
    { page: await session(VOTER), name: "Vera Voter" },
    { page: await session(ADMIN_EMAIL), name: "E2E Admin" },
    { page: await session(QUIET), name: "Quinn Quiet" },
  ];
  let dues = 50;
  for (const { page, name } of people) {
    await suggest(page, `${dues} dollars`, `${dues + 1} dollars`);
    dues++;
    await author.reload();
    await expect(waiting(author)).toContainText(`suggested a change to your #${id}`);
    await openNote(author);
    await expect(part(author)).toContainText(name);
    await part(author).getByRole("button", { name: "Accept", exact: true }).click();
    await expect(author.getByText(new RegExp(`^#${id} now has .+’s wording\\.$`))).toBeVisible();
    await expect(author.locator(`.doc ins[data-owners~="${id}"]`).first()).toContainText(String(dues));
  }

  for (const { page, name } of people) {
    await suggest(page, `${dues} dollars`, `${dues + 10} dollars`);
    await openNote(author);
    await part(author).getByRole("button", { name: "Decline", exact: true }).click();
    await expect(author.getByText("Suggestion declined.")).toBeVisible();
    await openNote(page);
    await expect(waiting(page)).toContainText(`Your suggestion on #${id} was declined`);
    // Someone who may not propose is told who can, and another member files it.
    const quiet = name === "Quinn Quiet";
    if (quiet) {
      await expect(part(page).getByText("A voting member or the chair can still ask the committee to decide.")).toBeVisible();
      await expect(part(page).getByRole("button", { name: /committee|amendment/ })).toHaveCount(0);
    }
    const asker = quiet ? people[0]!.page : page;
    await openNote(asker);
    await part(asker)
      .getByRole("button", { name: quiet ? "Propose as an amendment" : "Ask the committee to decide" })
      .click();
    const filed = asker.getByText(/^Proposed as amendment #/);
    await expect(filed).toBeVisible();
    const amendment = (await filed.innerText()).match(/#([\w.-]+?)\.$/)![1]!;
    const row = (await (
      await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, MEMBER_EMAIL) } })
    ).json()) as { sets: SetSnapshot[] };
    const made = row.sets.find((x) => x.id === "birthday-party")!.proposals.find((p) => p.id === amendment)!;
    expect(made.author).toBe(quiet ? "Vera Voter" : name);
    expect(made.origin ?? null).toBe(quiet ? "Suggested by Quinn Quiet" : null);
    await openNote(page);
    await expect(part(page)).toContainText("Declined by E2E Member. Your suggestion went to the committee as");
    const checked = page.locator('.above:is([data-nothing-waiting], :has([aria-label="Waiting for you"]))');
    await expect(checked).toHaveCount(1);
    await expect(checked).not.toContainText("was declined");
  }
});

test("a non-voting member's wording for the adopted text goes to the chair, who files it with the credit", async ({ browser, request }) => {
  const session = async (email: string) => {
    const page = await (
      await browser.newContext({ extraHTTPHeaders: { "cf-access-jwt-assertion": await tokenFor(request, email) } })
    ).newPage();
    await page.goto("/#/birthday-party/text");
    await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
    return page;
  };
  const quiet = await session("quiet@e2e.example");
  await quiet.locator(".doc p[data-para]", { hasText: "may meet and act by telephone or video conference" }).click();
  const field = quiet.getByRole("textbox", { name: "Wording of this paragraph" });
  await field.fill((await field.inputValue()).replace("telephone or video", "video"));
  await quiet.getByRole("button", { name: "Suggest", exact: true }).click();
  await expect(quiet.getByText("Sent to the chair.")).toBeVisible();

  const chair = await session(ADMIN_EMAIL);
  await chair
    .getByRole("group", { name: "Waiting for you" })
    .getByRole("link", { name: /^Quinn Quiet suggested wording for/ })
    .click();
  await chair.getByRole("link", { name: "File as a proposal" }).click();
  await chair.getByRole("button", { name: "File proposal", exact: true }).click();
  const filing = chair.getByRole("dialog", { name: "File proposal" });
  await filing.getByLabel("Title").fill("Meet by video");
  await filing.getByLabel("Why?").fill("Telephone is not used.");
  await filing.getByRole("button", { name: "File proposal" }).click();
  await expect(chair.getByRole("link", { name: /Open proposal/ })).toBeVisible();
  await chair.getByRole("link", { name: /Open proposal/ }).click();
  await expect(chair.getByText("Suggested by Quinn Quiet").first()).toBeVisible();
});

test("the chair walks an agenda over two documents: the Worker takes each result with no vote opened, the undo, the fold and the wording", async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const set = "meeting";
  const config = `v: 2
id: meeting
name: Meeting Committee
short: Meeting
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
  - { id: rules, file: rules.md, title: Rules }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true, decided: true, roles: [chair] }
  - { id: not-recommended, label: Not recommended, applies_to: [proposal], decided: true, roles: [chair] }
  - { id: adopted, label: Adopted, applies_to: [amendment], decided: true, enables_fold: true, roles: [chair] }
  - { id: rejected, label: Rejected, applies_to: [amendment], decided: true, roles: [chair] }
`;
  const bylaws = "# Bylaws\n\n## Article I. Meetings\n\nThe deadline is ten days.\n";
  const rules = "# Rules\n\n## Rule 1. Debate\n\nA speech may last five minutes.\n";
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": bylaws, "rules.md": rules } });
  expect(imported.status(), await imported.text()).toBe(201);
  sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', '${set}', 'chair')`);
  const propose = async (title: string, doc: string, base: string, text: string, parent?: number) => {
    const res = await post(request, ADMIN_EMAIL, "/api/propose", {
      set,
      title,
      sections: [],
      ...(parent !== undefined && { parent }),
      changes: [{ doc, baseSha: sha(base), text }],
    });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()) as { id: string; number: number };
  };
  const twenty = bylaws.replace("ten", "twenty");
  const main = await propose("Extend the deadline", "bylaws", bylaws, twenty);
  const amendment = await propose("Thirty instead", "bylaws", twenty, twenty.replace("twenty", "thirty"), main.number);
  const speech = await propose("Shorter speeches", "rules", rules, rules.replace("five", "three"));

  const page = await (
    await browser.newContext({ extraHTTPHeaders: { "cf-access-jwt-assertion": await tokenFor(request, ADMIN_EMAIL) } })
  ).newPage();
  await page.goto(`/#/${set}/text`);
  const bar = page.getByRole("region", { name: "Meeting", exact: true });
  const press = (name: string) => bar.getByRole("button", { name, exact: true }).click();
  const counter = bar.locator(".meta", { hasText: / decided$/ });
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  const next = bar.getByRole("button", { name: /^Next: #/ });
  await expect(counter).toHaveText("3 left · 0 decided");
  await next.click();
  await expect(bar.locator(".what")).toContainText(`amendment to #${main.id}`);
  await press("Rejected");
  await press("By consensus");
  await expect(counter).toHaveText("2 left · 1 decided");
  await press("Undo");
  await expect(counter).toHaveText("3 left · 0 decided");
  await press("Adopted");
  await press("Without objection");
  await expect(bar).toContainText(`Last recorded: #${amendment.id}, Adopted.`);
  await next.click();
  await expect(bar.locator(".what b.id")).toHaveText(`#${main.id}`);
  await expect(counter).toHaveText("2 left · 1 decided");
  // The proposal reads as amended before it is decided.
  await expect(page.locator(`.doc ins[data-owners~="${main.id}"]`).first()).toContainText("thirty");
  await press("Recommended");
  await press("Without objection");

  // The last item is in the other document, which opens by itself.
  await expect(counter).toHaveText("1 left · 2 decided");
  await next.click();
  await expect(page.locator(".doc")).toContainText("A speech may last");
  await expect(page.locator(".text-row.is-now")).toBeInViewport();
  await page.locator(`.margin-card[data-proposal-id="${speech.id}"]`).first().getByRole("button", { name: "Change the wording" }).click();
  const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await field.fill("A speech may last four minutes.");
  await page.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect(field).toHaveCount(0);
  await expect(counter).toHaveText("1 left · 2 decided");
  await press("Not recommended");
  await bar.getByLabel("Yes", { exact: true }).fill("2");
  await bar.getByLabel("No", { exact: true }).fill("5");
  await bar.getByLabel("Abstain", { exact: true }).fill("1");
  await press("Record count");
  await expect(bar).toContainText("Nothing is left to decide.");
  await press("End meeting");
  const list = page.getByRole("region", { name: /^For the minutes/ }).getByRole("listitem");
  await expect(list).toHaveText([
    // Each line runs in the order things happened and ends on what stands; the undone result stays as a note (SPEC §5, For the minutes).
    `#${amendment.id} Thirty instead: was Rejected, by consensus, reopened (Recorded in error); Adopted, without objection; folded into #${main.id}`,
    `#${main.id} Extend the deadline: Recommended, without objection · as amended`,
    new RegExp(
      `^#${speech.id} Shorter speeches: wording agreed, now “A speech may last four minutes\\.”; was “A speech may last three minutes\\.”; Not recommended, .*2.*5.*1.*$`,
    ),
  ]);
  await page.reload();
  await expect(list).toHaveCount(3);
});

test("text adopted during the year is imported under Adopted text changed: the year stays open and the proposal shows behind", async ({
  page,
  request,
}) => {
  const TEXT = "# Mid Bylaws\n\n## Article I – Name\n\nOne.\nTwo.\nThree.\nFour.\nFive.\n";
  const config = `v: 2
id: mid
name: Mid Committee
short: MID
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Mid Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
`;
  expect((await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": TEXT } })).status()).toBe(201);
  // An admin files only where they hold a role.
  sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', 'mid', 'chair')`);
  const baseSha = createHash("sha256").update(TEXT).digest("hex");
  const filed = await post(request, ADMIN_EMAIL, "/api/propose", {
    set: "mid",
    title: "Spanish four",
    sections: [],
    changes: [{ doc: "bylaws", baseSha, text: TEXT.replace("Four.", "Cuatro.") }],
  });
  expect(filed.status()).toBe(201);
  await as(page, ADMIN_EMAIL);
  await page.goto("/#/mid/admin");
  await page.getByRole("button", { name: "Import changed text…" }).click();
  // The innermost: Admin's own section holds this one, and its own "Download a backup".
  const section = page.locator("section", { has: page.getByRole("heading", { name: "Adopted text changed" }) }).last();
  const download = page.waitForEvent("download");
  await section.getByRole("button", { name: "Download a backup" }).click();
  await download;
  await section.getByLabel("Published text, Mid Bylaws").fill(TEXT.replace("Four.", "Vier."));
  await section.getByLabel("Adopted (when and by whom), Mid Bylaws").fill("2026-12-01 (Special meeting)");
  const confirm = section.getByLabel("I checked the difference; import this text.");
  if (await confirm.isVisible()) await confirm.check();
  await section.getByRole("button", { name: "Import Mid Bylaws" }).click();
  await expect(section.getByText("Done: the published text is imported.")).toBeVisible();
  await expect(section.getByRole("heading", { name: "Close the cycle" })).toHaveCount(0);
  const snapshot = await (await page.request.get("/api/snapshot")).json();
  const set = snapshot.sets.find((s: { id: string }) => s.id === "mid");
  expect(set.config.cycle).toBe("2027");
  expect(set.proposals.map((p: { state: string; status: string }) => [p.state, p.status])).toEqual([["open", "discussing"]]);
  // Both changed the same word, so the run after the import leaves this one as it is; one that still fits is brought along (next test).
  expect(set.proposals[0].behind.result).toBe("conflict");
  // The finished import leaves the step ready for another one.
  await expect(section.getByRole("button", { name: /^This document did not change/ })).toHaveCount(0);
  await expect(section.getByLabel("Published text, Mid Bylaws")).toHaveValue("");
  await section.getByLabel("Published text, Mid Bylaws").fill(TEXT.replace("Four.", "Fier."));
  if (await confirm.isVisible()) await confirm.check();
  await section.getByLabel("Adopted (when and by whom), Mid Bylaws").fill("2026-12-02 (Special meeting)");
  await section.getByRole("button", { name: "Import Mid Bylaws" }).click();
  await expect(section.getByText("Done: the published text is imported.")).toBeVisible();
});

test("a member sees which item the chair's meeting is on, until it ends", async ({ browser, request }) => {
  const chairEmail = "meeting-chair@e2e.example";
  const memberEmail = "meeting-member@e2e.example";
  sql(`INSERT INTO members (fingerprint, name, created_at) VALUES ('${fingerprint(chairEmail)}', 'Meeting Chair', '2026-12-01'), ('${fingerprint(memberEmail)}', 'Meeting Member', '2026-12-01');
      INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(chairEmail)}', 'birthday-party', 'chair'), ('${fingerprint(memberEmail)}', 'birthday-party', 'member')`);
  const open = async (email: string) => {
    const page = await (await browser.newContext()).newPage();
    await as(page, email);
    await page.goto("/#/birthday-party/text");
    await expect(page.getByRole("button", { name: /signed in as meeting/i })).toBeVisible();
    return page;
  };
  const chair = await open(chairEmail);
  const member = await open(memberEmail);
  const bar = chair.getByRole("region", { name: "Meeting", exact: true });
  const line = member
    .getByRole("banner")
    .locator("[aria-live]")
    .filter({ hasText: /Before the committee now|Just decided|Held over until/ });
  /** The member's page asks again when it comes back into view, so no test waits out the 30 seconds. */
  const sees = (check: () => Promise<void>) =>
    expect(async () => {
      await member.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await check();
    }).toPass();

  await chair.getByRole("button", { name: "Start meeting", exact: true }).click();
  const next = bar.getByRole("button", { name: /^Next: #/ });
  const onward = async () => {
    const to = (await next.innerText()).trim().replace("Next: ", "");
    await next.click();
    await expect(bar.locator(".what b.id")).toHaveText(to);
    return to;
  };
  // The meeting is on, and the chair is on no item yet: nothing is said to be before the committee.
  await expect(next).toBeVisible();
  await member.waitForTimeout(1500); // what the bar sends, it sends after a second
  await member.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(line).toHaveCount(0);
  const first = await onward();
  await sees(() => expect(line).toContainText(`Before the committee now: ${first}`, { timeout: 500 }));
  // The chair has the bar and no line.
  await expect(chair.getByText("Before the committee now")).toHaveCount(0);
  await line.getByRole("link").first().click();
  await expect(member.locator(`.margin-card[data-proposal-id="${first.slice(1)}"]`).first()).toBeVisible();

  await bar.getByRole("button", { name: "Hold over", exact: true }).click();
  await bar.getByRole("textbox", { name: /why/i }).fill("Waiting for the treasurer.");
  await bar.getByLabel(/until/i).fill("2099-01-14");
  await bar.getByRole("button", { name: "Hold over", exact: true }).last().click();
  // The bar stays on it, and the line says what became of it until the chair goes on.
  await expect(bar.locator(".what b.id")).toHaveText(first);
  await sees(() => expect(line).toContainText(`Held over until 14 Jan 2099: ${first}`, { timeout: 500 }));
  const second = await onward();
  await sees(() => expect(line).toContainText(`Before the committee now: ${second}`, { timeout: 500 }));

  const third = await onward();
  await sees(() => expect(line).toContainText(`Before the committee now: ${third}`, { timeout: 500 }));
  await member.setViewportSize({ width: 360, height: 700 });
  expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await member.setViewportSize({ width: 1280, height: 720 });
  await bar.getByRole("button", { name: "Previous item" }).click();
  await sees(() => expect(line).toContainText(`Before the committee now: ${second}`, { timeout: 500 }));

  // On the list and on a proposal's page too.
  await member.goto("/#/birthday-party");
  await expect(line).toContainText(second);
  await member.goto(`/#/birthday-party/p/${second.slice(1)}`);
  await expect(line).toContainText(second);

  // Decided: the item has not changed, and the line follows the record all the same.
  // One that waits for an amendment offers no result: on to one that does.
  const outcome = bar.locator('[data-opens^="status:"]').first();
  let now = second;
  while (!(await outcome.isVisible())) now = await onward();
  const result = (await outcome.innerText()).trim();
  await outcome.click();
  await bar.getByRole("button", { name: "Without objection", exact: true }).click();
  await expect(bar).toContainText("Last recorded");
  await sees(async () => {
    await expect(line).toContainText(`Just decided: ${now}`, { timeout: 500 });
    await expect(line).toContainText(`· ${result}, without objection`, { timeout: 500 });
  });

  await bar.getByRole("button", { name: "End meeting", exact: true }).click();
  await sees(() => expect(line).toHaveCount(0, { timeout: 500 }));
  await expect(chair.getByText("Before the committee now")).toHaveCount(0);
  await chair.context().close();
  await member.context().close();
});

test("a reason typed while a text is imported and the proposal brought onto it is saved without a question", async ({ page, request }) => {
  const TEXT = "# Fin Bylaws\n\n## Article I – Name\n\nOne.\nTwo.\n\n## Article II – Dues\n\nThree.\nFour.\n";
  const config = `v: 2
id: fin
name: Fin Committee
short: FIN
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Fin Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template:
  - { heading: Justification, role: rationale, required: true }
`;
  expect((await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": TEXT } })).status()).toBe(201);
  sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', 'fin', 'chair')`);
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const filed = await post(request, ADMIN_EMAIL, "/api/propose", {
    set: "fin",
    title: "Spanish four",
    sections: [{ heading: "Justification", text: "The first reason." }],
    changes: [{ doc: "bylaws", baseSha: sha(TEXT), text: TEXT.replace("Four.", "Cuatro.") }],
  });
  expect(filed.status()).toBe(201);
  const { number, id } = await filed.json();
  await as(page, ADMIN_EMAIL);
  await page.goto(`/#/fin/p/${id}`);
  await (await railAction(page, "Edit")).click();
  const dialog = page.getByRole("dialog", { name: `Edit #${id}` });
  await dialog.getByLabel("Why?").fill("The reason I came to write.");

  const next = TEXT.replace("One.", "Uno.");
  const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-document", {
    set: "fin",
    doc: "bylaws",
    expectedSha: sha(TEXT),
    text: next,
  });
  expect(imported.status()).toBe(201);
  expect((await post(request, ADMIN_EMAIL, `/api/proposal/${number}/rebase`, { set: "fin", expectedRev: 1 })).status()).toBe(201);

  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog).toHaveCount(0);
  const read = async () => {
    const snapshot = await (await page.request.get("/api/snapshot")).json();
    return snapshot.sets.find((s: { id: string }) => s.id === "fin").proposals[0];
  };
  await expect.poll(async () => JSON.stringify((await read()).body)).toContain("The reason I came to write.");
  const p = await read();
  expect([p.revision, p.behind]).toEqual([3, undefined]);
  expect(JSON.stringify(p.edits)).toContain("Cuatro.");
});

test("@timing report text a member sends and the chair declines is told to its writer, and publishing no longer names it", async ({
  browser,
  request,
}) => {
  const TEXT = "# Rep Bylaws\n\n## Article I – Name\n\nOne.\n";
  const config = `v: 2
id: rep
name: Report Committee
short: REP
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Rep Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true, decided: true, roles: [chair] }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template:
  - { heading: Justification, role: rationale, required: true }
`;
  expect((await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": TEXT } })).status()).toBe(201);
  sql(
    `INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', 'rep', 'chair'), ('${fingerprint(MEMBER_EMAIL)}', 'rep', 'member')`,
  );
  const filed = await post(request, MEMBER_EMAIL, "/api/propose", {
    set: "rep",
    title: "Spanish one",
    sections: [{ heading: "Justification", text: "The first reason." }],
    changes: [{ doc: "bylaws", baseSha: createHash("sha256").update(TEXT).digest("hex"), text: TEXT.replace("One.", "Uno.") }],
  });
  expect(filed.status(), await filed.text()).toBe(201);
  const { number, id } = await filed.json();
  const decided = await post(request, ADMIN_EMAIL, "/api/status", {
    set: "rep",
    number,
    event: "status",
    status: "recommended",
    expectedRev: 1,
    tally: { yes: 5, no: 0, abstain: 0 },
  });
  expect(decided.status(), await decided.text()).toBe(201);

  const session = async (email: string) => {
    const page = await (
      await browser.newContext({
        baseURL: "http://127.0.0.1:8788",
        extraHTTPHeaders: { "cf-access-jwt-assertion": await tokenFor(request, email) },
      })
    ).newPage();
    return page;
  };
  const writer = await session(MEMBER_EMAIL);
  await writer.goto(`/#/rep/p/${id}`);
  const box = writer.getByLabel("Report text for Justification (replaces the text above in the Report)");
  await box.fill("A better reason.");
  await writer.getByRole("button", { name: "Send to the committee (Justification)" }).click();
  await expect(writer.getByRole("list", { name: "Proposed text for Justification" })).toContainText("Waiting for the chair");

  const chair = await session(ADMIN_EMAIL);
  const publishing = async () => {
    await chair.goto("/#/rep/reports");
    await chair.reload();
    const read = chair.waitForResponse((r) => r.url().includes("/api/passage-ideas/activity?set=rep"));
    await chair.getByRole("button", { name: "Publish edition…" }).click();
    await read;
    return chair.getByRole("dialog", { name: "Publish edition" });
  };
  await expect((await publishing()).getByText("Report text waiting for you:").getByRole("link", { name: `#${id}` })).toBeVisible();

  await chair.goto(`/#/rep/p/${id}`);
  await chair.reload();
  await chair.getByRole("button", { name: /^Decline \(from / }).click();
  const listed = chair.getByRole("list", { name: "Proposed text for Justification" });
  await expect(listed).toContainText(/Declined by .+ · /);
  await expect(chair.getByRole("button", { name: /^Decline \(from / })).toHaveCount(0);
  await expect((await publishing()).getByText("Report text waiting for you:")).toHaveCount(0);

  await writer.goto("/#/rep/text");
  const waiting = writer.getByRole("group", { name: "Waiting for you" });
  const row = waiting.getByRole("link", { name: `Your report text for #${id} was declined`, exact: true });
  await expect(row).toBeVisible();
  await row.click();
  await expect(writer.getByRole("list", { name: "Proposed text for Justification" })).toContainText(/Declined by .+ · /);
  // A declined text is not put back in the box as one that waits.
  await expect(box).toHaveValue("The first reason.");
  await writer.goto("/#/rep/text");
  await waiting.getByRole("button", { name: /^Done: .*report text/ }).click();
  await expect(row).toHaveCount(0);
  await writer.reload();
  await expect(writer.locator('.above:is([data-nothing-waiting], :has([aria-label="Waiting for you"]))')).toHaveCount(1);
  await expect(row).toHaveCount(0);
});

test("@timing the chair says an old reason still holds after agreed wording, by accepting the same text, and publishing no longer names it", async ({
  browser,
  request,
}) => {
  const TEXT = "# Hold Bylaws\n\n## Article I – Name\n\nOne.\n";
  const config = `v: 2
id: still
name: Still Committee
short: STI
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Hold Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true, decided: true, roles: [chair] }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template:
  - { heading: Justification, role: rationale, required: true }
`;
  const ok = async (res: Awaited<ReturnType<typeof post>>) => {
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
  };
  await ok(await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": TEXT } }));
  sql(
    `INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', 'still', 'chair'), ('${fingerprint(MEMBER_EMAIL)}', 'still', 'member')`,
  );
  const baseSha = createHash("sha256").update(TEXT).digest("hex");
  const changes = (to: string) => [{ doc: "bylaws", baseSha, text: TEXT.replace("One.", to) }];
  const { number, id } = await ok(
    await post(request, MEMBER_EMAIL, "/api/propose", {
      set: "still",
      title: "Spanish one",
      sections: [{ heading: "Justification", text: "The first reason." }],
      changes: changes("Uno."),
    }),
  );
  await ok(await post(request, ADMIN_EMAIL, `/api/proposal/${number}/agree`, { set: "still", expectedRev: 1, changes: changes("Un.") }));
  await ok(
    await post(request, ADMIN_EMAIL, "/api/status", {
      set: "still",
      number,
      event: "status",
      status: "recommended",
      expectedRev: 2,
      tally: { yes: 5, no: 0, abstain: 0 },
    }),
  );

  const session = async (email: string) =>
    (
      await browser.newContext({
        baseURL: "http://127.0.0.1:8788",
        extraHTTPHeaders: { "cf-access-jwt-assertion": await tokenFor(request, email) },
      })
    ).newPage();
  const chair = await session(ADMIN_EMAIL);
  const publishing = async () => {
    await chair.goto("/#/still/reports");
    await chair.reload();
    const read = chair.waitForResponse((r) => r.url().includes("/api/passage-ideas/activity?set=still"));
    await chair.getByRole("button", { name: "Publish edition…" }).click();
    await read;
    return chair.getByRole("dialog", { name: "Publish edition" });
  };
  const notice = "Reasons written before the committee changed the wording:";
  const dialog = await publishing();
  await expect(dialog.getByText(notice)).toContainText("or the same text again where the reason still holds.");
  await dialog
    .getByText(notice)
    .getByRole("link", { name: `#${id}` })
    .click();

  // Its author cannot say so for the committee: the button stays off for them.
  const author = await session(MEMBER_EMAIL);
  await author.goto(`/#/still/p/${id}`);
  await expect(author.getByLabel("Report text for Justification (replaces the text above in the Report)")).toHaveValue("The first reason.");
  await expect(author.getByRole("button", { name: "Send to the committee (Justification)" })).toBeDisabled();

  const box = chair.getByLabel("Report text for Justification (replaces the text above in the Report)");
  const add = chair.getByRole("button", { name: "Add to the list (Justification)" });
  await expect(box).toHaveValue("The first reason.");
  await expect(add).toBeEnabled();
  await add.click();
  const listed = chair.getByRole("list", { name: "Proposed text for Justification" });
  await expect(listed).toContainText("The first reason.");
  // It waits: a second press would only replace it.
  await expect(add).toBeDisabled();
  await listed.getByRole("button", { name: /^Use in the Report in place of Justification/ }).click();
  await expect(chair.getByText(/^Accepted after the vote by .+ · /)).toBeVisible();
  await expect(box).toHaveValue("The first reason.");
  await expect(add).toBeDisabled();

  const after = await publishing();
  await expect(after.getByRole("button", { name: "Confirm publication" })).toBeVisible();
  await expect(after.getByText(notice)).toHaveCount(0);
});

test("the proposal takes its own result straight after its amendment's, turned down or folded in", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const set = `above${testInfo.repeatEachIndex}`; // an import is refused twice
  const config = `v: 2
id: ${set}
name: Above Committee
short: Above
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true, decided: true, roles: [chair] }
  - { id: accepted, label: Accepted, applies_to: [amendment], decided: true, enables_fold: true, roles: [chair] }
  - { id: rejected, label: Rejected, applies_to: [amendment], decided: true, roles: [chair] }
`;
  const original = [
    "# Bylaws",
    "## Article I. Meetings\n\nThe deadline is ten days.",
    "## Article II. Quorum\n\nThe quorum is five members.",
    "## Article III. Notice\n\nNotice goes by mail.",
    "## Article IV. Records\n\nRecords are kept one year.",
    "## Article V. Dues\n\nDues are ten dollars.\n",
  ].join("\n\n");
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": original } });
  expect(imported.status(), await imported.text()).toBe(201);
  sql(`INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', '${set}', 'chair')`);
  const propose = async (title: string, before: string, after: string, parent?: number) => {
    const filed = await post(request, ADMIN_EMAIL, "/api/propose", {
      set,
      title,
      sections: [],
      changes: [{ doc: "bylaws", baseSha: sha(before), text: after }],
      ...(parent && { parent }),
    });
    expect(filed.status(), await filed.text()).toBe(201);
    return (await filed.json()) as { number: number; id: string };
  };
  /** A recommended proposal and one amendment to it, neither of them taken up. */
  const pair = async (from: string, to: string, instead: string) => {
    const wording = original.replace(from, to);
    const parent = await propose(`Make it ${to}`, original, wording);
    const amendment = await propose(`Make it ${instead}`, wording, wording.replace(to, instead), parent.number);
    const vote = await post(request, ADMIN_EMAIL, "/api/status", {
      set,
      number: parent.number,
      event: "status",
      status: "recommended",
      tally: { yes: 9, no: 3, abstain: 1 },
      expectedRev: 1,
    });
    expect(vote.status(), await vote.text()).toBe(201);
    return { parent: parent.id, amendment: amendment.id };
  };
  const turned = await pair("ten days", "twenty days", "thirty days");
  const taken = await pair("five members", "seven members", "nine members");
  const met = await pair("by mail", "by email", "by post or email");
  // Later in the text and still to decide: Next must not go here before the proposal whose amendment was just taken.
  await propose("Keep records longer", original, original.replace("one year", "seven years"));
  await as(page, ADMIN_EMAIL);
  const heading = (name: string) => page.getByRole("heading", { name, exact: true });
  const said = (text: string) => page.getByRole("status").filter({ hasText: text });
  const record = async (id: string, result: string, manner: string) => {
    await stepOn(page, id).getByRole("button", { name: result, exact: true }).click();
    await stepOn(page, id).getByRole("button", { name: manner, exact: true }).click();
  };

  // Taking the amendment up reopens the proposal, which is offered its own result only once the amendment's is in.
  await page.goto(`/#/${set}/p/${turned.amendment}`);
  await openVote(page, turned.amendment);
  await expect(heading(`#${turned.parent}, unchanged`)).toHaveCount(0);
  await record(turned.amendment, "Rejected", "By consensus");
  await expect(said(`#${turned.parent} is open again: record its result.`)).toHaveCount(1);
  await expect(heading(`#${turned.parent}, unchanged`)).toBeVisible();
  await page.reload(); // from the record alone
  await expect(heading(`#${turned.parent}, unchanged`)).toBeVisible();
  // Its wording is a press away.
  await expect(heading(`#${turned.parent}, unchanged`).getByRole("link")).toHaveAttribute("href", `#/${set}/p/${turned.parent}`);
  // The proposal's own step, with nothing chosen: no manner stands until a result is pressed.
  await expect(stepOn(page, turned.parent).getByRole("button", { name: "By consensus" })).toHaveCount(0);
  await record(turned.parent, "Recommended", "By consensus");
  await expect(said(`#${turned.parent} recorded as Recommended, by consensus.`)).toHaveCount(1);
  await expect(heading(`#${turned.parent}, unchanged`)).toHaveCount(0);
  await expect(stepOn(page, turned.parent)).toHaveCount(0);

  // Adopted, it is folded in, its own step goes, and the proposal's is the one left.
  await page.goto(`/#/${set}/p/${taken.amendment}`);
  await openVote(page, taken.amendment);
  await record(taken.amendment, "Accepted", "By consensus");
  await expect(heading(`#${taken.parent} as amended`)).toBeVisible();
  await expect(stepOn(page, taken.amendment)).toHaveCount(0);
  await record(taken.parent, "Recommended", "Without objection");
  await expect(said(`#${taken.parent} recorded as Recommended, without objection.`)).toHaveCount(1);
  await expect(heading(`#${taken.parent} as amended`)).toHaveCount(0);
  await page.goto(`/#/${set}/p/${taken.parent}`);
  await expect(page.locator(".head .chip", { hasText: "Recommended as amended" })).toBeVisible();

  // Three levels: the step offered under #X.a1.1 is an amendment's, so recording it there folds it, and the step goes between the two writes.
  const dues = original.replace("ten dollars", "twelve dollars");
  const top = await propose("Dues of twelve", original, dues);
  const mid = await propose("Dues of fifteen", dues, dues.replace("twelve", "fifteen"), top.number);
  const low = await propose("Dues of twenty", dues.replace("twelve", "fifteen"), dues.replace("twelve", "twenty"), mid.number);
  for (const [number, status] of [
    [low.number, "rejected"],
    [mid.number, "rejected"],
    [top.number, "recommended"],
  ] as const) {
    const vote = await post(request, ADMIN_EMAIL, "/api/status", { set, number, event: "status", status, consensus: true, expectedRev: 1 });
    expect(vote.status(), await vote.text()).toBe(201);
  }
  await page.goto(`/#/${set}/p/${low.id}`);
  await stepOn(page, low.id).getByRole("button", { name: "Reopen", exact: true }).click();
  await stepOn(page, low.id).getByLabel("Why reopen it?").fill("Look again");
  await stepOn(page, low.id).getByRole("button", { name: "Reopen", exact: true }).click();
  await record(low.id, "Rejected", "By consensus");
  await expect(heading(`#${mid.id}, unchanged`)).toBeVisible();
  await record(mid.id, "Accepted", "By consensus");
  await expect(said(`#${mid.id} recorded as Accepted, by consensus. #${top.id} now reads as amended.`)).toHaveCount(1);
  await expect(stepOn(page, mid.id)).toHaveCount(0);
  await page.goto(`/#/${set}/p/${mid.id}`);
  await expect(page.locator(".head .chip", { hasText: `Folded into #${top.id}` })).toBeVisible();
  await record(top.id, "Recommended", "By consensus");
  await expect(heading(`#${top.id} as amended`)).toHaveCount(0);

  // In a meeting the bar has its own way there: Next names the proposal, and the amendment's page adds nothing meanwhile.
  await page.goto(`/#/${set}/p/${met.amendment}`);
  await page.getByRole("button", { name: "Start meeting on this item" }).click();
  const bar = page.getByRole("region", { name: "Meeting", exact: true });
  const press = (name: string) => bar.getByRole("button", { name, exact: true }).click();
  await press("Open the vote"); // which reopens the proposal
  await press("Accepted");
  await press("By consensus");
  await press(`Next: #${met.parent}`); // leaving it folds it in
  await expect(bar.locator(".what b.id")).toHaveText(`#${met.parent}`);
  await page.goto(`/#/${set}/p/${met.amendment}`);
  await expect(page.getByText("A meeting is in progress.")).toBeVisible();
  await expect(heading(`#${met.parent} as amended`)).toHaveCount(0);
  await page.getByRole("link", { name: "Back to the meeting" }).click();
  await press("End meeting");
  await page.goto(`/#/${set}/p/${met.amendment}`);
  await expect(heading(`#${met.parent} as amended`)).toBeVisible();
});

test("two people tie proposals, take one out and declare one a minority report, and every page and history says so", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(90_000);
  const set = `tied${testInfo.repeatEachIndex}`; // an import is refused twice
  const config = `v: 2
id: ${set}
name: Tied Committee
short: Tied
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], in_package: true, decided: true, roles: [chair] }
  - { id: accepted, label: Accepted, applies_to: [amendment], decided: true, enables_fold: true, roles: [chair] }
`;
  const places = ["ten days", "five members", "by mail", "one year"];
  const original = `# Bylaws\n\n${places.map((p, i) => `## Article ${["I", "II", "III", "IV"][i]}. Part ${i + 1}\n\nThe rule is ${p}.`).join("\n\n")}\n`;
  const baseSha = createHash("sha256").update(original).digest("hex");
  const member = `tied${testInfo.repeatEachIndex}@e2e.example`;
  const imported = await post(request, ADMIN_EMAIL, "/api/admin/import-set", { config, files: { "bylaws.md": original } });
  expect(imported.status(), await imported.text()).toBe(201);
  sql(
    `INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(member)}', 'Mel Tied', 0, '2026-11-17T00:00:00.000Z');` +
      `INSERT INTO member_roles (fingerprint, set_id, role) VALUES ('${fingerprint(ADMIN_EMAIL)}', '${set}', 'chair'), ('${fingerprint(member)}', '${set}', 'member')`,
  );
  const filed: Array<{ id: string; number: number }> = [];
  for (const [i, place] of places.entries()) {
    const res = await post(request, ADMIN_EMAIL, "/api/propose", {
      set,
      title: `Change part ${i + 1}`,
      sections: [],
      changes: [{ doc: "bylaws", baseSha, text: original.replace(place, `not ${place}`) }],
    });
    expect(res.status(), await res.text()).toBe(201);
    filed.push((await res.json()) as { id: string; number: number });
  }
  const [a, b, c, d] = filed.map((p) => p.id) as [string, string, string, string];
  const line = (text: string) => page.locator(".head").getByText(text, { exact: true });
  const sheet = page.getByRole("dialog", { name: "Goes with", exact: true });
  const tie = async (from: string, to: string) => {
    await page.goto(`/#/${set}/p/${from}`);
    await recordAction(page, "Goes with");
    await sheet.getByRole("button", { name: new RegExp(`^#${from} (also )?goes with`) }).click();
    await page
      .getByRole("dialog", { name: /^#\S+ (also )?goes with$/ })
      .getByRole("button", { name: new RegExp(`^#${to} `) })
      .click();
  };
  const save = async () => {
    await sheet.getByRole("button", { name: "Save", exact: true }).click();
    await expect(sheet).toHaveCount(0);
  };

  await as(page, ADMIN_EMAIL);
  await tie(a, b);
  await save();
  await expect(line(`Goes with #${b} (still to decide)`)).toBeVisible();
  await expect(page.getByText(`Now with #${b}`)).toBeVisible();
  // Tied from the third one's page: the pair comes along, and the sheet says so first.
  await tie(c, b);
  await expect(sheet.getByText(`#${a}, #${b} and #${c} will go together.`)).toBeVisible();
  await save();
  await page.reload();
  await expect(line(`Goes with #${a} (still to decide) and #${b} (still to decide)`)).toBeVisible();

  // Decided, it can still be taken out, and the other two stay together.
  for (const n of [0, 3]) {
    const vote = await post(request, ADMIN_EMAIL, "/api/status", {
      set,
      number: filed[n]!.number,
      event: "status",
      status: "recommended",
      consensus: true,
      expectedRev: 1,
    });
    expect(vote.status(), await vote.text()).toBe(201);
  }
  await page.goto(`/#/${set}/p/${a}`);
  await page.reload();
  await recordAction(page, "Goes with");
  await sheet.getByRole("button", { name: `Take #${a} out`, exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".head .goes-with")).toHaveCount(0);
  await expect(page.getByText(`No longer with #${b} and #${c}`)).toBeVisible();
  await page.goto(`/#/${set}/p/${b}`);
  await expect(line(`Goes with #${c} (still to decide)`)).toBeVisible();

  // A member who wrote neither declares one: it leaves the group, which ends with one left.
  await as(page, member);
  await page.goto(`/#/${set}/p/${c}`);
  await page.reload();
  await recordAction(page, "Declare as minority report");
  const declare = page.getByRole("dialog", { name: `Declare #${c} a minority report` });
  await expect(declare.getByText(`Declaring takes #${c} out of its group: it will no longer go with #${b}.`)).toBeVisible();
  await declare.getByRole("button", { name: /^Decision answered/ }).click();
  await page
    .getByRole("dialog", { name: "Decision answered" })
    .getByRole("button", { name: new RegExp(`^#${d} `) })
    .click();
  await declare.getByRole("button", { name: "Declare", exact: true }).click();
  await expect(declare).toHaveCount(0);
  await expect(page.getByText(`No longer with #${b}`)).toBeVisible();
  await page.goto(`/#/${set}/p/${b}`);
  await expect(page.getByText(`No longer with #${c}`)).toBeVisible();
  await expect(page.locator(".head .goes-with")).toHaveCount(0);
});
