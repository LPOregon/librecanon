// The working passage (SPEC §9): borrow proposed changes into the editor's wording, reconcile conflicts, file one motion.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  chooseSection,
  patchStructuralFixture,
  birthdayParty,
  mockWrites,
  patch,
  proposal,
  selectSentence,
  signIn,
  openMore,
  fullEditor,
  openFullEditor,
  recordAction,
} from "./helpers";

const CHAIR = { name: "Wren Ashby", roles: { "birthday-party": "chair" } };
const snap = JSON.parse(readFileSync("public/data/snapshot.json", "utf8"));
const LINES: string[] = birthdayParty(snap).documents[0].base.text.split("\n");
const L245 = LINES[245]!;
const L247 = LINES[247]!;
const L161 = LINES[161]!;
const P42 = proposal(snap, "4.2").edits.bylaws as Array<[number, number, string[]]>;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (s: string) => new RegExp(esc(s));

// "Adopted text only": the sentence selected here is redrawn with its proposed changes in the default view.
async function openPropose(page: Page, sentence: string, doc = "") {
  await page.goto(`/#/birthday-party/text${doc ? `/${doc}` : ""}?view=adopted`);
  await selectSentence(page, sentence);
  await fullEditor(page);
  return page.getByRole("region", { name: "Propose a change" });
}
const tick = (dialog: ReturnType<Page["getByRole"]>, id: string) => dialog.getByRole("checkbox", { name: `Select #${id}`, exact: true });
const withSelected = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("region", { name: "With selected proposals" });
const field = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("textbox", { name: /^Your wording/ }).first();

test("offers the proposals that change a passage; an untouched passage drafts as before", async ({ page }) => {
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  const group = dialog.getByRole("group", { name: "Proposed changes to this passage" });
  for (const id of ["3", "4.0", "4.1", "4.2", "4.3", "4.4", "6", "3a"]) await expect(tick(group, id)).not.toBeChecked();
  await expect(tick(group, "2")).toHaveCount(0);
  await expect(field(dialog)).toHaveValue(LINES.slice(244, 249).join(" "));
  // The title and reason `openPropose` types are asked about.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByRole("button", { name: "Discard wording" }).click();
  const quiet = await openPropose(page, L161);
  await expect(quiet.getByText("No other proposal changes this passage.")).toBeVisible();
  await expect(quiet.getByRole("checkbox", { name: /^Select #/ })).toHaveCount(0);
});

test("a conflict stays highlighted, reads as the current wording and blocks Save", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L247);
  await tick(dialog, "4.3").check();
  await tick(dialog, "4.2").check();
  await expect(dialog.locator(".editor-selected .conflict .heading", { hasText: "Choose a version or reword it" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Use #4.3’s wording" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Use #4.2’s wording" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Keep the current wording" })).toBeVisible();
  await expect(dialog.locator(".editor-selected").getByText(/change the same words$/)).toBeVisible();
  await expect(dialog.getByText("1 conflict to reconcile")).toBeVisible();
  await expect(field(dialog)).toHaveValue(has(L247));
  await dialog.getByLabel("Why?").fill("Because.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  const link = dialog
    .getByText("Before saving:")
    .getByRole("link", { name: "Choose a version at the conflict in Article XI – Nominating Conventions, or reword it." });
  await expect(link).toBeVisible();
  expect(sent).toHaveLength(0);
  await link.click();
  await expect(dialog.getByRole("radio", { name: /^Use #4\.[23]’s wording$/ }).first()).toBeFocused();
  await dialog.getByRole("radio", { name: "Use #4.2’s wording" }).check();
  await expect(field(dialog)).toHaveValue(has(P42[1]![2][0]!));
  await expect(dialog.getByText("All conflicts reconciled.")).toBeVisible();
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain(P42[1]![2][0]!);
});

test("rewording the conflicting sentence reconciles it", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L247);
  await tick(dialog, "4.3").check();
  await tick(dialog, "4.2").check();
  const before = await field(dialog).inputValue();
  await field(dialog).fill(before.replace(L247, "Reworded sentence."));
  await expect(dialog.locator(".conflict .heading", { hasText: "Reconciled in your wording" })).toBeVisible();
  await expect(dialog.getByText("All conflicts reconciled.")).toBeVisible();
  await dialog.getByLabel("Why?").fill("Because.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("Reworded sentence.");
});

test("the working passage flags the composed sentence with both sources", async ({ page }) => {
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  await tick(dialog, "4.0").check();
  await tick(dialog, "4.2").check();
  const hunk = dialog.locator(".editor-selected [data-composed]");
  await expect(hunk).toContainText("Combined from #4.0 and #4.2. Check the sentence reads as intended.");
  await expect(field(dialog)).toHaveValue(/forty-five days prior to the convention and signs in may vote on nominations for every office/);
  await expect(dialog.locator(".editor-selected .conflict")).toHaveCount(0);
});

test("the working passage marks ambiguous words until the member chooses a version", async ({ page }) => {
  const base = "The board shall notify The board shall notify all members.";
  await patch(page, (json) => {
    const doc = birthdayParty(json).documents[0];
    doc.base.text = doc.base.text.replace(L247, base);
    proposal(json, "4.2").edits = { bylaws: [[247, 248, ["The board shall notify all members."]]] };
    proposal(json, "4.3").edits = { bylaws: [[247, 248, [base.replace("notify all", "email all")]]] };
  });
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, base);
  await tick(dialog, "4.2").check();
  await tick(dialog, "4.3").check();
  const conflict = dialog.locator(".editor-selected .conflict");
  await expect(conflict.getByText("#4.2 and #4.3 change wording that occurs more than once")).toBeVisible();
  await expect(conflict.locator("mark")).toHaveText(["The", "board", "shall", "notify", "The", "board", "shall", "notify"]);
  await expect(dialog.getByText("1 conflict to reconcile")).toBeVisible();
  await dialog.getByRole("radio", { name: "Use #4.2’s wording" }).check();
  await expect(dialog.getByText("All conflicts reconciled.")).toBeVisible();
});

test("typing is kept when the selection changes; replacing it is a choice", async ({ page }) => {
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  await tick(dialog, "4.2").check();
  await field(dialog).fill(`${await field(dialog).inputValue()} Extra sentence.`);
  const notice = dialog.getByText("The selected changes now read differently here");
  await expect(notice).toHaveCount(0);
  await tick(dialog, "4.2").uncheck();
  await expect(field(dialog)).toHaveValue(/Extra sentence\./);
  await expect(notice).toBeVisible();
  await dialog.getByRole("button", { name: "Keep my wording" }).click();
  await expect(notice).toHaveCount(0);
  await expect(field(dialog)).toHaveValue(/Extra sentence\./);
  await tick(dialog, "4.2").check();
  await expect(notice).toBeVisible();
  await dialog.getByRole("button", { name: "Use the selected changes’ wording" }).click();
  // Replacing typed wording is asked about first, as Cancel is; nothing changes until it is confirmed.
  await expect(dialog.getByText("Replace what you typed with the selected changes’ wording?")).toBeVisible();
  await expect(field(dialog)).toHaveValue(/Extra sentence\./);
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(field(dialog)).toHaveValue(/Extra sentence\./);
  await dialog.getByRole("button", { name: "Use the selected changes’ wording" }).click();
  await dialog.getByRole("button", { name: "Replace my wording" }).click();
  await expect(field(dialog)).not.toHaveValue(/Extra sentence\./);
  await expect(field(dialog)).toHaveValue(has(P42[0]![2][0]!));
  // What is kept is the title and the reason typed beside it.
  const kept = await page.evaluate(() =>
    Object.entries(localStorage).flatMap(([k, v]) => (k.startsWith("librecanon/draft/") ? [String(v)] : [])),
  );
  expect(kept).toHaveLength(1);
  expect(kept[0]).toContain("Filed from the text");
  expect(kept[0]).not.toContain("Extra sentence.");
});

test("selection, choices and typing make no request and leave the hash alone", async ({ page }) => {
  await page.clock.install(); // the editor's own 10 s read must not be able to land inside this test
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L247);
  const hash = await page.evaluate(() => location.hash);
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(r.url());
  });
  await dialog.getByRole("button", { name: "Select all" }).click();
  await dialog.getByRole("button", { name: "Clear" }).click();
  await tick(dialog, "4.3").check();
  await tick(dialog, "4.2").check();
  await dialog.getByRole("radio", { name: "Use #4.3’s wording" }).check();
  await field(dialog).fill("Typed.");
  await dialog
    .getByRole("button", { name: /^Go to/ })
    .first()
    .click();
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => location.hash)).toBe(hash);
});

test("Amend names the target as included and marks the current side", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await expect(dialog.getByText("The wording you are writing on")).toBeVisible();
  await expect(tick(dialog, "4.2")).toHaveCount(0);
  await tick(dialog, "4.3").check();
  await expect(dialog.getByRole("radio", { name: "Use #4.3’s wording" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Use #4.2’s wording (current wording)" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Keep the current wording" })).toHaveCount(0);
});

test("two changes that grow into each other stop Save", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).proposals.push({
      ...structuredClone(proposal(json, "7")),
      id: "X",
      number: 111,
      title: "Wide change",
      edits: { bylaws: [[152, 162, ["One line."]]] },
    });
  });
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, LINES[154]!);
  await dialog.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(dialog, "Sec. 1. Budget");
  await dialog.getByRole("button", { name: "Change this section" }).click();
  for (const box of await dialog.getByRole("checkbox", { name: "Select #X", exact: true }).all()) await box.check();
  await expect(dialog.getByText("Changes 1 and 2 now cover the same wording. Remove one of them.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Propose", exact: true })).toBeDisabled();
});

test("works at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L247);
  for (const id of ["4.3", "4.2"]) {
    await tick(dialog, id).focus();
    await page.keyboard.press("Space");
  }
  await dialog.getByRole("radio", { name: "Use #4.2’s wording" }).focus();
  await page.keyboard.press("Space");
  await expect(dialog.getByText("All conflicts reconciled.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
});

// ---- the motion review and filing more than once ----
const NOTICE = (n: string, how: string) => `Members shall receive ${n} days’ notice by ${how}.`;
async function noticeSet(page: Page, extra?: (json: any) => void) {
  await patch(page, (json) => {
    extra?.(json);
    const set = birthdayParty(json);
    const lines: string[] = set.documents[0].base.text.split("\n");
    lines[155] = NOTICE("30", "mail");
    set.documents[0].base.text = lines.join("\n");
    const clone = (id: string, n: number, title: string, text: string) =>
      set.proposals.push({ ...structuredClone(proposal(json, "7")), id, number: n, title, edits: { bylaws: [[155, 156, [text]]] } });
    clone("10", 110, "Forty-five days", NOTICE("45", "mail"));
    clone("11", 111, "Sixty days", NOTICE("60", "mail"));
    clone("12", 112, "Email notice", NOTICE("30", "email"));
  });
}
const review = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("group", { name: "In this proposal" });

async function tabTo(control: Locator) {
  for (let step = 0; step < 30; step++) {
    if (await control.evaluate((el) => el.ownerDocument.activeElement === el)) return;
    await control.page().keyboard.press("Tab");
  }
  await expect(control).toBeFocused();
}

async function prepareMotions(page: Page, keyboard = false) {
  await noticeSet(page);
  await signIn(page, CHAIR);
  const editor = await openPropose(page, NOTICE("30", "mail"));
  for (const id of ["10", "11", "12"]) await tick(editor, id).check();
  await field(editor).fill((await field(editor).inputValue()).replace(NOTICE("30", "mail"), NOTICE("50", "email")));
  await editor.getByLabel("Title").fill("Timing");
  await editor.getByLabel("Why?").fill("Timing reason.");
  const delivery = review(editor).getByRole("checkbox", { name: /mail.*email/ });
  const prepare = editor.getByRole("button", { name: "Prepare separate proposals" });
  if (keyboard) {
    await delivery.focus();
    await page.keyboard.press("Space");
    await expect(delivery).not.toBeChecked();
    await tabTo(prepare);
    await page.keyboard.press("Enter");
  } else {
    await delivery.uncheck();
    await prepare.click({ timeout: 5000 });
  }
  return editor;
}

test("the tick boxes are labelled with the place they change, and say what unticking does", async ({ page }) => {
  await noticeSet(page);
  await signIn(page, CHAIR);
  const editor = await openPropose(page, NOTICE("30", "mail"));
  for (const id of ["10", "11", "12"]) await tick(editor, id).check();
  await field(editor).fill((await field(editor).inputValue()).replace(NOTICE("30", "mail"), NOTICE("50", "email")));
  await expect(review(editor).getByText("Untick a change to leave it out of this proposal.")).toBeVisible();
  await expect(review(editor).getByRole("list", { name: "Sec. 5. Meetings" })).toBeVisible();
  await expect(review(editor).getByText("Sec. 5. Meetings", { exact: true })).toBeVisible();
});

test("separate proposals review survives reload and removal", async ({ page }) => {
  const sent = await mockWrites(page);
  const editor = await prepareMotions(page);
  const timing = editor.getByRole("group", { name: "Draft 1", exact: true });
  const delivery = editor.getByRole("group", { name: "Draft 2", exact: true });
  expect((await timing.boundingBox())?.y).toBe((await delivery.boundingBox())?.y);
  await expect(timing.locator("del")).toHaveText("30");
  await expect(timing.locator("ins")).toHaveText("50");
  await expect(timing.getByLabel("Resulting wording")).toContainText(NOTICE("50", "mail"));
  await expect(delivery.getByLabel("Resulting wording")).toContainText(NOTICE("30", "email"));
  await delivery.getByLabel("Title").fill("Delivery");
  const wording = delivery.getByLabel("Wording", { exact: true });
  await wording.fill((await wording.inputValue()).replace(NOTICE("30", "email"), NOTICE("30", "courier")));
  await page.reload();
  await selectSentence(page, NOTICE("30", "mail"));
  await openFullEditor(page);
  await expect(timing.getByLabel("Why?")).toHaveValue("Timing reason.");
  await expect(delivery.getByLabel("Title")).toHaveValue("Delivery");
  await expect(delivery.getByLabel("Resulting wording")).toContainText(NOTICE("30", "courier"));
  page.once("dialog", (dialog) => dialog.accept());
  await timing.getByLabel("Title").focus();
  await tabTo(timing.getByRole("button", { name: "Remove draft" }));
  await page.keyboard.press("Enter");
  await expect(timing.getByLabel("Title")).toHaveValue("Delivery");
  await expect(timing.getByLabel("Title")).toBeFocused();
  expect(sent).toHaveLength(0);
});

test("separate proposals file in one action and retain an individually refused draft", async ({ page }) => {
  const sent = await mockWrites(page, [
    { path: "/api/propose", times: 1, json: { id: "A", number: 99 } },
    { path: "/api/propose", times: 1, status: 409, json: { error: "stale-base" } },
    { path: "/api/propose", times: 1, json: { id: "C", number: 103 } },
  ]);
  const editor = await prepareMotions(page);
  const timing = editor.getByRole("group", { name: "Draft 1", exact: true });
  const delivery = editor.getByRole("group", { name: "Draft 2", exact: true });
  const file = editor.getByRole("button", { name: "File 2 proposals" });
  await file.click();
  await expect(delivery.getByRole("alert")).toContainText("Enter a title");
  expect(sent).toHaveLength(0);
  await delivery.getByLabel("Title").fill("Delivery");
  await delivery.getByLabel("Why?").fill("x".repeat(10_001));
  await file.click();
  await expect(delivery.getByRole("alert")).toContainText("10,000 characters each");
  expect(sent).toHaveLength(0);
  await delivery.getByLabel("Why?").fill("Delivery reason.");
  await file.click();
  await expect(timing.getByRole("link", { name: "Go to #A" })).toBeVisible();
  await expect(delivery.getByRole("alert")).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[0]!.body.changes[0].text).toContain(NOTICE("50", "mail"));
  expect(sent[1]!.body.changes[0].text).toContain(NOTICE("30", "email"));
  expect(sent[0]!.body.filingKey).not.toBe(sent[1]!.body.filingKey);
  await expect(delivery.getByLabel("Why?")).toHaveValue("Delivery reason.");
  await editor.getByRole("button", { name: "File remaining" }).click();
  await expect(delivery.getByRole("link", { name: "Go to #C" })).toBeVisible();
  expect(sent).toHaveLength(3);
  expect(sent[2]!.body).toEqual(sent[1]!.body);
});

test("separate proposals can be reviewed, filed and retried by keyboard at 360px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const sent = await mockWrites(page, [
    { path: "/api/propose", times: 1, status: 503, json: { error: "unavailable" } },
    { path: "/api/propose", times: 1, json: { id: "A", number: 99 } },
    { path: "/api/propose", times: 1, json: { id: "B", number: 100 } },
  ]);
  await page.route("**/api/filing?*", (route) => route.fulfill({ json: { filing: null } }));
  const editor = await prepareMotions(page, true);
  const timing = editor.getByRole("group", { name: "Draft 1", exact: true });
  const delivery = editor.getByRole("group", { name: "Draft 2", exact: true });
  await expect(editor.getByRole("heading", { name: "Review separate proposals" })).toBeFocused();
  await tabTo(delivery.getByLabel("Title"));
  await page.keyboard.insertText("Delivery");
  await tabTo(delivery.getByLabel("Why?"));
  await page.keyboard.insertText("Delivery reason.");
  expect((await timing.boundingBox())!.y).toBeLessThan((await delivery.boundingBox())!.y);
  const file = editor.getByRole("button", { name: "File 2 proposals" });
  await tabTo(file);
  await page.keyboard.press("Enter");
  const check = editor.getByRole("button", { name: "Check the record" });
  await expect(check).toBeFocused();
  await page.keyboard.press("Space");
  await expect(editor.getByText(/No filing found yet/)).toBeVisible();
  expect(sent).toHaveLength(1);
  await expect(file).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(delivery.getByRole("link", { name: "Go to #B" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Done", exact: true })).toBeFocused();
  expect(sent).toHaveLength(3);
  expect(sent[1]!.body).toEqual(sent[0]!.body);
  expect(sent[2]!.body.filingKey).not.toBe(sent[0]!.body.filingKey);
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

// The drawn view: the sentence shows its proposed changes, and can still be taken up for typing from the selection menu.
test("a proposer's selection of a changed sentence offers Change this", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/text");
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  await page
    .locator('.doc ins[data-owners="7"]')
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await page.locator(".selection-menu").getByRole("button", { name: "Change this" }).click();
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toBeFocused();
  await expect(page.getByText("You are typing on the adopted wording.")).toBeVisible();
});

test("separate proposals are still available when an adopted-text revision changes the draft key", async ({ page }) => {
  const sent = await mockWrites(page);
  const editor = await prepareMotions(page);
  const delivery = editor.getByRole("group", { name: "Draft 2", exact: true });
  await delivery.getByLabel("Title").fill("Delivery by email");
  await delivery.getByLabel("Why?").fill("Delivery reason.");
  await noticeSet(page, (json) => {
    birthdayParty(json).documents[0].base.sha = createHash("sha256").update("new base").digest("hex");
  });
  await page.reload();
  await page.locator("summary", { hasText: "More" }).click();
  await page.getByRole("button", { name: "Review saved separate proposals" }).click();
  await page.getByText("Delivery by email · Draft", { exact: true }).click();
  await expect(page.getByText("Delivery reason.", { exact: true })).toBeVisible();
  await expect(page.getByText(has(NOTICE("30", "email")))).toBeVisible();
  expect(sent).toHaveLength(0);
});

test("adding a passage cannot overwrite separate proposals awaiting a record check", async ({ page }) => {
  await signIn(page, CHAIR);
  const editor = await openPropose(page, L245);
  const addBudget = async () => {
    await editor.getByRole("button", { name: "Add another change" }).click();
    await chooseSection(editor, "Sec. 1. Budget");
    await editor.getByRole("button", { name: "Change this section" }).click();
  };
  await addBudget();
  const marker = "Saved group wording.";
  await editor
    .getByRole("textbox", { name: /^Your wording/ })
    .and(page.locator(":focus"))
    .fill(marker);
  const [key, saved] = await page.evaluate((marker) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("librecanon/draft/") && localStorage.getItem(k)?.includes(marker))!;
    const group = JSON.stringify({
      ...JSON.parse(localStorage.getItem(key)!),
      motions: [
        {
          filingKey: crypto.randomUUID(),
          title: "Pending",
          wording: marker,
          sections: [],
          blanks: [],
          competing: "",
          pendingHash: "a".repeat(64),
        },
      ],
    });
    localStorage.setItem(key, group);
    return [key, group] as const;
  }, marker);
  await page.reload();
  await openPropose(page, L245);
  await addBudget();
  await expect(editor.getByText("This passage has separate proposals saved. Open it on its own to continue.")).toBeVisible();
  await expect(editor.getByRole("textbox", { name: /^Your wording/ })).toHaveCount(1);
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(saved);
});

test("a restored motion group with a stale target cannot fall back to ordinary filing", async ({ page }) => {
  const sent = await mockWrites(page);
  const editor = await prepareMotions(page);
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("librecanon/draft/") && localStorage.getItem(k)?.includes('"motions"'))!;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), motionTarget: JSON.stringify([["1", 1]]) }));
  });
  await page.reload();
  await selectSentence(page, NOTICE("30", "mail"));
  await openFullEditor(page);
  await expect(editor.getByRole("alert")).toContainText("The target changed");
  await expect(editor.getByRole("button", { name: "File 2 proposals" })).toBeDisabled();
  await expect(editor.getByRole("button", { name: "Return to passage" })).toHaveCount(0);
  expect(sent).toHaveLength(0);
});

test("50 days’ notice: reword the conflict, file timing alone, then email alone", async ({ page }) => {
  const sent = await mockWrites(page);
  await noticeSet(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, NOTICE("30", "mail"));
  for (const id of ["10", "11", "12"]) await tick(dialog, id).check();
  await expect(dialog.getByRole("radio", { name: /^Use #/ })).toHaveCount(3);
  const before = await field(dialog).inputValue();
  await field(dialog).fill(before.replace(NOTICE("30", "mail"), NOTICE("50", "email")));
  await expect(dialog.locator(".conflict .heading", { hasText: "Reconciled in your wording" })).toBeVisible();
  const timing = review(dialog).getByRole("checkbox", { name: /30.*50/ });
  const delivery = review(dialog).getByRole("checkbox", { name: /mail.*email/ });
  await expect(timing).toBeChecked();
  await expect(delivery).toBeChecked();
  await delivery.uncheck();
  const preview = dialog.getByRole("region", { name: "Preview of this proposal" });
  await expect(preview).toContainText("50");
  await expect(preview).not.toContainText("email");
  // At the filing boundary the comparison reads the same as the motion: the sources' conflict is settled by the member's wording.
  const compared = withSelected(dialog);
  await expect(compared.locator("ins", { hasText: "50" })).toBeVisible();
  await expect(compared).not.toContainText("email");
  await expect(compared).not.toContainText("Still in conflict here");
  await dialog.getByLabel("Why?").fill("Timing.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).not.toHaveProperty("parent");
  expect(sent[0]!.body["changes"][0].text).toContain(NOTICE("50", "mail"));
  // Filed as #A; the editor stays, with the working passage intact and the filed change marked.
  await expect(dialog.getByRole("status").filter({ hasText: "Filed as #A." })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Go to #A" })).toBeVisible();
  await expect(review(dialog).getByRole("checkbox", { name: /30.*50/ })).toBeDisabled();
  await expect(review(dialog).getByText("Filed as #A", { exact: true })).toBeVisible();
  await expect(field(dialog)).toHaveValue(has(NOTICE("50", "email")));
  await expect(dialog.getByLabel("Why?")).toHaveValue("");
  // Email alone, against the adopted text: "30 days" stays.
  await dialog.getByLabel("Title").fill("Delivery by email");
  await dialog.getByLabel("Why?").fill("Delivery.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.body["changes"][0].text).toContain(NOTICE("30", "email"));
  await expect(page).toHaveURL(/#\/birthday-party\/p\/A$/);
  expect(sent.every((s) => !("parent" in s.body))).toBe(true);
});

test("a refused save keeps the working passage", async ({ page }) => {
  await mockWrites(page, [{ path: "/api/propose", status: 409, json: { error: "stale-base" } }]);
  await noticeSet(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, NOTICE("30", "mail"));
  await tick(dialog, "12").check();
  await dialog.getByLabel("Why?").fill("Because.");
  const value = await field(dialog).inputValue();
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "text this was written on has changed" })).toBeVisible();
  await expect(field(dialog)).toHaveValue(value);
  await expect(tick(dialog, "12")).toBeChecked();
  await expect(dialog.getByRole("button", { name: "Propose", exact: true })).toBeEnabled();
});

test("borrow from two primary amendments and amend their proposal", async ({ page }) => {
  const sent = await mockWrites(page);
  await patch(page, (json) => {
    const set = birthdayParty(json);
    const own = proposal(json, "4.2").edits.bylaws;
    const add = (id: string, n: number, parentId: string, depth: number, edits: unknown[]) =>
      set.proposals.push({
        ...structuredClone(proposal(json, "4.2")),
        id,
        number: n,
        title: `Amendment ${id}`,
        parentId,
        depth,
        edits: { bylaws: edits },
      });
    add("A1", 121, "4.2", 1, [...own, [246, 246, ["A1 sentence."]]]);
    add("A2", 122, "4.2", 1, [...own, [248, 248, ["A2 sentence."]]]);
    add("A1.1", 123, "A1", 2, [...own, [246, 246, ["A1 sentence."]], [244, 244, ["A1.1 sentence."]]]);
  });
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  for (const id of ["A1", "A2", "A1.1"]) await tick(dialog, id).check();
  await expect(dialog.getByText(/two levels of amendment/)).toHaveCount(0);
  await dialog.getByLabel("Why?").fill("Both.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["parent"]).toBe(proposal(snap, "4.2").number);
  const text = sent[0]!.body["changes"][0].text as string;
  expect(text).toContain("A1 sentence.");
  expect(text).toContain("A2 sentence.");
});

// ---- opening from Combined ----
const L246 = LINES[246]!;
async function selectIn(page: Page, selector: string) {
  await page.locator(selector).first().waitFor();
  await page.evaluate((sel) => {
    const el = document.querySelector(sel)!;
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
  }, selector);
}

test("Amend from Combined carries the selection and leaves Combined alone", async ({ page }) => {
  await page.clock.install();
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/combine?sel=4.2,4.3");
  await selectIn(page, ".doc .conflict .version p.text");
  await openMore(page);
  await page.locator(".selection-menu").getByRole("button", { name: "Amend #4.3", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.3" });
  await expect(tick(dialog, "4.2")).toBeChecked();
  await expect(dialog.getByText("The wording you are writing on")).toBeVisible();
  await expect(dialog.locator(".editor-selected .conflict")).toHaveAttribute("data-owners", "4.2 4.3");
  const hash = await page.evaluate(() => location.hash);
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(r.url());
  });
  await dialog.getByRole("radio", { name: "Use #4.2’s wording" }).check();
  await field(dialog).fill("Typed over it.");
  await tick(dialog, "4.2").uncheck();
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => location.hash)).toBe(hash);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByRole("button", { name: "Discard wording" }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => location.hash)).toBe(hash);
  await expect(page.locator(".doc .conflict")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Select #4.2", exact: true })).toBeChecked();
});

test("Propose from Combined carries blank picks", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/combine?sel=4.1&blank.4.1.X=10");
  await page.getByRole("radio", { name: "Redline" }).check({ force: true });
  await selectSentence(page, L246);
  await page.locator(".selection-menu").getByRole("button", { name: "Propose a change", exact: true }).click();
  const dialog = page.getByRole("region", { name: "Propose a change" });
  await expect(tick(dialog, "4.1")).toBeChecked();
  await expect(field(dialog)).toHaveValue(/no fewer than 10 registered members/);
  await expect(field(dialog)).not.toHaveValue(/\[\[X\]\]/);
});

test("an unpicked borrowed blank blocks Save", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/combine?sel=4.1");
  await page.getByRole("radio", { name: "Redline" }).check({ force: true });
  await selectSentence(page, L246);
  await page.locator(".selection-menu").getByRole("button", { name: "Propose a change", exact: true }).click();
  const dialog = page.getByRole("region", { name: "Propose a change" });
  await dialog.getByLabel("Why?").fill("Because.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(
    dialog.getByText("Before saving:").getByRole("link", {
      name: /The wording uses #4\.1’s blank “Registered members needed to nominate a member not registered with the Party” without a value\. Choose its value under Selected changes, or reword it\./,
    }),
  ).toBeVisible();
  expect(sent).toHaveLength(0);
});

test("a restored draft from Combined keeps the typing and offers the selection", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/combine?sel=3");
  const open = async () => {
    await page.getByRole("radio", { name: "Redline" }).check({ force: true });
    await selectSentence(page, L246);
    await page.locator(".selection-menu").getByRole("button", { name: "Propose a change", exact: true }).click();
    return page.getByRole("region", { name: "Propose a change" });
  };
  let dialog = await open();
  await expect(tick(dialog, "3")).toBeChecked();
  await field(dialog).fill(`${await field(dialog).inputValue()} My own sentence.`);
  await page.reload();
  dialog = await open();
  await expect(field(dialog)).toHaveValue(/My own sentence\./);
  await expect(dialog.getByText("The selected changes now read differently here")).toBeVisible();
  await expect(withSelected(dialog)).toContainText("My own sentence.");
});

// ---- second review ----
async function twoChanges(page: Page, dialog: ReturnType<Page["getByRole"]>) {
  const before = await field(dialog).inputValue();
  await field(dialog).fill(before.replace(NOTICE("30", "mail"), NOTICE("50", "email")));
}

test("a new section filed in a staying save is not filed again", async ({ page }) => {
  const sent = await mockWrites(page);
  await noticeSet(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, NOTICE("30", "mail"));
  await twoChanges(page, dialog);
  await dialog.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(dialog, "Start of the document");
  await dialog.getByRole("button", { name: "Add a new section here" }).click();
  await dialog.getByLabel("Section heading").fill("Brand new");
  await dialog.getByLabel("Section wording").fill("A whole new rule.");
  await review(dialog)
    .getByRole("checkbox", { name: /mail.*email/ })
    .uncheck();
  await dialog.getByLabel("Why?").fill("One.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("A whole new rule.");
  await expect(dialog.getByRole("status").filter({ hasText: "Filed as #A." })).toBeVisible();
  await expect(dialog.getByLabel("Section heading")).toHaveCount(0);
});

test("in Edit the left-out wording is never silently dropped: no per-change choice is offered", async ({ page }) => {
  const sent = await mockWrites(page);
  await noticeSet(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/12");
  await recordAction(page, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit #12" });
  await field(dialog).fill((await field(dialog).inputValue()).replace("30 days’ notice by email", "50 days’ notice by mail"));
  await expect(review(dialog)).toBeVisible();
  await expect(review(dialog).getByRole("checkbox")).toHaveCount(0);
  await dialog.getByLabel("Why?").fill("Because.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("50 days’ notice by mail");
});

test("Go to and the Save problem open a collapsed Selected changes", async ({ page }) => {
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L247);
  await tick(dialog, "4.2").check();
  await tick(dialog, "4.3").check();
  await dialog.locator("details.editor-selected > summary").click();
  await expect(dialog.getByRole("radio", { name: "Use #4.2’s wording" })).toBeHidden();
  await dialog
    .getByRole("button", { name: /^Go to/ })
    .first()
    .click();
  await expect(dialog.getByRole("radio", { name: "Use #4.2’s wording" })).toBeFocused();
});

test("Use the selected changes’ wording and Keep my wording leave focus in the field", async ({ page }) => {
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  await tick(dialog, "4.2").check();
  await field(dialog).fill(`${await field(dialog).inputValue()} Extra.`);
  await tick(dialog, "4.2").uncheck();
  await dialog.getByRole("button", { name: "Keep my wording" }).click();
  await expect(field(dialog)).toBeFocused();
  await tick(dialog, "4.2").check();
  await dialog.getByRole("button", { name: "Use the selected changes’ wording" }).click();
  await dialog.getByRole("button", { name: "Replace my wording" }).click();
  await expect(field(dialog)).toBeFocused();
});

test("a reshaped conflict starts open again and says so once", async ({ page }) => {
  await noticeSet(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, NOTICE("30", "mail"));
  await tick(dialog, "10").check();
  await tick(dialog, "11").check();
  await dialog.getByRole("radio", { name: "Use #10’s wording" }).check();
  await expect(dialog.getByText("All conflicts reconciled.")).toBeVisible();
  await tick(dialog, "12").check();
  await expect(dialog.getByText("1 conflict to reconcile")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Use #10’s wording" })).not.toBeChecked();
});

test("after a staying save the member's own motion is not offered as a source", async ({ page }) => {
  await mockWrites(page);
  await noticeSet(page, (json) => {
    birthdayParty(json).proposals.push({
      ...structuredClone(proposal(json, "7")),
      id: "A",
      number: 99,
      title: "Already there",
      edits: { bylaws: [[155, 156, ["Something else."]]] },
    });
  });
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, NOTICE("30", "mail"));
  await twoChanges(page, dialog);
  await expect(tick(dialog, "A")).toBeVisible();
  await review(dialog)
    .getByRole("checkbox", { name: /mail.*email/ })
    .uncheck();
  await dialog.getByLabel("Why?").fill("One.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Filed as #A." })).toBeVisible();
  await expect(tick(dialog, "A")).toHaveCount(0);
});

test("a reload does not offer a filed change for filing again", async ({ page }) => {
  await mockWrites(page);
  await noticeSet(page);
  await signIn(page, CHAIR);
  let dialog = await openPropose(page, NOTICE("30", "mail"));
  await twoChanges(page, dialog);
  await review(dialog)
    .getByRole("checkbox", { name: /mail.*email/ })
    .uncheck();
  await dialog.getByLabel("Why?").fill("One.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Filed as #A." })).toBeVisible();
  await page.reload();
  await page
    .getByRole("button", { name: "Change this" })
    .waitFor({ state: "hidden", timeout: 500 })
    .catch(() => {});
  dialog = await openPropose(page, NOTICE("30", "mail"));
  await expect(review(dialog).getByRole("checkbox", { name: /30.*50/ })).toBeDisabled();
});

test("compares the draft with selected proposals while typing", async ({ page }) => {
  await page.clock.install();
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  const hash = await page.evaluate(() => location.hash);
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) requests.push(r.url());
  });
  const result = withSelected(dialog);
  await expect(result).toHaveCount(0);
  await tick(dialog, "6").check();
  await expect(result).toContainText("Each nominee for public office must attend");
  const before = await field(dialog).inputValue();
  await field(dialog).fill(before.replace(L245, "Reworded sentence."));
  // The redline marks the member's words inside the old sentence word by word.
  await expect(result.locator("ins", { hasText: "Reworded" })).toBeVisible();
  await expect(result).toContainText("Each nominee for public office must attend");
  await expect(result).toContainText("Your wording");
  await expect(result).toContainText("#6");
  // The typed field is the member's: toggling a source changes the result, never the field.
  const typed = await field(dialog).inputValue();
  await tick(dialog, "4.2").check();
  await expect(result.locator("ins", { hasText: "Reworded" })).toBeVisible();
  await expect(field(dialog)).toHaveValue(typed);
  // #6's sentence was in the field when typing began, so it is now the member's wording: it stays when #6 is unticked, credited to them.
  await tick(dialog, "6").uncheck();
  await expect(result.getByText("Changes from your wording, #4.2.")).toBeVisible();
  await expect(result).toContainText("Each nominee for public office must attend");
  await expect(field(dialog)).toHaveValue(typed);
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => location.hash)).toBe(hash);
});

test("compares with adopted wording from Amend", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  const summary = dialog.getByText("Compare with adopted wording").first();
  await summary.focus();
  await page.keyboard.press("Enter");
  const body = dialog.locator("details.editor-adopted").first();
  await expect(body).toHaveAttribute("open", "");
  expect((await body.locator(".editor-quote").first().innerText()).trim()).toContain(L245);
  // The parent's own wording is still the target the field is written on.
  await expect(dialog.locator(".editor-quote").first()).toContainText(P42[0]![2][0]!);
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(body).toContainText(L245);
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  // and again by keyboard at this width
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(body).not.toHaveAttribute("open", "");
  await page.keyboard.press("Enter");
  await expect(body).toHaveAttribute("open", "");
});

test("declared alternatives warn once in the passage editor", async ({ page }) => {
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  const group = dialog.getByRole("group", { name: "Proposed changes to this passage" });
  const warning = group.getByText("Competing versions selected together: #4.0 / #4.1");
  await expect(warning).toHaveCount(0);
  await tick(group, "4.0").check();
  await tick(group, "4.1").check();
  await expect(warning).toHaveCount(1);
  await expect(dialog.getByText(/conflict(s)? to reconcile/)).toHaveCount(0);
  await tick(group, "4.1").uncheck();
  await expect(warning).toHaveCount(0);
});

// ---- shared revisions while a passage is open ----
const OLD6 = "Each nominee for public office must attend";
const NEW6 = "Every nominee shall appear in person.";
/** The snapshot as other members change it: the clock decides when this editor next reads it. */
async function sharedRecord(page: Page) {
  const live = {
    target: false,
    bump: 0,
    revision: 1,
    wording: `${OLD6} the convention that nominates them.`,
    extra: false,
    withdrawn: false,
    refuse: false,
  };
  // Through `patch`, which drops a read still in flight when the test ends.
  await patch(page, (json) => {
    json.revision += live.bump;
    const p6 = proposal(json, "6");
    p6.revision = live.revision;
    p6.edits.bylaws = [[249, 249, [live.wording]]];
    if (live.withdrawn) p6.state = "withdrawn";
    if (live.target) {
      const p42 = proposal(json, "4.2");
      p42.revision += 1;
      p42.edits.bylaws[0][2] = ["All who were members for ninety days shall be eligible to vote."];
    }
    if (live.extra)
      birthdayParty(json).proposals.push({
        ...structuredClone(proposal(json, "7")),
        id: "13",
        number: 113,
        title: "Observers",
        edits: { bylaws: [[246, 247, ["Observers may attend."]]] },
      });
  });
  // The later route answers first: a refused read never reaches the patch.
  await page.route("**/data/snapshot.json", (route) =>
    live.refuse ? route.fulfill({ status: 403, json: { error: "forbidden" } }) : route.fallback(),
  );
  return live;
}
const caret = (dialog: ReturnType<Page["getByRole"]>) =>
  field(dialog).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]);

test("a shared revision is reviewed before it is used, and typing is never disturbed", async ({ page }) => {
  const live = await sharedRecord(page);
  await page.clock.install();
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  const group = dialog.getByRole("group", { name: "Proposed changes to this passage" });
  await field(dialog).fill(`${await field(dialog).inputValue()} Typed sentence.`);
  await tick(group, "6").check();
  const result = withSelected(dialog);
  await expect(result).toContainText(OLD6);
  await field(dialog).focus();
  await field(dialog).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3));
  const typed = await field(dialog).inputValue();

  // Another member shares revision 2 of #6 and a new proposal that touches the passage.
  Object.assign(live, { bump: 1, revision: 2, wording: NEW6, extra: true });
  await page.clock.runFor(10_000);
  await expect(group.getByText("Using revision 1 of #6. Revision 2 is available.")).toBeVisible();
  await expect(group.getByText("New since you opened this")).toBeVisible();
  await expect(tick(group, "13")).not.toBeChecked();
  // Nothing under the member changed: the preview keeps revision 1, the field, focus and caret are as they were.
  await expect(result).toContainText(OLD6);
  await expect(result).not.toContainText("Every nominee shall appear");
  await expect(field(dialog)).toHaveValue(typed);
  await expect(field(dialog)).toBeFocused();
  expect(await caret(dialog)).toEqual([3, 3]);

  // Review it, keep revision 1: nothing changes, and it can be reviewed again.
  const open = group.getByRole("button", { name: "Review the new wording of #6" });
  await open.click();
  const review = group.getByRole("group", { name: "Review revision 2 of #6" });
  await expect(review).toContainText(OLD6);
  await expect(review).toContainText(NEW6);
  await review.getByRole("button", { name: "Keep using revision 1" }).click();
  await expect(review).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(result).toContainText(OLD6);
  await expect(field(dialog)).toHaveValue(typed);

  // A third revision lands while revision 2 is open: its Use button cannot take the newer one.
  await open.click();
  Object.assign(live, { bump: 2, revision: 3, wording: "Nominees must be present." });
  await page.clock.runFor(10_000);
  await expect(group.getByText("A newer revision arrived while you were reviewing.")).toBeVisible();
  await expect(group.getByRole("button", { name: /^Use revision/ })).toHaveCount(0);
  await group.getByRole("button", { name: "Review the newer wording" }).click();
  await group.getByRole("button", { name: "Use revision 3" }).click();
  await expect(result).toContainText("Nominees must be present.");
  await expect(result).not.toContainText(OLD6);
  await expect(field(dialog)).toHaveValue(typed);
  await expect(tick(group, "13")).not.toBeChecked();
  await expect(tick(group, "6")).toBeChecked();
});

// A draft restored after a reload, with a revision review pending, files exactly the revision the member chose.
const REV1 = "Each nominee for public office must attend in person.";
for (const choice of ["keep", "accept"] as const) {
  test(`a restored draft with a pending revision review files the revision kept or accepted (${choice})`, async ({ page }) => {
    const sent = await mockWrites(page);
    const live = await sharedRecord(page);
    live.wording = REV1;
    await page.clock.install();
    await signIn(page, CHAIR);
    let dialog = await openPropose(page, L245);
    await field(dialog).fill(`${await field(dialog).inputValue()} Typed sentence.`);
    await page.reload();
    dialog = await openPropose(page, L245);
    await expect(field(dialog)).toHaveValue(/Typed sentence\./);
    const group = dialog.getByRole("group", { name: "Proposed changes to this passage" });
    await tick(group, "6").check();
    Object.assign(live, { bump: 1, revision: 2, wording: NEW6 });
    await page.clock.runFor(10_000);
    await group.getByRole("button", { name: "Review the new wording of #6" }).click();
    const pending = group.getByRole("group", { name: "Review revision 2 of #6" });
    await pending.getByRole("button", { name: choice === "keep" ? "Keep using revision 1" : "Use revision 2" }).click();
    await expect(pending).toHaveCount(0);
    await expect(field(dialog)).toHaveValue(/Typed sentence\./);
    await dialog.getByRole("button", { name: "Use the selected changes’ wording" }).click();
    await dialog.getByRole("button", { name: "Replace my wording" }).click();
    const chosen = choice === "keep" ? REV1 : NEW6;
    const other = choice === "keep" ? NEW6 : REV1;
    await expect(field(dialog)).toHaveValue(has(chosen));
    // A second, separate change: the motion offers each one, and the member leaves this one out.
    await field(dialog).fill((await field(dialog).inputValue()).replace("nominating convention,", "nominating caucus,"));
    const changes = review(dialog).getByRole("checkbox");
    await expect(changes).toHaveCount(2);
    const meeting = review(dialog).getByRole("checkbox", { name: /“convention” to “caucus”/ });
    await meeting.uncheck();
    await expect(changes.and(page.locator(":checked"))).toHaveCount(1);
    await expect(meeting).not.toBeChecked();
    await dialog.getByLabel("Why?").fill("Restored.");
    await dialog.getByRole("button", { name: "Propose", exact: true }).click();
    await expect.poll(() => sent.length).toBe(1);
    const body = sent[0]!.body;
    // Filing from an idea asks for a title; the test typed one.
    expect(body["title"]).toBe("Filed from the text");
    const text = body["changes"][0].text as string;
    expect(text).toContain(chosen);
    expect(text).not.toContain(other);
    expect(text).toContain("A nominating convention, called");
    expect(text).not.toContain("A nominating caucus, called");
    expect(text).not.toContain("Typed sentence");
  });
}

test("with several passages open, the revision review names each passage's wording", async ({ page }) => {
  const live = await sharedRecord(page);
  await page.clock.install();
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  await dialog.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(dialog, "Sec. 1. Budget");
  await dialog.getByRole("button", { name: "Change this section" }).click();
  await tick(dialog.getByRole("group", { name: "Proposed changes to these passages" }), "6").check();
  Object.assign(live, { bump: 1, revision: 2, wording: NEW6 });
  await page.clock.runFor(10_000);
  const group = dialog.getByRole("group", { name: "Proposed changes to these passages" });
  await group.getByRole("button", { name: "Review the new wording of #6" }).click();
  const pending = group.getByRole("group", { name: "Review revision 2 of #6" });
  // Budget (adopted line ~152) comes before the nominations paragraph: each revision's wording is shown under its passage's name.
  await expect(pending.locator("p.meta:has(+ blockquote)")).toHaveText(["Change 1", "Change 2", "Change 1", "Change 2"]);
  await expect(pending.getByRole("blockquote", { name: "Change 2" })).toHaveCount(2);
  await expect(pending.locator("blockquote").nth(1)).toContainText(OLD6);
  await expect(pending.locator("blockquote").nth(3)).toContainText(NEW6);
});

test("a source withdrawn while the passage is open stops contributing and the wording is kept", async ({ page }) => {
  const live = await sharedRecord(page);
  await page.clock.install();
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  const group = dialog.getByRole("group", { name: "Proposed changes to this passage" });
  await field(dialog).fill(`${await field(dialog).inputValue()} Typed sentence.`);
  await tick(group, "6").check();
  await expect(withSelected(dialog)).toContainText(OLD6);
  const typed = await field(dialog).inputValue();
  Object.assign(live, { bump: 1, withdrawn: true });
  await page.clock.runFor(10_000);
  await expect(
    group.getByText(
      "#6 is no longer available (withdrawn, or built on a withdrawn amendment), so it no longer contributes to this passage.",
    ),
  ).toBeVisible();
  await expect(withSelected(dialog)).toHaveCount(0);
  await expect(field(dialog)).toHaveValue(typed);
});

for (const { endpoint, path, failure, retry } of [
  { endpoint: "/api/passage-ideas", path: "/#/birthday-party/p/1", failure: "Couldn’t load suggested wording.", retry: "Try again" },
  {
    endpoint: "/api/passage-ideas/activity",
    path: "/#/birthday-party",
    failure: "Couldn’t load suggested wording activity.",
    retry: "Retry",
  },
]) {
  test(`an Access redirect on ${endpoint} clears only the affected private suggestion data`, async ({ page }) => {
    const email = "e2e@example.org";
    const owner = createHash("sha256").update(email).digest("hex");
    const marker = `librecanon:activity:${owner}:birthday-party:1`;
    const other = `librecanon:activity:${owner}:other:1`;
    const publicMarker = "librecanon:activity:public:birthday-party:1";
    const draft = JSON.stringify([owner, "birthday-party", 1]);
    const otherDraft = JSON.stringify([owner, "other", 1]);
    const draftsKey = "librecanon:suggestion-drafts";
    await page.addInitScript(
      ({ marker, other, publicMarker, draft, otherDraft, draftsKey }) => {
        localStorage.setItem(marker, JSON.stringify({ wording: 1, suggestions: ["seen"] }));
        localStorage.setItem(other, JSON.stringify({ suggestions: ["other"] }));
        localStorage.setItem(publicMarker, JSON.stringify({ comments: ["public"] }));
        sessionStorage.setItem(draftsKey, JSON.stringify({ [draft]: { replacement: "private" }, [otherDraft]: { replacement: "other" } }));
      },
      { marker, other, publicMarker, draft, otherDraft, draftsKey },
    );
    await signIn(page, { email });
    let expired = false;
    await page.route(
      (url) => url.pathname === endpoint,
      (route) =>
        expired
          ? route.fulfill({ status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/example" } })
          : route.abort(),
    );
    const storage = () =>
      page.evaluate(
        ({ marker, other, publicMarker, draftsKey }) => ({
          marker: JSON.parse(localStorage.getItem(marker) ?? "{}"),
          other: JSON.parse(localStorage.getItem(other) ?? "{}"),
          publicMarker: JSON.parse(localStorage.getItem(publicMarker) ?? "{}"),
          drafts: JSON.parse(sessionStorage.getItem(draftsKey) ?? "{}"),
        }),
        { marker, other, publicMarker, draftsKey },
      );
    await page.goto(path);
    const notice = page.getByRole("status").filter({ hasText: failure });
    await expect(notice).toBeVisible();
    const before = await storage();
    expect(before.marker.suggestions).toEqual(["seen"]);
    expect(before.drafts[draft]).toEqual({ replacement: "private" });

    expired = true;
    await page.getByRole("button", { name: retry, exact: true }).click();
    await expect.poll(async () => (await storage()).drafts).toEqual({ [otherDraft]: { replacement: "other" } });
    expect(await storage()).toEqual({
      marker: expect.objectContaining({ wording: 1 }),
      other: before.other,
      publicMarker: expect.objectContaining({ comments: ["public"] }),
      drafts: { [otherDraft]: { replacement: "other" } },
    });
    expect((await storage()).marker.suggestions).toBeUndefined();
    await expect(notice).toHaveCount(0);
  });
}

test("a confirmed refusal ends the shared view and keeps the typed wording on this device", async ({ page }) => {
  const live = await sharedRecord(page);
  await page.clock.install();
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  await field(dialog).fill(`${await field(dialog).inputValue()} Typed sentence.`);
  live.refuse = true;
  await page.clock.runFor(10_000);
  await expect(page.getByRole("heading", { name: "You cannot read this committee’s record right now." })).toBeVisible();
  // The editor that held focus is gone: focus starts on the heading, not the page body.
  await expect(page.getByRole("heading", { name: "You cannot read this committee’s record right now." })).toBeFocused();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")).length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.body.innerText.includes("Each nominee for public office"))).toBe(false);
});

test("an expired session that Access redirects to its login ends the shared view, not a quiet retry", async ({ page }) => {
  await sharedRecord(page);
  let redirect = false;
  await page.route("**/api/snapshot", (route) =>
    redirect
      ? route.fulfill({ status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/example" } })
      : route.fallback(),
  );
  await page.clock.install();
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  const typed = `${await field(dialog).inputValue()} Typed sentence.`;
  await field(dialog).fill(typed);
  redirect = true;
  await page.clock.runFor(10_000);
  await expect(page.getByRole("heading", { name: "You cannot read this committee’s record right now." })).toBeFocused();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")).length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.body.innerText.includes("Each nominee for public office"))).toBe(false);

  redirect = false;
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await expect(page.getByRole("heading", { name: "You cannot read this committee’s record right now." })).toHaveCount(0);
  await selectSentence(page, L245);
  await fullEditor(page);
  await expect(field(dialog)).toHaveValue(typed);
});

test("editor wording is restored after closing and reopening the browser profile", async ({ browser, baseURL }, testInfo) => {
  const profile = testInfo.outputPath("draft-profile");
  const typed = "Recover this wording after restarting the browser.";
  const first = await browser.browserType().launchPersistentContext(profile, { baseURL });
  try {
    const page = first.pages()[0]!;
    await signIn(page, CHAIR);
    const dialog = await openPropose(page, L245);
    await field(dialog).fill(typed);
    await expect(field(dialog)).toHaveValue(typed);
  } finally {
    await first.close();
  }

  const reopened = await browser.browserType().launchPersistentContext(profile, { baseURL });
  try {
    const page = reopened.pages()[0]!;
    await signIn(page, CHAIR);
    const dialog = await openPropose(page, L245);
    await expect(field(dialog)).toHaveValue(typed);
  } finally {
    await reopened.close();
  }
});

test("a target revised while the editor is open stops Save, writes nothing, and the member's wording stays", async ({ page }) => {
  const sent = await mockWrites(page);
  const live = await sharedRecord(page);
  await page.clock.install();
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await field(dialog).fill(`${await field(dialog).inputValue()} Typed sentence.`);
  const typed = await field(dialog).inputValue();
  Object.assign(live, { bump: 1, target: true });
  await page.clock.runFor(10_000);
  await expect(dialog.getByText("#4.2 changed while you were typing.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Amend #4.2", exact: true })).toBeDisabled();
  await expect(field(dialog)).toHaveValue(typed);
  expect(sent).toHaveLength(0);
});

test("the access-ended screen's Sign in is a working control", async ({ page }) => {
  const live = await sharedRecord(page);
  await page.clock.install();
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  await field(dialog).fill(`${await field(dialog).inputValue()} Typed sentence.`);
  live.refuse = true;
  await page.clock.runFor(10_000);
  await expect(page.getByRole("heading", { name: "You cannot read this committee’s record right now." })).toBeVisible();
  // Access still knows the person: signing in again runs in place and reads the record again.
  live.refuse = false;
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await expect(page.getByRole("heading", { name: "You cannot read this committee’s record right now." })).toHaveCount(0);
  await expect(page.locator(".doc").first()).toBeVisible();
});

test("structural numbering follows adopted section 4", async ({ page }) => {
  await patchStructuralFixture(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, "Residents qualify.");
  await tick(dialog, "B").check();
  await tick(dialog, "A").check();
  await expect(dialog.getByText("adopted §4 → projected §5", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("region", { name: "Citations to review" })).toBeVisible();
  await tick(dialog, "A").uncheck();
  // An unchanged number says nothing, so the line is not shown.
  await expect(dialog.getByText("adopted §4 → projected §4", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(/→ projected/)).toHaveCount(0);
  await expect(dialog.getByRole("region", { name: "Citations to review" })).toHaveCount(0);
  await expect(field(dialog)).toHaveValue("All residents qualify.");
});

test("working passage updates citation warnings when a deleted number is reused", async ({ page }) => {
  await patchStructuralFixture(page, undefined, true);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, "Dues are annual.");
  const warnings = dialog.getByRole("region", { name: "Citations to review" });
  await tick(dialog, "E").check();
  await expect(warnings.getByRole("link", { name: "adopted §4", exact: true })).toHaveAttribute(
    "href",
    "#/birthday-party/text/bylaws?line=3",
  );
  await expect(warnings.getByRole("link", { name: /adopted Article IV §5/ })).toHaveAttribute(
    "href",
    "#/birthday-party/text/bylaws?line=5",
  );
  await tick(dialog, "E").uncheck();
  await expect(warnings).toHaveCount(0);
  await tick(dialog, "E").check();
  await expect(warnings.getByRole("listitem")).toHaveCount(2);
});

test("conforming citation wording is filed only on explicit submission", async ({ page }) => {
  await patchStructuralFixture(page, undefined, true);
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  const original = "See Article IV, Sec. 5 of the Birthday Party Bylaws.";
  const corrected = original.replace("Sec. 5", "Sec. 4");
  const dialog = await openPropose(page, original, "rules");
  await expect(field(dialog)).toHaveValue(original);
  await tick(dialog, "H").check();
  await expect(field(dialog)).toHaveValue(corrected);
  expect(sent).toHaveLength(0);
  await dialog.getByLabel("Why?").fill("Conform the citation to the projected dues section.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0]).toMatchObject({ doc: "rules", text: expect.stringContaining(corrected) });
});

test("source expands and contracts Text coverage", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "3").edits.bylaws = [[240, 249, ["One combined rule."]]];
  });
  await signIn(page, CHAIR);
  const editor = await openPropose(page, L245);
  const neighbor = page.locator("article.doc[data-doc-id] > p").filter({ hasText: LINES[240]! });
  await expect(neighbor).toBeVisible();
  const original = await field(editor).elementHandle();
  await tick(editor, "3").check();
  await expect(neighbor).toHaveCount(0);
  await expect(field(editor)).toHaveValue(/One combined rule/);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("p:visible").filter({ hasText: LINES[240]! })).toHaveCount(1);
  await page.emulateMedia({ media: "screen" });
  await tick(editor, "3").uncheck();
  await expect(neighbor).toBeVisible();
  expect(await original!.evaluate((el) => el.isConnected)).toBe(true);
});

for (const [ids, view] of [
  ["4.2,4.3", "Redline"],
  ["2", "Redline"],
  ["2", "Clean"],
  ["2", "Changes only"],
] as const) {
  test(`Combined anchors the adopted paragraph for ${ids} in ${view}`, async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(`/#/birthday-party/combine?sel=${ids}&passage=bylaws:246`);
    await page.getByRole("radio", { name: view }).check({ force: true });
    const original = page.locator('#doc-bylaws > .doc > p[data-para="244-249"]').filter({ hasText: L246 });
    const conflict = page.locator("#doc-bylaws > .doc > .hunk .conflict");
    const url = page.url();
    await expect(original).toBeVisible();
    if (ids === "4.2,4.3") await expect(conflict).toBeVisible();
    await selectSentence(page, L246);
    await page.locator(".selection-menu").getByRole("button", { name: "Propose a change" }).click();
    const editor = page.getByRole("region", { name: "Propose a change" });
    await expect(editor).toBeVisible();
    await expect(original).toBeHidden();
    const jumper = page.getByRole("group", { name: "Changes", exact: true });
    await expect(jumper).toHaveCount(0);
    if (ids === "4.2,4.3") {
      await expect(conflict).toBeHidden();
      await expect(editor.locator(".editor-selected .conflict")).toBeVisible();
      await page.emulateMedia({ media: "print" });
      await expect(conflict).toBeVisible();
      await expect(original).toBeVisible();
      await expect(editor).toBeHidden();
      await page.emulateMedia({ media: "screen" });
    } else {
      await expect(field(editor)).toHaveValue(has(L245));
      await expect(field(editor)).toHaveValue(has(LINES[248]!));
    }
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(original).toBeVisible();
    if (view !== "Clean") await expect(jumper).toBeVisible();
    if (ids === "4.2,4.3") await expect(conflict).toBeVisible();
    await expect(page).toHaveURL(url);
  });
}

test("Present shortcuts stay off while typing in Combined's inline editor", async ({ page }) => {
  await signIn(page, CHAIR);
  // Signed in first: Present hides the account menu, and a selection made before the app knows the person offers nothing.
  await page.goto("/#/birthday-party/combine?sel=2&passage=bylaws:246");
  await expect(page.getByRole("button", { name: /Open account menu/ })).toBeVisible();
  await page.evaluate(() => (location.hash = "#/birthday-party/combine?sel=2&present=1&passage=bylaws:246"));
  await expect(page.getByRole("button", { name: /Open account menu/ })).toHaveCount(0);
  await selectSentence(page, L246);
  await page.locator(".selection-menu").getByRole("button", { name: "Propose a change" }).click();
  const wording = field(page.getByRole("region", { name: "Propose a change" }));
  await expect(wording).toBeFocused();
  await wording.fill("");
  await page.evaluate(() => {
    const scroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, options) {
      if (this.matches(".hunk, .context-head")) document.body.setAttribute("data-jumped", "");
      scroll.call(this, options);
    };
  });
  await wording.pressSequentially("np");
  await expect(wording).toHaveValue("np");
  await expect(page.locator("body[data-jumped]")).toHaveCount(0);
});

// A Propose that got no answer leaves its filing key with the stored draft (SPEC §7); here it is put there as the Text card would.
const KEY = "11111111-2222-4333-8444-555555555555";
const holdKey = (page: Page) =>
  page.evaluate((filingKey) => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith("librecanon/draft/"))
        localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), filingKey }));
  }, KEY);
const storedDrafts = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith("librecanon/draft/"))
      .map((k) => localStorage.getItem(k)!),
  );
const keyedChanges = async (page: Page) => {
  await noticeSet(page);
  await signIn(page, CHAIR);
  const editor = await openPropose(page, NOTICE("30", "mail"));
  for (const id of ["10", "11", "12"]) await tick(editor, id).check();
  await field(editor).fill((await field(editor).inputValue()).replace(NOTICE("30", "mail"), NOTICE("50", "email")));
  await editor.getByLabel("Title").fill("Timing");
  await editor.getByLabel("Why?").fill("Timing reason.");
  await review(editor)
    .getByRole("checkbox", { name: /mail.*email/ })
    .uncheck();
  return editor;
};

test("an unanswered Propose is settled before separate proposals are prepared", async ({ page }) => {
  await mockWrites(page);
  await page.route("**/api/filing?**", (route) => route.fulfill({ json: { filing: { id: "4.5", number: 99, bodyHash: "0".repeat(64) } } }));
  const editor = await keyedChanges(page);
  await holdKey(page);
  const prepare = editor.getByRole("button", { name: "Prepare separate proposals" });
  await prepare.click();
  await expect(editor.getByText("Your earlier try reached the record as #4.5. Press Prepare separate proposals again")).toBeVisible();
  await expect(editor.getByRole("group", { name: "Draft 1", exact: true })).toHaveCount(0);
  await prepare.click();
  await expect(editor.getByRole("group", { name: "Draft 1", exact: true })).toBeVisible();
});

test("a key written by another tab outlives typing, goes with Propose, and not with what is left", async ({ page }) => {
  const sent = await mockWrites(page);
  await page.route("**/api/filing?**", (route) => route.fulfill({ json: { filing: null } }));
  const editor = await keyedChanges(page);
  await holdKey(page);
  await editor.getByLabel("Title").fill("Timing and notice");
  expect((await storedDrafts(page)).join()).toContain(KEY);
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["filingKey"]).toBe(KEY);
  await expect(editor.getByRole("status").filter({ hasText: "Filed as #A." })).toBeVisible();
  expect((await storedDrafts(page)).join()).not.toContain(KEY);
});

for (const [width, height] of [
  [390, 844],
  [1280, 720],
] as const)
  test(`"Propose" is on screen after typing a change at ${width}×${height}, with only the changed sentence repeated`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page, { name: "Jon Bell", roles: { "birthday-party": "member" } });
    await page.goto("/#/birthday-party/text");
    const para = page.locator(".doc p[data-para]", { hasText: "Officer elections belong to odd-year conventions" });
    await para.evaluate((p) => window.scrollBy(0, p.getBoundingClientRect().top - 260));
    await para.click();
    const box = page.getByRole("textbox", { name: "Wording of this paragraph" });
    const card = page.getByRole("region", { name: "Your change" });
    await expect(box).toBeFocused();
    await expect(card.locator(".change-preview")).toHaveCount(0);
    await box.evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(t.value.length, t.value.length));
    await page.keyboard.type(" Proxies do not count.");
    await expect(card.locator(".change-preview")).toHaveText("Proxies do not count.");
    const propose = card.getByRole("button", { name: "Propose" });
    await expect(propose).toBeInViewport({ ratio: 1 });
    // The phone's bottom nav covers the last of the window.
    const nav = await page.locator(".nav").boundingBox();
    const limit = width < 768 ? nav!.y : height;
    const at = (await propose.boundingBox())!;
    expect(at.y + at.height).toBeLessThanOrEqual(limit);
  });

// A small phone (DESIGN §7): the field scrolls inside itself, so the send button stays on the screen, above the tabs. The two
// paragraphs run to 5 and 7 lines at these widths.
for (const viewport of [
  { width: 375, height: 667 },
  { width: 360, height: 740 },
])
  for (const words of ["Removing a member of the Appeals Committee", "Members of the Party are registered"])
    test(`Propose stays on a ${viewport.width}x${viewport.height} phone under "${words}"`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, { name: "Jon Bell", roles: { "birthday-party": "member" } });
      await page.goto("/#/birthday-party/text?view=adopted");
      await page.locator(".doc p[data-para]", { hasText: words }).click();
      const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
      await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
      await page.keyboard.type(" Proxies do not count.");
      const card = page.getByRole("region", { name: "Your change" });
      await expect(card.getByText("Nothing is sent until you press Propose below.")).toBeVisible();
      const send = card.getByRole("button", { name: "Propose", exact: true });
      await expect(send).toBeInViewport({ ratio: 1 });
      const button = (await send.boundingBox())!;
      expect(button.y + button.height).toBeLessThanOrEqual((await page.locator("nav.nav").boundingBox())!.y);
      // Nothing lies over it: the meeting bar and the tabs are both pinned to that edge.
      expect(
        await send.evaluate((el) =>
          el.contains(document.elementFromPoint(el.getBoundingClientRect().x + 2, el.getBoundingClientRect().bottom - 2)),
        ),
      ).toBe(true);
    });
