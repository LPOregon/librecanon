import { expect, test } from "@playwright/test";
import { chooseSection, mockWrites, patch, proposal, signIn } from "./helpers";

const MEMBER = { name: "Member", roles: { "birthday-party": "member" } };

async function openChooser(page: import("@playwright/test").Page) {
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).first().click();
  return page.getByRole("dialog", { name: "New proposal" });
}

test("striking a whole section files with empty wording", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  const chooser = await openChooser(page);
  await chooseSection(chooser, "Sec. 2. Debt");
  await chooser.getByRole("button", { name: "Strike this section" }).click();
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  await expect(editor.getByLabel("Your wording").first()).toHaveValue("");
  await editor.getByLabel("Title").fill("Strike the debt limit section");
  await editor
    .getByLabel(/Justification/)
    .first()
    .fill("Not needed.");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.filter((s) => s.path === "/api/propose").length).toBe(1);
  const change = sent.find((s) => s.path === "/api/propose")!.body["changes"][0];
  expect(change.text).not.toMatch(/Debt/);
  expect(change.text).not.toMatch(/\n\n\n|^\n/);
});

test("an unsent draft comes back with its Title and Justification after a reload", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, MEMBER);
  const chooser = await openChooser(page);
  await chooseSection(chooser, "Sec. 3. Audit");
  await chooser.getByRole("button", { name: "Change this section" }).click();
  let editor = page.getByRole("dialog", { name: "Propose a change" });
  await editor.getByLabel("Your wording").first().fill("Each year, an audit is held.");
  await editor.getByLabel("Title").fill("Longer notice for the audit");
  await editor
    .getByLabel(/Justification/)
    .first()
    .fill("Forty days is too short.");
  await page.reload();
  const again = await openChooser(page);
  await chooseSection(again, "Sec. 3. Audit");
  await again.getByRole("button", { name: "Change this section" }).click();
  editor = page.getByRole("dialog", { name: "Propose a change" });
  await expect(editor.getByLabel("Your wording").first()).toHaveValue("Each year, an audit is held.");
  await expect(editor.getByLabel("Title")).toHaveValue("Longer notice for the audit");
  await expect(editor.getByLabel(/Justification/).first()).toHaveValue("Forty days is too short.");
});

test("opening a set directly never shows the set chooser on the way", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { seen: boolean }).seen = false;
    new MutationObserver(() => {
      if (document.body?.textContent?.includes("Choose a document set")) (window as unknown as { seen: boolean }).seen = true;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { seen: boolean }).seen)).toBe(false);
});

test("a new section filed without a number shows the number it will take", async ({ page }) => {
  await patch(page, (json) => {
    const lines = proposal(json, "9").edits.bylaws[0][2];
    lines[1] = "### Absences and Vacated Seats"; // filed as the member typed it: no "Sec. 6."
  });
  await page.goto("/#/birthday-party/p/9");
  await expect(page.getByRole("heading", { name: /Sec\. 6\. Absences and Vacated Seats/ }).first()).toBeVisible();
});
