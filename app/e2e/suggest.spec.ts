import { expect, test, type Locator, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { effectiveText } from "../core/edit/draft";
import { linesOfWording } from "../core/edit/split";
import { birthdayParty, mockRoster, mockWrites, nothingWaiting, patch, pressEnterMid, proposal, recordAction, signIn } from "./helpers";

// Slice 2 of two-verbs, suggesting (SPEC §9): typing on someone else's proposal suggests a change to its author.
const MEMBER = { name: "Jon Bell", roles: { "birthday-party": "member" } };
const AUTHOR = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const CHAIR = { name: "Jeanne Sato", roles: { "birthday-party": "chair" } };
const NAT = { name: "Nat Alternate", roles: { "birthday-party": "nonvoting" } };
const PEOPLE = [
  { id: 1, name: "Jeanne Sato", role: "chair" },
  { id: 2, name: "Wren Ashby", role: "member" },
  { id: 3, name: "Jon Bell", role: "member" },
  { id: 4, name: "Nat Alternate", role: "nonvoting" },
];

const field = (page: Page) => page.getByRole("textbox", { name: "Wording of this paragraph" });
const card = (page: Page) => page.getByRole("region", { name: "Your change" });
const note = (page: Page) => page.locator('.margin-card[data-proposal-id="7"]').first();
const part = (page: Page) => note(page).getByRole("region", { name: "Suggested wording for #7" });
const waiting = (page: Page) => page.getByRole("group", { name: "Waiting for you" });
const send = (page: Page) => card(page).getByRole("button", { name: "Suggest to Wren Ashby" });
const toText = async (page: Page) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
};
const typeOn7 = async (page: Page) => {
  await page.locator('.doc ins[data-owners="7"]').first().click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).not.toHaveAttribute("readonly");
};
const retype = async (page: Page, from: string, to: string) => {
  const was = await field(page).inputValue();
  expect(was).toContain(from);
  await field(page).fill(was.replace(from, to));
};
const openNote = async (page: Page) => {
  const head = note(page).locator(".note-head");
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await expect(part(page)).toBeVisible();
};

/** The paragraph #7 changes, as #7 leaves it: one sentence to a line, the way the Worker keeps it. */
const wording = [
  "Regular meetings of the Executive Committee are held in January, April, July, and October on dates the Chair sets.",
  "The Chair or any three members of the Executive Committee may call a special meeting.",
  "Ten days or more before any meeting, the Secretary shall send notice to every sustaining and emeritus member of the Party.",
  "A quorum of the Executive Committee is one-fourth of its members.",
].join("\n");
/** Where a suggestion made elsewhere was written: one sentence of the paragraph #7 changes, which #7 leaves alone. */
const written = {
  sourceRev: 1,
  range: { docId: "bylaws", sha: "x", start: 153, end: 154 },
  excerpt: "The Chair or any three members of the Executive Committee may call a special meeting.",
};
type How = 201 | 401 | "locked" | "stale" | "lost" | "never";
type ReviewHow = 201 | 401 | "stale" | "lost";
const isLocked = { now: false };
/** The committee starts considering #7: the record says so at once, the page when it next rereads its data (after any answer to a write). */
const considering = async (page: Page) => {
  isLocked.now = false;
  await patch(page, (json) => {
    proposal(json, "7").locked = isLocked.now;
  });
};
/** The suggestions of #7 as the Worker would keep them, for the reader `me`; `answers` says how each POST of a suggestion ends. */
async function suggestions(page: Page, me: string, answers: How[] = [], reviewAnswers: ReviewHow[] = []) {
  const author = me === "Wren Ashby";
  const reviews = () => author || (state.proposer === null && me === CHAIR.name);
  /** #7 on the record: its revision, and null once its author can no longer answer, so the chair does. */
  const state: { rev: number; proposer: string | null } = { rev: 1, proposer: author ? "self" : "other" };
  const held: any[] = [];
  const sent: any[] = [];
  const reviewed: any[] = [];
  const add = (body: any, author: string, more = {}) =>
    held.push({
      suggestionId: body.suggestionId,
      sourceRev: body.sourceRev,
      range: body.range,
      excerpt: body.excerpt ?? wording,
      replacement: body.replacement,
      author,
      at: "2026-12-01T12:00:00Z",
      disposition: "open",
      reviewedBy: null,
      reviewedAt: null,
      appliedRev: null,
      offeredId: null,
      ...more,
    });
  await page.route("**/api/passage-ideas?*", (route) => {
    // The screen also reads the document's ideas here.
    if (new URL(route.request().url()).searchParams.has("doc")) return route.fulfill({ json: { dataVersion: 1, ideas: [] } });
    return route.fulfill({
      json: {
        dataVersion: 1,
        idea: null,
        revision: state.rev,
        wordingFrom: state.rev,
        lock: "draft",
        proposer: state.proposer,
        canEdit: reviews(),
        canDismiss: reviews(),
        canFile: false,
        canResolve: false,
        canSuggest: true,
        replies: [],
        suggestions: held.map((s) => ({ ...s, ...(s.author === me && { mine: true }) })),
      },
    });
  });
  await page.route("**/api/passage-ideas/activity?*", (route) =>
    route.fulfill({
      json: {
        items: held.map((s) => ({
          number: 15,
          suggestionId: s.suggestionId,
          open: s.disposition === "open" && !s.offeredId,
          disposition: s.disposition,
          ...(s.offeredId && { offered: true }),
          ...(s.author === me && { mine: true }),
          ...(reviews() && { author: s.author }),
        })),
        ownComments: [],
      },
    }),
  );
  await page.route("**/api/wording-suggestions", (route) => {
    const body = route.request().postDataJSON();
    const how = answers[sent.length] ?? 201;
    sent.push(body);
    if (how === "never") return route.abort();
    if (how === 401) return route.fulfill({ status: 401, json: { error: "signed-out" } });
    if (how === "stale") return route.fulfill({ status: 409, json: { error: "stale-suggestion" } });
    if (how === "locked") {
      isLocked.now = true;
      return route.fulfill({ status: 409, json: { error: "locked" } });
    }
    // The Worker keeps whole lines, one sentence to a line.
    if (!held.some((s) => s.suggestionId === body.suggestionId))
      add({ ...body, replacement: linesOfWording(body.replacement).join("\n") }, me);
    return how === "lost" ? route.abort() : route.fulfill({ status: 201, json: { ok: true, suggestionId: body.suggestionId } });
  });
  await page.route("**/api/wording-suggestions/*/review", async (route) => {
    const body = route.request().postDataJSON();
    const s = held.find((x) => route.request().url().includes(x.suggestionId));
    reviewed.push(body);
    const how = reviewAnswers[reviewed.length - 1];
    if (how === 401) return route.fulfill({ status: 401, json: { error: "signed-out" } });
    if (how === "stale") return route.fulfill({ status: 409, json: { error: "stale-revision" } });
    if (s.disposition !== "open") return route.fulfill({ status: 409, json: { error: "suggestion-reviewed" } });
    if (body.action === "accept") {
      state.rev++;
      await patch(page, (json) => {
        proposal(json, "7").revision = state.rev;
        json.revision += state.rev;
      });
    }
    Object.assign(s, {
      disposition: body.action === "accept" ? "accepted" : "dismissed",
      reviewedBy: me,
      reviewedAt: "2026-12-02T12:00:00Z",
      ...(body.action === "accept" && { appliedRev: state.rev }),
    });
    if (how === "lost") return route.abort();
    return route.fulfill({ json: { ok: true, suggestionId: s.suggestionId, revision: state.rev } });
  });
  await page.route("**/api/wording-suggestions/*/withdraw", (route) => {
    held.find((x) => route.request().url().includes(x.suggestionId)).disposition = "withdrawn";
    return route.fulfill({ json: { ok: true } });
  });
  return { held, sent, reviewed, add, state };
}

const start = async (page: Page, who: typeof MEMBER, answers: How[] = [], reviewAnswers: ReviewHow[] = []) => {
  await signIn(page, who);
  await mockRoster(page, PEOPLE);
  const posts = await mockWrites(page);
  const kept = await suggestions(page, who.name, answers, reviewAnswers);
  return { ...kept, posts };
};

test("typing on someone else's proposal sends its author one suggestion, for the whole paragraph", async ({ page }) => {
  const { sent } = await start(page, MEMBER);
  await toText(page);
  await typeOn7(page);
  await expect(page.getByText("You are typing on Wren Ashby's wording in #7.")).toBeVisible();
  await expect(card(page)).toContainText("This goes to Wren Ashby as suggested wording. #7 changes only if they accept it.");
  await expect(card(page)).toContainText("Only people on the committee will see this.");
  await expect(send(page)).toBeDisabled();
  await retype(page, "Ten days", "Twenty days");
  expect(sent).toHaveLength(0);
  const words = await field(page).inputValue();
  await send(page).click();
  await expect(page.getByText("Sent to Wren Ashby.")).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await expect(note(page)).toContainText(/Your suggestion .*is waiting\./);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ set: "birthday-party", target: { number: 15 }, sourceRev: 1, replacement: words });
  expect(sent[0].range).toMatchObject({ docId: "bylaws", start: expect.any(Number), end: expect.any(Number) });
  // The paragraph's lines, one sentence a line.
  expect(sent[0].range.end - sent[0].range.start).toBeGreaterThanOrEqual(1);
});

test("a reload before the send keeps the words", async ({ page }) => {
  const { sent } = await start(page, MEMBER);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  await page.reload();
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await typeOn7(page);
  await expect(field(page)).toHaveValue(/Twenty days/);
  await send(page).click();
  await expect(page.getByText("Sent to Wren Ashby.")).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("a lost answer is settled from the record, with no second suggestion", async ({ page }) => {
  const { sent, held } = await start(page, MEMBER, ["lost"]);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  await send(page).click();
  await expect.poll(() => sent.length).toBe(1);
  await page.reload();
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await page.locator('.doc ins[data-owners="7"]').first().click();
  await expect(page.getByText("Sent to Wren Ashby.")).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  expect(sent).toHaveLength(1);
  expect(held).toHaveLength(1);
});

test("a send that never landed goes again under the same id", async ({ page }) => {
  const { sent, held } = await start(page, MEMBER, ["never"]);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  await send(page).click();
  await expect.poll(() => sent.length).toBe(1);
  await page.reload();
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await typeOn7(page);
  await expect(field(page)).toHaveValue(/Twenty days/);
  await expect(send(page)).toBeEnabled();
  await send(page).click();
  await expect(page.getByText("Sent to Wren Ashby.")).toBeVisible();
  expect(sent.map((s) => s.suggestionId)).toEqual([sent[0].suggestionId, sent[0].suggestionId]);
  expect(held).toHaveLength(1);
});

test("a proposal that changed underneath keeps the words, with nothing sent", async ({ page }) => {
  const { held } = await start(page, MEMBER, ["stale"]);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  await send(page).click();
  await expect(card(page).getByRole("alert").first()).toContainText("#7 changed while you were typing. Your words are kept.");
  await expect(card(page).getByRole("link", { name: "Open #7" })).toBeVisible();
  await expect(field(page)).toHaveValue(/Twenty days/);
  await expect(send(page)).toBeDisabled();
  expect(held).toHaveLength(0);
});

test("a vote that opens while a suggestion is typed never turns it into a public amendment", async ({ page }) => {
  await considering(page);
  const { sent, held, posts } = await start(page, MEMBER, ["locked"]);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  await send(page).click();
  await expect(card(page)).toContainText("#7 no longer takes suggestions. Your words are kept, and nothing was sent.");
  await expect(card(page).getByRole("button", { name: "Propose as an amendment", exact: true })).toHaveCount(0);
  await expect(card(page).getByRole("alert")).not.toHaveCount(0);
  await card(page).getByRole("button", { name: "Propose as an amendment instead" }).click();
  await expect(field(page)).toHaveValue(/Twenty days/);
  await expect(field(page)).toBeFocused();
  // What was refused was the suggestion, not the amendment these words are now.
  await expect(card(page).getByRole("alert")).toHaveCount(0);
  expect(posts.filter((s) => s.path === "/api/propose")).toHaveLength(0);
  await card(page).getByRole("button", { name: "Propose as an amendment", exact: true }).click();
  await expect(page.getByText("Proposed as amendment #A.")).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(held).toHaveLength(0);
});

test("words typed as a suggestion are found again after a reload into a vote, and a lost answer is settled first", async ({ page }) => {
  await considering(page);
  const { sent, held, posts } = await start(page, MEMBER, ["lost"]);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  await send(page).click();
  await expect.poll(() => sent.length).toBe(1);
  isLocked.now = true;
  await page.reload();
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await page.locator('.doc ins[data-owners="7"]').first().click();
  await expect(page.getByText(/^Sent( to Wren Ashby)?\.$/)).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  expect(held).toHaveLength(1);
  expect(posts.filter((s) => s.path === "/api/propose")).toHaveLength(0);
});

test("a second tab sends the same suggestion, not another", async ({ page, context }) => {
  const { sent, held } = await start(page, MEMBER, ["never"]);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  await send(page).click();
  await expect.poll(() => sent.length).toBe(1);
  const second = await context.newPage();
  const there = await start(second, MEMBER);
  await toText(second);
  await typeOn7(second);
  await expect(field(second)).toHaveValue(/Twenty days/);
  await send(second).click();
  await expect(second.getByText("Sent to Wren Ashby.")).toBeVisible();
  expect(there.sent.map((s) => s.suggestionId)).toEqual([sent[0].suggestionId]);
  expect(held).toHaveLength(0);
});

test("a session that ends on the way keeps the words and sends nothing more", async ({ page }) => {
  const { sent, held } = await start(page, MEMBER, [401]);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  await send(page).click();
  await expect(page.getByText("You are signed out. Your words are kept: sign in again to send them.")).toBeVisible();
  await expect(field(page)).toHaveValue(/Twenty days/);
  expect(sent).toHaveLength(1);
  expect(held).toHaveLength(0);
});

test("the author accepts a suggestion in the note, and it stops waiting", async ({ page }) => {
  const { add, reviewed } = await start(page, AUTHOR);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  await toText(page);
  const row = waiting(page).getByRole("link", { name: "Nat Alternate suggested a change to your #7" });
  await expect(row).toHaveCount(1);
  await row.click();
  await openNote(page);
  await expect(part(page)).toContainText("Nat Alternate suggested a change");
  await expect(part(page).getByRole("button", { name: "Accept", exact: true })).toHaveAttribute(
    "title",
    "Make the suggested wording the wording of your #7.",
  );
  await expect(part(page).locator("ins")).toContainText("kept");
  await part(page).getByRole("button", { name: "Accept" }).click();
  await expect(page.getByText("#7 now has Nat Alternate’s wording.")).toBeVisible();
  await expect(part(page)).toContainText("This wording was suggested by Nat Alternate.");
  await expect(waiting(page).getByRole("link")).toHaveText(["#4.3 conflicts with your #4.2"]);
  expect(reviewed).toEqual([{ set: "birthday-party", expectedRev: 1, action: "accept" }]);
});

test("an open Accept step closes when the words the suggestion was written on move under it", async ({ page }) => {
  let moved = false;
  await patch(page, (json) => {
    proposal(json, "8").parentId = "7";
    if (moved) proposal(json, "7").edits.bylaws.unshift([153, 154, ["The Chair may call a special meeting."]]);
  });
  const { add } = await start(page, AUTHOR);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  await toText(page);
  await openNote(page);
  await part(page).getByRole("button", { name: "Accept" }).click();
  await expect(part(page).getByRole("button", { name: "Cancel" })).toBeVisible();
  // Any answered write rereads the page's data: a comment here stands for it.
  moved = true;
  await note(page).getByRole("button", { name: "Comment on #7" }).click();
  await page.getByLabel("Add a comment").fill("Noted.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(part(page).getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await expect(part(page).getByRole("button", { name: "Accept" })).toHaveCount(0);
  await expect(part(page).getByRole("button", { name: "Decline" })).toBeVisible();
});

test("accepting a suggestion that puts a pending amendment out of date says so first", async ({ page }) => {
  // The fixture has no amendments: #8 stands in for one of #7's.
  await patch(page, (json) => {
    proposal(json, "8").parentId = "7";
  });
  const { add, reviewed } = await start(page, AUTHOR);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  await toText(page);
  await openNote(page);
  await part(page).getByRole("button", { name: "Accept" }).click();
  await expect(part(page).getByRole("alert")).toHaveText("This puts amendment #8 out of date. It will need to be updated.");
  expect(reviewed).toHaveLength(0);
  await part(page).getByRole("button", { name: "Accept" }).click();
  await expect(page.getByText("#7 now has Nat Alternate’s wording.")).toBeVisible();
});

test("the warning step closes when no amendment is put out of date any longer", async ({ page }) => {
  let gone = false;
  await patch(page, (json) => {
    if (!gone) proposal(json, "8").parentId = "7";
  });
  const { add, reviewed } = await start(page, AUTHOR);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  await toText(page);
  await openNote(page);
  await part(page).getByRole("button", { name: "Accept" }).click();
  await expect(part(page).getByRole("alert")).toContainText("out of date");
  // Any answered write rereads the page's data: a comment here stands for it.
  gone = true;
  await note(page).getByRole("button", { name: "Comment on #7" }).click();
  await page.getByLabel("Add a comment").fill("Noted.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(part(page).getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await expect(part(page).getByRole("button", { name: "Decline" })).toBeVisible();
  await part(page).getByRole("button", { name: "Accept" }).click();
  await expect.poll(() => reviewed.length).toBe(1);
});

test("an answer given in another tab shows how it stands", async ({ page }) => {
  const { add, held } = await start(page, AUTHOR);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  await toText(page);
  await waiting(page)
    .getByRole("link", { name: /suggested a change to your #7/ })
    .click();
  await openNote(page);
  await expect(part(page).getByRole("button", { name: "Decline" })).toBeEnabled();
  Object.assign(held[0], { disposition: "accepted", appliedRev: 1, reviewedBy: "Wren Ashby" });
  await part(page).getByRole("button", { name: "Decline" }).click();
  await expect(part(page)).toContainText("This suggestion was already answered or withdrawn. This is how it stands now.");
  await expect(part(page).getByRole("button", { name: "Decline" })).toHaveCount(0);
});

test("an answer on wording that moved says so, and one after the session ended is not lost", async ({ page }) => {
  const { add, reviewed } = await start(page, AUTHOR, [], ["stale", 401]);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  await toText(page);
  await openNote(page);
  await part(page).getByRole("button", { name: "Accept" }).click();
  await expect(part(page)).toContainText("#7 changed since this was suggested. Open the proposal to compare.");
  await part(page).getByRole("button", { name: "Accept" }).click();
  await expect(page.getByRole("button", { name: /open account menu/i })).toHaveCount(0);
  await expect(page.getByText("#7 now has")).toHaveCount(0);
  expect(reviewed).toHaveLength(2);
});

test("a non-voting suggester is told who can still ask the committee, and a voting member can", async ({ page, context }) => {
  const declined = { disposition: "dismissed", reviewedBy: "Wren Ashby" };
  const row = { suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." };
  const nat = await start(page, NAT);
  nat.add(row, NAT.name, declined);
  await toText(page);
  await openNote(page);
  await expect(part(page)).toContainText("A voting member or the chair can still ask the committee to decide.");
  await expect(part(page)).toContainText("choose “Propose as an amendment” under your suggestion."); // how to go on (W3)
  await noProposing(page);
  await expect(part(page).getByRole("button", { name: "Ask the committee to decide" })).toHaveCount(0);
  const other = await context.newPage();
  const jon = await start(other, MEMBER);
  jon.add(row, NAT.name, declined);
  await toText(other);
  await openNote(other);
  await part(other).getByRole("button", { name: "Propose as an amendment" }).click();
  await expect(other.getByText("Proposed as amendment #A.")).toBeVisible();
  const offer = jon.posts.find((s) => s.path === "/api/propose")!.body;
  expect(offer).toMatchObject({ suggestionOffer: { suggestionId: "s1" }, sections: [] });
  // The Worker adds the credit where redaction can drop it.
  expect(JSON.stringify(offer)).not.toContain("Nat Alternate");
});

test("a suggestion waiting when the vote opens is no longer listed as waiting", async ({ page }) => {
  await considering(page);
  isLocked.now = true;
  const { add } = await start(page, AUTHOR);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  await toText(page);
  // Her #4.2 still conflicts with #4.3; the suggestion is not among what waits.
  await expect(waiting(page).getByRole("link")).toHaveText(["#4.3 conflicts with your #4.2"]);
});

test("a declined suggestion goes to the committee as an amendment", async ({ page }) => {
  const { sent, held, posts } = await start(page, MEMBER);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  await send(page).click();
  await expect(page.getByText("Sent to Wren Ashby.")).toBeVisible();
  Object.assign(held[0], { disposition: "dismissed", reviewedBy: "Wren Ashby" });
  await page.reload();
  await expect(waiting(page).getByRole("link")).toHaveText(["Your suggestion on #7 was declined"]);
  await waiting(page).getByRole("link").click();
  await openNote(page);
  await expect(part(page)).toContainText("Declined by Wren Ashby");
  await part(page).getByRole("button", { name: "Ask the committee to decide" }).click();
  await expect(page.getByText("Proposed as amendment #A.")).toBeVisible();
  const offers = posts.filter((s) => s.path === "/api/propose");
  expect(offers).toHaveLength(1);
  expect(offers[0]!.body).toMatchObject({
    parent: 15,
    suggestionOffer: { suggestionId: sent[0].suggestionId, expectedRev: 1, range: sent[0].range },
    sections: [],
  });
  expect(offers[0]!.body["changes"][0].text).toContain("Twenty days");
  expect(offers[0]!.body).not.toHaveProperty("filingKey");
});

test("Leave it clears a declined suggestion, also after a reload", async ({ page }) => {
  const { add } = await start(page, MEMBER);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Jon Bell", {
    disposition: "dismissed",
    reviewedBy: "Wren Ashby",
  });
  await toText(page);
  await waiting(page).getByRole("link", { name: "Your suggestion on #7 was declined" }).click();
  await openNote(page);
  await part(page).getByRole("button", { name: "Leave it" }).click();
  await nothingWaiting(page);
  await page.reload();
  await nothingWaiting(page);
});

test("a suggester withdraws after a second press", async ({ page }) => {
  const { add, held } = await start(page, MEMBER);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Jon Bell");
  await toText(page);
  await openNote(page);
  await expect(part(page)).toContainText("Your suggestion to Wren Ashby is waiting.");
  await part(page).getByRole("button", { name: "Withdraw" }).click();
  await expect(part(page)).toContainText("Withdraw this suggestion? It cannot be restored.");
  expect(held).toHaveLength(1);
  await part(page).getByRole("button", { name: "Withdraw suggestion" }).click();
  await expect(page.getByText("Suggestion withdrawn.")).toBeVisible();
  expect(held[0].disposition).toBe("withdrawn");
  await expect(note(page)).not.toContainText("is waiting");
});

test("on a proposal under consideration the change is filed as an amendment that names its parent", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").locked = true;
  });
  const { sent, posts } = await start(page, CHAIR);
  await toText(page);
  await typeOn7(page);
  await expect(send(page)).toHaveCount(0);
  await retype(page, "Ten days", "Twenty days");
  await card(page).getByRole("button", { name: "Propose as an amendment" }).click();
  await expect(page.getByText("Proposed as amendment #A.")).toBeVisible();
  expect(posts.find((s) => s.path === "/api/propose")!.body).toMatchObject({ parent: 15, parentRev: 1 });
  expect(sent).toHaveLength(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  test("the card fits a 360 px screen, opened by touch, and Send is reached from the keyboard", async ({ page }) => {
    const { sent } = await start(page, MEMBER);
    await toText(page);
    await page.locator('.doc ins[data-owners="7"]').first().tap();
    // A finger gets the note first.
    await note(page).getByRole("button", { name: "Suggest wording" }).tap();
    await expect(field(page)).toBeVisible();
    await retype(page, "Ten days", "Twenty days");
    await send(page).focus();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Enter");
    await expect(page.getByText("Sent to Wren Ashby.")).toBeVisible();
    expect(sent).toHaveLength(1);
  });
});

// Someone who may not propose: what they type on adopted text goes to the chair (SPEC §9).
const TO_CHAIR = "The chair sees this under Waiting for you and can file it as a proposal, crediting you.";
/** The document's ideas as the Worker would keep them for `me`; `answers` says how each POST ends. Routed after `start`, so it wins. */
async function ideasOf(page: Page, me: string, answers: Array<201 | "lost"> = []) {
  const ideas: any[] = [];
  const sent: any[] = [];
  const add = (body: any, author: string) =>
    ideas.push({
      ideaId: body.ideaId,
      anchor: body.anchor,
      title: body.title,
      question: "",
      author,
      filed: null,
      resolvedAt: null,
      changes: body.draft.changes.map((c: any) => ({ docId: c.doc, baseSha: c.baseSha, text: c.text })),
      sections: body.draft.sections ?? [],
    });
  await page.route("**/api/passage-ideas/*/resolve", (route) => {
    const idea = ideas.find((i) => route.request().url().includes(i.ideaId));
    const { resolved } = route.request().postDataJSON();
    Object.assign(idea, { resolvedAt: resolved ? "2026-12-25T12:00:00Z" : null, resolvedBy: resolved ? me : null });
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/passage-ideas?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    // As the Worker sends it: a resolved idea says that it holds wording, not what the wording is.
    const listed = ideas.map(({ changes, ...i }) => (i.resolvedAt ? { ...i, ...(changes.length && { worded: true }) } : { ...i, changes }));
    if (query.has("doc")) return route.fulfill({ json: { dataVersion: 1, ideas: listed } });
    const idea = ideas.find((i) => i.ideaId === query.get("idea"));
    if (!idea) return route.fallback();
    const canFile = me === "Jeanne Sato";
    return route.fulfill({
      json: {
        dataVersion: 1,
        idea: { ...idea, draft: { changes: idea.changes, sections: idea.sections } },
        replies: [],
        suggestions: [],
        canFile,
        canResolve: canFile || idea.author === me,
        ...(idea.author === me && { mine: true }),
      },
    });
  });
  await page.route("**/api/passage-ideas", (route) => {
    const body = route.request().postDataJSON();
    const how = answers[sent.length] ?? 201;
    sent.push(body);
    if (!ideas.some((i) => i.ideaId === body.ideaId)) add(body, me);
    return how === "lost" ? route.abort() : route.fulfill({ status: 201, json: { ok: true, ideaId: body.ideaId, revision: 1 } });
  });
  return { ideas, sent, add };
}
const typeOnPlain = async (page: Page) => {
  await page.goto("/#/birthday-party/text?view=adopted");
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  await page
    .locator(".doc .line")
    .and(page.locator("[data-line]"))
    .filter({ hasText: "A quorum of the Executive Committee is one-fourth" })
    .click();
  await expect(field(page)).toBeFocused();
};
const noProposing = async (page: Page) =>
  expect(await page.getByRole("button", { name: /^(Propose|Accept|Decline|Record as agreed|Amend|Open in the full editor)/ }).count()).toBe(
    0,
  );

test("a non-voting member types on adopted text and it goes to the chair, once", async ({ page }) => {
  const { posts } = await start(page, NAT);
  const { sent } = await ideasOf(page, NAT.name);
  await typeOnPlain(page);
  await expect(card(page)).toContainText(TO_CHAIR);
  await noProposing(page);
  await retype(page, "one-fourth", "one-third");
  await card(page).getByRole("button", { name: "Suggest", exact: true }).click();
  await expect(page.getByText("Sent to the chair.")).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  // Adopted text draws no suggested wording (SPEC §9), so the keyboard stays with the paragraph.
  await expect(page.locator(".margin-card")).toHaveCount(0);
  await expect(page.locator("button[data-change]:focus")).toHaveCount(1);
  await noProposing(page);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ set: "birthday-party", ideaId: expect.any(String), anchor: { docId: "bylaws" } });
  expect(sent[0].draft.changes[0].text).toContain("one-third of its members");
  expect(posts.filter((s) => s.path === "/api/propose")).toHaveLength(0);
});

test("a lost answer is sent again under the same id, also after a reload", async ({ page }) => {
  await start(page, NAT);
  const { sent, ideas } = await ideasOf(page, NAT.name, ["lost"]);
  await typeOnPlain(page);
  await retype(page, "one-fourth", "one-third");
  await card(page).getByRole("button", { name: "Suggest", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await page.reload();
  await typeOnPlain(page);
  await expect(field(page)).toHaveValue(/one-third/);
  await card(page).getByRole("button", { name: "Suggest", exact: true }).click();
  await expect(page.getByText("Sent to the chair.")).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1].ideaId).toBe(sent[0].ideaId);
  expect(ideas).toHaveLength(1);
});

test("a non-voting member's change to someone's proposal goes to its author", async ({ page }) => {
  const { sent } = await start(page, NAT);
  await toText(page);
  await typeOn7(page);
  await noProposing(page);
  await retype(page, "Ten days", "Twenty days");
  await send(page).click();
  await expect(page.getByText("Sent to Wren Ashby.")).toBeVisible();
  await noProposing(page);
  expect(sent).toHaveLength(1);
});

test("the chair finds wording suggested by a non-voting member under Waiting for you, and can file it", async ({ page }) => {
  await start(page, CHAIR);
  const { add } = await ideasOf(page, CHAIR.name);
  // The anchor and text must stand on the adopted text the page shows.
  const { sha, text }: { sha: string; text: string } = await page.request
    .get("/data/snapshot.json")
    .then((r) => r.json())
    .then((json) => json.sets.find((s: any) => s.id === "birthday-party").documents.find((d: any) => d.id === "bylaws").base);
  const at = text.split("\n").findIndex((l: string) => l.startsWith("A quorum of the Executive Committee"));
  add(
    {
      ideaId: "11111111-1111-4111-8111-111111111111",
      title: "A larger quorum",
      anchor: { docId: "bylaws", sha, start: at, end: at + 1 },
      draft: {
        changes: [{ doc: "bylaws", baseSha: sha, text: text.replace("is one-fourth of its members", "is one-third of its members") }],
      },
    },
    NAT.name,
  );
  await toText(page);
  const line = waiting(page).getByRole("link", { name: "Nat Alternate suggested wording for “A larger quorum”" });
  await line.click();
  const idea = page.locator('.margin-card[data-proposal-id="11111111-1111-4111-8111-111111111111"]');
  await expect(idea.locator(".note-head")).toBeFocused();
  await expect(idea.getByRole("link", { name: "File as a proposal" })).toHaveAttribute("href", /11111111-1111-4111-8111-111111111111/);
});

test("the chair's card, with its longest buttons, does not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await start(page, CHAIR);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Fourteen days");
  await expect(card(page).getByRole("button", { name: "Record agreed wording in the full editor" })).toBeVisible();
  expect(await card(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

const checkRecord = async (page: Page) => {
  await expect(part(page)).toContainText("The last change may or may not have been saved.");
  await part(page).getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByText("The last change may or may not have been saved.")).toHaveCount(0);
};
for (const [name, disposition] of [
  ["Accept", "accepted"],
  ["Decline", "dismissed"],
] as const)
  test(`a lost answer to ${name} is settled from the record`, async ({ page }) => {
    const { add, held, reviewed } = await start(page, AUTHOR, [], ["lost"]);
    add({ suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." }, NAT.name);
    await toText(page);
    await openNote(page);
    await part(page).getByRole("button", { name, exact: true }).click();
    await checkRecord(page);
    // Answered, so it leaves the author's note; an accepted one leaves its credit.
    await expect(part(page).locator("[data-suggestion]")).toHaveCount(0);
    if (name === "Accept") await expect(part(page)).toContainText("This wording was suggested by Nat Alternate.");
    expect(held[0].disposition).toBe(disposition);
    expect(reviewed).toHaveLength(1);
  });

test("a lost answer to a withdrawal is settled from the record", async ({ page }) => {
  const { add, held } = await start(page, MEMBER);
  add({ suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." }, MEMBER.name);
  let tries = 0;
  await page.route("**/api/wording-suggestions/*/withdraw", (route) => {
    tries++;
    held[0].disposition = "withdrawn";
    return route.abort();
  });
  await toText(page);
  await openNote(page);
  await part(page).getByRole("button", { name: "Withdraw" }).click();
  await part(page).getByRole("button", { name: "Withdraw suggestion" }).click();
  await checkRecord(page);
  await expect(note(page)).not.toContainText("is waiting");
  expect(tries).toBe(1);
});

test("a lost answer to Ask the committee is settled from the record", async ({ page }) => {
  const { add, held } = await start(page, MEMBER);
  add({ suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." }, MEMBER.name, {
    disposition: "dismissed",
    reviewedBy: "Wren Ashby",
  });
  let tries = 0;
  await page.route("**/api/propose", (route) => {
    tries++;
    held[0].offeredId = "7.a1";
    return route.abort();
  });
  await toText(page);
  await openNote(page);
  await part(page).getByRole("button", { name: "Ask the committee to decide" }).click();
  await checkRecord(page);
  await expect(part(page)).toContainText("Your suggestion went to the committee as #7.a1.");
  expect(tries).toBe(1);
});

test("an amendment whose answer was lost is sent again under the same key", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").locked = true;
  });
  await start(page, MEMBER);
  const keys: string[] = [];
  await page.route("**/api/propose", (route) => {
    keys.push(route.request().postDataJSON().filingKey);
    return keys.length === 1 ? route.abort() : route.fallback();
  });
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  const propose = card(page).getByRole("button", { name: "Propose as an amendment", exact: true });
  await propose.click();
  await expect.poll(() => keys.length).toBe(1);
  await page.reload();
  await typeOn7(page);
  await expect(field(page)).toHaveValue(/Twenty days/);
  await propose.click();
  await expect(page.getByText("Proposed as amendment #A.")).toBeVisible();
  expect(keys[0]).toEqual(expect.any(String));
  expect(keys).toEqual([keys[0], keys[0]]);
});

test("a list of people that cannot be read changes no name, and the note says what it could not read", async ({ page }) => {
  const { add } = await start(page, MEMBER);
  add({ suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." }, MEMBER.name);
  let down = true;
  await page.route(/\/api\/members(\?|$)/, (route) => (down ? route.fulfill({ status: 500, json: {} }) : route.fallback()));
  await toText(page);
  await openNote(page);
  await expect(part(page)).toContainText("Your suggestion to Wren Ashby is waiting.");
  await expect(part(page)).toContainText("Couldn’t read the suggested wording.");
  down = false;
  await part(page).getByRole("button", { name: "Try again" }).click();
  await expect(part(page)).not.toContainText("Couldn’t read the suggested wording.");
  down = true;
  await page.reload();
  await typeOn7(page);
  await expect(send(page)).toBeVisible();
});

test("when the author can no longer answer, the chair does", async ({ page, context }) => {
  const nat = await start(page, NAT);
  nat.state.proposer = null;
  await toText(page);
  await typeOn7(page);
  await expect(card(page)).toContainText("This goes to the chair as suggested wording.");
  await expect(card(page).getByRole("button", { name: "Suggest to the chair" })).toBeVisible();
  const other = await context.newPage();
  const jon = await start(other, MEMBER);
  jon.state.proposer = null;
  await toText(other);
  await typeOn7(other);
  await expect(card(other).getByRole("button", { name: "Suggest to the chair" })).toBeVisible();
});

test("an open note gives the chair the answer when its author loses the role", async ({ page }) => {
  const { add, state } = await start(page, CHAIR);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  add({ suggestionId: "s2", ...written, replacement: "Regular meetings are held." }, CHAIR.name);
  await toText(page);
  await openNote(page);
  const mine = part(page).locator("[data-suggestion=s2]");
  await expect(mine).toContainText("Your suggestion to Wren Ashby is waiting.");
  await expect(part(page).getByRole("button", { name: "Accept" })).toHaveCount(0);
  state.proposer = null;
  // Back online, the page rereads what is suggested at once.
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(part(page).getByRole("button", { name: "Accept" })).toHaveCount(2);
  await expect(part(page).getByRole("button", { name: "Decline" })).toHaveCount(1);
  await expect(mine).toContainText("You suggested this change, and it is now yours to answer.");
  await expect(mine.getByRole("button", { name: "Withdraw" })).toBeVisible();
  await expect(waiting(page)).toContainText("Nat Alternate suggested a change to #7");
  await expect(waiting(page)).toContainText("You suggested a change to #7");
});

test("a redacted instance names no author on the card", async ({ page }) => {
  await patch(page, (json) => {
    json.visibility = "redacted";
  });
  await start(page, MEMBER);
  await toText(page);
  await typeOn7(page);
  await expect(page.getByText("You are typing on the author's wording in #7.")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Suggest to the author" })).toBeVisible();
  await expect(card(page)).not.toContainText("Wren Ashby");
});

test("the proposal's page offers a declined suggestion to the committee, or leaves it", async ({ page }) => {
  const { add } = await start(page, MEMBER);
  add({ suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." }, MEMBER.name, {
    disposition: "dismissed",
    reviewedBy: "Wren Ashby",
  });
  await page.goto("/#/birthday-party/p/7");
  const row = page.locator("#wording-s1");
  await expect(row).toContainText("Declined by Wren Ashby");
  await row.getByRole("button", { name: "Offer as amendment" }).click();
  const sheet = page.getByRole("dialog", { name: "Review amendment wording" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await row.getByRole("button", { name: "Leave it" }).click();
  await expect(row.getByRole("button", { name: "Leave it" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Offer as amendment" })).toBeVisible();
  await toText(page);
  await nothingWaiting(page);
});

test("a declined suggestion its author typed in later reads as taken, and is no longer offered", async ({ page }) => {
  const { add } = await start(page, MEMBER);
  // The text says the suggested words now: they were written on an earlier wording.
  add({ suggestionId: "s1", ...written, excerpt: "The Chair may call a special meeting.", replacement: written.excerpt }, MEMBER.name, {
    disposition: "dismissed",
    reviewedBy: "Wren Ashby",
  });
  await page.goto("/#/birthday-party/p/7");
  const row = page.locator("#wording-s1");
  await expect(row).toContainText("· Accepted");
  await expect(row).not.toContainText("Declined");
  await expect(row.getByRole("button", { name: "Offer as amendment" })).toHaveCount(0);
});

test("View in passage marks only the words a suggestion changes, not its whole lines", async ({ page }) => {
  const { add } = await start(page, MEMBER);
  const json = await page.request.get("/data/snapshot.json").then((r) => r.json());
  const text = effectiveText(birthdayParty(json), proposal(json, "7"), "bylaws");
  const range = { ...written.range, sha: createHash("sha256").update(text).digest("hex") };
  add({ suggestionId: "s1", ...written, range, replacement: written.excerpt.replace("special", "extra") }, MEMBER.name);
  await page.goto("/#/birthday-party/p/7");
  await page.locator("#wording-s1").getByRole("button", { name: "View in passage" }).click();
  const sheet = page.getByRole("dialog", { name: "Suggested wording in passage" });
  await expect(sheet.locator("del")).toHaveText(/^\s*special\s*$/);
  await expect(sheet.locator("ins")).toHaveText(/^\s*extra\s*$/);
});

test("wording left on a proposal since withdrawn says so, and a restore offers wording again at once", async ({ page }) => {
  const { add } = await start(page, AUTHOR);
  add({ suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." }, MEMBER.name);
  let restored = false;
  const at = () => (restored ? 1001 : 1000);
  await patch(page, (json) => {
    Object.assign(proposal(json, "7"), restored ? { state: "open" } : { state: "withdrawn", withdrawnAt: "2026-12-02T12:00:00Z" });
    json.revision = at();
  });
  await page.route("**/api/passage-ideas?*", async (route) => {
    if (new URL(route.request().url()).searchParams.has("doc")) return route.fallback();
    const json = {
      dataVersion: at(),
      idea: null,
      revision: 1,
      wordingFrom: 1,
      lock: "draft",
      proposer: "self",
      canEdit: restored,
      canDismiss: restored,
      canFile: false,
      canResolve: false,
      canSuggest: restored,
      replies: [],
      suggestions: [
        {
          suggestionId: "s1",
          ...written,
          replacement: "The Chair may call a special meeting.",
          author: MEMBER.name,
          at: "2026-12-01T12:00:00Z",
          disposition: "open",
          reviewedBy: null,
          reviewedAt: null,
          appliedRev: null,
          offeredId: null,
        },
      ],
    };
    return route.fulfill({ json });
  });
  await page.route("**/api/proposal/*/withdraw", (route) => {
    restored = true;
    return route.fallback();
  });
  await page.goto("/#/birthday-party/p/7");
  await expect(page.locator("#wording-s1")).toContainText("· Proposal withdrawn");
  await expect(page.getByRole("button", { name: "Suggest wording", exact: true })).toHaveCount(0);
  const restore = page.getByRole("button", { name: "Restore", exact: true });
  if (!(await restore.first().isVisible())) await page.getByRole("button", { name: "More actions" }).first().click();
  await restore.first().click();
  await page.getByRole("dialog", { name: "Restore #7?" }).getByRole("button", { name: "Restore #7" }).click();
  // Well inside the ten seconds of the private record's own poll.
  await expect(page.getByRole("button", { name: "Suggest wording", exact: true }).first()).toBeVisible({ timeout: 5000 });
});

test("after Save edit on the proposal's page, Suggest wording is live again at once", async ({ page }) => {
  await start(page, AUTHOR);
  let saved = false;
  const rev = () => (saved ? 2 : 1);
  await patch(page, (json) => {
    proposal(json, "7").revision = rev();
    json.revision = 1000 + rev();
  });
  await page.route("**/api/passage-ideas?*", async (route) => {
    if (new URL(route.request().url()).searchParams.has("doc")) return route.fallback();
    const json = { dataVersion: 1000 + rev(), idea: null, revision: rev(), wordingFrom: rev(), lock: "draft" };
    return route.fulfill({
      json: { ...json, proposer: "self", canEdit: true, canDismiss: true, canSuggest: true, replies: [], suggestions: [] },
    });
  });
  await page.route("**/api/proposal/*/edit", (route) => {
    saved = true;
    return route.fallback();
  });
  await page.goto("/#/birthday-party/p/7");
  await recordAction(page, "Edit");
  const editor = page.getByRole("dialog", { name: "Edit #7" });
  await editor.getByLabel("Your wording").first().fill("The Chair may call a special meeting.");
  await editor.getByRole("button", { name: "Save edit" }).click();
  await expect(editor).toBeHidden();
  // Well inside the ten seconds of the private record's own poll.
  await expect(page.getByRole("button", { name: "Suggest wording", exact: true }).first()).toBeEnabled({ timeout: 5000 });
});

test("an amendment offered from the proposal's page in drafting is filed", async ({ page }) => {
  const { add, posts } = await start(page, MEMBER);
  // The sheet keeps the passage only where the text is the one it was written on.
  const json = await page.request.get("/data/snapshot.json").then((r) => r.json());
  const text = effectiveText(birthdayParty(json), proposal(json, "7"), "bylaws");
  const range = { ...written.range, sha: createHash("sha256").update(text).digest("hex") };
  add({ suggestionId: "s1", ...written, range, replacement: "The Chair may call a special meeting." }, MEMBER.name, {
    disposition: "dismissed",
    reviewedBy: "Wren Ashby",
  });
  await page.goto("/#/birthday-party/p/7");
  await page.locator("#wording-s1").getByRole("button", { name: "Offer as amendment" }).click();
  await page.getByRole("dialog", { name: "Review amendment wording" }).getByRole("button", { name: "Prepare amendment" }).click();
  const file = page.getByRole("button", { name: "Amend #7", exact: true });
  await expect(file).toBeEnabled();
  await expect(page.getByText(/changed while you were typing/)).toHaveCount(0);
  await file.click();
  await expect.poll(() => posts.filter((s) => s.path === "/api/propose").length).toBe(1);
  expect(posts.find((s) => s.path === "/api/propose")!.body).toMatchObject({ parent: 15, suggestionOffer: { suggestionId: "s1" } });
});

test("the chair is not told of a member's own unfiled wording, and without the list of people the line says so", async ({ page }) => {
  await start(page, CHAIR);
  const { add } = await ideasOf(page, CHAIR.name);
  const wordingOf = (ideaId: string, title: string) => ({
    ideaId,
    title,
    anchor: { docId: "bylaws", sha: "x", start: 1, end: 2 },
    draft: { changes: [{ doc: "bylaws", baseSha: "x", text: "Words." }] },
  });
  add(wordingOf("11111111-1111-4111-8111-111111111111", "From a member"), MEMBER.name);
  add(wordingOf("22222222-2222-4222-8222-222222222222", "From a non-voting member"), NAT.name);
  await toText(page);
  await expect(waiting(page)).toContainText("From a non-voting member");
  await expect(waiting(page)).not.toContainText("From a member");
  await page.route(/\/api\/members(\?|$)/, (route) => route.fulfill({ status: 500, json: {} }));
  await page.reload();
  await expect(waiting(page)).toContainText("Couldn’t check whose wording is waiting to be filed. Reload to try again.");
  await expect(waiting(page)).not.toContainText("suggested wording for");
});

test("a lost answer is settled when the reader has lost their role meanwhile", async ({ page }) => {
  const { add } = await start(page, AUTHOR, [], ["lost"]);
  add({ suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." }, MEMBER.name);
  await toText(page);
  await openNote(page);
  await part(page).getByRole("button", { name: "Decline" }).click();
  await expect(part(page)).toContainText("The last change may or may not have been saved.");
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ status: 403, json: { error: "forbidden" } }));
  await signIn(page, { ...AUTHOR, roles: {} });
  // The page asks who is signed in on every focus: the note's part goes with the role, and the bar at the top stays.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(part(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByText("The last change may or may not have been saved.")).toHaveCount(0);
});

test("a lost answer stays open when nobody can say who is signed in", async ({ page }) => {
  const { add } = await start(page, AUTHOR, [], ["lost"]);
  add({ suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." }, MEMBER.name);
  await toText(page);
  await openNote(page);
  await part(page).getByRole("button", { name: "Decline" }).click();
  await expect(part(page)).toContainText("The last change may or may not have been saved.");
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ status: 403, json: { error: "forbidden" } }));
  await page.route("**/api/session", (route) => route.fulfill({ status: 500, json: {} }));
  // As above: the note's part goes on focus, and the bar at the top stays.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(part(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByText(/The last change may or may not have been saved\..*Couldn't read the record/)).toBeVisible();
});

test("wording that waits says so when the committee has decided without it", async ({ page }) => {
  await patch(page, (json) => {
    const p = proposal(json, "7");
    p.locked = true;
    p.status = "recommended"; // decided, and still drawn on the text because it is in the package
  });
  const { add } = await start(page, MEMBER);
  add({ suggestionId: "s1", ...written, replacement: "The Chair may call a special meeting." }, MEMBER.name);
  await toText(page);
  await openNote(page);
  await expect(part(page)).toContainText("Your suggestion was not answered before the committee decided #7.");
});

test("a comment without wording of its own is not offered to the chair as a proposal", async ({ page }) => {
  await start(page, CHAIR);
  const { add } = await ideasOf(page, CHAIR.name);
  const { sha, text }: { sha: string; text: string } = await page.request
    .get("/data/snapshot.json")
    .then((r) => r.json())
    .then((json) => birthdayParty(json).documents.find((d: any) => d.id === "bylaws").base);
  const at = text.split("\n").findIndex((l: string) => l.startsWith("A quorum of the Executive Committee"));
  const ideaId = "33333333-3333-4333-8333-333333333333";
  add({ ideaId, title: "Is this enough?", anchor: { docId: "bylaws", sha, start: at, end: at + 1 }, draft: { changes: [] } }, NAT.name);
  await toText(page);
  const idea = page.locator(`.margin-card[data-proposal-id="${ideaId}"]`);
  await idea.locator(".note-head").click();
  await expect(idea.getByRole("button", { name: "Mark resolved" })).toBeVisible();
  await expect(idea.getByRole("link", { name: "File as a proposal" })).toHaveCount(0);
});

test("the author of suggested wording takes it back, its reason shows on the card, and it can be reopened", async ({ page }) => {
  await start(page, NAT);
  const { add } = await ideasOf(page, NAT.name);
  const { sha, text }: { sha: string; text: string } = await page.request
    .get("/data/snapshot.json")
    .then((r) => r.json())
    .then((json) => birthdayParty(json).documents.find((d: any) => d.id === "bylaws").base);
  const at = text.split("\n").findIndex((l: string) => l.startsWith("A quorum of the Executive Committee"));
  const ideaId = "44444444-4444-4444-8444-444444444444";
  add(
    {
      ideaId,
      title: "A larger quorum",
      anchor: { docId: "bylaws", sha, start: at, end: at + 1 },
      draft: {
        changes: [{ doc: "bylaws", baseSha: sha, text: text.replace("is one-fourth of its members", "is one-third of its members") }],
        sections: [{ heading: "Justification", text: "Too few can bind us." }],
      },
    },
    NAT.name,
  );
  await toText(page);
  const idea = page.locator(`.margin-card[data-proposal-id="${ideaId}"]`);
  await idea.locator(".note-head").click();
  await expect(idea).toContainText("Too few can bind us.");
  await expect(idea.getByRole("button", { name: "Mark resolved" })).toHaveCount(0);
  await idea.getByRole("button", { name: "Take back" }).click();
  await expect(idea).toHaveCount(0);
  await page.getByRole("button", { name: "Show resolved" }).click();
  if ((await idea.locator(".note-head").getAttribute("aria-expanded")) === "false") await idea.locator(".note-head").click();
  await expect(idea).toContainText("Taken back");
  await idea.getByRole("button", { name: "Reopen" }).click();
  await expect(idea.getByRole("button", { name: "Take back" })).toBeVisible();
});

test("typing again on a proposal starts from one's own open suggestion", async ({ page }) => {
  await start(page, MEMBER);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  const words = await field(page).inputValue();
  await send(page).click();
  await expect(field(page)).toHaveCount(0);
  await page.reload();
  await typeOn7(page);
  await expect(page.getByText("It starts from your open suggestion on this paragraph.")).toBeVisible();
  await expect(field(page)).toHaveValue(words);
  // Nothing typed yet: the same words are not sent twice, and clicking away keeps nothing.
  await expect(send(page)).toBeDisabled();
  await retype(page, "Twenty days", "Thirty days");
  await expect(send(page)).toBeEnabled();
});

test("two tabs: a paragraph starts from the suggestion sent in the other, and words typed there are not replaced", async ({ page }) => {
  // Routes on the context, so both tabs read the one record.
  await start(page.context() as unknown as Page, MEMBER);
  await toText(page);
  await typeOn7(page);
  await retype(page, "Ten days", "Twenty days");
  const words = await field(page).inputValue();
  await send(page).click();
  await expect(field(page)).toHaveCount(0);
  const other = await page.context().newPage();
  await toText(other);
  await typeOn7(other);
  await expect(field(other)).toHaveValue(words);
  await retype(other, "Twenty days", "Thirty days");
  await page.reload();
  await typeOn7(page);
  await expect(field(page)).toHaveValue(words.replace("Twenty days", "Thirty days"));
});

for (const disposition of ["withdrawn", "dismissed", "accepted"]) {
  test(`typing again on a proposal does not start from a suggestion already ${disposition}`, async ({ page }) => {
    const { held } = await start(page, MEMBER);
    await toText(page);
    await typeOn7(page);
    const before = await field(page).inputValue();
    await retype(page, "Ten days", "Twenty days");
    await send(page).click();
    await expect(field(page)).toHaveCount(0);
    held[0].disposition = disposition;
    await page.reload();
    const asked = page.waitForResponse((r) => r.url().includes("/api/passage-ideas?") && !r.url().includes("doc="));
    await typeOn7(page);
    await asked;
    await page.waitForTimeout(300); // the seeding follows a hash of the text: nothing to wait for when it must not happen
    await expect(field(page)).toHaveValue(before);
    await expect(page.getByText("It starts from your open suggestion on this paragraph.")).toHaveCount(0);
  });
}

test("a reader who cannot propose finds Suggest wording among a proposal's actions, on an amendment too (B9)", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "7"), { parentId: "2", status: "pending" }));
  await start(page, NAT);
  await page.goto("/#/birthday-party/p/7");
  const action = page.getByRole("complementary", { name: "Actions and history" }).getByRole("button", { name: "Suggest wording" });
  await action.click();
  await expect(page.getByRole("dialog", { name: "Suggest wording" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(action).toBeFocused();
});

test("searching for words a proposal strikes finds them, and starts the suggestion from the adopted words", async ({ page }) => {
  // A whole struck section, heading and all.
  await patch(page, (json) => {
    const lines: string[] = birthdayParty(json).documents[0].base.text.split("\n");
    const from = lines.indexOf("### Sec. 6. Resignation from Membership");
    const to = lines.indexOf("### Sec. 7. Termination of Membership");
    proposal(json, "4.2").edits = { bylaws: [[from, to, []]] };
  });
  await signIn(page, MEMBER);
  await page.route("**/api/passage-ideas?*", (route) =>
    route.fulfill({
      json: {
        dataVersion: 1,
        idea: null,
        revision: 1,
        wordingFrom: 1,
        lock: "draft",
        canEdit: false,
        canDismiss: false,
        canResolve: false,
        canSuggest: true,
        replies: [],
        suggestions: [],
      },
    }),
  );
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "Suggest wording", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Suggest wording" });
  // A pure strike leaves no changed wording to open on, so the finder is what shows.
  await sheet.getByRole("searchbox", { name: "Find a passage" }).fill("resign at any time");
  // Listed under the section before it, so it names its own heading, without the Markdown marker.
  const hit = sheet.locator("li button", { has: page.locator("del") });
  await expect(hit).toContainText("Sec. 6. Resignation from Membership");
  await expect(hit).not.toContainText("###");
  await hit.click();
  await expect(sheet.getByLabel("Replacement wording")).toHaveValue(/### Sec\. 6\. Resignation from Membership[\s\S]*resign at any time/);
});

test("filing a suggested wording from its page says so in a toast, not in a banner of its own", async ({ page }) => {
  await start(page, CHAIR);
  const { add, ideas } = await ideasOf(page, CHAIR.name);
  const { sha, text }: { sha: string; text: string } = await page.request
    .get("/data/snapshot.json")
    .then((r) => r.json())
    .then((json) => json.sets.find((s: any) => s.id === "birthday-party").documents.find((d: any) => d.id === "bylaws").base);
  const at = text.split("\n").findIndex((l: string) => l.startsWith("A quorum of the Executive Committee"));
  add(
    {
      ideaId: "11111111-1111-4111-8111-111111111111",
      title: "A larger quorum",
      anchor: { docId: "bylaws", sha, start: at, end: at + 1 },
      draft: {
        changes: [{ doc: "bylaws", baseSha: sha, text: text.replace("is one-fourth of its members", "is one-third of its members") }],
        sections: [{ heading: "Reason", text: "More than a quarter should have to show up." }],
      },
    },
    NAT.name,
  );
  // The page reads the whole idea; the shared mock answers with less of it.
  await page.route("**/api/passage-ideas?*", (route) => {
    const { changes, sections, ...idea } = ideas[0] as any;
    const draft = { changes, sections, title: "", alternatives: [], blanks: {} };
    const read = { ...idea, draft, excerpt: "A quorum of the Executive Committee" };
    return route.fulfill({ json: { dataVersion: 1, idea: read, replies: [], suggestions: [], canFile: true, canResolve: true } });
  });
  await page.route("**/api/passage-ideas/*/file", (route) => {
    Object.assign(ideas[0], { filed: { id: "A", number: 99 } });
    return route.fulfill({ status: 201, json: { ok: true } });
  });
  await page.goto("/#/birthday-party/idea/11111111-1111-4111-8111-111111111111");
  // Buttons stand clear of the box above them and the heading below.
  await clear(page.locator("form textarea"), page.getByRole("button", { name: "Post reply" }));
  await clear(page.getByRole("button", { name: "File proposal" }), page.getByRole("heading", { name: "Replies" }));
  await page.getByRole("button", { name: "File proposal" }).click();
  const sheet = page.getByRole("dialog", { name: "File proposal" });
  await sheet.getByLabel("Title").fill("A larger quorum");
  await pressEnterMid(sheet.getByLabel("Title"));
  await expect(sheet.getByLabel("Title")).toHaveValue("A larger quorum");
  await sheet.getByRole("textbox", { name: "Why?" }).fill("Too few show up.");
  await sheet.getByRole("button", { name: "File proposal" }).click();
  await expect(page.locator(".toast")).toHaveText("Filed as #A. The committee can see it.");
  await expect(page.locator("main .notice", { hasText: "Filed as" })).toHaveCount(0);
});

test("writing an idea's wording opens on its Depends on line and saves the changed one", async ({ page }) => {
  await start(page, CHAIR);
  const { add, ideas } = await ideasOf(page, CHAIR.name);
  const { sha, text }: { sha: string; text: string } = await page.request
    .get("/data/snapshot.json")
    .then((r) => r.json())
    .then((json) => json.sets.find((s: any) => s.id === "birthday-party").documents.find((d: any) => d.id === "bylaws").base);
  const at = text.split("\n").findIndex((l: string) => l.startsWith("A quorum of the Executive Committee"));
  const ideaId = "22222222-2222-4222-8222-222222222222";
  add(
    {
      ideaId,
      title: "A larger quorum",
      anchor: { docId: "bylaws", sha, start: at, end: at + 1 },
      draft: {
        changes: [{ doc: "bylaws", baseSha: sha, text: text.replace("is one-fourth of its members", "is one-third of its members") }],
        sections: [{ heading: "Reason", text: "More should show up." }],
      },
    },
    CHAIR.name,
  );
  await page.route("**/api/passage-ideas?*", (route) => {
    const { changes, sections, ...idea } = ideas[0] as any;
    const draft = { changes, sections, title: idea.title, alternatives: [], blanks: {}, condition: "Only if #4.0 passes." };
    const read = { ...idea, draft, revision: 1, excerpt: "A quorum of the Executive Committee" };
    return route.fulfill({
      json: { dataVersion: 1, revision: 1, idea: read, replies: [], suggestions: [], canEdit: true, canFile: false, canResolve: true },
    });
  });
  const sent: Array<Record<string, unknown>> = [];
  await page.route("**/api/passage-ideas/*/edit", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { ok: true } });
  });
  await page.goto(`/#/birthday-party/idea/${ideaId}`);
  await expect(page.locator(".head").getByText("Depends on: Only if #4.0 (still to decide) passes.")).toBeVisible();
  await page.getByRole("button", { name: "Write the wording" }).click();
  const field = page.getByLabel("Depends on (optional)");
  await expect(field).toHaveValue("Only if #4.0 passes.");
  await field.fill("Only if #4.1 passes.");
  await page.getByRole("button", { name: "Save wording" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!["condition"]).toBe("Only if #4.1 passes.");
});

/** `under` starts at least a small space below where `over` ends. */
const clear = async (over: Locator, under: Locator) => {
  const [a, b] = [(await over.boundingBox())!, (await under.boundingBox())!];
  expect(b.y - (a.y + a.height)).toBeGreaterThanOrEqual(8);
};

test("Suggest stands clear of the Why? box", async ({ page }) => {
  await start(page, NAT);
  await ideasOf(page, NAT.name);
  await typeOnPlain(page);
  await retype(page, "one-fourth", "one-third");
  await clear(card(page).getByRole("textbox", { name: /^Why\?/ }), card(page).getByRole("button", { name: "Suggest", exact: true }));
});

test("a confirmation asks in its own sentence, with its buttons under it and the other answers put away", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments = [{ id: 901, by: AUTHOR.name, createdAt: "2026-12-02T00:00:00Z", body: "Mine." }];
  });
  const { add } = await start(page, AUTHOR);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  await page.goto("/#/birthday-party/p/7");
  const row = page.locator("#wording-s1");
  await row.getByRole("button", { name: "Accept this wording" }).click();
  await clear(row.getByText("Change the proposal's wording"), row.getByRole("button", { name: "Accept and change the wording" }));
  await expect(row.getByRole("button", { name: /^(Review|Decline|Open in preview)/ })).toHaveCount(0);
  await row.getByRole("button", { name: "Cancel" }).click();
  const comment = page.locator("article").filter({ hasText: "Mine." });
  await comment.getByRole("button", { name: "Withdraw comment", exact: true }).click();
  await clear(comment.getByText("Withdraw this comment?"), comment.getByRole("button", { name: "Yes, withdraw it" }));
});

test("a confirmation the wording has moved past gives the row's other answers back", async ({ page }) => {
  const { add, state } = await start(page, AUTHOR);
  add({ suggestionId: "s1", ...written, replacement: "Regular meetings are kept." }, "Nat Alternate");
  await page.goto("/#/birthday-party/p/7");
  const row = page.locator("#wording-s1");
  await row.getByRole("button", { name: "Accept this wording" }).click();
  await expect(row.getByRole("button", { name: "Accept and change the wording" })).toBeVisible();
  state.rev = 2; // amended elsewhere: the suggestion no longer stands on the current wording
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(row.getByRole("button", { name: "Accept and change the wording" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Review against current wording" })).toBeVisible();
  await expect(row.getByRole("button", { name: "Decline" })).toBeVisible();
});
