// A page left open while the session, the list or who can read the site changes under it (SPEC §8 Sign-in, §9 Access).
import { expect, test, type Page } from "@playwright/test";
import { mockRoster, signIn, signInUnlisted } from "./helpers";

const refuse = (page: Page) => page.route("**/api/snapshot", (route) => route.fulfill({ status: 403, json: { error: "forbidden" } }));

test("a screen left open learns that the session ended", async ({ page }) => {
  await page.clock.install();
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await mockRoster(page, [{ id: 1, name: "Jeanne Sato", role: "chair" }]);
  await page.goto("/#/birthday-party/people");
  await expect(page.getByRole("rowheader", { name: "Jeanne Sato" })).toBeVisible();
  await page.route("**/api/session", (route) => route.fulfill({ status: 401, json: { error: "no-token" } }));
  await page.clock.fastForward(61_000);
  await expect(page.getByText("Sign in to see who holds a role")).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "Jeanne Sato" })).toHaveCount(0);
});

test("a record that cannot be read comes back by itself, on the same page, once it can", async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await page.goto("/#/birthday-party/p/1");
  await expect(page.locator("button.avatar")).toBeVisible();
  await refuse(page);
  await page.route("**/api/version", (route) => route.fulfill({ status: 403, json: { error: "forbidden" } }));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const heading = page.getByRole("heading", { name: "You cannot read this committee’s record right now." });
  await expect(heading).toBeFocused();
  await page.unroute("**/api/snapshot");
  await page.clock.fastForward(31_000);
  await expect(heading).toHaveCount(0);
  await expect(page).toHaveURL(/#\/birthday-party\/p\/1$/);
  await expect(page.getByRole("heading", { name: "Discussion" })).toBeVisible();
});

test("a person off a private site's list gets one screen, with their address and what they had not sent", async ({ page }) => {
  await signInUnlisted(page, "joel@example.org");
  await refuse(page);
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByRole("heading", { name: "You are signed in as joel@example.org." })).toBeFocused();
  await expect(page.getByText("That address is not on this site’s list.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);
});

test("a screen that breaks says so, and the next screen opens", async ({ page }) => {
  await page.route("**/assets/People-*.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "export default function(){ throw new Error('boom') }" }),
  );
  await signIn(page);
  await page.goto("/#/birthday-party/people");
  await expect(page.getByText("Couldn’t load this screen.")).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Proposals" }).click();
  await expect(page.getByText("Couldn’t load this screen.")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "The Birthday Party", exact: true })).toBeVisible();
});

test("the role stands beside the initials on a wide window and only in the menu on a phone", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "alternate" } });
  await page.goto("/#/birthday-party");
  const role = page.getByRole("banner").getByText("· Alternate", { exact: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(role).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(role).toBeHidden();
});

test("the Text screen follows who can read it", async ({ page }) => {
  await signIn(page);
  const json = await (await page.request.get("/data/snapshot.json")).json();
  let opened = false;
  await page.route("**/api/snapshot", (route) =>
    route.fulfill({ json: { ...json, visibility: opened ? "public" : "private", revision: json.revision + (opened ? 1 : 0) } }),
  );
  await page.route(
    (url) => url.pathname === "/api/passage-ideas" && url.searchParams.has("doc"),
    (route) => route.fulfill({ json: { dataVersion: json.revision + (opened ? 1 : 0), ideas: [] } }),
  );
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc").first()).toBeVisible();
  opened = true;
  const read = page.waitForResponse("**/api/snapshot");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  expect((await (await read).json()).visibility).toBe("public");
});
