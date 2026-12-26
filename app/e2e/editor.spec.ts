import { expect, test } from "@playwright/test";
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
  voteOpenOn,
  recordAction,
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
  await expect(dialog.getByRole("alert")).toHaveText("The text changed after you selected this passage. Cancel and select it again.");
  await expect(save).toBeDisabled();
  await expect(wording).toHaveValue(draft);
  expect(sent).toHaveLength(0);
});

test("amend and save", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await expect(dialog).toBeVisible();
  const editor = dialog.locator("section[aria-label='Proposal editor']");
  const para = editor.getByLabel("Your wording").first();
  await para.fill(`${await para.inputValue()}\nAdditional sentence for e2e.`);
  await expect(dialog.getByText("Additional sentence for e2e.")).toBeVisible();
  await dialog.getByLabel("Justification").fill("Because the committee asked.");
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
  expect(Object.keys(sent[0]!.body).sort()).toEqual(["changes", "parent", "sections", "set", "title"]);
});

test("filing from the card's full editor asks for a title, and once for a missing reason", async ({ page }) => {
  const writes = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await page.locator(".selection-menu").getByRole("button", { name: "Change this" }).click();
  await page.getByRole("button", { name: "Open in the full editor" }).click();
  const dialog = page.getByRole("region", { name: "Propose a change" });
  await expect(dialog.getByRole("textbox", { name: "Justification" })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const wording = dialog.getByLabel(/^Your wording/).first();
  await wording.fill((await wording.inputValue()).replace("one-fourth", "one-third"));
  await dialog.getByLabel("Title").fill("One-third quorum");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("No reasons given.");
  expect(writes).toHaveLength(0);
  await dialog.getByRole("button", { name: "Add reasons" }).click();
  await expect(dialog.getByRole("textbox", { name: "Justification" })).toBeFocused();
  await dialog.getByRole("textbox", { name: "Justification" }).fill("Fixes a typo.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]?.body["sections"]).toEqual([{ heading: "Justification", text: "Fixes a typo." }]);
});

for (const dismissal of ["Close", "Cancel", "Escape"]) {
  test(`${dismissal} closes editor and allows reopening`, async ({ page }) => {
    await mockWrites(page);
    await signIn(page, CHAIR);
    await page.goto("/#/birthday-party/p/4.2");
    const opener = page.getByRole("button", { name: "Amend", exact: true }).first();
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
    await expect(dialog).toBeVisible();
    if (dismissal === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: dismissal, exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await expect(dialog).toBeVisible();
  });
}

test("failed amendment preserves draft and displays error", async ({ page }) => {
  await mockWrites(page, [{ path: "/api/propose", status: 409, json: { error: "stale-base" } }]);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Draft wording that must survive failure.");
  await dialog.getByLabel("Title").fill("Draft title");
  await dialog.getByLabel("Justification").fill("Kept too.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toContainText("text this was written on has changed");
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("Draft wording that must survive failure.");
  await expect(dialog.getByLabel("Title")).toHaveValue("Draft title");
  await expect(dialog.getByLabel("Justification")).toHaveValue("Kept too.");
});

test("a stale edit says someone changed it and retains the draft, including after a reload", async ({ page }) => {
  await mockWrites(page, [{ path: /\/edit$/, status: 409, json: { error: "stale-revision" } }]);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").first().fill("My retained draft.");
  await dialog.getByLabel("Justification").fill("Why.");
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
  await dialog.getByLabel("Justification").fill("Why.");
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
  await dialog.getByLabel("Justification").fill("Why.");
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
  await dialog.getByLabel("Justification").fill("Why.");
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
  await dialog.getByLabel("Justification").fill("Why.");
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

const insertedArticle = "## Inserted article\n\nInserted rule.";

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
  await expect(chooser.getByRole("button", { name: /^Change this/ })).toHaveCount(0);
  await chooser.getByRole("button", { name: "Rename this heading" }).click();
  await expect(page.getByLabel(/^New name for/)).toHaveValue("First article");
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
  await expect(editor.getByRole("alert")).toContainText("No reasons given. Justification must be added before the report can be published");
  await expect(editor.getByLabel("Justification")).toBeFocused();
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
  await editor.getByLabel("Justification").fill("Because.");
  await expect(editor.getByRole("alert")).toHaveCount(0);
  await editor.getByLabel("Justification").fill("");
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
    await editor.getByLabel("Justification").fill("Add a rule.");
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
  for (const section of snap.config.template.filter((t: any) => t.required)) await expect(dialog.getByLabel(section.heading)).toBeVisible();
  await expect(dialog.getByLabel("Title", { exact: true })).toBeVisible();
  // The Worker gives a proposal its id: there is nothing to type.
  await expect(dialog.getByLabel("Id", { exact: true })).toHaveCount(0);
  await dialog.getByLabel("Your wording").first().fill("New proposed quorum wording.");
  await dialog.getByRole("button", { name: "Show full article" }).click();
  await dialog.getByRole("button", { name: "Show full document" }).click();
  await dialog.getByRole("button", { name: "Show affected section" }).click();
  await dialog.getByLabel("Title").fill("Quorum wording");
  await dialog.getByLabel("Justification").fill("A smaller quorum.");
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
  await dialog.getByLabel("Justification").fill("Why.");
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
  await expect(dialog.getByRole("region", { name: "Preview of this motion" })).toContainText("Regular meetings of the Executive Committee");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Cancel" }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  await page.screenshot({ path: "/tmp/slice8-shots/long-quote-360-reduced.png" });
});

test("preview shows context and expands without changing wording", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const dialog = page.getByRole("region", { name: "Propose a change" });
  const wording = dialog.getByLabel("Your wording").first();
  const value = await wording.inputValue();
  const preview = dialog.getByRole("region", { name: "Preview of this motion" });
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
  const added = dialog.getByRole("region", { name: "Preview of this motion" }).locator("p", { has: page.locator("ins") });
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
  const pane = page.getByRole("region", { name: "Propose a change" }).getByRole("region", { name: "Preview of this motion" });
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
  const pane = dialog.getByRole("region", { name: "Preview of this motion" });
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
  const before = await pane.evaluate((el) => el.scrollTop);
  const wording = dialog.getByLabel("Your wording").first();
  await wording.fill((await wording.inputValue()) + " Added sentence.");
  expect(Math.abs((await pane.evaluate((el) => el.scrollTop)) - before)).toBeLessThan(2);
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
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  const wording = dialog.getByLabel("Your wording").first();
  await expect(wording).not.toHaveValue("");
  await wording.fill(`${await wording.inputValue()} An appended change.`);
  const pane = dialog.getByRole("region", { name: "Preview of this motion" });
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

test("someone not signed in who selects wording is sent to sign in, not to a dead form", async ({ page }) => {
  await page.route("**/api/whoami", (route) => route.fulfill({ status: 401, json: { error: "missing" } }));
  let login = 0;
  await page.route("**/api/login", (route) => {
    login += 1;
    return route.fulfill({ contentType: "text/html", body: "<!doctype html>login" });
  });
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await page.locator(".selection-menu").getByRole("button", { name: "Change this" }).click();
  await expect.poll(() => login).toBe(1);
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
  await dialog.getByLabel("Justification").fill("Why.");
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
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Once only.");
  await dialog.getByLabel("Justification").fill("Because.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toContainText("could not be confirmed");
  await expect(dialog.getByRole("button", { name: "Amend #4.2" })).toBeDisabled();
  expect(sent).toHaveLength(1);
  await dialog.getByRole("button", { name: "Check the record" }).click();
  await expect(dialog.getByRole("button", { name: "Amend #4.2" })).toBeEnabled();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("Once only.");
});

test("amending under a parent that is behind is stopped with the reason, before anything is sent", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.2"), { behind: { onto: "adopted", result: "rebased" } });
  });
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Under a stale parent.");
  await dialog.getByLabel("Justification").fill("Because.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toContainText("#4.2 is behind: update it first");
  expect(sent).toHaveLength(0);
});

test("an amendment with no title gets one, and Make a blank asks what is chosen with options kept apart", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Pay a fee of X dollars.");
  await dialog.getByLabel("Justification").fill("Because.");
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
  expect(sent[0]!.body["title"]).toBe("Amendment to #4.2: Article XI");
});

test("the blank card adds and removes options, starts over when opened again, and Cancel returns to the wording", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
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
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Pay a fee of X dollars.");
  await dialog.getByLabel("Justification").fill("Because.");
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
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Saved once.");
  await dialog.getByLabel("Justification").fill("Because.");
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
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Once only.");
  await dialog.getByLabel("Justification").fill("Because.");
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
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Once only.");
  await dialog.getByLabel("Justification").fill("Because.");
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
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Your wording").first().fill("Saved once.");
  await dialog.getByLabel("Justification").fill("Because.");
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
  await expect(dialog.getByText(/Justification must be added before the report can be published/)).toHaveCount(0);
  await expect(dialog.getByRole("textbox", { name: "Extra", exact: true })).toHaveCount(2);
  await dialog.getByRole("textbox", { name: "Title", exact: true }).fill("Updated title");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["sections"]).toEqual([
    { heading: "Justification", text: "The second occurrence supplies the reason." },
    { heading: "Extra", text: "First detail." },
    { heading: "Extra", text: "Second detail." },
  ]);
});
