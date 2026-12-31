import { expect, test, type Page } from "@playwright/test";
import { mockWrites, patch, proposal, signIn, noteRow } from "./helpers";

// Slice 1 of two-verbs, reading: every open proposal drawn where it sits, one note each, signed out.
const note = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
const marks = (page: Page, id: string) => page.locator(`.doc [data-owners~="${id}"]`);
const toText = async (page: Page, query = "") => {
  await page.goto(`/#/birthday-party/text${query}`);
  await expect(page.locator(".doc .line").first()).toBeVisible();
};

test("Article XI counts its open proposals in Contents and shows their notes with no click", async ({ page }) => {
  await toText(page);
  await expect(
    page.getByRole("navigation", { name: "Contents" }).getByRole("button", { name: /^Article XI – Nominating Conventions · 8 open$/ }),
  ).toBeVisible();
  for (const id of ["3", "4.0", "4.1", "4.2", "4.3", "4.4", "6", "3a"]) await expect(note(page, id)).toBeVisible();
});

test("3 proposed versions lists each with its redline and says which compete", async ({ page }) => {
  await toText(page);
  const stack = page.getByRole("button", { name: "3 proposed versions" });
  // The cards beside it can be more than the versions (an addition after the sentence), so it names which are.
  await expect(stack).toHaveText("3 proposed versions · #4.2 #4.3 #4.4");
  await expect(stack).toHaveAttribute("aria-expanded", "false");
  await stack.click();
  const versions = page.locator(".versions .version");
  await expect(versions.locator(".id")).toHaveText(["#4.2", "#4.3", "#4.4"]);
  await expect(page.getByText("#4.2 and #4.3 compete: both change the same place in the text.")).toBeVisible();
  await expect(page.getByText("#4.4 changes other words and can pass with either.")).toBeVisible();
  await versions.first().getByRole("button", { name: "Show only this" }).click();
  await expect(marks(page, "4.2").first()).toBeVisible();
  await expect(marks(page, "4.3")).toHaveCount(0);
});

test("Hide takes a proposal's marks out until Show all puts them back", async ({ page }) => {
  await toText(page);
  await note(page, "7").locator(".note-head").click();
  await note(page, "7").getByRole("button", { name: "Hide in the text" }).click();
  await expect(marks(page, "7")).toHaveCount(0);
  await expect(note(page, "7")).toContainText("Hidden");
  await page.getByRole("button", { name: "1 hidden. Show all" }).click();
  await expect(marks(page, "7").first()).toBeVisible();
});

test("a click on changed words opens that note, and note= opens one from the link", async ({ page }) => {
  await toText(page);
  await marks(page, "7").first().click();
  await expect(note(page, "7").locator(".note-head")).toHaveAttribute("aria-expanded", "true");
  await toText(page, "?note=9");
  await expect(note(page, "9").locator(".note-head")).toHaveAttribute("aria-expanded", "true");
  await expect(note(page, "9")).toBeInViewport();
  await page.goto("about:blank");
  await toText(page, "?note=nothing");
  await expect(page.locator('.note-head[aria-expanded="true"]')).toHaveCount(0);
});

test("Adopted text only has no marks and no notes", async ({ page }) => {
  await toText(page);
  await page.getByText("Adopted text only", { exact: true }).click();
  await expect(page).toHaveURL(/view=adopted/);
  await expect(page.locator(".doc ins:visible, .doc del:visible")).toHaveCount(0);
  await expect(page.locator(".doc .margin-card:visible")).toHaveCount(0);
});

test("an amendment is not drawn: its parent's note shows it, undecided or adopted and not folded", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "7"), { parentId: "2", status: "pending" });
    Object.assign(proposal(json, "9"), { parentId: "2", status: "adopted", locked: true });
  });
  await toText(page);
  await expect(marks(page, "7")).toHaveCount(0);
  await expect(marks(page, "9")).toHaveCount(0);
  const parent = note(page, "2");
  await expect(parent).toContainText("#9 adopted, not yet folded");
  await parent.locator(".note-head").click();
  await expect(parent).toContainText(/#7: \S/);
  await expect(parent).toContainText("Not shown in the text until the committee adopts it.");
  await expect(parent).toContainText("Not yet folded into #2, so the text does not show it.");
});

test("a proposal that adds a section is drawn once, and the paragraph before it stays addressable", async ({ page }) => {
  await toText(page);
  await expect(page.locator('.doc ins[data-owners~="9"]', { hasText: "Absences and Vacated Seats" })).toHaveCount(1);
  await expect(page.locator(".doc p[data-para]:visible", { hasText: "A quorum of the Executive Committee" })).toHaveCount(1);
});

test.describe("360 px", () => {
  test.use({ viewport: { width: 360, height: 740 } });
  test("no sideways scroll with every note open", async ({ page }) => {
    await toText(page);
    for (const head of await page.locator(".doc .note-head").all())
      if ((await head.getAttribute("aria-expanded")) === "false") await head.click();
    await page.getByRole("button", { name: "3 proposed versions" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
});

test("on a phone Show all takes a line of its own, so the sentence around it stays evenly spaced", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWrites(page);
  await signIn(page, { name: "Jeanne Sato", roles: { "birthday-party": "chair" } });
  await toText(page, "?note=7");
  await (await noteRow(note(page, "7"), "Hide in the text")).click();
  const showAll = page.getByRole("button", { name: "1 hidden. Show all" });
  const gap = await showAll.evaluate((button) => {
    const after = document.createRange();
    after.selectNodeContents(button.parentElement!);
    after.setStartAfter(button);
    const text = [...after.getClientRects()].find((r) => r.width > 8)!;
    return text.top - button.getBoundingClientRect().bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
});
