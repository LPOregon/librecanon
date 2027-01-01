import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, patch, proposal, signIn, selectSentence, fullEditor, mockWrites } from "./helpers";

const toc = (page: Page) => page.getByRole("navigation", { name: "Contents" });
/** A Contents entry's name, with or without its "· N open". */
const named = (heading: string) => new RegExp(`^${heading}( · \\d+ open)?$`);
const openMore = (page: Page) => page.locator("summary", { hasText: /^More$/ }).click();
const editor = (page: Page) => page.locator("section[aria-label='Proposal editor']");
/** The ids of the notes beside the paragraph that holds these words, in order. */
const noteIds = (page: Page, words: string) => page.locator(".text-row", { hasText: words }).locator(".notes .note-head .id");

for (const { draw, enabled } of [
  { draw: 0.24, enabled: true },
  { draw: 0.25, enabled: true },
  { draw: 0.24, enabled: false },
]) {
  test(`reader porcupine with draw ${draw} and eggs enabled=${enabled}`, async ({ page }) => {
    await page.addInitScript((first) => {
      let next = first;
      Math.random = () => {
        const value = next;
        next = 0.99;
        return value;
      };
    }, draw);
    if (!enabled)
      await patch(page, (json) => {
        json.easterEggs = false;
      });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/#/lp-national/text");
    await expect(page.locator("article.doc")).toBeVisible();
    const porcupine = page.getByRole("button", { name: "Nudge the sleeping porcupine" });
    if (draw >= 0.25 || !enabled) {
      await expect(porcupine).toHaveCount(0);
      return;
    }
    await expect(porcupine).toBeVisible();
    await page.getByRole("group", { name: "Document" }).getByText("Convention Special Rules of Order", { exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Convention Special Rules of Order" })).toBeVisible();
    await expect(porcupine).toBeVisible();
    await expect(porcupine).not.toBeInViewport();
    await porcupine.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Motion to adjourn.", { exact: true })).toBeVisible();
    await expect(porcupine.locator("svg g")).toHaveCSS("transition-duration", "0s");
    await page.emulateMedia({ media: "print" });
    await expect(porcupine).toBeHidden();
    await expect(page.getByText("Motion to adjourn.", { exact: true })).toBeHidden();
  });
}

test("view the bylaws text", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.getByRole("heading", { level: 1, name: "The Birthday Party Bylaws" })).toBeVisible();
  const note = page.locator('.margin-card[data-proposal-id="4.2"]').first();
  await note.getByRole("button").first().click();
  await expect(note.getByRole("link", { name: "Open proposal" })).toHaveAttribute("href", "#/birthday-party/p/4.2");
});

test("head: context label, one title, the count line, no switch for one document", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByText("18 proposed changes are shown in the text.")).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "What to show" }).or(page.getByRole("group", { name: "What to show" }))).toBeVisible();
  await expect(page.getByRole("link", { name: "Report", exact: true })).toHaveAttribute("href", "#/birthday-party/reports");
  await expect(page.getByRole("group", { name: "Document" })).toHaveCount(0);
  await expect(page.getByLabel("Document")).toHaveCount(0);
});

test("the body skips the front matter and the title line", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc")).toContainText("Article I – Name");
  await expect(page.locator(".doc")).not.toContainText("adopted: 2025-04-12");
  await expect(page.getByText("Adopted 2025-04-12 (Annual Convention, Port Hamlet)", { exact: true })).toBeVisible();
  const saved = page.waitForEvent("download");
  await openMore(page);
  await page.getByRole("button", { name: "Download (Markdown)" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("bylaws.md");
  expect(readFileSync((await file.path())!, "utf8")).toMatch(/^---\n[\s\S]*adopted: 2025-04-12[\s\S]*\n# /);
  await expect(page.locator("main").getByRole("heading", { name: "The Birthday Party Bylaws", exact: true })).toHaveCount(1);
  await expect(page.locator(".doc").getByText("The Birthday Party Bylaws", { exact: true })).toHaveCount(0);
});

test("printing adopted text identifies the edition and leaves out editing controls", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  const newProposal = page.getByRole("button", { name: "New proposal", exact: true });
  const selectHint = page.getByText(/Click or tap a paragraph to change it, or select text to comment\./);
  const edition = page.getByText(/^Edition [a-f0-9]{12} · Printed \d{1,2} [A-Za-z]+ \d{4}$/);
  await openMore(page);
  await expect(newProposal).toBeVisible();
  await expect(selectHint).toBeVisible();
  await expect(edition).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(edition).toBeVisible();
  await expect(selectHint).toBeHidden();
  await expect(newProposal).toBeHidden();
  await expect(page.locator(".doc ins:visible")).toHaveCount(0);
  await expect(page.locator(".doc .margin-card:visible")).toHaveCount(0);
  await page.emulateMedia({ media: "screen" });
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  await expect(editor(page)).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(edition).toBeVisible();
  await expect(editor(page)).toBeHidden();
  await expect(
    page.locator(".doc.print-only").getByText("A quorum of the Executive Committee is one-fourth of its members."),
  ).toBeVisible();
});

test("a note stands beside each paragraph an open proposal changes", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(noteIds(page, "Regular meetings of the Executive Committee")).toHaveText(["#2", "#7", "#9"]);
  const note = page.locator('.margin-card[data-proposal-id="7"]');
  await expect(note.locator(".note-title")).toHaveText(/meeting notices to every sustaining and emeritus member/i);
  await page.goto("/#/lp-national/text/special-rules");
  await expect(page.locator('.margin-card[data-proposal-id="4"]').first()).toBeVisible();
});

test("closed proposals leave the text, the notes and the count", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "7"), { state: "withdrawn" });
  });
  await page.goto("/#/birthday-party/text");
  await expect(page.getByText("17 proposed changes are shown in the text.")).toBeVisible();
  await expect(page.locator('.margin-card[data-proposal-id="7"]')).toHaveCount(0);
  await expect(page.locator('.doc [data-owners~="7"]')).toHaveCount(0);
});

test("highlight to edit: Propose a change opens the editor on the selected line", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  await expect(page.getByRole("region", { name: "Propose a change" })).toBeVisible();
  const para = editor(page).getByLabel("Your wording");
  // The selected sentence opens with the whole paragraph it belongs to, flowing as one block.
  await expect(para).toHaveValue(
    /^Regular meetings of the Executive Committee[\s\S]*A quorum of the Executive Committee is one-fourth of its members\.$/,
  );
  await para.fill(`${await para.inputValue()} Two members may call a meeting.`);
  await expect(editor(page).locator("ins").first()).toContainText("Two members may call a meeting.");
  await page.getByRole("region", { name: "Propose a change" }).getByRole("button", { name: "Cancel" }).click();
  // Typed wording is not thrown away by a stray Cancel: it asks first.
  await page.getByRole("button", { name: "Discard wording" }).click();
  await expect(editor(page)).toHaveCount(0);
});

test("a selection across sentences opens the whole paragraph they flow in", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await page.evaluate(() => {
    const lines = [...document.querySelectorAll(".doc .line")];
    const a = lines.find((l) => l.textContent!.startsWith("Ten days or more"))!;
    const b = lines.find((l) => l.textContent!.startsWith("A quorum of the Executive Committee"))!;
    const r = document.createRange();
    r.setStart(a, 0);
    r.setEnd(b, b.childNodes.length);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    b.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
  });
  await fullEditor(page);
  await expect(editor(page).getByLabel("Your wording")).toHaveValue(/of the Executive Committee\. A quorum of the Executive Committee/);
});

test("a selection offers Change this and Comment", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  const menu = page.locator(".selection-menu");
  await expect(menu.getByRole("button", { name: "Change this" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Comment", exact: true })).toBeVisible();
});

test("the editor opens on the document shown, with its saved draft", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "lp-national": "member" } });
  await page.goto("/#/lp-national/text/special-rules");
  await expect(page.getByRole("heading", { level: 1, name: "Convention Special Rules of Order" })).toBeVisible();
  const rule = "Nominations for Party officers shall be from the floor.";
  await selectSentence(page, rule);
  await fullEditor(page);
  await editor(page).getByLabel("Your wording").fill("A saved draft of Rule 8.");
  await page.keyboard.press("Escape");
  await page.reload();
  await selectSentence(page, rule);
  await fullEditor(page);
  await expect(editor(page).getByLabel("Your wording")).toHaveValue("A saved draft of Rule 8.");
});

test("document switch: a segmented control for two documents", async ({ page }) => {
  await page.goto("/#/lp-national/text");
  const sw = page.getByRole("group", { name: "Document" });
  await expect(page.getByRole("heading", { level: 1, name: "Libertarian Party Bylaws" })).toBeVisible();
  await expect(sw.getByRole("button", { name: "Libertarian Party Bylaws" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("2 proposed changes are shown in the text.")).toBeVisible();
  await sw.getByText("Convention Special Rules of Order", { exact: true }).click();
  await expect(page).toHaveURL(/#\/lp-national\/text\/special-rules$/);
  await expect(page.getByRole("heading", { level: 1, name: "Convention Special Rules of Order" })).toBeVisible();
  await expect(sw.getByRole("button", { name: "Convention Special Rules of Order" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("6 proposed changes are shown in the text.")).toBeVisible();
  await expect(toc(page).getByRole("button", { name: named("Rule 8 – Election of Officers and National Committee") })).toBeVisible();
});

test("document switch: an unknown document shows the first", async ({ page }) => {
  await page.goto("/#/lp-national/text/nope");
  await expect(page.getByRole("heading", { level: 1, name: "Libertarian Party Bylaws" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Document" }).getByRole("button", { name: "Libertarian Party Bylaws" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("document switch: a select for five documents", async ({ page }) => {
  await patch(page, (json) => {
    const s = json.sets.find((x: { id: string }) => x.id === "lp-national");
    for (const k of ["a", "b", "c"]) {
      s.config.documents.push({ ...s.config.documents[0], id: `extra-${k}`, title: `Extra ${k}` });
      s.documents.push({ ...s.documents[0], id: `extra-${k}` });
    }
  });
  await page.goto("/#/lp-national/text");
  await expect(page.getByRole("combobox", { name: "Document" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Document" })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Document" }).selectOption("extra-b");
  await expect(page).toHaveURL(/#\/lp-national\/text\/extra-b$/);
  await expect(page.getByRole("heading", { level: 1, name: "Extra b" })).toBeVisible();
});

test("document switch and new proposal chooser can find the last of 20 documents", async ({ page }) => {
  await patch(page, (json) => {
    const set = json.sets.find((s: { id: string }) => s.id === "lp-national");
    for (let n = set.documents.length + 1; n <= 20; n++) {
      set.config.documents.push({ id: `rules-${n}`, title: `Committee standing rules ${n}` });
      set.documents.push({ ...set.documents[0], id: `rules-${n}` });
    }
  });
  await signIn(page, { roles: { "lp-national": "member" } });
  await page.goto("/#/lp-national/text");
  await page.getByRole("button", { name: /^Document / }).press("Enter");
  const picker = page.getByRole("dialog", { name: "Document", exact: true });
  const search = picker.getByRole("searchbox", { name: "Find a document" });
  await search.fill("standing 20");
  await search.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/rules-20$/);
  await expect(page.getByRole("button", { name: /^Document .*20$/ })).toBeFocused();
  await openMore(page);
  await page.getByRole("button", { name: "New proposal", exact: true }).press("Enter");
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  const doc = chooser.getByRole("button", { name: /^Document / });
  await expect(doc).toContainText("Committee standing rules 20");
  await doc.press("Enter");
  await search.fill("standing 19");
  await page.keyboard.press("Escape");
  await expect(doc).toBeFocused();
  await expect(doc).toContainText("Committee standing rules 20");
});

test("contents: choosing an article lands its heading under the bar and marks it", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(toc(page).getByRole("button", { name: named("Article VII – Executive Committee") })).toBeVisible();
  await expect(toc(page).getByRole("button", { name: named("Sec\\. 5\\. Meetings") })).toBeHidden();
  const entry = toc(page).getByRole("button", { name: named("Article VII – Executive Committee") });
  await entry.click();
  const h = page.getByRole("heading", { level: 2, name: "Article VII – Executive Committee", exact: true });
  await expect(h).toBeFocused();
  await expect
    .poll(() =>
      h.evaluate((el) =>
        Math.abs(
          el.getBoundingClientRect().top -
            parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) -
            parseFloat(getComputedStyle(el).scrollMarginTop),
        ),
      ),
    )
    .toBeLessThanOrEqual(1);
  // "Back to where you were" stands in the contents panel, over no line of the text.
  await expect(page.getByRole("navigation", { name: "Contents" }).getByRole("button", { name: "Back to where you were" })).toBeVisible();
  await expect(entry).toHaveAttribute("aria-current", "location");
  await expect(toc(page).getByRole("button", { name: named("Sec\\. 5\\. Meetings") })).toBeVisible();
});

test("contents: the way back is put away once the reader has gone back by themselves", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await toc(page)
    .getByRole("button", { name: named("Article VII – Executive Committee") })
    .click();
  const back = page.getByRole("button", { name: "Back to where you were" });
  await expect(back).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(back).toHaveCount(0);
});

test("contents: scrolling marks the section you are reading", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await page
    .getByRole("heading", { level: 3, name: "Sec. 5. Meetings", exact: true })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(toc(page).getByRole("button", { name: named("Sec\\. 5\\. Meetings") })).toHaveAttribute("aria-current", "location");
  await expect(toc(page).getByRole("button", { name: named("Article VII – Executive Committee") })).not.toHaveAttribute(
    "aria-current",
    "location",
  );
  await expect(toc(page).getByRole("button", { name: named("Sec\\. 9\\. Assistant Treasurer") })).toBeHidden();
});

test("contents: the current article's details are open, another opens by hand and stays open, a section is one click", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await page
    .getByRole("heading", { level: 3, name: "Sec. 5. Meetings", exact: true })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  const art7 = toc(page)
    .locator("li", { has: page.getByRole("button", { name: named("Article VII – Executive Committee") }) })
    .locator("details")
    .first();
  await expect(art7).toHaveAttribute("open", "");
  const other = toc(page)
    .locator("details")
    .filter({ hasNot: page.getByRole("button", { name: named("Sec\\. 5\\. Meetings") }) })
    .first();
  await other.locator("summary").click();
  await expect(other).toHaveAttribute("open", "");
  await page.evaluate(() => window.scrollBy(0, 10));
  await expect(other).toHaveAttribute("open", "");
  const section = art7.getByRole("button", { name: named("Sec\\. 5\\. Meetings") });
  await section.click();
  await expect(page.getByRole("heading", { level: 3, name: "Sec. 5. Meetings", exact: true })).toBeFocused();
});

test.describe("short window", () => {
  test.use({ viewport: { width: 1440, height: 600 } });
  test("contents: the rail keeps the marked entry in view", async ({ page }) => {
    await page.goto("/#/birthday-party/text");
    await page
      .getByRole("heading", { level: 2, name: "Article XV – Alliance Delegates", exact: true })
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    const entry = toc(page).getByRole("button", { name: named("Article XV – Alliance Delegates") });
    await expect(entry).toHaveAttribute("aria-current", "location");
    await expect(entry).toBeInViewport({ ratio: 1 });
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("contents: an entry near the end stays marked after the jump", async ({ page }) => {
    await page.goto("/#/birthday-party/text");
    const entry = toc(page).getByRole("button", { name: named("Article XIX – Parliamentary Authority") });
    await entry.click();
    await expect(page.getByRole("heading", { level: 2, name: "Article XIX – Parliamentary Authority", exact: true })).toBeInViewport();
    await expect(entry).toHaveAttribute("aria-current", "location");
    await expect(toc(page).getByRole("button", { name: "Provisos", exact: true })).not.toHaveAttribute("aria-current", "location");
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("contents is a sheet opened from a button", async ({ page }) => {
    await page.goto("/#/birthday-party/text");
    await expect(page.getByRole("button", { name: "Contents", exact: true })).toBeVisible();
    await expect(toc(page)).toBeHidden();
    await page.getByRole("button", { name: "Contents", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: "Contents" });
    await dlg.getByRole("button", { name: named("Article XI – Nominating Conventions") }).click();
    await expect(dlg).toBeHidden();
    // #3 retitles the article, so the heading reads both ways.
    const h = page.getByRole("heading", { level: 2, name: /^Article XI – Nominating / });
    await expect(h).toBeInViewport();
    await expect(h).toBeFocused();
  });
});

test("selection menu dismisses on Escape and ignores interface text", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  const line = page.locator(".doc p").first();
  await line.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  const menu = page.getByRole("button", { name: "Change this", exact: true });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("keyboard selection keeps focus and opens the captured quote", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  const line = page.locator(".doc .line").filter({ hasText: "A quorum of the Executive Committee is one-fourth" });
  await line.evaluate((el) => {
    const range = document.createRange();
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!;
    range.setStart(text, 0);
    range.setEnd(text, 9);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    el.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", shiftKey: true, bubbles: true }));
  });
  const menu = page.getByRole("button", { name: "Change this", exact: true });
  await expect(menu).toBeVisible();
  await expect(menu).not.toBeFocused();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    if (await menu.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(menu).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toHaveValue(
    /A quorum of the Executive Committee is one-fourth of its members\.$/,
  );
});

test("selection in document margin cards does not offer editing", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  const note = page.locator(".doc .margin-card").first();
  await note.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await expect(page.getByRole("button", { name: "Change this", exact: true })).toBeHidden();
});

test("selection followed by navigation leaves no popover callback error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/#/birthday-party/text");
  await page
    .locator(".doc .line")
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      location.hash = "#/birthday-party";
    });
  await expect(page.getByRole("heading", { name: "The Birthday Party", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

for (const width of [390, 1440]) {
  test(`selection menu stays in viewport and dismisses on scroll and resize at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
    await page.goto("/#/birthday-party/text");
    const line = page.getByText("A quorum of the Executive Committee is one-fourth of its members.", { exact: true });
    await line.scrollIntoViewIfNeeded();
    await line.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 8));
    expect((await line.boundingBox())!.y + (await line.boundingBox())!.height).toBeGreaterThan(800);
    const select = () =>
      line.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      });
    await select();
    const menu = page.locator("[popover].selection-menu");
    await expect(menu).toBeVisible();
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    if (width === 390)
      for (const button of await menu.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.evaluate(() => window.scrollBy(0, 100));
    await expect(menu).toBeHidden();
    await select();
    await expect(menu).toBeVisible();
    await page.setViewportSize({ width: width - 1, height: 844 });
    await expect(menu).toBeHidden();
  });
}

test("remounting Text leaves one selection menu and one action", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  for (let i = 0; i < 3; i++) {
    await page.goto("/#/birthday-party/text");
    await expect(page.locator("[popover].selection-menu")).toHaveCount(1);
    await page.goto("/#/birthday-party");
    await expect(page.locator("[popover].selection-menu")).toHaveCount(0);
  }
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  await expect(page.getByRole("region", { name: "Propose a change" })).toHaveCount(1);
});

test("following a link in the account menu closes the menu", async ({ page }) => {
  await signIn(page, { name: "Jeanne Sato", roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/text");
  await page.locator(".avatar").click();
  const menu = page.locator("#person-menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("link").first().click();
  await expect(menu).toBeHidden();
});

test("a heading is renamed from its menu, keeping its number (W1)", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/text");
  await page.getByRole("button", { name: /^More about Article IV\b/ }).click();
  await page.locator(":popover-open").getByRole("button", { name: "Rename this heading" }).click();
  const editor = page.getByRole("region", { name: "Propose a change" });
  const name = editor.getByLabel(/^New name for Article IV/);
  await expect(name).not.toHaveValue(/Article|^#/);
  const propose = editor.getByRole("button", { name: "Propose", exact: true });
  await name.fill("");
  await propose.click();
  const anyway = page.getByRole("button", { name: "File anyway" }); // no reasons were given
  await anyway.click();
  await expect(page.getByText("The heading needs a name.").first()).toBeVisible();
  expect(sent).toHaveLength(0);
  await name.fill("Who Belongs");
  await propose.click();
  await anyway.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(JSON.stringify(sent[0]!.body)).toMatch(/## Article IV[^"]*Who Belongs/);
});

test("a heading with a number and no name is offered a name after the document's own separator", async ({ page }) => {
  await patch(page, (json) => {
    const doc = json.sets.find((s: any) => s.id === "birthday-party").documents[0];
    doc.base.text = doc.base.text.replace(/^(## Article IV) .*$/m, "$1");
  });
  const sent = await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/text");
  await page.getByRole("button", { name: "More about Article IV", exact: true }).click();
  await page.locator(":popover-open").getByRole("button", { name: "Rename this heading" }).click();
  const editor = page.getByRole("region", { name: "Propose a change" });
  await editor.getByLabel(/^New name for Article IV/).fill("Who Belongs");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await page.getByRole("button", { name: "File anyway" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(JSON.stringify(sent[0]!.body)).toContain("## Article IV – Who Belongs");
});

test("on a phone both document names stay inside the screen", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.config.documents[0].title = "Larkspur Court Housing Cooperative Bylaws";
    set.config.documents.push({ ...set.config.documents[0], id: "rules", title: "Larkspur Court Housing Cooperative House Rules" });
    set.documents.push({ ...set.documents[0], id: "rules" });
  });
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc-switch .seg button")).toHaveCount(2);
  for (const label of await page.locator(".doc-switch .seg button").all()) {
    const b = (await label.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(375);
  }
});

test("adopted text only counts no open changes, and its copied link keeps the view", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/birthday-party/text?view=adopted");
  await expect(toc(page)).toBeVisible();
  await expect(toc(page)).not.toContainText(/\d+ open/);
  await page
    .getByRole("button", { name: /^More about/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(page.getByRole("status").getByText("Link copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("view=adopted");
});

test("More downloads the adopted text for Word", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await openMore(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download adopted text (Word)" }).click();
  expect((await download).suggestedFilename()).toBe("bylaws.docx");
});

test("an article's menu adds a section to it", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await page.getByRole("button", { name: /^More about Article I\b/ }).click();
  await page.locator(":popover-open").getByRole("button", { name: "New section in this article" }).click();
  await expect(page.getByRole("dialog", { name: "Propose a change" })).toBeVisible();
});

test("on a phone the Contents button does not lie over the links of Yours, and Contents is in the toolbar", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 500 });
  await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await expect(page.getByRole("group", { name: "Yours" }).getByRole("link").first()).toBeVisible();
  // Scrolls, lets the button's slide finish, and says whether it lies over any of the links.
  const covered = (top: number) =>
    page.evaluate(async (y) => {
      const frame = () => new Promise(requestAnimationFrame);
      const button = document.querySelector(".sel-btn")!;
      window.scrollTo({ top: y, behavior: "instant" });
      await frame();
      await frame();
      await Promise.all(button.getAnimations().map((a) => a.finished));
      if (getComputedStyle(button).visibility === "hidden") return false;
      const b = button.getBoundingClientRect();
      return [...document.querySelectorAll(".above a")].some((a) => {
        const r = a.getBoundingClientRect();
        return r.height > 0 && r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom;
      });
    }, top);
  for (const top of [0, 300, 40, 0]) expect(await covered(top), `scrolled to ${top}`).toBe(false);
  await expect(page.getByRole("button", { name: "Contents", exact: true })).toHaveCount(1); // never two of one name over the lists
  await page.locator(".contents-inline").click();
  await expect(page.getByRole("dialog", { name: "Contents" })).toBeVisible();
});

test("Back after a change of document shows the first again, and the nav's link returns to the one last read", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.config.documents.push({ ...set.config.documents[0], id: "rules", title: "House Rules" });
    set.documents.push({ ...set.documents[0], id: "rules" });
  });
  await page.goto("/#/birthday-party/text");
  const second = page.getByRole("group", { name: "Document" }).getByRole("button", { name: "House Rules" });
  await second.click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(second).toHaveAttribute("aria-pressed", "false");
  await page.goForward();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Proposals" }).click();
  await expect(page.getByRole("searchbox", { name: "Find a proposal" })).toBeVisible();
  await nav.getByRole("link").first().click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
});

test("a heading's menu opens what cites it under the heading, and the note on a change carries the same line", async ({ page }) => {
  await patch(page, (json) => {
    const lines = birthdayParty(json).documents[0].base.text.split("\n");
    const at = lines.findIndex((l: string) => l.startsWith("The charge shall be stated in writing"));
    proposal(json, "2").edits = { bylaws: [[at, at + 1, ["The charge shall be stated in writing."]]] };
  });
  await signIn(page);
  await page.goto("/#/birthday-party/text");
  const more = page.getByRole("button", { name: "More about Sec. 7. Termination of Membership", exact: true });
  await more.click();
  await page.getByRole("button", { name: "Cited in 1 other place", exact: true }).click();
  const list = page.locator(".doc details.cited");
  await expect(list.locator("summary")).toBeFocused();
  await expect(list.getByRole("listitem")).toContainText("Every disciplinary case under Article IV, Section 7;");
  // Following a place keeps the list; asking again goes back to it, and Close hands the keyboard to the "…".
  await list.getByRole("link", { name: "Art. IX §4" }).click();
  await expect(page).toHaveURL(/[?&]line=\d+/);
  await expect(page.locator(".doc .line", { hasText: "Every disciplinary case under Article IV, Section 7;" })).toBeInViewport();
  await expect(list.getByRole("listitem")).toBeVisible();
  await more.click();
  await page.getByRole("button", { name: "Cited in 1 other place", exact: true }).click();
  await expect(list.locator("summary")).toBeFocused();
  // One list at a time.
  await page.getByRole("button", { name: "More about Article II – Purposes", exact: true }).click();
  await page.getByRole("button", { name: "Cited in 1 other place", exact: true }).click();
  await expect(list).toHaveCount(1);
  await more.click();
  await page.getByRole("button", { name: "Cited in 1 other place", exact: true }).click();
  await expect(list).toHaveCount(1);
  await list.getByRole("button", { name: "Close" }).click();
  await expect(list).toHaveCount(0);
  await expect(more).toBeFocused();
  // Nothing cites it: no item.
  await page.getByRole("button", { name: "More about Sec. 5. Term of Membership and Dues", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Cited in/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const note = page.locator(".notes .margin-card", { has: page.locator(".note-head .id", { hasText: "#2" }) }).first();
  await expect(note.locator("details.cited")).toHaveCount(0);
  await note.locator(".note-head").click();
  await note.getByText("Cited in 1 other place", { exact: true }).click();
  await expect(note.locator("details.cited").getByRole("link", { name: "Art. IX §4" })).toBeVisible();
});
