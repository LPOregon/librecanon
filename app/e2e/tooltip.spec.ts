import { expect, test } from "@playwright/test";

// The one tooltip (DESIGN.md, Tooltip): drawn from `title`, which stays the source.
test("a title shows as the app's tooltip under the pointer, and the browser's own is held back meanwhile", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const help = page.getByRole("banner").getByRole("button", { name: "Help", exact: true });
  const tip = page.locator(".tip");
  await expect(help).toHaveAttribute("title", "Help");
  await help.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText("Help");
  await expect(help).toHaveAttribute("title", ""); // blank, not gone: the component's later change is still seen
  await expect(help).toHaveAccessibleName("Help");
  const [at, box, width] = [await help.boundingBox(), await tip.boundingBox(), page.viewportSize()!.width];
  expect(box!.y).toBeGreaterThanOrEqual(at!.y + at!.height);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  await page.mouse.move(0, 400);
  await expect(tip).toBeHidden();
  await expect(help).toHaveAttribute("title", "Help");
});

test("the tooltip shows at once on keyboard focus and Escape hides it", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const help = page.getByRole("banner").getByRole("button", { name: "Help", exact: true });
  await page.mouse.move(0, 400);
  await help.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(help).toBeFocused();
  await expect(page.locator(".tip")).toHaveText("Help");
  await expect(page.locator(".tip")).toBeVisible();
  await expect(help).toHaveAttribute("title", "Help");
  await page.keyboard.press("Escape");
  await expect(page.locator(".tip")).toBeHidden();
});

test("a tooltip inside an open sheet is shown in the top layer, opened after the sheet", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await page.getByRole("banner").getByRole("button", { name: "Help", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Help" });
  const close = sheet.getByRole("button").first();
  await close.evaluate((el) => el.setAttribute("title", "In the sheet")); // the Help sheet has no tooltip of its own
  await close.hover();
  const tip = page.locator(".tip");
  await expect(tip).toHaveText("In the sheet");
  const box = (await tip.boundingBox())!;
  // The sheet makes everything outside it inert, so the tooltip cannot be found by a point; it is a popover
  // opened after the sheet, and the top layer draws in opening order.
  expect(await tip.evaluate((el) => el.matches(":popover-open") && el.parentElement === document.body)).toBe(true);
  expect(box.width).toBeGreaterThan(0);
});

test("a long tooltip after one at the window's edge is measured afresh and stays inside the window", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const help = page.getByRole("banner").getByRole("button", { name: "Help", exact: true });
  const tip = page.locator(".tip");
  await help.hover();
  await expect(tip).toHaveText("Help");
  const words = "The report with its comments, a data file of everything you can read, and a list of the files.";
  const heading = page.getByRole("heading", { level: 1 }).first();
  await heading.evaluate((el, title) => el.setAttribute("title", title), words);
  await heading.hover();
  await expect(tip).toHaveText(words);
  const [box, at, width] = [(await tip.boundingBox())!, (await heading.boundingBox())!, page.viewportSize()!.width];
  expect(box.width).toBeGreaterThan(200); // not squeezed into the room left of where the last one stood
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(Math.abs(box.y - (at.y + at.height))).toBeLessThan(12);
});

test("a title the page changes or drops under the pointer is followed, and nothing stale is put back", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const help = page.getByRole("banner").getByRole("button", { name: "Help", exact: true });
  const tip = page.locator(".tip");
  await help.hover();
  await expect(tip).toHaveText("Help");
  await help.evaluate((el) => el.setAttribute("title", "Help for this page"));
  await expect(tip).toHaveText("Help for this page");
  await expect(help).toHaveAttribute("title", "");
  await help.evaluate((el) => el.removeAttribute("title"));
  await expect(tip).toBeHidden();
  await page.mouse.move(0, 400);
  await expect(help).not.toHaveAttribute("title");
  await expect(help).toHaveAccessibleName("Help");
});

test("a tooltip opened by the keyboard stays while the pointer moves elsewhere, and hovering it adds no second one", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const help = page.getByRole("banner").getByRole("button", { name: "Help", exact: true });
  const tip = page.locator(".tip");
  await page.mouse.move(0, 400);
  await help.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(tip).toBeVisible();
  await page.getByRole("heading", { level: 1 }).first().hover(); // elsewhere, on something with no tooltip
  await expect(tip).toBeVisible();
  await help.hover();
  await expect(help).toHaveAttribute("title", ""); // the browser's own is held back
  await expect(tip).toBeVisible();
  await page.mouse.move(0, 400);
  await expect(tip).toBeVisible(); // focus is still there
  await expect(help).toHaveAttribute("title", "Help");
  await page.keyboard.press("Tab");
  await expect(tip).toBeHidden();
});

test("arrowing between radios shows each one's words, typing in a field hides its tooltip, and a removed control takes its tooltip with it", async ({
  page,
}) => {
  await page.goto("/#/birthday-party");
  await page.mouse.move(0, 400);
  await page.getByRole("main").evaluate((main) => {
    const box = document.createElement("p");
    box.innerHTML =
      '<input type="radio" name="tip-test" title="First words" aria-label="One" /><input type="radio" name="tip-test" title="Second words" aria-label="Two" /><input type="text" title="What goes here" aria-label="Field" />';
    main.prepend(box);
  });
  const tip = page.locator(".tip");
  await page.getByRole("radio", { name: "One" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "Two" })).toBeFocused();
  await expect(tip).toHaveText("Second words");
  await expect(tip).toBeVisible();
  await page.keyboard.press("Tab");
  const field = page.getByRole("textbox", { name: "Field" });
  await expect(field).toBeFocused();
  await expect(tip).toHaveText("What goes here");
  await expect(tip).toBeVisible();
  await page.keyboard.type("a");
  await expect(tip).toBeHidden();
  await page.keyboard.press("Shift+Tab");
  await expect(tip).toBeVisible();
  await page.getByRole("radio", { name: "Two" }).evaluate((el) => el.parentElement!.remove());
  await expect(tip).toBeHidden();
});
