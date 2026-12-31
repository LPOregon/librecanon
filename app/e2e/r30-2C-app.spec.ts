import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, chooseSection, mockWrites, ownerOf, patch, proposal, recordAction, selectSentence, signIn } from "./helpers";

// What becomes of words typed in the editor and on the text while the record moves under them (SPEC §9 Behind?, Typing on the Text screen).
const AUTHOR = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const MEMBER = { name: "Member", roles: { "birthday-party": "member" } };
const QUORUM = "A quorum of the Executive Committee is one-fourth of its members.";

/** 4.2 open for its author's edit; `move` changes the record from the next read on. */
async function editing(page: Page, move: (json: any, p: any) => void) {
  const sent = await mockWrites(page);
  await signIn(page, AUTHOR);
  let moved = false;
  await patch(page, (json) => {
    if (!moved) return;
    json.revision++;
    move(json, proposal(json, "4.2"));
  });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  return {
    sent,
    dialog,
    save: dialog.getByRole("button", { name: "Save edit" }),
    /** The next read brings the change; `moveOn` also makes that read happen. */
    moveNext: () => void (moved = true),
    moveOn: async () => {
      moved = true;
      const read = page.waitForResponse("**/data/snapshot.json");
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await read;
    },
  };
}
/** The adopted text corrected far from 4.2, which is placed on it as it was. */
const corrected = (json: any, p: any) => {
  const { base } = birthdayParty(json).documents[0];
  base.sha = "f".repeat(64);
  base.text = base.text.replace(QUORUM, QUORUM.replace("one-fourth", "one-fifth"));
  Object.assign(p, { revision: p.revision + 1, restatedAt: "2027-01-05T00:00:00Z" });
};

test("a reason typed while the adopted text is corrected is saved without a question", async ({ page }) => {
  const { sent, dialog, save, moveOn } = await editing(page, corrected);
  await dialog.getByLabel("Why?").fill("The reason I came to write.");
  await moveOn();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["sections"]).toEqual(expect.arrayContaining([expect.objectContaining({ text: "The reason I came to write." })]));
  // No wording was touched, so none is sent: the stored one stands.
  expect(sent[0]!.body).not.toHaveProperty("changes");
  await expect(page.locator(".toast", { hasText: "Saved." })).toBeVisible();
});

test("a title the chair gave meanwhile stands under a reason typed by the author", async ({ page }) => {
  const { sent, dialog, save, moveOn } = await editing(page, (_, p) =>
    Object.assign(p, { wordingFrom: p.revision, revision: p.revision + 1, title: "The chair's title" }),
  );
  await dialog.getByLabel("Why?").fill("The reason I came to write.");
  await moveOn();
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toMatchObject({ title: "The chair's title" });
  expect(sent[0]!.body["sections"]).toEqual(expect.arrayContaining([expect.objectContaining({ text: "The reason I came to write." })]));
});

test("wording typed while the adopted text is corrected goes on to the new text with one press", async ({ page }) => {
  const { sent, dialog, save, moveOn } = await editing(page, corrected);
  await dialog.getByLabel("Your wording").first().fill("My own words for this rule.");
  await dialog.getByLabel("Why?").fill("My reason.");
  await moveOn();
  await expect(dialog.getByRole("alert")).toContainText("The adopted text changed while you were typing.");
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "Update and keep my words" }).click();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("My own words for this rule.");
  await expect(dialog.getByLabel("Why?")).toHaveValue("My reason.");
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("My own words for this rule.");
  expect(sent[0]!.body["changes"][0].text).toContain("one-fifth");
});

test("a proposal somebody else edited meanwhile is never saved over", async ({ page }) => {
  const { sent, dialog, save, moveOn } = await editing(page, (_, p) =>
    Object.assign(p, { revision: p.revision + 1, wordingRevision: p.revision + 1, body: [{ heading: "Justification", text: "Theirs." }] }),
  );
  await dialog.getByLabel("Why?").fill("Mine.");
  await moveOn();
  await expect(dialog.getByRole("alert")).toContainText("#4.2 changed while you were typing.");
  await expect(save).toBeDisabled();
  expect(sent).toHaveLength(0);
});

test("a reason typed alone is asked about on Cancel and comes back after a reload", async ({ page }) => {
  const { dialog } = await editing(page, () => {});
  await dialog.getByLabel("Why?").fill("The reason I came to write.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Discard what you typed?");
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await page.reload();
  await recordAction(page, "Edit");
  await expect(dialog.getByLabel("Why?")).toHaveValue("The reason I came to write.");
});

const card = (page: Page) => page.getByRole("region", { name: "Your change" });
async function typing(page: Page, role: () => string | undefined) {
  const sent = await mockWrites(page, [{ path: "/api/propose", status: 403, json: { error: "forbidden" } }]);
  await signIn(page, MEMBER);
  await page.route("**/api/session", (route) => {
    const now = role();
    return route.fulfill({
      json: { name: MEMBER.name, admin: false, roles: now ? { "birthday-party": now } : {}, activityOwner: ownerOf("e2e@example.org") },
    });
  });
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, QUORUM);
  await page.locator(".selection-menu").getByRole("button", { name: "Change this" }).click();
  await page.getByRole("textbox", { name: "Wording of this paragraph" }).fill("A quorum is one third.");
  return sent;
}

test("a member made an alternate meanwhile sends the same words as suggested wording", async ({ page }) => {
  let role = "member";
  const sent = await typing(page, () => role);
  role = "alternate";
  await card(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(card(page)).toContainText("You are an alternate now. Your words are kept: send them as suggested wording.");
  await card(page).getByRole("button", { name: "Suggest", exact: true }).click();
  await expect.poll(() => sent.at(-1)?.path).toBe("/api/passage-ideas");
  expect(sent.at(-1)!.body["draft"].changes[0].text).toContain("A quorum is one third.");
});

test("somebody left without a role keeps the words and can send nothing", async ({ page }) => {
  let role: string | undefined = "member";
  await typing(page, () => role);
  role = undefined;
  await card(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(card(page)).toContainText("You have no role on this committee now.");
  await expect(card(page).getByRole("button", { name: "Propose", exact: true })).toBeDisabled();
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toHaveValue("A quorum is one third.");
});

test("Discard on the text asks before words are lost, and not where there are none", async ({ page }) => {
  await typing(page, () => "member");
  await card(page).getByRole("button", { name: "Discard", exact: true }).click();
  await expect(card(page).getByRole("alert")).toContainText("Discard what you typed?");
  await card(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toHaveValue("A quorum is one third.");
  await card(page).getByRole("button", { name: "Discard", exact: true }).click();
  await card(page).getByRole("button", { name: "Discard wording" }).click();
  await expect(card(page)).toHaveCount(0);
});

test("a reason of two paragraphs keeps its break, and the title box takes no hidden characters", async ({ page }) => {
  await typing(page, () => "member");
  const why = card(page).getByLabel(/^Why\?/);
  await why.fill("One.\n\nTwo.");
  await expect(why).toHaveValue("One.\n\nTwo.");
  await card(page).getByRole("button", { name: "Change title" }).click();
  await card(page).getByLabel("Title").fill("Quo\u200Brum");
  await expect(card(page).getByLabel("Title")).toHaveValue("Quorum");
});

test("Remove this change is as wide as its words, and is put back where it stood", async ({ page }) => {
  const { dialog } = await editing(page, () => {});
  await dialog.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(dialog, "Sec. 6. Resignation from Membership");
  await dialog.getByRole("button", { name: /^Change this/ }).click();
  const remove = dialog.getByRole("button", { name: "Remove this change" }).last();
  const [button, box] = [await remove.boundingBox(), await dialog.getByRole("group", { name: "Change 2" }).boundingBox()];
  expect(button!.width).toBeLessThan(box!.width / 2);
  await remove.click();
  await expect(dialog.getByRole("button", { name: "Put it back" })).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Put it back" })).toBeInViewport();
});

test("the preview opens on the proposal's change, and comes to a new section's words as they are begun", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  const { dialog } = await editing(page, () => {});
  const preview = dialog.getByRole("region", { name: "Preview of this proposal" });
  await expect(dialog.getByText("Nothing changed in this edit yet.")).toBeVisible();
  const inPane = (words: string) =>
    preview.evaluate((pane, text) => {
      const box = pane.getBoundingClientRect();
      return [...pane.querySelectorAll("ins")].some((el) => {
        const at = el.getBoundingClientRect();
        return el.textContent!.includes(text) && at.bottom > box.top && at.top < box.bottom;
      });
    }, words);
  await expect.poll(() => inPane("")).toBe(true);
  await dialog.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(dialog, "Sec. 6. Resignation from Membership");
  await dialog.getByRole("button", { name: "Add a new section after it" }).click();
  await dialog.getByLabel("Section heading").fill("Porcupines");
  await expect.poll(() => inPane("Porcupines")).toBe(true);
});

/** #7, its author's own, typed on in the text; from `demote` on they are an alternate. */
async function onOwn(page: Page) {
  let role = "member";
  const sent = await mockWrites(page, [{ path: /\/edit$/, status: 403, json: { error: "forbidden" } }]);
  await signIn(page, AUTHOR);
  await page.route("**/api/session", (route) =>
    route.fulfill({
      json: { name: AUTHOR.name, admin: false, roles: { "birthday-party": role }, activityOwner: ownerOf("e2e@example.org") },
    }),
  );
  await page.route("**/api/passage-ideas?*", (route) =>
    new URL(route.request().url()).searchParams.has("doc")
      ? route.fulfill({ json: { dataVersion: 1, ideas: [] } })
      : route.fulfill({
          json: {
            dataVersion: 1,
            idea: null,
            revision: 1,
            wordingFrom: 1,
            lock: "draft",
            proposer: "self",
            canEdit: false,
            canDismiss: false,
            canFile: false,
            canResolve: false,
            canSuggest: true,
            replies: [],
            suggestions: [],
          },
        }),
  );
  await page.goto("/#/birthday-party/text");
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  await page.locator('.doc ins[data-owners="7"]').first().click();
  const box = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await box.fill((await box.inputValue()).replace("Ten days", "Twenty days"));
  return { sent, box, demote: () => void (role = "alternate") };
}

test("a title typed with the wording is not dropped by a changed role: it is shown, and the person presses", async ({ page }) => {
  const { sent, box, demote } = await onOwn(page);
  await card(page).getByRole("button", { name: "Change title" }).click();
  await card(page).getByLabel("Title").fill("My own title");
  demote();
  await card(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(card(page)).toContainText(
    "You are an alternate now. Your words can go as suggested wording, which carries no title and no reason.",
  );
  await expect(card(page).locator("blockquote")).toHaveText("My own title");
  const kept = () => page.evaluate(() => Object.values(localStorage).filter((v) => String(v).includes("My own title")).length);
  expect(await kept()).toBe(1);
  await card(page).getByRole("button", { name: "Send the wording as a suggestion instead" }).click();
  await expect(box).toHaveValue(/Twenty days/);
  await card(page)
    .getByRole("button", { name: /^Suggest to/ })
    .click();
  await expect.poll(() => sent.at(-1)?.path).toBe("/api/wording-suggestions");
});

test("wording alone goes on as a suggestion by itself when the role changes", async ({ page }) => {
  const { demote } = await onOwn(page);
  demote();
  await card(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(card(page)).toContainText("You are an alternate now. Your words are kept: send them as suggested wording.");
  await expect(card(page).getByRole("button", { name: /^Suggest to/ })).toBeEnabled();
});

test("a change left out of a suggestion stays in the editor, is named, and is all that a second one sends", async ({ page }) => {
  let role = "member";
  const sent = await typing(page, () => role);
  const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await field.fill(QUORUM.replace("A quorum", "The quorum").replace("one-fourth", "one-third"));
  await card(page).getByRole("button", { name: "Open in the full editor" }).click();
  const editor = page.getByRole("region", { name: "Propose a change" });
  await editor.getByLabel("Why?").fill("Because.");
  await editor.getByRole("checkbox", { name: /one-third/ }).uncheck();
  role = "alternate";
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await editor.getByRole("button", { name: "Suggest", exact: true }).click();
  await expect(editor).toContainText("Sent to the chair. Not sent, and still here: “one-third”.");
  const first = sent.at(-1)!;
  expect(first.path).toBe("/api/passage-ideas");
  expect(first.body["draft"].changes[0].text).toContain("The quorum of the Executive Committee is one-fourth");
  await editor.getByRole("button", { name: "Suggest", exact: true }).click();
  await expect(editor).toHaveCount(0);
  const second = sent.at(-1)!;
  expect(second.body["draft"].changes[0].text).toContain("A quorum of the Executive Committee is one-third");
  expect(second.body["ideaId"]).not.toBe(first.body["ideaId"]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")))).toEqual([]);
});

/** 4.2 reworded by somebody else, in the very words its author has open. */
const reworded = (_: any, p: any) => {
  p.edits.bylaws[0][2] = ["Somebody else's words."];
  Object.assign(p, { revision: p.revision + 1, wordingRevision: p.revision + 1 });
};

test("wording never typed on is not said to be the person's own after an update", async ({ page }) => {
  const { dialog, moveOn } = await editing(page, reworded);
  await dialog.getByLabel("Why?").fill("The reason I came to write.");
  await page.reload();
  await recordAction(page, "Edit");
  await expect(dialog.getByLabel("Why?")).toHaveValue("The reason I came to write.");
  await moveOn();
  await dialog.getByRole("button", { name: "Update and keep my words" }).click();
  await expect(dialog.getByLabel("Why?")).toHaveValue("The reason I came to write.");
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue(/Somebody else's words\./);
  await expect(dialog).not.toContainText("compare them");
});

test("a reason typed alone is listed without the paragraph beside it once the text has changed", async ({ page }) => {
  const { dialog, moveNext } = await editing(page, reworded);
  await dialog.getByLabel("Why?").fill("The reason I came to write.");
  moveNext();
  await page.goto("/#/birthday-party/text");
  await page.reload();
  await expect(page.getByLabel(/^You typed this on #4\.2 before it changed/)).toHaveValue("The reason I came to write.");
});

test("a card that cannot go on as a suggestion says what is in the way", async ({ page }) => {
  let role = "member";
  await typing(page, () => role);
  await page.evaluate(() => {
    for (const [k, v] of Object.entries(localStorage))
      if (k.startsWith("librecanon/draft/") && k.includes("/new/"))
        localStorage.setItem(k.replace("/new/", "/idea/"), String(v).replace("A quorum is one third.", "Other words."));
  });
  role = "alternate";
  await card(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(card(page)).toContainText("This browser already holds other suggested wording for this paragraph.");
  await expect(card(page).getByRole("button", { name: "Send the wording as a suggestion instead" })).toBeEnabled();
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toHaveValue("A quorum is one third.");
});

test("a suggestion from the full editor is not sent without the competing version chosen for it", async ({ page }) => {
  let role = "member";
  const sent = await typing(page, () => role);
  await card(page).getByRole("button", { name: "Open in the full editor" }).click();
  const editor = page.getByRole("region", { name: "Propose a change" });
  await editor.getByLabel("Why?").fill("Because.");
  await editor.getByLabel("Competing version of").selectOption({ index: 1 });
  role = "alternate";
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await editor.getByRole("button", { name: "Suggest", exact: true }).click();
  await expect(editor.getByRole("alert").filter({ hasText: "cannot carry" })).toContainText("a competing version");
  expect(sent.filter((s) => s.path === "/api/passage-ideas")).toHaveLength(0);
});
