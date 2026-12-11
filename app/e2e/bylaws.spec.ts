import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { patch, proposal, signIn, selectSentence, fileNow } from "./helpers";

const toc = (page: Page) => page.getByRole("navigation", { name: "Contents" });
const editor = (page: Page) => page.locator("section[aria-label='Proposal editor']");
const secHead = (page: Page, name: string) => page.locator(".sec-head", { has: page.getByRole("heading", { name, exact: true }) });
/** The ids of a section's margin cards, in order. */
const cardIds = (page: Page, name: string) => secHead(page, name).locator(".margin-card .head .id");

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
  await secHead(page, "Article XI – Nominating Conventions")
    .getByRole("button", { name: /^\+\d+ more/ })
    .click();
  await expect(page.locator('a[href="#/birthday-party/p/4.2"]').first()).toBeVisible();
});

test("head: context label, one title, the status line, no switch for one document", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByText("18 proposals awaiting decision change this document. Some of them change the same text.")).toBeVisible();
  await expect(page.getByRole("group", { name: "Document" })).toHaveCount(0);
  await expect(page.getByLabel("Document")).toHaveCount(0);
});

test("the body skips the front matter and the title line", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc")).toContainText("Article I – Name");
  await expect(page.locator(".doc")).not.toContainText("adopted: 2025-04-12");
  await expect(page.getByText("Adopted 2025-04-12 (Annual Convention, Port Hamlet)", { exact: true })).toBeVisible();
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download (Markdown)" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("bylaws.md");
  expect(readFileSync((await file.path())!, "utf8")).toMatch(/^---\n[\s\S]*adopted: 2025-04-12[\s\S]*\n# /);
  await expect(page.getByText("The Birthday Party Bylaws", { exact: true })).toHaveCount(1);
});

test("printing adopted text identifies the edition and leaves out editing controls", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  const newProposal = page.getByRole("button", { name: "New proposal", exact: true });
  const selectHint = page.getByText(/Select text to comment or suggest wording\./);
  const edition = page.getByText(/^Edition [a-f0-9]{12} · Printed \d{1,2} [A-Za-z]+ \d{4}$/);
  await expect(newProposal).toBeVisible();
  await expect(selectHint).toBeVisible();
  await expect(edition).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(edition).toBeVisible();
  await expect(selectHint).toBeHidden();
  await expect(newProposal).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await page.getByRole("button", { name: "Suggest wording" }).click();
  await fileNow(page);
  await expect(editor(page)).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(edition).toBeVisible();
  await expect(editor(page)).toBeHidden();
  await expect(
    page.locator(".doc.print-only").getByText("A quorum of the Executive Committee is one-fourth of its members."),
  ).toBeVisible();
});

test("the margin holds a card for each open proposal touching a section", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  const links = cardIds(page, "Sec. 5. Meetings");
  await expect(links).toHaveText(["#2", "#7", "#9"]);
  await expect(links.nth(1)).toHaveAttribute("href", "#/birthday-party/p/7");
  await expect(secHead(page, "Sec. 5. Meetings").locator('.margin-card[data-proposal-id="7"] a.title')).toHaveText(
    /meeting notices to every sustaining and emeritus member/i,
  );
  await expect(secHead(page, "Article I – Name").locator(".margin-card")).toHaveCount(0);
  await page.goto("/#/lp-national/text/special-rules");
  await expect(cardIds(page, "Section 2")).toHaveText(["#4", "#8"]);
  await expect(cardIds(page, "Section 3")).toHaveText(["#10", "#11"]);
  await expect(cardIds(page, "Section 4")).toHaveText(["#8", "#9"]);
});

test("a section with more than three cards folds the rest under a +N more button", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  const head = secHead(page, "Article XI – Nominating Conventions");
  await expect(head.locator(".margin-card")).toHaveCount(3);
  const more = head.getByRole("button", { name: /^\+\d+ more in this (article|section)$/ });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(head.locator(".margin-card").nth(3)).toBeVisible();
  await expect(head.getByRole("button", { name: "Show fewer" })).toHaveAttribute("aria-expanded", "true");
});

test("closed proposals leave the margin and the count", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "7"), { state: "withdrawn" });
  });
  await page.goto("/#/birthday-party/text");
  await expect(cardIds(page, "Sec. 5. Meetings")).toHaveText(["#2", "#9"]);
  await expect(page.getByText(/^17 proposals awaiting decision change this document\./)).toBeVisible();
});

test("the status line leaves out decided items and counts an amendment as the list does", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "7"), { parentId: "2", status: "pending" });
    Object.assign(proposal(json, "9"), { status: "recommended", locked: true });
  });
  await page.goto("/#/birthday-party/text");
  await expect(page.getByText(/^17 proposals and amendments awaiting decision change this document\./)).toBeVisible();
  await expect(cardIds(page, "Sec. 5. Meetings")).toHaveText(["#2"]);
  await expect(secHead(page, "Sec. 5. Meetings").locator(".margin-card")).toContainText("Amended by #7");
});

test("highlight to edit: Propose a change opens the editor on the selected line", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await page.getByRole("button", { name: "Suggest wording" }).click();
  await fileNow(page);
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
    r.setStart(a.firstChild!, 0);
    r.setEnd(b.firstChild!, b.textContent!.length);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    b.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
  });
  await page.getByRole("button", { name: "Suggest wording" }).click();
  await fileNow(page);
  await expect(editor(page).getByLabel("Your wording")).toHaveValue(/of the Executive Committee\. A quorum of the Executive Committee/);
});

test("selection does not offer a comment without a proposal", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  const menu = page.locator(".selection-menu");
  await expect(menu.getByRole("button", { name: "Sign in to suggest wording" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Comment", exact: true })).toHaveCount(0);
});

test("the editor opens on the document shown, with its saved draft", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "lp-national": "member" } });
  await page.goto("/#/lp-national/text/special-rules");
  await expect(page.getByRole("heading", { level: 1, name: "Convention Special Rules of Order" })).toBeVisible();
  const rule = "Nominations for Party officers shall be from the floor.";
  await selectSentence(page, rule);
  await page.getByRole("button", { name: "Suggest wording" }).click();
  await fileNow(page);
  await editor(page).getByLabel("Your wording").fill("A saved draft of Rule 8.");
  await page.keyboard.press("Escape");
  await page.reload();
  await selectSentence(page, rule);
  await page.getByRole("button", { name: "Suggest wording" }).click();
  await fileNow(page);
  await expect(editor(page).getByLabel("Your wording")).toHaveValue("A saved draft of Rule 8.");
});

test("document switch: a segmented control for two documents", async ({ page }) => {
  await page.goto("/#/lp-national/text");
  const sw = page.getByRole("group", { name: "Document" });
  await expect(page.getByRole("heading", { level: 1, name: "Libertarian Party Bylaws" })).toBeVisible();
  await expect(sw.getByRole("radio", { name: "Libertarian Party Bylaws" })).toBeChecked();
  await expect(page.getByText("2 of the 6 proposals awaiting decision change this document. They combine cleanly.")).toBeVisible();
  await sw.getByText("Convention Special Rules of Order", { exact: true }).click();
  await expect(page).toHaveURL(/#\/lp-national\/text\/special-rules$/);
  await expect(page.getByRole("heading", { level: 1, name: "Convention Special Rules of Order" })).toBeVisible();
  await expect(sw.getByRole("radio", { name: "Convention Special Rules of Order" })).toBeChecked();
  await expect(page.getByText("6 proposals awaiting decision change this document. Some of them change the same text.")).toBeVisible();
  await expect(toc(page).getByRole("button", { name: "Rule 8 – Election of Officers and National Committee" })).toBeVisible();
});

test("document switch: an unknown document shows the first", async ({ page }) => {
  await page.goto("/#/lp-national/text/nope");
  await expect(page.getByRole("heading", { level: 1, name: "Libertarian Party Bylaws" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Libertarian Party Bylaws" })).toBeChecked();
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
  await expect(toc(page).getByRole("button", { name: "Sec. 5. Meetings", exact: true })).toBeHidden();
  const entry = toc(page).getByRole("button", { name: "Article VII – Executive Committee", exact: true });
  await entry.click();
  const h = page.getByRole("heading", { level: 2, name: "Article VII – Executive Committee", exact: true });
  await expect(h).toBeFocused();
  await expect
    .poll(() =>
      h.evaluate((el) =>
        Math.abs(el.getBoundingClientRect().top - parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)),
      ),
    )
    .toBeLessThanOrEqual(1);
  await expect(entry).toHaveAttribute("aria-current", "location");
  await expect(toc(page).getByRole("button", { name: "Sec. 5. Meetings", exact: true })).toBeVisible();
});

test("contents: scrolling marks the section you are reading", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await page
    .getByRole("heading", { level: 3, name: "Sec. 5. Meetings", exact: true })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(toc(page).getByRole("button", { name: "Sec. 5. Meetings", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(toc(page).getByRole("button", { name: "Article VII – Executive Committee", exact: true })).not.toHaveAttribute(
    "aria-current",
    "location",
  );
  await expect(toc(page).getByRole("button", { name: "Sec. 9. Assistant Treasurer", exact: true })).toBeHidden();
});

test("contents: the current article's details are open, another opens by hand and stays open, a section is one click", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await page
    .getByRole("heading", { level: 3, name: "Sec. 5. Meetings", exact: true })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  const art7 = toc(page)
    .locator("li", { has: page.getByRole("button", { name: "Article VII – Executive Committee", exact: true }) })
    .locator("details")
    .first();
  await expect(art7).toHaveAttribute("open", "");
  const other = toc(page)
    .locator("details")
    .filter({ hasNot: page.getByRole("button", { name: "Sec. 5. Meetings", exact: true }) })
    .first();
  await other.locator("summary").click();
  await expect(other).toHaveAttribute("open", "");
  await page.evaluate(() => window.scrollBy(0, 10));
  await expect(other).toHaveAttribute("open", "");
  const section = art7.getByRole("button", { name: "Sec. 5. Meetings", exact: true });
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
    const entry = toc(page).getByRole("button", { name: "Article XV – Alliance Delegates", exact: true });
    await expect(entry).toHaveAttribute("aria-current", "location");
    await expect(entry).toBeInViewport({ ratio: 1 });
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("contents: an entry near the end stays marked after the jump", async ({ page }) => {
    await page.goto("/#/birthday-party/text");
    const entry = toc(page).getByRole("button", { name: "Article XIX – Parliamentary Authority", exact: true });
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
    await expect(toc(page)).toBeHidden();
    await page.getByRole("button", { name: "Contents", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: "Contents" });
    await dlg.getByRole("button", { name: "Article XI – Nominating Conventions", exact: true }).click();
    await expect(dlg).toBeHidden();
    const h = page.getByRole("heading", { level: 2, name: "Article XI – Nominating Conventions", exact: true });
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
  const menu = page.getByRole("button", { name: "Suggest wording" });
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
    range.setStart(el.firstChild!, 0);
    range.setEnd(el.firstChild!, 9);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    el.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", shiftKey: true, bubbles: true }));
  });
  const menu = page.getByRole("button", { name: "Suggest wording" });
  await expect(menu).toBeVisible();
  await expect(menu).not.toBeFocused();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    if (await menu.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(menu).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Suggest wording" }).getByLabel("Your wording")).toHaveValue(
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
  await expect(page.getByRole("button", { name: "Suggest wording" })).toBeHidden();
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
  await page.getByRole("button", { name: "Suggest wording" }).click();
  await fileNow(page);
  await expect(page.getByRole("region", { name: "Propose a change" })).toHaveCount(1);
});
