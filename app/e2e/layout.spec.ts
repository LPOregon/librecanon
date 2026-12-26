import { expect, test, type Locator, type Page } from "@playwright/test";
import { fullEditor, patch, proposal, selectSentence, signIn } from "./helpers";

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
  await signIn(page, AUTHOR);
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

test("on a phone a toast sits at the top, clear of the buttons under the thumb", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/text");
  await page
    .getByRole("button", { name: /^More about/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  const toast = page.getByRole("status").getByText("Link copied.");
  await expect(toast).toBeVisible();
  expect((await box(toast)).y).toBeLessThan(844 / 3);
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

test("on a phone the status chips of the list sit two by two", async ({ page }) => {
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
  await expect(chips).toHaveCount(4);
  const rows = await chips.evaluateAll((all) => all.map((c) => Math.round(c.getBoundingClientRect().y)));
  expect(rows[0]).toBe(rows[1]);
  expect(rows[2]).toBe(rows[3]);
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
  await expect(choices).toHaveCount(4);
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
  expect((await box(menu)).width).toBeGreaterThanOrEqual((await box(more)).width - 0.5);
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
