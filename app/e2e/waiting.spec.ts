import { expect, test, type Locator, type Page } from "@playwright/test";
import { birthdayParty, mockRoster, mockWrites, nothingWaiting, noteRow, patch, proposal, signIn } from "./helpers";

// The lines above the text (SPEC §9): what someone else put to this person, and what changed since their last visit.
const MEMBER = { name: "Jon Bell", roles: { "birthday-party": "member" } };
const CHAIR = { name: "Jeanne Sato", roles: { "birthday-party": "chair" } };
const PEOPLE = [
  { id: 1, name: "Jeanne Sato", role: "chair" },
  { id: 2, name: "Wren Ashby", role: "member" },
  { id: 3, name: "Jon Bell", role: "member" },
];
const waiting = (page: Page) => page.getByRole("group", { name: "Waiting for you" });
const since = (page: Page) => page.getByRole("group", { name: "Since your last visit" });
const said = (id: number, by: string, body: string) => ({ id, by, body, createdAt: "2026-11-15T20:00:00Z" });
const toText = async (page: Page) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc .line").first()).toBeVisible();
};

test("a comment that names you waits after you open it until you press Done, and stays cleared after a reload", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments = [said(70, "Wren Ashby", "Would this work, @Jon Bell?")];
    proposal(json, "8").comments = [said(80, "Jon Bell", "A note to myself, @Jon Bell.")];
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  await expect(waiting(page).getByRole("link")).toHaveText(["Wren Ashby named you in a comment on #7"]);
  await waiting(page).getByRole("link").click();
  await expect(page).toHaveURL(/#\/birthday-party\/text/);
  await expect(page.locator('.notes [data-comment="70"]').first()).toBeInViewport();
  // Reading is not answering: a question must not drop off the list by being opened.
  await page.reload();
  await expect(waiting(page).getByRole("link")).toHaveCount(1);
  await waiting(page).getByRole("button", { name: "Done: Wren Ashby named you in a comment on #7" }).click();
  await expect(waiting(page)).toContainText("Nothing is waiting for you.");
  await page.reload();
  await nothingWaiting(page);
});

/** On a phone a button above the text stays clear of the floating Contents button. */
async function clearOfContents(page: Page, button: Locator) {
  const floating = page.locator(".sel-btn");
  if (!(await floating.isVisible())) return; // hidden while it would lie over the lists
  const box = (await button.boundingBox())!;
  const contents = (await floating.boundingBox())!;
  expect(box.x >= contents.x + contents.width || contents.x + contents.width <= 0 || box.y + box.height <= contents.y).toBe(true);
}

test("Done passes the keyboard to the next line, and to the group after the last", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments = [said(70, "Wren Ashby", "Would this work, @Jon Bell?")];
    proposal(json, "8").comments = [said(80, "Wren Ashby", "And this, @Jon Bell?")];
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  const done = waiting(page).getByRole("button", { name: /^Done: / });
  await expect(done).toHaveCount(2);
  await done.first().focus();
  await page.keyboard.press("Enter");
  await expect(done).toHaveCount(1);
  await expect(done).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(waiting(page)).toContainText("Nothing is waiting for you.");
  await expect(waiting(page)).toBeFocused();
});

test("past five, four show and the rest fold, and Done in the opened list keeps its place when the fold goes", async ({ page }) => {
  await patch(page, (json) => {
    for (const id of ["1", "2", "3", "5", "6", "7"]) proposal(json, id).comments = [said(Number(id) * 10, "Wren Ashby", "@Jon Bell?")];
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  const links = waiting(page).getByRole("link");
  const done = waiting(page).getByRole("button", { name: /^Done: / });
  await expect(links).toHaveCount(4);
  await page.setViewportSize({ width: 360, height: 740 });
  const more = waiting(page).getByRole("button", { name: "2 more" });
  await more.scrollIntoViewIfNeeded();
  await clearOfContents(page, more);
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(waiting(page).getByRole("button", { name: "Show fewer" })).toHaveAttribute("aria-expanded", "true");
  await expect(links).toHaveCount(6);
  // Down to five, nothing folds: a fold never holds a single line.
  await done.nth(3).focus();
  await page.keyboard.press("Enter");
  await expect(links).toHaveCount(5);
  await expect(done.nth(3)).toBeFocused();
  await expect(waiting(page).getByText(/\d more/)).toHaveCount(0);
});

test("with the fold closed, the last Done that shows hands the keyboard to the one that moved up", async ({ page }) => {
  await patch(page, (json) => {
    for (const id of ["1", "2", "3", "5", "6", "7", "8"]) proposal(json, id).comments = [said(Number(id) * 10, "Wren Ashby", "@Jon Bell?")];
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  const done = waiting(page).getByRole("button", { name: /^Done: / });
  await expect(done).toHaveCount(4);
  await done.nth(3).focus();
  await page.keyboard.press("Enter");
  await expect(done).toHaveCount(4);
  await expect(done.nth(3)).toBeFocused();
  await expect(done.nth(3)).toHaveAccessibleName("Done: Wren Ashby named you in a comment on #6");
});

test("an opened fold stays open while the list is still past five", async ({ page }) => {
  await patch(page, (json) => {
    for (const id of ["1", "2", "3", "5", "6", "7", "8"]) proposal(json, id).comments = [said(Number(id) * 10, "Wren Ashby", "@Jon Bell?")];
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  await waiting(page).getByRole("button", { name: "3 more" }).click();
  const links = waiting(page).getByRole("link");
  await expect(links).toHaveCount(7);
  await waiting(page)
    .getByRole("button", { name: /^Done: / })
    .last()
    .click();
  await expect(links).toHaveCount(6);
  await waiting(page).getByRole("button", { name: "Show fewer" }).click();
  await expect(links).toHaveCount(4);
});

test("where names are hidden, answering on the proposal still clears the mention", async ({ page }) => {
  await patch(page, (json) => {
    json.visibility = "redacted";
    proposal(json, "7").comments = [said(70, "Anonymous", "Would this work, @Jon Bell?")];
    proposal(json, "8").comments = [said(80, "Anonymous", "And this, @Jon Bell?")];
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await mockWrites(page);
  await toText(page);
  await expect(waiting(page).getByRole("link")).toHaveCount(2);
  await page.goto("/#/birthday-party/p/7");
  await page.getByLabel("Add a comment").fill("Yes, it would.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
  await toText(page);
  await expect(waiting(page).getByRole("link")).toHaveCount(1);
  await expect(waiting(page).getByRole("link")).toContainText("#8");
});

test("two mentions whose numbers run together are both listed", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "1").comments = [said(112, "Wren Ashby", "Would this work, @Jon Bell?")];
    birthdayParty(json).proposals.push({
      ...proposal(json, "1"),
      id: "11",
      number: 99,
      comments: [said(12, "Wren Ashby", "And this, @Jon Bell?")],
    });
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  await expect(waiting(page).getByRole("link")).toHaveCount(2);
});

test("without the list of people, no name is read into a comment", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments = [said(70, "Wren Ashby", "Would this work, @Jon Bell?")];
  });
  await signIn(page, MEMBER);
  await page.route("**/api/members?*", (route) => route.fulfill({ status: 500, json: { error: "failed" } }));
  await toText(page);
  await expect(waiting(page)).toContainText("Couldn’t check who is named in comments.");
  await expect(waiting(page).getByRole("link")).toHaveCount(0);
});

test("opening the proposal's own page leaves the line; a later comment of one's own clears it", async ({ page }) => {
  let answered = false;
  await patch(page, (json) => {
    proposal(json, "7").comments = [
      said(70, "Wren Ashby", "Would this work, @Jon Bell?"),
      ...(answered ? [said(71, "Jon Bell", "It would.")] : []),
    ];
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await page.goto("/#/birthday-party/p/7");
  await expect(page.getByText("Would this work, @Jon Bell?")).toBeVisible();
  await toText(page);
  await expect(waiting(page).getByRole("link")).toHaveCount(1);
  answered = true;
  await page.reload();
  await nothingWaiting(page);
});

test("a comment on the adopted text that names you opens its card from the line", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  const snap = await (await page.request.get("/data/snapshot.json")).json();
  const doc = birthdayParty(snap).documents[0];
  const at = doc.base.text.split("\n").findIndex((l: string) => l.startsWith("A quorum of the Executive Committee"));
  const idea = {
    ideaId: "11111111-1111-4111-8111-111111111111",
    anchor: { docId: doc.id, sha: doc.base.sha, start: at, end: at + 1 },
    title: "Is this enough?",
    author: "Wren Ashby",
    filed: null,
    resolvedAt: null,
    mentionedAt: "2026-11-15T20:00:00.000Z",
    mentionedBy: "Wren Ashby",
  };
  const detail = {
    ...idea,
    question: "Is this enough, @Jon Bell?",
    draft: { title: "", sections: [], changes: [] },
    revisions: [{ revision: 1, editor: "Wren Ashby", reason: "", at: "2026-11-15T20:00:00.000Z" }],
  };
  await page.route("**/api/passage-ideas?*", (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.has("idea")
        ? { dataVersion: 1, idea: detail, replies: [], suggestions: [] }
        : { dataVersion: 1, ideas: [idea] },
    }),
  );
  await toText(page);
  await waiting(page).getByRole("link", { name: "Wren Ashby named you in a comment on “Is this enough?”" }).click();
  await expect(page.locator(".margin-card", { hasText: "Is this enough, @Jon Bell?" })).toBeVisible();
  await waiting(page)
    .getByRole("button", { name: /^Done: Wren Ashby/ })
    .click();
  await expect(waiting(page)).toContainText("Nothing is waiting for you.");
});

test("the chair is told of an open vote, a held-over item come due and an amendment to fold; a member is not", async ({ page }) => {
  await patch(page, (json) => {
    const adopted = birthdayParty(json).config.statuses.find((s: { id: string }) => s.id === "adopted");
    adopted.enables_fold = true;
    if (!adopted.applies_to.includes("amendment")) adopted.applies_to.push("amendment");
    proposal(json, "7").locked = true;
    proposal(json, "8").stateHistory = [{ event: "held-over", to: "2026-01-05", by: "Jeanne Sato", at: "2026-01-01T20:00:00Z" }];
    proposal(json, "3").stateHistory = [{ event: "held-over", to: "2999-01-05", by: "Jeanne Sato", at: "2026-01-01T20:00:00Z" }];
    Object.assign(proposal(json, "9"), { parentId: "2", status: "adopted", locked: true });
  });
  await signIn(page, CHAIR);
  await mockRoster(page, PEOPLE);
  await toText(page);
  await expect(waiting(page).getByRole("link")).toHaveText([
    "#9 is adopted and not yet folded into #2",
    "#7: the vote is open",
    /^#8 is due: held over to 5 Jan(uary)? 2026$/,
  ]);
  // An amendment has no note of its own: its row in its parent's is where the chair acts.
  await waiting(page).getByRole("link", { name: "#9 is adopted" }).click();
  await expect(page.locator('.margin-card[data-proposal-id="2"] [data-amendment="9"]').first()).toBeFocused();
  await expect(page).toHaveURL(/\/text$/);
  await signIn(page, MEMBER);
  await page.reload();
  await nothingWaiting(page);
});

test("what changed since the last visit is listed and counted, and Mark all as seen clears it", async ({ page }) => {
  let later = false;
  await patch(page, (json) => {
    if (later) proposal(json, "7").comments = [said(70, "Wren Ashby", "One more thought.")];
    else birthdayParty(json).proposals = birthdayParty(json).proposals.filter((p: { id: string }) => p.id !== "3a");
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  await nothingWaiting(page);
  await expect(since(page)).toHaveCount(0);
  const seven = page.locator('.notes .margin-card[data-proposal-id="7"]').first();
  await seven.locator(".note-head").click();
  await expect(seven.locator(".note-actions")).toBeVisible();
  later = true;
  await page.reload();
  // #7 was opened and has a new comment; #3a was filed since.
  await expect(since(page).getByRole("link")).toHaveCount(2);
  await expect(since(page)).toContainText("#7");
  await expect(since(page)).toContainText("#3a");
  await expect(seven.getByText("Updated")).toBeVisible();
  const counts = page.locator(".toc").getByText(/\d\s+proposals? updated/);
  await expect(counts.first()).toBeVisible();
  // On a phone the button stays clear of the floating Contents button.
  await page.setViewportSize({ width: 360, height: 740 });
  await clearOfContents(page, since(page).getByRole("button", { name: "Mark all as seen" }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await since(page).getByRole("button", { name: "Mark all as seen" }).click();
  await expect(since(page)).toHaveCount(0);
  await expect(page.locator("#content")).toBeFocused();
  await expect(counts).toHaveCount(0);
  await page.reload();
  await nothingWaiting(page);
  await expect(since(page)).toHaveCount(0);
});

test("past five, what changed since the last visit folds too", async ({ page }) => {
  let later = false;
  await patch(page, (json) => {
    // Numbered after the newest one seen, so each counts as new.
    if (!later) birthdayParty(json).proposals = birthdayParty(json).proposals.filter((p: { id: string }) => p.id === "1");
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  await nothingWaiting(page);
  later = true;
  await page.reload();
  const links = since(page).getByRole("link");
  await expect(links).toHaveCount(4);
  await since(page)
    .getByRole("button", { name: /^\d+ more$/ })
    .click();
  await expect.poll(() => links.count()).toBeGreaterThan(5);
  await since(page).getByRole("button", { name: "Mark all as seen" }).click();
  await expect(since(page)).toHaveCount(0);
});

test("a signed-out reader has neither line", async ({ page }) => {
  await toText(page);
  await expect(page.getByRole("group", { name: "Waiting for you", includeHidden: true })).toHaveCount(0);
  await expect(since(page)).toHaveCount(0);
});

test("the lines fit a 360 px screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await patch(page, (json) => {
    proposal(json, "7").comments = [said(70, "Wren Ashby", "Would this work, @Jon Bell?")];
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  await expect(waiting(page).getByRole("link")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("on a narrow phone a Done sits beside its line, clear of the floating Contents button", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await patch(page, (json) => {
    proposal(json, "7").comments = [said(70, "Wren Ashby", "Would this work, @Jon Bell?")];
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  const link = (await waiting(page).getByRole("link").boundingBox())!;
  const button = waiting(page).getByRole("button", { name: /^Done: / });
  const done = (await button.boundingBox())!;
  await clearOfContents(page, button);
  expect(done.y).toBeLessThan(link.y + link.height);
});

const mineOn = (page: Page, number: number) =>
  page.route("**/api/passage-ideas/activity?*", (route) =>
    route.fulfill({
      json: {
        items: new URL(route.request().url()).searchParams.get("numbers")!.split(",").includes(String(number))
          ? [{ number, suggestionId: "s1", open: true, mine: true, disposition: "open" }]
          : [],
        ownComments: [],
      },
    }),
  );

test("a filed idea and a withdrawal that took my suggestion are listed until Done, and the withdrawal is news", async ({ page }) => {
  let later = false;
  await patch(page, (json) => {
    if (!later) return;
    Object.assign(proposal(json, "8"), {
      state: "withdrawn",
      stateHistory: [{ id: "90", event: "withdraw", by: proposal(json, "8").author, date: "2026-12-20" }],
    });
  });
  await signIn(page, MEMBER);
  await mineOn(page, 16);
  await mockRoster(page, PEOPLE);
  const idea = {
    ideaId: "82468298-f890-4fd7-9b51-52c97dab8abc",
    title: "Notice",
    author: "Jon Bell",
    anchor: { docId: "bylaws", sha: "0".repeat(64), start: 3, end: 4 },
    resolvedAt: null,
    filed: { id: "7", number: 15 },
    filedForYou: true,
  };
  await page.route(
    (url) => url.pathname === "/api/passage-ideas" && url.searchParams.has("doc"),
    (route) => route.fulfill({ json: { dataVersion: 0, ideas: later ? [idea] : [] } }),
  );
  await toText(page);
  await nothingWaiting(page);
  later = true;
  await page.reload();
  await expect(waiting(page).getByRole("link")).toHaveText(["Your idea was filed as #7", "#8 was withdrawn with your suggestion on it"]);
  // Said once: the line above covers the news of it, and Done there settles both.
  await expect(since(page)).toHaveCount(0);
  await waiting(page).getByRole("button", { name: "Done: Your idea was filed as #7" }).click();
  await waiting(page).getByRole("button", { name: "Done: #8 was withdrawn with your suggestion on it" }).click();
  await expect(waiting(page)).toContainText("Nothing is waiting for you.");
  await page.reload();
  await nothingWaiting(page);
  await expect(since(page)).toHaveCount(0);
});

test("the withdraw warning names the amendment and the suggestions that go with it", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1 });
  });
  await signIn(page, { name: "Wren Ashby" });
  await mineOn(page, 1);
  await mockRoster(page, PEOPLE);
  await page.goto("/#/birthday-party/p/1");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Withdraw", exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole("dialog", { name: "Withdraw #1?" })).toContainText(
    "Withdrawing #1 also withdraws amendment #1a and closes 1 suggestion.",
  );
});

test("a note's Withdraw goes by way of the proposal page while a suggestion on it is open", async ({ page }) => {
  await signIn(page, { name: "Wren Ashby" });
  await mineOn(page, 15);
  await toText(page);
  const note = page.locator('.margin-card[data-proposal-id="7"]').first();
  await note.locator(".note-head").click();
  await expect(await noteRow(note, "Withdraw on its page", "link")).toBeVisible();
  await expect(note.getByRole("button", { name: "Withdraw proposal", exact: true })).toHaveCount(0);
});

test("the withdraw sheet holds Withdraw until the suggestions on it are counted", async ({ page }) => {
  await signIn(page, { name: "Wren Ashby" });
  let answer = () => {};
  const gate = new Promise<void>((done) => (answer = done));
  await page.route("**/api/passage-ideas/activity?*", async (route) => {
    await gate;
    await route.fulfill({ json: { items: [], ownComments: [] } });
  });
  await mockRoster(page, PEOPLE);
  await page.goto("/#/birthday-party/p/1");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Withdraw", exact: true }).filter({ visible: true }).click();
  const sheet = page.getByRole("dialog", { name: "Withdraw #1?" });
  await expect(sheet.getByText("Checking for suggested wording…")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Withdraw #1", exact: true })).toBeDisabled();
  answer();
  await expect(sheet.getByRole("button", { name: "Withdraw #1", exact: true })).toBeEnabled();
  await expect(sheet.getByText("Checking for suggested wording…")).toHaveCount(0);
});

for (const [state, reply] of [
  ["unanswered", undefined],
  ["failed", 500],
] as const)
  test(`a note's Withdraw goes by way of the proposal page while the suggestion read is ${state}`, async ({ page }) => {
    await signIn(page, { name: "Wren Ashby" });
    await page.route("**/api/passage-ideas/activity?*", (route) => (reply ? route.fulfill({ status: reply }) : undefined));
    await toText(page);
    const note = page.locator('.margin-card[data-proposal-id="7"]').first();
    await note.locator(".note-head").click();
    await expect(await noteRow(note, "Withdraw on its page", "link")).toBeVisible();
    await expect(note.getByRole("button", { name: "Withdraw proposal", exact: true })).toHaveCount(0);
  });

test("a note's Withdraw goes by way of the proposal page while an amendment under a decided one is open", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1"), { parentId: "7", depth: 1, state: "closed" });
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 2 });
  });
  await signIn(page, { name: "Wren Ashby" });
  await toText(page);
  const note = page.locator('.margin-card[data-proposal-id="7"]').first();
  await note.locator(".note-head").click();
  await expect(await noteRow(note, "Withdraw on its page", "link")).toBeVisible();
  await expect(note.getByRole("button", { name: "Withdraw proposal", exact: true })).toHaveCount(0);
});

test("a first visit does not call an old withdrawal news", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "8"), {
      state: "withdrawn",
      comments: [said(80, "Jon Bell", "Mine.")],
      stateHistory: [{ id: "90", event: "withdraw", by: proposal(json, "8").author, date: "2026-12-20" }],
    });
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  await nothingWaiting(page);
  await page.reload();
  await nothingWaiting(page);
  await expect(since(page)).toHaveCount(0);
});

test("a non-voting member's own suggestions are listed under Yours, each with its outcome", async ({ page }) => {
  await signIn(page, { name: "Nat Alternate", roles: { "birthday-party": "nonvoting" } });
  await page.route("**/api/passage-ideas/activity?*", (route) =>
    route.fulfill({
      json: {
        items: [
          { number: 15, suggestionId: "s1", open: false, mine: true, disposition: "accepted" },
          { number: 16, suggestionId: "s2", open: false, mine: true, disposition: "dismissed" },
          { number: 16, suggestionId: "s3", open: true, disposition: "open" },
        ],
        ownComments: [],
      },
    }),
  );
  const idea = {
    ideaId: "82468298-f890-4fd7-9b51-52c97dab8abc",
    title: "Say who calls it",
    author: "Nat Alternate",
    anchor: { docId: "bylaws", sha: "0".repeat(64), start: 3, end: 4 },
    resolvedAt: null,
    filed: null,
    mine: true,
    worded: true,
  };
  await page.route(
    (url) => url.pathname === "/api/passage-ideas" && url.searchParams.has("doc"),
    (route) => route.fulfill({ json: { dataVersion: 1, ideas: [idea] } }),
  );
  await toText(page);
  const rows = page.getByRole("group", { name: "Yours" }).getByRole("listitem");
  // The suggestion on #8 that is someone else's is not listed.
  await expect(rows).toHaveText([
    /^\s*Your suggested wording on #7\s*·\s+accepted into #7\s*$/,
    /^\s*Your suggested wording on #8\s*·\s+declined\s*$/,
    /^\s*Say who calls it\s*·\s+open\s*$/,
  ]);
});

test("in a set of two documents the empty line speaks only for the document on screen", async ({ page }) => {
  await patch(page, (json) => {
    json.sets.find((s: { id: string }) => s.id === "lp-national").proposals[0].comments = [
      said(70, "Wren Ashby", "Would this work, @Jon Bell?"),
    ];
  });
  await signIn(page, { name: "Jon Bell", roles: { "lp-national": "member" } });
  await mockRoster(page, PEOPLE);
  await page.goto("/#/lp-national/text");
  await waiting(page)
    .getByRole("button", { name: /^Done: Wren Ashby/ })
    .click();
  await expect(waiting(page)).toContainText("Nothing is waiting for you in this document.");
});

test("with nothing waiting there is no row above the text, and clearing the last item says so for that visit only", async ({ page }) => {
  await patch(page, (json) => (proposal(json, "7").comments = [said(70, "Wren Ashby", "Would this work, @Jon Bell?")]));
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toText(page);
  await waiting(page)
    .getByRole("button", { name: /^Done: Wren Ashby/ })
    .click();
  await expect(waiting(page)).toContainText("Nothing is waiting for you.");
  await page.reload();
  await nothingWaiting(page);
  await expect(page.getByRole("group", { name: "Waiting for you", includeHidden: true })).toHaveCount(0);
  await expect(page.getByText("Nothing is waiting for you")).toHaveCount(0);
});

test("a member with nothing waiting sees no Waiting for you row", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await nothingWaiting(page);
  await expect(page.getByText("Waiting for you", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Nothing is waiting for you")).toHaveCount(0);
});

test("a failed read of the unfiled wording is said, never that nothing is waiting", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await page.route(/\/api\/passage-ideas\?/, (route) => route.fulfill({ status: 500, json: {} }));
  await toText(page);
  await expect(waiting(page)).toContainText("Couldn’t check for suggested wording. Reload to try again.");
  await expect(waiting(page)).not.toContainText("Nothing is waiting for you");
  await expect(page.locator(".above[data-nothing-waiting]")).toHaveCount(0); // the sentence is not drawn at rest: this is what a wrong "all read" would set
});
