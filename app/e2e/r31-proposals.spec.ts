// Round 2026-12-31, the Proposals list: what it counts, the whole-document filter and what Print puts on paper.
import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, ownerOf, patch, proposal, signIn } from "./helpers";

const LIST = "/#/birthday-party";
const titles = (page: Page) => page.locator("ul.rows a.title");

test("a set with several documents filters by each whole, and counts each proposal once", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    const [config, doc] = [set.config.documents[0], set.documents[0]];
    set.config.documents.push({ ...config, id: "rules", title: "Operating Policies" });
    set.documents.push({ ...doc, id: "rules" });
    // #6 changes the second document only.
    const six = proposal(json, "6");
    six.edits = { rules: six.edits[doc.id] };
  });
  await page.goto(LIST);
  await page.getByRole("button", { name: /^Filter by article/ }).click();
  const picker = page.getByRole("dialog", { name: "Filter by article" });
  const all = picker.getByRole("button", { name: /^All of Operating Policies/ });
  await expect(all).toContainText("1 proposal");
  await all.click();
  await expect(titles(page)).toHaveCount(1);
  await expect(page.locator("#proposal-row-6")).toBeVisible();
  await expect(page.getByText("narrowed to All of Operating Policies.")).toBeVisible();
});

test("the updated count is of the rows the filter lists", async ({ page }) => {
  await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "member" } });
  await page.addInitScript((owner) => {
    for (let number = 1; number <= 60; number++)
      localStorage.setItem(`librecanon:activity:${owner}:birthday-party:${number}`, JSON.stringify({ visit: [0, "open", 0, 0] }));
    // Without it this is a first visit, which marks everything as seen.
    localStorage.setItem(`librecanon:activity:${owner}:birthday-party:newest`, "20");
  }, ownerOf("e2e@example.org"));
  await page.goto(LIST);
  const head = page.locator(".head > h1 + .meta");
  await expect(head).toContainText("updated since your last visit");
  await page.getByRole("button", { name: /^Mine \d+$/ }).click();
  await expect(titles(page)).toHaveCount(6);
  await expect(head).toContainText("· 6 updated since your last visit");
});

test("Held over has a chip only while something is held, and it lists it", async ({ page }) => {
  await page.goto(LIST);
  await expect(page.getByRole("button", { name: /^All \d+$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Held over/ })).toHaveCount(0);
  await patch(page, (json) => {
    proposal(json, "6").stateHistory = [{ id: "99", event: "held-over", to: "2999-01-14", date: "2026-01-01", by: "Chair" }];
  });
  await page.reload();
  await page.getByRole("button", { name: "Held over 1", exact: true }).click();
  await expect(titles(page)).toHaveCount(1);
  await expect(page.locator("#proposal-row-6")).toBeVisible();
});

/** What a press on a print button would have put on paper, read as the dialog would open. */
type Paper = { articles: number; head: string[] };
const stubPrint = (page: Page) =>
  page.addInitScript(() => {
    window.print = () => {
      (window as unknown as { paper: Paper }).paper = {
        articles: document.querySelectorAll("section.print-only article").length,
        head: [...document.querySelectorAll("main .head p:not(.no-print)")].map((p) => p.textContent!.replace(/\s+/g, " ").trim()),
      };
    };
  });
const paper = (page: Page) => page.evaluate(() => (window as unknown as { paper: Paper }).paper);

test("Print prints the list, and the selection bar's button the ticked ones under a heading of their own", async ({ page }) => {
  await stubPrint(page);
  await page.goto(`${LIST}?sel=2,6`);
  await expect(titles(page).first()).toBeVisible();
  const listed = await titles(page).count();
  await page.getByRole("button", { name: "Print", exact: true }).click();
  const list = await paper(page);
  expect(list.articles).toBe(listed);
  expect(list.head.join("\n")).toContain(`every proposal in this list (${listed} proposals)`);
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));

  await page.getByRole("region", { name: "Selection" }).getByRole("button", { name: "Print 2 selected" }).click();
  const picked = await paper(page);
  expect(picked.articles).toBe(2);
  expect(picked.head[0]).toBe(`2 of ${listed} proposals, selected`);
  expect(picked.head.join("\n")).toContain("the 2 proposals you selected");
  expect(picked.head.join("\n")).not.toContain("in conflict");
  // Once printed, the browser's own Print is of the list again.
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));
  await expect(page.locator("section.print-only article")).toHaveCount(listed);
});

test("on a phone a row's dots stand before each fact, outside the row at a line's start, and leave a link's ring whole", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(LIST);
  const meta = page.locator(".row > .meta").first();
  await expect(meta).toBeVisible();
  // No dot ends an item, so none is left at the end of a wrapped line.
  const trailing = await page
    .locator(".row > .meta > *")
    .evaluateAll((items) => items.filter((i) => getComputedStyle(i, "::after").content.includes("·")).length);
  expect(trailing).toBe(0);
  // The dot is as wide as the gap it stands in, so a line's first one falls wholly past the clip.
  const sizes = await meta.evaluate((row) => ({
    gap: getComputedStyle(row).columnGap,
    dot: getComputedStyle(row.querySelector(":scope > .item")!, "::before").width,
    clip: getComputedStyle(row).clipPath,
  }));
  expect(sizes.dot).toBe(sizes.gap);
  expect(sizes.clip).toMatch(/^inset\(/);
  const link = page.locator(".row > .meta > .item a").first();
  await link.focus();
  const ring = await link.evaluate((a) => parseFloat(getComputedStyle(a).outlineOffset) + parseFloat(getComputedStyle(a).outlineWidth));
  // The clip leaves --s-1 (4px) of room on the left.
  expect(ring).toBeLessThanOrEqual(4);
});
