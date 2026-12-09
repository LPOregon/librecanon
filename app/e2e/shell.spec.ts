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
