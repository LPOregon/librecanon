import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockWrites, patch, proposal, signIn } from "./helpers";

// SPEC §18: an edition belongs to its year. The fixture's year is 2027; 2026 stands for the year before it.
const listed = (slug: string, name: string, designation: string, date: string) => ({ slug, name, designation, date, publishedBy: "Chair" });
const LAST_YEAR = listed("2026-final", "Convention packet", "final", "2026-03-01");
const THIS_YEAR = listed("2027-draft-1", "Town hall packet", "draft", "2026-11-24");
const NOTICE = "It does not say what the convention adopted.";

const publishedBefore = (page: Page, ...editions: ReturnType<typeof listed>[]) =>
  patch(page, (json) => {
    birthdayParty(json).editions = editions;
  });
const serve = (page: Page, { slug, name, designation, date }: ReturnType<typeof listed>) =>
  page.route(`**/api/editions/birthday-party/${slug}`, (route) =>
    route.fulfill({
      json: {
        v: 2,
        set: "birthday-party",
        slug,
        name,
        designation,
        date,
        publishedAt: date,
        publishedBy: "Chair",
        package: [],
        composite: { included: false, reason: "Separate consideration." },
        organization: "Organization",
        committee: "Committee",
        cycle: slug.slice(0, 4),
        documents: [],
        proposals: [],
        baseTexts: {},
      },
    }),
  );
/** #2 recommended with nothing missing: the smallest package that can be published. */
const recommend = (json: any) => {
  const p = proposal(json, "2");
  Object.assign(p, {
    status: "recommended",
    locked: true,
    statusHistory: [
      {
        id: "1",
        status: "recommended",
        date: "2026-03-03",
        boundRev: p.revision,
        wording: { boundRev: p.revision, baseShas: {}, blanks: p.blanks, edits: "current" },
      },
    ],
  });
  birthdayParty(json).config.template = [];
};

test("a new year lists last year's Final under Previous years and has no latest edition of its own", async ({ page }) => {
  await publishedBefore(page, LAST_YEAR);
  await page.goto("/#/birthday-party/reports");
  const earlier = page.getByRole("region", { name: "Previous years" });
  await expect(earlier.getByRole("heading", { name: "2026", exact: true })).toBeVisible();
  await expect(earlier).toContainText("These are not the text the convention adopted.");
  await expect(earlier.getByRole("listitem")).toHaveText("Convention packet · Final · published 1 Mar 2026");
  await expect(earlier.getByRole("link", { name: "Convention packet" })).toHaveAttribute("href", "#/birthday-party/reports/2026-final");
  await expect(page.getByRole("region", { name: "Published editions" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /latest edition/i })).toHaveCount(0);
  // Last year's Final does not end this year's interim report.
  await expect(page.getByRole("button", { name: "Download interim report (.docx)" })).toBeVisible();
  await expect(page.locator(".empty")).toContainText("Last published: Convention packet (2026)");
});

test("the empty report names this year's newest edition without its year", async ({ page }) => {
  await publishedBefore(page, LAST_YEAR, THIS_YEAR);
  await page.goto("/#/birthday-party/reports");
  await expect(page.locator(".empty")).toContainText("Last published: Town hall packet");
  await expect(page.locator(".empty")).not.toContainText("(2027)");
  await expect(page.getByRole("region", { name: "Published editions" }).getByRole("listitem")).toHaveCount(1);
});

test("an edition of an earlier year says on screen and on paper that it is not what was adopted; this year's does not", async ({
  page,
}) => {
  await publishedBefore(page, LAST_YEAR, THIS_YEAR);
  await serve(page, LAST_YEAR);
  await serve(page, THIS_YEAR);
  await page.goto("/#/birthday-party/reports/2026-final");
  const notice = page.getByText(
    /^This is an edition of the committee’s 2026 report\. It does not say what the convention adopted\. The text in force is on/,
  );
  await expect(notice).toBeVisible();
  await expect(notice.getByRole("link", { name: "Bylaws", exact: true })).toHaveAttribute("href", "#/birthday-party/text");
  await page.emulateMedia({ media: "print" });
  await expect(notice).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await page.goto("/#/birthday-party/reports/2027-draft-1");
  await expect(page.getByRole("heading", { level: 1, name: "Town hall packet" })).toBeVisible();
  await expect(page.getByText(NOTICE)).toHaveCount(0);
});

test("the latest edition is this year's, and with none this year the page says so", async ({ page }) => {
  let editions = [LAST_YEAR];
  await patch(page, (json) => {
    birthdayParty(json).editions = editions;
  });
  await serve(page, THIS_YEAR);
  await page.goto("/#/birthday-party/reports/latest");
  await expect(page.getByRole("alert")).toContainText("No edition has been published in 2027.");
  await expect(page.getByRole("link", { name: "Reports and edition history" })).toBeVisible();
  editions = [LAST_YEAR, THIS_YEAR];
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Town hall packet" })).toBeVisible();
});

test("a typed comparison across two years works and marks the earlier year's side", async ({ page }) => {
  await publishedBefore(page, LAST_YEAR, THIS_YEAR);
  await serve(page, LAST_YEAR);
  await serve(page, THIS_YEAR);
  await page.goto("/#/birthday-party/reports/compare/2026-final/2027-draft-1");
  await expect(page.getByRole("heading", { name: "Compare editions" })).toBeVisible();
  await expect(page.getByText(NOTICE)).toHaveCount(1);
});

test("the publish dialog starts the year at Draft 1 after a year that had its Final", async ({ page }) => {
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    birthdayParty(json).editions = [LAST_YEAR];
  });
  await serve(page, THIS_YEAR);
  const writes = await mockWrites(page);
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  await expect(dialog.getByLabel("Designation").getByRole("option")).toHaveText(["Draft", "Final"]);
  await dialog.getByRole("button", { name: "Confirm publication" }).click();
  await expect(page).toHaveURL(/reports\/2027-draft-1$/);
  expect(writes[0]!.body).toMatchObject({ slug: "2027-draft-1", title: "Draft 1", designation: "draft" });
});

test("a dialog left open while the year is closed elsewhere moves from Supplement to the new year's Draft", async ({ page }) => {
  let closed = false;
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    const set = birthdayParty(json);
    set.editions = [{ ...LAST_YEAR, slug: "2027-final" }];
    if (!closed) return;
    json.revision += 1;
    set.config.cycle = "2028";
    proposal(json, "2").cycle = "2028";
  });
  await mockWrites(page, [{ path: "/api/editions", status: 409, json: { error: "stale-preview" } }]);
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  const designation = dialog.getByLabel("Designation");
  await expect(designation).toHaveValue("supplement");
  closed = true;
  await dialog.getByRole("button", { name: "Confirm publication" }).click();
  await expect(dialog.getByRole("alert")).toContainText("The record changed.");
  await expect(designation).toHaveValue("draft");
  await expect(designation.getByRole("option")).toHaveText(["Draft", "Final"]);
});

test("a dialog left on Final, with a title, does not carry either into the next year", async ({ page }) => {
  let closed = false;
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    if (!closed) return;
    json.revision += 1;
    birthdayParty(json).config.cycle = "2028";
    proposal(json, "2").cycle = "2028";
  });
  await mockWrites(page, [{ path: "/api/editions", status: 409, json: { error: "stale-preview" } }]);
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  await expect(dialog).toContainText("Final is published once in 2027.");
  await dialog.getByLabel("Designation").selectOption("final");
  await dialog.getByLabel("Title", { exact: true }).fill("Convention packet 2027");
  closed = true;
  await dialog.getByRole("button", { name: "Confirm publication" }).click();
  await expect(dialog).toContainText("Final is published once in 2028.");
  await expect(dialog.getByLabel("Designation")).toHaveValue("draft");
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue("");
});
