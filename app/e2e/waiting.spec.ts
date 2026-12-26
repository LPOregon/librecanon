import { expect, test, type Locator, type Page } from "@playwright/test";
import { birthdayParty, mockRoster, mockWrites, nothingWaiting, patch, proposal, signIn } from "./helpers";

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
  const box = (await button.boundingBox())!;
  const contents = (await page.getByRole("button", { name: "Contents" }).boundingBox())!;
  expect(box.x).toBeGreaterThan(contents.x + contents.width);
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
    /^#8 was held over to 5 Jan(uary)? 2026$/,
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
  await expect(seven.getByRole("link", { name: "Open proposal" })).toBeVisible();
  later = true;
  await page.reload();
  // #7 was opened and has a new comment; #3a was filed since.
  await expect(since(page).getByRole("link")).toHaveCount(2);
  await expect(since(page)).toContainText("#7");
  await expect(since(page)).toContainText("#3a");
  await expect(seven.getByText("Updated")).toBeVisible();
  const counts = page.locator(".toc").getByText(/\d\s+updated/);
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
  const done = (await waiting(page)
    .getByRole("button", { name: /^Done: / })
    .boundingBox())!;
  const contents = (await page.getByRole("button", { name: "Contents" }).boundingBox())!;
  expect(done.x).toBeGreaterThan(contents.x + contents.width);
  expect(done.y).toBeLessThan(link.y + link.height);
});
