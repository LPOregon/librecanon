import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  birthdayParty,
  chooseSection,
  mockWrites,
  openMore,
  ownerOf,
  patch,
  proposal,
  selectSentence,
  signIn,
  signInUnlisted,
} from "./helpers";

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
  expect(await page.evaluate(() => sessionStorage.getItem("librecanon/return"))).toMatch(/^\{"hash":"#\/birthday-party\/p\/1","at":\d+\}$/);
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
        json: {
          name: "Reader",
          admin: false,
          roles: outcome === "lost access" ? {} : { "birthday-party": "alternate" },
          activityOwner: "a".repeat(64),
        },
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
      expect(sent[0]!.body).toEqual({ set: "birthday-party", number: 9, body, expectedVisibility: expect.any(String) });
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
  const source = dialog.getByRole("region", { name: "Preview of this proposal" });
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

/** The session ends without a sign-out: the next check, on a window focus, is refused. */
async function lapse(page: Page) {
  await page.route("**/api/session", (route) => route.fulfill({ status: 401, json: { error: "missing" } }));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
}
const drafts = (page: Page) =>
  page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("librecanon/draft/")) as [string, string][]);

test("a passage added after the session lapsed is kept under the person who opened the editor", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).click();
  await chooseSection(page.getByRole("dialog", { name: "New proposal" }), "Sec. 2. Local Chapters");
  await page.getByRole("button", { name: "Change this section", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  await expect(editor).toBeVisible();
  await lapse(page);
  await expect(editor.getByText("Your wording is kept.")).toBeVisible();
  await editor.getByRole("button", { name: "Add another change" }).click();
  await chooseSection(editor.getByRole("group", { name: "Add another change" }), "Sec. 5. Meetings");
  await editor.getByRole("button", { name: "Add a new section after it" }).click();
  await editor.getByLabel("Section wording").fill("Typed with no session.");
  await expect.poll(async () => (await drafts(page)).some(([, v]) => v.includes("Typed with no session."))).toBe(true);
  for (const [key] of await drafts(page)) expect(key.startsWith(`librecanon/draft/${ownerOf("e2e@example.org")}/`)).toBe(true);
});

for (const from of ["the list", "a proposal"] as const) {
  test(`an editor opened from ${from}'s chooser after the session lapsed keeps nothing in the browser and does not say it does`, async ({
    page,
  }) => {
    await signIn(page);
    // Amend asks for a place only when the proposal changes nothing yet.
    await patch(page, (json) => (proposal(json, "1").edits = {}));
    await page.goto(from === "the list" ? "/#/birthday-party" : "/#/birthday-party/p/1");
    const openChooser = () =>
      page
        .getByRole("button", { name: from === "the list" ? "New proposal" : "Amend", exact: true })
        .first()
        .click();
    // One dialog at a time: the chooser gives way to the editor.
    const chooser = page.locator("dialog[open]").last();
    const editor = chooser;
    await openChooser();
    await expect(chooser.getByRole("button", { name: /^Section / })).toBeVisible();
    const choose = async () => {
      await chooseSection(chooser, "Sec. 2. Local Chapters");
      await page.getByRole("button", { name: "Change this section", exact: true }).click();
    };
    const wording = editor.getByLabel(/^Your wording/).first();
    // A draft stored under an empty owner, on the very lines the editor opens: typed signed in, then moved.
    await choose();
    const adopted = await wording.inputValue();
    await wording.fill("Somebody else's words.");
    await expect.poll(async () => (await drafts(page)).length).toBe(1);
    const planted = (await drafts(page)).map(([k, v]) => [k.replace(ownerOf("e2e@example.org"), ""), v] as [string, string]);
    await page.reload();
    await page.evaluate((entries) => {
      for (const k of Object.keys(localStorage)) if (k.startsWith("librecanon/draft/")) localStorage.removeItem(k);
      for (const [k, v] of entries) localStorage.setItem(k, v);
    }, planted);
    await openChooser();

    await lapse(page);
    await choose();
    await expect(wording).toHaveValue(adopted);
    await wording.fill("Typed by nobody known.");
    await expect(editor.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(editor.getByText("Your wording is kept.")).toHaveCount(0);
    const warning = editor.getByText("This wording is not saved in this browser. Copy it before you sign in, reload or leave.");
    await expect(warning).toBeVisible();
    expect(await drafts(page)).toEqual(planted);
    // Signed in again from another tab: still nobody's draft, so the line stays.
    await signIn(page);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(editor.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
    await expect(warning).toBeVisible();
    await wording.fill("Typed after signing in.");
    expect(await drafts(page)).toEqual(planted);
  });
}

test("Sign out from the not-on-list banner asks first, then clears that person's drafts and nobody else's", async ({ page }) => {
  await signInUnlisted(page);
  await page.route("**/cdn-cgi/access/logout", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>out" }));
  const mine = `librecanon/draft/${ownerOf("stranger@example.org")}/birthday-party/bylaws/adopted/new/1-2/sha`;
  const theirs = `librecanon/draft/${"d".repeat(64)}/birthday-party/bylaws/adopted/new/1-2/sha`;
  await page.goto("/#/");
  await page.evaluate((keys) => keys.forEach((k) => localStorage.setItem(k, JSON.stringify({ text: "words" }))), [mine, theirs]);
  let asked = "";
  page.on("dialog", (dialog) => {
    asked = dialog.message();
    void dialog.accept();
  });
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/cdn-cgi/access/logout");
  expect(asked).toBe("Signing out discards your unsaved wording.");
  expect((await drafts(page)).map(([k]) => k)).toEqual([theirs]);
});

test("a comment left in a tab that was away while another tab signed out is gone when it comes back, and later words stay", async ({
  context,
}) => {
  const away = await context.newPage();
  const other = await context.newPage();
  for (const page of [away, other]) {
    await signIn(page);
    await page.route("**/cdn-cgi/access/logout", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>out" }));
    await page.goto("/#/birthday-party/p/1");
  }
  const comment = away.getByLabel("Add a comment");
  await comment.fill("private words");
  await away.reload();
  await expect(comment).toHaveValue("private words"); // nobody signed out: a reload keeps them
  await away.goto("about:blank");
  await other.locator("button.avatar").click();
  await other.locator("#person-menu").getByRole("button", { name: "Sign out" }).click();
  await other.waitForURL("**/cdn-cgi/access/logout");
  await away.goto("/#/birthday-party/p/1");
  await expect(comment).toHaveValue("");
  expect(await away.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain("private words");
  await comment.fill("words after signing in again");
  await away.reload();
  await expect(comment).toHaveValue("words after signing in again");
});

const loggedOut = (page: Page) =>
  page.route("**/cdn-cgi/access/logout", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>out" }));
const signOutFromMenu = async (page: Page) => {
  await page.locator("button.avatar").click();
  await page.locator("#person-menu").getByRole("button", { name: "Sign out" }).click();
};

test("a comment typed after signing in again, in a tab open through another tab's sign-out, survives a reload", async ({ context }) => {
  const other = await context.newPage();
  const open = await context.newPage();
  for (const page of [other, open]) {
    await signIn(page);
    await loggedOut(page);
    await page.goto("/#/birthday-party/p/1");
    await expect(page.locator("button.avatar")).toBeVisible();
  }
  await signOutFromMenu(other);
  await other.waitForURL("**/cdn-cgi/access/logout");
  await open.getByRole("banner").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(open.locator("button.avatar")).toBeVisible();
  const comment = open.getByLabel("Add a comment");
  await comment.fill("words after signing in again");
  await open.reload();
  await expect(comment).toHaveValue("words after signing in again");
});

test("Sign out asks first when a comment is typed and unsent, and not when the field was emptied", async ({ page }) => {
  await signIn(page);
  await loggedOut(page);
  await page.goto("/#/birthday-party/p/1");
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  });
  const comment = page.getByLabel("Add a comment");
  await comment.fill("half a thought");
  await signOutFromMenu(page);
  await expect.poll(() => asked).toEqual(["Signing out discards your unsaved wording."]);
  await expect(comment).toHaveValue("half a thought");
  await page.keyboard.press("Escape");
  await comment.fill("");
  await signOutFromMenu(page);
  await page.waitForURL("**/cdn-cgi/access/logout");
  expect(asked).toHaveLength(1);
});

test("a proposal opened before the session answers is not marked as read by the public", async ({ page }) => {
  await signIn(page);
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/session", async (route) => {
    await held;
    await route.fallback();
  });
  const asked = page.waitForRequest("**/api/session");
  await page.goto("/#/birthday-party/p/1");
  await asked;
  await expect(page.getByRole("heading", { name: "Discussion" })).toBeVisible();
  answer();
  const marks = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("librecanon:activity:")));
  await expect.poll(async () => (await marks()).some((k) => k.includes(ownerOf("e2e@example.org")))).toBe(true);
  expect((await marks()).filter((k) => k.includes(":public:"))).toEqual([]);
});

test("a record that arrives after a focus check was refused is not shown", async ({ page }) => {
  await page.route("**/api/session", (route) => route.fulfill({ status: 401, json: { error: "missing" } }));
  let deliver!: () => void;
  const held = new Promise<void>((resolve) => (deliver = resolve));
  let reads = 0;
  await page.route("**/api/snapshot", async (route) => {
    if (reads++ > 0) return route.fulfill({ status: 401, json: { error: "missing" } });
    const record = await page.request.get("/data/snapshot.json");
    await held;
    await route.fulfill({ json: await record.json() });
  });
  await page.route("**/api/version", (route) => route.fulfill({ status: 401, json: { error: "missing" } }));
  const first = page.waitForRequest("**/api/snapshot");
  await page.goto("/#/birthday-party/p/1");
  await first;
  const refused = page.waitForResponse((r) => r.url().endsWith("/api/snapshot") && r.status() === 401);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refused;
  deliver();
  await expect(page.getByText("You cannot read this committee’s record right now.")).toBeVisible();
  await expect(page.locator(".doc")).toHaveCount(0);
});
