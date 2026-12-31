// New term's close form and archive (SPEC §19).
import { expect, test, type Page } from "@playwright/test";
import { BACKUP_TABLES } from "../core/backupFile";
import { birthdayParty, mockWrites, patch, signIn } from "./helpers";

const admin = { name: "Ruth Root", admin: true, roles: {} };
const DOC = "The Birthday Party Bylaws";
const newTerm = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: "New term" }) });
const RECEIPT = { id: "11111111-1111-4111-8111-111111111111", cycle: "2029", previous: "2027", carried: [], closed: 0, cleared: true };

/** A backup that holds only the set's receipt. */
const mockExport = (page: Page) =>
  page.route("**/api/admin/export/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    const instanceSettings = { visibility: "private", data_version: 0 };
    if (path.endsWith("/start"))
      return route.fulfill({
        json: { version: 0, exportedAt: "2026-12-05T00:00:00Z", instanceSettings, tables: BACKUP_TABLES },
      });
    if (path.endsWith("/end")) return route.fulfill({ json: { done: true } });
    return route.fulfill({ json: { rows: [], next: null } });
  });

async function openForm(page: Page, ratify: boolean) {
  await signIn(page, admin);
  await patch(page, (snapshot) => {
    const set = birthdayParty(snapshot);
    if (!ratify) set.config.statuses = set.config.statuses.filter((s: { id: string }) => s.id !== "ratify");
    const [parent, child] = set.proposals.filter((p: { state: string }) => p.state === "open");
    Object.assign(child, { parentId: parent.id, behind: { onto: parent.id, result: "empty" } });
  });
  const sent = await mockWrites(page, []);
  await mockExport(page);
  await page.goto("/#/birthday-party/admin");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download a backup" }).click();
  await download;
  await page.getByRole("button", { name: `This document did not change, ${DOC}` }).click();
  await newTerm(page).getByLabel("New cycle").fill("2029");
  return sent;
}

test("the confirmation names what is carried and what has no outcome, and Go back sends nothing", async ({ page }) => {
  const sent = await openForm(page, true);
  // One that is carried needs no outcome; one that is closed without a note is named.
  await newTerm(page).getByRole("group", { name: "Carry or close #6", exact: true }).getByText("Close", { exact: true }).click();
  await newTerm(page).getByRole("button", { name: "Close the cycle…" }).click();
  const dialog = page.getByRole("dialog", { name: "Close the cycle?" });
  await expect(dialog).toContainText(/Close \d+ proposals and carry \d+ into 2029: #/);
  await expect(dialog).toContainText("1 proposal has no outcome: #6.");
  await dialog.getByRole("button", { name: "Go back" }).click();
  await expect(dialog).toBeHidden();
  expect(sent.filter((s) => s.path === "/api/admin/new-term")).toEqual([]);
});

test("an amendment its parent took in opens with its outcome", async ({ page }) => {
  await openForm(page, true);
  const filled = newTerm(page).getByLabel(/^What became of #/);
  await expect
    .poll(() => filled.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value).filter(Boolean)))
    .toEqual([expect.stringMatching(/^Its wording was taken into #.+\.$/)]);
});

test("the first of two votes is asked about on each row only when the one tick is on", async ({ page }) => {
  await openForm(page, false);
  const some = newTerm(page).getByLabel("Some of these passed the first of two votes");
  const each = newTerm(page).getByLabel("It passed the first of the two votes it needs: carry it to be ratified");
  await expect(some).not.toBeChecked();
  await expect(each).toHaveCount(0);
  await some.check();
  await expect(each.first()).toBeVisible();
});

test("the cycle archive can be downloaded again after the roles are cleared", async ({ page }) => {
  await signIn(page, admin);
  await page.route("**/api/members?set=birthday-party", (route) => route.fulfill({ json: { newTerm: RECEIPT, people: [] } }));
  await page.goto("/#/birthday-party/admin");
  await expect(newTerm(page).getByRole("button", { name: "Download cycle archive again" })).toBeEnabled();
  await expect(
    newTerm(page).getByText("The outgoing list of people is only in an archive downloaded before the roles were cleared."),
  ).toBeVisible();
});
