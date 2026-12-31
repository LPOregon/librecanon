import { createHash } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { fullEditor, mockWrites, patch, proposal, selectSentence, signIn } from "./helpers";

// Layout faults the simulated round of 2026-12-25 found: each is a measurement that failed before its fix.
const AUTHOR = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const box = async (at: Locator) => (await at.boundingBox())!;
const open = async (page: Page, path: string) => {
  await page.goto(`/#/birthday-party${path}`);
  await expect(page.locator("main h1, .doc .line").first()).toBeVisible();
};

test("a note's buttons start on one edge, and a long reason folds", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "1").reason = "One more reason that goes on for a while. ".repeat(30);
  });
  await signIn(page, { name: "Somebody Else", roles: { "birthday-party": "member" } });
  await open(page, "/text");
  const note = page.locator('.margin-card[data-proposal-id="1"]').first();
  await note.locator(".note-head").click();
  const reason = note.locator(".note-reason");
  await expect(note.getByRole("button", { name: "More of the reason" })).toBeVisible();
  const line = await reason.evaluate((e) => parseFloat(getComputedStyle(e).fontSize) * 1.4);
  expect((await box(reason)).height).toBeLessThanOrEqual(6 * line + 1);
  const edges = await note
    .locator(".toolbar")
    .evaluateAll((rows) =>
      rows.flatMap((row) => [...row.querySelectorAll(".btn.is-plain")].map((b) => getComputedStyle(b).paddingInlineStart)),
    );
  expect(edges.length).toBeGreaterThan(0);
  expect(new Set(edges)).toEqual(new Set(["0px"]));
});

const copyLink = async (page: Page) => {
  await page
    .getByRole("button", { name: /^More about/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(page.getByRole("status").getByText("Link copied.")).toBeVisible();
};
/** The longest a toast ever shows (Bylaws.svelte), put into the one that is up. */
const longest = async (page: Page) => {
  const toast = page.locator(".toast");
  await toast.evaluate(
    (e) => (e.textContent = "This browser holds another change for this paragraph. Copy these words, then discard them to go on with it."),
  );
  return box(toast);
};
type Box = { y: number; height: number };
const apart = (a: Box, b: Box) => a.y + a.height <= b.y || b.y + b.height <= a.y;

test("on a phone a toast lies above the bottom navigation and the meeting bar, its longest words too", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, { name: "Jeanne Sato", roles: { "birthday-party": "chair" } });
  await open(page, "/text");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  const meeting = page.getByRole("region", { name: "Meeting", exact: true });
  await expect(meeting).toBeVisible();
  await copyLink(page);
  const at = await longest(page);
  const [nav, bar] = [await box(page.locator(".nav")), await box(meeting)];
  expect(apart(at, bar)).toBe(true);
  expect(at.y + at.height).toBeLessThanOrEqual(nav.y);
  // At the foot: in the lower half of the screen. Polled: it slides in from just above where it rests.
  await expect.poll(async () => (await box(page.locator(".toast"))).y).toBeGreaterThan(422);
});

test("on a phone the longest toast covers neither the action bar nor the comment box", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWrites(page);
  await signIn(page, AUTHOR);
  await open(page, "/p/4.2");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Withdraw", exact: true }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.locator(".toast")).toHaveText("Withdrawn.");
  // At the head of the page the action bar is pinned over the navigation.
  await page.evaluate(() => scrollTo(0, 0));
  const bar = page.locator(".action-bar");
  await expect(bar).toContainText("Read in context");
  expect(apart(await longest(page), await box(bar))).toBe(true);
  // And with the comment box standing on the navigation, where a lying toast would be.
  const field = page.locator("#comment-field");
  await field.evaluate((e) => scrollBy(0, e.getBoundingClientRect().bottom - (innerHeight - 58)));
  expect((await box(field)).y).toBeGreaterThan(422);
  expect(apart(await box(page.locator(".toast")), await box(field))).toBe(true);
});

for (const width of [1024, 1280, 1440]) {
  test(`at ${width} a toast sits under the top bar, over no tab and no text`, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-write"]);
    await page.setViewportSize({ width, height: 800 });
    // The long set name leaves the bar the least room.
    await page.goto("/#/lp-national/text");
    await page
      .getByRole("button", { name: /^More about/ })
      .first()
      .click();
    await page.getByRole("button", { name: "Copy link", exact: true }).click();
    await expect(page.getByRole("status").getByText("Link copied.")).toBeVisible();
    const bar = await box(page.locator(".app-bar"));
    // Polled: it slides in from just above where it rests.
    await expect.poll(async () => (await box(page.locator(".toast"))).y).toBeGreaterThanOrEqual(bar.y + bar.height);
    // At its widest it stays clear of the text column, where "Back to where you were" also stands.
    const widest = await page.locator(".toast").evaluate((e) => e.getBoundingClientRect().left + parseFloat(getComputedStyle(e).maxWidth));
    expect(widest).toBeLessThanOrEqual((await box(page.locator(".doc").first())).x);
  });
}

test("on desktop a jump on a proposal page lands at the window's foot: the phone's action bar holds no room there", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await signIn(page, AUTHOR);
  await open(page, "/p/7");
  const field = page.locator("#comment-field");
  await expect(field).toBeVisible();
  const gap = await field.evaluate((e) => {
    e.scrollIntoView({ block: "end" });
    return innerHeight - e.getBoundingClientRect().bottom;
  });
  expect(Math.abs(gap)).toBeLessThan(2);
});

test("in landscape the action bar leaves Post comment free", async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 });
  await signIn(page, AUTHOR);
  await open(page, "/p/1");
  const post = page.getByRole("button", { name: "Post comment" });
  // Put the button where the pinned bar floats, above the bottom nav.
  await post.evaluate((e) => {
    e.scrollIntoView({ block: "center" });
    const r = e.getBoundingClientRect();
    scrollBy(0, r.y + r.height / 2 - (innerHeight - 90));
  });
  await expect
    .poll(() =>
      post.evaluate((e) => {
        const r = e.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return !hit?.closest(".action-bar");
      }),
    )
    .toBe(true);
});

test("the Contents entry in view has room around it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 600 });
  await open(page, "/text");
  // Downwards in steps, so the current entry reaches the foot of the list from above, where it used to be left on the edge.
  for (let i = 1; i <= 13; i++) {
    await page.evaluate((part) => scrollTo(0, (document.documentElement.scrollHeight * part) / 40), i);
    await page.waitForTimeout(150);
  }
  const entry = page.locator('.rail .toc [aria-current="location"]');
  const list = page.locator(".rail-list");
  await expect
    .poll(async () => {
      const [e, l] = [await box(entry), await box(list)];
      return l.y + l.height - (e.y + e.height);
    })
    .toBeGreaterThanOrEqual(8);
});

test("on a phone the status chips of the list share their rows", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 850 });
  await patch(page, (json) => {
    proposal(json, "2").state = "withdrawn";
  });
  await signIn(page, { name: "Wren Ashby" });
  await open(page, "/proposals");
  const chips = page
    .getByRole("button", { name: /^Mine\b/ })
    .locator("..")
    .getByRole("button");
  await expect(chips).toHaveCount(5);
  const rows = await chips.evaluateAll((all) => all.map((c) => Math.round(c.getBoundingClientRect().y)));
  expect(new Set(rows).size).toBe(2);
});

test("the facts under a title never start a line with a dot", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 850 });
  await open(page, "/p/1");
  const parts = await page.locator(".head .facts > *, .head > p.meta > *").allTextContents();
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.filter((t) => t.trim().startsWith("·"))).toEqual([]);
});

test("Bylaws More opens over the page instead of adding a row", async ({ page }) => {
  await signIn(page, AUTHOR);
  await open(page, "/text");
  const first = page.locator(".doc .line").first();
  const at = (await box(first)).y;
  const more = page.locator("summary", { hasText: /^More$/ });
  await more.click();
  await expect(page.getByRole("button", { name: "Download (Markdown)" })).toBeVisible();
  expect((await box(first)).y).toBe(at);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Download (Markdown)" })).toBeHidden();
});

test("the New proposal choices sit in two columns", async ({ page }) => {
  await signIn(page, AUTHOR);
  await open(page, "/text");
  await page.locator("summary", { hasText: /^More$/ }).click();
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  const choices = page.getByRole("dialog", { name: "New proposal" }).locator(".editor-actions > button");
  await expect(choices).toHaveCount(5);
  const xs = await choices.evaluateAll((all) => all.map((c) => Math.round(c.getBoundingClientRect().x)));
  expect(xs[0]).toBe(xs[2]);
  expect(xs[1]).toBe(xs[3]);
});

test("Discard wording and Keep editing do not touch", async ({ page }) => {
  await signIn(page, AUTHOR);
  await open(page, "/text");
  await selectSentence(page, "A quorum of the Executive Committee is one-fourth of its members.");
  await fullEditor(page);
  const editor = page.getByRole("region", { name: "Propose a change" });
  await editor
    .getByLabel(/^Your wording/)
    .first()
    .fill("Other wording.");
  await editor.getByRole("button", { name: "Cancel" }).click();
  const [drop, keep] = [
    await box(editor.getByRole("button", { name: "Discard wording" })),
    await box(editor.getByRole("button", { name: "Keep editing" })),
  ];
  const [across, down] = [keep.x - drop.x - drop.width, keep.y - drop.y - drop.height];
  expect(Math.max(across, down)).toBeGreaterThanOrEqual(8);
});

test("a More menu is no narrower than the button that opens it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, AUTHOR);
  await open(page, "/p/1");
  const more = page.getByRole("button", { name: "More actions" }).filter({ visible: true });
  await more.click();
  const menu = page.locator("[popover]:popover-open");
  // Polled: the menu is placed on its toggle event, which the platform sends a task after it shows.
  const least = (await box(more)).width - 0.5;
  await expect.poll(async () => (await box(menu)).width).toBeGreaterThanOrEqual(least);
});

test("a count in Contents never starts a line with its dot", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/text");
  await expect(page.locator(".rail .toc .meta").first()).toBeVisible();
  // At some width each title ends just where its count would no longer fit.
  const stranded = await page.locator(".rail .toc").evaluate((toc: HTMLElement) => {
    const found: string[] = [];
    // From 150px: narrower, one word and its count no longer fit a line together.
    for (let width = 150; width <= 300; width += 3) {
      toc.style.width = `${width}px`;
      for (const count of toc.querySelectorAll<HTMLElement>("button > .meta")) {
        const button = count.parentElement!;
        const start = button.getBoundingClientRect().left + parseFloat(getComputedStyle(button).paddingLeft);
        const rect = [...count.getClientRects()].find((r) => r.width > 1)!;
        if (rect.left - start < 1) found.push(`${width}px ${button.textContent}`);
      }
    }
    return found;
  });
  expect(stranded).toEqual([]);
});

test("an empty blank shows in square brackets", async ({ page }) => {
  await open(page, "/p/4.1");
  const blank = page.locator(".doc .blank.is-empty").first();
  await expect(blank).toBeVisible();
  expect(await blank.evaluate((e) => getComputedStyle(e, "::before").content + getComputedStyle(e, "::after").content)).toBe('"[""]"');
});

test("in a list row the activity links leave no gap under them", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "1").comments = [{ by: "Wren Ashby", createdAt: proposal(json, "1").updatedAt, body: "x" }];
  });
  await open(page, "");
  const links = page.locator(".row .proposal-activity").first();
  await expect(links).toBeVisible();
  await expect(links).toHaveCSS("margin-bottom", "0px");
});

test("a Contents entry has the same room above and below on one line or two", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/text");
  await expect(page.locator(".rail .toc button").first()).toBeVisible();
  const paddings = await page
    .locator(".rail .toc button")
    .evaluateAll((all) => all.map((b) => `${getComputedStyle(b).paddingTop} ${getComputedStyle(b).paddingBottom}`));
  expect(new Set(paddings)).toEqual(new Set(["8px 8px"]));
});

test("no word of a contents entry is broken across lines, counts included", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  const owner = createHash("sha256").update("e2e@example.org").digest("hex");
  await page.addInitScript((owner) => {
    // Every proposal was seen at revision 0, so each one now counts as updated.
    for (let n = 1; n <= 20; n++)
      localStorage.setItem(`librecanon:activity:${owner}:birthday-party:${n}`, JSON.stringify({ visit: [0, "open", 0, 0] }));
    localStorage.setItem(`librecanon:activity:${owner}:birthday-party:newest`, "20");
  }, owner);
  await patch(page, (json) => {
    for (const doc of json.sets.find((s: { id: string }) => s.id === "birthday-party").documents) {
      // Long enough one-word names that the counts cannot sit on the name's line.
      doc.base.text = doc.base.text.replace(/^(## .*)$/gm, "$1 Responsibility");
    }
  });
  await signIn(page, AUTHOR);
  await open(page, "/text");
  await expect(page.locator(".rail .toc > li > button", { hasText: "updated" }).first()).toBeVisible();
  const broken = await page.locator(".rail .toc button").evaluateAll((buttons) =>
    buttons.flatMap((button) => {
      const out: string[] = [];
      const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        // A no-break space joins two words into one chunk; a word itself must never be split.
        for (const word of node.textContent!.matchAll(/[^\s\u00a0]+/g)) {
          const range = document.createRange();
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) out.push(`${word[0]} in ${button.textContent}`);
        }
      }
      return out;
    }),
  );
  expect(broken).toEqual([]);
});

for (const [width, height] of [
  [390, 844],
  [768, 1024],
] as const) {
  test(`at ${width} by ${height} the action bar never lies over Post comment or the Wording heading brought into view`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await signIn(page, AUTHOR);
    await open(page, "/p/1");
    await page.getByLabel("Add a comment").fill("Thirty days is workable.");
    for (const target of [
      page.getByRole("button", { name: "Post comment" }),
      page.getByRole("heading", { name: "Wording", exact: true }),
    ]) {
      // As a jump or the keyboard brings it: to the nearest edge, the bottom one.
      await page.evaluate(() => scrollTo(0, 0));
      await target.evaluate((e) => e.scrollIntoView({ block: "end" }));
      await expect
        .poll(() =>
          target.evaluate((e) => {
            const r = e.getBoundingClientRect();
            return [r.top + 1, r.bottom - 1].every((y) => e.contains(document.elementFromPoint(r.left + 8, y)));
          }),
        )
        .toBe(true);
    }
  });
}

for (const bar of ["pinned", "standing in the page"] as const)
  test(`on a phone the action bar's menu opens above its button, the bar ${bar}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, AUTHOR);
    await open(page, "/p/1");
    await expect(page.getByText("No comments yet.")).toBeAttached(); // the page has its full length: the bar no longer moves by itself
    const actions = page.locator(".action-bar");
    // The bar lets go while the comment box is where it would stand.
    if (bar !== "pinned") await page.locator("#comment-field").evaluate((e) => e.scrollIntoView({ block: "end", behavior: "instant" }));
    await expect(actions).toHaveCSS("position", bar === "pinned" ? "sticky" : "static");
    const more = actions.getByRole("button", { name: "More actions" });
    await more.click();
    await expect(async () => {
      const [button, menu] = [await box(more), await box(actions.locator("> [popover].menu"))];
      expect(Math.abs(menu.x + menu.width - (button.x + button.width))).toBeLessThanOrEqual(24);
      expect(menu.y + menu.height).toBeLessThanOrEqual(button.y);
    }).toPass({ timeout: 5000 });
  });

test("the action bar's menu is placed afresh after the phone is turned, and fits a short screen", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await signIn(page, AUTHOR);
  await open(page, "/p/1");
  await expect(page.getByText("No comments yet.")).toBeAttached();
  const actions = page.locator(".action-bar");
  const more = actions.getByRole("button", { name: "More actions" });
  const menu = actions.locator("> [popover].menu");
  for (const [width, height] of [
    [844, 390],
    [390, 844],
    [667, 300],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await more.click();
    await expect(async () => {
      const [button, at] = [await box(more), await box(menu)];
      expect(at.y).toBeGreaterThanOrEqual(0);
      expect(at.x).toBeGreaterThanOrEqual(0);
      expect(at.x + at.width).toBeLessThanOrEqual(width);
      expect(at.y + at.height <= button.y || at.y >= button.y + button.height).toBe(true);
    }).toPass({ timeout: 5000 });
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
});

/** The lines of text under `root` that a bar's lower edge (or a scrolling pane's top) cuts through. */
const sliced = (root: Locator, edge: number) =>
  root.evaluate((root, edge) => {
    const out: string[] = [];
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      if (!node.textContent!.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      // 2px: a line box reaches a little past its letters.
      if ([...range.getClientRects()].some((r) => r.top < edge - 2 && r.bottom > edge + 2)) out.push(node.textContent!.slice(0, 60));
    }
    return out;
  }, edge);
const lower = async (bar: Locator) => {
  const b = await box(bar);
  return b.y + b.height;
};

test("a jump on Text lands no line under the bar with the way back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); // wider, the way back stands in the contents panel
  await open(page, "/text");
  const bar = page.locator(".sticky-tools");
  await page.getByRole("button", { name: "Contents", exact: true }).first().click();
  const contents = page.getByRole("dialog", { name: "Contents" });
  await contents.getByRole("button", { name: "Article VII – Executive Committee" }).first().click();
  await expect(bar).toBeVisible();
  await expect.poll(async () => sliced(page.locator("article.doc"), await lower(bar))).toEqual([]);
  // Any target in the text, not only a heading: a paragraph, as a search result or a note brings one.
  const paras = page.locator("article.doc p[data-para]");
  for (const i of [8, 15, 30]) {
    await paras.nth(i).evaluate((e) => e.scrollIntoView({ block: "start", behavior: "instant" }));
    await expect.poll(async () => sliced(page.locator("article.doc"), await lower(bar)), { message: `paragraph ${i}` }).toEqual([]);
  }
});

test("a row brought into view on the list is not under the section bar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await open(page, "/proposals");
  const titles = page.locator(".rows a.title");
  for (const i of [2, 3, 4]) {
    await titles.nth(i).evaluate((e) => e.scrollIntoView({ block: "start", behavior: "instant" }));
    await expect
      .poll(() =>
        titles.nth(i).evaluate((e) => {
          const r = e.getBoundingClientRect();
          return [r.top + 2, r.bottom - 2].every((y) => e.contains(document.elementFromPoint(r.left + 2, y)));
        }),
      )
      .toBe(true);
  }
});

test("the editor's preview starts on a whole line", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await signIn(page, AUTHOR);
  await open(page, "/text");
  // A later sentence of a long paragraph: it starts in the middle of a line.
  const sentence = await page
    .locator("article.doc p[data-para]", { has: page.locator(".line:nth-of-type(4)") })
    .first()
    .locator(".line")
    .nth(3)
    .textContent();
  await selectSentence(page, sentence!.trim());
  await fullEditor(page);
  const editor = page.getByRole("region", { name: "Propose a change" });
  const pane = editor.getByRole("region", { name: "Preview of this proposal" });
  for (const name of ["Show full article", "Show full document", "Show affected section"]) {
    await editor.getByRole("button", { name }).click();
    await expect.poll(async () => sliced(pane, (await box(pane)).y), { message: name }).toEqual([]);
    // The change stands a little clear of the buttons above the pane, not flush with the edge that clips.
    const change = pane.locator("[data-editor-preview-focus]").first();
    await expect.poll(async () => (await box(change)).y - (await box(pane)).y, { message: name }).toBeGreaterThanOrEqual(6);
  }
});

test("on a tablet the longest toast covers no tab", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write"]);
  await page.setViewportSize({ width: 820, height: 1180 });
  await signIn(page, AUTHOR);
  await open(page, "/text");
  await copyLink(page);
  const at = await longest(page);
  for (const tab of await page.locator(".nav a").all()) expect(apart(at, await box(tab))).toBe(true);
});
