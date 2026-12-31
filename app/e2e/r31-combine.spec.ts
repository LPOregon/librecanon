// Combined, round 2026-12-31: what only a browser can show (focus, Tab order, heights, the clipboard, where a menu opens).
import { expect, test, type Page } from "@playwright/test";
import { patch, proposal } from "./helpers";

const rail = (page: Page) => page.getByRole("complementary", { name: "Selection" });
const recommend = (page: Page, ...ids: string[]) =>
  patch(page, (json) => {
    for (const id of ids) proposal(json, id).status = "recommended";
  });

test("a recommended set with one left out says so, and Add it puts the focus on the added row (F5-1)", async ({ page }) => {
  await recommend(page, "2", "3");
  await page.goto("/#/birthday-party/combine?sel=2");
  const line = rail(page).getByText(/1 recommended proposal is not selected: #3\./);
  await expect(line).toBeVisible();
  await rail(page).getByRole("button", { name: "Add it", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/sel=2,3$/);
  await expect(line).toHaveCount(0);
  await expect(rail(page).getByRole("checkbox", { name: "Select #3", exact: true })).toBeFocused();
});

test("Load recommended proposals by keyboard leaves the focus on the text (F5-2)", async ({ page }) => {
  await recommend(page, "2", "3");
  await page.goto("/#/birthday-party/combine");
  await page.getByRole("button", { name: "Load recommended proposals" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/sel=2,3$/);
  await expect(page.locator("#combined-heading")).toBeFocused();
});

test("the rule is one line above the list, the rows keep their room, and a Depends on line is one line (F5-4)", async ({ page }) => {
  const line = "Only if the amendment to the article on officers and the one on the committee both pass at the same convention";
  const ids = ["1", "1a", "1b", "1c", "2", "4.0", "7", "8"];
  await patch(page, (json) => {
    for (const id of ids) proposal(json, id).condition = line;
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/#/birthday-party/combine?sel=${ids.join(",")}`);
  const list = rail(page).locator(".rail-list");
  await expect(rail(page).getByRole("checkbox", { checked: true })).toHaveCount(ids.length);
  const rule = rail(page).locator(".rail-rule");
  expect((await rule.boundingBox())!.y).toBeLessThan((await list.boundingBox())!.y);
  await expect(rule.getByText(/^For the changes to /)).toBeHidden();
  await rule.locator("summary").click();
  await expect(rule.getByText(/^For the changes to /)).toBeVisible();
  await rule.locator("summary").click();

  const depends = list.locator(".depends").first();
  expect((await depends.boundingBox())!.height).toBeLessThan(30);
  await expect(list.locator(".cut").first()).toHaveAttribute("title", `Depends on: ${line}`);

  const seen = await list.evaluate((el) => {
    const rows = [...el.querySelector("ul.rows")!.children];
    rows[0]!.scrollIntoView({ block: "start" });
    const box = el.getBoundingClientRect();
    const foot = Math.min(box.bottom, el.closest(".rail")!.getBoundingClientRect().bottom) + 1;
    return rows.filter((row) => row.getBoundingClientRect().top >= box.top - 1 && row.getBoundingClientRect().bottom <= foot).length;
  });
  expect(seen).toBeGreaterThanOrEqual(4);
});

test("a skip link passes the side list: Export is under ten Tabs from the top bar with many selected (F5-9)", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=1,1a,1b,1c,2,4.0,4.1,4.2,4.3,4.4,5,6,7,8");
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeVisible();
  await page
    .getByRole("link", { name: /^Combined/ })
    .filter({ visible: true })
    .first()
    .focus();
  const skip = page.getByRole("link", { name: "Skip to the combined text" });
  const exportButton = page.getByRole("button", { name: "Export", exact: true });
  let tabs = 0;
  const tabTo = async (target: typeof skip) => {
    while (tabs < 10 && !(await target.evaluate((el) => el === document.activeElement))) {
      await page.keyboard.press("Tab");
      tabs++;
    }
    await expect(target).toBeFocused();
  };
  await tabTo(skip);
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#combined-heading")).toBeFocused();
  await tabTo(exportButton);
  expect(tabs).toBeLessThan(10);
});

test("Share says who can open the link on a private site, and only there (F5-19)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/birthday-party/combine?sel=2");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Link copied. Only people on the sign-in list can open it.");

  await patch(page, (json) => (json.visibility = "public"));
  await page.reload();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Link copied.");
  await expect(page.getByRole("status")).not.toContainText("sign-in list");
});

test("the filter narrows the selected rows as well as the others (F2-11i)", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,4.2");
  const filter = rail(page).getByRole("searchbox", { name: "Filter proposals" });
  await filter.fill("#4.2");
  await expect(rail(page).getByRole("checkbox")).toHaveCount(1);
  await expect(rail(page).getByRole("checkbox", { name: "Select #4.2", exact: true })).toBeChecked();
  await expect(rail(page).getByText("1 of 2", { exact: true })).toBeVisible();
  await filter.fill("");
  await expect(rail(page).getByRole("checkbox", { checked: true })).toHaveCount(2);
});

test("the More menu on a phone and the Export menu open by their buttons (F5-10)", async ({ page }) => {
  const opensByIt = async (name: string, id: string) => {
    const button = page.getByRole("button", { name, exact: true });
    await button.click();
    const menu = page.locator(id);
    await expect(menu).toBeVisible();
    await expect
      .poll(async () => {
        const b = (await button.boundingBox())!;
        return Math.abs((await menu.boundingBox())!.y - (b.y + b.height));
      })
      .toBeLessThanOrEqual(16);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/birthday-party/combine?sel=2");
  await opensByIt("More actions", "#more-menu");
  // Export is its own button from 48rem up only: the narrowest such width.
  await page.setViewportSize({ width: 768, height: 844 });
  await opensByIt("Export", "#export-menu");
});

test("Combined says which proposal left the selection and why (F5-14)", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "2"), { status: "not-recommended", locked: true });
    proposal(json, "9").state = "withdrawn";
  });
  await page.goto("/#/birthday-party/combine?sel=2");
  await expect(page).toHaveURL(/sel=$|combine$/);
  await expect(rail(page).getByText("#2 left the selection: it was not recommended.")).toBeVisible();
  await page.goto("/#/birthday-party/combine?sel=3,9");
  await expect(page).toHaveURL(/sel=3$/);
  await expect(rail(page).getByText("#9 left the selection: it was withdrawn.")).toBeVisible();
  await rail(page).getByRole("checkbox", { name: "Select #3", exact: true }).uncheck();
  await expect(rail(page).getByText(/left the selection/)).toHaveCount(0);
});

test("Clear selection and Select all by keyboard leave the focus on a row they moved (F5-2)", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,4.2");
  const box = (id: string) => rail(page).getByRole("checkbox", { name: `Select #${id}`, exact: true });
  await rail(page).getByRole("button", { name: "Clear selection" }).focus();
  await page.keyboard.press("Enter");
  await expect(box("2")).not.toBeChecked();
  await expect(box("2")).toBeFocused();
  await rail(page).getByRole("button", { name: "Select all", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(box("1")).toBeChecked();
  await expect(box("1")).toBeFocused();
});
