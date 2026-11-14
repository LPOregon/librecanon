import { expect, test } from "@playwright/test";
import { join, mockApi } from "./helpers";

test("amend and save", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const editor = page.locator("section[aria-label='Proposal editor']");
  await expect(editor.getByRole("heading", { name: "Amend #4.2" })).toBeVisible();
  const para = editor.getByLabel("Paragraph");
  await para.fill(`${await para.inputValue()}\nAdditional sentence for e2e.`);
  await editor.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(editor).toBeHidden();
});
