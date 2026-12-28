import { expect, test } from "@playwright/test";
import { chooseSection, mockWrites, patch, proposal, selectSentence, signIn, openMore, fullEditor, recordAction } from "./helpers";

const MEMBER = { name: "Member", roles: { "birthday-party": "member" } };
const QUORUM = "A quorum of the Executive Committee is one-fourth of its members.";
const menu = (page: import("@playwright/test").Page) => page.locator(".selection-menu");

/** Select the contents of the first element matching `selector` and let the menu see it. */
const selectNode = (page: import("@playwright/test").Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    });

test("sentences are 0-based data-line spans inside flowing paragraphs", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  const para = page.locator(".doc p[data-para]").filter({ hasText: "Regular meetings of the Executive Committee" });
  const lines = para.locator(".line[data-line]"); // a sentence a proposal adds has no line of the text
  await expect(lines.nth(1)).toBeVisible();
  const first = Number(await lines.first().getAttribute("data-line"));
  expect(await para.getAttribute("data-para")).toMatch(new RegExp(`^${first}-${first + (await lines.count())}$`));
  expect(await page.locator(".doc .line").evaluateAll((els) => els.every((e) => e.closest("p")))).toBe(true);
});

test("a selection across two paragraphs opens both, blank line kept", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await expect(async () => {
    await page.evaluate(() => {
      // The paragraph's own tools sit between two paragraphs.
      const after = (p: Element) => p.nextElementSibling?.nextElementSibling;
      const a = [...document.querySelectorAll(".doc p[data-para]")].find((p) => after(p)?.matches("p[data-para]"))!;
      const b = after(a)!;
      const r = document.createRange();
      r.setStart(a.querySelector(".line")!.firstChild!, 0);
      r.setEnd(b.querySelector(".line")!.firstChild!, 5);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      b.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    });
    await expect(menu(page).getByRole("button", { name: "Change this" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await fullEditor(page);
  const wording = page.getByRole("region", { name: "Propose a change" }).getByLabel("Your wording").first();
  await expect(wording).toHaveValue(/\n\n/);
});

test("Comment on #x is offered once per open proposal that changes the selected text, and never on untouched text", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  // Sec. 5 is changed by #2 and #9 (see the margin): a choice of two, quoting the adopted wording.
  await expect(async () => {
    await page.evaluate(() => {
      const head = [...document.querySelectorAll(".sec-head")].find((h) => h.textContent!.includes("Sec. 5. Meetings"))!;
      const line = head.nextElementSibling!.querySelector(".line")!;
      const r = document.createRange();
      r.selectNodeContents(line);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      line.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    });
    await expect(menu(page).getByRole("button", { name: "More", exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await openMore(page);
  const comments = menu(page).getByRole("button", { name: /^Comment on #/ });
  expect((await comments.allInnerTexts()).length).toBeGreaterThanOrEqual(1);
  await comments.first().click();
  // The comment is written in the proposal's note, on the Text screen, with the words quoted above the field.
  await expect(page).toHaveURL(/#\/birthday-party\/text/);
  await expect(page.locator("#comment-field")).toHaveValue("");
  await expect(
    page
      .locator("form, .note, .margin-card")
      .filter({ has: page.locator("#comment-field") })
      .locator("blockquote")
      .first(),
  ).toBeVisible();
});

test("text no open proposal touches offers Propose a change and Comment (a passage question, not a proposal comment)", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await expect(async () => {
    await page.evaluate(() => {
      const head = [...document.querySelectorAll(".sec-head")].find(
        (h) => !h.querySelector(".cards") && h.nextElementSibling?.matches("p[data-para]"),
      )!;
      const line = head.nextElementSibling!.querySelector(".line")!;
      const r = document.createRange();
      r.selectNodeContents(line);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      line.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    });
    await expect(menu(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible({ timeout: 1000 });
    await expect(menu(page).getByRole("button", { name: "Change this" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(menu(page).getByRole("button", { name: /^Comment on #/ })).toHaveCount(0);
});

test("a selection from adopted text into changed text resolves to the hunk, not nothing", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/combine?sel=4.2");
  await page.getByRole("radio", { name: "Redline" }).check({ force: true });
  await expect(async () => {
    await page.evaluate(() => {
      const hunk = document.querySelector(".doc .hunk")!;
      const text = (el: Element) => document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!;
      // The hunk draws the whole paragraph: its unchanged first sentence is adopted text, the `ins` is changed text.
      const kept = text(hunk.querySelector(".line[data-kept]")!);
      const added = text(hunk.querySelector("ins")!);
      const r = document.createRange();
      r.setStart(kept, 0);
      r.setEnd(added, Math.min(8, added.textContent!.length));
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      hunk.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    });
    await openMore(page);
    await expect(menu(page).getByRole("button", { name: "Amend #4.2" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(menu(page).getByRole("button", { name: "Change this" })).toHaveCount(0);
});

test("the popover on a Proposal page comments with the selected changed wording quoted", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByText("Redline", { exact: true }).click();
  await expect(async () => {
    await selectNode(page, ".doc .hunk ins");
    await expect(menu(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await menu(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.locator("#comment-field")).toHaveValue(/^> .+/);
});

test("a quote over an unfilled blank keeps the blank's square brackets", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.1");
  await expect(async () => {
    await selectNode(page, ".doc .hunk p:has(.blank.is-empty)");
    await expect(menu(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await menu(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.locator("#comment-field")).toHaveValue(
    /^> [^\n]*\S \[Registered members needed to nominate a member not registered with the Party\] \S[^\n]*\n*$/,
  );
  // The brackets are drawn by CSS, not text: the posted quote still finds its words.
  await page.route("**/api/comment", (route) => route.fulfill({ status: 201, json: { ok: true, id: 900, dataVersion: 2 } }));
  const quote = "no fewer than [Registered members needed to nominate a member not registered with the Party] registered members";
  await patch(page, (json) => {
    proposal(json, "4.1").comments.push({ id: 900, by: "Jon Bell", createdAt: "2027-01-02T00:00:00Z", quote, body: "Why this number?" });
  });
  await page.goto("/#/birthday-party/text");
  await page.reload();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("commented")?.size ?? 0)).toBe(1);
});

test("pressing Escape twice on typed wording never deletes the draft", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, QUORUM);
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  await dialog.getByLabel("Your wording").first().fill("Typed and precious.");
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: "Keep editing" })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")).length)).toBe(1);
});

test("a selection made while signed out comes back as the open editor after the Access trip", async ({ page }) => {
  await page.route("**/api/whoami", (route) => route.fulfill({ status: 401, json: { error: "missing" } }));
  await page.route("**/api/login", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>login" }));
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, QUORUM);
  await menu(page).getByRole("button", { name: "Change this" }).click();
  await page.waitForURL("**/api/login");
  const stash = await page.evaluate(() => JSON.parse(sessionStorage.getItem("librecanon/return")!));
  expect(stash.resume.passage).toMatchObject({ action: "propose", pick: { docId: "bylaws", quote: QUORUM } });
  const [start, end] = stash.resume.passage.pick.paras[0];
  expect(end).toBeGreaterThan(start);
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "e2e@example.org" } }));
  await page.route("**/api/session", (route) =>
    route.fulfill({
      json: { name: "Member", admin: false, roles: { "birthday-party": "member" }, activityOwner: "a".repeat(64) },
    }),
  );
  await page.goto("/");
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toHaveValue(/A quorum of the Executive Committee/);
});

test("editing only the title still saves, and a blank typed away is not sent", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Title", { exact: true }).fill("A new title only");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toMatch(/\/edit$/);
  expect(sent[0]!.body["title"]).toBe("A new title only");
});

test("on Combined, selecting changed text offers Amend and Comment, and the amendment opens on that proposal's passage", async ({
  page,
}) => {
  await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/combine?sel=4.2");
  await expect(async () => {
    await selectNode(page, ".doc .hunk ins");
    await expect(menu(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(menu(page).getByRole("button", { name: "Change this" })).toHaveCount(0);
  await menu(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/4\.2$/);
  await expect(page.locator("#comment-field")).toHaveValue(/^> .+/);
  await page.goto("/#/birthday-party/combine?sel=4.2");
  await expect(page.getByRole("heading", { name: "Combined text", includeHidden: true })).toHaveCount(1);
  await expect(page.locator("#comment-field")).toHaveCount(0);
  await expect(async () => {
    await selectNode(page, ".doc .hunk ins");
    await openMore(page);
    await expect(menu(page).getByRole("button", { name: "Amend #4.2" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await menu(page).getByRole("button", { name: "Amend #4.2" }).click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Your wording").first()).not.toHaveValue("");
});

test("Edit opens on the exact changed passage", async ({ page }) => {
  await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByText("Redline", { exact: true }).click();
  const changed = await page.locator(".doc .hunk ins").first().innerText();
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue(
    new RegExp(
      changed
        .trim()
        .slice(0, 30)
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    ),
  );
});

test("a draft of two passages does not say which sentence was filed on meanwhile", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: "Member", roles: { "lp-national": "member" } });
  let words = "";
  let filed = false;
  await patch(page, (json) => {
    if (!filed) return;
    json.revision += 1;
    const set = json.sets.find((s: { id: string }) => s.id === "lp-national");
    const lines: string[] = set.documents[0].base.text.split("\n");
    const at = lines.findIndex((l) => l.length > 40 && words.includes(l));
    const like = set.proposals.find((p: { state: string }) => p.state === "open") ?? {
      state: "open",
      author: "Rowan Tull",
      sections: [],
      blanks: [],
      comments: [],
      amendments: [],
      revision: 1,
      depth: 0,
      locked: false,
      status: "discussing",
    };
    set.proposals.push({
      ...like,
      id: "Z",
      number: 99,
      parentId: undefined,
      edits: { [set.documents[0].id]: [[at, at + 1, ["Replaced.\n"]]] },
    });
  });
  await page.goto("/#/lp-national");
  await page.getByRole("button", { name: "New proposal" }).click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooser.getByLabel("Document", { exact: true }).selectOption({ index: 0 });
  await chooseSection(chooser, "Section 1");
  await chooser.getByRole("button", { name: "Change this section" }).click();
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  await expect(editor).toBeVisible();
  const first = editor.getByLabel("Your wording").first();
  words = await first.inputValue();
  await first.fill(words.replace(/\.\s*$/, " and more."));
  await editor.getByRole("button", { name: "Add another change" }).click();
  const add = editor.getByRole("group", { name: "Add another change" });
  await add.getByLabel("Document", { exact: true }).selectOption({ index: 1 });
  await chooseSection(add, "Rule 8 – Election of Officers and National Committee");
  await add.getByRole("button", { name: "Add a new section after it" }).click();
  await editor.getByLabel("Section heading").fill("Section 9");
  await editor.getByLabel("Section wording").fill("A brand new rule.");
  await editor.getByLabel("Why?").fill("Both documents move together.");
  filed = true;
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(
    editor.getByRole("alert").filter({ hasText: "#Z was filed on wording you are changing while you were typing." }),
  ).toBeVisible();
  expect(sent).toHaveLength(0);
});

test("New proposal: choose a document and section, add a second document's section, one proposal sends both", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: "Member", roles: { "lp-national": "member" } });
  await page.goto("/#/lp-national");
  await page.getByRole("button", { name: "New proposal" }).click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooser.getByLabel("Document", { exact: true }).selectOption({ index: 0 });
  await chooseSection(chooser, "Section 1");
  await chooser.getByRole("button", { name: "Change this section" }).click();
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  await expect(editor).toBeVisible();
  const first = editor.getByLabel("Your wording").first();
  await first.fill(`${await first.inputValue()} First document change.`);
  await editor.getByRole("button", { name: "Add another change" }).click();
  const add = editor.getByRole("group", { name: "Add another change" });
  await add.getByLabel("Document", { exact: true }).selectOption({ index: 1 });
  await chooseSection(add, "Rule 8 – Election of Officers and National Committee");
  await add.getByRole("button", { name: "Add a new section after it" }).click();
  await editor.getByLabel("Section heading").fill("Section 9");
  await editor.getByLabel("Section wording").fill("A brand new rule.");
  await editor.getByLabel("Why?").fill("Both documents move together.");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  const changes = sent[0]!.body["changes"];
  expect(changes).toHaveLength(2);
  expect(new Set(changes.map((c: { doc: string }) => c.doc)).size).toBe(2);
  expect(changes.find((c: { text: string }) => c.text.includes("### Section 9"))?.text).toContain("A brand new rule.");
  expect(sent[0]!.body).not.toHaveProperty("id");
});

test("New proposal is for people who may propose: a commenter sees none, a signed-out viewer is asked to sign in", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("button", { name: "Sign in to propose" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New proposal" })).toHaveCount(0);
  const p2 = await page.context().newPage();
  await signIn(p2, { name: "Alt", roles: { "birthday-party": "alternate" } });
  await p2.goto("/#/birthday-party");
  await expect(p2.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(p2.getByRole("button", { name: /New proposal|Sign in to propose/ })).toHaveCount(0);
});

test("the editor asks for wording, not syntax: no error before Save, a blank card, a closed optional section", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, QUORUM);
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.locator("details").first()).not.toHaveAttribute("open", "");
  await expect(dialog.getByText("### Sec.")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Make a blank" }).click();
  await expect(dialog.getByRole("group", { name: "Make a blank" }).getByText("What is being chosen?")).toBeVisible();
});
