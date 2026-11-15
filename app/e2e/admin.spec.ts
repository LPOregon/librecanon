import { expect, test } from "@playwright/test";
import { patch } from "./helpers";

for (const mode of ["personal-token", "worker"]) {
  test(`direct Admin access in ${mode} keeps its separate token`, async ({ page }) => {
    await patch(page, snapshot => { snapshot.access = mode; });
    await page.goto("/#/lpo/admin");
    await expect(page.getByLabel("Personal token (memory only, never stored)")).toBeVisible();
    await expect(page.getByLabel("Upload .md or .txt file")).toBeVisible();
    await page.getByRole("button", { name: "Check + commit via PR" }).click();
    await expect(page.getByRole("alert")).toContainText("admin personal token");
  });
}


test("Admin reports PDF and seed errors while retaining input", async ({ page }) => {
  await page.goto("/#/lpo/admin");
  await page.getByLabel("Personal token (memory only, never stored)").fill("test");
  await page.getByLabel("Pasted text or .md/.txt file (PDF is v2 and refused)").fill("Keep this text");
  await page.getByLabel("Upload .md or .txt file").setInputFiles({ name: "file.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") });
  await expect(page.getByRole("alert")).toContainText("PDF import is v2");
  await expect(page.getByLabel("Pasted text or .md/.txt file (PDF is v2 and refused)")).toHaveValue("Keep this text");
  await page.getByLabel("Seed YAML").fill("proposals: []");
  await page.getByRole("button", { name: "Check + seed via PRs" }).click();
  await expect(page.getByRole("alert")).toContainText("no proposals in seed YAML");
  await expect(page.getByLabel("Seed YAML")).toHaveValue("proposals: []");
});
