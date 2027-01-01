// A paragraph two proposals mark says whose each changed place is, and a sentence redrawn from both lists what each made of it (SPEC §6).
import { expect, test, type Locator, type Page } from "@playwright/test";
import { birthdayParty, patch } from "./helpers";

/** The set with no proposals but these, so the Text screen draws their changes and no others. */
const only = (page: Page, ...ids: string[]) =>
  patch(page, (json) => {
    const set = birthdayParty(json);
    set.proposals = set.proposals.filter((p: { id: string }) => ids.includes(p.id));
  });
const numbers = (scope: Locator) => scope.locator(".by").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset["by"]));
const notice = (page: Page) => page.locator(".doc p", { hasText: "election law requires" }).first();
const eligibility = (page: Page) => page.locator(".doc p", { hasText: "signs in" }).first();

for (const [screen, path] of [
  ["Text", "/#/birthday-party/text"],
  ["Combined", "/#/birthday-party/combine?sel=4.2,4.4"],
] as const) {
  test(`${screen} names the proposal after each place two of them change, in no copied text`, async ({ page }) => {
    await only(page, "4.2", "4.4");
    await page.goto(path);
    // One paragraph: #4.2 alone changes the eligibility sentence, and both change the notice sentence under it.
    await expect.poll(() => numbers(notice(page))).toEqual(["#4.2", "#4.2", "#4.2", "#4.4", "#4.2"]);
    const drawn = await notice(page)
      .locator(".by")
      .first()
      .evaluate((el) => getComputedStyle(el, "::after").content);
    expect(drawn).toBe('"#4.2"');
    const selected = await notice(page).evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      return getSelection()!.toString() + el.textContent;
    });
    expect(selected).toContain("email");
    expect(selected).not.toContain("#4.");
  });
}

test("a paragraph one proposal marks has no number", async ({ page }) => {
  await only(page, "4.2");
  for (const path of ["/#/birthday-party/text", "/#/birthday-party/combine?sel=4.2"]) {
    await page.goto(path);
    await expect(notice(page).locator("ins").first()).toBeVisible();
    await expect(page.locator(".doc .by")).toHaveCount(0);
  }
});

test("Text lists what each proposal made of a sentence redrawn from both, and shows only one of them", async ({ page }) => {
  await only(page, "4.0", "4.2");
  await page.goto("/#/birthday-party/text");
  await expect.poll(() => numbers(eligibility(page))).toEqual(["#4.0 #4.2", "#4.2"]);
  const button = page.getByRole("button", { name: "2 changes combined here · #4.0 #4.2" });
  await expect(page.locator(".doc .version")).toHaveCount(0);
  await button.click();
  await expect(page.locator(".doc .version")).toHaveCount(2);
  await page.locator('.doc .version[data-owners="4.0"]').getByRole("button", { name: "Show only this" }).click();
  await expect(button).toHaveCount(0);
  await expect(page.locator('.doc [data-owners~="4.2"]')).toHaveCount(0);
});

test("Combined lists what each proposal made of a redrawn sentence, open on request and in print", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.0,4.2");
  const button = page.getByRole("button", { name: "2 changes combined here · #4.0 #4.2" });
  const versions = page.locator(".doc .versions .version");
  await expect.poll(() => numbers(eligibility(page))).toEqual(["#4.0 #4.2", "#4.2"]);
  await expect(versions).toHaveCount(2);
  await expect(versions.first()).toBeHidden();

  await page.emulateMedia({ media: "print" });
  await expect(versions.first()).toBeVisible();
  await expect(button).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(versions.first()).toBeVisible();
  await expect(versions.first().locator("ins").first()).toBeVisible();
  await versions.first().getByRole("button", { name: "Show only #4.0" }).click();
  await expect(page).toHaveURL(/sel=4\.0(?!,)/);
  await expect(button).toHaveCount(0);
});
