import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockWrites, patch, proposal, railAction, signIn } from "./helpers";

// The proposal page: where focus lands, what an author on a phone finds, and what it says while it is being read.
const AUTHOR = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const onBody = (page: Page) => page.evaluate(() => document.activeElement === document.body);

test("by keyboard, the focus stays in the page after Save edit @timing", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, AUTHOR);
  // Once it is saved the record has the new revision, so the page is drawn anew under the closing sheet.
  await patch(page, (json) => {
    if (sent.length) Object.assign(proposal(json, "4.2"), { revision: 2, body: [{ heading: "Why", text: "A new reason." }] });
  });
  await page.goto("/#/birthday-party/p/4.2");
  const edit = await railAction(page, "Edit");
  await edit.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Why?").fill("A new reason.");
  await dialog.getByRole("button", { name: "Save edit" }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(edit).toBeFocused();
});

test("by keyboard, Show every revision hands the focus to the list's heading @timing", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "4.2"), { revision: 2, wordingRevision: 2, revisedAt: "2026-11-18T18:00:00Z" }));
  await page.route("**/api/proposal-wording?*", (route) =>
    route.fulfill({
      json: [
        { rev: 1, reason: "file", by: "Wren Ashby", date: "2026-11-16T18:00:00Z" },
        { rev: 2, reason: "edit", by: "Wren Ashby", date: "2026-11-18T18:00:00Z" },
      ],
    }),
  );
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "Show every revision" }).press("Enter");
  await expect(page.getByText("Revision 2 · wording edited")).toBeVisible();
  await expect(page.locator("#wording-revisions")).toBeFocused();
});

test("on a phone the author's Edit stands on the bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWrites(page);
  await signIn(page, AUTHOR);
  await page.goto("/#/birthday-party/p/4.2");
  await page.locator(".action-bar").getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit #4.2" })).toBeVisible();
});

test("a proposal with no reason asks its author for one, and opens at Why?", async ({ page }) => {
  await patch(page, (json) => (proposal(json, "4.2").body = []));
  await mockWrites(page);
  await signIn(page, AUTHOR);
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "Add a reason" }).click();
  await expect(page.getByRole("dialog", { name: "Edit #4.2" }).getByLabel("Why?")).toBeFocused();
});

test("wording that changes while the page is open is said so @timing", async ({ page }) => {
  let changed = false;
  await patch(page, (json) => {
    if (changed) Object.assign(proposal(json, "4.2"), { revision: 2, wordingRevision: 2, revisedAt: "2026-11-18T18:00:00Z" });
  });
  await mockWrites(page);
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.2");
  const said = page.getByText("The wording changed while this page was open.");
  await page.getByLabel("Add a comment").fill("Read.");
  await expect(said).toHaveCount(0);
  changed = true; // the read that follows the comment brings it
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(said).toBeVisible();
});

test("the chip says what changed inside itself", async ({ page }) => {
  let decided = false;
  await patch(page, (json) => {
    if (decided) Object.assign(proposal(json, "4.2"), { status: "recommended", locked: true });
  });
  await signIn(page, AUTHOR);
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("librecanon:activity:")))).toBe(true);
  decided = true;
  await page.reload();
  await expect(page.locator(".head .facts").getByText("Updated: recommended")).toHaveClass("chip");
});

test("a comment on the passage is counted under Discussion, with a link to it", async ({ page }) => {
  const set = birthdayParty(JSON.parse(await readFile(new URL("../public/data/snapshot.json", import.meta.url), "utf8")));
  const p = set.proposals.find((q: { id: string }) => q.id === "4.2");
  const [docId, edits] = Object.entries(p.edits as Record<string, Array<[number]>>).find(([, e]) => e.length)!;
  const doc = set.documents.find((d: { id: string }) => d.id === docId);
  const lines: string[] = doc.base.text.split("\n");
  let line = edits[0]![0];
  while (!lines[line]?.trim() || lines[line]!.startsWith("#")) line++;
  await signIn(page, AUTHOR);
  await page.route(
    (url) => url.pathname === "/api/passage-ideas" && url.searchParams.has("doc"),
    (route) =>
      route.fulfill({
        json: {
          dataVersion: 0,
          ideas: [
            {
              ideaId: "00000000-0000-4000-8000-000000000001",
              anchor: { docId, sha: doc.base.sha, start: line, end: line + 1 },
              title: "Proxies",
              author: "Tobias Marsh",
              at: "2026-12-01T00:00:00.000Z",
              resolvedAt: null,
              filed: null,
            },
          ],
        },
      }),
  );
  await page.goto("/#/birthday-party/p/4.2");
  const link = page.getByRole("link", { name: /^1 comment on Art\. .+, the passage this changes$/ });
  await link.click();
  await expect(page).toHaveURL(/#\/birthday-party\/text/);
});
