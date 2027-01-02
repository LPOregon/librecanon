// A set made from a PDF (SPEC §15): the file is really read, by pdf.js in its worker; the session and every write are mocked. The real
// Worker takes one in backend.spec.ts.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { load } from "js-yaml";
import { mockWrites, patch, signIn } from "./helpers";
import { pdfOf } from "./pdf";

const fixture = (name: string) => resolve(import.meta.dirname, `../../fixtures/pdf/${name}.pdf`);
const IMPORT = "/api/admin/import-set";

/** What the record holds besides the public fixture: nothing, until a test puts a set into it. */
type Held = { sets: unknown[] };

async function start(page: Page, who: Parameters<typeof signIn>[1] = { admin: true, roles: {} }): Promise<Held> {
  const held: Held = { sets: [] };
  await signIn(page, who);
  await patch(page, (json: any) => {
    json.sets = held.sets;
    json.organization = { name: "The Birthday Party", short: "TBP" };
  });
  return held;
}
/** A PDF whose font calls its hyphen a soft one (U+00AD), as some programs write every hyphen of a file. pdf.js leaves those out. */
function softHyphens(): Buffer {
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 2 beginbfrange <20> <2C> <0020> <2E> <7E> <002E> endbfrange 1 beginbfchar <2D> <00AD> endbfchar endcmap end end`;
  const content = "BT /F1 11 Tf 72 700 Td (The organi-) Tj 0 -14 Td (zation is amended by a two-thirds vote.) Tj ET";
  const stream = (text: string) => `<</Length ${text.length}>>stream\n${text}\nendstream`;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    stream(content),
    "<</Type/Font/Subtype/TrueType/BaseFont/Helvetica/Encoding/WinAnsiEncoding/ToUnicode 6 0 R>>",
    stream(cmap),
  ];
  let file = "%PDF-1.4\n";
  const at = objects.map((object, i) => {
    const start = file.length;
    file += `${i + 1} 0 obj${object}endobj\n`;
    return `${String(start).padStart(10, "0")} 00000 n \n`;
  });
  const end = file.length;
  return Buffer.from(`${file}xref\n0 7\n0000000000 65535 f \n${at.join("")}trailer<</Size 7/Root 1 0 R>>\nstartxref\n${end}\n%%EOF`);
}
const choose = (page: Page, file: Parameters<ReturnType<Page["getByLabel"]>["setInputFiles"]>[0]) =>
  page.getByLabel("Choose a PDF").setInputFiles(file);
const create = (page: Page) => page.getByRole("button", { name: "Create", exact: true });
const menuOf = (page: Page, line: string) => page.getByRole("combobox", { name: `What this line is: ${line}` });

/** The file chosen, and what it needs before it can be created settled. */
async function ready(page: Page, name = "two-documents") {
  await page.goto("/#/admin/setup");
  await choose(page, fixture(name));
  await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
  if (name !== "two-documents") return;
  await page.getByRole("button", { name: "pre-meeting", exact: true }).click();
  await page.getByLabel("I compared page 3 with the PDF").check();
}

/** The set as the record would hold it once the Worker has made it of these texts. */
const stored = (body: Record<string, any>, text = (t: string) => t) => {
  const config = JSON.parse(body["config"]);
  const documents = config.documents.map((d: any) => ({ id: d.id, base: { sha: "0".repeat(64), text: text(body["files"][d.file]) } }));
  return { id: config.id, config, documents, proposals: [], editions: [] };
};

test("bylaws in a PDF become a set: two documents, checked on one screen, with the vote only where it was typed", async ({ page }) => {
  const held = await start(page);
  const faults: string[] = [];
  page.on("console", (m) => m.type() === "error" && /Content.Security/i.test(m.text()) && faults.push(m.text()));
  const sent = await mockWrites(page);
  await page.goto("/#/");
  await page.getByRole("link", { name: "Set up from a PDF" }).click();
  const workers: string[] = [];
  page.on("worker", (w) => workers.push(w.url()));
  await choose(page, fixture("two-documents"));
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("The Birthday Party");
  expect(workers).toEqual([expect.stringMatching(/\/assets\/pdfWorker-/)]);
  await expect(page.getByLabel("Address")).toHaveValue("the-birthday-party");

  // What is not settled is said beside Create, and holds it.
  await expect(create(page)).toBeDisabled();
  await expect(page.getByText("To create this, settle 1 broken word and check page 3.")).toBeVisible();
  await page.getByRole("button", { name: "pre-meeting", exact: true }).click();
  await expect(page.getByText("To create this, check page 3.")).toBeVisible();
  await page.getByRole("button", { name: "Show page 3" }).click();
  await expect(page.getByText("Page 3", { exact: true })).toBeInViewport();
  await page.getByLabel("I compared page 3 with the PDF").check();

  const charter = page.getByRole("region", { name: "Charter of The Birthday Party" });
  const bylaws = page.getByRole("region", { name: "Bylaws of The Birthday Party" });
  await expect(charter.getByLabel("Vote to amend")).toHaveValue("");
  await expect(bylaws.getByLabel("Vote to amend")).toHaveValue("");
  await bylaws.getByLabel("Vote to amend").fill("Two-thirds vote at any meeting");
  await page.getByLabel("Adopted").fill("May 2026");
  held.sets = [
    {
      id: "the-birthday-party",
      config: { id: "the-birthday-party", name: "x", statuses: [], template: [], documents: [] },
      documents: [],
      proposals: [],
      editions: [],
    },
  ];
  await create(page).click();
  await expect(page).toHaveURL(/#\/the-birthday-party\/text/);

  expect(sent.map((s) => s.path)).toEqual([IMPORT]);
  const { config, files, create: only } = sent[0]!.body;
  expect(only).toBe(true);
  expect(JSON.parse(config)).toMatchObject({
    v: 2,
    id: "the-birthday-party",
    name: "The Birthday Party",
    short: "TBP",
    documents: [
      { id: "charter-of-the-birthday-party", title: "Charter of The Birthday Party", kind: "Charter" },
      { id: "bylaws-of-the-birthday-party", kind: "Bylaws", default_rule: { label: "Two-thirds vote at any meeting" } },
    ],
  });
  expect(JSON.parse(config).documents[0]).not.toHaveProperty("default_rule");
  const text: string = files["charter-of-the-birthday-party.md"];
  expect(text.slice(0, 180)).toBe(
    '---\nadopted: "May 2026"\n---\n\n# Charter of The Birthday Party\n\n## Article I. Name\n\n### Section 1. Name.\n\nThe name of the party is The Birthday Party.\nIt may be called the Party in these documents.\n'.slice(
      0,
      180,
    ),
  );
  expect(text).toContain(
    "The officers fill an office that falls vacant until the next annual meeting.\nThe chair calls a pre-meeting of the officers",
  );
  expect(Object.values(files).join("")).not.toMatch(/Contents|\.\.\.\.|Charter and Bylaws of/);
  expect(faults).toEqual([]);
});

test("a line is made a heading, left out and put back, and two documents are joined", async ({ page }) => {
  await start(page);
  const sent = await mockWrites(page, [{ path: IMPORT, status: 403, json: { error: "forbidden" } }]);
  await ready(page);
  await page.getByText("All text", { exact: true }).click();
  await menuOf(page, "The officers of the Party are:").selectOption("Subheading");
  await menuOf(page, "(c) a baker").selectOption("Leave out");
  await menuOf(page, "(b) a secretary").selectOption("Leave out");
  await menuOf(page, "(b) a secretary").selectOption("Text");
  await page.getByText(/^Before the text/).click();
  await menuOf(page, "Article V. Amendments ....").selectOption("Text");
  // Before the title, nothing may stand: it says so, and the line is left out again.
  await expect(page.getByText(/is the title, but other lines come before it/)).toBeVisible();
  await expect(create(page)).toBeDisabled();
  await menuOf(page, "Article V. Amendments ....").last().selectOption("Leave out");
  await page.getByRole("button", { name: "Join to the document above" }).click();
  await expect(page.getByLabel("Vote to amend")).toHaveCount(1);

  // The page's footer is put back where the PDF has it, and taken out again.
  await page.getByRole("button", { name: /^Put back/ }).click();
  await expect(page.getByText("put back on 4 pages")).toBeVisible();
  await expect(page.getByText("Charter and Bylaws of The Birthday Party – 2")).toBeVisible();
  await page.getByRole("button", { name: /^Leave out: Charter and Bylaws/ }).click();
  await expect(page.getByText("Charter and Bylaws of The Birthday Party – 2")).toHaveCount(0);

  await create(page).click();
  await expect(page.getByRole("alert")).toBeVisible(); // refused: the review is still here
  const { config, files } = sent[0]!.body;
  expect(JSON.parse(config).documents).toHaveLength(1);
  const text: string = files["charter-of-the-birthday-party.md"];
  expect(text).toContain("### The officers of the Party are:");
  expect(text).toContain("(b) a secretary");
  expect(text).not.toContain("(c) a baker");
  expect(text).toContain("\n## Bylaws of The Birthday Party\n");
  await expect(menuOf(page, "The officers of the Party are:")).toHaveValue("level2");
});

test("a PDF with no text, and a file that is none, are refused with the reason, and the next one reads", async ({ page, browser }) => {
  await start(page);
  await page.goto("/#/admin/setup");
  const scan = await pdfOf(browser, '<svg width="300" height="300"><rect width="300" height="300" fill="grey"/></svg>');
  await choose(page, { name: "scan.pdf", mimeType: "application/pdf", buffer: scan });
  await expect(page.getByRole("status").filter({ hasText: "This PDF has no text in it" })).toBeVisible();
  await choose(page, { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a PDF at all") });
  await expect(page.getByRole("status").filter({ hasText: "This file is not a PDF, or it is damaged." })).toBeVisible();
  await choose(page, fixture("no-headings"));
  await expect(page.getByText("No headings were found.")).toBeVisible();
});

test("a text with no headings is created under the title typed for it", async ({ page }) => {
  await start(page);
  const sent = await mockWrites(page);
  await ready(page, "no-headings");
  await page.getByLabel("Title").fill("Platform of The Birthday Party");
  await create(page).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(Object.values(sent[0]!.body["files"])).toEqual([
    expect.stringMatching(/^# Platform of The Birthday Party\n\nWe believe that every birthday is worth keeping\.\n/),
  ]);
});

test("a hyphen the PDF calls a soft one is read, and asked about at a line's end", async ({ page }) => {
  await start(page);
  const sent = await mockWrites(page);
  await page.goto("/#/admin/setup");
  await choose(page, { name: "soft.pdf", mimeType: "application/pdf", buffer: softHyphens() });
  await page.getByRole("button", { name: "organization", exact: true }).click();
  await create(page).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(Object.values(sent[0]!.body["files"])[0]).toContain("The organization is amended by a two-thirds vote.");
});

test("a reload asks first while a review is held, and a sign-out asks once and then leaves", async ({ page }) => {
  await start(page);
  await ready(page);
  const asked: string[] = [];
  let agree = false;
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void (agree ? dialog.accept() : dialog.dismiss());
  });
  await page.evaluate(() => void setTimeout(() => location.reload()));
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  await expect(page.getByLabel("Short name")).toHaveValue("TBP");
  agree = true;
  await page.getByRole("button", { name: /Open account menu/ }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Short name")).toHaveCount(0);
  expect(asked).toEqual(["beforeunload", "confirm"]);
});

test("the review is kept when another page is opened, and asks before Start over drops it", async ({ page }) => {
  await start(page);
  await ready(page);
  await page.getByLabel("Short name").fill("Cake");
  await page.goto("/#/admin");
  await expect(page.getByRole("link", { name: "Set up from a PDF" })).toBeVisible();
  await page.getByRole("link", { name: "Set up from a PDF" }).click();
  await expect(page.getByLabel("Short name")).toHaveValue("Cake");

  await page.getByRole("button", { name: "Start over" }).click();
  const dialog = page.getByRole("dialog", { name: "Start over?" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Short name")).toHaveValue("Cake");
  await page.getByRole("button", { name: "Start over" }).click();
  await dialog.getByRole("button", { name: "Start over" }).click();
  await expect(page.getByLabel("Choose a PDF")).toBeFocused();
});

test("an address in use is marked, and the review stays", async ({ page }) => {
  await start(page);
  const sent = await mockWrites(page, [{ path: IMPORT, status: 409, json: { error: "set-exists" } }]);
  await ready(page);
  await create(page).click();
  const address = page.getByLabel("Address");
  await expect(address).toHaveAttribute("aria-invalid", "true");
  await expect(address).toBeFocused();
  await expect(page.getByText("That address is already used. Choose another.")).toBeVisible();
  await expect(create(page)).toBeDisabled();
  await address.fill("the-party");
  await create(page).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(JSON.parse(sent[1]!.body["config"]).id).toBe("the-party");
});

test("another admin's set of the same PDF, with no vote, is not taken for one's own", async ({ page }) => {
  const held = await start(page);
  await ready(page);
  await page.getByLabel("Vote to amend").first().fill("Two-thirds vote");
  await page.route(`**${IMPORT}`, async (route) => {
    const theirs = stored(route.request().postDataJSON());
    delete theirs.config.documents[0].default_rule;
    held.sets = [theirs];
    await route.fulfill({ status: 409, json: { error: "set-exists" } });
  });
  await create(page).click();
  await expect(page.getByText("That address is already used. Choose another.")).toBeVisible();
  await expect(page.getByLabel("Vote to amend").first()).toHaveValue("Two-thirds vote");
});

for (const saved of [true, false])
  test(`who leaves the page while the set is sent and comes back ${saved ? "is taken to it" : "is told it was refused"}`, async ({
    page,
  }) => {
    const held = await start(page);
    await ready(page);
    let answer: (() => void) | undefined;
    const waits = new Promise<void>((done) => (answer = done));
    await page.route(`**${IMPORT}`, async (route) => {
      if (saved) held.sets = [stored(route.request().postDataJSON())];
      await waits;
      await route.fulfill(saved ? { status: 201, json: { ok: true } } : { status: 403, json: { error: "forbidden" } });
    });
    await create(page).click();
    await page.goto("/#/admin");
    await page.getByRole("link", { name: "Set up from a PDF" }).click();
    await expect(page.getByLabel("Short name")).toBeDisabled();
    answer!();
    if (saved) await expect(page).toHaveURL(/#\/the-birthday-party\/text/);
    else await expect(page.getByRole("alert")).toBeVisible();
  });

test("a long vote with no space in it does not widen a proposal's page", async ({ page }) => {
  await signIn(page);
  await patch(page, (json: any) => {
    const set = json.sets.find((s: any) => s.id === "birthday-party");
    for (const doc of set.config.documents) {
      delete doc.amendment_rules;
      doc.default_rule = { label: "V".repeat(200) };
    }
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByText("V".repeat(200)).first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

for (const same of [true, false])
  test(`after a lost answer, a record with ${same ? "the same texts opens the set" : "other texts under that address keeps the review"}`, async ({
    page,
  }) => {
    const held = await start(page);
    await ready(page);
    let sent: Record<string, any> | undefined;
    await page.route(`**${IMPORT}`, async (route) => {
      sent = route.request().postDataJSON();
      await route.abort("connectionreset");
    });
    await create(page).click();
    await expect(page.getByRole("button", { name: "Check the record" })).toBeVisible();
    await expect(page.getByLabel("Name", { exact: true })).toBeDisabled();
    held.sets = [stored(sent!, same ? undefined : () => "# Another\n\nText.\n")];
    await page.getByRole("button", { name: "Check the record" }).click();
    if (same) await expect(page).toHaveURL(/#\/the-birthday-party\/text/);
    else {
      await expect(page.getByText("That address is already used. Choose another.")).toBeVisible();
      await expect(page.getByLabel("Name", { exact: true })).toBeEnabled();
    }
  });

test("a founding chair makes their set, and everything is off while it is sent", async ({ page }) => {
  const held = await start(page, { name: "Fran Founder", roles: {}, founding: "" });
  await ready(page);
  let answer: (() => void) | undefined;
  const waits = new Promise<void>((done) => (answer = done));
  await page.route(`**${IMPORT}`, async (route) => {
    held.sets = [stored(route.request().postDataJSON())];
    await waits;
    await signIn(page, { name: "Fran Founder", roles: { "the-birthday-party": "chair" }, founding: "the-birthday-party" });
    await route.fulfill({ status: 201, json: { ok: true } });
  });
  await create(page).click();
  await expect(create(page)).toBeDisabled();
  for (const label of ["Name", "Address", "Short name"]) await expect(page.getByLabel(label, { exact: true })).toBeDisabled();
  await expect(menuOf(page, "Article I. Name")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Start over" })).toBeDisabled();
  answer!();
  await expect(page).toHaveURL(/#\/the-birthday-party\/text/);
  await expect(page.getByRole("link", { name: "Admin", exact: true })).toBeVisible(); // the grant became the chair's rights
});

test("a member has no way in", async ({ page }) => {
  await start(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/admin/setup");
  await expect(page.getByText("Only an admin can use this page.")).toBeVisible();
  await expect(page.getByLabel("Choose a PDF")).toHaveCount(0);
});

test("the files can be taken away to correct by hand", async ({ page }) => {
  await start(page);
  await ready(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download these files" }).click()]);
  expect(download.suggestedFilename()).toBe("the-birthday-party-setup.zip");
  const dir = mkdtempSync(join(tmpdir(), "set-up-"));
  await download.saveAs(join(dir, "files.zip"));
  execFileSync("unzip", ["-q", "files.zip"], { cwd: dir });
  expect(load(readFileSync(join(dir, "config.yml"), "utf8"))).toMatchObject({
    id: "the-birthday-party",
    documents: [{ kind: "Charter" }, {}],
  });
  expect(readFileSync(join(dir, "charter-of-the-birthday-party.md"), "utf8")).toMatch(/^# Charter of The Birthday Party\n/);
  expect(readFileSync(join(dir, "bylaws-of-the-birthday-party.md"), "utf8")).toMatch(/^# Bylaws of The Birthday Party\n/);
});

test("words made to break the page do not", async ({ page, browser }) => {
  await start(page);
  const html = `<p>${"&gt;".repeat(300)} deep</p><p>${"x".repeat(20_000)}</p><h1>${"T".repeat(150)}</h1><p>[[blank]] &lt;img src=x onerror=alert(1)&gt;</p>`;
  const buffer = await pdfOf(browser, html);
  await page.goto("/#/admin/setup");
  await choose(page, { name: "hostile.pdf", mimeType: "application/pdf", buffer });
  await page.getByLabel("Title").fill("T".repeat(200));
  await page.getByLabel("Vote to amend").fill("V".repeat(200));
  await page.getByText("All text", { exact: true }).click();
  await expect(page.getByText(/starts with too many > or list marks/)).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});
