import { expect, test, type Locator, type Page } from "@playwright/test";
import { birthdayParty, chooseSection, patch, proposal, signIn } from "./helpers";

const LIST = "/#/birthday-party/proposals";
const TEXT = "/#/birthday-party/text";
const CHAIR = { name: "Chris Chair", roles: { "birthday-party": "chair" } };
const PHONE = { width: 390, height: 844 };
const LONG = "Larkspur Court Housing Cooperative";

const box = async (l: Locator) => (await l.boundingBox())!;
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const headingMenu = (page: Page) => page.getByRole("button", { name: /^More about / });
const rows = (page: Page) => page.locator(".menu:popover-open button");

/** Every "·" that is the first thing on its line, with the words that follow it. */
const leadingDots = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let before: DOMRect | null = null;
    let block: Element | null = null;
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const el = node.parentElement!;
      if (!el.checkVisibility({ visibilityProperty: true }) || el.closest(".visually-hidden, svg")) continue;
      // The nearest thing laid out as a row of its own: a dot can only follow words of the same one.
      let own: Element = el;
      while (getComputedStyle(own).display.startsWith("inline") && own.parentElement) own = own.parentElement;
      if (own !== block) [block, before] = [own, null];
      const text = node.textContent!;
      for (let i = 0; i < text.length; i++) {
        if (/\s/.test(text[i]!)) continue;
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const at = range.getBoundingClientRect();
        if (at.width < 1) continue;
        if (text[i] === "·" && (!before || at.top >= before.bottom - 2)) found.push(`${own.textContent!.trim().slice(0, 80)}`);
        before = at;
      }
    }
    return found;
  });

test.describe("a heading's menu on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test("names its heading and opens beside its button, above the tabs", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    for (const which of [0, 3]) {
      const button = headingMenu(page).nth(which);
      await button.scrollIntoViewIfNeeded();
      const name = (await button.getAttribute("aria-label"))!.replace("More about ", "");
      await button.click();
      const menu = page.locator(".menu:popover-open");
      await expect(menu.locator(".meta")).toHaveText(name);
      const at = await box(menu);
      const from = await box(button);
      expect(Math.min(Math.abs(at.y - (from.y + from.height + 8)), Math.abs(from.y - 8 - (at.y + at.height)))).toBeLessThan(1);
      expect(at.x).toBeGreaterThanOrEqual(0);
      expect(at.x + at.width).toBeLessThanOrEqual(PHONE.width);
      expect(at.y + at.height).toBeLessThanOrEqual((await box(page.getByRole("navigation", { name: "Main" }))).y + 1);
      await page.keyboard.press("Escape");
    }
  });
});

test("on a wide screen the menu keeps its rows alone", async ({ page }) => {
  await signIn(page, CHAIR);
  await page.goto(TEXT);
  await headingMenu(page).first().click();
  await expect(page.locator(".menu:popover-open")).toBeVisible();
  await expect(page.locator(".menu:popover-open .meta")).toBeHidden();
});

test.describe("by keyboard, at 1280", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("a menu is entered, walked with the arrows, and left with Escape, the page staying put", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    const button = headingMenu(page).nth(1);
    await button.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    const before = await scrollY(page);
    await page.keyboard.press("Enter");
    await expect(rows(page).first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows(page).nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(rows(page).last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(rows(page).first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(rows(page).last()).toBeFocused();
    await page.keyboard.press("PageDown");
    expect(await scrollY(page)).toBe(before);
    await page.keyboard.press("Escape");
    await expect(page.locator(".menu:popover-open")).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test("Tab walks a menu's rows, and the menu closes when the focus leaves it", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    const button = headingMenu(page).first();
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(rows(page).first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(rows(page).nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.press("Tab");
    await expect(page.locator(".menu:popover-open")).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  });

  test("“More” over the text closes when Tab leaves it", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    await page.locator("summary", { hasText: "More" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("details.more[open]")).toHaveCount(1);
    await page.keyboard.press("End");
    await page.keyboard.press("Tab");
    await expect(page.locator("details.more[open]")).toHaveCount(0);
  });

  test("a sheet opened from “More” keeps its own keys", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    const more = page.locator("details.more");
    await more.locator("summary", { hasText: "More" }).click();
    await more.getByRole("button", { name: "New proposal", exact: true }).click();
    const chooser = page.getByRole("dialog", { name: "New proposal" });
    await expect(chooser).toBeVisible();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(chooser).toBeVisible();
    await chooseSection(chooser, "Sec. 5. Meetings");
    await chooser.getByRole("button", { name: "Add a new section after it" }).click();
    const sheet = page.getByRole("dialog", { name: "Propose a change" });
    const wording = sheet.getByLabel(/^Section wording/);
    await wording.fill("One.\nTwo.");
    await wording.press("ArrowUp");
    await expect(wording).toBeFocused();
    expect(await wording.evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBeLessThan(5);
    await wording.press("Tab");
    await expect(sheet).toBeVisible();
    await expect(sheet.locator(":focus")).toHaveCount(1);
  });

  test("Help over the editor scrolls itself, not the editor behind it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await signIn(page, CHAIR);
    await page.goto(LIST);
    await page.getByRole("button", { name: "New proposal" }).click();
    const chooser = page.getByRole("dialog", { name: "New proposal" });
    await chooseSection(chooser, "Sec. 5. Meetings");
    await chooser.getByRole("button", { name: "Add a new section after it" }).click();
    const sheet = page.getByRole("dialog", { name: "Propose a change" });
    await sheet.getByRole("button", { name: "Help", exact: true }).click();
    const help = page.getByRole("dialog", { name: "Help", exact: true });
    await expect(help.getByRole("heading", { name: "Proposing a change", level: 3 })).toBeVisible();
    await page.keyboard.press("PageDown");
    await expect.poll(() => help.locator(":scope > .body").evaluate((e) => e.scrollTop)).toBeGreaterThan(50);
    expect(await sheet.locator(":scope > .body").evaluate((e) => e.scrollTop)).toBe(0);
  });

  test("Home from a row's tick box takes the focus to the top too, and one pressed in a box that scrolls stays there", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(LIST);
    await page.locator('.rows > li input[type="checkbox"]').last().focus();
    await page.keyboard.press("Home");
    await expect(page.locator("#content")).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 420 });
    await page.goto("/#/birthday-party/p/4.1");
    // The side column at its own top has nothing to scroll: Home is the page's.
    await page.getByRole("complementary", { name: "Actions and history" }).locator("a, button").filter({ visible: true }).first().focus();
    await page.keyboard.press("Home");
    await expect(page.locator("#content")).toBeFocused();
    const last = page.getByRole("complementary", { name: "Actions and history" }).locator("a, button").filter({ visible: true }).last();
    await last.focus();
    await page.keyboard.press("Home");
    await expect(last).toBeFocused();
  });

  test("an arrow on the button of a menu opened by a press goes into it", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    const button = headingMenu(page).first();
    await button.click();
    await expect(button).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows(page).first()).toBeFocused();
  });

  test("“More” over the text answers the same keys", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    const more = page.locator("summary", { hasText: "More" });
    await more.focus();
    await page.keyboard.press("Enter");
    const items = page.locator("details.more[open] > .menu :is(a, button):visible");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("details.more[open]")).toHaveCount(0);
    await expect(more).toBeFocused();
  });

  test("the account menu's theme stays within reach", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    const account = page.getByRole("button", { name: /Open account menu/ });
    await account.focus();
    await page.keyboard.press("Enter");
    const checked = page.locator("#person-menu input:checked");
    for (let i = 0; i < 8 && !(await checked.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
    await expect(checked).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#person-menu input:checked")).toHaveValue("light");
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("#person-menu").getByRole("button", { name: "Sign out" })).toBeFocused();
  });

  test("an open menu goes with its button when the page is scrolled", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    const button = headingMenu(page).nth(1);
    await button.scrollIntoViewIfNeeded();
    await button.click();
    const menu = page.locator(".menu:popover-open");
    await expect(menu).toBeVisible();
    const gap = async () => (await box(menu)).y - (await box(button)).y;
    const before = await gap();
    await page.evaluate(() => window.scrollBy(0, 60));
    await expect.poll(async () => Math.abs((await gap()) - before)).toBeLessThan(1);
  });

  test("Home takes the keyboard's place to the top with the page", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(LIST);
    await page.locator(".row .title").last().focus();
    await page.keyboard.press("Home");
    await expect.poll(() => scrollY(page)).toBe(0);
    await expect(page.locator("#content")).toBeFocused();
    await page.keyboard.press("Tab");
    expect(await scrollY(page)).toBe(0);
  });

  test("a link's ring stays off the words beside it", async ({ page }) => {
    await page.goto(LIST);
    await page.keyboard.press("Tab");
    const title = page.locator(".row .title").first();
    await title.focus();
    await expect(title).toHaveCSS("outline-offset", "1px");
  });

  test("Home in a search box stays in the box", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(LIST);
    const search = page.getByRole("searchbox", { name: "Find a proposal" });
    await search.fill("caucus");
    await page.keyboard.press("Home");
    await expect(search).toBeFocused();
  });
});

test("a sheet's body scrolls from its head", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto(TEXT);
  await page.locator(".sel-btn").click();
  const sheet = page.getByRole("dialog", { name: "Contents" });
  await sheet.getByRole("button", { name: "Close" }).focus();
  const body = sheet.locator(":scope > .body");
  await page.keyboard.press("PageDown");
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  await page.keyboard.press("Home");
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(sheet.getByRole("button", { name: "Close" })).toBeFocused();
});

for (const [width, height] of [
  [390, 844],
  [820, 1180],
  [1180, 820],
] as const)
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true });

    test("a skip link stands in the top bar", async ({ page }) => {
      await page.goto(LIST);
      const skip = page.getByRole("link", { name: "Skip to search" });
      await skip.focus();
      const at = await box(skip);
      const bar = await box(page.getByRole("banner"));
      expect(at.y).toBeGreaterThanOrEqual(bar.y);
      expect(at.y + at.height).toBeLessThanOrEqual(bar.y + bar.height);
    });

    test("a note under its words ends where they do", async ({ page }) => {
      await signIn(page, CHAIR);
      await page.goto(TEXT);
      const card = page.locator(".margin-card").first();
      await expect(card).toBeVisible();
      const words = await box(page.locator(".doc h2:visible").first());
      const at = await box(card);
      expect(at.x + at.width).toBeLessThanOrEqual(words.x + words.width + 1);
    });
  });

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test("a long set name is read whole in the top bar", async ({ page }) => {
    await patch(page, (json) => (birthdayParty(json).config.name = LONG));
    await signIn(page, CHAIR);
    await page.goto(LIST);
    const name = page.locator(".set-name");
    await expect(name).toHaveText(LONG);
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    expect((await box(page.getByRole("banner"))).height).toBeLessThan(60);
  });

  test("a set name too long for the top bar is cut after two lines, with no part of a third", async ({ page }) => {
    await patch(page, (json) => (birthdayParty(json).config.name = `${LONG} `.repeat(4).trim()));
    await signIn(page, CHAIR);
    await page.goto(LIST);
    const name = page.locator(".set-name");
    await expect(name).toBeVisible();
    // Each line of the words, against the foot of whatever cuts them off.
    const seen = await name.evaluate((el) => {
      const words = document.createRange();
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (text.nextNode() && !text.currentNode.textContent!.trim());
      let cut: Element = text.currentNode.parentElement!;
      while (getComputedStyle(cut).overflowY === "visible") cut = cut.parentElement!;
      const foot = cut.getBoundingClientRect().bottom;
      words.selectNodeContents(text.currentNode);
      const tops = [...words.getClientRects()].map((r) => r.top);
      return { lines: tops.length, shown: tops.filter((top) => top < foot - 1).length };
    });
    expect(seen.lines).toBeGreaterThan(2);
    expect(seen.shown).toBe(2);
    expect((await box(name)).height).toBeGreaterThanOrEqual(44);
  });

  test("the current tab's mark stands inside the tabs, clear of the words above", async ({ page }) => {
    await page.goto(LIST);
    const tab = page.getByRole("navigation", { name: "Main" }).locator('[aria-current="page"]');
    await expect(tab).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
    expect(await tab.evaluate((el) => parseFloat(getComputedStyle(el, "::before").top))).toBeGreaterThan(0);
  });

  test("the floating Contents button has a strip with no words in it", async ({ page }) => {
    await page.goto(TEXT);
    const button = page.locator(".sel-btn");
    await expect(button).toBeVisible();
    const strip = () =>
      page.evaluate(() => {
        const s = getComputedStyle(document.body, "::after");
        return { colour: s.backgroundColor, top: window.innerHeight - parseFloat(s.bottom) - parseFloat(s.height) };
      });
    expect((await strip()).colour).not.toBe("rgba(0, 0, 0, 0)");
    expect((await strip()).top).toBeLessThanOrEqual((await box(button)).y);
  });

  test("the text's buttons stand in two rows", async ({ page }) => {
    // "Contents" is among them while a list shows above the text: an open vote gives the chair one.
    await patch(page, (json) => (proposal(json, "7").locked = true));
    await signIn(page, CHAIR);
    await page.goto(TEXT);
    const bar = page.locator(".head > .toolbar");
    await expect(bar.getByText("Contents", { exact: true })).toBeVisible();
    const show = await box(bar.locator(".seg"));
    const contents = await box(bar.getByRole("button", { name: "Contents" }));
    const more = await box(bar.locator("summary"));
    expect(contents.y).toBeGreaterThanOrEqual(show.y + show.height);
    expect(more.y).toBe(contents.y);
    await expect(bar.getByRole("link", { name: "Report" })).toBeHidden();
  });

  test("a group's heading does not pin over its only row", async ({ page }) => {
    await signIn(page, CHAIR);
    await page.goto(LIST);
    const groups = page.locator("main section", { has: page.locator(".group-head") });
    await expect(groups.first()).toBeVisible();
    await expect(
      groups
        .filter({ has: page.locator(".rows > li:only-child") })
        .first()
        .locator(".group-head"),
    ).toHaveCSS("position", "static");
    await expect(
      groups
        .filter({ has: page.locator(".rows > li:nth-child(2)") })
        .first()
        .locator(".group-head"),
    ).toHaveCSS("position", "sticky");
  });

  test("Help's other pages are one row", async ({ page }) => {
    await page.goto(LIST);
    await page.getByRole("button", { name: "Help" }).click();
    const buttons = page.getByRole("navigation", { name: "Help pages" }).getByRole("button");
    await expect(buttons.first()).toBeVisible();
    // Read at one moment: the sheet slides in.
    const tops = await buttons.evaluateAll((all) => all.map((el) => (el as HTMLElement).offsetTop));
    expect(new Set(tops).size).toBe(1);
    await buttons.last().click();
    await expect(page.getByRole("button", { name: "Back to this screen’s help" })).toBeVisible();
  });
});

for (const width of [320, 360, 390, 430])
  test(`no line starts with a dot (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await patch(page, (json) => {
      const set = birthdayParty(json);
      set.config.name = LONG;
      // A second document, so a list heading names its own.
      set.documents.push({ ...set.documents[0], id: "rules", title: "House Rules" });
      set.config.documents.push({ ...set.config.documents[0], id: "rules", title: "House Rules" });
      for (const id of ["1", "2", "7", "8"])
        Object.assign(proposal(json, id), {
          status: "recommended",
          title: "Let the Board spend up to fourteen thousand dollars",
          statusHistory: [{ id: "d", status: "recommended", date: "2026-12-09", by: "Chris Chair", tally: { yes: 9, no: 3, abstain: 1 } }],
        });
    });
    await signIn(page, { name: "Rowan Tull", roles: { "birthday-party": "chair" } });
    for (const [url, ready] of [
      [TEXT, page.getByRole("group", { name: "Yours" }).getByRole("link").first()],
      [LIST, page.locator(".row").first()],
      ["/#/birthday-party/reports", page.locator("article").first()],
      ["/#/birthday-party/p/8", page.locator(".facts")],
    ] as const) {
      await page.goto(url);
      await expect(ready).toBeVisible();
      await expect.poll(() => leadingDots(page), { message: url }).toEqual([]);
    }
  });
