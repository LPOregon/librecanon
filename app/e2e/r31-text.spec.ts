import { expect, test, type Locator, type Page } from "@playwright/test";
import { birthdayParty, noteRow, patch, proposal, signIn } from "./helpers";

// Fix round of 2026-12-31, lane Text: the meeting's line and bar, a note's buttons, "Yours" and the way back on Text.
const CHAIR = { name: "Jeanne Sato", roles: { "birthday-party": "chair" } };
const MEMBER = { name: "Jon Bell", roles: { "birthday-party": "member" } };
const AUTHOR = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const DESK = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };

const note = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
const head = (page: Page, id: string) => note(page, id).locator(".note-head");
const line = (page: Page) => page.getByRole("banner").locator("[aria-live]").filter({ hasText: "Before the committee now" });
const bar = (page: Page) => page.getByRole("region", { name: "Meeting", exact: true });
const today = () => new Date().toLocaleDateString("en-CA");
const box = async (l: Locator) => (await l.boundingBox())!;

/** The record as a deployed instance serves it, with the chair's meeting on `item`: only then is the members' line read. */
async function meeting(page: Page, item: { id: string }, change: (json: any) => void = () => {}) {
  const json = await (await page.request.get("/data/snapshot.json")).json();
  change(json);
  await page.route("**/api/snapshot", (route) => route.fulfill({ json }));
  await page.route("**/api/meeting?*", (route) => route.fulfill({ json: { item: item.id } }));
}
/** A note taller than the window, so that centred it holds its head out of it. */
const manyComments = (json: any) => {
  proposal(json, "7").comments = Array.from({ length: 14 }, (_, i) => ({
    id: i + 1,
    by: "Imogen Vale",
    createdAt: "2026-12-20T10:00:00Z",
    body: `Comment ${i + 1}. The notices have to reach every member, those without email included, and in time to answer.`,
  }));
};
/** The note's head is below the top bar and in the upper part of the window. */
const atTheTop = async (page: Page, id: string) =>
  expect(async () => {
    const [top, header] = [await box(head(page, id)), await box(page.getByRole("banner"))];
    expect(top.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
    expect(top.y).toBeLessThan(page.viewportSize()!.height / 3);
  }).toPass();

for (const [name, viewport] of [
  ["desk", DESK],
  ["phone", PHONE],
] as const) {
  test(`the meeting line's link puts the note's head at the top (${name}) @timing`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await meeting(page, { id: "7" }, manyComments);
    await signIn(page, MEMBER);
    await page.goto("/#/birthday-party");
    await line(page).getByRole("link").first().click();
    await expect(head(page, "7")).toBeFocused();
    await atTheTop(page, "7");

    // Followed again from further down, where the address does not change.
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
    await line(page).getByRole("link").first().click();
    await expect(head(page, "7")).toBeFocused();
    await atTheTop(page, "7");
  });

  test(`a link to a note lands below the meeting's line when it loads the page (${name}) @timing`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await meeting(page, { id: "7" }, manyComments);
    await signIn(page, MEMBER);
    await page.goto("/#/birthday-party/text?note=7");
    await expect(line(page)).toBeVisible();
    await expect(head(page, "7")).toBeFocused();
    await atTheTop(page, "7");
  });
}

test("the line says how many are decided and how many today, at the end of the title's row", async ({ page }) => {
  await page.setViewportSize(DESK);
  await meeting(page, { id: "7" }, (json) => {
    for (const [id, date] of [
      ["2", today()],
      ["3", today()],
      ["8", "2026-12-20"],
    ] as const)
      Object.assign(proposal(json, id), {
        locked: true,
        status: "recommended",
        statusHistory: [{ id: "9", status: "recommended", date, by: "Chris Chair", consensus: true }],
      });
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  const count = line(page).getByRole("link", { name: "Decided: 3 (2 today)", exact: true });
  await expect(count).toBeVisible();
  const [lead, title, end] = [await box(line(page).locator(".lead")), await box(line(page).getByRole("link").first()), await box(count)];
  expect(Math.abs(title.y - lead.y)).toBeLessThan(4);
  expect(Math.abs(title.y - end.y)).toBeLessThan(4);
});

test("in a set of two documents the line names the item's", async ({ page }) => {
  await meeting(page, { id: "1", set: "lp-national" });
  await signIn(page, { name: "Jon Bell", roles: { "lp-national": "member" } });
  await page.goto("/#/lp-national");
  await expect(line(page)).toContainText("(Convention Special Rules of Order)");
});

test("on a phone the line keeps its height as the item changes, and shows a long title whole", async ({ page }) => {
  await page.setViewportSize(PHONE);
  // Read each time the page asks, so changing it moves the meeting on.
  const item = { id: "2" };
  await meeting(page, item);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await expect(line(page)).toContainText("#2 ");
  const short = (await box(line(page))).height;
  item.id = "7";
  await expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(line(page)).toContainText("#7 ", { timeout: 500 });
  }).toPass();
  expect((await box(line(page))).height).toBeCloseTo(short, 0);
  expect(
    await line(page)
      .locator(".title")
      .evaluate((e) => e.scrollHeight - e.clientHeight),
  ).toBeLessThanOrEqual(0);
});

test("a note says Suggest wording to one who can only suggest, and Hide in the text", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text?note=7");
  await expect(note(page, "7").getByRole("button", { name: "Suggest wording", exact: true })).toBeVisible();
  await expect(note(page, "7").getByRole("button", { name: "Change the wording" })).toHaveCount(0);
  await (await noteRow(note(page, "7"), "Hide in the text")).click();
  await expect(note(page, "7")).toContainText("Hidden");
});

test("a note says Change the wording to its author", async ({ page }) => {
  await signIn(page, AUTHOR);
  await page.goto("/#/birthday-party/text?note=7");
  await expect(note(page, "7").getByRole("button", { name: "Change the wording", exact: true })).toBeVisible();
});

test("Yours shows four of many and opens the rest", async ({ page }) => {
  await signIn(page, AUTHOR);
  await page.goto("/#/birthday-party/text");
  const yours = page.getByRole("group", { name: "Yours" });
  await expect(yours.getByRole("link")).toHaveCount(4);
  await yours.getByRole("button", { name: "2 more", exact: true }).click();
  await expect(yours.getByRole("link")).toHaveCount(6);
  await yours.getByRole("button", { name: "Show fewer" }).click();
  await expect(yours.getByRole("link")).toHaveCount(4);
});

test("a withdrawn proposal keeps its Restore in Yours when the rest fold", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").state = "withdrawn";
  });
  await signIn(page, AUTHOR);
  await page.goto("/#/birthday-party/text");
  await expect(page.getByRole("group", { name: "Yours" }).getByRole("button", { name: "Restore" })).toBeVisible();
});

test("the way back stands in the contents panel, over no line of the text", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto("/#/birthday-party/text");
  const rail = page.getByRole("navigation", { name: "Contents" });
  await rail.getByRole("button", { name: /^Article VII – / }).click();
  await expect(rail.getByRole("button", { name: "Back to where you were" })).toBeInViewport();
  await expect(page.locator(".sticky-tools")).toHaveCount(0);
  await rail.getByRole("button", { name: "Back to where you were" }).click();
  await expect(page.getByRole("button", { name: "Back to where you were" })).toHaveCount(0);
});

test("on a phone the way back is the strip over the text", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/birthday-party/text");
  await page.getByRole("button", { name: "Contents", exact: true }).first().click();
  await page
    .getByRole("dialog", { name: "Contents" })
    .getByRole("button", { name: /^Article VII – / })
    .click();
  await expect(page.locator(".sticky-tools").getByRole("button", { name: "Back to where you were" })).toBeVisible();
});

test("in the meeting's bar a count is asked on one line, and going on clears what was said of the item left", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.proposals = set.proposals.filter((p: any) => ["2", "3"].includes(p.id));
  });
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/text");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await bar(page).getByRole("button", { name: "Recommended", exact: true }).click();
  const [yes, record] = [bar(page).getByLabel("Yes", { exact: true }), bar(page).getByRole("button", { name: "Record count" })];
  const [field, button] = [await box(yes), await box(record)];
  expect(Math.abs(field.y + field.height / 2 - (button.y + button.height / 2))).toBeLessThan(8);
  expect((await box(bar(page))).height).toBeLessThan(260);

  await yes.fill("7");
  await bar(page).getByRole("button", { name: "Next item" }).click();
  await expect(page.locator(".toast")).toContainText("Record what you typed, or press Back, first.");
  await bar(page).getByRole("button", { name: "Back", exact: true }).click();
  await bar(page).getByRole("button", { name: "Next item" }).click();
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("Text has one document switch at each width", async ({ page }) => {
  await page.goto("/#/lp-national/text");
  const rail = page.getByRole("navigation", { name: "Contents" });
  await expect(rail.getByRole("group", { name: "Document" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Document" })).toHaveCount(1);
  await expect(page.locator(".doc-switch")).toHaveCount(0);
  await page.setViewportSize(PHONE);
  await expect(page.locator(".doc-switch").getByRole("group", { name: "Document" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Document" })).toHaveCount(1);
});

test("a note links to what its proposal changes in the other document", async ({ page }) => {
  await page.goto("/#/lp-national/text?note=4");
  const first = page.locator('.margin-card[data-proposal-id="4"]').first();
  await first.getByRole("link", { name: /^Convention Special Rules of Order / }).click();
  await expect(page).toHaveURL(/#\/lp-national\/text\/special-rules\?note=4$/);
  await expect(page.locator('.margin-card[data-proposal-id="4"] .note-head').first()).toBeFocused();
});
