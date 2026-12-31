import { expect, test, type Locator } from "@playwright/test";
import { createHash } from "node:crypto";
import {
  chooseSection,
  failSnapshot,
  birthdayParty,
  mockWrites,
  patch,
  proposal,
  signIn,
  selectSentence,
  fullEditor,
  openFullEditor,
  voteOpenOn,
  railAction,
  recordAction,
  pressEnterMid,
} from "./helpers";

/** The seeded proposals were written by this name, so signing in as them makes the person their author. */
const AUTHOR = "Wren Ashby";
const CHAIR = { name: AUTHOR, roles: { "birthday-party": "chair" } };
const MEMBER = { name: "Member", roles: { "birthday-party": "member" } };

test("a changed adopted passage blocks saving and keeps the draft", async ({ page }) => {
  const original = "A quorum of the Executive Committee is one-fourth of its members.";
  const draft = original.replace("one-fourth", "one-sixth");
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  let changed = false;
  await patch(page, (snapshot) => {
    if (!changed) return;
    snapshot.revision++;
    const { base } = birthdayParty(snapshot).documents[0];
    base.sha = "f".repeat(64);
    base.text = base.text.replace(original, original.replace("one-fourth", "one-fifth"));
  });
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, original);
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  const wording = dialog.getByLabel("Your wording").first();
  await wording.fill(draft);
  const save = dialog.getByRole("button", { name: "Propose", exact: true });
  await expect(save).toBeEnabled();

  changed = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(dialog.getByRole("alert")).toContainText("The adopted text changed while you were typing.");
  await expect(save).toBeDisabled();
  await expect(wording).toHaveValue(draft);
  expect(sent).toHaveLength(0);
});

test("amend and save", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await expect(dialog).toBeVisible();
  const editor = dialog.locator("section[aria-label='Proposal editor']");
  const para = editor.getByLabel("Your wording").first();
  await para.fill(`${await para.inputValue()}\nAdditional sentence for e2e.`);
  await expect(dialog.getByText("Additional sentence for e2e.")).toBeVisible();
  // The preview names the unsaved change once, and the line above it keeps the space before its dot.
  const note = dialog.getByRole("region", { name: "Preview of this proposal" }).locator(".note").first();
  await expect(note).toHaveText("Draft");
  await dialog.getByLabel("Why?").fill("Because the committee asked.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toBe("/api/propose");
  expect(sent[0]!.body).toMatchObject({
    set: "birthday-party",
    parent: 9,
    sections: [{ heading: "Justification", text: "Because the committee asked." }],
  });
  const [change] = sent[0]!.body["changes"];
  expect(change.doc).toBe("bylaws");
  expect(change.baseSha).toMatch(/^[0-9a-f]{64}$/);
  expect(change.text).toContain("Additional sentence for e2e.");
  // The Worker allocated the id; the page goes to the new proposal.
  await expect(page).toHaveURL(/#\/birthday-party\/p\/A$/);
  // No branch, id or file path: the Worker allocates the id and owns the record.
  expect(Object.keys(sent[0]!.body).sort()).toEqual(["changes", "expectedVisibility", "parent", "sections", "set", "title"]);
});

test("filing from the card's full editor asks for a title, and once for a missing reason", async ({ page }) => {
  const writes = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await page.locator(".selection-menu").getByRole("button", { name: "Change this" }).click();
  await page.getByRole("button", { name: "Open in the full editor" }).click();
  const dialog = page.getByRole("region", { name: "Propose a change" });
  await expect(dialog.getByRole("textbox", { name: "Why?" })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const wording = dialog.getByLabel(/^Your wording/).first();
  await wording.fill((await wording.inputValue()).replace("one-fourth", "one-third"));
  await dialog.getByLabel("Title").fill("One-third quorum");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("No reasons given yet.");
  expect(writes).toHaveLength(0);
  await dialog.getByRole("button", { name: "Add reasons" }).click();
  await expect(dialog.getByRole("textbox", { name: "Why?" })).toBeFocused();
  await dialog.getByRole("textbox", { name: "Why?" }).fill("Fixes a typo.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]?.body["sections"]).toEqual([{ heading: "Justification", text: "Fixes a typo." }]);
});

test("the Title box follows the wording until the person types their own", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await page.locator(".selection-menu").getByRole("button", { name: "Change this" }).click();
  await page.getByRole("button", { name: "Open in the full editor" }).click();
  const dialog = page.getByRole("region", { name: "Propose a change" });
  const wording = dialog.getByLabel(/^Your wording/).first();
  const title = dialog.getByLabel("Title");
  const original = await wording.inputValue();
  await wording.fill(original.replace("one-fourth", "one-third"));
  await expect(title).toHaveValue(/“one-fourth” to “one-third”$/);
  await wording.fill(original.replace("one-fourth", "one-half"));
  await expect(title).toHaveValue(/“one-fourth” to “one-half”$/);
  await title.fill("My quorum");
  await wording.fill(original.replace("one-fourth", "one-fifth"));
  await expect(title).toHaveValue("My quorum");
});

test("the phone's Edit sheet has the Title box", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  // A phone's actions are in the bottom bar, not the sidebar.
  await page.locator(".action-bar").getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const title = page.getByRole("dialog", { name: "Edit #4.2" }).getByLabel("Title");
  await title.scrollIntoViewIfNeeded();
  await expect(title).toBeInViewport();
  const preview = page.getByRole("dialog", { name: "Edit #4.2" }).getByText("Preview of this proposal");
  expect((await title.boundingBox())!.y).toBeLessThan((await preview.boundingBox())!.y);
});

for (const dismissal of ["Close", "Cancel", "Escape"]) {
  test(`${dismissal} closes editor and allows reopening`, async ({ page }) => {
    await mockWrites(page);
    await signIn(page, CHAIR);
    await page.goto("/#/birthday-party/p/4.2");
    const opener = await railAction(page, "Amend");
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
    await expect(dialog).toBeVisible();
    if (dismissal === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: dismissal, exact: true }).click();
    await expect(dialog).toBeHidden();
    // Amend is in the author's More menu, which closed when it was pressed.
    await expect(page.getByRole("button", { name: "More actions" })).toBeFocused();
    await recordAction(page, "Amend");
    await expect(dialog).toBeVisible();
  });
}

test("failed amendment preserves draft and displays error", async ({ page }) => {
  await mockWrites(page, [{ path: "/api/propose", status: 409, json: { error: "stale-base" } }]);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Draft wording that must survive failure.");
  await dialog.getByLabel("Title").fill("Draft title");
  await dialog.getByLabel("Why?").fill("Kept too.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toContainText("text this was written on has changed");
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("Draft wording that must survive failure.");
  await expect(dialog.getByLabel("Title")).toHaveValue("Draft title");
  await expect(dialog.getByLabel("Why?")).toHaveValue("Kept too.");
});

test("a stale edit says someone changed it and retains the draft, including after a reload", async ({ page }) => {
  await mockWrites(page, [{ path: /\/edit$/, status: 409, json: { error: "stale-revision" } }]);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("My retained draft.");
  await dialog.getByLabel("Why?").fill("Why.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Someone changed this since you opened it");
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("My retained draft.");
  await page.reload();
  await recordAction(page, "Edit");
  await expect(page.getByRole("dialog", { name: "Edit #4.2" }).getByLabel("Your wording").first()).toHaveValue("My retained draft.");
});

test("an edit says the wording waits while the vote on an amendment to it is open, and keeps what was typed", async ({ page }) => {
  let open = false;
  await patch(page, (json) => {
    if (open) voteOpenOn(json, "9", "4.2");
  });
  await mockWrites(page, [{ path: /\/edit$/, status: 409, json: { error: "amendment-pending" } }]);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("My retained draft.");
  await dialog.getByLabel("Why?").fill("Why.");
  open = true;
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("The vote on an amendment to this wording is open.");
  await expect(dialog.getByText("The vote on #9, an amendment to this wording, is open.")).toBeVisible();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("My retained draft.");
  // Locked wording: nothing that changes it is on offer, and the words typed before the vote opened can be put back.
  await expect(dialog.getByLabel("Your wording").first()).toHaveAttribute("readonly", "");
  await expect(dialog.getByRole("button", { name: "Add another change" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Put the wording back" }).click();
  await expect(dialog.getByLabel("Your wording").first()).not.toHaveValue("My retained draft.");
  await expect(dialog.getByRole("button", { name: "Put the wording back" })).toHaveCount(0);
  // The stored draft goes with it: a reload brings none of the dropped words back.
  await page.reload();
  await recordAction(page, "Edit");
  await expect(dialog.getByLabel("Your wording").first()).not.toHaveValue("My retained draft.");
});

test("a blank changed before the vote opened is put back too, with the wording untouched", async ({ page }) => {
  let open = false;
  await patch(page, (json) => {
    if (open) voteOpenOn(json, "9", "4.1");
  });
  await mockWrites(page, [{ path: /\/edit$/, status: 409, json: { error: "amendment-pending" } }]);
  await signIn(page, { name: "Tobias Marsh", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.1");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.1" });
  await dialog.getByRole("textbox", { name: "Option 1" }).fill("20");
  await dialog.getByLabel("Why?").fill("Why.");
  open = true;
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("textbox", { name: "Option 1" })).toHaveAttribute("readonly", "");
  await dialog.getByRole("button", { name: "Put the wording back" }).click();
  await expect(dialog.getByRole("textbox", { name: "Option 1" })).toHaveValue("10");
  await expect(dialog.getByRole("button", { name: "Put the wording back" })).toHaveCount(0);
});

test("a 401 during edit signs the person out and preserves the draft", async ({ page }) => {
  await mockWrites(page, [{ path: /\/edit$/, status: 401, json: { error: "expired" } }]);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("My retained draft.");
  await dialog.getByLabel("Why?").fill("Why.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("signed out");
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("My retained draft.");
  await expect(dialog.getByRole("button", { name: "Save edit" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

test("edit sends the revision it was opened on, and keeps the proposal's parent-less shape, blanks and alternatives", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.0");
  const snap = await page.evaluate(async () =>
    (await (await fetch("/data/snapshot.json")).json()).sets.find((s: any) => s.id === "birthday-party"),
  );
  const p = snap.proposals.find((q: any) => q.id === "4.0");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.0" });
  await dialog.getByLabel("Your wording").first().fill("Edited wording.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toBe(`/api/proposal/${p.number}/edit`);
  expect(sent[0]!.body).toMatchObject({ set: "birthday-party", expectedRev: p.revision, title: p.title, alternatives: p.alternatives });
  if (Object.keys(p.blanks).length) expect(sent[0]!.body["blanks"]).toEqual(p.blanks);
  else expect(sent[0]!.body).not.toHaveProperty("blanks");
  expect(sent[0]!.body).not.toHaveProperty("parent");
  expect(sent[0]!.body["sections"]).toEqual(p.body.map((b: any) => ({ heading: b.heading, text: b.text.trim() })));
});

test("unchanged proposal is rejected without closing", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  await dialog.getByLabel("Why?").fill("Why.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog).toBeVisible();
});

test("edit writes the whole changed text of the document, on the base it was written on", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Edited wording.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  const [change] = sent[0]!.body["changes"];
  expect(change.doc).toBe("bylaws");
  expect(change.text).toContain("Edited wording.");
  expect(change.baseSha).toMatch(/^[0-9a-f]{64}$/);
  await expect(dialog).toBeHidden();
});

test("a behind but unlocked edit sends the current adopted base hash", async ({ page }) => {
  let baseSha: string;
  await patch(page, (snapshot) => {
    const set = birthdayParty(snapshot);
    const { base } = set.documents.find((d: { id: string }) => d.id === "bylaws");
    base.text = base.text.replace("one-fourth of its members", "one-fifth of its members");
    baseSha = createHash("sha256").update(base.text).digest("hex");
    base.sha = baseSha;
    Object.assign(proposal(snapshot, "4.2"), { locked: false, behind: { onto: "adopted", result: "rebased" } });
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const editor = page.getByRole("dialog", { name: "Edit #4.2" });
  await editor.getByLabel("Your wording").first().fill("Edited after rebase.");
  await editor.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ doc: "bylaws", baseSha: baseSha!, text: expect.stringContaining("Edited after rebase.") }),
    ]),
  );
});

test("the preview of an earlier-text proposal that already reads as the adopted text marks nothing and says so", async ({ page }) => {
  await patch(page, (snapshot) => {
    const lines = birthdayParty(snapshot)
      .documents.find((d: { id: string }) => d.id === "bylaws")
      .base.text.split("\n");
    const p = proposal(snapshot, "4.2");
    p.edits.bylaws = p.edits.bylaws.map(([from, to]: [number, number]) => [from, to, lines.slice(from, to)]);
    Object.assign(p, { locked: false, behind: { onto: "adopted", result: "rebased" } });
  });
  await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const editor = page.getByRole("dialog", { name: "Edit #4.2" });
  await expect(editor.getByText("No changes yet.")).toBeVisible();
  await expect(editor.getByText("Everything marked below")).toHaveCount(0);
});

const insertedArticle = "## Inserted article\n\nInserted rule.";

test("a list that is long only by its pinned choices keeps no empty box", async ({ page }) => {
  await patch(page, (snapshot) => {
    const set = birthdayParty(snapshot);
    const sections = Array.from({ length: 9 }, (_, i) => `### Section ${i + 1}\n\nRule ${i + 1}.`);
    const text = ["## Article 1", ...sections].join("\n\n");
    set.documents[0].base = { text, sha: createHash("sha256").update(text).digest("hex") };
    set.documents.length = 1;
    set.proposals = [];
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  await page
    .getByRole("dialog", { name: "New proposal" })
    .getByRole("button", { name: /^Section/ })
    .click();
  const picker = page.getByRole("dialog", { name: "Section", exact: true });
  await expect(picker.locator("summary")).toBeVisible();
  await expect(picker.locator(".results")).not.toHaveClass(/is-long/);
});

test("browse and search a long section picker by keyboard without losing editor wording", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await patch(page, (snapshot) => {
    const set = birthdayParty(snapshot);
    const text = Array.from({ length: 9 }, (_, article) =>
      [
        `## Article ${article + 1}${article === 8 ? ` ${"LongHeading".repeat(12)}` : ""}`,
        ...Array.from({ length: 4 }, (_, section) => `### Section ${section + 1}\n\nRule ${article + 1}.${section + 1}.`),
      ].join("\n\n"),
    ).join("\n\n");
    set.documents[0].base = { text, sha: createHash("sha256").update(text).digest("hex") };
    set.proposals = [];
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).press("Enter");
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  const section = chooser.getByRole("button", { name: /^Section/ });
  await section.press("Enter");
  const picker = page.getByRole("dialog", { name: "Section", exact: true });
  await expect(picker.getByRole("button", { name: "Start of the document" })).toBeInViewport();
  await expect(picker.getByRole("button", { name: "End of the document" })).toBeInViewport();
  await picker
    .locator("summary")
    .filter({ hasText: /^Article 1$/ })
    .press("Enter");
  await page.keyboard.press("Tab");
  await expect(picker.getByRole("button", { name: "Article 1", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(picker.getByRole("button", { name: "Section 1", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(section).toBeFocused();
  await expect(section).toContainText("Section 1");
  await section.press("Enter");
  const search = picker.getByRole("searchbox", { name: "Find a section" });
  await expect(search).toBeFocused();
  await search.fill("Article 9 Section 4");
  await page.keyboard.press("Escape");
  await expect(section).toBeFocused();
  await section.press("Enter");
  await expect(search).toHaveValue("Article 9 Section 4");
  await expect(picker.locator("summary")).toBeVisible();
  expect(
    await picker.evaluate((dialog) => {
      const results = dialog.querySelector(".results")!;
      return [dialog, results].every((element) => element.scrollWidth <= element.clientWidth);
    }),
  ).toBe(true);
  await search.press("ArrowDown");
  await expect(picker.getByRole("button", { name: "Section 4", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(section).toBeFocused();
  // Only the current choice matches now, by its article's name: it is marked, named for a screen reader, and Enter takes it.
  await section.press("Enter");
  await expect(picker.locator(".choice.is-first")).toContainText("Section 4");
  await expect(picker.getByRole("status")).toContainText("Section 4");
  await search.press("Enter");
  await expect(picker).toBeHidden();
  // With both in view, the match Enter takes does not look like the current choice.
  await section.press("Enter");
  await search.fill("Article 2 Section 3");
  await expect(picker.locator(".choice.is-first")).not.toHaveCSS("outline-style", "none");
  await expect(picker.locator('.choice[aria-current="true"]')).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Escape");
  await chooser.getByRole("button", { name: "Change this section" }).press("Enter");

  const editor = page.getByRole("dialog", { name: "Propose a change" });
  const wording = editor.getByLabel("Your wording").first();
  await expect(wording).toHaveValue("Rule 9.4.");
  await wording.fill("Unsent wording.");
  await editor.getByRole("button", { name: "Add another change" }).press("Enter");
  const addSection = editor.getByRole("group", { name: "Add another change" }).getByRole("button", { name: /^Section/ });
  await addSection.press("Enter");
  await search.fill("Article 8 Section 3");
  await search.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(addSection).toBeFocused();
  await expect(wording).toHaveValue("Unsent wording.");
  await editor.getByRole("button", { name: "Change this section" }).press("Enter");
  await expect(editor.getByLabel("Your wording").first()).toHaveValue("Rule 8.3.");
  await expect(editor.getByLabel("Your wording").last()).toHaveValue("Unsent wording.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the chooser offers to rename a heading, and no change to a heading with no wording of its own (W1)", async ({ page }) => {
  await patch(page, (snapshot) => {
    const set = birthdayParty(snapshot);
    const text = "# Rules\n\n## First article\n\n## Second article\n\n### Its section\n\nFirst rule.\n";
    set.documents[0].base = { text, sha: createHash("sha256").update(text).digest("hex") };
    set.proposals = [];
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooseSection(chooser, "Its section");
  await expect(chooser.getByRole("button", { name: "Change this section" })).toBeVisible();
  await chooseSection(chooser, "First article");
  await expect(chooser.getByRole("button", { name: "Rename this heading" })).toBeVisible();
  await expect(chooser.getByRole("button", { name: /^Change this/ })).toBeDisabled();
  await chooser.getByRole("button", { name: "Rename this heading" }).click();
  await expect(page.getByLabel(/^New name for/)).toHaveValue("First article");
});

test("renaming a heading whose words stand twice leaves the preview where it is", async ({ page }) => {
  await patch(page, (snapshot) => {
    const set = birthdayParty(snapshot);
    const rules = (from: number) => Array.from({ length: 12 }, (_, i) => `Rule number ${from + i}.`).join("\n\n");
    const text = `# Rules\n\n## Opening\n\n${rules(1)}\n\n## Twice\n\n### One\n\n${rules(20)}\n\n## Twice\n\n### Two\n\n${rules(40)}\n`;
    set.documents[0].base = { text, sha: createHash("sha256").update(text).digest("hex") };
    set.proposals = [];
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooser.getByRole("button", { name: /^Section / }).click();
  const picker = page.getByRole("dialog", { name: "Section", exact: true });
  await picker.getByRole("searchbox", { name: "Find a section" }).fill("Twice");
  await picker.getByRole("button", { name: "Twice", exact: true }).first().click();
  await chooser.getByRole("button", { name: "Rename this heading" }).click();
  const pane = page.getByRole("region", { name: "Preview of this proposal" });
  // The heading being renamed is the first block in view.
  const heading = pane.getByRole("heading", { name: "Twice" }).first();
  const top = () => pane.evaluate((el) => el.scrollTop);
  await heading.evaluate((el) => {
    const region = el.closest("[role=region]")!;
    region.scrollTop += el.getBoundingClientRect().top - region.getBoundingClientRect().top;
  });
  const before = await top();
  await page.getByLabel(/^New name for/).fill("Once");
  await expect(pane.locator("ins", { hasText: "Once" })).toHaveCount(1);
  expect(Math.abs((await top()) - before)).toBeLessThan(2);
});

test("a new proposal with no reasons asks once: Add reasons goes to the field, File anyway files it", async ({ page }) => {
  await patch(page, (snapshot) => {
    const set = birthdayParty(snapshot);
    const text = "# Rules\n\n## First article\n\n### Its section\n\nFirst rule.\n";
    set.documents[0].base = { text, sha: createHash("sha256").update(text).digest("hex") };
    set.proposals = [];
  });
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooseSection(chooser, "Its section");
  await chooser.getByRole("button", { name: "Change this section" }).click();
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  await editor.getByLabel("Your wording").first().fill("Second rule.");
  await editor.getByLabel("Title").fill("A change");
  const propose = editor.getByRole("button", { name: "Propose", exact: true });
  await propose.click();
  // The first click asks; nothing is written, and Propose waits for the answer.
  await expect(editor.getByRole("alert")).toContainText("No reasons given yet. Add “Why?” before the report is published.");
  await expect(editor.getByLabel("Why?")).toBeFocused();
  expect(sent).toHaveLength(0);
  await expect(propose).toBeDisabled();
  // Typing in an optional field leaves the question up; File anyway waits for the title like Propose does.
  await editor.locator("summary", { hasText: "Problems" }).click();
  await editor.getByLabel("Problems").fill("Not a reason.");
  await expect(editor.getByRole("alert")).toBeVisible();
  await editor.getByLabel("Title").fill("");
  await expect(editor.getByRole("button", { name: "File anyway" })).toBeDisabled();
  await editor.getByLabel("Title").fill("A change");
  // Typing a reason withdraws the question; clearing it and choosing File anyway files without one.
  await editor.getByLabel("Why?").fill("Because.");
  await expect(editor.getByRole("alert")).toHaveCount(0);
  await editor.getByLabel("Why?").fill("");
  await propose.click();
  await editor.getByRole("button", { name: "File anyway" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toBe("/api/propose");
  expect(sent[0]!.body["sections"]).toEqual([{ heading: "Problems", text: "Not a reason." }]);
});

for (const [location, expected, headingless] of [
  ["Start of the document", `Introductory text.\n\n${insertedArticle}\n\n## First article`, false],
  ["First article", `First rule.\n\n${insertedArticle}\n\n## Next article`, false],
  ["End of the document", `Next rule.\n\n${insertedArticle}`, false],
  ["Start of the document", `Introductory text.\n\n${insertedArticle}`, true],
] as const) {
  test(`the chooser inserts an article at ${location}${headingless ? " without existing headings" : ""}`, async ({ page }) => {
    await patch(page, (snapshot) => {
      const set = birthdayParty(snapshot);
      const preamble = "# Rules\n\nIntroductory text.\n";
      const text = headingless
        ? preamble
        : `${preamble}\n## First article\n\n### Its section\n\nFirst rule.\n\n## Next article\n\nNext rule.\n`;
      set.documents[0].base = { text, sha: createHash("sha256").update(text).digest("hex") };
      set.proposals = [];
    });
    const sent = await mockWrites(page);
    await signIn(page, MEMBER);
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: "New proposal", exact: true }).click();
    const chooser = page.getByRole("dialog", { name: "New proposal" });
    if (!headingless) {
      await chooseSection(chooser, "Its section");
      await expect(chooser.getByRole("button", { name: /Add a new article/ })).toBeDisabled();
    }
    await chooseSection(chooser, location);
    await chooser.getByRole("button", { name: /Add a new article/ }).click();
    const editor = page.getByRole("dialog", { name: "Propose a change" });
    await editor.getByLabel("Article wording").fill("Inserted rule.");
    await editor.getByLabel("Why?").fill("Add a rule.");
    await editor.getByLabel("Article heading").fill("  ## ");
    await editor.getByRole("button", { name: "Propose", exact: true }).click();
    await expect(editor.getByRole("alert")).toContainText("The new article needs a heading.");
    expect(sent).toHaveLength(0);
    await editor.getByLabel("Article heading").fill("Inserted article");
    await editor.getByRole("button", { name: "Propose", exact: true }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.body["changes"][0].text).toContain(expected);
  });
}

test("a title change is sent with the edit", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Edited wording.");
  await dialog.getByLabel("Title").fill("A clearer title");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["title"]).toBe("A clearer title");
});

test("a new proposal sends the selected document's changed text on the adopted text", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  const snap = await page.evaluate(async () =>
    (await (await fetch("/data/snapshot.json")).json()).sets.find((s: any) => s.id === "birthday-party"),
  );
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  // The reason field is asked as "Why?"; any other required field by its heading.
  await expect(dialog.getByLabel("Why?")).toBeVisible();
  for (const section of snap.config.template.filter((t: any) => t.required).slice(1))
    await expect(dialog.getByLabel(section.heading)).toBeVisible();
  await expect(dialog.getByLabel("Title", { exact: true })).toBeVisible();
  // The Worker gives a proposal its id: there is nothing to type.
  await expect(dialog.getByLabel("Id", { exact: true })).toHaveCount(0);
  await dialog.getByLabel("Your wording").first().fill("New proposed quorum wording.");
  await dialog.getByRole("button", { name: "Show full article" }).click();
  await dialog.getByRole("button", { name: "Show full document" }).click();
  await dialog.getByRole("button", { name: "Show affected section" }).click();
  await dialog.getByLabel("Title").fill("Quorum wording");
  await dialog.getByLabel("Why?").fill("A smaller quorum.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toBe("/api/propose");
  expect(sent[0]!.body).not.toHaveProperty("parent");
  expect(sent[0]!.body["title"]).toBe("Quorum wording");
  const [change] = sent[0]!.body["changes"];
  expect(change.baseSha).toBe(snap.documents[0].base.sha);
  expect(change.text).toContain("New proposed quorum wording.");
  await expect(dialog).toBeHidden();
});

test("a long refusal and a long draft fit the 360px reduced-motion editor with reachable footer", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockWrites(page, [{ path: /\/edit$/, status: 400, json: { error: "invalid-set", problems: ["A long problem ".repeat(60)] } }]);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).filter({ visible: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Draft wording ".repeat(160));
  await dialog.getByLabel("Why?").fill("Why.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("A long problem");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  await dialog.locator(".body").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(dialog.getByRole("button", { name: "Save edit" })).toBeInViewport();
});

test("long selected quote wraps inside the 360px editor", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  // In place the struck wording in the preview is the quote.
  await expect(dialog.getByRole("region", { name: "Preview of this proposal" })).toContainText(
    "Regular meetings of the Executive Committee",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Cancel" }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  await page.screenshot({ path: "/tmp/slice8-shots/long-quote-360-reduced.png" });
});

const decide = (json: any) => {
  Object.assign(proposal(json, "4.2"), { locked: true, status: "recommended", statusHistory: [{ id: "1", status: "recommended" }] });
  json.revision += 1;
};

test("an edit locks once the record shows the proposal decided, instead of being refused only at Save", async ({ page }) => {
  let decided = false;
  await patch(page, (json) => {
    if (decided) decide(json);
  });
  await signIn(page, CHAIR);
  // Decided as the Save arrives, so no earlier read can have locked the editor instead.
  await page.route("**/edit", (route) => {
    decided = true;
    return route.fulfill({ status: 409, json: { error: "locked" } });
  });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("My retained draft.");
  await dialog.getByLabel("Why?").fill("Why.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "so its wording cannot change." })).toBeVisible();
  for (const field of [dialog.getByLabel("Your wording").first(), dialog.getByLabel("Why?"), dialog.getByLabel("Title")])
    await expect(field).toHaveAttribute("readonly", "");
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("My retained draft.");
  await expect(dialog.getByLabel("Why?")).toHaveValue("Why.");
  await expect(dialog.getByRole("button", { name: "Save edit" })).toBeDisabled();
  // Said once: the notice, not the Save's error too.
  await expect(dialog.getByText("so its wording cannot change.")).toHaveCount(1);
});

test("a Save refused as decided locks the editor even when the record cannot be read again", async ({ page }) => {
  await signIn(page, CHAIR);
  let down = false;
  await page.route("**/api/snapshot", (route) => (down ? route.abort() : route.fallback()));
  await page.route("**/edit", (route) => {
    down = true;
    return route.fulfill({ status: 409, json: { error: "locked" } });
  });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("My retained draft.");
  await dialog.getByLabel("Why?").fill("Why.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  // The refusal is shown once the Save is over, so what follows is not the Save's own busy lock.
  await expect(dialog.getByText("so its wording cannot change.")).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Save edit" })).toBeDisabled();
  await expect(dialog.getByLabel("Your wording").first()).toHaveAttribute("readonly", "");
});

test("a blank card and a passage chooser left open change nothing once the record shows the proposal decided", async ({ page }) => {
  let decided = false;
  await patch(page, (json) => {
    if (decided) decide(json);
  });
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  const wording = dialog.getByLabel("Your wording").first();
  await wording.fill("Pay a fee of X dollars.");
  await dialog.getByRole("button", { name: "Add another change" }).click();
  const chooser = dialog.getByRole("group", { name: "Add another change" });
  await expect(chooser).toBeVisible();
  await wording.evaluate((el: HTMLTextAreaElement) => {
    el.focus();
    el.setSelectionRange(13, 14);
  });
  await dialog.getByRole("button", { name: "Make a blank" }).click();
  const card = dialog.getByRole("group", { name: "Make a blank" });
  await card.getByLabel("What is being chosen?").fill("The fee");
  await card.getByLabel("Option 2").fill("Ten");
  decided = true;
  // A return to the tab reads the record again.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(wording).toHaveAttribute("readonly", "");
  await expect(chooser).toHaveCount(0);
  await card.getByRole("button", { name: "Insert blank" }).click();
  await expect(wording).toHaveValue("Pay a fee of X dollars.");
  await expect(card.getByLabel("Option 2")).toHaveValue("Ten");
});

test("an editor opened after the proposal was decided elsewhere is locked before anything is typed", async ({ page }) => {
  let decided = false;
  await patch(page, (json) => {
    if (decided) decide(json);
  });
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  decided = true;
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await expect(dialog.getByLabel("Your wording").first()).toHaveAttribute("readonly", "");
  await expect(dialog.getByLabel("Title")).toHaveAttribute("readonly", "");
});

test("the preview gives a new paragraph its own, and keeps a sentence typed on the end inside", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  const sentence = "A quorum of the Executive Committee is one-fourth of its members.";
  await selectSentence(page, sentence);
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  const wording = dialog.getByLabel("Your wording").first();
  const value = await wording.inputValue();
  const added = dialog.getByRole("region", { name: "Preview of this proposal" }).locator("p", { has: page.locator("ins") });
  await wording.fill(`${value}\n\nA paragraph of its own.`);
  await expect(added.filter({ hasText: "A paragraph of its own." })).not.toContainText(sentence);
  await wording.fill(`${value} One more on the end.`);
  await expect(added.filter({ hasText: "One more on the end." })).toContainText(sentence);
});

test("preview shows context and expands without changing wording", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  const wording = dialog.getByLabel("Your wording").first();
  const value = await wording.inputValue();
  const preview = dialog.getByRole("region", { name: "Preview of this proposal" });
  await expect(preview.getByText("No changes yet.")).toBeVisible();
  await expect(preview.locator("h2").first()).toBeVisible();
  await expect(preview.locator("h3").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Show full document" }).click();
  await expect(wording).toHaveValue(value);
  await wording.fill(value + " Additional wording.");
  await expect(preview.getByText("Additional wording.")).toBeVisible();
});

test("the preview on a phone keeps the items of a list on lines of their own", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  await dialog.getByLabel("Your wording").first().fill("A quorum is:\n\n(a) one-fourth of the members; and\n\n(b) the Chair.");
  const added = dialog.getByRole("region", { name: "Preview of this proposal" }).locator("p", { has: page.locator("ins") });
  await expect(added.filter({ hasText: "(a)" })).not.toContainText("(b)");
  await expect(added.filter({ hasText: "(b)" })).toBeVisible();
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1440, height: 900 },
]) {
  test(`wording grows within viewport at ${viewport.width}px`, async ({ page }) => {
    await signIn(page, MEMBER);
    await page.setViewportSize(viewport);
    await page.goto("/#/birthday-party/text");
    await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
    await fullEditor(page);
    const dialog = page.getByRole("region", { name: "Propose a change" });
    const wording = dialog.getByLabel("Your wording").first();
    await wording.fill("Short.");
    const initial = await wording.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      width: el.getBoundingClientRect().width,
    }));
    await wording.fill(Array.from({ length: 40 }, (_, i) => `Draft line ${i}`).join("\n"));
    const long = await wording.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      width: el.getBoundingClientRect().width,
      scroll: el.scrollHeight,
      client: el.clientHeight,
    }));
    expect(long.height).toBeGreaterThan(initial.height);
    expect(long.height).toBeLessThanOrEqual(viewport.height * 0.46);
    expect(long.scroll).toBeGreaterThan(long.client);
    expect(Math.abs(long.width - initial.width)).toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // In place the footer follows the editor down the page: reachable, not pinned.
    await dialog.getByRole("button", { name: "Cancel" }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  });
}

test("a wheel past the end of the editor preview scrolls the page", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const pane = page.getByRole("region", { name: "Propose a change" }).getByRole("region", { name: "Preview of this proposal" });
  await pane.scrollIntoViewIfNeeded();
  await pane.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const before = await page.evaluate(() => window.scrollY);
  await pane.hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
});

test("preview navigation preserves reading position while wording changes", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  const pane = dialog.getByRole("region", { name: "Preview of this proposal" });
  const marker = pane.locator("[data-editor-preview-focus]").first();
  await expect(marker).toBeVisible();
  await expect
    .poll(() =>
      marker.evaluate((el) => {
        const p = el.closest("[role=region]")!.getBoundingClientRect(),
          r = el.getBoundingClientRect();
        return r.bottom > p.top && r.top < p.bottom;
      }),
    )
    .toBe(true);
  await dialog.getByRole("button", { name: "Show full document" }).click();
  await pane.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const back = dialog.getByRole("button", { name: "Back to change" });
  await expect(back).toBeVisible();
  // Where the last paragraph stands in the pane: what the reader sees, whatever the text above it gains or loses in height.
  const reading = () =>
    pane.evaluate((el) => [...el.querySelectorAll("p")].at(-1)!.getBoundingClientRect().top - el.getBoundingClientRect().top);
  const before = await reading();
  const wording = dialog.getByLabel("Your wording").first();
  // Long enough to add a line above the reader, whatever the font or the width.
  const added = `Added sentence${", and more of it".repeat(12)}.`;
  const height = () => pane.evaluate((el) => el.scrollHeight);
  const short = await height();
  await wording.fill(`${await wording.inputValue()} ${added}`);
  await expect(pane.locator("ins", { hasText: added })).toHaveCount(1);
  expect(await height()).toBeGreaterThan(short);
  expect(Math.abs((await reading()) - before)).toBeLessThan(2);
  // And when the line goes again.
  await wording.fill((await wording.inputValue()).replace(added, "Added sentence."));
  await expect(pane.locator("ins", { hasText: added })).toHaveCount(0);
  expect(Math.abs((await reading()) - before)).toBeLessThan(2);
  await back.click();
  await expect(back).toBeHidden();
  const visible = await marker.evaluate((el) => {
    const p = el.closest("[role=region]")!.getBoundingClientRect(),
      r = el.getBoundingClientRect();
    return r.bottom > p.top && r.top < p.bottom;
  });
  expect(visible).toBe(true);
  await dialog.getByRole("button", { name: "Show full article" }).click();
  await dialog.getByRole("button", { name: "Show affected section" }).click();
  await expect(wording).toHaveValue(/Added sentence/);
});

test("an amendment opens on the proposal's changed passage, never an empty selection", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  const wording = dialog.getByLabel("Your wording").first();
  await expect(wording).not.toHaveValue("");
  await wording.fill(`${await wording.inputValue()} An appended change.`);
  const pane = dialog.getByRole("region", { name: "Preview of this proposal" });
  const marker = pane.locator("[data-editor-preview-focus]").first();
  await expect(marker).toContainText("An appended change.");
  await expect
    .poll(() =>
      marker.evaluate((el) => {
        const p = el.closest("[role=region]")!.getBoundingClientRect(),
          r = el.getBoundingClientRect();
        return r.bottom > p.top && r.top < p.bottom;
      }),
    )
    .toBe(true);
});

test("editing a proposal without blanks sends no blanks key at all (the Worker refuses an empty one)", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Edited wording.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).not.toHaveProperty("blanks");
});

test("committee wording is not written to browser storage on opening, only the person's own typing, and none after a save", async ({
  page,
}) => {
  await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  const drafts = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")));
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await expect(dialog).toBeVisible();
  expect(await drafts()).toEqual([]);
  await dialog.getByLabel("Your wording").first().fill("My own typing.");
  await expect.poll(drafts).toHaveLength(1);
  await dialog.getByLabel("Why?").fill("Why.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog).toBeHidden();
  expect(await drafts()).toEqual([]);
});

test("a draft belongs to the passage it was written for, and Cancel clears it after asking", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  const drafts = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")));
  const pick = async (text: string) => {
    await selectSentence(page, text);
    await fullEditor(page);
    return page.getByRole("region", { name: "Propose a change" });
  };
  const quorum = "A quorum of the Executive Committee is one-fourth of its members.";
  const a = await pick(quorum);
  await a.getByLabel("Your wording").first().fill("Draft for the quorum paragraph.");
  await expect.poll(drafts).toHaveLength(1);
  expect((await drafts())[0]).toMatch(/^librecanon\/draft\/[^/]+\/birthday-party\/bylaws\/adopted\/new\/\d+-\d+\//);
  await a.getByRole("button", { name: "Cancel" }).click();
  await expect(a).toBeVisible();
  await a.getByRole("button", { name: "Keep editing" }).click();
  await expect(a.getByLabel("Your wording").first()).toHaveValue("Draft for the quorum paragraph.");
  await a.getByRole("button", { name: "Cancel" }).click();
  await a.getByRole("button", { name: "Discard wording" }).click();
  await expect(a).toBeHidden();
  expect(await drafts()).toEqual([]);
  const other = (await page.locator(".doc .line").first().innerText()).trim();
  const b = await pick(other);
  await expect(b.getByLabel("Your wording").first()).not.toHaveValue("Draft for the quorum paragraph.");
});

test("after a result that cannot be known, Save stays off until the record is checked, so nothing is proposed twice", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: "/api/propose", status: 503, json: { error: "unavailable" } }]);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Once only.");
  await dialog.getByLabel("Why?").fill("Because.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toContainText("could not be confirmed");
  await expect(dialog.getByRole("button", { name: "Amend #4.2" })).toBeDisabled();
  expect(sent).toHaveLength(1);
  await dialog.getByRole("button", { name: "Check the record" }).click();
  await expect(dialog.getByRole("button", { name: "Amend #4.2" })).toBeEnabled();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("Once only.");
});

for (const [name, session, then] of [
  ["its author", { name: AUTHOR }, "edited"],
  ["another member", MEMBER, "amended"],
] as const) {
  test(`a proposal that is behind offers no Amend, and its amendment no Edit, with the reason Save would give ${name}`, async ({
    page,
  }) => {
    await patch(page, (json) => {
      Object.assign(proposal(json, "4.2"), { behind: { onto: "adopted", result: "rebased" } });
      Object.assign(proposal(json, "1"), { behind: { onto: "adopted", result: "rebased" } });
      Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, behind: { onto: "1", result: "rebased" } });
    });
    await signIn(page, session);
    await page.goto("/#/birthday-party/p/4.2");
    await expect(
      page.getByText("#4.2 is on an earlier text. Its author, the chair or an admin must update it before it can be amended."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Amend", exact: true, includeHidden: true })).toHaveCount(0);
    await page.goto("/#/birthday-party/p/1a");
    await expect(
      page.getByText(`#1 is on an earlier text. Its author, the chair or an admin must update it before it can be ${then}.`),
    ).toBeVisible();
    for (const button of ["Amend", "Edit", "Update"])
      await expect(page.getByRole("button", { name: button, exact: true, includeHidden: true })).toHaveCount(0);
  });
}

test("a behind proposal's note on Text says why it offers no Edit or Amend", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.2"), { behind: { onto: "adopted", result: "rebased" } });
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text?note=4.2");
  await expect(
    page
      .locator('.margin-card[data-proposal-id="4.2"]')
      .first()
      .getByText("#4.2 is on an earlier text. Its author, the chair or an admin must update it before it can be amended."),
  ).toBeVisible();
});

test("a heading's menu adds a level-two heading after it and strikes it, in the document's own word", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).config.documents[0].structure = { level1: "article", level2: "plank" };
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  const more = page.getByRole("button", { name: /^More about Sec\. 5\. Term of Membership/ });
  await more.click();
  await page.locator(":popover-open").getByRole("button", { name: "Add another plank after this" }).click();
  // A new heading covers no adopted line, so it opens in the sheet, not in place.
  await expect(page.getByRole("dialog", { name: "Propose a change" })).toBeVisible();
  await page.reload();
  await more.click();
  await page.locator(":popover-open").getByRole("button", { name: "Strike this plank" }).click();
  await expect(page.getByRole("heading", { name: "Strike Sec. 5. Term of Membership and Dues" })).toBeVisible();
  // The section's own wording goes with its heading.
  const struck = page.getByRole("region", { name: "Preview of this proposal" }).getByRole("deletion");
  await expect(struck.filter({ hasText: "Sustaining dues are forty dollars" })).toHaveCount(1);
});

test("an amendment with no title gets one, and Make a blank asks what is chosen with options kept apart", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Pay a fee of X dollars.");
  await dialog.getByLabel("Why?").fill("Because.");
  await dialog
    .getByLabel("Your wording")
    .first()
    .evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(13, 14);
    });
  await dialog.getByRole("button", { name: "Make a blank" }).click();
  const card = dialog.getByRole("group", { name: "Make a blank" });
  await expect(card.getByLabel("Option 1")).toHaveValue("X");
  await card.getByRole("button", { name: "Insert blank" }).click();
  await expect(card.getByRole("alert")).toContainText("Say what is being chosen");
  await card.getByLabel("What is being chosen?").fill("The fee");
  await card.getByLabel("Option 2").fill("10, or 25");
  await card.getByRole("button", { name: "Insert blank" }).click();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("Pay a fee of [[B1]] dollars.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["blanks"]).toEqual({ B1: { label: "The fee", candidates: ["X", "10, or 25"] } });
  expect(sent[0]!.body["title"]).toMatch(/^Article XI/);
});

test("the blank card adds and removes options, starts over when opened again, and Cancel returns to the wording", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  const wording = dialog.getByLabel("Your wording").first();
  await wording.fill("Pay a fee of X dollars.");
  await wording.evaluate((el: HTMLTextAreaElement) => {
    el.focus();
    el.setSelectionRange(13, 14);
  });
  await dialog.getByRole("button", { name: "Make a blank" }).click();
  const card = dialog.getByRole("group", { name: "Make a blank" });
  await card.getByLabel("What is being chosen?").fill("The fee");
  await card.getByRole("button", { name: "Add an option" }).click();
  await card.getByLabel("Option 3").fill("Third");
  await card.getByRole("button", { name: "Remove option 2" }).click();
  await expect(card.getByLabel("Option 2")).toHaveValue("Third");
  await expect(card.getByLabel("Option 3")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Make a blank" }).click();
  await expect(card.getByLabel("What is being chosen?")).toHaveValue("");
  await expect(card.getByLabel("Option 1")).toHaveValue("X");
  await expect(card.getByLabel("Option 2")).toHaveValue("");
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(card).toHaveCount(0);
  await expect(wording).toBeFocused();
});

test("a blank with no option is explained on Save, in its opened disclosure, before anything is sent", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Pay a fee of X dollars.");
  await dialog.getByLabel("Why?").fill("Because.");
  await dialog
    .getByLabel("Your wording")
    .first()
    .evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(13, 14);
    });
  await dialog.getByRole("button", { name: "Make a blank" }).click();
  await dialog.getByLabel("What is being chosen?").fill("The fee");
  await dialog.getByRole("group", { name: "Make a blank" }).getByRole("button", { name: "Insert blank" }).click();
  await dialog.getByText("Blanks (1)").click(); // collapse
  await dialog.getByText("Blanks (1)").click(); // open
  await dialog.getByLabel("Option 1").fill("");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert").first()).toContainText("at least one option");
  await expect(dialog.getByLabel("Option 1")).toBeFocused();
  expect(sent).toHaveLength(0);
});

test("a confirmed save whose refresh fails keeps the sheet open with Retry refresh, then closes once the record is read", async ({
  page,
}) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Saved once.");
  await dialog.getByLabel("Why?").fill("Because.");
  const drafts = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")));
  await expect.poll(drafts).toHaveLength(1);
  await failSnapshot(page, 2);
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Saved, but the page could not refresh");
  await expect(dialog.getByRole("button", { name: "Amend #4.2" })).toBeDisabled();
  expect(await drafts()).toHaveLength(0);
  await expect(dialog.getByRole("button", { name: "Retry refresh" })).toBeFocused();
  await dialog.getByRole("button", { name: "Retry refresh" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Couldn't read the record");
  await dialog.getByRole("button", { name: "Retry refresh" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/A$/);
  expect(sent).toHaveLength(1);
});

test("an uncertain save whose first check fails keeps the draft and sends nothing more", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: "/api/propose", status: 503, json: { error: "unavailable" } }]);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Once only.");
  await dialog.getByLabel("Why?").fill("Because.");
  await failSnapshot(page, 1);
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toContainText("could not be confirmed");
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")).length)).toBe(1);
  await dialog.getByRole("button", { name: "Check the record" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Couldn't read the record");
  await expect(dialog.getByRole("button", { name: "Amend #4.2" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Check the record" }).click();
  await expect(dialog.getByRole("button", { name: "Amend #4.2" })).toBeEnabled();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("Once only.");
  expect(sent).toHaveLength(1);
});

test("Cancel after an uncertain save does not re-enable Save on reopening until the record is read", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: "/api/propose", status: 503, json: { error: "unavailable" } }]);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Once only.");
  await dialog.getByLabel("Why?").fill("Because.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toContainText("could not be confirmed");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Check the record" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend", exact: true }).first()).toBeDisabled();
  expect(sent).toHaveLength(1);
});

test("a confirmed edit of an existing proposal whose refresh fails closes after the record is read", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Title").fill("Retitled");
  await dialog.getByLabel("Your wording").first().fill("Edited wording.");
  await failSnapshot(page, 1);
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Saved, but the page could not refresh");
  await expect(dialog.getByRole("button", { name: "Save edit" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Retry refresh" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/4\.2$/);
  expect(sent).toHaveLength(1);
});

test("Cancel after a confirmed new proposal whose refresh fails reads the record, then goes to it", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Saved once.");
  await dialog.getByLabel("Why?").fill("Because.");
  await failSnapshot(page, 1);
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Saved, but the page could not refresh");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/A$/);
  expect(sent).toHaveLength(1);
});

test("preserves repeated explanation headings and counts any nonempty required match", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await patch(page, (snapshot) => {
    proposal(snapshot, "4.0").body = [
      { heading: "Justification", text: "" },
      { heading: "Justification", text: "The second occurrence supplies the reason." },
      { heading: "Extra", text: "First detail." },
      { heading: "Extra", text: "Second detail." },
    ];
  });
  await page.goto("/#/birthday-party/p/4.0");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.0" });
  await expect(dialog.getByRole("textbox", { name: "Extra", exact: true })).toHaveCount(2);
  await expect(dialog.getByText(/before the report is published/)).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Title", exact: true }).fill("Updated title");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["sections"]).toEqual([
    { heading: "Justification", text: "The second occurrence supplies the reason." },
    { heading: "Extra", text: "First detail." },
    { heading: "Extra", text: "Second detail." },
  ]);
});

test("editing a strike shows the struck words, in the field and in the preview, and nothing else to save", async ({ page }) => {
  const struck = "A quorum of the Executive Committee is one-fourth of its members.";
  await patch(page, (json) => {
    const lines: string[] = birthdayParty(json).documents[0].base.text.split("\n");
    const at = lines.indexOf(struck);
    proposal(json, "4.2").edits = { bylaws: [[at, at + 1, []]] };
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  await expect(page.locator(".editor-selected del", { hasText: "one-fourth" })).toBeVisible();
  await expect(page.locator(".editor-selected").getByText("Struck", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Preview of this proposal" }).locator("del", { hasText: "one-fourth" })).toBeVisible();
  await expect(page.getByText("No changes yet.")).toHaveCount(0);
  await expect(page.locator('textarea[title="Leave it empty to remove the passage."]')).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Nothing to save");
  expect(sent.filter((s) => s.path.endsWith("/edit"))).toEqual([]);
});

test("editing a struck section leaves the field empty and saves nothing", async ({ page }) => {
  await patch(page, (json) => {
    const lines: string[] = birthdayParty(json).documents[0].base.text.split("\n");
    const from = lines.indexOf("### Sec. 6. Resignation from Membership");
    const to = lines.indexOf("### Sec. 7. Termination of Membership");
    proposal(json, "4.2").edits = { bylaws: [[from, to, []]] };
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("");
  await expect(dialog.locator(".editor-selected del", { hasText: "written notice" })).toBeVisible();
  await expect(
    dialog.getByRole("region", { name: "Preview of this proposal" }).locator("del", { hasText: "written notice" }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Your wording").first()).toHaveAccessibleDescription("Leave it empty to remove the passage.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Nothing to save");
  expect(sent.filter((s) => s.path.endsWith("/edit"))).toEqual([]);
});

test("Remove this change takes it out of a two-change proposal", async ({ page }) => {
  const quorum = "A quorum of the Executive Committee is one-fourth of its members.";
  let adopted: string[] = [];
  let other = 0;
  await patch(page, (json) => {
    adopted = birthdayParty(json).documents[0].base.text.split("\n");
    const at = adopted.indexOf(quorum);
    // The first sentence of Resignation from Membership, far from the quorum sentence.
    const from = adopted.indexOf("### Sec. 6. Resignation from Membership");
    other = adopted.findIndex((line, i) => i > from && line.trim() !== "");
    proposal(json, "4.2").edits = {
      bylaws: [
        [other, other + 1, ["Resignation, reworded."]],
        [at, at + 1, ["Quorum, reworded."]],
      ].sort((a, b) => (a[0] as number) - (b[0] as number)),
    };
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  // The passages stand in document order: Resignation first.
  await dialog.getByRole("button", { name: "Remove this change" }).first().click();
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  const [change] = sent[0]!.body["changes"];
  expect(change.text).toContain("Quorum, reworded.");
  expect(change.text).not.toContain("Resignation, reworded.");
  expect(change.text).toContain(adopted[other]);
});

/** #4.2 with two changes of its own, far apart, so an edit opens on two passages. */
const twoChanges = async (page: import("@playwright/test").Page) => {
  await patch(page, (json) => {
    const lines: string[] = birthdayParty(json).documents[0].base.text.split("\n");
    const at = lines.indexOf("A quorum of the Executive Committee is one-fourth of its members.");
    const from = lines.indexOf("### Sec. 6. Resignation from Membership");
    const other = lines.findIndex((line, i) => i > from && line.trim() !== "");
    proposal(json, "4.2").edits = {
      bylaws: [
        [other, other + 1, ["Resignation, reworded."]],
        [at, at + 1, ["Quorum, reworded."]],
      ].sort((a, b) => (a[0] as number) - (b[0] as number)),
    };
  });
};

test("Remove this change on a passage added in the editor drops what was typed there and keeps both changes", async ({ page }) => {
  await twoChanges(page);
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await expect(dialog.getByLabel("Your wording")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Add another change" }).click();
  await page.getByRole("button", { name: /^Section / }).click();
  const picker = page.getByRole("dialog", { name: "Section", exact: true });
  await picker.getByLabel("Find a section").fill("Classes of Membership");
  await picker.getByLabel("Find a section").press("Enter");
  await dialog.getByRole("button", { name: "Change this section" }).click();
  await expect(dialog.getByLabel("Your wording")).toHaveCount(3);
  // The passages stand in document order, and Classes of Membership comes first.
  await dialog.getByLabel("Your wording").first().fill("Typed and thought better of.");
  await dialog.getByRole("button", { name: "Remove this change" }).first().click();
  await expect(dialog.getByLabel("Your wording")).toHaveCount(2);
  await dialog.getByLabel("Your wording").nth(1).fill("Quorum, reworded again.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  const [change] = sent[0]!.body["changes"];
  expect(change.text).toContain("Quorum, reworded again.");
  expect(change.text).toContain("Resignation, reworded.");
  expect(change.text).not.toContain("Typed and thought better of.");
});

test("Remove this change never takes the author's change out of the wording recorded as agreed", async ({ page }) => {
  await twoChanges(page);
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Record as agreed wording");
  const dialog = page.getByRole("dialog", { name: "Record agreed wording · #4.2" });
  await expect(dialog.getByLabel("Your wording")).toHaveCount(2);
  const second = dialog.getByLabel("Your wording").nth(1);
  await second.fill(`${await second.inputValue()} Agreed.`);
  await dialog.getByRole("button", { name: "Remove this change" }).first().click();
  await expect(dialog.getByLabel("Your wording")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect.poll(() => sent.length).toBe(1);
  const [change] = sent[0]!.body["changes"];
  expect(change.text).toContain("Quorum, reworded.");
  expect(change.text).toContain("Resignation, reworded.");
});

test("a change removed with Remove this change stays removed after a reload", async ({ page }) => {
  await patch(page, (json) => {
    const lines: string[] = birthdayParty(json).documents[0].base.text.split("\n");
    const at = lines.indexOf("A quorum of the Executive Committee is one-fourth of its members.");
    const from = lines.indexOf("### Sec. 6. Resignation from Membership");
    const other = lines.findIndex((line, i) => i > from && line.trim() !== "");
    proposal(json, "4.2").edits = {
      bylaws: [
        [other, other + 1, ["Resignation, reworded."]],
        [at, at + 1, ["Quorum, reworded."]],
      ].sort((a, b) => (a[0] as number) - (b[0] as number)),
    };
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByRole("button", { name: "Remove this change" }).first().click();
  await page.reload();
  await recordAction(page, "Edit");
  await expect(dialog.getByLabel("Your wording")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  const [change] = sent[0]!.body["changes"];
  expect(change.text).toContain("Quorum, reworded.");
  expect(change.text).not.toContain("Resignation, reworded.");
});

test("typing in the plank picker marks the first match, Enter takes it, and the window keeps its place", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  await page.getByRole("dialog", { name: "Edit #4.2" }).getByRole("button", { name: "Add another change" }).click();
  await page.getByRole("button", { name: /^Section / }).click();
  const picker = page.getByRole("dialog", { name: "Section" });
  // The sheet slides in: measure once it has arrived.
  await picker.evaluate((dialog) => Promise.all(dialog.getAnimations().map((animation) => animation.finished)));
  const before = await picker.boundingBox();
  await picker.getByLabel("Find a section").fill("Resignation");
  await expect(picker.locator(".choice.is-first")).toContainText("Resignation");
  expect(await picker.boundingBox()).toEqual(before);
  await picker.getByLabel("Find a section").fill("zzzz");
  await expect(picker.getByText("No matches.")).toBeVisible();
  expect(await picker.boundingBox()).toEqual(before);
  await picker.getByLabel("Find a section").fill("Resignation");
  await picker.getByLabel("Find a section").press("Enter");
  await expect(picker).toBeHidden();
  await expect(page.getByRole("button", { name: /^Section .*Resignation/ })).toBeVisible();
});

test("a behind proposal's sentence on Text says why no amendment is offered on it", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "7"), { behind: { onto: "adopted", result: "rebased" }, locked: true });
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await page.locator(".doc p[data-para] [data-owners~='7']").first().dispatchEvent("click");
  const offer = page.getByRole("group", { name: "This sentence is already changed" });
  await expect(offer).toContainText("#7 is on an earlier text. Its author, the chair or an admin must update it before it can be amended.");
  await expect(offer.getByRole("button", { name: /#7$/ })).toHaveCount(0);
});

test("the title box wraps a long title and takes no line break", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const title = page.getByRole("dialog", { name: "Edit #4.2" }).getByLabel("Title");
  const short = (await title.boundingBox())!.height;
  // Capitals: 120 small letters, the most the box takes, can fit on one line (they do on Linux).
  await title.fill("A TITLE MUCH TOO WIDE FOR ONE LINE OF THE BOX ".repeat(2) + "\nAND A PASTED BREAK");
  await expect(title).not.toHaveValue(/\n/);
  expect((await title.boundingBox())!.height).toBeGreaterThan(short);
  await title.fill("A larger quorum");
  await pressEnterMid(title);
  await expect(title).toHaveValue("A larger quorum");
  // Turning a phone, or narrowing a window, moves the box: focus goes with it.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(title).toBeFocused();
});

test("editing an amendment keeps the space before the dot in the line above the editor", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "4.2"), { parentId: "4.0", depth: 1 }));
  await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  await expect(page.locator(".editor-context")).toContainText("Bylaws · amends #4.0");
});

test("Put it back restores a removed change with what was typed in it", async ({ page }) => {
  await twoChanges(page);
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Resignation, typed again.");
  await dialog.getByRole("button", { name: "Remove this change" }).first().click();
  const back = dialog.getByRole("button", { name: "Put it back" });
  await expect(back).toBeFocused();
  await back.click();
  await expect(dialog.getByLabel("Your wording").first()).toBeFocused();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("Resignation, typed again.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("Resignation, typed again.");
});

test("a removed change put back, then cancelled, leaves nothing stored", async ({ page }) => {
  await twoChanges(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByRole("button", { name: "Remove this change" }).first().click();
  await dialog.getByRole("button", { name: "Put it back" }).click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")))).toEqual([]);
  await recordAction(page, "Edit");
  await expect(dialog.getByLabel("Your wording")).toHaveCount(2);
});

test("striking a section keeps the words typed in it, and strikes one nothing was typed in", async ({ page }) => {
  await twoChanges(page);
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  const strike = async () => {
    await dialog.getByRole("button", { name: "Add another change" }).click();
    await chooseSection(dialog.getByRole("group", { name: "Add another change" }), "Sec. 5. Meetings");
    await dialog.getByRole("button", { name: "Strike this section" }).click();
  };
  const quorum = dialog.getByLabel("Your wording").nth(1);
  const filed = await quorum.inputValue();
  await quorum.fill("Quorum, typed over.");
  await strike();
  await expect(dialog.getByText("You have typed in this passage. Remove that change first, then strike it.")).toBeVisible();
  await expect(quorum).toHaveValue("Quorum, typed over.");
  await quorum.fill(filed);
  await strike();
  await expect(dialog.getByText("Struck the passage you chose.")).toBeVisible();
  // A strike is kept over a reload like typed words.
  await page.reload();
  await recordAction(page, "Edit");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).not.toContain("### Sec. 5. Meetings");
  expect(sent[0]!.body["changes"][0].text).toContain("Resignation, reworded.");
});

/** #4.2 no longer fits the adopted text, so Update opens on the wording it had written: one seeded passage, `old` in `section`. */
const seededUpdate = async (
  page: import("@playwright/test").Page,
  old = "A quorum of the Executive Committee is one-fourth of its members.",
  section = "Sec. 5. Meetings",
) => {
  await patch(page, (json) => {
    const base: string = birthdayParty(json).documents[0].base.text;
    const at = base.split("\n").indexOf(old);
    const p = proposal(json, "4.2");
    p.behind = { onto: "adopted", result: "conflict", written: { bylaws: { base, edits: [[at, at + 1, ["Opened wording."]]] } } };
    p.edits = { bylaws: [] };
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Update");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  const addSection = async (name: "Strike this section" | "Change this section") => {
    await dialog.getByRole("button", { name: "Add another change" }).click();
    await chooseSection(dialog.getByRole("group", { name: "Add another change" }), section);
    await dialog.getByRole("button", { name, exact: true }).click();
  };
  const box = dialog.getByLabel("Your wording");
  await expect(box).toHaveValue(/Opened wording\./);
  return { sent, dialog, box, addSection, title: dialog.getByLabel("Title", { exact: true }), why: dialog.getByLabel("Why?") };
};
const draftKeys = (page: import("@playwright/test").Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")));

test("a strike of wording the editor opened with goes through, and a reload keeps it with the Title and Why", async ({ page }) => {
  const { sent, dialog, box, addSection, title, why } = await seededUpdate(page);
  await title.fill("Meetings, struck.");
  await addSection("Strike this section");
  await expect(dialog.getByText("Struck the passage you chose.")).toBeVisible();
  await why.fill("The rule is not needed.");
  await page.reload();
  await recordAction(page, "Update");
  await expect(box).toHaveCount(1);
  await expect(box).toHaveValue("");
  await expect(title).toHaveValue("Meetings, struck.");
  await expect(why).toHaveValue("The rule is not needed.");
  await expect(dialog.getByText("A passage you struck has changed since")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["title"]).toBe("Meetings, struck.");
  expect(sent[0]!.body["sections"]).toContainEqual({ heading: "Justification", text: "The rule is not needed." });
  expect(sent[0]!.body["changes"][0].text).not.toContain("### Sec. 5. Meetings");
  expect(sent[0]!.body["changes"][0].text).not.toContain("Opened wording.");
  await expect(dialog).toHaveCount(0);
  expect(await draftKeys(page)).toEqual([]);
});

test("a box widened over wording the editor opened with is kept over a reload with the Title and Why", async ({ page }) => {
  const { sent, dialog, box, addSection, title, why } = await seededUpdate(
    page,
    "(b) Matters sent to it by an annual convention resolution or by most of the Executive Committee's members; and",
    "Sec. 4. Jurisdiction",
  );
  await title.fill("Every case, heard.");
  await addSection("Change this section");
  await expect(dialog.getByText("Widened to take in the passage you chose.")).toBeVisible();
  await expect(box).toHaveValue(/Every disciplinary case[\s\S]*Opened wording\./);
  await box.fill((await box.inputValue()).replace("Every disciplinary case", "Every case"));
  await why.fill("No case is left out.");
  await page.reload();
  await recordAction(page, "Update");
  await expect(box).toHaveCount(1);
  await expect(box).toHaveValue(/Every case[\s\S]*Opened wording\./);
  await expect(title).toHaveValue("Every case, heard.");
  await expect(why).toHaveValue("No case is left out.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["title"]).toBe("Every case, heard.");
  expect(sent[0]!.body["changes"][0].text).toContain("Every case");
  expect(sent[0]!.body["changes"][0].text).toContain("Opened wording.");
  await expect(dialog).toHaveCount(0);
  expect(await draftKeys(page)).toEqual([]);
});

test("typing in wording the editor opened with still refuses the strike", async ({ page }) => {
  const { dialog, box, addSection } = await seededUpdate(page);
  await box.fill("Typed over the opened wording.");
  await addSection("Strike this section");
  await expect(dialog.getByText("You have typed in this passage. Put its wording back as it was first, then strike it.")).toBeVisible();
  await expect(box).toHaveValue("Typed over the opened wording.");
});

test("Put it back is still there after a refused save", async ({ page }) => {
  await twoChanges(page);
  const sent = await mockWrites(page, [{ path: /\/edit$/, status: 409, json: { error: "text-unchanged" }, times: 1 }]);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByRole("button", { name: "Remove this change" }).first().click();
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  await dialog.getByRole("button", { name: "Put it back" }).click();
  await expect(dialog.getByLabel("Your wording")).toHaveCount(2);
});

/** As a parent's author would by adding lines above: the same place in the text now reads otherwise than when the drafts were typed. */
const moveGround = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith("librecanon/draft/")) continue;
      localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), ground: "Other words." }));
    }
  });

test("words typed on a text that has changed are shown, never opened, and Discard leaves newer typing alone", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  const boxes = await dialog.getByLabel("Your wording").count();
  const add = async () => {
    await dialog.getByRole("button", { name: "Add another change" }).click();
    await chooseSection(dialog.getByRole("group", { name: "Add another change" }), "Sec. 5. Meetings");
    await dialog.getByRole("button", { name: "Change this section", exact: true }).click();
    await expect(dialog.getByLabel("Your wording")).toHaveCount(boxes + 1);
  };
  const focused = page.locator("dialog[open] textarea:focus");
  await add();
  await focused.fill("Typed on the earlier text.");
  await moveGround(page);
  await page.reload();
  await recordAction(page, "Edit");
  await expect(dialog.getByLabel("Your wording")).toHaveCount(boxes);
  await expect(dialog.getByText("Typed on the earlier text.")).toBeVisible();
  await add();
  await expect(focused).not.toHaveValue("Typed on the earlier text.");
  await focused.fill("Typed on the text now.");
  await dialog.getByRole("button", { name: "Discard these words" }).click();
  await expect(dialog.getByText("Typed on the earlier text.")).toHaveCount(0);
  await expect(focused).toHaveCount(1);
  await page.reload();
  await recordAction(page, "Edit");
  await expect(dialog.getByLabel("Your wording")).toHaveCount(boxes + 1);
  await expect(dialog.getByText("Typed on the text now.").first()).toBeVisible();
});

test("the opened passage's own words are shown, not opened, once the text under them has changed", async ({ page }) => {
  await twoChanges(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Typed on the earlier text.");
  await moveGround(page);
  await page.reload();
  await recordAction(page, "Edit");
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("Resignation, reworded.");
  await expect(dialog.locator("blockquote", { hasText: "Typed on the earlier text." })).toBeVisible();
});

test("a strike whose text has changed says that it no longer stands", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(dialog.getByRole("group", { name: "Add another change" }), "Sec. 6. Resignation from Membership");
  await dialog.getByRole("button", { name: "Strike this section" }).click();
  await moveGround(page);
  await page.reload();
  await recordAction(page, "Edit");
  const note = dialog.getByText("A passage you struck has changed since, or overlaps what is open, so it is not struck now.");
  await expect(note).toBeVisible();
  await dialog.getByRole("button", { name: "Discard this note" }).click();
  await expect(note).toHaveCount(0);
});

test("a passage typed in after the sign-in ran out comes back with the next one", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page, [{ path: "/api/propose", status: 401, json: { error: "signed-out" }, times: 1 }]);
  await page.goto("/#/birthday-party/proposals");
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  const start = async () => {
    await page.getByRole("button", { name: "New proposal", exact: true }).click();
    await chooseSection(page.locator("dialog[open]").last(), "Sec. 2. Local Chapters");
    await page.getByRole("button", { name: "Change this section", exact: true }).click();
  };
  await start();
  await editor.getByLabel("Why?").fill("Needed.");
  await editor.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(editor.getByRole("group", { name: "Add another change" }), "Sec. 5. Meetings");
  await editor.getByRole("button", { name: "Add a new section after it" }).click();
  await editor.getByLabel("Section heading").fill("Remote meetings");
  await editor.getByLabel("Section wording").fill("By telephone.");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(editor.getByRole("button", { name: "Sign in" })).toBeVisible();
  await editor.getByLabel("Section wording").fill("By telephone or video.");
  await page.reload();
  await start();
  await expect(editor.getByLabel("Section wording")).toHaveValue("By telephone or video.");
});

test("a heading line typed last moves without losing the click on Propose, and not when only the window loses focus", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooseSection(chooser, "End of the document");
  await chooser.getByRole("button", { name: /Add a new article/ }).click();
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  await editor.getByLabel("Why?").fill("Add an article.");
  const wording = editor.getByLabel("Article wording");
  await wording.fill("## Fees\n\nThe fee is ten dollars.");
  await wording.evaluate((e) => e.dispatchEvent(new FocusEvent("blur")));
  await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
  await expect(editor.getByLabel("Article heading")).toHaveValue("");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("## Fees\n\nThe fee is ten dollars.");
});

test("a section added to a new proposal comes back with its words after a reload", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/proposals");
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  const start = async () => {
    await page.getByRole("button", { name: "New proposal", exact: true }).click();
    await chooseSection(page.locator("dialog[open]").last(), "Sec. 2. Local Chapters");
    await page.getByRole("button", { name: "Change this section", exact: true }).click();
  };
  await start();
  await editor.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(editor.getByRole("group", { name: "Add another change" }), "Sec. 5. Meetings");
  await editor.getByRole("button", { name: "Add a new section after it" }).click();
  await editor.getByLabel("Section heading").fill("Remote meetings");
  await editor.getByLabel("Section wording").fill("Members may join by telephone.");
  await page.reload();
  await start();
  await expect(editor.getByLabel("Section heading")).toHaveValue("Remote meetings");
  await expect(editor.getByLabel("Section wording")).toHaveValue("Members may join by telephone.");
});

test("Put it back stands under the document the change was removed from", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.config.documents.push({ ...set.config.documents[0], id: "rules", title: "House Rules" });
    set.documents.push({ ...set.documents[0], id: "rules" });
    const at = set.documents[0].base.text.split("\n").indexOf("A quorum of the Executive Committee is one-fourth of its members.");
    proposal(json, "4.2").edits = {
      bylaws: [[at, at + 1, ["Quorum of the bylaws."]]],
      rules: [[at, at + 1, ["Quorum of the rules."]]],
    };
  });
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByRole("button", { name: "Remove this change" }).first().click();
  const back = dialog.getByRole("button", { name: "Put it back" });
  await expect(back).toBeFocused();
  const order = (await dialog.locator("h3.editor-doc, button").allTextContents()).map((t) => t.trim());
  expect(order.indexOf("Put it back")).toBeLessThan(order.indexOf("House Rules"));
  await back.click();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue(/Quorum of the bylaws\./);
});

test("a new article takes a heading line of its own level from the wording, not its first section's", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooseSection(chooser, "End of the document");
  await chooser.getByRole("button", { name: /Add a new article/ }).click();
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  const [heading, wording] = [editor.getByLabel("Article heading"), editor.getByLabel("Article wording")];
  await wording.fill("### Section 1. Name\n\nThe name.");
  await editor.getByLabel("Why?").fill("Add an article.");
  await expect(heading).toHaveValue("");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("The new article needs a heading.");
  expect(sent).toHaveLength(0);
  await wording.fill("## Fees\n\n### Section 1. Name\n\nThe name.");
  await heading.focus();
  await expect(heading).toHaveValue("Fees");
  await expect(wording).toHaveValue("### Section 1. Name\n\nThe name.");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("## Fees\n\n### Section 1. Name\n\nThe name.");
});

test("a paragraph between two changed ones joins them in one box", async ({ page }) => {
  await patch(page, (json) => {
    const base = birthdayParty(json).documents[0].base;
    const lines: string[] = base.text.split("\n");
    const at = lines.indexOf("A quorum of the Executive Committee is one-fourth of its members.");
    lines.splice(at, 1, "First old.", "", "Middle stays.", "", "Third old.");
    base.text = lines.join("\n");
    birthdayParty(json).proposals = [proposal(json, "4.2")];
    proposal(json, "4.2").edits = {
      bylaws: [
        [at, at + 1, ["First new."]],
        [at + 4, at + 5, ["Third new."]],
      ],
    };
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(dialog.getByRole("group", { name: "Add another change" }), "Sec. 5. Meetings");
  await dialog.getByRole("button", { name: "Change this section", exact: true }).click();
  await expect(dialog.getByText("Widened to take in the passage you chose.")).toBeVisible();
  const box = dialog.getByLabel("Your wording");
  await expect(box).toHaveCount(1);
  await box.fill((await box.inputValue()).replace("Middle stays.", "Middle new."));
  // The wider box is kept under lines of its own: a reload finds it again, and saving leaves nothing of it behind.
  await page.reload();
  await recordAction(page, "Edit");
  await expect(box).toHaveCount(1);
  await expect(box).toHaveValue(/Middle new\./);
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("First new.\n\nMiddle new.\n\nThird new.");
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")))).toEqual([]);
});

test("the chair records wording on a proposal that no longer fits the adopted text", async ({ page }) => {
  await patch(page, (json) => {
    const p = proposal(json, "4.2");
    p.behind = {
      onto: "adopted",
      result: "conflict",
      written: { bylaws: { base: birthdayParty(json).documents[0].base.text, edits: p.edits.bylaws } },
    };
    p.edits = { bylaws: [] };
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Record as agreed wording");
  const dialog = page.getByRole("dialog", { name: "Record agreed wording · #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Wording for the new text.");
  await dialog.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("Wording for the new text.");
});

test("the editor opened on a proposal that no longer fits the adopted text closes unasked while nothing is typed", async ({ page }) => {
  await patch(page, (json) => {
    const p = proposal(json, "4.2");
    p.behind = {
      onto: "adopted",
      result: "conflict",
      written: { bylaws: { base: birthdayParty(json).documents[0].base.text, edits: p.edits.bylaws } },
    };
    p.edits = { bylaws: [] };
  });
  await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Record as agreed wording");
  const dialog = page.getByRole("dialog", { name: "Record agreed wording · #4.2" });
  await expect(dialog.getByLabel("Your wording").first()).not.toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // A note alone is kept in no draft, so it asks.
  await recordAction(page, "Record as agreed wording");
  await dialog.getByLabel("Note (optional)").fill("Agreed at the March meeting.");
  await page.keyboard.press("Escape");
  await expect(dialog.getByText("Discard what you typed?")).toBeVisible();
  await dialog.getByRole("button", { name: "Discard wording" }).click();
  await expect(dialog).toHaveCount(0);
  // Typed on, it still asks.
  await recordAction(page, "Record as agreed wording");
  await dialog.getByLabel("Your wording").first().fill("Wording for the new text.");
  await page.keyboard.press("Escape");
  await expect(dialog.getByText("Discard what you typed?")).toBeVisible();
});

test("a locked editor on a proposal that no longer fits the adopted text has nothing to put back while nothing is typed", async ({
  page,
}) => {
  let open = false;
  await patch(page, (json) => {
    const p = proposal(json, "4.2");
    p.behind = {
      onto: "adopted",
      result: "conflict",
      written: { bylaws: { base: birthdayParty(json).documents[0].base.text, edits: p.edits.bylaws } },
    };
    p.edits = { bylaws: [] };
    if (open) voteOpenOn(json, "9", "4.2");
  });
  await mockWrites(page, [{ path: /\/edit$/, status: 409, json: { error: "amendment-pending" } }]);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Update");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Why?").fill("Why.");
  open = true;
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByText("The vote on #9, an amendment to this wording, is open.")).toBeVisible();
  await expect(dialog.getByLabel("Your wording").first()).toHaveAttribute("readonly", "");
  await expect(dialog.getByRole("button", { name: "Put the wording back" })).toHaveCount(0);
});

test("a new proposal's sheet starts in the wording; Tab goes Title, Why, Competing; a new option is focused", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/proposals");
  await page.getByRole("button", { name: "New proposal" }).click();
  await chooseSection(page.locator("dialog[open]").last(), "Sec. 2. Local Chapters");
  await page.getByRole("button", { name: "Change this section", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  await expect(dialog.getByLabel("Your wording")).toBeFocused();
  await dialog.getByLabel("Title").focus();
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Why?")).toBeFocused();
  await dialog.getByRole("button", { name: "Make a blank" }).click();
  await dialog.getByRole("button", { name: "Add an option" }).first().click();
  await expect(dialog.getByLabel(/^Option \d+$/).last()).toBeFocused();
});

test("a second tab says it is read-only above the first field", async ({ page, context }) => {
  const open = async (p: typeof page) => {
    await mockWrites(p);
    await signIn(p, MEMBER);
    await p.goto("/#/birthday-party/text");
    await selectSentence(p, "A quorum of the Executive Committee is one-fourth of its members.");
    await openFullEditor(p);
    return p.getByRole("region", { name: "Propose a change" });
  };
  await open(page);
  const dialog = await open(await context.newPage());
  const line = dialog.getByRole("alert").filter({ hasText: "open in another tab" });
  await expect(line).toBeVisible();
  const [at, field] = [await line.boundingBox(), await dialog.getByRole("textbox").first().boundingBox()];
  expect(at!.y).toBeLessThan(field!.y);
});

const CHARGE = "The charge shall be stated in writing to the member and to the Appeals Committee and shall otherwise remain confidential.";

/** From a "Cited in" row: the citing passage opens in the same draft, and its row goes once its wording is changed. */
const followCitation = async (dialog: Locator, summary: string) => {
  await expect(dialog.locator("details.cited")).toHaveCount(1);
  const line = dialog.locator("details.cited").filter({ hasText: summary });
  await line.getByText(summary, { exact: true }).click();
  await expect(line.getByRole("listitem")).toHaveText(/Art\. IX §4.*Every disciplinary case under Article IV, Section 7;/s);
  await line.getByRole("button", { name: "Add another change: Art. IX §4" }).click();
  const added = dialog.getByLabel(/^Your wording/).last();
  await expect(added).toHaveValue("(a) Every disciplinary case under Article IV, Section 7;");
  await expect(added).toBeFocused();
  // Open and untouched, it is still a place that cites the change.
  await expect(line).toHaveCount(1);
  await added.fill("(a) Every disciplinary case under Article IV;");
  await expect(line).toHaveCount(0);
};

test("the review says who cites a changed section, and opens that passage in the same draft", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, CHARGE);
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  await expect(dialog.locator("details.cited")).toHaveCount(0);
  await dialog
    .getByLabel(/^Your wording/)
    .first()
    .fill("The charge shall be stated in writing.");
  await expect(dialog.getByText("Cited in 1 other place", { exact: true })).toBeVisible();
  // Nothing cites Article V: its change adds no line, and the one there is says whose it is.
  await dialog.getByRole("button", { name: "Add another change", exact: true }).click();
  const chooser = dialog.getByRole("group", { name: "Add another change" });
  await chooseSection(chooser, "Sec. 1. State Chapters");
  await chooser.getByRole("button", { name: "Change this section" }).click();
  await dialog
    .getByLabel(/^Your wording/)
    .last()
    .fill("The Party charters one chapter in each state.");
  await followCitation(dialog, "Art. IV §7: cited in 1 other place");
});

test("a citing passage is found where the edited proposal has moved the lines", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #2" });
  await dialog.getByRole("button", { name: "Add another change", exact: true }).click();
  const chooser = dialog.getByRole("group", { name: "Add another change" });
  await chooseSection(chooser, "Sec. 7. Termination of Membership");
  await chooser.getByRole("button", { name: "Change this section" }).click();
  await dialog
    .getByLabel(/^Your wording/)
    .first()
    .fill("A member may be suspended.");
  await followCitation(dialog, "Art. IV §7: cited in 1 other place");
});

for (const [what, lines] of [
  ["strikes a sentence", []],
  ["adds a section to a cited article", null],
] as const)
  test(`an edit of a proposal that ${what} says who cites the place before anything is typed`, async ({ page }) => {
    await signIn(page, CHAIR);
    await patch(page, (json) => {
      const text = birthdayParty(json).documents[0].base.text.split("\n");
      const at = text.indexOf(CHARGE);
      const end = text.findIndex((l: string) => l.startsWith("## Article X "));
      proposal(json, "2").edits = { bylaws: [lines ? [at, at + 1, []] : [end, end, ["### Records", "The Secretary keeps them.", ""]]] };
    });
    await page.goto("/#/birthday-party/p/2");
    await recordAction(page, "Edit");
    const dialog = page.getByRole("dialog", { name: "Edit #2" });
    await expect(dialog.getByLabel(/^Your wording/)).toHaveCount(1);
    await expect(dialog.getByText("Cited in 1 other place", { exact: true })).toBeVisible();
  });
