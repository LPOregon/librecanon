import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { patchStructuralFixture, birthdayParty, patch, proposal, openMore, signIn } from "./helpers";
const rail = (page: Page) => page.getByRole("complementary", { name: "Selection" });
/** Contents starts closed in the side panel and in the phone's sheet. */
const openContents = (panel: Locator) => panel.locator(".rail-contents > summary").click();

test("sharing a Combined passage lands a fresh reader on that change", async ({ page, browser, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page);
  await page.goto("/#/birthday-party/combine?sel=4.0,4.2");
  const hunk = page.locator(".doc [data-composed]");
  // Only what is drawn: the changes a redrawn sentence combines are in the change too, listed closed.
  await hunk
    .locator("ins:visible")
    .last()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await openMore(page);
  await page.getByRole("button", { name: "Share this passage" }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const reader = await browser.newPage();
  try {
    await reader.goto(link);
    await expect(rail(reader).getByRole("checkbox", { name: "Select #4.0", exact: true })).toBeChecked();
    await expect(rail(reader).getByRole("checkbox", { name: "Select #4.2", exact: true })).toBeChecked();
    await expect(reader.locator(".doc [data-composed]")).toBeFocused();
    await expect(reader.locator(".doc [data-composed]")).toBeInViewport();
  } finally {
    await reader.close();
  }
});

test("Select all picks every listed proposal at once, and Clear selection empties it", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.0");
  await rail(page).getByRole("button", { name: "Select all", exact: true }).click();
  await expect(rail(page).getByRole("checkbox", { name: "Select #4.2", exact: true })).toBeChecked();
  await expect(rail(page).getByRole("checkbox", { name: "Select #9", exact: true })).toBeChecked();
  await expect(rail(page).getByRole("button", { name: "Select all", exact: true })).toHaveCount(0);
  await expect(rail(page).getByText("Citations to sections that renumber are not checked")).toBeVisible();
  expect((await rail(page).locator(".rail-list").boundingBox())!.height).toBeGreaterThan(200); // the foot's notices once squeezed the list to nothing
  // The foot is not a box that cuts its last warning off: the rail scrolls as one when it is too tall.
  expect(
    await rail(page)
      .locator(".rail-foot")
      .evaluate((el) => el.scrollHeight - el.clientHeight),
  ).toBeLessThanOrEqual(1);
  await rail(page).getByRole("button", { name: "Clear selection" }).click();
  await expect(rail(page).getByRole("checkbox", { name: "Select #4.0", exact: true })).not.toBeChecked();
});

test("Combined Markdown starts with the illustration notice and omits adopted metadata", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Markdown", exact: true }).click(),
  ]);
  const wording = await readFile((await download.path())!, "utf8");
  // The screen's line is the short one; the file keeps the whole sentence.
  expect(wording).toMatch(
    /^Selections and blank choices are an unofficial what-if illustration\. They do not record committee decisions or alter adopted text\. A clean combination is not a procedural ruling\.\n/,
  );
  expect(wording).not.toMatch(/^(adopted|source):/m);
});

test("disjoint edits to one sentence combine with both sources and a review note", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.0,4.2");
  const hunk = page.locator(".doc [data-composed]");
  await expect(hunk.getByRole("link", { name: "#4.0", exact: true })).toBeVisible();
  await expect(hunk.getByRole("link", { name: "#4.2", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Jump to conflict/ })).toHaveCount(0);
  const note = "Combined from #4.0 and #4.2. Check the sentence reads as intended.";
  await expect(hunk.locator(".note")).toContainText(note);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("button", { name: "Markdown", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Copy as plain text", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(page.locator(".doc [data-composed]")).toContainText(
    "Every member who was registered forty-five days prior to the convention and signs in may vote on nominations for every office.",
  );
  await expect(page.locator("p.meta").filter({ hasText: note })).toBeVisible();
});

test("a composed sentence is flagged once in each view, on screen and on paper", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.4");
  await expect(page.locator(".what-if")).toHaveText("A what-if: nothing here records a decision or changes the adopted text.");
  const words = "Check the sentence reads as intended";
  const flag = page.getByText(words);
  for (const view of ["Changes only", "Redline", "Clean"]) {
    await page.getByRole("radio", { name: view }).check({ force: true });
    // Redline and Changes only say it in the passage's own note; Clean draws no note, so it stands above the text.
    await expect(page.locator(".doc .hunk > .note").filter({ hasText: words })).toHaveCount(view === "Clean" ? 0 : 1);
    await expect(page.locator("p.meta").filter({ hasText: words })).toHaveCount(view === "Clean" ? 1 : 0);
    await expect(flag).toHaveCount(1);
    await page.emulateMedia({ media: "print" });
    await expect(flag).toBeVisible();
    await page.emulateMedia({ media: "screen" });
  }
});

test("a delivery change combines with the notice-period change", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.4");
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(page.locator(".doc [data-composed]")).toContainText(
    "to all sustaining members by email at least forty-five days before the convention",
  );
});

test("composed blanks keep separate picks in Redline and Clean", async ({ page }) => {
  await patch(page, (json) => {
    const a = proposal(json, "4.2");
    const b = proposal(json, "4.4");
    const [start, end, [notice]] = b.edits.bylaws[0];
    const adopted = birthdayParty(json).documents[0].base.text.split("\n")[start];
    a.edits.bylaws = [[start, end, [adopted.replace("thirty", "[[X]]")]]];
    b.edits.bylaws = [[start, end, [notice.replace("email", "[[X]]")]]];
    a.blanks = { X: { label: "Notice period", candidates: ["45"] } };
    b.blanks = { X: { label: "Delivery method", candidates: ["email"] } };
  });
  await page.goto("/#/birthday-party/combine?sel=4.2,4.4");
  const hunk = page.locator(".doc [data-composed]");
  await hunk.getByRole("combobox", { name: "Notice period" }).selectOption("45");
  await expect(hunk.locator(".blank")).toHaveText(["Delivery method", "45"]);
  await hunk.getByRole("combobox", { name: "Delivery method" }).selectOption("email");
  await expect(hunk.locator(".blank")).toHaveText(["email", "45"]);
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(hunk.locator(".blank")).toHaveText(["email", "45"]);
});

test("deletion versus rewrite names its reason", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=5,5-alt");
  await expect(page.getByText("#5 and #5-alt: one adds, removes or splits a sentence that another changes")).toBeVisible();
});

// #2 and #6 are made to insert after the same line, which selection order alone breaks.
const tie = (page: Page) =>
  patch(page, (json) => {
    proposal(json, "6").edits = { bylaws: [[156, 156, ["Another sentence."]]] };
  });

test("a soft conflict is explained in plain words; plain text before a heading block has no swap", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,3,4.2,6,7,8,9");
  await expect(
    page
      .getByText(/Changes #2 and #9 both add text after the same line of The Birthday Party Bylaws; #2 comes first\./)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Swap order|Restore order/ })).toHaveCount(0);
});

test("swap order, then restore it: the URL and the text return", async ({ page }) => {
  await tie(page);
  await page.goto("/#/birthday-party/combine?sel=2,6");
  const doc = page.locator("#doc-bylaws");
  const before = await doc.innerText();
  await page.getByRole("button", { name: "Swap order" }).first().click();
  await expect(page).toHaveURL(/order=/);
  expect(await doc.innerText()).not.toBe(before);
  await page.getByRole("button", { name: "Restore order" }).first().click();
  await expect(page).not.toHaveURL(/order=/);
  expect(await doc.innerText()).toBe(before);
});

test("a single-document set shows no per-document procedure badge", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=8");
  await expect(rail(page).locator(".chip", { hasText: "Exceptional procedure" })).toBeVisible();
  await expect(page.locator("#doc-bylaws .chip", { hasText: "Exceptional procedure" })).toHaveCount(0);
});

test("blank pick fills the clean view", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.1");
  await expect(page.locator(".what-if")).toBeVisible();
  await expect(
    page
      .getByRole("combobox", { name: /Registered members needed/ })
      .locator("option")
      .first(),
  ).toHaveText("Choose an option");
  await page.getByRole("combobox", { name: /Registered members needed/ }).selectOption("10");
  await expect(page).toHaveURL(/blank\.4\.1\.X=10/);
});

test("a link's blank value that the proposal does not offer shows as unfilled", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.1&blank.4.1.X=one%2C%20chosen%20by%20the%20Chair%20alone%2C");
  const blank = page.getByRole("combobox", { name: /Registered members needed/ });
  await expect(blank).toHaveValue("");
  await expect(blank.locator("option")).toHaveText(["Choose an option", "10"]);
  await expect(page.locator(".doc .blank.is-empty").first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("chosen by the Chair alone");
});

test("conflict block versions and drop", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.3");
  const block = page.locator(".doc .conflict");
  await expect(block.getByText("#4.2 and #4.3 change the same words")).toBeVisible();
  await expect(block.locator(".version")).toHaveCount(2);
  await expect(block.locator("del").first()).toBeVisible();
  await expect(block.locator("ins").first()).toBeVisible();
  await expect(block.locator(".version").nth(1).locator("ins", { hasText: "sixty" })).toBeVisible();
  await page
    .getByRole("button", { name: /^Show only #/ })
    .first()
    .click();
  await expect(page).toHaveURL(/sel=(4\.2|4\.3)$/);
});

test("redline names deleted and inserted wording for screen readers, not for copy and paste", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.3");
  const version = page.locator(".doc .conflict .version").nth(1);
  await expect(version.locator("ins").first()).toBeVisible();
  const tree = await version.ariaSnapshot();
  expect(tree).toContain("Deleted:");
  expect(tree).toContain("Inserted:");
  const copied = await version.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    return getSelection()!.toString();
  });
  expect(copied).toContain("sixty");
  expect(copied).not.toMatch(/Deleted:|Inserted:/);
  const before = (tag: string) =>
    version
      .locator(tag)
      .first()
      .evaluate((el) => getComputedStyle(el, "::before"));
  expect((await before("ins")).clipPath).toBe("inset(50%)");
  // A leading space, so a reader that joins runs hears "thirty Inserted:", not "thirtyInserted:".
  expect((await before("del")).content).toBe('" Deleted: "');
  expect((await before("ins")).content).toBe('" Inserted: "');
  await page.emulateMedia({ media: "print" });
  expect((await before("del")).content).toBe("none");
  expect((await before("ins")).content).toBe("none");
});

for (const view of ["Redline", "Changes only"]) {
  test(`${view}: same-page selection changes edit to conflict and back`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/#/birthday-party/combine?sel=4.1,4.2");
    await page.getByText(view, { exact: true }).click();
    const selected = (id: string) => rail(page).getByRole("checkbox", { name: `Select #${id}`, exact: true });
    const blank = page.getByRole("combobox", { name: /Registered members needed/ });
    await expect(blank).toBeVisible();
    await selected("4.3").check();
    await selected("4.1").uncheck();
    await expect(page).toHaveURL(/sel=4\.2,4\.3$/);
    await expect(selected("4.3")).toBeChecked();
    await expect(selected("4.2")).toBeChecked();
    await expect(selected("4.1")).not.toBeChecked();
    const conflict = page.locator(".doc .conflict");
    await expect(conflict).toContainText("days before the convention");
    await expect(conflict.locator(".version").nth(1).locator("ins")).not.toHaveCount(0);
    await expect(blank).toHaveCount(0);
    await conflict.getByRole("button", { name: "Show only #4.2", exact: true }).click();
    await expect(page).toHaveURL(/sel=4\.2$/);
    await expect(selected("4.3")).not.toBeChecked();
    await expect(conflict).toHaveCount(0);
    await expect(page.locator(".doc .hunk ins", { hasText: "forty-five" }).last()).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("gap button collapses and expands unchanged sections", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,3");
  await page.getByRole("radio", { name: "Changes only" }).check({ force: true });
  const gaps = page.locator(".doc button.gap");
  await expect(gaps).toHaveCount(3); // before the first change, between the two, after the last
  const gap = gaps.nth(1);
  await expect(gap).toContainText(/\d+ unchanged sections?|unchanged text/);
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toHaveCount(0);
  await gap.click();
  await expect(gap).toContainText(/^· Hide /); // the expanded run keeps a button that hides it again
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toBeVisible();
  await gap.click();
  await expect(gap).not.toContainText("Hide");
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toHaveCount(0);
});

test("gap stays expanded when the selection changes", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,3");
  await page.getByText("Changes only", { exact: true }).click();
  await page.locator(".doc button.gap").nth(1).click();
  await rail(page).getByRole("checkbox", { name: "Select #4.1", exact: true }).check();
  await expect(page).toHaveURL(/sel=2,3,4\.1$/);
  await expect(page.getByRole("heading", { name: /Article VIII/ })).toBeVisible();
});

test("an article heading a change renames is not printed again above the article's next change", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=3");
  await page.getByText("Changes only", { exact: true }).click();
  await expect(page.locator(".doc h2")).toHaveText([/^Article XI – Nominating/]);
});

test("changes under the same headings print them once, and Contents stays in Changes only", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=1,7");
  const contextHeads = page.locator(".doc .context-head");
  await expect(contextHeads.first()).toBeVisible();
  const headings = await contextHeads.allInnerTexts();
  expect(headings.filter((h, i) => h === headings[i - 1])).toEqual([]);
  expect(await page.locator(".doc h2.context-head").count()).toBeLessThan(await page.locator(".doc .hunk").count());
  await openContents(rail(page));
  await rail(page)
    .getByRole("button", { name: /^Article VII\b/ })
    .click();
  await expect(page.locator(".doc .hunk:focus")).toHaveCount(1);
  await expect(page.getByRole("radio", { name: "Changes only" })).toBeChecked();
  await expect(page.locator(".doc .context-head").first()).toBeInViewport();
});

test("base headings render as headings in redline view", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  const doc = page.locator(".doc").first();
  await expect(doc.getByRole("heading", { level: 2, name: /^Article/ }).first()).toBeVisible();
  await expect(doc.getByText(/^#{2,3} /)).toHaveCount(0);
  await expect(doc.getByText("title: The Birthday Party Bylaws")).toHaveCount(0);
  await expect(doc.getByText("---", { exact: true })).toHaveCount(0);
});

test("the side panel opens with Contents closed and the selected proposals on screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/#/birthday-party/combine?sel=4.0,4.2");
  for (const id of ["4.0", "4.2"]) await expect(rail(page).getByRole("checkbox", { name: `Select #${id}`, exact: true })).toBeInViewport();
  const article = rail(page).getByRole("button", { name: /^Article II\b/ });
  await expect(article).toBeHidden();
  await openContents(rail(page));
  await expect(article).toBeVisible();
});

test("rail groups the selection first and keeps focus when a row moves", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  const lists = rail(page).locator("ul.rows");
  await expect(lists).toHaveCount(2);
  await expect(lists.nth(0).getByRole("checkbox")).toHaveCount(1);
  await expect(lists.nth(0).getByRole("checkbox", { name: "Select #2", exact: true })).toBeChecked();
  await expect(lists.nth(1).getByRole("checkbox")).toHaveCount(17);
  await expect(rail(page).getByText("Not selected", { exact: true })).toBeVisible();
  const box = rail(page).getByRole("checkbox", { name: "Select #4.2", exact: true });
  await box.check();
  await expect(page).toHaveURL(/sel=2,4\.2/);
  await expect(lists.nth(0).getByRole("checkbox")).toHaveCount(2);
  await expect(box).toBeFocused();
  await box.uncheck();
  await expect(page).toHaveURL(/sel=2$/);
  await expect(box).toBeFocused();
});

test("rail filter shows above 12 proposals and filters the selected rows too", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  await rail(page).getByRole("searchbox", { name: "Filter proposals" }).fill("#4.2");
  await expect(rail(page).getByRole("checkbox")).toHaveCount(1);
  await expect(rail(page).getByRole("checkbox", { name: "Select #4.2", exact: true })).toBeVisible();
  await page.goto("/#/lp-national/combine?sel=4");
  await expect(rail(page).getByRole("searchbox")).toHaveCount(0);
});

test("a link naming a withdrawn proposal drops it and says so", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "9"), { state: "withdrawn" }));
  await page.goto("/#/birthday-party/combine?sel=2,9");
  await expect(page.getByText("#9 left the selection: it was withdrawn.").filter({ visible: true })).toBeVisible();
  await expect(page).toHaveURL(/sel=2$/);
  await expect(rail(page).getByRole("checkbox", { name: "Select #9", exact: true })).toBeDisabled();
});

test("a withdrawn proposal is not also marked out of date", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "9"), { state: "withdrawn", behind: { onto: "main", result: "conflict" } }));
  await page.goto("/#/birthday-party/combine");
  const row = rail(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("checkbox", { name: "Select #9", exact: true }) });
  await expect(row).toContainText("Withdrawn");
  await expect(row.locator(".chip.is-warn")).toHaveCount(0);
});

test("a proposal that conflicts with newer text is left out and flagged", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").behind = { onto: "main", result: "conflict" };
  });
  await page.goto("/#/birthday-party/combine?sel=2,7");
  await expect(page.getByText("#7 no longer fits the adopted text.").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Combined, 1 left out").filter({ visible: true })).toBeVisible();
  const row = rail(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("checkbox", { name: "Select #7", exact: true }) });
  await expect(row.locator(".chip.is-warn")).toHaveText("No longer fits");
});

test("one proposal opens in Redline at its first change, and keeps that view as more are added", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  await expect(page.getByRole("radio", { name: "Redline" })).toBeChecked();
  await expect(page.locator(".doc .hunk").first()).toBeInViewport();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(page.getByRole("group", { name: "Changes", exact: true })).toContainText(/\b1 \/ \d+/);
  const at = await page.evaluate(() => window.scrollY);
  await rail(page).getByRole("checkbox", { name: "Select #3", exact: true }).check();
  await expect(page).toHaveURL(/sel=2,3$/);
  await expect(page.getByRole("radio", { name: "Redline" })).toBeChecked();
  expect(await page.evaluate(() => window.scrollY)).toBe(at);
});

test("the view control switches Redline, Clean and Changes only", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,3");
  // Several proposals open on the affected passages, each under its article, not at the top of the document.
  await expect(page.getByRole("radio", { name: "Changes only" })).toBeChecked();
  await expect(page.locator(".doc h2").first()).toBeVisible();
  await expect(page.locator(".doc h2", { hasText: "Article I – Name" })).toHaveCount(0);
  const rule = rail(page).locator(".rail-rule");
  await rule.locator("summary").click();
  await expect(rule.getByText(/^For the changes to Art\. /)).toBeVisible();
  await page.getByRole("radio", { name: "Redline" }).check({ force: true });
  await expect(page.locator(".doc ins").first()).toBeVisible();
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(page.locator(".doc ins")).toHaveCount(0);
  await expect(page.locator(".doc h2").first()).toHaveText("Article I – Name");
  await expect(page.locator(".doc").getByText(/^#{2,3} /)).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Changes", exact: true })).toHaveCount(0);
  await page.getByRole("radio", { name: "Changes only" }).check({ force: true });
  await expect(page.locator(".doc .hunk")).toHaveCount(3);
  await expect(page.getByRole("group", { name: "Changes", exact: true })).toBeVisible();
});

test("summary line shows the state and the porcupine only on a net cut", async ({ page }) => {
  const receipt = page.getByRole("button", { name: "Read the lunch receipt" });
  await page.goto("/#/birthday-party/combine?sel=2");
  await expect(page.getByText("Combined cleanly", { exact: true })).toBeVisible();
  await expect(receipt).toHaveCount(0);
  await page.goto("/#/birthday-party/combine?sel=1");
  await receipt.click();
  await expect(page.getByRole("status")).toContainText("free lunch");
  await page.goto("/#/birthday-party/combine?sel=1&present=1");
  await expect(page.getByRole("button", { name: "Stop presenting" })).toBeVisible();
  await expect(receipt).toHaveCount(0);
  await page.keyboard.type("tanstaafl");
  await expect(page.getByText(/There ain't no such thing as a free lunch/)).toHaveCount(0);
});

test("five proposals combining cleanly use the standard status", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=1,2,3,4.1,6");
  await expect(page.getByRole("checkbox", { name: "Select #6", exact: true })).toBeChecked();
  await expect(page.getByText("Combined cleanly", { exact: true })).toBeVisible();
});

test("easter_eggs false turns off the porcupine and tanstaafl", async ({ page }) => {
  await patch(page, (json) => {
    json.easterEggs = false;
  });
  await page.goto("/#/birthday-party/combine?sel=1");
  await expect(page.getByText("Combined cleanly", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Read the lunch receipt" })).toHaveCount(0);
  await page.keyboard.type("tanstaafl");
  await expect(page.getByRole("status")).not.toContainText("free lunch");
  await page.goto("/#/birthday-party/combine?sel=1,2,3,4.1,6");
  await expect(page.getByText("Combined cleanly", { exact: true })).toBeVisible();
});

test("typing tanstaafl shows the free-lunch toast", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  await expect(rail(page)).toBeVisible(); // typed keys before the screen mounts are lost
  await page.keyboard.type("tanstaafl");
  await expect(page.getByRole("status")).toContainText("free lunch");
});

test("the conflicts link jumps to the first conflict", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.3");
  await page.getByRole("radio", { name: "Redline" }).check({ force: true });
  const block = page.locator(".doc .conflict").first();
  await expect(block).not.toBeInViewport();
  const jump = page.getByRole("button", { name: /Jump to conflict in/ });
  await jump.focus();
  await page.keyboard.press("Enter");
  await expect(block).toBeInViewport();
  await expect(block).toBeFocused();
  const top = await block.evaluate((el) => el.getBoundingClientRect().top);
  const toolbarBottom = await page.locator(".sticky-tools").evaluate((el) => el.getBoundingClientRect().bottom);
  expect(top).toBeGreaterThanOrEqual(toolbarBottom - 1);
});

test("Clean view and print identify the unresolved passage and the illustration withholds a composite", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2,4.3");
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  const conflict = page.locator(".doc .conflict");
  await expect(conflict).toBeVisible();
  await expect(conflict).toContainText("#4.2 and #4.3 change the same words");
  await expect(conflict.locator(".version")).toHaveCount(2);
  await page.emulateMedia({ media: "print" });
  await expect(conflict).toBeVisible();
  await expect(page.locator(".what-if")).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("link", { name: "Open this selection in Reports" }).click();
  await page.getByRole("group", { name: "Document" }).getByText("Full text as amended (unofficial)", { exact: true }).click();
  await expect(page.getByText("Resolve the overlapping proposals before printing a composite.")).toBeVisible();
  await expect(page.getByText(/#4\.2 and #4\.3 change the same words\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeDisabled();
  await expect(page.locator("main .doc")).toHaveCount(0);
});

test("multiple conflicts name the first document when it has no heading", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.documents = [
      { id: "bylaws", base: { sha: "a", text: "# First\nOld.\n" } },
      { id: "second", base: { sha: "b", text: "# Second\nOld.\n" } },
    ];
    set.config.documents = [
      { id: "bylaws", file: "a.md", title: "First" },
      { id: "second", file: "b.md", title: "Second" },
    ];
    proposal(json, "2").edits = { bylaws: [[1, 2, ["A."]]], second: [[1, 2, ["A."]]] };
    proposal(json, "3").edits = { bylaws: [[1, 2, ["B."]]], second: [[1, 2, ["B."]]] };
  });
  await page.goto("/#/birthday-party/combine?sel=2,3");
  await expect(page.getByRole("button", { name: "2 conflicts · Jump to first in First" })).toBeVisible();
});

test("the jumper and the n and p keys walk the changes", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,4.1");
  const jumper = page.getByRole("group", { name: "Changes", exact: true });
  await expect(jumper).toContainText("2 changes");
  await page.getByRole("button", { name: "Next change" }).click();
  await expect(jumper).toContainText("1 / 2");
  await expect(page.locator("#hunk-bylaws-0")).toBeInViewport();
  await page.keyboard.press("n");
  await expect(jumper).toContainText("2 / 2");
  await expect(page.locator("#hunk-bylaws-1")).toBeInViewport();
  await page.keyboard.press("p");
  await expect(jumper).toContainText("1 / 2");
  await expect(page.locator("#hunk-bylaws-0")).toBeInViewport();
});

test("nothing selected shows the empty state and keeps the rail usable", async ({ page }) => {
  await page.goto("/#/birthday-party/combine");
  await expect(page.getByText("Nothing selected yet.")).toBeVisible();
  // No fixture proposal is in a package status: the one action is disabled and says why.
  await expect(page.getByRole("button", { name: "Load recommended proposals" })).toBeDisabled();
  await expect(page.getByText("No open recommended proposal can be selected.")).toBeVisible();
  await expect(rail(page).getByRole("checkbox")).toHaveCount(18);
  await expect(page.getByRole("radio", { name: "Redline" })).toHaveCount(0);
  await rail(page).getByRole("checkbox", { name: "Select #2", exact: true }).check();
  await expect(page.getByRole("radio", { name: "Changes only" })).toBeChecked();
});

test("Share copies the link and says so", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/birthday-party/combine?sel=2");
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("/#/birthday-party/combine?sel=2");
});

test("Export > Markdown downloads combine.md", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Markdown", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("combine.md");
});

test("Export > Copy as plain text copies the combined text and says so", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/birthday-party/combine?sel=2");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Copy as plain text", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Text copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^Selections and blank choices[^\n]*\n\nThe Birthday Party Bylaws\n\n/);
  expect(copied).not.toMatch(/^#/m);
});

test("Export > Print opens the print dialog", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  await page.evaluate(() => {
    const w = window as unknown as { printed: number };
    w.printed = 0;
    window.print = () => {
      w.printed++;
    };
  });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Print", exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
});

test("phone: the selection opens in a sheet, edits the URL, and focus returns on Esc", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/birthday-party/combine?sel=2,4.1");
  await expect(page.getByRole("button", { name: "Selection · 2" })).toBeVisible();
  await expect(rail(page)).toBeHidden();
  await page.getByRole("button", { name: "Selection · 2" }).click();
  const sheet = page.getByRole("dialog", { name: "Selection" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("checkbox", { name: "Select #4.2", exact: true }).check();
  await expect(page).toHaveURL(/sel=2,4\.1,4\.2/);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: "Selection · 3" })).toBeFocused();
});

test("phone: the actions collapse into the More menu", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/birthday-party/combine?sel=2");
  await expect(page.getByRole("button", { name: "More actions" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "More actions" }).click();
  for (const name of ["Share", "Markdown", "Copy as plain text", "Print", "Present"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Link copied");
});

test("Present hides the chrome, keeps n and p, and exits", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,4.1");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page).toHaveURL(/present=1/);
  await expect(rail(page)).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Changes", exact: true })).toHaveCount(0);
  await page.keyboard.press("n");
  await expect(page.locator("#hunk-bylaws-0")).toBeInViewport();
  await page.getByRole("button", { name: "Stop presenting" }).click();
  await expect(rail(page)).toBeVisible();
});

test("an edited heading is drawn as a heading with the marker removed", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=3");
  const heading = page.locator(".doc .hunk").getByRole("heading", { level: 2, name: /Article XI – Nominating/ });
  await expect(heading).toBeVisible();
  await expect(heading.locator("del")).toContainText("Conventions");
  await expect(heading.locator("ins")).toContainText("Procedures");
  await expect(page.locator(".doc .hunk").getByText(/^#{2,3} /)).toHaveCount(0);
});

test("an inserted section keeps its heading and its paragraphs", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=9");
  const hunk = page.locator(".doc .hunk");
  await expect(hunk.getByRole("heading", { level: 3, name: "Sec. 6. Absences and Vacated Seats" })).toBeVisible();
  await expect(hunk.getByText("A member who joins a meeting by telephone or video counts as present.")).toBeVisible();
  await expect(hunk.getByText(/^#{2,3} /)).toHaveCount(0);
  // Two sentences stored with no blank line between are one paragraph.
  await expect(hunk.locator("p")).toHaveCount(2);
  await expect(hunk.locator("p").last()).toContainText("counts as present. Absence from a special meeting is not counted.");
});

test("Combined selection passes exact captured rule text to editor", async ({ page }) => {
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/combine?sel=2");
  await page.getByRole("radio", { name: "Redline" }).check({ force: true });
  const quoted = await page
    .locator(".doc p")
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      return selection.toString();
    });
  await page.getByRole("button", { name: "Propose a change" }).click();
  const editor = page.getByRole("region", { name: "Propose a change" });
  await expect(editor.getByLabel("Your wording").first()).toHaveValue(quoted);
  await expect(editor.getByLabel("Your wording").first()).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".doc").filter({ has: editor })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(page.locator(".doc p").first()).toBeFocused();
});

for (const mobile of [false, true]) {
  test(`conflict export controls ${mobile ? "mobile" : "desktop"}`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/#/birthday-party/combine?sel=4.2,4.3");
    const menu = () => page.getByRole("button", { name: mobile ? "More actions" : "Export", exact: true }).click();
    await menu();
    const reason = page.getByText("Merged text is unavailable while 1 conflict is unresolved.", { exact: false }).filter({ visible: true });
    await expect(reason).toBeVisible();
    await expect(page.locator(".doc .conflict").getByText("#4.2 and #4.3 change the same words")).toBeVisible();
    await expect(page.getByRole("button", { name: "Markdown", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Copy as plain text", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Print", exact: true })).toBeDisabled();
    await menu();
    await page.locator(".doc .conflict").getByRole("button", { name: "Show only #4.2" }).click();
    await menu();
    await expect(reason).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Markdown", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Copy as plain text", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
  });
}

test("child selection merges cumulative edits once", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").parentId = "4.0";
  });
  await page.goto("/#/birthday-party/combine?sel=4.2");
  await expect(page.getByText("Combining: #4.0 (included via #4.2), #4.2").first()).toBeVisible();
  await expect(page.locator(".doc .conflict")).toHaveCount(0);
  await expect(page.locator(".doc")).toContainText("forty-five days");
});

test("withdrawn ancestor excludes descendants", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").parentId = "4.0";
    proposal(json, "4.0").state = "withdrawn";
  });
  await page.goto("/#/birthday-party/combine?sel=4.2");
  await expect(page.getByText("#4.2 left the selection: the proposal it amends was withdrawn.").filter({ visible: true })).toBeVisible();
  await expect(rail(page).getByRole("checkbox", { name: "Select #4.2", exact: true })).toBeDisabled();
});

test("proposal picks remain independent across documents, and the Notice labels its unfilled blanks", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.documents = [
      { id: "bylaws", base: { sha: "a", text: "# First\nBase [[X]]\nold A\n" } },
      { id: "second", base: { sha: "b", text: "# Second\nBase [[X]]\nold B\n" } },
    ];
    set.config.documents = [
      { id: "bylaws", file: "bylaws.md", title: "First" },
      { id: "second", file: "second.md", title: "Second" },
    ];
    const a = proposal(json, "2");
    const b = proposal(json, "3");
    a.status = "recommended";
    a.locked = true;
    a.blanks = { X: { label: "Choice A", candidates: ["10", "11"] } };
    a.statusHistory = [
      {
        id: "1",
        status: "recommended",
        boundRev: a.revision,
        wording: { boundRev: a.revision, baseShas: { bylaws: "a" }, blanks: a.blanks, edits: "current" },
      },
    ];
    b.blanks = { X: { label: "Choice B", candidates: ["20", "21"] } };
    a.edits = { bylaws: [[2, 3, ["A [[X]]"]]] };
    b.edits = { second: [[2, 3, ["B [[X]]"]]] };
  });
  await page.goto("/#/birthday-party/combine?sel=2,3&blank.2.X=10");
  await page.getByRole("combobox", { name: "Choice B" }).selectOption("20");
  await expect(page).toHaveURL(/blank\.2\.X=10.*blank\.3\.X=20/);
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(page.locator('[data-doc-id="bylaws"] .doc')).toContainText("Base to be chosen");
  await expect(page.locator('[data-doc-id="bylaws"] .doc')).toContainText("A 10");
  await expect(page.locator('[data-doc-id="second"] .doc')).toContainText("B 20");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  const download = await downloadPromise;
  const text = await (await download.createReadStream()).toArray();
  const markdown = Buffer.concat(text).toString();
  expect(markdown).toContain("Base [[X]]");
  expect(markdown).toContain("A 10");
  expect(markdown).toContain("B 20");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" }).click();
  await expect(page.getByRole("heading", { name: "Committee Report" })).toBeVisible();
  await page.getByRole("group", { name: "Document" }).getByText("Notice", { exact: true }).click();
  const notice = page.locator("#notice");
  await expect(notice).toContainText("A Choice A");
  await expect(notice).toContainText("10 / 11");
  await expect(notice.getByRole("combobox")).toHaveCount(0);
  // The reader's picks are still there when they go back to Combined.
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Combined/ })
    .click();
  await page.getByRole("group", { name: "View" }).getByText("Clean", { exact: true }).click();
  await expect(page.locator('[data-doc-id="bylaws"] .doc')).toContainText("A 10");
});

test("order and present survive a reload on Combined", async ({ page }) => {
  await tie(page);
  await page.goto("/#/birthday-party/combine?sel=2,6");
  await page.getByRole("button", { name: "Swap order" }).first().click();
  await expect(page).toHaveURL(/order=/);
  const url = page.url();
  await page.reload();
  expect(page.url()).toBe(url);
  await page.goto("/#/birthday-party/combine?sel=2&present=1");
  await page.reload();
  expect(page.url()).toContain("present=1");
});

test("the jumper buttons carry their key hints", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  await expect(page.getByRole("button", { name: "Previous change" })).toHaveAttribute("title", "Previous change (p)");
  await expect(page.getByRole("button", { name: "Next change" })).toHaveAttribute("title", "Next change (n)");
});

test("the empty state loads the recommended package", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "2").status = "recommended";
    proposal(json, "3").status = "recommended";
    proposal(json, "4.0").state = "withdrawn";
    proposal(json, "4.2").parentId = "4.0";
    proposal(json, "4.2").status = "recommended";
  });
  await page.goto("/#/birthday-party/combine");
  await page.getByRole("button", { name: "Load recommended proposals" }).click();
  await expect(page).toHaveURL(/sel=2,3$/);
  await expect(page.getByText("Nothing selected yet.")).toHaveCount(0);
  await expect(rail(page).getByRole("checkbox", { checked: true })).toHaveCount(2);
  await expect(page.getByText(/#4\.2 left the selection/)).toHaveCount(0);
});

test("the rail leads with the vote rule under Vote needed to adopt", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  const rule = rail(page).locator(".rail-rule");
  await expect(rule.getByText("Vote needed to adopt")).toBeVisible();
  await expect(rule.locator("summary .chip")).toHaveText("Ordinary procedure");
  await rule.locator("summary").click();
  const lines = rule.locator(":scope > p");
  await expect(lines.nth(0)).toHaveText(/^For the changes to Art\. [IVXLC]+/);
  await expect(lines.nth(1)).toContainText("Two-thirds vote at two successive annual conventions");
});

test("contents focus an unchanged heading below the toolbar, on desktop and on a phone", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2");
  const name = /^Article II\b/;
  const heading = page.locator(".doc").getByRole("heading", { name });
  const expectLanding = async () => {
    await expect(heading).toBeFocused();
    await expect
      .poll(() =>
        heading.evaluate((el) => el.getBoundingClientRect().top - document.querySelector(".sticky-tools")!.getBoundingClientRect().bottom),
      )
      .toBeGreaterThanOrEqual(0);
  };
  await openContents(rail(page));
  await rail(page).getByRole("button", { name }).click();
  await expectLanding();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("button", { name: "Selection · 1" }).click();
  const sheet = page.getByRole("dialog", { name: "Selection" });
  await openContents(sheet);
  await sheet.getByRole("button", { name }).click();
  await expect(sheet).toBeHidden();
  await expectLanding();
});

test("contents reveal an omitted heading in Changes only and focus a renamed heading’s change", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=3");
  await page.getByText("Changes only", { exact: true }).click();
  await openContents(rail(page));
  await rail(page)
    .getByRole("button", { name: /^Article XI\b/ })
    .click();
  await expect(page.locator(".doc .hunk").filter({ hasText: "Procedures" })).toBeFocused();
  await expect(page.getByRole("radio", { name: "Changes only" })).toBeChecked();

  await rail(page)
    .getByRole("button", { name: /^Article II\b/ })
    .click();
  await expect(page.locator(".doc").getByRole("heading", { name: /^Article II\b/ })).toBeFocused();
  await expect(page.getByRole("radio", { name: "Redline" })).toBeChecked();

  await page.getByText("Clean", { exact: true }).click();
  await rail(page)
    .getByRole("button", { name: /^Article XI\b/ })
    .click();
  await expect(page.locator(".doc").getByRole("heading", { name: /Nominating Procedures/ })).toBeFocused();
  await expect(page.getByRole("radio", { name: "Clean" })).toBeChecked();
});

test("structural numbering follows adopted section 4", async ({ page }) => {
  await patchStructuralFixture(page);
  await page.goto("/#/birthday-party/combine?sel=A,B");
  await expect(page.getByText("adopted §4 → projected §5", { exact: true })).toBeVisible();
  const warning = page.getByRole("region", { name: "Citations to review" });
  await expect(warning.getByRole("link", { name: "adopted §4" })).toHaveAttribute("href", "#/birthday-party/text/bylaws?line=3");
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(page.getByRole("heading", { name: "Sec. 5. Eligibility", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  const text = await readFile((await (await download).path())!, "utf8");
  expect(text).toContain("### Sec. 5. Eligibility\nAll residents qualify.");

  const rail = page.getByRole("complementary", { name: "Selection" });
  await rail.getByRole("checkbox", { name: "Select #A", exact: true }).uncheck();
  await expect(page.getByRole("heading", { name: "Sec. 4. Eligibility", exact: true })).toBeVisible();
  await expect(page.getByText("All residents qualify.", { exact: true })).toBeVisible();
  await expect(warning).toHaveCount(0);
});

test("structural deletion, competing insertion order, and explicit numbering safeguards", async ({ page }) => {
  await patchStructuralFixture(page);
  await page.goto("/#/birthday-party/combine?sel=D,B");
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(page.getByRole("heading", { name: "Sec. 3. Eligibility", exact: true })).toBeVisible();
  await page.goto("/#/birthday-party/combine?sel=A,C,B&order=A>C");
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(page.getByRole("heading", { name: "Sec. 4. Training", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sec. 5. Registration", exact: true })).toBeVisible();
  await page.goto("/#/birthday-party/combine?sel=F");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("button", { name: "Markdown", exact: true })).toBeDisabled();
  await expect(page.getByText(/was typed by hand/)).toBeVisible();
  // Clean stays clean while its numbering is unresolved: the warning says why, and no marks stand in for it.
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: "Clean" }).check({ force: true });
  await expect(page.getByText("Register annually.", { exact: true })).toBeVisible();
  await expect(page.locator(".doc ins, .doc del")).toHaveCount(0);
  await expect(page.getByText(/was typed by hand/)).toBeVisible();
});

test("deleting a citation target warns even when its number is reused", async ({ page }) => {
  await patchStructuralFixture(page, undefined, true);
  await page.goto("/#/birthday-party/combine?sel=E");
  const warnings = page.getByRole("region", { name: "Citations to review" });
  const deleted = warnings.getByRole("listitem").filter({ hasText: "Its target is deleted." });
  await expect(deleted.getByRole("link", { name: "adopted §4" })).toHaveAttribute("href", "#/birthday-party/text/bylaws?line=3");
  await expect(deleted.getByRole("link", { name: /Citation in/ })).toHaveAttribute("href", "#/birthday-party/text/bylaws?line=2");
  const moved = warnings.getByRole("listitem").filter({ hasText: "Its target becomes Article IV §4." });
  await expect(moved.getByRole("link", { name: /adopted Article IV §5/ })).toHaveAttribute("href", "#/birthday-party/text/bylaws?line=5");
  await expect(moved.getByRole("link", { name: /Citation in/ })).toHaveAttribute("href", "#/birthday-party/text/rules?line=0");

  const selection = rail(page);
  await selection.getByRole("checkbox", { name: "Select #E", exact: true }).uncheck();
  await expect(warnings).toHaveCount(0);
  await selection.getByRole("checkbox", { name: "Select #E", exact: true }).check();
  await expect(warnings.getByRole("listitem")).toHaveCount(2);
  await selection.getByRole("checkbox", { name: "Select #H", exact: true }).check();
  await expect(warnings.getByRole("listitem")).toHaveCount(1);

  await page.getByRole("button", { name: "Export", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  const text = await readFile((await (await download).path())!, "utf8");
  expect(text).toContain("See Article IV, Sec. 4 of the ");
  expect(text).toContain("\nSee Sec. 4.\n");
  expect(text).toContain("Its target is deleted.");
});

test("says which selected proposal is not recommended when the rest are (B5)", async ({ page }) => {
  let amendment = "pending";
  await patch(page, (json) => {
    proposal(json, "2").status = "recommended";
    Object.assign(proposal(json, "4.4"), { parentId: "2", status: amendment }); // an amendment to #2
  });
  const said = rail(page).getByText(/selected but not recommended/);
  const rejected = rail(page).getByText(/is selected though its status/);
  await page.goto("/#/birthday-party/combine?sel=2,4.4,6");
  await expect(said).toHaveText("#6 is selected but not recommended.");
  // "Recommended" is not a word for amendments: a pending or adopted one adds no line, a rejected one is named by its status.
  await expect(rejected).toHaveCount(0);
  amendment = "adopted";
  await page.reload();
  await expect(said).toHaveText("#6 is selected but not recommended.");
  await expect(rejected).toHaveCount(0);
  amendment = "rejected";
  await page.reload();
  await expect(rejected).toHaveText("#4.4 is selected though its status is Rejected.");
  // Nothing to say when the whole selection is in the package, or none of it is.
  for (const sel of ["2", "6"]) {
    await page.goto(`/#/birthday-party/combine?sel=${sel}`);
    await expect(rail(page).getByText(`Combining: #${sel}`)).toBeVisible();
    await expect(said).toHaveCount(0);
  }
});

test("the gap bar and the warnings are as wide as the text, and side-list titles wrap", async ({ page }) => {
  const title = "A title long enough to need more than two lines in the narrow side list, which shows the whole of it";
  await patchStructuralFixture(page, (set) => {
    set.proposals.find((p: { id: string }) => p.id === "F").title = title;
  });
  await page.goto("/#/birthday-party/combine?sel=F");
  const width = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.getBoundingClientRect().width);
  const text = await width(".doc > p");
  expect.soft(Math.abs((await width("main section .notice")) - text)).toBeLessThanOrEqual(1);
  await page.getByRole("radio", { name: "Changes only" }).check({ force: true });
  expect.soft(Math.abs((await width(".doc button.gap")) - text)).toBeLessThanOrEqual(1);
  const row = rail(page).locator(".row.is-compact > .title", { hasText: title });
  expect.soft(await row.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
});

// DESIGN §7: a rail too tall for the window fades at its foot while there is more below, so a warning under the edge is not missed.
test("the side column fades at its foot while warnings are below the edge", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/birthday-party/combine");
  await page
    .getByRole("button", { name: /^Select all/ })
    .first()
    .click();
  const rail = page.getByRole("complementary", { name: "Selection" });
  const fade = () => rail.evaluate((el) => getComputedStyle(el).getPropertyValue("--fade-end"));
  await expect.poll(fade).not.toBe("0px");
  await rail.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "instant" }));
  await expect.poll(fade).toBe("0px");
});

test("two warnings leave the side panel its filter and first proposals", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await patch(page, (json) => {
    proposal(json, "7").behind = { onto: "main", result: "conflict" };
  });
  await page.goto("/#/birthday-party/combine?sel=4.0,7");
  await rail(page).getByRole("button", { name: "Select all", exact: true }).click();
  await expect(rail(page).locator(".rail-foot .notice").nth(1)).toBeVisible();
  // The list scrolls within itself past Contents: at its filter it shows the filter and the first two proposals whole.
  const list = rail(page).locator(".rail-list");
  await list.evaluate((el) => {
    el.scrollTop += el.querySelector(".input")!.getBoundingClientRect().top - el.getBoundingClientRect().top;
  });
  await expect(rail(page).getByRole("searchbox")).toBeInViewport({ ratio: 0.95 });
  for (const nth of [0, 1]) await expect(list.locator(".row").nth(nth)).toBeInViewport({ ratio: 0.95 });
});

for (const [width, height] of [
  [768, 1024],
  [1024, 768],
] as const) {
  test(`at ${width}px with no margin column the pager stands beside the text, not on it`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/#/birthday-party/combine?sel=1,2,3,4.1,6");
    const pager = page.getByRole("group", { name: "Changes", exact: true });
    await expect(pager).toBeVisible();
    const textRight = await page.evaluate(() =>
      Math.max(
        ...[...document.querySelectorAll(".workspace .doc :is(p, .line, h2, h3, .hunk > :not(.note))")].map(
          (e) => e.getBoundingClientRect().right,
        ),
      ),
    );
    // A wrapped line's box takes in the space that hangs at its line end, which can pass the column edge by under a pixel
    // (it depends on the platform's text shaping). The fault this guards against is the whole gutter, 48px.
    expect((await pager.boundingBox())!.x).toBeGreaterThanOrEqual(textRight - 1);
  });
}

test("left-out amendments are counted, and Present shows the text alone", async ({ page }) => {
  await patch(page, (json) => {
    const set = json.sets.find((s: { id: string }) => s.id === "birthday-party");
    Object.assign(
      set.proposals.find((p: { id: string }) => p.id === "4.4"),
      { parentId: "2", behind: { onto: "2", result: "conflict" } },
    );
  });
  await page.goto("/#/birthday-party/combine?sel=2,4.4");
  await expect(page.locator(".summary-line").first()).toContainText("Combined, 1 left out");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop presenting" })).toBeVisible();
  await expect(page.locator(".what-if, .summary-line, .notice")).toHaveCount(0);
});

test("Read in context says what it selected, once", async ({ page }) => {
  await page.goto("/#/birthday-party/p/2");
  await page.getByRole("link", { name: "Read in context" }).first().click();
  await expect(page.getByText("Showing #2 in the combined text")).toBeVisible();
});

test("Amend from Combined shows the picked order and the picked value", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).documents[0].base = { sha: "picked-fixture", text: "# Article\nThe committee meets.\nMembers vote.\n" };
    proposal(json, "2").edits = { bylaws: [[2, 2, ["The first addition."]]] };
    const other = proposal(json, "6");
    other.edits = { bylaws: [[2, 2, ["The second addition costs [[X]] dollars."]]] };
    other.blanks = { X: { label: "Cost", candidates: ["10", "25"] } };
  });
  await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/combine?sel=2,6&order=6>2&blank.6.X=25");
  await page
    .locator(".doc ins")
    .filter({ hasText: "The first addition." })
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await openMore(page);
  await page.getByRole("button", { name: "Amend #2", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Amend #2" }).getByRole("region", { name: "Preview of this proposal" });
  await expect(preview).toContainText(/The second addition costs 25 dollars\.[\s\S]*The first addition\./);
});
