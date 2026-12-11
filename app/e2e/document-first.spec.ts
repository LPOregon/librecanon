import { expect, test, type Page } from "@playwright/test";
import { patch, proposal, selectSentence, signIn } from "./helpers";

// A visitor opens a set on its adopted text.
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

for (const [who, shown] of [
  ["member", true],
  ["alternate", true],
] as const) {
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
  await page
    .getByRole("banner")
    .getByRole("link", { name: /LibreCanon/ })
    .click();
  await expect(page).toHaveURL(/#\/birthday-party\/text$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/1$/);
});

// Showing a change in place.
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
  await expect(
    page.getByRole("navigation", { name: "Main" }).or(page.locator("nav.nav")).getByRole("link", { name: "Combined" }),
  ).toHaveAttribute("href", /sel=7/);
  await expect(card(page, "7").getByRole("link", { name: "Open in Combined" })).toHaveAttribute(
    "href",
    /#\/birthday-party\/combine.*sel=7/,
  );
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
  await hunkOf(page, "7")
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await expect(page.locator(".selection-menu").getByRole("button", { name: /^Comment/ })).toBeVisible();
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

test("Show only on a conflicting version hides the other change and leaves that one in the text", async ({ page }) => {
  await page.goto("/#/birthday-party/text?sel=5,5-alt");
  const conflict = page.locator(".doc .conflict").first();
  await expect(conflict.locator(".version")).toHaveCount(2);
  await conflict.getByRole("button", { name: "Show only #5-alt", exact: true }).click();
  await expect(page).toHaveURL(/sel=5-alt(&|$)/);
  await expect(page.locator(".doc .conflict")).toHaveCount(0);
  await expect(hunkOf(page, "5-alt")).not.toHaveCount(0);
});

test("showing a change keeps the rest of the shared selection and the line, and leaves every heading its contents anchor", async ({
  page,
}) => {
  await page.goto("/#/birthday-party/text?line=1&sel=1");
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await expect(page).toHaveURL(/line=1/);
  await expect(page).toHaveURL(/sel=1(%2C|,)7|sel=7(%2C|,)1/);
  await card(page, "9").getByRole("button", { name: "Show change" }).click();
  await expect(page.locator('.doc [id*="-h-"]')).toHaveCount(0);
  await page.getByRole("link", { name: "Open in Combined" }).first().click();
  await expect(page).toHaveURL(/#\/birthday-party\/combine/);
});

test("Open in Combined carries the shown change there and Back returns to the same text", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await card(page, "7").getByRole("button", { name: "Show change" }).click();
  await card(page, "7").getByRole("link", { name: "Open in Combined" }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/combine.*sel=7/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/birthday-party\/text.*sel=7/);
  await expect(hunkOf(page, "7")).toHaveCount(1);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("the card's controls are at least 44 px tall and a conflict note sits under its heading", async ({ page }) => {
    await page.goto("/#/birthday-party/text?sel=5,5-alt");
    const c = card(page, "5-alt");
    await expect(c).toContainText("Changes the same text as #5.");
    for (const control of [
      c.getByRole("button", { name: "Show change" }),
      c.getByRole("link", { name: "Open in Combined" }),
      c.getByRole("button", { name: /comments?$/ }),
    ]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const head = page.locator(".sec-head", { has: c });
    const box = (await c.boundingBox())!;
    const title = (await head.locator("h2, h3").boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

test("the orientation line names Show change and Open in Combined, signed out, and is absent with no proposals", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(
    page.getByText(
      "Show change on a card redlines that proposal here and adds it to your Combined selection; Open in Combined reads the shown proposals together.",
    ),
  ).toBeVisible();
  await patch(page, (json) => {
    for (const p of json.sets.find((s: { id: string }) => s.id === "birthday-party").proposals) p.state = "withdrawn";
  });
  await page.reload();
  await expect(page.getByText("No proposals awaiting decision change this document.")).toBeVisible();
  await expect(page.getByText("Show change on a card")).toHaveCount(0);
});

// Comment anywhere. The section button and the selection menu open the same sheet, titled from the heading.
test("a member's Comment on this section opens the comment sheet titled from the heading", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await page.getByRole("button", { name: "Comment on Article I – Name" }).click();
  const sheet = page.getByRole("dialog", { name: "Comment", exact: true });
  await expect(sheet.getByLabel("Title")).toHaveValue("Article I – Name");
  await expect(sheet.getByRole("button", { name: "Save comment" })).toBeVisible();
});

// An unfiled idea with wording is drawn as an Idea card; showing it is local to the view.
async function mockIdea(page: Page) {
  const snap = await (await page.request.get("/data/snapshot.json")).json();
  const doc = snap.sets[0].documents[0];
  const lines = (doc.base.text as string).split("\n");
  const at = lines.findIndex((l) => l.startsWith("A quorum of the Executive Committee"));
  const text = [...lines.slice(0, at), "A quorum of the Executive Committee is one-third of its members.", ...lines.slice(at + 1)].join(
    "\n",
  );
  const idea = {
    ideaId: "11111111-1111-4111-8111-111111111111",
    anchor: { docId: doc.id, sha: doc.base.sha, start: at, end: at + 1 },
    title: "Quorum idea",
    author: "Pat Member",
    filed: null,
    changes: [{ docId: doc.id, baseSha: doc.base.sha, text }],
  };
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { dataVersion: 1, ideas: [idea] } }));
  return idea;
}

test("a saved idea shows as an Idea card; Show change redlines it with no URL change and no trace in Combined", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await mockIdea(page);
  await page.goto("/#/birthday-party/text");
  const idea = page.locator(".margin-card", { hasText: "Quorum idea" });
  await expect(idea).toBeVisible();
  await expect(idea.getByText("Visible only to people with a role in")).toBeVisible();
  const url = page.url();
  await idea.getByRole("button", { name: "Show change" }).click();
  await expect(idea.getByRole("button", { name: "Show change" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".doc .hunk")).toHaveCount(1);
  // The note under the redline names it for what it is, never by its uuid.
  const note = page.locator(".doc .note");
  await expect(note).toContainText("Suggested wording: Quorum idea");
  await expect(note).not.toContainText("11111111");
  expect(page.url()).toBe(url);
  await page.goto("/#/birthday-party/combine");
  await expect(page.getByText("one-third")).toHaveCount(0);
});

test("a question with no wording is an Idea card too, with a link to it and nothing to show", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  const idea = await mockIdea(page);
  await page.route("**/api/passage-ideas?*", (route) =>
    route.fulfill({ json: { dataVersion: 1, ideas: [{ ...idea, changes: undefined, title: "Why one-third?" }] } }),
  );
  await page.goto("/#/birthday-party/text");
  const card = page.locator(".margin-card", { hasText: "Why one-third?" });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Show change" })).toHaveCount(0);
  await expect(card.getByRole("link", { name: "Why one-third?" })).toHaveAttribute("href", /#\/birthday-party\/idea\//);
});

test("a filed idea is a link, not an Idea card, and its redline is gone", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  const idea = await mockIdea(page);
  let filed = false;
  await page.route("**/api/passage-ideas?*", (route) =>
    route.fulfill({ json: { dataVersion: 1, ideas: [filed ? { ...idea, changes: undefined, filed: { id: "99", number: 99 } } : idea] } }),
  );
  await page.goto("/#/birthday-party/text");
  const card = page.locator(".margin-card", { hasText: "Quorum idea" });
  await card.getByRole("button", { name: "Show change" }).click();
  await expect(page.locator(".doc .hunk")).toHaveCount(1);
  filed = true;
  await page.reload();
  await expect(page.locator(".doc").first()).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Quorum idea" })).toBeVisible();
});

test("a signed-out reader sees no Idea card", async ({ page }) => {
  await mockIdea(page);
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".margin-card", { hasText: "Quorum idea" })).toHaveCount(0);
});

test("printing hides the Idea card and the redline an idea draws", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await mockIdea(page);
  await page.goto("/#/birthday-party/text");
  const idea = page.locator(".margin-card", { hasText: "Quorum idea" });
  await idea.getByRole("button", { name: "Show change" }).click();
  await expect(page.locator(".doc .hunk")).toHaveCount(1);
  await page.emulateMedia({ media: "print" });
  await expect(idea).toBeHidden();
  await expect(page.locator(".doc .hunk:visible")).toHaveCount(0);
});

test("a member whose role is refused the idea list sees no Idea card", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ status: 403, json: { error: "forbidden" } }));
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc").first()).toBeVisible();
  await expect(page.locator(".margin-card", { hasText: "Quorum idea" })).toHaveCount(0);
});

// The first minute. From the landing page a newcomer shows three changes in the text with one click each, takes the second out with one,
// reads one proposal's comments with one, and reaches a comment box on a sentence in two.
test("the first minute: show three changes, take the middle one out, read one card's comments, comment on a sentence", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments = [{ by: "Alex", createdAt: "2026-11-15T20:00:00Z", body: "Fine by me." }];
    proposal(json, "9").comments = [{ by: "Sam", createdAt: "2026-11-15T21:00:00Z", body: "Too strict." }];
  });
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/");
  await page.getByRole("link", { name: /The Birthday Party/ }).click(); // one click from the landing page to the adopted text
  await expect(page.locator(".margin-card").first()).toBeVisible();
  for (const id of ["7", "9", "2"]) {
    await card(page, id).getByRole("button", { name: "Show change" }).click(); // one click each
    await expect(hunkOf(page, id)).not.toHaveCount(0);
  }
  await card(page, "9").getByRole("button", { name: "Show change" }).click(); // one click takes the second out
  await expect(hunkOf(page, "9")).toHaveCount(0);
  await expect(hunkOf(page, "7")).not.toHaveCount(0);
  await expect(hunkOf(page, "2")).not.toHaveCount(0);
  await card(page, "7").getByRole("button", { name: "1 comment" }).click(); // one click: this proposal's comments, no other's
  await expect(card(page, "7").getByText("Fine by me.")).toBeVisible();
  await expect(page.getByText("Too strict.")).toBeHidden();
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members."); // action one
  await page
    .locator(".selection-menu")
    .getByRole("button", { name: /^Comment/ })
    .click(); // action two
  await expect(page.getByRole("dialog", { name: "Comment", exact: true }).getByRole("button", { name: "Save comment" })).toBeVisible();
});
