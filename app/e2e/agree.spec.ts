import { expect, test } from "@playwright/test";
import { mockWrites, patch, proposal, signIn, railAction } from "./helpers";

// Preview wording and record it as agreed (SPEC §9). Writes are mocked; the real Worker and D1 are covered by backend.spec.ts.
const CHAIR = { name: "Chris Chair", roles: { "birthday-party": "chair" } };
const MEMBER = { name: "Pat Member", roles: { "birthday-party": "member" } };
const ID = "4.2";

const dialogOf = (page: import("@playwright/test").Page) =>
  page.getByRole("dialog", { name: new RegExp(`^(Preview|Record agreed) wording · #${ID}$`) });
const open = async (page: import("@playwright/test").Page) => {
  await page.goto(`/#/birthday-party/p/${ID}`);
  // The chair's button on an undecided item names the task; everyone else previews.
  const direct = page.getByRole("button", { name: /^(Preview wording|Record as agreed wording)$/ }).first();
  const more = page.getByRole("button", { name: "More actions" });
  await expect(direct.or(more)).toBeVisible();
  // The action waits under More, in the sidebar or the bottom bar.
  if (!(await direct.isVisible())) await more.click();
  await direct.click();
};
/** The item is before the committee, on its current revision. */
const considering = (page: import("@playwright/test").Page) =>
  patch(page, (json) => {
    Object.assign(proposal(json, ID), { locked: true });
  });

test("the chair previews wording and records it as agreed in one write, with no manner and no decision", async ({ page }) => {
  await considering(page);
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await open(page);
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  // The chair's sheet is named for what it does; a member's is a preview (below).
  await expect(page.getByRole("dialog", { name: `Record agreed wording · #${ID}`, exact: true })).toBeVisible();
  await expect(dialog.getByText("vote open")).toBeVisible();
  await expect(
    dialog.getByText(`Recording replaces the wording of #${ID} with what the committee agreed; it does not decide #${ID}.`),
  ).toBeVisible();
  // Title and explanation are not this record's: they carry over.
  await expect(dialog.getByLabel("Title")).toHaveCount(0);
  const wording = dialog.getByLabel("Your wording").first();
  await wording.fill(`${await wording.inputValue()} The committee agreed this sentence.`);
  await expect(dialog.getByRole("region", { name: "Preview of this motion" })).toContainText("The committee agreed this sentence.");
  await dialog.getByLabel(/^Note \(optional\)/).fill("Agreed aloud.");
  await dialog.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toMatch(/^\/api\/proposal\/\d+\/agree$/);
  expect(sent[0]!.body).toMatchObject({
    set: "birthday-party",
    expectedRev: 1,
    note: "Agreed aloud.",
    date: new Date().toLocaleDateString("en-CA"),
  });
  expect(Object.keys(sent[0]!.body).sort()).toEqual(["changes", "date", "expectedRev", "note", "set"]);
  expect(sent[0]!.body["changes"][0].text).toContain("The committee agreed this sentence.");
  expect(sent.some((m) => m.path === "/api/status")).toBe(false);
});

test("the chair's button on an undecided item reads Record as agreed wording", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto(`/#/birthday-party/p/${ID}`);
  await expect(await railAction(page, "Record as agreed wording")).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview wording", exact: true, includeHidden: true })).toHaveCount(0);
});

test("the same flow is open on a draft", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await open(page);
  const dialog = dialogOf(page);
  await expect(dialog.getByText(/· draft$/)).toBeVisible();
  const wording = dialog.getByLabel("Your wording").first();
  await wording.fill(`${await wording.inputValue()} Agreed.`);
  // A cleared date is the chair's own today, never left for the Worker to take the UTC day.
  await dialog.getByLabel("Date agreed").fill("");
  await dialog.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toMatch(/\/agree$/);
  expect((sent[0]!.body as { date?: string }).date).toBe(await page.evaluate(() => new Date().toLocaleDateString("en-CA")));
});

test("wording shown for context stays out of what is recorded, and nothing offers to make it the wording", async ({ page }) => {
  const inserted = new Map<string, string[]>();
  await patch(page, (json) => {
    Object.assign(proposal(json, ID), { locked: true });
    for (const p of json.sets.find((s: { id: string }) => s.id === "birthday-party").proposals)
      inserted.set(
        p.id,
        (Object.values(p.edits ?? {}).flat() as Array<[number, number, string[]]>).flatMap((e) => e[2]),
      );
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await open(page);
  const dialog = dialogOf(page);
  const wording = dialog.getByLabel("Your wording").first();
  const before = await wording.inputValue();
  const offered = dialog
    .getByRole("group", { name: /^Proposed changes to th(is|ese) passages?$/ })
    .getByRole("checkbox", { name: /^Select #/ });
  await expect(offered.first()).toBeVisible();
  const other = (
    (await offered.first().getAttribute("aria-label")) ?? (await offered.first().evaluate((el) => el.closest("label")?.textContent ?? ""))
  ).replace(/^.*#/, "");
  await offered.first().check();
  // The comparison shows the other proposal; the wording being recorded does not follow it, and nothing offers to make it.
  await expect(dialog.getByRole("region", { name: "With selected proposals" })).toBeVisible();
  await expect(wording).toHaveValue(before);
  await expect(dialog.getByRole("button", { name: /Use the selected changes/ })).toHaveCount(0);
  await wording.fill(`${before} Only this.`);
  await dialog.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect.poll(() => sent.length).toBe(1);
  const text: string = sent[0]!.body["changes"][0].text;
  expect(text).toContain("Only this.");
  const theirs = (inserted.get(other) ?? []).filter((line) => line.trim() && !before.includes(line));
  expect(theirs.length, `#${other} adds wording of its own`).toBeGreaterThan(0);
  for (const line of theirs) expect(text, line).not.toContain(line);
});

test("a conflict among the selected changes does not stop the chair recording", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, ID), { locked: true });
  });
  const sent = await mockWrites(page);
  await signIn(page, CHAIR);
  await open(page);
  const dialog = dialogOf(page);
  for (const box of await dialog
    .getByRole("group", { name: /^Proposed changes to th(is|ese) passages?$/ })
    .getByRole("checkbox", { name: /^Select #/ })
    .all())
    await box.check();
  // The comparison does show a conflict among them; it is comparison only and asks nothing of the chair.
  await expect(dialog.locator(".editor-selected .conflict").first()).toBeVisible();
  await expect(dialog.getByText(/conflicts? to reconcile/)).toHaveCount(0);
  const wording = dialog.getByLabel("Your wording").first();
  await wording.fill(`${await wording.inputValue()} Agreed anyway.`);
  await dialog.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect.poll(() => sent.length).toBe(1);
});

test("a member can preview the wording but cannot record it", async ({ page }) => {
  await considering(page);
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await open(page);
  const dialog = dialogOf(page);
  await expect(page.getByRole("dialog", { name: `Preview wording · #${ID}`, exact: true })).toBeVisible();
  await expect(page.locator("button", { hasText: /^Record as agreed wording$/ })).toHaveCount(0);
  await expect(dialog.getByText("Preview only: the committee's chair records agreed wording.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Record as agreed wording" })).toHaveCount(0);
  await expect(dialog.getByLabel(/^Note \(optional\)/)).toHaveCount(0);
  const wording = dialog.getByLabel("Your wording").first();
  await wording.fill("Something the member is trying out.");
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Discard wording" }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toHaveLength(0);
});

test("a refusal because someone decided meanwhile keeps the dialog and the wording, and says why", async ({ page }) => {
  await considering(page);
  await mockWrites(page, [{ path: /\/agree$/, status: 409, json: { error: "decided" } }]);
  await signIn(page, CHAIR);
  await open(page);
  const dialog = dialogOf(page);
  const wording = dialog.getByLabel("Your wording").first();
  await wording.fill("Typed wording that must survive.");
  await dialog.getByRole("button", { name: "Record as agreed wording" }).click();
  await expect(dialog.getByRole("alert").first()).toContainText("It has been decided, so that cannot change.");
  await expect(wording).toHaveValue("Typed wording that must survive.");
});

test("a decided item opens as a preview only", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, ID), { locked: true, status: "recommended" });
  });
  await mockWrites(page);
  await signIn(page, CHAIR);
  await open(page);
  const dialog = dialogOf(page);
  await expect(dialog.getByText("This item is decided, so this is a preview only.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Record as agreed wording" })).toHaveCount(0);
});

test("on a narrow screen the keyboard reaches the agreement fieldset and the footer", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await considering(page);
  await mockWrites(page);
  await signIn(page, CHAIR);
  await open(page);
  const dialog = dialogOf(page);
  const note = dialog.getByLabel(/^Note \(optional\)/);
  await note.focus();
  await expect(note).toBeFocused();
  // The keyboard goes from the note on to the footer's button, whatever lies between.
  const record = dialog.getByRole("button", { name: "Record as agreed wording" });
  let reached = false;
  for (let i = 0; i < 40 && !reached; i++) {
    await page.keyboard.press("Tab");
    reached = await record.evaluate((el) => el === document.activeElement);
  }
  expect(reached).toBe(true);
  await expect(record).toBeInViewport();
});
