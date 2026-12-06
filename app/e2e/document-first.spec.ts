import { expect, test, type Page } from "@playwright/test";
import { patch, proposal, signIn } from "./helpers";

// #119 S1: a visitor opens a set on its adopted text.
test("the set picker opens the adopted text", async ({ page }) => {
  await page.goto("/#/");
  await page.getByRole("link", { name: /The Birthday Party.*proposals/ }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/text$/);
  await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
});

test("the nav lists the document first and Proposals stays at #/<set>", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const links = page.getByRole("navigation", { name: "Main" }).getByRole("link");
  await expect(links.first()).toHaveAccessibleName("Bylaws");
  await expect(links.first()).toHaveAttribute("href", "#/birthday-party/text");
  await expect(links.nth(1)).toHaveText(/Proposals/);
  await expect(links.nth(1)).toHaveAttribute("aria-current", "page");
});

for (const [who, shown] of [["member", true], ["alternate", false]] as const) {
  test(`the text hint is ${shown ? "shown to" : "left out for"} ${who}`, async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": who } });
    await page.goto("/#/birthday-party/text");
    await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
    await expect(page.getByText("Select text to comment or suggest wording.")).toHaveCount(shown ? 1 : 0);
  });
}

test("a signed-out visitor sees no selection hint", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
  await expect(page.getByText(/Select text to/)).toHaveCount(0);
});

test("with one set, #/ at any time lands on its text and Back does not bounce off it", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.sets = json.sets.filter((s: { id: string }) => s.id === "birthday-party");
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/birthday-party/p/1");
  await page.getByRole("banner").getByRole("link", { name: /LibreCanon/ }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/text$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/1$/);
});

// Showing a change in place (#119 S2).
const card = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
const hunkOf = (page: Page, id: string) => page.locator(`.doc .hunk[data-owners~="${id}"]`);

test("Show change redlines the change where it sits, keeps the scroll, and Hide puts the adopted text back", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await card(page, "7").scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await expect(page).toHaveURL(/sel=7/);
  await expect(hunkOf(page, "7")).toHaveCount(1);
  await expect(card(page, "7").getByRole("button", { name: "Show change" })).toHaveAttribute("aria-pressed", "true");
  expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThan(40);
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await expect(page).not.toHaveURL(/sel=/);
  await expect(page.locator(".doc .hunk")).toHaveCount(0);
});

test("a second change joins the first and taking one out leaves the other", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await card(page, "9").getByRole("button", { name: "Show change" }).click();
  await expect(hunkOf(page, "7")).toHaveCount(1);
  await expect(hunkOf(page, "9")).toHaveCount(1);
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await expect(hunkOf(page, "7")).toHaveCount(0);
  await expect(hunkOf(page, "9")).toHaveCount(1);
});

test("the shown changes carry to Proposals and Combined", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await expect(page.getByRole("navigation", { name: "Main" }).or(page.locator("nav.nav")).getByRole("link", { name: "Combined" })).toHaveAttribute("href", /sel=7/);
  await expect(card(page, "7").getByRole("link", { name: "Open in Combined" })).toHaveAttribute("href", /#\/birthday-party\/combine.*sel=7/);
});

test("a card's comments open read-only, with a link to write one on the proposal", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments = [{ by: "Alex", createdAt: "2026-11-15T20:00:00Z", body: "Fine by me." }];
  });
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  const c = card(page, "7");
  await expect(c.getByText("Fine by me.")).toBeHidden();
  await c.getByRole("button", { name: "1 comment" }).click();
  await expect(c.getByText("Fine by me.")).toBeVisible();
  await expect(c.locator("textarea")).toHaveCount(0);
  await expect(c.getByRole("link", { name: "Comment" })).toHaveAttribute("href", "#/birthday-party/p/7?activity=comments");
  await expect(card(page, "2").getByRole("button", { name: "0 comments" })).toBeVisible();
});

test("a selection inside a shown change offers Comment and no Amend", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await hunkOf(page, "7").first().evaluate((el) => {
    const range = document.createRange(); range.selectNodeContents(el);
    const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await expect(page.getByRole("button", { name: /^Comment/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Amend/ })).toHaveCount(0);
});

test("on a phone the cards stack under the heading without sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/birthday-party/text");
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await expect(hunkOf(page, "7")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("two shown changes to the same text name each other on their cards", async ({ page }) => {
  await page.goto("/#/birthday-party/text?sel=5,5-alt");
  await expect(page.locator(".doc .conflict").first()).toBeVisible();
  await expect(card(page, "5-alt")).toContainText("Changes the same text as #5.");
});

test("showing a change keeps the rest of the shared selection and the line, and leaves every heading its contents anchor", async ({ page }) => {
  await page.goto("/#/birthday-party/text?line=1&sel=1");
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await expect(page).toHaveURL(/line=1/);
  await expect(page).toHaveURL(/sel=1(%2C|,)7|sel=7(%2C|,)1/);
  await card(page, "9").getByRole("button", { name: "Show change" }).click();
  await expect(page.locator('.doc [id*="-h-"]')).toHaveCount(0);
  await page.getByRole("link", { name: "Open in Combined" }).first().click();
  await expect(page).toHaveURL(/#\/birthday-party\/combine/);
});
