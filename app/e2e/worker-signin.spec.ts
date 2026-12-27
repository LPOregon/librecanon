import { expect, test, type Locator } from "@playwright/test";
import { birthdayParty, mockWrites, patch, proposal, selectSentence, signIn, openMore } from "./helpers";

function selectPassage(locator: Locator) {
  return locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    return el.textContent!.trim();
  });
}

test("worker Sign in stays on the route and shows the name", async ({ page }) => {
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "chair@example.org" } }));
  let sessionStatus = 403;
  await page.route("**/api/session", (route) =>
    route.fulfill({ status: sessionStatus, json: { name: "Chair", admin: false, roles: { "birthday-party": "chair" } } }),
  );
  // The button shows before the first answer is in: under load that request would otherwise meet the 200 below and sign in unasked.
  const refused = page.waitForResponse("**/api/session");
  await page.goto("/#/birthday-party/combine?sel=2,3");
  await refused;
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  sessionStatus = 200;
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/combine\?sel=2,3/);
  await expect(page.getByRole("button", { name: /signed in as chair/i })).toBeVisible();
});

test("an old join link is just the set: there is no Join screen", async ({ page }) => {
  await page.goto("/#/birthday-party/join");
  await expect(page.getByRole("heading", { name: "The Birthday Party", exact: true })).toBeVisible();
  await expect(page.getByLabel("Personal access token", { exact: true })).toHaveCount(0);
});

test("Sign in for someone Access has not signed in goes to /api/login, keeping the route to come back to", async ({ page }) => {
  let login = 0;
  await page.route("**/api/whoami", (route) => route.fulfill({ status: 401, json: { error: "missing" } }));
  await page.route("**/api/session", (route) => route.fulfill({ status: 401, json: { error: "missing" } }));
  await page.route("**/api/login", (route) => {
    login += 1;
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Access</title>login" });
  });
  await page.goto("/#/birthday-party/p/1");
  await page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true }).click();
  // The browser leaves for /api/login; the stash it wrote first is still there on the other side (same origin).
  await page.waitForURL("**/api/login");
  expect(login).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem("librecanon/return"))).toBe(JSON.stringify({ hash: "#/birthday-party/p/1" }));
});

test("the route stashed before sign-in is restored when the app returns without it", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { name: "Choose a document set" })).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("librecanon/return", JSON.stringify({ hash: "#/birthday-party/p/2" })));
  await page.reload();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/2$/);
});

test("signed-in non-member sees the list message, not a join link", async ({ page }) => {
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "friend@example.org" } }));
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Friend", admin: false, roles: {} } }));
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByText("You are not on this committee's list; ask the chair")).toBeVisible();
  await expect(page.getByRole("button", { name: "Post comment" })).toHaveCount(0);
});

test("expired session clears rights but keeps the draft", async ({ page }) => {
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "chair@example.org" } }));
  let sessionStatus = 200;
  await page.route("**/api/session", (route) =>
    route.fulfill({ status: sessionStatus, json: { name: "Chair", admin: false, roles: { "birthday-party": "chair" } } }),
  );
  await page.goto("/#/birthday-party/p/1");
  await page.getByLabel("Add a comment").fill("keep me");
  sessionStatus = 403;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveCount(0);
  sessionStatus = 200;
  await page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Add a comment")).toHaveValue("keep me");
});

test("member of one set sees the list message on another set", async ({ page }) => {
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "member@example.org" } }));
  await page.route("**/api/session", (route) =>
    route.fulfill({ json: { name: "Member", admin: false, roles: { "birthday-party": "member" } } }),
  );
  await page.goto("/#/lp-national/p/4");
  await expect(page.getByText("You are not on this committee's list; ask the chair")).toBeVisible();
});

test("tray sign-in stays on the proposal and shows the name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "chair@example.org" } }));
  let sessionStatus = 403;
  await page.route("**/api/session", (route) =>
    route.fulfill({ status: sessionStatus, json: { name: "Chair", admin: false, roles: { "birthday-party": "chair" } } }),
  );
  await page.goto("/#/birthday-party/p/1");
  const trayButton = page.locator(".tray").getByRole("button", { name: "Sign in to take part" });
  await expect(trayButton).toBeVisible();
  sessionStatus = 200;
  await trayButton.click();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/1$/);
  await expect(page.getByRole("button", { name: /signed in as chair/i })).toBeVisible();
});

test("Text sign-in in place opens the selected passage once", async ({ page }) => {
  const text = "A quorum of the Executive Committee is one-fourth of its members.";
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email: "member@example.org" } }));
  let signedIn = false;
  const member = { name: "Member", admin: false, roles: { "birthday-party": "member" }, activityOwner: "a".repeat(64) };
  await page.route("**/api/session", (route) => route.fulfill({ status: signedIn ? 200 : 401, json: member }));
  await page.goto("/#/birthday-party/text");
  await selectSentence(page, text);
  signedIn = true;
  await page.locator(".selection-menu").getByRole("button", { name: "Change this" }).click();
  const editor = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await expect(editor).toHaveValue(new RegExp(text.replaceAll(".", "\\.")));
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(editor).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("button", { name: /signed in as member/i })).toBeVisible();
  await expect(editor).toHaveCount(0);
});

for (const outcome of ["comment", "changed source", "lost access"] as const) {
  test(`Proposal passage sign-in handles ${outcome}`, async ({ page }) => {
    const sent = await mockWrites(page);
    let returning = false;
    await patch(page, (json) => {
      if (returning && outcome === "changed source") {
        json.revision++;
        proposal(json, "4.2").revision++;
      }
    });
    await page.route("**/api/whoami", (route) => route.fulfill({ status: 401, json: {} }));
    await page.route("**/api/session", (route) =>
      route.fulfill({
        status: returning ? 200 : 401,
        json: { name: "Reader", admin: false, roles: outcome === "lost access" ? {} : { "birthday-party": "alternate" } },
      }),
    );
    await page.route("**/api/login", (route) => {
      returning = true;
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Access</title>" });
    });
    await page.goto("/#/birthday-party/p/4.2");
    const quote = await selectPassage(page.locator(".doc .hunk p").filter({ hasText: "Every member who was registered" }).first());
    await page.getByRole("button", { name: "Sign in to amend or comment" }).click();
    await page.waitForURL("**/api/login");
    await page.goto("/");
    await expect(page).toHaveURL(/#\/birthday-party\/p\/4\.2$/);
    const menu = page.getByRole("group", { name: "Selected passage actions" });
    if (outcome === "comment") {
      await expect(menu.getByRole("button", { name: "Comment", exact: true })).toBeVisible();
      await expect(menu.getByRole("button", { name: /Amend/ })).toHaveCount(0);
      await menu.getByRole("button", { name: "Comment", exact: true }).click();
      const field = page.getByLabel("Add a comment");
      await expect(field).toBeFocused();
      expect(await field.inputValue()).toContain(quote);
      expect(await field.inputValue()).toMatch(/^> /);
      await expect(menu).toHaveCount(0);
      expect(await page.evaluate(() => sessionStorage.getItem("librecanon/return"))).toBeNull();
      const body = `${await field.inputValue()}I support this wording.`;
      await field.fill(body);
      await page.getByRole("button", { name: "Post comment" }).click();
      await expect.poll(() => sent.length).toBe(1);
      expect(sent[0]).toMatchObject({ path: "/api/comment" });
      expect(sent[0]!.body).toEqual({ set: "birthday-party", number: 9, body });
    } else {
      await expect(
        page.getByText(outcome === "lost access" ? /not on this committee's list/ : /Select the passage again/).first(),
      ).toBeVisible();
      await expect(menu).toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  });
}

test("Combined Amend after Access keeps picked sources, blank and insertion order", async ({ page }) => {
  let revised = false;
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.documents[0].base = { sha: "resume-fixture", text: "# Article\nThe committee meets.\nMembers vote.\n" };
    const a = proposal(json, "2");
    const b = proposal(json, "6");
    a.edits = { bylaws: [[2, 2, ["The first addition."]]] };
    b.edits = { bylaws: [[2, 2, ["The second addition costs [[X]] dollars."]]] };
    b.blanks = { X: { label: "Cost", candidates: ["10", "25"] } };
    if (revised) {
      json.revision++;
      b.revision++;
    }
  });
  let signedIn = true;
  await page.route("**/api/whoami", (route) => route.fulfill({ status: 401, json: {} }));
  await page.route("**/api/session", (route) =>
    route.fulfill({ status: signedIn ? 200 : 401, json: { name: "Member", admin: false, roles: { "birthday-party": "member" } } }),
  );
  await page.route("**/api/login", (route) => {
    signedIn = true;
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Access</title>" });
  });
  const url = "/#/birthday-party/combine?sel=2,6&order=6>2&blank.6.X=25";
  const dialog = page.getByRole("dialog", { name: "Amend #2" });
  const source = dialog.getByRole("region", { name: "Preview of this motion" });
  const insertion = page.locator(".doc ins").filter({ hasText: "The first addition." });
  await page.goto(url);
  await expect(page.getByRole("button", { name: /signed in as member/i })).toBeVisible();
  await selectPassage(insertion);
  await openMore(page);
  await page.getByRole("button", { name: "Amend #2", exact: true }).click();
  await expect(source).toContainText(/The second addition costs 25 dollars\.[\s\S]*The first addition\./);
  const original = await dialog.getByLabel("Your wording").first().inputValue();
  signedIn = false;
  await page.reload();
  await selectPassage(insertion);
  await page.getByRole("button", { name: "Sign in to amend or comment" }).click();
  await page.waitForURL("**/api/login");
  await page.goto("/");
  await expect(page).toHaveURL(/sel=2,6&order=6(?:>|%3E)2&blank\.6\.X=25/);
  await page.getByRole("group", { name: "Selected passage actions" }).getByRole("button", { name: "Amend #2", exact: true }).click();
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue(original);
  await expect(source).toContainText(/The second addition costs 25 dollars\.[\s\S]*The first addition\./);

  signedIn = false;
  await page.reload();
  await selectPassage(insertion);
  await page.getByRole("button", { name: "Sign in to amend or comment" }).click();
  await page.waitForURL("**/api/login");
  revised = true;
  await page.goto("/");
  await expect(page.getByText(/Select the passage again/)).toBeVisible();
  await expect(page.getByRole("group", { name: "Selected passage actions" })).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
});
