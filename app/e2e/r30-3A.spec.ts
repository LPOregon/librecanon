import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { mockWrites, patch, proposal, signIn } from "./helpers";

// Fix round of 2026-12-30, lane 3A: the chair's step, the meeting's bar and its minutes.
const EMAIL = "chair@example.org";
const CHAIR = { name: "Jeanne Sato", email: EMAIL, roles: { "birthday-party": "chair" } };
const KEY = `librecanon/meeting/${createHash("sha256").update(EMAIL).digest("hex")}/birthday-party`;
const note = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`).first();
const button = (page: Page, id: string, name: string) => step(page, id).getByRole("button", { name, exact: true });
const bar = (page: Page) => page.getByRole("region", { name: "Meeting", exact: true });
const minutes = (page: Page) => page.getByRole("region", { name: /^For the minutes/ });
const open = async (page: Page, hash: string) => {
  await signIn(page, CHAIR);
  await page.goto(`/#/birthday-party/${hash}`);
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
};
const openNote = async (page: Page, id: string) => {
  await open(page, "text");
  await note(page, id).locator(".note-head").click();
  await expect(step(page, id)).toBeVisible();
};
const today = (page: Page) => page.evaluate(() => new Date().toLocaleDateString("en-CA"));
const voteOpen = (json: any, id: string) =>
  Object.assign(proposal(json, id), {
    locked: true,
    considerationHistory: [{ id: "3", action: "begin", boundRev: 1, by: "Chris Chair", date: "2026-12-20" }],
  });
const recommended = (json: any, id: string) =>
  Object.assign(proposal(json, id), {
    locked: true,
    status: "recommended",
    statusHistory: [{ id: "9", status: "recommended", date: "2026-12-20", by: "Chris Chair", consensus: true }],
  });

test("a hold-over to the day it is recorded is refused on the field, and one sent says what it was drawn on", async ({ page }) => {
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Hold over").click();
  await step(page, "1")
    .getByLabel("Hold over until")
    .fill(await today(page));
  await step(page, "1").getByLabel("Why?").fill("Waiting for counsel");
  await button(page, "1", "Hold over").click();
  await expect(step(page, "1").getByLabel("Hold over until")).toHaveAccessibleDescription(
    "Hold over to a later day. Every open item is already on the next meeting's list.",
  );
  expect(sent).toHaveLength(0);
  await step(page, "1").getByLabel("Hold over until").fill("2099-01-03");
  await button(page, "1", "Hold over").click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toMatchObject({ to: "2099-01-03", expectedRev: expect.any(Number) });
});

test("a close goes on after the chair's own agreed wording, drawn on that wording", async ({ page }) => {
  let agreed = false;
  const json = await (await page.request.get("/data/snapshot.json")).json();
  await page.route("**/api/snapshot", (route) => {
    const copy = structuredClone(json);
    voteOpen(copy, "1");
    if (agreed) {
      copy.revision += 1;
      const p = proposal(copy, "1");
      Object.assign(p, { revision: 2, wordingRevision: 2 });
      p.considerationHistory.push({ id: "8", action: "agree", boundRev: 2, fromRev: 1, by: CHAIR.name, date: "2026-12-21" });
    }
    return route.fulfill({ json: copy });
  });
  const sent = await mockWrites(page);
  await open(page, "p/1");
  await expect(step(page, "1")).toBeVisible();
  await button(page, "1", "Close the vote").click();
  const why = step(page, "1").getByLabel(/^Why close/);
  await why.fill("Opened by mistake");
  agreed = true;
  const read = page.waitForResponse("**/api/snapshot");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await read;
  await expect(why).toHaveValue("Opened by mistake");
  await expect(async () => {
    if (!sent.length) await button(page, "1", "Close the vote").click();
    expect(sent.map((s) => s.body.opening)).toEqual([8]);
  }).toPass({ timeout: 5000 });
});

test("a link to a note opens it and takes the focus there", async ({ page }) => {
  await open(page, "text?note=1");
  await expect(note(page, "1").locator(".note-head")).toBeFocused();
});

test("a close whose vote was closed and opened again says so and keeps the reason typed", async ({ page }) => {
  let again = false;
  await patch(page, (json) => {
    voteOpen(json, "1");
    if (again) proposal(json, "1").considerationHistory.push({ id: "8", action: "begin", boundRev: 1, by: "Dev", date: "2026-12-21" });
  });
  const sent = await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "not-considering" } }]);
  await openNote(page, "1");
  await button(page, "1", "Close the vote").click();
  await step(page, "1")
    .getByLabel(/^Why close/)
    .fill("Opened by mistake");
  again = true;
  await button(page, "1", "Close the vote").click();
  await expect(step(page, "1").getByRole("alert")).toHaveText(
    "Its vote changed since this page was read. Read it again, then close the vote if it is still open.",
  );
  await expect(step(page, "1").getByLabel(/^Why close/)).toHaveValue("Opened by mistake");
  await button(page, "1", "Close the vote").click();
  await expect.poll(() => sent.map((s) => s.body.opening)).toEqual([3, 8]);
});

test("a result that clashes with a recommended one asks before it can be recorded", async ({ page }) => {
  await patch(page, (json) => {
    recommended(json, "5-alt");
    voteOpen(json, "5");
  });
  const sent = await mockWrites(page);
  await openNote(page, "5");
  await button(page, "5", "Recommended").click();
  await expect(step(page, "5").locator(".notice")).toHaveText(
    "Conflicts with #5-alt (Recommended): both change the same place in the text.",
  );
  await expect(button(page, "5", "Record anyway")).toBeFocused();
  await expect(step(page, "5").getByRole("link", { name: "Open #5-alt" })).toBeVisible();
  await expect(button(page, "5", "By consensus")).toHaveCount(0);
  await button(page, "5", "Record anyway").click();
  await button(page, "5", "By consensus").click();
  await expect.poll(() => sent.length).toBe(1);
});

test("the last result's manner and name are offered on the same day, never its date", async ({ page }) => {
  await patch(page, (json) => [voteOpen(json, "1"), voteOpen(json, "2")]);
  await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Recommended").click();
  await step(page, "1").getByLabel("Decided on").fill("2026-11-18");
  await step(page, "1").getByLabel("Decided at or by").fill("18 Nov meeting");
  await button(page, "1", "Without objection").click();
  await note(page, "2").locator(".note-head").click();
  await button(page, "2", "Recommended").click();
  await button(page, "2", "Same as the last one: without objection, 18 Nov meeting").click();
  await expect(step(page, "2").getByLabel("Decided at or by")).toHaveValue("18 Nov meeting");
  await expect(step(page, "2").getByLabel("Decided on")).toHaveValue(await today(page));
  await expect(button(page, "2", "Without objection")).toBeFocused();
});

test("the bar names the others on the item's passage, each a jump", async ({ page }) => {
  await open(page, "text");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await bar(page).getByRole("button", { name: "List of items" }).click();
  await bar(page).getByRole("button", { name: /^#5 / }).click();
  await expect(bar(page)).toContainText("Also on this passage: #5-alt");
  await bar(page).getByRole("button", { name: "#5-alt", exact: true }).click();
  await expect(bar(page).locator(".what b.id")).toHaveText("#5-alt");
});

test("who was present is kept with the meeting, copied first and gone with it", async ({ page }) => {
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.assign(window, { copied });
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void copied.push(text) } });
  });
  await open(page, "text");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await bar(page).getByRole("button", { name: "End meeting" }).click();
  const line = minutes(page).getByRole("textbox", { name: /^Present, and who took the chair/ });
  await line.fill("Ruth, Dev in the chair");
  await page.reload();
  await expect(line).toHaveValue("Ruth, Dev in the chair");
  await minutes(page).getByRole("button", { name: "Copy for the minutes" }).click();
  const copied = await page.evaluate(() => (window as unknown as { copied: string[] }).copied);
  expect(copied[0]!.split("\n")[1]).toBe("Present: Ruth, Dev in the chair");
  // Changed since the copy: a new meeting asks before it clears the line, though nothing was recorded.
  await line.fill("Ruth, Dev in the chair, Sam");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(page.getByText("The list for the minutes has not been copied. Starting a meeting clears it.")).toBeVisible();
  await page.getByRole("button", { name: "Go back", exact: true }).click();
  await expect(line).toHaveValue("Ruth, Dev in the chair, Sam");
  await minutes(page).getByRole("button", { name: "Copy for the minutes" }).click();
  await minutes(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(minutes(page)).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
});

test("Set report order opens the placement form with if time permits chosen, and keeps the order moved", async ({ page }) => {
  await patch(page, (json) => ["1", "2", "3"].forEach((id) => recommended(json, id)));
  await mockWrites(page);
  await open(page, "");
  await page.getByRole("button", { name: "Set report order" }).click();
  const sheet = page.getByRole("dialog", { name: "Set report order" });
  await sheet.getByRole("button", { name: "Move #1 down" }).click();
  const order = await sheet.getByRole("listitem").allInnerTexts();
  await sheet.getByRole("button", { name: "#2 only if there is time…" }).click();
  const form = page.getByRole("dialog", { name: "Record a placement vote" });
  await expect(form.getByRole("radio", { name: "If time permits" })).toBeChecked();
  await expect(form.getByRole("button", { name: "Record placement vote" })).toBeDisabled();
  await form.getByRole("button", { name: "Cancel" }).click();
  expect(await sheet.getByRole("listitem").allInnerTexts()).toEqual(order);
});

test("Start meeting on the list opens the text with the bar up, and asks before it clears a list not copied", async ({ page }) => {
  await open(page, "");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(bar(page)).toBeVisible();
  await bar(page).getByRole("button", { name: "End meeting" }).click();
  await minutes(page)
    .getByRole("textbox", { name: /^Present/ })
    .fill("Ruth");
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("The list for the minutes has not been copied. Starting a meeting clears it.");
  await page.getByRole("button", { name: "Start the meeting", exact: true }).click();
  await expect(bar(page)).toBeVisible();
  await bar(page).getByRole("button", { name: "End meeting" }).click();
  await expect(minutes(page).getByRole("textbox", { name: /^Present/ })).toHaveValue("");
});
