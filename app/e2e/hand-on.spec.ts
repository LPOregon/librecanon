// A control that removes itself hands the focus on (DESIGN.md section 7). The crawl presses the buttons in sight on the main screens
// (e2e/backend/crawl.spec.ts, rule 23); these are the ones that only show after such a press.
import { expect, test } from "@playwright/test";
import { patch, proposal, signIn } from "./helpers";

test("by keyboard, an opened gap takes the focus, and its Hide gives it back to the button @timing", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,3");
  await page.getByRole("radio", { name: "Changes only" }).check({ force: true });
  const gap = page.locator(".doc button.gap").nth(1);
  await gap.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".doc [data-gap][hidden] + *")).toBeFocused();
  const hide = page.getByRole("button", { name: /^· Hide / });
  await hide.focus();
  await page.keyboard.press("Enter");
  await expect(hide).toHaveCount(0);
  await expect(gap).toBeFocused();
});

test("by keyboard, Present and Stop presenting leave the focus on the text @timing", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,3");
  for (const name of ["Present", "Stop presenting"]) {
    await page.getByRole("button", { name, exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Combined text" })).toBeFocused();
  }
});

test("by keyboard, Clear leaves the focus on the first row it unticked @timing", async ({ page }) => {
  await page.goto("/#/birthday-party?sel=2,3");
  await page.getByRole("region", { name: "Selection" }).getByRole("button", { name: "Clear" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("checkbox", { name: "Select #2", exact: true })).toBeFocused();
  await expect(page.getByRole("checkbox", { name: "Select #2", exact: true })).not.toBeChecked();
});

test("a click on Clear moves the focus to no row, so Space still scrolls", async ({ page }) => {
  await page.goto("/#/birthday-party?sel=2,3");
  await page.getByRole("region", { name: "Selection" }).getByRole("button", { name: "Clear" }).click();
  await expect(page.getByRole("checkbox", { name: "Select #2", exact: true })).not.toBeChecked();
  expect(await page.evaluate(() => document.activeElement?.matches("input"))).toBe(false);
});

test("by keyboard, withdrawing a comment asks, and every answer leaves the focus on that comment @timing", async ({ page }) => {
  await signIn(page, { name: "Jon Bell" });
  await patch(page, (s) => {
    proposal(s, "7").comments = [{ id: 900, by: "Jon Bell", createdAt: "2027-01-02T00:00:00Z", body: "Why these?" }];
  });
  await page.route("**/api/comment/withdraw", (route) => route.fulfill({ status: 201, json: { ok: true, dataVersion: 2 } }));
  await page.goto("/#/birthday-party/p/7");
  const comment = page.locator("#comment-900");
  const press = async (name: string) => {
    await comment.getByRole("button", { name, exact: true }).focus();
    await page.keyboard.press("Enter");
  };
  await press("Withdraw comment");
  await expect(comment.getByText("Withdraw this comment?")).toBeFocused();
  await press("Cancel");
  await expect(comment.getByRole("button", { name: "Withdraw comment" })).toBeFocused();
  await press("Withdraw comment");
  await press("Yes, withdraw it");
  await expect(comment).toBeFocused();
});
