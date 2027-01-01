import { expect, test } from "@playwright/test";

test("the merge responds to keyboard toggles in all eight states", async ({ page }) => {
  await page.goto("./");
  const hero = page.getByRole("heading", { level: 1 });
  const demo = page.locator(".demo");
  await expect(demo).toBeVisible();
  expect((await demo.boundingBox())!.x).toBeCloseTo((await hero.boundingBox())!.x, 0);
  const controls = page.getByRole("group", { name: "Proposals to combine", exact: true });
  const buttons = controls.getByRole("button");
  const visible = page.locator(".demo [data-state]:visible");
  await expect(buttons).toHaveCount(3);
  await expect(visible).toHaveAttribute("data-state", "3");
  const controlsBox = (await controls.boundingBox())!;
  const resultsBox = (await visible.boundingBox())!;
  expect(resultsBox.x).toBeGreaterThan(controlsBox.x + controlsBox.width);
  expect(resultsBox.y).toBeCloseTo(controlsBox.y, 0);
  await expect(visible.locator("ins").first()).toBeVisible();
  await expect(visible.locator(".passage")).toContainText("member who signs in at was registered forty-five days"); // whole phrases, as the app draws them
  await expect(page.locator(".btn.is-primary")).toHaveCount(1);
  await expect(page.locator("a.btn.is-primary")).toHaveText("Try the demo");
  await expect(page.locator("a.btn.is-primary")).toHaveAttribute("href", /^\.\/demo\/#\/birthday-party\/combine/);
  await expect(page.getByRole("link", { name: "Set it up" })).toHaveAttribute("href", /SETUP\.md$/);
  await expect(page).toHaveTitle(/(?=.*bylaws)(?=.*platform)(?=.*party)/i);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /(?=.*bylaws)(?=.*platform)(?=.*party)/i);
  // The only pictures are the four of signed-in work (`npm run site:shots`): each one loaded, each with words for a reader who cannot see it.
  await expect(page.getByText("Pictured: the app in a meeting, and three things members do once signed in.")).toBeVisible(); // or they pass for live controls
  await expect(page.locator(".shot-wide img")).toHaveCount(1);
  await expect(page.locator(".shots img")).toHaveCount(3);
  const shots = page.locator("img");
  await expect(shots).toHaveCount(4);
  for (const shot of await shots.all()) {
    await shot.scrollIntoViewIfNeeded(); // they load lazily
    await expect(shot).toHaveAttribute("alt", /\S/);
    await expect.poll(() => shot.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Security policy" })).toHaveAttribute("href", /\/security\/policy$/);

  for (const [index, pressed, mask] of [
    [2, true, 7],
    [0, false, 6],
    [1, false, 4],
    [2, false, 0],
    [0, true, 1],
    [2, true, 5],
    [1, true, 7],
    [2, false, 3],
    [0, false, 2],
  ] as const) {
    const button = buttons.nth(index);
    await button.focus();
    await page.keyboard.press("Space");
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-pressed", String(pressed));
    await expect(visible).toHaveAttribute("data-state", String(mask));
    const conflict = mask === 6 || mask === 7;
    await expect(visible.locator(".conflict")).toHaveCount(conflict ? 1 : 0);
    const hint = visible.locator(".demo-hint");
    if (mask === 7) await expect(hint).toHaveText("#4.4 is listed because it changes the same sentence.");
    else if (mask === 2 || mask === 3) await expect(hint).toHaveText("Add #4.3 to see two proposals conflict.");
    else await expect(hint).toHaveCount(0);
    if (mask === 7) await expect(visible.locator(".conflict .heading")).toHaveText("These proposals change the same words in one sentence");
    if (conflict) await expect(page.getByRole("status")).toHaveText("Drop proposal #4.2 or #4.3 to combine the rest.");
  }
});

test("the shared draft and the independent plank preview show the same proposals", async ({ page }) => {
  await page.goto("./");
  const panel = page.locator(".plank");
  const visible = panel.locator("[data-state]:visible");
  const buttons = panel.getByRole("button");
  const property =
    "We respect the right of those who own or rent private property to decide whether and on what terms firearms may be carried there.";
  await expect(page.locator(".margin-note strong")).toHaveText(["Bob", "Alice", "Val"]);
  await expect(page.locator(".draft-page ins.val").last()).toContainText("lawful");
  await expect(page.locator(".draft-page ins.alice").first()).toContainText("nonviolent");
  await expect(page.locator(".draft-page ins.alice").last()).toContainText(property);
  for (const mask of [3, 7, 6, 4, 5, 1, 0, 2]) {
    for (const i of [0, 1, 2]) {
      const button = buttons.nth(i);
      if (((await button.getAttribute("aria-pressed")) === "true") !== Boolean(mask & (1 << i))) await button.click();
    }
    await expect(visible).toHaveAttribute("data-state", String(mask));
    if (mask === 6 || mask === 7) {
      await expect(visible).toContainText("Alice’s and Val’s edits conflict");
      await expect(visible).toContainText("Alice proposes “nonviolent” and Val proposes “lawful.”");
    } else {
      const scope = mask & 4 ? "federal" : "all";
      const qualifier = mask & 2 ? "nonviolent" : mask & 4 ? "lawful" : "peaceful";
      const acts = mask & 2 ? "ownership, possession, and carrying" : "possession and use";
      await expect(visible.locator(".passage")).toHaveText(
        `We support the ${mask & 1 ? "immediate " : ""}repeal of ${scope} laws restricting the ${qualifier} ${acts} of firearms.${mask & 2 ? " " + property : ""}`,
      );
    }
  }
  await expect(page.locator(".demo [data-state]:visible")).toHaveAttribute("data-state", "3");
});

test("the conflict fits 360px and respects reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.goto("./");
  const wordmark = (await page.locator(".site-header .wordmark").boundingBox())!;
  const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
  const controls = (await page.getByRole("group", { name: "Proposals to combine", exact: true }).boundingBox())!;
  const results = (await page.locator(".demo [data-state]:visible").boundingBox())!;
  expect(title.x).toBeCloseTo(wordmark.x, 0);
  expect(results.y).toBeGreaterThan(controls.y + controls.height);
  await page.getByRole("button", { name: /Sixty-day/ }).click();
  await expect(page.locator(".demo [data-state]:visible")).toHaveCSS("animation-name", "none");
  await expect(page.locator(".conflict:visible")).toHaveCount(1);
  const wide = (await page.locator(".shot-wide img").boundingBox())!;
  expect(wide.x + wide.width).toBeLessThanOrEqual(360);
  expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(360);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the clean combination is visible and controls are hidden", async ({ page }) => {
    await page.goto("./");
    await expect(page.locator(".demo [data-state]:visible")).toHaveAttribute("data-state", "3");
    await expect(page.locator(".demo [data-state]:visible ins").filter({ hasText: "forty-five" }).last()).toBeVisible();
    await expect(page.getByRole("group", { name: "Proposals to combine", exact: true })).toHaveCount(0);
    await expect(page.locator(".plank .passage:visible")).toContainText("those who own or rent private property");
    await expect(page.locator(".demo-hint:visible")).toHaveCount(0);
  });
});

test("the not-found page is styled from any depth and links home", async ({ page }) => {
  await page.goto("./404.html");
  await expect(page.getByRole("heading", { name: "You’re off the chart." })).toBeVisible();
  await expect(page.locator(".chart .diamond")).toHaveCSS("fill", "none");
  await expect(page.getByRole("link", { name: "Back to the start" })).toHaveAttribute("href", "./");
  expect(await page.evaluate(() => document.baseURI)).toMatch(/\/librecanon\/$/);
});

// The hosted sample runs the real app on the simulated round's record (worker/sample.gen.ts), read-only, beside the page.
test("the sample opens on Combined, says it is read-only, and a sign-in tap stays put", async ({ page }) => {
  await page.goto("./");
  await page.locator("a.btn.is-primary").click();
  await expect(page).toHaveURL(/\/librecanon\/demo\/#\/birthday-party\/combine\?sel=4\.2,4\.4/);
  const banner = page.getByRole("status").filter({ hasText: "Demo, read-only" });
  await expect(banner).toBeVisible();
  await expect(page.locator(".doc ins").first()).toBeVisible();
  const login: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) login.push(request.url());
  });
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await expect(banner).toBeFocused();
  await expect(page).toHaveURL(/\/demo\/#/);
  expect(login).toEqual([]);
});

test("a selection in the sample says what a member can do with it, and the banner answers", async ({ page }) => {
  await page.goto("./demo/#/birthday-party/text");
  await page
    .locator(".doc .line")
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    });
  await page.locator(".selection-menu").getByRole("button", { name: "Sign in to amend or comment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Demo, read-only" })).toBeFocused();
  await expect(page).toHaveURL(/\/demo\/#\/birthday-party\/text/);
});

for (const width of [390, 360]) {
  test(`at ${width}px the sample's banner keeps its link on one line, below the sentence`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("./demo/#/birthday-party/text");
    await expect(page.locator(".doc .line").first()).toBeVisible();
    const banner = page.getByRole("status").filter({ hasText: "Demo, read-only" });
    const link = banner.getByRole("link", { name: "Set up your own" });
    await expect(link).toBeVisible();
    const sentence = (await banner.getByText(/^Demo, read-only/).boundingBox())!;
    expect((await link.boundingBox())!.y).toBeGreaterThanOrEqual(sentence.y + sentence.height - 1);
    // Rectangles of the link's words, one per line box: the link's own box is one however its words wrap.
    const lines = await link.evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      return words.getClientRects().length;
    });
    expect(lines).toBe(1);
    expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(width);
  });
}

test("the sample carries a recommended package that loads without conflicts", async ({ page }) => {
  await page.goto("./demo/#/birthday-party/combine");
  await page.getByRole("button", { name: "Load recommended proposals" }).click();
  await expect(page).toHaveURL(/sel=1,4\.3,4\.4,5,6,B,G$/);
  await expect(page.locator(".doc ins").first()).toBeVisible();
  await expect(page.locator(".doc .conflict")).toHaveCount(0);
});

test("the sample shows what the page promises: each kind of decision, the report, an edition and the revisions", async ({ page }) => {
  const api: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) api.push(request.url());
  });
  const main = page.getByRole("main");

  await page.goto("./");
  const see = page.getByRole("link", { name: "See one in the demo" });
  await expect(see).toHaveAttribute("href", "./demo/#/birthday-party/reports/2027-draft-1");
  await see.click();
  await expect(page).toHaveURL(/\/librecanon\/demo\/#\/birthday-party\/reports\/2027-draft-1$/);
  await expect(page.getByRole("heading", { level: 1, name: "Report 2027: Committee draft", exact: true })).toBeVisible();

  await page.goto("./demo/#/birthday-party/reports");
  await expect(main).toContainText("Recommended · by consensus");
  await expect(main).toContainText(/Recommended\s*4 yes, 1 no, 1 abstain/);
  await expect(main.getByRole("heading", { name: /^Minority report #2/ })).toBeVisible();
  await expect(main).toContainText(/#2 — Circulate minutes within two weeks\s+·\s+.*\s+·\s+without objection/);
  await expect(main).toContainText(/#9 — Vacate seats after repeated absences\s+·\s+until 13\s+Jan\s+\d{4}/);

  await main.getByRole("link", { name: "Committee draft" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Committee draft" })).toBeVisible();
  await expect(main).toContainText("Published by Peg Lindqvist");

  await page.goto("./demo/#/birthday-party/p/6");
  await page.getByText("Roll call", { exact: true }).click();
  await expect(page.getByText("Rosa Delgado: no")).toBeVisible();

  await page.goto("./demo/#/birthday-party/p/2");
  await expect(main).toContainText("Reopened · the decision of 9 Dec 2026");

  await page.goto("./demo/#/birthday-party/p/A.a1");
  await expect(main).toContainText("No longer fits #A");

  await page.goto("./demo/#/birthday-party/p/A");
  await page.getByRole("button", { name: "Show every revision" }).click();
  await page.getByRole("button", { name: "View wording changes, revision 7" }).click();
  await expect(page.getByRole("dialog").locator("ins")).toHaveText("four");
  expect(api).toEqual([]);
});
