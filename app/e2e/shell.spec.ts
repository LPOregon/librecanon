import { expect, test } from "@playwright/test";
import { signIn, signInUnlisted } from "./helpers";

test("shell has skip link, wordmark and nav with current page marked", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await skip.focus();
  await expect(skip).toBeFocused();
  await expect(page.getByRole("banner").getByRole("link", { name: /LibreCanon/ })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Proposals" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Combined" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Bylaws" })).toBeVisible();
});

test("combined nav carries the selection and badges its count", async ({ page }) => {
  await page.goto("/#/birthday-party/combine?sel=2,3");
  const nav = page.getByRole("navigation", { name: "Main" });
  const combined = nav.getByRole("link", { name: /Combined 2/ });
  await expect(combined).toBeVisible();
  expect(await combined.getAttribute("href")).toContain("sel=2,3");
  await expect(combined).toHaveAttribute("aria-current", "page");
});

test("a signed-out visitor on the set picker has a Sign in control that goes to the login, and the page does not scroll sideways at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto("/#/");
  const signIn = page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true });
  await expect(signIn).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const login = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/login");
  await signIn.click();
  await login;
});

test("on the set picker an unlisted visitor has the banner's Sign out and no Sign in; a signed-in person has the name and Sign out under Theme", async ({
  page,
}) => {
  await signInUnlisted(page);
  await page.goto("/#/");
  await expect(page.getByRole("alert")).toContainText("isn't on this committee's list");
  await expect(page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert").getByRole("button", { name: "Sign out" })).toBeVisible();
});

test("on the set picker a signed-in person has no Sign in, and the Theme menu holds their name and Sign out", async ({ page }) => {
  await signIn(page, { name: "Pat Picker", admin: true });
  await page.goto("/#/");
  await expect(page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Theme" }).click();
  await expect(page.locator("#theme-menu")).toContainText("Pat Picker · Admin");
  await expect(page.locator("#theme-menu").getByRole("button", { name: "Sign out" })).toBeVisible();
});

test("set picker lists every set with counts", async ({ page }) => {
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Choose a document set" })).toBeVisible();
  await expect(page.getByRole("link", { name: /The Birthday Party.*proposals/ })).toBeVisible();
});

test("unknown route shows the Nolan Chart", async ({ page }) => {
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "You’re off the chart." })).toBeVisible();
  await expect(page.getByRole("img", { name: "The Nolan Chart, with a point outside it" })).toBeVisible();
  await expect(page.getByText(/after David Nolan \(1943–2010\)/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});

test("unknown route is plain with easter eggs off", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.easterEggs = false;
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("img", { name: "The Nolan Chart, with a point outside it" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});

test("skip link focuses content without changing the route", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
  await expect(page).toHaveURL(/#\/birthday-party$/);
});

test("theme: Dark and System switch the attribute, persist, and survive a reload", async ({ page }) => {
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "Theme" }).click();
  await page.locator("label", { hasText: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => localStorage.getItem("librecanon/theme"))).toBe("dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Theme" }).click();
  await page.locator("label", { hasText: "System" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
  expect(await page.evaluate(() => localStorage.getItem("librecanon/theme"))).toBeNull();
});

test("a theme chosen in another tab applies here", async ({ page, context }) => {
  await page.goto("/#/birthday-party");
  const other = await context.newPage();
  await other.goto("/#/birthday-party");
  await other.getByRole("button", { name: "Theme" }).click();
  await other.locator("label", { hasText: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("the document title follows the route", async ({ page }) => {
  await page.goto("/#/");
  await expect(page).toHaveTitle("LibreCanon");
  await page.goto("/#/birthday-party");
  await expect(page).toHaveTitle("Proposals · The Birthday Party — LibreCanon");
  await page.goto("/#/birthday-party/combine");
  await expect(page).toHaveTitle(/^Combined · /);
  await page.goto("/#/birthday-party/text");
  await expect(page).toHaveTitle(/^Bylaws · /);
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page).toHaveTitle(/^#4\.2 .+ · The Birthday Party — LibreCanon$/);
});

// DESIGN §6: on a tablet the wordmark gives way, so a chair who is also admin still reads the whole set name beside five nav items.
for (const width of [768, 820, 896])
  test(`the set name is whole at ${width}px for a chair who is also admin`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await signIn(page, { admin: true, roles: { "birthday-party": "chair" } });
    await page.goto("/#/birthday-party/text");
    const name = page.locator(".set-name");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" })).toBeVisible();
    await expect(name).toHaveText("The Birthday Party");
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(page.getByRole("link", { name: "LibreCanon" })).toBeVisible();
    // Clear of the first nav item, so the two do not read as one.
    const first = (await page.getByRole("navigation", { name: "Main" }).getByRole("link").first().boundingBox())!;
    const box = (await name.boundingBox())!;
    expect(first.x - (box.x + box.width)).toBeGreaterThanOrEqual(8);
  });

// DESIGN §7: the text's toolbar is one row once the column holds it; where the rail leaves it narrow, "Report" is under "More".
for (const width of [900, 960, 1024, 1440])
  test(`a chair's text toolbar is one row at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, { admin: true, roles: { "birthday-party": "chair" } });
    await page.goto("/#/birthday-party/text");
    const toolbar = page.locator(".head > .toolbar");
    const start = toolbar.getByRole("button", { name: "Start meeting", exact: true });
    await expect(start).toBeVisible();
    const middles = await Promise.all(
      [toolbar.getByRole("group", { name: "What to show" }), start, toolbar.locator("summary", { hasText: /^More$/ })].map(async (part) => {
        const box = (await part.boundingBox())!;
        return box.y + box.height / 2;
      }),
    );
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(12);
    if (width < 1024) await toolbar.locator("summary", { hasText: /^More$/ }).click();
    await expect(toolbar.getByRole("link", { name: "Report", exact: true })).toBeVisible();
  });

// Below 56rem the column cannot hold "Start meeting" beside the switch, so it is first under "More".
for (const width of [768, 820, 895])
  test(`at ${width}px a chair starts the meeting from More, on a one-row toolbar`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, { admin: true, roles: { "birthday-party": "chair" } });
    await page.goto("/#/birthday-party/text");
    const toolbar = page.locator(".head > .toolbar");
    const more = toolbar.locator("summary", { hasText: /^More$/ });
    const middles = await Promise.all(
      [toolbar.getByRole("group", { name: "What to show" }), more].map(async (part) => {
        const box = (await part.boundingBox())!;
        return box.y + box.height / 2;
      }),
    );
    expect(Math.abs(middles[0]! - middles[1]!)).toBeLessThan(12);
    await more.click();
    await toolbar.getByRole("button", { name: "Start meeting", exact: true }).click();
    await expect(page.locator(".meeting-bar")).toBeVisible();
    await page.getByRole("button", { name: "End meeting", exact: true }).click();
    await page.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(more).toBeFocused();
  });
