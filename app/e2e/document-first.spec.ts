import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

// #119 S1: a visitor opens a set on its adopted text.
test("the set picker opens the adopted text", async ({ page }) => {
  await page.goto("/#/");
  await page.getByRole("link", { name: /The Birthday Party.*proposals/ }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/text$/);
  await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
});

test("the nav lists the document first and Proposals stays at #/<set>", async ({ page }) => {
  await page.goto("/#/birthday-party");
  const links = page.getByRole("navigation", { name: "Main" }).getByRole("link");
  await expect(links.first()).toHaveAccessibleName("Bylaws");
  await expect(links.first()).toHaveAttribute("href", "#/birthday-party/text");
  await expect(links.nth(1)).toHaveText(/Proposals/);
  await expect(links.nth(1)).toHaveAttribute("aria-current", "page");
});

for (const [who, shown] of [["member", true], ["alternate", false]] as const) {
  test(`the text hint is ${shown ? "shown to" : "left out for"} ${who}`, async ({ page }) => {
    await signIn(page, { roles: { "birthday-party": who } });
    await page.goto("/#/birthday-party/text");
    await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
    await expect(page.getByText("Select text to comment or suggest wording.")).toHaveCount(shown ? 1 : 0);
  });
}

test("a signed-out visitor sees no selection hint", async ({ page }) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.getByText("Adopted text", { exact: true })).toBeVisible();
  await expect(page.getByText(/Select text to/)).toHaveCount(0);
});

test("with one set, #/ at any time lands on its text and Back does not bounce off it", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.sets = json.sets.filter((s: { id: string }) => s.id === "birthday-party");
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/birthday-party/p/1");
  await page.getByRole("banner").getByRole("link", { name: /LibreCanon/ }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/text$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/1$/);
});
