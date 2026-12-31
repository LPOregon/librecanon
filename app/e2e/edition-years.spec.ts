import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockWrites, patch, proposal, signIn } from "./helpers";

// SPEC §18: an edition belongs to its year. The fixture's year is 2027; 2026 stands for the year before it.
const listed = (slug: string, name: string, designation: string, date: string) => ({ slug, name, designation, date, publishedBy: "Chair" });
const LAST_YEAR = listed("2026-final", "Convention packet", "final", "2026-03-01");
const THIS_YEAR = listed("2027-draft-1", "Town hall packet", "draft", "2026-11-24");
const NOTICE = "It does not say what was adopted.";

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
  await expect(earlier).toContainText("They are not the adopted text.");
  await expect(earlier.getByRole("listitem")).toHaveText("Final · Convention packet · published 1 Mar 2026");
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
    /^This is an edition of the committee’s 2026 report\. It does not say what was adopted\. The text in force is on/,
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
  const confirm = dialog.getByRole("button", { name: "Confirm publication" });
  await confirm.click();
  await expect(dialog.getByRole("alert")).toHaveText("The record changed while you were reviewing it.");
  await expect(dialog.getByRole("listitem").filter({ hasText: "This would now be 2028 Draft 1" })).toBeVisible();
  await expect(confirm).toBeDisabled();
  await expect(designation).toHaveValue("draft");
  await expect(designation.getByRole("option")).toHaveText(["Draft", "Final"]);
});

test("a Final published by someone else first turns a Final into a supplement only after a second look", async ({ page }) => {
  let published = false;
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    if (!published) return;
    json.revision += 1;
    birthdayParty(json).editions = [{ ...LAST_YEAR, slug: "2027-final" }];
  });
  await mockWrites(page, [{ path: "/api/editions", status: 409, json: { error: "stale-preview" } }]);
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  await dialog.getByLabel("Designation").selectOption("final");
  published = true;
  const confirm = dialog.getByRole("button", { name: "Confirm publication" });
  await confirm.click();
  await expect(dialog.getByRole("listitem").filter({ hasText: "This would now be Supplement 1" })).toBeVisible();
  await expect(dialog.getByLabel("Designation")).toHaveValue("supplement");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Use the refreshed list" }).click();
  await expect(confirm).toBeEnabled();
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
  const confirm = dialog.getByRole("button", { name: "Confirm publication" });
  await confirm.click();
  await expect(dialog.getByRole("listitem").filter({ hasText: "This would now be 2028 Draft 1" })).toBeVisible();
  await expect(confirm).toBeDisabled();
  await expect(dialog).toContainText("Final is published once in 2028.");
  await expect(dialog.getByLabel("Designation")).toHaveValue("draft");
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue("");
});

const REVIEWED = "The record changed, but this edition is as you reviewed it. Press Confirm publication again.";
const NEW_DAY = "The day changed, but this edition is as you reviewed it. Press Confirm publication again.";
const UNCONFIRMED = "Publication could not be confirmed. Check the permanent link before trying again.";
const openPublish = async (page: Page) => {
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  const confirm = dialog.getByRole("button", { name: "Confirm publication" });
  // The dialog opens after its own read: a change a test makes must come after that.
  await expect(confirm).toBeEnabled();
  return { dialog, confirm };
};

test("a refusal that changed nothing in the edition says so, and Confirm sends the record as it now is", async ({ page }) => {
  let moved = false;
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    if (moved) json.revision += 1;
  });
  const writes = await mockWrites(page, [{ path: "/api/editions", status: 409, json: { error: "stale-preview" }, times: 2 }]);
  const { dialog, confirm } = await openPublish(page);
  moved = true;
  await confirm.click();
  await expect(dialog.getByRole("alert")).toHaveText(REVIEWED);
  await confirm.click();
  await expect.poll(() => writes.length).toBe(3);
  // The dialog sent it once more by itself, against the record as it now is, before it asked.
  const [first, second, third] = writes.map((w) => w.body.expectedRevision as number);
  expect([second, third]).toEqual([first! + 1, first! + 1]);
});

test("a designation picked by hand after a refusal is the one reviewed and published", async ({ page }) => {
  let moved = false;
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    if (moved) json.revision += 1;
  });
  const writes = await mockWrites(page, [{ path: "/api/editions", status: 409, json: { error: "stale-preview" }, times: 2 }]);
  const { dialog, confirm } = await openPublish(page);
  moved = true;
  await confirm.click();
  await expect(dialog.getByRole("alert")).toHaveText(REVIEWED);
  await dialog.getByLabel("Designation").selectOption("final");
  await expect(dialog.getByText(REVIEWED)).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Use the refreshed list" })).toHaveCount(0);
  await confirm.click();
  await expect.poll(() => writes.length).toBe(3);
  const revision = (writes[0]!.body.expectedRevision as number) + 1;
  expect(writes[2]!.body).toMatchObject({ designation: "final", slug: "2027-final", expectedRevision: revision });
});

test("a hold that ends while the dialog is open is named before the edition can be confirmed", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2027-01-10T12:00:00"));
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    proposal(json, "3").stateHistory = [{ id: "h", event: "held-over", by: "Chair", date: "2026-12-01", to: "2027-01-11" }];
  });
  await mockWrites(page, [{ path: "/api/editions", status: 400, json: { error: "bad-date" }, times: 1 }]);
  const { dialog, confirm } = await openPublish(page);
  await page.clock.setFixedTime(new Date("2027-01-12T12:00:00"));
  await confirm.click();
  await expect(dialog.getByRole("listitem").filter({ hasText: /#3 — .*: no longer held over/ })).toBeVisible();
  await expect(dialog).toContainText("The day changed while you were reviewing it.");
  await expect(dialog.getByText(NEW_DAY)).toHaveCount(0);
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Use the refreshed list" }).click();
  await expect(confirm).toBeEnabled();
});

test("a day that changed nothing in the edition is named as such, and Confirm sends the new day", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2027-01-10T12:00:00"));
  await signIn(page);
  await patch(page, recommend);
  const writes = await mockWrites(page, [{ path: "/api/editions", status: 400, json: { error: "bad-date" }, times: 1 }]);
  const { dialog, confirm } = await openPublish(page);
  await page.clock.setFixedTime(new Date("2027-01-11T12:00:00"));
  await confirm.click();
  await expect(dialog.getByRole("alert")).toHaveText(NEW_DAY);
  await confirm.click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes.map((w) => w.body.today)).toEqual(["2027-01-10", "2027-01-11"]);
});

test("a block raised by a re-read stands through a hand pick after the record is put back", async ({ page }) => {
  let reads: "as-reviewed" | "held" | "put-back" = "as-reviewed";
  await page.clock.setFixedTime(new Date("2027-01-10T12:00:00"));
  await signIn(page);
  // Served as the Worker's record, which an open page re-reads by itself on focus.
  await page.route("**/api/snapshot", async (route) => {
    const json = await (await page.request.get("/data/snapshot.json")).json();
    recommend(json);
    if (reads === "held")
      proposal(json, "3").stateHistory = [{ id: "h", event: "held-over", by: "Chair", date: "2026-12-01", to: "2099-01-01" }];
    json.revision += reads === "held" ? 1 : reads === "put-back" ? 2 : 0;
    await route.fulfill({ json });
  });
  const writes = await mockWrites(page);
  const { dialog, confirm } = await openPublish(page);
  const held = dialog.getByRole("listitem").filter({ hasText: /#3 — .*: held over/ });
  const refocus = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  reads = "held";
  await refocus();
  await expect(held).toBeVisible();
  await dialog.getByLabel("Designation").selectOption("final");
  reads = "put-back";
  // A focus re-reads at most once in 30 seconds.
  await page.clock.setFixedTime(new Date("2027-01-10T12:01:00"));
  await refocus();
  await expect(held).toHaveCount(0);
  await expect(dialog).toContainText("The record changed while you were reviewing it.");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Use the refreshed list" }).click();
  await expect(confirm).toBeEnabled();
  expect(writes).toHaveLength(0);
});

test("a refusal because someone else is signed in says so, not that the record changed", async ({ page }) => {
  await signIn(page);
  await patch(page, recommend);
  await mockWrites(page, [{ path: "/api/editions", status: 409, json: { error: "identity-changed" } }]);
  const { dialog, confirm } = await openPublish(page);
  await confirm.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "You are signed in as someone else now. Nothing was saved; reload and check what you were doing.",
  );
  await expect(dialog.getByText(REVIEWED)).toHaveCount(0);
});

test("a Draft 1 published by someone else first stays blocked through a pick by hand until the list is refreshed", async ({ page }) => {
  let published = false;
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    if (!published) return;
    json.revision += 1;
    birthdayParty(json).editions = [THIS_YEAR];
  });
  await mockWrites(page, [{ path: "/api/editions", status: 409, json: { error: "stale-preview" } }]);
  const { dialog, confirm } = await openPublish(page);
  published = true;
  await confirm.click();
  const draft2 = dialog.getByRole("listitem").filter({ hasText: "This would now be Draft 2" });
  await expect(draft2).toBeVisible();
  await expect(confirm).toBeDisabled();
  for (const value of ["final", "draft"]) {
    await dialog.getByLabel("Designation").selectOption(value);
    await expect(draft2).toBeVisible();
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByText(REVIEWED)).toHaveCount(0);
  }
  await dialog.getByRole("button", { name: "Use the refreshed list" }).click();
  await expect(confirm).toBeEnabled();
});

test("a lost answer stays said, with the permanent link, once a re-read shows the edition was stored", async ({ page }) => {
  let stored = false;
  await signIn(page);
  // Served as the Worker's record, which an open page re-reads by itself on focus; it never re-reads a static fixture.
  await page.route("**/api/snapshot", async (route) => {
    const json = await (await page.request.get("/data/snapshot.json")).json();
    recommend(json);
    if (stored) {
      json.revision += 1;
      birthdayParty(json).editions = [THIS_YEAR];
    }
    await route.fulfill({ json });
  });
  await mockWrites(page);
  await page.route("**/api/editions", (route) => {
    stored = true;
    return route.abort();
  });
  const { dialog, confirm } = await openPublish(page);
  await confirm.click();
  const warning = dialog.getByRole("alert").filter({ hasText: UNCONFIRMED });
  const link = dialog.getByRole("link", { name: "Check the permanent link" });
  await expect(warning).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog.getByRole("listitem").filter({ hasText: "This would now be Draft 2" })).toBeVisible();
  await expect(warning).toBeVisible();
  await expect(link).toHaveAttribute("href", "#/birthday-party/reports/2027-draft-1");
  await dialog.getByRole("button", { name: "Use the refreshed list" }).click();
  await expect(warning).toBeVisible();
  await expect(link).toBeVisible();
});
