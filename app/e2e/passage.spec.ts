// The working passage (#43; SPEC §9): borrow proposed changes into the editor's wording, reconcile conflicts, file one motion.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { lpo, mockWrites, patch, proposal, selectSentence, signIn } from "./helpers";

const CHAIR = { name: "Seed import", roles: { lpo: "chair" } };
const snap = JSON.parse(readFileSync("public/data/snapshot.json", "utf8"));
const LINES: string[] = lpo(snap).documents[0].base.text.split("\n");
const L245 = LINES[245]!;
const L161 = LINES[161]!;
const P42 = proposal(snap, "4.2").edits.bylaws as Array<[number, number, string[]]>;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (s: string) => new RegExp(esc(s));

async function openPropose(page: Page, sentence: string) {
  await page.goto("/#/lpo/text");
  await selectSentence(page, sentence);
  await page.getByRole("button", { name: "Propose a change" }).click();
  return page.getByRole("dialog", { name: "Propose a change" });
}
const tick = (dialog: ReturnType<Page["getByRole"]>, id: string) => dialog.getByRole("checkbox", { name: `Select #${id}`, exact: true });
const field = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("textbox", { name: /^Your wording/ }).first();

test("offers the proposals that change a passage; an untouched passage drafts as before", async ({ page }) => {
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  const group = dialog.getByRole("group", { name: "Proposed changes to this passage" });
  for (const id of ["3", "4.0", "4.1", "4.2", "6"]) await expect(tick(group, id)).not.toBeChecked();
  await expect(tick(group, "2")).toHaveCount(0);
  await expect(field(dialog)).toHaveValue(LINES.slice(244, 249).join(" "));
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const quiet = await openPropose(page, L161);
  await expect(quiet.getByText("No other proposal changes this passage.")).toBeVisible();
  await expect(quiet.getByRole("checkbox", { name: /^Select #/ })).toHaveCount(0);
});

test("a conflict stays highlighted, reads as the current wording and blocks Save", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  await tick(dialog, "4.0").check();
  await tick(dialog, "4.2").check();
  await expect(dialog.locator(".conflict .heading", { hasText: "Choose a version or reword it" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Use #4.0’s wording" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Use #4.2’s wording" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Keep the current wording" })).toBeVisible();
  await expect(dialog.getByText("1 conflict to reconcile")).toBeVisible();
  await expect(field(dialog)).toHaveValue(has(L245));
  await dialog.getByLabel("Justification").fill("Because.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  const link = dialog.getByText("Before saving:").getByRole("link", { name: "Choose a version at the conflict in Article XI – Nominating Conventions, or reword it." });
  await expect(link).toBeVisible();
  expect(sent).toHaveLength(0);
  await link.click();
  await expect(dialog.getByRole("radio", { name: "Use #4.0’s wording" })).toBeFocused();
  await dialog.getByRole("radio", { name: "Use #4.2’s wording" }).check();
  await expect(field(dialog)).toHaveValue(has(P42[0]![2][0]!));
  await expect(dialog.getByText("All conflicts reconciled.")).toBeVisible();
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain(P42[0]![2][0]!);
});

test("rewording the conflicting sentence reconciles it", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  await tick(dialog, "4.0").check();
  await tick(dialog, "4.2").check();
  const before = await field(dialog).inputValue();
  await field(dialog).fill(before.replace(L245, "Reworded sentence."));
  await expect(dialog.locator(".conflict .heading", { hasText: "Reconciled in your wording" })).toBeVisible();
  await expect(dialog.getByText("All conflicts reconciled.")).toBeVisible();
  await dialog.getByLabel("Justification").fill("Because.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("Reworded sentence.");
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
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon/draft/")))).toEqual([]);
});

test("selection, choices and typing make no request and leave the hash alone", async ({ page }) => {
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  const hash = await page.evaluate(() => location.hash);
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/")) requests.push(r.url()); });
  await dialog.getByRole("button", { name: "Select all" }).click();
  await dialog.getByRole("button", { name: "Clear" }).click();
  await tick(dialog, "4.0").check();
  await tick(dialog, "4.2").check();
  await dialog.getByRole("radio", { name: "Use #4.0’s wording" }).check();
  await field(dialog).fill("Typed.");
  await dialog.getByRole("button", { name: /^Go to/ }).first().click();
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => location.hash)).toBe(hash);
});

test("Amend names the target as included and marks the current side", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await expect(dialog.getByText("Included with #4.2")).toBeVisible();
  await expect(tick(dialog, "4.2")).toHaveCount(0);
  await tick(dialog, "4.0").check();
  await expect(dialog.getByRole("radio", { name: "Use #4.0’s wording" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Use #4.2’s wording (current wording)" })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Keep the current wording" })).toHaveCount(0);
});

test("two changes that grow into each other stop Save", async ({ page }) => {
  await patch(page, (json) => {
    lpo(json).proposals.push({ ...structuredClone(proposal(json, "7")), id: "X", number: 111, title: "Wide change", edits: { bylaws: [[152, 162, ["One line."]]] } });
  });
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, LINES[154]!);
  await dialog.getByRole("button", { name: "Add another change" }).click();
  await dialog.getByLabel("Section", { exact: true }).selectOption({ label: "– Sec. 1. Budget" });
  await dialog.getByRole("button", { name: "Change this section" }).click();
  for (const box of await dialog.getByRole("checkbox", { name: "Select #X", exact: true }).all()) await box.check();
  await expect(dialog.getByText("Changes 1 and 2 now cover the same wording. Remove one of them.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Propose", exact: true })).toBeDisabled();
});

test("works at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  for (const id of ["4.0", "4.2"]) {
    await tick(dialog, id).focus();
    await page.keyboard.press("Space");
  }
  await dialog.getByRole("radio", { name: "Use #4.2’s wording" }).focus();
  await page.keyboard.press("Space");
  await expect(dialog.getByText("All conflicts reconciled.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
});

// ---- the motion review and filing more than once (#43 D9, D11) ----
const NOTICE = (n: string, how: string) => `Members shall receive ${n} days’ notice by ${how}.`;
async function noticeSet(page: Page, extra?: (json: any) => void) {
  await patch(page, (json) => {
    extra?.(json);
    const set = lpo(json);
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
const review = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("group", { name: "In this motion" });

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
  const preview = dialog.getByRole("region", { name: "Preview of this motion" });
  await expect(preview).toContainText("50");
  await expect(preview).not.toContainText("email");
  await dialog.getByLabel("Justification").fill("Timing.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).not.toHaveProperty("parent");
  expect(sent[0]!.body["changes"][0].text).toContain(NOTICE("50", "mail"));
  // Filed as #A; the editor stays, with the working passage intact and the filed change marked.
  await expect(dialog.getByText("Filed as #A.")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Go to #A" })).toBeVisible();
  await expect(review(dialog).getByRole("checkbox", { name: /30.*50/ })).toBeDisabled();
  await expect(review(dialog).getByText("Filed as #A", { exact: true })).toBeVisible();
  await expect(field(dialog)).toHaveValue(has(NOTICE("50", "email")));
  await expect(dialog.getByLabel("Justification")).toHaveValue("");
  // Email alone, against the adopted text: "30 days" stays.
  await dialog.getByLabel("Justification").fill("Delivery.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.body["changes"][0].text).toContain(NOTICE("30", "email"));
  await expect(page).toHaveURL(/#\/lpo\/p\/A$/);
  expect(sent.every((s) => !("parent" in s.body))).toBe(true);
});

test("a refused save keeps the working passage", async ({ page }) => {
  await mockWrites(page, [{ path: "/api/propose", status: 409, json: { error: "stale-base" } }]);
  await noticeSet(page);
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, NOTICE("30", "mail"));
  await tick(dialog, "12").check();
  await dialog.getByLabel("Justification").fill("Because.");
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
    const set = lpo(json);
    const own = proposal(json, "4.2").edits.bylaws;
    const add = (id: string, n: number, parentId: string, depth: number, edits: unknown[]) =>
      set.proposals.push({ ...structuredClone(proposal(json, "4.2")), id, number: n, title: `Amendment ${id}`, parentId, depth, edits: { bylaws: edits } });
    add("A1", 121, "4.2", 1, [...own, [246, 246, ["A1 sentence."]]]);
    add("A2", 122, "4.2", 1, [...own, [248, 248, ["A2 sentence."]]]);
    add("A1.1", 123, "A1", 2, [...own, [246, 246, ["A1 sentence."]], [244, 244, ["A1.1 sentence."]]]);
  });
  await signIn(page, CHAIR);
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  for (const id of ["A1", "A2", "A1.1"]) await tick(dialog, id).check();
  await expect(dialog.getByText(/third-degree/)).toHaveCount(0);
  await dialog.getByLabel("Justification").fill("Both.");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["parent"]).toBe(proposal(snap, "4.2").number);
  const text = sent[0]!.body["changes"][0].text as string;
  expect(text).toContain("A1 sentence.");
  expect(text).toContain("A2 sentence.");
});

// ---- opening from Combined (#43 D5) ----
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
  await signIn(page, CHAIR);
  await page.goto("/#/lpo/combine?sel=4.0,4.2");
  await selectIn(page, ".doc .conflict .version p.text");
  await page.locator(".selection-menu").getByRole("button", { name: "Amend #4.0", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.0" });
  await expect(tick(dialog, "4.2")).toBeChecked();
  await expect(dialog.getByText("Included with #4.0")).toBeVisible();
  await expect(dialog.locator(".conflict")).toHaveAttribute("data-owners", "4.0 4.2");
  const hash = await page.evaluate(() => location.hash);
  const requests: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/")) requests.push(r.url()); });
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
  await page.goto("/#/lpo/combine?sel=4.1&blank.4.1.X=10");
  await selectSentence(page, L246);
  await page.locator(".selection-menu").getByRole("button", { name: "Propose a change", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  await expect(tick(dialog, "4.1")).toBeChecked();
  await expect(field(dialog)).toHaveValue(/no fewer than 10 registered members/);
  await expect(field(dialog)).not.toHaveValue(/\[\[X\]\]/);
});

test("an unpicked borrowed blank blocks Save", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/lpo/combine?sel=4.1");
  await selectSentence(page, L246);
  await page.locator(".selection-menu").getByRole("button", { name: "Propose a change", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  await dialog.getByLabel("Justification").fill("Because.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByText("Before saving:").getByRole("link", { name: /The wording uses #4\.1’s blank “Minimum registered members to nominate a non-Libertarian candidate” without a value\. Choose its value under Selected changes, or reword it\./ })).toBeVisible();
  expect(sent).toHaveLength(0);
});

test("a restored draft from Combined keeps the typing and offers the selection", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto("/#/lpo/combine?sel=3");
  const open = async () => {
    await selectSentence(page, L246);
    await page.locator(".selection-menu").getByRole("button", { name: "Propose a change", exact: true }).click();
    return page.getByRole("dialog", { name: "Propose a change" });
  };
  let dialog = await open();
  await expect(tick(dialog, "3")).toBeChecked();
  await field(dialog).fill(`${await field(dialog).inputValue()} My own sentence.`);
  await page.reload();
  dialog = await open();
  await expect(field(dialog)).toHaveValue(/My own sentence\./);
  await expect(dialog.getByText("The selected changes now read differently here")).toBeVisible();
});

// ---- second review (#43) ----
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
  await dialog.getByLabel("Section", { exact: true }).selectOption({ label: "Start of the document" });
  await dialog.getByRole("button", { name: "Add a new section here" }).click();
  await dialog.getByLabel("Section heading").fill("Brand new");
  await dialog.getByLabel("Section wording").fill("A whole new rule.");
  await review(dialog).getByRole("checkbox", { name: /mail.*email/ }).uncheck();
  await dialog.getByLabel("Justification").fill("One.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("A whole new rule.");
  await expect(dialog.getByText("Filed as #A.")).toBeVisible();
  await expect(dialog.getByLabel("Section heading")).toHaveCount(0);
});

test("in Edit the left-out wording is never silently dropped: no per-change choice is offered", async ({ page }) => {
  const sent = await mockWrites(page);
  await noticeSet(page);
  await signIn(page, CHAIR);
  await page.goto("/#/lpo/p/12");
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Edit #12" });
  await field(dialog).fill((await field(dialog).inputValue()).replace("30 days’ notice by email", "50 days’ notice by mail"));
  await expect(review(dialog)).toBeVisible();
  await expect(review(dialog).getByRole("checkbox")).toHaveCount(0);
  await dialog.getByLabel("Justification").fill("Because.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["changes"][0].text).toContain("50 days’ notice by mail");
});

test("Go to and the Save problem open a collapsed Selected changes", async ({ page }) => {
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, L245);
  await tick(dialog, "4.0").check();
  await tick(dialog, "4.2").check();
  await dialog.locator("details.editor-selected > summary").click();
  await expect(dialog.getByRole("radio", { name: "Use #4.0’s wording" })).toBeHidden();
  await dialog.getByRole("button", { name: /^Go to/ }).first().click();
  await expect(dialog.getByRole("radio", { name: "Use #4.0’s wording" })).toBeFocused();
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
    lpo(json).proposals.push({ ...structuredClone(proposal(json, "7")), id: "A", number: 99, title: "Already there", edits: { bylaws: [[155, 156, ["Something else."]]] } });
  });
  await signIn(page, CHAIR);
  const dialog = await openPropose(page, NOTICE("30", "mail"));
  await twoChanges(page, dialog);
  await expect(tick(dialog, "A")).toBeVisible();
  await review(dialog).getByRole("checkbox", { name: /mail.*email/ }).uncheck();
  await dialog.getByLabel("Justification").fill("One.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByText("Filed as #A.")).toBeVisible();
  await expect(tick(dialog, "A")).toHaveCount(0);
});

test("a reload does not offer a filed change for filing again", async ({ page }) => {
  await mockWrites(page);
  await noticeSet(page);
  await signIn(page, CHAIR);
  let dialog = await openPropose(page, NOTICE("30", "mail"));
  await twoChanges(page, dialog);
  await review(dialog).getByRole("checkbox", { name: /mail.*email/ }).uncheck();
  await dialog.getByLabel("Justification").fill("One.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByText("Filed as #A.")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Propose a change" }).waitFor({ state: "hidden", timeout: 500 }).catch(() => {});
  dialog = await openPropose(page, NOTICE("30", "mail"));
  await expect(review(dialog).getByRole("checkbox", { name: /30.*50/ })).toBeDisabled();
});
