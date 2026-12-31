// Round 2026-12-31, the "Depends on" line (SPEC §5 Links, §9): where each named proposal stands, the far end's words, and a box that grows.
import { expect, test } from "@playwright/test";
import { patch, proposal, recordAction, signIn } from "./helpers";

const AUTHOR = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const LINE = "Only if #4.0 passes.";

test("the line says where each proposal it names stands, and the named one's page says whose line it is", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").condition = LINE;
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.locator(".head .depends")).toHaveText("Depends on: Only if #4.0 (still to decide) passes.");

  await page.goto("/#/birthday-party/p/4.0");
  await expect(page.getByText("Named in #4.2’s Depends on line: Only if #4.0 (still to decide) passes.")).toBeVisible();
});

test("a 200-character line is wholly in sight in the editor, and takes no line break", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, AUTHOR);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  const box = page.getByRole("dialog", { name: "Edit #4.2" }).getByLabel("Depends on (optional)");
  const long = "a delegate who cannot travel ".repeat(7).slice(0, 200);
  await box.fill(long);
  // Nothing scrolls inside the box, either way: all of it is on screen.
  expect(await box.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  await box.fill("first");
  await box.press("End");
  await box.press("Enter");
  await box.pressSequentially("second");
  await expect(box).toHaveValue("firstsecond");
});
