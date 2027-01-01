import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "./helpers";

// The open note in the margin, the proposal aside's edges, and the two toolbars tidied with them (DESIGN §8).
const CHAIR = { name: "Chris Chair", admin: true, roles: { "birthday-party": "chair" } };
const card = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
const openNote = async (page: Page, id: string) => {
  await page.goto(`/#/birthday-party/text?note=${id}`);
  await expect(card(page, id).locator(".note-actions")).toBeVisible();
};
const box = async (at: Locator) => (await at.boundingBox())!;
const MATES = "#3, #4.2, #4.3, #4.4, #6 and #3a";

test("a note's … menu is worked from the keyboard, and keeps the focus on its button", async ({ page }) => {
  await signIn(page, CHAIR);
  await openNote(page, "4.0");
  const note = card(page, "4.0");
  const more = note.getByRole("button", { name: "More for #4.0" });
  const only = note.getByRole("button", { name: "Show only this" });
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(only).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(note.getByRole("button", { name: "Hide in the text", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(note.getByRole("link", { name: "Open proposal" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await expect(only).toBeHidden();
  // Escape was the menu's: the note stays open.
  await expect(note.locator(".note-head")).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Enter");
  await expect(only).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Only #4.0 is shown in the text.")).toBeVisible();
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note.getByRole("button", { name: "Show all" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Every change is shown in the text.")).toBeVisible();
  await expect(more).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(only).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(note.locator(".note-head")).toContainText("Hidden");
  await expect(more).toBeFocused();
  // Hidden, there is no "Show only this": the way back is the first row.
  await page.keyboard.press("Enter");
  await expect(note.getByRole("button", { name: "Show in the text" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note.locator(".note-head")).not.toContainText("Hidden");
  await expect(more).toBeFocused();
});

test("Comment and Change the wording share a note's line at 1440 px and take one each at 1280", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, CHAIR);
  await openNote(page, "4.0");
  const note = card(page, "4.0");
  const row = note.locator(".note-actions");
  const comment = note.getByRole("button", { name: "Comment on #4.0" });
  const change = note.getByRole("button", { name: "Change the wording" });
  const more = note.getByRole("button", { name: "More for #4.0" });
  await expect.poll(async () => (await box(change)).y - (await box(comment)).y).toBe(0);
  const [wide, c, w, m] = [await box(row), await box(comment), await box(change), await box(more)];
  expect(m.y).toBe(c.y);
  expect(c.x).toBeCloseTo(wide.x, 0);
  expect(m.x + m.width).toBeCloseTo(wide.x + wide.width, 0);
  expect(w.x).toBeGreaterThan(c.x + c.width);

  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect.poll(async () => (await box(change)).y > (await box(comment)).y).toBe(true);
  const [narrow, first, second, end] = [await box(row), await box(comment), await box(change), await box(more)];
  expect(first.x).toBeCloseTo(narrow.x, 0);
  expect(first.width).toBeCloseTo(narrow.width, 0);
  expect(second.x).toBeCloseTo(narrow.x, 0);
  expect(end.y).toBe(second.y);
  expect(end.x + end.width).toBeCloseTo(narrow.x + narrow.width, 0);
});

test("a reader with no action of their own has a note's rows as plain buttons, and no …", async ({ page }) => {
  await openNote(page, "4.0");
  const note = card(page, "4.0");
  for (const name of ["Show only this", "Hide in the text"]) await expect(note.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(note.getByRole("link", { name: "Open proposal" })).toBeVisible();
  await expect(note.getByRole("button", { name: "More for #4.0" })).toHaveCount(0);
});

test("a standing all the mates share is said once, in the note, on the proposal's page and in its row", async ({ page }) => {
  await signIn(page, CHAIR);
  await openNote(page, "4.0");
  await expect(card(page, "4.0")).toContainText(`${MATES} also change this article. See them combined`);
  await page.goto("/#/birthday-party/p/4.0");
  await expect(page.locator(".head")).toContainText(`${MATES} also change this article. See them combined`);
  await page.goto("/#/birthday-party");
  // In the list every row under the article names only the others there, so the heading says it once (SPEC §8).
  await expect(page.getByText("All change the same article.")).toBeVisible();
  await expect(page.locator(".row", { hasText: "Let every attending member vote" })).not.toContainText("Also on this passage");
});

test("the chair's choices keep their own width and start at the aside's left edge", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.0");
  const aside = page.getByRole("complementary", { name: "Actions and history" });
  const named = (name: string) => aside.getByRole("button", { name, exact: true });
  const below = await box(aside.getByRole("link", { name: "Read in context" }));
  await expect(named("Record the result")).toBeVisible();
  const [opens, holds, records] = [await box(named("Open the vote")), await box(named("Hold over")), await box(named("Record the result"))];
  expect(opens.x).toBeCloseTo(below.x, 0);
  expect(holds.y).toBeCloseTo(opens.y, 0);
  // None reaches the far end, where Fold in and Reopen appear when a result arrives (SPEC §5).
  for (const b of [opens, holds, records]) expect(b.x + b.width).toBeLessThan(below.x + below.width - 8);
});

test("Start meeting stands at the far end of the filters' line", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party");
  const start = page.getByRole("button", { name: "Start meeting" });
  await expect(start).toBeVisible();
  const [line, button] = [await box(page.locator(".chip-line")), await box(start)];
  expect(button.x + button.width).toBeCloseTo(line.x + line.width, 0);
});

test("Reports keeps publishing and the downloads in one row", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/reports");
  const items = [
    page.getByRole("button", { name: "Publish edition…" }),
    page.getByRole("button", { name: "Download interim report (.docx)" }),
    page.getByRole("button", { name: "Download full record (.zip)" }),
    page.getByRole("link", { name: "Pending proposals" }),
  ];
  for (const item of items) await expect(item).toBeVisible();
  const boxes = await Promise.all(items.map(box));
  const middles = boxes.map((b) => Math.round(b.y + b.height / 2));
  expect(new Set(middles).size).toBe(1);
  expect(boxes.map((b) => b.x)).toEqual([...boxes.map((b) => b.x)].sort((a, b) => a - b));
});

test("a note's … opens and stays open over words selected in the text", async ({ page }) => {
  await signIn(page, CHAIR);
  await openNote(page, "4.0");
  await page
    .locator(".doc .line", { hasText: "may vote on nominations" })
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
  const note = card(page, "4.0");
  await note.getByRole("button", { name: "More for #4.0" }).click();
  await expect(note.getByRole("link", { name: "Open proposal" })).toBeVisible();
  // The text's own menu is offered a moment after a mouse press: give it that moment, then this one must still stand.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
  await expect(note.getByRole("link", { name: "Open proposal" })).toBeVisible();
  await expect(page.locator(".selection-menu")).toBeHidden();
});
