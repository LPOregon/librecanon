import { expect, test, type Page } from "@playwright/test";
import { mockWrites, patch, proposal, selectSentence, signIn } from "./helpers";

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

for (const [who, hint] of [
  ["member", "Click or tap a paragraph to change it, or select text to comment."],
  ["alternate", "Click or tap a paragraph to suggest a change, or select text to comment."],
] as const) {
  test(`the text hint tells a ${who} what they can do`, async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": who } });
    await page.goto("/#/birthday-party/text");
    await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
    await expect(page.getByText(hint)).toHaveCount(1);
  });
}

test("a signed-out visitor sees no selection hint", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
  await expect(page.getByText(/select text to comment/i)).toHaveCount(0);
});

test("with one set, #/ at any time lands on its text and Back does not bounce off it", async ({ page }) => {
  await patch(page, (json) => {
    json.sets = json.sets.filter((s: { id: string }) => s.id === "birthday-party");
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

test("with one set, #/ asked for before the record has loaded does not trap Back either", async ({ page }) => {
  let release = () => {};
  const loaded = new Promise<void>((done) => (release = done));
  await patch(page, (json) => {
    json.sets = json.sets.filter((s: { id: string }) => s.id === "birthday-party");
  });
  // Registered last, so it runs first: the read is held here, then falls back to the patch.
  await page.route("**/data/snapshot.json", async (route) => {
    await loaded;
    await route.fallback();
  });
  await page.goto("/#/birthday-party/p/1");
  await page
    .getByRole("banner")
    .getByRole("link", { name: /LibreCanon/ })
    .click();
  await expect(page).toHaveURL(/#\/$/);
  release();
  await expect(page).toHaveURL(/#\/birthday-party\/text$/);
  await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/1$/);
});

// Every open proposal is drawn in place, with a note beside each paragraph it changes.
const card = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
const openNote = (page: Page, id: string) => card(page, id).locator(".note-head").click();

test("an open note shows the proposal's comments", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments = [{ by: "Alex", createdAt: "2026-11-15T20:00:00Z", body: "Fine by me." }];
  });
  await page.goto("/#/birthday-party/text");
  await openNote(page, "7");
  await expect(card(page, "7").locator(".comment")).toContainText("Fine by me.");
  await expect(card(page, "7").getByRole("link", { name: "Open proposal" })).toHaveAttribute("href", "#/birthday-party/p/7");
});

test("a selection inside a change offers Comment and no Amend", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await page
    .locator('.doc ins[data-owners~="7"]')
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await expect(page.locator(".selection-menu").getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Amend|Suggest wording)/ })).toHaveCount(0);
});

test("notes on proposals for the same words name each other, and Show only this leaves one in the text", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await openNote(page, "5-alt");
  await expect(card(page, "5-alt")).toContainText("Conflicts with #5: both change the same place in the text.");
  await expect(page.locator('.doc [data-owners~="5"]').first()).toBeVisible();
  await card(page, "5-alt").getByRole("button", { name: "Show only this" }).click();
  await expect(page.locator('.doc [data-owners~="5"]')).toHaveCount(0);
  await expect(page.locator('.doc [data-owners~="5-alt"]').first()).toBeVisible();
});

test("Show only this answers in the note, where nothing else in view changes, and gives the way back", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await openNote(page, "8");
  const marks = page.locator(".doc ins, .doc del");
  const all = await marks.count();
  await card(page, "8").getByRole("button", { name: "Show only this" }).click();
  await expect(page.getByText("Only #8 is shown in the text.")).toBeVisible();
  const back = card(page, "8").getByRole("button", { name: "Show all" });
  await expect(back).toBeFocused();
  expect(await marks.count()).toBeLessThan(all);
  await back.click();
  await expect(page.getByText("Every change is shown in the text.")).toBeVisible();
  await expect(page.getByText("Only #8 is shown in the text.")).toHaveCount(0);
  await expect(marks).toHaveCount(all);
  await expect(card(page, "8").getByRole("button", { name: "Show only this" })).toBeFocused();
});

test("drawing the changes leaves every heading its contents anchor", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc ins").first()).toBeVisible();
  await expect(page.locator('.doc [id*="-h-"]')).toHaveCount(0);
  const ids = await page.locator(".doc [id^='h-']").evaluateAll((els) => els.map((el) => el.id));
  expect(new Set(ids).size).toBe(ids.length);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("a note's controls are at least 44 px tall and the note sits under its paragraph", async ({ page }) => {
    await page.goto("/#/birthday-party/text");
    await openNote(page, "7");
    const c = card(page, "7");
    for (const control of [
      c.locator(".note-head"),
      c.getByRole("button", { name: "Show only this" }),
      c.getByRole("button", { name: "Hide" }),
      c.getByRole("link", { name: "Open proposal" }),
    ]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const row = page.locator(".text-row", { has: c });
    const box = (await c.boundingBox())!;
    const text = (await row.locator(".text-cell").boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(text.y + text.height - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

// An unfiled idea with wording is drawn as an Idea card under its heading, redline and all.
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

test("a saved idea shows as an Idea card with its redline, and no trace in Combined", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await mockIdea(page);
  await page.goto("/#/birthday-party/text");
  const idea = page.locator(".margin-card", { hasText: "Quorum idea" });
  await expect(idea.getByText("Only people on the committee")).toBeVisible();
  await expect(idea.locator("ins")).toHaveText("one-third");
  await expect(idea).not.toContainText("11111111");
  await page.goto("/#/birthday-party/combine");
  await expect(page.getByRole("heading", { name: "Combined text" })).toBeVisible();
  await expect(page.getByText("one-third")).toHaveCount(0);
});

test("a card stands under the paragraph it is on, never between a heading and its text", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await mockIdea(page);
  await page.goto("/#/birthday-party/text");
  const card = page.locator(".margin-card", { hasText: "Quorum idea" });
  await expect(card).toBeVisible();
  await expect(page.locator(".sec-head", { has: card })).toHaveCount(0);
  const para = page.locator("article.doc p[data-para]", { hasText: "A quorum of the Executive Committee is" }).first();
  const [text, box] = [(await para.boundingBox())!, (await card.boundingBox())!];
  expect(box.y).toBeGreaterThanOrEqual(text.y + text.height - 1);
});

test("a comment on a section that already has a card is written in the text, not in the heading", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await mockIdea(page);
  await page.goto("/#/birthday-party/text");
  const card = page.locator(".margin-card", { hasText: "Quorum idea" });
  await expect(card).toBeVisible();
  const id = await card.evaluate(
    (el) =>
      [...document.querySelectorAll("article.doc h2[id], article.doc h3[id]")]
        .filter((n) => n.id && !el.contains(n) && n.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
        .at(-1)!.id,
  );
  const head = page.locator(".sec-head", { has: page.locator(`#${id}`) });
  await head.getByRole("button", { name: /^More about / }).click();
  await head.getByRole("button", { name: "Comment on this section" }).click();
  const box = page.getByRole("region", { name: "Your comment" });
  await box.getByRole("textbox", { name: "Comment" }).click(); // fails when something covers it
  await page.keyboard.type("Why this number?");
  await expect(box.getByRole("textbox", { name: "Comment" })).toHaveValue("Why this number?");
  await expect(head.getByRole("region", { name: "Your comment" })).toHaveCount(0);
});

test("a question with no wording is an Idea card too, with a link to it and no redline", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  const idea = await mockIdea(page);
  await page.route("**/api/passage-ideas?*", (route) =>
    route.fulfill({ json: { dataVersion: 1, ideas: [{ ...idea, changes: undefined, title: "Why one-third?" }] } }),
  );
  await page.goto("/#/birthday-party/text");
  const card = page.locator(".margin-card", { hasText: "Why one-third?" });
  await expect(card).toBeVisible();
  await expect(card.locator("ins, del")).toHaveCount(0);
  await card.locator(".note-head").click();
  await expect(card.getByRole("link", { name: "Reply on the full record" })).toHaveAttribute("href", /#\/birthday-party\/idea\//);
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
  await expect(card.locator("ins")).toHaveText("one-third");
  filed = true;
  await page.reload();
  await expect(page.locator(".doc").first()).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Quorum idea" })).toBeVisible();
});

test("a filed idea whose proposal has its note right there is not linked a second time", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  const idea = await mockIdea(page);
  const doc = (await (await page.request.get("/data/snapshot.json")).json()).sets[0].documents[0];
  const at = (doc.base.text as string).split("\n").findIndex((l) => l.startsWith("Executive Committee members must be"));
  const filed = { ...idea, changes: undefined, anchor: { ...idea.anchor, start: at, end: at + 1 }, filed: { id: "1", number: 1 } };
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { dataVersion: 1, ideas: [filed] } }));
  await page.goto("/#/birthday-party/text");
  await expect(page.locator('.margin-card[data-proposal-id="1"]')).toBeVisible();
  await expect(page.getByRole("link", { name: "Quorum idea" })).toHaveCount(0);
});

test("a signed-out reader sees no Idea card", async ({ page }) => {
  await mockIdea(page);
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await expect(page.locator(".margin-card", { hasText: "Quorum idea" })).toHaveCount(0);
});

test("printing hides the Idea card and the redline an idea draws", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await mockIdea(page);
  await page.goto("/#/birthday-party/text");
  const idea = page.locator(".margin-card", { hasText: "Quorum idea" });
  await expect(idea.locator("ins")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(idea).toBeHidden();
  await expect(page.locator(".doc ins:visible, .doc del:visible")).toHaveCount(0);
});

test("a member whose role is refused the idea list sees no Idea card", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ status: 403, json: { error: "forbidden" } }));
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc").first()).toBeVisible();
  await expect(page.locator(".margin-card", { hasText: "Quorum idea" })).toHaveCount(0);
});

// The goal (SPEC §9): a chair who never opens help records agreed wording from the landing page, by changing one word where it stands.
test("the first minute: a chair changes one word and records it as agreed", async ({ page }) => {
  await signIn(page, { name: "Jeanne Sato", roles: { "birthday-party": "chair" } });
  const sent = await mockWrites(page);
  await page.goto("/#/");
  await page.getByRole("link", { name: /The Birthday Party/ }).click();
  await page
    .getByRole("navigation", { name: "Contents" })
    .getByRole("button", { name: /^Article XI – / })
    .click();
  await openNote(page, "4.0");
  await card(page, "4.0").getByRole("button", { name: "Change the wording" }).click();
  const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await field.fill((await field.inputValue()).replace("every office", "each office"));
  await page.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect(page.getByText("Recorded: #4.0 now reads as the committee agreed.")).toBeVisible();
  expect(sent.map((s) => s.path)).toEqual(["/api/proposal/7/agree"]);
});

test("a changed heading keeps its … on the heading's line", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  const head = page.locator(".doc .text-cell .sec-head:has(> .is-icon)").first();
  await expect(head).toBeVisible();
  const heading = (await head.locator(":scope > h2, :scope > h3").boundingBox())!;
  const dots = (await head.locator(":scope > .is-icon").boundingBox())!;
  expect(Math.abs(dots.y - heading.y)).toBeLessThan(1);
  expect(dots.y + dots.height).toBeLessThan(heading.y + heading.height + 1);
});

test("words added at the end of a struck passage stay on the text with proposed changes", async ({ page }) => {
  // #2 adds its sentence after line 155, the end of Sec. 5; #6 is made to strike that last line.
  await patch(page, (json) => {
    proposal(json, "6").edits = { bylaws: [[155, 156, []]] };
  });
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc del", { hasText: "A quorum of the Executive Committee" })).toBeVisible();
  await expect(page.locator(".doc ins", { hasText: "The Secretary shall send draft minutes" })).toBeVisible();
});

test("competing versions of several paragraphs are listed paragraph by paragraph", async ({ page }) => {
  const adopted = "A member may resign at any time by written notice to the Secretary.";
  await patch(page, (json) => {
    const at: number = json.sets
      .find((s: any) => s.id === "birthday-party")
      .documents[0].base.text.split("\n")
      .indexOf(adopted);
    proposal(json, "4.0").edits = { bylaws: [[at, at + 1, ["Alpha one.", "", "Alpha two."]]] };
    proposal(json, "4.1").edits = { bylaws: [[at, at + 1, ["Beta one.", "", "Beta two."]]] };
  });
  await page.goto("/#/birthday-party/text");
  const contested = page.locator(".doc .text-cell", { hasText: adopted });
  const versions = contested.getByRole("button", { name: "2 proposed versions" });
  // Pointed at, the button shows which sentence it is about.
  await versions.hover();
  await expect(contested.locator(".contested.is-lit")).toHaveText(adopted);
  await versions.click();
  // Each version is a redline against the adopted words, one block for each of its paragraphs.
  for (const [n, name] of ["Alpha", "Beta"].entries()) {
    const version = contested.locator(".version").nth(n);
    await expect(version.locator(".version-text")).toHaveCount(2);
    await expect(version.locator(".version-text ins")).toHaveText([`${name} one.`, `${name} two.`]);
  }
});

test("a version that only adds a sentence to a contested section is that one insertion", async ({ page }) => {
  const adopted = "A member may resign at any time by written notice to the Secretary.";
  await patch(page, (json) => {
    const lines: string[] = json.sets.find((s: any) => s.id === "birthday-party").documents[0].base.text.split("\n");
    const at = lines.indexOf(adopted);
    // #4.0 strikes the section, heading and all, so #4.1's version is drawn with the heading too.
    proposal(json, "4.0").edits = { bylaws: [[at - 2, at + 2, []]] };
    proposal(json, "4.1").edits = { bylaws: [[at, at + 1, [adopted, "Alpha added."]]] };
  });
  await page.goto("/#/birthday-party/text");
  await page.getByRole("button", { name: "2 proposed versions · #4.0 #4.1" }).click();
  const version = page.locator('.doc .version[data-owners="4.1"]');
  await expect(version.locator("del")).toHaveCount(0);
  await expect(version.locator("ins")).toHaveText(["Alpha added."]);
  await expect(version.locator("strong")).toHaveText(["Sec. 6. Resignation from Membership"]);
  await expect(version.locator(".version-text")).toHaveCount(2);
});

test("a Section/Plank document names its headings by those words in the heading menu and the contents", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await patch(page, (json) => {
    const doc = json.sets.find((s: any) => s.id === "birthday-party").config.documents[0];
    doc.structure = { ...doc.structure, level1: "Section", level2: "Plank" };
  });
  await page.goto("/#/birthday-party/text");
  await page.getByRole("button", { name: "More about Article I – Name" }).click();
  await expect(page.locator(":popover-open").getByRole("button", { name: "Comment on this section" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "More about Sec. 6. Resignation from Membership" }).click();
  await expect(page.locator(":popover-open").getByRole("button", { name: "Comment on this plank" })).toBeVisible();
  await expect(page.locator(".toc summary", { hasText: "Planks of Article" }).first()).toBeAttached();
  await expect(page.locator(".toc summary", { hasText: "Sections of" })).toHaveCount(0);
});
