import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockWrites, patch, proposal, signIn, signInUnlisted } from "./helpers";

/** Rewrite the birthday-party set of the snapshot before the app reads it. */
async function patchBirthdayParty(page: Page, change: (set: { proposals: Record<string, any>[] }) => void) {
  await patch(page, (json) => change(birthdayParty(json)));
}
// Found by its own checkbox, not by a link: another row can link to this id (alternatives, amends).
const rowOf = (page: Page, id: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: `Select #${id}`, exact: true }) });

test("filter and select", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("heading", { name: "The Birthday Party" })).toBeVisible();
  const awaiting = page.getByRole("button", { name: /^Awaiting decision \d+$/ });
  await awaiting.click();
  await expect(awaiting).toHaveAttribute("aria-pressed", "true");
  const row = page.locator("li", { has: page.locator('a.title[href="#/birthday-party/p/4.2"]') });
  await expect(row).toBeVisible();
  await row.getByRole("checkbox", { name: "Select #4.2" }).check();
  await expect(page.getByRole("link", { name: "Read in context" })).toBeVisible();
});

// A proposal that is behind its base must say so in the list: a conflict is not "no changes" (SPEC.md §5, §8).
test("list rows show behind results and never call a conflict 'no changes'", async ({ page }) => {
  await patch(page, (json) => {
    const byId = (id: string) => json.sets[0].proposals.find((x: { id: string }) => x.id === id);
    Object.assign(byId("4.2"), { edits: {}, behind: { onto: "adopted", result: "conflict" } });
    Object.assign(byId("6"), { edits: {}, behind: { onto: "adopted", result: "empty" } });
    Object.assign(byId("7"), { behind: { onto: "adopted", result: "rebased" } });
  });
  await page.goto("/#/birthday-party");
  const row = (id: string) => page.locator("li", { has: page.locator(`a.title[href="#/birthday-party/p/${id}"]`) }).first();
  await expect(row("4.2")).toContainText("No longer fits"); // was "Conflicts with newer current main"
  await expect(row("4.2")).not.toContainText(/no changes/i);
  await expect(row("6")).not.toContainText(/no changes/i);
  await expect(row("7")).toContainText("Earlier text"); // was "Shown rebased onto current main"
  await expect(row("7")).toContainText(/Art\.\s+VII\s+§5(?!\.| Meetings)/); // its changes are still listed
  await expect(row("4.0")).not.toContainText("main"); // an ordinary row stays quiet
  await expect(row("4.2").locator(".chip.is-warn", { hasText: "No longer fits" })).toHaveCount(1);
  await expect(row("7").locator(".chip.is-warn")).toHaveCount(0); // it can be updated, so it is no warning
  await expect(row("6").locator(".chip.is-warn")).toHaveCount(0); // already in main needs no attention
  await expect(row("6").locator(".chip", { hasText: "Already in the adopted text" })).toHaveCount(1);
  await expect(row("6").locator(".chip", { hasText: "Already in the adopted text" })).not.toHaveAttribute("title");
});

// Going straight from one set to another reuses the screen, so nothing may be computed once from `set`.
test("switching sets in place shows the other set's data", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/lp-national";
  });
  await expect(page.locator('a.title[href="#/lp-national/p/4"]')).toBeVisible();
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toHaveCount(0);
  // The checkbox state must belong to the new set: selecting there builds a link for that set.
  await page
    .locator("li", { has: page.locator('a.title[href="#/lp-national/p/4"]') })
    .getByRole("checkbox")
    .check();
  await expect(page.getByRole("link", { name: "Read in context" })).toHaveAttribute("href", /lp-national\/combine/);
});

test("switching sets in place on a proposal page shows the other set's proposal", async ({ page }) => {
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Executive Committee seats");
  await page.evaluate(() => {
    window.location.hash = "#/lp-national/p/1";
  });
  await expect(page.getByRole("heading", { level: 1 })).not.toContainText("Executive Committee seats");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("switching sets in place on the combine and text screens shows the other set", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=4.2");
  await expect(page.getByText(/#4\.2/).first()).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/lp-national/combine?sel=4";
  });
  await expect(page.getByText(/#4(?![.\w])/).first()).toBeVisible();
  await expect(page.getByText(/#4\.2/)).toHaveCount(0);
  await page.evaluate(() => {
    window.location.hash = "#/birthday-party/text";
  });
  await expect(page.getByText(/Executive Committee/).first()).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/lp-national/text";
  });
  await expect(page.getByText(/Executive Committee/)).toHaveCount(0);
  await expect(page.getByText(/Article 15|ARTICLE 15/).first()).toBeVisible();
});

test("chips filter, count and clear", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const all = page.getByRole("button", { name: "All 18", exact: true });
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".head > h1 + .meta")).toHaveText(/^18 proposals/);
  await expect(page.getByRole("button", { name: /^Discussing/ })).toHaveCount(0);
  const awaiting = page.getByRole("button", { name: "Awaiting decision 18", exact: true });
  await expect(awaiting).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("zzzz no such proposal");
  await expect(page.getByText("No proposals match these filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("searchbox", { name: "Find a proposal" })).toBeFocused();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toBeVisible();
  // Clicking the active status chip again returns to All.
  await awaiting.click();
  await awaiting.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
});

test("the search box selects its text on the first click only, and its clear control still clears", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const search = page.getByRole("searchbox", { name: "Find a proposal" });
  const selected = () => search.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0));
  await search.fill("waiting period");
  await page.getByRole("heading", { level: 1 }).click(); // out of the box
  // First click: everything is selected, and the mouseup that ends the click does not drop it.
  await search.click();
  expect(await selected()).toBe("waiting period");
  // A later click on the focused box places the caret instead.
  await search.click({ position: { x: 20, y: 10 } });
  expect(await selected()).toBe("");
  // A double-click selects one word.
  await search.dblclick({ position: { x: 20, y: 10 } });
  expect(await selected()).toBe("waiting");
  // The browser's own clear control, pressed while the box is not focused, still empties it.
  await page.getByRole("heading", { level: 1 }).click();
  const box = (await search.boundingBox())!;
  await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2); // the clear control sits about 20px in from the right edge
  await page.mouse.click(box.x + box.width - 20, box.y + box.height / 2);
  await expect(search).toHaveValue("");
});

test("withdrawn rows are listed only under Withdrawn and cannot be selected", async ({ page }) => {
  await patchBirthdayParty(page, (set) => {
    Object.assign(
      set.proposals.find((p) => p.id === "9")!,
      { state: "withdrawn" },
    );
  });
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("button", { name: "All 17", exact: true })).toBeVisible();
  await expect(page.locator('a.title[href="#/birthday-party/p/9"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Withdrawn 1", exact: true }).click();
  await expect(page.locator('a.title[href="#/birthday-party/p/9"]')).toBeVisible();
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toHaveCount(0);
  const gone = page.getByRole("listitem").filter({ has: page.locator('a.title[href="#/birthday-party/p/9"]') });
  await expect(gone.getByRole("checkbox")).toHaveCount(0);
  await expect(gone.locator(".chip", { hasText: "Withdrawn" })).toHaveCount(1);
});

test("search finds by title, id and proposer", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const search = page.getByRole("searchbox", { name: "Find a proposal" });
  await search.fill("Rowan");
  await expect(page.locator('a.title[href="#/birthday-party/p/8"]')).toBeVisible();
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toHaveCount(0);
  await search.fill("#4.2");
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toBeVisible();
  await expect(page.locator('a.title[href="#/birthday-party/p/4.0"]')).toHaveCount(0);
  await search.fill("  WAITING PERIOD ");
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toBeVisible();
  await expect(page.locator('a.title[href="#/birthday-party/p/5"]')).toBeVisible();
  await expect(page.locator('a.title[href="#/birthday-party/p/2"]')).toHaveCount(0);
  await search.fill("zzzz");
  await expect(page.getByRole("button", { name: "Clear filters" })).toBeVisible();
});

test("article filter shows one group; group heads are headings with counts", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2, name: /^Article VII · Executive Committee/ })).toBeVisible();
  const filter = page.getByRole("button", { name: /^Filter by article/ });
  await expect(filter).toContainText("All articles");
  await filter.press("Enter");
  const picker = page.getByRole("dialog", { name: "Filter by article" });
  const search = picker.getByRole("searchbox", { name: "Find an article" });
  await expect(search).toBeFocused();
  await search.fill("xii elections");
  await search.press("ArrowDown");
  await expect(picker.getByRole("button", { name: "Article XII · Elections" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(filter).toBeFocused();
  await expect(filter).toContainText("Article XII · Elections");
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2, name: /^Article XII · Elections\s*2$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nominees must be registered members, with a waiting period" })).toBeVisible();
  await expect(
    page.getByRole("link", {
      name: "Nominate a sustaining member who is not registered with the Party only when no registered member runs",
    }),
  ).toBeVisible();
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toHaveCount(0);
  const proposals = page.getByRole("searchbox", { name: "Find a proposal" });
  await proposals.fill("waiting period");
  await filter.press("Enter");
  await expect(picker.getByRole("button", { name: "Article XII · Elections" })).toBeInViewport();
  await picker.getByRole("button", { name: "All articles" }).press("Enter");
  await expect(filter).toBeFocused();
  await expect(proposals).toHaveValue("waiting period");
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toBeVisible();
});

// #4 and #8 reach Rule 8 and Article 15 in two documents; each is found under both, and listed once.
for (const article of ["Article 15 · Alternative Voting Procedures", "Rule 8 · Election of Officers and National Committee"]) {
  test(`filtering by ${article} finds every proposal that touches it`, async ({ page }) => {
    await page.goto("/#/lp-national");
    await page.getByRole("button", { name: /^Filter by article/ }).click();
    await page
      .getByRole("dialog", { name: "Filter by article" })
      .getByRole("button", { name: new RegExp(`${article}\\s*\\d+ proposals?$`) })
      .click();
    for (const id of ["4", "8"]) await expect(rowOf(page, id)).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 2 })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 2 })).toContainText(article);
  });
}

test("the article filter lists every article in document order with counts, and says so when nothing is proposed", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: /^Filter by article/ }).click();
  const picker = page.getByRole("dialog", { name: "Filter by article" });
  await expect(picker.getByRole("button", { name: /^Article I · Name\s*0 proposals$/ })).toBeVisible();
  await expect(picker.getByRole("button", { name: /^Article VII · Executive Committee\s*5 proposals$/ })).toBeVisible();
  const order = await picker.getByRole("button").allInnerTexts();
  const at = (head: string) => order.findIndex((n) => n.startsWith(head));
  expect(at("Article I ·")).toBeLessThan(at("Article II ·"));
  expect(at("Article VII ·")).toBeLessThan(at("Article X ·"));
  expect(at("Article X ·")).toBeLessThan(at("Article XI ·"));
  await picker.getByRole("button", { name: /^Article I · Name/ }).click();
  await expect(page.getByText("Nothing is proposed for Article I.")).toBeVisible();
  // The header follows the article choice.
  await page.getByRole("button", { name: /^Filter by article/ }).click();
  await picker.getByRole("button", { name: /^Article XII · Elections/ }).click();
  await expect(page.locator(".head > h1 + .meta")).toHaveText(/^2 proposals\b/);
});

// The header counts what is listed, and an undecided amendment has a chip of its own.
test("the header count follows the active filter, amendments included", async ({ page }) => {
  await patchBirthdayParty(page, (set) => {
    Object.assign(
      set.proposals.find((p) => p.id === "4.2")!,
      { parentId: "4.0", status: "pending" },
    );
  });
  await page.goto("/#/birthday-party");
  const count = page.locator(".head > h1 + .meta");
  await expect(count).toHaveText(/^17 proposals\s+·\s+1 amendment\b/);
  // The amendment's starting status gets no chip of its own, and an empty Withdrawn gets none: Awaiting decision counts it.
  await expect(page.getByRole("button", { name: /^Pending/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Withdrawn/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Awaiting decision 18", exact: true }).click();
  await expect(count).toHaveText(/^17 proposals\s+·\s+1 amendment\b/);
  await expect(count).toContainText("18 in all, amendments counted");
  await expect(rowOf(page, "4.2")).toBeVisible();
  // A number typed in full finds that proposal and its amendments, and says what the count is of.
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("searchbox", { name: "Find a proposal" })).toBeFocused();
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("4.0");
  await expect(rowOf(page, "4.0")).toBeVisible();
  await expect(rowOf(page, "4.2")).toBeVisible();
  await expect(page.locator("a.title")).toHaveCount(2);
  await expect(page.getByText(/Showing 2 of 18\s+proposals and amendments/)).toBeVisible();
});

test("the reader's views: Mine, Next meeting, Decided by date and Updated, each a chip only while it has something", async ({ page }) => {
  await signIn(page, { name: "Imogen Vale", roles: { "birthday-party": "member" } });
  let moved = false;
  await patchBirthdayParty(page, (set) => {
    const p = (id: string) => set.proposals.find((x) => x.id === id)!;
    Object.assign(p("4.2"), { locked: true }); // under consideration
    p("5").stateHistory.push({ event: "held-over", by: "E2E Chair", date: "2026-12-03", to: "2099-01-14", note: "Numbers to come" });
    for (const [id, date] of [
      ["2", "2026-11-19"],
      ["3", "2026-12-03"],
      ["7", "2026-12-03"],
      ["3a", "2026-11-19"], // an amendment to #3, decided at the earlier meeting
    ] as const)
      Object.assign(p(id), { locked: true, status: "recommended", statusHistory: [{ id: `9${id}`, status: "recommended", date }] });
    p("3a").parentId = "3";
    if (moved) p("6").revision += 1;
  });
  await page.goto("/#/birthday-party");
  const chip = (name: string) => page.getByRole("button", { name, exact: true });
  const heads = page.locator("h2.group-head");
  await expect(chip("Mine 4")).toBeVisible();
  await expect(chip("Updated 0")).toHaveCount(0);

  // Mine: what Imogen filed (1b, 4.4, 6, 3a) and nothing else.
  await chip("Mine 4").click();
  await expect(page.locator("a.title")).toHaveCount(4);
  await expect(rowOf(page, "4.4")).toBeVisible();

  const search = page.getByRole("searchbox", { name: "Find a proposal" });
  await search.fill("#5");
  await page.getByRole("button", { name: /Search all proposals/ }).click();
  await expect(page.locator("a.title")).toHaveCount(1);
  await expect(rowOf(page, "5")).toBeVisible();
  // A click on the box selects what is in it, so typing replaces the old search instead of being appended to it.
  await search.click();
  await page.keyboard.type("4.2");
  await expect(search).toHaveValue("4.2");
  await search.clear();
  await page.getByRole("button", { name: /^Next meeting \d+$/ }).click();
  await expect(rowOf(page, "4.2")).toBeVisible();
  await expect(rowOf(page, "5")).toContainText("Held over until");
  await expect(heads).toHaveText([/^Next meeting/, /^Held over to a later day\s*1$/]);
  await expect(rowOf(page, "2")).toHaveCount(0);

  // Decided reads by meeting, newest first; an amendment sits under its own decision's date, not its proposal's.
  await chip("Decided 4").click();
  await expect(heads).toHaveCount(2);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  // A person with a role copies the day for the minutes, with what was held over that day; no short list beside it.
  await expect(page.getByRole("button", { name: "Copy short list" })).toHaveCount(0);
  await page.getByRole("button", { name: "Copy for the minutes" }).first().click();
  await expect(page.locator(".toast")).toHaveText("Copied for the minutes, 3 Dec 2026.");
  const minutes = await page.evaluate(() => navigator.clipboard.readText());
  expect(minutes.split("\n")[0]).toBe("For the minutes, 3 Dec 2026");
  expect(minutes).toMatch(/^#3 .+: Recommended$/m);
  expect(minutes).toMatch(/^#7 .+: Recommended$/m);
  expect(minutes).toMatch(/^#5 .+: held over until 14 Jan 2099 \(Numbers to come\)$/m);
  // A narrowed list copies its rows only, so that no part of a day passes for the whole of it.
  await search.fill("#3");
  await expect(page.getByRole("button", { name: "Copy for the minutes" })).toHaveCount(0);
  await page.getByRole("button", { name: "Copy short list" }).first().click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("#3 ");
  await search.clear();
  await expect(heads.nth(0)).toContainText(/Decided .*3\s+Dec.*\s+2026.*2$/s);
  await expect(heads.nth(1)).toContainText(/Decided .*19\s+Nov.*\s+2026.*2$/s);
  await expect(page.locator(".head > h1 + .meta")).toContainText("Decided only");

  // Updated: a proposal this browser opened, changed since.
  await page.goto("/#/birthday-party/p/6");
  await expect(page.getByRole("heading", { name: "Nominees must attend their nominating convention" })).toBeVisible();
  moved = true;
  await page.goto("/#/birthday-party");
  await page.reload();
  await chip("Updated 1").click();
  await expect(page.locator("a.title")).toHaveCount(1);
  await expect(rowOf(page, "6")).toBeVisible();
});

test("nav Combined count follows the selection made on the list", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const combined = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Combined/ });
  await expect(combined).toHaveText(/^\s*Combined\s*$/);
  const box = page.getByRole("checkbox", { name: "Select #4.2" });
  await box.check();
  await expect(combined).toHaveText(/Combined\s*1/);
  await box.uncheck();
  await expect(combined).toHaveText(/^\s*Combined\s*$/);
});

test("the nav's Combined count leaves out a remembered id that is no longer an open proposal", async ({ page }) => {
  await page.goto("/#/birthday-party?sel=4.2,gone-from-this-term");
  const combined = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Combined/ });
  await expect(combined).toHaveText(/Combined\s*1\s*$/);
});

test("tray: appears on selection, syncs the URL, survives reload, clears", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const tray = page.getByRole("region", { name: "Selection" });
  await expect(page.getByRole("checkbox", { name: "Select #4.2" })).toBeVisible();
  await expect(tray).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Select #4.2" }).check();
  await expect(tray).toContainText("1 selected");
  await expect(tray.getByRole("link", { name: "Read in context" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select #2", exact: true }).check();
  await expect(tray).toContainText("2 selected · #2 #4.2"); // set order, not click order
  await expect(tray.getByRole("link", { name: "Combine 2 proposals" })).toHaveAttribute("href", /combine\?sel=2,4\.2/);
  expect(page.url()).toContain("?sel=2,4.2");
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Select #4.2" })).toBeChecked();
  await expect(tray).toContainText("2 selected");
  await tray.getByRole("button", { name: "Clear" }).click();
  await expect(tray).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Select #4.2" })).not.toBeChecked();
  expect(page.url()).not.toContain("sel=");
});

test("selection survives a filter", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await page.getByRole("checkbox", { name: "Select #4.2" }).check();
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("Rowan");
  await expect(page.locator('a.title[href="#/birthday-party/p/4.2"]')).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Selection" })).toContainText("1 selected (1 not in this list) · #4.2");
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("");
  await expect(page.getByRole("checkbox", { name: "Select #4.2" })).toBeChecked();
});

test("Select recommended selects the in-package proposals", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await patchBirthdayParty(page, (set) => {
    set.proposals.find((p) => p.id === "1")!.status = "recommended";
  });
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "Select recommended" }).click();
  await expect(page.getByRole("region", { name: "Selection" })).toContainText("1 selected · #1");
  await expect(page.getByRole("checkbox", { name: "Select #1", exact: true })).toBeChecked();
});

test("a row checkbox works from the keyboard", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const box = page.getByRole("checkbox", { name: "Select #2", exact: true });
  await box.focus();
  await page.keyboard.press("Space");
  await expect(box).toBeChecked();
});

test("row meta: location, proposer, relations, exceptional procedure only", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party");
  await expect(rowOf(page, "8")).toContainText("Rowan Tull");
  await expect(rowOf(page, "8").locator(".chip.is-warn", { hasText: "Exceptional procedure" })).toHaveCount(1);
  await expect(rowOf(page, "1c").locator(".chip.is-warn", { hasText: "Delayed effect" })).toHaveCount(1);
  await expect(rowOf(page, "4.0")).not.toContainText("procedure"); // ordinary is not drawn
  await expect(rowOf(page, "4.0")).toContainText("competing version of #4.1");
  await expect(rowOf(page, "4.0").getByRole("link", { name: "#4.1" })).toHaveAttribute("href", "#/birthday-party/p/4.1");
  await expect(rowOf(page, "7")).toContainText(/Art\.\s+VII\s+§5(?!\.| Meetings)/);
});

test("blanks and comments are indicators, as words on phones", async ({ page }) => {
  await patchBirthdayParty(page, (set) => {
    const p = set.proposals.find((x) => x.id === "4.1")!;
    p.comments = [1, 2].map(() => ({ by: p.author, createdAt: p.updatedAt, body: "x" }));
  });
  await page.goto("/#/birthday-party");
  const row = rowOf(page, "4.1");
  await expect(row.getByText("1 blank", { exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(row).toContainText("2 comments");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row.getByRole("link", { name: "2 comments" })).toBeVisible();
  await expect(row.getByText("1 blank", { exact: true }).filter({ visible: true })).toHaveCount(1);
});

test("an amendment shows nested, and promoted when its parent is filtered out", async ({ page }) => {
  await patchBirthdayParty(page, (set) => {
    set.proposals.find((p) => p.id === "4.2")!.parentId = "4.0";
  });
  await page.goto("/#/birthday-party");
  await expect(page.locator("li.is-child")).toHaveCount(1);
  await expect(rowOf(page, "4.2")).toHaveClass(/is-child/);
  await expect(rowOf(page, "4.2")).toContainText("amends #4.0");
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("waiting period for voting");
  await expect(rowOf(page, "4.2")).toBeVisible(); // 4.0 does not match "waiting period for voting"
  await expect(page.locator("li.is-child")).toHaveCount(0);
});

test("an empty set shows its empty state", async ({ page }) => {
  await patchBirthdayParty(page, (set) => {
    set.proposals = [];
  });
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("heading", { name: "The Birthday Party" })).toBeVisible();
  await expect(page.getByText("Nothing has been proposed yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
});

// The route owns the selection (SPEC §8): a link restores it, an empty link clears it, history steps through it.
test("a shared link restores rows and the badge; an empty link then clears them", async ({ page }) => {
  const combined = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Combined/ });
  await page.goto("/#/birthday-party?sel=2,4.2");
  await expect(page.getByRole("checkbox", { name: "Select #4.2" })).toBeChecked();
  await expect(combined).toHaveText(/Combined\s*2/);
  await page.evaluate(() => {
    window.location.hash = "#/birthday-party";
  });
  await expect(page.getByRole("checkbox", { name: "Select #4.2" })).not.toBeChecked();
  await expect(page.getByRole("region", { name: "Selection" })).toHaveCount(0);
  await expect(combined).toHaveText(/^\s*Combined\s*$/);
});

test("Back and Forward restore each entry's own selection, including empty", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await page.evaluate(() => {
    window.location.hash = "#/birthday-party/combine?sel=4.2";
  });
  await page.evaluate(() => {
    window.location.hash = "#/birthday-party?sel=2";
  });
  await expect(page.getByRole("checkbox", { name: "Select #2", exact: true })).toBeChecked();
  await page.goBack();
  await expect(page).toHaveURL(/combine\?sel=4\.2/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "The Birthday Party" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Selection" })).toHaveCount(0);
  await page.goForward();
  await page.goForward();
  await expect(page.getByRole("checkbox", { name: "Select #2", exact: true })).toBeChecked();
});

test("two rulesets keep separate selections for the same proposal id", async ({ page }) => {
  await page.goto("/#/birthday-party?sel=2");
  await expect(page.getByRole("checkbox", { name: "Select #2", exact: true })).toBeChecked();
  await page.evaluate(() => {
    window.location.hash = "#/lp-national?sel=4";
  });
  await expect(page.getByRole("checkbox", { name: "Select #4", exact: true })).toBeChecked();
  await page.evaluate(() => {
    window.location.hash = "#/lp-national";
  });
  await expect(page.getByRole("checkbox", { name: "Select #4", exact: true })).not.toBeChecked();
  await page.evaluate(() => {
    window.location.hash = "#/birthday-party";
  });
  await expect(page.getByRole("checkbox", { name: "Select #2", exact: true })).not.toBeChecked();
});

test("the #id chip links to the proposal", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await rowOf(page, "4.2").getByRole("link", { name: "#4.2", exact: true }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/4\.2$/);
});

test("Select recommended is disabled, with its reason, when no open proposal is in a package status", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await patchBirthdayParty(page, (set) => {
    for (const p of set.proposals) p.status = "discussing";
  });
  await page.goto("/#/birthday-party");
  const btn = page.getByRole("button", { name: /^Select recommended/ });
  await expect(btn).toBeDisabled();
  await expect(btn).toHaveAttribute("title", "No open recommended proposal can be selected.");
  await expect(btn).toContainText("No open recommended proposal can be selected.");
});

// Two proposals that replace the same line hard-conflict; every other proposal is made inert so the counts are exact.
async function conflictingTwoThree(page: Page) {
  await patchBirthdayParty(page, (set) => {
    for (const p of set.proposals) p.edits = {};
    set.proposals.find((p) => p.id === "2")!.edits = { bylaws: [[1, 2, ["Two."]]] };
    set.proposals.find((p) => p.id === "3")!.edits = { bylaws: [[1, 2, ["Three."]]] };
  });
}

test("Proposals says how many conflicts a row has", async ({ page }) => {
  await conflictingTwoThree(page);
  await page.goto("/#/birthday-party");
  // One clash names the other, as a link to it.
  await expect(rowOf(page, "2").locator(".marks")).toContainText("conflicts with #3");
  await expect(rowOf(page, "2").locator(".marks").getByRole("link", { name: "#3" })).toHaveAttribute("href", "#/birthday-party/p/3");
  await expect(rowOf(page, "1")).not.toContainText("conflict");
  // The summary counts the proposals in conflict (two here), not the pairs.
  await expect(page.locator(".head > h1 + .meta")).toContainText("2 in conflict");
});

test("a row that conflicts with the selection says so", async ({ page }) => {
  await conflictingTwoThree(page);
  await page.goto("/#/birthday-party");
  await page.getByRole("checkbox", { name: "Select #2", exact: true }).check();
  await expect(rowOf(page, "3")).toContainText("conflicts with your selection");
  await expect(rowOf(page, "2")).not.toContainText("conflicts with your selection");
});

/** The report order lists the package only, and the fixture has no recommended proposal: recommend #1, #2 and #3 (and set the stored order). */
const withPackage = (page: Page, reportOrder?: string[]) =>
  patchBirthdayParty(page, (set) => {
    for (const p of set.proposals) if (["1", "2", "3"].includes(p.id)) p.status = "recommended";
    if (reportOrder) Object.assign(set, { config: { ...(set as any).config, report_order: reportOrder } });
  });

test("Not yet taken up lists open proposals with suggested wording nobody has taken up, for people with a role", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  // #1 has a suggestion awaiting pickup, #1a one already taken up, and #1b one awaiting pickup but locked (pickup is refused then).
  await patchBirthdayParty(page, (set) => {
    set.proposals.find((p) => p.id === "1b")!["locked"] = true;
  });
  await page.route("**/api/passage-ideas/activity?*", (route) =>
    route.fulfill({
      json: {
        items: [
          { number: 1, suggestionId: "s1", open: true },
          { number: 2, suggestionId: "s2", open: false },
          { number: 3, suggestionId: "s3", open: true },
        ],
        ownComments: [],
      },
    }),
  );
  await page.goto("/#/birthday-party");
  const chip = page.getByRole("button", { name: /^Not yet taken up \d+$/ });
  await expect(chip).toHaveText("Not yet taken up 1");
  await chip.click();
  await expect(rowOf(page, "1")).toBeVisible();
  await expect(rowOf(page, "1a")).toHaveCount(0);
  await expect(rowOf(page, "1b")).toHaveCount(0);
  // A reader with no role never sees the filter.
  await signIn(page, { roles: {} });
  await page.reload();
  await expect(page.getByRole("button", { name: "All", exact: false }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Not yet taken up/ })).toHaveCount(0);
});

test.describe("Set report order", () => {
  test("the chair sets the report order, and what is not in the package keeps its stored place", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "chair" } });
    // #5 is not recommended: it is not listed on the sheet, but the save must not drop it from the stored order.
    await withPackage(page, ["3", "2", "5"]);
    const sent = await mockWrites(page);
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: "Set report order" }).click();
    const items = page.getByRole("dialog").getByRole("listitem");
    const first = (await items.nth(0).locator(".title").textContent())!;
    await items
      .nth(0)
      .getByRole("button", { name: /^Move #.* down$/ })
      .click();
    await expect(items.nth(1).locator(".title")).toHaveText(first);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Report order saved.")).toBeVisible();
    const post = sent.find((s) => s.path === "/api/report-order")!;
    expect(post.body["set"]).toBe("birthday-party");
    expect(post.body["expected"]).toEqual(["3", "2", "5"]);
    expect(post.body["order"]).toEqual(["2", "3", "1", "5"]);
  });

  test("the ranking button and the line saying why it is off do not touch", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "chair" } });
    await withPackage(page);
    await page.route("**/api/rankings*", (route) => route.fulfill({ json: { rankings: [] } }));
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: "Set report order" }).click();
    const sheet = page.getByRole("dialog");
    const button = sheet.getByRole("button", { name: "Sort by committee ranking" });
    const why = sheet.getByText("No member has ranked the package yet.");
    await expect(why).toBeVisible();
    // Both ride the sheet's opening, so measure them in one frame.
    const space = await why.evaluate((p) => p.getBoundingClientRect().top - p.previousElementSibling!.getBoundingClientRect().bottom);
    await expect(button).toBeDisabled();
    expect(space).toBeGreaterThanOrEqual(8);
  });

  test("a row can be dragged to a new place", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "chair" } });
    await withPackage(page);
    const sent = await mockWrites(page);
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: "Set report order" }).click();
    const items = page.getByRole("dialog").getByRole("listitem");
    await expect(items).toHaveCount(3);
    await items.nth(2).dragTo(items.nth(0));
    await expect(items.nth(0)).toContainText("#3");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Report order saved.")).toBeVisible();
    expect(sent.find((s) => s.path === "/api/report-order")!.body["order"]).toEqual(["3", "1", "2"]);
  });

  test("the save names the order as it stood when the sheet opened", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "chair" } });
    await withPackage(page, ["3", "2"]);
    const sent = await mockWrites(page);
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: "Set report order" }).click();
    await expect(page.getByRole("dialog").getByRole("listitem").first()).toContainText("#3");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Report order saved.")).toBeVisible();
    expect(sent.find((s) => s.path === "/api/report-order")!.body["expected"]).toEqual(["3", "2"]);
  });

  test("a member does not see it, an admin who is not chair does", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "member" } });
    await page.goto("/#/birthday-party");
    await expect(page.getByRole("searchbox", { name: "Find a proposal" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Set report order" })).toHaveCount(0);
    await signIn(page, { admin: true, roles: { "birthday-party": "member" } });
    await withPackage(page);
    await page.reload();
    await expect(page.getByRole("button", { name: "Set report order" })).toBeVisible();
  });

  test("an uncertain ranking save checks the private record", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "member" } });
    await withPackage(page);
    let reads = 0;
    await page.route("**/api/rankings*", (route) => {
      if (route.request().method() === "POST") return route.abort();
      reads++;
      return route.fulfill({ json: { rankings: [], mine: null } });
    });
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: "Committee ranking" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/Close this sheet and choose/)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Check the record" }).click();
    await expect.poll(() => reads).toBe(2);
  });
  test("the committee grid reads the live package: a ranked item that left it has no row and the ranks close up", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "member" } });
    await withPackage(page);
    // #9 is no longer in the package; #2 is left out, so it scores last.
    await page.route("**/api/rankings*", (route) =>
      route.fulfill({ json: { rankings: [{ name: "Alex", order: ["9", "3", "1"], out: ["2"] }], mine: null } }),
    );
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: "Committee ranking" }).click();
    const rows = page.getByRole("dialog").locator("tbody tr");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0).locator("td").first()).toHaveText("1");
    await expect(rows.nth(1).locator("td").first()).toHaveText("2");
    await expect(rows.nth(2).locator("td").first()).toHaveText("–");
    await expect(rows.nth(2).locator("td").last()).toHaveText("1");
  });
  test("a refused save keeps the order and says why", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "chair" } });
    await withPackage(page);
    await mockWrites(page, [{ path: "/api/report-order", status: 409, json: { error: "conflict" } }]);
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: "Set report order" }).click();
    const items = page.getByRole("dialog").getByRole("listitem");
    const first = (await items.nth(0).locator(".title").textContent())!;
    await items.nth(0).getByRole("button", { name: /down$/ }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Another change landed first");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(items.nth(1).locator(".title")).toHaveText(first);
  });
});

test.describe("Set meeting order", () => {
  const toNext = async (page: Page, agenda?: string[]) => {
    await patch(page, (json) => {
      const set = birthdayParty(json);
      set.proposals = set.proposals.filter((p: any) => ["1", "1a", "2", "3"].includes(p.id));
      Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1 });
      if (agenda) set.config.agenda_order = agenda;
    });
    await page.goto("/#/birthday-party");
    await page.getByRole("button", { name: /^Next meeting/ }).click();
  };
  const sheet = (page: Page) => page.getByRole("dialog", { name: "Meeting order" });
  const rows = (page: Page) => sheet(page).getByRole("listitem");

  test("the chair puts what is still to decide in order, amendments with what they amend", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "chair" } });
    const sent = await mockWrites(page);
    await toNext(page);
    await page.getByRole("button", { name: "Set meeting order" }).click();
    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).first()).toContainText("after #1a");
    await sheet(page).getByRole("button", { name: "Move #1 down" }).click();
    await expect(rows(page).nth(1)).toContainText("#1");
    await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Meeting order saved.")).toBeVisible();
    expect(sent.find((s) => s.path === "/api/meeting-order")!.body).toEqual({
      set: "birthday-party",
      expected: null,
      order: ["2", "1", "3"],
    });
  });

  test("the list follows the saved order, and Document order takes it back", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "chair" } });
    const sent = await mockWrites(page);
    await toNext(page, ["3", "1"]);
    await expect(page.locator(".rows .id")).toHaveText(["#3", "#1a", "#1", "#2"]);
    await page.getByRole("button", { name: "Set meeting order" }).click();
    await sheet(page).getByRole("button", { name: "Document order" }).click();
    await expect(rows(page).first()).toContainText("#1");
    await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Meeting order saved.")).toBeVisible();
    expect(sent.find((s) => s.path === "/api/meeting-order")!.body).toMatchObject({ expected: ["3", "1"], order: [] });
  });

  test("an order saved in another tab is not overwritten: the sheet stays and says why", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "chair" } });
    await mockWrites(page, [{ path: "/api/meeting-order", status: 409, json: { error: "conflict" } }]);
    await toNext(page);
    await page.getByRole("button", { name: "Set meeting order" }).click();
    await sheet(page).getByRole("button", { name: "Move #1 down" }).click();
    await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(sheet(page).getByRole("alert")).toContainText("Another change landed first");
    await expect(rows(page).first()).toContainText("#2");
  });

  test("a member sees the order and not the button", async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": "member" } });
    await toNext(page, ["3"]);
    await expect(page.getByRole("button", { name: "Copy list" })).toBeVisible();
    await expect(page.locator(".rows .id").first()).toHaveText("#3");
    await expect(page.getByRole("button", { name: "Set meeting order" })).toHaveCount(0);
  });
});

test("after an uncertain ranking save, closing the sheet asks nothing", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await withPackage(page);
  await page.route("**/api/rankings*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fulfill({ json: { rankings: [], mine: null } }),
  );
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "Committee ranking" }).click();
  const sheet = page.getByRole("dialog", { name: "Committee ranking" });
  await sheet.getByRole("button", { name: "Move #1 down" }).click();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet.getByRole("alert")).toContainText("Check the record");
  let asked = false;
  page.once("dialog", (d) => {
    asked = true;
    void d.dismiss();
  });
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  expect(asked).toBe(false);
});

test("another account does not see the list search left before", async ({ page }) => {
  const roles = { "birthday-party": "member" };
  await signIn(page, { name: "Ann Able", email: "ann@example.org", roles });
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("button", { name: /Signed in as Ann Able/ })).toBeVisible();
  const rows = page.locator('[id^="proposal-row-"]');
  const box = page.getByRole("searchbox", { name: "Find a proposal" });
  const word = (await rows.first().innerText()).trim().split(/\s+/)[0]!;
  await box.fill(word);
  await rows.first().click();
  await signIn(page, { name: "Bea Bell", email: "bea@example.org", roles });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("button", { name: /Signed in as Bea Bell/ })).toBeVisible();
  await page.goBack();
  await expect(box).toHaveValue("");
});

test("an admin can update a behind proposal hidden by the list filter", async ({ page }) => {
  await signIn(page, { admin: true, roles: {} });
  const sent = await mockWrites(page);
  await patchBirthdayParty(page, (set) => {
    const p = set.proposals.find((p) => p.id === "2")!;
    p.behind = sent.length === 0 ? { onto: "adopted", result: "rebased" } : undefined;
  });
  await page.goto("/#/birthday-party");
  await page.getByRole("searchbox", { name: "Find a proposal" }).fill("unmatched search");
  await expect(page.getByText("No proposals match these filters.")).toBeVisible();
  await page.getByRole("button", { name: /^Update all \d+ proposals? on an earlier text$/ }).click();
  await expect(page.getByRole("listitem").filter({ hasText: /#2.*Updated/ })).toBeVisible();
  expect(sent.map(({ path }) => path)).toEqual(["/api/proposal/5/rebase"]);
});

// After a new term (SPEC §11): the list shows the current cycle; an earlier one is chosen to read its closed proposals.
test("the cycle picker shows the current cycle and, when chosen, an earlier one's closed proposals", async ({ page }) => {
  await patch(page, (json) => {
    const set = json.sets.find((s: { id: string }) => s.id === "birthday-party");
    set.config.cycle = "2029";
    for (const p of set.proposals)
      Object.assign(p, { state: "closed", stateHistory: [{ event: "cycle-closed", by: "Ruth Root", date: "2029-01-05" }] });
    set.proposals.push({
      ...set.proposals[0],
      id: "Z",
      number: 19,
      cycle: "2029",
      state: "open",
      stateHistory: [],
      origin: "Carried forward from #1 (1), 2027",
    });
  });
  await page.goto("/#/birthday-party");
  const cycle = page.getByLabel("Cycle", { exact: true });
  await expect(cycle).toHaveValue("2029");
  await expect(rowOf(page, "Z")).toBeVisible();
  await expect(rowOf(page, "1")).toHaveCount(0);
  await expect(page.locator(".head > h1 + .meta")).toHaveText(/^1 proposal\b/);
  await cycle.selectOption("2027");
  await expect(rowOf(page, "Z")).toHaveCount(0);
  // A closed row has no tick box, so it is found by its title link.
  const closed = page.getByRole("listitem").filter({ has: page.locator('a.title[href="#/birthday-party/p/1"]') });
  await expect(closed).toContainText("closed with the cycle");
  await expect(closed.getByRole("checkbox")).toHaveCount(0);
  await expect(page.locator(".head > h1 + .meta")).toHaveText(/^18 proposals\b/);
});

test("the procedure badge and Select recommended are the chair's: a member sees neither", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party");
  await expect(rowOf(page, "8")).toContainText("Rowan Tull");
  await expect(rowOf(page, "8").locator(".chip.is-warn", { hasText: "Exceptional procedure" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Select recommended/ })).toHaveCount(0);
});

test("an admin who is not the chair sees the procedure badge and Select recommended", async ({ page }) => {
  await signIn(page, { admin: true, roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party");
  await expect(rowOf(page, "8").locator(".chip.is-warn", { hasText: "Exceptional procedure" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Select recommended/ })).toBeVisible();
});

test("Print puts the filtered list on paper with each author and redline", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "Print" }).waitFor();
  await page.emulateMedia({ media: "print" });
  const paper = page.locator("section.print-only").first();
  await expect(paper.locator("article").first().locator("h3")).toBeVisible();
  await expect(paper.locator("article").first().locator("ins, del").first()).toBeVisible();
  await expect(page.locator("section.print-only").getByRole("heading", { name: "Justification" }).first()).toBeVisible();
  // The reasons themselves, not only their heading, and the date the packet was printed (#145).
  await expect(
    page.locator("section.print-only article", { hasText: "People who direct the Party between conventions should carry its name" }),
  ).toBeVisible();
  await expect(page.locator("p.print-only", { hasText: /Printed \d{1,2} [A-Z][a-z]{2} \d{4}/ })).toBeVisible();
  await expect(page.locator("section.no-print").first()).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await expect(paper).toBeHidden();
});

test("a row shows a status chip only once something has happened to the proposal", async ({ page }) => {
  await patchBirthdayParty(page, (set) => {
    set.proposals.find((p) => p.id === "7")!.status = "recommended";
    set.proposals.find((p) => p.id === "9")!.state = "withdrawn";
    set.proposals.find((p) => p.id === "6")!.locked = true;
  });
  await page.goto("/#/birthday-party");
  await expect(rowOf(page, "7").locator(".status")).toHaveText("Recommended");
  await expect(rowOf(page, "6").locator(".status")).toHaveText("Vote open");
  await expect(rowOf(page, "5").locator(".status")).toHaveCount(0);
  await page.getByRole("button", { name: "Withdrawn 1", exact: true }).click();
  await expect(
    page
      .getByRole("listitem")
      .filter({ has: page.locator('a.title[href="#/birthday-party/p/9"]') })
      .locator(".status"),
  ).toHaveText("Withdrawn");
});

test("a role that may only suggest is led from the list to the text (W3)", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "alternate" } });
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("link", { name: "Suggest a change" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New proposal" })).toHaveCount(0);
  await page.getByRole("link", { name: "Suggest a change" }).click();
  await expect(page.getByText("Click or tap a paragraph to suggest a change, or select text to comment.")).toBeVisible();
});

for (const [width, height] of [
  [1280, 800],
  [768, 1024],
  [390, 844],
] as const) {
  test(`at ${width}px ticking a box moves nothing, and the bar lands below the last row`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await conflictingTwoThree(page);
    await page.goto("/#/birthday-party");
    await expect(rowOf(page, "3")).toContainText("conflict");
    const places = () =>
      page.evaluate(() =>
        [...document.querySelectorAll(".toolbar > *, ul.rows > li")]
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => Math.round(r.top + scrollY)),
      );
    const before = await places();
    const tall = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.getByRole("checkbox", { name: "Select #2", exact: true }).check();
    await expect(rowOf(page, "3")).toContainText("conflicts with your selection");
    expect(await places()).toEqual(before);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(tall);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const bar = await page.getByRole("region", { name: "Selection" }).boundingBox();
    const last = await page.locator("ul.rows > li").last().boundingBox();
    expect(bar!.y).toBeGreaterThanOrEqual(last!.y + last!.height);
  });
}

const LONG =
  "A much longer title that runs on well past two lines of a phone screen, so that the difference between two near-identical proposals is at the very end of it: here";

test("on a phone a long title shows whole on the list, not cut at two lines", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await patchBirthdayParty(page, (set) => {
    set.proposals.find((p) => p.id === "2")!.title = LONG;
  });
  await page.goto("/#/birthday-party");
  const title = page.getByRole("link", { name: LONG });
  await expect(title).toBeVisible();
  expect(await title.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
});

test("on a phone a decided item's count, corrected too, shows under its title and in its row chip's title", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await patchBirthdayParty(page, (set) => {
    Object.assign(
      set.proposals.find((p) => p.id === "2")!,
      {
        status: "recommended",
        locked: true,
        statusHistory: [
          {
            id: "902",
            status: "recommended",
            date: "2026-03-03",
            by: "Chair",
            tally: { yes: 7, no: 2, abstain: 0 },
            corrections: [{ id: "903", date: "2026-03-04", by: "Chair", tally: { yes: 6, no: 3, abstain: 0 }, note: "Miscopied" }],
          },
        ],
      },
    );
  });
  await page.goto("/#/birthday-party");
  const count = "6 yes, 3 no, 0 abstain · count corrected";
  // The row's chip is the status alone (SPEC §8).
  const chip = page.locator(".row .status .chip");
  await expect(chip).toHaveText("Recommended");
  await expect(chip).toHaveAttribute("title", `Recommended ${count}`);
  await page.goto("/#/birthday-party/p/2");
  await expect(page.locator(".head .chip > .vote")).toHaveText(count);
  await expect(page.locator(".head .chip > .vote")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("search finds words in any order; Text clears it, a proposal keeps it", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const rows = page.locator('[id^="proposal-row-"]'); // the id is on the title link itself
  const title = (await rows.first().innerText()).trim();
  const words = title.split(/\s+/);
  const query = `${words.at(-1)} ${words[0]}`;
  const box = page.getByRole("searchbox");
  await box.fill(query);
  await expect(page.locator("main")).toContainText(title);
  await rows.first().click();
  await page.goBack();
  await expect(box).toHaveValue(query);
  await page.goto("/#/birthday-party/text");
  await page.goto("/#/birthday-party");
  await expect(box).toHaveValue("");
});

test("closing the ranking with unsaved moves asks first", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await withPackage(page);
  await page.route("**/api/rankings*", (route) => route.fulfill({ json: { rankings: [], mine: null } }));
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "Committee ranking" }).click();
  const sheet = page.getByRole("dialog", { name: "Committee ranking" });
  await sheet.getByRole("button", { name: "Move #1 down" }).click();
  let asked = "";
  page.once("dialog", (d) => {
    asked = d.message();
    void d.dismiss();
  });
  await page.keyboard.press("Escape");
  await expect.poll(() => asked).toBe("Discard your changes to the ranking?");
  await expect(sheet).toBeVisible();
});

test("Skip to search lands in the search box", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("searchbox", { name: "Find a proposal" })).toBeVisible();
  await page.getByRole("link", { name: "Skip to search" }).press("Enter");
  await expect(page.getByRole("searchbox", { name: "Find a proposal" })).toBeFocused();
});

test("Enter three times on a ranking arrow moves the item three places", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await patchBirthdayParty(page, (set) => {
    for (const p of set.proposals) if (["1", "2", "3", "5"].includes(p.id)) p.status = "recommended";
  });
  await page.route("**/api/rankings*", (route) => route.fulfill({ json: { rankings: [], mine: null } }));
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "Committee ranking" }).click();
  const sheet = page.getByRole("dialog", { name: "Committee ranking" });
  await sheet.getByRole("button", { name: "Move #1 down" }).focus();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Enter");
    await expect(sheet.locator("button:focus")).toHaveAccessibleName(/^Move #1 (up|down)$/);
  }
  await expect(sheet.getByRole("listitem").nth(3)).toContainText("#1");
});

test("a row says its Report item number, the one Reports prints, amendments counted", async ({ page }) => {
  await patchBirthdayParty(page, (set) => {
    for (const p of set.proposals) if (["2", "3", "3a"].includes(p.id)) p.status = "recommended";
    set.proposals.find((p) => p.id === "3a")!.parentId = "3";
    Object.assign(set, { config: { ...(set as any).config, report_order: ["3", "2"] } });
  });
  const numbered = { "3": "Report item 1", "3a": "Report item 2", "2": "Report item 3" };
  await page.goto("/#/birthday-party");
  for (const [id, item] of Object.entries(numbered)) await expect(rowOf(page, id)).toContainText(item);
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("group", { name: "Document" }).getByText("Report", { exact: true }).click();
  for (const [id, item] of Object.entries(numbered))
    await expect(page.getByRole("article").filter({ has: page.getByRole("heading", { name: new RegExp(`^#${id} — `) }) })).toContainText(
      item,
    );
});

test("where names are hidden the search box does not offer to find a person", async ({ page }) => {
  const box = page.getByRole("searchbox", { name: "Find a proposal" });
  await page.goto("/#/birthday-party");
  await expect(box).toHaveAttribute("placeholder", "Title, number, person or wording");
  await patch(page, (json) => (json.visibility = "redacted"));
  await page.reload();
  await expect(box).toHaveAttribute("placeholder", "Title, number or wording");
});

test("a day with only a hold-over has its heading and minutes; a reader with no role gets the short list", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await patchBirthdayParty(page, (set) => {
    const p = (id: string) => set.proposals.find((x) => x.id === id)!;
    p("5").stateHistory.push({
      id: "90",
      event: "held-over",
      by: "E2E Chair",
      date: "2026-12-05",
      to: "2099-01-14",
      note: "Numbers to come",
    });
    Object.assign(p("7"), {
      locked: true,
      status: "recommended",
      statusHistory: [{ id: "91", status: "recommended", date: "2026-12-03" }],
    });
  });
  await signIn(page, { name: "Imogen Vale", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/proposals");
  await page.getByRole("button", { name: /^Decided \d+$/ }).click();
  const day = page.locator("main section").filter({ has: page.getByRole("heading", { name: /^Decided 5\s+Dec/ }) });
  await expect(day.getByRole("listitem")).toHaveCount(0);
  await day.getByRole("button", { name: "Copy for the minutes" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^For the minutes, 5 Dec 2026\n#5 .+: held over until/);

  // An instance admin with no role in the committee keeps records too.
  await signIn(page, { name: "Ada Admin", admin: true, roles: {} });
  await page.reload();
  await page.getByRole("button", { name: /^Decided \d+$/ }).click();
  await expect(day.getByRole("button", { name: "Copy for the minutes" })).toBeVisible();

  await signInUnlisted(page);
  await page.reload();
  await page.getByRole("button", { name: /^Decided \d+$/ }).click();
  await expect(page.getByRole("button", { name: "Copy short list" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Copy for the minutes" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^Decided 5\s+Dec/ })).toHaveCount(0);
});

test("what was decided against leaves All, is counted as a link to Decided, and is found by searching", async ({ page }) => {
  await patchBirthdayParty(page, (set) => {
    Object.assign(
      set.proposals.find((p) => p.id === "6")!,
      { status: "not-recommended", locked: true, statusHistory: [{ id: "910", status: "not-recommended", date: "2026-03-03" }] },
    );
  });
  await page.goto("/#/birthday-party");
  // It has no tick box, so it is found by its title.
  const six = page.locator("#proposal-row-6");
  await expect(rowOf(page, "4.0")).toBeVisible();
  await expect(six).toHaveCount(0);
  const search = page.getByRole("searchbox");
  for (const words of ["#6", "nominees must attend"]) {
    await search.fill(words);
    await expect(six).toBeVisible();
  }
  await search.fill("");
  await expect(six).toHaveCount(0);
  await page.locator(".head").getByRole("link", { name: "1 not recommended" }).click();
  await expect(page.getByRole("button", { name: /^Decided \d+$/ })).toHaveAttribute("aria-pressed", "true");
  await expect(six).toBeVisible();
  await expect(search).toBeFocused();
});

test("coming back to a list the row read has left puts the focus on the search box", async ({ page }) => {
  let changed = false;
  await patchBirthdayParty(page, (set) => {
    if (changed) set.proposals.find((p) => p.id === "6")!.revision += 1;
  });
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party");
  await expect(page.locator("#proposal-row-6")).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("librecanon:activity:")))).toBe(true);
  changed = true;
  await page.reload();
  await page.getByRole("button", { name: /^Updated 1$/ }).click();
  await page.locator("#proposal-row-6").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Nominees must attend");
  // Reading it cleared its mark, so on return it is no longer among the updated.
  await page.goBack();
  await expect(page.locator("#proposal-row-6")).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toBeFocused();
});

test("a heading says a shared passage once, and a narrowed list brings the numbers back", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const group = page.locator("section", { has: page.getByRole("checkbox", { name: "Select #4.0", exact: true }) });
  await expect(group.getByText("All change the same article.")).toBeVisible();
  await expect(rowOf(page, "4.0")).not.toContainText("Also on this passage");
  await page.getByRole("searchbox").fill("attending member vote");
  await expect(rowOf(page, "4.0")).toContainText("Also on this passage");
  await expect(page.getByText("All change the same article.")).toHaveCount(0);
});

/** The static record with the instance in Los Angeles, and these proposals' wording changed once `moved()` says so. */
async function reworded(page: Page, ids: string[], moved: () => boolean, also: (json: any) => void = () => {}) {
  await patch(page, (json) => {
    json.organization = { ...json.organization, timeZone: "America/Los_Angeles" };
    if (!moved()) return;
    for (const id of ids) Object.assign(proposal(json, id), { revision: 2, wordingRevision: 2, rewordedAt: "2026-12-09T20:00:00Z" });
    also(json);
  });
}
/** The first visit to the list records where the reader starts from. */
async function firstVisit(page: Page) {
  await page.goto("/#/birthday-party");
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => /^librecanon:activity:.+:newest$/.test(k)))).toBe(true);
}
const MEMBER = { roles: { "birthday-party": "member" } };

test("newly changed wording reads the same to readers in different zones, and turns over at the instance's midnight", async ({
  browser,
  baseURL,
}) => {
  const reader = async (timezoneId: string, opens: boolean) => {
    const page = await browser.newPage({ baseURL: baseURL!, timezoneId });
    // 23:50 on 9 December in Los Angeles, and already the 10th where both readers are.
    await page.clock.install({ time: new Date("2026-12-10T07:50:00Z") });
    await signIn(page, MEMBER);
    let moved = false;
    await reworded(
      page,
      ["6"],
      () => moved,
      (json) =>
        proposal(json, "5").stateHistory.push({ id: "901", event: "held-over", by: "E2E Chair", date: "2026-12-08", to: "2026-12-10" }),
    );
    await firstVisit(page);
    if (opens) {
      await page.goto("/#/birthday-party/p/6");
      await expect(page.getByRole("heading", { name: "Nominees must attend their nominating convention" })).toBeVisible();
      await page.goto("/#/birthday-party");
    }
    moved = true;
    await page.reload();
    await expect(rowOf(page, "6")).toContainText("Wording changed today");
    return page;
  };
  const london = await reader("Europe/London", true);
  const tokyo = await reader("Asia/Tokyo", false);
  const link = (page: Page) => rowOf(page, "6").getByRole("link", { name: /^Wording changed/ });

  await expect(link(london)).toHaveText("Wording changed today");
  await expect(link(london)).toHaveAttribute("href", "#/birthday-party/p/6?activity=wording");
  await expect(link(london)).toHaveAttribute("title", "New since you last saw it in this browser");
  // Nothing unread for one who never opened it: plain words, with the time on their own clock.
  await expect(link(tokyo)).toHaveCount(0);
  await expect(rowOf(tokyo, "6").getByTitle("Changed 10 Dec 2026, 05:00")).toHaveText("Wording changed today");
  const chip = (page: Page) => rowOf(page, "6").locator(".chip", { hasText: "Updated" });
  for (const page of [london, tokyo]) {
    await expect(chip(page)).toHaveText("Updated");
    expect((await rowOf(page, "6").innerText()).match(/wording changed/gi)).toHaveLength(1);
    await expect(rowOf(page, "5")).toContainText("Held over until 10 Dec 2026");
    await page.clock.fastForward("15:00");
    await expect(rowOf(page, "6")).toContainText("Wording changed yesterday");
    // So does all else that hangs on the day.
    await expect(rowOf(page, "5")).toContainText("Back on the list since 10 Dec 2026");
    await page.clock.fastForward("24:00:00");
    await expect(rowOf(page, "6")).not.toContainText(/Wording changed (today|yesterday)/);
  }
  // The day after, what is unread keeps its link; the other reader's chip says it again.
  await expect(link(london)).toHaveText("Wording changed");
  await expect(chip(tokyo)).toHaveText("Updated: wording changed");
  await london.close();
  await tokyo.close();
});

test("Mark all as seen marks the rows found and no others, and leaves what is unread", async ({ page }) => {
  await signIn(page, MEMBER);
  let moved = false;
  await reworded(
    page,
    ["5", "6", "7"],
    () => moved,
    (json) => (proposal(json, "7").comments = [901, 902].map((id) => ({ id, by: "Wren Ashby", body: "Hm." }))),
  );
  await firstVisit(page);
  // Read once with no comments, so that the two that come are new.
  await page.goto("/#/birthday-party/p/7");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Send meeting notices");
  await page.goto("/#/birthday-party");
  moved = true;
  await page.reload();
  const updated = (id: string) => rowOf(page, id).locator(".chip", { hasText: "Updated" });
  const all = page.getByRole("button", { name: /^All \d+$/ });
  const button = page.getByRole("button", { name: "Mark all as seen", exact: true });
  const search = page.getByRole("searchbox", { name: "Find a proposal" });
  await expect(updated("7")).toBeVisible();
  await search.fill("#7");
  await expect(button).toHaveCount(0); // only under "Updated"
  await page.getByRole("button", { name: "Updated 3", exact: true }).click();
  await expect(page.locator("a.title")).toHaveCount(1);
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".toast")).toHaveText("1 marked as seen.");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("#7");
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(rowOf(page, "7")).toBeVisible();
  await expect(updated("7")).toHaveCount(0);
  await expect(rowOf(page, "7").getByRole("link", { name: "2 new comments" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Updated 2", exact: true })).toBeVisible();
  await page.reload();
  await expect(updated("5")).toBeVisible();
  await expect(updated("6")).toBeVisible();
  await expect(updated("7")).toHaveCount(0);
});

test("Mark all as seen in one tab clears the list another tab has open", async ({ page, context }) => {
  const other = await context.newPage();
  let moved = false;
  for (const tab of [page, other]) {
    await signIn(tab, MEMBER);
    await reworded(tab, ["6", "7"], () => moved);
  }
  await firstVisit(page);
  moved = true;
  await page.reload();
  await other.goto("/#/birthday-party");
  for (const tab of [page, other]) await tab.getByRole("button", { name: "Updated 2", exact: true }).click();
  await page.getByRole("button", { name: "Mark all as seen", exact: true }).click();
  await expect(page.locator(".toast")).toHaveText("2 marked as seen.");
  await expect(other.locator("a.title")).toHaveCount(0);
  await expect(other.getByRole("button", { name: "Mark all as seen", exact: true })).toHaveCount(0);
});

test("Mark all as seen claims nothing where the browser cannot keep it", async ({ page }) => {
  await signIn(page, MEMBER);
  let moved = false;
  await reworded(page, ["6", "7"], () => moved);
  await firstVisit(page);
  moved = true;
  await page.reload();
  const chip = page.getByRole("button", { name: "Updated 2", exact: true });
  await chip.click();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: "Mark all as seen", exact: true }).click();
  await expect(page.locator(".toast")).toHaveText("Could not save that in this browser.");
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("a.title")).toHaveCount(2);
});
