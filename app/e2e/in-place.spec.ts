import { expect, test, type Page } from "@playwright/test";
import { chooseSection, mockWrites, patch, proposal, selectSentence, signIn, openMore, fullEditor, openFullEditor } from "./helpers";

// Text's Propose a change opens where the passage sat.
const MEMBER = { name: "Member", roles: { "birthday-party": "member" } };
const QUORUM = "A quorum of the Executive Committee is one-fourth of its members.";
const menu = (page: Page) => page.locator(".selection-menu");
const region = (page: Page) => page.getByRole("region", { name: "Propose a change" });
const field = (page: Page) => region(page).getByLabel("Your wording").first();
/** A paragraph of the Text document itself, not of the editor's preview. */
const docPara = (page: Page, para: string) => page.locator(`article.doc[data-doc-id] p[data-para="${para}"]:visible`);
const drafts = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")).length);

/** Open Propose a change on the quorum sentence; returns the hidden paragraph's `data-para`. */
/** `typed`: with a title and a reason, as `fullEditor` fills them; false leaves the editor as it opens. */
async function openOnQuorum(page: Page, typed = true): Promise<string> {
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, QUORUM);
  const para = (await page.locator(".doc p[data-para]").filter({ hasText: QUORUM }).getAttribute("data-para"))!;
  await (typed ? fullEditor : openFullEditor)(page);
  await expect(region(page)).toBeVisible();
  return para;
}

test("Propose a change opens over the passage, focused, with the preview under it", async ({ page }) => {
  await signIn(page, MEMBER);
  const para = await openOnQuorum(page);
  await expect(docPara(page, para)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  const box = (await region(page).boundingBox())!;
  const prev = (await page.locator("article.doc").first().locator(":scope > *").last().boundingBox())!;
  const next = (await page.locator("article.doc").nth(1).locator(":scope > *").first().boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(prev.y + prev.height);
  expect(box.y + box.height).toBeLessThanOrEqual(next.y);
  await field(page).fill((await field(page).inputValue()).replace("one-fourth", "one-half"));
  await expect(region(page).getByRole("region", { name: "Preview of this proposal" }).locator("ins")).toContainText(["half"]);
});

test("Escape with nothing typed closes and focuses the passage", async ({ page }) => {
  await signIn(page, MEMBER);
  const para = await openOnQuorum(page, false);
  await page.keyboard.press("Escape");
  await expect(region(page)).toHaveCount(0);
  await expect(docPara(page, para)).toBeFocused();
});

test("Escape on typed wording asks; Discard focuses the passage and clears the draft", async ({ page }) => {
  await signIn(page, MEMBER);
  const para = await openOnQuorum(page);
  await field(page).fill("Typed wording.");
  await page.keyboard.press("Escape");
  await expect(region(page).getByText("Discard what you typed?")).toBeVisible();
  await expect(region(page).getByRole("button", { name: "Keep editing" })).toBeFocused();
  await region(page).getByRole("button", { name: "Discard wording" }).click();
  await expect(region(page)).toHaveCount(0);
  await expect(docPara(page, para)).toBeFocused();
  expect(await drafts(page)).toBe(0);
});

test("multi-paragraph cut", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  let paras: string[] = [];
  await expect(async () => {
    paras = await page.evaluate(() => {
      const all = [...document.querySelectorAll(".doc p[data-para]")];
      const next = (p: Element) => {
        let n = p.nextElementSibling;
        while (n?.matches(".para-tools")) n = n.nextElementSibling;
        return n;
      };
      const a = all.find((p) => next(p)?.matches("p[data-para]"))!;
      const b = next(a)!;
      const r = document.createRange();
      r.setStart(a.querySelector(".line")!.firstChild!, 0);
      r.setEnd(b.querySelector(".line")!.firstChild!, 5);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      b.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
      return [a.getAttribute("data-para")!, b.getAttribute("data-para")!];
    });
    await expect(menu(page).getByRole("button", { name: "Change this" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  // More than one paragraph is past the card: "Change this" opens the full editor.
  await menu(page).getByRole("button", { name: "Change this" }).click();
  for (const p of paras) await expect(docPara(page, p)).toHaveCount(0);
  await expect(field(page)).toHaveValue(/\n\n/);
  await region(page).getByRole("button", { name: "Cancel" }).click();
  for (const p of paras) await expect(docPara(page, p)).toHaveCount(1);
  await expect(docPara(page, paras[0]!)).toBeFocused();
});

test("no second editor while one is open", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await expect(page.getByRole("button", { name: "New proposal" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Contents", exact: true })).toHaveCount(0);
  await selectSentence(page, "A majority of the registered members signed in at the convention is a quorum.");
  await page.waitForTimeout(300);
  await expect(menu(page).getByRole("button", { name: "Change this" })).toHaveCount(0);
  await region(page)
    .getByRole("region", { name: "Preview of this proposal" })
    .evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    });
  await page.waitForTimeout(300);
  await expect(menu(page)).toHaveCount(0);
});

test("refresh mid-typing keeps the field", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await field(page).fill("Typed while the record refreshes.");
  const read = page.waitForResponse((r) => r.url().includes("snapshot"));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await read;
  await page.waitForTimeout(200);
  await expect(field(page)).toHaveValue("Typed while the record refreshes.");
  await expect(field(page)).toBeFocused();
});

test("the unsent-draft line opens the draft it names, and is not shown behind it (B19)", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  const line = page.getByRole("link", { name: "1 unsent draft" });
  await field(page).fill("Typed and left for later.");
  await expect(line).toHaveCount(0);
  await page.reload();
  await expect(line).toBeVisible();
  await expect(region(page)).toHaveCount(0);
  await line.click();
  // A draft the box on the text can hold comes back there, not in the full editor.
  const box = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await expect(box).toHaveValue("Typed and left for later.");
  await expect(box).toBeFocused();
  await expect(box).toBeInViewport();
  await expect(line).toHaveCount(0);
});

test("opening the unsent-draft link in another tab opens no box in this one", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await field(page).fill("Typed and left for later.");
  await page.reload();
  const line = page.getByRole("link", { name: "1 unsent draft" });
  await line.click({ modifiers: ["ControlOrMeta"] });
  await page.waitForTimeout(300);
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toHaveCount(0);
});

test("a link out asks before dropping typed wording", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await field(page).fill("Typed wording.");
  await region(page).getByLabel("Title").fill("My title");
  const url = page.url();
  const proposals = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Proposals" });
  await proposals.click();
  expect(page.url()).toBe(url);
  await expect(region(page).getByText("Discard what you typed?")).toBeVisible();
  await expect(region(page).getByLabel("Title")).toHaveValue("My title");
  await region(page).getByRole("button", { name: "Discard wording" }).click();
  await proposals.click();
  await expect(page).toHaveURL(/#\/birthday-party(\?|$)/);
});

test("Back can reopen the wording draft after a direct route change", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await field(page).fill("Kept as the draft.");
  await page.goto("/#/birthday-party/proposals");
  await expect(page.getByRole("button", { name: /^All \d+$/ })).toBeVisible();
  await expect(region(page)).toHaveCount(0);
  await page.goBack();
  // "Waiting for you" arrives above the text after the screen does and pushes it down. Selected before then, the menu would close at
  // the scroll event Back still owes (the text moved under it), so select once it stands.
  await expect(page.locator(".above").getByRole("group", { name: "Waiting for you" })).toBeVisible();
  await selectSentence(page, QUORUM);
  await fullEditor(page);
  await expect(field(page)).toHaveValue("Kept as the draft.");
});

// 4.2 changes bylaws lines 245–248; ADOPTED is line 245 as adopted.
const ADOPTED =
  "Every registered member who signs in at the convention may vote on nominations for offices whose districts include the member's home address.";
for (const [label, state] of [
  ["considering", { locked: true }],
  ["decided", { locked: true, status: "recommended" }],
] as const) {
  test(`${label} wording is never edited directly; selecting it offers Amend`, async ({ page }) => {
    await patch(page, (json) => Object.assign(proposal(json, "4.2"), state));
    const sent = await mockWrites(page);
    await signIn(page, MEMBER);
    await page.goto("/#/birthday-party/p/4.2");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit", exact: true, includeHidden: true })).toHaveCount(0);
    await page.getByText("Redline", { exact: true }).click();
    await expect(async () => {
      await page
        .locator(".doc .hunk ins")
        .first()
        .evaluate((el) => {
          const r = document.createRange();
          r.selectNodeContents(el);
          getSelection()!.removeAllRanges();
          getSelection()!.addRange(r);
          el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
        });
      await openMore(page);
      await expect(menu(page).getByRole("button", { name: "Amend #4.2" })).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(menu(page).getByRole("button", { name: "Amend #4.2" })).toHaveAccessibleDescription(
      "File your own change to this proposal. The committee decides, not the author.",
    );
    await expect(menu(page).getByRole("button", { name: "Change this" })).toHaveCount(0);
    await menu(page).getByRole("button", { name: "Amend #4.2" }).click();
    await expect(page.getByRole("dialog", { name: "Amend #4.2" })).toBeVisible();
    await expect(region(page)).toHaveCount(0);

    // "Adopted text only": the sentence selected here is redrawn with its proposed changes in the default view.
    await page.goto("/#/birthday-party/text?view=adopted");
    await selectSentence(page, ADOPTED);
    await fullEditor(page);
    await field(page).fill(ADOPTED.replace("Every registered", "Each registered"));
    await region(page).getByRole("button", { name: "Propose" }).click();
    await expect.poll(() => sent.filter((s) => s.path === "/api/propose").length).toBe(1);
    expect(sent.find((s) => s.path === "/api/propose")!.body.parent).toBeUndefined();
  });
}

test.describe("390 px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("in place, no sideways scroll, footer reachable and uncovered", async ({ page }) => {
    await signIn(page, MEMBER);
    await openOnQuorum(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const propose = region(page).getByRole("button", { name: "Propose", exact: true });
    await propose.scrollIntoViewIfNeeded();
    const box = (await propose.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(
      await propose.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
      }),
    ).toBe(true);
  });
});

/** Paste into a field as a browser would: a cancelable paste event carrying both clipboard flavours. */
const pasteInto = (page: Page, html: string, plain: string) =>
  field(page).evaluate(
    (el: HTMLTextAreaElement, [h, t]) => {
      el.focus();
      el.select();
      const data = new DataTransfer();
      data.setData("text/html", h!);
      data.setData("text/plain", t!);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    },
    [html, plain],
  );

test("paste is plain text, keeps paragraphs and literal brackets", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await pasteInto(page, "<p><b>Members</b> shall</p><p>vote [Zebra clause].</p>", "Members shall\r\nvote [Zebra clause].");
  await expect(field(page)).toHaveValue("Members shall\n\nvote [Zebra clause].");
  await expect(region(page).locator("b, strong")).toHaveCount(0);
  await expect(region(page).locator("p.help").filter({ hasText: "Pasted as plain text. Check the paragraph breaks." })).toBeVisible();
  await expect(region(page).getByRole("status").filter({ hasText: "Pasted as plain text. Check the paragraph breaks." })).toHaveCount(1);
  // The redline interleaves struck and inserted words: the inserted ones carry the brackets intact.
  await expect
    .poll(async () =>
      (await region(page).getByRole("region", { name: "Preview of this proposal" }).locator("ins").allTextContents()).join(" "),
    )
    .toMatch(/\[Zebra\s+clause\]/);
  await field(page).press("End");
  await field(page).pressSequentially("x");
  await expect(region(page).getByText("Pasted as plain text. Check the paragraph breaks.")).toHaveCount(0); // the note and its announcement
});

test("pasted double brackets are named on Save, single brackets go through", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await pasteInto(page, "", "Dues are [[insert amount]] a year.");
  await region(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(
    region(page).getByRole("link", { name: "“[[insert amount]]” reads as a blank. Use Make a blank, or write it with single brackets." }),
  ).toBeVisible();
  await expect(field(page)).toBeFocused();
  expect(sent.filter((s) => s.path === "/api/propose")).toHaveLength(0);
  await pasteInto(page, "", "Dues are [insert amount] a year.");
  await region(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.filter((s) => s.path === "/api/propose").length).toBe(1);
  expect(sent.find((s) => s.path === "/api/propose")!.body.changes[0].text).toContain("[insert amount]");
});

test("a cut across a heading hides every block it covers; Cancel restores them and focuses the first", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  let ids = { first: "", heading: "", last: "" };
  await expect(async () => {
    ids = await page.evaluate(() => {
      // The paragraph next to it, past the rows that are no part of the text.
      const beside = (el: Element, way: "previousElementSibling" | "nextElementSibling") => {
        let at = el[way];
        while (at && !at.matches("p[data-para], .sec-head")) at = at[way];
        return at?.matches("p[data-para]") ? at : null;
      };
      const head = [...document.querySelectorAll("article.doc > .sec-head")].find(
        (h) => beside(h, "previousElementSibling") && beside(h, "nextElementSibling"),
      )!;
      const a = beside(head, "previousElementSibling")!,
        b = beside(head, "nextElementSibling")!;
      const r = document.createRange();
      r.setStart(a.querySelector(".line")!.firstChild!, 0);
      r.setEnd(b.querySelector(".line")!.firstChild!, 5);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      b.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
      return { first: a.getAttribute("data-para")!, heading: head.querySelector("h2, h3")!.id, last: b.getAttribute("data-para")! };
    });
    await expect(menu(page).getByRole("button", { name: "Change this" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await menu(page).getByRole("button", { name: "Change this" }).click();
  await expect(page.getByRole("region", { name: "Propose a change" })).toBeVisible();
  await expect(docPara(page, ids.first)).toHaveCount(0);
  await expect(page.locator(`article.doc[data-doc-id] #${ids.heading}`)).toHaveCount(0);
  await expect(docPara(page, ids.last)).toHaveCount(0);
  await page.getByRole("region", { name: "Propose a change" }).getByRole("button", { name: "Cancel" }).click();
  await expect(docPara(page, ids.first)).toBeFocused();
  await expect(page.locator(`article.doc[data-doc-id] #${ids.heading}`)).toHaveCount(1);
  await expect(docPara(page, ids.last)).toHaveCount(1);
});

test("paste into a field made read-only by the open blank card changes nothing", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await field(page).fill("Dues are ten dollars.");
  await region(page).getByRole("button", { name: "Make a blank" }).click();
  await expect(field(page)).toHaveJSProperty("readOnly", true);
  await pasteInto(page, "", "Pasted over.");
  await expect(field(page)).toHaveValue("Dues are ten dollars.");
});

test("Escape in a picker opened from the in-place editor closes only the picker", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await field(page).fill("Typed wording.");
  await region(page).getByRole("button", { name: "Add another change" }).click();
  const section = region(page).getByRole("button", { name: /^Section/ });
  await section.press("Enter");
  const picker = page.getByRole("dialog", { name: "Section", exact: true });
  await expect(picker).toBeVisible();
  const search = picker.getByRole("searchbox", { name: "Find a section" });
  await search.fill("Sec");
  await search.press("ArrowDown");
  await expect(picker.locator(".results button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(region(page)).toBeVisible();
  await expect(region(page).getByText("Discard what you typed?")).toHaveCount(0);
});

test("Skip to content and a new-tab click are not ways out", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await field(page).fill("Typed wording.");
  await page.getByRole("link", { name: "Skip to content" }).focus();
  await page.keyboard.press("Enter");
  await expect(region(page).getByText("Discard what you typed?")).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Proposals" })
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(region(page).getByText("Discard what you typed?")).toHaveCount(0);
});

test("a document switch while editing in place closes it without flashing a sheet, and keeps the draft", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "lp-national": "member" } });
  // "Adopted text only": the sentence selected here is redrawn with its proposed changes in the default view.
  await page.goto("/#/lp-national/text/bylaws?view=adopted");
  await selectSentence(page, "The convention special rules of order may authorize specified forms of preferential voting.");
  await fullEditor(page);
  await field(page).fill("Typed before switching.");
  await page.evaluate(() => {
    (window as any).sawSheet = false;
    new MutationObserver(() => {
      if (document.querySelector("dialog section.editor")) (window as any).sawSheet = true;
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await page.goto("/#/lp-national/text/special-rules");
  await expect(region(page)).toHaveCount(0);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as any).sawSheet)).toBe(false);
  expect(await drafts(page)).toBe(1);
});

test("print mid-edit restores adopted text once", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOnQuorum(page);
  await field(page).fill("Private draft.");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("p:visible").filter({ hasText: QUORUM })).toHaveCount(1);
  await expect(field(page)).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await expect(field(page)).toHaveValue("Private draft.");
});

test("Back keeps metadata and Forward still works", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await page.getByRole("navigation", { name: "Main" }).locator('a[href^="#/birthday-party/text"]').click();
  await selectSentence(page, QUORUM);
  await fullEditor(page);
  const url = page.url();
  await field(page).fill("Typed wording.");
  await region(page).getByLabel("Title").fill("My title");
  await region(page).getByLabel("Why?").fill("My reason");
  await page.goBack();
  const keep = region(page).getByRole("button", { name: "Keep editing" });
  await expect(keep).toBeFocused();
  await expect(page).toHaveURL(url);
  await keep.click();
  await expect(region(page).getByLabel("Title")).toHaveValue("My title");
  await expect(region(page).getByLabel("Why?")).toHaveValue("My reason");
  await expect(field(page)).toHaveValue("Typed wording.");
  await page.goBack();
  await expect(keep).toBeFocused();
  await expect(page).toHaveURL(url);
  await region(page).getByRole("button", { name: "Discard wording" }).click();
  await page.goBack();
  await expect(page).toHaveURL(/#\/birthday-party(\?|$)/);
  await page.goForward();
  await expect(page).toHaveURL(url);
});

for (const label of ["Title", "Why?"]) {
  test(`metadata alone guards Back and Forward for ${label}`, async ({ page }) => {
    await signIn(page, MEMBER);
    await page.goto("/#/birthday-party");
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.locator('a[href^="#/birthday-party/text"]').click();
    await expect(page.locator("article.doc").first()).toBeVisible();
    const url = page.url();
    await nav.getByRole("link", { name: "Proposals" }).click();
    await expect(page).toHaveURL(/#\/birthday-party(\?|$)/);
    await page.goBack();
    await expect(page).toHaveURL(url);
    await selectSentence(page, QUORUM);
    await fullEditor(page);
    const input = region(page).getByLabel(label);
    await input.fill("Keep this");
    for (const delta of [-1, 1]) {
      await page.evaluate((step) => history.go(step), delta);
      const keep = region(page).getByRole("button", { name: "Keep editing" });
      await expect(keep).toBeFocused();
      await expect(page).toHaveURL(url);
      await keep.click();
      await expect(input).toHaveValue("Keep this");
    }
  });
}

test("the full editor's Propose says first that someone filed on this sentence meanwhile", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  let filed = false;
  await patch(page, (json) => {
    if (!filed) return;
    json.revision += 1;
    const set = json.sets.find((s: { id: string }) => s.id === "birthday-party");
    const at = set.documents[0].base.text.split("\n").indexOf(QUORUM);
    set.proposals.push({
      ...proposal(json, "1"),
      id: "Z",
      number: 99,
      edits: { bylaws: [[at, at + 1, ["A quorum is a majority.\n"]]] },
    });
  });
  await openOnQuorum(page);
  await field(page).fill((await field(page).inputValue()).replace("one-fourth", "one-half"));
  filed = true;
  await region(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(region(page).getByRole("alert").filter({ hasText: "#Z was filed on this sentence" })).toBeVisible();
  await expect(region(page).getByRole("link", { name: "Read #Z" })).toHaveAttribute("href", "#/birthday-party/p/Z");
  expect(sent).toHaveLength(0);
  await region(page).getByRole("button", { name: "Propose anyway" }).click();
  await expect.poll(() => sent.map((s) => s.path)).toEqual(["/api/propose"]);
});

test("Propose held because the text changed meanwhile says so beside the button", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  let changed = false;
  await patch(page, (json) => {
    if (!changed) return;
    json.revision += 1;
    const set = json.sets.find((s: { id: string }) => s.id === "birthday-party");
    set.documents[0].base.text = set.documents[0].base.text.replace(QUORUM, "A quorum is a majority.");
    set.documents[0].base.sha = "moved";
  });
  await openOnQuorum(page);
  await field(page).fill((await field(page).inputValue()).replace("one-fourth", "one-half"));
  changed = true;
  await region(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The adopted text changed while you were typing." })).toBeInViewport();
  expect(sent).toHaveLength(0);
});

test("reading what was filed meanwhile asks nothing and keeps the typed wording", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  let filed = false;
  await patch(page, (json) => {
    if (!filed) return;
    json.revision += 1;
    const set = json.sets.find((s: { id: string }) => s.id === "birthday-party");
    const at = set.documents[0].base.text.split("\n").indexOf(QUORUM);
    set.proposals.push({
      ...proposal(json, "1"),
      id: "Z",
      number: 99,
      edits: { bylaws: [[at, at + 1, ["A quorum is a majority.\n"]]] },
    });
  });
  await openOnQuorum(page);
  await field(page).fill((await field(page).inputValue()).replace("one-fourth", "one-half"));
  filed = true;
  await region(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(region(page).getByRole("alert").filter({ hasText: "#Z was filed on this sentence" })).toBeVisible();
  await expect(region(page).getByRole("link", { name: "Read #Z" })).toHaveAttribute("href", "#/birthday-party/p/Z");
  await region(page).getByRole("link", { name: "Read #Z" }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/Z$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/birthday-party\/text/);
  // The draft is stored: the link to it still opens the typed words in their paragraph.
  await page.reload();
  await page.getByRole("link", { name: "1 unsent draft" }).click();
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toHaveValue(/one-half/);
});

/** The quorum sentence and another section typed on as one change; leaves the page with both stored. */
async function typeOnTwo(page: Page) {
  await openOnQuorum(page);
  await field(page).fill("Typed on the quorum.");
  await region(page).getByRole("button", { name: "Add another change" }).click();
  await chooseSection(region(page), "Sec. 7. Secretary");
  await region(page).getByRole("button", { name: "Change this section" }).click();
  const added = region(page)
    .getByLabel(/^Your wording/)
    .filter({ visible: true });
  await expect(added).toHaveCount(2);
  await expect(page.locator("textarea:focus")).toHaveValue(/^The Secretary keeps/);
  await page.locator("textarea:focus").fill("Typed on the Secretary.");
}

test("the passages of one change come back together after a reload, whichever is opened", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  await typeOnTwo(page);
  for (const again of ["link", "sentence"]) {
    await page.reload();
    if (again === "link") await page.getByRole("link", { name: "2 unsent drafts" }).click();
    else {
      await selectSentence(page, QUORUM);
      await openFullEditor(page);
    }
    const boxes = region(page).getByLabel(/^Your wording/);
    await expect(boxes).toHaveCount(2);
    // The box that was asked for has the keyboard, not the first in the document.
    await expect(page.locator("textarea:focus")).toHaveValue(again === "link" ? "Typed on the Secretary." : "Typed on the quorum.");
    await expect(region(page).getByLabel("Title")).toHaveValue("Filed from the text");
  }
  await region(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.filter((s) => s.path === "/api/propose").length).toBe(1);
  const text = sent.find((s) => s.path === "/api/propose")!.body["changes"][0].text as string;
  expect(text).toContain("Typed on the quorum.");
  expect(text).toContain("Typed on the Secretary.");
  await expect.poll(() => drafts(page)).toBe(0);
});

test("a second tab opened on a passage added to a change here is read-only", async ({ page, context }) => {
  await signIn(page, MEMBER);
  await typeOnTwo(page);
  const stored = () =>
    page.evaluate(() =>
      Object.entries(localStorage)
        .filter(([k]) => k.startsWith("librecanon/draft/"))
        .sort(),
    );
  const before = await stored();
  const other = await context.newPage();
  await signIn(other, MEMBER);
  await other.goto("/#/birthday-party/text");
  await other.getByRole("link", { name: "2 unsent drafts" }).click();
  await expect(
    region(other)
      .getByText(/another tab/)
      .first(),
  ).toBeVisible();
  await expect(region(page).getByText(/another tab/)).toHaveCount(0);
  // Opening it wrote nothing: title and reasons stay where the first tab keeps them.
  expect(await stored()).toEqual(before);
});
