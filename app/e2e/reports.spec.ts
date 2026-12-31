import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readStoredZip } from "../test/read-zip";
import { patchStructuralFixture, birthdayParty, mockWrites, patch, proposal, signIn } from "./helpers";

// Proposal 2 recommended by a 9-3-1 count: the smallest package.
const pack = (json: any, id = "2") => {
  const p = proposal(json, id);
  Object.assign(p, {
    status: "recommended",
    locked: true,
    statusHistory: [
      {
        id: "1",
        status: "recommended",
        date: "2026-03-03",
        by: "Chair",
        tally: { yes: 9, no: 3, abstain: 1 },
        boundRev: p.revision,
        wording: { boundRev: p.revision, baseShas: {}, blanks: p.blanks, edits: "current" },
      },
    ],
  });
};

test("Reports is in the nav with no editions and an empty package", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/reports$/);
  await expect(page.getByText("Live draft from the current record — not a published edition.")).toBeVisible();
  await expect(page.getByText("No proposal is recommended yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to proposals" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download interim report (.docx)" })).toBeEnabled();
  await expect.poll(() => page.title()).toMatch(/^Reports · /);
});

test("once an edition is published, the live draft's line links to the latest edition", async ({ page }) => {
  await patch(page, (json) => {
    json.sets
      .find((s: { id: string }) => s.id === "birthday-party")
      .editions.push({ slug: "2027-final", name: "Final report", designation: "final", date: "2026-11-24", publishedBy: "Chair" });
  });
  await page.goto("/#/birthday-party/reports");
  await expect(page.getByText(/Live draft from the current record/).getByRole("link", { name: "latest edition" })).toHaveAttribute(
    "href",
    "#/birthday-party/reports/latest",
  );
});

test("the interim report links to pending proposals and live prints keep the edition label", async ({ page }) => {
  await patch(page, pack);
  await page.goto("/#/birthday-party/reports");
  // Beside both buttons: which of the two files holds the comments.
  await expect(page.getByRole("button", { name: "Download interim report (.docx)" })).toHaveAttribute(
    "title",
    /an index of the other proposals and amendments, without comments\./,
  );
  await expect(page.getByRole("button", { name: "Download full record (.zip)" })).toHaveAttribute(
    "title",
    /^Download the report with the comments on every proposal\b/,
  );
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { name: /: Reports$/ })).toBeHidden();
  // Paper is headed by the document, without the screen's working lines.
  await expect(page.getByRole("heading", { name: /: Committee Report$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Committee Report", exact: true })).toBeHidden();
  await expect(page.getByText(/Live draft from the current record/)).toBeVisible();
  await expect(page.getByText("Where things stand:")).toBeHidden();
  await expect(page.getByText(/Record revision \d/)).toHaveCount(0);
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("link", { name: "pending proposals" }).click();
  await expect(page.getByRole("button", { name: /^Awaiting decision\b/ })).toHaveAttribute("aria-pressed", "true");
});

test("the Report closes with the proposals the committee did not recommend, with result and date and never their wording", async ({
  page,
}) => {
  await patch(page, (json) => {
    pack(json);
    const p = proposal(json, "3");
    Object.assign(p, {
      status: "not-recommended",
      locked: true,
      statusHistory: [{ id: "9", status: "not-recommended", date: "2026-03-03", by: "Chair", tally: { yes: 1, no: 9, abstain: 0 } }],
    });
  });
  await page.goto("/#/birthday-party/reports");
  const closing = page.getByRole("region", { name: "Not recommended" });
  await expect(closing.getByRole("listitem")).toHaveCount(1);
  await expect(closing).toContainText(/^Not recommended\s*#3 — .+\s+·\s+3\s+Mar\s+2026\s+·\s+1\s+yes,\s+9\s+no,\s+0\s+abstain$/);
});

test("the closing Not recommended list shows even when nothing is in the package", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "3"), {
      status: "not-recommended",
      locked: true,
      statusHistory: [{ id: "9", status: "not-recommended", date: "2026-03-03", by: "Chair", tally: { yes: 1, no: 9, abstain: 0 } }],
    });
  });
  await page.goto("/#/birthday-party/reports");
  await expect(page.getByText("No proposal is recommended yet.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Not recommended" }).getByRole("link", { name: /^#3 — / })).toBeVisible();
});

test("a pure insertion has its unchanged paragraph in Proposed wording, Redline and Report", async ({ page }) => {
  await patch(page, (json) => {
    const d = birthdayParty(json).documents[0]!;
    d.base.text = "# Bylaws\n\n## Article I – Purpose\n\nThe charter stands.\nIt lasts until amended.\n\nFirst procedure.\n";
    proposal(json, "2").edits = { [d.id]: [[7, 7, ["New procedure.", ""]]] };
    pack(json);
  });
  await page.goto("/#/birthday-party/p/2");
  const paragraph = "The charter stands. It lasts until amended.";
  await expect(page.locator(".insertion-context")).toHaveText(paragraph);
  await page.getByRole("radio", { name: "Redline", exact: true }).check({ force: true });
  await expect(page.locator(".insertion-context")).toHaveText(paragraph);
  await expect(page.locator(".hunk ins")).toContainText("New procedure.");
  await page.goto("/#/birthday-party/reports");
  await expect(page.locator("#report .insertion-context")).toHaveText(paragraph);
  await expect(page.locator("#report")).not.toContainText("nothing is replaced");
});

test("the live report retains a vote with no bound wording and withholds its unrecorded wording", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await patch(page, (json) => {
    pack(json);
    const p = proposal(json, "2");
    p.statusHistory = [{ id: "1", status: "recommended", tally: { yes: 7, no: 1, abstain: 0 } }];
    const doc = birthdayParty(json).documents[0].id;
    p.edits = { [doc]: [[0, 1, ["Unverified draft wording."]]] };
  });
  await page.goto("/#/birthday-party/reports");
  const report = page.locator("#report");
  await expect(report.getByText("7 yes, 1 no, 0 abstain")).toBeVisible();
  await expect(report.getByText("Exact wording not recorded")).toBeVisible();
  await expect(report).not.toContainText("Unverified draft wording.");
  await page.getByRole("group", { name: "Document" }).getByText("Notice", { exact: true }).click();
  const notice = page.locator("#notice");
  await expect(notice.getByText("Exact wording not recorded")).toBeVisible();
  await expect(notice.getByText("No recommended proposal has verified wording for notice.")).toBeVisible();
  await expect(notice).not.toContainText("Unverified draft wording.");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download full record (.zip)" }).click();
  const files = readStoredZip(await readFile(await (await download).path()));
  expect(files["report.md"]).toContain("Exact wording not recorded");
  expect(files["report.md"]).not.toContain("Unverified draft wording.");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  await expect(dialog.getByText("Exact wording could not be verified.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Confirm publication" })).toBeDisabled();
});

test("no in_package status says so", async ({ page }) => {
  await patch(page, (json) => {
    for (const s of birthdayParty(json).config.statuses) s.in_package = false;
  });
  await page.goto("/#/birthday-party/reports");
  await expect(page.getByText("No status in this set’s configuration makes a proposal recommended.")).toBeVisible();
});

test("the live Report and Notice show the package", async ({ page }) => {
  await patch(page, (json) => {
    pack(json);
    proposal(json, "2").edits = { [birthdayParty(json).documents[0].id]: [[4, 5, ["Exact recommended wording."]]] };
  });
  await page.goto("/#/birthday-party/reports");
  await expect(page.getByRole("heading", { name: "Committee Report" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^#2 / })).toBeVisible();
  await expect(page.locator("#report").getByText("Recommended").first()).toBeVisible();
  await expect(page.locator("#report").getByText("9 yes, 3 no, 1 abstain").first()).toBeVisible();
  await expect(page.locator("#report").getByText("Exact recommended wording.", { exact: true })).toBeVisible();
  await page.getByRole("group", { name: "Document" }).getByText("Notice", { exact: true }).click();
  const notice = page.locator("#notice");
  await expect(notice.getByRole("heading", { name: "Notice of proposed amendments" })).toBeVisible();
  await expect(notice).toContainText(/To amend .+ by /);
  // The redline under each item is its changed passages, not the whole document once per item.
  await expect(notice.locator(".doc .gap").first()).toBeVisible();
  // RONR 57:14: the formal statement comes before the current and proposed columns.
  const statement = notice.getByText(/^To amend .+ by /).first();
  const current = notice.getByText("Current:", { exact: true }).first();
  expect(
    await statement.evaluate((a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING), await current.elementHandle()),
  ).toBe(true);
  // On paper each change appears once, in the redline, with no rows counting what did not change.
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { name: /: Notice of proposed amendments$/ })).toBeVisible();
  await expect(statement).toBeVisible();
  await expect(current).toBeHidden();
  await expect(notice.locator(".doc ins").first()).toBeVisible();
  await expect(notice.locator(".doc .gap").first()).toBeHidden();
  await expect(notice.locator("h4").first()).toHaveCSS("break-after", "avoid");
});

test("a package proposal decided by consensus shows that manner in the Report, not a count", async ({ page }) => {
  await patch(page, (json) => {
    pack(json);
    const decision = proposal(json, "2").statusHistory[0];
    delete decision.tally;
    decision.consensus = true;
  });
  await page.goto("/#/birthday-party/reports");
  await expect(page.locator("#report").getByText("by consensus").first()).toBeVisible();
  await expect(page.locator("#report").getByText("9 yes, 3 no, 1 abstain")).toHaveCount(0);
});

test("Before you publish lists what is left and the full text opens on the package", async ({ page }) => {
  await signIn(page);
  await patch(page, (json) => {
    pack(json);
  });
  await page.goto("/#/birthday-party/reports");
  const todo = page.getByRole("region", { name: "Before you publish" });
  await expect(todo.getByRole("region", { name: "Proposals with no recorded decision" })).toBeVisible();
  await expect(todo.getByRole("region", { name: "Overlapping changes" })).toHaveCount(0);
  await page.getByRole("radio", { name: "Full text as amended (unofficial)" }).check({ force: true });
  await expect(page.getByRole("heading", { name: "Full text as amended (unofficial)", exact: true })).toBeVisible();
  await expect(page.getByText(/Recommended proposals$/)).toBeVisible();
});

test("overlapping package proposals are listed and withhold the full text, naming both and the ways out", async ({ page }) => {
  await signIn(page);
  await patch(page, (json) => {
    pack(json, "4.2");
    pack(json, "4.3");
  });
  await page.goto("/#/birthday-party/reports");
  const overlaps = page.getByRole("region", { name: "Before you publish" }).getByRole("region", { name: "Overlapping changes" });
  await expect(overlaps).toContainText("#4.2 and #4.3");
  await page.getByRole("radio", { name: "Full text as amended (unofficial)" }).check({ force: true });
  await expect(page.getByText("Resolve the overlapping proposals before printing a composite.")).toBeVisible();
  await expect(page.getByText("#4.2 and #4.3 change the same words.", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Full text as amended" }).getByRole("link", { name: "Combined", exact: true }),
  ).toHaveAttribute("href", /combine\?sel=4\.2,4\.3$/);
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeDisabled();
});

test("a behind package member blocks both documents", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await patch(page, (json) => {
    pack(json);
    proposal(json, "2").behind = { onto: "adopted", result: "rebased" };
  });
  await page.goto("/#/birthday-party/reports");
  // A member is not shown the chair's checklist, only why the Report waits and which proposals it waits for.
  await expect(page.getByText("until the chair or an admin brings this proposal up to date")).toBeVisible();
  await expect(page.getByRole("region", { name: "Before you publish" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^#2 / })).toHaveAttribute("href", "#/birthday-party/p/2");
  await expect(page.getByRole("heading", { name: "Notice of proposed amendments" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Committee Report" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Document" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Update all recommended proposals" })).toHaveCount(0);
});

test("Combined's Export has no Notice", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("button", { name: "Notice", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download interim report (.docx)" })).toHaveCount(0);
  for (const name of ["Markdown", "Copy as plain text", "Print"])
    await expect(page.getByRole("button", { name, exact: true }).first()).toBeVisible();
});

test("a member downloads a valid interim record from the loaded snapshot while offline", async ({ page, context }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await patch(page, (json) => {
    pack(json);
    json.revision = 1234;
    proposal(json, "2").behind = { onto: "adopted", result: "rebased" };
  });
  await page.goto("/#/birthday-party/reports");
  await expect(page.getByText("until the chair or an admin brings this proposal up to date")).toBeVisible();
  await context.setOffline(true);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download full record (.zip)" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^birthday-party-interim-record-.*\.zip$/);
  const files = readStoredZip(await readFile(await download.path()));
  expect(Object.keys(files)).toEqual(["report.md", "snapshot.json", "manifest.json"]);
  expect(files["report.md"]).toMatch(/#2[^\n]*shown as if updated/);
  expect(JSON.parse(files["snapshot.json"]!).revision).toBe(1234);
  expect(JSON.parse(files["manifest.json"]!).revision).toBe(1234);
});

test("a member downloads just the interim report as a Word document", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await patch(page, pack);
  await page.goto("/#/birthday-party/reports");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download interim report (.docx)" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^birthday-party-interim-report-.*\.docx$/);
  const doc = readStoredZip(await readFile(await download.path()));
  expect(Object.keys(doc)).toContain("word/document.xml");
  expect(doc["word/document.xml"]).toContain("interim and unofficial");
  const broken = await page.evaluate(
    (parts) => parts.filter((xml) => new DOMParser().parseFromString(xml, "application/xml").querySelector("parsererror")).length,
    Object.values(doc),
  );
  expect(broken).toBe(0);
});

test("Reports makes no request of its own", async ({ page }) => {
  await patch(page, pack);
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const seen: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) seen.push(r.url());
  });
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" }).click();
  await expect(page.getByRole("heading", { name: "Committee Report" })).toBeVisible();
  expect(seen).toEqual([]);
});

test("phone: Reports is reachable and the page does not scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await patch(page, pack);
  await page.goto("/#/birthday-party");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" }).click();
  await expect(page.getByRole("heading", { name: "Committee Report" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("a chair updates the package and sees both the result and the restored report", async ({ page }) => {
  await signIn(page);
  const sent = await mockWrites(page);
  await patch(page, (json) => {
    const p = proposal(json, "2");
    birthdayParty(json).config.statuses.push({ id: "package-draft", label: "Package draft", applies_to: ["proposal"], in_package: true });
    p.status = "package-draft";
    if (sent.length === 0) p.behind = { onto: "adopted", result: "rebased" };
  });
  await page.goto("/#/birthday-party/reports");
  await expect(page.getByRole("heading", { name: "On an earlier text" })).toBeVisible();
  const checkingSession = Promise.withResolvers<void>();
  const releaseSession = Promise.withResolvers<void>();
  await page.route(
    "**/api/session",
    async (route) => {
      checkingSession.resolve();
      await releaseSession.promise;
      await route.fallback();
    },
    { times: 1 },
  );
  await page.route(
    "**/api/version",
    async (route) => {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await checkingSession.promise;
      await route.fallback();
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Update all recommended proposals" }).click();
  await checkingSession.promise;
  try {
    await expect(page.getByRole("status").filter({ hasText: "Updating proposals…" })).toBeVisible();
    expect(sent).toEqual([]);
  } finally {
    releaseSession.resolve();
  }
  await expect(page.getByRole("heading", { name: "Committee Report" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: /#2.*Updated/ })).toBeVisible();
  expect(sent.map(({ path, body }) => [path, body])).toEqual([
    ["/api/proposal/5/rebase", { set: "birthday-party", expectedRev: 1, expectedId: "2", scope: "package" }],
  ]);
});

test("shows required fields before publication", async ({ page }) => {
  await signIn(page);
  await patch(page, (json) => {
    pack(json);
    proposal(json, "2").body = [{ heading: "justification", text: "Heading case matters." }];
  });
  await page.goto("/#/birthday-party/reports");
  const fields = page.getByRole("region", { name: "Fields needed for publication" });
  await expect(fields.getByRole("link", { name: /^#2 / })).toHaveAttribute("href", /#\/birthday-party\/p\/2/);
  await expect(fields).toContainText("Justification");
  await expect(page.getByRole("heading", { name: "Committee Report" })).toBeVisible();
});

test("the publication blocker lands the chair on the proposal's Report explanation", async ({ page }) => {
  await signIn(page, { name: "Chair", roles: { "birthday-party": "chair" } });
  await patch(page, (json) => {
    pack(json);
    proposal(json, "2").body = [];
  });
  await page.route("**/api/report-rationales?*", (route) =>
    route.fulfill({
      json: {
        dataVersion: 1,
        decision: "1",
        revision: 1,
        headings: ["Justification"],
        current: {},
        canSubmit: true,
        canAccept: true,
        rationales: [],
      },
    }),
  );
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("region", { name: "Fields needed for publication" }).getByRole("link", { name: /^#2 / }).click();
  await expect(page.getByRole("heading", { name: "Report explanation" })).toBeFocused();
});

test("structural numbering follows adopted section 4", async ({ page }) => {
  let reportOrder = ["A", "B"];
  await patchStructuralFixture(page, (set) => {
    set.config.report_order = reportOrder;
    for (const p of set.proposals) {
      p.locked = true;
      p.statusHistory = [
        {
          id: String(p.number),
          status: p.status,
          boundRev: p.revision,
          wording: { boundRev: p.revision, baseShas: { bylaws: set.documents[0].base.sha }, blanks: p.blanks, edits: "current" },
        },
      ];
    }
  });
  await page.goto("/#/birthday-party/reports?sel=A,B");
  const report = page.getByRole("region", { name: "Illustrated locations" });
  const b = report.getByRole("link", { name: "Proposal B", exact: true });
  await expect(b).toHaveAttribute("href", "#/birthday-party/p/B");
  await expect(report.getByText("adopted §4 → projected §5", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: "Full text as amended (unofficial)" }).check({ force: true });
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { name: /: Full text as amended \(unofficial\)$/ })).toBeVisible();
  expect(await page.locator("main").evaluate((el) => getComputedStyle(el).page)).toBe("composite");
  await expect(page.getByRole("heading", { name: "Sec. 5. Eligibility", exact: true })).toBeVisible();
  await expect(page.getByText("All residents qualify.", { exact: true })).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await page.goto("/#/birthday-party/reports?sel=B");
  await page.getByRole("group", { name: "Document" }).getByText("Report", { exact: true }).click();
  await expect(report.getByText("adopted §4 → projected §4", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("article").filter({ has: page.getByRole("heading", { name: "#B — Fixture B" }) })).toContainText(
    "Report item 2",
  );
  reportOrder = ["B", "A"];
  await page.reload();
  await expect(report.getByText("adopted §4 → projected §4", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("article").filter({ has: page.getByRole("heading", { name: "#B — Fixture B" }) })).toContainText(
    "Report item 1",
  );
  await expect(b).toHaveCount(0);
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("group", { name: "Document" }).getByText("Notice", { exact: true }).click();
  await expect(page.getByText(/Renumber Sections 4 and 5 as Sections 5 and 6, respectively/).first()).toBeVisible();
});

test("a chair confirms publication once and reaches its permanent link", async ({ page }) => {
  await signIn(page);
  await patch(page, (snapshot) => {
    pack(snapshot);
    birthdayParty(snapshot).config.template = [];
  });
  const writes = await mockWrites(page);
  await page.route("**/api/editions/birthday-party/2027-draft-1", (route) =>
    route.fulfill({
      json: {
        v: 2,
        set: "birthday-party",
        slug: "2027-draft-1",
        name: "Town hall packet",
        designation: "draft",
        date: "2026-11-24",
        publishedAt: "2026-11-28",
        publishedBy: "Chair",
        package: [],
        composite: { included: false, reason: "Separate consideration." },
        organization: "Organization",
        committee: "Committee",
        cycle: "2027",
        documents: [],
        proposals: [],
        baseTexts: {},
      },
    }),
  );
  await page.goto("/#/birthday-party/reports");
  const opener = page.getByRole("button", { name: "Publish edition…" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(opener).toBeFocused();
  expect(writes).toHaveLength(0);
  await opener.click();
  await dialog.getByLabel("Title").fill("Town hall packet");
  await dialog.getByRole("button", { name: "Confirm publication" }).click();
  await expect(page).toHaveURL(/reports\/2027-draft-1$/);
  await expect(page.getByRole("heading", { name: "Town hall packet" })).toBeVisible();
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page.getByRole("radio", { name: "Full text as amended", exact: true })).toHaveCount(0);
  expect(writes.map((write) => write.path)).toEqual(["/api/editions"]);
});

// #3 cut, then declared a minority report on its own decision.
const own = (json: any) => {
  const p = proposal(json, "3");
  Object.assign(p, {
    status: "not-recommended",
    locked: true,
    statusHistory: [
      {
        id: "9",
        status: "not-recommended",
        date: "2026-03-03",
        boundRev: p.revision,
        wording: { boundRev: p.revision, baseShas: {}, blanks: p.blanks, edits: "current" },
      },
    ],
    minorityReport: { for: "3", declaredAt: "2026-03-04T00:00:00Z", signers: [{ name: "Ada Signer" }] },
  });
};

test("the publish dialog lists a minority report apart from the recommended proposals, and names one that holds it up", async ({
  page,
}) => {
  let behind = false;
  await signIn(page);
  await patch(page, (json) => {
    pack(json);
    own(json);
    birthdayParty(json).config.template = [];
    if (behind) proposal(json, "3").behind = { onto: "adopted", result: "conflict" };
  });
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  const lists = dialog.getByRole("list");
  await expect(dialog.getByRole("heading", { name: "Minority reports" })).toBeVisible();
  await expect(lists.first().getByRole("listitem")).toHaveText([/^#2 /]);
  await expect(lists.nth(1).getByRole("listitem")).toHaveText([/^#3\s[\s\S]*\(minority report asking for adoption\)$/]);
  behind = true;
  await page.reload();
  await page.getByRole("button", { name: "Publish edition…" }).click();
  await expect(dialog.getByRole("listitem")).toHaveText([
    /^#3 Update it to the current text\. \(minority report\) Its wording is frozen while it is a minority report: withdraw the declaration first\.$/,
  ]);
});

test("a supplement prints a minority report on its own decision as asking for adoption, and lists it as removed", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.route("**/api/editions/birthday-party/2027-supplement-1", (route) =>
    route.fulfill({
      json: {
        v: 2,
        set: "birthday-party",
        slug: "2027-supplement-1",
        name: "Supplement",
        designation: "supplement",
        date: "2026-11-24",
        publishedAt: "2026-11-28",
        publishedBy: "Chair",
        package: [],
        composite: { included: false, reason: "Separate consideration." },
        organization: "Organization",
        committee: "Committee",
        cycle: "2027",
        documents: [],
        baseTexts: {},
        supplement: { final: "2027-final", previous: "2027-final", changed: ["3"], removed: ["3"] },
        proposals: [
          {
            id: "3",
            title: "Kept by the few",
            number: 3,
            author: "A",
            status: "not-recommended",
            statusLabel: "Not recommended",
            minorityReport: { for: "3", declaredAt: "2026-03-04T00:00:00Z", signers: [{ name: "Ada Signer" }] },
            body: [],
            edits: {},
            blanks: {},
            passages: [],
            statusHistory: [],
          },
        ],
      },
    }),
  );
  await page.goto("/#/birthday-party/reports/2027-supplement-1");
  await expect(page.getByText("Removed from the recommended proposals: #3")).toBeVisible();
  await page.getByText("Complete report", { exact: true }).click();
  await expect(page.getByText("Minority report: the signers ask that this proposal be adopted.")).toBeVisible();
  await expect(page.getByText("ask that #3 be adopted.")).toBeVisible();
});

test("a reader downloads a published edition as a Word document", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.route("**/api/editions/birthday-party/2027-draft-1", (route) =>
    route.fulfill({
      json: {
        v: 2,
        set: "birthday-party",
        slug: "2027-draft-1",
        name: "Town hall packet",
        designation: "draft",
        date: "2026-11-24",
        publishedAt: "2026-11-28",
        publishedBy: "Chair",
        package: [],
        composite: { included: false, reason: "Separate consideration." },
        organization: "Organization",
        committee: "Committee",
        cycle: "2027",
        documents: [],
        proposals: [],
        baseTexts: {},
      },
    }),
  );
  await page.goto("/#/birthday-party/reports/2027-draft-1");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Word", exact: true }).click()]);
  expect(download.suggestedFilename()).toBe("birthday-party-2027-draft-1-report.docx");
  const doc = readStoredZip(await readFile(await download.path()));
  expect(doc["word/document.xml"]).toContain("Town hall packet");
  expect(doc["word/footer1.xml"]).toContain("DRAFT — not for adoption");
  const broken = await page.evaluate(
    (parts) => parts.filter((xml) => new DOMParser().parseFromString(xml, "application/xml").querySelector("parsererror")).length,
    Object.values(doc),
  );
  expect(broken).toBe(0);
});

test("a published edition strikes and inserts only the changed words, and names an unfilled blank by its label", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  const now = "The term is two years. Others stay.";
  const next = "The term is [[TERM]] years. Others stay.";
  await page.route("**/api/editions/birthday-party/2027-draft-1", (route) =>
    route.fulfill({
      json: {
        v: 2,
        set: "birthday-party",
        slug: "2027-draft-1",
        name: "Town hall packet",
        designation: "draft",
        date: "2026-11-24",
        publishedAt: "2026-11-28",
        publishedBy: "Chair",
        package: ["2"],
        composite: { included: false, reason: "Separate consideration." },
        organization: "Organization",
        committee: "Committee",
        cycle: "2027",
        documents: [{ id: "bylaws", title: "Bylaws", sha: "s" }],
        proposals: [
          {
            id: "2",
            number: 2,
            title: "Terms",
            status: "recommended",
            statusLabel: "Recommended",
            revision: 1,
            body: [],
            alternatives: [],
            statusHistory: [],
            blanks: { TERM: { label: "Length of term", candidates: ["three", "four"] } },
            edits: { bylaws: [[0, 1, [next]]] },
            passages: [{ doc: "bylaws", current: [now], proposed: [next], statement: "Amend the term." }],
          },
        ],
        baseTexts: { s: now + "\n" },
      },
    }),
  );
  await page.goto("/#/birthday-party/reports/2027-draft-1");
  const passage = page.locator(".edition-passage");
  await expect(passage.locator("del")).toHaveText("two");
  await expect(passage.locator("ins")).toHaveText("Length of term");
  await expect(passage).toContainText("The term is [Length of term] years.");
  await expect(passage).not.toContainText("TERM");
});

test("an ordinary member can open an edition but cannot publish", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/reports");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish edition…" })).toHaveCount(0);
  await page.route("**/api/editions/birthday-party/missing", (route) => route.fulfill({ status: 404, json: { error: "not-found" } }));
  await page.goto("/#/birthday-party/reports/missing");
  await expect(page.getByRole("alert")).toContainText("Edition not found.");
  await page.getByRole("link", { name: "Reports and edition history" }).click();
  await expect(page.getByRole("heading", { name: /: Reports$/ })).toBeVisible();
});

test("an Access redirect on an edition gives sign-in feedback", async ({ page }) => {
  let expired = false;
  await page.route("**/api/editions/birthday-party/2027-draft-1", (route) =>
    expired
      ? route.fulfill({ status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/example" } })
      : route.abort(),
  );
  await page.goto("/#/birthday-party/reports/2027-draft-1");
  await expect(page.getByRole("alert")).toBeVisible();
  expired = true;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("alert")).toHaveText("Sign in with access to this edition.");
});

test("a slow edition fetch cannot replace the newly selected edition", async ({ page }) => {
  let release: () => void = () => {};
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const packet = (slug: string, name: string) => ({
    v: 2,
    set: "birthday-party",
    slug,
    name,
    designation: "draft",
    date: "2026-11-24",
    publishedAt: "2026-11-28",
    publishedBy: "Chair",
    package: [],
    composite: { included: false, reason: "Separate consideration." },
    organization: "Organization",
    committee: "Committee",
    cycle: "2027",
    documents: [],
    proposals: [],
    baseTexts: {},
  });
  await page.route("**/api/editions/birthday-party/2027-draft-1", async (route) => {
    await slow;
    await route.fulfill({ json: packet("2027-draft-1", "Earlier packet") }).catch(() => {});
  });
  await page.route("**/api/editions/birthday-party/2027-draft-2", (route) =>
    route.fulfill({ json: packet("2027-draft-2", "Newer packet") }),
  );
  const started = page.waitForRequest("**/api/editions/birthday-party/2027-draft-1");
  await page.goto("/#/birthday-party/reports/2027-draft-1");
  await started;
  await page.goto("/#/birthday-party/reports/2027-draft-2");
  await expect(page.getByRole("heading", { name: "Newer packet" })).toBeVisible();
  release();
  await expect(page.getByRole("heading", { name: "Earlier packet" })).toHaveCount(0);
});

const fix = (id: string, yes: number, no: number) => ({
  id,
  tally: { yes, no, abstain: 0 },
  reason: "Miscopied",
  source: "Minutes",
  by: "Chair",
  date: "2026-03-05",
  recordedAt: "2026-03-05T10:00:00Z",
});

test("an edition lists each item removed from the report with the recommendation and the vote that removed it and the vote history it was published with", async ({
  page,
}) => {
  await page.route("**/api/editions/birthday-party/2027-draft-1", (route) =>
    route.fulfill({
      json: {
        v: 2,
        set: "birthday-party",
        slug: "2027-draft-1",
        name: "Draft with a cut",
        designation: "draft",
        date: "2026-11-24",
        publishedAt: "2026-11-28",
        publishedBy: "Chair",
        package: ["8"],
        composite: { included: false, reason: "Separate consideration." },
        organization: "Organization",
        committee: "Committee",
        cycle: "2027",
        documents: [],
        baseTexts: {},
        proposals: [
          {
            id: "8",
            title: "Hold the seat",
            number: 8,
            author: "A",
            status: "recommended",
            statusLabel: "Recommended",
            decisionId: "12",
            body: [],
            edits: {},
            blanks: {},
            passages: [],
            statusHistory: [
              {
                id: "10",
                status: "recommended",
                date: "2026-03-01",
                tally: { yes: 7, no: 2, abstain: 0 },
                wording: { boundRev: 1, baseShas: {}, blanks: {}, edits: "current" },
                corrections: [fix("11", 6, 3)],
              },
              { id: "11", status: "discussing", reconsiders: "10" },
              { id: "12", status: "recommended", date: "2026-04-01", tally: { yes: 8, no: 1, abstain: 0 } },
            ],
            placementHistory: [
              {
                id: "13",
                decision: "10",
                question: "Remove #8 for time?",
                placement: "cut",
                carried: true,
                boundRev: 1,
                tally: { yes: 3, no: 2, abstain: 0 },
              },
              {
                id: "14",
                decision: "12",
                question: "Move #8 later?",
                placement: "reserve",
                carried: true,
                boundRev: 1,
                tally: { yes: 4, no: 1, abstain: 0 },
              },
            ],
          },
        ],
        cut: [
          {
            id: "7",
            title: "Move the seat",
            number: 7,
            statusLabel: "Recommended",
            amendments: [{ id: "7.1", title: "Keep the seat" }],
            decision: { id: "3", status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } },
            vote: {
              id: "4",
              decision: "3",
              question: "Remove #7 for time?",
              placement: "cut",
              carried: true,
              boundRev: 1,
              tally: { yes: 2, no: 1, abstain: 0 },
              roll: [
                { member: "Ann", vote: "yes" },
                { member: "Bo", vote: "yes" },
                { member: "Cy", vote: "no" },
              ],
              corrections: [
                {
                  ...fix("5", 1, 2),
                  roll: [
                    { member: "Ann", vote: "yes" },
                    { member: "Bo", vote: "no" },
                    { member: "Cy", vote: "no" },
                  ],
                },
              ],
            },
          },
        ],
      },
    }),
  );
  await page.goto("/#/birthday-party/reports/2027-draft-1");
  await expect(page.getByRole("heading", { name: "Removed from the report" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "#7 — Move the seat" })).toBeVisible();
  await expect(page.getByText(/Standing decision · Recommended · 9\s+yes,\s+3\s+no,\s+1\s+abstain/)).toBeVisible();
  await expect(
    page.getByText(
      /Removed from the report\s+·\s+carried, 1\s+yes,\s+2\s+no,\s+0\s+abstain\s+·\s+count corrected, first recorded 2\s+yes,\s+1\s+no,\s+0\s+abstain/,
    ),
  ).toBeVisible();
  await expect(page.getByText("Roll call as first recorded: Ann: yes, Bo: yes, Cy: no")).toBeVisible();
  await expect(page.getByText("Roll call corrected: Bo: yes → no")).toBeVisible();
  // A packaged item: the corrected count leads, the first one is kept, and the cut on the replaced decision no longer applies.
  await expect(
    page.getByText(
      /Reconsidered decision\s+·\s+Recommended\s+·\s+6\s+yes,\s+3\s+no,\s+0\s+abstain\s+·\s+count corrected, first recorded 7\s+yes,\s+2\s+no,\s+0\s+abstain/,
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      /Count corrected from 7\s+yes,\s+2\s+no,\s+0\s+abstain to 6\s+yes,\s+3\s+no,\s+0\s+abstain\s+·\s+Miscopied\s+·\s+source Minutes\s+·\s+[^·]+\s+·\s+recorded by Chair\s+·\s+this count stands/,
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      /Placement vote on a reconsidered decision of 1\s+Mar\s+2026 \(6\s+yes,\s+3\s+no,\s+0\s+abstain\), no longer applies\s+·\s+Removed from the report\s+·\s+carried, 3\s+yes/,
    ),
  ).toBeVisible();
  await expect(page.getByText(/^Only if there is time\s+·\s+carried, 4\s+yes,\s+1\s+no,\s+0\s+abstain/)).toBeVisible();
  await expect(page.getByText("With its amendments #7.1 Keep the seat")).toBeVisible();
});

// "Where things stand" (SPEC §8): the counts, then what stops publishing apart from what only leaves the text unsettled.
const standing = (page: Page) => page.getByRole("region", { name: "Where things stand" }).getByRole("paragraph");

test("the Report says where things stand to every reader: counts in the set's own words, open votes and what is held over", async ({
  page,
}) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await patch(page, (json) => {
    pack(json, "2");
    pack(json, "3");
    pack(json, "7");
    Object.assign(proposal(json, "7"), { status: "ratify" });
    proposal(json, "7").statusHistory[0].status = "ratify";
    for (const id of ["8", "9"]) proposal(json, id).locked = true;
    proposal(json, "6").stateHistory = [{ event: "held-over", by: "Chair", date: "2026-12-20", to: "2099-01-03", note: "Numbers to come" }];
  });
  await page.goto("/#/birthday-party/reports");
  await expect(standing(page)).toHaveText([
    "Where things stand: 2 Recommended, 1 To ratify, 1 held over (#6 until 3 Jan 2099), 14 still to decide (2 with the vote open).",
    "Nothing blocks publishing what is in the report so far.",
  ]);
  await expect(page.getByRole("region", { name: "Before you publish" })).toHaveCount(0);
  await page.emulateMedia({ media: "print" });
  await expect(standing(page)).toHaveCount(0);
  await page.emulateMedia({ media: "screen" });
  await standing(page).getByRole("link", { name: "#6", exact: true }).click();
  await expect(page.locator('.margin-card[data-proposal-id="6"] .note-head').first()).toHaveAttribute("aria-expanded", "true");
});

test("a held-over number opens its note in the document that draws it, not in the first one", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    const first = set.documents[0].id;
    set.config.documents.push({ ...set.config.documents[0], id: "rules", title: "House Rules" });
    set.documents.push({ ...set.documents[0], id: "rules" });
    const p = proposal(json, "6");
    p.edits = { rules: p.edits[first] };
    p.stateHistory = [{ event: "held-over", by: "Chair", date: "2026-12-20", to: "2099-01-03", note: "Numbers to come" }];
  });
  await page.goto("/#/birthday-party/reports");
  const link = standing(page).getByRole("link", { name: "#6" });
  await expect(link).toHaveAttribute("href", "#/birthday-party/text/rules?note=6");
  await link.click();
  await expect(page.locator('.note-head[aria-expanded="true"]')).toHaveCount(1);
  await expect(page.locator('.note-head[aria-expanded="true"]')).toBeInViewport();
});

test("two statuses in the report may carry the same label", async ({ page }) => {
  await patch(page, (json) => {
    pack(json, "2");
    pack(json, "7");
    Object.assign(proposal(json, "7"), { status: "ratify" });
    proposal(json, "7").statusHistory[0].status = "ratify";
    birthdayParty(json).config.statuses.find((s: any) => s.id === "ratify").label = "Recommended";
  });
  await page.goto("/#/birthday-party/reports");
  await expect(standing(page).first()).toHaveText("Where things stand: 1 Recommended, 1 Recommended, 16 still to decide.");
});

test("with nothing undecided, the Report says so, and says it differently while something is held over or the set is empty", async ({
  page,
}) => {
  let held = false;
  let empty = false;
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.proposals = empty ? [] : [proposal(json, "2"), proposal(json, "6")];
    if (empty) return;
    pack(json, "2");
    if (held) proposal(json, "6").stateHistory = [{ event: "held-over", by: "Chair", date: "2026-12-20", to: "2099-01-03" }];
    else pack(json, "6");
  });
  await page.goto("/#/birthday-party/reports");
  await expect(standing(page).first()).toHaveText("Where things stand: 2 Recommended, nothing left to decide.");
  held = true;
  await page.reload();
  await expect(standing(page).first()).toHaveText(
    "Where things stand: 1 Recommended, 1 held over (#6 until 3 Jan 2099), nothing else to decide.",
  );
  empty = true;
  await page.reload();
  await expect(standing(page).first()).toHaveText("Where things stand: no proposals yet.");
});

test("with nothing recommended, the Report says once that it fills in as decisions are recorded", async ({ page }) => {
  await page.goto("/#/birthday-party/reports");
  await expect(standing(page)).toHaveText(["Where things stand: 18 still to decide."]);
  await expect(page.locator(".empty")).toContainText("No proposal is recommended yet.");
  await expect(page.locator(".empty")).toContainText("The report fills in as the chair records decisions.");
});

test("with nothing recommended and an illustration shown, the one line stands in place of the empty block", async ({ page }) => {
  await page.goto("/#/birthday-party/reports?sel=2");
  await expect(page.getByText("Nothing is in the report yet. It fills in as the chair records decisions.")).toHaveCount(1);
  await expect(page.locator(".empty")).toHaveCount(0);
});

const stands: Array<[string, (json: any) => void, string]> = [
  [
    "a missing field",
    (json) => {
      pack(json);
      proposal(json, "2").body = [];
    },
    "The report cannot be published yet: #2 is missing Justification.",
  ],
  [
    "wording on an earlier text",
    (json) => {
      pack(json);
      proposal(json, "2").behind = { onto: "adopted", result: "rebased" };
    },
    "The report cannot be published yet: #2 is on an earlier text.",
  ],
  [
    "wording that cannot be verified",
    (json) => {
      pack(json);
      delete proposal(json, "2").statusHistory[0].wording;
    },
    "The report cannot be published yet: #2: Exact wording unavailable.",
  ],
  ["a blank", (json) => pack(json, "4.1"), "It can be published, but the text is not settled: #4.1 leaves a blank to fill."],
  [
    "competing versions",
    (json) => {
      pack(json, "5");
      pack(json, "5-alt");
      // Kept off each other's words, so that competing is the only thing left to settle.
      const doc = birthdayParty(json).documents[0].id;
      proposal(json, "5-alt").edits = { [doc]: [[0, 1, ["A different first line."]]] };
    },
    "It can be published, but the text is not settled: #5 and #5-alt compete and are both in the report.",
  ],
  [
    "the same words changed twice",
    (json) => {
      pack(json, "4.2");
      pack(json, "4.3");
    },
    "It can be published, but the text is not settled: #4.2 and #4.3 change the same words.",
  ],
  [
    "both kinds at once",
    (json) => {
      for (const id of ["2", "3", "4.1", "4.2", "4.3"]) pack(json, id);
      proposal(json, "2").body = [];
      proposal(json, "3").behind = { onto: "adopted", result: "rebased" };
    },
    "The report cannot be published yet: #2 is missing Justification; #3 is on an earlier text.",
  ],
];
for (const [what, change, says] of stands)
  test(`the Report's standing names ${what}`, async ({ page }) => {
    await patch(page, change);
    await page.goto("/#/birthday-party/reports");
    await expect(standing(page).nth(1)).toHaveText(says);
    if (what === "both kinds at once")
      await expect(standing(page).nth(2)).toHaveText(
        "The text is not settled either: #4.1 leaves a blank to fill; #4.2 and #4.3 change the same words.",
      );
    else await expect(standing(page)).toHaveCount(2);
  });

test("360 px: where things stand wraps without scrolling the page sideways", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await patch(page, stands.at(-1)![1]);
  await page.goto("/#/birthday-party/reports");
  await expect(standing(page).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("the Reports headings have room above them", async ({ page }) => {
  await signIn(page);
  await patch(page, pack);
  await page.goto("/#/birthday-party/reports");
  const space = async (above: Locator, below: Locator) =>
    (await below.boundingBox())!.y - (await above.boundingBox())!.y - (await above.boundingBox())!.height;
  const todo = page.getByRole("region", { name: "Before you publish" });
  expect(
    await space(todo.getByRole("heading", { name: "Before you publish" }), todo.getByRole("heading", { level: 3 }).first()),
  ).toBeGreaterThan(8);
  const tabs = page.getByRole("group", { name: "Document" });
  expect(await space(tabs, page.getByRole("heading", { name: "Committee Report" }))).toBeGreaterThan(8);
});

test("on paper the Report has no coloured chips or underlined links, and a minority report's headings are body size", async ({ page }) => {
  await patch(page, (json) => {
    pack(json);
    const other = proposal(json, "1");
    Object.assign(other, {
      status: "not-recommended",
      locked: true,
      statusHistory: [{ id: "n", status: "not-recommended", date: "2026-03-03", by: "Chair", tally: { yes: 1, no: 9, abstain: 0 } }],
      minorityReport: { for: "2", declaredBy: "Pat Member", signers: [{ name: "Pat Member" }] },
    });
  });
  await page.goto("/#/birthday-party/reports");
  await page.emulateMedia({ media: "print" });
  const report = page.locator("#report");
  await expect(report.locator(".chip").first()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(report.getByRole("link").first()).toHaveCSS("text-decoration-line", "none");
  await expect(report.getByRole("heading", { name: "Minority reports" })).toBeVisible();
  const size = async (heading: Locator) => parseFloat(await heading.evaluate((e) => getComputedStyle(e).fontSize));
  const minority = report.getByRole("region", { name: "Minority report #1" });
  expect(await size(minority.locator("h4").first())).toBeLessThan(await size(report.locator("article > h3").first()));
});

test("the printed reading packet leaves out what changed since this browser's last visit and keeps a sentence's paragraph", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("librecanon:activity:public:birthday-party:1", JSON.stringify({ visit: [0, "open", 0, 0] })),
  );
  await patch(page, (json) => {
    const doc = json.sets.find((s: { id: string }) => s.id === "birthday-party").documents[0];
    const end = doc.base.text.split("\n").indexOf("### Sec. 2. Registered Members") - 1;
    proposal(json, "1").edits = { [doc.id]: [[end, end, ["Each class keeps its own roll."]]] };
  });
  await page.goto("/#/birthday-party/proposals");
  const updated = page.getByText("1 updated since your last visit");
  await expect(updated).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(updated).toBeHidden();
  const item = page.locator("article").filter({ hasText: "Each class keeps its own roll." });
  await expect(item).toContainText("Members of the Party are registered");
  await expect(item.getByRole("heading", { name: "Sec. 1. Classes of Membership" })).toBeVisible();
  await expect(item.getByRole("button", { name: /unchanged/ })).toHaveCount(0);
});

test("the Notice names a competing version that only the other proposal declared", async ({ page }) => {
  await patch(page, (json) => {
    const doc = birthdayParty(json).documents[0].id;
    for (const [id, lines] of [
      ["2", ["One wording."]],
      ["3a", ["Another wording."]],
    ] as const) {
      pack(json, id);
      proposal(json, id).edits = { [doc]: [[4, 5, lines]] };
    }
    proposal(json, "2").alternatives = [];
    proposal(json, "3a").alternatives = ["2"];
    proposal(json, "4.0").alternatives = ["2"];
  });
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("group", { name: "Document" }).getByText("Notice", { exact: true }).click();
  const item = (id: string) => page.locator("#notice article", { has: page.getByRole("heading", { name: new RegExp(`^#${id} `) }) });
  await expect(item("2")).toContainText(/Competing versions in this notice:\s*#3a/);
  await expect(item("2")).toContainText(/Competing versions not in this notice:\s*#4\.0/);
  await expect(item("3a")).toContainText(/Competing versions in this notice:\s*#2/);
});

test("a Final is named once and ends the interim report", async ({ page }) => {
  await patch(page, (json) => {
    json.sets
      .find((s: { id: string }) => s.id === "birthday-party")
      .editions.push({ slug: "2027-final", name: "Final", designation: "final", date: "2026-11-24", publishedBy: "Chair" });
  });
  await page.goto("/#/birthday-party/reports");
  const published = page.getByRole("region", { name: "Published editions" });
  await expect(published.getByRole("listitem")).toHaveText("Final · published 24 Nov 2026");
  await expect(page.getByRole("button", { name: "Download interim report (.docx)" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download full record (.zip)" })).toBeVisible();
});

test("publishing with an illustration leaves out a link's blank value that the proposal does not offer", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await patch(page, (json) => pack(json, "4.1"));
  await page.goto("/#/birthday-party/reports?sel=4.1&blank.4.1.X=invented&blank.9.X=1");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  await dialog.getByLabel("Use the selection chosen on Combined").check();
  await expect(dialog.getByRole("button", { name: "Confirm publication" })).toBeEnabled();
});
