// Layout on a desktop: notices clear of headings and links, jumps clear of the top bar, nothing that moves under the pointer, paper.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { birthdayParty, chooseSection, fullEditor, patch, proposal, selectSentence, signIn } from "./helpers";

const LIST = "/#/birthday-party/proposals";
const TEXT = "/#/birthday-party/text";
const CHAIR = { name: "Chris Chair", roles: { "birthday-party": "chair" } };

const box = async (l: Locator) => (await l.boundingBox())!;
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Every proposal decided, so the "Decided" list has a short list to copy and is long enough to pin the selection bar at the foot. */
const decided = (page: Page) =>
  patch(page, (json) => {
    for (const p of birthdayParty(json).proposals) Object.assign(p, { status: "recommended", locked: true });
  });

async function copyShortList(page: Page) {
  await decided(page);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, CHAIR);
  await page.goto(LIST);
  await page.getByRole("button", { name: /^Decided \d/ }).click();
}

for (const [width, scheme] of [
  [1280, "light"],
  [1600, "dark"],
] as const)
  test(`a notice stands at the foot, clear of the heading and the selection (${width}, ${scheme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: scheme });
    await copyShortList(page);
    const copy = page.getByRole("button", { name: "Copy short list" }).first();
    await copy.click();
    const toast = page.locator(".toast");
    await expect(toast).toHaveText(/^Copied .+\.$/);
    const at = await box(toast);
    expect(at.y).toBeGreaterThan(400);
    expect(overlaps(at, await box(page.getByRole("heading", { level: 1 })))).toBe(false);

    // With a tick the selection bar holds the foot: the next notice stands above it.
    await page.locator(".row input.check").first().check();
    await copy.click();
    await expect(toast).toBeVisible();
    await expect.poll(async () => overlaps(await box(toast), await box(page.getByRole("region", { name: "Selection" })))).toBe(false);
  });

test("the offer to search everything stands under the sentence it answers", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto(LIST);
  await page
    .getByRole("button", { name: /^Mine \d|^All \d/ })
    .first()
    .click();
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("zebra");
  await page.getByRole("button", { name: /^Filter by / }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Art/ }).first().click();
  const lead = await box(page.locator(".empty .lead"));
  const offer = await box(page.getByRole("button", { name: /^Search all proposals for/ }));
  expect(offer.y).toBeGreaterThan(lead.y + lead.height);
});

test("the set's name is drawn and named as the way back to the list of committees", async ({ page }) => {
  await patch(page, (json) => json.sets.push({ ...birthdayParty(json), id: "second" }));
  await page.goto(TEXT);
  const link = page.getByRole("banner").getByRole("link", { name: /, all committees$/ });
  await expect(link).toHaveAttribute("title", `${await link.textContent()} (all committees)`);
  await expect(link).toHaveCSS("text-decoration-line", "underline");
});

test("on a tablet held upright “More” stays on the line of the view switch", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await signIn(page, { name: "Plain Member", roles: { "birthday-party": "member" } });
  await page.goto(TEXT);
  const show = await box(page.getByRole("radiogroup", { name: "What to show" }).or(page.getByRole("group", { name: "What to show" })));
  const more = await box(page.locator("summary", { hasText: "More" }));
  expect(more.y).toBeLessThan(show.y + show.height);
});

test("competing versions are offered under the paragraph, not inside it", async ({ page }) => {
  await page.goto(TEXT);
  const offer = page.getByRole("button", { name: /proposed versions/ }).first();
  await expect(offer).toBeVisible();
  await expect(page.locator(".doc p .versions-menu")).toHaveCount(0);
  await offer.click();
  await expect(page.locator(".doc .versions").first()).toBeVisible();
  await expect(page.locator(".doc p .versions")).toHaveCount(0);
});

test("a link to a heading lands with room above it", async ({ page }) => {
  await page.goto(TEXT);
  const heading = page.locator(".doc h2").nth(3);
  const id = await heading.getAttribute("id");
  await page.goto(`${TEXT}?line=${id!.slice(2)}`);
  const bar = await box(page.getByRole("banner"));
  await expect.poll(async () => Math.round((await box(heading)).y - bar.height)).toBeGreaterThanOrEqual(30);
});

test("a page down lands the list below the pinned section head", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto(LIST);
  await expect(page.locator(".group-head").first()).toBeVisible();
  // What was last whole on the screen before the press is still whole after it, clear of the pinned head.
  const title = page.locator(".row .title");
  await page.evaluate(() => scrollTo({ top: 300, behavior: "instant" }));
  const boxes = await title.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().bottom));
  const lowest = boxes.filter((b) => b <= 600).length - 1;
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(400);
  await expect
    .poll(() =>
      title.nth(lowest).evaluate((e) => {
        const r = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(r.left + 4, r.top + 4));
      }),
    )
    .toBe(true);
});

for (const width of [1280, 1600])
  test(`a side column taller than the window scrolls by itself to its last button (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 420 });
    await signIn(page, CHAIR);
    await page.goto("/#/birthday-party/p/4.1");
    const aside = page.getByRole("complementary", { name: "Actions and history" });
    await expect(aside).toHaveCSS("overflow-y", "auto");
    expect((await box(aside)).height).toBeLessThanOrEqual(420);
    await aside.hover();
    await page.mouse.wheel(0, 5000);
    await expect(aside.locator("a, button").filter({ visible: true }).last()).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => scrollY)).toBeLessThan(5000);
  });

for (const path of ["text", "combine?sel=2"])
  test(`the document line stays in view, clear of other pinned rows, while wording is typed in the text (${path})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 480 });
    await signIn(page, { name: "Plain Member", roles: { "birthday-party": "member" } });
    await page.goto(`/#/birthday-party/${path}`);
    if (path !== "text") await page.getByRole("radio", { name: "Redline" }).check({ force: true });
    await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
    if (path === "text") await fullEditor(page);
    else await page.locator(".selection-menu").getByRole("button", { name: "Propose a change", exact: true }).click();
    const line = page.locator(".editor-in-place .editor-context");
    await expect(line).toBeVisible();
    await page
      .locator(".editor-in-place")
      .evaluate((e) => scrollTo({ top: scrollY + e.getBoundingClientRect().bottom - 300, behavior: "instant" }));
    await expect
      .poll(() =>
        line.evaluate((e) => {
          const r = e.getBoundingClientRect();
          return e.contains(document.elementFromPoint(r.left + 8, r.top + r.height / 2));
        }),
      )
      .toBe(true);
  });

test("the first comment stands clear of “Discussion”", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments = [{ id: 70, by: "Wren Ashby", createdAt: "2026-12-01T00:00:00Z", body: "One thought." }];
  });
  await page.goto("/#/birthday-party/p/7");
  const head = await box(page.getByRole("heading", { name: /^Discussion/ }));
  const first = await box(page.locator("article.comment").first());
  expect(first.y - (head.y + head.height)).toBeGreaterThanOrEqual(10);
});

test("a new section's editor keeps the document in view, with a heading as wide as the wording", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await signIn(page, { name: "Plain Member", roles: { "birthday-party": "member" } });
  await page.goto(LIST);
  await page.getByRole("button", { name: "New proposal" }).click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooseSection(chooser, "Sec. 5. Meetings");
  await chooser.getByRole("button", { name: "Add a new section after it" }).click();
  const sheet = page.getByRole("dialog", { name: "Propose a change" });
  const context = sheet.locator(".editor-context");
  await expect(context).toContainText(/new section, after /);
  const heading = await box(sheet.getByLabel(/^Section heading/));
  const wording = await box(sheet.getByLabel(/^Section wording/));
  expect(Math.abs(heading.width - wording.width)).toBeLessThanOrEqual(1);
  await sheet.locator(".body").evaluate((e) => (e.scrollTop = e.scrollHeight));
  const body = await box(sheet.locator(".body"));
  expect(Math.abs((await box(context)).y - body.y)).toBeLessThanOrEqual(2);
});

test("a label above the text is level with the first line of a link on two lines", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await patch(page, (json) => {
    Object.assign(proposal(json, "7"), {
      author: "Plain Member",
      title: "Send meeting notices to every sustaining and emeritus member by post and by email, twice over",
    });
  });
  await signIn(page, { name: "Plain Member", roles: { "birthday-party": "member" } });
  await page.goto(TEXT);
  const group = page.getByRole("group", { name: "Yours" });
  await expect(group.getByRole("link").first()).toBeVisible();
  const [label, link] = await group.evaluate((g) => {
    const firstLine = (e: Element) => {
      const r = document.createRange();
      r.selectNodeContents(e);
      return r.getClientRects()[0]!.top;
    };
    return [firstLine(g.querySelector(".meta")!), firstLine(g.querySelector("a")!)];
  });
  expect(Math.abs(label! - link!)).toBeLessThanOrEqual(3);
});

test("printing leaves off the sheet, the back link and the notice, and starts on page 1", async ({ page }) => {
  await copyShortList(page);
  await page.getByRole("button", { name: "Copy short list" }).first().click();
  await expect(page.locator(".toast")).toBeVisible();
  const pages = async () => ((await page.pdf({ preferCSSPageSize: true })).toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
  const before = await pages();
  // Anything that takes room above the list left the first page blank.
  await page.evaluate(() => document.querySelector("main")!.before(Object.assign(document.createElement("div"), { textContent: " " })));
  expect(await pages()).toBe(before);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".toast")).toBeHidden();

  await page.emulateMedia({ media: "screen" });
  await page.getByRole("button", { name: "Committee ranking" }).click();
  const sheet = page.getByRole("dialog", { name: "Committee ranking" });
  await expect(sheet).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(sheet).toBeHidden();

  await page.emulateMedia({ media: "screen" });
  await page.goto("/#/birthday-party/p/7");
  const back = page.getByRole("link", { name: "← Proposals" });
  await expect(back).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(back).toBeHidden();
});

test("Combined's list keeps room for a few rows above a tall foot", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/birthday-party/combine?sel=4.1,4.3");
  const list = page.locator(".rail .rail-list");
  await expect(list).toBeVisible();
  expect((await box(list)).height).toBeGreaterThanOrEqual(440);
});
