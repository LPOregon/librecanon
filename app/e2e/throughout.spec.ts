import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  birthdayParty,
  chooseSection,
  fullEditor,
  mockWrites,
  openFullEditor,
  patch,
  proposal,
  recordAction,
  selectSentence,
  signIn,
} from "./helpers";

// Replace throughout (SPEC §9 Coordinated changes). `birthday-party` has "Secretary" in 13 places, one of them a heading.
const MEMBER = { name: "Member", roles: { "birthday-party": "member" } };
// The author of #4.2, who alone is offered Edit.
const CHAIR = { name: "Wren Ashby", roles: { "birthday-party": "chair" } };
const QUORUM = "A quorum of the Executive Committee is one-fourth of its members.";
const RESIGN = "A member may resign at any time by written notice to the Secretary.";
const KEEPS = "The Secretary keeps the Party's governing documents and official records";
const WITHIN =
  "Within ten days of any change, a chapter must give the Secretary its current governing documents and the minutes that recorded the change.";
const NOTICE = "The Secretary shall give sustaining and emeritus members sixty days' notice of the time and place.";

const KEPT = "22222222-2222-4222-8222-222222222222";

type Doc = { id: string; base: { text: string } };
const fixture = (): { sets: Array<{ id: string; documents: Doc[]; proposals: Array<{ id: string; edits: Record<string, any> }> }> } =>
  JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8"));
const linesOf = (set: string, doc: string): string[] =>
  fixture()
    .sets.find((s) => s.id === set)!
    .documents.find((d) => d.id === doc)!
    .base.text.split("\n");
/** Every whole `word` replaced, but on the lines that hold `keep`. */
const replaced = (lines: string[], word: string, to: string, keep?: string): string =>
  lines.map((l) => (keep && l.includes(keep) ? l : l.replace(new RegExp(`\\b${word}\\b`, "g"), to))).join("\n");

const region = (page: Page) => page.getByRole("region", { name: "Propose a change" });
const panel = (editor: Locator) => editor.getByRole("group", { name: "Replace throughout" });
const boxes = (editor: Locator) => editor.getByLabel(/^Your wording/).filter({ visible: true });
/** What the wording boxes hold, in the order they stand. */
const values = (editor: Locator) => () => boxes(editor).evaluateAll((all) => all.map((e) => (e as HTMLTextAreaElement).value));
const drafts = (page: Page) =>
  page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([k]) => k.startsWith("librecanon/draft/"))
      .map(([, v]) => JSON.parse(v as string) as { text: string; filingKey?: string }),
  );

async function openOn(page: Page, sentence: string) {
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, sentence);
  await fullEditor(page);
  await expect(region(page)).toBeVisible();
}

async function find(editor: Locator, words: string, to = "") {
  if (!(await panel(editor).isVisible())) await editor.getByRole("button", { name: "Replace throughout" }).click();
  await panel(editor).getByRole("textbox", { name: "Find", exact: true }).fill(words);
  await panel(editor).getByRole("textbox", { name: "Replace with" }).fill(to);
  await panel(editor).getByRole("button", { name: "Find", exact: true }).click();
}

const replace = (editor: Locator, places: number) =>
  panel(editor)
    .getByRole("button", { name: `Replace ${places} places` })
    .click();

const sentChanges = async (sent: Awaited<ReturnType<typeof mockWrites>>) => {
  await expect.poll(() => sent.filter((s) => s.path === "/api/propose").length).toBe(1);
  return sent.find((s) => s.path === "/api/propose")!.body["changes"] as Array<{ doc: string; text: string }>;
};

test("an unticked place stays, and the others are saved exactly", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  await openOn(page, QUORUM);
  const editor = region(page);
  await find(editor, "Secretary", "Clerk");
  await expect(panel(editor).getByRole("status")).toContainText("13 places found.");
  await panel(editor)
    .getByRole("checkbox", { name: /written notice to the/ })
    .uncheck();
  await replace(editor, 12);
  await expect(panel(editor)).toHaveCount(0);
  await expect(editor.getByText("Replaced 12 times in 10 passages.")).toBeVisible();
  await expect(editor.getByRole("button", { name: "Undo", exact: true })).toBeFocused();
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  const changes = await sentChanges(sent);
  expect(changes).toHaveLength(1);
  expect(changes[0]!.text).toBe(replaced(linesOf("birthday-party", "bylaws"), "Secretary", "Clerk", RESIGN));
});

test("the same from Amend, on the amended proposal's text", async ({ page }) => {
  await signIn(page, CHAIR);
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const editor = page.getByRole("dialog", { name: "Amend #4.2" });
  await editor.getByLabel("Title").fill("Call the Secretary the Clerk");
  await editor.getByRole("textbox", { name: "Why?" }).fill("One name for the office.");
  await find(editor, "Secretary", "Clerk");
  await panel(editor)
    .getByRole("checkbox", { name: /written notice to the/ })
    .uncheck();
  await replace(editor, 12);
  await editor.getByRole("button", { name: "Amend #4.2" }).click();
  const [change] = await sentChanges(sent);
  const amended = [...linesOf("birthday-party", "bylaws")];
  const edits = fixture().sets[0]!.proposals.find((p) => p.id === "4.2")!.edits["bylaws"] as [number, number, string[]][];
  for (const [start, end, lines] of [...edits].reverse()) amended.splice(start, end - start, ...lines);
  expect(change!.text).toBe(replaced(amended, "Secretary", "Clerk", RESIGN));
});

test("both documents of a set go in one save", async ({ page }) => {
  await signIn(page, { name: "Chair", roles: { "lp-national": "chair" } });
  const sent = await mockWrites(page);
  await page.goto("/#/lp-national");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooseSection(chooser, "Section 1");
  await chooser.getByRole("button", { name: "Change this section" }).click();
  const editor = page.getByRole("dialog", { name: /New proposal|Propose/ });
  await editor.getByLabel("Title").fill("Say nominee");
  await editor.getByRole("textbox", { name: "Why?" }).fill("One word for it.");
  await find(editor, "candidate", "nominee");
  await panel(editor)
    .getByRole("button", { name: /^Replace \d+ places$/ })
    .click();
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  const changes = await sentChanges(sent);
  expect(changes.map((c) => c.doc).sort()).toEqual(["bylaws", "special-rules"]);
  for (const c of changes) expect(c.text).toBe(replaced(linesOf("lp-national", c.doc), "candidate", "nominee"));
});

test("with nothing to put there the places are found, and one opens its passage", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOn(page, QUORUM);
  const editor = region(page);
  await find(editor, "Secretary");
  await expect(panel(editor).getByRole("status")).toContainText("13 places found.");
  await expect(panel(editor).getByRole("checkbox", { name: "Ignore capitals" })).toHaveCount(1);
  await expect(panel(editor).getByRole("checkbox")).toHaveCount(1);
  await panel(editor)
    .getByRole("button", { name: /written notice to the Secretary/ })
    .click();
  await expect(boxes(editor)).toHaveCount(2);
  await expect(page.locator("textarea:focus")).toHaveValue(new RegExp(`^${RESIGN}`));
  // The panel stays open, and the same place now leads to its box.
  await panel(editor)
    .getByRole("button", { name: /written notice to the Secretary/ })
    .click();
  await expect(boxes(editor)).toHaveCount(2);
  await expect(page.locator("textarea:focus")).toHaveValue(new RegExp(`^${RESIGN}`));
  await panel(editor).getByRole("textbox", { name: "Find", exact: true }).fill("Secretar");
  await expect(panel(editor).getByText("13 places found.")).toHaveCount(0);
});

test("a replacement with double brackets is refused", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOn(page, QUORUM);
  const editor = region(page);
  await find(editor, "Secretary");
  await panel(editor).getByRole("textbox", { name: "Replace with" }).fill("[[officer]]");
  await expect(panel(editor).getByText("Write the value without double brackets.")).toBeVisible();
  await expect(panel(editor).getByRole("button", { name: "Find", exact: true })).toBeDisabled();
});

/** The quorum sentence's paragraph, opened in place, with a sentence typed after what it says. */
async function typedOnQuorum(page: Page, added: string): Promise<string> {
  await openOn(page, QUORUM);
  const box = boxes(region(page)).first();
  const words = `${await box.inputValue()} ${added}`;
  await box.fill(words);
  return words;
}

/** #4.2 changes one line of each of these, so an Edit of it opens a box on each line alone. */
const reworded = (page: Page, ...changes: Array<[line: string, to: string]>) =>
  patch(page, (json) => {
    const lines: string[] = birthdayParty(json).documents[0].base.text.split("\n");
    proposal(json, "4.2").edits = {
      bylaws: changes.map(([line, to]) => [lines.indexOf(line), lines.indexOf(line) + 1, [to]]).sort((a, b) => Number(a[0]) - Number(b[0])),
    };
  });

async function editFour(page: Page): Promise<Locator> {
  await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  return page.getByRole("dialog", { name: "Edit #4.2" });
}

/**
 * One change typed on the quorum paragraph and on one sentence of the Secretary's, as a passage opened from a suggestion leaves it:
 * a box on part of a paragraph, with the filing key of a Propose that was not answered.
 */
async function openOnPart(page: Page): Promise<Locator> {
  await mockWrites(page);
  await signIn(page, MEMBER);
  await typedOnQuorum(page, "Typed on the quorum.");
  const at = linesOf("birthday-party", "bylaws").indexOf(WITHIN);
  await page.evaluate(
    ({ at, words, kept }) => {
      const key = Object.keys(localStorage).find((k) => k.startsWith("librecanon/draft/"))!;
      const part = { text: `${words} Typed on a sentence.`, ground: words, with: key, span: [at, at + 1], filingKey: kept };
      localStorage.setItem(key.replace(/\/\d+-\d+\//, `/${at}-${at + 1}/`), JSON.stringify(part));
    },
    { at, words: WITHIN, kept: KEPT },
  );
  await page.reload();
  await openOn(page, QUORUM);
  await expect(boxes(region(page))).toHaveCount(2);
  return region(page);
}

test("a box on part of a paragraph is widened, and Undo puts it back with its filing key", async ({ page }) => {
  const editor = await openOnPart(page);
  const keys = () => drafts(page).then((all) => all.map((d) => d.filingKey).filter(Boolean));
  const before = await values(editor)();
  await find(editor, "Secretary", "Clerk");
  await replace(editor, 13);
  await expect
    .poll(values(editor))
    .toContainEqual(expect.stringMatching(/The Clerk keeps[^]*give the Clerk[^]*Typed on a sentence\.[^]*The Clerk shall bring/));
  await expect.poll(keys).toEqual([KEPT]);
  await editor.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(values(editor)).toEqual(before);
  await expect(editor.getByRole("button", { name: "Replace throughout" })).toBeFocused();
  await expect.poll(() => drafts(page).then((all) => all.length)).toBe(2);
  await expect.poll(keys).toEqual([KEPT]);
});

test("Undo keeps the filing key of a Propose that was not answered", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page);
  const keys: string[] = [];
  await page.route("**/api/propose", (route) => {
    keys.push(route.request().postDataJSON().filingKey);
    return route.abort();
  });
  // Asked before it is sent again: it did not land.
  await page.route("**/api/filing?*", (route) => route.fulfill({ json: { filing: null } }));
  await typedOnQuorum(page, "Typed here.");
  const editor = region(page);
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(editor.getByRole("button", { name: "Check the record" })).toBeVisible();
  const [key] = keys;
  const stored = () => drafts(page).then((all) => all.map((d) => d.filingKey).filter(Boolean));
  await find(editor, "Secretary", "Clerk");
  await replace(editor, 13);
  await expect.poll(stored).toEqual([key]);
  await editor.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => drafts(page).then((all) => all.map((d) => d.filingKey))).toEqual([key]);
  await editor.getByRole("button", { name: "Check the record" }).click();
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  // Sent again, it is the same filing.
  await expect.poll(() => keys).toEqual([key, key]);
});

test("a change removed from an Edit holds its places", async ({ page }) => {
  await reworded(page, [RESIGN, "Resignation, reworded."], [QUORUM, "Quorum, reworded."]);
  const editor = await editFour(page);
  await editor.getByRole("button", { name: "Remove this change" }).first().click();
  await find(editor, "Secretary", "Clerk");
  const held = panel(editor).getByRole("checkbox", { name: /You removed the change here/ });
  await expect(held).toHaveCount(1);
  await expect(held).toBeDisabled();
  await expect(held).not.toBeChecked();
  await replace(editor, 12);
  await expect.poll(values(editor)).not.toContainEqual(expect.stringContaining("written notice"));
});

test("other unsent words on a paragraph hold its places", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page);
  await openOn(page, NOTICE);
  await boxes(region(page)).first().fill("Kept from before.");
  await page.reload();
  await openOn(page, QUORUM);
  const editor = region(page);
  await find(editor, "Secretary", "Clerk");
  const held = panel(editor).getByRole("checkbox", { name: /Other unsent words of yours are kept here/ });
  await expect(held).toHaveCount(1);
  await expect(held).toBeDisabled();
  await replace(editor, 12);
  await expect.poll(() => drafts(page).then((all) => all.some((d) => d.text === "Kept from before."))).toBe(true);
});

test("a place that appears after Find is shown before anything is replaced", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOn(page, QUORUM);
  const editor = region(page);
  const box = boxes(editor).first();
  const words = await box.inputValue();
  await find(editor, "Secretary", "Clerk");
  await panel(editor)
    .getByRole("checkbox", { name: /written notice to the/ })
    .uncheck();
  await box.fill(`${words} The Secretary counts it.`);
  await replace(editor, 12);
  await expect(panel(editor).getByRole("status")).toContainText("The wording changed since this list was made.");
  await expect(panel(editor).getByRole("status")).toContainText("14 places found.");
  await expect(boxes(editor)).toHaveCount(1);
  await expect(box).toHaveValue(`${words} The Secretary counts it.`);
  await replace(editor, 13);
  await expect.poll(values(editor)).toContainEqual(expect.stringMatching(/the Clerk shall send notice.*The Clerk counts it\./));
  await expect.poll(values(editor)).not.toContainEqual(expect.stringContaining("written notice"));
});

test("a full browser store is said", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOn(page, QUORUM);
  const editor = region(page);
  await find(editor, "Secretary", "Clerk");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await replace(editor, 13);
  await expect(editor.getByText("This browser has no room to keep them all: a reload would lose some.")).toBeVisible();
});

test("with no room to store a wider box, the narrower one's words stay until it is stored", async ({ page }) => {
  const editor = await openOnPart(page);
  await find(editor, "Secretary", "Clerk");
  await page.evaluate(() => {
    const store = Storage.prototype.setItem;
    (window as { room?: () => void }).room = () => (Storage.prototype.setItem = store);
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await replace(editor, 13);
  const texts = () => drafts(page).then((all) => all.map((d) => d.text));
  await expect.poll(texts).toContainEqual(`${WITHIN} Typed on a sentence.`);
  // Room again: the next keystroke stores the wider box, and the narrow draft goes.
  await page.evaluate(() => (window as unknown as { room: () => void }).room());
  const id = await boxes(editor).evaluateAll(
    (all) => all.find((e) => (e as HTMLTextAreaElement).value.includes("Typed on a sentence"))!.id,
  );
  const box = editor.locator(`#${id}`);
  await box.fill(`${await box.inputValue()} More.`);
  await expect.poll(texts).not.toContainEqual(`${WITHIN} Typed on a sentence.`);
});

test("the panel fits a 360px screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, MEMBER);
  await openOn(page, QUORUM);
  const editor = region(page);
  await find(editor, "Secretary", "Clerk");
  const go = panel(editor).getByRole("button", { name: "Replace 13 places" });
  await go.scrollIntoViewIfNeeded();
  await expect(go).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const width = await panel(editor).evaluate((e) => [e.scrollWidth, e.clientWidth]);
  expect(width[0]).toBeLessThanOrEqual(width[1]!);
  await go.click();
  await expect(editor.getByRole("button", { name: "Undo", exact: true })).toBeInViewport();
});

test("a place unticked in the box stays unticked when words are typed before it", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOn(page, QUORUM);
  const editor = region(page);
  const id = await boxes(editor).first().getAttribute("id");
  const box = editor.locator(`#${id}`);
  const words = await box.inputValue();
  await find(editor, "Secretary", "Clerk");
  const meeting = panel(editor).getByRole("checkbox", { name: /before any meeting/ });
  await meeting.uncheck();
  await box.fill(`Now then. ${words}`);
  await replace(editor, 12);
  await expect(panel(editor).getByRole("status")).toContainText("The wording changed since this list was made.");
  await expect(meeting).not.toBeChecked();
  await replace(editor, 12);
  await expect(box).toHaveValue(`Now then. ${words}`);
});

test("capitals can be ignored", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOn(page, QUORUM);
  const editor = region(page);
  // A row shows what will stand there before anything is replaced.
  await find(editor, "Quorum", "Majority");
  await panel(editor).getByRole("checkbox", { name: "Ignore capitals" }).check();
  await panel(editor).getByRole("button", { name: "Find", exact: true }).click();
  const sentence = panel(editor).locator("label", { hasText: "is one-fourth" });
  await expect(sentence.locator("del")).toHaveText("quorum");
  await expect(sentence.locator("ins")).toHaveText("majority");
  await panel(editor).getByRole("checkbox", { name: "Ignore capitals" }).uncheck();
  await find(editor, "secretary", "clerk");
  await expect(panel(editor).getByRole("status")).toContainText("No places found.");
  await panel(editor).getByRole("checkbox", { name: "Ignore capitals" }).check();
  await panel(editor).getByRole("button", { name: "Find", exact: true }).click();
  await replace(editor, 13);
  await expect.poll(values(editor)).toContainEqual(expect.stringMatching(/^### Sec\. 7\. Clerk$|^Sec\. 7\. Clerk$|The Clerk keeps/));
});

test("a new section's heading and wording are replaced in their boxes", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOn(page, QUORUM);
  const editor = region(page);
  await editor.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(editor, "Sec. 7. Secretary");
  await editor.getByRole("button", { name: "Add a new section after it" }).click();
  await editor.getByLabel("Section heading").fill("Deputy Secretary");
  await editor.getByLabel("Section wording").fill("A deputy helps the Secretary.");
  await find(editor, "Secretary", "Clerk");
  await replace(editor, 15);
  await expect(editor.getByLabel("Section heading")).toHaveValue("Deputy Clerk");
  await expect(editor.getByLabel("Section wording")).toHaveValue("A deputy helps the Clerk.");
});

test("nothing is replaced while a blank is being made", async ({ page }) => {
  await signIn(page, MEMBER);
  await openOn(page, QUORUM);
  const editor = region(page);
  await find(editor, "Secretary", "Clerk");
  await replace(editor, 13);
  await editor.getByRole("button", { name: "Make a blank" }).click();
  await expect(editor.getByRole("button", { name: "Replace throughout" })).toBeDisabled();
  await expect(editor.getByRole("button", { name: "Replace throughout" })).toHaveAttribute("title", "Finish or cancel the blank first.");
  await expect(editor.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("Undo ends once a change is left out of the proposal", async ({ page }) => {
  await signIn(page, MEMBER);
  await typedOnQuorum(page, "Typed here.");
  const editor = region(page);
  await find(editor, "Secretary", "Clerk");
  await replace(editor, 13);
  await expect(editor.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  await editor
    .getByRole("checkbox", { name: /^Include in this proposal/ })
    .first()
    .uncheck();
  await expect(editor.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);
});

test("Undo keeps the filing key of a Propose sent after the replacement", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page);
  const keys: string[] = [];
  await page.route("**/api/propose", (route) => {
    keys.push(route.request().postDataJSON().filingKey);
    return route.abort();
  });
  await typedOnQuorum(page, "Typed here.");
  const editor = region(page);
  await find(editor, "Secretary", "Clerk");
  await replace(editor, 13);
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(editor.getByRole("button", { name: "Check the record" })).toBeVisible();
  await editor.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => drafts(page).then((all) => all.map((d) => d.filingKey))).toEqual([keys[0]]);
});

test("a tab already open on a paragraph is told when it joins a change here", async ({ page, context }) => {
  await signIn(page, MEMBER);
  await typedOnQuorum(page, "Typed here.");
  const other = await context.newPage();
  await signIn(other, MEMBER);
  // Opened and not typed in: nothing of this paragraph is stored.
  await other.goto("/#/birthday-party/text");
  await selectSentence(other, NOTICE);
  await openFullEditor(other);
  await expect(region(other).getByText(/another tab/)).toHaveCount(0);
  await find(region(page), "Secretary", "Clerk");
  await replace(region(page), 13);
  await expect(
    region(other)
      .getByText(/another tab/)
      .first(),
  ).toBeVisible();
  await expect(region(page).getByText(/another tab/)).toHaveCount(0);
  // Taken back, opened elsewhere, and made again: told again.
  await region(page).getByRole("button", { name: "Undo", exact: true }).click();
  const third = await context.newPage();
  await signIn(third, MEMBER);
  await third.goto("/#/birthday-party/text");
  await selectSentence(third, NOTICE);
  await openFullEditor(third);
  await expect(region(third).getByText(/another tab/)).toHaveCount(0);
  await find(region(page), "Secretary", "Clerk");
  await replace(region(page), 13);
  await expect(
    region(third)
      .getByText(/another tab/)
      .first(),
  ).toBeVisible();
});
