// Text: what waits and what is news above it, a copied link after an import, where notes and cards stand, and the visitor (SPEC §8, §9).
import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockRoster, mockWrites, ownerOf, patch, proposal, selectSentence, signIn } from "./helpers";

const MEMBER = { name: "Jon Bell", roles: { "birthday-party": "member" } };
const TEXT = "/#/birthday-party/text";
const waiting = (page: Page) => page.getByRole("group", { name: "Waiting for you" });
const since = (page: Page) => page.getByRole("group", { name: "Since your last visit" });
const notes = (page: Page, id: string) => page.locator(`.notes .margin-card[data-proposal-id="${id}"]`);
const activity = (page: Page, over: object = {}) =>
  page.route("**/api/passage-ideas/activity?*", (route) => route.fulfill({ json: { items: [], ownComments: [], ...over } }));
/** The record as a Worker serves it, so that the page knows it is not a static copy. */
const served = async (page: Page, fn: (json: any) => void) => {
  const json = await (await page.request.get("/data/snapshot.json")).json();
  await page.route("**/api/snapshot", (route) => {
    const copy = structuredClone(json);
    fn(copy);
    return route.fulfill({ json: copy });
  });
};

test("a changed role is said once above the text, and Done puts it away in both tabs", async ({ page, context }) => {
  let role = "member";
  const session = (on: Page) =>
    on.route("**/api/session", (route) =>
      route.fulfill({
        json: { name: "Jon Bell", admin: false, roles: { "birthday-party": role }, activityOwner: ownerOf("e2e@example.org") },
      }),
    );
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await signIn(tab, MEMBER);
    await activity(tab);
    await session(tab);
  }
  const line = "You are an alternate now: you can comment and suggest wording.";
  await page.goto(TEXT);
  await expect(waiting(page)).toBeVisible();
  await expect(page.getByText(line)).toHaveCount(0);
  role = "alternate";
  await page.reload();
  await other.goto(TEXT);
  await expect(other.getByText(line)).toBeVisible();
  await page.getByRole("status").filter({ hasText: line }).getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(line)).toHaveCount(0);
  await expect(other.getByText(line)).toHaveCount(0);
  await page.reload();
  await expect(waiting(page)).toBeVisible();
  await expect(page.getByText(line)).toHaveCount(0);
});

test("a comment on a proposal never opened here is news after the first visit, and following it puts it away", async ({ page }) => {
  let later = false;
  await patch(page, (json) => {
    if (later) proposal(json, "7").comments = [{ id: 70, by: "Wren Ashby", createdAt: "2027-01-02T00:00:00Z", body: "One more thought." }];
  });
  await signIn(page, { ...MEMBER, name: "Nobody Here" });
  await activity(page);
  await page.goto(TEXT);
  await expect(waiting(page)).toBeVisible();
  await expect(since(page)).toHaveCount(0);
  later = true;
  await page.reload();
  await expect(since(page)).toContainText(/#7 .*\s+·\s+1 new comment/);
  await since(page).getByRole("link", { name: /^#7 / }).click();
  await expect(notes(page, "7").first().locator(".note-head")).toBeFocused();
  await expect(since(page)).toHaveCount(0);
});

test("Update brings one's own proposal onto the current text from Waiting for you", async ({ page }) => {
  await patch(page, (json) => (proposal(json, "7").behind = { onto: "adopted", result: "rebased" }));
  const own = JSON.parse(await (await page.request.get("/data/snapshot.json")).text());
  await signIn(page, { ...MEMBER, name: proposal(own, "7").author });
  await activity(page);
  const sent = await mockWrites(page);
  await page.goto(TEXT);
  await waiting(page).getByRole("button", { name: "Update #7 to the current text" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ path: "/api/proposal/15/rebase", body: { set: "birthday-party", expectedRev: 1 } });
});

test("a copied link opens the same section after an import, and says so when it is gone", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  let change = (text: string) => text;
  await patch(page, (json) => {
    const base = birthdayParty(json).documents[0].base;
    base.text = change(base.text);
    birthdayParty(json).proposals = [];
  });
  await page.goto(TEXT);
  const heading = page.getByRole("heading", { name: "Sec. 2. Registered Members" });
  await page.getByRole("button", { name: "More about Sec. 2. Registered Members" }).click();
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(page.getByRole("status").getByText("Link copied.")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());

  const open = async () => {
    await page.goto("about:blank");
    await page.goto(link);
  };
  change = (text) =>
    text.replace("### Sec. 2. Registered Members", "### Sec. 2. Guests\n\nGuests may attend.\n\n### Sec. 3. Registered Members");
  await open();
  await expect(page.getByRole("heading", { name: "Sec. 3. Registered Members" })).toBeFocused();
  change = (text) => text.replace("### Sec. 2. Registered Members", "### Sec. 2. The Rolls");
  await open();
  await expect(page.getByText(/^This link was made to a section that is not in this text under that name\./)).toBeFocused();
  // A link made before links carried the heading's words still opens its line.
  change = (text) => text;
  await page.goto("about:blank");
  await page.goto(link.replace(/&at=[^&]*/, ""));
  await expect(heading).toBeFocused();
});

test("a withdrawn proposal can be restored where its note was", async ({ page }) => {
  const file = JSON.parse(await (await page.request.get("/data/snapshot.json")).text());
  let state = "open";
  await patch(page, (json) => {
    const p = proposal(json, "7");
    p.state = state;
    if (state === "withdrawn") p.stateHistory = [{ id: "90", event: "withdraw", by: p.author, date: "2026-12-30" }];
  });
  await signIn(page, { ...MEMBER, name: proposal(file, "7").author });
  await activity(page);
  await page.route("**/api/proposal/15/withdraw", (route) => {
    state = route.request().postDataJSON().action === "withdraw" ? "withdrawn" : "open";
    return route.fulfill({ status: 201, json: { ok: true, dataVersion: 2 } });
  });
  await page.goto(TEXT);
  const note = notes(page, "7").first();
  await note.locator(".note-head").click();
  await note.getByRole("button", { name: "Withdraw proposal", exact: true }).click();
  const restore = page.getByRole("button", { name: "Restore #7", exact: true });
  await expect(restore).toBeFocused();
  await expect(restore).toBeInViewport();
  await restore.click();
  await expect(restore).toHaveCount(0);
  await expect(note.locator(".note-head")).toBeFocused();
});

test("a visitor is told what they read, and a selection offers them nothing", async ({ page }) => {
  await served(page, (json) => (json.visibility = "redacted"));
  await page.route("**/api/session", (route) => route.fulfill({ status: 401, json: { error: "no-token" } }));
  await page.goto(TEXT);
  await expect(
    page.getByText(/You are reading the committee’s record\. Only committee members can comment or propose\.\s+Names are\s+hidden\./),
  ).toBeVisible();
  const line = (await page.locator(".doc .line").first().textContent())!.trim();
  await selectSentence(page, line);
  await page.waitForTimeout(300); // longer than the menu takes to open
  await expect(page.locator(".selection-menu")).toBeHidden();
});

test("suggested wording stands under its paragraph, never between a heading and the paragraph", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await activity(page);
  await mockRoster(page, []);
  const json = await (await page.request.get("/data/snapshot.json")).json();
  const { sha, text } = birthdayParty(json).documents[0].base;
  const lines: string[] = text.split("\n");
  const heading = lines.indexOf("### Sec. 2. Registered Members");
  const start = lines.findIndex((l, i) => i > heading && l.trim());
  const idea = {
    ideaId: "82468298-f890-4fd7-9b51-52c97dab8abc",
    title: "Say it shorter",
    author: "Nat",
    anchor: { docId: "bylaws", sha, start, end: start + 1 },
    at: "2026-12-30T10:00:00Z",
    replyCount: 0,
    resolvedAt: null,
    filed: null,
    changes: [{ docId: "bylaws", baseSha: sha, text: text.replace(lines[start]!, `${lines[start]} Shorter.`) }],
  };
  await page.route(
    (url) => url.pathname === "/api/passage-ideas" && url.searchParams.has("doc"),
    (route) => route.fulfill({ json: { dataVersion: 1, ideas: [idea] } }),
  );
  await patch(page, (record) => (birthdayParty(record).proposals = []));
  await page.goto(TEXT);
  const card = page.locator(`.cards [data-proposal-id="${idea.ideaId}"]`);
  const para = page.locator(`p[data-para^="${start}-"]`);
  await expect(card).toBeVisible();
  expect((await card.boundingBox())!.y).toBeGreaterThan((await para.boundingBox())!.y);
});

test("the document's name and the way to the other one stay on screen down the page", async ({ page }) => {
  await page.goto("/#/lp-national/text");
  const head = page.getByRole("navigation", { name: "Contents" }).getByRole("group", { name: "Text shown" });
  await expect(head).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 4000));
  await expect(head.getByRole("button", { name: "Libertarian Party Bylaws" })).toBeInViewport();
  await head.getByRole("button", { name: "Convention Special Rules of Order" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Convention Special Rules of Order" })).toBeVisible();
});

test("open versions are still open after a visit to Proposals", async ({ page }) => {
  await page.goto(TEXT);
  const stack = page.getByRole("button", { name: /proposed versions/ }).first();
  await stack.click();
  await expect(stack).toHaveAttribute("aria-expanded", "true");
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Proposals" }).click();
  await expect(page.locator(".doc:visible")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("button", { name: /proposed versions/ }).first()).toHaveAttribute("aria-expanded", "true");
});
