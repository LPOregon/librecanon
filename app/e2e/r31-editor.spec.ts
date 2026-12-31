/// <reference path="../src/vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { mockWrites, patch, proposal, recordAction, signIn } from "./helpers";

// The editor in Amend and on a short window (SPEC §9 Working passage).
const CHAIR = { name: "Wren Ashby", roles: { "birthday-party": "chair" } };

type Edit = [number, number, string[]];
const set = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")).sets.find(
  (s: { id: string }) => s.id === "birthday-party",
) as { documents: Array<{ base: { text: string } }>; proposals: Array<{ id: string; edits: { bylaws: Edit[] } }> };
const adopted = set.documents[0]!.base.text.split("\n");
const editsOf = (id: string) => set.proposals.find((p) => p.id === id)!.edits.bylaws;
/** The words of a text, blank lines aside. */
const words = (text: string | string[]) => (typeof text === "string" ? text.split("\n") : text).filter((line) => line.trim());

async function amending(page: Page, id: string) {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto(`/#/birthday-party/p/${id}`);
  await recordAction(page, "Amend");
  const dialog = page.getByRole("dialog", { name: `Amend #${id}` });
  await expect(dialog).toBeVisible();
  return { sent, dialog, file: dialog.getByRole("button", { name: `Amend #${id}`, exact: true }) };
}

test("leaving the parent's change says so, keeps its heading in the preview, and sends nothing for it", async ({ page }) => {
  const [first, second] = editsOf("1b") as [Edit, Edit];
  const { sent, dialog, file } = await amending(page, "1b");
  const preview = dialog.getByRole("region", { name: "Preview of this proposal" });
  const heading = preview.getByRole("heading", { name: /Sec\. 4\. Quorum/ });
  await expect(heading).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Remove this change" })).toHaveCount(0);

  await dialog.getByRole("group", { name: "Change 2" }).getByRole("button", { name: "Leave #1b’s change as it is" }).click();
  await expect(dialog.getByText(/^Your amendment leaves #1b’s change to .* as it is\./)).toBeVisible();
  await expect(dialog.getByText("Removed the change to")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Put it back" })).toBeFocused();
  await expect(heading).toHaveCount(1);
  await expect(preview).toContainText(second[2][0]!);

  await dialog.getByRole("button", { name: "Put the adopted words back" }).click();
  await expect(dialog.getByLabel("Your wording")).toHaveValue(adopted[first[0]]!);
  await expect(dialog.getByLabel("Your wording")).toBeFocused();
  await file.click();
  await expect.poll(() => sent.length).toBe(1);
  const lines = words(sent[0]!.body["changes"][0].text);
  // The first passage reads as adopted, and the second as #1b has it: the amendment says nothing about it.
  expect(lines).toContain(adopted[first[0]]);
  expect(lines).not.toContain(first[2][0]);
  expect(lines).toContain(second[2][0]);
  expect(lines).not.toContain(adopted[second[0]]);
});

test("a box left alone and put back is there again, and a box typed in says the parent's change stays when removed", async ({ page }) => {
  const { dialog } = await amending(page, "1b");
  const two = dialog.getByRole("group", { name: "Change 2" });
  await two.getByRole("button", { name: "Leave #1b’s change as it is" }).click();
  await dialog.getByRole("button", { name: "Put it back" }).click();
  await expect(dialog.getByLabel("Your wording, change 2")).toBeFocused();
  await dialog.getByLabel("Your wording, change 2").fill("A quorum is nine members.");
  await expect(two.getByRole("button", { name: "Put the adopted words back" })).toHaveCount(0);
  await two.getByRole("button", { name: "Remove this change" }).click();
  await expect(dialog.getByText(/^Your amendment leaves #1b’s change to .* as it is\./)).toBeVisible();
  const preview = dialog.getByRole("region", { name: "Preview of this proposal" });
  await expect(preview.getByRole("heading", { name: /Sec\. 4\. Quorum/ })).toHaveCount(1);
});

test("Put the adopted words back ticks every change again", async ({ page }) => {
  const [first] = editsOf("1b") as [Edit];
  const { dialog } = await amending(page, "1b");
  const one = dialog.getByRole("group", { name: "Change 1" });
  const box = dialog.getByLabel("Your wording, change 1");
  const parents = await box.inputValue();
  await one.getByRole("button", { name: "Put the adopted words back" }).click();
  const ticks = dialog.getByRole("checkbox", { name: /^Include in this proposal/ });
  const all = await ticks.count();
  for (let i = 0; i < all; i++) await ticks.nth(i).uncheck();
  // The words are still the person's, so nothing offers to overwrite them.
  await expect(one.getByRole("button", { name: "Put the adopted words back" })).toHaveCount(0);
  await box.fill(parents);
  await one.getByRole("button", { name: "Put the adopted words back" }).click();
  await expect(box).toHaveValue(adopted[first[0]]!);
  for (let i = 0; i < (await ticks.count()); i++) await expect(ticks.nth(i)).toBeChecked();
});

// #5 strikes and rewrites; #9 adds lines the adopted text does not have.
for (const id of ["5", "9"]) {
  test(`putting the adopted words back on every box of #${id} files the adopted text`, async ({ page }) => {
    const { sent, dialog, file } = await amending(page, id);
    const back = dialog.getByRole("button", { name: "Put the adopted words back" });
    await expect(back.first()).toBeVisible();
    while (await back.count()) await back.first().click();
    await file.click();
    await expect.poll(() => sent.length).toBe(1);
    expect(words(sent[0]!.body["changes"][0].text)).toEqual(words(adopted));
  });
}

test("an unticked change is counted beside the button that files", async ({ page }) => {
  const { dialog } = await amending(page, "1b");
  await dialog.getByRole("button", { name: "Put the adopted words back" }).first().click();
  await dialog.getByLabel("Your wording, change 2").fill(`${adopted[editsOf("1b")[1]![0]]} And one more.`);
  const ticks = dialog.getByRole("checkbox", { name: /^Include in this proposal/ });
  const all = await ticks.count();
  expect(all).toBeGreaterThan(1);
  await expect(dialog.getByText(/left out\.$/)).toHaveCount(0);
  await ticks.first().uncheck();
  await expect(dialog.getByText(`1 of ${all} changes is left out.`)).toBeVisible();
});

test("Back to your wording brings the box back from the preview @timing", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  const { dialog } = await amending(page, "1b");
  const box = dialog.getByLabel("Your wording, change 1");
  await box.click();
  await expect(dialog.getByRole("button", { name: "Back to your wording" })).toHaveCount(0);
  await dialog.locator(".body").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(box).not.toBeInViewport();
  await dialog.getByRole("button", { name: "Back to your wording" }).click();
  await expect(box).toBeFocused();
  await expect(box).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "Back to your wording" })).toHaveCount(0);
});

const OLD = "Only if #3 passes";
const NEW = "Only if #3 and #5 pass";

/** 4.2, with a Depends on line, open for its author's edit; `moveNext` has the chair change the line from the next read on. */
async function depending(page: Page) {
  const sent = await mockWrites(page);
  await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "member" } });
  let moved = false;
  await patch(page, (json) => {
    const p = proposal(json, "4.2");
    p.condition = OLD;
    if (!moved) return;
    json.revision++;
    Object.assign(p, { wordingFrom: p.revision, revision: p.revision + 1, condition: NEW });
  });
  const edit = async () => {
    await recordAction(page, "Edit");
    await expect(dialog).toBeVisible();
  };
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await page.goto("/#/birthday-party/p/4.2");
  await edit();
  return {
    sent,
    dialog,
    edit,
    depends: dialog.getByLabel("Depends on"),
    save: dialog.getByRole("button", { name: "Save edit" }),
    moveNext: () => void (moved = true),
    moveOn: async () => {
      moved = true;
      const read = page.waitForResponse("**/data/snapshot.json");
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await read;
    },
  };
}

test("a Depends on line the chair changed meanwhile stands under a reason typed by the author @timing", async ({ page }) => {
  const { sent, dialog, depends, save, moveOn } = await depending(page);
  await expect(depends).toHaveValue(OLD);
  await dialog.getByLabel("Why?").fill("The reason I came to write.");
  await moveOn();
  await expect(depends).toHaveValue(NEW);
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toMatchObject({ condition: NEW });
});

test("a Depends on line the chair changed meanwhile stands under wording typed by the author @timing", async ({ page }) => {
  const { sent, dialog, depends, save, moveOn } = await depending(page);
  await dialog.getByLabel("Your wording").first().fill("My own words for this rule.");
  await moveOn();
  await expect(depends).toHaveValue(NEW);
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toMatchObject({ condition: NEW });
});

test("a reload does not bring back a Depends on line nobody typed @timing", async ({ page }) => {
  const { sent, dialog, edit, depends, save, moveNext } = await depending(page);
  await dialog.getByLabel("Your wording").first().fill("My own words for this rule.");
  moveNext();
  await page.reload();
  await edit();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue("My own words for this rule.");
  await expect(depends).toHaveValue(NEW);
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toMatchObject({ condition: NEW });
});

test("a typed Depends on line is kept over a change and a reload, and the change is said before saving @timing", async ({ page }) => {
  const { sent, dialog, edit, depends, save, moveOn } = await depending(page);
  await depends.fill("Only if the hall is free");
  await moveOn();
  const said = dialog.getByText(`The Depends on line now reads “${NEW}”. Saving puts yours in its place.`);
  await expect(said).toBeVisible();
  await page.reload();
  await edit();
  await expect(depends).toHaveValue("Only if the hall is free");
  await expect(said).toBeVisible();
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toMatchObject({ condition: "Only if the hall is free" });
});
